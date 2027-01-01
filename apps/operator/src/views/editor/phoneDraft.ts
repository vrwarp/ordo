import { ApiFailure } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import type { DeckDraft } from '@ordo/protocol';
import { create } from 'zustand';
import { draftPutIn, dropDraftOnHub, getDraft, keepsDrafts, putDraft } from '../../state/deckDrafts.ts';
import { type HubDraftStamp, journalDrop, journalLeftBehind, ownKey } from '../../state/draftJournal.ts';
import { takenUp } from '../../state/draftsHere.ts';
import { useLocks } from '../../state/slideLocks.ts';
import { errorText, toast } from '../../state/toasts.ts';
import {
  discardPresentationById,
  enterPresentation,
  putsInDraft,
  restorePresentationDraftFromJournal,
  savePresentationById,
  setAutoSave,
  setDraftWaits,
  stampDraft,
  unsavedOf,
} from './editorStore.ts';
import { secondWords } from './useDeckEditing.ts';

/**
 * Editing on a phone (design/28 §17.4, ADR 0030): a change waits as this person's draft, on the hub within a second or
 * two and on this phone at once, and goes into the deck with Done and with nothing else. Without an account the draft is
 * on this phone only.
 */

/** The hub gets a draft this long after the last change. */
export const DRAFT_MS = 1500;
/** And again after it did not take one. */
const RETRY_MS = 8000;

type Held = {
  /** The draft on the hub ours goes on from; 0: none. */
  rev: number;
  /** What the hub has of it. */
  sent?: Presentation;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
  /** The hub said no to this one: not sent again until it is changed. */
  refused?: Presentation;
};
const held = new Map<string, Held>();
const of = (id: string): Held => {
  let h = held.get(id);
  if (!h) held.set(id, (h = { rev: 0 }));
  return h;
};

/** Where the draft of a deck is, for the line over it. `why`: what the hub said when it did not take it. */
export type DraftPlace = { at: 'hub' | 'going' | 'here'; why?: string };
export const useDraftPlace = create<Record<string, DraftPlace>>(() => ({}));
const place = (id: string, p: DraftPlace) => {
  const was = useDraftPlace.getState()[id];
  if (was?.at !== p.at || was.why !== p.why) useDraftPlace.setState({ [id]: p });
};

/** From here on this page keeps drafts and saves nothing by itself. */
export function waitsForDone(): void {
  setAutoSave({
    by: () => useLocks.getState().name,
    onSecond: (s) => toast(secondWords(s), 'warn', 12_000),
  });
  setDraftWaits({
    flush,
    done,
    safe: async (id) => {
      await flush(id);
      return keepsDrafts() && unsavedOf(id)?.draft === of(id).sent;
    },
    stamp: (id) => {
      const h = held.get(id);
      return h && { rev: h.rev, same: !!h.sent && unsavedOf(id)?.draft === h.sent };
    },
  });
}

/** The page saves as it did before `waitsForDone`; what waits stays, unsaved. */
export function endsWaiting(): void {
  setDraftWaits(undefined);
  setAutoSave(undefined);
}

function arm(id: string, ms: number): void {
  const h = of(id);
  clearTimeout(h.timer);
  h.timer = setTimeout(() => void flush(id), ms);
}

/** The draft changed (or everything was undone): the hub is told soon. */
export function draftChanged(id: string): void {
  if (!keepsDrafts()) {
    place(id, { at: 'here' });
    return;
  }
  const h = of(id);
  const now = unsavedOf(id);
  if (now?.dirty ? now.draft === h.sent || now.draft === h.refused : !h.rev) return;
  place(id, { at: 'going' });
  arm(id, DRAFT_MS);
}

/** Hand the hub what it does not have yet of a deck's draft; one at a time. */
export async function flush(id: string): Promise<void> {
  const h = of(id);
  clearTimeout(h.timer);
  h.timer = undefined;
  if (h.running) await h.running;
  if (h.running) return h.running;
  h.running = send(id, h).finally(() => {
    h.running = undefined;
  });
  return h.running;
}

async function send(id: string, h: Held): Promise<void> {
  if (!keepsDrafts()) return;
  const s = unsavedOf(id);
  if (!s?.base || !s.draft) return;
  // A save runs: what is left after it is told then.
  if (s.saving) return arm(id, DRAFT_MS);
  try {
    if (!s.dirty) {
      if (h.rev) await dropDraftOnHub(id, h.rev);
      held.set(id, { rev: 0 });
      return;
    }
    if (s.draft === h.sent) return;
    const sent = s.draft;
    const r = await putDraft(id, {
      baseRev: s.base.rev,
      base: s.base,
      draft: sent,
      draftRev: h.rev,
      ...(s.slideId ? { slideId: s.slideId } : {}),
    });
    if (r === 'changed') {
      await joined(id, h);
      return arm(id, 0);
    }
    h.rev = r.draftRev;
    h.sent = sent;
    h.refused = undefined;
    stampDraft(id);
    if (unsavedOf(id)?.draft === sent) place(id, { at: 'hub' });
    else arm(id, DRAFT_MS);
  } catch (e) {
    const no = e instanceof ApiFailure && e.status >= 400 && e.status < 500 && e.status !== 401;
    if (no) h.refused = s.draft;
    place(id, { at: 'here', ...(no ? { why: errorText(e) } : {}) });
    if (!no) arm(id, RETRY_MS);
  }
}

