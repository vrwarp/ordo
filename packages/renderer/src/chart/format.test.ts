import { describe, expect, it } from 'vitest';
import { autoScale, formatValue, niceScale } from './format.ts';

describe('chart number formats (track K)', () => {
  it('formats the common codes', () => {
    expect(formatValue(1234.5, 'General')).toBe('1234.5');
    expect(formatValue(1 / 3, undefined)).toBe('0.33');
    expect(formatValue(1234.5, '0')).toBe('1235');
    expect(formatValue(1234.5, '#,##0')).toBe('1,235');
    expect(formatValue(1234.567, '#,##0.00')).toBe('1,234.57');
    expect(formatValue(0.256, '0%')).toBe('26%');
    expect(formatValue(0.256, '0.0%')).toBe('25.6%');
    expect(formatValue(40000, '"$"#,##0')).toBe('$40,000');
    expect(formatValue(40000, '\\$#,##0')).toBe('$40,000');
    expect(formatValue(-1500, '#,##0;(#,##0)')).toBe('-1,500');
    expect(formatValue(12, '[Red]0.0" kg"')).toBe('12.0 kg');
    expect(formatValue(1e6, '#,##0,"k"')).toBe('1,000,000k');
  });

  it('never throws and stays short on hostile input', () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, -0, 1e300, -1e300])
      for (const code of ['', '0'.repeat(64), '%%%%', '"', '#,##0.0000000000000000000000', '[$-409]0'])
        expect(formatValue(v, code).length).toBeLessThanOrEqual(40);
    expect(formatValue(Number.NaN, '0')).toBe('');
  });
});

describe('nice value axes', () => {
  it('rounds a range out to round steps, zero included', () => {
    expect(niceScale(0, 5)).toEqual({ min: 0, max: 5, step: 1 });
    expect(niceScale(3, 97)).toEqual({ min: 0, max: 100, step: 20 });
    expect(niceScale(-12, 40)).toEqual({ min: -20, max: 40, step: 10 });
    expect(niceScale(0, 100_000)).toEqual({ min: 0, max: 100_000, step: 20_000 });
  });

  it('honours a fixed min and max and widens an empty range', () => {
    expect(niceScale(0, 5, 0, 10)).toMatchObject({ min: 0, max: 10 });
    expect(niceScale(7, 7)).toMatchObject({ min: 0 });
    const s = niceScale(5, 5, 5, 5);
    expect(s.max).toBeGreaterThan(s.min);
    const h = niceScale(-1e300, 1e300);
    expect(Number.isFinite(h.step) && h.step > 0).toBe(true);
    expect((h.max - h.min) / h.step).toBeLessThanOrEqual(12);
  });
});

