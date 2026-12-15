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
import { reimportJob } from '../src/pptx/reimport.ts';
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
});
