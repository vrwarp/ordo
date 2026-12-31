import {
  copiedPlaylist,
  type Media,
  type MusicPlaylist,
  planReadiness,
  type Playlist,
  type Presentation,
  deckIdsOf,
  type ServicePart,
  servicePartsOf,
} from '@ordo/domain';
import type { TriggerNames } from './triggers.ts';
import { type MissingDeck, placeOf } from './leftOut.ts';
import { serviceItemCount } from './playlistItems.ts';

/** Local calendar date in YYYY-MM-DD format. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Next Sunday (or today if Sunday) in local YYYY-MM-DD format. */
export function nextSundayIso(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return todayIso(d);
}

/** Whether `serviceDate` (YYYY-MM-DD) is strictly before today. */
export function isPastServiceDate(serviceDate?: string, today: string = todayIso()): boolean {
  return Boolean(serviceDate && /^\d{4}-\d{2}-\d{2}$/.test(serviceDate) && serviceDate < today);
}

/**
 * Sort playlists for day-of and mid-week picking:
 * 1. Upcoming and today's services first, soonest date first.
 * 2. Past dated services, most recent first.
 * 3. Undated playlists last, alphabetically by name.
 */
export function sortPlaylistsUpcoming(
  playlists: readonly Playlist[],
  today: string = todayIso(),
): Playlist[] {
  const upcoming: Playlist[] = [];
  const past: Playlist[] = [];
  const undated: Playlist[] = [];
  for (const p of playlists) {
    if (!p.serviceDate) undated.push(p);
    else if (p.serviceDate >= today) upcoming.push(p);
    else past.push(p);
  }
  // Two services on one day by their time; one without a time after them.
  const at = (p: Playlist) => `${p.serviceDate} ${p.serviceTime ?? '~'}`;
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  // One without a name (from an older copy of the library) must not keep the others from being listed.
  const byName = (a: Playlist, b: Playlist) => (a.name ?? '').localeCompare(b.name ?? '');
  upcoming.sort((a, b) => cmp(at(a), at(b)) || byName(a, b));
  past.sort((a, b) => cmp(at(b), at(a)) || byName(a, b));
  undated.sort(byName);
  return [...upcoming, ...past, ...undated];
}

/** Pick the active playlist for preview: explicit selection if valid, else the next upcoming service. */
export function pickDefaultPlaylist(
  playlists: readonly Playlist[],
  selectedId?: string,
  today: string = todayIso(),
): Playlist | undefined {
  if (selectedId) {
    const found = playlists.find((p) => p.id === selectedId);
    if (found) return found;
  }
  return sortPlaylistsUpcoming(playlists, today)[0];
}

/** A service date as the lists show it ("Sun, Dec 27"), as the date field does. */
export function serviceDateLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** The name of a playlist made without one: "Service 2026-12-27", after the date it gets. */
export function newPlaylistName(serviceDate: string = nextSundayIso()): string {
  return `Service ${serviceDate}`;
}

/** A duplicate's name: the old service date in it becomes the new one, any other name gets "copy". */
export function duplicateName(name: string, oldDate: string | undefined, newDate: string): string {
  if (oldDate && oldDate !== newDate && name.includes(oldDate)) return name.replace(oldDate, newDate);
  const m = / copy(?: (\d+))?$/.exec(name);
  return m ? `${name.slice(0, m.index)} copy ${Number(m[1] ?? 1) + 1}` : `${name} copy`;
}

/**
 * Build a duplicated playlist payload for a new service: fresh ids, clears per-service `skipped` and
 * `hiddenSlides`, and keeps `sections` (arrangement overrides) so the worship team's song flow carries forward.
 */
export function duplicatePlaylistPayload(p: Playlist): Omit<Playlist, 'createdAt' | 'updatedAt'> {
  const serviceDate = nextSundayIso();
  return copiedPlaylist(p, {
    name: duplicateName(p.name, p.serviceDate, serviceDate),
    serviceDate,
    ...(p.serviceTime ? { serviceTime: p.serviceTime } : {}),
  });
}

export type ReadinessIssue = { level: 'error' | 'warn'; text: string };

/**
 * Compute pre-service readiness issues for a playlist (used on both Playlists and Live Preview). `missing`: on a hub with
 * accounts, why Booth does not have a deck (design/34 §4.4); the service then goes on without the item.
 */
const CANNOT = {
  part_gone: 'its section is not in Settings any more',
  preset_gone: 'the lighting preset is gone',
  stage_look_gone: 'the stage layout is gone',
  no_service_time: 'no countdown, the playlist has no service time',
} as const;

