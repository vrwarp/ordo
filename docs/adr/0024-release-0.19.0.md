# ADR 0024: 0.19.0, fixed backgrounds, object locks and Select one

Status: accepted (owner decisions of 2026-12-24 and 2026-12-25, recorded below). Date: 2026-12-25. Builds on ADR 0020
and amends nothing in it. The plan is [design/followup-0.17.0](../design/followup-0.17.0.md) (named for the release it
was first planned as).

## Context

- ADR 0020 records the planned roadmap as one release, written as 0.16.0. It shipped in **0.17.0**: the roadmap pull
  request (#76) and Decks (#78) went to main together, and #78 set `APP_VERSION` to 0.17.0. Main then shipped 0.18.0,
  generated backgrounds (#79, ADR 0023), with the fixes #81 to #84 and #80, the operator tidy. ADR 0020 keeps its file name and
  its wording; main owns ADRs 0021 to 0023.
- After #76 the owner asked for a follow-up in one pull request (#77): imported backgrounds that cannot be moved by
  accident, Lock and Lock position only on any object, and Select one in the multi-selection panel; plus the bake E5
  confirmation and a full e2e run. It was planned as 0.17.0 and then 0.18.0; it ships as **0.19.0**, the next minor
  after main's, with the `APP_VERSION` bump as its last commit (owner 2026-12-25). Main was brought in by merges, never
  a rebase: Decks with #83 and #84, then #79 with #81 and #82, then #80.
- The rule of the earlier releases holds: every behaviour has its own compile-time switch, read as an injected default
  and tested both ways (a test never edits one); with every new switch off the editor behaves as main's 0.18.0. Stored
  data stays compatible: the one new field is optional, and an older build strips it.

## Decision

Ship 0.19.0 with the three switches below on.

## For church volunteers: what is new in 0.19.0

- **Backgrounds from PowerPoint and ProPresenter stay put.** A click on an imported background no longer picks it up:
  it acts like a click on empty space, and box select and Select all leave it out. The background changes only through
  the Background controls (Change background, Remove background, Replace on all slides, dropping a picture as the
  background). To work on the picture itself, right-click the slide and choose "Unlock background", or use the same
  button in the slide's Background section.
- **Lock and Lock position only.** Any object can be locked from the options panel, the right-click menu, the floating
  bar or Alt+Shift+L. A Lock cannot be moved, resized, turned, deleted, reordered or changed; Lock position only keeps
  the object where it is (it cannot be moved, resized, turned, flipped or deleted) but its text, colours, effects and
  picture can still be changed, and it can be brought forward or sent back. A small padlock shows on a locked object;
  a click on it unlocks it. Copy, Duplicate and Select one still work, and a copy of a locked object is unlocked, so it
  can be moved off the original; a copied slide keeps its locks.
- **Select one.** When several objects are selected, the panel's "Select one" picks one of them alone, also a member
  of a group, with no long press or Alt-click (on an iPad too).

## Technical: switches

| switch                | where                                              | value | on                                                                                                                        | off (main 0.18.0)                          |
| --------------------- | -------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `BG_FIXED_ON`         | `apps/operator/src/views/editor/editorTools018.ts` | on    | an imported background (`origin.role 'bg'`, locked) is no hit target and never selected; "Unlock background"              | a click on the backdrop selects it         |
| `OBJECT_LOCK_ON`      | `apps/operator/src/views/editor/editorTools018.ts` | on    | Lock and Lock position only: panel, multi panel, right-click menu, floating bar, Alt+Shift+L, padlock badge, change guard | no `lock` is read or written               |
| `MULTI_SELECT_ONE_ON` | `apps/operator/src/views/editor/editorOptions.ts`  | on    | the multi-selection panel shows "Select one" (with `MULTI_PANEL_ON`)                                                      | no Select one in the multi-selection panel |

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
  slide's plain backdrop is its background: it follows its layout's background as the Background controls change it.
- **Decks' top bar and keys** disable what a selection's locks refuse (`lockRefusals`); in a mixed selection the
  commands act on the unlocked objects.
- **Main's #80** regrouped the bars and panels. Under a user lock the shared title and bar actions (`ObjectActions`)
  leave out Delete, and refuse Arrange under Lock; a Lock's floating bar is Unlock, Copy and Duplicate.

## Technical: versions and digests

- `APP_VERSION` 0.19.0 (`packages/protocol/src/index.ts`). The protocol's shared-source digest
  (`packages/protocol/src/version.test.ts`) was re-recorded at the unchanged version at each step with a note (the
  `lock` field, then each merge of main) and is recorded with 0.19.0 in the bump commit.
- `PRERENDER_VERSION` stays 2. The renderer digest (`packages/renderer/src/prerender-version.test.ts`) is re-recorded
  at version 2 with "same pixels": `lock` is never drawn.
- Converter version unchanged: no importer writes `lock`.

## Technical: bundle

`node tools/bundle-report.mjs --check` at the release head, against the recorded baseline (no `--write`):

| bundle                      | baseline        | 0.19.0         | change |
| --------------------------- | --------------- | -------------- | ------ |
| operator initial            | 603.2 kB        | 620.4 kB       | +2.8 % |
| operator regular total      | 2,958.1 kB      | 2,966.9 kB     | +0.3 % |
| output initial              | 195.8 kB        | 208.9 kB       | +6.7 % |
| stage initial               | 407.3 kB        | 413.4 kB       | +1.5 % |
| operator compact first load | (cap 600,000 B) | 352,610 B gzip | -      |

## Evidence

All on 2 pinned CPUs (`taskset -c 0,1`) with SwiftShader, one run at a time, `--retries=0`, at the merge of main #80
(2305172c); none is a loosened test, bound, wait or timeout.

- **Bake E5** (`e2e/bake.spec.ts`, the whole serial spec, so E6, E7 and E8 run each time too), 20 runs: **0 failures in
  20** (8 of 8 tests each, 104 to 115 s a run). "The picture stopped" after the press of Go live, against the 500 ms
  bound: 24 to 258 ms, median 44 ms. The fix under test is 27ddd0af (unit B16 in
  `apps/operator/test/bakeService.test.ts`); before it the head failed 3 in 13.
- **Full e2e, Chromium** (projects `chromium`, `chromium-android`, `chromium-tablet`; WebKit is a separate run below):
  385 tests, 365 passed, 15 skipped, 5 failed, in 2.6 h. Each failure was run again on main's tip (4c28ee04) in a
  worktree of its own:
  - `e2e/decks-editing.spec.ts:356` "a blank deck: its + and Layout…": fails on main's tip the same way (the second
    slide card does not appear after the reload, in a run of the whole spec); it passes alone. Main's.
  - `e2e/prerender-arms.ts` "arm N 3840" @nightly, both hubs: memory max 1043.6 and 1055.6 MB against the 950 MB
    ceiling, 0 of 222 GOs lost; main's tip fails both the same way (max 1055.3 and 1074.3 MB). Main's.
  - `e2e/editor-effects-deep.spec.ts:332` (§4.10 timings: soft edge p95 102.5 ms against 100 ms) and
    `e2e/pptx-native.spec.ts:82` @w3840 (a score under its floor within 15 s): both failed late in the 2.6 h run and pass
    when their spec runs alone, on this head (all 3 and all 2 of
    their tests) and on main's tip alike. Neither touches what this
    release changes (no lock, background selection or panel control is on their path).
- **WebKit iPad** (`e2e/ipad`, `webkit-ipad` and `webkit-ipad-portrait`): 42 tests, 41 passed, 1 failed, in 4.6 min. The
  failure, `e2e/ipad/chart.spec.ts:25` on the portrait iPad (a typed chart value not read back within 15 s), fails on
  main's tip the same way. Main's.
- **Unit suites** (`vitest --project unit`, 1005 files): see "Known limits" for the one test the merge of #80 left red.
- Typecheck (`pnpm typecheck`, with `tsconfig.e2e.json`): no errors. Biome: 0 errors, 76 warnings, the same 76 as main's
  tip. `pnpm build`: succeeded.

## Rollback to 0.18.0 (and earlier)

- An older build strips `lock` when it saves: the user's locks are lost. Nothing else is lost.
- Backgrounds read as they always did there (selectable). A background unlocked in 0.19.0 (`'none'`) is locked again
  once 0.19.0 opens a save an older build wrote.

## Known limits

- The three known failures that ADR 0020 wrapped as "warn and pass" are no longer wrapped: main emptied the registry
  (`e2e/known-failures.ts`, #81 and #82). The failures above that fail on main's tip are main's to fix.
- **Open at the merge of #80:** `apps/operator/test/lookCuts.test.ts` "text box, WordArt and lyric reach the targets
  by default" counts 39 visible controls in the Object panel against its target of 37 (41 less the drawer's 4). Main's
  #80 put the title row's Arrange, Duplicate and Delete in the panel, which brings main's own count to exactly 37; the
  Lock control of this release (the quick row's Lock button and its menu, per the plan) adds 2. The bound is not
  changed; the owner decides how the panel's Lock fits it.

## Named follow-ups

- Carry the opaque flag across prepare workers (3840 shadows), measured at 3840 against the release before it, with the
  renderer digest and `PRERENDER_VERSION` handled by the pixel rule (owner Q7, 2026-12-24).
- Envelope bent text on a machine whose fontconfig hints: snap each envelope slice's origin to where the hinted draw
  put it, so the unhinted fill lands on the same pixel grid (owner 2026-12-24, ADR 0020 "Named follow-ups").
