/**
 * 0.16.0 HD-5 (review live-4): the re-import a finish-later job queues (`by: 'pptx-finish'`) checks the live hold
 * again when it starts, so a service that went live after the finish job ran still holds the heavy conversion.
 * Other re-imports (Re-import, Reset slide) keep 0.15.0's rule: only the presentation lock defers them.
 */
import type { Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { JobDeferred } from '../jobs.ts';
import { PPTX_FINISH } from './finishJob.ts';
import { reimportJob } from './reimport.ts';
import type { PptxReimportPayload } from './shared.ts';

const H = 'f'.repeat(64);
const P = { id: 'P', sections: [], source: { kind: 'pptx', fileId: H } } as unknown as Presentation;
const PAST_HOLD = new Error('past the hold');

function run(by: string | undefined, holding: boolean) {
  const deps = {
    lib: { presentations: { get: (id: string) => (id === 'P' ? P : undefined) } },
    locked: () => false,
    holding: () => holding,
    tools: {
      recheck: () => {
        throw PAST_HOLD;
      },
    },
  } as never;
  const payload: PptxReimportPayload = { presentationId: 'P', hash: H, ...(by ? { by } : {}) };
  const ctx = {
    id: 'j',
    payload,
    signal: new AbortController().signal,
    log: () => {},
    progress: () => {},
    setPayload: (x: PptxReimportPayload) => (ctx.payload = x),
  };
  return reimportJob(deps)(ctx as never);
}

describe('re-import of a finish-later job (HD-5)', () => {
  it('deferred while a service is live or in its grace', async () => {
    await expect(run(PPTX_FINISH, true)).rejects.toBeInstanceOf(JobDeferred);
  });
  it('goes on once nothing holds it', async () => {
    await expect(run(PPTX_FINISH, false)).rejects.toBe(PAST_HOLD);
  });
  it('another re-import is not held by the pacing (0.15.0)', async () => {
    await expect(run(undefined, true)).rejects.toBe(PAST_HOLD);
  });
});
