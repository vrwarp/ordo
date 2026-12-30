/**
 * Request context the hub carries through a request's continuations (design/28 P0).
 *
 * `pacedScope`: true while a capped session's request runs (routeKit.ts `routeFn` runs the handler inside it), so
 * a heavy job queued anywhere down that request (an upload's transcode, a PowerPoint follow-up a save queues) is
 * held while a service is live (design/28 §10 items 8 and 11). The job queue runs each job's handler in its own
 * job's scope, so a pump started inside a capped request never marks another session's jobs.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export const pacedScope = new AsyncLocalStorage<boolean>();

/** Is the current continuation part of a capped request (or of a job one queued)? */
export function inPacedScope(): boolean {
  return pacedScope.getStore() === true;
}

/**
 * Whose a deck, folder, media item or job is when it is made (design/34 §4.2): `owner` a person (private to them), or
 * the church's, shared with `booth` and `everyone` in Decks as set.
 */
export type Maker = { owner: string | null; booth: boolean; everyone: boolean };

/**
 * The maker of the request being served, or of the request that queued the job being run, carried like `pacedScope` (the
 * library process only). A hub with accounts refuses to make an item outside it (`AccessStore.made`), so a path that lost it
 * fails loudly and never makes a private import public.
 */
export const makerScope = new AsyncLocalStorage<Maker>();
