import { describe, expect, it } from 'vitest';
import { HOLD_CPU_CANVAS_ON, holdContext } from './hold-canvas.ts';

/*
 * d/svc deepen1 (chaos-output 8b): the hold canvas (the main thread's copy of the last frame, shown while the render
 * worker or its GPU device is gone) is CPU-backed. A plain `getContext('2d')` is GPU-backed in Chromium: a GPU process
 * crash lost its pixels (contextlost, then a blank canvas) at the moment the hold was shown over the lost WebGPU
 * canvas, and the screen went black.
 */
function fakeCanvas() {
  const asked: unknown[] = [];
  return {
    asked,
    canvas: {
      getContext: (kind: string, o?: unknown) => {
        asked.push([kind, o]);
        return {} as CanvasRenderingContext2D;
      },
    } as unknown as HTMLCanvasElement,
  };
}

describe('hold canvas (HOLD_CPU_CANVAS_ON)', () => {
  it('is on in this build', () => {
    expect(HOLD_CPU_CANVAS_ON).toBe(true);
  });

  it('asks an opaque, CPU-backed 2D context when on', () => {
    const f = fakeCanvas();
    expect(holdContext(f.canvas)).not.toBeNull();
    expect(f.asked).toEqual([['2d', { alpha: false, willReadFrequently: true }]]);
  });

  it("off: 0.15.0's opaque context, GPU-backed", () => {
    const f = fakeCanvas();
    holdContext(f.canvas, false);
    expect(f.asked).toEqual([['2d', { alpha: false }]]);
  });
});
