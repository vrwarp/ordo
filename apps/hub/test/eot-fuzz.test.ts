import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '@ordo/importers/zip.ts';
import { describe, expect, it } from 'vitest';
import { decodeEmbeddedFont, EotError } from '../src/fonts/eot.ts';
import { metricTables, readFontFace } from '../src/fonts/sfnt.ts';
import { writeEot } from './eotFixture.ts';

const ROOT = join(import.meta.dirname, '../../..');
const ELCA = join(
  ROOT,
  'reference/golden-pptx/church-announcements-ministry/elca_2018_gathering_template.pptx',
);
const SPANISH = join(ROOT, 'reference/golden-pptx/church-worship-lyrics/spanish_sunday_worship_agosto.pptx');
const DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const have = existsSync(ELCA) && existsSync(SPANISH);

async function part(deck: string, name: string): Promise<Uint8Array> {
  const z = await readZip(new Uint8Array(readFileSync(deck)));
  const b = z.get(name);
  if (!b) throw new Error(`${name} missing`);
  return b;
}

/** Where the FontData of an EOT part starts (the parts PowerPoint writes end with it). */
function dataStart(eot: Uint8Array): number {
  const dv = new DataView(eot.buffer, eot.byteOffset, eot.byteLength);
  return dv.getUint32(0, true) - dv.getUint32(4, true);
}

describe('decoder fuzz: 500 seeded mutations over MTX, CTF and plain EOT parts (B3 fonts deepen)', () => {
  it.skipIf(!have)(
    'every mutation ends in EotError or a face that reads back, each within 2 s and all within 90 s',
    async () => {
      const bases = [
        await part(ELCA, 'ppt/fonts/font1.fntdata'), // MTX, small
        await part(ELCA, 'ppt/fonts/font3.fntdata'), // MTX, ~400 KB packed
        await part(SPANISH, 'ppt/fonts/font14.fntdata'), // MTX
        await part(SPANISH, 'ppt/fonts/font7.fntdata'), // uncompressed EOT
        // A plain Uint8Array copy: Buffer#slice is a view, and the mutations below must not reach the base.
        new Uint8Array(writeEot(new Uint8Array(readFileSync(DEJAVU)), { flags: 0x10000000 })), // XOR
      ];
      let seed = 0xf0e7;
      const rnd = (n: number) => {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        return Math.floor((seed / 0x80000000) * n);
      };
      const outcomes = new Map<string, number>();
      const started = performance.now();
      let slowest = 0;
      for (let i = 0; i < 500; i++) {
        const base = bases[i % bases.length]!;
        const from = dataStart(base);
        let b = base.slice();
        const flip = (at: number) => {
          b[at] = b[at]! ^ (1 + rnd(255));
        };
        expect(from > 0 && from < b.length - 8).toBe(true);
        switch (Math.floor(i / bases.length) % 6) {
          case 0: // truncate anywhere
            b = b.subarray(0, rnd(b.length));
            break;
          case 1: // flip bytes in the EOT header
            for (let k = 1 + rnd(6); k > 0; k--) flip(rnd(from));
            break;
          case 2: // flip bytes in the first 64 bytes of the font data (MTX/CTF headers, offsets, counts)
            for (let k = 1 + rnd(4); k > 0; k--) flip(from + rnd(Math.min(64, b.length - from)));
            break;
          case 3: // flip bytes anywhere in the font data (LZCOMP stream, CTF glyph streams)
            for (let k = 1 + rnd(16); k > 0; k--) flip(from + rnd(b.length - from));
            break;
          case 4: {
            // write a huge 32-bit count somewhere in the font data
            const at = from + rnd(b.length - from - 4);
            new DataView(b.buffer, b.byteOffset).setUint32(at, 0xfffffff0 - rnd(1000));
            break;
          }
          default: {
            // repeat a slice of the font data inside itself (longer, self-similar input)
            const a = from + rnd(b.length - from);
            const len = rnd(Math.min(4096, b.length - a));
            const grown = new Uint8Array(b.length + len);
            grown.set(b.subarray(0, a + len));
            grown.set(b.subarray(a), a + len);
            b = grown;
          }
        }
        const t0 = performance.now();
        let outcome: string;
        try {
          const d = decodeEmbeddedFont(b, 'ppt/fonts/font1.fntdata');
          readFontFace(d.ttf);
          metricTables(d.ttf);
          outcome = 'face';
        } catch (e) {
          if (!(e instanceof EotError)) throw new Error(`mutation ${i}: ${String(e)}`);
          outcome = e.code;
        }
        const ms = performance.now() - t0;
        slowest = Math.max(slowest, ms);
        expect(ms, `mutation ${i}`).toBeLessThan(2000);
        outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
      }
      expect(performance.now() - started).toBeLessThan(90_000);
      // The mutations reach past the header checks (into MTX/LZCOMP/CTF), and some are refused.
      expect(outcomes.get('mtx') ?? 0).toBeGreaterThan(0);
      expect(outcomes.get('header') ?? 0).toBeGreaterThan(0);
      if (process.env.ORDO_EOT_FUZZ_LOG) console.log(Object.fromEntries(outcomes), Math.round(slowest));
    },
    120_000,
  );
});
