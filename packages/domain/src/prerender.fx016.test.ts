/**
 * 0.16.0 F0 (tracks BT1, BT2): the picture key of bent text with letter spacing and with the Boxed look. Owner
 * precedent (C3 X2 question 2, "key, not version"): only the affected slides' pictures are made again, every other
 * picture keeps its key. The switches are injected (`drawnPart` opts, `PictureInputs`), never edited.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey } from './prerender.ts';
import type { Slide, TextObject } from './schemas.ts';

const box = { x: 100, y: 100, w: 1200, h: 400, rotation: 0 };
const text = (extra: Partial<TextObject> = {}, style: Partial<TextObject['style']> = {}): TextObject => ({
  id: 't',
  type: 'text',
  box,
  text: 'Rejoice',
  style: { ...DEFAULT_LYRIC_STYLE, ...style },
  opacity: 1,
  ...extra,
});
const slide = (o: TextObject): Slide => ({ id: 's', objects: [o] });
const warp = { warp: { preset: 'textArchUp' as const } };
type Sw = { warpSpacing?: boolean; warpBox?: boolean };
const key = (s: Slide, sw: Sw) => {
  const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], wordart: true, ...sw };
  return prerenderKey(pictureSource(s, [], inputs));
};
const part = (s: Slide, sw: Sw) => drawnPart(s, [], { wordart: true, ...sw }).objects[0];

describe('the picture key and WARP_SPACING_ON (BT1)', () => {
  const spaced = slide(text(warp, { letterSpacing: 12 }));
  const runSpaced = slide(text({ ...warp, runs: [{ start: 0, end: 3, letterSpacing: -6 }] }));
  const flatSpaced = slide(text({}, { letterSpacing: 12 }));
  const unspaced = slide(text(warp));

  it('a warped spaced text keys anew with the switch on (style or run spacing)', () => {
    expect(key(spaced, { warpSpacing: true })).not.toBe(key(spaced, { warpSpacing: false }));
    expect(key(runSpaced, { warpSpacing: true })).not.toBe(key(runSpaced, { warpSpacing: false }));
    expect(part(spaced, { warpSpacing: true })).toMatchObject({ warpSpacing: 1 });
    expect(part(spaced, { warpSpacing: false })).not.toHaveProperty('warpSpacing');
  });

  it('a flat spaced text and a warped unspaced text keep their key', () => {
    expect(key(flatSpaced, { warpSpacing: true })).toBe(key(flatSpaced, { warpSpacing: false }));
    expect(key(unspaced, { warpSpacing: true })).toBe(key(unspaced, { warpSpacing: false }));
    const zeroRun = slide(text({ ...warp, runs: [{ start: 0, end: 3, letterSpacing: 0 }] }));
    expect(key(zeroRun, { warpSpacing: true })).toBe(key(zeroRun, { warpSpacing: false }));
  });

  it('with WordArt off the bit is never added (the text is drawn flat)', () => {
    expect(drawnPart(spaced, [], { wordart: false, warpSpacing: true }).objects[0]).not.toHaveProperty(
      'warpSpacing',
    );
  });
});

describe('the picture key and WARP_BOX_ON (BT2)', () => {
  const fill = { fill: { color: { r: 0, g: 0, b: 0, a: 1 }, radius: 0 } };
  const boxed = slide(text(warp, fill));
  const flatBoxed = slide(text({}, fill));
  const unboxed = slide(text(warp));
  const blank = slide(text({ ...warp, text: '  \n ' }, fill));

  it('a warped boxed text keys anew with the switch on', () => {
    expect(key(boxed, { warpBox: true })).not.toBe(key(boxed, { warpBox: false }));
    expect(part(boxed, { warpBox: true })).toMatchObject({ warpBox: 1 });
  });

  it('a flat boxed text, a warped unboxed text and a blank boxed one keep their key', () => {
    expect(key(flatBoxed, { warpBox: true })).toBe(key(flatBoxed, { warpBox: false }));
    expect(key(unboxed, { warpBox: true })).toBe(key(unboxed, { warpBox: false }));
    expect(key(blank, { warpBox: true })).toBe(key(blank, { warpBox: false }));
  });
});

describe('the picture key and GLOW_AROUND_OUTLINE_ON (judge-40 B)', () => {
  const glow = { glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } } };
  const outline = { outline: { width: 8, color: { r: 200, g: 30, b: 30, a: 1 } } };
  type G = { glowOutline?: boolean };
  const gKey = (s: Slide, sw: G) => {
    const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], wordart: true, ...sw };
    return prerenderKey(pictureSource(s, [], inputs));
  };
  const gPart = (s: Slide, sw: G) => drawnPart(s, [], { wordart: true, ...sw }).objects[0];
  const both = slide(text({}, { ...glow, ...outline }));
  const bentBoth = slide(text(warp, { ...glow, ...outline }));
  const runOutline = slide(text({ runs: [{ start: 0, end: 3, outline: outline.outline }] }, glow));
  const glowOnly = slide(text({}, { ...glow, outline: undefined }));
  const outlineOnly = slide(text({}, outline));

  it('a glowing outlined text (flat or bent, style or run outline) keys anew with the switch on', () => {
    for (const s of [both, bentBoth, runOutline]) {
      expect(gKey(s, { glowOutline: true })).not.toBe(gKey(s, { glowOutline: false }));
      expect(gPart(s, { glowOutline: true })).toMatchObject({ glowOutline: 1 });
      expect(gPart(s, { glowOutline: false })).not.toHaveProperty('glowOutline');
    }
  });

  it('a text with only a glow or only an outline keeps its key', () => {
    for (const s of [glowOnly, outlineOnly]) {
      expect(gKey(s, { glowOutline: true })).toBe(gKey(s, { glowOutline: false }));
    }
  });

  // Judge-40 check gochk-3: a table's cells are painted with its base style (glow and outline kept), so its glow is
  // cast around the outline too: the table keys anew as a text does.
  const table = (base: Record<string, unknown>, runStyles?: Record<string, unknown>[]): Slide =>
    ({
      id: 's',
      objects: [
        {
          id: 'tb',
          type: 'shape',
          shape: 'rect',
          box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
          table: {
            cols: [200, 200],
            rows: [100, 100],
            cells: [{ text: 'A', runs: [[0, 1, 0]] }, { text: 'B' }, { text: 'C' }, { text: 'D' }],
            base: { ...DEFAULT_LYRIC_STYLE, outline: undefined, ...base },
            ...(runStyles ? { runStyles } : {}),
          },
        },
      ],
    }) as unknown as Slide;

  it('a table whose base glows, with an outline in its base or a run style, keys anew with the switch on', () => {
    for (const s of [table({ ...glow, ...outline }), table(glow, [outline])]) {
      expect(gKey(s, { glowOutline: true })).not.toBe(gKey(s, { glowOutline: false }));
      expect(gPart(s, { glowOutline: true })).toMatchObject({ glowOutline: 1 });
      expect(gPart(s, { glowOutline: false })).not.toHaveProperty('glowOutline');
    }
  });

  it('a table with only a glow or only an outline keeps its key', () => {
    for (const s of [table(glow), table(outline), table({}, [{ ...outline, ...glow }])])
      expect(gKey(s, { glowOutline: true })).toBe(gKey(s, { glowOutline: false }));
  });
});

describe('the picture key and EVEN_BENT_OUTLINE_ON (judge-40 D)', () => {
  const outline = { outline: { width: 2, color: { r: 200, g: 30, b: 30, a: 1 } } };
  type E = { evenOutline?: boolean };
  const eKey = (s: Slide, sw: E, wordart = true) => {
    const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], wordart, ...sw };
    return prerenderKey(pictureSource(s, [], inputs));
  };
  const ePart = (s: Slide, sw: E, wordart = true) => drawnPart(s, [], { wordart, ...sw }).objects[0];
  const slant = { warp: { preset: 'textSlantUp' as const } };
  const bent = slide(text(slant, outline));
  const runBent = slide(
    text({ ...slant, runs: [{ start: 0, end: 3, outline: outline.outline }] }, { outline: undefined }),
  );
  const flat = slide(text({}, outline));
  const bare = slide(text(slant, { outline: undefined }));

  it('a bent outlined text (style or run outline) keys anew with the switch on', () => {
    for (const s of [bent, runBent]) {
      expect(eKey(s, { evenOutline: true })).not.toBe(eKey(s, { evenOutline: false }));
      expect(ePart(s, { evenOutline: true })).toMatchObject({ warpStroke: 1 });
      expect(ePart(s, { evenOutline: false })).not.toHaveProperty('warpStroke');
    }
  });

  it('a flat outlined text, a bent text without an outline, and any text with WordArt off keep their key', () => {
    for (const s of [flat, bare])
      expect(eKey(s, { evenOutline: true })).toBe(eKey(s, { evenOutline: false }));
    expect(ePart(bent, { evenOutline: true }, false)).not.toHaveProperty('warpStroke');
  });
});

describe('the picture key and GLOW_REDUCED_BLUR_ON (judge-40 check gochk-2)', () => {
  const glow = { glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } } };
  const outline = { outline: { width: 8, color: { r: 200, g: 30, b: 30, a: 1 } } };
  type R = { glowOutline?: boolean; glowBlur?: boolean };
  const rKey = (s: Slide, sw: R) => {
    const inputs: PictureInputs = { mediaFile: () => undefined, fonts: [], wordart: true, ...sw };
    return prerenderKey(pictureSource(s, [], inputs));
  };
  const rPart = (s: Slide, sw: R) => drawnPart(s, [], { wordart: true, ...sw }).objects[0];
  const both = slide(text({}, { ...glow, ...outline }));
  const bentBoth = slide(text(warp, { ...glow, ...outline }));
  const runOutline = slide(text({ runs: [{ start: 0, end: 3, outline: outline.outline }] }, glow));
  const glowOnly = slide(text({}, { ...glow, outline: undefined }));
  const outlineOnly = slide(text({}, outline));
  const tableOf = (base: Record<string, unknown>): Slide =>
    ({
      id: 's',
      objects: [
        {
          id: 'tb',
          type: 'shape',
          shape: 'rect',
          box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
          table: {
            cols: [200, 200],
            rows: [100, 100],
            cells: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }],
            base: { ...DEFAULT_LYRIC_STYLE, outline: undefined, ...base },
          },
        },
      ],
    }) as unknown as Slide;

  it('a glowing outlined text or table (its glow cast around the outline) keys anew with the switch on', () => {
    for (const s of [both, bentBoth, runOutline, tableOf({ ...glow, ...outline })]) {
      expect(rKey(s, { glowBlur: true })).not.toBe(rKey(s, { glowBlur: false }));
      expect(rPart(s, { glowBlur: true })).toMatchObject({ glowOutline: 1, glowBlur: 1 });
      expect(rPart(s, { glowBlur: false })).not.toHaveProperty('glowBlur');
    }
  });

  it('switch off: the drawn part is the one before (only GLOW_AROUND_OUTLINE_ON marks it)', () => {
    for (const s of [both, bentBoth, runOutline, tableOf({ ...glow, ...outline })]) {
      const { glowBlur: _mark, ...before } = rPart(s, { glowBlur: true })!;
      expect(rPart(s, { glowBlur: false })).toEqual(before);
    }
  });

  it('a glow cast from fills alone (no outline, or the glow-around-outline switch off) and an outline alone keep their keys', () => {
    for (const s of [glowOnly, outlineOnly, tableOf(glow)])
      expect(rKey(s, { glowBlur: true })).toBe(rKey(s, { glowBlur: false }));
    expect(rKey(both, { glowOutline: false, glowBlur: true })).toBe(
      rKey(both, { glowOutline: false, glowBlur: false }),
    );
    expect(rPart(both, { glowOutline: false, glowBlur: true })).not.toHaveProperty('glowBlur');
  });
});
