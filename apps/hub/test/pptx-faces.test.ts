/**
 * The library's faces for the `pptx-scene` task (design/27 §15 M6 tables): a table row grows to its text
 * measured with the faces the outputs draw it with, read by the worker only when a table asks for them.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Font, ShapeObject, TableData } from '@ordo/domain';
import { cellRich } from '@ordo/domain/table.ts';
import { loadDeckFaces } from '@ordo/importers/pptx-faces.ts';
import { parsePptxScene } from '@ordo/importers/pptx-client.ts';
import { buildDeck, sfntFont, tableFrame, tc } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';
import { metricTables } from '../src/fonts/sfnt.ts';
import { FACE_LIMITS, libraryFaces, type SceneFontFile, sceneFontFiles } from '../src/pptx/faces.ts';
import { sceneTask } from '../src/pptx/sceneTask.ts';

const IN = 914_400;

/** A cell's line spacing as a share of single: its paragraph's, else its box's (`lineHeight` / 1.2). */
const cellSpacing = (t: TableData, i: number) => {
  const c = cellRich(t, i)!;
  return c.paras?.[0]?.lineSpacing ?? c.style.lineHeight / 1.2;
};
const dir = mkdtempSync(join(tmpdir(), 'ordo-faces-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function file(name: string, bytes: Uint8Array): string {
  const p = join(dir, name);
  writeFileSync(p, bytes);
  return p;
}

/** A WOFF 1.0 container around a TTF (zlib per table), as `fonts.test.ts` builds one. */
function toWoff(ttf: Uint8Array): Uint8Array {
  const b = Buffer.from(ttf);
  const n = b.readUInt16BE(4);
  const tables: { tag: string; data: Buffer }[] = [];
  for (let i = 0; i < n; i++) {
    const e = 12 + i * 16;
    tables.push({
      tag: b.toString('latin1', e, e + 4),
      data: b.subarray(b.readUInt32BE(e + 8), b.readUInt32BE(e + 8) + b.readUInt32BE(e + 12)),
    });
  }
  const head = Buffer.alloc(44 + n * 20);
  head.write('wOFF', 0, 'latin1');
  head.writeUInt32BE(0x00010000, 4);
  head.writeUInt16BE(n, 12);
  const datas: Buffer[] = [];
  let off = head.length;
  tables.forEach((t, i) => {
    const comp = deflateSync(t.data);
    const use = comp.length < t.data.length ? comp : t.data;
    const e = 44 + i * 20;
    head.write(t.tag, e, 'latin1');
    head.writeUInt32BE(off, e + 4);
    head.writeUInt32BE(use.length, e + 8);
    head.writeUInt32BE(t.data.length, e + 12);
    const pad = Buffer.alloc((4 - (use.length % 4)) % 4);
    datas.push(use, pad);
    off += use.length + pad.length;
  });
  return new Uint8Array(Buffer.concat([head, ...datas]));
}

describe('libraryFaces', () => {
  const regular = file('r.ttf', sfntFont({ a: 500 }));
  const bold = file('b.woff', toWoff(sfntFont({ a: 600 })));
  const italic = file('i.ttf', sfntFont({ a: 450 }));
  const latin = file('latin.ttf', sfntFont({ x: 400 }));
  const greek = file('greek.ttf', sfntFont({ α: 700 }));
  const files: SceneFontFile[] = [
    ['Test Sans', 400, false, regular],
    ['Test Sans', 700, false, bold],
    ['Test Sans', 400, true, italic],
    ['Subset Sans', 400, false, latin],
    ['Subset Sans', 400, false, greek],
  ];

  it('gives the face of the weight and slant asked for, TTF or WOFF, matching the family without case', () => {
    const faces = libraryFaces(files);
    expect(faces('test sans', false, false)?.advance(0x61)).toBe(0.5);
    expect(faces('Test Sans', true, false)?.advance(0x61)).toBe(0.6);
    expect(faces('Test Sans', false, true)?.advance(0x61)).toBe(0.45);
    // No bold italic: the italic (the slant first), then the nearest weight.
    expect(faces('Test Sans', true, true)?.advance(0x61)).toBe(0.45);
    expect(faces('Other', false, false)).toBeUndefined();
  });

  it("tries a family's subsets of one weight and slant in turn", () => {
    const f = libraryFaces(files)('Subset Sans', false, false)!;
    expect(f.advance(0x78)).toBe(0.4);
    expect(f.advance(0x3b1)).toBe(0.7);
    expect(f.advance(0x41)).toBeUndefined();
    // The first subset's line metrics, and a pair kerned only by a face that has both characters.
    const one = libraryFaces(files)('Test Sans', false, false)!;
    expect(f.lineHeight).toBe(one.lineHeight);
    expect(f.ascent).toBe(one.ascent);
    expect(f.descent).toBe(one.descent);
    expect(f.kern?.(0x78, 0x3b1)).toBe(0);
  });

  it('reads no more files than its limits and survives files it cannot read', () => {
    const broken = file('broken.ttf', new Uint8Array([1, 2, 3]));
    const many: SceneFontFile[] = Array.from({ length: FACE_LIMITS.files + 5 }, (_, i) => [
      `F${i}`,
      400,
      false,
      regular,
    ]);
    const faces = libraryFaces([
      ...many,
      ['Broken', 400, false, broken],
      ['Gone', 400, false, join(dir, 'missing.ttf')],
    ]);
    let found = 0;
    for (let i = 0; i < many.length; i++) if (faces(`F${i}`, false, false)) found++;
    // One file read once serves every family listing it; a broken or missing file is no face.
    expect(found).toBe(many.length);
    expect(faces('Broken', false, false)).toBeUndefined();
    expect(faces('Gone', false, false)).toBeUndefined();
  });

  it("reads a font match's slices only for the characters they cover, and leaves the other families their reads", () => {
    // 93 slices a weight, as Google cuts a Korean font; the last ones have the letters and the common syllables.
    const slices = (weight: number): SceneFontFile[] =>
      Array.from({ length: 93 }, (_, i) => {
        const cp = i === 92 ? 0x41 : 0xac00 + i;
        const range = i === 92 ? 'U+0-FF, U+131' : `U+${cp.toString(16)}, U+D7${(0xa3 - i).toString(16)}`;
        const bytes = sfntFont(
          { [String.fromCodePoint(cp)]: weight + i, B: 1 },
          { vertical: { ascender: 900, descender: -300 } },
        );
        return ['Matched', weight, false, file(`m-${weight}-${i}.ttf`, bytes), range];
      });
    const others = Array.from({ length: FACE_LIMITS.files }, (_, i) => {
      const bytes = sfntFont({ a: 300 + i });
      return ['Other ' + i, 400, false, file(`o-${i}.ttf`, bytes)] as SceneFontFile;
    });
    const faces = libraryFaces([...others, ...slices(400), ...slices(700)]);
    for (const bold of [false, true]) {
      const f = faces('matched', bold, false)!;
      expect([f.ascent, f.descent]).toEqual([0.9, 0.3]);
      const w = bold ? 700 : 400;
      expect(f.advance(0x41)).toBeCloseTo((w + 92) / 1000, 9);
      for (const i of [0, 40, 70, 91]) expect(f.advance(0xac00 + i)).toBeCloseTo((w + i) / 1000, 9);
      // In a file, but in none of the ranges it is loaded for: a screen does not draw it with the match either.
      expect(f.advance(0x20ac)).toBeUndefined();
    }
    // Every ordinary family can still be read, up to the limit a task has for them.
    for (const [i, [family]] of others.entries())
      expect(faces(family, false, false)?.advance(0x61)).toBeCloseTo((300 + i) / 1000, 9);
  });

  it('lists the unicode-range of a match only: an ordinary subset is read as ever', () => {
    const row = (extra: Partial<Font>) =>
      ({
        family: 'F',
        weight: 400,
        style: 'normal',
        file: { path: 'x' },
        unicodeRange: 'U+41',
        ...extra,
      }) as Font;
    expect(sceneFontFiles([row({}), row({ standIn: { family: 'Geom', weight: 300 } })], (p) => p)).toEqual([
      ['F', 400, false, 'x'],
      ['F', 400, false, 'x', 'U+41'],
    ]);
  });

  it("reads pair kerning and LibreOffice's vertical metrics from TTF and WOFF faces (R1)", () => {
    const kerned = sfntFont(
      { A: 600, V: 600 },
      { kern: { pairs: [['A', 'V', -80]] }, vertical: { ascender: 800, descender: -200 } },
    );
    const faces = libraryFaces([
      ['Kern Sans', 400, false, file('k.ttf', kerned)],
      ['Kern Sans', 700, false, file('k.woff', toWoff(kerned))],
    ]);
    for (const bold of [false, true]) {
      const f = faces('Kern Sans', bold, false)!;
      expect(f.kern?.(0x41, 0x56)).toBeCloseTo(-0.08, 9);
      expect([f.ascent, f.descent]).toEqual([0.8, 0.2]);
    }
  });

  it('leaves out a kerning table past the table limit and measures the face without it', () => {
    const bytes = sfntFont({ A: 600, V: 600 }, { kern: { pairs: [['A', 'V', -80]] } });
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < view.getUint16(4); i++) {
      const e = 12 + i * 16;
      if (String.fromCharCode(...bytes.subarray(e, e + 4)) === 'GPOS')
        view.setUint32(e + 12, 5 * 1024 * 1024);
    }
    const tables = metricTables(bytes);
    expect(tables.has('GPOS')).toBe(false);
    expect(tables.has('hmtx')).toBe(true);
    const f = libraryFaces([['Big Kern', 400, false, file('big.ttf', bytes)]])('Big Kern', false, false)!;
    expect(f.advance(0x41)).toBe(0.6);
    expect(f.kern).toBeUndefined();
  });

  it("lists the library's fonts for the task", () => {
    const font = (family: string, style: 'normal' | 'italic'): Font => ({
      id: family,
      family,
      weight: 400,
      style,
      file: { hash: 'h', bytes: 1, mime: 'font/ttf', path: `fonts/${family}.ttf` },
      source: 'upload',
    });
    expect(sceneFontFiles([font('A', 'normal'), font('B', 'italic')], (p) => `/store/${p}`)).toEqual([
      ['A', 400, false, '/store/fonts/A.ttf'],
      ['B', 400, true, '/store/fonts/B.ttf'],
    ]);
  });
});

