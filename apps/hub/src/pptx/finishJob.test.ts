/** 0.16.0 HD-5: the finish-later job (stubs for the library, the job queue and the live hold). */
import type { Presentation, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { JobDeferred } from '../jobs.ts';
import {
  FINISH_BUDGET_MS,
  finishJob,
  type PptxFinishPayload,
  queueFinish,
  rescuedSlideIds,
} from './finishJob.ts';
import { FINISH_LATER_ON } from './shared.ts';

const H = 'f'.repeat(64);
const pptx = (missing?: string[]) => ({
  fileId: H,
  index: 0,
  class: 'hybrid' as const,
  version: 3,
  ...(missing ? { missing } : {}),
});
const sl = (id: string, missing?: string[]): Slide => ({ id, objects: [], pptx: pptx(missing) }) as Slide;
const pres = (slides: Slide[], fileId = H): Presentation =>
  ({
    id: 'P',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'S', short: 'S', slides }],
    arrangements: [],
    archived: false,
    source: { kind: 'pptx', fileId },
  }) as unknown as Presentation;

function harness(p: Presentation | undefined, live = { on: false }, t = { now: 1000 }) {
  const queued: { kind: string; payload: unknown }[] = [];
  const deps = {
    jobs: {
      enqueue: (kind: string, payload: unknown) => {
        queued.push({ kind, payload });
        return { id: `job${queued.length}` };
      },
    },
    lib: { presentations: { get: (id: string) => (p && id === p.id ? p : undefined) } },
    locked: () => false,
  } as never;
  const run = finishJob(deps, { holding: () => live.on, now: () => t.now });
  const ctx = (payload: PptxFinishPayload) => {
    const c = {
      id: 'j',
      payload,
      signal: new AbortController().signal,
      log: () => {},
      progress: () => {},
      setPayload: (x: PptxFinishPayload) => (c.payload = x),
    };
    return c;
  };
  return { queued, run, ctx, deps };
}

describe('finish later (HD-5)', () => {
  it('the switch is a constant, off in the draft', () => {
    expect(typeof FINISH_LATER_ON).toBe('boolean');
  });
  it('rescued slides: those of the deck marked missing the whole slide', () => {
    expect(rescuedSlideIds(pres([sl('a'), sl('b', ['slide']), sl('c', ['art'])]), H)).toEqual(['b']);
  });
  it('held while a service is live (deferred), then re-imports exactly the rescued slides', async () => {
    const live = { on: true };
    const h = harness(pres([sl('a'), sl('b', ['slide']), sl('c', ['slide'])]), live);
    const c = h.ctx({ presentationId: 'P', hash: H, queuedAt: 1000 });
    await expect(h.run(c)).rejects.toBeInstanceOf(JobDeferred);
    expect(c.payload.deferrals).toBe(1);
    expect(h.queued).toEqual([]);
    live.on = false;
    expect(await h.run(c)).toEqual({ queued: 'job1', slides: 2 });
    expect(h.queued[0]).toMatchObject({
      kind: 'pptx-reimport',
      payload: { presentationId: 'P', hash: H, slideIds: ['b', 'c'] },
    });
  });
  it('stops for a gone presentation, another deck, or past its budget; nothing to do: done', async () => {
    expect(
      await harness(undefined).run(harness(undefined).ctx({ presentationId: 'P', hash: H, queuedAt: 1000 })),
    ).toEqual({ stopped: 'gone' });
    const other = harness(pres([sl('b', ['slide'])], 'e'.repeat(64)));
    expect(await other.run(other.ctx({ presentationId: 'P', hash: H, queuedAt: 1000 }))).toEqual({
      stopped: 'another deck',
    });
    const late = harness(pres([sl('b', ['slide'])]), { on: true }, { now: 1000 + FINISH_BUDGET_MS + 1 });
    expect(await late.run(late.ctx({ presentationId: 'P', hash: H, queuedAt: 1000 }))).toEqual({
      stopped: 'budget',
    });
    const none = harness(pres([sl('a')]));
    expect(await none.run(none.ctx({ presentationId: 'P', hash: H, queuedAt: 1000 }))).toEqual({ done: 0 });
  });
  it('queueFinish queues a light pptx-finish job', () => {
    const h = harness(undefined);
    queueFinish(h.deps, 'P', H, 5);
    expect(h.queued).toEqual([
      { kind: 'pptx-finish', payload: { presentationId: 'P', hash: H, queuedAt: 5 } },
    ]);
  });
});