describe('N7: the automatic value axis as PowerPoint draws it (autoScale)', () => {
  it('adds 5 % of the span above the data, then rounds up to the major unit', () => {
    // edge-cases#54/4: data up to 5 on a tall axis (room for 9 steps): 0 to 6 by 1, not 0 to 5.
    expect(autoScale(0, 5, { maxSteps: 9 })).toEqual({ min: 0, max: 6, step: 1 });
    // edge-cases#89: up to 8.2, room for 5 steps: 0 to 10 by 2.
    expect(autoScale(0, 8.2, { maxSteps: 5 })).toEqual({ min: 0, max: 10, step: 2 });
    // edge-cases#52: up to 5, room for 5 steps: 1 would make 6, so 2: 0 to 6.
    expect(autoScale(0, 5, { maxSteps: 5 })).toEqual({ min: 0, max: 6, step: 2 });
    // edge-cases#53/2: up to 5 on a small horizontal axis (2 steps): 0 to 10 by 5; stacked to 12.3: 0 to 20.
    expect(autoScale(0, 5, { maxSteps: 2 })).toEqual({ min: 0, max: 10, step: 5 });
    expect(autoScale(0, 12.3, { maxSteps: 2 })).toEqual({ min: 0, max: 20, step: 10 });
    // ... and on a small vertical one (6 steps): 0 to 6 by 1, and 0 to 15 by 5.
    expect(autoScale(0, 5, { maxSteps: 6 })).toEqual({ min: 0, max: 6, step: 1 });
    expect(autoScale(0, 12.3, { maxSteps: 6 })).toEqual({ min: 0, max: 15, step: 5 });
  });

  it('takes the next unit when the data maximum lands on one; the headroom below a negative minimum too', () => {
    expect(autoScale(0, 100, { maxSteps: 6 })).toEqual({ min: 0, max: 120, step: 20 });
    expect(autoScale(-3.2, 12, { maxSteps: 9 })).toEqual({ min: -4, max: 14, step: 2 });
    expect(autoScale(-10, 0, { maxSteps: 6 })).toEqual({ min: -12, max: 0, step: 2 });
  });

  it('percent stacking is 0 to 100 %, by the largest unit that fits', () => {
    expect(autoScale(0, 100, { maxSteps: 6, percent: true })).toEqual({ min: 0, max: 100, step: 20 });
    expect(autoScale(0, 100, { maxSteps: 2, percent: true })).toEqual({ min: 0, max: 100, step: 50 });
  });

  it("keeps an axis's own min and max, with a unit that fits", () => {
    expect(autoScale(0, 5, { fixedMin: 0, fixedMax: 8, maxSteps: 9 })).toEqual({ min: 0, max: 8, step: 1 });
    expect(autoScale(0, 5, { fixedMax: 100_000, maxSteps: 5 })).toEqual({
      min: 0,
      max: 100_000,
      step: 20_000,
    });
  });

  it("takes the axis's own major unit (c:majorUnit) when it gives one, the ends rounded out to it", () => {
    expect(autoScale(0, 3, { maxSteps: 2, major: 0.5 })).toEqual({ min: 0, max: 3.5, step: 0.5 });
    expect(autoScale(0, 5, { maxSteps: 5, major: 1 })).toEqual({ min: 0, max: 6, step: 1 });
    expect(autoScale(-3.2, 12, { maxSteps: 2, major: 5 })).toEqual({ min: -5, max: 15, step: 5 });
    expect(autoScale(0, 5, { fixedMin: 0, fixedMax: 8, maxSteps: 2, major: 4 })).toEqual({
      min: 0,
      max: 8,
      step: 4,
    });
    // A unit that is not a positive finite number is the automatic one; one too fine for 12 steps is doubled.
    for (const major of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(autoScale(0, 5, { maxSteps: 9, major }), `${major}`).toEqual({ min: 0, max: 6, step: 1 });
    const fine = autoScale(0, 5, { maxSteps: 9, major: 0.01 });
    expect((fine.max - fine.min) / fine.step).toBeLessThanOrEqual(12 + 1e-9);
  });

  it('a percent group beside other groups: its 0 to 100 % without headroom, the others with theirs', () => {
    expect(autoScale(0, 60, { maxSteps: 6, unpadded: [0, 100] })).toEqual({ min: 0, max: 100, step: 20 });
    expect(autoScale(0, 110, { maxSteps: 6, unpadded: [0, 100] })).toEqual({ min: 0, max: 120, step: 20 });
    expect(autoScale(-20, 50, { maxSteps: 9, unpadded: [-100, 100] })).toEqual({
      min: -100,
      max: 100,
      step: 50,
    });
  });

  it('never throws, never more than 12 steps, always a positive finite step', () => {
    for (const [lo, hi, n] of [
      [0, 0, 5],
      [7, 7, 1],
      [-1e300, 1e300, 9],
      [0, 1e-9, 0],
      [Number.NaN, 5, 5],
      [0, 5, Number.POSITIVE_INFINITY],
    ] as const) {
      const s = autoScale(lo, hi, { maxSteps: n });
      expect(Number.isFinite(s.step) && s.step > 0, `${lo} ${hi} ${n}`).toBe(true);
      expect(s.max).toBeGreaterThan(s.min);
      expect((s.max - s.min) / s.step).toBeLessThanOrEqual(12 + 1e-9);
    }
  });
});
