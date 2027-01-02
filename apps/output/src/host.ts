import { AudioEngine, type SourceHandle } from '@ordo/audio';
import { requestPersistence } from '@ordo/cache';
import {
  type BusEndpoint,
  type SupervisorClock,
  Supervisor,
  acceptPorts,
  appEnv,
  broadcastEndpoint,
  fileUrl,
  isShowWindow,
  SHOW_MOVING,
  operatorOrigin,
  requestPort,
  setApiRoom,
  setFilesBase,
  windowEndpoint,
} from '@ordo/client';
import type { Rgba } from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import type {
  AssetDetail,
  AssetToMain,
  BitmapCountsMsg,
  DrawingSwitches,
  FromRender,
  ToAsset,
  ToRender,
} from '@ordo/renderer';
import { vframeClock } from '@ordo/renderer/frame-ring.ts';
import { MOTION_SLOT_FIRST, MOTION_SLOTS } from '@ordo/renderer/compositor.ts';
import { goCounterBuffer } from '@ordo/renderer/go-counter.ts';
import { Diagnostics } from './diagnostics.ts';
import {
  type AudioCommand,
  type ChaosHooks,
  type HostStatus,
  type LinkToMain,
  type LinkView,
  type MainToLink,
  type MediaCommand,
  type MediaEvent,
  RENDER_DEAD_AFTER_MS,
  type WorkerName,
  type WorkerStat,
} from './host-protocol.ts';

type ProbeMsg = Extract<LinkToMain, { t: 'probe' }>;
/** A worker's answer to `bitmapCounts` (render: `held`; asset: `cached`). */
type BitmapAnswer = Extract<FromRender | AssetToMain, { t: 'bitmapCounts' }>;
import { MediaSlot } from './media.ts';
import { ProgramSender } from './program.ts';
import { HOLD_BACKUP_ON, HoldBackup, holdContext } from './hold-canvas.ts';
import { snapshotRequest } from './snapshot-rate.ts';
import { RELOAD_WINDOW_MS, planReload } from './reload.ts';
import { svgBitmap } from './svg.ts';
import {
  type LinkTraceSnapshot,
  type PictureSwitch,
  type RingSnapshot,
  unhandled,
} from './picture-contract.ts';
import { linkInit } from './link-init.ts';
import { shouldRestart } from './picture-gate.ts';
import { onGaveUp, planWire } from './wire-plan.ts';
import { MotionHost, type MotionWorkerLike, motionSize } from './motion-host.ts';
import { PrepareHost, type PrepareWorkerLike } from './prepare-host.ts';
import type { ArmHSwitches } from './switches.ts';
import { PairEndpoint } from './pair-bus.ts';

type HoldReason = 'lost' | 'restart' | 'silent' | 'gpu';

export type HostOptions = {
  canvas: HTMLCanvasElement;
  hold: HTMLCanvasElement;
  mediaBox: HTMLElement;
  width: number;
  height: number;
  testMode: boolean;
  forceCanvas2d: boolean;
  /** WebGPU even on a software adapter (`?renderer=webgpu`, tests). */
  allowFallbackAdapter?: boolean;
  /** The URL's drawing switches (switches.ts), for the asset worker's init. */
  drawing?: DrawingSwitches;
  /** B1 `?picture=off` (switches.ts, test mode): carried to the link worker's init; absent or 'on': pictures on. */
  picture?: PictureSwitch;
  /** Arm H's test-mode toggles (switches.ts `?h=`): carried to the link worker's init. */
  armH?: ArmHSwitches;
  /** Track H (H2): start the prepare worker (switches.ts `prepareAway`: `PREPARE_AWAY_ON`, `?prepare=` in test mode). */
  prepareAway?: boolean;
  /** `?motion=force` (switches.ts, test mode): generated backgrounds move on a software GPU too. */
  forceMotion?: boolean;
  /** Paired room computer session id (`?pair=<id>`): receives live show over PairEndpoint. */
  pairId?: string;
  /** Called when the speaker ends or disconnects the paired session. */
  onPairEnded?: () => void;
  /** The browser keeps the window silent until somebody clicks it (a show says so), or no longer does. */
  onSoundBlocked?: (blocked: boolean) => void;
};

const RELOAD_KEY = 'ordo.output.reloads';
const RELOAD_REASON_KEY = 'ordo.output.reloadReason';
/**
 * A hold comes down after this long even if nobody lowered it. Longer than the link's REBUILD_MAX_MS
 * (15 s, after which a stuck rebuild restarts the renderer): a 'lost' hold must outlive a slow WebGPU
 * rebuild, or the lost canvas (white) would show between the two limits (review F5). While a loss has
 * not been restored at all the hold stays up to HOLD_LOST_MAX_MS.
 */
/** Music that comes back after a fade is whole again this soon: no click, and nobody waits for it. */
const SOUND_BACK_MS = 300;
const HOLD_MAX_MS = 20_000;
const HOLD_LOST_MAX_MS = 30_000;
/** No heartbeat from the render worker for this long: cover the screen with the hold until it beats again. */
const RENDER_SILENT_MS = 200;
/** Video frames are not posted to a render worker that has been silent this long (it may be dead). */
const VFRAME_SILENT_MS = 600;
/**
 * The hold image is a copy at half the output's resolution, never below 640x360 (a 640x360 copy upscaled
 * 6x at 4K is a visible blur, review F6); the worker's createImageBitmap copy costs about the same.
 */
export function snapshotSize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(640, Math.round(width / 2) & ~1);
  const h = Math.max(360, Math.round((w * height) / Math.max(1, width)) & ~1);
  return { width: w, height: h };
}
/**
 * The hold canvas's own size (deepen round 2, d2-MEM): the size of the copy it shows (`snapshotSize`, half the
 * output's), stretched to the screen by its CSS as it was by the copy's draw. At 3840 a hold canvas of the output's
 * size held 33 MB for a 1920 x 1080 copy; at the copy's size it holds 8 MB, and the copy is drawn 1:1.
 */
export function holdSize(width: number, height: number): { width: number; height: number } {
  return snapshotSize(width, height);
}
/**
 * HOLD_BACKUP_ON: the hold canvas lost its context, so the GPU process is gone and the output canvas shows nothing
 * either: the hold goes up at once ('gpu'), a frame or more before the render worker's own `lost` arrives (measured
 * 60-110 ms after the crash, the hold canvas's event 15-25 ms after it; the one screen frame between was black). It
 * comes down by itself after this long: by then the worker's `lost` holds the screen (down on its `restored`).
 */
const GPU_HOLD_MS = 1000;
/** A rebuilt device must draw this long without another loss before the hold comes down. */
const RESTORE_PROBATION_MS = 750;
/** Media events kept for replay to a restarted link worker (unacknowledged by the current one). */
const MEDIA_REPLAY_MAX = 64;
const MEDIA_REPLAY_MS = 120_000;

/**
 * A supervisor clock that does not count main-thread stalls: each tick advances it by at most 500 ms,
 * so a frozen main thread (whose heartbeat messages are merely queued) never makes healthy workers look
 * dead. A dead worker still misses heartbeats for real time once the main thread runs.
 */
function stallTolerantClock(): SupervisorClock {
  let virt = Date.now();
  let last = performance.now();
  const advance = () => {
    const p = performance.now();
    virt += Math.min(Math.max(0, p - last), 500);
    last = p;
    return virt;
  };
  return {
    now: advance,
    setInterval: (fn, ms) =>
      setInterval(() => {
        advance();
        fn();
      }, ms),
    clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
  };
}

/**
 * The output window's main thread (design/25 "a main thread hosts; it does not compute"): the canvas and
 * its hold, media elements and requestVideoFrameCallback, the audio engine, the program-view peer
 * connection, the diagnostics overlay, the opener's ports, and a supervisor of the link, render and asset
 * workers. All decisions are the link worker's; this class executes its commands.
 */