describe('sceneTask with the library faces', () => {
  it("measures a table's cells with the library's face: their lines spaced by its line height", () => {
    // "Wide" half an em wide, its line 1.4 of the size (hhea): the cell's paragraph is spaced 1.4 / 1.2 of
    // single, as the browser parse spaces it (packages/importers/src/pptx-faces.test.ts); the table object
    // (M9 tables-conv) keeps the deck's row, which the drawer grows to the text.
    const wide = file(
      'wide.ttf',
      sfntFont(Object.fromEntries([...'Wide w'].map((c) => [c, 500])), {
        vertical: { ascender: 1100, descender: -300 },
      }),
    );
    const parts = buildDeck({
      slides: [
        {
          shapes: tableFrame({
            id: 4,
            x: IN,
            y: IN,
            cols: [IN],
            rows: [
              { h: 1, cells: [tc('Wide wide wide', { rPrChildren: '<a:latin typeface="Wide Face"/>' })] },
            ],
          }),
        },
      ],
    });
    const out = sceneTask({
      parts,
      pictureSizes: [],
      range: { from: 0, to: 1 },
      options: {},
      fonts: [['Wide Face', 400, false, wide]],
    });
    const s = out.result.slides[0]!;
    const t = (s.slide.objects.find((o) => o.type === 'shape' && o.table) as ShapeObject).table!;
    expect(cellSpacing(t, 0)).toBeCloseTo(1.4 / 1.2, 6);
    expect(s.notes.some((n) => n.includes('estimated widths') && n.includes('Wide Face'))).toBe(false);
  });
});

