import { type ManifestFile, type ResolvedPlaylist, screenFiles } from '@ordo/domain';
import { PICTURE_MAX_WIDTH } from '@ordo/renderer/picture-contract.ts';

/**
 * The resolve options of the operator PC's own resolve (offline Go live, the offline check, the offline file list):
 * it keeps no picture rows and no key set (it has none), and writes no W33 line, whatever PRERENDER_ON says
 * (guidance 67 C4). Explicit, so the build switch never reaches the offline path.
 */
export function localResolveCaps(): { prerenderOn: boolean; pictures: false } {
  return { prerenderOn: false, pictures: false };
}

/**
 * The files this PC keeps for a service, and checks for offline: what a screen fetches, so no picture wider than a
 * screen decodes (guidance 63 step 1b). The output never asks the fallback bus for a file outside its own fill.
 */
export function ownCacheFiles(
  r: Pick<ResolvedPlaylist, 'files' | 'prerenders' | 'media' | 'fonts'>,
): ManifestFile[] {
  return screenFiles(r, PICTURE_MAX_WIDTH);
}
