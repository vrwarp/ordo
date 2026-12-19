import type { ImageObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { convertDeck, parseDeck } from './index.ts';
import type { PictureElement } from './ir.ts';
import { buildDeck, imageRel, pic, PNG_1X1, withPart } from './test-util.ts';
import { heldBack } from './version.ts';

/**
 * B5 Part B: a picture's reflection (the mirror presets) and inner shadow from `p:pic/p:spPr/a:effectLst`, read
 * by the walk, written by the emitter as `ImageObject.reflection`/`innerShadow` only while the import writes
 * `picReflection`/`picInnerShadow` (`PICTURE_FX_ON` through `heldBack`, injected here both ways), and no longer
 * rated approx for what is written.
 */
const IN = 914_400;
const MIRROR =
  '<a:reflection blurRad="6350" stA="50000" endPos="35000" dist="0" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>';
const INNER =
  '<a:innerShdw blurRad="101600" dist="76200" dir="5400000"><a:srgbClr val="000000"><a:alpha val="60000"/></a:srgbClr></a:innerShdw>';

function deckWith(effects: string, extra = '', rot = 0) {
  const shape = pic({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 3 * IN, rId: 'rIdPic' })
    .replace('</a:prstGeom></p:spPr>', `</a:prstGeom><a:effectLst>${effects}</a:effectLst>${extra}</p:spPr>`)
    .replace('<a:xfrm>', rot ? `<a:xfrm rot="${rot * 60_000}">` : '<a:xfrm>');
  const deck = buildDeck({ slides: [{ shapes: shape, rels: [imageRel('rIdPic', 'photo.png')] }] });
  withPart(deck, 'ppt/media/photo.png', PNG_1X1);
  return deck;
}

const writes = (on: boolean) =>
  new Set(
    [...ALL_M9_FIELDS].filter(
      (f) => !heldBack({ wordart: true, pictureFx: on, pictureShadow: false }).has(f),
    ),
  );
const imageOf = (effects: string, on: boolean, extra = '') => {
  const out = convertDeck(deckWith(effects, extra), { m9Writes: writes(on) });
  return out.slides[0]!.slide.objects.find((o) => o.type === 'image') as ImageObject;
};
const elementOf = (effects: string, on: boolean, extra = '') => {
  const s = parseDeck(deckWith(effects, extra), { m9Writes: writes(on) }).slides[0]!;
  return s.elements.find((e) => e.kind === 'picture') as PictureElement;
};

describe('a picture reflection and inner shadow (B5 Part B)', () => {
  it('on: both are written in px and shares, and the picture is native', () => {
    const img = imageOf(MIRROR + INNER, true);
    expect(img.reflection).toEqual({
      dist: 0,
      blur: expect.any(Number),
      stA: 0.5,
      stPos: 0,
      endA: 0,
      endPos: 0.35,
    });
    expect(img.reflection!.blur).toBeGreaterThan(0);
    expect(img.innerShadow).toMatchObject({ dx: expect.closeTo(0, 5), blur: expect.closeTo(16, 3) });
    expect(img.innerShadow!.dy).toBeCloseTo(12, 3);
    expect(img.innerShadow!.color.a).toBeCloseTo(0.6, 3);
    const e = elementOf(MIRROR + INNER, true);
    expect(e.reasons ?? []).not.toContain('reflection');
    expect(e.reasons ?? []).not.toContain('innerShdw');
    expect(e.support).toBe('native');
  });

  it('off: nothing is written and both stay approx, as today', () => {
    const img = imageOf(MIRROR + INNER, false);
    expect(img).not.toHaveProperty('reflection');
    expect(img).not.toHaveProperty('innerShadow');
    const e = elementOf(MIRROR + INNER, false);
    expect(e.support).toBe('approx');
    expect(e.reasons).toEqual(expect.arrayContaining(['reflection', 'innerShdw']));
  });

  it('a reflection that is not a downward mirror is not written and stays approx', () => {
    const others = [
      MIRROR.replace('sy="-100000"', 'sy="-50000"'),
      MIRROR.replace('dir="5400000"', 'dir="0"'),
      MIRROR.replace('algn="bl"', 'algn="t"'),
      MIRROR.replace('/>', ' kx="600000"/>'),
      MIRROR.replace('/>', ' sx="80000"/>'),
    ];
    for (const r of others) {
      const img = imageOf(r, true);
      expect(img, r).not.toHaveProperty('reflection');
      expect(elementOf(r, true).reasons, r).toContain('reflection');
    }
    // Turned with rotWithShape 0: the reflection would not turn with the box. With 1 it does, and is written.
    const turnedImage = (r: string) => {
      const out = convertDeck(deckWith(r, '', 30), { m9Writes: writes(true) });
      return out.slides[0]!.slide.objects.find((o) => o.type === 'image') as ImageObject;
    };
    expect(turnedImage(MIRROR)).not.toHaveProperty('reflection');
    expect(turnedImage(MIRROR.replace('rotWithShape="0"', 'rotWithShape="1"'))).toHaveProperty('reflection');
  });

  it('bounds hostile values: huge lengths are cut, shares stay within 0..1', () => {
    const wild =
      '<a:reflection blurRad="999999999999" stA="900000" endA="-5" endPos="250000" dist="-77" dir="5400000" sy="-100000"/>';
    const img = imageOf(wild, true);
    expect(img.reflection!.blur).toBeLessThanOrEqual(500);
    expect(img.reflection!.dist).toBe(0);
    expect(img.reflection!.stA).toBe(1);
    expect(img.reflection!.endA).toBe(0);
    expect(img.reflection!.endPos).toBe(1);
  });
});
