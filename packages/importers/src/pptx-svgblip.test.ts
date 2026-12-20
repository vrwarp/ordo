/**
 * 0.16.0 N6 (pptweb findings) in the import: the SVG part of a picture whose blip has no raster (only an
 * `asvg:svgBlip`) is a picture the import reads (`scanDeck`, so the hub spills it) and stores as `image/svg+xml`
 * (`importPptxClient`): church#24/1. An SVG beside a raster stays unread (its PNG is drawn). Off (`scanDeck`'s
 * `svgBlip: false`): 0.15.0, SVG parts are never listed. Synthetic decks only.
 */
import { readDeck } from '@ordo/pptx-scene/deck.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { buildDeck, type DeckSpec, imageRel, PNG_1X1, xfrm } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importPptxClient } from './pptx-client.ts';
import { scanDeck } from './pptx-scan.ts';

const IN = 914_400;
const SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#c08040"/></svg>',
);

const svgPic = (id: number, blipAttrs: string, svgId: string) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Graphic ${id}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
  `<p:blipFill><a:blip${blipAttrs}><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">` +
  `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgId}"/></a:ext>` +
  `</a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
  `<p:spPr>${xfrm(IN, IN, 4 * IN, 2 * IN)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/** A slide relating the SVG, and the PNG only when a blip names it (the scan reads relationships). */
const spec = (shapes: string): DeckSpec => ({
  slides: [
    {
      shapes,
      rels: [
        ...(shapes.includes('r:embed="rId3"') ? [imageRel('rId3', 'image1.png')] : []),
        imageRel('rId4', 'image2.svg'),
      ],
    },
  ],
  media: { 'ppt/media/image1.png': PNG_1X1, 'ppt/media/image2.svg': SVG },
});

const scan = (s: DeckSpec, opts?: { svgBlip?: boolean }) => {
  const pkg = openPackage(buildDeck(s));
  return scanDeck(pkg, readDeck(pkg).slides, {}, opts);
};

async function zip(s: DeckSpec): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of buildDeck(s)) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
}

describe('N6: SVG-only pictures in the import (switch on, the default)', () => {
  it('lists the SVG of a blip without a raster, and not one beside a raster', () => {
    expect(scan(spec(svgPic(5, '', 'rId4'))).pictures).toEqual(['ppt/media/image2.svg']);
    expect(scan(spec(svgPic(5, ' r:embed="rId3"', 'rId4'))).pictures).toEqual(['ppt/media/image1.png']);
  });

  it('stores the SVG as image/svg+xml in a client import', async () => {
    const r = await importPptxClient(await zip(spec(svgPic(5, '', 'rId4'))), 'svg.pptx');
    const pics = [...r.pictures.values()];
    expect(pics.map((p) => [p.part, p.mime])).toEqual([['ppt/media/image2.svg', 'image/svg+xml']]);
    expect(new TextDecoder().decode(pics[0]!.bytes)).toContain('<svg');
    const slide = r.presentation.sections[0]!.slides[0]!;
    expect(slide.objects.some((o) => o.type === 'image' && o.mediaId === pics[0]!.key)).toBe(true);
  });
});

describe('N6 switched off (svgBlip: false)', () => {
  it('never lists an SVG part, as 0.15.0', () => {
    expect(scan(spec(svgPic(5, '', 'rId4')), { svgBlip: false }).pictures).toEqual([]);
    expect(scan(spec(svgPic(5, ' r:embed="rId3"', 'rId4')), { svgBlip: false }).pictures).toEqual([
      'ppt/media/image1.png',
    ]);
  });
});
