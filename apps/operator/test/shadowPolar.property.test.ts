/**
 * ed1 EO-3 (`SHADOW_ANGLE_ON`): the shadow as distance + angle (degrees clockwise from +x in slide space, y down,
 * as PowerPoint's `dir`: dx = d·cos θ, dy = d·sin θ), derived from the stored dx/dy and never stored itself.
 * 1. a shadow written back with its own derived values is the same object (imported dx/dy round-trip exactly);
 * 2. any distance and angle written read back as written: the distance within 1e-3 px, the drawn offset within
 *    1e-3·√2 px (the stored dx/dy keep 3 decimals, as 0.15.0's writes), so the angle within 0.01° from 10 px on;
 * 3. a distance-only edit keeps the direction chip of a diagonal shadow, and the four chips give exactly
 *    45/135/225/315;
 * 4. the 0.15.0 helpers are unchanged (test/effectsOps.test.ts).
 * Red first.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DIRECTIONS,
  MAX_EFFECT_PX,
  shadowDirection,
  shadowPolar,
  withShadowDirection,
  withShadowPolar,
} from '../src/views/editor/effects.ts';

const COORD = 100_000;
const colour = fc.record({
  r: fc.integer({ min: 0, max: 255 }),
  g: fc.integer({ min: 0, max: 255 }),
  b: fc.integer({ min: 0, max: 255 }),
  a: fc.double({ min: 0, max: 1, noNaN: true }),
});
const shadow = fc.record({
  dx: fc.double({ min: -COORD, max: COORD, noNaN: true }),
  dy: fc.double({ min: -COORD, max: COORD, noNaN: true }),
  blur: fc.double({ min: 0, max: COORD, noNaN: true }),
  color: colour,
});
const RUNS = { numRuns: 1000 };
const angleGap = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(d, 360 - d);
};

describe('the shadow polar model (EO-3)', () => {
  it('1. a shadow written with its own derived values is itself', () => {
    fc.assert(
      fc.property(shadow, (s) => {
        const back = withShadowPolar(s, shadowPolar(s));
        expect(back).toBe(s);
        expect(Object.is(back.dx, s.dx) && Object.is(back.dy, s.dy)).toBe(true);
      }),
      RUNS,
    );
  });

  it('2. a distance and an angle read back as written', () => {
    fc.assert(
      fc.property(
        shadow,
        fc.double({ min: 0, max: MAX_EFFECT_PX, noNaN: true }),
        fc.double({ min: 0, max: 360, maxExcluded: true, noNaN: true }),
        (s, d, a) => {
          const w = withShadowPolar(s, { distance: d, angle: a });
          const p = shadowPolar(w);
          expect(Math.abs(p.distance - d)).toBeLessThanOrEqual(1e-3);
          const rad = (a * Math.PI) / 180;
          expect(Math.hypot(w.dx - d * Math.cos(rad), w.dy - d * Math.sin(rad))).toBeLessThanOrEqual(
            1e-3 * Math.SQRT2,
          );
          if (d >= 10) expect(angleGap(p.angle, a)).toBeLessThanOrEqual(0.01);
          expect(p.angle).toBeGreaterThanOrEqual(0);
          expect(p.angle).toBeLessThan(360);
          // Blur and colour are kept.
          expect(w.blur).toBe(w === s ? s.blur : Math.min(s.blur, MAX_EFFECT_PX));
        },
      ),
      RUNS,
    );
  });

  it('3. a distance-only edit keeps a diagonal’s chip; the chips are 45/135/225/315', () => {
    const want = { br: 45, bl: 135, tl: 225, tr: 315 } as const;
    fc.assert(
      fc.property(
        fc.constantFrom(...DIRECTIONS.map((d) => d.id)),
        fc.double({ min: 0.01, max: MAX_EFFECT_PX, noNaN: true }),
        fc.double({ min: 0.01, max: MAX_EFFECT_PX, noNaN: true }),
        (dir, d0, d1) => {
          const s = withShadowDirection(
            { dx: d0, dy: d0, blur: 4, color: { r: 0, g: 0, b: 0, a: 0.5 } },
            dir,
          );
          if (shadowPolar(s).distance === 0) return;
          expect(shadowPolar(s).angle).toBe(want[dir]);
          const t = withShadowPolar(s, { distance: d1 });
          if (shadowPolar(t).distance > 0) expect(shadowDirection(t)).toBe(dir);
        },
      ),
      RUNS,
    );
  });

  it('the polar of no shadow is off (distance 0); an imported shadow reads 8.1 px at 293°', () => {
    expect(shadowPolar(null)).toEqual({ distance: 0, angle: 0 });
    expect(shadowPolar(undefined)).toEqual({ distance: 0, angle: 0 });
    const p = shadowPolar({ dx: 3.175, dy: -7.4, blur: 4, color: { r: 0, g: 0, b: 0, a: 1 } });
    expect(Math.round(p.distance * 10) / 10).toBe(8.1);
    expect(Math.round(p.angle)).toBe(293);
  });
});

describe('the shadow controls (EO-3 UI)', () => {
  it('an imported shadow shows Distance 8.1 px and Angle 293° and writes nothing by being shown', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ShadowAngleControls } = await import('../src/views/editor/ShadowAngle.tsx');
    const writes: unknown[] = [];
    const s = { dx: 3.175, dy: -7.4, blur: 4, color: { r: 0, g: 0, b: 0, a: 1 } };
    const h = renderToStaticMarkup(
      createElement(ShadowAngleControls, {
        id: 'p',
        slideId: 's',
        shadow: s,
        base: () => s,
        disabled: false,
        undoKey: (c: string) => `fx:p:shadow:${c}`,
        write: (v: unknown) => writes.push(v),
      }),
    );
    expect(h).toMatch(
      /type="number"[^>]*value="8.1"[^>]*aria-label="Distance"|aria-label="Distance"[^>]*value="8.1"/,
    );
    expect(h).toMatch(/value="293"/);
    expect(h).toContain('aria-label="Angle"');
    expect(writes).toEqual([]);
  });
});
