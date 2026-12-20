import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '@ordo/importers/zip.ts';
import { describe, expect, it } from 'vitest';
import { decodeEmbeddedFont, EOT_LIMITS, EotError, isRestricted } from '../src/fonts/eot.ts';
import { MtxError, mtxToTables } from '../src/fonts/mtx.ts';
import { metricTables, readFontFace } from '../src/fonts/sfnt.ts';
import { readSfntTables, writeSfnt } from '../src/fonts/sfntWrite.ts';
import { withFsType, writeEot, writeOdttf } from './eotFixture.ts';

const DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
const ttf = () => new Uint8Array(readFileSync(DEJAVU));
const GOLDEN = [
  'reference/golden-pptx/church-worship-lyrics/spanish_worship_style_template.pptx',
  'reference/golden-pptx/church-announcements-ministry/elca_2018_gathering_template.pptx',
].map((p) => join(import.meta.dirname, '../../..', p));
const haveGolden = GOLDEN.every((p) => existsSync(p));

async function goldenParts(): Promise<[string, Uint8Array][]> {
  const out: [string, Uint8Array][] = [];
  for (const p of GOLDEN) {
    const z = await readZip(new Uint8Array(readFileSync(p)));
    for (const [name, b] of z)
      if (name.startsWith('ppt/fonts/')) out.push([`${p.split('/').pop()}:${name}`, b]);
  }
  return out;
}

/** The FontData of an EOT part (the parts PowerPoint writes end with it). */
function fontData(eot: Uint8Array): Uint8Array {
  const dv = new DataView(eot.buffer, eot.byteOffset, eot.byteLength);
  const size = dv.getUint32(0, true);
  return eot.subarray(size - dv.getUint32(4, true), size);
}

const rethrowUnlessEot = (e: unknown) => {
  if (!(e instanceof EotError)) throw e;
};