export class OutputHost {
  /** Track H (H2): the prepare worker while the switch is on. */
  private prepare: PrepareHost | undefined;
  /** The worker that moves generated backgrounds (design/32), started with the first one. */
  private readonly motion: MotionHost;
  readonly diag: Diagnostics;
  readonly sup: Supervisor;
  private program: ProgramSender;
  private slots: MediaSlot[] = [];
  /** The link's generation of each slot's current load (`load.gen`); its video frames carry it. */
  private slotGens = new Int32Array(6).fill(-1);
  /**
   * The hub time of media time 0 of each slot's transport while it is 'playing' (`apply`; NaN otherwise):
   * the clock its video frames are presented by (design/27 §7.2 frame selection).
   */
  private slotStarts = new Float64Array(6).fill(Number.NaN);
  private engine?: AudioEngine;
  private engineStarted = false;
  private master = false;
  private soundBlocked = false;
  private handles = new Map<HTMLMediaElement, SourceHandle>();
  /** Fades of one slot's sound that have not begun. */
  private fadeTimers = new Map<MediaSlot, ReturnType<typeof setTimeout>>();
  private hubOffset = 0;
  /**
   * O46 (Q167): the GO counter the link worker writes and the render worker reads at its frames, one buffer for every
   * worker generation; undefined when this window is not cross-origin isolated (`go-counter.ts`).
   */
  private readonly goCounter = goCounterBuffer();
  private pendingBlob = new Map<string, { blob?: Blob; url: string }>();

  private view?: LinkView;
  private coverEl?: HTMLCanvasElement;
  private compositor?: 'webgpu' | '2d';
  private renderNote?: string;
  private fatal?: string;
  /** Why this window cannot go on by itself (`fail`), for the diagnostics overlay. */
  private stopped?: string;
  private pendingCanvas?: HTMLCanvasElement;
  private holdReasons = new Set<HoldReason>();
  private holdSince = 0;
  /** The hold canvas holds a copy of a frame (painted on the main thread from each snapshot). */
  private holdPainted = false;
  /** The slide cue of the frame on the hold canvas (-1 none). */
  private holdCue = -1;
  private holdCtx?: CanvasRenderingContext2D | null;
  /** HOLD_BACKUP_ON: the hold's pixels as bytes, for a hold canvas that loses its context (a GPU process crash). */
  private holdBackup = new HoldBackup();
  /** The hold canvases whose `contextlost` is listened to (one listener each). */
  private holdWatched = new WeakSet<HTMLCanvasElement>();
  private restoredAt = 0;
  /** A device rebuild finished: the hold comes down on the rebuilt compositor's first frame copy. */
  private restoredSnapPending = false;
  /** A device loss the renderer has not reported restored yet. */
  private lostPending = false;
  /** One pending lower per reason: lowering 'lost' is never cancelled by raising 'silent' (review F3). */
  private lowerTimers = new Map<HoldReason, ReturnType<typeof setTimeout>>();
  private renderBeat = performance.now();
  private lastHoldCheck = performance.now();
  private mediaSeq = 0;
  private mediaUnacked: { n: number; ev: MediaEvent; at: number }[] = [];
  private reloadRefused?: { at: number; text: string };
  private mainLongTasks = 0;
  private rafTicks = 0;
  private logBuffer: string[] = [];
  private gens: Record<WorkerName, number> = { link: 0, render: 0, asset: 0 };
  private wireQueued = false;
  /** Workers restarted since the last wire: only their channels are remade. */
  private wireDirty = new Set<WorkerName>();

  // Fallback bus carriers
  private readonly outputId: string;
  private readonly token: string;
  private readonly room?: string;
  private readonly pairId?: string;
  private readonly operatorOrigin: string;
  private bridgeMain?: MessagePort;
  private winEp?: BusEndpoint;
  private pairEp?: PairEndpoint;
  private pendingBusPort?: MessagePort;
  private openerClosedSent = false;
  /** Whether the window was opened by the operator; Chrome nulls window.opener once that tab closes. */
  private readonly hadOpener = !!window.opener;

  private opts: HostOptions;
  constructor(opts: HostOptions) {
    this.opts = opts;
    const env = appEnv();
    this.outputId = env.outputId ?? 'unknown';
    this.token = env.token ?? '';
    this.room = env.room;
    this.pairId = opts.pairId;
    if (this.pairId) setFilesBase(`${API_PREFIX}/pair/${encodeURIComponent(this.pairId)}/files/`);
    setApiRoom(env.room);
    this.operatorOrigin = operatorOrigin(env);
    this.diag = new Diagnostics(
      () => ({
        ...(this.stopped ? { stopped: this.stopped } : {}),
        ...(this.view?.diag ?? { status: 'starting…' }),
      }),
      () => this.view?.log ?? [],
    );
    this.program = new ProgramSender((msg) => this.toLink({ t: 'hubSend', msg }));
    this.program.onActiveChange = () => this.updateSnapshotRate();

    const mk = (id: number, video: boolean): MediaSlot => {
      const el = document.createElement(video ? 'video' : 'audio');
      el.muted = true;
      opts.mediaBox.appendChild(el);
      return new MediaSlot(id, el, {
        hubNow: () => Date.now() + this.hubOffset,
        getBlob: async (h) => this.pendingBlob.get(h)?.blob,
        fileUrl: (h) => this.pendingBlob.get(h)?.url ?? fileUrl(h),
        onFrame: video
          ? (slot, frame) =>
              this.toRender(
                {
                  t: 'vframe',
                  slot,
                  frame,
                  gen: this.slotGens[slot] ?? -1,
                  ...vframeClock(this.slots[slot]!.el, this.slotStarts[slot] ?? Number.NaN),
                },
                [frame],
              )
          : undefined,
        // On the same channel as the frames, so the renderer clears after every frame already sent.
        onClearFrame: video ? (slot) => this.toRender({ t: 'vclear', slot }) : undefined,
        onEnded: (s) => this.mediaEvent({ k: 'ended', slot: s.id, key: s.key }),
        onError: (s, e) => this.mediaEvent({ k: 'error', slot: s.id, key: s.key, error: e }),
        log: (m) => this.log(m),
      });
    };
    this.slots = [mk(0, true), mk(1, true), mk(2, true), mk(3, true), mk(4, false), mk(5, false)];

    this.motion = new MotionHost({
      make: () =>
        new Worker(new URL('./motion.worker.ts', import.meta.url), {
          type: 'module',
          name: 'ordo-motion',
        }) as unknown as MotionWorkerLike,
      ...motionSize(opts.width, opts.height),
      force: opts.forceMotion === true,
      toRender: (motion) => this.toRender({ t: 'ports', motion }, [motion]),
      clear: () => {
        for (let i = 0; i < MOTION_SLOTS; i++) this.toRender({ t: 'vclear', slot: MOTION_SLOT_FIRST + i });
      },
      log: (line) => this.log(line),
    });

    this.sup = new Supervisor(stallTolerantClock());
    this.sup.on('restart', ({ name, generation, reason }) => {
      this.log(`worker ${name} restarted (generation ${generation}): ${reason}`);
    });
    this.sup.on('gaveUp', ({ name, reason }) => {
      onGaveUp(name as WorkerName, reason, {
        log: (l) => this.log(l),
        fatal: (n, r) => this.fail(`the ${n} worker keeps failing: ${r}`),
        revive: (n) => this.sup.revive(n),
        after: (ms, fn) => void setTimeout(fn, ms),
      });
    });
  }

  // ---------------------------------------------------------------- startup

