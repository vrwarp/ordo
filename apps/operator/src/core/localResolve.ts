import {
  type GoLiveInputs,
  type ManifestFile,
  type Playlist,
  type ResolvedPlaylist,
  screenFiles,
  stillFile,
  withoutDecks,
} from '@ordo/domain';
import { fontFileName } from '../lib/fontMatches.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { PICTURE_MAX_WIDTH } from '@ordo/renderer/picture-contract.ts';

/**
 * The resolve options of the operator PC's own resolve (offline Go live, the offline check, the offline file list):
 * it keeps no picture rows and no key set (it has none), and writes no W33 line, whatever PRERENDER_ON says.
 * Explicit, so the build switch never reaches the offline path.
 */
export function localResolveCaps(): { prerenderOn: boolean; pictures: false } {
  return { prerenderOn: false, pictures: false };
}

/**
 * The files this PC keeps for a service, and checks for offline: what a screen fetches, so no picture wider than a
 * screen decodes. The output never asks the fallback bus for a file outside its own fill.
 */
export function ownCacheFiles(
  r: Pick<ResolvedPlaylist, 'files' | 'prerenders' | 'media' | 'fonts'>,
): ManifestFile[] {
  return screenFiles(r, PICTURE_MAX_WIDTH);
}

/** What a person calls each file of a resolved playlist. */
export function fileNames(r: Pick<ResolvedPlaylist, 'media' | 'fonts'>): Map<string, string> {
  const names = new Map<string, string>();
  for (const m of Object.values(r.media)) {
    if (m.delivery) names.set(m.delivery.hash, m.name);
    names.set(m.original.hash, m.name);
    if (m.poster && !names.has(m.poster.hash)) names.set(m.poster.hash, m.name);
  }
  for (const f of r.fonts) names.set(f.file.hash, fontFileName(f));
  return names;
}

/**
 * What a show needs on this computer (design/43): what its screen draws, and the small pictures of the presenter's view and
 * the slide list, which for a drawn countdown are other files.
 */
export function showFiles(
  r: Pick<ResolvedPlaylist, 'files' | 'prerenders' | 'media' | 'fonts'>,
): ManifestFile[] {
  const out = new Map(ownCacheFiles(r).map((f) => [f.hash, f]));
  for (const m of Object.values(r.media)) {
    const f = stillFile(m);
    if (f && !out.has(f.hash)) out.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
  }
  return [...out.values()];
}

/**
 * The playlist as this PC takes it live on a hub with accounts (design/34 §4.4), the same rule as the hub's: a row whose
 * deck Booth does not have is left out, and the service starts with the rest. This PC cannot tell a deck that is not
 * shared from one that is deleted, only that it is not in its library. Without accounts nothing is left out, and a
 * missing presentation refuses the service as before.
 */
export function localPlaylist(
  playlist: Playlist,
  d: Pick<LibraryData, 'access' | 'presentations'>,
): Pick<GoLiveInputs, 'playlist' | 'leftOut'> {
  if (!d.access) return { playlist };
  const here = new Set(d.presentations.map((p) => p.id));
  const r = withoutDecks(playlist, (deck) => (here.has(deck) ? undefined : ('not_here' as const)));
  return r.leftOut.length ? r : { playlist };
}
