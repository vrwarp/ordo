import { api, DEMO } from '@ordo/client';
import { type Plan, type Presentation, deckIdsOf, decksOf } from '@ordo/domain';
import type { PlanCheckRes } from '@ordo/protocol';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { MissingDeck } from '../lib/leftOut.ts';
import type { LateChange, WaitingDraft } from '../lib/waitingDrafts.ts';
import { useLibrary } from './library.ts';
import { useLive } from './live.ts';
import { useOwnDecks } from './ownDecks.ts';
import { usePlanOutbox } from './planOutbox.ts';

/**
 * Why a plan's decks are not in Booth (design/34 §4.4). The page knows by itself that a deck is missing: it is not in
 * its library. Only the hub knows whether the deck was taken out of Booth or deleted, and whether it belongs to whoever is
 * signed in. It is asked when a deck goes missing, not at every change, and never on a hub without accounts.
 */
type Entry = {
  /** The missing decks it was asked about (`missingKey`). */
  key: string;
  at: number;
  /** The answer, by deck; absent: on its way, or it failed. */
  decks?: Record<string, MissingDeck>;
  failed?: true;
};

export const usePlanChecks = create<Record<string, Entry>>(() => ({}));

/** A deck may be deleted after it was taken out of Booth, and nobody tells Booth: an old answer is asked for again. */
const FRESH_MS = 60_000;

/** The decks a plan names that are not here, as one string; empty: none. */
export function missingKey(
  plan: Pick<Plan, 'items'> | undefined,
  presentations: readonly Pick<Presentation, 'id'>[],
): string {
  if (!plan) return '';
  const here = new Set(presentations.map((p) => p.id));
  return deckIdsOf(plan)
    .filter((id) => !here.has(id))
    .sort()
    .join(' ');
}

const set = (id: string, e: Entry | undefined) =>
  usePlanChecks.setState((s) => {
    const { [id]: _was, ...rest } = s;
    return e ? { ...rest, [id]: e } : rest;
  }, true);

/** Whose changes to a deck wait outside it, by plan (design/28 §17.4); warned of, and never in the way. */
export const usePlanDrafts = create<Record<string, readonly WaitingDraft[]>>(() => ({}));
const NONE: readonly WaitingDraft[] = [];

/** What phones changed in a plan's decks and songs in the last day. */
export const usePlanLate = create<Record<string, readonly LateChange[]>>(() => ({}));
const NO_LATE: readonly LateChange[] = [];
export const useLateChanges = (id: string): readonly LateChange[] => usePlanLate((s) => s[id] ?? NO_LATE);

const setDrafts = (id: string, { drafts, late }: PlanCheckRes) => {
  usePlanDrafts.setState({ [id]: drafts?.length ? drafts : NONE });
  usePlanLate.setState({ [id]: late?.length ? late : NO_LATE });
};

async function askChanges(id: string): Promise<void> {
  try {
    setDrafts(id, await api<PlanCheckRes>(`/plans/${encodeURIComponent(id)}/check`));
  } catch {
    /* the warning is a help: a hub that does not answer has other lines */
  }
}

/**
 * Ask which decks of a saved plan have changes waiting, before Go live. Never throws: without an answer the last one
 * stays. A hub without accounts keeps no drafts, and Go live asks it nothing.
 */
export async function askPlanDrafts(id: string): Promise<void> {
  if (useLibrary.getState().data.access) await askChanges(id);
}

/** For the pages that show a plan before its service: asked when it opens or changes, and once a minute. */
export function useWaitingDrafts(plan: Plan | undefined): readonly WaitingDraft[] {
  const id = plan?.id;
  const rev = plan?.rev;
  const connected = useLive((s) => s.hubConnected);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a saved change of the plan is asked about again
  useEffect(() => {
    if (DEMO || !id || !connected) return;
    void askChanges(id);
    const timer = setInterval(() => void askChanges(id), FRESH_MS);
    return () => clearInterval(timer);
  }, [id, rev, connected]);
  return usePlanDrafts((s) => (id && s[id]) || NONE);
}