  start(): void {
    // Track H (H2): the prepare worker, only while the switch is on (off: nothing is constructed).
    this.prepare = PrepareHost.start(
      this.opts.prepareAway === true,
      () =>
        new Worker(new URL('./prepare.worker.ts', import.meta.url), {
          type: 'module',
          name: 'ordo-prepare',
        }) as unknown as PrepareWorkerLike,
      undefined,
      // Review live-1: the asset worker is told, so what waits on the dead worker falls back at once.
      () => this.sup.worker<Worker>('asset')?.postMessage({ t: 'prepareGone' } satisfies ToAsset),
    );
    this.sup.add({
      name: 'link',
      deadAfterMs: 4000,
      create: () =>
        new Worker(new URL('./link.worker.ts', import.meta.url), { type: 'module', name: 'ordo-link' }),
      start: (w, gen) => this.startLink(w, gen),
    });
    this.sup.add({
      name: 'render',
      deadAfterMs: RENDER_DEAD_AFTER_MS,
      create: () =>
        new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module', name: 'ordo-render' }),
      start: (w, gen) => this.startRender(w, gen),
      // The hold (a main-thread copy of the last frame) is on screen before the worker is terminated.
      stop: () => this.raiseHold('restart'),
    });
    this.sup.add({
      name: 'asset',
      deadAfterMs: 5000,
      create: () =>
        new Worker(new URL('./asset.worker.ts', import.meta.url), { type: 'module', name: 'ordo-asset' }),
      start: (w, gen) => this.startAsset(w, gen),
    });
    for (const n of ['link', 'render', 'asset'] as const) this.wireDirty.add(n);
    this.wire();

    // Fallback-bus ports from the opener (the operator's worker then talks to the link worker directly).
    acceptPorts(this.operatorOrigin, (port) => {
      const link = this.sup.worker<Worker>('link');
      if (link) link.postMessage({ t: 'busPort', port } satisfies MainToLink, [port]);
      else this.pendingBusPort = port;
    });
    void requestPersistence();

    // Main-thread watchdog tick: the link worker measures the gaps (health.mainThreadStallMs).
    // The same tick checks the opener: a closed operator tab is noticed within a tick, which keeps the
    // output's exit from the fallback bus prompt even when the window's timers are throttled.
    setInterval(() => {
      this.toLink({ t: 'tick' });
      this.watchOpener();
    }, 250);
    // Review live-8: the render worker's flip timer draws no frame while the window is hidden.
    document.addEventListener('visibilitychange', () =>
      this.toRender({ t: 'visibility', hidden: document.visibilityState === 'hidden' }),
    );
    setInterval(() => this.sendStatus(), 500);
    setInterval(() => this.checkHold(), 50);
    const raf = () => {
      this.rafTicks++;
      requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
    this.observeLongTasks();
  }

  private startLink(w: Worker, gen: number): void {
    this.gens.link = gen;
    w.onmessage = (ev: MessageEvent<LinkToMain | { __ordo?: string }>) => {
      const d = ev.data as LinkToMain & { __ordo?: string };
      if (d.__ordo) return;
      if (this.sup.worker('link') !== w) return; // a message from a worker being replaced
      this.onLink(d);
    };
    // The legacy relay of window.postMessage from the opener, on a fresh channel per link generation.
    const bridge = new MessageChannel();
    this.bridgeMain?.close();
    this.bridgeMain = bridge.port1;
    this.attachBridge(bridge.port1);
    const busPort = this.pendingBusPort;
    this.pendingBusPort = undefined;
    let reloadReason: string | undefined;
    try {
      reloadReason = sessionStorage.getItem(RELOAD_REASON_KEY) ?? undefined;
      if (gen === 0) sessionStorage.removeItem(RELOAD_REASON_KEY);
    } catch {
      /* storage blocked */
    }
    const moves = new URLSearchParams(location.search).get(SHOW_MOVING);
    const init = linkInit({
      outputId: this.outputId,
      token: this.token,
      room: this.room,
      width: this.opts.width,
      height: this.opts.height,
      testMode: this.opts.testMode,
      generation: gen,
      bridge: bridge.port2,
      busPort,
      reloadReason,
      picture: this.opts.picture,
      armH: this.opts.armH,
      goCounter: this.goCounter,
      arm: this.opts.drawing?.arm,
      show: isShowWindow(),
      moving: moves === '1',
      still: moves === '0',
      pairId: this.pairId,
    });
    w.postMessage(init, busPort ? [bridge.port2, busPort] : [bridge.port2]);
    if (this.openerClosedSent) w.postMessage({ t: 'opener', closed: true } satisfies MainToLink);
    // What the media elements did is in the first status the link receives (review 2026-11-04 item 2):
    // a clip that ended while no link worker was alive is still reported by the new one.
    w.postMessage({ t: 'host', status: this.status(false) } satisfies MainToLink);
    // Media events the previous generation never acknowledged (it died with them queued) are replayed.
    const now = Date.now();
    this.mediaUnacked = this.mediaUnacked.filter((u) => now - u.at < MEDIA_REPLAY_MS);
    for (const u of this.mediaUnacked)
      w.postMessage({ t: 'media', ev: u.ev, n: u.n, replay: true } satisfies MainToLink);
    if (gen > 0) {
      // The bus port died with the old worker: ask the operator for a new one (the relay works meanwhile).
      requestPort(this.operatorOrigin, this.outputId);
      this.scheduleWire('link');
    }
  }

  private startRender(w: Worker, gen: number): void {
    this.gens.render = gen;
    this.renderBeat = performance.now();
    w.onmessage = (ev: MessageEvent<FromRender | { __ordo?: string }>) => {
      const d = ev.data as FromRender & { __ordo?: string };
      if (this.sup.worker('render') !== w) {
        // A worker being replaced: its frame copies are of no use.
        if ((d as { t?: string }).t === 'snapshot') (d as { bitmap: ImageBitmap }).bitmap.close();
        return;
      }
      if (d.__ordo) {
        if (d.__ordo === 'hb') this.renderBeat = performance.now();
        return;
      }
      this.onRender(d);
    };
    let target = this.opts.canvas;
    if (gen > 0) {
      // The old worker took its canvas with it: cover the screen with the last frame, give the new
      // worker a fresh canvas, show it once the link worker has re-armed the live content.
      this.raiseHold('restart');
      this.holdReasons.delete('silent');
      // A device loss the old worker never recovered from died with it: the new worker has a fresh
      // device, so that reason must not keep the hold up past the re-arm (it is lowered on `covered`).
      this.holdReasons.delete('lost');
      this.lowerTimers.delete('lost');
      this.lostPending = false;
      this.restoredSnapPending = false;
      const c = document.createElement('canvas');
      c.className = this.opts.canvas.className;
      // The same element id (as replaceCanvas): what reads the output canvas by it finds the new one.
      c.id = this.opts.canvas.id;
      c.width = this.opts.width;
      c.height = this.opts.height;
      this.pendingCanvas = c;
      target = c;
    }
    const offscreen = target.transferControlToOffscreen();
    const init: ToRender = {
      t: 'init',
      canvas: offscreen,
      width: this.opts.width,
      height: this.opts.height,
      testPixel: this.opts.testMode,
      forceCanvas2d: this.opts.forceCanvas2d,
      allowFallbackAdapter: this.opts.allowFallbackAdapter,
      clear: { r: 0, g: 0, b: 0, a: 1 },
      clockOffset: this.hubOffset,
      ...(this.goCounter ? { goCounter: this.goCounter } : {}),
      ...(this.opts.drawing?.arm === 'wait' ? { arm: 'wait' as const } : {}),
      ...(this.opts.drawing?.flip === 'raf' ? { flip: 'raf' as const } : {}),
    };
    w.postMessage(init, [offscreen]);
    // Review live-8: whether the window is hidden, for each (re)started render worker (its flip timer reads it).
    w.postMessage({ t: 'visibility', hidden: document.visibilityState === 'hidden' } satisfies ToRender);
    if (gen > 0) this.scheduleWire('render');
    this.motion.renderStarted();
  }

  private startAsset(w: Worker, gen: number): void {
    this.gens.asset = gen;
    // The worker's only request of the window: an SVG it cannot decode (design/14 "Pictures").
    w.onmessage = (ev: MessageEvent<AssetToMain | { __ordo?: string }>) => {
      const d = ev.data as AssetToMain & { __ordo?: string };
      if (d.__ordo) return;
      if (d.t === 'bitmapCounts') {
        if (this.sup.worker('asset') === w) this.onBitmapCounts(d);
        return;
      }
      if (d.t !== 'svgRaster') return;
      void this.drawSvg(w, d);
    };
    const init: ToAsset = {
      t: 'init',
      width: this.opts.width,
      height: this.opts.height,
      token: this.token,
      apiPrefix: this.pairId ? `${API_PREFIX}/pair/${encodeURIComponent(this.pairId)}` : API_PREFIX,
      ...(this.opts.drawing ? { drawing: this.opts.drawing } : {}),
      ...(this.opts.testMode ? { testMode: true } : {}),
    };
    // Track H (H2): a fresh channel to the prepare worker for each start (none while the switch is off).
    const prepare = this.prepare?.portForAsset();
    if (prepare) init.prepare = prepare;
    w.postMessage(init, prepare ? [prepare] : []);
    if (gen > 0) this.scheduleWire('asset');
  }

  /**
   * Draw an SVG for the asset worker (svg.ts) and hand the bitmap over. A legacy library's SVG without the
   * still the uploading client draws now; logged, as it costs this thread the draw.
   */
  private async drawSvg(w: Worker, req: Extract<AssetToMain, { t: 'svgRaster' }>): Promise<void> {
    const t0 = performance.now();
    let bitmap: ImageBitmap | undefined;
    let error: string | undefined;
    try {
      bitmap = await svgBitmap(req.blob);
    } catch (e) {
      error = (e as Error).message || String(e);
    }
    if (this.sup.worker('asset') !== w) {
      bitmap?.close();
      return;
    }
    this.log(
      bitmap
        ? `drew SVG ${req.hash.slice(0, 8)} for the asset worker (${bitmap.width}x${bitmap.height}, ${Math.round(performance.now() - t0)} ms)`
        : `could not draw SVG ${req.hash.slice(0, 8)}: ${error}`,
    );
    const answer: ToAsset = { t: 'svgRaster', id: req.id, bitmap, error };
    w.postMessage(answer, bitmap ? [bitmap] : []);
  }

  /** Two workers restarted in one turn give one wire with the union of their channels. */
  private scheduleWire(...names: WorkerName[]): void {
    for (const n of names) this.wireDirty.add(n);
    if (this.wireQueued) return;
    this.wireQueued = true;
    queueMicrotask(() => {
      this.wireQueued = false;
      this.wire();
    });
  }

  /**
   * Fresh channels between the workers (asset↔render, link↔render, link↔asset), sent to each. Runs at
   * startup and after any worker restart, so arming never crosses the main thread. Only the channels with a
   * restarted end are remade (wire-plan.ts): an asset restart keeps link↔render, so a flipCue or its ack in
   * flight is not lost. A worker missing (the Supervisor gave it up) keeps the restarts pending: its next
   * start wires the union. The link always hears of the wire, with the generations, in the same message.
   */
  private wire(): void {
    const link = this.sup.worker<Worker>('link');
    const render = this.sup.worker<Worker>('render');
    const asset = this.sup.worker<Worker>('asset');
    if (!link || !render || !asset) return;
    const ch = new Set(planWire(this.wireDirty));
    this.wireDirty.clear();
    if (!ch.size) return;
    const ar = ch.has('ar') ? new MessageChannel() : undefined;
    const lr = ch.has('lr') ? new MessageChannel() : undefined;
    const la = ch.has('la') ? new MessageChannel() : undefined;
    // Asset first, render, link last: the link then watches the new asset worker before it re-issues the jobs.
    if (ar || la) {
      const m: ToAsset = {
        t: 'ports',
        ...(ar ? { render: ar.port1 } : {}),
        ...(la ? { link: la.port2 } : {}),
      };
      asset.postMessage(m, [...(ar ? [ar.port1] : []), ...(la ? [la.port2] : [])]);
    }
    if (ar || lr) {
      const m: ToRender = {
        t: 'ports',
        ...(ar ? { asset: ar.port2 } : {}),
        ...(lr ? { link: lr.port2 } : {}),
      };
      render.postMessage(m, [...(ar ? [ar.port2] : []), ...(lr ? [lr.port2] : [])]);
    }
    const m: MainToLink = {
      t: 'ports',
      ...(lr ? { render: lr.port1 } : {}),
      ...(la ? { asset: la.port1 } : {}),
      gens: { ...this.gens },
    };
    link.postMessage(m, [...(lr ? [lr.port1] : []), ...(la ? [la.port1] : [])]);
  }

  // ---------------------------------------------------------------- fallback bus relay

  /** Send a clicker key or control message back to the speaker's Decks tab when paired. */
  sendPairControl(m: unknown): void {
    this.pairEp?.sendRaw(m);
  }

  /** Relay the opener's window.postMessage bus to the link worker (legacy carrier). */
  private attachBridge(port: MessagePort): void {
    // The previous generation's relay goes first, also when the opener is already gone (review item 29).
    this.winEp?.close();
    this.winEp = undefined;
    const eps: BusEndpoint[] = [];
    if (this.pairId) {
      this.pairEp?.close();
      this.pairEp = new PairEndpoint(this.pairId, () => this.opts.onPairEnded?.());
      eps.push(this.pairEp);
    } else {
      if (this.openerAlive()) {
        eps.push(windowEndpoint(() => window.opener as Window | null, this.operatorOrigin));
      }
      if (
        typeof BroadcastChannel !== 'undefined' &&
        (!appEnv().domain || this.operatorOrigin === location.origin)
      ) {
        eps.push(broadcastEndpoint(`ordo-bus-${this.outputId}`));
      }
    }
    if (!eps.length) return;
    for (const ep of eps) {
      ep.onMessage((m) => {
        try {
          port.postMessage(m);
        } catch {
          /* closed */
        }
      });
    }
    port.onmessage = (ev) => {
      for (const ep of eps) {
        try {
          ep.post(ev.data);
        } catch {
          /* closed */
        }
      }
    };
    this.winEp = {
      kind: 'window',
      alive: () => eps.some((ep) => ep.alive()),
      post: (m) => {
        for (const ep of eps) ep.post(m);
      },
      onMessage: (fn) => {
        const unsubs = eps.map((ep) => ep.onMessage(fn));
        return () => {
          for (const u of unsubs) u();
        };
      },
      close: () => {
        for (const ep of eps) ep.close();
      },
    };
  }

  private openerAlive(): boolean {
    try {
      const op = window.opener as Window | null;
      return !!op && !op.closed;
    } catch {
      return false;
    }
  }

  private watchOpener(): void {
    if (this.openerClosedSent) return;
    if (!this.hadOpener) return;
    if (!this.openerAlive()) {
      this.openerClosedSent = true;
      this.log('opener closed');
      this.toLink({ t: 'opener', closed: true });
      // The relay has nobody to talk to: release its window listener (after a moment, so a message the
      // operator posted on its way out, `fallback.hub` on pagehide, is still relayed).
      const ep = this.winEp;
      setTimeout(() => {
        ep?.close();
        if (this.winEp === ep) this.winEp = undefined;
      }, 2000);
    }
  }

  // ---------------------------------------------------------------- messages

  private toLink(m: MainToLink, transfer: Transferable[] = []): void {
    try {
      this.sup.worker<Worker>('link')?.postMessage(m, transfer);
    } catch {
      /* restarting */
    }
  }

  private toRender(m: ToRender, transfer: Transferable[] = []): void {
    const w = this.sup.worker<Worker>('render');
    // A frame posted to a dead worker is never closed (review item 29): while the renderer is silent (it
    // may be dead, not yet restarted), frames are closed here; a restarted one gets the current frame.
    if (!w || (m.t === 'vframe' && performance.now() - this.renderBeat > VFRAME_SILENT_MS)) {
      if (m.t === 'vframe') m.frame.close();
      return;
    }
    try {
      w.postMessage(m, transfer);
    } catch {
      if (m.t === 'vframe') m.frame.close();
    }
  }

  /** Media events are kept until the link acknowledges them, and replayed to a restarted link worker. */
  private mediaEvent(ev: MediaEvent): void {
    const n = ++this.mediaSeq;
    this.mediaUnacked.push({ n, ev, at: Date.now() });
    if (this.mediaUnacked.length > MEDIA_REPLAY_MAX) this.mediaUnacked.shift();
    this.toLink({ t: 'media', ev, n });
  }

  /**
   * This window cannot go on by itself. The screen keeps its last picture (black before the first one): the reason
   * is for the operator (health) and the diagnostics overlay, never for the people in front of the screen.
   */
  fail(reason: string): void {
    this.stopped = reason;
    this.fatal = 'This screen has stopped working. Relaunch it.';
    console.error(`[ordo] ${reason}`);
    this.log(reason);
  }

  log(line: string): void {
    this.diag.log(line);
    this.logBuffer.push(line);
    if (this.logBuffer.length > 50) this.logBuffer.shift();
  }

  /** A canvas of one colour over the picture, letterboxed as the picture is. */
  private cover(color: Rgba | null): void {
    const el = (this.coverEl ??= document.createElement('canvas'));
    if (!color) {
      el.remove();
      return;
    }
    el.className = 'screen cover';
    el.width = 16;
    el.height = 9;
    const c = el.getContext('2d');
    if (c) {
      const byte = (v: number) => Math.round(v * 255);
      c.fillStyle = '#000';
      c.fillRect(0, 0, 16, 9);
      c.fillStyle = `rgba(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)}, ${color.a})`;
      c.fillRect(0, 0, 16, 9);
    }
    if (!el.isConnected) document.body.appendChild(el);
  }

  private onLink(m: LinkToMain): void {
    switch (m.t) {
      case 'probe':
        this.onProbe(m);
        return;
      case 'view':
        this.view = m.view;
        // Lower a rebuild hold only on a view about the current render generation, after its canvas is on screen.
        if (
          m.view.covered &&
          this.holdReasons.has('restart') &&
          !this.pendingCanvas &&
          (m.view.state.gens as Record<WorkerName, number> | undefined)?.render === this.gens.render &&
          !this.lowerTimers.has('restart')
        )
          this.lowerHold('restart', 200);
        return;
      case 'media':
        this.onMedia(m.cmd);
        return;
      case 'audio':
        this.onAudio(m.cmd);
        return;
      case 'clock':
        this.hubOffset = m.offset;
        this.motion.clock(m.offset);
        return;
      case 'motion':
        if (m.lost) this.motion.lost();
        else this.motion.set(m.on, m.slots);
        return;
      case 'cover':
        this.cover(m.color);
        return;
      case 'title':
        document.title = m.text;
        return;
      case 'rtc':
        void this.program.onSignal(m.m);
        return;
      case 'close':
        this.log(`closing: ${m.reason}`);
        setTimeout(() => window.close(), 200);
        return;
      case 'reload':
        this.reload(m.reason, m.fallback);
        return;
      case 'mediaAck':
        this.mediaUnacked = this.mediaUnacked.filter((u) => u.n > m.n);
        return;
      case 'restartWorker':
        // Two restart sources (the Supervisor's heartbeat check, the link's B1 watchdog): a request about a
        // generation that no longer runs is dropped, so it never kills the fresh worker nor spends budget.
        if (!shouldRestart(m.gen, this.gens[m.name])) {
          this.log(
            `restart of ${m.name} generation ${m.gen} skipped: generation ${this.gens[m.name]} already runs`,
          );
          return;
        }
        this.sup.restart(m.name, m.reason);
        return;
      case 'portRequest':
        requestPort(this.operatorOrigin, this.outputId);
        return;
    }
  }

  /**
   * Crash-only restart: reload the window, at most RELOAD_MAX times in RELOAD_WINDOW_MS (a deterministic
   * failure must not become a reload loop). The reloaded window paints the last cue from IndexedDB first.
   * A refused reload falls back to restarting `fallback` (the render worker for a stuck renderer) and
   * says so in health (review 2026-11-04 item 9).
   */
  reload(reason: string, fallback?: WorkerName): void {
    const now = Date.now();
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(RELOAD_KEY);
    } catch {
      /* storage blocked */
    }
    const plan = planReload(stored, now, reason, fallback);
    if (plan.action !== 'reload') {
      this.log(plan.text);
      this.reloadRefused = { at: now, text: 'This screen had to restart too often. Relaunch it.' };
      if (plan.action === 'restart') this.sup.restart(plan.worker, `reload refused: ${reason}`.slice(0, 300));
      return;
    }
    try {
      sessionStorage.setItem(RELOAD_KEY, JSON.stringify(plan.recent));
      sessionStorage.setItem(RELOAD_REASON_KEY, reason.slice(0, 300));
    } catch {
      /* storage blocked: reload anyway */
    }
    this.log(`reloading: ${reason}`);
    setTimeout(() => location.reload(), 100);
  }

