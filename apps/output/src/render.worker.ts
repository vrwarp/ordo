import { isControl, startHeartbeat } from '@ordo/client';
import type { AssetToRender, FromRender, ToRender } from '@ordo/renderer/messages.ts';
import { type FrameGuard, RenderEngine } from '@ordo/renderer/engine.ts';
import { CueFlips, type OfferMeta } from '@ordo/renderer/cue-flip.ts';
import { GoCounterReader } from '@ordo/renderer/go-counter.ts';
import { monoNow, unhandled } from '@ordo/renderer/picture-contract.ts';
import { canvasScaler, prescaleContent, type ScaleCanvas } from '@ordo/renderer/prescale.ts';
import { pictureFits, SRC_BITMAP, SRC_SCENE, type StackContent } from '@ordo/renderer/stacks.ts';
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
/**
 * B1 pictures (design/29 B1, `picture-contract.ts`): the cue flip, the eviction-safe protection and the flip ring on
 * the engine's stacks. Every offer goes through it (it reports `pictureHeld`); it sees every frame (`afterFrame`).
 */
let cueFlips: CueFlips<ImageBitmap> | null = null;
/** B1 test mode (guidance 73 1c): this worker's bitmap counters, installed by a test-mode `init`. */
let bitmaps: BitmapCounter = noCount;

/** The bitmaps this worker holds: its layers' stacks and stand-in slots, and offers waiting for the engine. */
function heldBitmaps(): number {
  const held = new Set<ImageBitmap>();
  for (const ls of engine?.layers ?? []) ls.addBitmaps(held);
  for (const o of earlyOffers) {
    if (o.c.bitmap) held.add(o.c.bitmap);
    if (o.c.over) held.add(o.c.over);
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

/** The engine's frame loop, followed by the B1 cue flip's frame step (ring frame gaps, presented cues). */
let engineFrame: ((ts: number) => void) | null = null;
const afterEngineFrame = (ts: number): void => {
  /* @hot */
  const drawn = shownFrames();
  engineFrame?.(ts);
  // The rAF time measures the frame gaps; the flip is stamped monoNow at this callback (never before its go), and
  // marked undrawn when the engine skipped the frame (no compositor while rebuilding, a draw that threw; a frame not
  // drawn because the canvas already shows it counts as drawn, GateFix9). O46: with
  // the GO counter, the stamp the engine's guard took after the draw, before it read the counter.
  const cf = cueFlips;
  if (!cf) return;
  const st = cf.takeStamp();
  cf.afterFrame(performance.timeOrigin + ts, shownFrames() !== drawn, st >= 0 ? st : monoNow());
};
/** Frames drawn, and frames not drawn because the canvas already showed them (GateFix9: both are on the screen). */
const shownFrames = (): number => (engine ? engine.framesDrawn + engine.framesSkipped : 0);
const raf = (cb: (ts: number) => void): number => {
  engineFrame = cb;
  return rafNative(afterEngineFrame);
};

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
      onLost: (reason) => lifecycle({ t: 'lost', reason }),
      onRestored: (compositor) => lifecycle({ t: 'restored', compositor }),
      requestCanvas: () =>
        new Promise<OffscreenCanvas>((resolve) => {
          canvasWaiter = resolve;
          postMain({ t: 'needCanvas' });
        }),
      canvasUnused: () => postMain({ t: 'canvasUnused' }),
      ...(goGuard ? { goGuard } : {}),
    },
  );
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
 * sender decodes at the window's size and asks only for a window of the picture's aspect (guidance 52); the link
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
  cueFlips!.offer(layer, meta.what !== undefined ? prescaleContent(c, scaleOnce) : c, monoNow(), meta);
}

function attachAsset(port: MessagePort): void {
  try {
    assetPort?.close();
  } catch {
    /* closed */
  }
  assetPort = port;
  port.onmessage = (ev: MessageEvent<AssetToRender>) => {
    const a = ev.data;
    if (a.t !== 'content') return;
    bitmaps.received(a.bitmap);
    bitmaps.received(a.over);
    const c: StackContent<ImageBitmap> =
      a.kind === SRC_SCENE
        ? {
            key: a.key,
            kind: SRC_SCENE,
            bitmap: a.bitmap,
            x: a.x,
            y: a.y,
            cueIndex: a.cueIndex,
            refresh: a.refresh,
            refreshFadeMs: a.refreshFadeMs,
            over: a.over ?? null,
            overX: a.overX,
            overY: a.overY,
            plane: a.plane,
            videoSlot: a.videoSlot,
            videoGen: a.videoGen,
          }
        : {
            key: a.key,
            kind: SRC_BITMAP,
            bitmap: a.bitmap,
            x: a.x,
            y: a.y,
            opaque: a.opaque,
            scale: a.scale,
            cueIndex: a.cueIndex,
            refresh: a.refresh,
            refreshFadeMs: a.refreshFadeMs,
          };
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
      });
      return;
    case 'flip':
      e.flip(m.layer, m.key, m.at, m.fadeMs, m.cueIndex);
      // The ring records the base path's slide flips too (go 0, what 'other'): arm H's plain GOs.
      cueFlips?.baseFlip(m.layer, m.key, m.at, m.cueIndex);
      return;
    case 'vframe':
      e.setVideoFrame(m.slot, m.frame, m.gen, m.startedAt, m.loopMs);
      return;
    case 'vclear':
      e.setVideoFrame(m.slot, null);
      return;
    case 'snapshot':
      e.setSnapshot(m.everyMs, m.width, m.height);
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
      return;
    case 'init':
      void init(m);
      return;
    case 'bitmapCounts':
      postMain({ t: 'bitmapCounts', id: m.id, counts: bitmaps.counts(), held: heldBitmaps() });
      return;
    default:
      handle(m);
  }
};
