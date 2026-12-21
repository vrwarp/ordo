/**
 * 0.16.0 N6 (pptweb findings): a picture whose `a:blip` has no raster (`r:embed`/`r:link`) but an `asvg:svgBlip`
 * extension draws the SVG part (church#24/1: the art has no PNG fallback, PowerPoint and LibreOffice draw it, native
 * dropped it). A blip with a raster keeps it (the SVG beside it is ignored, as before). Off
 * (`ParseOptions.svgBlip: false`): 0.15.0, such a picture is missing. Synthetic decks only.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { convertDeck, emitSlides, type ParseOptions, parseDeck } from './index.ts';
import type { PictureElement } from './ir.ts';
import { buildDeck, type DeckSpec, imageRel, PNG_1X1, xfrm } from './test-util.ts';

const IN = 914_400;
const SVG_EXT = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';
const SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><ellipse cx="100" cy="50" rx="90" ry="40" fill="#c08040"/></svg>',
);

/** A `p:pic` whose blip is `blipAttrs` with an svgBlip extension naming `svgId`, and blip children `inner`. */
const svgPic = (id: number, blipAttrs: string, svgId: string, inner = '') =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Graphic ${id}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
  `<p:blipFill><a:blip${blipAttrs}>${inner}<a:extLst><a:ext uri="{28A0092B-C50C-407E-A947-70E740481C1C}">` +
  `<a14:useLocalDpi xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" val="0"/></a:ext>` +
  `<a:ext uri="${SVG_EXT}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgId}"/></a:ext>` +
  `</a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
  `<p:spPr>${xfrm(IN, IN, 4 * IN, 2 * IN)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

const deck = (shapes: string): DeckSpec => ({
  slides: [{ shapes, rels: [imageRel('rId3', 'image1.png'), imageRel('rId4', 'image2.svg')] }],
  media: { 'ppt/media/image1.png': PNG_1X1, 'ppt/media/image2.svg': SVG },
});

function pictures(spec: DeckSpec, opts: ParseOptions = {}) {
  const s = parseDeck(buildDeck(spec), opts).slides[0]!;
  expect(s.error).toBeUndefined();
  return { slide: s, pics: s.elements.filter((e): e is PictureElement => e.kind === 'picture') };
}

describe('N6: SVG-only pictures (switch on, the default)', () => {
  it('draws the svgBlip part of a blip without a raster', () => {
    const { pics } = pictures(deck(svgPic(5, '', 'rId4')));
    expect(pics).toHaveLength(1);
    expect(pics[0]!.picture.part).toBe('ppt/media/image2.svg');
    expect(pics[0]!.support ?? 'native').toBe('native');
  });

  it('keeps the raster of a blip that has one (the SVG beside it ignored)', () => {
    const { pics } = pictures(deck(svgPic(5, ' r:embed="rId3"', 'rId4')));
    expect(pics.map((p) => p.picture.part)).toEqual(['ppt/media/image1.png']);
  });

  it('emits the SVG as a picture the slide names, and bakes no recolouring into it', () => {
    const out = emitSlides(parseDeck(buildDeck(deck(svgPic(5, '', 'rId4', '<a:grayscl/>')))));
    const media = [...out.media.values()];
    expect(media.map((m) => m.part)).toEqual(['ppt/media/image2.svg']);
    expect(media.some((m) => m.bake)).toBe(false);
    expect(out.slides[0]!.slide.objects.some((o) => o.type === 'image')).toBe(true);
  });

  it('a missing or linked svgBlip part is logged as a missing picture, as a raster is', () => {
    const spec = deck(svgPic(5, '', 'rId9'));
    const { pics, slide } = pictures(spec);
    expect(pics).toHaveLength(0);
    expect(slide.notes.some((n) => n.includes('missing'))).toBe(true);
  });
});

describe('N6: an SVG-only blip as a shape fill or a background (check F3)', () => {
  // The fallback is in the shared blip reader, so these draw too: each becomes the same image object a `p:pic` does
  // (a fill clipped to its shape, a background over white), naming the SVG media item. Hosts draw it as they draw a
  // picture's: by the media item, whatever placed it.
  const blip = `<a:blip><a:extLst><a:ext uri="${SVG_EXT}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId4"/></a:ext></a:extLst></a:blip>`;
  const images = (spec: DeckSpec) => {
    const out = emitSlides(parseDeck(buildDeck(spec)));
    const svgIds = out.media.filter((m) => m.part === 'ppt/media/image2.svg').map((m) => m.id);
    const objs = out.slides[0]!.slide.objects.filter((o) => o.type === 'image');
    return { svgIds, objs, bg: out.slides[0]!.slide.backgroundMediaId };
  };

  it('a shape filled with it draws the SVG', () => {
    const sp =
      `<p:sp><p:nvSpPr><p:cNvPr id="5" name="Shape 5"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(IN, IN, 4 * IN, 2 * IN)}` +
      `<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></a:blipFill></p:spPr></p:sp>`;
    const { svgIds, objs } = images(deck(sp));
    expect(svgIds).toHaveLength(1);
    expect(objs.map((o) => (o as { mediaId: string }).mediaId)).toEqual(svgIds);
  });

  it('a slide background of it draws the SVG', () => {
    const bg = `<p:bg><p:bgPr><a:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
    const spec = deck('');
    spec.slides[0]!.bg = bg;
    const { svgIds, objs, bg: bgId } = images(spec);
    expect(svgIds).toHaveLength(1);
    expect(bgId).toBeUndefined();
    expect(objs.map((o) => (o as { mediaId: string }).mediaId)).toEqual(svgIds);
  });

  it('off, neither draws (0.15.0)', () => {
    const bg = `<p:bg><p:bgPr><a:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
    const spec = deck('');
    spec.slides[0]!.bg = bg;
    const out = emitSlides(parseDeck(buildDeck(spec), { svgBlip: false }), { svgBlip: false });
    expect(out.slides[0]!.slide.objects.some((o) => o.type === 'image')).toBe(false);
  });
});

describe('N6 switched off (svgBlip: false)', () => {
  it('leaves the picture out, as 0.15.0', () => {
    expect(pictures(deck(svgPic(5, '', 'rId4')), { svgBlip: false }).pics).toHaveLength(0);
  });

  /** The emitted deck as stored JSON, each slide's conversion time left out. */
  const stored = (spec: DeckSpec, opts: ParseOptions) => {
    const out = JSON.parse(JSON.stringify(emitSlides(parseDeck(buildDeck(spec), opts), {})));
    for (const s of out.slides) delete s.ms;
    return JSON.stringify(out);
  };
  const both = deck(svgPic(5, '', 'rId4') + svgPic(6, ' r:embed="rId3"', 'rId4'));
  const hash = (s: string) => ({ sha256: createHash('sha256').update(s).digest('hex'), length: s.length });

  /** sha256 and length of `stored(both)` at 71b7f7a0 (before N6). */
  const BEFORE = { sha256: '9f19de3a172c09d9e3cdf8c3e3c06eeb8ff2147cd351e30a24649880249ea261', length: 798 };

  it("stores exactly 0.15.0's output", () => {
    expect(hash(stored(both, { svgBlip: false }))).toEqual(BEFORE);
  });

  // A blip whose own `r:embed` names the `.svg` part (no svgBlip extension; some generators write that) was baked
  // before N6 like any raster. Off, the emitter must bake it again: the switch it reads is the injected one.
  const directSvg = (id: number) =>
    svgPic(id, ' r:embed="rId4"', 'rId4', '<a:grayscl/>').replace(
      /<a:ext uri="\{96DAC541[\s\S]*?<\/a:ext>/,
      '',
    );
  const baked = (r: { media: readonly { bake?: unknown }[] }) => r.media.some((m) => m.bake);

  it('bakes a picture whose r:embed names an SVG, as 0.15.0 (parse and emit told the switch is off)', () => {
    const spec = deck(directSvg(7));
    expect(baked(emitSlides(parseDeck(buildDeck(spec), { svgBlip: false }), { svgBlip: false }))).toBe(true);
    expect(baked(convertDeck(buildDeck(spec), { svgBlip: false }))).toBe(true);
    // On, it is drawn as it is (never decoded where bakes are made).
    expect(baked(convertDeck(buildDeck(spec), {}))).toBe(false);
  });

  it('on (the default), the stored output differs', () => {
    expect(stored(both, {})).not.toBe(stored(both, { svgBlip: false }));
  });
});