/** Ask the hub about one saved plan. Never throws: without an answer the item still shows that it is missing. */
export async function askPlanCheck(id: string): Promise<void> {
  const { plans, presentations } = useLibrary.getState().data;
  const stored = plans.find((p) => p.id === id);
  const key = missingKey(stored, presentations);
  if (!stored || !key) return set(id, undefined);
  const was = usePlanChecks.getState()[id];
  const entry: Entry = {
    key,
    at: Date.now(),
    ...(was?.key === key && was.decks ? { decks: was.decks } : {}),
  };
  set(id, entry);
  try {
    const said = await api<PlanCheckRes>(`/plans/${encodeURIComponent(id)}/check`);
    setDrafts(id, said);
    const deckOf = new Map(stored.items.flatMap(decksOf).map((d) => [d.id, d.presentationId]));
    const decks: Record<string, MissingDeck> = {};
    for (const m of said.missing) {
      const deck = deckOf.get(m.itemId);
      if (deck)
        decks[deck] = {
          why: m.why,
          ...(m.yours ? { yours: true } : {}),
          ...(m.owner ? { owner: m.owner } : {}),
          ...(m.restore ? { restore: m.restore } : {}),
        };
    }
    if (usePlanChecks.getState()[id] === entry) set(id, { key, at: Date.now(), decks });
  } catch {
    if (usePlanChecks.getState()[id] === entry) set(id, { ...entry, failed: true });
  }
}

/** After a failed answer: soon, as the library process is back within seconds of a stop, then less often. */
const AGAIN_FIRST_MS = 5_000;
const AGAIN_LAST_MS = 60_000;

/**
 * Ask again for as long as the answer about a plan fails, until the returned function is called. A page that has the
 * hub's connection hears nothing when only the library process was away, and would say "Missing presentation" for good.
 */
export function askWhileFailed(id: string): () => void {
  let wait = AGAIN_FIRST_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitsFor: Entry | undefined;
  const look = () => {
    const entry = usePlanChecks.getState()[id];
    if (entry === waitsFor) return;
    clearTimeout(timer);
    waitsFor = entry;
    if (entry?.decks && !entry.failed) wait = AGAIN_FIRST_MS;
    if (!entry?.failed) return;
    timer = setTimeout(() => void askPlanCheck(id), wait);
    wait = Math.min(wait * 2, AGAIN_LAST_MS);
  };
  const off = usePlanChecks.subscribe(look);
  look();
  return () => {
    off();
    clearTimeout(timer);
  };
}

/** Whether the hub should be asked now: something is missing, and this was not asked already. */
export function shouldAsk(key: string, was: Entry | undefined, now = Date.now()): boolean {
  if (!key) return !!was;
  return !was || was.key !== key || !!was.failed || now - was.at > FRESH_MS;
}

/**
 * What is known about a deck that is not in the library: the hub's answer about the saved plan, or, for a deck the
 * hub has just refused to save in it, that refusal.
 */
export function missingDeck(
  deck: string,
  entry: Pick<Entry, 'decks'> | undefined,
  refused?: readonly string[],
  own?: readonly { id: string }[],
): MissingDeck {
  const said = entry?.decks?.[deck];
  if (said) return said;
  if (!refused?.includes(deck)) return {};
  return { why: 'not_shared', ...(own?.some((d) => d.id === deck) ? { yours: true } : {}) };
}

/**
 * For the pages that show a plan: what to say about a deck that is not here. Undefined on a hub without accounts,
 * which shows a missing presentation as before.
 */
export function useMissingDecks(
  planId: string | undefined,
): ((deck: string) => MissingDeck | undefined) | undefined {
  const on = useLibrary((s) => !!s.data.access);
  const key = useLibrary((s) =>
    s.data.access && planId
      ? missingKey(
          s.data.plans.find((p) => p.id === planId),
          s.data.presentations,
        )
      : '',
  );
  const connected = useLive((s) => s.hubConnected);
  const entry = usePlanChecks((s) => (planId ? s[planId] : undefined));
  // Asked when the page opens, when what is missing changes, when the hub is back and after a failure; never because an
  // answer came.
  useEffect(() => {
    if (!on || !planId || !connected) return;
    if (shouldAsk(key, usePlanChecks.getState()[planId])) void askPlanCheck(planId);
    if (key) return askWhileFailed(planId);
  }, [on, planId, key, connected]);
  const refused = usePlanOutbox((s) => (planId ? s.entries[planId]?.refused : undefined));
  const own = useOwnDecks((s) => s.list);
  return useMemo(
    () => (on ? (deck: string) => missingDeck(deck, entry, refused, own) : undefined),
    [on, entry, refused, own],
  );
}
