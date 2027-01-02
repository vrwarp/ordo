import { api, ApiFailure, DEMO } from '@ordo/client';
import type { Job } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { loadLibrary, useLibrary } from '../state/library.ts';

/** Not this person's to follow (design/34 §6), or not there any more: asking again brings the same answer. */
export const jobGone = (e: unknown): boolean =>
  e instanceof ApiFailure && (e.status === 403 || e.status === 404);

/** Follow a hub job: library.delta 'job' changes when the hub sends them, polling otherwise. */
export function useJob(id: string | undefined): Job | undefined {
  const fromDelta = useLibrary((s) => (id ? s.data.jobs[id] : undefined));
  const [polled, setPolled] = useState<Job>();
  useEffect(() => {
    if (!id) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = await api<Job>(`/jobs/${id}`);
        if (!alive) return;
        setPolled(j);
        if (j.state === 'done' || j.state === 'failed') {
          // The GitHub Pages demo has no hub socket to announce what the job created: fetch the library.
          if (DEMO && j.state === 'done') loadLibrary();
          return;
        }
      } catch (e) {
        if (jobGone(e)) return;
      }
      if (alive) timer = setTimeout(tick, 1500);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id]);
  if (!fromDelta) return polled;
  if (!polled) return fromDelta;
  return fromDelta.updatedAt >= polled.updatedAt ? fromDelta : polled;
}

/** The job when it ended. A hub that does not answer for a while is asked again. */
export async function jobEnd(
  id: string,
  tell: (j: Job) => void,
  get: (path: string) => Promise<Job> = (path) => api<Job>(path),
  everyMs = 600,
): Promise<Job> {
  let misses = 0;
  for (;;) {
    try {
      const j = await get(`/jobs/${id}`);
      misses = 0;
      tell(j);
      if (j.state === 'done' || j.state === 'failed') return j;
    } catch (e) {
      if (jobGone(e)) throw new Error('Reading this file was interrupted. Choose it again.');
      if (++misses > 20) throw e;
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

export function jobResultPresentationId(j: Job | undefined): string | undefined {
  const r = j?.result as { presentationId?: string; presentationIds?: string[] } | undefined;
  return r?.presentationId ?? r?.presentationIds?.[0];
}
