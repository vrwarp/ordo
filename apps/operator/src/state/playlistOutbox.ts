import { ApiFailure, api } from '@ordo/client';
import { type Playlist, deckIdsOf } from '@ordo/domain';
import { ACCOUNT_CODES } from '@ordo/protocol';
import { create } from 'zustand';
import { same } from '../lib/jsonEqual.ts';
import { type LeftOutItem, leftOutItems } from '../lib/leftOut.ts';
import { type BandClash, clashField, clashValue, mergePlaylists, withMine } from '@ordo/domain';
import { addSent, sentToKeep } from '../lib/sent.ts';
import { journalPut, journalRemove } from './draftJournal.ts';
import { upsertLocal, useLibrary } from './library.ts';
import { askIfRefused } from './session.ts';
import { errorText, toast } from './toasts.ts';
import { removeUnsaved, upsertUnsaved } from './unsaved.ts';

export type PlaylistOutboxEntry = {
  id: string;
  baseRev: number;
  /** What the draft was made from; absent for one an older build left. */
  base?: Playlist;
  draft: Playlist;
  /** Sent without an answer: when the hub has one of them, it is ours and not another computer's. */
  sent?: Playlist[];
  status: 'pending' | 'saving' | 'error';
  error?: string;
  /**
   * The hub refused the save: these decks are new in the playlist and Booth does not have them (design/34 §4.4). It would
   * refuse it again, so nothing is sent until they are in Booth or out of the draft.
   */
  refused?: string[];
};

type PlaylistOutboxState = {
  entries: Record<string, PlaylistOutboxEntry>;
};

export const usePlaylistOutbox = create<PlaylistOutboxState>(() => ({ entries: {} }));

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, Promise<boolean>>();

function playlistContent(p: Playlist): Omit<Playlist, 'rev' | 'createdAt' | 'updatedAt'> {
  const {
    rev: _r,
    createdAt: _c,
    updatedAt: _u,
    ...rest
  } = p as Playlist & {
    createdAt?: unknown;
    updatedAt?: unknown;
  };
  return rest;
}

const deckIds = (p: Playlist | undefined): Set<string> => new Set(deckIdsOf(p));

/** Of the decks the hub refused, those the draft still names and Booth still does not have. */
function stillRefused(entry: Pick<PlaylistOutboxEntry, 'draft' | 'refused'>): string[] {
  if (!entry.refused) return [];
  const named = deckIds(entry.draft);
  const here = new Set(useLibrary.getState().data.presentations.map((p) => p.id));
  return entry.refused.filter((id) => named.has(id) && !here.has(id));
}

/** The items that keep a playlist from being saved, for the page to name and to offer what can be done. */
export function refusedItems(entry: PlaylistOutboxEntry | undefined): LeftOutItem[] {
  if (!entry?.refused) return [];
  const refused = new Set(stillRefused(entry));
  return leftOutItems(entry.draft, [], () => ({ why: 'not_shared' })).filter((l) => refused.has(l.deck));
}

export function refusedText(items: readonly LeftOutItem[]): string {
  const places = items.map((l) => l.place).join('; ');
  return `The playlist is not saved: ${places} ${items.length === 1 ? 'is' : 'are'} not shared with Booth.`;
}

/** Once the refused decks have come into Booth, the playlist that waits for them is saved. */
let watching: (() => void) | undefined;
function watchForDecks(): void {
  watching ??= useLibrary.subscribe((s, was) => {
    if (s.data.presentations === was.data.presentations) return;
    const waiting = Object.values(usePlaylistOutbox.getState().entries).filter((e) => e.refused);
    if (!waiting.length) {
      watching?.();
      watching = undefined;
    }
    const before = new Set(was.data.presentations.map((p) => p.id));
    const came = s.data.presentations.filter((p) => !before.has(p.id)).map((p) => p.id);
    for (const e of waiting)
      if (came.some((id) => e.refused?.includes(id)) && !stillRefused(e).length) void flushPlaylist(e.id);
  });
}

function syncOutboxRegistry(entry: PlaylistOutboxEntry | undefined, id: string): void {
  const regKey = `playlist:${id}`;
  if (!entry) {
    removeUnsaved(regKey);
    journalRemove(regKey);
    return;
  }
  upsertUnsaved({
    key: regKey,
    kind: 'playlist',
    id,
    label: `Playlist: ${entry.draft.name || 'Untitled'}`,
    route: { name: 'playlists', id },
    saving: entry.status === 'saving',
    debouncePending: entry.status !== 'error',
    error: entry.error,
    save: () => saveAsked(id),
    discard: () => discardPlaylistDraft(id),
  });
  journalPut(regKey, {
    kind: 'playlist',
    id,
    baseRev: entry.baseRev,
    base: entry.base,
    draft: entry.draft,
    sent: sentToKeep(entry.sent),
    updatedAt: Date.now(),
  });
}

