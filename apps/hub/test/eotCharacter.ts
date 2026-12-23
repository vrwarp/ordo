/**
 * C4 (track B) characterisation helper: what the 0.14.0 hub decoder (`fonts/eot.ts`, 2dfdd8f) makes of every test
 * variant and of every distinct embedded font part of the golden embeddedFont decks, as sha256 of the TrueType it writes
 * (or the refusal code). `characterise` runs the checks for any decoder with the task's shape.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '@ordo/importers/zip.ts';
import { describe, expect, it } from 'vitest';
import type { eotTask } from '../src/fonts/eot.ts';
import { eotVariants, MONO } from './eotVariants.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const MONO_TTF = '235a6cc2872193b8e38a5f290c3bc1deb2e89693639280a1107a4bdf963407e9';
const SANS_TTF = '8a3d73ebc48014957e9a9bf3161d7944ac15103f86d0df342301b8a546a1098b';

/** Variant → [sha256 of the TTF, fsType, subset, from] or the refusal code (0.14.0, 2dfdd8f). */
const VARIANTS: Record<string, [string, number, boolean, string] | string> = {
  'plain sfnt': [MONO_TTF, 0, false, 'sfnt'],
  'eot v1': [MONO_TTF, 0, false, 'eot'],
  'eot v2.1': [MONO_TTF, 0, false, 'eot'],
  'eot v2.2': [SANS_TTF, 0, false, 'eot'],
  'eot xor': ['2df592a6d55802611eda49eb8671eeb6f254923e9e62cfd24a1af10c12456a38', 0, false, 'eot'],
  'eot subset': [SANS_TTF, 0, true, 'eot'],
  'odttf guid': [SANS_TTF, 0, false, 'odttf'],
  'restricted 0x0002': 'restricted',
  'editable 0x0006': ['5a66629e478927c27a009cc86a056ef7a6f5e25049741c8ac33381b8ea8a0c35', 6, false, 'eot'],
  corrupt: ['a7d298b2c2a206e7a3202ee8a231d98101391e5f2a9ca04ac5cf4f5156aa7863', 0, false, 'eot'],
  'no name table': 'sfnt',
  'not a font': 'header',
  'truncated eot': 'header',
};

/** Golden embedded font parts: sha256 prefix of the part → of the TTF the 0.14.0 decoder writes. */
const GOLDEN: Record<string, string> = {
  '0ecc7ffe01b6c661': '23488c768a6cbbcd',
  '85b72b3ba0ef854b': '5947038b4b67ba65',
  '832a8251543b18f7': '0faad4a9dc34b96e',
  '850a1fa93fb17484': 'a19814d7aaf1f454',
  '70cdabe054124ff8': '5b4faf34317c51c5',
  fefda5fdbde5aa37: 'f058b025a0546d72',
  ee50f95cd10e5e83: '476fd33e5a8f0842',
  '27355f43fc773467': '6be2e5a50f31d99d',
  f5c31003ddad60dc: '10f8b91ee5ca8e15',
  d6a2afc1659a8ce8: '5f39dce7ca11f742',
  '3c0887ba380d82b6': '88a5d42bea54fb84',
  '960c6b32df71636f': '328cc63e56061843',
  '0cf6e49ef0dbea1e': 'bb9129cb8f764da2',
  '176c648a69a3bfa1': '67d272ee537abe55',
  '7e3328a96caac18d': 'e0e7a49df07a4c97',
  f0cad922721338a4: '3c6994bd3d72f90f',
};

const ROOT = join(import.meta.dirname, '../../..');
type Deck = { rel_path: string; features?: string[] };
const manifest = existsSync(join(ROOT, 'reference/golden-pptx/manifest.json'))
  ? (JSON.parse(readFileSync(join(ROOT, 'reference/golden-pptx/manifest.json'), 'utf8')) as Deck[])
  : [];
export const GOLDEN_FONT_DECKS = manifest
  .filter((d) => d.features?.includes('embeddedFont') && !d.rel_path.startsWith('church-sermons/'))
  .map((d) => join(ROOT, 'reference/golden-pptx', d.rel_path));
const haveGolden = GOLDEN_FONT_DECKS.length > 0 && GOLDEN_FONT_DECKS.every((p) => existsSync(p));

export type Decoder = typeof eotTask;

/** The checks, for any decoder with the hub task's shape (the shared one runs them too). */
export function characterise(name: string, decode: () => Decoder) {
  describe(`${name}: the 0.14.0 decoder's output, pinned (C4 characterisation)`, () => {
    it.skipIf(!existsSync(MONO))('every test variant decodes to the recorded bytes or refusal', () => {
      const got: Record<string, unknown> = {};
      for (const v of eotVariants()) {
        const o = decode()({ buf: v.buf, part: v.part });
        got[v.name] = 'refused' in o ? o.refused : [sha(o.ttf), o.fsType, o.subset, o.from];
      }
      expect(got).toEqual(VARIANTS);
    });

    it.skipIf(!haveGolden)(
      'every distinct golden embedded font part decodes to the recorded bytes',
      async () => {
        const got: Record<string, string> = {};
        for (const p of GOLDEN_FONT_DECKS)
          for (const [part, b] of await readZip(new Uint8Array(readFileSync(p)))) {
            if (!part.startsWith('ppt/fonts/')) continue;
            const k = sha(b).slice(0, 16);
            if (k in got) continue;
            const o = decode()({ buf: b, part });
            got[k] = 'refused' in o ? o.refused : sha(o.ttf).slice(0, 16);
          }
        expect(got).toEqual(GOLDEN);
      },
      300_000,
    );
  });
}
