import { type CountdownSpec, countdownRun, type GeneratedSpec } from '@ordo/domain';
import type { CountdownPainter } from '@ordo/renderer/countdown/painter.ts';
import { MOTION_TEST_RGB, type MotionToRender, type RenderToMotion } from '@ordo/renderer/messages.ts';
import type { MotionEngine } from '@ordo/renderer/motion/engine.ts';
import { MOTION_START } from '@ordo/renderer/motion/size.ts';
import { type MotionScene, motionScene } from '@ordo/renderer/motion/spec.ts';
import { stepSwell, SWELL_DEFAULT } from '@ordo/renderer/motion/swell.ts';

/**
 * What the motion worker does at each animation frame (design/32 "Screens"), apart from the worker so that it can
 * be tested without a GPU: which generated background is drawn next, at what time of its own, and when to stop.
 *
 * The rules that keep the words safe:
 * - nothing is sent before the render worker has drawn the test frame as it should look;
 * - one frame at a time on the GPU, so a slow one never makes a queue the words wait behind;
 * - at most `UNACKED` pictures of a slot on their way to the render worker;
 * - a background the GPU cannot keep up with is stopped (`SlowGuard`) and its still, which lies under the motion on
 *   every screen, shows instead.
 *
 * It draws the countdown timers too (design/38), on a canvas of their own that needs no GPU. Those have one rule more:
 * their time is always true. So one this computer is too slow for is not stopped but drawn once a second.
 */

/** A countdown timer to draw: its recipe, the venue's time zone, and `calm`: one picture a second, nothing moves. */
export type CountdownWant = { spec: CountdownSpec; timeZone: string; calm?: boolean };

/** A generated background or a countdown wanted on a renderer slot (link → host → motion worker). */
export type MotionSlot = {
  slot: number;
  /** The link's generation of this use of the slot: the stack draws only frames that carry it. */
  gen: number;
  /** The one or the other. */
  spec?: GeneratedSpec;
  countdown?: CountdownWant;
  /** Hub time the picture started to move; absent while it is only armed: its first picture is held. */
  at?: number;
  /** Target song-section swell level (0..1) when `spec.swell` is enabled; absent keeps steady `SWELL_DEFAULT`. */
  level?: number;
};

/** Pictures a second. The motion is slow, so 30 look like 60 and cost half. */
export const MOTION_FPS = 30;
const FRAME_MS = 1000 / MOTION_FPS - 4;
const UNACKED = 2;
/** The render worker had no compositor for the test frame: asked again after this long. */
const TEST_AGAIN_MS = 500;

/** GPU time a picture may take on average, ms: with the words on top it must stay inside one frame at 60 Hz. */
export const SLOW_GPU_MS = 14;
/** The same measured by the clock, from the draw to the first tick that finds the GPU done: over two frames. */
export const SLOW_DONE_MS = 40;
/** The processor time one picture of a countdown may take on average, ms, for it to move. */
export const SLOW_DRAW_MS = 20;
/** The longest a countdown waits for the graphics driver to make its sky before it is drawn on a plain one. */
const SKY_WAIT_MS = 1000;
/** Every ending is over by then: a calm countdown shows this moment of it once it reaches zero. */
const CALM_END_MS = 20_000;
const WINDOW = 90;
const EARLY = 30;

/** Judges one background's speed from its frames: `add` answers true once it is too slow to go on. */
export class SlowGuard {
  private readonly limit: number;
  private n = 0;
  private sum = 0;
  private bad = 0;
  constructor(limit: number) {
    this.limit = limit;
  }

  add(ms: number): boolean {
    this.n++;
    // One long stall (another program, a compile) must not decide a window.
    this.sum += Math.min(ms, this.limit * 6);
    if (this.n >= EARLY && this.sum / this.n > this.limit * 2.5) return true;
    if (this.n < WINDOW) return false;
    this.bad = this.sum / this.n > this.limit ? this.bad + 1 : 0;
    this.n = 0;
    this.sum = 0;
    return this.bad >= 2;
  }
}

/** How each distinct background went; kept while the worker lives, so a slow one is not tried at every song. */
type Painter = Pick<CountdownPainter, 'ready' | 'draw'>;

type Judged = {
  scene?: MotionScene;
  stopped?: 'slow' | 'failed' | 'unknown';
  gpu: SlowGuard;
  done: SlowGuard;
  /** A countdown: this computer proved too slow for its movement. */
  calm?: boolean;
};

