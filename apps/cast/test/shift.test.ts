import { describe, expect, it } from 'vitest';
import { shiftAt } from '../src/shift.ts';

describe('the slow move against burning in', () => {
  it('goes around and comes back, never far', () => {
    const seen = new Set(Array.from({ length: 9 }, (_, i) => shiftAt(i).join()));
    expect(seen.size).toBe(9);
    expect(shiftAt(9)).toEqual([0, 0]);
    for (let i = 0; i < 9; i++) for (const v of shiftAt(i)) expect(Math.abs(v)).toBeLessThanOrEqual(3);
  });
});
