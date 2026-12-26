/// <reference lib="webworker" />
import type { GeneratedSpec } from '@ordo/domain';
import {
  createMotionEngine,
  MOTION_START,
  type MotionEngine,
  type MotionScene,
  motionScene,
} from '@ordo/renderer/motion/index.ts';

/**
 * Draws for the finder (design/32 "Finding one"), away from the page: the large picture, moving, and in the time that
 * leaves the small stills of the others. One engine draws both, so a picture whose still is there is large at once.
 *
 * The computer is often the one that draws the screens, so all of it is done in small pieces: a few programs at the
 * graphics driver, one frame, one still. The next piece waits until the graphics card is done with the last.
 *
 * The screens of that computer draw with the same process of the browser. A graphics driver that takes it down twice in
 * a short time leaves every window without WebGL for a while, and after three times until the browser is started again.
 * So when the graphics card goes there are no more pictures until the finder is opened again.
 */
export type Named = { key: string; spec: GeneratedSpec };
/**
 * 'failed': the graphics driver refused the recipe, or it is unknown. 'webgl': this browser has no WebGL 2. 'lost': the
 * graphics card went. With the last two no more pictures come.
 */
export type LargeState = 'waiting' | 'shown' | 'failed' | 'webgl' | 'lost';
export type FinderReq =
  | { t: 'start'; canvas: OffscreenCanvas }
  /** The large picture; `nr` is of this showing of it. */
  | ({ t: 'show'; nr: number } & Named)
  | { t: 'play'; playing: boolean }
  /** The stills wanted now, the most wanted first; in place of the ones asked for before. */
  | { t: 'stills'; want: Named[] };
export type FinderRes =
  /** What came of the showing `nr`; until this it is waited for. */
  | { t: 'large'; nr: number; state: Exclude<LargeState, 'waiting'> }
  /** A small still as a data URL; without one this computer cannot draw the recipe. */
  | { t: 'still'; key: string; url?: string };

/** As the mixer's preview. */
const SIZE = { width: 960, height: 540, divide: 1.5 };
const FRAME_MS = 33;
const SMALL = { width: 320, height: 180 };
/** Five pictures and the two that may come next have up to 62 programs; what was shown before stays quick too. */
const KEEP = 96;
/** How soon to ask again whether the graphics card is done. */
const ASK_MS = 4;
/** So long after the last word from the page the picture moves; then somebody has left it open, perhaps for good. */
const MOVES_MS = 120_000;

/** The page's canvas. */
let page: ImageBitmapRenderingContext;
let surface: OffscreenCanvas;
const small = new OffscreenCanvas(SMALL.width, SMALL.height);
const pen = small.getContext('2d', { alpha: false })!;
pen.imageSmoothingQuality = 'high';

let engine: MotionEngine | undefined;
/** Why there are no more. */
let over: 'webgl' | 'lost' | undefined;
/** The recipe that was given to the graphics card last, until it is seen to have lived through it. */
let hand: string | undefined;

/** The large picture: which showing, which recipe, and its scene until it is drawn and from then on. */
let nr = 0;
let large = '';
let wanted: MotionScene | undefined;
let shown: MotionScene | undefined;
let playing = true;
let clock = MOTION_START;
let last = 0;
/** The last word from the page. */
let heard = 0;

let stills: { key: string; scene: MotionScene | undefined }[] = [];
/** The stills answered: the page may ask for one again before the answer reaches it. */
const answered = new Set<string>();
/** Pieces of work on the stills since the large picture last moved. */
let pieces = 0;

let timer: ReturnType<typeof setTimeout> | undefined;

const post = (m: FinderRes) => self.postMessage(m);

function create(): MotionEngine | undefined {
  // A canvas whose graphics card went never gets it back: every engine has its own.
  surface = new OffscreenCanvas(SIZE.width, SIZE.height);
  surface.addEventListener('webglcontextlost', wake);
  return createMotionEngine(surface, { ...SIZE, software: true, keep: KEEP });
}

/** Draws the large picture and hands it to the page. */
function put(e: MotionEngine, s: MotionScene): boolean {
  if (!e.draw(s, clock)) return false;
  try {
    page.transferFromImageBitmap(surface.transferToImageBitmap());
    return true;
  } catch {
    // The graphics card went just now.
    return false;
  }
}

