import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart } from './prerender.ts';
import type { Slide, TextObject } from './schemas.ts';
import { mitredText, TEXT_MITER_LIMIT } from './textMiter.ts';

const outline = { width: 4, color: { r: 0, g: 0, b: 0, a: 1 } };
const mitre = { ...outline, join: 'miter' as const };
const slide = (style: Partial<TextObject['style']>, extra: Partial<TextObject> = {}): Slide => ({
  id: 's',
  objects: [
    {
      id: 't',
      type: 'text',
      box: { x: 0, y: 0, w: 400, h: 300, rotation: 0 },
      text: 'down in worship',
      style: { ...DEFAULT_LYRIC_STYLE, outline: undefined, ...style },
      opacity: 1,
      ...extra,
    },
  ],
});
const mark = (s: Slide) => drawnPart(s, []).objects[0]!.textMiter;

describe('the picture key and the text miter limit', () => {
  it('marks mitred text with the limit, so a picture with the old spikes never matches', () => {
    expect(mark(slide({ outline: mitre }))).toBe(TEXT_MITER_LIMIT);
    expect(mark(slide({}, { runs: [{ start: 0, end: 4, outline: mitre }] }))).toBe(TEXT_MITER_LIMIT);
    expect(mitredText({ type: 'shape', table: { base: { outline: mitre } } })).toBe(true);
    expect(mitredText({ type: 'shape', table: { base: {}, runStyles: [{ outline: mitre }] } })).toBe(true);
  });

  it('leaves every other key alone', () => {
    for (const s of [slide({}), slide({ outline }), slide({ outline: { ...outline, join: 'round' } })])
      expect(mark(s)).toBeUndefined();
    expect(mitredText({ type: 'shape' })).toBe(false);
  });
});
