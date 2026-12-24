/**
 * 0.16.0 HD-4 (X4, design/29 B13, `PPTX_SPLIT_ON`): a deck of 4,100 slides, built here, imports through the real job
 * (`nativeJob`, its pool tasks run in this process) as three presentations of 2,000, 2,000 and 100 slides titled
 * "Deck (part k of 3)". The first job queues parts 2 and 3 once; a queued part's job queues nothing; a re-import of
 * part 2 (review live-2) rebuilds only part 2's window and queues nothing. Each part scans only its own slides'
 * pictures, within what the parts before it leave of the import's picture budget (`partShare`), and stays within the 8 MiB import
 * budget. The switch is a constant (on since the 0.16.0 close); this file mocks it on, so it does not depend on the build;
 * pptx-split-off.test.ts pins the off side.
 */
import { rmSync } from 'node:fs';
import { SIZE_BUDGETS } from '@ordo/domain';
import { solidPng } from '@ordo/importers/pptx-guard.test-util.ts';
import { body, buildDeck, imageRel, para, pic, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobCtx, JobQueue } from '../src/jobs.ts';
import type { CpuPool } from '../src/pool.ts';
import { buildNative, nativeJob } from '../src/pptx/nativeJob.ts';
import { sceneTask } from '../src/pptx/sceneTask.ts';
import type {
  PptxDeps,
  PptxNativePayload,
  PptxNativeResult,
  SceneTaskInput,
  SceneTaskOutput,
} from '../src/pptx/shared.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { slidesOf, storeDeck, zipDeck } from './pptx-helpers.ts';

vi.mock('@ordo/pptx-scene/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ordo/pptx-scene/version.ts')>()),
  PPTX_SPLIT_ON: true,
}));

const IN = 914_400;
const N = 4100;
/** Slides (listed index) that carry a picture: one in each part. */
const PICTURED = [5, 2500, 4050];

function deck() {
  const media: Record<string, Uint8Array> = {};
  const slides = Array.from({ length: N }, (_, i) => {
    const text = sp({ id: 2, x: IN, y: IN, cx: 4 * IN, cy: IN, txBody: body(para(run(`Slide ${i + 1}`))) });
    if (!PICTURED.includes(i)) return { shapes: text };
    media[`ppt/media/p${i}.png`] = solidPng(8, 8, [i % 256, 40, 90]);
    return {
      shapes: text + pic({ id: 3, x: IN, y: 3 * IN, cx: IN, cy: IN, rId: 'rId2' }),
      rels: [imageRel('rId2', `../media/p${i}.png`)],
    };
  });
  return buildDeck({ slides, media });
}

type Scan = NonNullable<SceneTaskOutput['scan']>;
let dir: string;
let hub: TestHub;
let hash: string;
const queued: { kind: string; payload: PptxNativePayload }[] = [];
const scans: { window?: { from: number; to: number }; scan: Scan }[] = [];
/** Records what the job queues (the parts) instead of running it. */
const jobs = {
  enqueue: (kind: string, payload: unknown) => {
    queued.push({ kind, payload: payload as PptxNativePayload });
    return { id: `queued-${queued.length}` };
  },
} as unknown as JobQueue;
const pool: Pick<CpuPool, 'run'> = {
  run: (async (kind: string, input: unknown) => {
    if (kind !== 'pptx-scene') throw new Error(`unexpected pool task ${kind}`);
    const i = input as SceneTaskInput;
    const out = sceneTask(i);
    if (i.scan && out.scan) scans.push({ ...(i.scanWindow ? { window: i.scanWindow } : {}), scan: out.scan });
    return out;
  }) as CpuPool['run'],
};
const ctxOf = (payload: PptxNativePayload, logs: string[]) => {
  let cur = payload;
  return {
    id: `split-${Math.random().toString(36).slice(2)}`,
    get payload() {
      return cur;
    },
    signal: new AbortController().signal,
    progress: () => undefined,
    log: (l: string) => {
      logs.push(l);
    },
    setPayload: (next: PptxNativePayload) => {
      cur = next;
    },
  } as unknown as JobCtx<PptxNativePayload>;
};
const deps = () => ({ ...hub.imports.pptx.deps, jobs }) as PptxDeps;
async function importJob(payload: PptxNativePayload) {
  const logs: string[] = [];
  const result = (await nativeJob(deps(), { pool })(ctxOf(payload, logs))) as PptxNativeResult;
  return { result, p: hub.lib.presentations.must(result.presentationId), logs };
}

