/**
 * 0.16.0 HD-5 (design/29 B14, X3 "finish later", `FINISH_LATER_ON`): when a native import ran out of pool time
 * (`PPTX_LIMITS.importPoolMs`), the slides past it keep only their text (the rescue, `pptx.missing: ['slide']`) and
 * version 1 is saved as before; with the switch the import then queues a low-priority `pptx-finish` job, which,
 * only while no service is live (nor in its pacing grace after End service, `JobPacing.holding`, enabled for this job
 * whatever Phones says), re-imports exactly those slides in place (Re-import, `queueReimport`: the slide ids stay, so
 * playlists' hidden slides and arrangements keep pointing at them). Held while live: deferred; a presentation
 * re-imported from another deck meanwhile, or gone: stops; past its 2-hour budget: gives up (the text stays).
 */
import type { Presentation } from '@ordo/domain';
import { type JobCtx, JobDeferred, type JobHandler } from '../jobs.ts';
import { queueReimport } from './reimport.ts';
import type { PptxDeps } from './shared.ts';

export const PPTX_FINISH = 'pptx-finish';
/** The finish job's whole budget from its queueing. */
export const FINISH_BUDGET_MS = 2 * 60 * 60_000;
/** How long a held finish job waits before it asks again. */
export const FINISH_HOLD_MS = 60_000;

export type PptxFinishPayload = {
  presentationId: string;
  hash: string;
  queuedAt: number;
  deferrals?: number;
};
export type PptxFinishResult =
  | { queued: string; slides: number }
  | { done: 0 }
  | { stopped: 'gone' | 'another deck' | 'budget' };

/** The slides of `p` from deck `hash` that only kept their text because the import's time ran out. */
export function rescuedSlideIds(p: Presentation, hash: string): string[] {
  const out: string[] = [];
  for (const sec of p.sections)
    for (const sl of sec.slides)
      if (sl.pptx?.fileId === hash && sl.pptx.missing?.includes('slide')) out.push(sl.id);
  return out;
}

/** Queue the finish job of an import (the native job calls it after version 1 when time ran out and the switch is on). */
export function queueFinish(
  deps: Pick<PptxDeps, 'jobs'>,
  presentationId: string,
  hash: string,
  now = Date.now(),
) {
  return deps.jobs.enqueue(
    PPTX_FINISH,
    { presentationId, hash, queuedAt: now } satisfies PptxFinishPayload,
    'light',
  );
}

export function finishJob(
  deps: Pick<PptxDeps, 'jobs' | 'lib' | 'locked'>,
  env: { holding: () => boolean; now?: () => number },
): JobHandler<PptxFinishPayload> {
  const now = env.now ?? Date.now;
  return async (ctx: JobCtx<PptxFinishPayload>): Promise<PptxFinishResult> => {
    const pl = ctx.payload;
    if (now() - pl.queuedAt > FINISH_BUDGET_MS) return { stopped: 'budget' };
    const p = deps.lib.presentations.get(pl.presentationId);
    if (!p) return { stopped: 'gone' };
    const src = p.source as { fileId?: string } | undefined;
    if (src?.fileId !== undefined && src.fileId !== pl.hash) return { stopped: 'another deck' };
    if (env.holding() || deps.locked(pl.presentationId)) {
      ctx.setPayload({ ...pl, deferrals: (pl.deferrals ?? 0) + 1 });
      throw new JobDeferred(FINISH_HOLD_MS, 'waiting: a service is live; the import finishes after it');
    }
    const ids = rescuedSlideIds(p, pl.hash);
    if (!ids.length) return { done: 0 };
    const job = queueReimport(deps, pl.presentationId, pl.hash, { slideIds: ids }, PPTX_FINISH);
    ctx.log(`${ids.length} slide(s) whose conversion ran out of time: re-imported now`);
    return { queued: job.id, slides: ids.length };
  };
}
