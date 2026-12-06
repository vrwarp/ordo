import { describe, expect, it } from 'vitest';
import { type ScaleCanvas, type ScaledBitmap, canvasScaler, prescaleContent } from './prescale.ts';
import { SRC_BITMAP, SRC_SCENE, type StackContent } from './stacks.ts';

/** O28 (Q158): a B1 picture or stand-in narrower than the window is scaled once, when the render worker receives it. */

class FakeBitmap implements ScaledBitmap {
  closed = 0;
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  close(): void {
    this.closed++;
  }
}

/** A scaler that records each call and returns a fresh bitmap of the asked size. */
function recordingScaler() {
  const calls: { b: FakeBitmap; w: number; h: number; out: FakeBitmap }[] = [];
  const scaler = (b: FakeBitmap, w: number, h: number): FakeBitmap => {
    const out = new FakeBitmap(w, h);
    calls.push({ b, w, h, out });
    return out;
  };
  return { calls, scaler };
}

const picture = (b: FakeBitmap, scale?: number, extra: Partial<StackContent<FakeBitmap>> = {}) =>
  ({
    key: 'pic|f|1920',
    kind: SRC_BITMAP,
    bitmap: b,
    cueIndex: 4,
    opaque: true,
    ...(scale !== undefined ? { scale } : {}),
    ...extra,
  }) as StackContent<FakeBitmap>;

describe('prescaleContent (O28)', () => {
  it('scales a 1920 picture on a 3840 window to 3840x2160 once, closes the received one, offers it at scale 1', () => {
    const { calls, scaler } = recordingScaler();
    const b = new FakeBitmap(1920, 1080);
    const out = prescaleContent(picture(b, 2), scaler);
    expect(calls.map((c) => [c.b, c.w, c.h])).toEqual([[b, 3840, 2160]]);
    expect(out.bitmap).toBe(calls[0]!.out);
    expect(out.scale ?? 1).toBe(1);
    expect(b.closed, 'the received bitmap is closed once').toBe(1);
    expect(calls[0]!.out.closed, 'the scaled one is kept').toBe(0);
    // Everything else is carried over: the key, the cue, opaque, the offset.
    expect({ ...out, bitmap: null }).toEqual({ ...picture(b), bitmap: null });
  });

  it('scales to the drawn size of the stated scale (drawnPx), the rect the compositors drew it at', () => {
    const { calls, scaler } = recordingScaler();
    // 1366x768 from a 1280x720 stand-in: 1366/1280 = 1.0671875; 720 x that is 768.375, drawn 768.
    prescaleContent(picture(new FakeBitmap(1280, 720), 1366 / 1280), scaler);
    expect(calls.map((c) => [c.w, c.h])).toEqual([[1366, 768]]);
  });

  it('a stand-in (no opaque, any key) is scaled the same way', () => {
    const { calls, scaler } = recordingScaler();
    const b = new FakeBitmap(1920, 1080);
    const out = prescaleContent(picture(b, 2, { key: 'standin|x', opaque: undefined }), scaler);
    expect(calls).toHaveLength(1);
    expect(out.key).toBe('standin|x');
    expect(out.bitmap).toBe(calls[0]!.out);
  });

  it('leaves content at scale 1, without a scale, of another kind or without a bitmap as it is', () => {
    const { calls, scaler } = recordingScaler();
    const b = new FakeBitmap(1920, 1080);
    for (const c of [
      picture(b, 1),
      picture(b),
      picture(b, 0.5),
      picture(b, Number.NaN),
      picture(b, 2, { kind: SRC_SCENE }),
      picture(b, 2, { bitmap: null }),
    ]) {
      expect(prescaleContent(c, scaler)).toBe(c);
    }
    expect(calls).toEqual([]);
    expect(b.closed).toBe(0);
  });

  it('a scaler that throws leaves the content as it came (upscaled at composite), never dropped or closed', () => {
    const b = new FakeBitmap(1920, 1080);
    const c = picture(b, 2);
    const out = prescaleContent(c, () => {
      throw new Error('no canvas');
    });
    expect(out).toBe(c);
    expect(b.closed).toBe(0);
  });
});

describe('canvasScaler (O28)', () => {
  type Rec = Record<string, unknown> & { draws: unknown[][] };
  function fakeCanvas() {
    const made: { w: number; h: number; canvas: ScaleCanvas<FakeBitmap>; ctx: Rec; resized: number }[] = [];
    const make = (w: number, h: number): ScaleCanvas<FakeBitmap> => {
      const ctx: Rec = { draws: [] };
      ctx.drawImage = (...a: unknown[]) => {
        // The state at the draw: what the scaled pixels are made with.
        ctx.draws.push([
          ...a,
          ctx.imageSmoothingEnabled,
          ctx.imageSmoothingQuality,
          ctx.globalAlpha,
          ctx.globalCompositeOperation,
        ]);
      };
      const entry = { w, h, ctx, resized: 0, canvas: null as unknown as ScaleCanvas<FakeBitmap> };
      let width = w;
      let height = h;
      entry.canvas = {
        get width() {
          return width;
        },
        set width(v) {
          width = v;
          entry.resized++;
          // A resize resets the context state, as a real canvas does.
          for (const k of Object.keys(ctx)) if (k !== 'draws' && k !== 'drawImage') delete ctx[k];
        },
        get height() {
          return height;
        },
        set height(v) {
          height = v;
          entry.resized++;
          for (const k of Object.keys(ctx)) if (k !== 'draws' && k !== 'drawImage') delete ctx[k];
        },
        getContext: () => ctx,
        transferToImageBitmap: () => new FakeBitmap(width, height),
      };
      made.push(entry);
      return entry.canvas;
    };
    return { made, make };
  }

  it('draws the bitmap stretched to w x h, bilinear (low), full alpha, and returns the transferred bitmap', () => {
    const { made, make } = fakeCanvas();
    const scale = canvasScaler(make);
    const b = new FakeBitmap(1920, 1080);
    const out = scale(b, 3840, 2160);
    expect(made).toHaveLength(1);
    expect([made[0]!.w, made[0]!.h]).toEqual([3840, 2160]);
    expect(made[0]!.ctx.draws).toEqual([[b, 0, 0, 3840, 2160, true, 'low', 1, 'source-over']]);
    expect([out.width, out.height]).toEqual([3840, 2160]);
    expect(b.closed, 'the scaler leaves the received bitmap to its caller').toBe(0);
  });

  it('reuses one canvas, resized for another size with its smoothing set again', () => {
    const { made, make } = fakeCanvas();
    const scale = canvasScaler(make);
    scale(new FakeBitmap(1920, 1080), 3840, 2160);
    scale(new FakeBitmap(1920, 1080), 3840, 2160);
    const out = scale(new FakeBitmap(1280, 720), 1366, 768);
    expect(made).toHaveLength(1);
    expect(made[0]!.resized).toBe(2);
    expect([out.width, out.height]).toEqual([1366, 768]);
    expect(made[0]!.ctx.draws.map((d) => d.slice(3))).toEqual([
      [3840, 2160, true, 'low', 1, 'source-over'],
      [3840, 2160, true, 'low', 1, 'source-over'],
      [1366, 768, true, 'low', 1, 'source-over'],
    ]);
  });
});
