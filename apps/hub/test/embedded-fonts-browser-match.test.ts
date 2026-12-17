/**
 * C4 (track B), the match the release's gate names: the faces the browser decodes (`@ordo/importers` `pptx-embedded.ts`
 * `browserEmbeddedFaces` over `BoundedZip`, with the shared decoder) are the faces the hub decodes at import
 * (`stageEmbeddedFonts` on the real CPU pool): the same keys (`embeddedFaceKey`: family, weight, style, sha256, fsType,
 * subset), the same TrueType bytes as the hub stores, and the same reason for every face not used. On the e2e font
 * deck, a synthetic deck carrying every test variant, and the 10 golden embeddedFont decks.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { embeddedFaceKey } from '@ordo/importers/fonts/keys.ts';
import { EMBEDDED_FONT_LIMITS } from '@ordo/importers/fonts/limits.ts';
import { eotTask } from '@ordo/importers/fonts/eot.ts';
import { browserEmbeddedFaces } from '@ordo/importers/pptx-embedded.ts';
import { BoundedZip, zipSource } from '@ordo/importers/zip-bounded.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { embeddedFontDeck, embeddedTableDeck } from '../../../e2e/pptxdecks.ts';
import { embeddedFontsConfig } from '../src/config.ts';
import { EOT_LIMITS } from '../src/fonts/eot.ts';
import { cpuPool } from '../src/pool.ts';
import { stageEmbeddedFonts } from '../src/pptx/embeddedFonts.ts';
import { PPTX_LIMITS } from '../src/pptx/shared.ts';
import { embeddedFontsDeck } from './embeddedDecks.ts';
import { GOLDEN_FONT_DECKS } from './eotCharacter.ts';
import { eotVariants, MONO, ODTTF_GUID } from './eotVariants.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { zipDeck } from './pptx-helpers.ts';

/** What the hub's import makes of a deck's faces: keys, stored bytes by hash, reasons by "typeface (slot)". */
async function hubSide(hub: TestHub, deck: string) {
  const lines: string[] = [];
  const staged = await stageEmbeddedFonts({
    deck,
    scratch: tempDir(),
    presentationId: `p-${Math.random().toString(36).slice(2)}`,
    lib: hub.lib,
    store: hub.store,
    pool: cpuPool(),
    signal: new AbortController().signal,
    log: (_l, line) => lines.push(line),
  });
  const keys = staged.faces.map((f) =>
    embeddedFaceKey({ ...f, hash: f.file.hash, fsType: f.embed!.fsType, subset: f.embed!.subset }),
  );
  const bytes = new Map(staged.faces.map((f) => [f.file.hash, readFileSync(hub.store.abs(f.file.path))]));
  const reasons = lines
    .map((l) => /^embedded face (.*) \((\w+)\) not used: (.*)$/.exec(l))
    .filter((m) => m !== null)
    .map((m) => `${m[1]} (${m[2]}): ${m[3]}`);
  await staged.discard();
  return { keys: keys.sort(), bytes, reasons: reasons.sort() };
}

/** What the browser's step makes of it, from the zip's bytes. */
async function browserSide(file: string) {
  const zip = await BoundedZip.open(zipSource(new Uint8Array(readFileSync(file))));
  const parts = new Map<string, Uint8Array>();
  for (const e of zip.entries.values())
    parts.set(
      e.path,
      /\.(xml|rels)$/i.test(e.path) ? await zip.read(e.path, 64 * 1024 * 1024) : new Uint8Array(0),
    );
  const r = await browserEmbeddedFaces(zip, parts, async (buf, part) => eotTask({ buf, part }), {
    keepTtf: () => true,
  });
  return {
    keys: r.faces.map(embeddedFaceKey).sort(),
    faces: r.faces,
    reasons: r.refused.map((x) => `${x.typeface} (${x.slot}): ${x.code}`).sort(),
  };
}

async function match(hub: TestHub, file: string) {
  const h = await hubSide(hub, file);
  const b = await browserSide(file);
  expect(b.keys, file).toEqual(h.keys);
  expect(b.reasons, file).toEqual(h.reasons);
  for (const f of b.faces)
    expect(Buffer.compare(Buffer.from(f.ttf!), h.bytes.get(f.hash)!), f.family).toBe(0);
  return { faces: b.keys.length, refused: b.reasons.length };
}

describe.skipIf(!existsSync(MONO))('the browser decodes the faces the hub decodes (C4 match)', () => {
  let hub: TestHub;
  const dir = tempDir();
  beforeAll(async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
  });
  afterAll(async () => {
    await hub?.cleanup();
  });

  it('the shared bounds are the hub’s', () => {
    expect(EMBEDDED_FONT_LIMITS.parts).toBe(PPTX_LIMITS.fonts);
    expect(EMBEDDED_FONT_LIMITS.spillBytes).toBe(
      Math.min(PPTX_LIMITS.spillBytes, PPTX_LIMITS.fonts * EOT_LIMITS.inBytes),
    );
  });

  it('the e2e embedded font deck (B3)', async () => {
    expect(await match(hub, embeddedFontDeck(join(dir, 'e2e')))).toEqual({ faces: 1, refused: 0 });
  });

  it('the e2e embedded table deck (C4)', async () => {
    expect(await match(hub, embeddedTableDeck(join(dir, 'e2e-table')))).toEqual({ faces: 1, refused: 0 });
  });

  it('a deck carrying every test variant, one typeface each (refusals included)', async () => {
    const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;
    const faces = eotVariants().map((v, i) => ({
      typeface: `Variant ${i}`,
      slot: SLOTS[i % 4]!,
      part: v.name === 'odttf guid' ? `ppt/fonts/${ODTTF_GUID}.odttf` : `ppt/fonts/variant${i}.fntdata`,
      bytes: v.buf,
    }));
    const file = await zipDeck(embeddedFontsDeck(faces, { table: 'Variant 0' }), dir, 'variants.pptx');
    expect(await match(hub, file)).toEqual({ faces: 9, refused: 4 });
  });

  it.skipIf(!GOLDEN_FONT_DECKS.length || !GOLDEN_FONT_DECKS.every((p) => existsSync(p)))(
    'the 10 golden embeddedFont decks',
    async () => {
      expect(GOLDEN_FONT_DECKS).toHaveLength(10);
      let faces = 0;
      for (const p of GOLDEN_FONT_DECKS) faces += (await match(hub, p)).faces;
      expect(faces).toBeGreaterThanOrEqual(40);
    },
    600_000,
  );
});
