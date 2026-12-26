import type { GeneratedSpec } from '@ordo/domain';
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
 */

/** A generated background wanted on a renderer slot (link → host → motion worker). */
export type MotionSlot = {
  slot: number;
  /** The link's generation of this use of the slot: the stack draws only frames that carry it. */
  gen: number;
  spec: GeneratedSpec;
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
type Judged = {
  scene?: MotionScene;
  stopped?: 'slow' | 'failed' | 'unknown';
  gpu: SlowGuard;
  done: SlowGuard;
};

type Item = MotionSlot & {
  rec: Judged;
  drawnAt: number;
  /** Current eased swell level and the frame clock timestamp it was updated at. */
  currentLevel: number;
  levelAt: number;
  /** A frame of this slot and generation went to the render worker. */
  sent: boolean;
  unacked: number;
};

export type MotionReport = {
  /** Backgrounds moving, held on their first picture, and stopped. */
  moving: number;
  held: number;
  stopped: number;
  /** Mean GPU time of the frames since the last report, ms, where the browser tells it; frames drawn since. */
  gpuMs?: number;
  frames: number;
};

export type MotionPlayerDeps = {
  engine: MotionEngine;
  /** A video frame of the engine's canvas as it is now, time-stamped `us`. */
  grab: (us: number) => VideoFrame;
  post: (m: MotionToRender, transfer?: Transferable[]) => void;
  hubNow: () => number;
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
        return had;
      }
      const initialLevel = s.level ?? SWELL_DEFAULT;
      return {
        ...s,
        rec: this.judged(s.spec),
        drawnAt: -Infinity,
        currentLevel: initialLevel,
        levelAt: -1,
        sent: false,
        unacked: 0,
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
    if (engine.lost() || this.tested === false) return false;
    if (!this.items.some((i) => !i.rec.stopped)) return false;
    if (engine.busy()) {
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
        engine.plain(MOTION_TEST_RGB);
        this.tested = null;
        const frame = this.deps.grab(0);
        this.deps.post({ t: 'test', frame }, [frame]);
      }
      // The programs may compile meanwhile.
      for (const i of this.items) if (i.rec.scene && !i.rec.stopped) engine.prepare(i.rec.scene);
      return true;
    }
    let next: Item | undefined;
    let waiting = false;
    for (const i of this.items) {
      const scene = i.rec.scene;
      if (!scene || i.rec.stopped) continue;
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
    if (!this.deps.engine.draw(i.rec.scene!, MOTION_START + moved, i.currentLevel)) return;
    const frame = this.deps.grab(Math.round(ts * 1000));
    i.drawnAt = ts;
    i.sent = true;
    i.unacked++;
    this.frames++;
    this.onGpu = { rec: i.rec, at: ts, waits: 0 };
    this.deps.post({ t: 'vframe', slot: i.slot, frame, gen: i.gen }, [frame]);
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
    if (this.gpuN) r.gpuMs = Math.round((this.gpuSum / this.gpuN) * 10) / 10;
    this.frames = 0;
    this.gpuSum = 0;
    this.gpuN = 0;
    return r;
  }
}
