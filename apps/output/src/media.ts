/**
 * <video> and <audio> elements of an output window, reused per slot (live and armed per layer).
 * Videos are preloaded to their first frame at arm time, started at the flip time, and deliver every
 * presented frame to the render worker as a VideoFrame via requestVideoFrameCallback.
 */

import type { Transport } from './host-protocol.ts';

export type { Transport };

export type MediaHost = {
  hubNow: () => number;
  getBlob: (hash: string) => Promise<Blob | undefined>;
  fileUrl: (hash: string) => string;
  onFrame?: (slot: number, frame: VideoFrame) => void;
  /** The slot's picture must leave the renderer (`vclear`), after every frame already delivered. */
  onClearFrame?: (slot: number) => void;
  onEnded?: (slot: MediaSlot) => void;
  onError?: (slot: MediaSlot, error: string) => void;
  log?: (msg: string) => void;
};

type RvfcVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (h: number) => void;
};

export class MediaSlot {
  key = '';
  hash = '';
  /** Increments with every new source, so stale callbacks are ignored. */
  gen = 0;
  url?: string;
  ready = false;
  loading?: Promise<void>;
  /** The slot must not be reassigned before this hub time (it is the outgoing side of a fade). */
  busyUntil = 0;
  transportSig = '';
  error?: string;
  /**
   * The browser refused to play it with sound, as nobody has clicked the window. Until somebody does, a video goes on muted
   * and an audio element, which has nothing to show, not at all.
   */
  soundBlocked = false;
  /** The transport while it is 'playing'. */
  private playing?: Transport;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private rvfc?: number;
  /**
   * Frames of this key are not delivered (design/27 §7.2: an in-slide clip cleared from its slide, or
   * hidden while not playing), until it plays again or another key loads.
   */
  private hiddenKey = '';
  /** A frame was delivered since the renderer's copy was last cleared. */
  private frameOut = false;

  readonly id: number;
  readonly el: HTMLMediaElement;
  private host: MediaHost;
  constructor(id: number, el: HTMLMediaElement, host: MediaHost) {
    this.id = id;
    this.el = el;
    this.host = host;
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    if (this.isVideo) {
      const v = el as HTMLVideoElement;
      v.playsInline = true;
      v.disablePictureInPicture = true;
    }
    el.addEventListener('ended', () => {
      if (!this.el.loop) this.host.onEnded?.(this);
    });
    el.addEventListener('error', () => {
      if (!this.key) return;
      this.error = this.el.error?.message || `media error ${this.el.error?.code ?? ''}`;
      this.host.onError?.(this, this.error);
    });
  }

  get isVideo(): boolean {
    return typeof HTMLVideoElement !== 'undefined'
      ? this.el instanceof HTMLVideoElement
      : (this.el as { tagName?: string }).tagName?.toLowerCase() === 'video';
  }

  /** Loads of this slot that failed, for diagnostics; reset when a load succeeds. */
  failedLoads = 0;

  /**
   * Load `hash` under `key` and preload to the first frame. Resolves when the first frame is available.
   * A load in progress or complete for the same key is shared; a failed one is forgotten, so the next
   * arm of that key tries again (review item 10: a slow NAS read must not poison the cue for the service).
   */
  load(key: string, hash: string, loop: boolean, muted: boolean): Promise<void> {
    if (this.key === key && this.loading) return this.loading;
    this.clearTimers();
    // A hide sent for this key before its load reached the slot still holds; any other is lifted.
    if (key !== this.hiddenKey) this.hiddenKey = '';
    this.key = key;
    this.hash = hash;
    this.ready = false;
    this.error = undefined;
    this.soundBlocked = false;
    this.playing = undefined;
    this.transportSig = '';
    const gen = ++this.gen;
    const el = this.el;
    el.pause();
    el.loop = loop;
    el.muted = muted;
    this.loading = (async () => {
      const blob = await this.host.getBlob(hash).catch(() => undefined);
      if (gen !== this.gen) return;
      if (this.url) URL.revokeObjectURL(this.url);
      this.url = blob ? URL.createObjectURL(blob) : undefined;
      el.src = this.url ?? this.host.fileUrl(hash);
      el.load();
      await waitFor(el, ['canplaythrough', 'canplay'], 20_000, () => el.readyState >= 3);
      if (gen !== this.gen) return;
      if (el.currentTime !== 0) {
        el.currentTime = 0;
        await waitFor(el, ['seeked'], 5000);
      }
      if (gen !== this.gen) return;
      this.ready = true;
      if (this.isVideo) {
        this.sendFrame();
        this.startFrameLoop(gen);
      }
    })();
    const loading = this.loading;
    loading.then(
      () => {
        if (gen === this.gen) this.failedLoads = 0;
      },
      (err: Error) => {
        if (gen !== this.gen) return;
        this.failedLoads++;
        this.error = err.message;
        // Forget the rejected promise: the slot keeps the key (so arm bookkeeping still finds it) but the
        // next load() starts over instead of returning the same rejection.
        this.loading = undefined;
        this.ready = false;
        this.host.onError?.(this, err.message);
      },
    );
    return loading;
  }

