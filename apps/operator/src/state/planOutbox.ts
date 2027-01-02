import { ApiFailure, api } from '@ordo/client';
import { type Plan, deckIdsOf } from '@ordo/domain';
import { ACCOUNT_CODES } from '@ordo/protocol';
import { create } from 'zustand';
import { same } from '../lib/jsonEqual.ts';
import { type LeftOutItem, leftOutItems } from '../lib/leftOut.ts';
import { type BandClash, clashField, clashValue, mergePlans, withMine } from '@ordo/domain';
import { addSent, sentToKeep } from '../lib/sent.ts';
import { journalPut, journalRemove } from './draftJournal.ts';
import { upsertLocal, useLibrary } from './library.ts';
import { askIfRefused } from './session.ts';
import { errorText, toast } from './toasts.ts';
import { removeUnsaved, upsertUnsaved } from './unsaved.ts';

export type PlanOutboxEntry = {
  id: string;
  baseRev: number;
  /** What the draft was made from; absent for one an older build left. */
  base?: Plan;
  draft: Plan;
  /** Sent without an answer: when the hub has one of them, it is ours and not another computer's. */
  sent?: Plan[];
  status: 'pending' | 'saving' | 'error';
  error?: string;
  /**
   * The hub refused the save: these decks are new in the plan and Booth does not have them (design/34 §4.4). It would
   * refuse it again, so nothing is sent until they are in Booth or out of the draft.
   */
  refused?: string[];
};

type PlanOutboxState = {
  entries: Record<string, PlanOutboxEntry>;
};

export const usePlanOutbox = create<PlanOutboxState>(() => ({ entries: {} }));

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, Promise<boolean>>();

function planContent(p: Plan): Omit<Plan, 'rev' | 'createdAt' | 'updatedAt'> {
  const {
    rev: _r,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = p as Plan & {
    createdAt?: unknown;
    updatedAt?: unknown;
  };
  return rest;
}

const deckIds = (p: Plan | undefined): Set<string> => new Set(deckIdsOf(p));

/** Of the decks the hub refused, those the draft still names and Booth still does not have. */
function stillRefused(entry: Pick<PlanOutboxEntry, 'draft' | 'refused'>): string[] {
  if (!entry.refused) return [];
  const named = deckIds(entry.draft);
  const here = new Set(useLibrary.getState().data.presentations.map((p) => p.id));
  return entry.refused.filter((id) => named.has(id) && !here.has(id));
}

/** The items that keep a plan from being saved, for the page to name and to offer what can be done. */
export function refusedItems(entry: PlanOutboxEntry | undefined): LeftOutItem[] {
  if (!entry?.refused) return [];
  const refused = new Set(stillRefused(entry));
  return leftOutItems(entry.draft, [], () => ({ why: 'not_shared' })).filter((l) => refused.has(l.deck));
}

export function refusedText(items: readonly LeftOutItem[]): string {
  const places = items.map((l) => l.place).join('; ');
  return `The plan is not saved: ${places} ${items.length === 1 ? 'is' : 'are'} not shared with Booth.`;
}

/** Once the refused decks have come into Booth, the plan that waits for them is saved. */
let watching: (() => void) | undefined;
function watchForDecks(): void {
  watching ??= useLibrary.subscribe((s, was) => {
    if (s.data.presentations === was.data.presentations) return;
    const waiting = Object.values(usePlanOutbox.getState().entries).filter((e) => e.refused);
    if (!waiting.length) {
      watching?.();
      watching = undefined;
    }
    const before = new Set(was.data.presentations.map((p) => p.id));
    const came = s.data.presentations.filter((p) => !before.has(p.id)).map((p) => p.id);
    for (const e of waiting)
      if (came.some((id) => e.refused?.includes(id)) && !stillRefused(e).length) void flushPlan(e.id);
  });
}

function syncOutboxRegistry(entry: PlanOutboxEntry | undefined, id: string): void {
  const regKey = `plan:${id}`;
  if (!entry) {
    removeUnsaved(regKey);
    journalRemove(regKey);
    return;
  }
  upsertUnsaved({
    key: regKey,
    kind: 'plan',
    id,
    label: `Plan: ${entry.draft.name || 'Untitled'}`,
    route: { name: 'plans', id },
    saving: entry.status === 'saving',
    debouncePending: entry.status !== 'error',
    error: entry.error,
    save: () => saveAsked(id),
    discard: () => discardPlanDraft(id),
  });
  journalPut(regKey, {
    kind: 'plan',
    id,
    baseRev: entry.baseRev,
    base: entry.base,
    draft: entry.draft,
    sent: sentToKeep(entry.sent),
    updatedAt: Date.now(),
  });
}

export function updatePlanDraft(basePlan: Plan, fn: (p: Plan) => Plan): void {
  const id = basePlan.id;
  const cur = usePlanOutbox.getState().entries[id];
  const prev = cur?.draft ?? basePlan;
  const baseRev = cur?.baseRev ?? basePlan.rev;
  const next = fn(prev);
  const remote = useLibrary.getState().data.plans.find((p) => p.id === id) ?? basePlan;
  // While something was sent without an answer, the hub may have that and not what the library here says.
  if (same(planContent(next), planContent(remote)) && cur?.status !== 'saving' && !cur?.sent?.length) {
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
    usePlanOutbox.setState((s) => {
      if (!(id in s.entries)) return s;
      const entries = { ...s.entries };
      delete entries[id];
      return { entries };
    });
    syncOutboxRegistry(undefined, id);
    return;
  }
  const refused = cur?.refused ? stillRefused({ draft: next, refused: cur.refused }) : [];
  const entry: PlanOutboxEntry = {
    id,
    baseRev,
    base: cur ? cur.base : basePlan,
    draft: next,
    sent: cur?.sent,
    status: cur?.status === 'saving' ? 'saving' : refused.length ? 'error' : 'pending',
    ...(refused.length ? { refused, error: cur?.error } : {}),
  };
  usePlanOutbox.setState((s) => ({
    entries: { ...s.entries, [id]: entry },
  }));
  syncOutboxRegistry(entry, id);
  const oldTimer = timers.get(id);
  if (oldTimer) clearTimeout(oldTimer);
  if (refused.length) {
    timers.delete(id);
    return;
  }
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      void flushPlan(id);
    }, 600),
  );
}

