import type { ImageObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { convertDeck, parseDeck } from './index.ts';
import type { PictureElement } from './ir.ts';
import { buildDeck, type GroupSpec, grpSp, imageRel, pic, PNG_1X1, withPart } from './test-util.ts';
import { heldBack } from './version.ts';

/**
 * C3 X1 (B5-c1): a picture's outer shadow and soft edge from `p:pic/p:spPr/a:effectLst`, read by the walk and
 * written by the emitter as `ImageObject.shadow`/`softEdge` only while the import writes `picShadow`/`picSoftEdge`
 * (`PICTURE_SHADOW_ON` through `heldBack`, injected here both ways). Only plain offset shadows are written; a scaled
 * or skewed one (and a flipped picture's turning one) rates `shadow:perspective`.
 */
const IN = 914_400;
const PT = 12_700;
const SHADOW = `<a:outerShdw blurRad="${6 * PT}" dist="${12 * PT}" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr></a:outerShdw>`;
const SOFT = `<a:softEdge rad="${12 * PT}"/>`;

function deckWith(effects: string, rot = 0, flip = '') {
  const shape = pic({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 3 * IN, rId: 'rIdPic' })
    .replace('</a:prstGeom></p:spPr>', `</a:prstGeom><a:effectLst>${effects}</a:effectLst></p:spPr>`)
    .replace('<a:xfrm>', `<a:xfrm${rot ? ` rot="${rot * 60_000}"` : ''}${flip}>`);
  const deck = buildDeck({ slides: [{ shapes: shape, rels: [imageRel('rIdPic', 'photo.png')] }] });
  withPart(deck, 'ppt/media/photo.png', PNG_1X1);
  return deck;
}

const writes = (on: boolean) =>
  new Set(
    [...ALL_M9_FIELDS].filter((f) => !heldBack({ wordart: true, pictureFx: true, pictureShadow: on }).has(f)),
  );
const imageOf = (effects: string, on: boolean, rot = 0, flip = '', loCompat = false) => {
  const out = convertDeck(deckWith(effects, rot, flip), {
    m9Writes: writes(on),
    ...(loCompat ? { loCompat } : {}),
  });
  return out.slides[0]!.slide.objects.find((o) => o.type === 'image') as ImageObject;
};
const elementOf = (effects: string, on: boolean, rot = 0, flip = '') => {
  const s = parseDeck(deckWith(effects, rot, flip), { m9Writes: writes(on) }).slides[0]!;
  return s.elements.find((e) => e.kind === 'picture') as PictureElement;
};

describe('a picture outer shadow and soft edge (C3 X1)', () => {
  it('on: both are written in logical px and the picture is native', () => {
    const img = imageOf(SHADOW + SOFT, true);
    // 12 pt at 45°: 16 logical px at 1920 over 13.333 in (144 px/in) -> 24 px; dx = dy = 24 cos 45°.
    const d = (12 / 72) * 144;
    expect(img.shadow!.dx).toBeCloseTo(d * Math.SQRT1_2, 3);
    expect(img.shadow!.dy).toBeCloseTo(d * Math.SQRT1_2, 3);
    expect(img.shadow!.blur).toBeCloseTo((6 / 72) * 144, 3);
    expect(img.shadow!.color.a).toBeCloseTo(0.5, 3);
    expect(img.softEdge).toBeCloseTo((12 / 72) * 144, 3);
    const e = elementOf(SHADOW + SOFT, true);
    expect(e.reasons ?? []).not.toContain('softEdge');
    expect(e.support).toBe('native');
  });

  it('off: nothing is written; the soft edge stays approx and the shadow rates nothing, as 0.14.0', () => {
    const img = imageOf(SHADOW + SOFT, false);
    expect(img).not.toHaveProperty('shadow');
    expect(img).not.toHaveProperty('softEdge');
    const e = elementOf(SHADOW + SOFT, false);
    expect(e.support).toBe('approx');
    expect(e.reasons).toEqual(['softEdge']);
    expect(e).not.toHaveProperty('shadow');
  });

  it('is written under the LibreOffice policy too (LibreOffice draws both)', () => {
    const img = imageOf(SHADOW + SOFT, true, 0, '', true);
    expect(img.shadow).toBeDefined();
    expect(img.softEdge).toBeGreaterThan(0);
  });

  it('a scaled or skewed shadow is not written and rates shadow:perspective', () => {
    for (const s of [
      SHADOW.replace('algn=', 'sx="90000" algn='),
      SHADOW.replace('algn=', 'sy="-23000" algn='),
      SHADOW.replace('algn=', 'kx="-1200000" algn='),
      SHADOW.replace('algn=', 'ky="600000" algn='),
    ]) {
      expect(imageOf(s, true), s).not.toHaveProperty('shadow');
      const e = elementOf(s, true);
      expect(e.reasons, s).toContain('shadow:perspective');
      expect(e.support, s).toBe('approx');
    }
    // Within 0.5 %: plain.
    expect(imageOf(SHADOW.replace('algn=', 'sx="100400" algn='), true).shadow).toBeDefined();
    // Off: a perspective shadow rates nothing, as 0.14.0.
    expect(elementOf(SHADOW.replace('algn=', 'sx="90000" algn='), false).reasons ?? []).not.toContain(
      'shadow:perspective',
    );
  });

  it('turns the direction with a turned picture unless rotWithShape is 0', () => {
    const turns = SHADOW.replace('rotWithShape="0"', 'rotWithShape="1"');
    const at = (img: ImageObject) => (Math.atan2(img.shadow!.dy, img.shadow!.dx) * 180) / Math.PI;
    expect(at(imageOf(turns, true, 30))).toBeCloseTo(75, 3);
    expect(at(imageOf(turns.replace(' rotWithShape="1"', ''), true, 30))).toBeCloseTo(75, 3);
    expect(at(imageOf(SHADOW, true, 30))).toBeCloseTo(45, 3);
  });

  it('a flipped picture whose shadow turns with it is not written in this release (shadow:perspective)', () => {
    const turns = SHADOW.replace('rotWithShape="0"', 'rotWithShape="1"');
    expect(imageOf(turns, true, 0, ' flipH="1"')).not.toHaveProperty('shadow');
    expect(elementOf(turns, true, 0, ' flipH="1"').reasons).toContain('shadow:perspective');
    expect(imageOf(SHADOW, true, 0, ' flipH="1"').shadow).toBeDefined();
  });

  it('bounds hostile lengths', () => {
    const wild = `<a:outerShdw blurRad="999999999999" dist="999999999999" dir="2700000"/><a:softEdge rad="999999999999"/>`;
    const img = imageOf(wild, true);
    expect(Math.abs(img.shadow!.dx)).toBeLessThanOrEqual(500);
    expect(Math.abs(img.shadow!.dy)).toBeLessThanOrEqual(500);
    expect(img.shadow!.blur).toBeLessThanOrEqual(500);
    expect(img.softEdge).toBeLessThanOrEqual(500);
    const neg = imageOf(`<a:outerShdw blurRad="-5" dist="-9" dir="NaN"/><a:softEdge rad="-1"/>`, true);
    expect(neg.shadow!.blur).toBeGreaterThanOrEqual(0);
    expect(neg).not.toHaveProperty('softEdge');
  });
});

/** A deck of one picture with `effects`, shaped by `o` (crop, geometry, size, flips) and wrapped in a group `grp`. */
function deckOf(
  effects: string,
  o: { srcRect?: string; geom?: string; cx?: number; cy?: number; xfrm?: string; grp?: GroupSpec } = {},
) {
  let shape = pic({
    id: 2,
    x: IN,
    y: IN,
    cx: o.cx ?? 6 * IN,
    cy: o.cy ?? 3 * IN,
    rId: 'rIdPic',
    ...(o.srcRect !== undefined ? { srcRect: o.srcRect } : {}),
    ...(o.geom ? { geom: o.geom } : {}),
  }).replace(/<\/a:prstGeom><\/p:spPr>/, `</a:prstGeom><a:effectLst>${effects}</a:effectLst></p:spPr>`);
  if (o.xfrm) shape = shape.replace('<a:xfrm>', `<a:xfrm${o.xfrm}>`);
  if (o.grp) shape = grpSp(o.grp, shape);
  const deck = buildDeck({ slides: [{ shapes: shape, rels: [imageRel('rIdPic', 'photo.png')] }] });
  withPart(deck, 'ppt/media/photo.png', PNG_1X1);
  return deck;
}
const imageIn = (deck: ReturnType<typeof deckOf>) =>
  convertDeck(deck, { m9Writes: writes(true) }).slides[0]!.slide.objects.find(
    (o) => o.type === 'image',
  ) as ImageObject;
const pictureIn = (deck: ReturnType<typeof deckOf>) =>
  parseDeck(deck, { m9Writes: writes(true) }).slides[0]!.elements.find(
    (e) => e.kind === 'picture',
  ) as PictureElement;
const angle = (img: ImageObject) => (Math.atan2(img.shadow!.dy, img.shadow!.dx) * 180) / Math.PI;

describe('picture outer shadow and soft edge edge cases (C3 X1 deepen)', () => {
  const TURNS = SHADOW.replace('rotWithShape="0"', 'rotWithShape="1"');
  const GROUP = { id: 9, x: 0, y: 0, cx: 10 * IN, cy: 6 * IN };

  it("a turned group turns a turning shadow by the picture's whole rotation (its own and the group's)", () => {
    expect(angle(imageIn(deckOf(TURNS, { grp: { ...GROUP, rot: 30 } })))).toBeCloseTo(75, 3);
    expect(angle(imageIn(deckOf(TURNS, { grp: { ...GROUP, rot: 30 }, xfrm: ' rot="600000"' })))).toBeCloseTo(
      85,
      3,
    );
    // rotWithShape 0: the slide's direction whatever the group does.
    expect(angle(imageIn(deckOf(SHADOW, { grp: { ...GROUP, rot: 30 } })))).toBeCloseTo(45, 3);
  });

  it('a flip (its own flipV, both its flips, or a flipped group) with a turning shadow is not written (shadow:perspective)', () => {
    // Both flips together (the same matrix as a half turn): whether the shadow mirrors twice or stays is as unknown as
    // for one flip (no PowerPoint reference; LibreOffice 24.2 ignores rotWithShape on pictures, measured), so it is not
    // written either.
    for (const d of [
      deckOf(TURNS, { xfrm: ' flipV="1"' }),
      deckOf(TURNS, { grp: { ...GROUP, flipH: true } }),
      deckOf(TURNS, { xfrm: ' flipH="1" flipV="1"' }),
      deckOf(TURNS, { xfrm: ' rot="1800000" flipH="1" flipV="1"' }),
    ]) {
      expect(imageIn(d)).not.toHaveProperty('shadow');
      expect(pictureIn(d).reasons).toContain('shadow:perspective');
    }
    // A half turn without flips turns it by 180°.
    expect(angle(imageIn(deckOf(TURNS, { xfrm: ' rot="10800000"' })))).toBeCloseTo(-135, 3);
    // A flipped picture whose shadow keeps the slide's direction is written as is.
    expect(angle(imageIn(deckOf(SHADOW, { xfrm: ' flipV="1"' })))).toBeCloseTo(45, 3);
  });

  it('a cropped picture and one cut to a shape keep both effects (the renderer casts them from what is drawn)', () => {
    for (const d of [
      deckOf(SHADOW + SOFT, { srcRect: 'l="25000" r="25000"' }),
      deckOf(SHADOW + SOFT, { srcRect: 'l="-20000" t="-10000"' }),
      deckOf(SHADOW + SOFT, { geom: 'ellipse' }),
    ]) {
      const img = imageIn(d);
      expect(img.shadow).toBeDefined();
      expect(img.softEdge).toBeCloseTo((12 / 72) * 144, 3);
      expect(pictureIn(d).support).toBe('native');
    }
  });

  it('a tiny picture keeps its effects, within the bounds', () => {
    const tiny = imageIn(deckOf(SHADOW + SOFT, { cx: 1, cy: 1 }));
    expect(tiny.shadow!.blur).toBeCloseTo((6 / 72) * 144, 3);
    expect(tiny.softEdge).toBeLessThanOrEqual(500);
    const huge = `<a:outerShdw blurRad="20116800" dist="20116800" dir="2700000" rotWithShape="0"><a:srgbClr val="000000"/></a:outerShdw><a:softEdge rad="20116800"/>`;
    const img = imageIn(deckOf(huge, { cx: 1, cy: 1 }));
    for (const v of [img.shadow!.dx, img.shadow!.dy, img.shadow!.blur, img.softEdge!])
      expect(Math.abs(v)).toBeLessThanOrEqual(500);
  });
});
