/** Which decks and playlists use a media item. */
import type { Library } from './library.ts';

/**
 * The stored presentations that name a media item (backgrounds, pictures, imported pages, reference
 * pictures, clips): any JSON string equal to its id, so fields added later are covered too. Prefiltered in
 * SQL, title order, at most `limit`.
 */
export function presentationsUsingMedia(
  lib: Library,
  mediaId: string,
  limit = 1000,
): { id: string; title: string }[] {
  const quoted = JSON.stringify(mediaId);
  const like = `%${quoted.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = lib.db
    .prepare(`SELECT id, title, json FROM presentations WHERE json LIKE ? ESCAPE '\\' ORDER BY title, id`)
    .all(like) as { id: string; title: string; json: string }[];
  const out: { id: string; title: string }[] = [];
  for (const r of rows) {
    if (!r.json.includes(quoted)) continue;
    out.push({ id: r.id, title: r.title });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The playlists whose items use a media item, by name: any JSON string equal to its id (a media item, an
 * item's background or its music), the same test as `presentationsUsingMedia`.
 */
export function playlistsUsingMedia(
  lib: Library,
  mediaId: string,
  limit = 1000,
): { id: string; name: string }[] {
  const quoted = JSON.stringify(mediaId);
  const like = `%${quoted.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = lib.db
    .prepare(`SELECT id, name, json FROM playlists WHERE json LIKE ? ESCAPE '\\' ORDER BY name, id`)
    .all(like) as { id: string; name: string; json: string }[];
  const out: { id: string; name: string }[] = [];
  for (const r of rows) {
    if (!r.json.includes(quoted)) continue;
    out.push({ id: r.id, name: r.name });
    if (out.length >= limit) break;
  }
  return out;
}

/** "the presentation “A”", "3 playlists: “A”, “B”, “C”" (five named at most). */
function usersText(kind: string, names: string[]): string {
  const shown = names.slice(0, 5).map((n) => `"${n}"`);
  const more = names.length > shown.length ? ` and ${names.length - shown.length} more` : '';
  const what = names.length === 1 ? `the ${kind}` : `${names.length} ${kind}s:`;
  return `${what} ${shown.join(', ')}${more}`;
}

/** What the operator shows before deleting media that presentations or playlists use. */
export function mediaInUseMessage(
  name: string,
  users: { title: string }[],
  lists: { name: string }[] = [],
  more = 0,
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
  ];
  // A playlist's music is left out with a warning at Go live; a missing picture or media item refuses it.
  const after = lists.length
    ? 'Until it is replaced, they will go live without it or will not be able to go live.'
    : 'They cannot go live until it is replaced.';
  if (more) {
    const hidden = `${more} ${more === 1 ? 'presentation or playlist' : 'presentations or playlists'} you cannot open`;
    return `"${name}" is used by ${[...parts, hidden].join(' and ')}, so it stays.`;
  }
  return `"${name}" is used by ${parts.join(' and ')}. ${after}`;
}
