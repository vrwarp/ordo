# Integrate notes: the flip, ADR 0017, the docs, the integration runs (2026-12-05, 21:57Z-)

Worktree /home/user/wt/Integrate, branch b1r/Integrate, new from origin/claude/gallant-cray-w126y8 cd26c82 (nothing to
stash). A clean main worktree /home/user/wt/Integrate-main at 4c712d2 for the same-container comparisons. Logs in the
scratchpad (int/). Heavy runs under the heavy lock, one at a time; timing comparisons `taskset -c 0,1`, not niced.

## 0. Entry check

- Every step's head is on the branch: C1-int 970efec, HubOps 9bd6a8f, E-arms 502d241, and the later EFix 28263e5,
  EFix2 bd2516b, EFix3 cd26c82 (`git merge-base --is-ancestor`, all true).
- origin/main = 4c712d2 at 21:57Z and again before the push at 23:05Z: main has not moved, no merge needed.
- docs/design/29-b1/flip.patch applied cleanly (`git apply --check`) at cd26c82.
- Typecheck 0, biome lint 0 errors (31 warnings, as before) at cd26c82. Whole unit suite at constant false: not re-run
  here; EFix3 ran it at c125f91 (code identical to cd26c82, docs only since): 624 files, 7881 passed, 1 skipped.

## 1. Commits

