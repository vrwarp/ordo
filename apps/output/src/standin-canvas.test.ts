import { describe, expect, it } from 'vitest';
import { outputSwitches } from './switches.ts';
import { STANDIN_CPU_CANVAS_ON, standInContextOptions, standInContext } from './standin-canvas.ts';

/*
 * d/svc item 3 (0.16.0 SS): the B1/G stand-in's own canvas asks for a CPU-backed context (`willReadFrequently`),
 * as the shared surface does, under `STANDIN_CPU_CANVAS_ON`; `?standin=gpu` keeps 0.15.0's plain (GPU-backed)
 * context for that window.
 */
const q = (s: string) => new URLSearchParams(s);

/** A fake OffscreenCanvas that records what each getContext was asked with. */
function fakeCanvas() {
  const asked: unknown[] = [];
  const ctx = { tag: 'ctx' };
  return {
    asked,
    ctx,
    canvas: {
      getContext(kind: string, opts?: unknown) {
        asked.push([kind, opts]);
        return ctx;
      },
    } as unknown as OffscreenCanvas,
  };
}

describe('stand-in canvas context (STANDIN_CPU_CANVAS_ON)', () => {
  it('is on in this build', () => {
    expect(STANDIN_CPU_CANVAS_ON).toBe(true);
  });

  it('asks for a CPU-backed context when on, and the plain context when off or ?standin=gpu', () => {
    expect(standInContextOptions({}, true)).toEqual({ willReadFrequently: true });
    expect(standInContextOptions({}, false)).toBeUndefined();
    expect(standInContextOptions({ standin: 'gpu' }, true)).toBeUndefined();
    const on = fakeCanvas();
    expect(standInContext(on.canvas, {}, true)).toBe(on.ctx);
    expect(on.asked).toEqual([['2d', { willReadFrequently: true }]]);
    const off = fakeCanvas();
    standInContext(off.canvas, {}, false);
    expect(off.asked).toEqual([['2d', undefined]]);
    const gpu = fakeCanvas();
    standInContext(gpu.canvas, { standin: 'gpu' });
    expect(gpu.asked).toEqual([['2d', undefined]]);
  });

  it('?standin=gpu is carried to the asset worker; any other value is refused and named', () => {
    expect(outputSwitches(q('standin=gpu'), false).drawing).toEqual({ standin: 'gpu' });
    const bad = outputSwitches(q('standin=cpu'), false);
    expect(bad.drawing).toEqual({});
    expect(bad.refusedValues).toEqual(['standin=cpu']);
  });
});
