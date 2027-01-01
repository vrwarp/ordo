import type { Playlist, Presentation } from '@ordo/domain';
import type { DraftRow } from '@ordo/protocol';
import { create } from 'zustand';
import { same } from '../lib/jsonEqual.ts';
import { journalDrop, journalLeftBehind, ownKey, type StoredDraft } from './draftJournal.ts';
import { restorePlaylistDraftFromJournal, usePlaylistOutbox } from './playlistOutbox.ts';

/**
 * What an earlier page load left unsaved on this phone. A phone loads its page again after a lock or another app, and
 * never asks "Restore unsaved drafts?": a deck's draft comes back when the deck is opened to edit, and until then only
 * the journal knows of it. A plan's comes back when the plan is opened (`takeUpPlan`).
 */
export const useDraftsHere = create<{ left?: readonly StoredDraft[] }>(() => ({}));

/** Read them again. What this page load wrote is in `useUnsaved`. */
export async function askDraftsHere(): Promise<void> {
  const all = await journalLeftBehind().catch(() => []);
  useDraftsHere.setState({ left: all.filter((d) => !ownKey(d)) });
}

/** A deck was opened to edit, with its draft from here in it. */
export const takenUp = (id: string): void =>
  useDraftsHere.setState((s) => ({
    left: s.left?.filter((d) => !(d.entry.kind === 'presentation' && d.entry.id === id)),
  }));

/**
 * A plan was opened: what an earlier page load changed in it and had not saved is this page's own draft again, and the
 * plan says "Not saved" with Try again and Discard. Nothing is sent by itself: it may be days old.
 */
export async function takeUpPlan(id: string, person: string | undefined): Promise<void> {
  await askDraftsHere();
  const mine = (useDraftsHere.getState().left ?? [])
    .filter((d) => d.entry.kind === 'playlist' && d.entry.id === id && !(d.entry.by && d.entry.by !== person))
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt)[0];
  // Changed on this page meanwhile: that draft is the newer one, and the older one stays told.
  if (mine?.entry.kind !== 'playlist' || usePlaylistOutbox.getState().entries[id]) return;
  const { baseRev, draft, base, sent } = mine.entry;
  restorePlaylistDraftFromJournal(id, baseRev, draft, base, sent);
  journalDrop(mine);
  useDraftsHere.setState((s) => ({ left: s.left?.filter((d) => d !== mine) }));
}

const content = (x: Presentation | Playlist) => {
  const { rev: _r, createdAt: _c, updatedAt: _u, ...rest } = x as Presentation & Record<string, unknown>;
  return rest;
};
const isSaved = (saved: Presentation | Playlist | undefined, draft: Presentation | Playlist): boolean =>
  !!saved && same(content(saved), content(draft));

type Known = {
  /** Who is signed in; undefined: a PIN. */
  person: string | undefined;
  /** Their drafts on the hub; undefined: it has not said. */
  rows: Record<string, DraftRow> | undefined;
  presentations: readonly Presentation[];
  playlists: readonly Playlist[];
};

/**
 * Those that still wait for whoever is signed in: not another person's, not what is saved already, and not what the hub
 * had as it is here and has no more (it was put in, or discarded, on another device).
 */
export function waitingHere(
  left: readonly StoredDraft[] | undefined,
  { person, rows, presentations, playlists }: Known,
): { decks: Record<string, string>; plans: Record<string, string> } {
  const decks: Record<string, string> = {};
  const plans: Record<string, string> = {};
  for (const { entry } of left ?? []) {
    if (entry.by && entry.by !== person) continue;
    if (entry.kind === 'presentation') {
      const saved = presentations.find((p) => p.id === entry.id);
      if (isSaved(saved, entry.draft)) continue;
      if (rows && !rows[entry.id] && entry.hub?.same && entry.hub.rev) continue;
      decks[entry.id] = saved?.title ?? entry.draft.title;
    } else if (entry.kind === 'playlist') {
      const saved = playlists.find((p) => p.id === entry.id);
      // One that was deleted has nothing to put it into; without a library it may still be there.
      if (!saved && playlists.length) continue;
      if (!isSaved(saved, entry.draft)) plans[entry.id] = saved?.name ?? entry.draft.name;
    }
  }
  return { decks, plans };
}
