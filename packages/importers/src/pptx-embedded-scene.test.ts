/**
 * C4 (track B): the browser parse with the deck's embedded faces (`PptxClientOptions.embeddedFonts`): its tables are
 * measured with them, ahead of the library's (the hub's order, `importSlides.ts` `sceneFontFiles([...scoped, ...library])`),
 * and the scene names them (`embeddedFaces`). Without the option the scene is today's. `FaceFile.bytes` is a face the
 * parse already holds (decoded here), used without a fetch.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ShapeObject } from '@ordo/domain';
import { body, buildDeck, para, run, sfntFont, sp, tableFrame, tc } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { eotTask } from './fonts/eot.ts';
import { parsePptxScene } from './pptx-client.ts';
import type { FaceDecode } from './pptx-embedded.ts';
import { type FaceFile, loadDeckFaces } from './pptx-faces.ts';
import { sha256Hex } from './sha256.ts';

const MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
const FAMILY = 'Ordo Embedded Test';
const FONT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';
const IN = 914_400;
const TEXT = 'iiii mmmm iiii mmmm iiii mmmm iiii mmmm iiii mmmm iiii';
const enc = new TextEncoder();
const dec = new TextDecoder();

/** A deck with a table whose cells wrap `TEXT` in `family`; with `embed`, the deck embeds it as `FAMILY` regular. */
function deck(family: string, embed?: Uint8Array) {
  const cell = () => tc(TEXT, { rPr: 'sz="1800"', rPrChildren: `<a:latin typeface="${family}"/>` });
  const parts = buildDeck({
    slides: [
      {
        shapes:
          sp({ id: 2, x: IN, y: 0, cx: 4 * IN, cy: IN, txBox: true, txBody: body(para(run('Title'))) }) +
          tableFrame({
            id: 3,
            x: IN,
            y: IN,
            cols: [2 * IN, 2 * IN],
            rows: [{ h: IN / 4, cells: [cell(), cell()] }],
          }),
      },
    ],
  });
  if (embed) {
    const edit = (k: string, f: (s: string) => string) =>
      parts.set(k, enc.encode(f(dec.decode(parts.get(k)))));
    edit('ppt/presentation.xml', (x) =>
      x.replace(
        /(<p:sldSz)/,
        `<p:embeddedFontLst><p:embeddedFont><p:font typeface="${FAMILY}"/><p:regular r:id="rId900"/></p:embeddedFont></p:embeddedFontLst>$1`,
      ),
    );
    edit('ppt/_rels/presentation.xml.rels', (x) =>
      x.replace(
        '</Relationships>',
        `<Relationship Id="rId900" Type="${FONT_REL}" Target="fonts/font1.fntdata"/></Relationships>`,
      ),
    );
    parts.set('ppt/fonts/font1.fntdata', embed);
  }
  return parts;
}

async function zip(parts: Map<string, Uint8Array>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
}

/** A scene as JSON with its random ids (`newId`, 26-character ULIDs) the slide digests (of those ids) and timings blanked. */
const norm = (s: object) =>
  JSON.stringify(s)
    .replace(/"[0-9A-HJKMNP-TV-Z]{26}"/g, '"x"')
    .replace(/"digest":"[0-9a-f]+"/g, '"digest":"x"')
    .replace(/"ms":[0-9.e-]+/g, '"ms":0');

const decode: FaceDecode = async (buf, part) => eotTask({ buf, part });
const tableOf = (s: Awaited<ReturnType<typeof parsePptxScene>>['scene']) =>
  JSON.stringify(
    (s.slides[0]!.slide.objects.find((o) => o.type === 'shape' && o.table) as ShapeObject).table,
  );

