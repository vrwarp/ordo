import {
  type GoLiveInputs,
  type ManifestFile,
  type Playlist,
  type ResolvedPlaylist,
  screenFiles,
  mapDecks,
} from '@ordo/domain';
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
  const out: string[] = [];
  const items = playlist.items.flatMap(
    (it) =>
      mapDecks(it, (deck) => {
        if (here.has(deck.presentationId)) return deck;
        out.push(deck.id);
        return undefined;
      }) ?? [],
  );
  if (!out.length) return { playlist };
  return {
    playlist: { ...playlist, items },
    leftOut: out.map((itemId) => ({ itemId, why: 'not_here' as const })),
  };
}
