import { DEFAULT_LYRIC_STYLE, type TextObject, type TextStyle } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { formatRange } from '../src/views/editor/ops/text.ts';
import { applyLook } from '../src/views/editor/textLooks.ts';
import { TEXT_MARGINS, textRasterKey } from '../src/views/editor/textRaster.ts';

/** What the editor keeps of an imported ProPresenter text's paint (`outline.join`, `cast`, `paintSpan`, `overflow`). */

const black = { r: 0, g: 0, b: 0, a: 1 };
const outline = { width: 2, color: black, join: 'miter', cast: true } as const;
const text = (style: Partial<TextStyle> = {}, runs?: TextObject['runs']): TextObject => ({
  id: 't',
  type: 'text',
  box: { x: 0, y: 0, w: 400, h: 100, rotation: 0 },
  text: 'Amazing grace',
  style: { ...DEFAULT_LYRIC_STYLE, ...style },
  opacity: 1,
  ...(runs ? { runs } : {}),
});

describe('an imported outline in the editor', () => {
  it('keeps its corners and shadow through a run edit that does not touch it', () => {
    const o = formatRange(text({}, [{ start: 0, end: 7, outline }]), 0, 7, { fontWeight: 400 });
    expect(o.runs![0]).toMatchObject({ fontWeight: 400, outline });
  });

  it('keeps them when a patch carries the outline, and drops values it does not know', () => {
    const run = (v: unknown) =>
      formatRange(text({ outline: undefined }), 0, 7, { outline: v } as never).runs![0]!.outline;
    expect(run({ ...outline, width: 5 })).toEqual({ ...outline, width: 5 });
    expect(run({ ...outline, join: 'bevel', cast: 1 })).toEqual({ width: 2, color: black });
  });
});

it("a look's gradient covers the box, not an imported gradient's text block", () => {
  expect(applyLook(text({ paintSpan: 'text' }).style, 'gold')).not.toHaveProperty('paintSpan');
});

it('a clipped box has a raster of its own while it is edited; any other box one for both', () => {
  const clipped = text({ overflow: 'clip', wrap: false });
  expect(textRasterKey(clipped, 0, 1, TEXT_MARGINS, true)).not.toBe(textRasterKey(clipped, 0, 1));
  expect(textRasterKey(text(), 0, 1, TEXT_MARGINS, true)).toBe(textRasterKey(text(), 0, 1));
});
