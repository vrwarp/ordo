# 15. e2e infrastructure: guidance for the flip (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 by `git show`, 2026-12-04 00:40-00:45Z. Nothing was run. Every "will" below
is a reading of the code, not a measurement; items marked CHECK name the one thing to confirm before acting.

## Ranked findings

### 1. (highest) After the flip, about 13 existing specs change hub mode without saying so

Mechanism: `prerenderConfig` (apps/hub/src/config.ts:180) makes an unset `ORDO_PRERENDER` follow the constant;
`wholeSlidesFor` (packages/importers/src/pptx-core.ts:136) is `prerender && (!lo || WHOLE_WITH_LIBREOFFICE)` with
`WHOLE_WITH_LIBREOFFICE = false` (pptx-core.ts:112); `nativeJob.ts:632` decides it once per import. So every hub that a
spec starts with `ORDO_LIBREOFFICE=off` and NO `ORDO_PRERENDER` becomes "on, whole slides, stand-in, W33, bake".
Only bake.spec.ts:127/440, pptx-raster.spec.ts:88 and pptx-prerender-import.spec.ts:228/257/290 pin the switch.

Unpinned no-LO hubs (file:line of the LO-off line): pptx-lineart:81, units-live:131, pptx-dense:118, pptx-tables:81,
pptx-guard:163, pptx-text:93, effect-units:180, editor-whole:59, pptx-decor:156, pptx-native:427, pptx-table-edit:66,
pptx-preview:119, sw2-seams:175.

Scenarios -> wrong outcome, most likely first:
- pptx-lineart.spec.ts:64-116: one slide of line art past the slide budget, no-LO hub, Audience 2 at 3840x2160 2d
  (line 99). After the flip the slide imports with a prerender record; no picture exists at Go live (line 95 goes live
  by API right after import), so the screens show the stand-in/fallback path with the 150 ms first-draw clock, and if
  an operator page is not open nothing bakes. The ink-share comparison with the harness (line 116) then measures a
  different drawing path; at 3840 a later picture would be the 1920 copy upscaled. Expect a changed number, not
  necessarily a failure. CHECK: `slides[0].prerender` after the flip on this deck.