export function updatePlaylistDraft(basePlaylist: Playlist, fn: (p: Playlist) => Playlist): void {
  const id = basePlaylist.id;
  const cur = usePlaylistOutbox.getState().entries[id];
  const prev = cur?.draft ?? basePlaylist;
  const baseRev = cur?.baseRev ?? basePlaylist.rev;
  const next = fn(prev);
  const remote = useLibrary.getState().data.playlists.find((p) => p.id === id) ?? basePlaylist;
  // While something was sent without an answer, the hub may have that and not what the library here says.
  if (
    same(playlistContent(next), playlistContent(remote)) &&
    cur?.status !== 'saving' &&
    !cur?.sent?.length
  ) {
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
    usePlaylistOutbox.setState((s) => {
      if (!(id in s.entries)) return s;
      const entries = { ...s.entries };
      delete entries[id];
      return { entries };
    });
    syncOutboxRegistry(undefined, id);
    return;
  }
  const refused = cur?.refused ? stillRefused({ draft: next, refused: cur.refused }) : [];
  const entry: PlaylistOutboxEntry = {
    id,
    baseRev,
    base: cur ? cur.base : basePlaylist,
    draft: next,
    sent: cur?.sent,
    status: cur?.status === 'saving' ? 'saving' : refused.length ? 'error' : 'pending',
    ...(refused.length ? { refused, error: cur?.error } : {}),
  };
  usePlaylistOutbox.setState((s) => ({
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
      void flushPlaylist(id);
    }, 600),
  );
}

/** Someone asked for this save: say why nothing is sent, where an autosave stays quiet. */
function saveAsked(id: string): Promise<boolean> {
  const items = refusedItems(usePlaylistOutbox.getState().entries[id]);
  if (items.length) toast(refusedText(items), 'warn', 8000);
  return flushPlaylist(id);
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
    if (usePlaylistOutbox.getState().entries[id]?.status === 'error') void flushPlaylist(id);
  };
  const t = setTimeout(go, AGAIN_MS);
  timers.set(id, t);
  globalThis.addEventListener?.('online', go);
}

/** A save is put together with another computer's at most this many times. */
const MAX_MERGES = 3;

export async function flushPlaylist(id: string, merges = 0): Promise<boolean> {
  const t = timers.get(id);
  if (t) {
    clearTimeout(t);
    timers.delete(id);
  }
  const running = inFlight.get(id);
  if (running) return running;
  const cur = usePlaylistOutbox.getState().entries[id];
  if (!cur) return true;
  if (stillRefused(cur).length) return false;

  const task = (async (): Promise<boolean> => {
    const sent = cur.draft;
    const rev = cur.baseRev;
    const { refused: _refused, ...kept } = cur;
    const savingEntry: PlaylistOutboxEntry = {
      ...kept,
      // Before the answer: the page may be gone by then.
      sent: addSent(cur.sent, sent),
      status: 'saving',
      error: undefined,
    };
    usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: savingEntry } }));
    syncOutboxRegistry(savingEntry, id);
    try {
      const saved = await api<Playlist>(`/playlists/${id}`, {
        method: 'PUT',
        // Where it is filed is not saved with it, and a hub from before folders would refuse it.
        json: { ...sent, folderId: undefined, rev },
      });
      upsertLocal('playlists', saved);
      const after = usePlaylistOutbox.getState().entries[id];
      // If more edits arrived while PUT was in flight, schedule another flush on the new rev.
      if (after && after.draft !== sent && !same(playlistContent(after.draft), playlistContent(saved))) {
        const nextEntry: PlaylistOutboxEntry = {
          id,
          baseRev: saved.rev,
          base: saved,
          draft: { ...after.draft, rev: saved.rev },
          status: 'pending',
        };
        usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: nextEntry } }));
        syncOutboxRegistry(nextEntry, id);
        inFlight.delete(id);
        return flushPlaylist(id);
      }
      usePlaylistOutbox.setState((s) => {
        const entries = { ...s.entries };
        delete entries[id];
        return { entries };
      });
      syncOutboxRegistry(undefined, id);
      return true;
    } catch (e) {
      askIfRefused(e);
      if (e instanceof ApiFailure && e.code === ACCOUNT_CODES.notInBooth) {
        const at = usePlaylistOutbox.getState().entries[id] ?? cur;
        const entry: PlaylistOutboxEntry = {
          ...at,
          sent: cur.sent,
          status: 'error',
          error: errorText(e),
          refused: newDecks(sent),
        };
        const items = refusedItems(entry);
        entry.error = items.length ? refusedText(items) : errorText(e);
        usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: entry } }));
        syncOutboxRegistry(entry, id);
        watchForDecks();
        toast(entry.error, 'warn', 8000);
        return false;
      }
      if (e instanceof ApiFailure && e.status === 409) {
        try {
          const fresh = await api<Playlist>(`/playlists/${id}`);
          upsertLocal('playlists', fresh);
          const r = merges < MAX_MERGES ? putTogether(id, fresh) : undefined;
          if (r?.again) {
            inFlight.delete(id);
            const ok = await flushPlaylist(id, merges + 1);
            if (ok && r.words) toast(r.words, r.lost ? 'warn' : 'ok', 8000);
            if (ok && r.clashes.length) tellClashes(fresh, r.clashes);
            return ok;
          }
          if (r && !r.lost) return true;
          if (r && !r.other) {
            discardPlaylistDraft(id);
            tellClashes(fresh, r.clashes);
            return true;
          }
          toast(
            'Someone else changed this playlist. The latest version is loaded: make your last change again.',
            'warn',
            8000,
          );
          discardPlaylistDraft(id);
          return false;
        } catch {
          toast(
            'The playlist was changed elsewhere, and the latest version could not be loaded.',
            'warn',
            8000,
          );
        }
      } else {
        if (noNetwork(e)) {
          // Said once: it goes by itself (docs/prd/15 W1.f).
          if (cur.status !== 'error')
            toast('No connection. The playlist is saved as soon as there is one: go on.', 'warn');
          saveLater(id);
        } else toast(`Could not save the playlist: ${errorText(e)}`, 'error');
      }
      const after = usePlaylistOutbox.getState().entries[id];
      if (after) {
        const errEntry: PlaylistOutboxEntry = {
          ...after,
          // Refused is answered.
          ...(e instanceof ApiFailure && e.status > 0 && e.status < 500 ? { sent: cur.sent } : {}),
          status: 'error',
          error: errorText(e),
        };
        usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: errEntry } }));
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
 * The draft of playlist `id` on top of `fresh`, which another computer saved. `again`: something of it is still to be
 * saved; else the draft is over. Undefined when nothing says what the draft was made from.
 */
