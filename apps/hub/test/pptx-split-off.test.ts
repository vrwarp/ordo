/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`) off, injected (mocked off here; the product constant, on since the 0.16.0 close, is
 * untouched): a deck listing more than 2,000 slides imports as 0.15.0 did, through the real job: one presentation of
 * its first 2,000 slides, its own title, no part queued and no split notice. `pptx-split.test.ts` pins the on side.
 */
import { rmSync } from 'node:fs';
import { body, buildDeck, para, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { JobCtx, JobQueue } from '../src/jobs.ts';
import type { CpuPool } from '../src/pool.ts';
import { nativeJob } from '../src/pptx/nativeJob.ts';
import { sceneTask } from '../src/pptx/sceneTask.ts';
import type { PptxDeps, PptxNativePayload, PptxNativeResult, SceneTaskInput } from '../src/pptx/shared.ts';
import { startHub, type TestHub, tempDir } from './helpers.ts';
import { slidesOf, storeDeck, zipDeck } from './pptx-helpers.ts';

vi.mock('@ordo/pptx-scene/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ordo/pptx-scene/version.ts')>()),
  PPTX_SPLIT_ON: false,
}));

const IN = 914_400;
const N = 2050;

const deck = () =>
  buildDeck({
    slides: Array.from({ length: N }, (_, i) => ({
      shapes: sp({ id: 2, x: IN, y: IN, cx: 4 * IN, cy: IN, txBody: body(para(run(`Slide ${i + 1}`))) }),
    })),
  });

let dir: string;
let hub: TestHub;
let hash: string;
const queued: unknown[] = [];
const jobs = {
  enqueue: (_kind: string, payload: unknown) => {
    queued.push(payload);
    return { id: `queued-${queued.length}` };
  },
} as unknown as JobQueue;
const pool: Pick<CpuPool, 'run'> = {
  run: (async (kind: string, input: unknown) => {
    if (kind !== 'pptx-scene') throw new Error(`unexpected pool task ${kind}`);
    return sceneTask(input as SceneTaskInput);
  }) as CpuPool['run'],
};
const ctxOf = (payload: PptxNativePayload) => {
  let cur = payload;
  return {
    id: 'split-off',
    get payload() {
      return cur;
    },
    signal: new AbortController().signal,
    progress: () => undefined,
    log: () => undefined,
    setPayload: (next: PptxNativePayload) => {
      cur = next;
    },
  } as unknown as JobCtx<PptxNativePayload>;
};

beforeAll(async () => {
  dir = tempDir('ordo-split-off-');
  hub = await startHub({});
  hash = await storeDeck(hub, await zipDeck(deck(), dir, 'Deck.pptx'));
}, 120_000);
afterAll(async () => {
  await hub?.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

describe('PPTX_SPLIT_ON off: a 2,050-slide deck imports as 0.15.0 (HD-4 off path)', () => {
  it('one presentation of the first 2,000 slides, its own title, nothing queued, no split notice', async () => {
    const deps = { ...hub.imports.pptx.deps, jobs } as PptxDeps;
    const result = (await nativeJob(deps, { pool })(
      ctxOf({ hash, name: 'Deck.pptx', options: {} }),
    )) as PptxNativeResult;
    const p = hub.lib.presentations.must(result.presentationId);
    expect(p.title).toBe('Deck');
    expect(result.slides).toBe(2000);
    expect(slidesOf(p).map((s) => s.pptx?.index)).toEqual(Array.from({ length: 2000 }, (_, i) => i));
    expect(queued).toEqual([]);
    expect(result.split).toBeUndefined();
  }, 600_000);
});
