import { isControl, startHeartbeat } from '@ordo/client';
import type {
  AssetLiveRole,
  AssetToRender,
  FromRender,
  MotionToRender,
  RenderToMotion,
  ToRender,
} from '@ordo/renderer/messages.ts';
import { MOTION_SLOT_FIRST, MOTION_SLOTS } from '@ordo/renderer/compositor.ts';
import { type FrameGuard, RenderEngine } from '@ordo/renderer/engine.ts';
import { CueFlips, type OfferMeta } from '@ordo/renderer/cue-flip.ts';
import { GoCounterReader } from '@ordo/renderer/go-counter.ts';
import { monoNow, unhandled } from '@ordo/renderer/picture-contract.ts';
import { canvasScaler, prescaleContent, type ScaleCanvas } from '@ordo/renderer/prescale.ts';
import { pictureFits, SRC_BITMAP, type StackContent } from '@ordo/renderer/stacks.ts';
import { type FlipTimer, flipTimerOn } from './flip-timer.ts';
import { assetContent, assetLiveRole, frameLoop } from './render-frame.ts';
import { type BitmapCounter, type CounterGlobals, installBitmapCounter, noCount } from './bitmap-count.ts';

/**
 * Render worker: owns the OffscreenCanvas and the RenderEngine. From the main thread it receives only its
 * canvas, video frames and the snapshot period; flips, content and clock updates arrive from the link
 * worker on a port, bitmaps from the asset worker on another port (both handed over with `ports`, again
 * after any worker restart). Supervised: heartbeat every 250 ms; a restarted render worker gets a fresh
 * canvas and is re-armed by the link worker while the host's hold canvas shows the last frame.
 */

const scope = self as unknown as {
  postMessage(m: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToRender>) => void) | null;
  requestAnimationFrame?: (cb: (ts: number) => void) => number;
};

// A fast heartbeat: the host covers the screen within about 250 ms of this worker dying (a dead
// worker's canvas can turn white).
startHeartbeat(scope, 50);

let engine: RenderEngine | null = null;
let canvasWaiter: ((c: OffscreenCanvas) => void) | null = null;
let early: ToRender[] = [];
let earlyOffers: { layer: number; c: StackContent<ImageBitmap>; meta: OfferMeta }[] = [];
let linkPort: MessagePort | null = null;
let assetPort: MessagePort | null = null;
/** The motion worker's channel (generated backgrounds, design/32), and whether its test frame was drawn right. */
let motionPort: MessagePort | null = null;
let motionOk = false;
/**
 * B1 pictures (design/29 §1.6 (B1), `picture-contract.ts`): the cue flip, the eviction-safe protection and the flip ring on
 * the engine's stacks. Every offer goes through it (it reports `pictureHeld`); it sees every frame (`afterFrame`).
 */
let cueFlips: CueFlips<ImageBitmap> | null = null;
/** B1 test mode: this worker's bitmap counters, installed by a test-mode `init`. */
let bitmaps: BitmapCounter = noCount;

/** The bitmaps this worker holds: its layers' stacks and stand-in slots, and offers waiting for the engine. */
function heldBitmaps(): number {
  const held = new Set<ImageBitmap>();
  for (const ls of engine?.layers ?? []) ls.addBitmaps(held);
  engine?.moving.bitmaps(held);
  for (const o of earlyOffers) {
    if (o.c.bitmap) held.add(o.c.bitmap);
    if (o.c.over) held.add(o.c.over);
    for (const p of o.c.parts ?? []) held.add(p.bitmap);
  }
  return held.size;
}

/** To the main thread (canvas, snapshots, lifecycle). */
function postMain(m: FromRender, transfer: Transferable[] = []): void {
  scope.postMessage(m, transfer);
}

/** To the link worker (held keys, telemetry, lifecycle). */
function postLink(m: FromRender): void {
  try {
    linkPort?.postMessage(m);
  } catch {
    /* port closed: a new one arrives with the next `ports` */
  }
}

function lifecycle(m: FromRender): void {
  postMain(m);
  postLink(m);
}

