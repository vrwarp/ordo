import { clock, fileUrl, type OutputLink } from '@ordo/client';
import { type LiveState, MUSIC_FADE_MS } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import {
  FIT_CONTAIN,
  type FramePlan,
  LAYER_INDEX,
  type MediaDesc,
  SRC_VIDEO,
  type SlideDesc,
} from '@ordo/renderer';
import type {
  AudioRoute,
  HostStatus,
  LinkToMain,
  MediaCommand,
  MediaEvent,
  Transport,
} from '../host-protocol.ts';
import { SlotPair } from '../media.ts';
import type { StreamStore } from '../opfs.ts';
import { type ArmFailures, ERROR_RETRY_MS } from './arm-failures.ts';
import type { Arming } from './arming.ts';
import type { Plans } from './plans.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * The videos and sounds of this screen (LinkCore's part): which file each of the host's media elements loads, plays,
 * pauses and fades, and the end of the live one, which is reported to the service.
 */

/** A media event replayed by the host is acted on only while this fresh. */
const PENDING_ENDED_MS = 60_000;

/**
 * Mirror of one of the host's media slots, so slot choice (pick, busy, protect) runs in the link worker
 * with exactly the rules the main thread used before (design/25: the host only executes commands).
 */
export class SlotMirror {
  key = '';
  hash = '';
  ready = false;
  busyUntil = 0;
  error?: string;
  /** The current load streams from the hub (no complete copy in the service cache). */
  streamed = false;
  gen = 0;
  /** The current load was told to play since it loaded: it is off its first frame. */
  played = false;
  waiter?: { key: string; promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}

export type MediaTransportDeps = {
  link: OutputLink;
  store: StreamStore;
  post: (m: LinkToMain) => void;
  ports: WorkerPorts;
  plans: Readonly<Plans>;
  arming: Arming;
  failures: ArmFailures;
  config: () => OutputConfigRes | undefined;
  /** The service cache found this file missing on the hub (404/410). */
  missingOnHub: (hash: string) => boolean;
  dropCached: (hash: string, why: string) => Promise<void>;
  diagLog: (line: string) => void;
  requestSync: () => void;
};

export class MediaTransport {
  /** Mirrors of the host's slots. */
  readonly slots = [0, 1, 2, 3, 4, 5].map((i) => new SlotMirror(i));
  readonly bgPair = new SlotPair<SlotMirror>([this.slots[0]!, this.slots[1]!]);
  readonly mdPair = new SlotPair<SlotMirror>([this.slots[2]!, this.slots[3]!]);
  readonly auPair = new SlotPair<SlotMirror>([this.slots[4]!, this.slots[5]!]);
  private prevBgLive = '';
  private prevMdLive = '';
  /** The live media video plays inside its slide (design/27 §7.2). */
  private prevMdInSlide = false;
  private prevAuLive = '';
  private endedSent = new Set<string>();
  /** Ended reports (replayed by the host) that arrived before the live plan was known. */
  private pendingEnded: { key: string; at: number }[] = [];
  private wasBlack = false;
  /** The music (a loop's or the playlist's, no slide's own sound) that played at the last sync, by its key. */
  private musicOn = '';
  /** The music that a video made wait and that fades or has faded: no transport until it goes on. */
  private musicFaded = '';
  /** The one sync that waits for a fade to end (`syncWhenFree`), and when it comes. */
  private freeTimer?: ReturnType<typeof setTimeout>;
  private freeAt = 0;
  private readonly d: MediaTransportDeps;

  constructor(deps: MediaTransportDeps) {
    this.d = deps;
  }

  private media(cmd: MediaCommand): void {
    this.d.post({ t: 'media', cmd });
  }

