import { describe, expect, it } from 'vitest';
import { officeAscent } from './officeAscent.ts';

describe('officeAscent', () => {
  it("shares a line's 1.2 em by the font's own ascent and descent", () => {
    expect(officeAscent('Calibri')).toBeCloseTo(0.9356, 4);
    expect(officeAscent('Arial')).toBeCloseTo(0.9722, 4);
    expect(officeAscent('Georgia')).toBeCloseTo(0.9687, 4);
    expect(officeAscent('Times New Roman')).toBeCloseTo(0.9659, 4);
    expect(officeAscent('Lucida Sans Unicode')).toBeCloseTo(0.8565, 4);
  });

  it('has the measured baseline of fonts whose tables were not at hand', () => {
    expect(officeAscent('Aptos')).toBe(0.924);
    expect(officeAscent('Garamond')).toBe(0.924);
    expect(officeAscent('Gill Sans MT')).toBe(0.942);
  });

  it('reads a family whatever its case and the space around it, and has a value for any other', () => {
    expect(officeAscent(' CALIBRI ')).toBe(officeAscent('Calibri'));
    for (const f of ['', 'constructor', '__proto__', 'A Private Face']) {
      expect(officeAscent(f)).toBeGreaterThan(0.9);
      expect(officeAscent(f)).toBeLessThan(1.05);
    }
  });
});