  private onMedia(c: MediaCommand): void {
    const slot = this.slots[c.slot];
    if (!slot) return;
    switch (c.k) {
      case 'load': {
        const already = slot.key === c.key && slot.ready;
        if (!already) this.wholeSound(slot, 0);
        if (slot.key !== c.key) this.slotStarts[c.slot] = Number.NaN;
        this.slotGens[c.slot] = c.gen;
        this.pendingBlob.set(c.hash, { blob: c.blob, url: c.url });
        slot
          .load(c.key, c.hash, c.loop, c.muted)
          .then(() => {
            if (already) slot.resendFrame();
            if (slot.key === c.key && slot.ready) this.mediaEvent({ k: 'loaded', slot: slot.id, key: c.key });
          })
          .catch((err: Error) =>
            this.mediaEvent({ k: 'loadError', slot: slot.id, key: c.key, error: err.message }),
          )
          .finally(() => {
            if (this.pendingBlob.get(c.hash)?.blob === c.blob) this.pendingBlob.delete(c.hash);
          });
        return;
      }
      case 'apply':
        this.slotStarts[c.slot] = c.transport.state === 'playing' ? c.transport.startedAt : Number.NaN;
        slot.apply(c.transport);
        if (c.transport.state === 'playing') this.wholeSound(slot);
        return;
      case 'pauseAt':
        slot.pauseAt(c.at);
        this.endFade(slot);
        if (c.fadeFrom !== undefined) this.fadeSound(slot, c.fadeFrom, c.at);
        return;
      case 'holdPaused':
        if (slot.ready && !slot.el.paused) slot.el.pause();
        return;
      case 'route':
        this.routeAudio(slot, c.master, c.audio);
        return;
      case 'vclear':
        slot.hideFrames(c.key, c.at);
        return;
      case 'unload':
        this.slotStarts[c.slot] = Number.NaN;
        slot.unload();
        return;
    }
  }