- units-live.spec.ts:202-291 ("stand-in, and the line art fades in within 1 s of the GO", "GO 50 ms after its cue was
  armed"): the same heavy slide class now has two stand-in mechanisms (units, and B1's +150 ms). Its 1 s bound and the
  armed-50-ms case are exactly where the new chain changes timing.
- pptx-dense.spec.ts:44 (timeout 900 s, 80 MB deck): whole-slide planning plus keys for every heavy slide adds hub
  work; the dark-pixel share (line 94) reads a full 1920x1080 box on the live draw.
- editor-whole.spec.ts:49: asserts the note 'Too detailed to draw here while you edit; the screens draw it whole.' The
  editor's Drawing card is hidden while off (prerender.ts:37 comment) and visible when on: new card in the DOM of every
  editor spec on an "on" hub; a locator by text or position can now hit two elements.
- sw2-seams.spec.ts:195-234 (230 squares > MAX_DRAWN_OBJECTS 200, packages/pptx-scene/src/budget.ts:79): CHECK whether
  the slide is made by API (no import, so no record) or imported. If imported, "the screen holding the copy still draws
  the top square" now runs through the picture/stand-in path.

Recommendation: do not blanket-pin `ORDO_PRERENDER=off` on these (that would hide the release's real behaviour and is
close to the plan's "no loosening" rule). Run these 13 files once at constant false and once at true, same container,
retries 0, and diff per assertion. For each file decide in writing: (a) the subject is the pre-B1 drawing -> pin `off`
with a comment naming Q120, or (b) the subject is what screens show -> keep auto and update the expectation. D.md
lines 121-124 already warn about W33 and keys; it does not list these files.

### 2. The shared web server differs between CI and a machine without LibreOffice

playwright.config.ts:113-127 sets neither `ORDO_LIBREOFFICE` nor `ORDO_PRERENDER`. On CI (ci.yml:92 installs
libreoffice-impress) the shared hub is LO + on -> `wholeSlidesFor` false, imports unchanged. On a dev box or container
without soffice the same hub is no-LO + on -> whole slides. Scenario: pptx-loop.spec.ts (shared hub, no own hub) and
every shared-hub spec that imports a deck passes on CI and behaves differently locally, or the reverse. The Phase 0
container has LO 24.2 but "no hub Chromium" (phase0.md header), a third combination.
Also both paths inherit the shell: Playwright merges `process.env` into the webServer and hubproc.ts:69 spreads
`...process.env` before `this.env`. An `ORDO_PRERENDER=off` exported for a "both ways" gate run reaches the shared hub
and every unpinned own hub, but NOT bake/raster/prerender-import (they pin on). That is a usable both-ways lever for
finding 1; record in the gate log which env was exported, or a both-ways run is not what it claims.
Recommendation: the gate prints `GET /capabilities` (prerender.state/setting, LibreOffice state) of the shared hub at
start. Config edits are Track E's ("default no edit"), so prefer printing over pinning.

### 3. A slow LibreOffice probe flips the LO hub's plan

tools.ts:53 `TOOL_PROBE_MS = 30_000`; a timeout gives `state: 'broken'` (tools.ts:308-316). nativeJob.ts:630-632
treats broken as "LO present" (`lo !== 'absent' && lo !== 'off'`) after a recheck, so a broken LO keeps the LO plan
but the art waits on retries. Under `taskset -c 0,1` + `nice -n 19` + the heavy lock, a cold `soffice --version` with
a fresh profile dir can pass 30 s. Scenario: prerender-lo.spec arm H/I starts, LO is 'broken', the import stalls on
`LO_PROBE_RETRIES` and the arm fails on its own deadline: counted as an arm failure in a 30-run zero-failure gate
(plan section 5) when it is an environment failure. Reverse case: soffice missing from PATH in the gate container ->
'absent' -> the "LO" file silently runs the no-LO whole-slide plan and passes.
Recommendation: prerender-lo's beforeAll asserts LibreOffice `available` (and its version) from the hub's capabilities
and fails with that sentence; prerender.spec asserts `off`. Print both in the log.

### 4. nightly.yml: the no-LO row runs on a runner that HAS LibreOffice, and unpinned CPUs

nightly.yml:54-60: `hub: lo` -> prerender-lo.spec.ts at cpus "0,1"; `hub: no-lo` -> prerender.spec.ts, cpus "". Line 71
installs libreoffice-impress for both rows. So "no-LO" is true only if prerender.spec.ts sets
`hub.env.ORDO_LIBREOFFICE = 'off'` itself. Use `hub.env` (hubproc.ts:13), not the `process.env` save/restore pattern of
the 13 files above: that pattern leaks if `hub.start()` throws outside the try (pptx-text:93-96 and effect-units:180-183
appear to restore with no try/finally, CHECK), and then every later hub of that worker is no-LO.
The no-LO row unpinned means its PR-CI twin and the gate's "no-LO 1080 arms" at taskset 0,1 are three different CPU
conditions; say which one each number came from.
Also nightly.yml:80-81 needs at least one @nightly test per file or the list step fails: both spec files must exist with
a tagged test before the workflow can be dispatched (ports.test.ts:161-170 only checks rows, and row owners that do
not exist yet are tolerated at :134).

### 5. Operator-page baking becomes background load in every desktop operator spec on an "on" hub

`canBake` (apps/operator/src/lib/capabilities.ts:271-293) is ok for hub 'on', regular layout, secure context
(op.localhost is), OffscreenCanvas, Worker. After the flip every chromium-project spec that opens the operator page
against a hub with heavy slides starts baking 3840 + 1920 pictures. On two CPUs that competes with the hub, the output
windows and SwiftShader (chromiumargs.ts: the GPU process alone takes about 170 % of a CPU for one idle 1080 window).
Scenario: a timing assertion in an unrelated spec (flip skew, "within 1 s") goes red only when an operator page
is open; or a picture lands mid-test and the screen flips from live draw to picture between two captures (SSIM/diff
assertions taken seconds apart, e.g. pptx-native cue captures). `?bake=off` / localStorage `ordo.bake=off` exists
(bakeWorld.ts:18-21, "support only") as a diagnostic lever to attribute a failure; using it as a permanent pin is a
loosening and needs an owner word.
Phones/tablets are not affected (coarse pointer / compact -> unsupported).

### 6. pptx-media.spec.ts:133 cannot serve as a pass/fail gate in this container

phase0.md: 0/20 on main both pinned and unpinned; line 247 (`compositor` toBe 'webgpu') fails 16/20 and 18/20 because
SwiftShader WebGPU is not acquired; only 6 of 40 runs reach the 100 ms skew at line 315. After the flip its hub
(pptxHub, LO auto, unpinned) stays on the LO plan here, so no B1 change is expected in the deck's plan, but the output
half (pictures code present, 1080 default) is live. Compare per assertion in the same container as the notes say; a
head run of 20 gives about 3 samples of L315, far too few to say the skew did not regress. To get skew samples either
raise the repeat count until about 20 runs reach L315, or run where WebGPU is acquired (CI runner). Do not read
"L247 share unchanged" as evidence about the flip.
The L247 `expect.poll` has the 15 s expect timeout (config: `expect.timeout`): on 2 CPUs under nice 19 a late device
acquisition and a refusal look the same. Log `telemetry.compositor` history, not only the final value.

### 7. Shard placement and time

- Counts are 93/93 with @nightly inverted (ci.yml:115). Playwright shards by file order with workers 1, so adding
  e2e/prerender.spec.ts (sorts after pptx-text, before pro7-import) moves the cut: files near the boundary change
  shard. Re-derive with the exact ci.yml:119 command after the PR-CI arms exist, and record minutes, not only counts.
- prerender-lo.spec.ts is all @nightly, so it adds 0 to PR shards; "LO file in the lighter shard" (plan line 278) is
  moot for it. If any untagged test is ever added there it lands in PR CI at retries 1: exactly what Q124.a forbids.
  A cheap guard: a vitest check (like ports.test.ts) that every test title in prerender-lo.spec.ts carries @nightly.
- PR CI has `retries: 1` under ORDO_CI (playwright.config.ts:39). The plan says "passed on retry counts as a gate
  fail": the JSON report (ci.yml:119-122) has the flaky status; nothing reads it today. Gate step 3 must grep the JSON
  for `"status": "flaky"`, or run the gate with ORDO_CI unset and `--retries=0` as nightly does.
- Budget: ci.yml:66-77 estimates shard 2 at about 33 min of tests on a runner at 1.65x; finding 5's bake load and
  finding 1's extra hub work both add to existing files, not only the new spec. Re-time on the first staged PR.

### 8. Ports and data directories

- B1 rows 600-623 (ports.ts:302-321) are free of the others; `prerender-spare` names a spec file that does not exist,
  tolerated by ports.test.ts:134. If a third B1 spec appears, rename row and file together or the "each spec takes only
  its own rows" case goes red.
- Each row has "1 the same hub restarted or a second hub". HubProcess.start (hubproc.ts:39-49) waits 10 s for the old
  hub to stop answering, then throws "leftover of an earlier test". A restart arm that kills and starts on the same
  port while LO children (soffice, started in its own process group) still hold CPU on 2 cores can hit that 10 s. Use
  port index 1 for the take-over hub and reserve same-port restart for the arm that is about restart.
- Parallel tracks on one machine: the default base is a hash of the checkout path mod 15 (ports.ts defaultBase), so
  two of N worktrees collide with probability that grows fast (birthday bound: about 50 % at 5 worktrees). Under the
  heavy lock only one heavy run executes at a time, which hides it; any run outside the lock (helpers, a quick spec)
  must set ORDO_E2E_PORT_BASE. `reuseExistingServer: false` makes a collision fail loudly on the shared port, but an
  own hub on a colliding port is caught only by the 10 s leftover check, or not at all if the other run's hub is
  the one answering health (a spec then talks to another worktree's hub).
- Data: the shared hub is `.e2e-data/web-PORT` (config:117), own hubs `test-results/.e2e-data-PORT` unless
  ORDO_E2E_DATA_ROOT. Pictures are large (prerender-seed.ts: a 3840 PNG with noise 0.35 is about 9 MB); arm N
  (memory, many cues) at both sizes on a tmpfs /dev/shm-backed scratch counts against RAM and skews the memory arm.
  Keep ORDO_E2E_DATA_ROOT off tmpfs for memory arms, and note it in the log.

### 9. Seeding helper (e2e/prerender-seed.ts)

- `keyOf` (lines 41-60) returns the FIRST listed key for a slide and polls only until one exists. "A save writes its
  rows before it returns, a font or picture change's job a moment later": after an edit the listing can still hold the
  old key first-or-only for a moment, so a seed right after an edit can PUT under the stale key and succeed (the hub
  accepts a known key). The arm then waits for a picture that is never current: a timeout that reads as a product
  defect. Use `opts.not` with the previous key in every edit-while-live / cross-size arm; D.md line 58 describes the
  related hub defect (old key staying in prerenderKeys).
- `seedBothSizes` (171-184) is two PUTs, 1920 first. Between them a 3840 window (or any consumer of the 3840 row) sees
  one size. For arm Q (cross-size staleness) that window is the subject; for other arms seed before Go live.
- 503 `paused_during_service` is returned, not thrown, by `seedPicture` but THROWN by `seedBothSizes`: a spec that
  seeds another presentation during a service with seedBothSizes gets an exception in place of an assertable refusal.
- One-colour pictures decode in a few ms. Any timing arm seeded with noise 0 understates decode cost against Phase 0's
  finding that cold cost is decode-bound (0.6-1.3 s for photos). Timing arms should seed with noise (the helper's 0.35)
  and say so; `made` caches per colour, so 30 distinct colours at 3840 with noise is about 270 MB held in the test
  worker for the run: build them once per file, not per test, and reuse colours where the arm allows.
- The PUT sends a 9 MB body through Playwright's APIRequestContext with trace 'retain-on-failure' (config:45): request
  bodies are recorded into the trace. Many large PUTs inflate trace size and time on failure paths; use a context
  created outside the traced one (as `hubApi` does, CHECK) for seeding.

### 10. Flakiness sources specific to taskset 0,1 + the shared heavy lock

- `flock` serialises heavy runs but the lock holder still shares CPUs 0,1 with every unpinned process of the other
  tracks (D.md:143 "Other workers' jobs shared the machine (not controlled)"). A 30-run zero-failure acceptance on a
  machine with other tracks running measures the neighbours too. For gate runs, record load average at start and end
  of each run and treat a run with foreign load as not counted, decided before looking at its result.
- `nice -n 19` applies to hub, browser and LO alike; hub start has 30 s (hubproc.ts:88), the shared server 60 s
  (config:115), the LO probe 30 s (finding 3), expect 15 s, test 120 s. Under contention the first three fail as
  infrastructure, not as arms; classify by message before counting a failure against an arm.
- testPixelCue (helpers.ts:197-206) does bringToFront + 100 ms + screenshot. With pictures on, a 1x1 screenshot can
  land on the stand-in frame at +150 ms versus the picture; arms that read "what is shown" should read the flip ring,
  not this helper.
- Headless Chromium pauses rAF for pages not in front (helpers.ts:198 comment). An arm with a 3840 and a 1920 window
  on one hub (arm Q) has one window in the background: its flips are not presented, hold measurements on it are
  meaningless, and COMMON_ARGS' backgrounding switches do not cover rAF of an occluded tab in one context. Use two
  contexts/windows, or bring to front and discard the first interval.
- A hung test's worker teardown: hubproc.ts:52-57 kills hubs on process 'exit' with SIGKILL of the supervisor only
  (children are killed only if this test stopped them; the comment at :37 says they exit on their own within seconds). CHECK whether soffice children of a killed hub also exit: if not they keep CPU on
  cores 0,1 into the next run of a repeat-each series, which makes failures cluster after the first one. Between gate
  runs check for leftover soffice by pid from the hub log (never by name, per the plan).

## What I did not check

The contents of bake.spec.ts, pptx-raster.spec.ts, the iPad/phone specs, e2e/reportonly.ts, and whether the output
half on this branch already contains picture code (the branch has contract stubs only as far as I read). Findings 1
and 5 rest on reading the gate and import code, not on a trial flip run of e2e; D's trial flip covered unit suites
(D.md:95-98), not Playwright.
