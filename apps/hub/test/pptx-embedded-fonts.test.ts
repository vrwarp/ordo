/**
 * B3 embedded fonts at import: a deck's embedded faces decoded on the pool, stored and written as rows scoped to the
 * presentation, with ORDO_EMBEDDED_FONTS on; today's import (and its "not used" line) with it off. Decks are built
 * from parts with DejaVu Sans Mono wrapped as an uncompressed EOT under a typeface the library lacks.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { Font } from '@ordo/domain';
import { readEmbeddedFontRefs } from '@ordo/pptx-scene/deck.ts';
import { openPackage, type PartSource } from '@ordo/pptx-scene/opc.ts';
import { body, buildDeck, para, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { eotTask } from '../src/fonts/eot.ts';
import { type CpuPool, WorkerStartError } from '../src/pool.ts';
import { importEmbeddedFonts } from '../src/pptx/embeddedFonts.ts';
import type { PptxNativeResult } from '../src/pptx/shared.ts';
import { withFsType, writeEot } from './eotFixture.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';

const MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
const FAMILY = 'Ordo Embedded Test';
const enc = new TextEncoder();
const dec = new TextDecoder();
const FONT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';

/** One slide of text in `FAMILY`, the deck embedding `part` as that typeface's regular face. */
function embeddedDeck(part: Uint8Array): PartSource {
  const parts = buildDeck({
    slides: [
      {
        shapes: sp({
          id: 2,
          x: 914_400,
          y: 914_400,
          cx: 8 * 914_400,
          cy: 2 * 914_400,
          txBox: true,
          txBody: body(para(run('Embedded', 'sz="4000"', `<a:latin typeface="${FAMILY}"/>`))),
        }),
      },
    ],
  });
  const pres = dec.decode(parts.get('ppt/presentation.xml'));
  parts.set(
    'ppt/presentation.xml',
    enc.encode(
      pres.replace(
        /(<p:sldSz)/,
        `<p:embeddedFontLst><p:embeddedFont><p:font typeface="${FAMILY}"/><p:regular r:id="rId900"/></p:embeddedFont></p:embeddedFontLst>$1`,
      ),
    ),
  );
  const relsPart = 'ppt/_rels/presentation.xml.rels';
  parts.set(
    relsPart,
    enc.encode(
      dec
        .decode(parts.get(relsPart))
        .replace(
          '</Relationships>',
          `<Relationship Id="rId900" Type="${FONT_REL}" Target="fonts/font1.fntdata"/></Relationships>`,
        ),
    ),
  );
  const ct = '[Content_Types].xml';
  parts.set(
    ct,
    enc.encode(
      dec
        .decode(parts.get(ct))
        .replace('</Types>', '<Default Extension="fntdata" ContentType="application/x-fontdata"/></Types>'),
    ),
  );
  parts.set('ppt/fonts/font1.fntdata', part);
  return parts;
}

const mono = () => new Uint8Array(readFileSync(MONO));