  private clockNow(): number {
    return Date.now() + this.hubOffset;
  }

  /** Fade the sound of one slot out between two hub times; the other slots play on. */
  private fadeSound(slot: MediaSlot, from: number, to: number): void {
    const run = () => {
      this.fadeTimers.delete(slot);
      const h = this.handles.get(slot.el);
      if (h) this.engine?.fadeSource(h, 0, Math.max(0, to - this.clockNow()));
    };
    const delay = from - this.clockNow();
    if (delay > 2) this.fadeTimers.set(slot, setTimeout(run, delay));
    else run();
  }

  /** A fade that has not begun does not. */
  private endFade(slot: MediaSlot): void {
    clearTimeout(this.fadeTimers.get(slot));
    this.fadeTimers.delete(slot);
  }

  /** The slot's sound is whole again after a fade. */
  private wholeSound(slot: MediaSlot, ms = SOUND_BACK_MS): void {
    this.endFade(slot);
    const h = this.handles.get(slot.el);
    if (h) this.engine?.fadeSource(h, 1, ms);
  }

  private routeAudio(
    slot: MediaSlot,
    master: boolean,
    a: { pairId?: string; gainDb?: number; loudnessLufs?: number },
  ): void {
    if (!master || !this.engine) {
      slot.el.muted = true;
      return;
    }
    if (!slot.soundBlocked) slot.el.muted = false;
    const opts = { pairId: a.pairId, gainDb: a.gainDb, loudnessLufs: a.loudnessLufs };
    const h = this.handles.get(slot.el);
    try {
      if (h) this.engine.update(h, opts);
      else this.handles.set(slot.el, this.engine.attach(slot.el, opts));
    } catch (err) {
      this.log(`audio attach failed: ${(err as Error).message}`);
    }
  }

