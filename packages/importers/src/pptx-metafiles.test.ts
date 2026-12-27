/**
 * Metafiles drawn by ordo in an import (design/27 "Metafiles drawn by ordo"): which parts are read (`metafilesToDraw`),
 * that a client import stores what each became, and that a metafile ordo does not draw is left out and listed as before.
 */
import { readDeck } from '@ordo/pptx-scene/deck.ts';
import { METAFILE_LIMITS } from '@ordo/pptx-scene/metafile/index.ts';
import { brush, emf, i, type Rec } from '@ordo/pptx-scene/metafile/metafile.test-util.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { buildDeck, type DeckSpec, imageRel, pic, PNG_1X1 } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importPptxClient, parsePptxScene } from './pptx-client.ts';
import { METAFILE_DECK_LIMITS, metafilesToDraw, outlineSourceOf } from './pptx-metafiles.ts';
import { scanDeck } from './pptx-scan.ts';

const IN = 914_400;
const RECT: Rec[] = [...brush(1, 0x0000ff), [43, i(10, 10, 90, 40)]];
const DRAWN = emf(200, 100, RECT);
const UNKNOWN = emf(200, 100, [...RECT, [200]]);

const deck = (file: Uint8Array, inBlip = ''): DeckSpec => ({
  slides: [
    {
      shapes: pic({
        id: 3,
        x: IN,
        y: IN,
        cx: 4 * IN,
        cy: 2 * IN,
        rId: 'rId2',
        ...(inBlip ? { blip: inBlip } : {}),
      }),
      rels: [imageRel('rId2', 'image1.emf')],
    },
  ],
  media: { 'ppt/media/image1.emf': file },
});
async function zip(s: DeckSpec): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of buildDeck(s)) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
}

describe('metafilesToDraw', () => {
  const scan = (...parts: string[]) => ({ metafiles: [[0, parts]] as [number, string[]][] });
  it('takes each EMF and WMF once, within the size of one and of all', () => {
    const size = (p: string) =>
      p.startsWith('big') ? METAFILE_LIMITS.bytes + 1 : p.startsWith('gone') ? undefined : 10;
    expect(
      metafilesToDraw(scan('a.emf', 'b.wmf', 'a.emf', 'c.emz', 'big.emf', 'gone.emf', 'd.EMF'), size),
    ).toEqual(['a.emf', 'b.wmf', 'd.EMF']);
    expect(metafilesToDraw(scan('a.emf'), size, false)).toEqual([]);
    const many = Array.from({ length: METAFILE_DECK_LIMITS.files + 9 }, (_, k) => `${k}.emf`);
    expect(metafilesToDraw(scan(...many), size)).toHaveLength(METAFILE_DECK_LIMITS.files);
    const each = METAFILE_LIMITS.bytes;
    expect(metafilesToDraw(scan(...many), () => each)).toHaveLength(METAFILE_DECK_LIMITS.bytes / each);
  });
});

describe('the scan', () => {
  it("lists the pictures of a slide's legacy drawing", () => {
    const d = deck(DRAWN);
    d.slides[0]!.shapes = '';
    d.slides[0]!.rels = [{ id: 'rId8', type: 'vmlDrawing', target: '../drawings/vmlDrawing1.vml' }];
    d.media!['ppt/media/image2.png'] = PNG_1X1;
    const parts = new Map(buildDeck(d));
    const enc = new TextEncoder();
    parts.set('ppt/drawings/vmlDrawing1.vml', enc.encode('<xml/>'));
    const rel = (id: string, f: string) =>
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${f}"/>`;
    parts.set(
      'ppt/drawings/_rels/vmlDrawing1.vml.rels',
      enc.encode(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'image1.emf')}${rel('rId2', 'image2.png')}</Relationships>`,
      ),
    );
    const pkg = openPackage(parts);
    const got = scanDeck(pkg, readDeck(pkg).slides, {});
    expect(got.metafiles).toEqual([[0, ['ppt/media/image1.emf']]]);
    expect(got.pictures).toContain('ppt/media/image2.png');
  });
});

describe('a client import', () => {
  it('stores the SVG a metafile became, and says in the scene which it drew', async () => {
    const r = await importPptxClient(await zip(deck(DRAWN)), 'm.pptx');
    const [p] = [...r.pictures.values()];
    expect(p).toMatchObject({ part: 'ppt/media/image1.emf', mime: 'image/svg+xml' });
    expect(new TextDecoder().decode(p!.bytes)).toContain('fill="#ff0000"');
    const slide = r.presentation.sections[0]!.slides[0]!;
    expect(slide.objects.some((o) => o.type === 'image' && o.mediaId === p!.key)).toBe(true);
    expect((await parsePptxScene(await zip(deck(DRAWN)))).scene.metafiles).toEqual(['ppt/media/image1.emf']);
  });
  it('leaves one it does not draw whole to LibreOffice, whatever part of it could be drawn', async () => {
    const { scene } = await parsePptxScene(await zip(deck(UNKNOWN)), { libreoffice: true });
    expect(scene.metafiles).toBeUndefined();
    const r = await importPptxClient(await zip(deck(UNKNOWN)), 'm.pptx');
    expect(r.pictures.size).toBe(0);
    expect(r.presentation.sections[0]!.slides[0]!.objects.some((o) => o.type === 'image')).toBe(false);
  });
});

describe('outlineSourceOf', () => {
  it('asks a file once, passes over one that is broken or cannot be read, and never throws', () => {
    let asked = 0;
    const from = outlineSourceOf([
      { family: 'Sans', weight: 400, italic: false, bytes: () => new Uint8Array(9 + 0 * asked++) },
      {
        family: 'Sans',
        weight: 700,
        italic: false,
        bytes: () => {
          throw new Error('gone');
        },
      },
    ]);
    for (let k = 0; k < 3; k++) expect(from('sans', false, false)).toBeUndefined();
    expect(from('Sans', true, false)).toBeUndefined();
    expect(from('Other', false, false)).toBeUndefined();
    expect(asked).toBe(1);
  });
});
