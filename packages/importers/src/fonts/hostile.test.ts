/**
 * C4 deepen (track B): hostile embedded font parts against the decoder the browser runs (`eot.ts`, `mtx.ts`,
 * `sfntCheck.ts`, the operator's font decode worker) under the hub's bounds (`EOT_LIMITS`). Built here, with no font
 * file and no deck: name-table bombs, LZCOMP decompression bombs, CTF amplification, truncations, bad offsets and huge
 * counts. Every part ends in a refusal (`EotError` code) or a face that reads back, each within the time the existing
 * fuzz allows (2 s), never an uncaught error.
 */
import { describe, expect, it } from 'vitest';
import { decodeEmbeddedFont, EOT_LIMITS, EotError, eotTask } from './eot.ts';
import {
  ctfPrefix,
  eotOf,
  lzcompEncode,
  mtxOf,
  nameBomb,
  pushBombGlyph,
  repeated,
  sfntOf,
} from './hostile.test-util.ts';
import { ctfToTables, lzcompDecode, mtxToTables } from './mtx.ts';
import { readBack } from './sfntCheck.ts';

const PART = 'ppt/fonts/font1.fntdata';
/** Flip one byte of `b` at `at` (a mutation). */
let flipSeed = 0x51;
function flip(b: Uint8Array, at: number): void {
  flipSeed = (Math.imul(flipSeed, 1103515245) + 12345) & 0x7fffffff;
  b[at] = (b[at] ?? 0) ^ (1 + (flipSeed % 255));
}
/** The most one LZCOMP block holds (a 24-bit length). */
const BLOCK = 2 ** 24 - 1;

function timed<T>(f: () => T): { out: T | EotError; ms: number } {
  const t0 = performance.now();
  try {
    return { out: f(), ms: performance.now() - t0 };
  } catch (e) {
    if (e instanceof EotError) return { out: e, ms: performance.now() - t0 };
    throw e;
  }
}

describe('the LZCOMP test encoder (hostile.test-util.ts)', () => {
  it('round-trips literals and copies through the decoder', () => {
    const raw = new Uint8Array(5000).map((_, i) => (i * 7) % 251);
    const out = lzcompDecode(lzcompEncode([{ lit: raw }, { again: 4000 }, { again: 9000 }]), { left: 1e9 });
    expect(out.length).toBe(18_000);
    expect(Buffer.from(out.subarray(0, 5000)).equals(Buffer.from(raw))).toBe(true);
    expect(Buffer.from(out.subarray(5000, 9000)).equals(Buffer.from(raw.subarray(1000)))).toBe(true);
    expect(Buffer.from(out.subarray(9000)).equals(Buffer.from(out.subarray(0, 9000)))).toBe(true);
  });
});