  private onAudio(c: AudioCommand): void {
    if (c.k === 'fadeOut') {
      void this.engine?.fadeOut(c.ms);
      return;
    }
    this.master = c.master;
    if (!c.master || !c.settings) return;
    if (!this.engine) {
      this.engine = new AudioEngine(c.settings);
      void this.startAudio();
    } else this.engine.setSettings(c.settings);
  }

  async startAudio(): Promise<void> {
    if (!this.engine || this.engineStarted) return;
    try {
      await this.engine.start();
      this.engineStarted = true;
      this.log('audio engine started');
    } catch (err) {
      this.log(`audio engine start failed (will retry on click): ${(err as Error).message}`);
    }
  }

  /** A user gesture happened: retry audio and unmute anything muted by the autoplay policy. */
  onGesture(): void {
    void this.startAudio();
    // A finger counts only once it is lifted; unmuting before that would stop what plays.
    if (!this.master || navigator.userActivation?.hasBeenActive === false) return;
    this.engine?.wake();
    for (const s of this.slots) s.unblockSound();
    this.checkSound();
  }

  /** Tells when the browser starts or stops holding back a sound that is playing now. */
  private checkSound(): void {
    const blocked = this.master && this.slots.some((s) => s.silenced);
    if (blocked === this.soundBlocked) return;
    this.soundBlocked = blocked;
    this.opts.onSoundBlocked?.(blocked);
  }

  // ---------------------------------------------------------------- render worker

  private onRender(m: FromRender): void {
    switch (m.t) {
      case 'ready':
        this.compositor = m.compositor;
        this.renderNote = m.note;
        this.motion.compositor(m.compositor);
        this.adoptCanvas();
        this.updateSnapshotRate();
        for (const s of this.slots) s.resendFrame();
        return;
      case 'snapshot':
        if (
          this.holdReasons.has('lost') &&
          (!this.restoredSnapPending || performance.now() - this.restoredAt < RESTORE_PROBATION_MS)
        ) {
          // Taken around a device loss, or from a rebuilt device on probation (a failing GPU presents
          // garbage, white, until it reports the loss again). Keep the copy made before the loss.
          m.bitmap.close();
          return;
        }
        this.program.paint(m.bitmap);
        // Copied onto the (hidden) hold canvas on the main thread at once: a bitmap from the render
        // worker is backed by that worker's context and draws nothing once it dies (review item 1). A
        // restart hold keeps the pre-crash frame (a rebuilt worker's first frames may lack the content).
        if (!this.holdReasons.has('restart') && !this.holdReasons.has('silent'))
          this.paintHold(m.bitmap, m.cue ?? -1);
        m.bitmap.close();
        if (this.restoredSnapPending) {
          // The rebuilt compositor drew a frame: uncover it a moment later.
          this.restoredSnapPending = false;
          this.lowerHold('lost', 100);
        }
        return;
      case 'lost':
        // The link worker logs render lifecycle events (it hears them on its port too). The hold shows
        // the last copy; with none yet (a loss right after start) it shows black, never the lost
        // canvas (which reads white), until the rebuilt compositor has drawn a frame.
        this.restoredSnapPending = false;
        this.lostPending = true;
        if (!this.holdPainted) this.paintHoldBlack();
        this.raiseHold('lost');
        return;
      case 'restored':
        this.compositor = m.compositor;
        this.motion.compositor(m.compositor);
        this.lostPending = false;
        if (m.compositor === 'webgpu') this.renderNote = undefined;
        this.adoptCanvas();
        // Uncovered on a frame copy the rebuilt compositor makes after RESTORE_PROBATION_MS without
        // another loss (or 2 s after that). Canvas 2D never presents garbage: no probation, the first
        // copy uncovers it (review F2).
        this.restoredSnapPending = true;
        this.restoredAt =
          m.compositor === '2d' ? performance.now() - RESTORE_PROBATION_MS : performance.now();
        setTimeout(() => {
          if (this.restoredSnapPending && performance.now() - this.restoredAt >= RESTORE_PROBATION_MS) {
            this.restoredSnapPending = false;
            this.lowerHold('lost');
          }
        }, RESTORE_PROBATION_MS + 2000);
        return;
      case 'fatal':
        this.fatal = m.error;
        return;
      case 'needCanvas':
        this.replaceCanvas();
        return;
      case 'canvasUnused':
        this.pendingCanvas = undefined;
        return;
      case 'bitmapCounts':
        this.onBitmapCounts(m);
        return;
      // The link worker's messages (it hears them on its port; the main thread acts on none of them).
      case 'telemetry':
      case 'frames':
      case 'held':
      case 'flipAck':
      case 'pictureHeld':
      case 'pictureGone':
      case 'ring':
        return;
      default:
        unhandled(m);
        return;
    }
  }

  /**
   * Give the render worker a fresh canvas (a canvas keeps its first context kind, so switching between
   * WebGPU and Canvas 2D needs a new one). It goes on screen only when the worker reports it draws there
   * (`ready` or `restored`); a WebGPU retry that fails hands it back with `canvasUnused`.
   */
  private replaceCanvas(): void {
    const old = this.opts.canvas;
    const c = document.createElement('canvas');
    c.className = old.className;
    // The same element id: what reads the output canvas by it (main.ts at start, the e2e arms) finds the new one.
    c.id = old.id;
    c.width = this.opts.width;
    c.height = this.opts.height;
    this.pendingCanvas = c;
    const off = c.transferControlToOffscreen();
    this.toRender({ t: 'canvas', canvas: off }, [off]);
    this.log('renderer asked for a fresh canvas');
  }

  private adoptCanvas(): void {
    const c = this.pendingCanvas;
    if (!c) return;
    this.pendingCanvas = undefined;
    if (!this.opts.hold.hidden) c.style.visibility = 'hidden';
    this.opts.canvas.replaceWith(c);
    this.opts.canvas = c;
    this.log('renderer switched to the fresh canvas');
  }

  /** Show the hold canvas: it already holds the main thread's copy of the last frame. */
  private raiseHold(reason: HoldReason): void {
    clearTimeout(this.lowerTimers.get(reason));
    this.lowerTimers.delete(reason);
    if (!this.holdReasons.size) this.holdSince = Date.now();
    this.holdReasons.add(reason);
    if (this.holdPainted) this.showHold(true);
  }

