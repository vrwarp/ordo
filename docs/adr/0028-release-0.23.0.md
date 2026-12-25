# ADR 0028: 0.23.0, fixed backgrounds, object locks and Select one

Status: accepted (owner decisions of 2026-12-24 and 2026-12-25, recorded below). Date: 2026-12-25. Builds on ADR 0020
and amends nothing in it. The plan is [design/followup-0.17.0](../design/followup-0.17.0.md) (named for the release it
was first planned as).

## Context

- ADR 0020 records the planned roadmap as one release, written as 0.16.0. It shipped in **0.17.0**: the roadmap pull
  request (#76) and Decks (#78) went to main together, and #78 set `APP_VERSION` to 0.17.0. Main then shipped 0.18.0,
  generated backgrounds (#79, ADR 0023), with the fixes #81 to #84 and #80, the operator tidy, and then 0.18.1, themes and
  layouts from an imported file (#85), with #86 to #90, then 0.19.0 (songs in a deck, #91, ADR 0024), 0.20.0 (Bible
  verses in boxes, #94) and 0.21.0 (accounts, private decks and the booth computer, #92, ADRs 0025 to 0027), with #93
  and #95 to #98, then 0.21.1 (the light of generated backgrounds, #99) and 0.22.0 (teams, #100, with #101). ADR 0020
  keeps its file name and its wording; main owns ADRs 0021 to 0027, so this record is 0028.
- After #76 the owner asked for a follow-up in one pull request (#77): imported backgrounds that cannot be moved by
  accident, Lock and Lock position only on any object, and Select one in the multi-selection panel; plus the bake E5
  confirmation and a full e2e run. It was planned as 0.17.0, then 0.18.0, 0.19.0 and 0.22.0; it ships as **0.23.0**,
  the next minor after main's 0.22.0, with the `APP_VERSION` bump as its last commit (owner 2026-12-25: the next minor
  after main's when main moves). Main was brought in by merges, never a rebase: Decks with #83 and #84, then #79 with
  #81 and #82, then #80, then #85 to #89, then #90, then #91 to #98, then #99, then #100 and #101.
- The rule of the earlier releases holds: every behaviour has its own compile-time switch, read as an injected default
  and tested both ways (a test never edits one); with every new switch off the editor behaves as main's 0.22.0. Stored
  data stays compatible: the one new field is optional, and an older build strips it.

## Decision

Ship 0.23.0 with the three switches below on.

## For church volunteers: what is new in 0.23.0

- **Backgrounds from PowerPoint and ProPresenter stay put.** A click on an imported background no longer picks it up:
  it acts like a click on empty space, and box select and Select all leave it out. The background changes only through
  the Background controls (Change background, Remove background, Replace on all slides, dropping a picture as the
  background). To work on the picture itself, right-click the slide and choose "Unlock background", or use the same
  button in the slide's Background section.
- **Lock and Lock position only.** Any object can be locked from the Arrange menu at the top of its options panel, the
  right-click menu, the floating bar or Alt+Shift+L; "Unlock" is in the same Arrange menu. A Lock cannot be moved, resized, turned, deleted, reordered or changed; Lock position only keeps
  the object where it is (it cannot be moved, resized, turned, flipped or deleted) but its text, colours, effects and
  picture can still be changed, and it can be brought forward or sent back. A small padlock shows on a locked object;
  a click on it unlocks it. Copy, Duplicate and Select one still work, and a copy of a locked object is unlocked, so it
  can be moved off the original; a copied slide keeps its locks.
- **Select one.** When several objects are selected, the panel's "Select one" picks one of them alone, also a member
  of a group, with no long press or Alt-click (on an iPad too).

## Technical: switches

| switch                | where                                              | value | on                                                                                                                      | off (main 0.22.0)                          |
| --------------------- | -------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `BG_FIXED_ON`         | `apps/operator/src/views/editor/editorTools018.ts` | on    | an imported background (`origin.role 'bg'`, locked) is no hit target and never selected; "Unlock background"            | a click on the backdrop selects it         |
| `OBJECT_LOCK_ON`      | `apps/operator/src/views/editor/editorTools018.ts` | on    | Lock and Lock position only: panel's Arrange menu, multi panel, right-click menu, bar, Alt+Shift+L, badge, change guard | no `lock` is read or written               |
| `MULTI_SELECT_ONE_ON` | `apps/operator/src/views/editor/editorOptions.ts`  | on    | the multi-selection panel shows "Select one" (with `MULTI_PANEL_ON`)                                                    | no Select one in the multi-selection panel |

- None of them changes pixels on any screen: no `drawnPart` or `sigMarks` bit, and `PRERENDER_VERSION` stays 2.
- Per window, `?edopts=-multiSelectOne` takes the off path of Select one, like the other editor options.

## Technical: what was built, with the owner's decisions

- **The field.** `lock: 'all' | 'position' | 'none'` on every object (`packages/domain/src/schemas.ts`, optional, a
  malformed value dropped and the object kept), apart from `locked`, the content mark on imported art. One helper,
  `userLockOf` (`apps/operator/src/views/editor/ops/userLock.ts`), reads it: an imported background with no stored
  lock reads as Lock, so no importer writes the field and import digests did not move; `'none'` keeps an unlocked
  background unlocked across a save. `lock` is in every not-drawn set, so a locked object keys, reaches and pictures as
  it does unlocked.
- **The change guard.** `lockGuard` runs in the editor store's `change()` after the file-form guard and refuses an
  edit that would change a locked object, with the toast "Locked. Unlock it to change it."; the UI disables what it
  would refuse, so the toast is a backstop. Exemptions: `'background'` (the Background controls, on role `'bg'`
  objects only), `'slide'` (whole-slide operations: deleting, duplicating and moving slides and sections, pasting
  slides, re-import) and `'deck'` (deck-wide commands).
- **Owner decisions (2026-12-24).** Q1: an object Copy, Paste or Duplicate drops the lock; slide copies keep it. Q2:
  Apply theme, Replace on all slides and replacing a font everywhere change locked objects (`'deck'`); Find & replace
  skips them, as it skips `locked` art. Q3: locking is no edit (the slide still reads as unedited) and a re-import
  carries the lock to the object with the same `origin.shapeId`. Q4: Lock refuses Bring forward and Send backward; Lock
  position only allows them. Q5: Delete under Lock position only is refused. Q6: Alt+Shift+L toggles Lock. Q7: the
  opaque flag across prepare workers is left for later (named follow-ups).
- **Layouts (owner 2026-12-25).** Applying a layout to a slide, and a layout edit that carries over to its slides,
  apply and pass over user-locked objects, as they pass over `locked` placeholders: a Lock or a Lock position only
  keeps its box and content (a locked picture box is kept, not dropped), and a Lock keeps its place in the stack. The
  same holds for main's layouts from an imported file (#85): applying one, or carrying a layout edit over, passes over
  user-locked words, art, picture places and shapes, and a layout edit that moves a picture place leaves a locked one
  where it is. A picture dropped into an empty picture place, or added with its "Add a picture" button, skips a Lock
  (the picture is added on its own); Lock position only takes it, as Replace does, and keeps the lock. The Theme
  dialog's "Use on every slide" is a deck-wide command (`'deck'`, Q2), like Apply theme.
- **The layout backdrop (owner 2026-12-25, as built).** The plain backdrop (`role 'bg'`) of a slide made from a layout
  is the slide's background and follows its layout: a layout's background colour reaches its slides, as the Background
  controls change it. Imported picture backgrounds stay fixed.
- **Decks' top bar and keys** disable what a selection's locks refuse (`lockRefusals`); in a mixed selection the
  commands act on the unlocked objects.
- **Main's #80** regrouped the bars and panels. Under a user lock the shared title and bar actions (`ObjectActions`)
  leave out Delete; a Lock's floating bar is Unlock, Copy and Duplicate. The panel's own Lock control is the title
  row's Arrange menu (owner 2026-12-25): "Lock" and "Lock position only" are items in it, or "Unlock" when the object
  is locked. Under Lock its four ordering items are disabled (Q4) and "Unlock" is not; under Lock position only the
  ordering items stay enabled. The floating bar's Arrange is the ordering items only. So the panel gains no visible
  control, and `apps/operator/test/lookCuts.test.ts` passes at its target of 37 without a change to it.
- **Main's songs in a deck (#91).** The repeats of a song's section stay the same (`followSongs`), and a user lock is
  part of what they share: a lock set in one singing goes to every singing, and locking is no edit the guard refuses.
  A song is pasted into a deck, so each singing has object ids of its own, the plain backdrop (role 'bg', read as
  Lock) included, and the repeats take the edited singing's objects under its ids. So `change()` checks the edit
  itself as before and what the repeats take with `songFollowGuard` (`ops/userLock.ts`): an object whose id its slide
  did not have is checked against the object that stood at its place, with the edit's exemption; typing into a locked
  lyric is still refused in every singing (b5c734e9). The song's own commands rewrite its slides whole and pass the
  exemption of their kind (41b8d1c9): "Only this one", "Make it match again", the typed order and the lines per slide
  `'slide'` (whole-slide writes, as Duplicate); the song's look `'deck'` (as Apply theme, Q2); the background for the
  whole song `'background'`. Both found by `e2e/decks-songs.spec.ts:36` after the merge; tests first in
  `apps/operator/test/songLock.test.ts`. A copied slide keeps its locks with main's verse marks (`cloneSlide` with its
  readings).

## Technical: versions and digests

- `APP_VERSION` 0.23.0 (`packages/protocol/src/index.ts`). The protocol's shared-source digest
  (`packages/protocol/src/version.test.ts`) was re-recorded at the unchanged version at each step with a note (the
  `lock` field, then each merge of main; at main's 0.18.1 for the merge of #85 to #89, digest
  `c0023aeae04af6cb9295a1e2402c34045fefae652517bd1372f5de8df3295c9e`; at main's 0.21.0 for the merge of #91 to #98,
  digest `353e8912dcf80f6a329d9e77fca05e62821f503aed62b07cce575b81db0f8f17`; at main's 0.21.1 for the merge of #99,
  digest `dfa2b6b135a78b6bc73b21ea0ba0ffd871e1d75ae31334fcec9bc1c995d14e97`; last at main's 0.22.0 for the merge of
  #100 and #101, which changed no shared source, the same digest) and is recorded with 0.23.0 in the
  bump commit.
- `PRERENDER_VERSION` stays 2. The renderer digest (`packages/renderer/src/prerender-version.test.ts`) is re-recorded
  at version 2 with "same pixels": `lock` is never drawn. With main's renderer change of #86 (a stand-in is not copied
  while its cue's slide is on its way) merged, it reads `98976fe869aa29c21c0c49c021413f5042e34fbdffa56f5e094cf2af8b63ae8b`
  at version 2, as main's `PRERENDER_VERSION` has it; with main's lower third of a verse box (#94, same pixels) merged,
  `694fef0c08e5c7736b64706d4514f2aec08077b79877dae30c529a9822757676`, still at version 2.
- Converter version unchanged: no importer writes `lock`.

## Technical: bundle

`node tools/bundle-report.mjs --check` after the merges of #91 to #99 and the song lock fixes (41b8d1c9), against main's recorded baseline
(no `--write`):

| bundle                      | baseline        | 0.23.0         | change |
| --------------------------- | --------------- | -------------- | ------ |
| operator initial            | 629.6 kB        | 663.2 kB       | +5.3 % |
| operator regular total      | 3,069.3 kB      | 3,234.4 kB     | +5.4 % |
| output initial              | 194.4 kB        | 202.2 kB       | +4.0 % |
| stage initial               | 407.0 kB        | 410.2 kB       | +0.8 % |
| operator compact first load | (cap 600,000 B) | 375,410 B gzip | -      |

## Evidence

All on 2 pinned CPUs (`taskset -c 0,1`) with SwiftShader, one run at a time, `--retries=0`, after the merges of main
#85 to #90 (69e55e46, then 75979deb with the library fix below); main's tip is 8cba9b94 in a worktree of its own, run
the same way. None is a loosened test, bound, wait or timeout.

**After the merges of main #91 to #101** (4b9dc9b2, 515f49ee, a0475ea5, with the song lock fixes b5c734e9 and
41b8d1c9), the same way:

- Typecheck no errors; Biome 0 errors (113 warnings); `pnpm build` and `bundle-report --check` within budget (table
  above, re-measured at a0475ea5: operator regular total 3,235.9 kB, compact 375,443 B, the rest unchanged).
- Unit, every package at 41b8d1c9: 1074 files, 12650 passed, 2 skipped; `apps/hub`, `apps/operator` and
  `packages/protocol` again at a0475ea5: 484 files, 5390 passed, 1 skipped. At 4b9dc9b2 one main test failed once:
  `packages/domain/src/passage.test.ts` "after any edits every mark stands before its own verse", a fast-check property
  of main's #94 (seed 1927541118); it fails the same with that seed on main's tip 06a26c75 (the file and `textEdit.ts`
  are main's, unchanged here). Main's.
- e2e, Chromium, the specs #91 to #101 touch and this release's: at 4b9dc9b2 82 of 83 (accounts, accounts-lists,
  accounts-lock, decks, decks-editing, decks-files, decks-saving, decks-songs, decks-verses, editor-group,
  editor-lock, editor-options, editor-slides, editor-table, editor-unsaved, editor-wordart, list-swipe, touch-holds);
  the failure, `e2e/decks-songs.spec.ts:36`, was this release's lock guard against main's song repeats, fixed in
  b5c734e9 and 41b8d1c9 (above). Then at 41b8d1c9 decks-songs, editor-lock, decks-editing, decks-verses and
  generated-backgrounds 26 of 26, and at a0475ea5 accounts-teams, accounts, accounts-lists, decks-songs, editor-lock
  and decks 22 of 22.
- Bake E5, the whole spec 5 times at 4b9dc9b2 and 5 times at a0475ea5: 10 of 10 (8 of 8 tests each).

- **Bake E5** (`e2e/bake.spec.ts`, the whole serial spec, so E6, E7 and E8 run each time too):
  - At 69e55e46, 3 failures in 40 runs. Two (one with the page's diagnostics) were "a picture is being made" timing out
    after 120 s: the presentation the spec creates after the page opened never reached the page's library, so no
    picture was started. Main's tip failed the same way once in 35 runs (20 of the whole spec and 15 with the
    long-task probe below): the core's library snapshot, when it landed, undid the deltas the socket had brought while
    it was on its way, and a load asked for while one was in flight got the earlier read back. The library code is
    the same on both, so this is main's; it is fixed here (c45b6c74, failing test first: `librarySnapshotRace`, 4
    tests). The third was the 500 ms bound itself ("the picture stopped"), below.
  - At the fix (c45b6c74 and 75979deb), **0 failures in 20 runs** of the whole spec (8 of 8 tests each, 99 to 105 s a
    run), and 15 of 15 E5 runs with the probe. "The picture stopped", against the 500 ms bound: 24 to 466 ms, median 46
    ms; main's tip in its 20 runs: 26 to 123 ms, median 36 ms.
  - The 500 ms miss (1 in 75 runs on this head, 0 in 35 on main's tip): the first read of the page's state after the
    press was sent 157 ms after it and did not answer within the bound, while the test worker served about 100 file
    reads that the spec slows by 1 s each and that came due at once. A probe in the page (15 E5 runs on each tree,
    interleaved) saw no long task on the page around the press, and the picture stopped on the page 3 to 102 ms after
    it on this head (4 to 56 ms on main's tip) while the spec measured up to 514 ms here (228 ms on main's tip). The slow tail is on the
    test's side of the wire on both trees; it is longer here, and its cause is not found. Unclear.
- **Full e2e, Chromium** (projects `chromium`, `chromium-android`, `chromium-tablet`) at 75979deb: 388 tests, 374
  passed, 10 skipped, 4 failed, in 2.7 h. Each failure was run again on main's tip and alone on this head:
  - `e2e/prerender-arms.ts` "arm N 3840" @nightly, both hubs: memory max 1071.3 and 1085.1 MB against the 950 MB
    ceiling, 0 of 222 GOs lost; main's tip fails both the same way (max 1056.8 and 1079.7 MB). Main's.
  - `e2e/generated-backgrounds.spec.ts:105` "a scene chosen for a song moves…": "a still" changes 0.0125390625 of the
    screen in 1.5 s after the still switch. Its spec alone failed 2 of 3 on this head and 1 of 3 on main's tip, with
    the same fraction to the last digit. Main's.
  - `e2e/editor-effects-deep.spec.ts:332` (§4.10 timings: soft edge p95 126.3 ms against 100 ms), 72nd test of the
    run: passes alone on this head and on main's tip, and the same first part of the run (the 14 spec files up to and
    including it) passes on both (73 of 73 here, 72 of 72 on main's tip). It failed last time too (102.5 ms, late in
    the run). Unclear; what it times is the redraw of a picture's effects, which this release does not change.
  - `e2e/pptx-native.spec.ts:82` @w3840, unclear last time, passed in this run.
- **WebKit iPad** (`e2e/ipad`, `webkit-ipad` 21 of 21, `webkit-ipad-portrait` 20 of 21): the failure,
  `e2e/ipad/chart.spec.ts:25` on the portrait iPad, failed on main's tip last time and passes alone on both trees this
  time. Main's.
- **Unit suites** (`vitest run` at the root, every package) at 75979deb: 1017 files, 11528 tests passed, 1 skipped.
- Typecheck (`pnpm typecheck`, with `tsconfig.e2e.json`): no errors. Biome: 0 errors, 79 warnings, none in the files
  this release touches. `pnpm build`: succeeded.

## Rollback to 0.22.0 (and earlier)

- An older build strips `lock` when it saves: the user's locks are lost. Nothing else is lost.
- Backgrounds read as they always did there (selectable). A background unlocked in 0.23.0 (`'none'`) is locked again
  once 0.23.0 opens a save an older build wrote.

## Known limits

- **Main's: the verse-mark property** (`packages/domain/src/passage.test.ts`, #94) fails for seed 1927541118 on main's
  tip as here ("Evidence"); it is main's to fix.
- The three known failures that ADR 0020 wrapped as "warn and pass" are no longer wrapped: main emptied the registry
  (`e2e/known-failures.ts`, #81 and #82). The failures above that fail on main's tip are main's to fix.
- **Open: two timing tails, unclear.** The bake E5 miss of its 500 ms bound (1 in 75 runs here, 0 in 35 on main's
  tip; on the test's side of the wire, see "Evidence") and `e2e/editor-effects-deep.spec.ts:332` in a full run (soft
  edge p95 over 100 ms, twice in two full runs, never alone or in the same first part of the run). Neither bound was
  changed.
- **Fixed here, main's: the library snapshot race.** `apps/operator/src/core/libraryStore.ts` applies the deltas that
  arrive while a snapshot is on its way on top of it, and runs one more read for a load asked for meanwhile
  (c45b6c74); main's tip has the same race (bake E5, 1 in 35).
- **Resolved: the panel's control count.** At the merge of #80, `apps/operator/test/lookCuts.test.ts` ("text box,
  WordArt and lyric reach the targets by default") counted 39 visible controls in the Object panel against its target
  of 37: main's #80 brought its own count to exactly 37, and this release's quick-row Lock button and its menu added
  2. The owner chose (2026-12-25) to put Lock and Lock position only in the title row's existing Arrange menu (see
  "Main's #80" above); the test passes at 37, and its bound was not changed.

## Named follow-ups

- Carry the opaque flag across prepare workers (3840 shadows), measured at 3840 against the release before it, with the
  renderer digest and `PRERENDER_VERSION` handled by the pixel rule (owner Q7, 2026-12-24).
- Envelope bent text on a machine whose fontconfig hints: snap each envelope slice's origin to where the hinted draw
  put it, so the unhinted fill lands on the same pixel grid (owner 2026-12-24, ADR 0020 "Named follow-ups").
