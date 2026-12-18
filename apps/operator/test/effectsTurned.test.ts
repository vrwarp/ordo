/**
 * Deepen round 1, track E: the editor canvas draws a turned object in its node unturned and turns the drawing, while
 * every drawer casts an outer shadow in device px after the turn (on the screens it falls down right on the slide
 * whatever the turn). `inNodeFrame` turns the shadow back by the box's rotation, so the canvas's turn puts it where
 * the screens do (e2e/editor-effects-deep.spec.ts probes the pixels; the editor cast it down left at 90°), and only
 * where the node draws into its cache: a node drawn live is drawn on a turned context (`turnedContext`). Nothing
 * else changes (a picture's inner shadow is turned back too: also cast in device px): the same object for an
 * unturned object, one without a shadow or a text; equal objects by identity
 * (memoised), so a node's cache is not made again.
 */
import type { SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { inNodeFrame } from '../src/views/editor/effects.ts';
import { turnedContext } from '../src/views/editor/SlideCanvas.tsx';

const shadow = { dx: 8, dy: 8, blur: 18, color: { r: 0, g: 0, b: 0, a: 0.7 } };
const pic = (rotation: number, over: object = {}) =>
  ({
    id: 'p',
    type: 'image',
    box: { x: 100, y: 100, w: 400, h: 300, rotation },
    mediaId: 'm',
    fit: 'cover',
    shadow,
    ...over,
  }) as SlideObject;

/** `(x, y)` turned by `deg` clockwise (y down), as the canvas turns a node. */
const turn = (x: number, y: number, deg: number) => {
  const t = (deg * Math.PI) / 180;
  return [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
};

describe('inNodeFrame: a turned object casts its shadow on the slide axes', () => {
  it.each([90, 30, 180, 270, -45, 405])(
    'at %s°, the node shadow turned by the box lands at (8, 8)',
    (deg) => {
      const o = inNodeFrame(pic(deg)) as SlideObject & { shadow: typeof shadow };
      const [x, y] = turn(o.shadow.dx, o.shadow.dy, deg);
      expect(x).toBeCloseTo(8, 2);
      expect(y).toBeCloseTo(8, 2);
      expect(o.shadow.blur).toBe(18);
      expect(o.shadow.color).toEqual(shadow.color);
      expect(o.box).toEqual(pic(deg).box);
    },
  );
  it('90°: the node casts it up right, which the turn makes down right', () => {
    const o = inNodeFrame(pic(90)) as SlideObject & { shadow: typeof shadow };
    expect([o.shadow.dx, o.shadow.dy]).toEqual([8, -8]);
  });
  it('shapes too', () => {
    const s = {
      id: 's',
      type: 'shape',
      shape: 'rect',
      box: { x: 0, y: 0, w: 10, h: 10, rotation: 90 },
      shadow,
    } as SlideObject;
    expect((inNodeFrame(s) as typeof s & { shadow: typeof shadow }).shadow.dy).toBe(-8);
  });
  it('the same object when unturned, without a shadow, or a text; reflection and soft edge untouched, the inner shadow turned too', () => {
    for (const o of [pic(0), pic(360), pic(-720), pic(90, { shadow: undefined })])
      expect(inNodeFrame(o)).toBe(o);
    const t = {
      id: 't',
      type: 'text',
      box: { x: 0, y: 0, w: 1, h: 1, rotation: 90 },
      text: 'a',
    } as SlideObject;
    expect(inNodeFrame(t)).toBe(t);
    const inner = { dx: 4, dy: 4, blur: 10, color: shadow.color };
    const reflection = { stA: 0.5, stPos: 0, endA: 0, endPos: 0.5, blur: 1, dist: 0 };
    const o = inNodeFrame(pic(90, { innerShadow: inner, reflection, softEdge: 12 })) as SlideObject & {
      innerShadow: unknown;
      reflection: unknown;
      softEdge: number;
    };
    // The inner shadow is cast in device px too: turned back as the shadow (90°: (4, 4) -> (4, -4)).
    expect(o.innerShadow).toEqual({ ...inner, dx: 4, dy: -4 });
    expect(o.reflection).toBe(reflection);
    expect(o.softEdge).toBe(12);
  });
  it('memoised per object: the same input gives the same output', () => {
    const o = pic(90);
    expect(inNodeFrame(o)).toBe(inNodeFrame(o));
    expect(inNodeFrame(o)).not.toBe(o);
  });
});

describe('turnedContext: a node drawn live is drawn turned; one drawn into its cache is not', () => {
  const ctx = (deg: number, k = 1.5) => {
    const t = (deg * Math.PI) / 180;
    const m = {
      a: k * Math.cos(t),
      b: k * Math.sin(t),
      c: -k * Math.sin(t),
      d: k * Math.cos(t),
      e: 40,
      f: 7,
    };
    return { getTransform: () => m as unknown as DOMMatrix };
  };
  it('live: the context carries the turn (any scale and offset)', () => {
    for (const deg of [90, 30, -45, 270, 405]) expect(turnedContext(ctx(deg), deg)).toBe(true);
  });
  it('cache: the context is unturned', () => {
    for (const deg of [90, 30, -45, 270]) expect(turnedContext(ctx(0), deg)).toBe(false);
  });
  it('an unturned object, or a context that cannot tell, is not turned', () => {
    expect(turnedContext(ctx(0), 0)).toBe(false);
    expect(turnedContext(ctx(360), 360)).toBe(false);
    expect(turnedContext({}, 90)).toBe(false);
  });
});
