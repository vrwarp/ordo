import { describe, expect, it } from 'vitest';
import { formatValue, niceScale } from './format.ts';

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
