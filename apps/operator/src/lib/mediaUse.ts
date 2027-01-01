import type { Media, MusicPlaylist, Playlist, Presentation } from '@ordo/domain';

/**
 * Media library hygiene (design/27 §11 item 15): pictures an import made for presentations (PowerPoint
 * pictures tagged `pptx`, document pages tagged `document`) are hidden from the media list unless the
 * operator asks for them, and deleting media that presentations or playlists use names them first.
 */

/** Tags of the pictures imports make for presentations. */
export const PRESENTATION_PICTURE_TAGS: readonly string[] = ['pptx', 'document'];

/** A picture an import made for a presentation (a page, a PowerPoint picture or art). */
export function isPresentationPicture(m: Pick<Media, 'tags'>): boolean {
  return Array.isArray(m.tags) && m.tags.some((t) => PRESENTATION_PICTURE_TAGS.includes(t));
}

/**
 * The pictures imports made are set aside unless `show` (the "Slide images" switch of the Media tab and of Decks' pickers);
 * those in `keep` never are.
 */
export function setAside<M extends Pick<Media, 'id' | 'tags'>>(
  media: readonly M[],
  show: boolean,
  keep?: ReadonlySet<string>,
): { shown: M[]; aside: M[] } {
  const shown: M[] = [];
  const aside: M[] = [];
  for (const m of media) (show || !isPresentationPicture(m) || keep?.has(m.id) ? shown : aside).push(m);
  return { shown, aside };
}

/**
 * The presentations that use a media item, by title: any JSON string equal to its id (backgrounds,
 * pictures, imported pages, reference pictures, clips), the hub's own test for `DELETE /media/:id`.
 */
export function presentationsUsing(
  mediaId: string,
  presentations: readonly Presentation[],
): { id: string; title: string }[] {
  const quoted = JSON.stringify(mediaId);
  return presentations
    .filter((p) => JSON.stringify(p).includes(quoted))
    .map((p) => ({ id: p.id, title: p.title }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/**
 * The playlists whose items use a media item, by name: a media item, an item's background or its music (the
 * pre-service loop's), the hub's own test for `DELETE /media/:id`.
 */
export function playlistsUsing(
  mediaId: string,
  playlists: readonly Playlist[],
): { id: string; name: string }[] {
  const quoted = JSON.stringify(mediaId);
  return playlists
    .filter((p) => JSON.stringify(p).includes(quoted))
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The music playlists a song is in (design/41). */
export const musicUsing = (mediaId: string, lists: readonly MusicPlaylist[]): MusicPlaylist[] =>
  lists.filter((l) => l.songs.some((s) => s.mediaId === mediaId));

/** The media these documents (playlists, presentations) use, by the test of `presentationsUsing`. */
export function mediaUsedIn(media: readonly Pick<Media, 'id'>[], docs: readonly unknown[]): string[] {
  if (!docs.length) return [];
  const text = JSON.stringify(docs);
  return media.filter((m) => text.includes(JSON.stringify(m.id))).map((m) => m.id);
}

/** “the playlist “Sunday”” or “7 presentations: “P0”, … and 2 more”. */
export function usersText(kind: string, names: readonly string[]): string {
  const shown = names.slice(0, 5).map((n) => `“${n}”`);
  const more = names.length > shown.length ? ` and ${names.length - shown.length} more` : '';
  const what = names.length === 1 ? `the ${kind}` : `${names.length} ${kind}s:`;
  return `${what} ${shown.join(', ')}${more}`;
}

/** The confirmation that names the presentations and playlists a deletion would break. */
export function mediaInUseText(
  name: string,
  users: readonly { title: string }[],
  lists: readonly { name: string }[] = [],
  music: readonly { name: string }[] = [],
): string {
  const parts = [
    ...(users.length
      ? [
          usersText(
            'presentation',
            users.map((u) => u.title),
          ),
        ]
      : []),
    ...(lists.length
      ? [
          usersText(
            'playlist',
            lists.map((l) => l.name),
          ),
        ]
      : []),
    ...(music.length
      ? [
          usersText(
            'music playlist',
            music.map((l) => l.name),
          ),
        ]
      : []),
  ];
  // A playlist's music is left out with a warning at Go live; a missing picture or media item refuses it.
  // Music playlists only: the others of their songs play.
  if (!users.length && !lists.length)
    return `“${name}” is in ${parts[0]}. The other songs go on without it. Delete it anyway?`;
  const after = lists.length
    ? 'Until you replace it, affected playlists will go live without it or won’t be able to go live.'
    : 'They can’t go live until it’s replaced.';
  return `“${name}” is used by ${parts.join(' and ')}. ${after} Delete it anyway?`;
}
