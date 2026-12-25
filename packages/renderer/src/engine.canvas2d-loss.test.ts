import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANVAS2D_LOSS_HOLD_ON, CANVAS2D_RESUME_FRAMES, CANVAS2D_RESUME_MS, RenderEngine } from './engine.ts';
import { LAYER_INDEX, SRC_BITMAP } from './stacks.ts';

/**
 * chaos-output "a GPU process crash under a Canvas 2D window" (docs/handoff-canvas2d-gpu-crash.md): a Canvas 2D
 * window's context lost with the GPU process raises the main thread's hold at once (`onLost`: its copy of the last frame
 * covers the lost canvas). Nothing is drawn while the hold covers it (the new GPU process starts cold); the restored
 * context is drawn again CANVAS2D_RESUME_MS after the browser restored it, or at once for a flip, and after
 * CANVAS2D_RESUME_FRAMES drawn frames `onRestored('2d')` is told (the next copy uncovers the canvas). Before, nothing
 * was told: the window showed the lost canvas, black, until the browser's restore and the new GPU process's first
 * frames. `CANVAS2D_LOSS_HOLD_ON`, read as an injected default (`EngineOptions.holdOn2dLoss`), tested both ways.
 */

type Listener = () => void;

class LossCanvas {
  readonly width = 64;
  readonly height = 36;
  readonly listeners = new Map<string, Listener[]>();
  fills = 0;
  getContext(): unknown {
    return new Proxy(
      {},
      {
        get: (_t, k) => (k === 'fillRect' ? () => this.fills++ : () => undefined),
        set: () => true,
      },
    );
  }
  addEventListener(type: string, fn: Listener): void {
    const l = this.listeners.get(type) ?? [];
    l.push(fn);
    this.listeners.set(type, l);
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
}

const FRAME_MS = 16;
const LOST = 'lost:the Canvas 2D context was lost';
/** The first frame CANVAS2D_RESUME_MS or more after a restore (counted from the restore). */
const QUIET_FRAMES = Math.ceil(CANVAS2D_RESUME_MS / FRAME_MS);

async function make(holdOn2dLoss?: boolean, snapEveryMs = 0) {
  const events: string[] = [];
  const canvas = new LossCanvas();
  let pending: ((ts: number) => void) | null = null;
  let ts = 0;
  const engine = new RenderEngine(
    {
      canvas: canvas as unknown as OffscreenCanvas,
      width: 64,
      height: 36,
      testPixel: false,
      forceCanvas2d: true,
      clear: { r: 0, g: 0, b: 0, a: 1 },
      clockOffset: 0,
      gpuRetryMs: 0,
      gpuFence: false,
      gpuUpload: false,
      ...(holdOn2dLoss !== undefined ? { holdOn2dLoss } : {}),
    },
    {
      raf: (cb) => {
        pending = cb;
        return 1;
      },
      wallNow: () => ts,
      setTimeout: () => 0,
      onLost: (reason) => events.push(`lost:${reason}`),
      onRestored: (k) => events.push(`restored:${k}`),
      onSnapshot: (b) => events.push(`snapshot:${(b as unknown as { n: number }).n}`),
      requestCanvas: async () => {
        events.push('needCanvas');
        return new LossCanvas() as unknown as OffscreenCanvas;
      },
    },
  );
  expect((await engine.start()).kind).toBe('2d');
  // Copies only where a test asks (a stubbed createImageBitmap); the main thread's side is host.ts.
  engine.setSnapshot(snapEveryMs, 64, 36);
  const frames = (n = 1) => {
    for (let i = 0; i < n; i++) {
      const cb = pending;
      pending = null;
      cb?.((ts += FRAME_MS));
    }
  };
  return { engine, events, canvas, frames, now: () => ts };
}

describe('RenderEngine: a Canvas 2D context lost with the GPU process', () => {
  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', LossCanvas);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ships on', () => {
    expect(CANVAS2D_LOSS_HOLD_ON).toBe(true);
  });

  it('raises the hold at the loss, draws nothing under it, and says restored once the quiet time is over and the context drawn', async () => {
    const { engine, events, canvas, frames } = await make();
    frames(3);
    canvas.fire('contextlost');
    // The hold goes up in the same turn as the loss: the main thread's copy covers the lost canvas.
    expect(events).toEqual([LOST]);
    expect(engine.telemetry().gpuLost).toBe(1);
    const lostFills = canvas.fills;
    frames(40);
    expect(canvas.fills, 'nothing is drawn on a lost context').toBe(lostFills);
    canvas.fire('contextrestored');
    // The new GPU process starts cold: the restored context is left alone for CANVAS2D_RESUME_MS (several idle-redraw
    // floors pass).
    frames(QUIET_FRAMES - 1);
    expect(canvas.fills, 'nothing is drawn before the quiet time is over').toBe(lostFills);
    expect(events, 'nothing is restored yet').toEqual([LOST]);
    frames(1);
    expect(canvas.fills, 'the first frame after it draws (the clear colour is filled)').toBe(lostFills + 1);
    expect(events, 'not before CANVAS2D_RESUME_FRAMES drawn frames').toEqual([LOST]);
    frames(CANVAS2D_RESUME_FRAMES - 1);
    expect(canvas.fills).toBe(lostFills + CANVAS2D_RESUME_FRAMES);
    expect(events).toEqual([LOST, 'restored:2d']);
    // No fresh canvas: the browser's restored context is drawn on.
    expect(events).not.toContain('needCanvas');
    frames(30);
    expect(events).toHaveLength(2);
  });

  it('a flip under the hold is drawn as soon as the context is back (a GO frame is drawn at once)', async () => {
    const { engine, events, canvas, frames, now } = await make();
    frames(3);
    canvas.fire('contextlost');
    frames(5);
    // A GO while the context is lost: the slide flips and the cue marker moves, nothing can be drawn yet.
    const bitmap = { width: 64, height: 36, close: () => undefined } as unknown as ImageBitmap;
    engine.offer(LAYER_INDEX.slide, { key: 'k', kind: SRC_BITMAP, bitmap, cueIndex: 4 });
    engine.flip(LAYER_INDEX.slide, 'k', now(), 0, 4);
    const before = canvas.fills;
    frames(5);
    expect(canvas.fills).toBe(before);
    expect(events).toEqual([LOST]);
    canvas.fire('contextrestored');
    frames(1);
    expect(canvas.fills, 'drawn on the first frame after the restore').toBe(before + 1);
    frames(CANVAS2D_RESUME_FRAMES - 1);
    expect(events).toEqual([LOST, 'restored:2d']);
    expect(engine.telemetry().slideCue).toBe(4);
  });

  it('a second loss raises the hold again; a loss under the hold waits for its own restore; a bare restore says nothing', async () => {
    const { events, canvas, frames } = await make();
    frames(2);
    canvas.fire('contextrestored');
    frames(2);
    expect(events).toEqual([]);
    canvas.fire('contextlost');
    canvas.fire('contextlost');
    expect(events, 'one loss told once').toEqual([LOST]);
    canvas.fire('contextrestored');
    frames(QUIET_FRAMES - 10);
    // Lost again before the quiet time is over: the count starts again at the next restore.
    canvas.fire('contextlost');
    frames(20);
    expect(events).toEqual([LOST]);
    canvas.fire('contextrestored');
    frames(QUIET_FRAMES - 1);
    expect(events).toEqual([LOST]);
    frames(CANVAS2D_RESUME_FRAMES);
    expect(events).toEqual([LOST, 'restored:2d']);
    canvas.fire('contextlost');
    canvas.fire('contextrestored');
    frames(QUIET_FRAMES + CANVAS2D_RESUME_FRAMES);
    expect(events).toEqual([LOST, 'restored:2d', LOST, 'restored:2d']);
  });

  it('hands the main thread no copy taken across the loss, and none under the hold; the first is of the restored frame', async () => {
    const asked: ((b: unknown) => void)[] = [];
    vi.stubGlobal('createImageBitmap', () => new Promise((r) => asked.push(r)));
    const { events, canvas, frames } = await make(true, 100);
    // An unchanged frame is drawn again (and copied) at the floor, IDLE_REDRAW_MS.
    frames(20);
    expect(asked.length).toBeGreaterThan(0);
    // A copy asked before the loss that comes back after it: the lost canvas's pixels, not the picture.
    canvas.fire('contextlost');
    for (const r of asked.splice(0)) r({ n: 1, close: () => undefined });
    await Promise.resolve();
    expect(events).toEqual([LOST]);
    canvas.fire('contextrestored');
    frames(QUIET_FRAMES - 1);
    expect(asked, 'no copy is asked of a canvas that is not drawn').toHaveLength(0);
    // The restored context drawn: the copy of that frame is handed over (it uncovers the window).
    frames(CANVAS2D_RESUME_FRAMES);
    expect(asked).toHaveLength(1);
    asked.shift()!({ n: 2, close: () => undefined });
    await Promise.resolve();
    expect(events).toEqual([LOST, 'restored:2d', 'snapshot:2']);
  });

  it('switch off (as before): a lost Canvas 2D context tells nothing; the restored one is drawn on the next frame', async () => {
    const { engine, events, canvas, frames } = await make(false);
    frames(3);
    canvas.fire('contextlost');
    frames(3);
    const before = canvas.fills;
    canvas.fire('contextrestored');
    frames(1);
    expect(canvas.fills).toBe(before + 1);
    expect(events).toEqual([]);
    expect(engine.telemetry().gpuLost).toBe(0);
  });
});
