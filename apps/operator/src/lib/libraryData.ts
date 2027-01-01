import type { Font, Media, Playlist, Presentation, Theme } from '@ordo/domain';
import type { AccessMap, Folder, Job, LibraryDelta, LibrarySnapshot, Settings } from '@ordo/protocol';

export type LibraryData = {
  seq: number;
  presentations: Presentation[];
  playlists: Playlist[];
  media: Media[];
  fonts: Font[];
  themes: Theme[];
  folders: Folder[];
  /** The folders of playlists (design/40 §7); none from an older hub, and none without Booth. */
  playlistFolders: Folder[];
  settings: Settings;
  jobs: Record<string, Job>;
  /** What each deck, folder and media item is to whoever is signed in (design/34); absent without accounts. */
  access?: AccessMap;
};

/** The kinds of items that have an owner and shares. */
export type AccessKind = keyof AccessMap;
export const ACCESS_KINDS: readonly AccessKind[] = ['presentations', 'folders', 'media'];
const KIND_OF: Partial<Record<LibraryDelta['changes'][number]['kind'], AccessKind>> = {
  presentation: 'presentations',
  folder: 'folders',
  media: 'media',
};

export function fromSnapshot(s: LibrarySnapshot): LibraryData {
  return {
    seq: s.seq,
    presentations: s.presentations,
    playlists: s.playlists,
    media: s.media,
    fonts: s.fonts,
    themes: s.themes,
    folders: s.folders,
    playlistFolders: s.playlistFolders ?? [],
    settings: s.settings,
    jobs: {},
    ...(s.access ? { access: s.access } : {}),
  };
}

function upsert<T extends { id: string }>(
  list: T[],
  id: string,
  entity: T | undefined,
  deleted?: boolean,
): T[] {
  const i = list.findIndex((x) => x.id === id);
  if (deleted) return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
  if (!entity) return list;
  if (i < 0) return [...list, entity];
  const out = list.slice();
  out[i] = entity;
  return out;
}

/** The settings keys a `library.delta` carries by value (`phones` and `motion`: read as `settings.phones?.enabled === true`). */
export const SETTINGS_KEYS = [
  'general',
  'looks',
  'outputs',
  'audio',
  'keymap',
  'surfaces',
  'phones',
  'motion',
  'music',
  'serviceParts',
  'guests',
  'newItems',
] as const;

/**
 * Apply a `library.delta` to the cached library. Returns the new data and whether settings need a
 * refetch (a settings change that did not carry its value).
 */
export function applyLibraryDelta(
  d: LibraryData,
  changes: LibraryDelta['changes'],
): { data: LibraryData; refetchSettings: boolean } {
  let out = d;
  let refetchSettings = false;
  // Copied once however many changes a message brings, and only when one of them says something about access.
  let access: AccessMap | undefined;
  for (const c of changes) {
    const of = out.access && KIND_OF[c.kind];
    if (of && (c.deleted ? c.id in out.access![of] : c.access !== undefined)) {
      access ??= {
        presentations: { ...out.access!.presentations },
        folders: { ...out.access!.folders },
        media: { ...out.access!.media },
      };
      if (c.deleted) delete access[of][c.id];
      else access[of][c.id] = c.access!;
      out = { ...out, access };
    }
    switch (c.kind) {
      case 'presentation':
        out = {
          ...out,
          presentations: upsert(out.presentations, c.id, c.entity as Presentation, c.deleted),
        };
        break;
      case 'playlist':
        out = { ...out, playlists: upsert(out.playlists, c.id, c.entity as Playlist, c.deleted) };
        break;
      case 'media':
        out = { ...out, media: upsert(out.media, c.id, c.entity as Media, c.deleted) };
        break;
      case 'font':
        out = { ...out, fonts: upsert(out.fonts, c.id, c.entity as Font, c.deleted) };
        break;
      case 'theme':
        out = { ...out, themes: upsert(out.themes, c.id, c.entity as Theme, c.deleted) };
        break;
      case 'folder':
        out = { ...out, folders: upsert(out.folders, c.id, c.entity as Folder, c.deleted) };
        break;
      case 'playlistFolder':
        out = {
          ...out,
          playlistFolders: upsert(out.playlistFolders, c.id, c.entity as Folder, c.deleted),
        };
        break;
      case 'job': {
        if (c.deleted) {
          const { [c.id]: _gone, ...rest } = out.jobs;
          out = { ...out, jobs: rest };
        } else if (c.entity) out = { ...out, jobs: { ...out.jobs, [c.id]: c.entity as Job } };
        break;
      }
      case 'settings': {
        if (c.id === 'rooms') {
          const rooms = c.entity as Settings['rooms'];
          out = {
            ...out,
            settings: { ...out.settings, rooms: rooms && rooms.length > 1 ? rooms : undefined },
          };
          break;
        }
        const key = (SETTINGS_KEYS as readonly string[]).includes(c.id)
          ? (c.id as keyof Settings)
          : undefined;
        if (key && c.entity !== undefined) out = { ...out, settings: { ...out.settings, [key]: c.entity } };
        else if (!key && c.entity && typeof c.entity === 'object' && 'looks' in (c.entity as object))
          out = { ...out, settings: c.entity as Settings };
        else refetchSettings = true;
        break;
      }
    }
  }
  return { data: out, refetchSettings };
}