  /**
   * A media element that ended while no link worker was alive (its `ended` event went to a dead worker)
   * is still reported: the host's status says which slots have ended (review 2026-11-04 item 2). Only for
   * the live, playing, non-looping item whose expected position has reached its end, and once per play
   * (`endedSent`); the master-only rule is in onMediaEnded.
   */
  endedFromHost(host: HostStatus): void {
    if (!this.d.plans.live || !this.d.link.mirror.ready) return;
    const now = clock.now();
    for (const s of host.slots) {
      // `ended` outlives a src change until the new file loads: only a loaded element's end counts, and
      // only when the element holds the file the key names (review F4).
      if (!s.ended || !s.key || !s.ready) continue;
      const mirror = this.slotById(s.id);
      if (mirror?.hash && s.hash && s.hash !== mirror.hash) continue;
      const md = this.d.plans.live.media.desc;
      const au = this.d.plans.live.audio.desc;
      const d =
        md?.kind === 'video' && md.key === s.key && md.state === 'playing' && !md.loop
          ? md
          : au && au.key === s.key && au.state === 'playing' && !au.loop
            ? au
            : undefined;
      if (!d) continue;
      // An element still ended from an earlier play of the same file is not this play's end.
      const dur =
        (s.hash && mirror?.hash === s.hash ? s.durationMs : undefined) ??
        (d as { durationMs?: number }).durationMs ??
        s.durationMs ??
        0;
      if (now - d.startedAt < dur - 750) continue;
      this.onMediaEnded(s.key);
    }
  }

  private slotById(id: number): SlotMirror | undefined {
    for (const p of [this.bgPair, this.mdPair, this.auPair])
      for (const s of p.slots) if (s.id === id) return s;
    return undefined;
  }

  onMediaEvent(ev: MediaEvent, replay = false): void {
    if (replay) {
      // A previous link generation died with this event queued: only an end still matters (the new
      // generation re-arms everything else itself).
      if (ev.k === 'ended') {
        if (this.d.plans.live && this.d.link.mirror.ready) this.onMediaEnded(ev.key);
        else this.pendingEnded.push({ key: ev.key, at: Date.now() });
      }
      return;
    }
    const slot = this.slots[ev.slot];
    if (!slot) return;
    switch (ev.k) {
      case 'loaded': {
        if (slot.key !== ev.key) return;
        slot.ready = true;
        slot.error = undefined;
        const w = slot.waiter;
        if (w && w.key === ev.key) {
          slot.waiter = undefined;
          w.resolve();
        }
        return;
      }
      case 'loadError': {
        if (slot.key !== ev.key) return;
        slot.ready = false;
        slot.error = ev.error;
        const w = slot.waiter;
        if (w && w.key === ev.key) {
          slot.waiter = undefined;
          w.reject(new Error(ev.error));
        }
        return;
      }
      case 'error':
        if (!slot.key || slot.key !== ev.key) return;
        slot.error = ev.error;
        this.d.diagLog(`media slot ${slot.id} (${slot.key}): ${ev.error}`);
        this.d.failures.errors.set(slot.key, {
          error: ev.error,
          at: Date.now(),
          until: Date.now() + ERROR_RETRY_MS,
        });
        return;
      case 'ended':
        if (slot.key === ev.key) this.onMediaEnded(slot.key);
        return;
    }
  }

  /**
   * The media slot of the slide's in-slide clip (`d.video`) and the slot's load generation (design/27
   * §7.2), picked synchronously with the same pair.pick armVideo uses: the slide job never waits for the
   * clip to load, so a slow clip never delays the flip. Undefined when no slot is free (both busy fading):
   * the slide is drawn with its poster and drawn again once a slot is armed (`sceneVideo`).
   */
  slideVideo(
    d: SlideDesc,
    plan: FramePlan,
  ): { objectId: string; slot: number; gen: number; w?: number; h?: number } | undefined {
    const md = plan.media.desc;
    const v = d.video;
    if (!v || md?.kind !== 'video' || !md.inSlide || md.cueIndex !== d.cueIndex) return undefined;
    this.armInSlide(md);
    const slot = this.inSlideSlot(md);
    if (!slot) return undefined;
    const size = v.w && v.h ? { w: v.w, h: v.h } : {};
    return { objectId: v.objectId, slot: slot.id, gen: slot.gen, ...size };
  }