  /** Stop and forget the current source. */
  unload(): void {
    this.clearTimers();
    this.gen++;
    this.key = '';
    this.hash = '';
    this.hiddenKey = '';
    this.ready = false;
    this.soundBlocked = false;
    this.playing = undefined;
    this.loading = undefined;
    this.transportSig = '';
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = undefined;
  }

  get srcId(): string {
    return `${this.gen}`;
  }

  /** Apply a transport state; scheduled against hub time. Idempotent for an unchanged state. */
  apply(t: Transport): void {
    const sig = `${t.state}|${t.startedAt}|${t.positionMs}|${t.loop}`;
    if (sig === this.transportSig || !this.ready) return;
    this.transportSig = sig;
    this.playing = t.state === 'playing' ? t : undefined;
    this.clearTimers();
    if (t.state === 'playing') this.hiddenKey = '';
    this.el.loop = t.loop;
    const el = this.el;
    if (t.state === 'playing') {
      const start = () => {
        const dur = Number.isFinite(el.duration) ? el.duration : 0;
        let pos = Math.max(0, (this.host.hubNow() - t.startedAt) / 1000);
        if (dur > 0) pos = t.loop ? pos % dur : Math.min(pos, dur);
        if (Math.abs(el.currentTime - pos) > 0.25) el.currentTime = pos;
        this.play();
      };
      const delay = t.startedAt - this.host.hubNow();
      if (delay > 2) this.timers.push(setTimeout(start, delay));
      else start();
    } else {
      el.pause();
      if (t.state === 'paused') {
        const pos = t.positionMs / 1000;
        if (Math.abs(el.currentTime - pos) > 0.05) el.currentTime = pos;
      }
    }
  }

  /** Pause at hub time `at` (the outgoing side of a cut or a fade). */
  pauseAt(at: number): void {
    this.transportSig = '';
    this.playing = undefined;
    this.clearTimers();
    const delay = at - this.host.hubNow();
    if (delay > 2) this.timers.push(setTimeout(() => this.el.pause(), delay));
    else this.el.pause();
  }

  play(): void {
    const p = this.el.play();
    p?.catch((err: Error) => {
      if (err.name === 'AbortError') return;
      if (!this.el.muted) {
        // Autoplay with sound refused (no user activation): keep the picture going muted.
        this.host.log?.(`autoplay with sound refused (${err.message}); playing muted until a click`);
        this.el.muted = true;
        this.soundBlocked = true;
        this.error = 'The browser blocked sound. Click this screen once.';
        this.el.play().catch(() => undefined);
      }
    });
  }

  /** A sound that should be heard now is not. */
  get silenced(): boolean {
    return this.soundBlocked && !!this.playing;
  }

  /** Somebody clicked the window: what the browser held back is heard, from where it would be by now. */
  unblockSound(): void {
    if (!this.soundBlocked) return;
    this.soundBlocked = false;
    this.error = undefined;
    this.el.muted = false;
    if (!this.playing) return;
    this.transportSig = '';
    this.apply(this.playing);
  }