describe("a table's script face, on the hub and in the browser alike (FaceSource.script)", () => {
  it('spaces a Korean cell by the face that draws its Hangul, and the hub and the client write the same spacing', async () => {
    // The deck names a family the library lacks (Malgun Gothic): the chain falls to ordo's default face, Inter,
    // which has no Hangul; the script's fallback face (Noto Sans KR, SCRIPT_FALLBACK_FONTS.Hang) draws it, and
    // its line (1.26 of the size, hhea) spaces the cell's lines, as on the screens (design/27 tables-object §3
    // fix 3). Both sides read the library's faces through one rule (importers pptx-faces.ts faceSourceOf).
    const text = '이야기를 나누는 시간';
    const latin = sfntFont(Object.fromEntries([...'abc '].map((c) => [c, 500])), {
      vertical: { ascender: 1000, descender: -200 },
    });
    const hangul = sfntFont(Object.fromEntries([...new Set(text)].map((c) => [c, 1000])), {
      vertical: { ascender: 1000, descender: -260 },
    });
    const fonts: Record<string, Uint8Array> = { 'Inter.ttf': latin, 'NotoSansKR.ttf': hangul };
    const parts = buildDeck({
      slides: [
        {
          shapes: tableFrame({
            id: 4,
            x: IN,
            y: IN,
            cols: [4 * IN],
            rows: [
              {
                h: 1,
                cells: [
                  tc(text, {
                    rPr: 'lang="ko-KR"',
                    rPrChildren: '<a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/>',
                  }),
                ],
              },
            ],
          }),
        },
      ],
    });
    const hub = sceneTask({
      parts,
      pictureSizes: [],
      range: { from: 0, to: 1 },
      options: {},
      fonts: [
        ['Inter', 400, false, file('Inter.ttf', latin)],
        ['Noto Sans KR', 400, false, file('NotoSansKR.ttf', hangul)],
      ],
    });
    const z = new JSZip();
    for (const [k, v] of parts) z.file(k, v);
    const library = [
      { family: 'Inter', weight: 400, italic: false, url: 'Inter.ttf' },
      { family: 'Noto Sans KR', weight: 400, italic: false, url: 'NotoSansKR.ttf' },
    ];
    const client = await parsePptxScene(await z.generateAsync({ type: 'uint8array' }), {
      loadFaces: (p) => loadDeckFaces(p, library, async (url) => fonts[url]),
    });
    const tableOf = (objects: readonly unknown[]) =>
      (objects as ShapeObject[]).find((o) => o.type === 'shape' && o.table)!.table!;
    const onHub = cellSpacing(tableOf(hub.result.slides[0]!.slide.objects), 0);
    const inBrowser = cellSpacing(tableOf(client.scene.slides[0]!.slide.objects), 0);
    expect(onHub).toBeCloseTo(1.26 / 1.2, 6);
    expect(inBrowser).toBe(onHub);
  });
});