/** Someone asked for this save: say why nothing is sent, where an autosave stays quiet. */
function saveAsked(id: string): Promise<boolean> {
  const items = refusedItems(usePlanOutbox.getState().entries[id]);
  if (items.length) toast(refusedText(items), 'warn', 8000);
  return flushPlan(id);
}

const noNetwork = (e: unknown): boolean =>
  e instanceof ApiFailure ? e.status === 0 && e.code === 'network' : e instanceof TypeError;
/** What had no connection is sent again by itself: when the network is back, and now and then until it is. */
const AGAIN_MS = 5000;
function saveLater(id: string): void {
  const go = () => {
    clearTimeout(t);
    globalThis.removeEventListener?.('online', go);
    if (timers.get(id) === t) timers.delete(id);
    if (usePlanOutbox.getState().entries[id]?.status === 'error') void flushPlan(id);
  };
  const t = setTimeout(go, AGAIN_MS);
  timers.set(id, t);
  globalThis.addEventListener?.('online', go);
}

/** A save is put together with another computer's at most this many times. */
const MAX_MERGES = 3;

export async function flushPlan(id: string, merges = 0): Promise<boolean> {
  const t = timers.get(id);
  if (t) {
    clearTimeout(t);
    timers.delete(id);
  }
  const running = inFlight.get(id);
  if (running) return running;
  const cur = usePlanOutbox.getState().entries[id];
  if (!cur) return true;
  if (stillRefused(cur).length) return false;

  const task = (async (): Promise<boolean> => {
    const sent = cur.draft;
    const rev = cur.baseRev;
    const { refused: _refused, ...kept } = cur;
    const savingEntry: PlanOutboxEntry = {
      ...kept,
      // Before the answer: the page may be gone by then.
      sent: addSent(cur.sent, sent),
      status: 'saving',
      error: undefined,
    };
    usePlanOutbox.setState((s) => ({ entries: { ...s.entries, [id]: savingEntry } }));
    syncOutboxRegistry(savingEntry, id);
    try {
      const saved = await api<Plan>(`/plans/${id}`, {
        method: 'PUT',
        // Where it is filed is not saved with it, and a hub from before folders would refuse it.
        json: { ...sent, folderId: undefined, rev },
      });
      upsertLocal('plans', saved);
      const after = usePlanOutbox.getState().entries[id];
      // If more edits arrived while PUT was in flight, schedule another flush on the new rev.
      if (after && after.draft !== sent && !same(planContent(after.draft), planContent(saved))) {
        const nextEntry: PlanOutboxEntry = {
          id,
          baseRev: saved.rev,
          base: saved,
          draft: { ...after.draft, rev: saved.rev },
          status: 'pending',
        };
        usePlanOutbox.setState((s) => ({ entries: { ...s.entries, [id]: nextEntry } }));
        syncOutboxRegistry(nextEntry, id);
        inFlight.delete(id);
        return flushPlan(id);
      }
      usePlanOutbox.setState((s) => {
        const entries = { ...s.entries };
        delete entries[id];
        return { entries };
      });
      syncOutboxRegistry(undefined, id);
      return true;
    } catch (e) {
      askIfRefused(e);
      if (e instanceof ApiFailure && e.code === ACCOUNT_CODES.notInBooth) {
        const at = usePlanOutbox.getState().entries[id] ?? cur;
        const entry: PlanOutboxEntry = {
          ...at,
          sent: cur.sent,
          status: 'error',
          error: errorText(e),
          refused: newDecks(sent),
        };
        const items = refusedItems(entry);
        entry.error = items.length ? refusedText(items) : errorText(e);
        usePlanOutbox.setState((s) => ({ entries: { ...s.entries, [id]: entry } }));
        syncOutboxRegistry(entry, id);
        watchForDecks();
        toast(entry.error, 'warn', 8000);
        return false;
      }
      if (e instanceof ApiFailure && e.status === 409) {
        try {
          const fresh = await api<Plan>(`/plans/${id}`);
          upsertLocal('plans', fresh);
          const r = merges < MAX_MERGES ? putTogether(id, fresh) : undefined;
          if (r?.again) {
            inFlight.delete(id);
            const ok = await flushPlan(id, merges + 1);
            if (ok && r.words) toast(r.words, r.lost ? 'warn' : 'ok', 8000);
            if (ok && r.clashes.length) tellClashes(fresh, r.clashes);
            return ok;
          }
          if (r && !r.lost) return true;
          if (r && !r.other) {
            discardPlanDraft(id);
            tellClashes(fresh, r.clashes);
            return true;
          }
          toast(
            'Someone else changed this plan. The latest version is loaded: make your last change again.',
            'warn',
            8000,
          );
          discardPlanDraft(id);
          return false;
        } catch {
          toast('The plan was changed elsewhere, and the latest version could not be loaded.', 'warn', 8000);
        }
      } else {
        if (noNetwork(e)) {
          // Said once: it goes by itself (docs/prd/15 W1.f).
          if (cur.status !== 'error')
            toast('No connection. The plan is saved as soon as there is one: go on.', 'warn');
          saveLater(id);
        } else toast(`Could not save the plan: ${errorText(e)}`, 'error');
      }
      const after = usePlanOutbox.getState().entries[id];
      if (after) {
        const errEntry: PlanOutboxEntry = {
          ...after,
          // Refused is answered.
          ...(e instanceof ApiFailure && e.status > 0 && e.status < 500 ? { sent: cur.sent } : {}),
          status: 'error',
          error: errorText(e),
        };
        usePlanOutbox.setState((s) => ({ entries: { ...s.entries, [id]: errEntry } }));
        syncOutboxRegistry(errEntry, id);
      }
      return false;
    } finally {
      inFlight.delete(id);
    }
  })();

  inFlight.set(id, task);
  return task;
}