/** Another device of theirs saved the draft meanwhile: both are kept, as when two people change a deck. */
async function joined(id: string, h: Held): Promise<void> {
  const d = await getDraft(id);
  // Both go on from what the hub had of ours last, when it had any.
  const from = h.sent ?? d?.base;
  h.rev = d?.draftRev ?? 0;
  h.sent = undefined;
  if (d && from) restorePresentationDraftFromJournal(id, from, d.draft);
}

type Local = { base: Presentation; draft: Presentation; hub?: HubDraftStamp };
/**
 * Which draft a deck opens with: the one an earlier page load left on this phone, the hub's, or both put together. `hub`
 * undefined: it could not be asked, null: it has none. One the hub had as it is here and has no more was put in, or
 * discarded, on another device.
 */
export function whichDraft(
  local: Local | undefined,
  hub: DeckDraft | null | undefined,
): 'local' | 'hub' | 'both' | 'none' {
  if (!local) return hub ? 'hub' : 'none';
  if (hub === undefined) return 'local';
  if (hub === null) return local.hub?.same && local.hub.rev ? 'none' : 'local';
  if (local.hub?.rev === hub.draftRev) return 'local';
  return local.hub?.same ? 'hub' : 'both';
}

/** Open a deck with this person's draft in it, if one waits. */
export async function openWithDraft(id: string, fallback?: Presentation): Promise<void> {
  await enterPresentation(id, fallback);
  // Left and opened again on this page: all of it is here.
  if (unsavedOf(id)?.dirty && held.has(id)) return draftChanged(id);
  const [left, hub] = await Promise.all([
    journalLeftBehind().catch(() => []),
    keepsDrafts()
      ? getDraft(id).then(
          (d) => d ?? null,
          () => undefined,
        )
      : Promise.resolve(null),
  ]);
  const mine = left
    .filter((d) => d.entry.kind === 'presentation' && d.entry.id === id && !ownKey(d))
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);
  const entry = mine[0]?.entry;
  const local = entry?.kind === 'presentation' ? entry : undefined;
  const use = whichDraft(local, hub);
  const h = of(id);
  if (use === 'hub' || use === 'both') {
    restorePresentationDraftFromJournal(id, hub!.base, hub!.draft, hub!.slideId);
    h.rev = hub!.draftRev;
    h.sent = unsavedOf(id)?.dirty ? unsavedOf(id)?.draft : undefined;
  }
  if (local && (use === 'local' || use === 'both')) {
    restorePresentationDraftFromJournal(id, local.base, local.draft, local.slideId, local.ui, local.sent);
    if (use === 'local') {
      h.rev = hub?.draftRev ?? 0;
      h.sent = local.hub?.same && h.rev ? unsavedOf(id)?.draft : undefined;
    }
  }
  for (const d of mine) journalDrop(d);
  takenUp(id);
  if (unsavedOf(id)?.dirty && h.sent && unsavedOf(id)?.draft === h.sent) {
    stampDraft(id);
    place(id, { at: 'hub' });
  } else draftChanged(id);
}

/** Done: the changes go into the deck, and nothing waits any more. False: they still wait, and it was said why. */
export async function done(id: string): Promise<boolean> {
  const h = of(id);
  clearTimeout(h.timer);
  if (h.running) await h.running;
  clearTimeout(h.timer);
  if (!unsavedOf(id)?.dirty) return true;
  putsInDraft(id, h.rev || undefined);
  const ok = await savePresentationById(id).finally(() => putsInDraft(id, undefined));
  if (!ok) {
    draftChanged(id);
    return false;
  }
  held.set(id, { rev: 0 });
  draftPutIn(id);
  // Typed while it was on its way: a new draft.
  if (unsavedOf(id)?.dirty) draftChanged(id);
  return true;
}

/** The changes are let go, here and on the hub. */
export async function discardDraft(id: string): Promise<boolean> {
  const h = of(id);
  clearTimeout(h.timer);
  if (h.running) await h.running;
  try {
    await dropDraftOnHub(id);
  } catch (e) {
    toast(`Your changes could not be discarded: ${errorText(e)}`, 'warn');
    return false;
  }
  held.set(id, { rev: 0 });
  await discardPresentationById(id);
  return true;
}

export function resetPhoneDraftsForTests(): void {
  for (const h of held.values()) clearTimeout(h.timer);
  held.clear();
  setDraftWaits(undefined);
  setAutoSave(undefined);
  useDraftPlace.setState({}, true);
}