beforeAll(async () => {
  dir = tempDir('ordo-split-');
  hub = await startHub({});
  hash = await storeDeck(hub, await zipDeck(deck(), dir, 'Deck.pptx'));
}, 120_000);
afterAll(async () => {
  await hub?.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

describe('a 4,100-slide deck imports as 3 presentations (HD-4)', () => {
  const parts: Record<number, { id: string; slides: number }> = {};

  it('the first job imports part 1 and queues parts 2 and 3 once', async () => {
    const t0 = performance.now();
    const { result, p } = await importJob({ hash, name: 'Deck.pptx', options: {} });
    const ms = performance.now() - t0;
    console.log(`part 1 of the 4,100-slide deck: ${Math.round(ms)} ms`);
    expect(p.title).toBe('Deck (part 1 of 3)');
    expect(result.slides).toBe(2000);
    const sl = slidesOf(p);
    expect(sl).toHaveLength(2000);
    expect(sl.map((s) => s.pptx?.index)).toEqual(Array.from({ length: 2000 }, (_, i) => i));
    expect(queued.map((q) => [q.kind, q.payload.part])).toEqual([
      ['pptx-native', { from: 2000, to: 4000, k: 2, n: 3 }],
      ['pptx-native', { from: 4000, to: 4100, k: 3, n: 3 }],
    ]);
    expect(p.source?.log ?? '').toContain('4100 slides: imported as 3 presentations');
    // W7: the card names every part.
    expect(result.split).toEqual({
      listed: 4100,
      titles: ['Deck (part 1 of 3)', 'Deck (part 2 of 3)', 'Deck (part 3 of 3)'],
    });
    // Its scan read part 1's window only: the picture of slide 6, not those of parts 2 and 3.
    expect(scans.at(-1)!.window).toEqual({ from: 0, to: 2000 });
    expect(scans.at(-1)!.scan.pictures).toEqual(['ppt/media/p5.png']);
    expect(sl[5]!.objects.some((o) => o.type === 'image')).toBe(true);
    expect(JSON.stringify(p).length).toBeLessThan(SIZE_BUDGETS.presentationMax);
    parts[1] = { id: p.id, slides: sl.length };
  }, 600_000);

  it("each queued part's job imports its window, titled, and queues nothing", async () => {
    const before = queued.length;
    const jobsQueued = queued.slice(0, 2);
    for (const q of jobsQueued) {
      const { result, p } = await importJob(q.payload);
      const k = q.payload.part!.k;
      expect(p.title).toBe(`Deck (part ${k} of 3)`);
      const sl = slidesOf(p);
      const want = k === 2 ? 2000 : 100;
      expect(result.slides).toBe(want);
      expect(result.split).toBeUndefined();
      expect(sl).toHaveLength(want);
      expect(sl[0]!.pptx?.index).toBe(q.payload.part!.from);
      expect(sl.at(-1)!.pptx?.index).toBe(q.payload.part!.to - 1);
      // Its own picture, read by its own scan.
      const own = PICTURED[k - 1]!;
      expect(scans.at(-1)!.window).toEqual({ from: q.payload.part!.from, to: q.payload.part!.to });
      expect(scans.at(-1)!.scan.pictures).toEqual([`ppt/media/p${own}.png`]);
      expect(sl[own - q.payload.part!.from]!.objects.some((o) => o.type === 'image')).toBe(true);
      expect(JSON.stringify(p).length).toBeLessThan(SIZE_BUDGETS.presentationMax);
      parts[k] = { id: p.id, slides: sl.length };
    }
    expect(queued.length).toBe(before);
    expect(new Set(Object.values(parts).map((x) => x.id)).size).toBe(3);
  }, 600_000);

  it('a re-import of part 2 rebuilds only its window and queues no part again (review live-2)', async () => {
    const before = queued.length;
    const p2 = hub.lib.presentations.must(parts[2]!.id);
    const logs: string[] = [];
    const b = await buildNative(
      deps(),
      ctxOf({ hash, name: 'Deck.pptx', options: {}, done: { media: [], presentationId: p2.id } }, logs),
      { pool },
    );
    const idx = slidesOf(b.p).map((s) => s.pptx?.index);
    expect(idx).toHaveLength(2000);
    expect(Math.min(...(idx as number[]))).toBe(2000);
    expect(Math.max(...(idx as number[]))).toBe(3999);
    expect(queued.length).toBe(before);
    expect(scans.at(-1)!.window).toEqual({ from: 2000, to: 4000 });
  }, 600_000);
});
