/**
 * What the compact path may load (design/28 §3.1 "Code split", §7; design/24 "Bundle budget"). Plain data in
 * erasable syntax: vite.config.ts (the service worker's precache sets), the unit tests, tools/bundle-report.mjs
 * (run by Node, which strips the types) and the end-to-end specs import it. Paths are relative to
 * apps/operator, as a source map's sources are once their leading `../` are dropped (`normalizeSource`).
 */

/** Modules the compact layout loads at startup, beside the entry: the compact chunk (its frame and P0 views). */
export const COMPACT_START: readonly string[] = ['src/views/compact/index.ts'];

/** Modules the compact path opens later (and a phone precaches): the words of a song, and a plan. */
export const COMPACT_LAZY: readonly string[] = [
  'src/views/words/WordsPage.tsx',
  'src/views/plans/PlanPage.tsx',
];

/**
 * The workers a phone needs: the core (hub connection, library copy) and the thumbnails. A worker is its own
 * file and runs off the page: the thumbnail worker draws slides with the renderer's preset geometry and the core
 * worker holds the Stream Deck key renderer, so COMPACT_FORBIDDEN applies to the page's files, and a worker the
 * compact path loads or precaches must be one of these. A computer or a tablet runs `thumbBent.worker` instead of
 * `thumb.worker` (B3 WordArt drawn bent: it loads the text-warp table), which a phone never loads or precaches.
 */
export const COMPACT_WORKERS: readonly string[] = ['core.worker', 'thumb.worker'];

/**
 * Files that are not script and that only pages outside the compact path show, by the start of their name: a phone
 * does not precache them. The thumbnail sheets of the generated backgrounds (design/32) are the picker's and the mixer's, the
 * countdown timers' (design/38) their gallery's.
 */
export const COMPACT_LEFT_OUT: readonly string[] = ['generated', 'countdown-timers'];

/**
 * The WordArt warp code (B3; track H's `warpcore` chunk; C3 X2b's outline reader): the painter's glue and core, the
 * warp geometry core and its 40-preset table, and the TrueType glyph outline reader only the warp painter asks for.
 * A phone never draws a warp bent (its thumbnail worker never registers the painter), so none of it may reach the
 * compact path: COMPACT_FORBIDDEN names it for the page's files, and tools/bundle-report.mjs checks the compact
 * workers' own files against it too (a phone's worker may hold the preset geometry, not this).
 */
export const WARP_CODE: readonly string[] = [
  'packages/renderer/src/geom/textwarps.gen.ts',
  'packages/renderer/src/geom/textwarp-core.ts',
  'packages/renderer/src/text/warp.ts',
  'packages/renderer/src/text/warp-core.ts',
  'packages/renderer/src/text/warp-outline.ts',
  'packages/renderer/src/text/sfnt/glyf.ts',
];

/**
 * What a phone must never download or precache: the canvas editor, the live view, Setup and the settings
 * pages, the output and control-surface services, the renderer's preset geometry, the warp code (WARP_CODE) and
 * the import worker.
 * An entry is an app path (`views/...`, `services/...`, `workers/...`: under apps/operator/src), a package
 * path (`packages/...`) or a package name (`konva`: under node_modules); one ending in `/` is a folder.
 */
export const COMPACT_FORBIDDEN: readonly string[] = [
  'views/editor/EditorView.tsx',
  'views/editor/SlideCanvas.tsx',
  'views/editor/canvas/',
  'views/editor/page/',
  'views/editor/FloatingContextBar.tsx',
  'konva',
  'react-konva',
  'views/live/LiveView.tsx',
  'views/settings/',
  // People, teams and the history of access: names and addresses, for admins at a computer or a tablet.
  'views/people/',
  'views/setup/',
  'services/outputs.ts',
  'services/surfaces.ts',
  'services/programView.ts',
  'packages/surfaces/src/',
  'packages/renderer/src/geom/presets.gen.ts',
  ...WARP_CODE,
  'workers/import.worker.ts',
  'workers/videoTranscode.worker.ts',
  'services/videoTranscode.ts',
  'mediabunny',
  // C4: the embedded-font decoder (the font decode worker's only code): a phone never imports PowerPoint.
  'packages/importers/src/fonts/',
];

/**
 * What the operator's first load (the entry and its static imports) must never hold on the build, beside
 * COMPACT_FORBIDDEN (which the compact first load, a superset of it, already checks): the pages B2 moved out
 * (Q99.a, owner OQ2: the Media tab and its shared parts, the New song dialog, first-run hub setup), the bake
 * store and picture UI, and what only a hub with accounts, a start with drafts or the demo needs. test/entry.test.ts checks the same on the sources; tools/bundle-report.mjs checks the
 * build, where Rollup may merge a small page chunk into the entry (vite.config.ts experimentalMinChunkSize).
 * Entries as in COMPACT_FORBIDDEN.
 */
export const INITIAL_FORBIDDEN: readonly string[] = [
  'views/library/MediaTab.tsx',
  'views/library/mediaShared.tsx',
  'views/library/NewSongDialog.tsx',
  'views/auth/SetupView.tsx',
  'services/upload.ts',
  'state/bake.ts',
  'services/bake.ts',
  'services/bakeBoot.ts',
  'services/bakePlan.ts',
  'services/bakeGate.ts',
  'lib/pictureWords.ts',
  'views/editor/PictureCard.tsx',
  'components/PictureSlot.tsx',
  // Accounts (design/34): the sign-in pages, the account window and what Booth does with others' decks. A hub without
  // accounts never asks for them.
  'views/auth/SignIn.tsx',
  'views/auth/Arrivals.tsx',
  'views/account/AccountWindow.tsx',
  'views/library/boothActions.ts',
  'i18n/enAccounts.ts',
  // The drafts of an earlier session, when there are any (state/recoveryGate.ts), and the demo's own window.
  'state/draftRecovery.ts',
  'components/DemoBanner.tsx',
  // C4: the embedded-font decoder belongs to the font decode worker only.
  'packages/importers/src/fonts/',
];

/** A source map's source without its leading `./` and `../` (and a virtual module's NUL). */
export function normalizeSource(source: string): string {
  return source
    .replaceAll('\\', '/')
    .replace(/^\0/, '')
    .replace(/^(?:\.\.?\/)+/, '');
}

/** Whether a source (as a source map lists it, or normalized) is one COMPACT_FORBIDDEN entry names. */
export function sourceMatches(source: string, entry: string): boolean {
  const s = normalizeSource(source);
  const dir = entry.endsWith('/');
  if (!entry.includes('/')) return s.includes(`node_modules/${entry}/`);
  const path = entry.startsWith('packages/') ? entry : `src/${entry}`;
  return dir ? s.startsWith(path) : s === path;
}

/** A built worker file (`<name>.worker-<hash>.js`) and its name (`core.worker`). */
export function workerName(file: string): string | undefined {
  const m = /([\w-]+\.worker)-[\w-]+\.js$/.exec(file);
  return m?.[1];
}

/** The first COMPACT_FORBIDDEN entry a source falls under, if any. */
export function forbiddenEntry(source: string): string | undefined {
  return COMPACT_FORBIDDEN.find((e) => sourceMatches(source, e));
}

/** The first INITIAL_FORBIDDEN entry a source falls under, if any. */
export function initialForbiddenEntry(source: string): string | undefined {
  return INITIAL_FORBIDDEN.find((e) => sourceMatches(source, e));
}
