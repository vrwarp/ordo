/**
 * 0.16.0 HD-5 (X3, design/29 B14, `FINISH_LATER_ON`): an import whose conversion time runs out (the pool budget
 * lowered ONLY in this test's own job options, `NativeJobEnv.limits.importPoolMs`; the product constant is
 * unchanged) saves version 1 with the late slides keeping their text, says so (W8 range), and queues the finish job.
 * While a service is live (a real Go live in a single-process hub) and through the pacing grace after End service the
 * job is held; after it, the rescued slides are re-imported in place: the same slide ids, now converted. The
 * library-process hub's hold is `finish-later-libproc.test.ts`. The switch is a constant (off); this file runs the
 * job's module with it on.
 */
import { rmSync } from 'node:fs';
import { newId } from '@ordo/domain';
import { body, buildDeck, para, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobCtx } from '../src/jobs.ts';
import type { CpuPool } from '../src/pool.ts';
import { nativeJob } from '../src/pptx/nativeJob.ts';
import { sceneTask } from '../src/pptx/sceneTask.ts';
import type { PptxNativePayload, PptxNativeResult, SceneTaskInput } from '../src/pptx/shared.ts';
import { login, OPERATE_PIN, sleep, song, startHub, type TestHub, tempDir } from './helpers.ts';
import { slidesOf, storeDeck, zipDeck } from './pptx-helpers.ts';

vi.mock('../src/pptx/shared.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/pptx/shared.ts')>()),
  FINISH_LATER_ON: true,
}));

const IN = 914_400;
const N = 12;
/** The test's own pool budget: the scan and the first batch fit in it; the first batch's call is made to outlast it. */
const POOL_MS = 5_000;
const GRACE_MS = 300;

let dir: string;
let hub: TestHub;
beforeAll(async () => {
  dir = tempDir('ordo-finish-');
  hub = await startHub({ paceGraceMs: GRACE_MS, holdImports: true });
});
afterAll(async () => {
  await hub?.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

const deck = () =>
  buildDeck({
    slides: Array.from({ length: N }, (_, i) => ({
      shapes: sp({ id: 2, x: IN, y: IN, cx: 4 * IN, cy: IN, txBody: body(para(run(`Line ${i + 1}`))) }),
    })),
  });

/** The pool in this process; the first batch's call takes longer than the whole budget, so the rest run out of time. */
const pool: Pick<CpuPool, 'run'> = {
  run: (async (kind: string, input: unknown) => {
    const i = input as SceneTaskInput;
    if (kind === 'pptx-scene' && !i.scan && i.range.from === 0 && i.range.to > 0) await sleep(POOL_MS + 500);
    return sceneTask(i);
  }) as CpuPool['run'],
};

async function waitFor(what: string, ok: () => boolean, ms = 120_000): Promise<void> {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}
const jobsOf = (kind: string) =>
  hub.db.prepare(`SELECT id, state, payload FROM jobs WHERE kind = ? ORDER BY created_at`).all(kind) as {
    id: string;
    state: string;
    payload: string;
  }[];

describe('finish later (HD-5) through a live service', () => {
  it('rescued slides are held while live and through the grace, then re-imported in place', async () => {
    // A service is live (another presentation) before the import starts.
    const other = hub.lib.savePresentation(song('Other'), { create: true });
    const pl = hub.lib.playlists.insert({
      id: newId(),
      rev: 1,
      name: 'Sunday',
      items: [{ id: newId(), kind: 'presentation', presentationId: other.id }],
    });
    const op = await login(hub.url, OPERATE_PIN);
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });

    const hash = await storeDeck(hub, await zipDeck(deck(), dir, 'Late.pptx'));
    let payload: PptxNativePayload = { hash, name: 'Late.pptx', options: {} };
    const logs: string[] = [];
    const result = (await nativeJob(hub.imports.pptx.deps, {
      pool,
      limits: { batchSlides: 3, importPoolMs: POOL_MS },
    })({
      id: 'late-import',
      get payload() {
        return payload;
      },
      signal: new AbortController().signal,
      progress: () => undefined,
      log: (l: string) => {
        logs.push(l);
      },
      setPayload: (next: PptxNativePayload) => {
        payload = next;
      },
    } as unknown as JobCtx<PptxNativePayload>)) as PptxNativeResult;

    // Version 1: slides 1-3 converted, 4-12 kept their text (the rescue marker), W8's range in the result.
    const v1 = hub.lib.presentations.must(result.presentationId);
    const before = slidesOf(v1);
    expect(before).toHaveLength(N);
    const rescued = before.filter((s) => s.pptx?.missing?.includes('slide'));
    expect(rescued.map((s) => s.pptx?.index)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(result.finishLater).toEqual({ from: 4, to: 12 });
    expect(logs.some((l) => l.includes('finished after the service'))).toBe(true);

    // The finish job is queued and held while live.
    await waitFor('the finish job', () => jobsOf('pptx-finish').length === 1);
    const finish = jobsOf('pptx-finish')[0]!;
    await waitFor('the hold', () => hub.jobs.deferred().some((d) => d.id === finish.id));
    hub.jobs.undefer(finish.id);
    await waitFor('the hold again', () => hub.jobs.deferred().some((d) => d.id === finish.id));
    expect(jobsOf('pptx-finish')[0]!.state).toBe('queued');
    expect(jobsOf('pptx-reimport')).toHaveLength(0);

    // End service: still held in the grace; after it the rescued slides are re-imported in place.
    await op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
    hub.jobs.undefer(finish.id);
    await waitFor('the hold in the grace', () => hub.jobs.deferred().some((d) => d.id === finish.id));
    expect(jobsOf('pptx-reimport')).toHaveLength(0);
    await sleep(GRACE_MS + 100);
    hub.jobs.undefer();
    await waitFor('the finish job done', () => jobsOf('pptx-finish')[0]!.state === 'done');
    await waitFor('the re-import', () => jobsOf('pptx-reimport').length === 1);
    await waitFor('the re-import done', () => {
      const j = jobsOf('pptx-reimport')[0]!;
      if (j.state === 'failed') throw new Error('the re-import failed');
      return j.state === 'done';
    });
    const after = slidesOf(hub.lib.presentations.must(result.presentationId));
    expect(after.map((s) => s.id)).toEqual(before.map((s) => s.id));
    expect(after.filter((s) => s.pptx?.missing?.includes('slide'))).toEqual([]);
    for (const s of after.slice(3))
      expect(JSON.stringify(s.objects)).toContain(`Line ${(s.pptx?.index ?? -1) + 1}`);
  }, 300_000);
});