  /**
   * Show or hide the hold. While it shows, the canvas underneath is taken off screen: a canvas whose
   * worker died or whose WebGPU device was lost can be composited white, above the hold.
   */
  private showHold(on: boolean): void {
    this.opts.hold.hidden = !on;
    this.opts.canvas.style.visibility = on ? 'hidden' : '';
  }

  private lowerHold(reason: HoldReason, delayMs = 0): void {
    clearTimeout(this.lowerTimers.get(reason));
    this.lowerTimers.delete(reason);
    if (delayMs > 0) {
      // Give the canvas underneath a few frames before uncovering it (never a fade from black).
      this.lowerTimers.set(
        reason,
        setTimeout(() => this.lowerHold(reason), delayMs),
      );
      return;
    }
    this.holdReasons.delete(reason);
    if (!this.holdReasons.size) this.showHold(false);
  }

  private checkHold(): void {
    const now = performance.now();
    if (HOLD_BACKUP_ON) this.holdBackup.flush(now);
    const gap = now - this.lastHoldCheck;
    this.lastHoldCheck = now;
    // A renderer that stopped beating may be dead: cover the screen now rather than when the supervisor
    // restarts it. Not judged right after a main-thread stall (its heartbeats are merely queued).
    if (gap < 600) {
      const silent = now - this.renderBeat > RENDER_SILENT_MS && !!this.sup.worker('render');
      if (silent && !this.holdReasons.has('silent') && !this.holdReasons.has('restart')) {
        this.log('render worker silent: holding the last frame');
        this.raiseHold('silent');
      } else if (!silent && this.holdReasons.has('silent')) this.lowerHold('silent');
    }
    // The time limit never uncovers a canvas whose device is still lost (it reads white): that hold
    // waits for `restored`, up to HOLD_LOST_MAX_MS (the link restarts a stuck rebuild before then).
    const held = Date.now() - this.holdSince;
    const limit = this.lostPending && this.holdReasons.has('lost') ? HOLD_LOST_MAX_MS : HOLD_MAX_MS;
    if (this.holdReasons.size && held > limit) {
      this.log('hold canvas removed after its time limit');
      this.holdReasons.clear();
      for (const t of this.lowerTimers.values()) clearTimeout(t);
      this.lowerTimers.clear();
      this.showHold(false);
    }
  }

  /** Test mode: the test pixel of the copied frame, exact (the downscaled copy blurs the renderer's 1 px marker). */
  private paintHoldTestPixel(ctx: CanvasRenderingContext2D, cue: number): void {
    if (!this.opts.testMode) return;
    ctx.fillStyle = cue < 0 ? '#000' : `rgb(${cue & 255}, ${(cue >> 8) & 255}, 255)`;
    ctx.fillRect(0, 0, 1, 1);
  }

  /** The hold canvas's context; HOLD_BACKUP_ON: a canvas that loses it is replaced (`recoverHold`). */
  private holdContextOf(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
    if (HOLD_BACKUP_ON && !this.holdWatched.has(c)) {
      this.holdWatched.add(c);
      c.addEventListener('contextlost', () => this.recoverHold(c));
    }
    return holdContext(c);
  }

  /**
   * HOLD_BACKUP_ON: the hold canvas lost its context, and its pixels with it (a GPU process crash loses a CPU-backed
   * canvas too). A fresh canvas takes its place, painted from the kept bytes, and the hold goes up at once: a hold
   * raised for that same crash shows the last frame, not a blank canvas. With no bytes kept yet (a crash within
   * HOLD_BACKUP_SETTLE_MS of the first copy) nothing is done: the hold is the lost canvas, as before.
   */
  private recoverHold(lost: HTMLCanvasElement): void {
    if (lost !== this.opts.hold || !this.holdPainted) return;
    // A read of the lost canvas's copy still on its way answers for a GPU that is gone.
    this.holdBackup.lost();
    const kept = this.holdBackup.kept;
    if (!kept) return;
    const c = document.createElement('canvas');
    c.className = lost.className;
    c.id = lost.id;
    // The kept picture's own size (the copy's; the CSS stretches it to the screen, and the next copy sizes it again).
    c.width = kept.width;
    c.height = kept.height;
    c.hidden = lost.hidden;
    const ctx = this.holdContextOf(c);
    if (!ctx) return;
    try {
      ctx.putImageData(
        new ImageData(kept.data as Uint8ClampedArray<ArrayBuffer>, kept.width, kept.height),
        0,
        0,
      );
    } catch {
      return;
    }
    this.holdCue = this.holdBackup.keptCue;
    this.paintHoldTestPixel(ctx, this.holdCue);
    this.holdCtx = ctx;
    lost.replaceWith(c);
    this.opts.hold = c;
    this.raiseHold('gpu');
    this.lowerHold('gpu', GPU_HOLD_MS);
    this.log('hold canvas lost its context: a fresh one painted from the kept copy');
  }

  /** An opaque black hold (a device lost before any frame was copied). */
  private paintHoldBlack(): void {
    const c = this.opts.hold;
    const size = holdSize(this.opts.width, this.opts.height);
    if (c.width !== size.width || c.height !== size.height) {
      c.width = size.width;
      c.height = size.height;
      this.holdCtx = undefined;
    }
    this.holdCtx ??= this.holdContextOf(c);
    if (!this.holdCtx) return;
    this.holdCtx.fillStyle = '#000';
    this.holdCtx.fillRect(0, 0, c.width, c.height);
    this.holdCue = -1;
    this.holdPainted = true;
  }

  /** Copy a frame onto the hold canvas (main thread; at most a few times a second, at its size: `holdSize`). */
  private paintHold(b: ImageBitmap, cue: number): void {
    const c = this.opts.hold;
    const size = holdSize(this.opts.width, this.opts.height);
    if (c.width !== size.width || c.height !== size.height) {
      c.width = size.width;
      c.height = size.height;
      this.holdCtx = undefined;
    }
    this.holdCtx ??= this.holdContextOf(c);
    const ctx = this.holdCtx;
    if (!ctx) return;
    try {
      ctx.drawImage(b, 0, 0, c.width, c.height);
    } catch {
      return; // a detached or broken bitmap: keep the previous copy
    }
    this.paintHoldTestPixel(ctx, cue);
    this.holdCue = cue;
    if (HOLD_BACKUP_ON) this.holdBackup.keep(b, cue, performance.now());
    if (!this.holdPainted) {
      this.holdPainted = true;
      if (this.holdReasons.size) this.showHold(true);
    }
  }

  private updateSnapshotRate(): void {
    this.toRender(snapshotRequest(this.program.active, snapshotSize(this.opts.width, this.opts.height)));
  }

  // ---------------------------------------------------------------- status

  private observeLongTasks(): void {
    try {
      new PerformanceObserver((list) => {
        this.mainLongTasks += list.getEntries().length;
      }).observe({ type: 'longtask', buffered: false });
    } catch {
      /* unsupported */
    }
  }

  workerStats(): WorkerStat[] {
    return this.sup.stats().map((s) => ({
      name: s.name as WorkerName,
      generation: s.generation,
      restarts: s.restarts,
      lastReason: s.lastReason,
      gaveUp: s.gaveUp,
    }));
  }

