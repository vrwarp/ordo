# 35 - Q99.a: lazy picture card and strip slot, and the operator's 8 % budget (advisor, read-only)

Basis: origin/claude/gallant-cray-w126y8 read with git; tools/bundle-report.mjs, tools/bundle-baseline.json,
apps/operator/vite.config.ts, pages.ts, pageSets.ts read. No build was run. Byte figures per source file come from
my own source-map attribution of an EXISTING build, /home/user/wt/phase0/apps/operator/dist (6410a93, the Phase 0
main build, only read; its initial chunk is 599,976 B, the same number phase0.md:18 records). Attribution is by
mapped character ranges, so each figure is good to a few percent, not to the byte. Builds on 10-operator.md section 5.

## 1. The headline: Q99.a as worded saves about 0 B today (HIGH, changes the plan)

- There is no picture card and no strip slot on main or on the branch (10-operator.md:10 found this; I confirm:
  nothing outside services/bake*.ts and state/bake.ts imports `useBake`/`pictureOf`).
- The bake side is ALREADY lazy: App.tsx:228 `import('./services/bakeBoot.ts')`; in the Phase 0 build
  `state/bake.ts`, `bakeGate.ts`, `bakePlan.ts`, `bake.ts` are in `bakeBoot-*.js` / `bake-*.js` (37,548 B) and the
  two workers. What bake costs the first load: `services/bakeHold.ts` 48 B (controller.ts:21) and the `canBake`
  part of `lib/capabilities.ts` (whole file 2,932 B; `canBake`+types maybe 600-900 B, estimate).
- Where the card and slot would live is already lazy too: the editor's Slide tab (`SlidePanel.tsx`) is in
  `EditorView-*.js`; `PlaylistReadinessStrip.tsx` is in the LiveView / PlaylistsView / shared `SlideThumb` chunks,
  none in the initial closure. The lost build had the card and was also at +7.4 %, which fits: the card never was
  in the first load.
- So the +7.4 % is not picture UI. The initial chunk is ONE file (`index-*.js`), made of: react-dom 211 KB, zod
  98 KB, packages/domain 69.5 KB (schemas.ts 21.1, lyrics.ts 9.7, cues.ts 6.2, defaults.ts 5.6, bullets.ts 4.8,
  chart.ts 4.7), views/library 31.1 KB (MediaTab.tsx 14.6, PresentationsTab.tsx 11.5, NewSongDialog.tsx 4.0),
  fields.tsx 11.9, Nav.tsx 9.3, controller.ts 9.2, renderer text/fonts.ts 8.0, ContextMenu.tsx 7.7, auth views 6.1.
- Consequence: "lazy-load the card and slot" cannot bring the operator "well under" 8 %. The owner's intent
  (get real headroom back) needs a different split. Say this to the owner in the PR text and in the next
  release's first item, in plain words; do not report Q99.a as done by a change that moves no bytes.

## 2. What actually buys headroom (ranked by bytes per risk; all estimates until a build measures them)

Limit = floor(558,385 x 1.08) = 603,055 B raw; main 599,976; headroom 3,079 B.

1. **NewSongDialog -> dynamic import. About -3.8 KB raw. Lowest risk.**
   PresentationsTab.tsx:19 imports it statically, :612 renders it only when `newSong` is true. Only importer.
   Proposal: `const NewSongDialog = lazy(() => import('./NewSongDialog.tsx').then(m => ({default: m.NewSongDialog})))`
   with `<Suspense fallback={null}>` around :612, same pattern as RegularFrame.tsx:16 (CommandPalette) and
   EditorView.tsx:88. Preload on pointerenter/focus of the "New song" button (call the same import; the module
   cache makes the second call free). Check what else NewSongDialog pulls in statically (lyrics parsing from
   domain is used elsewhere in the first load, so it probably stays; then the saving is the file only).
   Takes headroom from 3.1 KB to about 6.9 KB (+7.4 % -> about +6.8 %).
2. **SetupView (first-run hub setup) -> lazy. About -1.9 KB.** App.tsx:35 is its only importer; it shows once per
   hub. Loading state: the existing "Loading..." gate text. LoginView (3.3 KB) is NOT a candidate: RegularFrame.tsx:13
   and CompactFrame.tsx:14 need it when signed out and offline-first matters there.