function putTogether(
  id: string,
  fresh: Playlist,
): { again: boolean; lost: boolean; other: boolean; clashes: BandClash[]; words?: string } | undefined {
  const entry = usePlaylistOutbox.getState().entries[id];
  if (!entry?.base) return undefined;
  const ours = !!entry.sent?.some((x) => same(playlistContent(x), playlistContent(fresh)));
  const { merged, lost, other, clashes } = ours
    ? { merged: { ...entry.draft, rev: fresh.rev }, lost: false, other: false, clashes: [] }
    : mergePlaylists(entry.base, entry.draft, fresh);
  if (same(playlistContent(merged), playlistContent(fresh))) {
    if (!lost) discardPlaylistDraft(id);
    return { again: false, lost, other, clashes };
  }
  const { refused: _r, error: _e, sent: _s, ...kept } = entry;
  const next: PlaylistOutboxEntry = {
    ...kept,
    base: fresh,
    baseRev: fresh.rev,
    draft: merged,
    status: 'pending',
  };
  usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: next } }));
  syncOutboxRegistry(next, id);
  const words = other
    ? 'The playlist was also changed on another device. Your other changes were kept, but where both versions changed the same item, the other version was kept.'
    : 'Saved and merged with changes made on another device.';
  return { again: true, lost, other, clashes, ...(ours || (lost && !other) ? {} : { words }) };
}

/** Both set the same thing for the band: both read it, and either can be taken with one press (prd/16 CO-1). */
function tellClashes(saved: Playlist, clashes: readonly BandClash[]): void {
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
      updatePlaylistDraft(useLibrary.getState().data.playlists.find((p) => p.id === saved.id) ?? saved, (p) =>
        withMine(p, clashes),
      ),
  });
}

/** The decks a refused save names and no saved playlist does: the hub refused one of them, what is saved may stay. */
function newDecks(sent: Playlist): string[] {
  const before = new Set(useLibrary.getState().data.playlists.flatMap((p) => [...deckIds(p)]));
  return [...deckIds(sent)].filter((id) => !before.has(id));
}

export function discardPlaylistDraft(id: string): void {
  const t = timers.get(id);
  if (t) {
    clearTimeout(t);
    timers.delete(id);
  }
  usePlaylistOutbox.setState((s) => {
    if (!(id in s.entries)) return s;
    const entries = { ...s.entries };
    delete entries[id];
    return { entries };
  });
  syncOutboxRegistry(undefined, id);
}

export function restorePlaylistDraftFromJournal(
  id: string,
  baseRev: number,
  draft: Playlist,
  base?: Playlist,
  sent?: Playlist[],
): void {
  const remote = useLibrary.getState().data.playlists.find((p) => p.id === id);
  if (!remote || same(playlistContent(draft), playlistContent(remote))) {
    journalRemove(`playlist:${id}`);
    return;
  }
  const entry: PlaylistOutboxEntry = {
    id,
    baseRev,
    base,
    draft,
    sent,
    status: 'error',
    error: 'the page closed before it was sent',
  };
  usePlaylistOutbox.setState((s) => ({
    entries: { ...s.entries, [id]: entry },
  }));
  syncOutboxRegistry(entry, id);
}

export function resetPlaylistOutboxForTests(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  watching?.();
  watching = undefined;
  inFlight.clear();
  for (const id of Object.keys(usePlaylistOutbox.getState().entries)) {
    removeUnsaved(`playlist:${id}`);
    journalRemove(`playlist:${id}`);
  }
  usePlaylistOutbox.setState({ entries: {} });
}
