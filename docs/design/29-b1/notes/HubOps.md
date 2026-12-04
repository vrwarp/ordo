# HubOps notes (B1 rebuild): hub, domain and operator fixes

Worktree /home/user/wt/HubOps, branch b1r/HubOps from origin/claude/gallant-cray-w126y8 (7c8ba14). Light CPU only
(`taskset -c 2,3 nice -n 19`); the one e2e run held /dev/shm/b1/heavy.lock. Guidance read: 63 (step 1b), 66, 67, 68,
69, 70, 77 (change 0). Owner answers applied: Q132/Q138 (W33 words), Q133 (checklist), 4K uploads (a), QD1 (a),
Q105.d as O6, O3, O7. Red runs below are quoted from the run before the source change (or with the named
temporary mutation); every red was reverted before the commit.

## What, by ticket

### 67 W33 (domain, operator)

- C1 `SCREEN_PICTURE_MAX = 1920` (packages/domain/src/live.ts; apps/output/src/bounds.test.ts holds it equal to the
  output's `PICTURE_MAX_WIDTH`): a slide is pictured only with a row of at most 1920 (O3); a wider row is still listed.
- C2 each slide's rows sorted 1920 first in goLive (stable), so the row cap keeps the 1920 row. `files` order and the
  manifest id move with it (the hub tests' exact arrays updated).
- C3 W33 reads as Q132/Q138: '1 slide of "T" has no picture yet. In this service the screens draw it themselves, so it
  may appear a moment late.' / 'N slides of "T" have ... draw them themselves, so they may appear a moment late.'
  (PICTURE_MARK kept).
- C4 apps/operator/src/core/localResolve.ts `localResolveCaps()` = `{ prerenderOn: false, pictures: false }` used by
  `resolveLocal` (offline Go live, offline check, offline file list): the build switch no longer reaches it (the
  verified-after-draft form of guidance 67: no capability plumbing).
- C5 banner group 'other' titled 'Went live with a warning:' (no count); titles moved to lib/degraded.ts
  `bannerTitle`.
- Red (5 of 19 in goLive.prerender.test.ts): "expected [ 3840, 1920 ] to deeply equal [ 1920, 3840 ]", "expected
  [ 3840 ] to deeply equal [ 1920 ]" (the cap case, 10,002 slides, one resolve about 0.8 s), "expected [] to deeply
  equal [ Array(1) ]" (3840-only slide without W33), two wording lines. C4: "expected {} to deeply equal
  { prerenderOn: false, pictures: false }", "expected [ { presentationId: 'd', …(4) } ] to deeply equal []" (rows
  listed offline), the engine source pin. C5: "expected 'One slide went live with a warning:' to be 'Went live with a
  warning:'".

### 68 hub rows (apps/hub/src/prerenders.ts, hubevents.ts, routes.ts)

- Step 1 `GOLIVE_PICTURE_SIZES = [1920]` (4K uploads a): goLive lists and a service is told of 1920 only; a 3840 PUT
  is still 201, stored, listed in the picture listing and counted. Hub tests that expected a listed 3840 row now
  expect it stored, not listed (ON2, ON4, GL1, GL2, GL3, GL5). Red: "expected [ { slideId: 'big', …(3) } ] to deeply
  equal []".
- Step 2 `currentRows` by rowid, never the clock. Step 3 `addKeys` INSERT OR REPLACE (PK is (presentation, rev, slide,
  key), rowid table, no trigger: checked in db.ts) and the fill skips a slide only when its NEWEST row has the sig
  (`newestKeyRow`). New apps/hub/test/prerender-rows.test.ts (3 cases) and PK6 "a font uploaded then deleted again
  gives the slide its old key back". Red: 3 failed in prerender-rows ("expected [ Array(1) ] to deeply equal
  [ Array(1) ]" x2, the sig case), PK6 "timed out waiting for the old key back" with the old K:388 line.
- Step 4 hubevents guard first (a picture the service already has, in `prerendered` or listed not stand-by, spends no
  seq; red "expected 3 to be undefined", "expected 2 to be undefined"), then `put`: 503 paused while `known()` is
  false; the mode and the row read again after `store.put`, synchronous through the insert (a replacement that ends
  after Go live is dropped and released; another playlist's service: 503; an upload begun idle and ended live is
  announced; a retry during the service announces the stored picture). Step 5: announce to every slide whose current
  key it is (`slidesOfCurrentKey`); `keyInfo` deterministic. Red: all 6 new cases with the old put ("expected [] to
  deeply equal [ 1920 ]", "to have a length of 2 but got 1", "{ status: 201 … } to match object { status: 503 }",
  "promise resolved … instead of rejecting", "expected [ 'twin' ] to deeply equal [ 'big', 'twin' ]", the dropped
  replacement).
- Step 6 DELETE: 400 bad_key / bad_size before the lock check (size=abc, 100, empty); POST failed checks the key; a
  failure row is deleted only through a presentation that has the key and no picture of it left. Red: "?size=abc:
  expected 204 to be 400", "expected [] to deeply equal [ Array(1) ]".

### 69 dirty keys, fillNow (apps/hub/src/prerenderkeys.ts, libproc.ts, live.ts, hub.ts, liveview.ts)

- Changes 1-5 as the ticket with its correction (the `scanned` flag and `clean` set, no scan in `start()`), plus one
  deviation found by the hub suite: a presentation saved through the routes (its rows written by `keysFor`, a
  presentation change with no missing rows) is marked clean, else every direct `live.resolve` in the first 120 s
  after a start listed no rows (PS5 went red). And the one-process goLive waits only when something of the playlist
  is dirty (`LiveSource.ready` returns undefined otherwise); while it waits, commands sent behind it are chained
  after it, so "a command sent right behind a goLive" still applies to the new playlist (hardening.test.ts and
  review2 item 20 went red without the chain).
- `fill` catches a pool error per slide (logged), retries a slide once when a font or media change landed during
  its computation, and marks the id `failed` (dirty) when a row is missing; End service queues `failed` again once.
- The library process's bundle route awaits `fillNow(ids)` (not while a service runs) and `goLiveExtras` skips rows
  of a still-dirty presentation (`skipRows`, one warn line with the ids).
- Red (temporary mutations, all red): drop `pending` from dirty -> PK11 "expected false to be true"; drop the font
  `gen++` -> PK13 "expected [ [] ] to have a length of 2 but got 1"; `scanned = true` -> PK12 "expected false to be
  true"; drop `failed.add` -> PK12 "expected [] to deeply equal [ '01M9…' ]"; source lists a dirty presentation's
  keys -> ON-dirty "expected [ Array(1) ] to deeply equal []"; `ready` never waits -> "Target cannot be null or
  undefined"; libproc without fillNow -> "Target cannot be null or undefined"; libproc `skipRows: () => false` ->
  "expected [ Array(1) ] to be undefined". One mutation stayed green and is recorded as such: the source's
  `prerenders` guard alone (the domain already drops a row whose key is not in the (empty) key set; only stand-by
  rows pass it), so the `prerenderKeys` guard is the tested one.
- T6 ("changed twice during one save") added after the first notes: red with keysFor not queueing the id
  ("expected false to be true"). T2 measures elapsed time (< 5 s) against the real pool, not fake timers.

### 70 bake sizes (operator)

- `BAKE_SEND_SIZES = [1920, 640]` drives the upload loop and the missing sizes; `BAKE_READY_SIZES = [1920]`;
  `BAKE_UPLOAD_ORDER` stays pinned to the renderer. A test holds that every ready size is sent. e2e/bake.spec.ts
  expects two PUTs (1920, 640) and listing sizes [640, 1920]; docs/design/23-testing.md says so. S6 reader comments
  corrected in services/bake.ts, lib/capabilities.ts, state/bake.ts.
- Red (7 of 116 before the source change): classify table "expected { state: 'queued' … }", P8, "a key with its 1920
  is no item", B15 "expected [ [ '1920', 'image/png' ], …(2) ] to deeply equal [ …(1) ]", the ready sweep "expected
  [ Array(8) ] to deeply equal []", B16 "length of 2 but got 3", the constants pin "expected [ 1920, 3840, 640 ] to
  deeply equal [ 1920, 640 ]". B12 and B39 counted three PUTs per slide and now count two (stated in the tests).
- S5 and the renderer comments: done in continuation 2 (see below).

### 63 step 1b (operator)

- `ownCacheFiles(r) = screenFiles(r, PICTURE_MAX_WIDTH)` (import `@ordo/renderer/picture-contract.ts`) at the
  welcome and after-change fills, the offline download and the offline check (present, missing and the count).
  Since C4 the offline resolve has no rows, so the offline sites are a guard. Red: the engine source pin, "not to
  match /fillOwnCache\(resolved\.files/".

### 66 Q105.d (O6)

- apps/operator/src/lib/health.ts: a screen whose `budgets.rasterP95Ms` is above 10 (the 1080 budget) gets its raster
  and upload alarms as 'note' with " This screen runs above 1080, so this is listed here only, not in the top bar."
  appended; no budgets -> 'warn' as before. The top bar's filter is `topBarNotes` (tested). Fixtures of misc.test.ts
  moved to a 1080 screen; perfHealth.test.ts: the 4K row is a note (cell still amber), a 1080 row a warning. The
  renderer pins `perfBudgets(2560, 1440)` (15.2 / 4 / 178). design/29 B1 chain gets one sentence.
- Red: 4 failed ("expected [ [ 'raster', 'warn' ], …(1) ] to deeply equal [ [ 'raster', 'note' ], …(1) ]", the top
  bar "expected true to be false", perfHealth note). Mutations M2 (>=), M3 (threshold 20), M5 (?? 99), M6 (no warn
  filter) each red; renderer budget 10 + 21t red.
- C2.md section 5 still says "not built"; it is built here (C2's notes left to C2).

### Q133 checklist, QD1, 77 change 0

- lib/checklist.ts: the owner's sentence opens "Before the service". Red: "expected [ …(8) ] to include 'After
  importing or editing slides, le…'". Q78.a's "Press Make the pictures now before Go live" waits for its button.
- QD1 (apps/hub/test/demo-vm-prerender.test.ts): the service-worker hub's capabilities are exactly { state: 'off' }
  and `localResolveCaps()` keeps its services pictureless. Red with the hub answering on: "expected { state: 'on' }
  to strictly equal { state: 'off' }".
- 77: `liteHub(port, 'on' | 'off')` in e2e/pptxlive.ts (`pptxHub` takes the hub's env); 3 pinned off with the Q120
  comment (pptx-guard, pptx-dense, pptx-decor), 11 on (editor-whole, effect-units, live-frame, units-live,
  pptx-lineart, pptx-tables, pptx-table-edit, pptx-text, pptx-native, pptx-preview, sw2-seams); pptx-guard asserts
  capabilities prerender off, pptx-native on. e2e/envleak.test.ts red before the conversion ("expected
  [ 'editor-whole.spec.ts', …(12) ] to deeply equal []", "…(11)"), and with pptx-text restored ("expected
  [ 'pptx-text.spec.ts' ] to deeply equal []" on both). The CHECK lines and the ports.ts strings: continuation 2 (below).

## Runs

- Whole hub suite at the 69 change (taskset 2,3, nice 19, under the load of other workers): 1062 passed, 2 failed:
  review2 item 6 ("expected 29819 to be less than 20000", the known timing-flaky runaway-parse case) and
  pptx-rasters-import ("expected [ 'no-browser' ] to include 'font'", the hub's Chromium not started in time under
  load); both files alone: 23 passed.
- Before the first push (25c23b8): typecheck 0, biome lint 0 (31 warnings, none new), unit of domain, operator,
  output, hub: 3546 passed.
- Whole unit suite at fb1807f (after the rebase onto d39c4ad): 7562 passed, 1 failed: packages/protocol
  version.test.ts, the APP_VERSION digest of the shared client sources, moved by SCREEN_PICTURE_MAX in
  packages/domain/src/live.ts. That constant was pushed in 25c23b8, so the branch head was red on that test from
  25c23b8 until c47a560 moved it to prerender.ts (not a shared source; the digest is back to the recorded one; the
  domain, output bounds and version tests pass). Typecheck 0, biome lint 0 (31 warnings, as before).
- e2e at c47a560 (build, then `playwright test --project=chromium --retries=0`, the 14 files of guidance 77 plus
  bake.spec.ts, heavy lock held, 11:24:34Z-11:30:48Z): 34 passed, 5 failed, 4 did not run (serial files after a
  failure). All 5 failures are the same environment fault, "WebGPU device lost 3 times in a minute (Device was
  destroyed.); using Canvas 2D" (or the compositor '2d' instead of 'webgpu'): effect-units :100 and :167,
  live-frame :359 (A), pptx-lineart :64, pptx-native :74. Two of them (effect-units :100, pptx-native :74) start
  LibreOffice hubs this change does not touch, and pptx-lineart fails the same way with its hub pinned 'off' (the
  plan of before, a temporary edit, 11:31Z). So the kept-on and pinned-off specs' own assertions were not reached in
  those 5 files on this machine; bake.spec.ts E1-E8 (two PUTs) and the other 9 files passed. The 4 that did not run
  (live-frame after (A)) need a machine whose WebGPU holds.

- Final checks at the returned head (before the notes' last edit, code identical): typecheck 0, biome lint 0
  (31 warnings), whole unit suite 618 files, 7564 passed, 1 skipped.

## Continuation 2 (2026-12-04, 11:57Z-12:30Z)

- 77 CHECK (one run, 11:58Z-12:00Z, heavy lock, `taskset -c 0,1`, retries 0, the five files units-live,
  pptx-lineart, effect-units, pptx-tables, pptx-text with the table's added lines): the line-art decks of
  units-live, pptx-lineart and effect-units get NO picture record on an 'on' hub ("the line art slide has its picture
  record ... Received: undefined", all three files, both units-live tests). So, as the ticket says, those lines are
  dropped and the pins kept; with them the "listing empty" lines (no record, no key: nothing to list). live-frame's
  crowded slide is made by `POST presentations` (no `planRecord` on that route), so it has no record either and gets
  no line. Those specs' 'on' pins therefore change nothing they draw today; the stand-in path (record, no row) is not
  reached by them and stays with the picture arms (C1-int).
- Kept: pptx-tables `storedAsTheRuleSays` (every kind of hub) and pptx-text (both copies): a light deck stores no
  record; pptx-tables' upload hub reads `prerender.state` 'on'. Red: committed mutation tools/mutations/hubops-record
  (the import plans light slides and `planRecord` ignores `easyPlan`; the hub rebuilt with it, 12:07Z): pptx-tables
  :327 "- undefined, - undefined, + Object { live: [], why: [] } ..." and pptx-text "browser ... Received:
  {\"live\": [], \"why\": []}". (A first form that changed `planRecord` alone stayed green: the import skips light
  slides before planning; recorded so.) The capabilities line: red with the hub temporarily 'off' ("Expected: \"on\"
  Received: \"off\""). Green: pptx-tables 4 of 4 (probe run); pptx-text's record lines passed and the test then
  failed on this machine's WebGPU ("Expected: \"webgpu\" Received: \"2d\""), the environment fault below.
- ports.ts: the 14 rows name ORDO_PRERENDER=on|off for each hub without LibreOffice.
- 70 S5 (packages/renderer/src/bake.ts): `encodePicture` decodes and compares the 1920 PNG with its half canvas
  (`verify`, "1920: ..."), after the 3840 check; test-only hook `alter1920` in `EncodeOptions`; `encodeRgbPng`
  exported for the page helper. T7 = E4b in bake.browser.test.ts (opaque and translucent: fresh ok, a changed row
  and a 90 % cut both 'verify' with "1920: ", every canvas zeroed). Red: tools/mutations/hubops-1920 (no 1920 check)
  "opaque row: expected true to be false". Green: bake.browser.test.ts 52 of 52 (12:11Z-12:13Z, heavy lock).
  Comments at :648 and :818 (S6) corrected; design/29 gets one "As built in B1" line at the encode step.
- Whole unit suite with S5 (12:18Z-12:40Z, heavy lock, taskset 2,3, nice 19): 7566 passed, 1 failed:
  prerender-version.test.ts "The drawing sources changed (digest 9dcc86d7...)": bake.ts is a drawing source. The
  pixels are the same (the files are written as before; only a check is added), so the digest is recorded at version 1
  in the S5 commit itself (folded in before the push; no red commit pushed).
- 70 section 4 (left open by the ticket, unchanged): a 3840 PNG over 32 MiB still fails the bake though never sent;
  the 3840 encode and verify still run and are thrown away.

## Continuation 3 (2026-12-04, 12:45Z-)

- Retry of the WebGPU-blocked e2e files (build then `playwright test --project=chromium --retries=0` effect-units,
  live-frame, pptx-lineart, pptx-native, pptx-text; heavy lock, `taskset -c 0,1`, 12:46:02Z-12:49:10Z, at fffb53f):
  2 passed (pptx-native :409 without LibreOffice, pptx-text :83), 5 failed, 4 did not run. All 5 failures are again
  'Expected: "" Received: "WebGPU device lost 3 times in a minute (Device was destroyed.); using Canvas 2D"'
  (effect-units :100 and :167, live-frame :359 (A), pptx-lineart :64, pptx-native :74). Same environment fault as
  before; no code change from this run.
- No other open item of this step is codeable here: the C2.md line is C2's file.
- Checks at 72016d2 (docs only since fffb53f): typecheck 0, biome lint 0 (31 warnings, as before). Whole unit suite
  (heavy lock, taskset 2,3, nice 19, 12:54:29Z-13:17:00Z): 618 files, 7566 passed, 1 skipped, 1 failed:
  packages/pptx-scene smartart.test.ts M6 "expected 6964.350639 to be less than 5000" (a time bound, a package this
  step does not touch, under load); the file alone right after: 20 of 20 passed.

## Open items

- The e2e files blocked here by WebGPU device loss (effect-units, live-frame, pptx-lineart, pptx-native, and in
  this continuation also pptx-text after its record lines) need a run on a machine whose WebGPU holds (CI or the
  gate).
- C2.md section 5 says Q105.d is not built (built here; C2's file, left to C2).
