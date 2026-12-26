/** What a chosen font file says it is, before an upload from one family's row names that family (`fontFile.ts`). */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fileIsFamily, fontFileNames, uploadedText } from '../src/lib/fontFile.ts';

const included = (path: string) =>
  readFileSync(new URL(`../../hub/assets/match-fonts/${path}`, import.meta.url));
const BEBAS = included('bebas-neue-book/BebasNeue-Book.otf');
const ADVENTOR_BOLD = included('tex-gyre-adventor/texgyreadventor-bold.otf');
const SEMIBOLD = included('selawik/selawksb.ttf');
const blob = (b: Uint8Array) => new Blob([new Uint8Array(b)]);

/** The same font as a WOFF of its name table alone, packed (all this reader looks at). */
function woff(sfnt: Buffer): Buffer {
  const count = sfnt.readUInt16BE(4);
  const at = Array.from({ length: count }, (_, i) => 12 + i * 16).find(
    (e) => sfnt.toString('latin1', e, e + 4) === 'name',
  )!;
  const name = sfnt.subarray(
    sfnt.readUInt32BE(at + 8),
    sfnt.readUInt32BE(at + 8) + sfnt.readUInt32BE(at + 12),
  );
  const packed = deflateSync(name);
  const head = Buffer.alloc(64);
  head.write('wOFF', 0, 'latin1');
  sfnt.copy(head, 4, 0, 4);
  head.writeUInt16BE(1, 12);
  head.write('name', 44, 'latin1');
  head.writeUInt32BE(64, 48);
  head.writeUInt32BE(packed.length, 52);
  head.writeUInt32BE(name.length, 56);
  return Buffer.concat([head, packed]);
}

describe('a font file chosen for one family', () => {
  it('is that family by its full name, though its family name is another', async () => {
    expect(await fontFileNames(blob(BEBAS))).toEqual(
      expect.arrayContaining(['Bebas Neue', 'Bebas Neue Book']),
    );
    expect(await fileIsFamily(blob(BEBAS), 'Bebas Neue Book')).toBe(true);
    expect(await fileIsFamily(blob(BEBAS), ' bebas neue book ')).toBe(true);
    expect(await fileIsFamily(blob(woff(BEBAS)), 'Bebas Neue Book')).toBe(true);
  });
  it('is its family in any weight: the weight stays what the file says', async () => {
    expect(await fileIsFamily(blob(ADVENTOR_BOLD), 'TeX Gyre Adventor')).toBe(true);
    expect(await fileIsFamily(blob(SEMIBOLD), 'Selawik')).toBe(true);
  });
  it('is never another family, not even the one it is the match for', async () => {
    expect(await fileIsFamily(blob(ADVENTOR_BOLD), 'Century Gothic')).toBe(false);
    expect(await fileIsFamily(blob(SEMIBOLD), 'Bebas Neue Book')).toBe(false);
    expect(await fileIsFamily(blob(BEBAS), 'Bebas')).toBe(false);
    expect(await fileIsFamily(blob(BEBAS), '')).toBe(false);
  });
  it('is nothing when its names cannot be read', async () => {
    const files = [
      Buffer.alloc(0),
      Buffer.from('not a font at all'),
      BEBAS.subarray(0, 200),
      Buffer.concat([Buffer.from('wOF2'), BEBAS.subarray(4)]),
      woff(BEBAS).subarray(0, 100),
    ];
    for (const f of files) {
      expect(await fontFileNames(blob(f))).toEqual([]);
      expect(await fileIsFamily(blob(f), 'Bebas Neue Book')).toBe(false);
    }
  });
});

describe('what the page says after an upload', () => {
  const face = (family: string, weight = 400, style: 'normal' | 'italic' = 'normal') => ({
    family,
    weight,
    style,
  });

  it('names the family and weight the file was stored as', () => {
    expect(uploadedText('a.otf', [face('Avenir', 900, 'italic')])).toEqual({
      text: 'Added a.otf as Avenir 900 italic.',
      kind: 'ok',
    });
    expect(uploadedText('b.otf', [face('Bebas Neue Book')], 'bebas neue book')).toEqual({
      text: 'Added b.otf as Bebas Neue Book 400.',
      kind: 'ok',
    });
  });
  it('says so when the file is not the family it was chosen for', () => {
    expect(uploadedText('g.otf', [face('Geom')], 'Avenir')).toEqual({
      text: 'Added g.otf as Geom 400 (the name in the file), so it isn’t used for Avenir.',
      kind: 'warn',
    });
  });
});