export function computePlaylistReadiness(
  playlist: Playlist,
  presentations: readonly Presentation[],
  media: readonly Media[],
  unsavedItems: Record<string, unknown>,
  missing?: (deck: string) => MissingDeck | undefined,
  music?: readonly MusicPlaylist[],
  triggers?: { parts: readonly ServicePart[] | undefined; names: TriggerNames },
): ReadinessIssue[] {
  const issues: ReadinessIssue[] = [];
  // SO-1: a playlist of headers only has nothing to show.
  if (serviceItemCount(playlist.items) === 0) {
    issues.push({ level: 'warn', text: 'Playlist is empty' });
    return issues;
  }
  const presMap = new Map(presentations.map((p) => [p.id, p]));
  const mediaMap = new Map(media.map((m) => [m.id, m]));
  const notShared: string[] = [];
  const deleted: string[] = [];
  let missingPres = 0;
  const bad: Record<'media_missing' | 'media_failed' | 'media_pending', Set<string>> = {
    media_missing: new Set(),
    media_failed: new Set(),
    media_pending: new Set(),
  };
  const found = planReadiness(playlist, {
    presentation: (id) => presMap.get(id),
    media: (id) => mediaMap.get(id),
    music,
    ...(triggers && {
      parts: servicePartsOf(triggers.parts),
      presets: triggers.names.presets,
      looks: triggers.names.looks,
    }),
  });
  /** What sections and triggers cannot do. */
  const does: string[] = [];
  const silent = { music_gone: 0, music_empty: 0 };
  const songs = new Set<string>();
  for (const f of found) {
    if (f.what === 'music_gone' || f.what === 'music_empty') {
      silent[f.what]++;
      continue;
    }
    const cannot = f.what in CANNOT && CANNOT[f.what as keyof typeof CANNOT];
    if (cannot) {
      const it = playlist.items.find((x) => x.id === f.itemId);
      const name = it && (it.kind === 'header' || it.kind === 'trigger') ? it.title : '';
      does.push(`${name || 'An item'}: ${cannot}`);
      continue;
    }
    if ('mediaId' in f && f.use === 'song') {
      // The others of its playlist play.
      songs.add(f.mediaId);
      continue;
    }
    if ('mediaId' in f) bad[f.what].add(f.mediaId);
    if (f.what !== 'deck_missing') continue;
    const i = playlist.items.findIndex((it) => it.id === f.itemId);
    const why = missing?.(f.deck)?.why;
    if (why === 'not_shared') notShared.push(placeOf(playlist.items, i));
    else if (why === 'gone') deleted.push(placeOf(playlist.items, i));
    else missingPres++;
  }
  const missingMedia = bad.media_missing.size;
  const failedMedia = bad.media_failed.size;
  const pendingMedia = bad.media_pending.size;
  const unsavedCount = deckIdsOf(playlist).filter(
    (id) => presMap.has(id) && unsavedItems[`pres:${id}`],
  ).length;
  if (notShared.length)
    issues.push({ level: 'error', text: `Not shared with Booth: ${placesText(notShared)}` });
  if (deleted.length) issues.push({ level: 'error', text: `Deleted presentation: ${placesText(deleted)}` });
  if (missingPres > 0)
    issues.push({
      level: 'error',
      text: `${missingPres} missing presentation${missingPres === 1 ? '' : 's'}`,
    });
  if (missingMedia > 0)
    issues.push({
      level: 'error',
      text: `${missingMedia} missing media file${missingMedia === 1 ? '' : 's'}`,
    });
  if (failedMedia > 0)
    issues.push({
      level: 'error',
      text: `${failedMedia} media item${failedMedia === 1 ? '' : 's'} failed: see Library → Media`,
    });
  if (pendingMedia > 0)
    issues.push({
      level: 'warn',
      text: `${pendingMedia} media item${pendingMedia === 1 ? '' : 's'} still processing`,
    });
  if (songs.size)
    issues.push({
      level: 'warn',
      text: `${songs.size} song${songs.size === 1 ? '' : 's'} of the music can’t play: see Library → Music`,
    });
  if (silent.music_gone)
    issues.push({ level: 'warn', text: 'A music playlist that is used here was deleted: choose another' });
  if (silent.music_empty)
    issues.push({
      level: 'warn',
      text: 'A music playlist that is used here has no songs yet: see Library → Music',
    });
  for (const text of does) issues.push({ level: 'warn', text });
  if (unsavedCount > 0)
    issues.push({
      level: 'warn',
      text: `${unsavedCount} presentation${unsavedCount === 1 ? '' : 's'} with unsaved edits`,
    });
  return issues;
}

/** "item 3; item 5, under “Message”", a few at most. */
function placesText(places: readonly string[]): string {
  const shown = places.slice(0, 3).join('; ');
  return places.length > 3 ? `${shown} and ${places.length - 3} more` : shown;
}

/** "1 item", "6 items". */
export function itemCountLabel(n: number): string {
  return `${n} ${n === 1 ? 'item' : 'items'}`;
}