describe.skipIf(!existsSync(MONO))('embedded fonts at import (B3)', () => {
  let on: TestHub;
  let off: TestHub;
  const dir = tempDir();
  beforeAll(async () => {
    on = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    off = await startHub({ embeddedFonts: embeddedFontsConfig('off') });
  });
  afterAll(async () => {
    await on?.cleanup();
    await off?.cleanup();
  });

  async function imp(hub: TestHub, parts: PartSource) {
    const file = await zipDeck(parts, dir, `${Math.random().toString(36).slice(2)}.pptx`);
    const hash = await storeDeck(hub, file);
    const job = await waitJob(hub, hub.imports.pptx.queueNative(hash, 'Embedded.pptx').id);
    if (job.state !== 'done') throw new Error(`import failed: ${job.error}\n${job.log.join('\n')}`);
    return { job, result: job.result as PptxNativeResult };
  }

  it('the deck parts name the face (refs read in the pool task)', () => {
    expect(readEmbeddedFontRefs(openPackage(embeddedDeck(writeEot(mono()))))).toEqual([
      { typeface: FAMILY, slot: 'regular', part: 'ppt/fonts/font1.fntdata' },
    ]);
  });

  it('on: one face scoped to the presentation, the family the deck names, and the log says so', async () => {
    const { job, result } = await imp(on, embeddedDeck(writeEot(mono())));
    const rows = on.lib.scopedFonts(result.presentationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ family: FAMILY, weight: 400, style: 'normal', source: 'upload' });
    expect(rows[0]!.embed).toEqual({ fsType: 0, subset: false });
    expect(on.lib.listFonts().some((f) => f.id === rows[0]!.id)).toBe(true);
    expect(job.log.join('\n')).toMatch(/1 embedded face\(s\) used/);
    expect(on.lib.presentations.must(result.presentationId).source?.log ?? '').not.toMatch(/come later/);
  });

  it('off: no row, and today’s line', async () => {
    const before = off.lib.allFonts().length;
    const { result } = await imp(off, embeddedDeck(writeEot(mono())));
    expect(off.lib.allFonts()).toHaveLength(before);
    expect(off.lib.scopedFonts(result.presentationId)).toEqual([]);
    const p = off.lib.presentations.must(result.presentationId);
    expect(JSON.stringify(p.sections)).toContain('Embedded');
    expect(p.source?.log ?? '').toMatch(/1 embedded font part\(s\) not used \(embedded fonts come later\)/);
  });

  it('a corrupt part or a restricted face: the import succeeds, the face is skipped with its reason', async () => {
    const bad = await imp(on, embeddedDeck(new Uint8Array(64).fill(7)));
    expect(on.lib.scopedFonts(bad.result.presentationId)).toEqual([]);
    expect(bad.job.log.join('\n')).toMatch(/not used: header/);
    const restricted = await imp(on, embeddedDeck(writeEot(withFsType(mono(), 2))));
    expect(on.lib.scopedFonts(restricted.result.presentationId)).toEqual([]);
    expect(restricted.job.log.join('\n')).toMatch(/not used: restricted/);
  });

  it('the per-import decoded total is a hard bound, and a face no longer in the deck is dropped', async () => {
    const parts = embeddedDeck(writeEot(mono()));
    const deck = await zipDeck(parts, dir, 'bound.pptx');
    const inline: Pick<CpuPool, 'run'> = {
      run: (async (kind: string, input: unknown) => {
        if (kind === 'eot') return eotTask(input as Parameters<typeof eotTask>[0]);
        if (kind === 'pptx-font-refs')
          return readEmbeddedFontRefs(openPackage((input as { parts: Map<string, Uint8Array> }).parts));
        throw new Error(kind);
      }) as CpuPool['run'],
    };
    const lines: string[] = [];
    const common = {
      deck,
      scratch: tempDir(),
      presentationId: 'pres-bound',
      lib: on.lib,
      store: on.store,
      pool: inline,
      signal: new AbortController().signal,
      log: (_l: string, line: string) => lines.push(line),
    };
    expect(await importEmbeddedFonts({ ...common, decodedBytes: 1000 })).toEqual([]);
    expect(lines.join('\n')).toMatch(/not used: size/);
    const kept: Font[] = await importEmbeddedFonts(common);
    expect(kept).toHaveLength(1);
    // The deck again without the face: its row goes.
    const without = await zipDeck(buildDeck({ slides: [{}] }), dir, 'none.pptx');
    expect(await importEmbeddedFonts({ ...common, deck: without })).toEqual([]);
    expect(on.lib.scopedFonts('pres-bound')).toEqual([]);
    // A presentation frozen in the live session: its faces are left exactly as they are (nothing written or dropped).
    const again: Font[] = await importEmbeddedFonts(common);
    const frozen = await importEmbeddedFonts({ ...common, deck: without, locked: () => true });
    expect(frozen.map((f) => f.id)).toEqual(again.map((f) => f.id));
    expect(on.lib.scopedFonts('pres-bound').map((f) => f.id)).toEqual(again.map((f) => f.id));
    expect(lines.join('\n')).toMatch(/live session/);
  });

  it('a face that fails for a passing reason (a pool timeout, no worker, the bound) keeps the row an earlier run stored', async () => {
    const deck = await zipDeck(embeddedDeck(writeEot(mono())), dir, 'transient.pptx');
    const pool = (eot: () => Promise<never> | undefined): Pick<CpuPool, 'run'> => ({
      run: (async (kind: string, input: unknown) => {
        if (kind === 'eot') return eot() ?? eotTask(input as Parameters<typeof eotTask>[0]);
        if (kind === 'pptx-font-refs')
          return readEmbeddedFontRefs(openPackage((input as { parts: Map<string, Uint8Array> }).parts));
        throw new Error(kind);
      }) as CpuPool['run'],
    });
    const lines: string[] = [];
    const common = {
      deck,
      scratch: tempDir(),
      presentationId: 'pres-transient',
      lib: on.lib,
      store: on.store,
      pool: pool(() => undefined),
      signal: new AbortController().signal,
      log: (_l: string, line: string) => lines.push(line),
    };
    const stored: Font[] = await importEmbeddedFonts(common);
    expect(stored).toHaveLength(1);
    const ids = stored.map((f) => f.id);
    const hash = stored[0]!.file.hash;
    const failures: [string, Partial<typeof common> & { decodedBytes?: number }][] = [
      ['timeout', { pool: pool(() => Promise.reject(new Error('the task timed out after 20000 ms'))) }],
      ['no worker', { pool: pool(() => Promise.reject(new WorkerStartError('no worker'))) }],
      ['the bound', { decodedBytes: 1000 }],
    ];
    for (const [why, over] of failures) {
      const after = await importEmbeddedFonts({ ...common, ...over });
      expect(
        after.map((f) => f.id),
        why,
      ).toEqual(ids);
      expect(
        on.lib.scopedFonts('pres-transient').map((f) => f.id),
        why,
      ).toEqual(ids);
      expect(on.lib.getFile(hash), why).toBeDefined();
    }
    // A face the decoder refuses (the deck's own part) is dropped as before.
    const bad = await zipDeck(embeddedDeck(new Uint8Array(64).fill(7)), dir, 'transient-bad.pptx');
    expect(await importEmbeddedFonts({ ...common, deck: bad })).toEqual([]);
    expect(on.lib.scopedFonts('pres-transient')).toEqual([]);
  });
});