async function send(e: MotionEngine, key: string): Promise<void> {
  // The picture is taken here and now; only making a JPEG of it goes on while the next one is drawn.
  pen.drawImage(surface, 0, 0, SMALL.width, SMALL.height);
  const jpeg = await small.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  // If the graphics card went under it, it may be black.
  post({ t: 'still', key, url: e.lost() ? undefined : new FileReaderSync().readAsDataURL(jpeg) });
}

/** One small piece of work, the most wanted first. */
function work(e: MotionEngine, now: number): void {
  hand = undefined;
  if (wanted) {
    hand = large;
    const state = e.step(wanted, 4);
    if (state === 'compiling') return;
    const drawn = state === 'ready' && put(e, wanted);
    if (e.lost()) return;
    shown = drawn ? wanted : undefined;
    wanted = undefined;
    last = now;
    post({ t: 'large', nr, state: drawn ? 'shown' : 'failed' });
    return;
  }
  const still = stills[0];
  // Movement and stills take turns, so that neither waits for ever where drawing is slow: three pieces, one frame.
  if (shown && playing && now - last >= FRAME_MS && (!still || pieces >= 3)) {
    // A page that was hidden, or a long wait for the driver, does not make the picture jump.
    clock += Math.min(now - last, 200);
    last = now;
    pieces = 0;
    // While it stood still, many stills may have pushed its programs out.
    if (!put(e, shown)) wanted = shown;
    return;
  }
  if (!still) return;
  pieces++;
  hand = still.key;
  // One program at the driver at a time: many at once make the screens that share the graphics card late.
  const state = still.scene ? e.step(still.scene, 1) : 'failed';
  if (state === 'compiling') return;
  const drawn = state === 'ready' && e.draw(still.scene!, MOTION_START);
  if (e.lost()) return;
  stills.shift();
  answered.add(still.key);
  if (drawn) void send(e, still.key);
  else post({ t: 'still', key: still.key });
}

function end(why: 'webgl' | 'lost'): undefined {
  over = why;
  engine = undefined;
  post({ t: 'large', nr, state: why });
}

/** Does what comes next. After how many ms to look again; undefined: not before the page wants something. */
function next(now: number): number | undefined {
  engine ??= create();
  if (!engine) return end('webgl');
  if (engine.lost()) {
    // It is not drawn again: the page puts another in its place.
    if (hand) post({ t: 'still', key: hand });
    return end('lost');
  }
  if (!engine.busy()) work(engine, now);
  if (wanted || stills.length || hand) return ASK_MS;
  return shown && playing && now - heard < MOVES_MS ? last + FRAME_MS - now : undefined;
}

function tick(): void {
  const now = performance.now();
  const ms = next(now);
  // As long a rest as this took here. The graphics card gets no more than some milliseconds of it: it has less to do
  // at a time instead.
  if (ms !== undefined) timer = setTimeout(tick, Math.max(ms, performance.now() - now, ASK_MS));
}

/** Something changed: looks at once whether there is work now. */
function wake(): void {
  if (over) return;
  clearTimeout(timer);
  timer = setTimeout(tick, 0);
}

self.addEventListener('message', (ev: MessageEvent<FinderReq>) => {
  const m = ev.data;
  heard = performance.now();
  if (m.t === 'start') {
    m.canvas.width = SIZE.width;
    m.canvas.height = SIZE.height;
    page = m.canvas.getContext('bitmaprenderer')!;
  } else if (m.t === 'show') {
    nr = m.nr;
    large = m.key;
    wanted = motionScene(m.spec);
    // The one before stands still: the page is fading it out.
    shown = undefined;
    clock = MOTION_START;
    if (over || !wanted) post({ t: 'large', nr, state: over ?? 'failed' });
  } else if (m.t === 'play') {
    playing = m.playing;
    last = performance.now();
  } else
    stills = m.want
      .filter(({ key }) => !answered.has(key))
      .map(({ key, spec }) => ({ key, scene: motionScene(spec) }));
  wake();
});
