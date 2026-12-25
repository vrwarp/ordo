import { describe, expect, it } from 'vitest';
import { cleanPrefs, stepNotes } from '../src/decks/presenterPrefs.ts';

describe('the presenter view as this browser remembers it', () => {
  it('starts with the slide wider than the notes, and holds what is stored to what fits', () => {
    expect(cleanPrefs(null)).toEqual({ split: 60, grid: false, notes: 22 });
    expect(cleanPrefs({ split: 5, grid: true, notes: 30 })).toEqual({ split: 30, grid: true, notes: 30 });
    expect(cleanPrefs({ split: 99, grid: 'yes', notes: 1 })).toEqual({ split: 80, grid: false, notes: 22 });
    expect(cleanPrefs({ split: Number.NaN })).toEqual({ split: 60, grid: false, notes: 22 });
  });
  it('steps the notes, and stops at either end', () => {
    expect(stepNotes(22, 1)).toBe(26);
    expect(stepNotes(22, -1)).toBe(20);
    expect(stepNotes(14, -1)).toBe(14);
    expect(stepNotes(72, 1)).toBe(72);
  });
});