type Item = MotionSlot & {
  rec: Judged;
  /** A countdown's own painter: each showing is another drawing (`CountdownSpec.seed`). */
  painter?: Painter;
  drawnAt: number;
  /** Current eased swell level and the frame clock timestamp it was updated at. */
  currentLevel: number;
  levelAt: number;
  /** A frame of this slot and generation went to the render worker. */
  sent: boolean;
  unacked: number;
  /** A countdown: when it was first wanted, and the second (or the end) its last picture shows. */
  since: number;
  shows?: number;
};

export type MotionReport = {
  /** Backgrounds moving, held on their first picture, and stopped. */
  moving: number;
  held: number;
  stopped: number;
  /** Mean GPU time of the frames since the last report, ms, where the browser tells it; frames drawn since. */
  gpuMs?: number;
  frames: number;
  /** The live countdown's picture on its way to the screen has the right time on it. */
  countdown?: true;
};

export type MotionPlayerDeps = {
  /** Absent: this computer has no graphics for generated backgrounds. Countdowns do without. */
  engine?: MotionEngine;
  /** The countdowns' canvas, their painters, and a video frame of it as it is now. */
  drawn: {
    canvas: OffscreenCanvas;
    painter: (scene: string, seed: number) => Painter | undefined;
    grab: (us: number) => VideoFrame;
    /** The test frame, where there is no engine to draw it. */
    plain: (rgb: readonly number[]) => void;
  };
  /** A video frame of the engine's canvas as it is now, time-stamped `us`. */
  grab: (us: number) => VideoFrame;
  post: (m: MotionToRender, transfer?: Transferable[]) => void;
  hubNow: () => number;
  /** The clock drawing is timed by (`performance.now`). */
  now?: () => number;
  log: (line: string) => void;
  /** Judge the speed (off with `?motion=force`, whose software GPU is slow by nature). */
  guard: boolean;
};

export class MotionPlayer {
  private readonly deps: MotionPlayerDeps;
  private items: Item[] = [];
  private readonly records = new Map<string, Judged>();
  /** The render worker's answer to the test frame: undefined not asked, null asked. */
  private tested: boolean | null | undefined;
  private testAfter = 0;
  /** The frame on the GPU: whose it is, when it was drawn, and the ticks that found it unfinished. */
  private onGpu: { rec: Judged; at: number; waits: number } | null = null;
  private frames = 0;
  private gpuSum = 0;
  private gpuN = 0;

  constructor(deps: MotionPlayerDeps) {
    this.deps = deps;
  }

  /** The render worker refused the test frame: it cannot show this worker's pictures. */
  get refused(): boolean {
    return this.tested === false;
  }

  /** The backgrounds wanted now, the most important first. A slot no longer wanted is emptied. */
  set(slots: readonly MotionSlot[]): void {
    const before = this.items;
    this.items = slots.map((s) => {
      const had = before.find((i) => i.slot === s.slot && i.gen === s.gen);
      if (had) {
        // Armed again after it was live: back to its first picture.
        if (s.at === undefined && had.at !== undefined) had.sent = false;
        had.at = s.at;
        had.level = s.level;
        if (s.countdown && s.countdown.spec.seed !== had.countdown?.spec.seed) {
          had.painter = this.painterOf(s.countdown.spec);
          had.sent = false;
          had.since = this.deps.hubNow();
        }
        had.countdown = s.countdown;
        return had;
      }
      const initialLevel = s.level ?? SWELL_DEFAULT;
      const painter = s.countdown && this.painterOf(s.countdown.spec);
      return {
        ...s,
        painter,
        rec: s.countdown ? this.drawnRecord(s.countdown.spec.scene, !!painter) : this.judged(s.spec!),
        drawnAt: -Infinity,
        currentLevel: initialLevel,
        levelAt: -1,
        sent: false,
        unacked: 0,
        since: this.deps.hubNow(),
      };
    });
    for (const b of before)
      if (b.sent && !this.items.some((i) => i.slot === b.slot)) this.deps.post({ t: 'vclear', slot: b.slot });
  }

  private judged(spec: GeneratedSpec): Judged {
    const id = JSON.stringify(spec);
    let r = this.records.get(id);
    if (!r) {
      r = { gpu: new SlowGuard(SLOW_GPU_MS), done: new SlowGuard(SLOW_DONE_MS) };
      try {
        r.scene = motionScene(spec);
      } catch {
        /* a damaged recipe: the still stays */
      }
      if (!r.scene) r.stopped = 'unknown';
      this.records.set(id, r);
    }
    return r;
  }

