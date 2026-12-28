import { api, ApiFailure } from '@ordo/client';
import type { ServiceFixesRes } from '@ordo/protocol';
import type { FixesChange, Waiting, WaitingList } from './waiting.ts';

/*
 * What waits goes to the hub (design/40 §5): oldest first, one after the other, while no service runs here. Each keeps its
 * place in the list until the hub has said that it has it, so what is cut off is sent again, and the hub takes it once.
 */

export type SendDeps = {
  list: WaitingList;
  /** Whether the hub is there and no service runs here. Asked before each one. */
  may(): boolean;
  now(): number;
  log(level: 'info' | 'warn', text: string): void;
  toast(text: string, kind: 'warn' | 'error'): void;
};

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The hub will never take it as it is: said once, and let go of. */
const never = (e: unknown): boolean => e instanceof ApiFailure && [400, 413, 422].includes(e.status);

export async function sendWaiting(d: SendDeps): Promise<void> {
  const tried = new Set<string>();
  for (;;) {
    if (!d.may()) return;
    const next = d.list.list.find(
      (w): w is FixesChange => w.kind === 'fixes' && w.state === 'waiting' && !tried.has(w.id),
    );
    if (!next) return;
    tried.add(next.id);
    try {
      const done = await sendFixes(next);
      await settle(d, next.id, done);
      if (done.state === 'left-out')
        d.toast(
          `Somebody else changed “${next.title}” while this computer was away. Their words stay; look at yours in Changes for the hub.`,
          'warn',
        );
    } catch (e) {
      if (!never(e)) {
        d.log('warn', `changes made here wait for the hub: ${said(e)}`);
        return;
      }
      d.log('warn', `the hub cannot take a change made here: ${said(e)}`);
      d.toast(`The changes made live could not be saved: ${said(e)}`, 'error');
      await settle(d, next.id, { state: 'confirmed' });
    }
  }
}

async function sendFixes(w: FixesChange): Promise<Partial<FixesChange>> {
  const r = await api<ServiceFixesRes | undefined>('/service-fixes', { method: 'POST', json: w.fixes });
  const left = (r?.left ?? []).filter((x) => x.why === 'changed' && x.texts.length);
  return left.length ? { state: 'left-out', left } : { state: 'confirmed' };
}

const settle = (d: SendDeps, id: string, done: Partial<FixesChange>): Promise<void> =>
  d.list.update((l) => l.map((w) => (w.id === id ? ({ ...w, ...done, at: d.now() } as Waiting) : w)));
