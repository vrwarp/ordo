import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  deckMatches,
  loadReferenceCorpus,
  orderSlidePictures,
  type ReferenceDeck,
  readReferencePro,
  safeFolderName,
  sampleEvenly,
  SUBSET,
} from './reference.ts';
import { selectDecks } from './reference-run.ts';

const CORPUS = fileURLToPath(new URL('../../../reference/propresenter', import.meta.url));

async function corpus(record: Partial<Record<string, string>>, pictures = 2): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ordo-pro7-ref-'));
  await mkdir(join(dir, 'png/A, "b"'), { recursive: true });
  await mkdir(join(dir, 'jpeg/A'), { recursive: true });
  for (let n = 1; n <= pictures; n++) {
    await writeFile(join(dir, 'png/A, "b"', `slide-0${n}.png`), '');
    await writeFile(join(dir, 'jpeg/A', `slide-0${n}.jpg`), '');
  }
  await writeFile(join(dir, 'a.pro'), 'pro');
  const r: Record<string, string> = {
    presentation: 'A',
    pro_file: 'a.pro',
    png_folder: '"png/A, ""b"""',
    jpeg_folder: 'jpeg/A',
    slides: '2',
    pro_sha256: createHash('sha256').update('pro').digest('hex'),
    ...record,
  };
  await writeFile(
    join(dir, 'renderings-manifest.csv'),
    `${Object.keys(r).join(',')}\n${Object.values(r).join(',')}\n`,
  );
  return dir;
}

describe('loadReferenceCorpus', () => {
  it('reads a deck whose folder needs quoting', async () => {
    const [d] = await loadReferenceCorpus(await corpus({}));
    expect(d).toMatchObject({ name: 'A', slideCount: 2 });
    expect(d!.pngPaths[1]).toMatch(/A, "b"\/slide-02\.png$/);
    expect(await readReferencePro(d!)).toHaveLength(3);
  });
  it('refuses another slide count, another file and a path out of the corpus', async () => {
    await expect(loadReferenceCorpus(await corpus({ slides: '3' }))).rejects.toThrow(/2 pictures.*says 3/);
    await expect(loadReferenceCorpus(await corpus({ pro_file: '../a.pro' }))).rejects.toThrow(/unsafe path/);
    const [d] = await loadReferenceCorpus(await corpus({ pro_sha256: 'f'.repeat(64) }));
    await expect(readReferencePro(d!)).rejects.toThrow(/sha256/);
  });
  it('reads the committed corpus, and every deck gets a folder of its own', async () => {
    const decks = await loadReferenceCorpus(CORPUS);
    expect(decks).toHaveLength(104);
    expect(decks.reduce((a, d) => a + d.slideCount, 0)).toBe(1980);
    const folders = decks.map((d) => safeFolderName(d.name));
    expect(new Set(folders.map((f) => f.toLowerCase())).size).toBe(104);
    for (const f of folders) {
      expect(f).not.toMatch(/[/\\:*?"<>|]/);
      expect(Buffer.byteLength(f)).toBeLessThan(160);
    }
    expect(new Set(SUBSET.map((s) => s.deck)).size).toBe(SUBSET.length);
    for (const s of SUBSET) {
      const deck = decks.find((d) => d.name === s.deck);
      expect(deck, s.deck).toBeDefined();
      expect(Math.max(...s.slides)).toBeLessThanOrEqual(deck!.slideCount);
    }
  });
});

describe('names, order and samples', () => {
  it('orders pictures by number and refuses gaps and doubles', () => {
    expect(
      orderSlidePictures(
        ['slide-10.png', 'slide-9.png', 'x.txt', ...'12345678'].map((f) =>
          f.length === 1 ? `slide-0${f}.png` : f,
        ),
        /^png$/,
        10,
      ).at(-1),
    ).toBe('slide-10.png');
    expect(() => orderSlidePictures(['slide-1.png', 'slide-3.png'], /^png$/, 2)).toThrow(/slide 2/);
    expect(() => orderSlidePictures(['slide-1.png', 'slide-01.png'], /^png$/, 2)).toThrow(/two pictures/);
  });
  it('keeps names that ASCII slugs would merge apart', () => {
    const a = safeFolderName('استقبل الجديد');
    const b = safeFolderName('الخوف والقلق');
    expect(a).not.toBe(b);
    expect(a).toContain('استقبل');
    expect(safeFolderName('a/b')).not.toBe(safeFolderName('a:b'));
    expect(safeFolderName('...')).toMatch(/^deck-[0-9a-f]{8}$/);
  });
  it('samples evenly and always alike', () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(sampleEvenly(xs, 4)).toEqual([13, 38, 63, 88]);
    expect(sampleEvenly(xs, undefined)).toHaveLength(100);
    expect(sampleEvenly([1, 2], 5)).toEqual([1, 2]);
  });
  it('matches part of a name in either Unicode form', () => {
    expect(deckMatches('grace-bible--Nadie Como Tú', 'como tu\u0301')).toBe(true);
    expect(deckMatches('a', 'b')).toBe(false);
  });
});

describe('selectDecks', () => {
  const deck = (name: string, slideCount: number) => ({ name, slideCount }) as ReferenceDeck;
  const all = [deck('One song', 5), deck('Two songs', 3), deck('Talk', 9)];
  it('filters by name and slides, dropping slides past the end', () => {
    expect(selectDecks(all, { decks: new Set(['song']) }).map((d) => d.deck.name)).toEqual([
      'One song',
      'Two songs',
    ]);
    expect(selectDecks(all, { slides: new Map([['two', new Set([9, 3, 1])]]) })).toEqual([
      { deck: all[1], only: [1, 3] },
    ]);
  });
  it('takes the named slides of the subset, or those asked for', () => {
    const corpus = SUBSET.map((s) => deck(s.deck, 100));
    expect(selectDecks([...corpus, ...all], { subset: true }).map((d) => d.only)).toEqual(
      SUBSET.map((s) => s.slides),
    );
    const one = { subset: true, slides: new Map([[SUBSET[0]!.deck, new Set([2])]]) };
    expect(selectDecks(corpus, one)).toEqual([{ deck: corpus[0], only: [2] }]);
    expect(() => selectDecks(all, { subset: true })).toThrow(/does not have/);
  });
  it('refuses a filter that names no deck', () => {
    expect(() => selectDecks(all, { decks: new Set(['song', 'psalm']) })).toThrow(/"psalm"/);
  });
});
