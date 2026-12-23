/** A child process that scores decks one at a time, each with its own browser (`reference-run.ts` starts them). */
import type { ReferenceDeck } from './reference.ts';
import { type ReferenceDeckOptions, type ReferenceDeckResult, scoreReferenceDeck } from './reference-deck.ts';
import { Pro7HeadlessRenderer } from './renderer.ts';

export type WorkerJob = { deck: ReferenceDeck; opts: ReferenceDeckOptions };
export type WorkerReply = { result: ReferenceDeckResult } | { error: string };

const renderer = Pro7HeadlessRenderer.open();
// Reported by the first job; without this an early failure would end the process unexplained.
renderer.catch(() => undefined);

process.on('message', async (job: WorkerJob) => {
  let reply: WorkerReply;
  try {
    reply = { result: await scoreReferenceDeck(await renderer, job.deck, job.opts) };
  } catch (err) {
    reply = { error: err instanceof Error ? (err.stack ?? err.message) : String(err) };
  }
  process.send!(reply);
});
process.on('disconnect', async () => {
  await renderer.then((r) => r.close()).catch(() => undefined);
  process.exit(0);
});
