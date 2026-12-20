import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '@ordo/importers/zip.ts';
import { describe, expect, it } from 'vitest';
import { decodeEmbeddedFont, EotError } from '../src/fonts/eot.ts';
import { metricTables, readFontFace } from '../src/fonts/sfnt.ts';

const ROOT = join(import.meta.dirname, '../../..');
type Deck = { rel_path: string; features?: string[] };
const manifest = existsSync(join(ROOT, 'reference/golden-pptx/manifest.json'))
  ? (JSON.parse(readFileSync(join(ROOT, 'reference/golden-pptx/manifest.json'), 'utf8')) as Deck[])
  : [];
const decks = manifest
  .filter((d) => d.features?.includes('embeddedFont'))
  .map((d) => join(ROOT, 'reference/golden-pptx', d.rel_path));
const have = decks.length > 0 && decks.every((p) => existsSync(p));

describe('census: every embedded font part of the golden embeddedFont decks (B3 fonts deepen)', () => {
  it.skipIf(!have)(
    'the manifest lists 10 such decks and every ppt/fonts part of each decodes to a face that reads back',
    async () => {
      expect(decks.length).toBe(10);
      const failed: string[] = [];
      let parts = 0;
      let mtx = 0;
      const seen = new Set<string>();
      for (const p of decks) {
        const z = await readZip(new Uint8Array(readFileSync(p)));
        let inDeck = 0;
        for (const [name, b] of z) {
          if (!name.startsWith('ppt/fonts/')) continue;
          inDeck++;
          parts++;
          const id = `${p.split('/').pop()}:${name}`;
          // Identical parts shared by several decks are decoded once (the 21 MB face appears in six).
          const sig = createHash('sha256').update(b).digest('hex');
          if (seen.has(sig)) continue;
          seen.add(sig);
          try {
            const d = decodeEmbeddedFont(b, name);
            if (d.mtx) mtx++;
            if (process.env.ORDO_EOT_CENSUS_LOG)
              console.log(`${id}\t${b.length}\t${d.ttf.length}\tmtx=${d.mtx}`);
            expect(readFontFace(d.ttf).family, id).toBeTruthy();
            const m = metricTables(d.ttf);
            expect(m.has('cmap') && m.has('hmtx'), id).toBe(true);
          } catch (e) {
            failed.push(`${id}: ${e instanceof EotError ? e.code : String(e)}`);
          }
        }
        expect(inDeck, p).toBeGreaterThan(0);
      }
      expect(failed).toEqual([]);
      expect(parts).toBe(49);
      // Distinct parts (the 21 MB face is shared by six decks) and how many of them are MicroType Express.
      expect(seen.size).toBe(16);
      expect(mtx).toBe(10);
    },
    300_000,
  );
});