  private status(drainLog: boolean): HostStatus {
    return {
      slots: this.slots.map((s) => ({
        id: s.id,
        key: s.key,
        srcId: s.srcId,
        dropped: s.droppedFrames(),
        positionMs: s.el.currentTime * 1000,
        durationMs: Number.isFinite(s.el.duration) ? s.el.duration * 1000 : undefined,
        error: s.error,
        ended: !!s.key && s.el.ended,
        paused: s.el.paused,
        ready: s.ready,
        hash: s.hash,
      })),
      audio: this.master ? (this.engine?.status ?? 'none') : undefined,
      meters: this.master ? this.engine?.meters() : undefined,
      longTasks: this.mainLongTasks,
      workers: this.workerStats(),
      rafTicks: this.rafTicks,
      visible: document.visibilityState === 'visible',
      hold: !this.opts.hold.hidden,
      compositor: this.compositor,
      renderNote: this.renderNote,
      fatal: this.fatal,
      reloadRefused:
        this.reloadRefused && Date.now() - this.reloadRefused.at < RELOAD_WINDOW_MS
          ? this.reloadRefused.text
          : undefined,
      motion: this.motion.status(),
      ...(this.motion.counts() ? { countdown: true as const } : {}),
      log: drainLog ? this.logBuffer.splice(0) : [],
    };
  }

  private sendStatus(): void {
    this.checkSound();
    this.toLink({ t: 'host', status: this.status(true) });
  }

  // ---------------------------------------------------------------- introspection (synchronous)

  telemetry(): Record<string, unknown> {
    return { ...(this.view?.telemetry ?? {}), workers: this.workerStats(), hold: !this.opts.hold.hidden };
  }

  state(): Record<string, unknown> {
    return {
      held: [],
      mode: 'idle',
      bus: 'none',
      ...(this.view?.state ?? {}),
      workers: this.workerStats(),
      hold: !this.opts.hold.hidden,
      holdCue: this.holdPainted ? this.holdCue : undefined,
      // The cue whose picture is also kept as bytes: only that one survives a GPU process crash (`recoverHold`).
      holdKept: this.holdBackup.kept ? this.holdBackup.keptCue : undefined,
      holdReasons: [...this.holdReasons],
    };
  }

  chaos(): ChaosHooks {
    return {
      killWorker: (name) => {
        this.log(`chaos: terminating the ${name} worker`);
        this.sup.worker<Worker>(name)?.terminate();
      },
      injectDelta: (delta) => this.toLink({ t: 'chaos', action: 'injectDelta', delta }),
      verifyCache: () => this.toLink({ t: 'chaos', action: 'verifyCache' }),
      // A 10 s stall outlives the Supervisor's 5 s heartbeat limit: with the watchdog off the Supervisor restarts
      // the worker at about 5-6 s (mutation m11's red); with it on, the link asks at the watchdog's bound.
      stallAsset: (ms) => {
        if (!this.opts.testMode) return;
        this.log(`chaos: stalling the asset worker for ${ms} ms`);
        this.sup.worker<Worker>('asset')?.postMessage({ t: 'stall', ms } satisfies ToAsset);
      },
      // The e2e arms' picture hooks: sent to the running asset worker only; a respawned one starts
      // without them (the spec sends them again when it wants them).
      pictureDelay: (ms, stage) => this.assetChaos({ pictureDelay: { ms, stage } }),
      pictureFail: (key, atMs) => this.assetChaos({ pictureFail: key ? { key, atMs } : null }),
      fallbackDelay: (ms) => this.assetChaos({ fallbackDelay: ms }),
      fallbackFail: (on) => this.assetChaos({ fallbackFail: on }),
    };
  }

  /** Test mode only: one of the asset worker's chaos hooks (`ToAsset` 'chaos'). */
  private assetChaos(hooks: Omit<Extract<ToAsset, { t: 'chaos' }>, 't'>): void {
    if (!this.opts.testMode) return;
    this.log(`chaos: asset ${JSON.stringify(hooks)}`);
    this.sup.worker<Worker>('asset')?.postMessage({ t: 'chaos', ...hooks } satisfies ToAsset);
  }

  private probeId = 0;
  private probes = new Map<number, { ok: (m: ProbeMsg) => void; no: (e: Error) => void; timer: number }>();

  /** B1 test mode: one probe of the link (its trace, or the render ring through it); rejects after 2 s. */
  private probe(action: 'trace' | 'ring'): Promise<ProbeMsg> {
    if (!this.opts.testMode) return Promise.reject(new Error('test mode only'));
    return new Promise((ok, no) => {
      const id = ++this.probeId;
      const timer = window.setTimeout(() => {
        this.probes.delete(id);
        no(new Error(`${action}: no answer in 2 s`));
      }, 2000);
      this.probes.set(id, { ok, no, timer });
      this.toLink({ t: 'chaos', action, id });
    });
  }

  /** The link trace (test mode only; `__ordo.trace()`). */
  async trace(): Promise<LinkTraceSnapshot> {
    const m = await this.probe('trace');
    if (!m.trace) throw new Error(m.error ?? 'trace: no snapshot');
    return m.trace;
  }

  /** The render worker's flip ring, read through the link (test mode only; `__ordo.ring()`). */
  async ring(): Promise<RingSnapshot> {
    const m = await this.probe('ring');
    if (!m.ring) throw new Error(m.error ?? 'ring: no snapshot');
    return m.ring;
  }

  private bitmapSeq = 0;
  private bitmapWaits = new Map<number, { ok: (m: BitmapAnswer) => void; timer: number }>();

  /** One worker's bitmap counters (test mode only); rejects after 2 s, so a dead worker is an error, not a hang. */
  private askBitmaps(name: 'render' | 'asset'): Promise<BitmapAnswer> {
    if (!this.opts.testMode) return Promise.reject(new Error('test mode only'));
    const w = this.sup.worker<Worker>(name);
    if (!w) return Promise.reject(new Error(`bitmapCounts: no ${name} worker`));
    return new Promise((ok, no) => {
      const id = ++this.bitmapSeq;
      const timer = window.setTimeout(() => {
        this.bitmapWaits.delete(id);
        no(new Error(`bitmapCounts: the ${name} worker did not answer in 2 s`));
      }, 2000);
      this.bitmapWaits.set(id, { ok, timer });
      w.postMessage({ t: 'bitmapCounts', id } satisfies ToRender & ToAsset);
    });
  }

  /**
   * B1 test mode (`__ordo.bitmapCounts()`): the render and asset workers' bitmap counters, with the
   * bitmaps the renderer's stacks hold and the asset worker's caches hold (e2e/memsample.ts `bitmapBalance`).
   */
  async bitmapCounts(): Promise<{
    render: BitmapCountsMsg & { held: number };
    asset: BitmapCountsMsg & {
      cached: number;
      /** Track H (H2): the prepare worker's requests, and the picture slices the asset thread ran. */
      away?: Extract<AssetToMain, { t: 'bitmapCounts' }>['away'];
      pictureSlices?: { first: number; band: number };
      /** C2 track M: the memory hunt's detail (test mode). */
      detail?: AssetDetail;
    };
  }> {
    const [r, a] = await Promise.all([this.askBitmaps('render'), this.askBitmaps('asset')]);
    if (!('held' in r) || !('cached' in a)) throw new Error('bitmapCounts: answers crossed');
    return {
      render: { ...r.counts, held: r.held },
      asset: {
        ...a.counts,
        cached: a.cached,
        ...(a.away ? { away: a.away } : {}),
        ...(a.pictureSlices ? { pictureSlices: a.pictureSlices } : {}),
        ...(a.detail ? { detail: a.detail } : {}),
      },
    };
  }

  private onBitmapCounts(m: BitmapAnswer): void {
    const wait = this.bitmapWaits.get(m.id);
    if (!wait) return;
    this.bitmapWaits.delete(m.id);
    window.clearTimeout(wait.timer);
    wait.ok(m);
  }

  private onProbe(m: ProbeMsg): void {
    const p = this.probes.get(m.id);
    if (!p) return;
    this.probes.delete(m.id);
    window.clearTimeout(p.timer);
    p.ok(m);
  }
}
