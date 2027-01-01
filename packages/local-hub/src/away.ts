import type { HubCapabilities } from '@ordo/protocol';

/*
 * What Booth does by itself while its hub is away (design/42 step 5). Apart from the rest of the package, which only a worker
 * loads: the page asks this before it sends anything there.
 */

/** Imports PowerPoint as editable slides; what needs a program beside the hub waits for it. */
export const AWAY_CAPABILITIES: HubCapabilities = {
  libreoffice: { state: 'absent' },
  pdf: false,
  documents: ['pptx', 'ppsx', 'potx', 'pptm'],
  pptx: { pictures: false, reference: false, referencePdf: false, art: false },
  prerender: { state: 'off' },
};

/** It changes decks, playlists, pictures, videos and fonts, imports, and looks up the Bible that comes with ordo. */
const AWAY: readonly RegExp[] = [
  /^(GET|PUT|DELETE) \/presentations\/[^/]+$/,
  /^(GET|POST) \/presentations(\/[^/]+\/editing)?$/,
  /^GET \/templates$/,
  /^(GET|PUT|DELETE) \/playlists\/[^/]+$/,
  /^(GET|POST) \/playlists$/,
  /^(GET|PUT|DELETE) \/media\/[^/]+$/,
  /^(GET|POST) \/media$/,
  /^GET \/fonts$/,
  /^POST \/fonts\/upload$/,
  /^DELETE \/fonts\/[^/]+$/,
  /^POST \/import\/(songselect|pro7|document)$/,
  /^GET \/jobs(\/[^/]+)?$/,
  /^GET \/capabilities$/,
  /^GET \/bible(\/passage)?$/,
];
/** Whether Booth answers this by itself while its hub is away: the page asks before it sends anything here. */
export const answersAway = (method: string, path: string): boolean => {
  const at = `${method} ${path.replace(/\?.*$/, '')}`;
  return AWAY.some((r) => r.test(at));
};
