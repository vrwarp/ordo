import type { MotionReport, MotionSlot } from './motion-player.ts';

/**
 * The output window's side of the motion worker (design/32 "Screens", ADR 0023; motion.worker.ts). The link says
 * which generated backgrounds are wanted (`set`); the worker is started with the first one, gets a channel to each
 * render worker (`renderStarted`), and is stopped when the operator turns the movement off. It is not one of the
 * supervised workers: without it every generated background is its still, so a worker that keeps failing is given up
 * for as long as the movement stays on, and nothing else in the window hears of it.
 *
 * The worker draws the countdown timers too (design/38). Those are wanted whatever the operator's switch says, and where
 * the pictures would be copied on the processor (no WebGPU), one a second is little enough to send.
 */

/** main → motion worker. */
export type MainToMotion =
  | {
      t: 'init';
      width: number;
      height: number;
      /** `?motion=force` (test mode): a software GPU is taken too, however slow. */
      force: boolean;
    }
  /** A channel end to a (re)started render worker; the previous one is closed. */
  | { t: 'port'; port: MessagePort }
  | { t: 'state'; slots: MotionSlot[] }
  /** Hub time = Date.now() + offset. */
  | { t: 'clock'; offset: number };

/** motion worker → main. */
export type MotionToMain =
  | { t: 'log'; line: string }
  | { t: 'report'; report: MotionReport }
  /**
   * The worker cannot go on. 'none': no suitable GPU; 'refused': the renderer cannot draw its frames; 'lost': the
   * GPU context was lost; 'error': it threw.
   */
  | { t: 'gone'; why: 'none' | 'refused' | 'lost' | 'error'; detail?: string };

/** What the host gives: a `Worker` (tests: a fake). */
export interface MotionWorkerLike {
  postMessage(m: MainToMotion, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<MotionToMain>) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export type MotionHostDeps = {
  make: () => MotionWorkerLike;
  /** The size the pictures are drawn at (`motionSize`). */
  width: number;
  height: number;
  force: boolean;
  /** Hands the render worker its end of the channel. */
  toRender: (port: MessagePort) => void;
  /** Empties the motion slots in the renderer: the stills show. */
  clear: () => void;
  log: (line: string) => void;
  after?: (ms: number, fn: () => void) => void;
};

/** Times a failed worker is started again before it is given up, and the wait before the first of them. */
export const MOTION_RESTARTS = 3;
export const MOTION_RESTART_MS = 2000;
/** A worker that ran this long was well: a failure after it counts as the first. */
const WELL_MS = 10 * 60_000;
/** A worker reports each second; one that has not for this long hangs. */
const SILENT_MS = 5000;

const GIVEN_UP = {
  none: 'still images: this computer has no suitable graphics',
  refused: 'still images: the renderer cannot play animated backgrounds',
  lost: 'still images: the graphics driver kept failing',
  error: 'still images: rendering kept failing',
} as const;

/**
 * The size of the moving picture for an output of `width` x `height`: full HD, or 1280 x 720 for one no larger than
 * that. Always 16:9, as the still; the renderer fits it as it fits the still.
 */
export function motionSize(width: number, height: number): { width: number; height: number } {
  return width <= 1280 && height <= 720 ? { width: 1280, height: 720 } : { width: 1920, height: 1080 };
}

export class MotionHost {
  private readonly deps: MotionHostDeps;
  private worker: MotionWorkerLike | undefined;
  private slots: MotionSlot[] = [];
  private on = false;
  /** What the renderer draws with; undefined until it runs. */
  private draws: 'webgpu' | '2d' | undefined;
  private offset = 0;
  private failures = 0;
  private startedAt = 0;
  private givenUp: keyof typeof GIVEN_UP | undefined;
  private report: MotionReport | undefined;
  private reportedAt = 0;

  constructor(deps: MotionHostDeps) {
    this.deps = deps;
  }

  /** The backgrounds wanted now (none is still `on`), or the operator's switch is off. */
  set(on: boolean, slots: MotionSlot[]): void {
    this.on = on;
    this.slots = slots;
    if (!on) {
      // Off and on again is the way to try once more.
      this.stop();
      this.failures = 0;
      this.givenUp = undefined;
      return;
    }
    this.sync();
  }

  /** Hub time = Date.now() + offset. */
  clock(offset: number): void {
    this.offset = offset;
    this.worker?.postMessage({ t: 'clock', offset });
  }

