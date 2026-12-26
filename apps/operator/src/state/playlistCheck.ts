import { api, DEMO } from '@ordo/client';
import type { Playlist, Presentation } from '@ordo/domain';
import type { PlaylistCheckRes } from '@ordo/protocol';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { MissingDeck } from '../lib/leftOut.ts';
import type { LateChange, WaitingDraft } from '../lib/waitingDrafts.ts';
import { useLibrary } from './library.ts';
import { useLive } from './live.ts';
import { useOwnDecks } from './ownDecks.ts';
import { usePlaylistOutbox } from './playlistOutbox.ts';

/**
 * Why a playlist's decks are not in Booth (design/34 §4.4). The page knows by itself that a deck is missing: it is not in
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

export const usePlaylistChecks = create<Record<string, Entry>>(() => ({}));

/** A deck may be deleted after it was taken out of Booth, and nobody tells Booth: an old answer is asked for again. */
const FRESH_MS = 60_000;

/** The decks a playlist names that are not here, as one string; empty: none. */
export function missingKey(
  playlist: Pick<Playlist, 'items'> | undefined,
  presentations: readonly Pick<Presentation, 'id'>[],
): string {
  if (!playlist) return '';
  const here = new Set(presentations.map((p) => p.id));
  const out = new Set<string>();
  for (const it of playlist.items)
    if (it.kind === 'presentation' && !here.has(it.presentationId)) out.add(it.presentationId);
  return [...out].sort().join(' ');
}

const set = (id: string, e: Entry | undefined) =>
  usePlaylistChecks.setState((s) => {
    const { [id]: _was, ...rest } = s;
    return e ? { ...rest, [id]: e } : rest;
  }, true);

/** Whose changes to a deck wait outside it, by playlist (design/28 §17.4); warned of, and never in the way. */
export const usePlaylistDrafts = create<Record<string, readonly WaitingDraft[]>>(() => ({}));
const NONE: readonly WaitingDraft[] = [];

/** What phones changed in a playlist's decks and songs in the last day. */
export const usePlaylistLate = create<Record<string, readonly LateChange[]>>(() => ({}));
const NO_LATE: readonly LateChange[] = [];
export const useLateChanges = (id: string): readonly LateChange[] => usePlaylistLate((s) => s[id] ?? NO_LATE);

const setDrafts = (id: string, { drafts, late }: PlaylistCheckRes) => {
  usePlaylistDrafts.setState({ [id]: drafts?.length ? drafts : NONE });
  usePlaylistLate.setState({ [id]: late?.length ? late : NO_LATE });
};

async function askChanges(id: string): Promise<void> {
  try {
    setDrafts(id, await api<PlaylistCheckRes>(`/playlists/${encodeURIComponent(id)}/check`));
  } catch {
    /* the warning is a help: a hub that does not answer has other lines */
  }
}

/**
 * Ask which decks of a saved playlist have changes waiting, before Go live. Never throws: without an answer the last one
 * stays. A hub without accounts keeps no drafts, and Go live asks it nothing.
 */
export async function askPlaylistDrafts(id: string): Promise<void> {
  if (useLibrary.getState().data.access) await askChanges(id);
}

/** For the pages that show a playlist before its service: asked when it opens or changes, and once a minute. */
export function useWaitingDrafts(playlist: Playlist | undefined): readonly WaitingDraft[] {
  const id = playlist?.id;
  const rev = playlist?.rev;
  const connected = useLive((s) => s.hubConnected);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a saved change of the playlist is asked about again
  useEffect(() => {
    if (DEMO || !id || !connected) return;
    void askChanges(id);
    const timer = setInterval(() => void askChanges(id), FRESH_MS);
    return () => clearInterval(timer);
  }, [id, rev, connected]);
  return usePlaylistDrafts((s) => (id && s[id]) || NONE);
}

/** Ask the hub about one saved playlist. Never throws: without an answer the item still shows that it is missing. */
export async function askPlaylistCheck(id: string): Promise<void> {
  const { playlists, presentations } = useLibrary.getState().data;
  const stored = playlists.find((p) => p.id === id);
  const key = missingKey(stored, presentations);
  if (!stored || !key) return set(id, undefined);
  const was = usePlaylistChecks.getState()[id];
  const entry: Entry = {
    key,
    at: Date.now(),
    ...(was?.key === key && was.decks ? { decks: was.decks } : {}),
  };
  set(id, entry);
  try {
    const said = await api<PlaylistCheckRes>(`/playlists/${encodeURIComponent(id)}/check`);
    setDrafts(id, said);
    const deckOf = new Map(
      stored.items.flatMap((it) => (it.kind === 'presentation' ? [[it.id, it.presentationId]] : [])),
    );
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
    if (usePlaylistChecks.getState()[id] === entry) set(id, { key, at: Date.now(), decks });
  } catch {
    if (usePlaylistChecks.getState()[id] === entry) set(id, { ...entry, failed: true });
  }
}

/** After a failed answer: soon, as the library process is back within seconds of a stop, then less often. */
const AGAIN_FIRST_MS = 5_000;
const AGAIN_LAST_MS = 60_000;

/**
 * Ask again for as long as the answer about a playlist fails, until the returned function is called. A page that has the
 * hub's connection hears nothing when only the library process was away, and would say "Missing presentation" for good.
 */
export function askWhileFailed(id: string): () => void {
  let wait = AGAIN_FIRST_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitsFor: Entry | undefined;
  const look = () => {
    const entry = usePlaylistChecks.getState()[id];
    if (entry === waitsFor) return;
    clearTimeout(timer);
    waitsFor = entry;
    if (entry?.decks && !entry.failed) wait = AGAIN_FIRST_MS;
    if (!entry?.failed) return;
    timer = setTimeout(() => void askPlaylistCheck(id), wait);
    wait = Math.min(wait * 2, AGAIN_LAST_MS);
  };
  const off = usePlaylistChecks.subscribe(look);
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
 * What is known about a deck that is not in the library: the hub's answer about the saved playlist, or, for a deck the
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
 * For the pages that show a playlist: what to say about a deck that is not here. Undefined on a hub without accounts,
 * which shows a missing presentation as before.
 */
export function useMissingDecks(
  playlistId: string | undefined,
): ((deck: string) => MissingDeck | undefined) | undefined {
  const on = useLibrary((s) => !!s.data.access);
  const key = useLibrary((s) =>
    s.data.access && playlistId
      ? missingKey(
          s.data.playlists.find((p) => p.id === playlistId),
          s.data.presentations,
        )
      : '',
  );
  const connected = useLive((s) => s.hubConnected);
  const entry = usePlaylistChecks((s) => (playlistId ? s[playlistId] : undefined));
  // Asked when the page opens, when what is missing changes, when the hub is back and after a failure; never because an
  // answer came.
  useEffect(() => {
    if (!on || !playlistId || !connected) return;
    if (shouldAsk(key, usePlaylistChecks.getState()[playlistId])) void askPlaylistCheck(playlistId);
    if (key) return askWhileFailed(playlistId);
  }, [on, playlistId, key, connected]);
  const refused = usePlaylistOutbox((s) => (playlistId ? s.entries[playlistId]?.refused : undefined));
  const own = useOwnDecks((s) => s.list);
  return useMemo(
    () => (on ? (deck: string) => missingDeck(deck, entry, refused, own) : undefined),
    [on, entry, refused, own],
  );
}