describe('embedded font parts decode into a sanitised face (B3 embedded fonts)', () => {
  it('rebuilds a plain TrueType file to the same tables (sanitise round trip)', () => {
    const src = ttf();
    const once = writeSfnt(readSfntTables(src, 64), 64);
    const twice = writeSfnt(readSfntTables(once, 64), 64);
    expect(Buffer.from(twice).equals(Buffer.from(once))).toBe(true);
    expect(readFontFace(once).family).toBe('DejaVu Sans');
    expect(metricTables(once).has('hmtx')).toBe(true);
  });

  it('the file checksum is right: every 32-bit word of the file sums to 0xB1B0AFBA (deepen round 2: one pass)', () => {
    const whole = (b: Uint8Array) => {
      let sum = 0;
      for (let i = 0; i < b.length; i += 4)
        sum =
          (sum +
            (((b[i]! << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0)) >>>
          0;
      return sum;
    };
    for (const src of [ttf(), new Uint8Array(readFileSync(MONO))]) {
      const out = writeSfnt(readSfntTables(src, 64), 64);
      expect(out.length % 4).toBe(0);
      expect(whole(out)).toBe(0xb1b0afba);
    }
  });

  it('an uncompressed EOT (v1, v2.1, v2.2) gives the sanitised TrueType file', () => {
    const want = writeSfnt(readSfntTables(ttf(), 64), 64);
    for (const version of [0x00010000, 0x00020001, 0x00020002] as const) {
      const d = decodeEmbeddedFont(writeEot(ttf(), { version }), 'ppt/fonts/font1.fntdata');
      expect(d.from).toBe('eot');
      expect(d.mtx).toBe(false);
      expect(Buffer.from(d.ttf).equals(Buffer.from(want))).toBe(true);
    }
  });

  it('XOR-encrypted EOT data and the subset flag', () => {
    const d = decodeEmbeddedFont(writeEot(ttf(), { flags: 0x10000000 | 0x1 }), 'ppt/fonts/font1.fntdata');
    expect(readFontFace(d.ttf).family).toBe('DejaVu Sans');
    expect(d.subset).toBe(true);
  });

  it('an ODTTF part named by its GUID', () => {
    const guid = '{6C5ED8A0-1B2C-4D3E-8F90-A1B2C3D4E5F6}';
    const part = writeOdttf(readFileSync(MONO), guid);
    expect(() => decodeEmbeddedFont(part, 'word/fonts/font1.odttf')).toThrow(EotError);
    const d = decodeEmbeddedFont(part, `word/fonts/${guid}.odttf`);
    expect(d.from).toBe('odttf');
    expect(readFontFace(d.ttf).family).toBe('DejaVu Sans Mono');
  });

  it('a plain sfnt part passes through the sanitiser', () => {
    const d = decodeEmbeddedFont(ttf(), 'ppt/fonts/font1.fntdata');
    expect(d.from).toBe('sfnt');
    expect(readFontFace(d.ttf).family).toBe('DejaVu Sans');
  });

  it('drops tables outside the whitelist', () => {
    const src = readSfntTables(ttf(), 64);
    const out = readSfntTables(writeSfnt([...src, { tag: 'DSIG', data: new Uint8Array(8) }], 64), 64);
    expect(out.map((t) => t.tag)).not.toContain('DSIG');
    expect(out.map((t) => t.tag)).toEqual([...out.map((t) => t.tag)].sort());
  });

  it('refuses a restricted-licence face (fsType 0x0002), keeps preview-and-print and editable ones', () => {
    expect(isRestricted(0x0002)).toBe(true);
    expect(isRestricted(0x0004)).toBe(false);
    expect(isRestricted(0x0008)).toBe(false);
    expect(isRestricted(0)).toBe(false);
    const restricted = writeEot(withFsType(ttf(), 0x0002));
    expect(() => decodeEmbeddedFont(restricted, 'ppt/fonts/font1.fntdata')).toThrow(
      expect.objectContaining({ code: 'restricted' }),
    );
    expect(decodeEmbeddedFont(writeEot(withFsType(ttf(), 0x0004)), 'p').fsType).toBe(4);
  });

  it('refuses malformed headers with a reason code', () => {
    const good = writeEot(ttf());
    const code = (b: Uint8Array) => {
      try {
        decodeEmbeddedFont(b, 'ppt/fonts/font1.fntdata');
      } catch (e) {
        if (e instanceof EotError) return e.code;
        throw e;
      }
      return 'ok';
    };
    const badMagic = Buffer.from(good);
    badMagic.writeUInt16LE(0x1234, 34);
    expect(code(badMagic)).toBe('header');
    const badSize = Buffer.from(good);
    badSize.writeUInt32LE(good.length + 100, 0);
    expect(code(badSize)).toBe('header');
    const badData = Buffer.from(good);
    badData.writeUInt32LE(good.length * 2, 4);
    expect(code(badData)).toBe('header');
    const badName = Buffer.from(good);
    badName.writeUInt16LE(0xffff, 82);
    expect(code(badName)).toBe('header');
    const badVersion = Buffer.from(good);
    badVersion.writeUInt32LE(0x00030000, 8);
    expect(code(badVersion)).toBe('version');
    expect(code(new Uint8Array(EOT_LIMITS.inBytes + 1))).toBe('size');
    expect(code(new Uint8Array([1, 2, 3]))).toBe('header');
  });

  it('refuses MTX offsets out of order', () => {
    const mtx = new Uint8Array(32);
    mtx[0] = 3;
    mtx[6] = 20; // offset2 = 20
    mtx[9] = 12; // offset3 = 12 < offset2
    expect(() => mtxToTables(mtx, EOT_LIMITS)).toThrow(MtxError);
    mtx[0] = 2;
    expect(() => mtxToTables(mtx, EOT_LIMITS)).toThrow(/version/);
  });

  it.skipIf(!haveGolden)(
    'decodes every MTX and EOT part of two public decks to faces that read back',
    async () => {
      const parts = await goldenParts();
      expect(parts.length).toBe(17);
      let mtx = 0;
      for (const [name, b] of parts) {
        const d = decodeEmbeddedFont(b, name);
        if (d.mtx) mtx++;
        expect(readFontFace(d.ttf).family, name).toBeTruthy();
        const m = metricTables(d.ttf);
        expect(m.has('cmap') && m.has('hmtx'), name).toBe(true);
        // glyf faces: loca has numGlyphs + 1 entries and every glyph record lies inside glyf.
        const t = new Map(readSfntTables(d.ttf, 64).map((x) => [x.tag, x.data]));
        const glyf = t.get('glyf');
        // A rebuilt (MTX) glyf face: long loca with numGlyphs + 1 entries, the last one at glyf's end.
        if (!glyf || !d.mtx) continue;
        const maxp = t.get('maxp')!;
        const n = (maxp[4]! << 8) | maxp[5]!;
        expect(t.get('loca')!.length, name).toBe((n + 1) * 4);
        const loca = new DataView(t.get('loca')!.buffer, t.get('loca')!.byteOffset);
        expect(loca.getUint32(n * 4), name).toBe(glyf.length);
      }
      expect(mtx).toBe(13);
    },
  );

  it.skipIf(!haveGolden)(
    'an MTX face and the same face stored uncompressed in that deck have the same outlines',
    async () => {
      const parts = new Map(await goldenParts());
      const plain = decodeEmbeddedFont(
        parts.get('spanish_worship_style_template.pptx:ppt/fonts/font1.fntdata')!,
        'a',
      );
      const packed = decodeEmbeddedFont(
        parts.get('spanish_worship_style_template.pptx:ppt/fonts/font2.fntdata')!,
        'b',
      );
      expect(plain.mtx).toBe(false);
      expect(packed.mtx).toBe(true);
      const outlines = (f: Uint8Array) => {
        const t = new Map(readSfntTables(f, 64).map((x) => [x.tag, x.data]));
        const loca = new DataView(t.get('loca')!.buffer, t.get('loca')!.byteOffset);
        const glyf = t.get('glyf')!;
        const long = t.get('head')![51] === 1;
        const at = (i: number) => (long ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2);
        const out: string[] = [];
        const n = t.get('loca')!.length / (long ? 4 : 2) - 1;
        for (let i = 0; i < n; i++) {
          const a = at(i);
          const b = at(i + 1);
          // Contours and box of each non-empty glyph (the subset's empty glyphs are left out).
          if (b > a) out.push(Buffer.from(glyf.subarray(a, a + 10)).toString('hex'));
          else out.push('');
        }
        return out;
      };
      const a = outlines(plain.ttf);
      const b = outlines(packed.ttf);
      expect(a.length).toBe(b.length);
      let compared = 0;
      for (let i = 0; i < a.length; i++) {
        if (!a[i] || !b[i]) continue;
        expect(b[i], `glyph ${i}`).toBe(a[i]);
        compared++;
      }
      expect(compared).toBeGreaterThan(100);
    },
  );

  it.skipIf(!haveGolden)('an LZCOMP block past the decoded size bound is refused', async () => {
    const parts = new Map(await goldenParts());
    const data = fontData(parts.get('elca_2018_gathering_template.pptx:ppt/fonts/font2.fntdata')!);
    expect(() => mtxToTables(data, { ...EOT_LIMITS, outBytes: 100_000 })).toThrow(
      expect.objectContaining({ code: 'size' }),
    );
    expect(() => mtxToTables(data, { ...EOT_LIMITS, glyphs: 100 })).toThrow(MtxError);
  });

  it.skipIf(!haveGolden)(
    '500 seeded mutations of a real part end in EotError or a valid face, each quickly',
    async () => {
      const parts = new Map(await goldenParts());
      const base = parts.get('spanish_worship_style_template.pptx:ppt/fonts/font6.fntdata')!;
      let seed = 0x5eed;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x80000000;
      };
      let ok = 0;
      for (let i = 0; i < 500; i++) {
        let b = base.slice();
        const kind = i % 3;
        if (kind === 0) b = b.subarray(0, Math.floor(rnd() * b.length));
        else {
          const flips = 1 + Math.floor(rnd() * 8);
          // Flip bytes in the header region or the font data, alternately.
          for (let k = 0; k < flips; k++) {
            const at =
              kind === 1 ? Math.floor(rnd() * Math.min(200, b.length)) : Math.floor(rnd() * b.length);
            b[at] = b[at]! ^ (1 + Math.floor(rnd() * 255));
          }
        }
        const t0 = performance.now();
        try {
          const d = decodeEmbeddedFont(b, 'ppt/fonts/font6.fntdata');
          readFontFace(d.ttf);
          ok++;
        } catch (e) {
          rethrowUnlessEot(e);
        }
        expect(performance.now() - t0).toBeLessThan(2000);
      }
      expect(ok).toBeLessThan(500);
    },
    120_000,
  );
});

describe('the pool task eot', () => {
  it('returns the face, or the refusal with its reason code', async () => {
    const { eotTask } = await import('../src/fonts/eot.ts');
    const ok = eotTask({ buf: writeEot(ttf()), part: 'ppt/fonts/font1.fntdata' });
    expect('ttf' in ok).toBe(true);
    expect(eotTask({ buf: writeEot(withFsType(ttf(), 2)), part: 'p' })).toMatchObject({
      refused: 'restricted',
    });
    expect(eotTask({ buf: new Uint8Array(4), part: 'p' })).toMatchObject({ refused: 'header' });
  });
});
