import { pic } from '@ordo/pptx-scene/test-util.ts';
import { describe, expect, it } from 'vitest';
import { FEATURE_FAMILIES, featureSource, partFeatures } from './index.ts';
import { PICTURE_FX_FEATURES, pictureFx } from './pictureFx.ts';

/**
 * B5 Part B: the `pictureFx` family (plan §6 B5 deepen) reads a picture's reflection and inner shadow from its own
 * `p:pic/p:spPr/a:effectLst`: `pic:reflection` for the mirror the converter writes and the renderer draws (the same
 * rule, `isMirrorReflection`), `pic:reflection:other` for every other one (still approx), and `pic:innerShdw`.
 */
const IN = 914_400;
const MIRROR =
  '<a:reflection blurRad="6350" stA="50000" endPos="35000" dist="0" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>';
const INNER =
  '<a:innerShdw blurRad="101600" dist="76200" dir="5400000"><a:srgbClr val="000000"><a:alpha val="60000"/></a:srgbClr></a:innerShdw>';

const picWith = (effects: string, rot = 0) =>
  pic({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 3 * IN, rId: 'rIdPic' })
    .replace('</a:prstGeom></p:spPr>', `</a:prstGeom><a:effectLst>${effects}</a:effectLst></p:spPr>`)
    .replace('<a:xfrm>', rot ? `<a:xfrm rot="${rot * 60_000}">` : '<a:xfrm>');
const slide = (shapes: string) =>
  `<p:sld><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:sld>`;
const features = (xml: string) =>
  partFeatures(featureSource('ppt/slides/slide1.xml', (n) => (n === 'ppt/slides/slide1.xml' ? xml : '')))
    .xmlFeatures;

describe('the pictureFx feature family (B5 Part B)', () => {
  it('is registered after the text family, with its features in report order', () => {
    expect(FEATURE_FAMILIES.map((f) => f.key)).toContain('pictureFx');
    expect(PICTURE_FX_FEATURES).toEqual([
      'pic:reflection',
      'pic:reflection:other',
      'pic:innerShdw',
      'pic:outerShdw',
      'pic:outerShdw:other',
      'pic:softEdge',
    ]);
    expect(pictureFx.features).toEqual(PICTURE_FX_FEATURES);
  });

  it('reads the mirror reflection and the inner shadow of a picture', () => {
    expect(features(slide(picWith(MIRROR + INNER)))).toEqual(['pic:reflection', 'pic:innerShdw']);
    expect(features(slide(picWith(INNER)))).toEqual(['pic:innerShdw']);
    // Defaults: an a:reflection with no attributes is no mirror (sy 100 %).
    expect(features(slide(picWith('<a:reflection/>')))).toEqual(['pic:reflection:other']);
  });

  it('a reflection the renderer does not draw is other: skewed, upward, scaled, not at the bottom, turned without its box', () => {
    for (const r of [
      MIRROR.replace('sy="-100000"', 'sy="-50000"'),
      MIRROR.replace('dir="5400000"', 'dir="16200000"'),
      MIRROR.replace('algn="bl"', 'algn="t"'),
      MIRROR.replace('/>', ' kx="600000"/>'),
      MIRROR.replace('/>', ' sx="90000"/>'),
    ])
      expect(features(slide(picWith(r))), r).toEqual(['pic:reflection:other']);
    // Turned: drawn only when it turns with the picture.
    expect(features(slide(picWith(MIRROR, 20)))).toEqual(['pic:reflection:other']);
    expect(features(slide(picWith(MIRROR.replace('rotWithShape="0"', 'rotWithShape="1"'), 20)))).toEqual([
      'pic:reflection',
    ]);
  });

  it('C3 X1: reads the outer shadow (plain or other) and the soft edge of a picture', () => {
    const SH = '<a:outerShdw blurRad="76200" dist="152400" dir="2700000" rotWithShape="0"/>';
    expect(features(slide(picWith(SH + '<a:softEdge rad="152400"/>')))).toEqual([
      'pic:outerShdw',
      'pic:softEdge',
    ]);
    for (const s of [SH.replace('/>', ' sx="90000"/>'), SH.replace('/>', ' ky="600000"/>')])
      expect(features(slide(picWith(s))), s).toEqual(['pic:outerShdw:other']);
    // Turned: plain either way (the converter turns the direction); a flipped picture's turning shadow is other.
    expect(features(slide(picWith(SH, 20)))).toEqual(['pic:outerShdw']);
    const flipped = picWith(SH.replace(' rotWithShape="0"', '')).replace('<a:xfrm>', '<a:xfrm flipH="1">');
    expect(features(slide(flipped))).toEqual(['pic:outerShdw:other']);
  });

  it("reads pictures only: a shape's reflection or inner shadow is not this family's", () => {
    const shape =
      '<p:sp><p:nvSpPr><p:cNvPr id="3" name="s"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="rect"/>' +
      `<a:effectLst>${MIRROR}${INNER}</a:effectLst></p:spPr></p:sp>`;
    expect(features(slide(shape))).toEqual([]);
    expect(features(slide(shape + picWith(INNER)))).toEqual(['pic:innerShdw']);
  });

  it('is linear and never throws on hostile XML', () => {
    const open = '<p:pic><p:spPr><a:effectLst><a:reflection '.repeat(20_000);
    expect(() => pictureFx.detect(featureSource('ppt/slides/slide1.xml', () => open))).not.toThrow();
    expect(features('<p:pic><p:spPr><a:effectLst><a:innerShdw')).toEqual([]);
  });
});