  /** The renderer runs with this compositor (after its start, and after a device loss). */
  compositor(kind: 'webgpu' | '2d'): void {
    // Without WebGPU each picture would be copied on the processor the words are drawn on.
    this.draws = kind;
    if (this.wanted().length || kind === 'webgpu' || this.deps.force) this.sync();
    else this.stop();
  }

  /** A new render worker holds none of the pictures and has no channel yet. */
  renderStarted(): void {
    this.draws = undefined;
    if (this.worker) this.connect();
  }

  /** The slots this renderer can take: without WebGPU only the countdowns, and those once a second. */
  private wanted(): MotionSlot[] {
    if (!this.draws) return [];
    if (this.draws === 'webgpu' || this.deps.force) return this.slots;
    return this.slots
      .filter((s) => s.countdown)
      .map((s) => ({ ...s, countdown: { ...s.countdown!, calm: true } }));
  }

  private sync(): void {
    if (!this.on || !this.draws) return;
    const slots = this.wanted();
    // A computer without graphics for the backgrounds can still draw a countdown.
    if (this.givenUp === 'none' && slots.some((s) => s.countdown)) this.givenUp = undefined;
    if (this.givenUp) return;
    if (this.worker) this.worker.postMessage({ t: 'state', slots });
    else if (slots.length) this.start(slots);
  }

  /** The live countdown's picture is on its way to the screen with the right time on it (`MotionReport.countdown`). */
  counts(): boolean {
    return !!this.report?.countdown && Date.now() - this.reportedAt < SILENT_MS / 2;
  }

  /** The link shows the countdown's time in words: no older picture of it may stay over them. */
  lost(): void {
    if (this.worker && Date.now() - Math.max(this.reportedAt, this.startedAt) > SILENT_MS)
      this.failed('error', 'it does not answer');
    else this.deps.clear();
  }

  private start(slots: MotionSlot[]): void {
    let w: MotionWorkerLike;
    try {
      w = this.deps.make();
    } catch (err) {
      this.failed('error', (err as Error).message);
      return;
    }
    this.worker = w;
    this.startedAt = Date.now();
    w.onmessage = (ev) => {
      if (this.worker !== w) return;
      const m = ev.data;
      if (m.t === 'log') this.deps.log(m.line);
      else if (m.t === 'report') {
        this.report = m.report;
        this.reportedAt = Date.now();
      } else this.failed(m.why, m.detail);
    };
    w.onerror = (e) => {
      if (this.worker === w) this.failed('error', String((e as ErrorEvent)?.message ?? 'worker error'));
    };
    const { width, height, force } = this.deps;
    w.postMessage({ t: 'init', width, height, force });
    w.postMessage({ t: 'clock', offset: this.offset });
    this.connect();
    w.postMessage({ t: 'state', slots });
  }

  private connect(): void {
    const { port1, port2 } = new MessageChannel();
    this.worker?.postMessage({ t: 'port', port: port1 }, [port1]);
    this.deps.toRender(port2);
  }

  private failed(why: keyof typeof GIVEN_UP, detail?: string): void {
    this.stop();
    this.failures = Date.now() - this.startedAt > WELL_MS ? 1 : this.failures + 1;
    this.deps.log(`motion worker stopped (${why}${detail ? `: ${detail.slice(0, 200)}` : ''})`);
    if (why === 'none' || why === 'refused' || this.failures > MOTION_RESTARTS) {
      this.givenUp = why;
      return;
    }
    const after = this.deps.after ?? ((ms, fn) => void setTimeout(fn, ms));
    after(MOTION_RESTART_MS * this.failures, () => this.sync());
  }

  private stop(): void {
    this.report = undefined;
    if (!this.worker) return;
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.terminate();
    this.worker = undefined;
    this.deps.clear();
  }

  /** One line for the diagnostics; undefined while the movement is off or nothing generated was wanted yet. */
  status(): string | undefined {
    if (!this.on) return undefined;
    if (this.givenUp) return GIVEN_UP[this.givenUp];
    if (!this.worker)
      return this.slots.length && this.draws !== 'webgpu' && !this.deps.force
        ? 'still images: no WebGPU'
        : undefined;
    const r = this.report;
    if (!r) return 'starting';
    const parts = [`${r.moving} moving, ${r.held} ready`];
    if (r.stopped) parts.push(`${r.stopped} still (too slow or unknown)`);
    if (r.moving) parts.push(`${r.frames} frames/s`);
    if (r.gpuMs !== undefined) parts.push(`${r.gpuMs} ms each`);
    return parts.join(', ');
  }
}
