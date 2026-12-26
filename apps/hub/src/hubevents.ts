/**
 * Events only the hub makes (`HUB_ONLY_EVENTS`, packages/protocol): the live loop applies them, a client never sends
 * them (POST /live/events and a socket refuse `prerender.add`). Shared by the one-process hub and the live process.
 */
import { LiveEvent } from '@ordo/domain';
import { slideFor } from '@ordo/live-state';
import type { Logger } from 'pino';
import type { LiveService } from './live.ts';

/**
 * Apply a `prerender.add` the library announced (design/29 §1.7): a picture of a key of the running service. The
 * reducer ignores a key that is not in the service's `prerenderKeys` or a slide it does not have, but every event
 * costs a seq, so both are checked here first: a stray or stale message applies nothing and moves nothing.
 * Returns the seq it took, or undefined when it applied nothing. A write that fails (the data folder's disk is full)
 * does not stop it: `apply` takes the picture in memory (ADR 0019). Anything else `apply` raises is caught here and
 * applies nothing: the live process calls this from the supervisor's message handler, where an exception ends the
 * process in the middle of a service (the picture stays in the library; the service draws the slide live, as it
 * would without the picture).
 */
export function applyHubEvent(
  live: LiveService,
  raw: unknown,
  log?: Pick<Logger, 'warn'>,
): number | undefined {
  const parsed = LiveEvent.safeParse(raw);
  if (!parsed.success || parsed.data.k !== 'prerender.add') return undefined;
  const e = parsed.data;
  const s = live.state;
  if (s.mode !== 'live' || !s.resolved?.prerenderKeys?.includes(e.key)) return undefined;
  if (!slideFor(s, e.presentationId, e.slideId)) return undefined;
  // A picture the service already has (a baker's retry answered with the stored file): the
  // reducer would drop and re-append it, spending a seq and a journal row for nothing.
  const same = (p: { presentationId: string; slideId: string; key: string; size: number }) =>
    p.presentationId === e.presentationId && p.slideId === e.slideId && p.key === e.key && p.size === e.size;
  if (s.prerendered?.some((p) => same(p) && p.file === e.file)) return undefined;
  if (s.resolved.prerenders?.some((r) => same(r) && r.file === e.file && !r.standby)) return undefined;
  try {
    return live.apply(e);
  } catch (err) {
    log?.warn(
      { err: (err as Error).message },
      'a snapshot of the running service could not be journaled; the service continues without it',
    );
    return undefined;
  }
}
