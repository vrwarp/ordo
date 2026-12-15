import { describe, expect, it } from 'vitest';
import { TEXT_WARPS } from './schemas.ts';
import { isWordArtPreset, wordArtPresets } from './wordart.ts';

describe('the WordArt presets (wordart.ts)', () => {
  it("are the schema's 40 TEXT_WARPS, in its order", () => {
    expect(wordArtPresets()).toEqual([...TEXT_WARPS]);
  });

  it('tells a preset from any other value', () => {
    expect(isWordArtPreset('textArchUp')).toBe(true);
    for (const v of ['textNoShape', 'textFoo', '', 'constructor', '__proto__', undefined, 3, {}])
      expect(isWordArtPreset(v), String(v)).toBe(false);
  });
});
