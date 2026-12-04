/**
 * The resolve options of the operator PC's own resolve (offline Go live, the offline check, the offline file list):
 * it keeps no picture rows and no key set (it has none), and writes no W33 line, whatever PRERENDER_ON says
 * (guidance 67 C4). Explicit, so the build switch never reaches the offline path.
 */
export function localResolveCaps(): { prerenderOn: boolean; pictures: false } {
  return { prerenderOn: false, pictures: false };
}
