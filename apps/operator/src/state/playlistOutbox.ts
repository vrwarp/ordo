import { ApiFailure, api } from '@ordo/client';
import type { Playlist } from '@ordo/domain';
import { ACCOUNT_CODES } from '@ordo/protocol';
import { create } from 'zustand';
import { deviceProfile } from '../lib/capabilities.ts';
import { same } from '../lib/jsonEqual.ts';
import { type LeftOutItem, leftOutItems } from '../lib/leftOut.ts';
import { journalPut, journalRemove } from './draftJournal.ts';
import { upsertLocal, useLibrary } from './library.ts';
import { currentRole } from './session.ts';
import { errorText, toast } from './toasts.ts';
import { removeUnsaved, upsertUnsaved } from './unsaved.ts';

export type PlaylistOutboxEntry = {
  id: string;
  baseRev: number;
  draft: Playlist;
  status: 'pending' | 'saving' | 'error';
  error?: string;
  /**
   * The hub refused the save: these decks are new in the playlist and Booth does not have them (design/32 §4.4). It would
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

const deckIds = (p: Playlist | undefined): Set<string> =>
  new Set(p?.items.flatMap((it) => (it.kind === 'presentation' ? [it.presentationId] : [])));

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
    draft: entry.draft,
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
  if (same(playlistContent(next), playlistContent(remote)) && cur?.status !== 'saving') {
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
    draft: next,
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

export async function flushPlaylist(id: string): Promise<boolean> {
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
    const savingEntry: PlaylistOutboxEntry = { ...kept, status: 'saving', error: undefined };
    usePlaylistOutbox.setState((s) => ({ entries: { ...s.entries, [id]: savingEntry } }));
    syncOutboxRegistry(savingEntry, id);
    try {
      const saved = await api<Playlist>(`/playlists/${id}`, {
        method: 'PUT',
        json: { ...sent, rev },
      });
      upsertLocal('playlists', saved);
      const after = usePlaylistOutbox.getState().entries[id];
      // If more edits arrived while PUT was in flight, schedule another flush on the new rev.
      if (after && after.draft !== sent && !same(playlistContent(after.draft), playlistContent(saved))) {
        const nextEntry: PlaylistOutboxEntry = {
          id,
          baseRev: saved.rev,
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
      if (e instanceof ApiFailure && e.code === ACCOUNT_CODES.notInBooth) {
        const at = usePlaylistOutbox.getState().entries[id] ?? cur;
        const entry: PlaylistOutboxEntry = {
          ...at,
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
        toast(
          'The playlist was changed elsewhere. Reloaded the latest version; redo your last change.',
          'warn',
          8000,
        );
        try {
          const fresh = await api<Playlist>(`/playlists/${id}`);
          upsertLocal('playlists', fresh);
          discardPlaylistDraft(id);
          return false;
        } catch {
          /* fall through to error retention */
        }
      } else if (e instanceof ApiFailure && e.status === 423) {
        toast(
          deviceProfile(currentRole()) === 'edit'
            ? 'This playlist is live at the venue. It can be edited again after the service.'
            : 'This playlist is live and locked until End service.',
          'warn',
        );
      } else {
        toast(`Could not save the playlist: ${errorText(e)}`, 'error');
      }
      const after = usePlaylistOutbox.getState().entries[id];
      if (after) {
        const errEntry: PlaylistOutboxEntry = {
          ...after,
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

export function restorePlaylistDraftFromJournal(id: string, baseRev: number, draft: Playlist): void {
  const remote = useLibrary.getState().data.playlists.find((p) => p.id === id);
  if (!remote || same(playlistContent(draft), playlistContent(remote))) {
    journalRemove(`playlist:${id}`);
    return;
  }
  const entry: PlaylistOutboxEntry = {
    id,
    baseRev,
    draft,
    status: 'error',
    error: 'Unsaved from previous session',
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
