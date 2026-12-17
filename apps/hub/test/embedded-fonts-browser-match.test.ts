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
import {
  ctfPrefix,
  eotOf,
  lzcompEncode,
  mtxOf,
  nameBomb,
  pushBombGlyph,
  repeated,
  withNameTable,
} from '@ordo/importers/fonts/hostile.test-util.ts';
import { withFsType, writeEot } from './eotFixture.ts';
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

  it('restricted embedding (C4 deepen): every fsType usage combination, in the face and in the EOT header only', async () => {
    const mono = new Uint8Array(readFileSync(MONO));
    // The same face without its OS/2 table (renamed, so the whitelist drops it): only the EOT header says fsType.
    const noOs2 = mono.slice();
    const dv = new DataView(noOs2.buffer);
    for (let i = 0; i < dv.getUint16(4); i++)
      if (dv.getUint32(12 + i * 16) === 0x4f532f32) dv.setUint32(12 + i * 16, 0x4f535f5f);
    const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;
    const types = [0, 1, 2, 3, 4, 6, 8, 0xa, 0xc, 0xe, 0x102, 0x202, 0x302, 0x106, 0x208, 0xffff, 0xfff3];
    const faces = [
      ...types.map((t) => ({ fsType: t, bytes: new Uint8Array(writeEot(withFsType(mono, t))) })),
      // Header says restricted but the face's OS/2 says installable: the face's own value is used.
      { fsType: 0, bytes: new Uint8Array(writeEot(withFsType(mono, 0), { fsType: 0x0002 })) },
      ...[0, 2, 8, 0x0302].map((t) => ({ fsType: t, bytes: new Uint8Array(writeEot(noOs2, { fsType: t })) })),
    ].map((f, i) => ({
      typeface: `Fs ${i}`,
      slot: SLOTS[i % 4]!,
      part: `ppt/fonts/fs${i}.fntdata`,
      bytes: f.bytes,
    }));
    const file = await zipDeck(embeddedFontsDeck(faces, { table: 'Fs 0' }), dir, 'fstype.pptx');
    const r = await match(hub, file);
    const restricted = (t: number) => (t & 0x0002) !== 0 && (t & 0x000c) === 0;
    // In the face: 2, 3, 0x102, 0x202, 0x302, 0xfff3 refused (Fs 2, 3, 10, 11, 12, 16); header only: 2 and 0x302
    // (Fs 19, 21); a header saying restricted over a face saying installable is not (Fs 17).
    expect(types.filter(restricted)).toEqual([2, 3, 0x102, 0x202, 0x302, 0xfff3]);
    expect(r).toEqual({ faces: faces.length - 6 - 2, refused: 8 });
    const b = await browserSide(file);
    const refused = b.reasons.filter((x) => x.endsWith(': restricted')).map((x) => x.replace(/ \(.*$/, ''));
    expect(refused.sort()).toEqual(
      ['Fs 2', 'Fs 3', 'Fs 10', 'Fs 11', 'Fs 12', 'Fs 16', 'Fs 19', 'Fs 21'].sort(),
    );
    expect(b.faces.find((f) => f.family === 'Fs 18')!.fsType).toBe(0);
    expect(b.faces.find((f) => f.family === 'Fs 17')!.fsType).toBe(0);
    expect(b.faces.find((f) => f.family === 'Fs 20')!.fsType).toBe(8);
  });

  it('hostile parts and 48 mutations in one deck (C4 deepen): the same faces and the same reasons', async () => {
    const mono = new Uint8Array(readFileSync(MONO));
    const { record, push } = pushBombGlyph(300);
    const bomb = (unit: number[], n: number) =>
      lzcompEncode(repeated(new Uint8Array(0), new Uint8Array(unit), Math.floor(n / unit.length)));
    const hostile = [
      eotOf(mtxOf(bomb([1, 2, 3, 4], 2 ** 24 - 16), bomb([5, 6], 2 ** 24 - 16)), { flags: 0x4 }),
      eotOf(
        mtxOf(
          lzcompEncode(repeated(ctfPrefix(200, record), record, 200)),
          lzcompEncode(repeated(new Uint8Array(0), push, 200)),
        ),
        { flags: 0x4 },
      ),
      eotOf(withNameTable(mono, nameBomb())),
      new Uint8Array(writeEot(mono)),
    ];
    let seed = 0xfa11;
    const rnd = (k: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * k);
    };
    const parts: Uint8Array[] = [...hostile];
    for (let i = 0; i < 48; i++) {
      let b = hostile[i % hostile.length]!.slice();
      if (i % 3 === 0) b = b.slice(0, rnd(b.length));
      else if (i % 3 === 1) for (let k = 1 + rnd(8); k > 0; k--) b[rnd(Math.min(400, b.length))] = rnd(256);
      else new DataView(b.buffer).setUint32(rnd(b.length - 4), 0xffffff00 + rnd(255));
      parts.push(b);
    }
    const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;
    const faces = parts.map((bytes, i) => ({
      typeface: `Hostile ${i >> 2}`,
      slot: SLOTS[i % 4]!,
      part: `ppt/fonts/h${i}.fntdata`,
      bytes,
    }));
    const file = await zipDeck(embeddedFontsDeck(faces, { table: 'Hostile 0' }), dir, 'hostile.pptx');
    const r = await match(hub, file);
    expect(r.faces + r.refused).toBe(faces.length);
    expect(r.faces).toBeGreaterThan(2);
    expect(r.refused).toBeGreaterThan(20);
  }, 120_000);

  it('hostile relationships (C4 deepen): normalised, absolute, outside ppt/fonts, case, shared, external, missing', async () => {
    const mono = new Uint8Array(writeEot(new Uint8Array(readFileSync(MONO))));
    const faces = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((x, i) => ({
      typeface: `Rel ${x}`,
      slot: 'regular' as const,
      part: `ppt/fonts/${x}.fntdata`,
      bytes: withFsType(mono, i), // a distinct face each
    }));
    const deck = embeddedFontsDeck(faces, { table: 'Rel a' });
    // A face stored outside ppt/fonts, and one whose part name differs in case from its relationship.
    deck.set('ppt/media/outside.fntdata', mono);
    deck.set('ppt/fonts/Mixed.fntdata', mono);
    deck.delete('ppt/fonts/f.fntdata');
    deck.delete('ppt/fonts/g.fntdata');
    const enc = new TextEncoder();
    const rels = new TextDecoder().decode(deck.get('ppt/_rels/presentation.xml.rels'));
    deck.set(
      'ppt/_rels/presentation.xml.rels',
      enc.encode(
        rels
          .replace('Target="fonts/b.fntdata"', 'Target="fonts/../fonts/b.fntdata"')
          .replace('Target="fonts/c.fntdata"', 'Target="/ppt/fonts/c.fntdata"')
          .replace('Target="fonts/d.fntdata"', 'Target="media/outside.fntdata"')
          .replace('Target="fonts/e.fntdata"', 'Target="fonts/mixed.fntdata"')
          .replace('Target="fonts/f.fntdata"', 'Target="fonts/a.fntdata"')
          .replace(
            'Target="fonts/g.fntdata"',
            'Target="https://example.invalid/g.fntdata" TargetMode="External"',
          )
          .replace('Target="fonts/h.fntdata"', 'Target="fonts/missing.fntdata"'),
      ),
    );
    const file = await zipDeck(deck, dir, 'rels.pptx');
    const r = await match(hub, file);
    // a, b (normalised), c (absolute) and e (its part named in another case: part names compare without case, on
    // both sides) are used; d (outside ppt/fonts), f (a's part again), g (external) and h (missing) are not refs.
    expect(r).toEqual({ faces: 4, refused: 0 });
    expect((await browserSide(file)).faces.map((f) => f.family).sort()).toEqual([
      'Rel a',
      'Rel b',
      'Rel c',
      'Rel e',
    ]);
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
