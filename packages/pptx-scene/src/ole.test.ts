/**
 * An embedded object (OLE) with a preview picture a browser draws (`p:oleObj/p:pic`, a PNG or JPEG) is drawn as that
 * picture, which is what PowerPoint shows until the object is opened. A metafile preview, or none, stays LibreOffice's
 * (`art:ole`, `missing: ['ole']` without LibreOffice). Off (`ParseOptions.olePreview: false`): every object stays so.
 * Synthetic decks only.
 */
import { describe, expect, it } from 'vitest';
import { convertDeck, type ParseOptions, parseDeck } from './index.ts';
import { buildDeck, type DeckSpec, imageRel, PNG_1X1, para, run, body, sp } from './test-util.ts';

const IN = 914_400;
const URI = 'http://schemas.openxmlformats.org/presentationml/2006/ole';
const pic = (rel: string) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="0" name=""/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/>` +
  '<a:srcRect l="10000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
  '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
/** The frame as PowerPoint writes it: a VML choice beside a fallback holding the preview. */
const frame = (inner: string) =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Object 3"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="${IN}" y="${2 * IN}"/><a:ext cx="${3 * IN}" cy="${IN}"/></p:xfrm><a:graphic><a:graphicData uri="${URI}">` +
  `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
  `<mc:Choice xmlns:v="urn:schemas-microsoft-com:vml" Requires="v"><p:oleObj r:id="rId9"><p:embed/></p:oleObj></mc:Choice>` +
  `<mc:Fallback><p:oleObj r:id="rId9"><p:embed/>${inner}</p:oleObj></mc:Fallback></mc:AlternateContent>` +
  `</a:graphicData></a:graphic></p:graphicFrame>`;
const deck = (inner: string): DeckSpec => ({
  slides: [
    {
      shapes: frame(inner) + sp({ id: 5, x: 0, y: 0, cx: IN, cy: IN, txBody: body(para(run('After'))) }),
      rels: [imageRel('rId3', 'image1.png'), imageRel('rId4', 'image2.emf')],
    },
  ],
  media: { 'ppt/media/image1.png': PNG_1X1, 'ppt/media/image2.emf': new Uint8Array([1, 0, 0, 0]) },
});
const first = (inner: string, o: ParseOptions = {}) =>
  parseDeck(buildDeck(deck(inner)), o).slides[0]!.elements[0]!;

describe('embedded objects', () => {
  it('draws the preview picture in the frame, under what is above it', () => {
    expect(first(pic('rId3'))).toMatchObject({ kind: 'picture', picture: { part: 'ppt/media/image1.png' } });
    const s = convertDeck(buildDeck(deck(pic('rId3')))).slides[0]!;
    const [image, text] = s.slide.objects.filter((o) => o.type === 'image' || o.type === 'text');
    expect(image).toMatchObject({ type: 'image', box: { x: 144, y: 288, w: 432, h: 144 }, crop: { l: 0.1 } });
    expect(text!.type).toBe('text');
    expect(s.art).toBeUndefined();
    expect(s.missing ?? []).not.toContain('ole');
  });

  it('leaves a metafile preview, or none, to LibreOffice', () => {
    for (const inner of [pic('rId4'), '', pic('rId99')])
      expect(first(inner)).toMatchObject({ kind: 'residual', what: 'ole' });
  });

  it('switched off, every object is left to LibreOffice', () => {
    expect(first(pic('rId3'), { olePreview: false })).toMatchObject({ kind: 'residual', what: 'ole' });
  });
});

describe('a preview only the legacy drawing names (METAFILE_ON)', () => {
  const VML = (crop = '') =>
    new TextEncoder().encode(
      '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">' +
        '<v:shape id="_x0000_s1025"><v:imagedata o:relid="rId2" o:title=""/></v:shape>' +
        `<v:shape id="_x0000_s1026"><v:imagedata o:relid="rId1"${crop} o:title=""/></v:shape></xml>`,
    );
  const RELS = new TextEncoder().encode(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      ['image1.png', 'image2.emf']
        .map(
          (f, k) =>
            `<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${f}"/>`,
        )
        .join('') +
      '</Relationships>',
  );
  const legacy = (spid: string, o: ParseOptions = {}, vml = VML()) => {
    const d = deck('');
    d.slides[0]!.shapes = frame('').replaceAll('<p:oleObj ', `<p:oleObj spid="${spid}" `);
    d.slides[0]!.rels!.push({ id: 'rId8', type: 'vmlDrawing', target: '../drawings/vmlDrawing1.vml' });
    const parts = new Map(buildDeck(d));
    parts.set('ppt/drawings/vmlDrawing1.vml', vml);
    parts.set('ppt/drawings/_rels/vmlDrawing1.vml.rels', RELS);
    return parseDeck(parts, o).slides[0]!.elements[0]!;
  };

  it('is drawn in the frame, cut as the drawing says', () => {
    expect(legacy('_x0000_s1026')).toMatchObject({
      kind: 'picture',
      picture: { part: 'ppt/media/image1.png' },
    });
    expect(legacy('_x0000_s1026', {}, VML(' croptop="6554f" cropleft=".25"'))).toMatchObject({
      picture: { crop: { l: 0.25, t: 6554 / 65_536, r: 0, b: 0 } },
    });
  });
  it('is drawn from a metafile when ordo draws that one, else left to LibreOffice', () => {
    expect(legacy('_x0000_s1025')).toMatchObject({ kind: 'residual', what: 'ole' });
    expect(legacy('_x0000_s1025', { metafile: () => 'vector' })).toMatchObject({
      kind: 'picture',
      picture: { part: 'ppt/media/image2.emf', metafile: 'emf' },
    });
  });
  it('is none for an unknown shape, a drawing that is no XML, or with the switch off', () => {
    for (const e of [
      legacy('_x0000_s9'),
      legacy('_x0000_s1026', {}, new TextEncoder().encode('<xml><v:shape')),
      legacy('_x0000_s1026', { metafileOn: false }),
    ])
      expect(e).toMatchObject({ kind: 'residual', what: 'ole' });
  });
});
