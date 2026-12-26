import { describe, expect, it } from 'vitest';
import { stepSwell, SWELL_DEFAULT, SWELL_DOWN_MS, SWELL_SECTIONS, SWELL_UP_MS, swellLevel } from './swell.ts';

describe('song-section swell (swell.ts)', () => {
  it('maps recognised worship and hymn section labels to sensible levels', () => {
    expect(swellLevel('Intro')).toBe(0.2);
    expect(swellLevel('Prayer')).toBe(0.2);
    expect(swellLevel('Instrumental')).toBe(0.2);
    expect(swellLevel('Verse 1')).toBe(0.32);
    expect(swellLevel('Stanza 4')).toBe(0.32);
    expect(swellLevel('Tag')).toBe(0.42);
    expect(swellLevel('Pre-Chorus 2')).toBe(0.55);
    expect(swellLevel('Chorus')).toBe(0.78);
    expect(swellLevel('Refrain')).toBe(0.78);
    expect(swellLevel('Bridge 1')).toBe(0.95);
    expect(swellLevel('Vamp')).toBe(0.95);
  });

  it('falls back to the steady middle level for unknown or missing labels', () => {
    expect(swellLevel(undefined)).toBe(SWELL_DEFAULT);
    expect(swellLevel('')).toBe(SWELL_DEFAULT);
    expect(swellLevel('Custom Section 99')).toBe(SWELL_DEFAULT);
    expect(SWELL_SECTIONS.length).toBeGreaterThanOrEqual(5);
  });

  it('eases up in 4 s and settles down in 8 s without overshooting', () => {
    // Rising 0 -> 1 takes SWELL_UP_MS (4000 ms).
    expect(stepSwell(0, 1, SWELL_UP_MS / 2)).toBeCloseTo(0.5, 4);
    expect(stepSwell(0, 1, SWELL_UP_MS)).toBe(1);
    expect(stepSwell(0, 1, SWELL_UP_MS * 3)).toBe(1);
    // Settling 1 -> 0 takes SWELL_DOWN_MS (8000 ms).
    expect(stepSwell(1, 0, SWELL_DOWN_MS / 2)).toBeCloseTo(0.5, 4);
    expect(stepSwell(1, 0, SWELL_DOWN_MS)).toBe(0);
    expect(stepSwell(1, 0, SWELL_DOWN_MS * 2)).toBe(0);
    // Zero dt returns current unchanged (or target if already within epsilon).
    expect(stepSwell(0.32, 0.78, 0)).toBe(0.78);
  });
});