/**
 * The draft of plan `id` on top of `fresh`, which another computer saved. `again`: something of it is still to be
 * saved; else the draft is over. Undefined when nothing says what the draft was made from.
 */
function putTogether(
  id: string,
  fresh: Plan,
): { again: boolean; lost: boolean; other: boolean; clashes: BandClash[]; words?: string } | undefined {
  const entry = usePlanOutbox.getState().entries[id];
  if (!entry?.base) return undefined;
  const ours = !!entry.sent?.some((x) => same(planContent(x), planContent(fresh)));
  const { merged, lost, other, clashes } = ours
    ? { merged: { ...entry.draft, rev: fresh.rev }, lost: false, other: false, clashes: [] }
    : mergePlans(entry.base, entry.draft, fresh);
  if (same(planContent(merged), planContent(fresh))) {
    if (!lost) discardPlanDraft(id);
    return { again: false, lost, other, clashes };
  }
  const { refused: _r, error: _e, sent: _s, ...kept } = entry;
  const next: PlanOutboxEntry = {
    ...kept,
    base: fresh,
    baseRev: fresh.rev,
    draft: merged,
    status: 'pending',
  };
  usePlanOutbox.setState((s) => ({ entries: { ...s.entries, [id]: next } }));
  syncOutboxRegistry(next, id);
  const words = other
    ? 'The plan was also changed on another device. Your other changes were kept, but where both versions changed the same item, the other version was kept.'
    : 'Saved and merged with changes made on another device.';
  return { again: true, lost, other, clashes, ...(ours || (lost && !other) ? {} : { words }) };
}

