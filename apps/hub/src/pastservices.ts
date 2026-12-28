/**
 * The services this hub ran (design/39 step 3): the list, one as it was, and a new playlist made of it. A record says which
 * decks were in it, the copy beside the hub (`readServiceCopy`) what they said.
 */
import {
  copiedPlaylist,
  mapDecks,
  newId,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
  referencedMediaIds,
} from '@ordo/domain';
import type { PastService, PlaylistRestoreRes } from '@ordo/protocol';
import { writeTx } from './db.ts';
import { itemStillThere } from './enforce.ts';
import { gone } from './errors.ts';
import type { Change, Library } from './library.ts';
import { readServiceCopy } from './services.ts';

export function pastServices(lib: Library): PastService[] {
  const rooms = new Map(lib.rooms().map((r) => [r.id, r.name]));
  return lib.services.list().map((s) => ({
    id: s.id,
    name: s.name,
    playlistId: s.playlistId,
    startedAt: s.startedAt,
    ...(s.endedAt === undefined ? {} : { endedAt: s.endedAt }),
    ...(s.startedBy ? { startedBy: s.startedBy } : {}),
    ...(rooms.size ? { room: rooms.get(s.room) ?? 'A room that is gone' } : {}),
    decks: s.decks.length,
  }));
}

export async function pastService(lib: Library, dataDir: string, id: string): Promise<ResolvedPlaylist> {
  const copy = lib.services.get(id) && (await readServiceCopy(dataDir, id));
  if (!copy) throw gone('service');
  return seen(lib, copy);
}

/** A file is looked for in so many of the services that keep it: those with the same file nearly always have it in the same deck. */
const LOOK_IN = 5;

/**
 * Whether Booth may open a file because a service that is over shows it (`seen`: what of it may still be shown today). Asked for every
 * picture of a past service, so what each one shows is remembered until anything of the library or its shares changes.
 */
export class PastFiles {
  private shown = new Map<string, Promise<ReadonlySet<string>>>();
  private at = -1;
  private readonly lib: Library;
  private readonly dataDir: string;
  constructor(lib: Library, dataDir: string) {
    this.lib = lib;
    this.dataDir = dataDir;
  }

  async shows(hash: string): Promise<boolean> {
    for (const id of this.lib.services.keeping(hash, LOOK_IN)) if ((await this.of(id)).has(hash)) return true;
    return false;
  }

  private of(id: string): Promise<ReadonlySet<string>> {
    const seq = this.lib.seq();
    if (seq !== this.at) {
      this.shown.clear();
      this.at = seq;
    }
    let files = this.shown.get(id);
    if (!files) {
      files = pastService(this.lib, this.dataDir, id).then(
        (copy) => new Set(JSON.stringify(copy).match(/\b[0-9a-f]{64}\b/g) ?? []),
        () => new Set<string>(),
      );
      this.shown.set(id, files);
    }
    return files;
  }
}

/** Without the decks whose owners have taken them back since (design/34 §4.4): a service that is over shows nobody a private deck. */
function seen(lib: Library, copy: ResolvedPlaylist): ResolvedPlaylist {
  const decks = Object.keys(copy.presentations);
  const out = new Set(decks.filter((id) => !lib.access.wasBooths(id)));
  if (!out.size) return copy;
  const items = copy.playlist.items.flatMap(
    (it) => mapDecks(it, (d) => (out.has(d.presentationId) ? undefined : d)) ?? [],
  );
  const presentations = Object.fromEntries(Object.entries(copy.presentations).filter(([id]) => !out.has(id)));
  const playlist = { ...copy.playlist, items };
  const named = referencedMediaIds(playlist, presentations, copy.looks, copy.logoMediaId);
  const media = Object.fromEntries(Object.entries(copy.media).filter(([id]) => named.has(id)));
  const { prerenders: _p, prerenderKeys: _k, geoms: _g, ...rest } = copy;
  return { ...rest, playlist, presentations, media, files: [], fonts: [] };
}

/** "Amazing Grace (as on 12 Oct 2026)". */
function titleThen(title: string, at: number, timeZone: string): string {
  const day = new Date(at).toLocaleDateString('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${title.slice(0, 160)} (as on ${day})`;
}

/**
 * A playlist of that service's items. `asItWas`: with the slides as they were, so a deck that was changed or deleted since is
 * made again beside the one of today, and media that is gone is back. Else with the decks of today, without those that are gone.
 */
export function playlistOfService(
  lib: Library,
  copy: ResolvedPlaylist,
  o: { startedAt: number; asItWas: boolean; by?: string; check(p: Playlist): void },
): PlaylistRestoreRes {
  const { timeZone } = lib.getSetting('general');
  const day = new Date(o.startedAt).toLocaleDateString('en-CA', { timeZone });
  const old = copiedPlaylist(copy.playlist, { name: `${copy.playlist.name.slice(0, 180)} (${day})` });
  const changes: Change[] = [];
  const made = writeTx(lib.db, () => {
    const decks = new Map<string, string>();
    if (o.asItWas) {
      for (const m of Object.values(copy.media))
        if (!lib.media.has(m.id)) {
          const back = lib.media.insert(m);
          changes.push({ kind: 'media', id: back.id, rev: back.rev, entity: back });
        }
      for (const p of Object.values(copy.presentations)) {
        if (lib.presentations.rev(p.id) === p.rev) continue;
        const { folderId: _f, archived: _a, ...was } = p;
        const deck = lib.savePresentation(
          {
            ...was,
            id: newId(),
            rev: 1,
            archived: false,
            // The title it had is a slide of the copy already.
            meta: { ...p.meta, titleSlide: undefined },
            title: titleThen(p.title, o.startedAt, timeZone),
          } as Presentation,
          { create: true, by: o.by },
        );
        decks.set(p.id, deck.id);
        changes.push({ kind: 'presentation', id: deck.id, rev: deck.rev, entity: deck });
      }
    }
    let leftOut = 0;
    const items = old.items.flatMap((it): PlaylistItem[] => {
      const now = mapDecks(it, (d) => {
        const id = decks.get(d.presentationId);
        return id ? { ...d, presentationId: id } : d;
      })!;
      const { item, gone } = itemStillThere(lib, now, old);
      leftOut += gone;
      return item ? [item] : [];
    });
    const next = { ...old, items };
    o.check(next);
    const playlist = lib.playlists.insert(next, o.by);
    changes.push({ kind: 'playlist', id: playlist.id, rev: playlist.rev, entity: playlist });
    return { playlist, leftOut };
  });
  lib.emit(changes);
  return made;
}
