# B1 rebuild, step Fix: the review's findings

Worktree /home/user/wt/Fix, branch b1r/Fix from origin/claude/gallant-cray-w126y8 at fa54d70 (the reviewed head).
Inputs: the five lens returns after verification (`*.verified.json`) and the critic's return (`critic.json`) in
the session scratchpad's `b1r/review/`. Every finding with verdict confirmed or unclear, and every critic finding,
is listed in the outcomes below (the JSON is copied at the end). Owner questions are in this step's asks.

Machine: 4 CPUs (nproc). Unit runs `taskset -c 2,3 nice -n 19` unless stated; heavy runs (builds, e2e, browser
tests, the whole unit suite) under `flock /dev/shm/b1/heavy.lock`, e2e pinned `taskset -c 0,1`, not niced.

## 1. Code fixes, each red first

Each fix commit also refreshes the committed mutations its code change made stale (tools/mutate.test.ts 'applies to
the code as it stands'), so no commit of the step is red there; the refreshed unit mutations were re-run (section 3).

- correctness-2 (6d85fde, cue-flip.ts). A GO's expectFlip (go > 0; the arm sends go 0) drops every older cue's
  pending stand-in flip and an older pending real flip on a layer it names; main's base flip of a newer slide cue
  drops an older stand-in flip. Red first (the review's three probes, now cases on real LayerStacks):
  `expected 'si:F6' to be 'A'`, `expected 'F6' to be 'A'`, `expected 'si:F6' to be 'A'` (3 failed | 32 passed).
  Two fixtures that sent the next cue's ARM as a GO's expectFlip (cue-flip 'does not unprotect', contract S5b) now
  send go 0, as PictureLink.arm does.
- correctness-1 (8b769fd, live-state, operator SlideGrid, protocol digest). Q76.a, the recorded decision in force for
  B1: slide.editText is refused on a slide with a pre-render record; the hotfix item is not offered and a disabled
  entry reads 'Edit words: fix its text in the editor after the service'. Red first: `expected 'New words' to be
  'Verse 1'`. The shared-source digest is recorded at 0.12.5 in the same commit (219ac122...), the 0.13.0 bump covers
  it. Q152 asks the owner to confirm refuse vs accept-and-drop-the-picture.
- ordering-1 (56f4a4b, picture-link.ts, link-core.ts). A GO BACK releases the older cue's live fallback that
  LinkCore still tracks (the armed plan names it): cancel before the new GO's R0 job, key forgotten. Red first: the
  new case's cancel index -1 (the stream was [cancel pic+si only], job sl|m1||0|s1|, picture, standIn).
- ordering-2 (8436ce3, watchdog.ts, picture-link.ts). Q139 over O4 (Q139 says it refines O4): the watch carries the
  link's time and a generation that never beats is SILENT at its fresh grace from it. Red first: `expected 'ok' to
  be 'silent'` (watch at 1000, now 1400). The L1 case 'an asset worker gone for good' pinned 'never restarted
  again'; it now expects restarts [0, 1] and then the 2-per-60 s budget (no loop over 120 s).
- performance-1, -2 (874b677, stacks.ts, asset.worker.ts, picture-link.ts). pictureDecodeSize / pictureScale; a
  render 'refused' pictureGone fails the picture. Red first: `1680x944: expected false to be true` (the scan
  refused 1840 sizes with the old rule) and the link case `expected false to be true` (hasFailed).
- ordering-4 (6dc6041, giveup-clock.ts, picture-link.ts). Red first: `expected 175 to be 150` (render delay 25 ms).
- ordering-3 (465e8df, picture-link.ts). Red first: `cue 1 presented within 120 ms of its GO: expected 0 to be
  greater than 0` (link hub clock 500 ms ahead). The scheduled-GO case checks the screen instead of `at`.
- performance-4 (5ad79c6). Red first: `expected { afterFrame: 'unmarked', ... } to deeply equal { afterFrame:
  'hot', ... }`.

## 2. Docs, CI and privacy

- ci-ops-docs-privacy-2, -7 (40572c0): code and tool comments cite design/29 and ADR 0017, not docs/design/29-b1;
  no product comment names the rebuild's roles; armh-batch.sh's ledger lives beside its logs.
- ci-ops-docs-privacy-1 (2f4a997): the folder scrubbed of model names, scratchpad and journal paths, run ids, the
  session uuid and the private link (placeholders). Check at the head: the lens-5 greps (the model family words,
  the session scratchpad and journal path prefixes, run ids, artifact links, the session uuid) find nothing outside
  main's docs/README.md link and the audio codec. The O10 trim is the landing step's.
- ci-ops-docs-privacy-6 (73dadcf): nightly.yml pull_request paths cover the rest of the picture chain.
- critic-1, ci-ops-docs-privacy-5, -8, test-honesty-9, performance-3 (2534a78): release-notes-draft.md has the
  watchdog numbers of Q143-Q146, Q76.a, and a 'Not verified' section (the critic's list verbatim, F-I1..F-I4, arm
  I's Q118 rate unmeasured at the head, goldens CI only, WebGPU and pptx-media :133, the @nightly evidence, arm N's
  slope, the pre-flip safety arm as a pin, bitmap balance coverage, the WebGPU stand-in upload).
- test-honesty-5 (f0882ab, part): design/23 and nightly.yml say only arm N judges under a deadline and that the
  report-only shapes are unreached.

## 3. Tests and mutations

- test-honesty-1 (cce5b37): S7a and P1 error judge the ring's fallback flip less the worker's draw. Heavy run
  2026-12-06 04:05-04:11Z, build then `pnpm mutate m18f --run` (baseline and mutant, taskset -c 0,1, retries 0,
  hub without LibreOffice, 1 run each). Baseline: 'S7a: fallback on screen at +35.8 ms, its draw 15.2 ms (started
  +3.5): 20.6 <= 183.3 ok'; 'P1 error: fallback on screen at +13.1 ms, its draw 5.9 ms (started +7.7): 7.2 <= 183.3
  ok' (2 passed). m18f: 'S7a: fallback on screen at +1019.3 ms, its draw 2.1 ms (started +1001.4): 1017.2 <= 183.3
  FAIL'; 'P1 error: [["standin",184],["fallback",1033]] ... 1024.5 <= 183.3 FAIL'; 'm18f run 1 2/2 red, every
  Expect matched'.
- test-honesty-2, -3 (19a24c3, ef0578f, 609750a): a mixed-service stream case and m13 ('red, 1/78 failed, every
  Expect matched'); m1, m3 (with a new give-up case: `expected +0 to be 150` under m3), m5, each 'red as expected'
  through `pnpm mutate <id> --run` (unit). Not done: m20 (e2e), a reddening mutation for J, K, L. A mutant for
  stall S4 (the watchdog judging with nothing live) stayed GREEN ('ms4 run 1 0/1 stayed GREEN', 04:13Z): the link
  ticks the watchdog only while a job is live, so it was dropped.
- test-honesty-6 (9c9ef9f): the properties run f14's and f21's counterexamples first; under f14 the widened
  property fails, under f21 'per kind' fails (Counterexample [[push 0, push 0, push 1]] 3/3 runs), both green at
  the head (68 passed).
- test-honesty-8 (f05fc3d): arm I prints the Q117 line (print only; not run in this step).
- Mutation refresh: 25 committed patches went stale with the fixes; 20 re-anchored by offset, ab38, ab55, c1ad,
  c1p, c1s, ci5 rewritten at their new place. Unit ones re-run with `pnpm mutate <id> --run`: ab2, ab36, ab38, ab56,
  ab6, c1ab, c1ad, c1aw, c1bf, c1f, c1h, c1l, c1p, c1s, ci5, ef1, ef18, ef23, jf2, m2b all 'red as expected'. m18b
  also removes the new release path (ordering-1). E2E ones and ab55: see section 4 / the batch below.
- performance-6: arm Q's bitmap balance (3840) ran green ('render created 13, received 9, closed 6, transferred 13,
  held 3 ... balanced') but m26 against arm Q went red for another reason ('cue 5 (GO 2): never flipped'), so the
  check was not committed.

## 3b. After the first push (6d8bb9b): a regression found and fixed, the e2e checks

- The verification batch of the refreshed e2e mutations found m19's baseline red: S7f failed 'cue 9 (GO 3): never
  flipped' (04:46Z, then 2 of 2 reruns, 1 of 4 debug reruns). The ring showed cue 9 flipped by the base path ([flip,
  9, go 0, other]): its armed picture had been offered to a stack that did not keep it, the render worker answered
  'refused', and 874b677 had made the link fail a picture on any 'refused'. 9d47994 takes that rule out (the decode
  fix already removes the fit refusal) and turns the link case round: 'a picture the render worker did not keep ... is
  not failed: the cue's GO still races for it', red with the old rule ('expected true to be false'), green after.
  Rebuilt; S7f, arm Q and stand-in-prepared x6 at taskset -c 0,1 (04:51-04:57Z): 6 of 6 '3 passed'.
- E2E mutations re-anchored in this step, each `pnpm mutate <id> --run` (build, baseline, mutant, rebuild; taskset 0,1;
  hub without LibreOffice): ef12 red (unit 4/115 and arm M 1/1), m11 red (stall 2/3), m18b red (S7b 1/1), m19 red
  (unit 12/13, S7e 1/1, S7f 1/1, 04:57-04:59Z after the fix); ab55 (browser) red 1/3; c1bf re-anchored again and red.
- test-honesty-7 (0a25406): ab44-ab47 Expect lines; `--run --no-baseline` red as expected (ab44 1/3, ab45 1/3, ab46
  2/4, ab47 1/3), the clean tree's case lines ok (heavy batch 1 reports).
- The PR picture arms on the hub without LibreOffice, `--grep-invert @nightly`, retries 0, taskset -c 0,1, at 0a25406's
  build (04:59-05:04Z, 1 run): '20 passed (4.9m)' (stand-in, Q125 jump and jump away, stall S2/S3/S4, P1 x3, S7a-f,
  arm Q2, arm I, arm Q, pre-flip safety, arm H on). The LibreOffice hub and the @nightly arms were not run in this step.

## 3c. Continuation 2 (05:24-06:00Z): the critic's e2e case for correctness-1, m20, S4, J, K, L

All e2e runs on the hub without LibreOffice, `taskset -c 0,1`, retries 0, under the heavy lock, `pnpm mutate <id>
--run` (build, baseline, mutant, rebuild) unless stated.

- correctness-1, the critic's e2e hotfix-then-GO case (41b34d1): 'Q76.a hotfix then GO' (cue 5 live, cue 6 armed,
  slide.editText of cue 6, GO 6) requires the GO in bound, a picture flip of cue 6 and the service's words unchanged.
  A first form required the FIRST flip to be the picture and was red on the clean tree (a fallback won the race:
  'Expected: "picture" Received: "fallback"', 05:25Z); the arm now starts at the cue before. fx1 (the reducer's
  refusal removed), 05:26-05:27Z: baseline 'service words 'Pictured slide 7', first flip picture ... 1 passed';
  mutant 'service words 'Fixed words', first flip fallback' then 'Expected: "Pictured slide 7" Received: "Fixed
  words"' (the picture of the old words was flipped: the bug end to end), 'fx1 run 1 1/1 red, every Expect matched'.
  fx1 against the unit file: the Q76.a case fails ('red for another reason' only because the patch's Expect names
  the e2e case).
- m20 (12115d1): written as the link dropping a fallback draw's error. Against S7d's screen checks it stayed GREEN
  ('m20 run 1 0/1 stayed GREEN', 05:29Z): the asset worker ends the job itself and the stand-in stays either way.
  S7d now also requires the link's failed-fallback count (`__ordo.state().pictures.fallbackFailed`, O12) to rise by
  one; 05:31-05:32Z: baseline 1 passed, mutant 'the link handled the fallback error (counted once) ... Expected: 1
  Received: 0', 'm20 run 1 1/1 red, every Expect matched'. (A first form read `telemetry()`, which has no picture
  counts: red on the clean tree, 'Received: -1', fixed before commit.)
- Stall S4 (50ceaa6): fx2 removes O4 at all three places (the link's watchTick, judge's idle case, pingOutcome's
  void). 05:44-05:45Z: baseline 'watchdog records []' 1 passed; mutant '[["stall","silent",0,13,2067],
  ["respawn","",0,-1,2067]]', 'Expected length: 0 Received length: 1', 'fx2 run 1 1/1 red, every Expect matched'.
- Arms J, K, L (c1a3a17). Probes that stayed green: m24 (05:34-05:43Z; J and L green, K red only on an O11 warm gap
  of 168.3 ms, a timing flake, not the mutation's fault); a trailing 200 ms debounce of the link's sync (05:46-05:52Z,
  baseline 3 passed, mutant 3 passed: the race flips in goReceived, not in sync). fx3 (every flipCue at hub now +
  200 ms), 05:52-05:56Z with --no-baseline (the clean tree's 3/3 green was the run just before, same code): 'arm J:
  30 GOs: 0 ok ... 30 lost (30 late)', 'arm K: 25 GOs: 0 ok ... 25 lost (23 late, 2 unseen)', 'arm L w0 pictures: 13
  GOs: 0 ok ... 13 lost', 'fx3 run 1 3/3 red, every Expect matched'. J's rank check and K's revisit check are not
  shown catching a fault alone (Q154).
- Stability at c1a3a17's build, 05:56-05:58Z: 'Q76.a hotfix', S7d, stall S4 with --repeat-each=3: '9 passed'.
- Noted, not acted on: arm K's O11 judge failed once on a 168.3 ms warm beat gap with no fault in the window that
  ran m24 (the gap is at a picture job's end; the 160 ms limit is owner-pinned, Q144).

## 3d. Continuation 3 (06:06-07:20Z): the seventh batch of owner answers

- Q152 (768e9b7): see correctness-1 below. The hub took the fix (200); baseline 'Q152 hotfix then GO' 1 passed
  ('service words 'Fixed words', stale rows of the slide 1, held key sl|..., flips of cue 6 ["other"]'); fx1 red
  ('held key pic|..., flips of cue 6 ["picture"]', 'fx1 run 1 1/1 red, every Expect matched', 06:19-06:20Z). A first
  mutate run used a stale build (mutate's Build runs only around the mutant): the baseline was red, the build was
  then made first. Unit mutations c1aj and m13 re-run red after re-anchoring.
- Q151 (3ac8e79): see ordering-5. c1ab re-run red.
- O22 (2519079): see test-honesty-4. Runs 06:45-06:53Z, taskset 0,1, hub without LO.
- Q148 (9a94246): see correctness-4. PR picture arms (grep-invert @nightly) at its build: '21 passed (4.9m)'
  (07:08-07:13Z); arms J, K, L at 1920: '3 passed (2.9m)' (07:14-07:17Z); the L2 browser test under the lock 2 passed.
- Q153: built (patch kept in notes/Fix-q153-arms.patch.txt) and run twice, 06:55-07:04Z and 07:04-07:07Z: all four
  3840 arms fail on the hub without LibreOffice, with the ?picture=off side of arm L also losing GOs ('arm L 3840 w1
  off: 13 GOs: 11 ok ... 2 lost'); arm J 3840 '27 ok, 3 lost (3 late)' then hook '16 ok, 14 lost'; arm N 3840 '190
  ok, 32 lost (32 late)'. The first run overlapped an unlocked browser unit run of mine on CPUs 2,3; the second was
  clean. Blocking arms that fail are not committed; Q155 asks the owner.
- Not done in this step: O23 (chaos-output d after reload), O24 (units-live :192 at head vs main), O25 (W2 wording
  where deviceCanBake is false): not in the review's findings; left for the step that owns them.

## 3e. Continuation 4 (07:38-): O25 built; O24 and O23 measured

No owner answer to Q155 yet (plan read 07:38Z). O23, O24 and O25 had no step running them, so this continuation took
them.

- O25 (9dea506): the import card and the PowerPoint report pass `useDeviceCanBake()` (services/bakeGate.ts; the pure
  `deviceCanBakeOf` in lib/capabilities.ts): false for the Pages demo and any device the bake gate calls unsupported
  (a phone, compact layout, no OffscreenCanvas or Worker, ...), so the W2 form 'made on a computer with Chrome or Edge'
  shows there; true where the device bakes; undefined (the default wording) while the gate is unknown or the hub's
  switch is off. Red first: both containers rendered in node (no OffscreenCanvas, no Worker: the device cannot bake)
  `Received: "... the screens show a picture of each, made on this computer ..."` (2 failed); the pure case with the
  demo branch removed `expected true to be false`. Green after; operator suite 126 files, 1447 passed. design/29's
  import-whole paragraph says so.
- O24, units-live :192 ('a GO to a slide not prepared'), unmodified spec, chromium, retries 0, `taskset -c 0,1`, under
  the heavy lock, head = this branch's build (output rebuilt 08:03Z), main = 4c712d2's build in its own worktree.
  - First, back to back (07:45-07:50Z), 20 each: main 3/20 failed, head 7/20 (jump flip ms main up to 26.8, head up
    to 39.5; the 50 ms-after-arm GO head up to 72.4).
  - Then interleaved, 4 rounds of 10 (main, head, main, head, ...; 08:10-08:23Z): main 8, 9, 8, 6 = 31/40 failed,
    head 4, 7, 7, 7 = 25/40 failed. Jump flip ms, main: 18.4 28.9 -4.0 14.6 29.7 8.7 23.2 10.2 4.4 13.6 | 8.6 19.7
    19.5 5.8 -2.1 12.4 11.1 33.2 26.7 17.5 | 14.7 30.1 21.2 14.0 15.6 46.2 23.3 9.9 7.0 9.6 | 22.2 -3.8 8.5 -4.1
    14.9 18.1 8.7 34.0 -7.7 -2.0; head: 0.6 10.3 8.0 2.1 26.0 -0.5 10.3 3.1 1.2 40.2 | 23.9 25.5 18.8 14.6 -5.1 8.0
    12.8 1.2 21.3 27.7 | 23.8 14.3 18.9 29.6 28.6 28.8 -6.8 22.1 17.3 1.3 | -5.9 35.3 12.3 0.9 9.9 39.5 -7.1 7.3
    13.1 20.2. No load besides the runs (uptime load 0.00 after them).
  - What decides it: the frame cadence. The flip ring (debug print, not committed) shows the jump's flip sent by the
    link 24-30 ms before its `at` every time, and the render worker's frames running at 33 ms ('stall-run' records,
    max frame 33.3-50 ms) around it: a flip waits for the next frame, so a slipped vsync makes it 17-33 ms late. Idle
    missed frames in 2 s (telemetry, 12 runs each, 07:54-07:58Z) main mean 1.5, head 4.5; repeated 08:03-08:10Z with
    10 runs x 2 each, main 4.4, head 5.2: the first gap was drift, not the build. Chrome traces of 2 s idle (3 each):
    render worker busy 399-467 ms main, 369-459 ms head; link worker 21-30 ms main, 32-34 ms head; head's asset
    worker 13-14 ms (the 40 ms beats, about 60 wake-ups); every frame gap over 25 ms lies under a busy
    VizCompositorThread on both builds. A build with the asset beats every 5 s (experiment, reverted, 08:00-08:03Z):
    idle missed frames 0 0 4 4 7 12 7 8 10 1 8 7, 6/12 failed: the beats are not it.
  - Result: on this machine, run against main in alternation, the head does not fail :192 more often than main (25/40
    vs 31/40); the earlier 8-10/10 vs 4/10 (Integrate) and 7/20 vs 3/20 (above) were taken at different times on a
    VM whose frame cadence drifts. No head-vs-main difference was found to fix, and nothing was changed; the 17 ms
    bound is untouched. Main's own failure rate on 2 CPUs (4/10 to 31/40 here) is the PR's pre-existing 2-CPU limit
    (O24). Asked as Q156 whether this evidence closes O24.
- O23, chaos-output (d), CHAOS_DEBUG=1, retries 0, `taskset -c 0,1`, heavy lock, the head's build, with a debug dump of
  the output's state on the 'never showed cue 1' path (not committed): 15 runs 08:31-08:46Z and 25 runs 08:46-09:10Z.
  'never showed cue 1': 0/40 (Integrate: 2/20 at cd26c82). The white-before-first-frame form (pre-existing): 6/15 and
  12/25 = 18/40; every passing run reached 3 device losses and Canvas 2D (first good frame 1781-2591 ms).
  Main 4c712d2 in its own worktree, same settings, 20 runs 09:10-09:29Z: 'never showed cue 1' 0/20, the white form
  6/20 (Integrate: 6/20), every passing run 3 losses. So the new form did not come back in 40 head runs (2/60 over both
  sessions, 0/40 on main); the white form is 18/40 head vs 6/20 main today (Fisher p about 0.4), 26/60 vs 12/40 over
  both sessions. With no failing run there is no trace to read: the dump on the failing path stayed unused. The code
  read for the form Integrate described (black, cue null, 2 losses, hold released at about 4.4 s): the rebuild path
  (engine.ts deviceLost, createCompositor's adoptStacks) is main's apart from `framesDrawn`; host.ts gives the
  fresh canvas main's id (B1) but replaces it as main did; gpu.ts's composite scale is always a finite number in
  [1, 4] (stacks.ts compositeScale), so no NaN reaches the shader. No cause found, nothing changed, the test
  untouched. Asked as Q157.
- Checks at this continuation's head (09:30-09:38Z): typecheck 0; biome lint 0 errors (31 warnings, as before); whole
  unit suite, ORDO_CI=1, alone under the heavy lock: 625 files, 7922 passed, 1 skipped, 0 failed.

## 4. Not done, and why

Owner asks Q148-Q154 are answered (seventh batch, O21-O26) and built above. Open: Q155 (the 3840 arms fail on 2 CPUs).
Continuation 4: O25 built (9dea506); O24 and O23 measured, no head-only cause found (asked Q156, Q157).
Not done in this step: performance-5 (WebGPU stand-in pre-upload, no GPU here); performance-6 (a balance check with
a proven red at 3840 and across a respawn); ci-ops-docs-privacy-3 (bump, not this step's), -4 (needs the PR's run);
the timing measurements the critic asked for on the LO hub at taskset 0,1 (correctness-2 window, ordering-1/3/4).
Q154 is answered by O26 (J, K, L red by fx3 only; their rank and revisit rules held by unit mutations).

## 5. Outcomes (fix-outcomes.json)

```json
{
  "step": "Fix",
  "base": "fa54d70",
  "findings": {
    "correctness-1": {
      "outcome": "fixed",
      "sha": "768e9b7 (Q152; replaces 8b769fd's Q76.a refusal), 41b34d1 (e2e case, rewritten in 768e9b7)",
      "how": "Q152 (owner, replaces Q76.a): slide.editText of a pictured slide is accepted; the reducer records the slide's picture rows (go-live, stand-by, baked in service) in state.stalePictures (STALE_PICTURES_MAX, cleared at End service; prerender.add of a stale row not taken); link-core pictureFor compares row.key with that list so a stale row never fits and the slide is drawn live. The operator's refusal entry is removed. Red first: reducer 'expected Verse 1 to be New words', link 'the base path's flip of cue 1: expected undefined to be defined'. E2E 'Q152 hotfix then GO': baseline held key sl|..., flips of cue 6 [other], service words 'Fixed words'; fx1 (a stale row fits) red: held key pic|..., flips [picture] (1/1, every Expect matched, 06:19-06:20Z)."
    },
    "correctness-2": {
      "outcome": "fixed",
      "sha": "6d85fde",
      "how": "CueFlips.expectFlip of a GO (go > 0) drops older cues' pending stand-in flips and older pending real flips on the layers it names; a base flip of a newer slide cue drops an older stand-in flip. 3 new cases on real LayerStacks red first (si:F6 / F6 on screen after GO 7). Contract S5b and one cue-flip case model the next cue's arm with go 0, as the link sends it. Window on the LO hub at taskset 0,1 not measured."
    },
    "correctness-3": {
      "outcome": "no change needed",
      "why": "Refuted by the verifier, refutation upheld by the critic (routes.ts 423 lock, PrerenderStore.announce by current key). Its residual (a save racing goLive's resolve) is not closed: the link still matches rows without row.key (see correctness-1)."
    },
    "correctness-4": {
      "outcome": "fixed",
      "sha": "9a94246",
      "how": "Q148 (owner, 'ready' means held): the next cue's live-drawn slide is armed while its picture is not held and released (in-flight job cancelled) once it is; a GO shows the picture if held, else that slide at once. Red first: 'expected [] to have a length of 1 but got +0', then 'expected [] to include sl|m1||1|s2|'. PR arms 21 passed and arms J, K, L (1920) 3 passed at this build (taskset 0,1, hub without LO).",
      "left": "The cold-fallback timing on the LO hub was not re-measured."
    },
    "ordering-1": {
      "outcome": "fixed",
      "sha": "56f4a4b",
      "how": "PictureLink.supersede releases a superseded fallback that LinkCore still tracks (a GO BACK: the armed plan names it): cancel posted before the new GO's R0 job, the key forgotten so a later need re-sends it at its own rank. Red first: no cancel of sl|m1||1|s2| before the new job."
    },
    "ordering-2": {
      "outcome": "fixed",
      "sha": "8436ce3",
      "how": "Q139 (owner, refines O4): 'watch' carries the link's time; a generation that never beats is SILENT at its fresh grace from the watch (400 at 1080, 1600 at 3840), then the Q146 ping. The L1 case that pinned 'never judged' now sees one more respawn, then the budget turning pictures off. Q149 is asked to confirm the reading (non-blocking)."
    },
    "ordering-3": {
      "outcome": "fixed",
      "sha": "465e8df",
      "how": "An unscheduled B1 flipCue is sent with at 0 (due at once on the render worker's clock); a scheduled GO keeps its hub 'at'. Red first: a 500 ms hub-offset step left cue 1 unpresented 120 ms after its GO. The scheduled-GO case now checks the screen (no flip before 'at') instead of the field. Not measured on the LO hub."
    },
    "ordering-4": {
      "outcome": "fixed",
      "sha": "6dc6041",
      "how": "A fast-path flip answered 'missing' anchors the give-up at the GO's first flip (GiveUpClock.sent anchorAt); a render restart clears the anchor. Red first: give-up at GO + 175 with a 25 ms render delay, now GO + 150."
    },
    "ordering-5": {
      "outcome": "fixed",
      "sha": "3ac8e79",
      "how": "Q151 (owner): PictureQueue.busy does not count a cancelled running picture decode; its late result is closed and dropped. Red first: 'B started while the cancelled A still runs: expected [ A ] to deeply equal [ A, B ]'. The fallback's 'fbcancel' trace record is now written once a job (it was written twice when the picture flipped first, which put arm N's cadence over guidance 62's 20 records a GO: 20.20; the budget is unchanged)."
    },
    "ordering-6": {
      "outcome": "no change needed",
      "why": "Refuted by the verifier, refutation upheld by the critic: off() calls supersede, which liveEnds all three keys."
    },
    "performance-1": {
      "outcome": "fixed",
      "sha": "874b677, 9d47994",
      "how": "Decode at exactly the window's size (pictureDecodeSize) and scale inside the frame (pictureScale; opaque only where pictureFits says it covers), pictures and stand-ins. Red first: '1680x944: expected false to be true' (1840 refused sizes before). The first version also failed a picture on any render 'refused'; that broke e2e S7f (3 of 6 runs: a stack that did not keep an armed picture also answers 'refused') and was taken out in 9d47994 (S7f then 6/6 green): with the decode fitting, no fit refusal remains to re-request."
    },
    "performance-2": {
      "outcome": "fixed",
      "sha": "874b677",
      "how": "Same commit: every even size the aspect check accepts (W 320-7680) now fits, picture and stand-in; the standard wider sizes still cover."
    },
    "performance-3": {
      "outcome": "partly fixed",
      "sha": "2534a78",
      "how": "The PR draft's Not verified section states arm N's printed, unjudged slope and its unknown cause.",
      "left": "No slope bound (a new bound is an owner decision); no service-length window measured."
    },
    "performance-4": {
      "outcome": "fixed",
      "sha": "5ad79c6",
      "how": "CueFlips.afterFrame, presented, prune and render.worker afterEngineFrame are @hot (settle-only hold check alloc-ok); the lint scans render.worker.ts; a case requires the markers (red first: afterFrame 'unmarked')."
    },
    "performance-5": {
      "outcome": "not fixed",
      "why": "A WebGPU stand-in pre-upload needs a texture slot for the stand-in in gpu.ts and a GPU to verify; none here. Listed in the draft's Not verified."
    },
    "performance-6": {
      "outcome": "not fixed",
      "why": "A bitmap balance in arm Q (3840) was written and ran green (render created 13, received 9, closed 6, transferred 13, held 3; balanced) but the only leak mutation tried (m26 against arm Q) went red for another reason ('cue 5 (GO 2): never flipped'), so it was not committed (failing-first); a respawn arm needs per-generation counts. Listed in Not verified."
    },
    "test-honesty-1": {
      "outcome": "fixed",
      "sha": "cce5b37",
      "how": "S7a and P1 error require the ring's fallback flip, less the worker's draw of that job, within 183.3 ms. Baseline 20.6 / 7.2 ok; m18f (fallback posted 1 s late, records at the GO): 1017.2 / 1024.5 FAIL, red 2/2, every Expect matched (taskset 0,1, hub without LO)."
    },
    "test-honesty-2": {
      "outcome": "fixed",
      "sha": "19a24c3",
      "how": "A mixed-service unit case: a plain GO is main's base flip, with no race messages of its own; m13 (a slide with no row taken as pictured) turns it red, 1/78, every Expect matched."
    },
    "test-honesty-3": {
      "outcome": "fixed",
      "sha": "ef0578f, 12115d1, 50ceaa6, c1a3a17",
      "how": "m1, m3, m5 (unit, red as expected; m3 needed a new give-up case, nothing caught it before) and m13 (19a24c3) committed; table updated (609750a). m20 (12115d1): stayed GREEN against S7d's screen checks (the worker ends the job, the stand-in stays), so S7d now also requires the link's failed-fallback count to rise by one; m20 red (expected 1, received 0). Stall S4: fx2 (50ceaa6) removes O4 at the link's tick, judge's idle case and the ping's void: red on the forbidden respawn. Arms J, K, L: fx3 (c1a3a17, flipCue at hub now + 200 ms) red 3/3 (J 30/30 late, K 25/25 lost, L 13/13 lost per window).",
      "left": "J, K and L are red only under a timing fault; m24 and a 200 ms debounce of the link's sync stayed green on all three, and no mutation shows J's rank check or K's revisit check catching a fault alone (asked as Q154)."
    },
    "test-honesty-4": {
      "outcome": "fixed",
      "sha": "2519079",
      "how": "O22: arm L fails when a stand-in-only GO is not replaced within STANDIN_REPLACE_MS while its cue is live (flipring.ts standInReplaced), count printed against ?picture=off; tail STANDIN_REPLACE_MS + 500; a hooked window of rapid jumps reaches the rule (arm L at 170 ms Next showed no stand-in, fx4 stayed GREEN there). fx4 red: 'GO 12 cue 13: stand-in not replaced in 2000 ms while live' (1/1)."
    },
    "test-honesty-5": {
      "outcome": "partly fixed",
      "sha": "f0882ab",
      "how": "design/23 and nightly.yml corrected (earlier). Q153: arms J, K, L and N parameterized at 3840 through gatedWith/reportOnlyFor (patch in notes/Fix-q153-arms.patch.txt, not committed).",
      "left": "The 3840 arms fail on the 2-CPU hub without LibreOffice (blocking by Q153), also with ?picture=off: two runs 06:55-07:07Z, e.g. arm J 3840 3/30 and 14/30 lost (late), arm L 3840 off loses 1-2 GOs a window, arm N 3840 32/222 late. Not committed (no red commits); asked as Q155. The WebGPU arm L is listed as not run (Q153)."
    },
    "test-honesty-6": {
      "outcome": "fixed",
      "sha": "9c9ef9f",
      "how": "The widened property runs f14's counterexample and 'per kind' runs f21's, first; each red under its mutation, green at the head."
    },
    "test-honesty-7": {
      "outcome": "fixed",
      "sha": "0a25406",
      "how": "ab44-ab47 carry an Expect line on their golden case; with --no-baseline (the golden run exits 1 without WebGPU, the case line is ok on the clean tree) each is red as expected: ab44 1/3, ab45 1/3, ab46 2/4, ab47 1/3, every Expect matched."
    },
    "test-honesty-8": {
      "outcome": "fixed",
      "sha": "f05fc3d",
      "how": "Arm I prints permitWaitLine for its judged waits (no off window: stated in the line)."
    },
    "test-honesty-9": {
      "outcome": "fixed",
      "sha": "2534a78",
      "how": "The draft's Not verified section lists the pre-flip safety arm as a pin (m22 unit only)."
    },
    "ci-ops-docs-privacy-1": {
      "outcome": "partly fixed",
      "sha": "2f4a997",
      "how": "Model names, session paths, journal paths, run ids and the private link scrubbed from docs/design/29-b1 (0 hits for the lens-5 patterns at the head, outside docs/README.md which is main's).",
      "left": "The O10 trim (the folder not landing) is the landing step's."
    },
    "ci-ops-docs-privacy-2": {
      "outcome": "fixed",
      "sha": "40572c0",
      "how": "No shipped file points into docs/design/29-b1; armh-batch.sh keeps its ledger beside its logs (ARMH_LEDGER overrides)."
    },
    "ci-ops-docs-privacy-3": {
      "outcome": "not fixed",
      "why": "By rule of this step: APP_VERSION stays 0.12.5; the 0.13.0 bump is the release's last commit."
    },
    "ci-ops-docs-privacy-4": {
      "outcome": "not fixed",
      "why": "No GitHub Actions run can be made from here (Q122: the PR's pull_request run at the bump head is the route)."
    },
    "ci-ops-docs-privacy-5": {
      "outcome": "fixed",
      "sha": "2534a78",
      "how": "The draft states 160 x max(1, w x h / 1920 x 1080) capped at 400, fresh 400/1600, the Q146 ping."
    },
    "ci-ops-docs-privacy-6": {
      "outcome": "fixed",
      "sha": "73dadcf",
      "how": "nightly.yml's pull_request paths cover the watchdog, give-up clock, hosts, link, gates, engine, GPU, picture, goLive, hub live routes and live-state."
    },
    "ci-ops-docs-privacy-7": {
      "outcome": "fixed",
      "sha": "40572c0",
      "how": "No product comment names the rebuild's roles ('orchestrator', 'advisor')."
    },
    "ci-ops-docs-privacy-8": {
      "outcome": "fixed",
      "sha": "2534a78",
      "how": "F-I1, F-I2, F-I3, F-I4 in the draft's Not verified section."
    },
    "critic-1": {
      "outcome": "fixed",
      "sha": "2534a78",
      "how": "The PR-body draft has a Not verified section with the critic's list verbatim plus F-I1..F-I4, the Q118 arm I LO rate (unmeasured at the head), goldens CI only, WebGPU open with pptx-media :133, the @nightly evidence source and the 160/400/1600 numbers."
    }
  },
  "continuation2": {
    "commits": [
      "41b34d1",
      "12115d1",
      "50ceaa6",
      "c1a3a17"
    ]
  },
  "continuation3": {
    "commits": [
      "768e9b7",
      "3ac8e79",
      "2519079",
      "9a94246"
    ]
  },
  "continuation4": {
    "commits": [
      "9dea506"
    ],
    "decisions": {
      "O25": {
        "outcome": "fixed",
        "sha": "9dea506",
        "how": "Import card and PowerPoint report pass useDeviceCanBake(): false for the demo and an unsupported device (W2 wording), true where it bakes, undefined while unknown or the hub is off. Red first: both containers rendered in node showed 'made on this computer'."
      },
      "O24": {
        "outcome": "no head-only difference found",
        "why": "units-live :192 run in alternation 4x10 at taskset 0,1 (08:10-08:23Z): head 25/40, main 31/40 failed; the earlier gaps were cadence drift on the VM (idle missed frames main 1.5 then 4.4, head 4.5 then 5.2); asset beats every 5 s did not help. Nothing changed, bound untouched. Asked Q156."
      },
      "O23": {
        "outcome": "not reproduced",
        "why": "chaos-output (d) 'never showed cue 1' 0/40 at head (08:31-09:10Z) and 0/20 on main (09:10-09:29Z); the white form 18/40 head vs 6/20 main. No failing run to read, no cause found, nothing changed. Asked Q157."
      }
    }
  }
}
```
