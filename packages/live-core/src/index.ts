/*
 * The rules of a running service that whoever runs it follows (design/40 §2): the hub (`apps/hub/src/live.ts`) and Booth
 * without the hub (`apps/operator/src/lib/liveCore.ts`). What an event does is the reducer's (`@ordo/live-state`); here is
 * which events are taken, at what time, and when a loop moves on. No storage, no sockets, no timers of its own.
 * `apps/hub/test/live-parity.test.ts` runs the same services through both.
 */
export * from './loopClock.ts';
export * from './rules.ts';
