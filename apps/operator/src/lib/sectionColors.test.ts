import { describe, expect, it } from 'vitest';
import { sectionColorTone } from './sectionColors.ts';

describe('sectionColorTone (0.16.0 SO-3)', () => {
  it('absent colour: no tone; light colour: dark text; dark colour: light text', () => {
    expect(sectionColorTone(undefined)).toBeUndefined();
    expect(sectionColorTone({ r: 250, g: 240, b: 100 })).toMatchObject({
      bg: 'rgb(250,240,100)',
      fg: '#111827',
    });
    expect(sectionColorTone({ r: 20, g: 20, b: 120 })?.fg).toBe('#f9fafb');
  });
});