3. **MediaTab's tab body -> lazy page. About -8 to -11 KB, medium risk.** LibraryView.tsx:5,43 renders it only on the
   media tab, but MediaTab.tsx also exports shared pieces used elsewhere: `MediaPreview` (compact/MediaP0.tsx:9),
   `DropZone`/`MEDIA_ACCEPT`/`uploadFiles`/`UploadProgress` (BackgroundPicker.tsx:10, EditorView.tsx:52), `stateTag`
   (AddItemsPanel.tsx:12). Steps: move those exports to `views/library/mediaShared.tsx` (pure move, no behaviour),
   leave `MediaTab` alone in its file, add `media` to `PAGES` (pages.ts:110-136) and to `REGULAR_PAGES` for both
   profiles (pages.ts:145-148), render through `<PageHost name="media" .../>` like themes/fonts/import
   (LibraryView.tsx:47). Traps: (a) pages.test.ts pins the page names; (b) the compact chunk must keep getting
   `MediaPreview` from the shared file, and the new page chunk must not enter COMPACT_START's closure, or the compact
   first load and FILES_COMPACT change (bundle-report "compact violation" rules do not forbid it, but the size
   moves); (c) the MediaTrimDialog dynamic import at MediaTab.tsx:673 stays as is.
4. **Vendor split is NOT a saving.** `manualChunks` for react-dom/zod leaves `initial` unchanged: the report sums the
   static closure of index.html (bundle-report.mjs `closure([...entries, ...preloads])`). Do not spend time on it.
5. domain/schemas.ts (21 KB) and zod (98 KB) in the first load are the big structural cost, but splitting them is a
   design change (the core worker already validates; the page may not need full schemas). Next release, measured
   first; not B1.

Items 1+2 give about 5.7 KB (headroom about 8.8 KB, +6.4 %); with 3 about 14-17 KB more (about +4.5 %). "Well
under" is only reached with item 3.

## 3. The card and the slot themselves: built lazy from birth (design for when they are rebuilt)

They are not B1 scope on this branch (10-operator.md:60). When built:

- **Rule that keeps them out of the first load:** `state/bake.ts` (428 lines) and `lib/pictureWords.ts` may be
  imported only from files inside the EditorView, LiveView, PlaylistsView or DiagnosticsPanel chunks, never from
  App.tsx, RegularFrame, Nav, TopBar/StatusBar, controller.ts, LibraryView, PresentationsTab. Pin it with a unit test
  in the style of the compact rules: read `dist` maps is too late for unit, so add a source-level test that walks
  static imports from `src/main.tsx` (skipping `import()` and `import type`) and asserts none of
  `state/bake.ts`, `services/bake.ts`, `services/bakePlan.ts`, `services/bakeGate.ts`, `lib/pictureWords.ts`,
  `PictureCard.tsx`, `PictureSlot.tsx` is reached. Cheap, red-first (add a static import, see it fail), and it
  explains a bundle failure by name instead of by 400 B.
- **Card (editor Slide tab):** `views/editor/PictureCard.tsx`, statically imported by SlidePanel.tsx. It is already
  behind the editor page chunk; a second `lazy()` inside it buys nothing for `initial` and adds a flash. No dynamic
  import needed. Loading state: none of its own; it reads the store, which is filled by bakeBoot.
- **Strip slot (PlaylistReadinessStrip):** the strip sits in a shared chunk loaded by LiveView and PlaylistsView.
  Static import of a small `PictureSlot.tsx` is fine for `initial`. Make it a separate dynamic chunk only if it must
  stay out of the LIVE view's parse cost; then: render nothing until loaded (fallback `null`, reserved height so the
  strip does not jump: the line is a warning, a layout shift during Go live is worse than a late line), start the
  import in `requestIdleCallback` after the playlist page mounts (timeout 2 s), never on hover (the strip is not
  hovered before it is needed), and never during a live service start (a GO never waits: the slot must not be on
  any path controller.ts awaits).
- **Store coupling trap:** bakeBoot is loaded only on the regular layout and installs the service; the card must
  import the SAME module instance of `state/bake.ts`. Vite will hoist it into a shared chunk between bakeBoot and
  the editor chunk; that is fine, but check the report that this shared chunk is not pulled into the initial
  closure by a stray static import (the test above catches it).
- **Regular total is the second gate and lazy does not help it.** bundle-report.mjs checks `regularTotal`
  (every non-worker script) against 2,232,981 x 1.08 = 2,411,619 B; main is at +5.5 % (about 2,355,800 B), so about
  55 KB raw is left for ALL new page code. A card + slot + words is 3-6 KB: fits. Also real load time: the venue PC
  (full profile) preloads every regular page before its Shell mounts (pages.ts `preloadFor`, REGULAR_PAGES), so a
  lazy page moves bytes out of the budgeted number but not out of the venue PC's start. Honest wording for the
  owner: lazy keeps phones and the first paint light; it does not make the venue PC load less.

