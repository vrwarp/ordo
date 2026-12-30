/**
 * B3 embedded fonts at import: a deck's embedded faces decoded on the pool, stored and written as rows scoped to the
 * presentation, with ORDO_EMBEDDED_FONTS on; today's import (and its "not used" line) with it off. Decks are built
 * from parts with DejaVu Sans Mono wrapped as an uncompressed EOT under a typeface the library lacks.
 */
import { existsSync, readFileSync } from 'node:fs';
import { type Font, type LiveState, newId } from '@ordo/domain';
import { readEmbeddedFontRefs } from '@ordo/pptx-scene/deck.ts';
import { openPackage, type PartSource } from '@ordo/pptx-scene/opc.ts';
import { body, buildDeck, para, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { eotTask } from '../src/fonts/eot.ts';
import { JobDeferred, type JobCtx } from '../src/jobs.ts';
import { type CpuPool, cpuPool, WorkerStartError } from '../src/pool.ts';
import { importEmbeddedFonts, stageEmbeddedFonts } from '../src/pptx/embeddedFonts.ts';
import { reimportJob } from '../src/pptx/reimport.ts';
import type { PptxNativeResult, PptxReimportPayload } from '../src/pptx/shared.ts';
import { withFsType, writeEot } from './eotFixture.ts';
import { login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';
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
    const rows = on.lib.fonts.scopedFonts(result.presentationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ family: FAMILY, weight: 400, style: 'normal', source: 'upload' });
    expect(rows[0]!.embed).toEqual({ fsType: 0, subset: false });
    expect(on.lib.fonts.listFonts().some((f) => f.id === rows[0]!.id)).toBe(true);
    expect(job.log.join('\n')).toMatch(/1 embedded face\(s\) used/);
    expect(on.lib.presentations.must(result.presentationId).source?.log ?? '').not.toMatch(/come later/);
  });

  it('off: no row, and today’s line', async () => {
    const before = off.lib.fonts.allFonts().length;
    const { result } = await imp(off, embeddedDeck(writeEot(mono())));
    expect(off.lib.fonts.allFonts()).toHaveLength(before);
    expect(off.lib.fonts.scopedFonts(result.presentationId)).toEqual([]);
    const p = off.lib.presentations.must(result.presentationId);
    expect(JSON.stringify(p.sections)).toContain('Embedded');
    expect(p.source?.log ?? '').toMatch(/1 embedded font part\(s\) not used \(embedded fonts come later\)/);
  });

  it('a corrupt part or a restricted face: the import succeeds, the face is skipped with its reason', async () => {
    const bad = await imp(on, embeddedDeck(new Uint8Array(64).fill(7)));
    expect(on.lib.fonts.scopedFonts(bad.result.presentationId)).toEqual([]);
    expect(bad.job.log.join('\n')).toMatch(/not used: header/);
    // When every face fails, the import report says so plainly, with the reasons (never "0 embedded face(s) used").
    const report = (r: typeof bad) => on.lib.presentations.must(r.result.presentationId).source?.log ?? '';
    expect(report(bad)).toMatch(
      /the deck's 1 embedded face\(s\) could not be used \(header\): its text is drawn with the library's faces/,
    );
    expect(report(bad)).not.toMatch(/0 embedded face\(s\) used/);
    const restricted = await imp(on, embeddedDeck(writeEot(withFsType(mono(), 2))));
    expect(on.lib.fonts.scopedFonts(restricted.result.presentationId)).toEqual([]);
    expect(restricted.job.log.join('\n')).toMatch(/not used: restricted/);
    expect(report(restricted)).toMatch(/1 embedded face\(s\) could not be used \(restricted\)/);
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
    expect(on.lib.fonts.scopedFonts('pres-bound')).toEqual([]);
    // A presentation frozen in the live session: its faces are left exactly as they are (nothing written or dropped).
    const again: Font[] = await importEmbeddedFonts(common);
    const frozen = await importEmbeddedFonts({ ...common, deck: without, locked: () => true });
    expect(frozen.map((f) => f.id)).toEqual(again.map((f) => f.id));
    expect(on.lib.fonts.scopedFonts('pres-bound').map((f) => f.id)).toEqual(again.map((f) => f.id));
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
        on.lib.fonts.scopedFonts('pres-transient').map((f) => f.id),
        why,
      ).toEqual(ids);
      expect(on.lib.files.getFile(hash), why).toBeDefined();
    }
    // A face the decoder refuses (the deck's own part) is dropped as before.
    const bad = await zipDeck(embeddedDeck(new Uint8Array(64).fill(7)), dir, 'transient-bad.pptx');
    expect(await importEmbeddedFonts({ ...common, deck: bad })).toEqual([]);
    expect(on.lib.fonts.scopedFonts('pres-transient')).toEqual([]);
  });

  it('an import during a live service decodes on the pool and never touches the live presentation’s faces', async () => {
    // Deck A is live; deck B, imported during the service, embeds the very same face (one shared file).
    const { result: a } = await imp(on, embeddedDeck(writeEot(mono())));
    const aFaces = on.lib.fonts.scopedFonts(a.presentationId);
    expect(aFaces).toHaveLength(1);
    const pl = on.lib.playlists.insert({
      id: newId(),
      rev: 1,
      name: 'Sunday',
      items: [{ id: newId(), kind: 'presentation', presentationId: a.presentationId }],
    });
    const op = await login(on.url, OPERATE_PIN);
    await op.json('/live/events', {
      method: 'POST',
      json: { id: 'go', event: { k: 'goLive', playlistId: pl.id } },
    });
    try {
      const live = async () => (await op.json<{ state: LiveState }>('/live')).state;
      const before = await live();
      const shipped = before.resolved!.fonts.map((f) => `${f.id}:${f.file.hash}`);
      expect(shipped).toContain(`${aFaces[0]!.id}:${aFaces[0]!.file.hash}`);
      // The pool is the only decoder (no inline path): its eot tasks during the service, off the event loop.
      const run = vi.spyOn(cpuPool(), 'run');
      const { job, result: b } = await imp(on, embeddedDeck(writeEot(mono())));
      expect(job.log.join('\n')).toMatch(/1 embedded face\(s\) used/);
      expect(on.lib.fonts.scopedFonts(b.presentationId)).toHaveLength(1);
      expect(run.mock.calls.filter((c) => c[0] === 'eot')).toHaveLength(1);
      run.mockRestore();
      // A's rows, its file and what the service shipped are exactly as they were.
      expect(on.lib.fonts.scopedFonts(a.presentationId)).toEqual(aFaces);
      expect(existsSync(on.store.abs(aFaces[0]!.file.path))).toBe(true);
      const after = await live();
      expect(after.resolved!.fonts.map((f) => `${f.id}:${f.file.hash}`)).toEqual(shipped);
      expect(after.resolved!.manifestId).toBe(before.resolved!.manifestId);
      // With imports held, a re-import of A queued during the service waits and writes nothing.
      Object.assign(on.jobs.pacing!, { holdImports: true });
      const hash = (on.lib.presentations.must(a.presentationId).source as { fileId: string }).fileId;
      const r = await reimport(on, { id: a.presentationId }, hash, () => {
        throw new Error('nothing is decoded for a live presentation');
      });
      await expect(r.run()).rejects.toBeInstanceOf(JobDeferred);
      expect(on.lib.fonts.scopedFonts(a.presentationId)).toEqual(aFaces);
    } finally {
      await op.json('/live/events', {
        method: 'POST',
        json: { id: 'end', event: { k: 'endService', at: Date.now() } },
      });
    }
  }, 120_000);

  it('staged faces write no row; discarded, the files they stored go; committed once, they are the rows', async () => {
    const deck = await zipDeck(embeddedDeck(writeEot(mono())), dir, 'staged.pptx');
    const pool: Pick<CpuPool, 'run'> = {
      run: (async (kind: string, input: unknown) => {
        if (kind === 'eot') return eotTask(input as Parameters<typeof eotTask>[0]);
        if (kind === 'pptx-font-refs')
          return readEmbeddedFontRefs(openPackage((input as { parts: Map<string, Uint8Array> }).parts));
        throw new Error(kind);
      }) as CpuPool['run'],
    };
    // A hub of its own: no other row names the face's file.
    const h = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    try {
      const args = {
        deck,
        scratch: tempDir(),
        presentationId: 'pres-staged',
        lib: h.lib,
        store: h.store,
        pool,
        signal: new AbortController().signal,
        log: () => {},
      };
      const a = await stageEmbeddedFonts(args);
      expect(a.faces).toHaveLength(1);
      expect(a.faces[0]!.id).toMatch(/^staged:/);
      expect(h.lib.fonts.scopedFonts('pres-staged')).toEqual([]);
      const file = a.faces[0]!.file;
      expect(h.lib.files.getFile(file.hash)).toBeDefined();
      await a.discard();
      expect(h.lib.files.getFile(file.hash)).toBeUndefined();
      expect(existsSync(h.store.abs(file.path))).toBe(false);
      // A discarded stage commits nothing afterwards.
      expect(await a.commit()).toEqual([]);
      const b = await stageEmbeddedFonts(args);
      const rows = await b.commit();
      expect(rows.map((f) => f.family)).toEqual([FAMILY]);
      expect(h.lib.fonts.scopedFonts('pres-staged').map((f) => f.id)).toEqual(rows.map((f) => f.id));
      // Discard after commit changes nothing.
      await b.discard();
      expect(h.lib.fonts.scopedFonts('pres-staged')).toHaveLength(1);
      expect(existsSync(h.store.abs(rows[0]!.file.path))).toBe(true);
    } finally {
      await h.cleanup();
    }
  });

  /**
   * A re-import of `p` run directly, every pool task the hub's own but `eot`, which `onEot` answers (refusing the face,
   * so the build would drop it). `deps` overrides what the job reads (locked).
   */
  async function reimport(
    hub: TestHub,
    p: { id: string },
    hash: string,
    onEot: () => void,
    deps: Partial<typeof hub.imports.pptx.deps> = {},
    req: Partial<PptxReimportPayload> = {},
  ) {
    const real = cpuPool();
    const pool: CpuPool = Object.assign(Object.create(real) as CpuPool, {
      run: ((kind: string, input: unknown, o?: unknown) => {
        if (kind === 'eot') {
          onEot();
          return Promise.resolve({ refused: 'sfnt' });
        }
        return (real.run as (k: string, i: unknown, o?: unknown) => Promise<unknown>)(kind, input, o);
      }) as CpuPool['run'],
    });
    const log: string[] = [];
    const ctx: JobCtx<PptxReimportPayload> = {
      id: `reimport-${Math.random().toString(36).slice(2)}`,
      payload: { presentationId: p.id, hash, ...req },
      signal: new AbortController().signal,
      log: (m) => log.push(m),
      progress: () => {},
      setPayload: (np) => {
        ctx.payload = np;
      },
    };
    return { run: () => reimportJob({ ...hub.imports.pptx.deps, ...deps }, { pool })(ctx), log };
  }

  it('a re-import that is not saved leaves the deck’s faces as they were (live, or the deck changed); a saved one writes them', async () => {
    const { result } = await imp(on, embeddedDeck(writeEot(mono())));
    const p = on.lib.presentations.must(result.presentationId);
    const hash = (p.source as { fileId: string }).fileId;
    const before = on.lib.fonts.scopedFonts(p.id);
    expect(before).toHaveLength(1);
    const ids = () => on.lib.fonts.scopedFonts(p.id).map((f) => f.id);
    const stays = () => {
      expect(ids()).toEqual(before.map((f) => f.id));
      expect(on.lib.files.getFile(before[0]!.file.hash)).toBeDefined();
    };
    // 1. A service goes live while the re-import converts (an import during a service never touches the faces the
    // outputs hold): the job defers at its save.
    let live = false;
    const r1 = await reimport(on, p, hash, () => (live = true), { locked: () => live });
    await expect(r1.run()).rejects.toBeInstanceOf(JobDeferred);
    stays();
    // 2. The presentation is moved to another deck meanwhile: the re-import fails and saves nothing.
    const r2 = await reimport(on, p, hash, () => {
      const cur = on.lib.presentations.must(p.id);
      on.lib.savePresentation({ ...cur, source: { ...cur.source!, fileId: 'f'.repeat(64) } } as never, {
        expectedRev: cur.rev,
        by: 'test',
      });
    });
    await expect(r2.run()).rejects.toThrow(/another PowerPoint file/);
    stays();
    // 3. Saved: a Reset slide of an edited slide saves a revision, and the faces its build measured with are the
    // deck's from then on (here the face the injected decoder refused is dropped with it).
    const back = on.lib.presentations.must(p.id);
    on.lib.savePresentation({ ...back, source: p.source } as never, { expectedRev: back.rev, by: 'test' });
    const cur = on.lib.presentations.must(p.id);
    const slide = cur.sections[0]!.slides[0]!;
    const edited = structuredClone(cur);
    edited.sections[0]!.slides[0]!.objects = [];
    const saved = on.lib.savePresentation(edited, { expectedRev: cur.rev, by: 'test' });
    const r3 = await reimport(on, p, hash, () => {}, {}, { slideIds: [slide.id], reset: [slide.id] });
    const res = (await r3.run()) as { rev?: number };
    expect(res.rev, r3.log.join('\n')).toBeGreaterThan(saved.rev);
    expect(ids()).toEqual([]);
    // Its file stays only while another row names it (other tests' decks embed the same face on this hub).
    const named = on.lib.fonts.allFonts().some((f) => f.file.hash === before[0]!.file.hash);
    expect(!!on.lib.files.getFile(before[0]!.file.hash)).toBe(named);
  }, 120_000);
});