  private painterOf({ scene, seed }: CountdownSpec): Painter | undefined {
    return this.deps.drawn.painter(scene, seed);
  }

  /** How fast this computer draws a countdown, whichever drawing of it. */
  private drawnRecord(scene: string, known: boolean): Judged {
    const id = `countdown|${scene}`;
    let r = this.records.get(id);
    if (!r) {
      r = { gpu: new SlowGuard(SLOW_DRAW_MS), done: new SlowGuard(SLOW_DONE_MS) };
      if (!known) r.stopped = 'unknown';
      this.records.set(id, r);
    }
    return r;
  }

  /** A new channel to a render worker that has none of the pictures. */
  connected(): void {
    this.tested = undefined;
    this.testAfter = 0;
    for (const i of this.items) {
      i.sent = false;
      i.unacked = 0;
    }
  }

  onRender(m: RenderToMotion, now: number): void {
    if (m.t === 'ack') {
      const i = this.items.find((x) => x.slot === m.slot);
      if (i && i.unacked > 0) i.unacked--;
    } else if (m.t === 'again') this.connected();
    else if (m.ok === null) {
      this.tested = undefined;
      this.testAfter = now + TEST_AGAIN_MS;
    } else {
      this.tested = m.ok;
      if (!m.ok) this.deps.log("the renderer cannot draw the motion worker's images: still images instead");
    }
  }

  /** GPU time of a drawn frame (`MotionEngineOpts.onTime`). */
  onTime(scene: MotionScene, ms: number): void {
    this.gpuSum += ms;
    this.gpuN++;
    for (const r of this.records.values()) if (r.scene === scene && r.gpu.add(ms)) this.stop(r, 'slow', ms);
  }

  private stop(r: Judged, why: 'slow' | 'failed', ms?: number): void {
    if (r.stopped || (why === 'slow' && !this.deps.guard)) return;
    r.stopped = why;
    this.deps.log(
      why === 'slow'
        ? `a generated background is too slow for this computer (${Math.round(ms ?? 0)} ms per frame): showing a still image instead`
        : 'the graphics driver refused a generated background: its still shows',
    );
    for (const i of this.items)
      if (i.rec === r && i.sent) {
        i.sent = false;
        this.deps.post({ t: 'vclear', slot: i.slot });
      }
  }

  /** One animation frame at `ts` (ms, the frame clock). False when nothing is left to draw until something changes. */
  tick(ts: number): boolean {
    const { engine } = this.deps;
    if (engine?.lost() || this.tested === false) return false;
    if (!this.items.some((i) => !i.rec.stopped)) return false;
    // A countdown does not wait for the GPU to be done with a background, nor for one to be made ready.
    if (this.tested === true && this.tickCountdowns(ts)) return true;
    if (engine?.busy()) {
      if (this.onGpu) this.onGpu.waits++;
      return true;
    }
    if (this.onGpu) {
      const { rec, at, waits } = this.onGpu;
      this.onGpu = null;
      // Done by the next tick is never slow, whatever the display's rate (a projector may run at 24 Hz).
      if (rec.done.add(waits ? ts - at : 0)) this.stop(rec, 'slow', ts - at);
    }
    if (this.tested !== true) {
      if (this.tested === undefined && ts >= this.testAfter) {
        if (engine) engine.plain(MOTION_TEST_RGB);
        else this.deps.drawn.plain(MOTION_TEST_RGB);
        this.tested = null;
        const frame = engine ? this.deps.grab(0) : this.deps.drawn.grab(0);
        this.deps.post({ t: 'test', frame }, [frame]);
      }
      // The programs may compile meanwhile.
      for (const i of this.items) {
        if (i.rec.scene && !i.rec.stopped) engine?.prepare(i.rec.scene);
        i.painter?.ready();
      }
      return true;
    }
    let next: Item | undefined;
    // A countdown is never done: it is looked at again at every frame.
    let waiting = this.items.some((i) => i.countdown && !i.rec.stopped);
    for (const i of this.items) {
      const scene = i.rec.scene;
      if (!engine || !scene || i.rec.stopped) continue;
      const state = engine.prepare(scene);
      if (state === 'failed') {
        this.stop(i.rec, 'failed');
        continue;
      }
      // Only held on its first picture, and that is there.
      if (i.at === undefined && i.sent) continue;
      waiting = true;
      if (state === 'compiling' || i.unacked >= UNACKED || ts - i.drawnAt < FRAME_MS) continue;
      if (!next || i.drawnAt < next.drawnAt) next = i;
    }
    if (next) this.draw(next, ts);
    return waiting;
  }