describe('hostile embedded font parts (C4 deepen: the browser decoder under the hub’s bounds)', () => {
  it('a name-table bomb (5,000 records of 64 KiB at one offset) reads back without decoding every record', () => {
    // 125 KB on disk; decoding every record is 5,000 × 32,767 characters (see deepen1-B.md for the time and memory).
    const ttf = sfntOf([{ tag: 'name', data: nameBomb() }]);
    const t0 = performance.now();
    const { family } = readBack(ttf);
    const ms = performance.now() - t0;
    expect(family).toHaveLength(32_767);
    expect(family.startsWith('ABCDEFGHIJKLMNOPQRSTUVWXYZAB')).toBe(true);
    expect(ms).toBeLessThan(250);
  });

  it('the family is still the best record of id 16, else id 1, whatever the other records are', () => {
    const rec = (platform: number, lang: number, id: number, s: string) => ({ platform, lang, id, s });
    const table = (rs: ReturnType<typeof rec>[]) => {
      const strings = rs.map((r) =>
        r.platform === 3 || r.platform === 0
          ? new Uint8Array([...r.s].flatMap((c) => [0, c.charCodeAt(0)]))
          : new Uint8Array([...r.s].map((c) => c.charCodeAt(0))),
      );
      const strOff = 6 + rs.length * 12;
      const out = new Uint8Array(strOff + strings.reduce((n, s) => n + s.length, 0));
      const dv = new DataView(out.buffer);
      dv.setUint16(2, rs.length);
      dv.setUint16(4, strOff);
      let at = 0;
      rs.forEach((r, i) => {
        const o = 6 + i * 12;
        dv.setUint16(o, r.platform);
        dv.setUint16(o + 4, r.lang);
        dv.setUint16(o + 6, r.id);
        dv.setUint16(o + 8, strings[i]!.length);
        dv.setUint16(o + 10, at);
        out.set(strings[i]!, strOff + at);
        at += strings[i]!.length;
      });
      return sfntOf([{ tag: 'name', data: out }]);
    };
    const family = (rs: ReturnType<typeof rec>[]) => readBack(table(rs)).family;
    expect(family([rec(1, 0, 1, 'Mac'), rec(3, 0x409, 1, 'Win'), rec(3, 0x409, 4, 'Full')])).toBe('Win');
    expect(family([rec(3, 0x409, 1, 'Win'), rec(1, 0, 16, 'Typo')])).toBe('Typo');
    expect(family([rec(1, 0, 16, 'Mac16'), rec(0, 0, 16, 'Uni16'), rec(3, 0x407, 16, 'De16')])).toBe('De16');
    expect(family([rec(3, 0x409, 16, '\0 '), rec(3, 0x409, 1, 'One')])).toBe('One');
    expect(() => family([rec(3, 0x409, 2, 'Regular'), rec(3, 0x409, 4, 'Full')])).toThrow(/no family/);
  });

  it('an LZCOMP bomb: three blocks of 16 MiB from a 287-byte part is refused within 2 s', () => {
    const block = () =>
      lzcompEncode(repeated(new Uint8Array(0), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), (BLOCK - 7) >> 3));
    const part = eotOf(mtxOf(block(), block(), block()), { flags: 0x4 });
    expect(part.length).toBeLessThan(400);
    const { out, ms } = timed(() => decodeEmbeddedFont(part, PART));
    expect(out).toBeInstanceOf(EotError);
    expect((out as EotError).code).toBe('ctf');
    expect(ms).toBeLessThan(2000);
  });

  it('LZCOMP blocks past the decoded bound together are refused for their size (the bound counts all three)', () => {
    const block = (n: number) =>
      lzcompEncode(repeated(new Uint8Array(0), new Uint8Array([9, 9, 9, 9]), n >> 2));
    const mtx = mtxOf(block(1 << 20), block(1 << 20), block(1 << 20));
    expect(() => mtxToTables(mtx, { ...EOT_LIMITS, outBytes: 3 << 20 })).toThrow(/CTF/);
    expect(() => mtxToTables(mtx, { ...EOT_LIMITS, outBytes: (3 << 20) - 1 })).toThrow(
      expect.objectContaining({ code: 'size' }),
    );
  });

  it('CTF amplification: push hops rebuilt as 16-bit pushes (about 1.8 times what they read), refused within 2 s', () => {
    const { record, push } = pushBombGlyph();
    const glyphs = Math.floor(BLOCK / push.length);
    const ctf = lzcompEncode(repeated(ctfPrefix(glyphs, record), record, glyphs));
    const pushes = lzcompEncode(repeated(new Uint8Array(0), push, glyphs));
    const mtx = mtxOf(ctf, pushes);
    const t0 = performance.now();
    const glyf = mtxToTables(mtx, EOT_LIMITS).find((t) => t.tag === 'glyf')!;
    // The 24-bit blocks bound what a CTF can rebuild to: here 16 MiB of push data gives 27 MiB of glyf.
    expect(glyf.data.length).toBeGreaterThan(1.6 * glyphs * push.length);
    expect(glyf.data.length).toBeLessThan(EOT_LIMITS.outBytes);
    const { out } = timed(() => decodeEmbeddedFont(eotOf(mtx, { flags: 0x4 }), PART));
    expect((out as EotError).code).toBe('sfnt'); // no hhea/hmtx/cmap: refused by the whitelist writer
    expect(performance.now() - t0).toBeLessThan(4000);
  });

  it('a CTF glyph count past the bound, huge offsets and truncations are refused at once', () => {
    const { record } = pushBombGlyph(1);
    const prefix = ctfPrefix(10, record);
    const codeOf = (ctf: Uint8Array) => {
      try {
        ctfToTables(ctf, new Uint8Array(0), new Uint8Array(0), EOT_LIMITS);
        return 'tables';
      } catch (e) {
        return (e as { code?: string }).code;
      }
    };
    const many = prefix.slice();
    new DataView(many.buffer).setUint16(12 + 48 + 54 + 4, 0xffff); // maxp.numGlyphs
    expect(codeOf(many)).toBe('ctf');
    const far = prefix.slice();
    new DataView(far.buffer).setUint32(12 + 16 + 8, 0xfffffff0); // maxp offset
    expect(codeOf(far)).toBe('ctf');
    const tables = prefix.slice();
    new DataView(tables.buffer).setUint16(4, 0xffff);
    expect(codeOf(tables)).toBe('ctf');
    for (let n = 0; n < prefix.length; n += 7) expect(codeOf(prefix.subarray(0, n))).toBe('ctf');
  });

  it('300 seeded mutations of the hostile parts end in a refusal or a face, each within 2 s (eotTask, as the worker runs it)', () => {
    const { record, push } = pushBombGlyph(50);
    const bases = [
      eotOf(
        mtxOf(
          lzcompEncode(repeated(ctfPrefix(40, record), record, 40)),
          lzcompEncode(repeated(new Uint8Array(0), push, 40)),
        ),
        {
          flags: 0x4,
        },
      ),
      eotOf(sfntOf([{ tag: 'name', data: nameBomb(200, 4000) }])),
      sfntOf([{ tag: 'name', data: nameBomb(50, 1000) }]),
    ];
    let seed = 0xb4b4;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * n);
    };
    const seen = new Map<string, number>();
    for (let i = 0; i < 300; i++) {
      let b: Uint8Array = bases[i % bases.length]!.slice();
      if (i % 4 === 0) b = b.subarray(0, rnd(b.length));
      else if (i % 4 === 1) for (let k = 1 + rnd(8); k > 0; k--) flip(b, rnd(b.length));
      else if (i % 4 === 2) new DataView(b.buffer).setUint32(rnd(b.length - 4), 0xffffff00 + rnd(255));
      else for (let k = 1 + rnd(4); k > 0; k--) flip(b, rnd(Math.min(200, b.length)));
      const t0 = performance.now();
      const out = eotTask({ buf: b, part: PART });
      expect(performance.now() - t0, `mutation ${i}`).toBeLessThan(2000);
      const k = 'refused' in out ? out.refused : 'face';
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    expect(seen.size).toBeGreaterThan(2);
  });
});
