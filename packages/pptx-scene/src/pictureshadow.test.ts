import type { ImageObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { convertDeck, parseDeck } from './index.ts';
import type { PictureElement } from './ir.ts';
import { buildDeck, imageRel, pic, PNG_1X1, withPart } from './test-util.ts';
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