  private draw(i: Item, ts: number): void {
    const target = i.level ?? SWELL_DEFAULT;
    if (i.at === undefined || i.levelAt < 0) i.currentLevel = target;
    else i.currentLevel = stepSwell(i.currentLevel, target, Math.max(0, ts - i.levelAt));
    i.levelAt = ts;
    const moved = i.at === undefined ? 0 : Math.max(0, this.deps.hubNow() - i.at);
    if (!this.deps.engine?.draw(i.rec.scene!, MOTION_START + moved, i.currentLevel)) return;
    const frame = this.deps.grab(Math.round(ts * 1000));
    i.drawnAt = ts;
    i.sent = true;
    i.unacked++;
    this.frames++;
    this.onGpu = { rec: i.rec, at: ts, waits: 0 };
    this.deps.post({ t: 'vframe', slot: i.slot, frame, gen: i.gen }, [frame]);
  }

  /** Draws the countdown whose turn it is; false when none needs a picture now. */
  private tickCountdowns(ts: number): boolean {
    const hub = this.deps.hubNow();
    let next:
      | { i: Item; moment: { leftMs: number; totalMs: number; sinceMs: number }; shows: number }
      | undefined;
    for (const i of this.items) {
      const { countdown: c, rec } = i;
      if (!c || rec.stopped || i.unacked >= UNACKED) continue;
      const { targetMs, totalMs } = countdownRun(c.spec, i.at ?? hub, c.timeZone);
      const leftMs = Math.max(0, Math.min(totalMs, targetMs - hub));
      const calm = c.calm === true || rec.calm === true;
      const over = i.at !== undefined && hub >= targetMs;
      const sinceMs = !over ? 0 : calm ? CALM_END_MS : hub - targetMs;
      // Ready and calm ones stand still between two seconds.
      const stands = calm || i.at === undefined;
      const left = i.at === undefined && c.spec.lengthMs !== undefined ? totalMs : leftMs;
      const shows = over ? -1 : Math.ceil(left / 1000);
      if (stands ? i.sent && i.shows === shows : ts - i.drawnAt < FRAME_MS) continue;
      if (!i.painter!.ready() && hub - i.since < SKY_WAIT_MS) continue;
      if (!next || i.drawnAt < next.i.drawnAt)
        next = { i, moment: { leftMs: left, totalMs, sinceMs }, shows };
    }
    if (!next) return false;
    const { i, moment, shows } = next;
    const still = i.at === undefined || i.countdown!.calm === true || i.rec.calm === true;
    const { drawn, now = () => performance.now() } = this.deps;
    const from = now();
    i.painter!.draw(drawn.canvas, moment, from, still ? { still } : {});
    const frame = drawn.grab(Math.round(ts * 1000));
    const took = now() - from;
    if (!still && this.deps.guard && i.rec.gpu.add(took)) {
      i.rec.calm = true;
      this.deps.log(
        `a countdown is too slow for this computer (${Math.round(took)} ms per frame): drawing it once a second`,
      );
    }
    i.drawnAt = ts;
    i.sent = true;
    i.shows = shows;
    i.unacked++;
    this.frames++;
    this.deps.post({ t: 'vframe', slot: i.slot, frame, gen: i.gen }, [frame]);
    return true;
  }

  /** Whether the live countdown's last picture says the time it is, within the second it takes to report it. */
  private countdownTrue(): boolean {
    const hub = this.deps.hubNow();
    return this.items.some((i) => {
      if (!i.countdown || i.at === undefined || !i.sent || i.rec.stopped) return false;
      const { targetMs } = countdownRun(i.countdown.spec, i.at, i.countdown.timeZone);
      const sec = Math.max(0, Math.ceil((targetMs - hub) / 1000));
      return Math.abs(Math.max(0, i.shows ?? Infinity) - sec) <= 1;
    });
  }

  /** What happened since the last report. */
  report(): MotionReport {
    const live = this.items.filter((i) => !i.rec.stopped);
    const r: MotionReport = {
      moving: live.filter((i) => i.at !== undefined).length,
      held: live.filter((i) => i.at === undefined).length,
      stopped: this.items.length - live.length,
      frames: this.frames,
    };
    if (this.countdownTrue()) r.countdown = true;
    if (this.gpuN) r.gpuMs = Math.round((this.gpuSum / this.gpuN) * 10) / 10;
    this.frames = 0;
    this.gpuSum = 0;
    this.gpuN = 0;
    return r;
  }
}
