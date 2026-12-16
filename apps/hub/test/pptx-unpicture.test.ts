/**
 * B5 Part A, "Make shapes editable" (Q62, Q91) on a real hub: a deck whose many-point shapes are drawn into one picture by the
 * hub's own Chromium, then the put-back job (`reimportJob` with `unpicture`, run here with its switch injected both ways):
 * the picture's shapes come back as shapes in its place, an edit elsewhere on the slide stays, nothing is drawn; a run with a
 * shape over the converter limits stays a picture (Q91). Skipped, and said so, when no Chromium is found (under CI a
 * missing one fails, find-chromium.ts).
 */
import type { ImageObject, Slide, TextObject } from '@ordo/domain';
import type { PptxReimportResult } from '@ordo/protocol';
import { body, buildDeck, custGeom, para, run, solid, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import { type JobCtx, JobDeferred } from '../src/jobs.ts';
import { FOLLOW_UP_WAIT_MS, reimportJob } from '../src/pptx/reimport.ts';
import { PPTX_JOBS } from '../src/pptx/shared.ts';
import type { PptxNativeResult, PptxReimportPayload } from '../src/pptx/shared.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { slidesOf, storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';

const exe = await findChromium({ system: true });
if (exe === undefined)
  console.warn(
    'pptx-unpicture.test.ts SKIPPED: no Chromium found (ORDO_CHROMIUM, ORDO_TEST_CHROMIUM, Playwright)',
  );
const maybe = exe === undefined ? describe.skip : describe;

const IN = 914_400;
const ON = { setting: 'on', on: true, store: true } as const;

function poly(cost: number, phase = 0, w = 100_000, h = 100_000): string {
  const n = cost - 2;
  const pt = (i: number) => {
    const a = (2 * Math.PI * i) / (n + 1) + phase * 0.01;
    return `<a:pt x="${Math.round(w / 2 + (w / 2) * Math.cos(a))}" y="${Math.round(h / 2 + (h / 2) * Math.sin(a))}"/>`;
  };
  let d = `<a:moveTo>${pt(0)}</a:moveTo>`;
  for (let i = 1; i <= n; i++) d += `<a:lnTo>${pt(i)}</a:lnTo>`;
  return `<a:path w="${w}" h="${h}">${d}<a:close/></a:path>`;
}
const blob = (id: number, cost: number, x: number, y: number, cx: number, cy: number) =>
  sp({ id, x, y, cx, cy, geom: 'none', fill: custGeom({ paths: poly(cost, id) }) + solid('3366AA') });

/** A title, then an outline of `first` points, six small squares and a 300-point outline: one run, one picture. */
function deck(first: number) {
  const small = Array.from({ length: 6 }, (_, k) =>
    sp({ id: 10 + k, x: IN + k * 300_000, y: 4 * IN, cx: 200_000, cy: 200_000, fill: solid('33AA66') }),
  ).join('');
  const title = sp({
    id: 40,
    x: IN,
    y: 200_000,
    cx: 6 * IN,
    cy: 600_000,
    txBox: true,
    txBody: body(para(run('Map'))),
  });
  return buildDeck({
    slides: [
      {
        shapes:
          title + blob(2, first, IN, IN, 4 * IN, 2 * IN) + small + blob(3, 300, 6 * IN, 4 * IN, 2 * IN, IN),
      },
    ],
  });
}

const rasterOf = (s: Slide) =>
  s.objects.filter((o): o is ImageObject => o.type === 'image' && o.origin?.role === 'raster');

maybe('"Make shapes editable" on a hub that draws pictures of shapes', () => {
  let hub: TestHub;
  let dir: string;
  beforeAll(async () => {
    hub = await startHub({
      prerender: ON,
      chromium: { path: exe!, sandbox: false },
      fontsDir: '/usr/share/fonts',
      toolProbe: ((t: string) =>
        t === 'chromium'
          ? { state: 'available', exe }
          : { state: t === 'libreoffice' ? 'absent' : 'available' }) as never,
    });
    dir = tempDir('ordo-unpicture-');
  });
  afterAll(async () => {
    await hub?.cleanup();
  });

  async function importDeck(parts: ReturnType<typeof deck>) {
    const file = await zipDeck(parts, dir, `${Math.random().toString(36).slice(2)}.pptx`);
    const hash = await storeDeck(hub, file);
    const job = await waitJob(hub, hub.imports.pptx.queueNative(hash, 'Map.pptx', {}).id, 180_000);
    if (job.state !== 'done') throw new Error(`import failed: ${job.error}\n${job.log.join('\n')}`);
    const p = hub.lib.presentations.must((job.result as PptxNativeResult).presentationId);
    return { hash, p };
  }

  /** The put-back job run directly, its switch injected. */
  async function unpicture(
    presentationId: string,
    hash: string,
    slideId: string,
    objectId: string,
    on: boolean,
  ) {
    const log: string[] = [];
    const ctx: JobCtx<PptxReimportPayload> = {
      id: `test-${Math.random().toString(36).slice(2)}`,
      payload: { presentationId, hash, slideIds: [slideId], unpicture: { objectId, slideId } },
      signal: new AbortController().signal,
      log: (m) => log.push(m),
      progress: () => {},
      setPayload: (p) => {
        ctx.payload = p;
      },
    };
    const r = (await reimportJob(hub.imports.pptx.deps, { rasterEdit: on })(ctx)) as PptxReimportResult;
    return { r, log };
  }

  it('turns the picture back into its shapes in its place, keeps an edit elsewhere, and draws nothing', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    expect(pic).toBeDefined();
    // An edit the volunteer made: the title moved.
    const edited = structuredClone(p);
    const t = edited.sections[0]!.slides[0]!.objects.find((o) => o.type === 'text') as TextObject;
    t.box = { ...t.box, y: t.box.y + 40 };
    const saved = hub.lib.savePresentation(edited, { expectedRev: p.rev, by: 'test' });
    const mediaBefore = hub.lib.media.list().length;

    // Off: nothing changes, and it says so.
    const off = await unpicture(p.id, hash, s0!.id, pic!.id, false);
    expect(off.r.unpictured).toEqual({ refused: 'gone' });
    expect(hub.lib.presentations.must(p.id).rev).toBe(saved.rev);

    const on = await unpicture(p.id, hash, s0!.id, pic!.id, true);
    expect(on.r.unpictured, on.log.join('\n')).toEqual({ shapes: 8, placed: 'same' });
    const after = slidesOf(hub.lib.presentations.must(p.id))[0]!;
    expect(rasterOf(after)).toHaveLength(0);
    const shapes = after.objects.filter((o) => o.type === 'shape' && o.origin?.role === 'shape');
    expect(shapes).toHaveLength(8);
    expect(shapes.every((o) => !o.locked)).toBe(true);
    // The title's move is kept.
    const title = after.objects.find((o) => o.type === 'text') as TextObject;
    expect(title.box.y).toBe(t.box.y);
    // No picture was drawn for it.
    expect(hub.lib.media.list().length).toBe(mediaBefore);
  }, 600_000);

  it('Q91: a run holding a shape over the converter limits stays a picture', async () => {
    const { hash, p } = await importDeck(deck(5_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    expect(pic).toBeDefined();
    const { r } = await unpicture(p.id, hash, s0!.id, pic!.id, true);
    expect(r.unpictured).toEqual({ refused: 'limit' });
    expect(rasterOf(slidesOf(hub.lib.presentations.must(p.id))[0]!)).toHaveLength(1);
    expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
  }, 600_000);

  it('defers while the presentation is live-locked: nothing is converted or written', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    const ctx: JobCtx<PptxReimportPayload> = {
      id: 'locked',
      payload: {
        presentationId: p.id,
        hash,
        slideIds: [s0!.id],
        unpicture: { objectId: pic!.id, slideId: s0!.id },
      },
      signal: new AbortController().signal,
      log: () => {},
      progress: () => {},
      setPayload: (np) => {
        ctx.payload = np;
      },
    };
    const deps = { ...hub.imports.pptx.deps, locked: () => true };
    await expect(reimportJob(deps, { rasterEdit: true })(ctx)).rejects.toBeInstanceOf(JobDeferred);
    expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
  }, 600_000);
  function ctxOf(
    presentationId: string,
    hash: string,
    slideId: string,
    objectId: string,
    onProgress?: () => void,
  ) {
    const log: string[] = [];
    const ctx: JobCtx<PptxReimportPayload> = {
      id: `test-${Math.random().toString(36).slice(2)}`,
      payload: { presentationId, hash, slideIds: [slideId], unpicture: { objectId, slideId } },
      signal: new AbortController().signal,
      log: (m) => log.push(m),
      progress: () => onProgress?.(),
      setPayload: (np) => {
        ctx.payload = np;
      },
    };
    return { ctx, log };
  }

  /** A LibreOffice follow-up of `presentationId` in the jobs table (as `queueFollowUp` leaves it), and its removal. */
  function followUp(presentationId: string) {
    const id = `lo-${Math.random().toString(36).slice(2)}`;
    const now = new Date().toISOString();
    hub.lib.db
      .prepare(
        `INSERT INTO jobs (id, kind, class, state, payload, created_at, updated_at) VALUES (?, ?, 'heavy', 'running', ?, ?, ?)`,
      )
      .run(id, PPTX_JOBS.lo, JSON.stringify({ presentationId }), now, now);
    return () => hub.lib.db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
  }

  const withLo = (deps: typeof hub.imports.pptx.deps) => ({
    ...deps,
    // The hub's tools as they are (a class: its methods stay on the prototype), LibreOffice answering 'available'.
    tools: Object.assign(Object.create(deps.tools) as typeof deps.tools, {
      recheck: async () => 'available' as const,
    }),
  });

  it('OQ5 on a real slide: a moved picture takes its shapes along; a resized one gives them back as imported', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    const base = await unpicture(p.id, hash, s0!.id, pic!.id, true);
    expect(base.r.unpictured).toEqual({ shapes: 8, placed: 'same' });
    // The run's shapes: the objects the splice added (every other object of the slide is the import's, unmoved).
    const runOf = (before: Slide, after: Slide) => {
      const had = new Set(before.objects.map((o) => o.id));
      return after.objects.filter((o) => !had.has(o.id)).map((o) => [o.box.x, o.box.y]);
    };
    const asImported = runOf(s0!, slidesOf(hub.lib.presentations.must(p.id))[0]!);
    expect(asImported).toHaveLength(8);

    for (const [how, box, placed, dx, dy] of [
      ['moved', { x: pic!.box.x + 50, y: pic!.box.y + 30 }, 'moved', 50, 30],
      ['resized', { w: pic!.box.w * 1.5 }, 'imported', 0, 0],
      ['turned', { rotation: 20 }, 'imported', 0, 0],
    ] as const) {
      const again = await importDeck(deck(1_000));
      const s = slidesOf(again.p)[0]!;
      const edited = structuredClone(again.p);
      const target = edited.sections[0]!.slides[0]!.objects.find((o) => o.origin?.role === 'raster')!;
      target.box = { ...target.box, ...box };
      hub.lib.savePresentation(edited, { expectedRev: again.p.rev, by: 'test' });
      const { r } = await unpicture(again.p.id, again.hash, s.id, target.id, true);
      expect(r.unpictured, how).toEqual({ shapes: 8, placed });
      const at = runOf(s, slidesOf(hub.lib.presentations.must(again.p.id))[0]!);
      expect(at, how).toEqual(asImported.map(([x, y]) => [x! + dx, y! + dy]));
    }
  }, 600_000);

  it('waits for a LibreOffice follow-up queued before it: nothing converted or written, and not counted as a lock wait', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    const drop = followUp(p.id);
    try {
      let converted = false;
      const { ctx } = ctxOf(p.id, hash, s0!.id, pic!.id, () => {
        converted = true;
      });
      const err = await reimportJob(withLo(hub.imports.pptx.deps), { rasterEdit: true })(ctx).catch((e) => e);
      expect(err).toBeInstanceOf(JobDeferred);
      expect((err as JobDeferred).delayMs).toBe(FOLLOW_UP_WAIT_MS);
      expect(ctx.payload.deferrals).toBeUndefined();
      expect(converted).toBe(false);
      expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
      // A hub without LibreOffice never waits for it.
      const { ctx: c2 } = ctxOf(p.id, hash, s0!.id, pic!.id);
      const r = (await reimportJob(hub.imports.pptx.deps, { rasterEdit: true })(c2)) as PptxReimportResult;
      expect(r.unpictured).toEqual({ shapes: 8, placed: 'same' });
    } finally {
      drop();
    }
  }, 600_000);

  it('waits for a LibreOffice follow-up that starts while it converts: the splice is not saved', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    let drop: (() => unknown) | undefined;
    const { ctx } = ctxOf(p.id, hash, s0!.id, pic!.id, () => {
      drop ??= followUp(p.id);
    });
    try {
      const err = await reimportJob(withLo(hub.imports.pptx.deps), { rasterEdit: true })(ctx).catch((e) => e);
      expect(drop, String((err as Error)?.message)).toBeDefined();
      expect(err).toBeInstanceOf(JobDeferred);
      expect((err as JobDeferred).delayMs).toBe(FOLLOW_UP_WAIT_MS);
      expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
      expect(rasterOf(slidesOf(hub.lib.presentations.must(p.id))[0]!)).toHaveLength(1);
    } finally {
      drop?.();
    }
  }, 600_000);

  it('defers when the presentation goes live while it converts: the splice is not saved, and the wait is counted', async () => {
    const { hash, p } = await importDeck(deck(1_000));
    const [s0] = slidesOf(p);
    const [pic] = rasterOf(s0!);
    let live = false;
    const { ctx } = ctxOf(p.id, hash, s0!.id, pic!.id, () => {
      live = true;
    });
    const deps = { ...hub.imports.pptx.deps, locked: () => live };
    const err = await reimportJob(deps, { rasterEdit: true })(ctx).catch((e) => e);
    expect(live).toBe(true);
    expect(err).toBeInstanceOf(JobDeferred);
    expect(ctx.payload.deferrals).toBe(1);
    expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
  }, 600_000);
});