describe.skipIf(!existsSync(MONO))('the browser parse with the deck’s embedded faces (C4)', () => {
  const mono = () => new Uint8Array(readFileSync(MONO));

  it('measures the table with the embedded face, as with that face first in the library; names it in the scene', async () => {
    const bytes = await zip(deck(FAMILY, mono()));
    const fetched: string[] = [];
    const get = async (url: string) => {
      fetched.push(url);
      return undefined;
    };
    const withFaces = await parsePptxScene(bytes, {
      embeddedFonts: { decode },
      loadFaces: (parts, deckFaces) => loadDeckFaces(parts, [...(deckFaces ?? [])], get),
    });
    const decoded = eotTask({ buf: mono(), part: 'ppt/fonts/font1.fntdata' });
    if ('refused' in decoded) throw new Error('refused');
    // The same deck measured with the decoded face handed in as a library face of that family.
    const asLibrary = await parsePptxScene(bytes, {
      loadFaces: (parts) =>
        loadDeckFaces(
          parts,
          [{ family: FAMILY, weight: 400, italic: false, url: 'x' }],
          async () => decoded.ttf,
        ),
    });
    const without = await parsePptxScene(bytes, { loadFaces: (parts) => loadDeckFaces(parts, [], get) });
    expect(tableOf(withFaces.scene)).toBe(tableOf(asLibrary.scene));
    expect(tableOf(withFaces.scene)).not.toBe(tableOf(without.scene));
    expect(fetched).toEqual([]);
    expect(withFaces.scene.embeddedFaces).toEqual([
      {
        family: FAMILY,
        weight: 400,
        style: 'normal',
        hash: sha256Hex(decoded.ttf),
        bytes: decoded.ttf.length,
        fsType: 0,
        subset: false,
      },
    ]);
    expect(JSON.stringify(withFaces.scene)).not.toContain('"ttf"');
  });

  it('without the option: no decode, no embeddedFaces, the scene as today', async () => {
    const bytes = await zip(deck(FAMILY, mono()));
    let calls = 0;
    const counting: FaceDecode = async (b, p) => {
      calls++;
      return decode(b, p);
    };
    const a = await parsePptxScene(bytes);
    const b = await parsePptxScene(bytes);
    expect(a.scene).not.toHaveProperty('embeddedFaces');
    expect(norm(a.scene)).toBe(norm(b.scene));
    expect(calls).toBe(0);
    // With the option, a deck embedding nothing: no decode, an empty list, the slides the same.
    const plain = await zip(deck('Arial'));
    const c = await parsePptxScene(plain, { embeddedFonts: { decode: counting } });
    const d = await parsePptxScene(plain);
    expect(calls).toBe(0);
    expect(c.scene.embeddedFaces).toEqual([]);
    const { embeddedFaces: _e, ...rest } = c.scene;
    expect(norm(rest)).toBe(norm(d.scene));
  });

  it('a passing failure fails the parse (the deck goes to the hub without a scene)', async () => {
    const bytes = await zip(deck(FAMILY, mono()));
    const broken: FaceDecode = async () => {
      throw new Error('worker gone');
    };
    await expect(parsePptxScene(bytes, { embeddedFonts: { decode: broken } })).rejects.toThrow(
      /^embedded fonts: /,
    );
  });
});

describe('FaceFile.bytes (C4)', () => {
  const parts = () =>
    buildDeck({
      slides: [
        {
          shapes: tableFrame({
            id: 4,
            x: IN,
            y: IN,
            cols: [IN],
            rows: [{ h: 1, cells: [tc('Wide', { rPrChildren: '<a:latin typeface="Wide Face"/>' })] }],
          }),
        },
      ],
    });
  const wide = sfntFont(Object.fromEntries([...'Wide'].map((c) => [c, 500])));
  const narrow = sfntFont(Object.fromEntries([...'Wide'].map((c) => [c, 100])));

  it('a face with bytes is used without a fetch', async () => {
    const got: string[] = [];
    const src = await loadDeckFaces(
      parts(),
      [{ family: 'Wide Face', weight: 400, italic: false, url: '', bytes: wide }],
      async (u) => {
        got.push(u);
        return undefined;
      },
    );
    expect(got).toEqual([]);
    expect(src?.('Wide Face', false, false)).toBeDefined();
  });

  it('a deck face comes before a library face of the same family, weight and slant', async () => {
    const library: FaceFile[] = [{ family: 'Wide Face', weight: 400, italic: false, url: 'f/narrow' }];
    const deckFace: FaceFile = { family: 'Wide Face', weight: 400, italic: false, url: '', bytes: wide };
    const first = await loadDeckFaces(parts(), [deckFace, ...library], async () => narrow);
    const libOnly = await loadDeckFaces(parts(), library, async () => narrow);
    const deckOnly = await loadDeckFaces(parts(), [deckFace], async () => undefined);
    const adv = (s: typeof first) => s?.('Wide Face', false, false)?.advance?.('W'.codePointAt(0)!);
    expect(adv(first)).toBe(adv(deckOnly));
    expect(adv(first)).not.toBe(adv(libOnly));
  });
});
