import { liveFixesOf, type ResolvedPlaylist } from '@ordo/domain';
import { accessTo, mayEdit } from '../lib/access.ts';
import { useLibrary } from '../state/library.ts';
import { toast } from '../state/toasts.ts';

/*
 * What was changed live goes into the library when the service ends (ADR 0015). The hub does it for the services it runs;
 * for one that ended on this computer while the hub was away the core keeps it (`core/waiting.ts`, design/42).
 */

/** Where the page kept the changes before the core did. */
const KEY = 'ordo.op.serviceFixes';

/** What an earlier version of Booth still has here goes to the core, once. */
export function handOverOldFixes(give: (list: unknown) => void): void {
  try {
    const text = localStorage.getItem(KEY);
    if (!text) return;
    give(JSON.parse(text));
    localStorage.removeItem(KEY);
  } catch {
    /* no storage, or not what it was: nothing to hand over */
  }
}

/** The service of `snap` ends: words fixed in a deck that Booth may only view go no further, which is said. */
export function serviceEnded(snap: ResolvedPlaylist, rehearsal: boolean): void {
  const lib = useLibrary.getState().data;
  const at = <T extends { id: string; rev: number }>(list: readonly T[], id: string, rev: number) =>
    list.find((x) => x.id === id && x.rev === rev);
  const { playlist, presentations } = snap;
  const fixes = liveFixesOf(snap, {
    playlist: at(lib.playlists, playlist.id, playlist.rev),
    deck: (id) => at(lib.presentations, id, presentations[id]?.rev ?? -1),
    rehearsal,
  });
  const viewed = fixes?.decks.filter((d) => !mayEdit(accessTo(lib, 'presentations', d.id))) ?? [];
  if (viewed.length)
    toast(
      `The live text fixes in ${viewed.map((d) => `“${presentations[d.id]?.title}”`).join(', ')} are not saved: Booth may only view ${viewed.length === 1 ? 'this deck' : 'these decks'}.`,
      'warn',
      12_000,
    );
}