  /**
   * Take the slot's picture out of the renderer (design/27 §7.2 `vclear`): at hub time `at` (now when
   * absent) the renderer's frame is cleared, ordered after every frame already delivered, and no frame of
   * `key` is delivered again until it plays (`apply` playing) or another key loads. A later load, `apply`
   * or `pauseAt` cancels a pending one. The key may name a load that has not reached the slot yet.
   */
  hideFrames(key: string, at?: number): void {
    const run = () => {
      this.hiddenKey = key;
      if (!this.frameOut) return;
      this.frameOut = false;
      this.host.onClearFrame?.(this.id);
    };
    const delay = at === undefined ? 0 : at - this.host.hubNow();
    if (delay > 2) this.timers.push(setTimeout(run, delay));
    else run();
  }

  /** Post the current frame again (a restarted render worker has none for a paused video). */
  resendFrame(): void {
    if (this.ready && this.isVideo) this.sendFrame();
  }

  private sendFrame(): void {
    const v = this.el as HTMLVideoElement;
    if (!this.host.onFrame || v.readyState < 2 || !v.videoWidth) return;
    if (this.key && this.key === this.hiddenKey) return;
    try {
      this.deliver(new VideoFrame(v, { timestamp: Math.round(v.currentTime * 1e6) }));
    } catch {
      /* frame not available yet */
    }
  }

  private deliver(frame: VideoFrame): void {
    if (!this.host.onFrame || (this.key && this.key === this.hiddenKey)) {
      frame.close();
      return;
    }
    this.frameOut = true;
    this.host.onFrame(this.id, frame);
  }

  private startFrameLoop(gen: number): void {
    const v = this.el as RvfcVideo;
    if (this.rvfc !== undefined) v.cancelVideoFrameCallback?.(this.rvfc);
    if (!v.requestVideoFrameCallback) {
      // Fallback: poll on timeupdate-ish cadence.
      const tick = () => {
        if (gen !== this.gen) return;
        if (!v.paused) this.sendFrame();
        setTimeout(tick, 16);
      };
      tick();
      return;
    }
    const cb = (_now: number, meta: { mediaTime: number }) => {
      if (gen !== this.gen) return;
      if (this.host.onFrame && v.videoWidth && !(this.key && this.key === this.hiddenKey)) {
        try {
          this.deliver(new VideoFrame(v, { timestamp: Math.round(meta.mediaTime * 1e6) }));
        } catch {
          /* skip */
        }
      }
      this.rvfc = v.requestVideoFrameCallback!(cb);
    };
    this.rvfc = v.requestVideoFrameCallback(cb);
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  droppedFrames(): number {
    const v = this.el as HTMLVideoElement;
    return this.isVideo && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().droppedVideoFrames : 0;
  }
}

function waitFor(
  el: HTMLMediaElement,
  events: string[],
  timeoutMs: number,
  already?: () => boolean,
): Promise<void> {
  if (already?.()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (err?: Error) => {
      clearTimeout(timer);
      for (const e of events) el.removeEventListener(e, ok);
      el.removeEventListener('error', fail);
      if (err) reject(err);
      else resolve();
    };
    const ok = () => done();
    const fail = () => done(new Error(el.error?.message || 'media failed to load'));
    const timer = setTimeout(() => {
      // Loaded enough to show the first frame: carry on rather than fail the arm.
      if (el.readyState >= 2) done();
      else done(new Error(`media load timed out (${events.join('/')})`));
    }, timeoutMs);
    for (const e of events) el.addEventListener(e, ok);
    el.addEventListener('error', fail);
  });
}

/**
 * Two slots per layer. Picks the slot for a key: the one already holding it, else one that holds neither
 * the live nor the armed key and is not busy fading out. Generic so the link worker can run the same
 * rules on its mirror of the host's media slots.
 */
export class SlotPair<S extends { key: string; busyUntil: number } = MediaSlot> {
  readonly slots: [S, S];
  constructor(slots: [S, S]) {
    this.slots = slots;
  }

  find(key: string): S | undefined {
    return key ? this.slots.find((s) => s.key === key) : undefined;
  }

  pick(key: string, protect: string[], now: number): S | undefined {
    const have = this.find(key);
    if (have) return have;
    const free = this.slots.filter((s) => !protect.includes(s.key) || !s.key);
    const notBusy = free.filter((s) => s.busyUntil <= now);
    return notBusy.find((s) => !s.key) ?? notBusy[0];
  }
}
