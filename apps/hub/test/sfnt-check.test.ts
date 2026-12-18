/**
 * C4 (track B): `readBack` (`@ordo/importers/fonts/sfntCheck.ts`, pure, runs in a browser) is the decoder's read-back
 * check of the TrueType it writes, ported from the hub's Node reader (`fonts/sfnt.ts` `readFontFace` + `metricTables`,
 * `node:zlib` and `Buffer`). It must throw exactly when they throw and find the same family, on every decoded golden
 * face, every test variant and 500 seeded mutations of each (truncations, directory offsets and lengths, name counts,
 * offsets and records, latin1 Mac names with bytes 0x80-0x9F, oversized tables). Lives in the hub's tests: it imports
 * the hub's Node reader, which no production code of the importers may.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readZip } from '@ordo/importers/zip.ts';
import { FONT_LIMITS as SHARED_LIMITS, readBack } from '@ordo/importers/fonts/sfntCheck.ts';
import { nameBomb, sfntOf, withNameTable } from '@ordo/importers/fonts/hostile.test-util.ts';
import { describe, expect, it } from 'vitest';
import { eotTask } from '../src/fonts/eot.ts';
import { FONT_LIMITS, metricTables, readFontFace } from '../src/fonts/sfnt.ts';
import { GOLDEN_FONT_DECKS } from './eotCharacter.ts';
import { eotVariants, MONO } from './eotVariants.ts';

/** What the Node reader says: the family, or that it throws. */
function node(ttf: Uint8Array): string {
  try {
    const f = readFontFace(ttf);
    metricTables(ttf);
    return `ok:${f.family}`;
  } catch {
    return 'throws';
  }
}
function shared(ttf: Uint8Array): string {
  try {
    return `ok:${readBack(ttf).family}`;
  } catch {
    return 'throws';
  }
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` seeded mutations of `ttf` (never its first 4 bytes, the signature `writeSfnt` writes), each checked by `check`. */
function mutate(ttf: Uint8Array, n: number, seed: number, check: (m: Uint8Array, what: string) => void) {
  const rnd = mulberry32(seed);
  const int = (k: number) => Math.floor(rnd() * k);
  const work = ttf.slice();
  const dv = new DataView(work.buffer);
  const num = dv.getUint16(4);
  const entry = (tag: string) => {
    for (let i = 0; i < num; i++) {
      const e = 12 + i * 16;
      if (String.fromCharCode(work[e]!, work[e + 1]!, work[e + 2]!, work[e + 3]!) === tag) return e;
    }
    return -1;
  };
  const nameE = entry('name');
  const nameOff = nameE >= 0 ? dv.getUint32(nameE + 8) : -1;
  const nameLen = nameE >= 0 ? dv.getUint32(nameE + 12) : 0;
  const records = nameOff >= 0 ? dv.getUint16(nameOff + 2) : 0;
  for (let k = 0; k < n; k++) {
    const saved: [number, number][] = [];
    const set8 = (at: number, v: number) => {
      if (at < 4 || at >= work.length) return;
      saved.push([at, work[at]!]);
      work[at] = v & 0xff;
    };
    const set16 = (at: number, v: number) => {
      set8(at, v >> 8);
      set8(at + 1, v);
    };
    const set32 = (at: number, v: number) => {
      set16(at, v >>> 16);
      set16(at + 2, v & 0xffff);
    };
    const kind = int(11);
    let input: Uint8Array = work;
    if (kind === 0) input = work.subarray(0, int(Math.min(work.length, 12 + 16 * num + 4096)));
    else if (kind === 1) input = work.subarray(0, int(work.length));
    else if (kind === 2) set8(4 + int(8 + 16 * num), int(256));
    else if (kind === 3)
      set32(12 + int(num) * 16 + (rnd() < 0.5 ? 8 : 12), rnd() < 0.3 ? int(2 ** 32) : int(work.length + 64));
    else if (nameOff < 0) set8(4 + int(work.length - 4), int(256));
    else if (kind === 4) set16(nameOff + 2, rnd() < 0.5 ? int(records + 4) : int(20_000));
    else if (kind === 5) set16(nameOff + 4, int(nameLen + 64));
    else if (kind === 6) {
      const r = nameOff + 6 + int(Math.max(1, records)) * 12;
      set16(r + 2 * int(6), int(rnd() < 0.5 ? 8 : 65_536));
    } else if (kind === 7) {
      // Every record a Mac English one; its string bytes from the 0x80-0x9F range latin1 and windows-1252 disagree on.
      const strOff = dv.getUint16(nameOff + 4);
      for (let i = 0; i < records; i++) {
        const r = nameOff + 6 + i * 12;
        set16(r, 1);
        set16(r + 4, 0);
        const len = dv.getUint16(r + 8);
        const off = dv.getUint16(r + 10);
        for (let j = 0; j < len; j++) set8(nameOff + strOff + off + j, 0x80 + int(0x20));
      }
    } else if (kind === 8) {
      // Every string NUL or blank: no family name.
      const strOff = dv.getUint16(nameOff + 4);
      for (let j = nameOff + strOff; j < nameOff + nameLen; j++) set8(j, rnd() < 0.5 ? 0 : 0x20);
    } else if (kind === 9) set8(nameOff + int(nameLen), int(256));
    else {
      // A table past the measured-table bound (4 MiB) in its directory length.
      const tags = ['name', 'OS/2', 'head', 'hhea', 'hmtx', 'cmap', 'GPOS', 'kern'];
      const e = entry(tags[int(tags.length)]!);
      if (e >= 0) set32(e + 12, FONT_LIMITS.maxTableBytes + 1 + int(1024));
    }
    check(input, `seed ${seed} mutation ${k} kind ${kind}`);
    for (let i = saved.length - 1; i >= 0; i--) work[saved[i]![0]] = saved[i]![1];
  }
}

async function goldenFaces(): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const seen = new Set<string>();
  for (const p of GOLDEN_FONT_DECKS)
    for (const [part, b] of await readZip(new Uint8Array(readFileSync(p)))) {
      if (!part.startsWith('ppt/fonts/')) continue;
      const k = createHash('sha256').update(b).digest('hex');
      if (seen.has(k)) continue;
      seen.add(k);
      const o = eotTask({ buf: b, part });
      if (!('refused' in o)) out.push(o.ttf);
    }
  return out;
}

describe('readBack: the pure read-back check equals the Node reader (C4)', () => {
  it('its limits are the hub reader’s', () => {
    expect(SHARED_LIMITS).toEqual(FONT_LIMITS);
  });

  it.skipIf(!existsSync(MONO))('every variant’s face and 500 mutations of each', () => {
    let n = 0;
    eotVariants().forEach((v, i) => {
      const o = eotTask({ buf: v.buf, part: v.part });
      const ttf = 'refused' in o ? undefined : o.ttf;
      if (!ttf) return;
      expect(shared(ttf), v.name).toBe(node(ttf));
      mutate(ttf, 500, 1000 + i, (m, what) => {
        n++;
        expect(shared(m), `${v.name} ${what}`).toBe(node(m));
      });
    });
    expect(n).toBeGreaterThanOrEqual(4_000);
  });

  it.skipIf(!GOLDEN_FONT_DECKS.length || !GOLDEN_FONT_DECKS.every((p) => existsSync(p)))(
    'every decoded golden face and 500 mutations of each',
    async () => {
      const faces = await goldenFaces();
      expect(faces.length).toBe(16);
      let throws = 0;
      faces.forEach((ttf, i) => {
        expect(shared(ttf)).toBe(node(ttf));
        expect(shared(ttf)).toMatch(/^ok:/);
        mutate(ttf, 500, 2000 + i, (m, what) => {
          const want = node(m);
          if (want === 'throws') throws++;
          expect(shared(m), `golden ${i} ${what}`).toBe(want);
        });
      });
      // The mutations reach the throwing paths, not only the harmless ones.
      expect(throws).toBeGreaterThan(1_000);
    },
    300_000,
  );

  it.skipIf(!existsSync(MONO))(
    'name-table bombs (C4 deepen: only the family records are decoded): the same family, the same throws',
    () => {
      const mono = new Uint8Array(readFileSync(MONO));
      const cases: [string, Uint8Array][] = [
        ['alone', sfntOf([{ tag: 'name', data: nameBomb(40, 60_000) }])],
        ['in a face', withNameTable(mono, nameBomb(40, 60_000))],
        ['records past the table', sfntOf([{ tag: 'name', data: nameBomb(40, 60_000).subarray(0, 300) }])],
        [
          'strings past the table',
          sfntOf([{ tag: 'name', data: nameBomb(40, 60_000).subarray(0, 6 + 40 * 12 + 9) }]),
        ],
      ];
      for (const [what, ttf] of cases) expect(shared(ttf), what).toBe(node(ttf));
      expect(shared(cases[0]![1])).toMatch(/^ok:ABCD/);
      expect(shared(cases[2]![1])).toBe('throws');
      mutate(cases[1]![1], 50, 4242, (m, what) => expect(shared(m), `bomb ${what}`).toBe(node(m)));
    },
  );

  it('a hand-made name table: Mac latin1 bytes 0x80-0x9F decode per byte (not windows-1252)', () => {
    const ttf = new Uint8Array(readFileSync(MONO));
    const o = eotTask({ buf: ttf, part: 'x' });
    if ('refused' in o) throw new Error('mono refused');
    mutate(o.ttf, 50, 77, (m) => expect(shared(m)).toBe(node(m)));
  });
});