const rafNative =
  typeof scope.requestAnimationFrame === 'function'
    ? (cb: (ts: number) => void) => scope.requestAnimationFrame!(cb)
    : (cb: (ts: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;

/**
 * d/svc 4c (`FLIP_TIMER_ON`; `?flip=raf` off, read at init): a due flip whose rAF is withheld is drawn from a timer.
 * Off until init says otherwise, so no frame runs from a timer before the window's switches are known.
 */
/** Review live-8: the window is hidden (the host's `visibility` message); no timer frame then. */
let hidden = false;
const flipTimer: FlipTimer = {
  on: false,
  hidden: () => hidden,
  due: () => engine?.flipDueNow() ?? false,
  frameMs: () => engine?.clock.frameMs ?? 1000 / 60,
  setTimer: (cb, ms) => setTimeout(cb, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** The engine's frame loop, followed by the B1 cue flip's frame step (render-frame.ts). */
const raf = frameLoop(
  () => engine,
  () => cueFlips,
  rafNative,
  performance.timeOrigin,
  monoNow,
  flipTimer,
);

/** The engine's wall clock is the contract's monotonic clock (timeOrigin + now). */
const wallNow = monoNow;

let readyMsg: FromRender | null = null;

async function init(m: Extract<ToRender, { t: 'init' }>): Promise<void> {
  // First, in the message's own turn: no asset content is counted before it (host.ts posts init before ports).
  if (m.testPixel && bitmaps === noCount)
    bitmaps = installBitmapCounter(globalThis as unknown as CounterGlobals);
  // O46 (Q167): the GO counter's frame guard, bound once the cue flip exists (the engine is made first).
  let guard: FrameGuard | null = null;
  const reader = m.goCounter ? new GoCounterReader(m.goCounter) : null;
  const goGuard: FrameGuard | undefined = reader
    ? {
        apply: () => guard?.apply() ?? false,
        stamp: () => guard?.stamp(),
        changed: () => guard?.changed() ?? false,
      }
    : undefined;
  const e = new RenderEngine(
    {
      canvas: m.canvas,
      width: m.width,
      height: m.height,
      testPixel: m.testPixel,
      forceCanvas2d: m.forceCanvas2d,
      allowFallbackAdapter: m.allowFallbackAdapter,
      clear: m.clear,
      clockOffset: m.clockOffset,
    },
    {
      raf,
      wallNow,
      onHeld: (layers) => postLink({ t: 'held', layers }),
      onSnapshot: (bitmap, cue) => {
        bitmaps.transferred([bitmap]);
        postMain({ t: 'snapshot', bitmap, cue }, [bitmap]);
      },
      onLost: (reason) => {
        // The rebuilt compositor may be another GPU's, or Canvas 2D: nothing of the motion worker before its test.
        motionOk = false;
        for (let i = 0; i < MOTION_SLOTS; i++) engine?.setVideoFrame(MOTION_SLOT_FIRST + i, null);
        lifecycle({ t: 'lost', reason });
      },
      onRestored: (compositor) => {
        postMotion({ t: 'again' });
        lifecycle({ t: 'restored', compositor });
      },
      requestCanvas: () =>
        new Promise<OffscreenCanvas>((resolve) => {
          canvasWaiter = resolve;
          postMain({ t: 'needCanvas' });
        }),
      canvasUnused: () => postMain({ t: 'canvasUnused' }),
      ...(goGuard ? { goGuard } : {}),
    },
  );
  flipTimer.on = flipTimerOn({ ...(m.flip === 'raf' ? { flip: 'raf' as const } : {}) });
  // Track G `?arm=wait`: the stacks let an armed newcomer go while the GO's content waits for its flip (0.14.0's O84).
  if (m.arm === 'wait') for (const ls of e.layers) ls.armQueue = false;
  if (m.assetPort) attachAsset(m.assetPort);
  try {
    cueFlips = new CueFlips(e, postLink);
    if (reader) guard = cueFlips.goGuard(reader);
    const r = await e.start();
    engine = e;
    readyMsg = { t: 'ready', compositor: r.kind, note: r.note };
    lifecycle(readyMsg);
  } catch (err) {
    lifecycle({ t: 'fatal', error: (err as Error).message });
    return;
  }
  for (const o of earlyOffers) offerContent(o.layer, o.c, o.meta);
  earlyOffers = [];
  for (const x of early) handle(x);
  early = [];
  setInterval(() => e.flushHeld(), 40);
  // Long tasks are not observable in workers (no PerformanceObserver 'longtask' entries): the engine's
  // FrameClock reports rAF stalls of 50 ms or more as the worker's long-task count instead.
  setInterval(() => postLink({ t: 'telemetry', tel: e.telemetry() }), 250);
}

/**
 * O28 (Q158): the scaler of B1 pictures and stand-ins narrower than the window, on one canvas of this worker
 * (`prescaleContent`): each is scaled to the window once, when it arrives, never on every frame.
 */
const scaleOnce = canvasScaler<ImageBitmap>(
  (w, h) => new OffscreenCanvas(w, h) as unknown as ScaleCanvas<ImageBitmap>,
);

/**
 * Offer asset content through the cue flip. A B1 picture or stand-in (content with `what`) whose drawn rect does not
 * fit the frame, or that is opaque and does not cover it, is refused here (closed, `pictureGone` 'refused'): the
 * sender decodes at the window's size and asks only for a window of the picture's aspect; the link
 * then draws the cue live. Never cropped, never shown over the clear colour. One that fits and is narrower than the
 * window (a 1920 bitmap on a 3840 window) is scaled to the window here, once (O28, `prescaleContent`), and offered at
 * scale 1.
 */
function offerContent(layer: number, c: StackContent<ImageBitmap>, meta: OfferMeta): void {
  const e = engine!;
  const b = c.bitmap;
  if (
    meta.what !== undefined &&
    c.kind === SRC_BITMAP &&
    b &&
    !pictureFits(b.width, b.height, c.x ?? 0, c.y ?? 0, c.scale, c.opaque === true, e.width, e.height)
  ) {
    cueFlips!.refuse(layer, c, monoNow());
    return;
  }
  const offered = meta.what !== undefined ? prescaleContent(c, scaleOnce) : c;
  // close-016 leak: a picture scaled here was drawn on this worker's scaling canvas: the frames wait for that work too.
  if (offered !== c && offered.bitmap) e.fenceOn(offered.bitmap);
  cueFlips!.offer(layer, offered, monoNow(), meta);
}

function attachAsset(port: MessagePort): void {
  try {
    assetPort?.close();
  } catch {
    /* closed */
  }
  assetPort = port;
  port.onmessage = (ev: MessageEvent<AssetToRender | AssetLiveRole>) => {
    const a = ev.data;
    // Track G (deepen C2): a stand-in a GO took after it was sent is the GO's content (before later content of this port).
    if (a.t === 'liveRole') {
      assetLiveRole(a, engine && cueFlips ? engine : null, earlyOffers);
      return;
    }
    if (a.t !== 'content') return;
    bitmaps.received(a.bitmap);
    bitmaps.received(a.over);
    for (const p of a.parts ?? []) bitmaps.received(p.bitmap);
    const c = assetContent(a);
    // close-016 leak: a Canvas 2D output holds the pictures as GPU images (gpu-upload.ts), made once, here.
    engine?.adopt(c);
    // B1: `what`, `job` and the cue are echoed by `pictureHeld` (absent on main's path: 'other', 0, -1); content
    // with `standIn` goes to the layer's stand-in slot, never the stacks (contract D2, D3: CueFlips decides).
    const meta: OfferMeta = { what: a.what, job: a.job, cue: a.cueIndex, standIn: a.standIn, gen: a.gen };
    if (engine && cueFlips) offerContent(a.layer, c, meta);
    else earlyOffers.push({ layer: a.layer, c, meta });
  };
}

function attachLink(port: MessagePort): void {
  try {
    linkPort?.close();
  } catch {
    /* closed */
  }
  linkPort = port;
  port.onmessage = (ev: MessageEvent<ToRender>) => handle(ev.data);
  // A restarted link worker that connects after the engine started still needs to know it is ready, and
  // what this renderer holds (held keys are otherwise reported only when they change).
  if (readyMsg && engine) {
    postLink({ t: 'telemetry', tel: engine.telemetry() });
    postLink({ t: 'held', layers: engine.heldKeys() });
  }
}

function postMotion(m: RenderToMotion): void {
  try {
    motionPort?.postMessage(m);
  } catch {
    /* closed */
  }
}

/** The motion worker's pictures (design/32 "Screens"): none is taken before its test frame was drawn as it is. */
function attachMotion(port: MessagePort): void {
  try {
    motionPort?.close();
  } catch {
    /* closed */
  }
  motionPort = port;
  motionOk = false;
  port.onmessage = (ev: MessageEvent<MotionToRender>) => {
    const m = ev.data;
    const e = engine;
    switch (m.t) {
      case 'test':
        void (e ? e.testMotionFrame(m.frame) : Promise.resolve(null)).then((ok) => {
          m.frame.close();
          if (motionPort !== port) return;
          motionOk = ok === true;
          postMotion({ t: 'test', ok });
        });
        return;
      case 'vframe':
        if (e && motionOk) e.setVideoFrame(m.slot, m.frame, m.gen);
        else m.frame.close();
        postMotion({ t: 'ack', slot: m.slot });
        return;
      case 'vclear':
        e?.setVideoFrame(m.slot, null);
        return;
      default:
        unhandled(m);
    }
  };
}

function handle(m: ToRender): void {
  const e = engine;
  if (!e) {
    if (m.t === 'vframe') m.frame.close();
    else early.push(m);
    return;
  }
  switch (m.t) {
    case 'clock':
      e.setClockOffset(m.offset);
      return;
    case 'clear':
      e.setClear(m.color);
      return;
    case 'content':
      cueFlips!.offer(m.layer, {
        key: m.key,
        kind: m.kind,
        videoSlot: m.videoSlot,
        fit: m.fit,
        cueIndex: m.cueIndex,
        role: m.role,
      });
      return;
    case 'flip':
      e.flip(m.layer, m.key, m.at, m.fadeMs, m.cueIndex, m.fx);
      // The ring records the base path's slide flips too (go 0, what 'other'): arm H's plain GOs.
      cueFlips?.baseFlip(m.layer, m.key, m.at, m.cueIndex);
      return;
    case 'step':
      e.step(m.cue, m.n, m.at);
      return;
    case 'vframe':
      e.setVideoFrame(m.slot, m.frame, m.gen, m.startedAt, m.loopMs);
      return;
    case 'vclear':
      e.setVideoFrame(m.slot, null);
      return;
    case 'snapshot':
      e.setSnapshot(m.everyMs, m.width, m.height, m.changedOnly === true);
      return;
    case 'frames':
      postLink({ t: 'frames', frames: e.clock.frames() });
      return;
    // B1 pictures (picture-contract.ts): revalidated cue flips, protected armed targets, the flip ring.
    case 'flipCue':
      cueFlips!.flipCue(m);
      return;
    case 'expectFlip':
      cueFlips!.expectFlip(m);
      return;
    case 'goSeen':
      cueFlips!.goSeen(m);
      return;
    case 'ring':
      cueFlips!.postRing();
      return;
    case 'visibility':
    case 'tick':
    case 'bitmapCounts':
    case 'init':
    case 'canvas':
    case 'ports':
      return;
    default:
      unhandled(m);
      return;
  }
}

scope.onmessage = (ev) => {
  const m = ev.data;
  if (isControl(m)) return;
  switch (m.t) {
    case 'canvas':
      canvasWaiter?.(m.canvas);
      canvasWaiter = null;
      return;
    case 'ports':
      // Only the channels whose other end restarted come (wire-plan.ts): a kept one stays attached.
      if (m.asset) attachAsset(m.asset);
      if (m.link) attachLink(m.link);
      if (m.motion) attachMotion(m.motion);
      return;
    case 'init':
      void init(m);
      return;
    // Review live-8: kept whether or not the engine runs yet (the flip timer reads it).
    case 'visibility':
      hidden = m.hidden;
      return;
    case 'bitmapCounts': {
      // close-016 leak check: the memory bitmaps kept behind GPU copies are held too (by the compositor); read first,
      // as it closes those whose copies were let go since the last frame.
      const kept = engine?.keptOriginals() ?? 0;
      postMain({
        t: 'bitmapCounts',
        id: m.id,
        counts: bitmaps.counts(),
        held: heldBitmaps() + kept,
        ...(engine ? { gpu: engine.gpuAssistCounts() } : {}),
      });
      return;
    }
    default:
      handle(m);
  }
};
