/**
 * 0.16.0 N4, N8 and the fit floor (`STORED_FIT_HOLD_ON`, `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON`): a text these
 * switches draw otherwise keys anew while the switch is on (`fitHold: 1`, `insetAnchor: 1`, `fitFloor: 1` in its drawn
 * part), so a picture baked with the switch off is never reused for it; every other text keeps its key, and with the
 * switches off every key is the one of before. The switches are injected (`drawnPart` opts, `PictureInputs`).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey } from './prerender.ts';
import type { Slide, TextObject, TextStyle } from './schemas.ts';

const text = (style: Partial<TextStyle>, extra: Partial<TextObject> = {}): TextObject => ({
  id: 't',
  type: 'text',
  box: { x: 100, y: 100, w: 600, h: 200, rotation: 0 },
  text: 'Grace and peace\nto you',
  style: { ...DEFAULT_LYRIC_STYLE, ...style },
  opacity: 1,
  ...extra,
});
const slide = (o: TextObject): Slide => ({ id: 's', objects: [o] }) as unknown as Slide;
type Sw = { fitHold?: boolean; insetAnchor?: boolean; fitFloor?: boolean };
const key = (s: Slide, sw: Sw) => {
  const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], ...sw };
  return prerenderKey(pictureSource(s, [], inputs));
};
const OFF: Sw = { fitHold: false, insetAnchor: false, fitFloor: false };
const marks = (s: Slide, sw: Sw) => {
  const o = drawnPart(s, [], sw).objects[0]!;
  return ['fitHold', 'insetAnchor', 'fitFloor'].filter((k) => o[k] !== undefined);
};

const held = text({
  autofit: 'shrink',
  lineModel: 'office',
  fitScale: { font: 0.8, spacing: 0.9 },
  fitHold: true,
});
const searched = text({ autofit: 'shrink', lineModel: 'office' }, { paras: [{ lineSpacing: 0.8 }] });
const tight = text(
  { valign: 'middle', insets: { l: 10, t: 150, r: 10, b: 150 } },
  { box: { x: 0, y: 72, w: 1440, h: 0, rotation: 0 } },
);

describe('the picture key and the 0.16.0 fit switches (N4, N8, fit floor)', () => {
  it('a held box keys anew with N4 on, and carries no floor mark (its stored scale is drawn)', () => {
    const s = slide(held);
    expect(key(s, { ...OFF, fitHold: true })).not.toBe(key(s, OFF));
    expect(marks(s, {})).toEqual(['fitHold']);
    expect(marks(s, OFF)).toEqual([]);
  });

  it('a box fitted by ordo with proportional spacing keys anew with the floor on', () => {
    const s = slide(searched);
    expect(key(s, { ...OFF, fitFloor: true })).not.toBe(key(s, OFF));
    expect(marks(s, {})).toEqual(['fitFloor']);
    // Single spacing, the ordo line model and a box that does not shrink keep their key.
    for (const o of [
      text({ autofit: 'shrink', lineModel: 'office', lineHeight: 1.2 }),
      text({ autofit: 'shrink', lineModel: 'ordo' }, { paras: [{ lineSpacing: 0.8 }] }),
      text({ lineModel: 'office' }, { paras: [{ lineSpacing: 0.8 }] }),
    ])
      expect(key(slide(o), {})).toBe(key(slide(o), OFF));
    // A box whose mark the switch ignores (N4 off) is fitted by ordo again, so the floor keys it.
    expect(marks(slide({ ...held, paras: [{ lineSpacing: 0.8 }] }), { fitHold: false })).toEqual([
      'fitFloor',
    ]);
  });

  it('a box shorter than its insets and not top-anchored keys anew with N8 on', () => {
    const s = slide(tight);
    expect(key(s, { ...OFF, insetAnchor: true })).not.toBe(key(s, OFF));
    expect(marks(s, {})).toEqual(['insetAnchor']);
    expect(marks(slide({ ...tight, style: { ...tight.style, valign: 'top' } }), {})).toEqual([]);
    // padding on every side counts when there are no insets
    expect(
      marks(slide(text({ padding: 120 }, { box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 } })), {}),
    ).toEqual(['insetAnchor']);
    expect(marks(slide(text({ padding: 20 })), {})).toEqual([]);
  });

  it('every other text keeps its key; switched off, every key is the one of before', () => {
    const plain = slide(text({}));
    expect(key(plain, {})).toBe(key(plain, OFF));
    for (const o of [held, searched, tight]) {
      const s = slide(o);
      expect(marks(s, OFF)).toEqual([]);
      const { fitHold: _a, insetAnchor: _b, fitFloor: _c, ...rest } = drawnPart(s, []).objects[0]!;
      expect(rest).toEqual(drawnPart(s, [], OFF).objects[0]);
    }
  });
});
