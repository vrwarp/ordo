import type { ShapeObject, TableData } from '@ordo/domain';
import { cellRich } from '@ordo/domain/table.ts';
import { buildDeck, sfntFont, tableFrame, tc } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parsePptxScene } from './pptx-client.ts';
import { deckFaceNeeds, type FaceFile, FaceUnreadable, faceSourceOf, loadDeckFaces } from './pptx-faces.ts';

const IN = 914_400;

/** A cell's line spacing as a share of single: its paragraph's, else its box's (`lineHeight` / 1.2). */
const cellSpacing = (t: TableData, i: number) => {
  const c = cellRich(t, i)!;
  return c.paras?.[0]?.lineSpacing ?? c.style.lineHeight / 1.2;
};

async function zip(parts: Map<string, Uint8Array>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  return z.generateAsync({ type: 'uint8array' });
}

const tableDeck = (typeface: string, text = 'Wide wide wide') =>
  buildDeck({
    slides: [
      {
        shapes: tableFrame({
          id: 4,
          x: IN,
          y: IN,
          cols: [IN],
          rows: [{ h: 1, cells: [tc(text, { rPrChildren: `<a:latin typeface="${typeface}"/>` })] }],
        }),
      },
    ],
  });

describe("the browser parse measures tables with the library's faces (as the hub)", () => {
  const library: FaceFile[] = [
    { family: 'Wide Face', weight: 400, italic: false, url: 'f/wide' },
    { family: 'Unused Face', weight: 400, italic: false, url: 'f/unused' },
  ];

  it('fetches only the faces a deck with a table names, and measures its cells with them (the line spacing they store)', async () => {
    // "Wide" half an em wide, its line 1.4 of the size (hhea): the cell's lines are spaced by it, as the
    // hub's pool task spaces them (apps/hub/test/pptx-faces.test.ts); without faces the widths are estimated
    // (noted) and the office model's single spacing stays.
    const tall = sfntFont(Object.fromEntries([...'Wide w'].map((c) => [c, 500])), {
      vertical: { ascender: 1100, descender: -300 },
    });
    const fetched: string[] = [];
    const get = async (url: string) => {
      fetched.push(url);
      return url === 'f/wide' ? tall : undefined;
    };
    const parse = await parsePptxScene(await zip(tableDeck('Wide Face')), {
      loadFaces: (parts) => loadDeckFaces(parts, library, get),
    });
    expect(fetched).toEqual(['f/wide']);
    const tableOf = (p: typeof parse) =>
      (p.scene.slides[0]!.slide.objects.find((o) => o.type === 'shape' && o.table) as ShapeObject).table!;
    // One table object (M9 tables-conv): its rows as the deck stores them, the drawer grows them.
    expect(tableOf(parse).rows).toHaveLength(1);
    expect(cellSpacing(tableOf(parse), 0)).toBeCloseTo(1.4 / 1.2, 6);
    const estimated = (p: typeof parse) =>
      p.scene.slides[0]!.notes.some((n) => n.includes('estimated widths') && n.includes('Wide Face'));
    expect(estimated(parse)).toBe(false);
    const plain = await parsePptxScene(await zip(tableDeck('Wide Face')));
    expect(cellSpacing(tableOf(plain), 0)).toBeCloseTo(1, 6);
    expect(estimated(plain)).toBe(true);
  });

  it('needs nothing for a deck without a table, and leaves a deck whose face only the hub reads to the hub', async () => {
    const noTable = buildDeck({ slides: [{ shapes: '' }] });
    expect(deckFaceNeeds(noTable)).toBeUndefined();
    const needs = deckFaceNeeds(tableDeck('Wide Face'))!;
    expect(needs.has('Wide Face')).toBe(true);
    expect(needs.has('Inter')).toBe(true);
    const woff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0]);
    await expect(loadDeckFaces(tableDeck('Wide Face'), library, async () => woff2)).rejects.toBeInstanceOf(
      FaceUnreadable,
    );
    // A face that cannot be fetched is missing, as a file the hub cannot read.
    const none = await loadDeckFaces(tableDeck('Wide Face'), library, async () => {
      throw new Error('offline');
    });
    expect(none?.('Wide Face', false, false)).toBeUndefined();
  });

  it('needs the faces of SmartArt without a drawing, which ordo lays out; not of SmartArt with one', () => {
    const deck = (drawing: string | undefined) => {
      const parts = buildDeck({ slides: [{ shapes: '' }] });
      const put = (name: string, xml: string) =>
        parts.set(`ppt/diagrams/${name}`, new TextEncoder().encode(xml));
      put(
        'data1.xml',
        '<dgm:dataModel xmlns:dgm="d" xmlns:a="a"><dgm:t><a:p><a:r><a:rPr><a:latin typeface="Wide Face"/></a:rPr><a:t>은혜</a:t></a:r></a:p></dgm:t></dgm:dataModel>',
      );
      if (drawing)
        put('drawing1.xml', `<dsp:drawing xmlns:dsp="s"><dsp:spTree>${drawing}</dsp:spTree></dsp:drawing>`);
      return deckFaceNeeds(parts);
    };
    expect(deck('<dsp:sp modelId="1"/>')).toBeUndefined();
    // No drawing, or one PowerPoint wrote without shapes.
    for (const needs of [deck(undefined), deck('<dsp:nvGrpSpPr/>')]) {
      expect(needs?.has('Wide Face')).toBe(true);
      expect(needs?.has('Noto Sans KR')).toBe(true);
    }
  });

  it("needs the faces of a table on the master or a layout too (as the hub's task, which reads every table)", () => {
    // The summer-vibes template's 640-cell grid is on its master: a table object since tables-conv, measured
    // with the library's faces on the hub; the browser's parse looked for tables in slides only, loaded no face
    // and measured the grid estimated (hub-import --equivalence: the deck's 21 slides differed).
    const grid = (typeface: string) =>
      tableFrame({
        id: 9,
        x: 0,
        y: 0,
        cols: [IN, IN],
        rows: [{ h: IN / 4, cells: [tc('1', { rPrChildren: `<a:latin typeface="${typeface}"/>` }), tc('')] }],
      });
    const onMaster = buildDeck({ slides: [{ shapes: '' }], master: { shapes: grid('Wide Face') } });
    expect(deckFaceNeeds(onMaster)?.has('Wide Face')).toBe(true);
    const onLayout = buildDeck({ slides: [{ shapes: '' }], layouts: [{ shapes: grid('Wide Face') }] });
    expect(deckFaceNeeds(onLayout)?.has('Wide Face')).toBe(true);
  });

  it('chooses faces as the hub does: slant first, then the nearest weight', () => {
    const m = (a: number) => () => ({ advance: (cp: number) => (cp === 0x61 ? a : undefined) });
    const faces = faceSourceOf([
      { family: 'T', weight: 400, italic: false, metrics: m(0.5) },
      { family: 'T', weight: 700, italic: false, metrics: m(0.6) },
      { family: 'T', weight: 400, italic: true, metrics: m(0.45) },
    ]);
    expect(faces('t', true, false)?.advance(0x61)).toBe(0.6);
    expect(faces('T', true, true)?.advance(0x61)).toBe(0.45);
    expect(faces('U', false, false)).toBeUndefined();
  });

  it('measures a match drawn at another size as it is drawn', () => {
    const metrics = () => ({
      lineHeight: 1.2,
      ascent: 0.9,
      descent: 0.3,
      advance: (cp: number) => (cp === 65 ? 0.5 : undefined),
      kern: () => -0.1,
    });
    const face = faceSourceOf([{ family: 'M', weight: 400, italic: false, scale: 0.5, metrics }])(
      'M',
      false,
      false,
    )!;
    expect([face.lineHeight, face.ascent, face.descent]).toEqual([0.6, 0.45, 0.15]);
    expect([face.advance(65), face.advance(66), face.kern!(65, 65)]).toEqual([0.25, undefined, -0.05]);
  });

  it("asks a match's slice for its metrics only when its range covers the character", () => {
    const read: string[] = [];
    const slice = (name: string, unicodeRange: string | undefined, glyphs: Record<string, number>) => ({
      family: 'Matched',
      weight: 400,
      italic: false,
      ...(unicodeRange ? { unicodeRange } : {}),
      metrics: () => {
        read.push(name);
        return {
          lineHeight: 1.2,
          advance: (cp: number) => glyphs[String.fromCodePoint(cp)],
          kern: () => (name === 'latin' ? -0.1 : 0),
        };
      },
    });
    const slices = [
      slice('rare', 'U+D7??', { 힣: 0.9, A: 0.1 }),
      slice('common', 'u+ac00-ac0f', { 가: 0.8 }),
      slice('latin', 'U+0-FF, U+131', { A: 0.5, V: 0.6 }),
    ];
    const face = faceSourceOf(slices)('matched', false, false)!;
    // one slice for the line, none for the other 92
    expect(read).toEqual(['rare']);
    expect(face.lineHeight).toBe(1.2);
    read.length = 0;
    expect(face.advance(0xac00)).toBe(0.8);
    expect(face.advance(0x41)).toBe(0.5);
    expect(face.kern!(0x41, 0x56)).toBe(-0.1);
    expect(new Set(read)).toEqual(new Set(['common', 'latin']));
    expect(face.advance(0xd7a3)).toBe(0.9);
    read.length = 0;
    expect(face.advance(0x3b1)).toBeUndefined();
    expect(read).toEqual([]);
    // A deck's own face of the family comes first; what it lacks comes from the slices.
    const own = faceSourceOf([slice('own', undefined, { A: 0.7 }), ...slices])('Matched', false, false)!;
    expect(own.advance(0x41)).toBe(0.7);
    expect(own.advance(0x56)).toBe(0.6);
  });

  it("leaves a deck that names a matched family to the hub before it fetches anything; another deck's parse is as it was", async () => {
    const slices: FaceFile[] = Array.from({ length: 93 }, (_, i) => ({
      family: 'wide face',
      weight: 400,
      italic: false,
      url: `f/slice-${i}`,
      unicodeRange: `U+${(0xac00 + i).toString(16)}`,
    }));
    const fetched: string[] = [];
    const get = async (url: string) => {
      fetched.push(url);
      return sfntFont({ W: 500 });
    };
    await expect(loadDeckFaces(tableDeck('Wide Face'), slices, get)).rejects.toBeInstanceOf(FaceUnreadable);
    expect(fetched).toEqual([]);
    const other = { family: 'Other Face', weight: 400, italic: false, url: 'f/other' };
    const faces = await loadDeckFaces(tableDeck('Other Face'), [other, ...slices], get);
    expect(fetched).toEqual(['f/other']);
    expect(faces!('Other Face', false, false)!.advance(0x57)).toBe(0.5);
  });
});