  /**
   * The clips playing inside the live and armed slides are armed on every output, not only on the audio
   * master (design/27 §7.2): in the media pair under the media desc key, so transport, routing, holdPaused,
   * protection and `media.ended` find them as for a media video.
   */
  armSlideClips(...plans: (FramePlan | undefined)[]): void {
    for (const p of plans) {
      const md = p?.media.desc;
      if (md?.kind === 'video' && md.inSlide) this.armInSlide(md);
    }
  }

  /** The video a running loop goes to next, unless the armed cue needs the free slot. */
  private nextVideo(): MediaDesc | undefined {
    const md = this.d.plans.loopNext?.media.desc;
    return md?.kind === 'video' && !this.d.plans.armed?.media.desc ? md : undefined;
  }

  /** Has the loop's next video loaded and waiting on its first frame. */
  private armLoopVideo(): void {
    const md = this.nextVideo();
    if (!md || md.key === this.d.plans.live?.media.desc?.key) return;
    if (md.inSlide) this.armInSlide(md);
    else if (
      !this.inSlideSlot(md) &&
      !this.d.arming.inflight.has(md.key) &&
      !this.d.failures.errorBlocks(md.key)
    )
      this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex);
  }

  /** Arm an in-slide clip unless a slot holds it: muted unless the audio master, never offered as SRC_VIDEO. */
  private armInSlide(md: MediaDesc): void {
    if (this.inSlideSlot(md) || this.d.arming.inflight.has(md.key) || this.d.failures.errorBlocks(md.key))
      return;
    this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex, false);
  }

  /** The media slot holding an in-slide clip, loaded or loading. */
  private inSlideSlot(md: MediaDesc): SlotMirror | undefined {
    const slot = this.mdPair.find(md.key);
    return slot && (slot.ready || slot.waiter) ? slot : undefined;
  }

  /** Load a file into a host media slot; resolves when its first frame is available. */
  private loadSlot(
    slot: SlotMirror,
    key: string,
    hash: string,
    loop: boolean,
    muted: boolean,
  ): Promise<void> {
    if (slot.key === key && slot.waiter) return slot.waiter.promise;
    const gen = ++slot.gen;
    if (slot.key !== key) {
      slot.ready = false;
      slot.error = undefined;
    }
    slot.played = false;
    slot.key = key;
    slot.hash = hash;
    // Any earlier waiter on this slot was superseded (like MediaSlot.load: resolves, the caller re-checks).
    slot.waiter?.resolve();
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    slot.waiter = { key, promise, resolve, reject };
    void (async () => {
      const blob = await this.d.store.get(hash).catch(() => undefined);
      if (gen !== slot.gen) return;
      slot.streamed = !blob;
      this.media({ k: 'load', slot: slot.id, key, hash, blob, url: fileUrl(hash), loop, muted, gen });
    })();
    return promise;
  }

  /**
   * Sync again when a slot that is only fading out is free. Every sync that finds none asks for this, so there is one
   * timer, the earliest: a timer for each would sync, find none and set more, twice as many each time. Slots the plans
   * hold are not waited for: a change of plan syncs by itself.
   */
  private syncWhenFree(pair: SlotPair<SlotMirror>, protect: string[], now: number): void {
    const fading = pair.slots.filter((s) => !protect.includes(s.key));
    if (!fading.length) return;
    const wait = Math.max(20, Math.min(...fading.map((s) => s.busyUntil)) - now + 10);
    const at = performance.now() + wait;
    if (this.freeTimer !== undefined) {
      if (this.freeAt <= at) return;
      clearTimeout(this.freeTimer);
    }
    this.freeAt = at;
    this.freeTimer = setTimeout(() => {
      this.freeTimer = undefined;
      this.d.requestSync();
    }, wait);
  }

  /**
   * Load a video into a slot of `pair` and, once its first frame is there, offer it to the renderer as
   * SRC_VIDEO content of `layer`. `render: false` (a clip playing inside its slide) never offers it: the
   * slide's scene draws the slot.
   */
  armVideo(
    pair: SlotPair<SlotMirror>,
    layer: number,
    key: string,
    hash: string,
    loop: boolean,
    fit: number,
    cueIndex?: number,
    render = true,
  ): void {
    const protect = this.protectedKeys(pair);
    const now = clock.now();
    const slot = pair.pick(key, protect, now);
    if (!slot) {
      // Both slots busy (one fading out): retry when the fade ends.
      this.syncWhenFree(pair, protect, now);
      return;
    }
    const muted = !(pair === this.mdPair && this.d.config()?.output.audioMaster);
    // A file the fill found missing on the hub (404/410) is not streamed into an element: the element
    // would report a format error every few seconds (review F1). Tried again on the slow backoff.
    if (this.d.missingOnHub(hash) && !(slot.key === key && slot.ready)) {
      this.d.failures.armFailed(key, `file ${hash.slice(0, 8)} missing on the hub (HTTP 404)`, 'missing');
      return;
    }
    this.d.arming.inflight.add(key);
    // Whatever the render worker held for this slot's previous video is no longer valid.
    if (slot.key && slot.key !== key) {
      this.d.arming.heldSet.delete(slot.key);
      this.d.arming.delivered.delete(slot.key);
    }
    this.loadSlot(slot, key, hash, loop, muted)
      .then(() => {
        this.d.arming.inflight.delete(key);
        if (slot.key !== key) return;
        this.d.failures.errors.delete(key);
        this.d.failures.unavailable.delete(key);
        if (render) {
          this.d.arming.delivered.set(key, Date.now());
          // A media video hidden by this look still plays (for audio) but is not offered to the renderer.
          const visible =
            layer !== LAYER_INDEX.media ||
            this.d.plans.live?.media.key === key ||
            this.d.plans.armed?.media.key === key ||
            this.d.plans.loopNext?.media.key === key;
          // O84: the content carries its role (live when the live cue shows it), as the asset worker's does.
          const role =
            this.d.plans.live?.background.key === key || this.d.plans.live?.media.key === key
              ? 'live'
              : 'armed';
          if (visible)
            this.d.ports.postRender({
              t: 'content',
              layer,
              key,
              kind: SRC_VIDEO,
              videoSlot: slot.id,
              fit,
              cueIndex,
              role,
            });
        }
        this.syncVideos(this.d.plans.live, this.d.plans.armed);
      })
      .catch((err: Error) => {
        this.d.arming.inflight.delete(key);
        this.d.diagLog(`arm ${key}: ${err.message}`);
        // Streaming a file the cache does not hold yet fails during an outage (a network error, or an
        // HTTP error the element reports as "not supported"): unavailable, not invalid.
        const unavailable = slot.streamed || /timed out/.test(err.message);
        const missing = unavailable && this.d.missingOnHub(hash);
        this.d.failures.armFailed(key, err.message, missing ? 'missing' : unavailable);
        // A cached copy that does not play may be corrupt: drop it so the next arm streams a fresh one.
        if (!unavailable) void this.d.dropCached(hash, `video ${hash.slice(0, 8)} failed to load`);
      });
  }

  private protectedKeys(pair: SlotPair<SlotMirror>): string[] {
    const keys: string[] = [];
    const add = (p?: FramePlan) => {
      if (!p) return;
      if (pair === this.bgPair && p.background.desc?.kind === 'video') keys.push(p.background.key);
      if (pair === this.mdPair && p.media.desc?.kind === 'video') keys.push(p.media.desc.key);
      if (pair === this.auPair && p.audio.desc) keys.push(p.audio.key);
    };
    add(this.d.plans.live);
    add(this.d.plans.armed);
    // The pair has two slots: an armed video goes before the loop's next.
    if (pair === this.mdPair && this.nextVideo()) add(this.d.plans.loopNext);
    if (pair === this.auPair && this.d.plans.waitingSound) keys.push(this.d.plans.waitingSound.key);
    return keys;
  }

  private apply(slot: SlotMirror, transport: Transport): void {
    if (!slot.ready) return;
    this.media({ k: 'apply', slot: slot.id, transport });
  }

  private pauseAt(slot: SlotMirror, at: number): void {
    this.media({ k: 'pauseAt', slot: slot.id, at });
  }

  /**
   * The live background and media videos that just left: paused when their fade ends and not reused before
   * (`busyUntil`). Runs before anything is armed in a sync, so the next clip never takes the slot of one
   * still fading out. An in-slide clip leaves with its slide: it plays on while the slide layer fades it
   * out, then its picture leaves the renderer (`vclear`), so a slide still on screen (Clear media, onEnd
   * 'black') shows its poster.
   */
  markOutgoing(live: FramePlan): void {
    const now = clock.now();
    const bgKey = live.background.desc?.kind === 'video' ? live.background.key : '';
    if (bgKey !== this.prevBgLive) {
      const old = this.bgPair.find(this.prevBgLive);
      if (old) {
        this.pauseAt(old, live.background.at + live.background.fadeMs);
        old.busyUntil = Math.max(now, live.background.at) + live.background.fadeMs + 100;
      }
      this.prevBgLive = bgKey;
    }
    const md = live.media.desc?.kind === 'video' ? live.media.desc : undefined;
    const mdKey = md?.key ?? '';
    if (mdKey !== this.prevMdLive) {
      const old = this.mdPair.find(this.prevMdLive);
      if (old) {
        const slideFade = this.prevMdInSlide && live.slide.at >= live.media.at ? live.slide.fadeMs : 0;
        const fadeMs = Math.max(live.media.fadeMs, slideFade);
        // On clear-all the sound fades over 500 ms; keep the element running until then.
        const pauseAt = live.media.at + Math.max(fadeMs, live.black ? 520 : 0);
        this.pauseAt(old, pauseAt);
        old.busyUntil = Math.max(now, live.media.at) + fadeMs + 100;
        // GO then a quick Prev: the clip that left is the armed one again. Its picture stays (it is the
        // outgoing side of the fade, and armed), and it goes back to its first frame when the fade ends.
        const armedMd = this.d.plans.armed?.media.desc ?? this.nextVideo();
        if (armedMd && old.key === armedMd.key) this.rewindAt(old, old.key, armedMd.loop, pauseAt);
        else if (this.prevMdInSlide) this.media({ k: 'vclear', slot: old.id, key: old.key, at: pauseAt });
      }
      this.prevMdLive = mdKey;
    }
    this.prevMdInSlide = !!md?.inSlide;
  }

  syncVideos(live?: FramePlan, armed?: FramePlan): void {
    this.armLoopVideo();
    if (!live) return;
    this.markOutgoing(live);
    // Backgrounds: loop, muted, keep playing across slides; synced to the layer's start time.
    const bg = live.background.desc?.kind === 'video' ? live.background : undefined;
    const bgSlot = this.bgPair.find(bg?.key ?? '');
    if (bg && bgSlot) this.apply(bgSlot, { state: 'playing', startedAt: bg.at, positionMs: 0, loop: true });

    // Media video: transport from the reducer state; audio through the engine on the master. A clip
    // playing inside its slide is found by its desc key exactly the same way (armSlideClips arms it).
    const md = live.media.desc?.kind === 'video' ? live.media.desc : undefined;
    const mdKey = md?.key ?? '';
    const mdSlot = this.mdPair.find(mdKey);
    if (
      md &&
      !md.inSlide &&
      !mdSlot &&
      !live.media.key &&
      this.d.config()?.output.audioMaster &&
      !this.d.arming.inflight.has(md.key) &&
      !this.d.failures.errorBlocks(md.key)
    )
      // Hidden by this look but the audio master still plays it for the sound.
      this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex);
    if (md && mdSlot) {
      this.routeAudio(mdSlot, md.audio);
      this.apply(mdSlot, {
        state: md.state,
        startedAt: md.startedAt,
        positionMs: md.positionMs,
        loop: md.loop,
      });
      if (mdSlot.ready && md.state === 'playing') mdSlot.played = true;
      if (hiddenWhileStopped(md)) this.media({ k: 'vclear', slot: mdSlot.id, key: md.key });
    }
    // Armed media video stays paused on its first frame. One that played (it was live: GO then Prev) is
    // sought back to it; while it still fades out as the outgoing side, markOutgoing does that at the fade
    // end, so the fade never shows it frozen or jumping.
    const amd = armed?.media.desc?.kind === 'video' ? armed.media.desc : this.nextVideo();
    const amSlot = amd && amd.key !== mdKey ? this.mdPair.find(amd.key) : undefined;
    if (amd && amSlot?.ready && amSlot.busyUntil <= clock.now()) {
      if (amSlot.played) this.rewindAt(amSlot, amSlot.key, amd.loop);
      else this.media({ k: 'holdPaused', slot: amSlot.id });
    }
    if (amd && amSlot && hiddenWhileStopped(amd)) this.media({ k: 'vclear', slot: amSlot.id, key: amd.key });
  }

  /**
   * Pause the media slot holding `key` on its first frame (`apply` paused at 0 seeks there, and the
   * renderer gets that frame), at hub time `at` or now, unless by then it is live again or holds another
   * clip.
   */
  private rewindAt(slot: SlotMirror, key: string, loop: boolean, at?: number): void {
    const run = () => {
      if (slot.key !== key || !slot.ready || this.d.plans.live?.media.desc?.key === key) return;
      slot.played = false;
      this.media({
        k: 'apply',
        slot: slot.id,
        transport: { state: 'paused', startedAt: 0, positionMs: 0, loop },
      });
    };
    const delay = at === undefined ? 0 : at - clock.now();
    if (delay > 2) setTimeout(run, delay);
    else run();
  }

  private routeAudio(slot: SlotMirror, a: AudioRoute): void {
    this.media({ k: 'route', slot: slot.id, master: !!this.d.config()?.output.audioMaster, audio: a });
  }

  syncAudio(live: FramePlan, armed: FramePlan | undefined, state: LiveState): void {
    if (!this.d.config()?.output.audioMaster) return;
    // Clear-all fades audio out.
    if (state.black && !this.wasBlack) this.d.post({ t: 'audio', cmd: { k: 'fadeOut', ms: 500 } });
    this.wasBlack = state.black;

    const a = live.audio.desc;
    const key = a?.key ?? '';
    if (key !== this.prevAuLive) {
      const old = this.auPair.find(this.prevAuLive);
      if (old && state.black) this.pauseAt(old, live.audio.at + 520);
      else if (old && this.musicOn === this.prevAuLive) this.fadeMusic(old, live.audio.at);
      // One a video made wait is fading already.
      else if (old && this.musicFaded !== this.prevAuLive) this.pauseAt(old, live.audio.at);
      this.musicFaded = '';
      this.prevAuLive = key;
    }
    const protect = this.protectedKeys(this.auPair);
    const waiting =
      this.d.plans.waitingSound && this.d.plans.waitingSound.key !== key
        ? this.d.plans.waitingSound
        : undefined;
    const want = [
      a,
      waiting,
      armed?.audio.desc && armed.audio.desc.key !== key ? armed.audio.desc : undefined,
      this.d.plans.songAfter,
    ];
    for (const d of want) {
      if (
        !d ||
        this.auPair.find(d.key) ||
        this.d.arming.inflight.has(d.key) ||
        this.d.failures.errorBlocks(d.key)
      )
        continue;
      let slot = this.auPair.pick(d.key, protect, clock.now());
      if (!slot) {
        // What is live does not wait for the end of a fade; what is only armed does.
        if (d === a)
          slot = this.auPair.slots
            .filter((x) => !protect.includes(x.key))
            .sort((x, y) => x.busyUntil - y.busyUntil)[0];
        else this.syncWhenFree(this.auPair, protect, clock.now());
      }
      if (!slot) continue;
      this.d.arming.inflight.add(d.key);
      this.loadSlot(slot, d.key, d.hash, d.loop, false)
        .then(() => {
          this.d.arming.inflight.delete(d.key);
          this.d.failures.unavailable.delete(d.key);
          this.d.requestSync();
        })
        .catch((err: Error) => {
          this.d.arming.inflight.delete(d.key);
          this.d.failures.armFailed(d.key, err.message, slot.streamed || /timed out/.test(err.message));
        });
    }
    const slot = this.auPair.find(key);
    if (a && slot) {
      this.routeAudio(slot, a.audio);
      const waits = !!state.audio.content?.waits && a.state === 'paused';
      if (waits && this.musicOn === key) {
        this.fadeMusic(slot, live.audio.at);
        this.musicFaded = key;
      } else if (!waits) this.musicFaded = '';
      if (this.musicFaded !== key)
        this.apply(slot, { state: a.state, startedAt: a.startedAt, positionMs: a.positionMs, loop: a.loop });
    }
    const c = state.audio.content;
    this.musicOn = a?.state === 'playing' && c && (!c.slideOwned || c.fromCue !== undefined) ? key : '';
  }

  /** Music stops: it fades out from `at` on, and its slot is not another's before that is over. */
  private fadeMusic(slot: SlotMirror, at: number): void {
    const ms = this.d.config()?.audio?.musicFadeMs ?? MUSIC_FADE_MS;
    const from = Math.max(at, clock.now());
    slot.busyUntil = from + ms + 100;
    this.media({ k: 'pauseAt', slot: slot.id, at: from + ms, fadeFrom: from });
  }

  /** The element playing `key` ended: report it for the live item (the audio master only, once per play). */
  private onMediaEnded(key: string): void {
    if (!this.d.config()?.output.audioMaster) return;
    const live = this.d.plans.live;
    if (!live) return;
    const md = live.media.desc;
    if (md && md.kind === 'video' && key === md.key && md.state === 'playing' && !md.loop) {
      const id = `m|${md.key}|${md.startedAt}`;
      if (this.endedSent.has(id)) return;
      this.endedSent.add(id);
      // Queued by the link until a bus is up (review item 25).
      this.d.link.sendEvent({
        k: 'media.ended',
        cueIndex: md.cueIndex,
        at: clock.now(),
        startedAt: md.startedAt,
      });
      this.d.diagLog(`media.ended cue ${md.cueIndex}`);
      return;
    }
    const au = live.audio.desc;
    if (au && key === au.key && au.state === 'playing' && !au.loop) {
      const id = `a|${au.key}|${au.startedAt}`;
      if (this.endedSent.has(id)) return;
      this.endedSent.add(id);
      this.d.link.sendEvent({
        k: 'audio.ended',
        cueIndex: au.cueIndex,
        at: clock.now(),
        startedAt: au.startedAt,
      });
      this.d.diagLog(`audio.ended cue ${au.cueIndex}`);
    }
  }

  /** The ends the host replayed before the live plan was known, now that it is. */
  reportPending(): void {
    if (this.pendingEnded.length && this.d.link.mirror.ready) {
      const now = Date.now();
      for (const p of this.pendingEnded.splice(0))
        if (now - p.at < PENDING_ENDED_MS) this.onMediaEnded(p.key);
    }
  }
}

/**
 * An in-slide clip with "Hide while not playing" (`showWhenStopped: false`) shows no frame while the
 * reducer's state is not 'playing' (design/27 §8 "Output"); its slide's base has no poster either.
 */
function hiddenWhileStopped(md: MediaDesc): boolean {
  return md.inSlide?.showWhenStopped === false && md.state !== 'playing';
}