## 4. Test plan (for the split, whichever items are taken)

1. Unit: the import-walk test of section 3 (new, red-first). pages.test.ts updated if `media` becomes a page.
2. Unit: tools/bundle-report.test.ts already pins 7 % passes / 9 % fails for both `initial` and `regularTotal`
   (:202, :222); no change needed. Do not touch tools/bundle-baseline.json (rebuild-plan.md:83 "nobody").
3. Build + `node tools/bundle-report.mjs --check --json`: record operator initial, initialGzip, regular total,
   compact first load, violations, before and after, in the PR. Expected after item 1: initial about 596.2 KB; a new
   `lazy NewSongDialog` line appears in the report (labelOf falls back to the file name).
4. e2e, existing specs only: the new-song flow (dialog opens, creates a song) at chromium and webkit-ipad; offline
   case: with the service worker installed and the network off, "New song" must still open (the lazy chunk is in
   `allFiles` precache, vite.config.ts `serviceWorker()`; confirm it is listed in dist/sw.js). First click on a cold
   cache with a slow network: the button must not look dead: keep `newSong` true and show the dialog when the chunk
   lands; a failed import (offline, not precached yet) must surface the existing chunk-retry words, not swallow.
5. Phones: run the phones suite once; compact first load and FILES_COMPACT must be unchanged for items 1-2 and
   re-recorded in the notes (not the baseline) for item 3.

## 5. If `bundle-report --check` fails at Integrate (decision table)

Check first WHICH line failed; the remedy differs.

| Failure                           | Likely cause in B1                                                                                                                                                                 | Do                                                                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| operator initial over by < 3.5 KB | words and schema members added to domain/protocol/degraded/health (10-operator.md section 5; branch already added `bannerGroup` and goLive.ts lines after the 599,976 measurement) | Move item 1 (NewSongDialog lazy) into B1: one file, about -3.8 KB, no picture code touched, no contract touched. This is the designated escape hatch. |
| over by 3.5-5.5 KB                | same, more of it                                                                                                                                                                   | Items 1 + 2.                                                                                                                                          |
| over by more                      | something static-imported a bake/store module into the first load                                                                                                                  | Find it with the report's source list (or the import-walk test); fix the import. Do not reach for item 3 inside B1.                                   |
| regular total over                | not expected (55 KB left)                                                                                                                                                          | Stop and ask (Q126 form); nothing lazy fixes it.                                                                                                      |
| output or stage over              | not this topic                                                                                                                                                                     | Q126 as written (rebuild-plan.md:245).                                                                                                                |

- Never `--write` the baseline to pass (Q99.a "lands as is", Q83.a "never re-record"; old brief line: "make the new
  code lazier ... if it still fails, stopAndAsk"). Note the old brief's remedy ("dynamic import of the picture card or
  the strip's picture slot") is not available now: neither exists. Item 1 is the working substitute; say so in the
  PR.
- Do it pre-emptively? Recommendation: measure first on the integrated head (10-operator.md ranks this first). If
  headroom is under about 1.5 KB, take item 1 into B1 anyway: every later review fix that adds a sentence would
  otherwise trip the gate at the worst moment. If headroom is 1.5 KB or more, leave it for the next release.
- Item 3 (MediaTab page) stays out of B1 in every case: it moves shared exports used by the compact chunk and the
  editor, touches pages.ts/pages.test.ts and the phone precache set, and wants its own PR with the phones suite.

## 6. For the PR text and the next release's first item (proposed wording, plain)

"Q99.a asked to load the picture card and the strip's picture slot lazily. On this code neither exists yet, and
the picture service already loads lazily, so that change frees nothing. The first load is at +7.x % for other
reasons (the library's media tab, the new-song dialog and the first-run setup page are in it). The next release
starts by moving those out (about 14-17 KB, to about +4.5 %), and builds the picture card inside the editor's own
chunk so it never enters the first load."

## Not verified

- No build: every saving is a source-map estimate from the Phase 0 main build, before the branch's later commits.
- Whether NewSongDialog's own imports are shared with the first load (if not, the saving is larger).
- The `canBake` share of capabilities.ts (600-900 B) is an estimate; it is used by bakeBoot only, but
  `deviceProfile`/`useProfile` in the same file are first-load, so the file cannot simply move.
- The exact regular-total figure on the integrated head.