/** Both set the same thing for the band: both read it, and either can be taken with one press (prd/16 CO-1). */
function tellClashes(saved: Plan, clashes: readonly BandClash[]): void {
  const title = (item: string) => {
    const it = saved.items.find((x) => x.id === item);
    const deck = it?.kind === 'presentation' ? it.presentationId : undefined;
    return useLibrary.getState().data.presentations.find((p) => p.id === deck)?.title ?? 'A song';
  };
  const words = clashes.map(
    (c) =>
      `${title(c.item)}: you set ${clashField(c)} to “${clashValue(c.mine)}”, and somebody else to “${clashValue(c.theirs)}”.`,
  );
  toast(`${words.join(' ')} Theirs is there now.`, 'warn', 30_000, {
    label: 'Take mine',
    run: () =>
      updatePlanDraft(useLibrary.getState().data.plans.find((p) => p.id === saved.id) ?? saved, (p) =>
        withMine(p, clashes),
      ),
  });
}

/** The decks a refused save names and no saved plan does: the hub refused one of them, what is saved may stay. */
function newDecks(sent: Plan): string[] {
  const before = new Set(useLibrary.getState().data.plans.flatMap((p) => [...deckIds(p)]));
  return [...deckIds(sent)].filter((id) => !before.has(id));
}

export function discardPlanDraft(id: string): void {
  const t = timers.get(id);
  if (t) {
    clearTimeout(t);
    timers.delete(id);
  }
  usePlanOutbox.setState((s) => {
    if (!(id in s.entries)) return s;
    const entries = { ...s.entries };
    delete entries[id];
    return { entries };
  });
  syncOutboxRegistry(undefined, id);
}

export function restorePlanDraftFromJournal(
  id: string,
  baseRev: number,
  draft: Plan,
  base?: Plan,
  sent?: Plan[],
): void {
  const remote = useLibrary.getState().data.plans.find((p) => p.id === id);
  if (!remote || same(planContent(draft), planContent(remote))) {
    journalRemove(`plan:${id}`);
    return;
  }
  const entry: PlanOutboxEntry = {
    id,
    baseRev,
    base,
    draft,
    sent,
    status: 'error',
    error: 'the page closed before it was sent',
  };
  usePlanOutbox.setState((s) => ({
    entries: { ...s.entries, [id]: entry },
  }));
  syncOutboxRegistry(entry, id);
}

export function resetPlanOutboxForTests(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  watching?.();
  watching = undefined;
  inFlight.clear();
  for (const id of Object.keys(usePlanOutbox.getState().entries)) {
    removeUnsaved(`plan:${id}`);
    journalRemove(`plan:${id}`);
  }
  usePlanOutbox.setState({ entries: {} });
}