| commit  | what                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| b58b6bd | the flip: flip.patch applied as prepared (PRERENDER_ON true, its pin in prerender.test.ts, design 11/12/29 switch lines), the patch removed            |
| c29d601 | ADR 0017 (every owner decision Q98-Q147, QD1, QD2, the rebuild's O1-O20, no model names); design/29 b1:chain names Q120, Q125, Q129, Q131 and the ADR; |
|         | §1.11 b1:switch paragraph; ADR README rows 0016 (missing before) and 0017; bounds.test.ts: two new tests (chain cites its decisions; ADR numbers)      |
| 1a78df1 | design 10, 13, 14, 23, 26, 27 and docs/README follow the switch; apps/demo/src/hub.ts comment names the service-worker hub (QD1)                       |
| 98e7f48 | mutation rows m21c (chain block drops Q129) and m21e (ADR says 120 ms), Expect lines learnt                                                            |
| a3d83e3 | the pre-flip safety arm runs the rollback after the switch (ORDO_PRERENDER=on to store, restart with off), section 5                                   |
| c2174dd | m22 and ef13 red by unit only after the switch, section 5                                                                                              |

Red first (bounds.test.ts, before the ADR and the chain edit, about 22:10Z): "Q120: expected ' **B1 (0.13.0, "Pictures on"):
the ch…' to contain 'Q120'" and "Error: ENOENT: no such file or directory, open '.../docs/adr/0017-b1-picture-chain.md'"
(2 failed, 8 passed); green after (10 passed). Mutations: m21c red 1/10, m21e red 1/10, each with every Expect
matched; m21 (code 160 changed) is now also red on the ADR test; m21b still red 1/10.

Digests: packages/protocol version.test.ts and packages/renderer prerender-version.test.ts pass at the flip head
without a re-record: no SHARED source differs from 4c712d2 (`git diff --stat` of the 11 files empty) and no drawing
source changed after HubOps' last record (bake.ts, recorded at version 1 in its S5 commit). So nothing was re-recorded;
the version bump commit (not this step) must record {0.13.0, digest} as guidance 80 section 6 says.

## 2. chaos-output (d), x20 on main and at the pre-flip head (CHAOS_DEBUG=1, retries 0, taskset 0,1, same container)

| tree         | window (Z)  | failed | form                                                                                                                    |
| ------------ | ----------- | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| main 4c712d2 | 21:59-22:18 | 6/20   | 6x "the picture was lost during a device-loss rebuild": white samples before the first good frame, cue=65535, gpuLost 0 |
| head cd26c82 | 22:18-22:37 | 10/20  | 8x the same form as main; 2x NEW "the reloaded output never showed cue 1" (black, 2 losses, hold released, 10 s)        |

- The 8+6 white-before-first-frame failures are one pre-existing defect (hold=true(lost) or hold=false, white canvas
  while the reloaded window starts; 13 of 15 bad samples had gpuLost 0, so not the rebuild path): main has it at 30 %.
- The 2 new runs: after the reload the window stayed black (cue=null, px 0,0,0) for the whole 10 s, with only 2
  device losses (main always reached 3 and switched to Canvas 2D), the hold cover released at about 4.4 s and nothing
  drawn after it. Not seen on main (0/20). 2/20 vs 0/20 is not significant alone (Fisher p about 0.24), but it is a form
  main never showed. Not diagnosed here (asked, see asks): the obvious B1 differences on this route are the 1080
  default (more pixels for software WebGPU), the hold-image size, gpu.ts's scale uniform and the stand-in tick in
  engine.ts.

## 3. The 14 specs of guidance 77 (retries 0, taskset 0,1)

| head                 | window (Z)  | passed | failed | did not run | failures                                                                                     |
| -------------------- | ----------- | ------ | ------ | ----------- | -------------------------------------------------------------------------------------------- |
| cd26c82 (false)      | 22:37-22:43 | 24     | 7      | 4           | 6 WebGPU device loss (effect-units :100 :167, live-frame (A), pptx-lineart, pptx-native :74, |
|                      |             |        |        |             | pptx-text :83); units-live :192 "within the lead plus one frame" 26.6 > 17                   |
| 98e7f48 (true, flip) | 23:18-23:23 | 25     | 6      | 4           | 5 WebGPU device loss (as above, pptx-text passed); units-live :192 21.4 > 17                 |

- The WebGPU device-loss failures are HubOps' environment fault (same messages, "WebGPU device lost 3 times in a
  minute ... using Canvas 2D"); live-frame's 4 serial tests after (A) did not run either time.
- units-live :192, x10 each (the jump's flip delay, ms):

  | tree, CPUs                                | failed | jump flip ms                                     |
  | ----------------------------------------- | ------ | ------------------------------------------------ |
  | main 4c712d2, taskset 0,1                 | 4/10   | 21.6 3.6 8.0 1.7 10.4 9.2 4.6 7.7 19.4 7.7       |
  | head cd26c82, taskset 0,1, hub on         | 8/10   | 25.6 75.5 20.8 7.2 1.3 34.8 7.0 (3 before print) |
  | head cd26c82, taskset 0,1, hub pinned off | 10/10  | 5.9 37.1 32.2 11.6 19.2 26.5 18.6 1.4 10.8 9.1   |
  | main, 4 CPUs                              | 1/10   |                                                  |
  | head cd26c82, 4 CPUs                      | 0/10   |                                                  |

  The pictures-off run (a temporary local edit, reverted) fails as often: not the picture path. On 2 pinned CPUs the
  head's output is slower than main's at this jump (the likely cause is the 1080 default: main drew this window at its
  own size); on 4 CPUs both pass. The 17 ms bound is not loosened. Asked (see asks): CI's e2e runners decide.

## 4. Runs at the flip head 98e7f48 (heavy lock)

- Whole unit suite, ORDO_CI=1, alone (22:58Z-23:05Z): 624 files, 7885 passed, 1 skipped, 0 failed.
- Typecheck 0, biome lint 0 errors (31 warnings). Build 23:08Z. Bundle check: within budget (operator initial
  600.0 kB vs 558.4 kB, +7.4 % of +8 %; output 191.2 vs 185.3, +3.2 %; stage +1.0 %); the flip moves no client bytes,
  so guidance 35 item 1 (lazy NewSongDialog) was not needed.
- VM demo: built locally BEFORE the flip (cd26c82, cold cache, 22:43-22:50Z: "snapshot: hub healthy after 52 s",
  "768 MiB machine, 521 MiB free") and AFTER it (98e7f48, 23:08-23:11Z: "hub healthy after 45 s", "518 MiB free").
  e2e/pages-demo-vm.spec.ts with the flip: 1 passed (2.7 min), its /health prerender assertion reads 'on'. D's
  snapshot failure did not recur in this container. The heavy-deck VM case of guidance 4 A6 is not written (open).
- pptx-guard x3: 6 passed. Phones (chromium-android, chromium-tablet; site with ORDO_VM=off): 31 passed, 6 skipped
  (the WebKit-only and CI-only cases, as on main).
- Shell (xvfb, electron-shell): the first run skipped all 8 (no Electron binary in this new worktree); after
  `pnpm --filter @ordo/shell electron:install` (from ~/.cache/electron): 8 passed (20.7 s, 00:39-00:40Z), including
  "an output draws at 1920x1080 whatever the pixel ratio" (xvfb is 1280x1024 at dpr 1: the 4K and dpr-2 branches are
  emulated, not a real display).
- Fidelity ratchets: pro7 "Ratchet status: PASSED"; census "113 decks, 1072 slides compared; 0 regression(s)".
- Picture arms, one run of every arm per hub (the whole spec file, tagged and untagged, retries 0, the shipped default:
  no ORDO_PRERENDER exported):
  - no LibreOffice, e2e/prerender.spec.ts (23:23-23:50Z, 27.1 min): 26 passed, 1 failed: pre-flip safety, which threw
    as written at the switch commit (section 5). Re-run after the fix: 1 passed (00:40Z).
  - LibreOffice, e2e/prerender-lo.spec.ts at `taskset -c 0,1` (23:50Z-00:18Z, 27.8 min): 25 passed.
  - Arms in both: stand-in, Q125 jump and jump away, stall S2/S3/S4, P1 error/late/missing, S7a-f, Q2, I, L, J, K,
    Q, N, E, E4k, H (and M on the no-LO hub).
- Chromium e2e whole, ORDO_E2E_NO_PICTURE_ARMS=1, `--grep-invert @nightly`, retries 0, 4 CPUs, site ORDO_VM=off
  (00:18-00:39Z, 20.9 min): 145 passed, 10 failed, 4 did not run, 1 skipped (pages-demo-vm: site without the VM, CI
  only here; it passed on its own above). The 10:
  - WebGPU environment (device lost 3 times / compositor '2d'): effect-units :100 :167, live-frame (A) (and its 4
    serial tests not run), pptx-lineart :64, pptx-native :74, slide-media :262, pptx-media :133 (L247 'webgpu').
  - chaos-output :351 step (d): the white-before-first-frame form of section 2 (pre-existing, main 6/20).
  - split-full :220 (g) "expect(loads).toBe(2) Received: 1": alone x5 on main 4c712d2 5/5 failed, at head 5/5 failed:
    pre-existing in this container, not B1.
  - local-golive :37 (background pixel distance 43 >= 40 after the hub's return): alone x5 at head 1/5 failed (48),
    on main 0/5. Not diagnosed (the background moves; the sample time decides); counted as observed, CI decides.
- Not run here (CI evidence): webkit-ipad (26 tests), webkit-iphone, goldens in the pinned container (no Docker
  daemon), CI's shard split and its minutes.

## 5. The pre-flip safety arm after the switch, and m22, ef13

- At 98e7f48 the arm failed by design: "pre-flip safety: the hub's picture capability is on under auto: the switch
  commit moves this arm to ORDO_PRERENDER=off (guidance 77)". With PRERENDER_ON true no hub state gives the capability
  off with the store open (auto is on; off closes the store and lists no rows), so the arm now seeds the pictures on a
  hub started with ORDO_PRERENDER=on and restarts the same hub with ORDO_PRERENDER=off: the rollback of ADR 0017.
  Green: "capability {"state":"off","setting":"off"}, 5 GOs, ring flips of ["other"], picture records 0, seeded
  files fetched 0".
- Consequence for the mutation table: with off the hub lists no rows, so the e2e cannot see the gate. m22's e2e run
  and ef13's e2e run stayed GREEN after the fix ("mutation m22 stayed GREEN", "ef13 run 2 0/1 stayed GREEN",
  00:45-00:48Z, build each). Both are now unit-red only: m22 runs link-core.test.ts + picture-gate.test.ts, red 3/79
  with every Expect matched (C11 base-path streams, O14 fill, the gate's both-on rule); ef13 red 1/76 (O14). This is
  a scenario that the switch made unreachable, not a weaker test; recorded for the PR's "unit only" list.

## 6. Pushes and checks

- Push 1 23:06Z (98e7f48): rebase no-op; typecheck 0; biome 0 errors (31 warnings); whole unit suite at 98e7f48
  (section 4).
- Push 2 00:44Z (a3d83e3): typecheck 0, biome 0 errors, vitest e2e + tools 875 passed.
- Final: see section 8.

## 7. Findings and open items

- F-I1 chaos (d), new form "never showed cue 1" 2/20 at head, 0/20 on main (section 2). Not diagnosed. Asked.
- F-I2 units-live :192 on 2 pinned CPUs: head 8-10/10 vs main 4/10, independent of pictures (section 3); green on 4
  CPUs. The 17 ms bound is not loosened. Asked.
- F-I3 local-golive :37 1/5 at head vs 0/5 main (plus 1 in the whole run). Observed only.
- Open after continuation 1 (done in continuation 2, section 9 below): the VM heavy-deck case of guidance 4 A6;
  design/15's Diagnostics line and design/22's Nightly line; the mutation table into design/23. Still open:
  docs/b1-contracts.md is not yet folded into design/29's constants block (guidance 80 D1 move and its
  bounds.test.ts repoint), which goes with the trim that this step was told not to do yet; plan section 6 row m11
  wording (C1-int's note) left to the plan's owner (design/23's table already says about 5-6 s).

## 8. Final checks (head c2174dd plus this note)

- Whole unit suite, ORDO_CI=1, alone under the lock (00:54-01:00Z): 624 files, 7885 passed, 1 skipped, 0 failed.
- Typecheck 0; biome lint 0 errors (31 warnings, as before); origin/main still 4c712d2 at the last fetch.
- APP_VERSION stays 0.12.5; docs/design/29-b1 is not trimmed (both by instruction).

## 9. Continuation 2 (2026-12-06, 01:04Z-)

No new owner answer since the fifth and sixth batches (plan read at 01:04Z): F-I1 and F-I2 stay asked. origin/main
still 4c712d2.

Commits:

| commit  | what                                                                                                             |
| ------- | ---------------------------------------------------------------------------------------------------------------- |
| e29dca5 | design/15 "Output health" (Q105.d: above-1080 performance alarms are Diagnostics notes), design/14 one sentence, |
|         | design/22 CI list gains Nightly (guidance 19 item 5, guidance 80 section 5 "also")                               |
| f0ada05 | design/23 holds B1's mutation table: plan rows to committed patches, unit or e2e; rows m1, m3, m5, m20 have no   |
|         | patch named for them (said so, pins not proofs); m22 and ef13 unit-only since the switch                         |
| effce58 | e2e/pages-demo-vm.spec.ts heavy-deck case (guidance 4 A6) and mutation i1 (first form)                           |
| 32731fb | i1 re-cut: the go-live check writes no W33 line (the first form stayed GREEN, below)                             |
| 990cae8 | the case waits for the import jobs before Go live; the W33 check names the list it read                          |

The VM heavy-deck case (inside the one VM test, after the sample service ends, only while PRERENDER_ON): the
synthetic whole-slide deck of pptx-prerender-import (pptxdecks.ts `wholeDeck`, 300 pictures, 108 KB of text, a video
slide) imported through the operator's PowerPoint drop zone over the relay; the stored slides: ordinary no record,
the picture slide `why` has 'count', the text slide 'bytes'; a playlist, Go live from the UI; the hub's resolved
degraded list has "2 slides of ... have no picture yet." and the live view's banner shows "no picture yet"; Launch
outputs, GO cue 1, the output (1280x720) draws at least 8 of the 300 pictures (it drew 16, the render clamp's share;
capture test-results/pages-demo-vm/heavy-output.png); the hub's picture listing has the two rows with no sizes; no
non-GET request to a /prerenders route from any page; no page error on the output. QD2's wording point (the W33 line
says the screens draw the slide "until a picture is ready", and in the demo none will come) is noted in design/26
already (QD2 accepted the behaviour; no wording invented).

Runs (heavy lock, 4 CPUs):
- VM build at e29dca5 + the spec edit (01:09-01:12Z, cached ffmpeg): "snapshot: hub healthy after 45 s"; spec
  01:12-01:16Z: 1 passed (3.2 min), annotation "heavy slide pictures drawn (of 300): 16".
- Mutation i1, first form (canBake without its demo check, 01:16-01:29Z): GREEN, "1 passed (3.2m)" with the
  mutation applied. Cause: within the case's window a demo that bakes writes nothing yet (the first sweep waits 15 s
  and nothing is made during a service). The demo-never-bakes rule stays unit-held (apps/operator/test/
  capabilities.test.ts C12); the spec says so at its "no picture" check. (The runner kept its lock at the end:
  exit 3, because this notes file was edited during the run and the tree hash differed; the tree itself was restored.
  Lock removed by hand after checking `git status`.)
- i1 re-cut (W33 line never written, packages/domain/src/goLive.ts), run 1 (01:31-01:46Z): RED, but on the wrong
  line: the heavy deck's Go live was refused, "Could not go live: The library did not answer; try Go live again in a
  moment" (trace screencast), while the operator showed "2 active jobs": the case went live while the import's
  follow-ups still ran in the 768 MiB guest. Not counted as the red. The case now waits for every job to end first
  (a visitor waits for the import too; nothing loosened).
- i1 run 2 (01:46-01:59Z): baseline "1 passed (3.2m)"; with the mutation "1 failed" on the W33 line ("TypeError:
  expect(received).toMatch(expected) Matcher error: received value must be a string": no W33 among the resolved
  degraded list); "i1 run 1 1/1 red, 1/1 failed, every Expect matched". The check now states the list it read.
- Green at 990cae8 (site built clean by the mutation runner's rebuild): 2 of 2 passed, 3.1 and 3.0 min
  (01:59-02:05Z, heavy lock). Totals for the heavy-deck case today: green 5 of 5 unmutated runs (one first run, the
  baseline of each of the three mutation runs, two after the fix), plus the one refused Go live above, which came in a
  mutated run before the jobs wait.

Findings of this continuation:

- F-I4: the import card's and the PowerPoint report's kept-whole line always says "the screens show a picture of each,
  made on this computer" (`wholeLine(n, deviceCanBake)`): neither PptxImportCard (ImportTab.tsx:77) nor PptxReport
  (PresentationPanel.tsx:218, 223) passes `deviceCanBake`, so the W2 form ("made on a computer with Chrome or Edge")
  is never shown, and in the demo (which makes no pictures, QD2) and on a phone the line promises a picture this
  device will not make. Not changed: the demo's wording is the owner's (QD2, guidance 4 A6 "do not invent wording").
  Asked.
- The VM checkpoint logs "checkpoint failed; retrying soon" now and then (block requests in flight; a kernel thread
  did not park) and the next checkpoint saves: seen in green runs too, not B1.

Open after continuation 2: the contracts fold into design/29 (with the trim, not this step); plan row m11 wording
(the plan's owner). Pushed: see the return.

## 10. Continuation 3 (2026-12-06, 02:15Z-)

No new owner answer since the sixth batch (plan last changed 2026-12-05 20:15Z): F-I1, F-I2 and F-I4 stay asked.
origin/main still 4c712d2 (02:17Z): no merge. The plan's row m11 already reads "about 5-6 s (Supervisor)" (orchestrator
edit 913bbe6), so that open item is closed.

The contracts fold (guidance 80 D1; the plan's file list says docs/b1-contracts.md is "temporary, deleted at
Integrate"). It is not part of the docs/design/29-b1 trim, so it is done here:

| commit  | what                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------ |
| f81ec02 | design/29 gains `<!-- b1:constants -->` after the chain block: the 23-row table, Q143/Q144 scaled SILENT, Q145     |
|         | scaled fresh grace, Q146 ping (with the ping/pong shapes), Q147 one-turn stand-in, a pointer to ADR 0017's limits; |
|         | bounds.test.ts reads only the marked block (a duplicate row throws); `git rm docs/b1-contracts.md`; four comments  |
|         | repointed; m21b re-cut against the block; Expect lines of m21, f24, f25, ef20 follow the renamed tests             |

Row fixes while moving (guidance 80 section 2): RING_STALL_MS "rebuilt; Phase 0 kept it" (no lost commit id);
WATCHDOG_E2E_* without "plan 1.3"; JOB_HARD_LIMIT_MS "counted as no-progress time"; ADMIT_WINDOW_MS kind engineering,
"not re-derived in B1: arm H's render-side cost is deferred (Q140)" (no value was settled by arm H, so none is
claimed); the Q146 paragraph's "Why" without the step name.

Red first (bounds.test.ts repointed, design/29 not yet edited, 02:16Z): "Error: design/29 has no <!-- b1:constants -->
block", 3 failed | 7 passed (10); green after the block: 10 passed. Mutations at f81ec02 (02:17Z), each "red as
expected, reverted", every Expect matched: m21b 1/10, m21 4/10, f24 4/10, f25 2/10, ef20 6/51, m21c 1/10, f29 1/10.
tools/mutate.test.ts + bounds.test.ts: 320 passed (every patch still applies).

Checks at f81ec02: typecheck 0; biome lint 0 errors (31 warnings, as before); whole unit suite, ORDO_CI=1, alone under
the heavy lock (02:21-02:27Z): 624 files, 7886 passed, 1 skipped, 0 failed
(one more than at c2174dd: tools/mutate.test.ts checks one case per patch, and i1 came in continuation 2).

No client code changed (comments only), so the build, bundle, e2e, VM, shell and fidelity runs of sections 4 and 9
stand for this head; nothing was re-run for them.

Open after continuation 3: none of this step's plan items. Still asked: F-I1 (chaos (d) "never showed cue 1"), F-I2
(units-live :192 on 2 CPUs), F-I4 (kept-whole wording without `deviceCanBake`). Left for the trim step (by
instruction): docs/design/29-b1 and the comment repoints that name it (guidance 80 section 7).
