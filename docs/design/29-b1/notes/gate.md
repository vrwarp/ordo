# Gate: group 1-3 (epoch 1 attempt 1; epoch 2 attempt 1; epoch 3 attempts 1 and 2; epoch 4 attempts 1 and 2 (epoch 5); epoch 6 attempt 1; epoch 7 attempt 1; epoch 8 attempt 1; epoch 9 attempt 1; epoch 10 attempt 1; epoch 11 attempt 1; epoch 12 attempt 1; epoch 13 attempt 1; epoch 14 attempt 1; epoch 15 attempt 1; epoch 16 attempt 1, tiers 0-5; epoch 17 attempt 1; epoch 18 attempt 1; epoch 19 attempt 1, tiers 0-5, and its evidence tiers 6-8, 2026-12-07 to 2026-12-14)

The release gate of plan section 5, with Q134 (a fixed void list checked in code, at most 2 per 30 runs) and Q137 (the
12-hour ceiling covers blocking tiers 1-5 only). Worktree /home/user/wt/Gate, branch b1r/Gate. Driver and plan:
docs/design/29-b1/gate/ (outside the code key). Ledger:
/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/b1r/gate/ledger.jsonl. Earlier starts
(epochs 1-3) stopped in tier 2 or over budget; epoch 4 stopped in tier 1; epoch 5 (O45, the reopened epoch 4 key)
stopped in tier 2 on arm M's clean-tree baseline; epoch 6 (O47, after the O46 fix) stopped in tier 2 on fx3's
clean-tree baseline (the mutation runner's 30-minute limit); epoch 7 (O49, after O48) stopped in tier 2 on i1, whose
Build line could not build the Pages VM in the gate's environment; epoch 8 (O51, after GateFix7) stopped in tier 1
on one unit test's wall-clock bound; epoch 9 (O53, after GateFix8 and O52) stopped in tier 2 on arm M's clean-tree
baseline again, this time on the reload step; epoch 10 (O56/O57, after GateFix9 and Answers18) stopped in tier 2 on
fx3's clean-tree baseline (arm J's hooked window, one late GO); epoch 11 (O60, after GateFix10, O58 and O59) passed
fx3 and stopped in tier 2 on m18e's clean-tree baseline (arm Q2's test timeout under SwiftShader); epoch 12 (O62, after
O61) passed tiers 0-2 and stopped in tier 3 on two tests of the whole Chromium suite; epoch 13 (O66, after GateFix12,
O64 and O65) stopped in tier 2 on mutation a19a, which arm J survived once; epoch 14 (O67, after GateFix13) passed
tiers 0-2 with every mutation red and stopped in tier 3 on three tests of the whole Chromium suite; epoch 15 (O71,
after GateFix14, O69 and O70) passed tiers 0-2 and the whole 1080 Chromium suite, and stopped in tier 3 on the void cap
of the suite's 3840 part (run without the switch under O61); epoch 16 (O79/O80, after O72-O78) passed tiers 0-3, in group 4 tier 4 (59 arm runs, 0 failures), and in group 5 stopped in tier 5 on its second run (arm L on the LibreOffice hub, run 0: one GO of the hooked window never shown); epoch 17 (O83, after GateFix16 and O82) passed tiers 0-1 and every unit mutation, and stopped in tier 2 on a19a's clean-tree baseline (arm J's new ?picture=off window: one GO never drawn); epoch 18 (O85, after GateFix17 and O84) passed tiers 0-1, every unit mutation and a19a (arm J off 0/30 on its baseline), and stopped in tier 2 on ef16, whose arm M Run line stayed green under the mutation (O84's role check now also keeps the live cue); epoch 19 (O87, after GateFix18 and O86) passed tiers 0-3, with all 399 mutations red (ef16 included, via arm M's D4 check), in group 4 tier 4 (59 arm runs, 0 failures), and in group 5 tier 5 (107 arm runs, 0 failures); its print-only evidence (tiers 6-8, arm E, chaos-output (d)) ran after.
Nothing in this step fixes a stop.

## Epoch 19 (O87), evidence: tiers 6-8, arm E and chaos-output (d) at 565b74f0749a0718 (head 87a93b9): printed

Print-only evidence after the blocking tiers passed (Q137: outside the 12-hour ceiling; O32, O34, O40, O41). Worktree
/home/user/wt/Gate at 87a93b9 (only gate notes since 5c8a163): code key 565b74f0749a0718 and dist hash
68fc33e7cb658e22, both recomputed at start and equal to the gate ledger's (tier 1's `pin-dist` record). The gate
driver runs tiers up to 5 only, so these runs did not go through `gate.mjs` and wrote nothing to its ledger: each was
one call of a small runner (scratchpad b1r/gate/evidence/ev.sh, queue in queue.sh) that held /dev/shm/b1/heavy.lock
for that run only, recorded the code key, load, pin, switch, exit and minutes in b1r/gate/evidence/evidence.jsonl, and
kept the run's whole output under b1r/gate/evidence/logs/. Every run pinned `taskset -c 0,1`, not niced (the one
exception is main's build, unpinned). Without CHROMIUM_KEEP_GL_SWITCHES for the timing arms (O41: tier 6 and arm E run
as before O39); with it for the SwiftShader item and for the 1080 correctness tests of tier 7, tier 8 and chaos-output
(as CI and tiers 1-3 run them). At start the machine had been up 7:33 with load 0.16 and no other driver or test
process. The queue ran 05:37:45Z-09:20:47Z: 21 runs, 223.02 machine minutes. Loads at a run-start above 1 follow the
run just ended (one-minute average); a process check at 06:22Z showed only this queue's processes. Nothing was fixed,
loosened or re-run; no test or bound was changed.

### Tier 6: the 3840 arms (O32 report-only timing, O34 memory judged at 950 MB)

| run                              | started (Z) | min  | exit | tests    | printed verdict                                       |
| -------------------------------- | ----------- | ---- | ---- | -------- | ----------------------------------------------------- |
| J, K, L 3840, no LO              | 05:37:45    | 4.68 | 0    | 3 passed | J, K, L: REPORT-ONLY fail (counts below)              |
| J, K, L 3840, LO                 | 05:42:26    | 4.60 | 0    | 3 passed | J, K, L: REPORT-ONLY fail (counts below)              |
| N 3840, no LO                    | 05:47:02    | 6.01 | 0    | 1 passed | memory pass (max 832.3 MB of 950); timing pass, 0/222 |
| N 3840, LO                       | 05:53:02    | 6.04 | 0    | 1 passed | memory pass (max 832.9 MB of 950); timing pass, 0/222 |
| P1 x3, no LO                     | 05:59:05    | 1.24 | 0    | 9 passed | error, late, missing: fallback 15-31 ms, all ok       |
| Q, Q2, no LO                     | 06:00:19    | 0.48 | 0    | 2 passed | Q distance 0; Q2 new picture on 1920 and 3840         |
| Q, Q2, LO                        | 06:00:48    | 0.46 | 0    | 2 passed | Q distance 0; Q2 new picture on 1920 and 3840         |
| L and L 3840, no LO, SwiftShader | 06:01:16    | 6.23 | 0    | 2 passed | L 1080 0/13 x4; L 3840 REPORT-ONLY pass, 0/13 x4      |

Lost GOs printed by the report-only arms (head; main 4c712d2 from `mainAt3840`, Answers7, 3 runs, no LO, no hooks):

| arm, window                   | head no LO                            | head LO                               | main (3 runs)  |
| ----------------------------- | ------------------------------------- | ------------------------------------- | -------------- |
| J plain / hook / forced / off | 2/30 (2 late) / 0 / 0 / 0             | 0 / 1/30 (1 late) / 0 / 0             | 0/30 0/30 0/30 |
| K plain / hook / forced / off | 0 / 4/25 (4 late) / 1/25 (1 late) / 0 | 0 / 3/25 (3 late) / 2/25 (2 late) / 0 | 0/25 0/25 0/25 |
| L w0 pictures (off)           | 4/13 (0/13)                           | 1/13 (0/13)                           | 3 3 1 (1 4 3)  |
| L w1 pictures (off)           | 1/13 (0/13)                           | 1/13 (0/13)                           | 3 1 5 (3 3 2)  |
| L w2 pictures (off)           | 1/13 (0/13)                           | 1/13 (0/13)                           | 3 2 4 (3 4 3)  |
| L hook pictures (off)         | 2/13 (0/13)                           | 1/13 (0/13)                           | not run        |

- Every L loss above is `unseen` (never drawn); the S1 residue against `?picture=off` was 4 in L 3840 w0 on the no-LO
  hub (at most 2: FAIL, printed only), at most 1 elsewhere. Arm L's hooked window: 0 of 11 (no LO) and 0 of 12 (LO)
  stand-in holds over 183.3 ms (O37). The J and K losses are all `late`. These are O32's listed 3840 regression:
  report-only, listed in the PR beside main's counts, not a stop.
- Arm N 3840 (O34, the memory gate judged): no LO 33 samples, early median 794.7, late median 807.3, max 832.3 MB,
  slope 4.54 MB/min; LO early 703.0, late 800.4, max 832.9 MB, slope 23.43 MB/min; both `ok` under 950 MB, bitmaps
  balanced (render held 3), 222 GOs 222 ok. Tier 5's blocking N-3840 runs stand; these are a second measurement.
- P1 at 3840: the three P1 tests (error, late, missing) are registered at 1080 only (no 3840 variant in
  e2e/prerender-arms.ts), so "P1 x3" ran as three runs of the three 1080 tests on the no-LO hub; no 3840 P1 run exists
  at this code key. Holds 11.4-28.3 ms against 183.3 ms; late: the picture replaced the fallback at +438 to +449 ms.
- SwiftShader (Q109.b): the arms draw with `renderer=2d` only (no WebGPU arm L is registered), so the item ran as arm L
  at 1080 and 3840 with CHROMIUM_KEEP_GL_SWITCHES=1 (SwiftShader in the GPU process), report-only: 0 lost in every
  window at both sizes, holds 0 over. The WebGPU rapid-GO run on SwiftShader, and on a venue GPU, is not measurable
  at this code key (open, below).

### Arm E (printed, non-blocking at 1080 by Q105.b; E4k FYI)

The registered arm E runs 15 interleaved windows a side per run (E4k 5); 30 a side is two runs per hub (the per-run
rank test sees 15 a side; no pooled test is computed by the code). 11.0 min per E run, 3.8 per E4k run.

| run       | median flip delay pictures / off (ms) | per-window p95 U, p | per-GO U (n 195/195), p  | power at +0.7 | Q103.a rule  |
| --------- | ------------------------------------- | ------------------- | ------------------------ | ------------- | ------------ |
| E no LO 1 | 10.6 / 8.8                            | 210/225, 4.41e-6    | 24367.5, 7.53e-7         | 4.0 %         | fallback (a) |
| E no LO 2 | 11.3 / 9.5                            | 215/225, 8.96e-7    | 23872.5, 6.33e-6         | 2.0 %         | fallback (a) |
| E LO 1    | 11.4 / 8.8                            | 200/225, 5.63e-5    | 23803, 8.41e-6           | 5.5 %         | fallback (a) |
| E LO 2    | 11.3 / 9.0                            | 217/225, 4.32e-7    | 24139.5, 2.06e-6         | 2.5 %         | fallback (a) |
| E4k no LO | 22.0 / 11.7                           | 25/25, 0.00397      | 3806 (n 65/65), 1.60e-15 | 5.5 %         | fallback (a) |
| E4k LO    | 19.0 / 11.2                           | 25/25, 0.00397      | 3649 (n 65/65), 4.27e-13 | 0.5 %         | fallback (a) |

- Every run printed ALARM on the p95-per-window and per-GO tests (pictures about 2 ms slower in median at 1080, about
  9 ms at 3840); late flips per window cannot alarm (no window had a late flip on either side: U 112.5 of 225, p 1.00).
  Resampled A/A 0.0 % (0/200) everywhere; power at +0.7 late flips 0.5-5.5 % (below 80 %), so Q103.a picks the
  per-window gross-regression fallback. Printed, not judged (Q105.b).
- First-GO delay on/off (Q113.a), ms: 1080 pictures 5.0-25.0, off 5.3-21.3 over the four runs; E4k pictures 15.6-138.6
  (one window 138.6), off 19.7-30.1.

### Tier 7: pptx-media.spec.ts:133 x20, head against main 4c712d2, same container

`--retries=0 --repeat-each=20`, `taskset -c 0,1`, with the switch; main in /home/user/wt/Gate-main (4c712d2, clean,
built at 07:51:58Z with `pnpm build`, 0.35 min).

| tree         | window (Z)  | min   | failed | failing assertion                      | flip skew (ms), 20 runs                                   |
| ------------ | ----------- | ----- | ------ | -------------------------------------- | --------------------------------------------------------- |
| head 87a93b9 | 06:59-07:52 | 52.89 | 1/20   | L315 flip skew 104.0 > 100 ms (run 11) | 1.6-104.0, median 5.0; over 30: 50.1 35.9 45.3 104.0 64.8 |
| main 4c712d2 | 07:52-09:01 | 69.07 | 0/20   | -                                      | 0.2-38.4, median 8.1; over 30: 38.4                       |

- Clip start skew (L316, not failed): head 8-94 ms, main 3-67 ms. Run lengths: head 2.6-3.2 min, main 3.1-3.8 min
  (main's run started at load 5.57, right after its build).
- With the switch WebGPU was acquired in every run on both trees (no L247 'webgpu' or L607 device-loss failure), unlike
  Phase 0 without it (16 and 18 of 20 on L247). 1/20 against 0/20 is not significant alone (Fisher p 1.0); the head's
  skew tail is longer (5 of 20 over 30 ms against 1 of 20). Listed in the PR as measured, not "fixed"; the 100 ms bound
  is unchanged.

### Tier 8: overload at 1080

e2e/phones-live-load.spec.ts once, `taskset -c 0,1`, with the switch (09:01:24Z, 0.35 min): 1 passed. Printed: output
config requests during the service 0; missed frames 0 (printed only: headless SwiftShader cannot measure vsync, and
ORDO_E2E_REAL_GPU=1 needs a GPU this container does not have, so the real-GPU frame assertion is open); every state
while live `uploaded`; the video ready 4940 ms after End service.

### chaos-output (d), x20 at head

`CHAOS_DEBUG=1`, e2e/chaos-output.spec.ts:351 `--repeat-each=20 --retries=0`, `taskset -c 0,1`, with the switch
(09:01:45-09:20:47Z, 19.04 min): 20 passed, 0 failed. Neither O23's "never showed cue 1" form nor the
white-before-first-frame form appeared (Integrate before O39: head 10/20, main 6/20; O30's 0/40 head, 0/20 main for
the black form). Main was not re-run here.

### Checks before the push (heavy lock, not pinned)

`pnpm lint` 0, `pnpm typecheck` 0. The whole unit suite (`ORDO_CI=1 pnpm test`, 09:23-09:30Z) failed 1 of 8131 on a
wall-clock bound: packages/renderer/src/geom/textwarp.test.ts:788, a thousand memo hits `expected 6.354464999999891 to
be less than 5` (`budgetMs(5)`). The file alone 5 times: 39/39 each. The whole suite again (09:30-09:36Z): 636 files,
8130 passed, 1 skipped, 0 failed. The code is unchanged since tier 1 passed at this key; the bound is not changed.

## Open items (epoch 19, evidence)

- No WebGPU arm L (rapid GOs on WebGPU over SwiftShader, Q109.b) is registered: the arms draw with `renderer=2d`, so
  the SwiftShader item here is the Canvas 2D arm L under the switch. A venue-GPU run stays open, as the plan states.
- P1 has no 3840 registration; the three P1 runs are at 1080.
- Overload's real-GPU frame check (ORDO_E2E_REAL_GPU=1): no GPU in this container.

## Asks (epoch 19, evidence)

- (non-blocking; orchestrator) Whether "P1 x3 at 3840" and the WebGPU SwiftShader item want 3840 P1 and WebGPU arm L
  registrations (a code change, so a new code key), or whether the 1080 P1 runs and the Canvas 2D arm L under the
  switch are the intended evidence.
- (non-blocking; orchestrator) Arm E's "30 a side" ran as two 15-a-side runs per hub (the registered size); say if a
  single 30-a-side run (a code change) is wanted.

## Epoch 19 (O87), group 5: tier 5 at 565b74f0749a0718 (head df0a2a1): PASSED

Worktree /home/user/wt/Gate at df0a2a1 (origin/claude/gallant-cray-w126y8; only gate notes since 5c8a163, so the code
key is unchanged). The ledger already held this key's tier-0 timing pass and budget record (22:57:17Z, projection 431
of 720, ok), so no new tier-0 pass was run. The driver is unchanged since epoch 16 group 5 (`node --test
gate.test.mjs`: 90/90 pass). At start the machine had been up 5:16 with load 0.92 and no other driver or test process
(tier 4's driver had exited at 02:59:19Z). The driver started at 03:20:37Z (`GATE_UPTO=5 gate.mjs run`, pid 22182,
output in scratchpad b1r/gate/driver-0321.out); tiers 0-4 were skipped as passed. It exited 0 at 05:33:21Z with `GATE:
tiers up to 5 done at code key 565b74f0749a0718`. Logs are the `565b74f0749a0718-t5-*` files under scratchpad
b1r/gate/logs/.

Verdict from the ledger (`gate.mjs status`): not stopped; tier 5 pass, 107 runs, 0 failures, 0 voids, 0 Q118-form
runs; 107 run-start and 107 run-end records, all try 1, every exit 0, no interrupted run, no re-run. 129 tests judged,
129 passed, 0 skipped. Round-robin order under `taskset -c 0,1`, not niced, without CHROMIUM_KEEP_GL_SWITCHES (O41;
every run-start reads `gl: off`). Arm I's wait-size limit was read from the code: 156 ms (Q118_WAIT_LIMIT_MS, O8). The
highest load at a run-start was 2.22.

| item        | rule          | n   | k   | minutes (sum, median, max) | 95 % upper bound on the failure rate (k = 0) |
| ----------- | ------------- | --- | --- | -------------------------- | -------------------------------------------- |
| H-lo        | zero          | 30  | 0   | 50.88, 1.64, 1.96          | 9.5 %                                        |
| L-lo        | zero          | 30  | 0   | 31.66, 1.05, 1.21          | 9.5 %                                        |
| I-lo        | q118 (k <= 5) | 30  | 0   | 11.92, 0.37, 0.71          | 9.5 %                                        |
| P1-lo       | zero          | 10  | 0   | 6.07, 0.55, 0.94           | 25.9 %                                       |
| JK          | zero          | 2   | 0   | 7.31, 3.66, 3.67           | 77.6 %                                       |
| M           | zero          | 1   | 0   | 0.42                       | -                                            |
| N-lo        | zero          | 1   | 0   | 6.04                       | -                                            |
| N-nolo      | zero          | 1   | 0   | 6.03                       | -                                            |
| N-3840-nolo | zero          | 1   | 0   | 6.02                       | -                                            |
| N-3840-lo   | zero          | 1   | 0   | 6.02                       | -                                            |

- I-lo: no run printed an `I-Q118` or `I-FAIL` line, so k = 0 of the allowed 5.
- JK, both runs (O82 `printed`): `arm J off: 0/30 lost`, `arm K off: 0/25 lost`.
- L-lo, epoch 16's stop: windows w0-w2 lost 0 of 13 GOs with pictures and with `?picture=off` in all 30 runs. The
  hooked window lost 0 GOs in 30 runs; 132 GOs in all were shown only by their stand-in. 324 stand-in holds were
  measured, and the largest effective hold was 170.9 ms against 183.3 ms (O37: report-only on 2 CPUs, none over).

Tier 5 took 132.37 machine minutes. The key's total is 420.28 of 720 (tiers 0-5, one attempt), so the Q137 ceiling
over the blocking tiers 1-5 held. Nothing was fixed, loosened or re-run. Tiers 6-8 are not part of this group and did
not run.

## Open items (epoch 19, group 5)

- None of tier 5. Tiers 6-8 (evidence, outside the ceiling) belong to later groups.

## Asks (epoch 19, group 5)

- (non-blocking; orchestrator) Still open from epoch 19 group 4: whether a repeated tier-4 "standin" item is wanted,
  and under which decision (the hashed plan has none).

## Epoch 19 (O87), group 4: tier 4 at 565b74f0749a0718 (head a22b2e7): PASSED

Worktree /home/user/wt/Gate at a22b2e7 (origin/claude/gallant-cray-w126y8; only gate notes since 5c8a163, so the code
key is unchanged). The ledger already held this key's tier-0 timing pass and budget record (22:57:17Z, projection 431
of 720, ok), so no new tier-0 pass was run. `node --test gate.test.mjs`: 90/90 pass. At start the machine had been up
4:05 with load 0.55 and no other driver or test process (the tier-3 goldens run had ended at 02:06:20Z). The driver
started at 02:08:46Z (`GATE_UPTO=4 gate.mjs run`, pid 757, output in scratchpad b1r/gate/driver-0208.out); tiers 0-3
were skipped as passed. It exited 0 at 02:59:19Z with `GATE: tiers up to 4 done at code key 565b74f0749a0718`. Logs
are the `565b74f0749a0718-t4-*` files under scratchpad b1r/gate/logs/. Verdict from the ledger (`gate.mjs status`):
not stopped; tier 4 pass, 59 runs, 0 failures, 0 voids; 59 run-start and 59 run-end records, no interrupted run, no
re-run. Round-robin order, no nice, no pin, without CHROMIUM_KEEP_GL_SWITCHES (O41). The highest load at a run-start
was 1.56.

| item      | rule | n   | k   | tests per run | minutes (sum, median, max) | 95 % upper bound on the failure rate (k = 0) |
| --------- | ---- | --- | --- | ------------- | -------------------------- | -------------------------------------------- |
| H-nolo    | zero | 15  | 0   | 1             | 24.20, 1.61, 1.64          | 18.1 %                                       |
| L-nolo    | zero | 15  | 0   | 1             | 15.01, 1.00, 1.03          | 18.1 %                                       |
| I-nolo    | zero | 15  | 0   | 1             | 5.10, 0.34, 0.35           | 18.1 %                                       |
| P1-nolo   | zero | 10  | 0   | 3             | 3.69, 0.38, 0.38           | 25.9 %                                       |
| Q         | zero | 1   | 0   | 2 (Q, Q2)     | 0.39                       | -                                            |
| S7        | zero | 1   | 0   | 4 (S7a-d)     | 0.65                       | -                                            |
| stall     | zero | 1   | 0   | 3 (S2-S4)     | 0.62                       | -                                            |
| liveSince | zero | 1   | 0   | 2 (S7e, S7f)  | 0.67                       | -                                            |

Every run exited 0, and every test it listed passed. Tier 4 took 50.33 machine minutes. The key's total is 287.91 of
720 (tiers 0-4, one attempt). Nothing was fixed, loosened or re-run. Tier 5 is not part of this group and did not run.

## Open items (epoch 19, group 4)

- None of tier 4. Tiers 5-8 belong to later groups.

## Asks (epoch 19, group 4)

- (non-blocking; orchestrator) Repeated from epoch 16 group 4, still unanswered: the task names a "standin" item in
  tier 4, but the plan (gate-plan.json, hashed at gate-start) has none, so no tier-4 "standin" run was made; adding it
  now would void this attempt. The no-LO `stand-in:` arm passed once in this key's tier 3 picture-arms (19 of 19). Say
  whether a repeated tier-4 "standin" item is wanted, and under which decision.

## Epoch 19 (O87): attempt 1 at 565b74f0749a0718 (head 5c8a163): PASSED tiers 0-3

Worktree /home/user/wt/Gate fast-forwarded to 5c8a163 (origin/claude/gallant-cray-w126y8 after GateFix18 and O86-O87).
The code key is new, with nothing in the ledger before. Machine `up 2 min`, load 2.10, no driver or test process
running. `pnpm install --offline`: up to date. `pnpm --filter @ordo/shell electron:install`: done.
`node --test gate.test.mjs`: 90/90 pass. The driver started at 22:07:31Z (`gate.mjs run`, GATE_UPTO 3, output in
scratchpad b1r/gate/driver-2207.out, driver pid 1402 in driver-2207.pid). It exited at 02:06:20Z (2026-12-14) with
`GATE: tiers up to 3 done at code key 565b74f0749a0718`. Verdict from the ledger (`gate.mjs status`): not stopped, no
interrupted run, no void, no re-run.

| tier                                                  | status | runs | failures | voids |
| ----------------------------------------------------- | ------ | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass   | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass   | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | pass   | 447  | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | pass   | 9    | 0        | 0     |

Machine time 237.58 min, this key's only attempt.

- Tier 1 (22:07-22:16Z, with the switch): lint 0 (0.06 min), typecheck 0 (1.59), unit 0 (6.52), build 0 (0.93), bundle 0
  (0.01).
- Tier 0 (22:16-22:57Z, without the switch): H-nolo 2.45, L-nolo 1.00, I-nolo 0.33, P1-nolo 0.35, Q 0.37, S7 0.46, stall
  0.49, liveSince 0.51, H-lo 1.64, L-lo 1.08, I-lo 0.37, P1-lo 0.42, JK 3.67, M 0.37, N-lo 6.03, N-nolo 6.01,
  N-3840-nolo 6.04, N-3840-lo 6.02 min. Mutation sample 0.30 min, m11 2.19 min. Every timing run exited 0. Tier 0's JK
  run (LO hub, no switch) printed 0/30 lost for arm J's four windows (plain, hook, forced, off) and 0/25 for arm K's.
  Budget record (22:57:17Z): projection 431 min of 720, verdict ok (spent 49.21).
- Tier 2 (22:57-01:31Z, with the switch): all 399 mutations red (370 unit, 29 e2e), every Expect matched.
  - ef16, epoch 18's stop: red on both Run lines (1.93 min). Run 1 (picture-link unit): 4/120 failed
    (`the armed cue before the live flip`). Run 2 (arm M): 1/1 failed with GateFix18's D4 check,
    `Error: render: the next cue 4 armed before the live cue 3's flip was acked on the new renderer (D4): [["arm",4,"",4],["flip",3,4,26]]`.
  - o84a red (4/48), o84b red (1/2); gf16a-b, gf17a-d red.
  - a19a red 2/2 (13.71 min), ef12 red on both lines (2.37), fx3 (16.08), i1 (16.37), o33 (12.13); the other 24 e2e
    mutations 1.3-3.3 min each.
- Tier 3 (01:31-02:06Z, with the switch at 1080, without at 3840 per O61), retries 0: e2e-chromium 149 passed, 1 skipped
  (22.05 min); e2e-chromium-3840 10 passed (3.20); picture-arms 19 passed (4.49); picture-arms-3840 2 passed (0.41);
  phones 31 passed, 6 skipped (2.70); shell 8 passed (0.45); fidelity-pro7 0 (0.20); fidelity-census 0 (0.39);
  goldens-local equal (0.58): head and main print the same lines, apart from the five scaled-\* compositor cases only
  the head has, each ok (O80).

Nothing was fixed, loosened or re-run. Tiers 4 and 5 are the next groups (not run in this step).

## Open items (epoch 19)

- None for group 1-3. Tiers 4 and 5 are later groups.

## Epoch 18 (O85): attempt 1 at fac9ce18fe4a1157 (head c27bc8d): STOPPED at tier 2 on ef16 (arm M stayed green under the mutation)

Worktree /home/user/wt/Gate fast-forwarded to c27bc8d (origin/claude/gallant-cray-w126y8 after GateFix17 and
Answers27/O84). The code key is new, with nothing in the ledger before. Machine `up 1:00`, load 0.64, no driver or test
process running. `pnpm install --offline`: up to date. `pnpm --filter @ordo/shell electron:install`: done.
`node --test gate.test.mjs`: 90/90 pass. The driver started at 15:49:36Z (`gate.mjs run`, GATE_UPTO 3, output in
scratchpad b1r/gate/driver-1549.out, driver pid 7626 in driver-1549.pid). It exited 2 at 17:45:55Z with `GATE STOP
tier 2 mut-e2e-ef16 #0: mutation-green`. Verdict from the ledger (`gate.mjs status`): stopped, no interrupted run, no
void, no re-run.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | fail    | 395  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 115.56 min, this key's only attempt.

- Tier 1 (15:49-15:58Z, with the switch): lint 0 (0.05 min), typecheck 0 (1.36), unit 0 (5.80), build 0 (0.80),
  bundle 0 (0.00).
- Tier 0 (15:58-16:38Z, without the switch): H-nolo 2.61, L-nolo 0.98, I-nolo 0.33, P1-nolo 0.35, Q 0.37, S7 0.47,
  stall 0.45, liveSince 0.50, H-lo 1.62, L-lo 1.01, I-lo 0.34, P1-lo 0.39, JK 3.68, M 0.39, N-lo 6.01, N-nolo 6.02,
  N-3840-nolo 6.06, N-3840-lo 6.02 min. Mutation sample 0.34 min, m11 2.22 min. Every timing run exited 0. Tier 0's JK
  run (LO hub, no switch) printed 0/30 lost for arm J's four windows (plain, hook, forced, off) and 0/25 for arm K's.
  Budget record (16:38:25Z): projection 431 min of 720, verdict ok (spent 48.17).
- Tier 2 (16:38-17:46Z, with the switch): all 370 unit mutations red. e2e mutations:
  - a19a: red, 2/2 failed, every Expect matched (13.48 min). Its clean-tree baseline, epoch 17's stop, passed: arm J
    plain, hook, forced and **off 0/30 lost**, arm K all four windows 0/25 lost.
  - ef12: red on both Run lines, every Expect matched (2.27 min).
  - **ef16: stop.** Run 1 (`npx vitest run apps/output/src/picture-link.test.ts`): red, 4/120 failed, every Expect
    matched. Run 2 (`taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0
    -g "arm M:"`): baseline 1/1 passed, and under the mutation **1/1 passed: `stayed GREEN`**. The mutated run printed
    `arm M render: ... the live cue 3 shown again within 3925 ms` and `next GO cue 4: other hold 6.6 ms`. In epoch 16
    (f1413a641f3edc21, before O84) the same Run line was red under ef16 (`Error: render: the live cue again`, expected
    3, received null; the render stack held cue 4's picture as armed and nothing live).

The 26 e2e mutations after ef16 and all of tier 3 did not run.

### Diagnosis (nothing fixed)

ef16 sets `this.liveAcked = true` in PictureLink's render-restart path (apps/output/src/picture-link.ts:312), so the
next cue is armed at once on the new render worker, without waiting for the live cue's flip ack (D4). Before O84 the
armed content then evicted the live cue's content on the new stacks, and arm M's render step never showed the live
cue again. O84 (1753e61, packages/renderer/src/stacks.ts) added a second guard: an armed-role newcomer never evicts
live-role content that no flip has taken. With both in place, ef16 removes only the first guard, and the second keeps
the live cue, so the e2e arm cannot see ef16. ef16's unit cases (the link's message order, `the armed cue before the
live flip`) still go red.

I checked this in a detached worktree /home/user/wt/diag-e18a1 at c27bc8d. Each case was the patch applied, `pnpm -s
build`, then arm M with the gate's Run line: under the heavy lock, at taskset -c 0,1 (not niced), with
CHROMIUM_KEEP_GL_SWITCHES=1. The script and logs are in scratchpad b1r/gate/diag-e18a1/ (rep.sh, rep-*.out,
<label>.<n>.log). Runs were from 17:47Z to 17:51Z.

| patches applied                    | arm M runs | result                                                        |
| ---------------------------------- | ---------- | ------------------------------------------------------------- |
| ef16                               | 3          | 3 passed (render step: `other hold` 4.8, 7.7, 17.2 ms)        |
| ef16 + o84a (stack role check off) | 2          | 2 failed: `Error: render: the live cue again`, armed pic held |
| o84a only                          | 1          | 1 passed                                                      |

So arm M goes red only when both guards are off. It is not flaky on ef16: the mutation is masked by O84, as designed.
This is a plan section 6 row (ef16's e2e Expect on arm M) that O84 made unreachable, not a product defect. Ways the
owner could resolve it (none taken here): (a) ef16's arm M Run line is cut together with o84a's stack change (the
pair, as in the table above), so the row still proves arm M sees the eviction; (b) ef16's e2e line is dropped and its
unit Expect lines stand alone, with O84's o84a row covering the render stack; (c) something else. Any of these is a
change to a mutation row and needs the owner's decision. GateFix17's and O84's own mutations were not reached in this
epoch's e2e part, apart from a19a and ef12 (both red).

Nothing was fixed, loosened or re-run in the gate. The stop is sticky at fac9ce18fe4a1157. Tier 3 did not run.

## Open items (epoch 18)

- Tiers 2 and 3 are not passed. Tier 2 stopped at ef16 after all 370 unit mutations and a19a and ef12 were red. The 26
  e2e mutations after ef16 and tier 3 did not run.

## Asks (epoch 18)

- (blocking; owner) Epoch 18 stopped in tier 2: mutation ef16's arm M Run line stayed green, because O84's stack role
  check now keeps the live cue that ef16's eviction used to remove (ef16 + o84a: arm M red 2 of 2; ef16 alone: green 3
  of 3). Decide how ef16's arm M row is kept honest: (a) cut it with o84a's stack change together; (b) drop its e2e
  line and keep the unit Expect lines; (c) something else. And whether epoch 19 runs after it.

## Epoch 17 (O83): attempt 1 at 15ed4d37c7507261 (head c7b46fc): STOPPED at tier 2 on a19a (arm J's ?picture=off window, one GO never drawn)

Worktree /home/user/wt/Gate fast-forwarded to c7b46fc (origin/claude/gallant-cray-w126y8 after GateFix16 and
Answers26). The code key is new, with nothing in the ledger before. Machine `up 44 min`, load 1.21, no driver or test
process running. `pnpm install --offline`: up to date. `pnpm --filter @ordo/shell electron:install`: done.
`node --test gate.test.mjs`: 90/90 pass. The driver started at 10:42:08Z (`gate.mjs run`, GATE_UPTO 3, output in
scratchpad b1r/gate/driver-1042.out, driver pid 18026 in driver-1042.pid). It exited 2 at 12:31:48Z with `GATE STOP
tier 2 mut-e2e-a19a #0: mutation-error`. Verdict from the ledger (`gate.mjs status`): stopped, no interrupted run, no
void, no re-run.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | fail    | 385  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 108.99 min, this key's only attempt.

- Tier 1 (10:42-10:51Z, with the switch): lint 0 (0.08 min), typecheck 0 (1.48), unit 0 (6.55), build 0 (1.00),
  bundle 0 (0.00).
- Tier 0 (10:51-11:33Z, without the switch): H-nolo 2.45, L-nolo 1.05, I-nolo 0.36, P1-nolo 0.37, Q 0.42, S7 0.50,
  stall 0.46, liveSince 0.50, H-lo 1.65, L-lo 1.08, I-lo 0.42, P1-lo 0.62, JK 3.71, M 0.44, N-lo 6.40, N-nolo 6.04,
  N-3840-nolo 6.06, N-3840-lo 6.05 min. Mutation sample 0.35 min, m11 2.39 min. Every timing run exited 0. Tier 0's JK
  run (prerender-lo.spec.ts, the LO hub, no switch) printed `arm J off: 0/30 lost` and `arm K off: 0/25 lost`. Budget
  record (11:33:09Z): projection 447 min of 720, verdict ok (spent 50.43).
- Tier 2 (11:33-12:32Z, with the switch): all 364 unit mutations red. The first e2e mutation, a19a, stopped the tier:
  `mutation a19a: baseline is not green (already red on the clean tree)` for its Run line `taskset -c 0,1 pnpm -s
  exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm [JK]: "` (439 s). The clean-tree
  baseline:
  - arm K: pass, including `arm K off: 0/25 lost`;
  - arm J: plain 0/30, hook 0/30, forced 0/30 (stand-in path on 30 of 30), and **`arm J off: 1/30 lost (1 unseen)`**:
    `arm J off GO 8 cue 6: unseen (LOST), never drawn, successor +431.3 ms`.

  This is the new O82 window (the base path, `?picture=off`, test mode) on the hub without LibreOffice, with the switch.
  Answers26 ran it once only on the LO hub without the switch, as tier 5's JK item does. Neither the a19a mutation nor
  the pictures-on side is involved: the baseline is the clean tree, and arm J's three pictures-on windows lost nothing.

### Diagnosis (flip ring and Chrome trace; nothing fixed)

I ran it again in /home/user/wt/Gate at c7b46fc, from the tier 1 build. Each run was under the heavy lock, at taskset
-c 0,1 (not niced), with CHROMIUM_KEEP_GL_SWITCHES=1, `-g "arm J: random"`, ARMS_DUMP (the ring and link trace of a
window with a lost GO) and ARMS_CHROME_TRACE (each window). The script and output are in scratchpad
b1r/gate/diag-e17a1/ (rep.sh, rep.out, r1/, r2/).

- Run 1 (12:32:58-12:34:19Z) failed elsewhere: the plain pictures-on window had `a warm beat gap of 161 ms (limit 160
  ms) with no fault injected`. This was with Chrome tracing on, so it is a diagnostic run's own overhead and not a
  gate record. It is noted here only so that it is not lost.
- Run 2 (12:34:19-12:38:38Z) reproduced the stop: plain, hook and forced 0/30, and `arm J off: 1/30 lost (1 unseen)`.
  This time it was `GO 17 cue 11: unseen (LOST), never drawn, successor +1339.8 ms`. A different GO from the gate's,
  but the same shape: a revisit to a cue that is not the next one in deck order.

What the ring and the link trace show (r2/dump.arm-J-off.json, times in ms from the window's t0):

```
 13868.4 trace go   cue 6  go 18
 13868.6 trace flip cue 6  go 0      (the link sends the base-path slide flip)
 13880.8 ring  flip cue 6  go 0  drawn=true
 14928.4 trace go   cue 11 go 19
 14932.4 trace flip cue 11 go 0      (sent +4.0 ms)
         ... no ring record of any kind for 1339.8 ms ...
 16268.2 trace go   cue 3  go 20
 16268.4 trace flip cue 3  go 0
 16280.6 ring  flip cue 3  go 0  drawn=true
```

The other 29 GOs all have a drawn ring flip 9-24 ms after their send. The ring has no undrawn flip (undrawn 0) and no
stall-run record in the window.

What the Chrome trace shows (r2/ct.J.4.json, the off window, output renderer pid 15297):

- The render worker (tid 15310) ran 5640 worker animation frames through the whole window, with no gap over 100 ms. No
  task over 80 ms ran in the page or its workers after load. Per 500 ms bucket, no thread was busier than 24 ms. Nothing
  was starved.
- I aligned the trace to the window clock with the asset worker's draw bursts (offset 2263 ms; 10 bursts match their
  GOs to within 10 ms). The asset worker (tid 15311) drew on every GO whose slide was not already held. On the GO to
  cue 11 (trace +17191 ms) it ran nothing. The only task at that instant was 4.3 ms on worker tid 15309. On the
  following GO, to cue 3 (+18531 ms), it drew as usual.

Reading: the link sent cue 11's flip at once, and the render worker kept drawing frames. But cue 11's slide content was
never drawn by the asset worker or delivered to the render worker. A base-path flip whose key is not armed waits ("not
armed yet: hold the previous content", packages/renderer/src/stacks.ts `tickFlip`), and nothing re-requests it, so the
cue stayed off screen until the next GO.

The link decides whether to send a slide job in `ensureContent` (apps/output/src/link-core.ts:1651). It sends none when
it believes the renderer has the key:

- `has(key)`: `heldSet` from the render worker's timer-driven `held` report, or `inflight`, or `delivered` within
  DELIVERED_GRACE_MS 1500;
- or a job for the key is already in `inflight`.

Cue 11 was last drawn about 8.3 s earlier (GO 9 at +6650 ms) and was never the armed neighbour in between. So a skip
on a stale `heldSet`, or a leftover `inflight` entry, are the candidates. The base path traces no job sends (a known
gap, noted at e2e/prerender-arms.ts:1498), so this trace cannot say which. I did not change any code to find out: this
step does not fix.

Scope: this is product behaviour on the base path (`?picture=off`, which is main's path) in test mode. It is not the
picture race. Tier 0's JK run (LO hub, without the switch) and Answers26's single run passed the same window, so it is
intermittent. I saw it in 2 of 3 runs at taskset 0,1 on the no-LO hub with the switch: the gate's baseline, and
diagnostic run 2. Whether main 4c712d2 shows the same skip under this script was not measured.

Nothing was fixed, loosened or re-run in the gate. The stop is sticky at 15ed4d37c7507261. Tier 3 did not run.

## Open items (epoch 17)

- Tiers 2 and 3 are not passed. Tier 2 stopped at a19a's clean-tree baseline after all 364 unit mutations were red.
  The 28 other e2e mutations and tier 3 did not run.
- Which branch of `ensureContent` skipped cue 11's slide job is not known. Tracing the base path's job decisions in
  test mode would name it.

## Asks (epoch 17)

- (blocking; owner) Epoch 17 stopped in tier 2: a19a's clean-tree baseline failed on arm J's new `?picture=off` window
  (O82). One GO was never drawn on the base path; the trace above shows its slide content was never drawn or delivered.
  It reproduced once more in 2 diagnostic runs. Decide one of these:
  - (a) Treat it as a product defect on the base path: trace the link's `ensureContent` decision in test mode, find the
    skip (stale `heldSet` or a leftover `inflight` entry), fix it failing-first, then run epoch 18.
  - (b) Measure main 4c712d2 under the same off script first. If main loses the same GOs, the defect predates B1, and
    the owner decides how the J/K off window is judged.
  - (c) Something else.

## Epoch 16, group 5: tier 5 at f1413a641f3edc21 (head 4f838d4): STOPPED at L-lo run 0 (blocking-fail)

The tier-0 timing pass and its projection already existed for this code key (19:59:02Z: 422 of 720 min, ok), so none
was run again. Until this step the driver ran tiers 0-4.

**Driver (commit 4f838d4, `docs/design/29-b1/gate/`, outside the code key; gate-plan.json unchanged, so the plan hash
and the attempt stand).** `GATE_UPTO=5` now runs tier 5 after tier 4, with tier 4's round-robin arm runner.

- How a run runs: under `taskset -c 0,1` (the plan's `pin`), not niced, and without CHROMIUM_KEEP_GL_SWITCHES (O41).
  Each run waits for the 1.5 load limit, checks the pinned dist and a clean tree, and passes the per-run budget check
  (Q137).
- Rule `zero` (every item but I-lo): as tier 4. Any failed test stops. Voids follow Q134's fixed list, at most 2 per 30
  judged.
- Rule `q118` (I-lo, kMax 5; plan section 5, Q118, Q130.a, O8). The verdict comes from the JSON report, stdout
  included:
  - A failed test is `non-causal`, which stops.
  - A passing run that printed `I-Q118` lines counts in k (outcome `q118`) only when the stated-outcome line is there
    and every line reads `form=causal` with a wait within the wait-size limit. The driver reads that limit from the
    code (`Q118_WAIT_LIMIT_MS` in e2e/armhelpers.ts, 156 ms) and checks each line's printed limit against it.
  - Any of these is an `error`: an `I-FAIL` line in a passing run, Q118 lines without the stated line, or no causal
    verdict at all.
  - The 6th Q118-form run stops (`k-over`, guidance 27 decision 9). There is no early pass.
- tier-end records each item's n, k, voids, minutes and 95 % interval. For k = 0 that is the one-sided 1 - 0.05^(1/n)
  (30 -> 9.5 %). For k > 0 it is the exact Clopper-Pearson interval.

Red first: each new test in gate.test.mjs (now 88, was 81) was run against a temporary mutation of gate.mjs. Each
mutation was reverted, and the file was byte-equal to the original afterwards (`cmp`). The tier-4 assertion that
refused rule q118 now refuses a rule the driver does not judge (`report`). Output:

```
arm-by-arm order: exit 1; not ok 74 - tier 4: the plan runs the arms round-robin ...; not ok 82 - tier 5: the plan pins 0,1, runs round-robin, rule zero except arm I (q118, k <= 5), without the switch (O41)
limit hardcoded: exit 1; not ok 83 - tier 5: O8 wait-size limit is read from the code under test (e2e/armhelpers.ts)
stdout not read: exit 1; not ok 84 - tier 5: pwStdout reads each test's printed lines from the JSON report; not ok 85 - tier 5: q118Judge counts only the Q118 form within the limit; anything else fails or errs
limit ignored: exit 1; not ok 85 - tier 5: q118Judge counts only the Q118 form within the limit; anything else fails or errs
I-FAIL accepted: exit 1; not ok 85 - tier 5: q118Judge counts only the Q118 form within the limit; anything else fails or errs
fail as zero: exit 1; not ok 86 - tier 5: under q118 a failure is non-causal (stop); the 6th Q118-form run stops (k-over); q118 under zero errs
no early stop: exit 1; not ok 86 - tier 5: under q118 a failure is non-causal (stop); the 6th Q118-form run stops (k-over); q118 under zero errs
two-sided at k=0: exit 1; not ok 87 - tier 5: the 95 % interval (k = 0 one-sided, else Clopper-Pearson) and the tier stats
tier 5 not wired: exit 1; not ok 88 - tier 5: the driver runs tier 5 only when asked (GATE_UPTO >= 5), after tier 4, with the limit, and records its tier-end
no pin: exit 1; not ok 88 - tier 5: the driver runs tier 5 only when asked (GATE_UPTO >= 5), after tier 4, with the limit, and records its tier-end
q118 allowed under zero: exit 1; not ok 86 - tier 5: under q118 a failure is non-causal (stop); the 6th Q118-form run stops (k-over); q118 under zero errs
```

Green: `node --test gate.test.mjs` 88/88, and `biome check docs/design/29-b1/` is clean. The clopperPearson(3, 30)
result, 2.11-26.53 %, matches the exact interval.

**Run.** The driver started at 00:01:13Z (`GATE_UPTO=5 gate.mjs run`, pid 14496, output in scratchpad
b1r/gate/driver-0001.out). At start the machine had been up 5:18 with load 1.09 and no other gate or test process. The
run-start records show `gl: off`, and the run's process shows `taskset -c 0,1` at nice 0.

- H-lo #0: pass, 1.66 min.
- L-lo #0: fail, 1.08 min. The driver stopped at 00:03:59Z with `GATE STOP tier 5 L-lo #0: blocking-fail` and exited
  2.

The stop is sticky at this code key. Tier 5 has 2 runs and 1 failure. Machine time for the key is 275.87 of 720 min.
I-lo, P1-lo, JK, M and the four N items did not run.

**The failure** (log `f1413a641f3edc21-t5-L-lo-00-try1.log`): `arm L: FAIL (fail)`, `hook: 1 lost GOs`.

- Windows w0, w1 and w2 lost 0 of 13 GOs each with pictures. The `?picture=off` side lost 4, 5 and 5 of 13. The S1
  residue was 0 in each window.
- The hooked window lost 1 of 13 with pictures: `arm L hook pictures GO 0 cue 2: unseen (LOST), never drawn, successor
  +177.7 ms`.
- Every stand-in hold of the hooked window was within bound: 12 of 12 under 183.3 ms, max 166.8 ms effective.
- O37 makes only a GO lost by its stand-in hold report-only on 2 CPUs (`hookedStandinHolds`: class `late`, shown by
  its stand-in, the hold the one reason). A GO never drawn stays blocking. Rule zero therefore stops.

**Diagnosis (flip ring and link trace; nothing fixed).** The run had no ARMS_DUMP. I decoded the hooked window's snap
from the Playwright trace (`page.evaluate` result `call@873`): trace 361 records, ring 62, `dropped` 0 on both, no wrap.
Times are relative to the link's receipt of GO 2 (cue 2, the window's first GO after its start cue 0, 1526 ms
earlier):

```
   0.0 go cue 2; fallback, live picture and live stand-in sent at +2.1..2.4; armed picture of cue 1 cancelled
   6.2-6.5 stand-in job (general pool) ran and was held
 152.7 giveup shown=standin (lateness 0.1 ms) -> link flips the stand-in (flipSeq 2); ring 'go' standin at +153.1
 152.9 live picture job starts (decode hook 150 ms); decode slice +155.4..+164.8; held +165.4
 165.5 ring 'go' picture (flipSeq 3): the picture replaces the not yet presented stand-in; fallback cancelled
 165.8-171.3 next cue's armed stand-in job
 177.7 GO 3 (cue 4) received; ring 'seen' cue 4 at +180.1
```

- The ring has no `flip` (presented-frame) record for flipSeq 2 or 3. Nothing of cue 2 reached the screen between the
  stand-in's commit (+153.1) and the successor (+177.7): 24.6 ms, at least one whole 16.7 ms frame with no present.
- In the same window a committed flip normally presents within one frame. Commit to present: GO 1 picture 10.4 ms;
  GO 3 stand-in 6.3 ms; GO 4 stand-in 14.3 ms and picture 9.4 ms; GO 5 stand-in 4.9 ms.
- So this GO was lost on the render side, not at the link. The give-up fired on time (lateness 0.1 ms), and the link
  committed the stand-in at +153 and the picture at +165.5. Then the render worker presented neither before the next
  GO (a ≥24.6 ms frame gap on 2 pinned CPUs). Meanwhile the asset worker's picture decode (+155..165) and the next
  cue's stand-in draw (+166..171) ran on the same two CPUs. The picture came 12.4 ms after the stand-in and replaced
  it before any present, so the window had nothing to show for the stand-in path.
- This matches the render-side cost of a finished picture that Q118/O1/Q140 keep deferred. It is the same family as
  the hooked-window margin seen before:
  - epoch 3 tier 0 L-nolo: `GO 7 cue 3: unseen (LOST), never drawn, successor +177.6 ms`;
  - epoch 5 tier 0 L-nolo: GO 0 cue 2 stale at +179.6.
- What is not known: which render-worker task held the frame. There was no Chrome trace (ARMS_CHROME_TRACE unset) and
  the ring has no per-frame record between commits. Also unknown: whether this is rare (Q118's old L rate was about
  10 %), since tier 5 stops at the first failure and a rate is not measured inside the gate.
- Evidence is kept in scratchpad b1r/gate/diag-e16g5/: the log, JSON report, trace.zip, error-context.md, the decoded
  snap (`hook-snap.json`) and the timeline above (`go2-timeline.txt`).

Nothing was fixed, loosened or re-run in this step. Tiers 6-8 did not run.

## Open items (epoch 16, group 5)

- Tier 5 is not passed. It stopped at L-lo #0, with 2 of 107 runs made. The stop is sticky at f1413a641f3edc21. A fix
  (a new code key) starts a new attempt from tier 1, or the owner decides.
- JK's `?picture=off` side: the plan item JK (n 2) has one command. Arms J and K have no `?picture=off` window, and no
  environment switch reaches their `q` (`qAt` is fixed to `test=1&renderer=2d&res=...`). The off side cannot be run at
  this code key without a spec change, which would change the key. Had tier 5 reached JK, its two runs would both have
  been the pictures-on command. See the asks.

## Asks (epoch 16, group 5)

- (blocking; owner) Tier 5 stopped on arm L's hooked window on the LibreOffice hub at 2 pinned CPUs. One GO (the
  window's first jump) was never presented before its successor at +177.7 ms. The link committed its stand-in on time
  (+153.1 ms) and its picture at +165.5 ms; the render worker presented neither within 24.6 ms. O37 makes only a
  stand-in hold over 183.3 ms report-only on 2 CPUs, not a GO never drawn. Plan section 5 says to stop, diagnose, fix
  and restart the tier. Decide one of these:
  - (a) Find the render-side frame gap with a Chrome trace of arm L's hooked window (repeated at taskset 0,1) and fix
    it failing-first.
  - (b) Treat it as part of the deferred render-side picture cost (Q118/O1/Q140) and extend O37 to an unseen GO in the
    hooked window whose stand-in was committed by the give-up on time, at 2 CPUs only.
  - (c) Something else.
- (non-blocking; orchestrator) JK's off side: say whether arms J and K should get a `?picture=off` window (a spec
  change, then a new code key) or whether JK's n 2 means two pictures-on runs.

## Epoch 16, group 4: tier 4 at f1413a641f3edc21 (head 6139bad): PASSED (59 runs, 0 failures, 0 voids)

The tier-0 timing pass and its projection already existed for this code key (19:59:02Z: 422 of 720 min, ok), so none
was run again. Until this step the driver ran tiers 0-3 only; the plan left tier 4's verdict parser to this group.

**Driver (commit 6139bad, `docs/design/29-b1/gate/`, outside the code key; gate-plan.json unchanged, so the plan hash
and the attempt stand).** `GATE_UPTO=4` now runs tier 4 after tier 3 and writes its `tier-end`.

- Order: round-robin (guidance 27 decision 8). Round k runs H, L, I, P1 (while k < their n), then in round 0 also Q,
  S7, stall and liveSince. That is 59 runs.
- One run: one Playwright run of the plan's own command (retries 0) plus `--forbid-only --reporter=list,json`, with
  the JSON report in the run's log folder.
- Before each run: the tree must be clean and the pinned dist unchanged (`dist-changed` stops otherwise). A per-run
  budget check stops with `budget` when the time spent plus the item's tier-0 minutes would go over 720 (Q137). The
  run waits for the 1.5 load limit (decision 4a).
- How a run runs: no nice, no pin (the plan gives tier 4 none), and without CHROMIUM_KEEP_GL_SWITCHES (O41). Every
  run-start in the ledger has `gl: off`.
- Verdict, from the report only:
  - A skipped test, a run with no test, a missing report, or a pass with a non-zero exit is `error`, which stops.
  - Any failed test stops as `blocking-fail` (rule zero).
  - A failure whose message matches Q134's fixed list is `void`. It is replaced by one re-run of the same index while
    the item's voids stay at or below 2 x ceil(judged / 30), counted over all its runs. Past that cap the run stops as
    `void-cap`.
  - Any rule other than `zero` is refused before a run is spent.
- Interrupted runs are re-run by the existing `resume`. A stop stays sticky per code key. On resume the driver kills
  only the process groups it recorded.

Red first: each new test in gate.test.mjs (now 81, was 73) was run against a temporary mutation of gate.mjs. Each
mutation was reverted, and the file was byte-equal to the original afterwards. Output:

```
arm-by-arm order: exit 1; not ok 74 - tier 4: the plan runs the arms round-robin, rule zero, with no pin and without the switch (O41)
no --forbid-only: exit 1; not ok 75 - tier 4: an arm run asks for a JSON report and forbids .only, keeping the plan command (retries 0)
exit ignored: exit 1; not ok 76 - tier 4: armJudge passes only a run whose every test passed with exit 0
skips allowed: exit 1; not ok 77 - tier 4: a skipped arm test, or a run with no test, is an error, never a pass
fail goes on: exit 1; not ok 78 - tier 4: one failed arm test stops the tier (rule zero); an error stops; a pass goes on
no void cap: exit 1; not ok 79 - tier 4: a void (Q134 list) is replaced; past 2 per 30 judged the item stops on void-cap
no budget check: exit 1; not ok 80 - tier 4: the per-run budget check refuses a run that would pass the 720 min ceiling (Q137)
tier 4 not wired: exit 1; not ok 81 - tier 4: the driver runs tier 4 only when asked (GATE_UPTO >= 4), after tier 3, and records its tier-end
rule not checked: exit 1; not ok 78 - tier 4: one failed arm test stops the tier (rule zero); an error stops; a pass goes on
```

Green: `node --test gate.test.mjs` 81/81, and `biome check docs/design/29-b1/` is clean.

**Run.** The driver started at 23:03:21Z (`GATE_UPTO=4 gate.mjs run`, pid 16137, output in scratchpad
b1r/gate/driver-2303.out). At start the machine had been up 4:20 with load 1.00 and no other gate or test process.
Tiers 1-3 were skipped as passed. The driver exited 0 at 23:53:23Z with
`GATE: tiers up to 4 done at code key f1413a641f3edc21`. Logs are the `f1413a641f3edc21-t4-*` files under scratchpad
b1r/gate/logs/. Verdict from the ledger (`gate.mjs status`): no stop, no interrupted run, no void, no re-run. The
highest load at a run-start was 2.52; the wait for load 1.5 runs after that reading, inside the lock.

| item      | rule | n   | k   | tests per run | minutes (sum, median, max) | 95 % upper bound on the failure rate (k = 0) |
| --------- | ---- | --- | --- | ------------- | -------------------------- | -------------------------------------------- |
| H-nolo    | zero | 15  | 0   | 1             | 24.75, 1.60, 2.27          | 18.1 %                                       |
| L-nolo    | zero | 15  | 0   | 1             | 14.74, 0.98, 1.00          | 18.1 %                                       |
| I-nolo    | zero | 15  | 0   | 1             | 5.12, 0.33, 0.49           | 18.1 %                                       |
| P1-nolo   | zero | 10  | 0   | 3             | 3.52, 0.35, 0.37           | 25.9 %                                       |
| Q         | zero | 1   | 0   | 2 (Q, Q2)     | 0.37                       | -                                            |
| S7        | zero | 1   | 0   | 4 (S7a-d)     | 0.47                       | -                                            |
| stall     | zero | 1   | 0   | 3 (S2-S4)     | 0.45                       | -                                            |
| liveSince | zero | 1   | 0   | 2 (S7e, S7f)  | 0.48                       | -                                            |

Every run exited 0, and every test it listed passed (judged = passed). Tier 4 took 49.90 machine minutes. The key's
total is 273.13 of 720 (tiers 0-4, one attempt). The tier-0 projection was 422 for tiers 0-5.

Nothing was fixed, loosened or re-run. Tier 5 is not part of this group and did not run.

## Open items (epoch 16, group 4)

- None of tier 4. Tiers 5-8 belong to later groups.

## Asks (epoch 16, group 4)

- (non-blocking; orchestrator) This step's task names a "standin" item in tier 4. The plan (section 5 and
  gate-plan.json, hashed at gate-start) has none. Its tier 4 is H, L, I, P1, Q, S7, stall and liveSince, so a
  "standin" run was not made. Changing the plan now would void this attempt. The no-LO `stand-in:` arm (prepared cues
  never show a stand-in) ran once, and passed, in tier 3's picture-arms (19 of 19). Say whether a repeated tier-4
  "standin" item is wanted, and under which decision.

## Epoch 16 (O79/O80): attempt 1 at f1413a641f3edc21 (head 5fd9bde): PASSED tiers 0-3

Worktree /home/user/wt/Gate fast-forwarded to 5fd9bde (origin/claude/gallant-cray-w126y8 after O72-O80: Answers23,
Scout16, Answers24, Answers25); a fresh code key, nothing in the ledger before. Machine `up 28 min`, load 0.94, no
driver or test process running. `pnpm install --offline`: up to date; `pnpm --filter @ordo/shell electron:install`
(O78, offline from the local cache): done, the Electron binary present; `node --test gate.test.mjs` 73/73 pass. Driver
started 19:11:02Z (`gate.mjs run`, preflights passed, plan bf9dca2d5b26257d, base main 4c712d2; output scratchpad
b1r/gate/driver-1911.out, driver pid 13823 in driver-1911.pid). It exited 0 at 22:55:32Z with `GATE: tiers up to 3
done at code key f1413a641f3edc21`. Logs are the `f1413a641f3edc21-*` files (231) under scratchpad b1r/gate/logs/.
Verdict from the ledger (`gate.mjs status`): no stop, no interrupted run, no void, no re-run.

| tier                                                  | status | runs | failures | voids |
| ----------------------------------------------------- | ------ | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass   | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass   | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | pass   | 439  | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | pass   | 9    | 0        | 0     |

Machine time 223.23 min (this is the key's only attempt).

- Tier 1 (19:11-19:19Z, with the switch): lint 0 (0.07 min), typecheck 0 (1.41), unit 0 (5.86), build 0 (0.85, dist
  e1221b06445d5d24), bundle 0 (0.00).
- Tier 0 (19:19-19:59Z, no switch): H-nolo 2.62, L-nolo 0.98, I-nolo 0.33, P1-nolo 0.35, Q 0.39, S7 0.46, stall 0.45,
  liveSince 0.48, H-lo 1.64, L-lo 1.01, I-lo 0.34, P1-lo 0.39, JK 2.93, M 0.43, N-lo 6.03, N-nolo 6.01, N-3840-nolo
  6.04, N-3840-lo 6.04 min; mutation sample 0.29 min (unit: a17, a17b, a18, a18a, a4, a6), m11 2.07. Every timing run
  exited 0. Budget record (19:59:02Z): projection 422 min of 720, verdict ok (spent 47.47).
- Tier 2 (19:59-22:21Z, with the switch; the 3840 and arm I Run lines without it per O61/O65/O72, printed): all 362
  unit mutations red and all 29 e2e mutations red, every Expect matched (391 of 391). a19a `red, 2/2 failed` (659 s);
  o69a `red, 1/1 failed` (130 s); O76's o76a `red, 7/8 failed` (7 s); gf14a and gf14b each `red, 1/17 failed`.
- Tier 3 (22:21-22:55Z):

  | item              | switch                       | judged | passed | failed | voids | skipped by spec | minutes |
  | ----------------- | ---------------------------- | ------ | ------ | ------ | ----- | --------------- | ------- |
  | e2e-chromium      | on                           | 150    | 149    | 0      | 0     | 1 (Pages VM)    | 21.69   |
  | e2e-chromium-3840 | on (O72: windows not all 2d) | 10     | 10     | 0      | 0     | 0               | 3.17    |
  | picture-arms      | on                           | 19     | 19     | 0      | 0     | 0               | 4.51    |
  | picture-arms-3840 | off (O61/O73: renderer=2d)   | 2      | 2      | 0      | 0     | 0               | 0.39    |
  | phones            | on                           | 37     | 31     | 0      | 0     | 6               | 2.63    |
  | shell             | on                           | 8      | 8      | 0      | 0     | 0               | 0.51    |
  | fidelity-pro7     | on                           | -      | exit 0 | -      | -     | -               | 0.19    |
  | fidelity-census   | on                           | -      | exit 0 | -      | -     | -               | 0.45    |
  | goldens-local     | on                           | 3 cmds | equal  | 0      | -     | -               | 0.52    |
  - e2e runs at retries 0. Epoch 15's 3840 stop does not recur: with the switch (O72) the ten 3840 tests all passed.
    units-live :192 passed in the 1080 suite, so O64/O70's re-run did not apply.
  - phones' six skips are the specs' own (phone/split (5) and (7), ipad/group's tap-select, ipad/touch's three touch
    cases), as in Scout16.
  - goldens-local (O77 root placeholder, O80): golden exit 1 on head and main alike, late-font 0/0, golden:compositor
    0/0; no differing line. golden:compositor printed `5 case(s) only the head has, each ok`: scaled-opaque,
    scaled-fade, scaled-fractional, scaled-over-sprite, scaled-hole-over-sprite (each `ref 0.000% ... 2d vs ref
    0.000%`). As the record says, equal means no change seen against main, not a pass of the pinned-container job.

Nothing was fixed, loosened or re-run in this step. Tiers 4 and 5 are not part of this group and did not run.

## Epoch 15 (O71): attempt 1 at e78dc5b36d8d1971 (head 191b28c): STOPPED at tier 3 on e2e-chromium-3840 (void cap: 5 voids in 10, cap 2)

Worktree /home/user/wt/Gate fast-forwarded to 191b28c (origin/claude/gallant-cray-w126y8 after GateFix14, O69, O70
and the Answers22 notes); a fresh code key, nothing in the ledger before. Machine `up 58 min`, load 1.5, no driver or
test process running. `pnpm install --offline`: up to date; `node --test gate.test.mjs` 56/56 pass. Driver started
02:30:11Z (`gate.mjs run`, preflights passed; output scratchpad b1r/gate/driver-0230.out, driver pid 1069 in
driver-0230.pid). It exited 2 at 06:32:20Z with `GATE STOP tier 3 e2e-chromium-3840 #0: void-cap`. Logs are the
`e78dc5b36d8d1971-*` files under scratchpad b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status | runs | failures | voids |
| ----------------------------------------------------- | ------ | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass   | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass   | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | pass   | 438  | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | STOP   | 2    | 0        | 5     |

Machine time 241.04 min (this is the key's only attempt).

- Tier 1 (02:30-02:40Z, with the switch): lint 0 (0.09 min), typecheck 0 (1.73), unit 0 (7.13), build 0 (1.02),
  bundle 0 (0.01).
- Tier 0 (02:40-03:21Z, no switch): H-nolo 2.48, L-nolo 1.04, I-nolo 0.37, P1-nolo 0.38, Q 0.43, S7 0.53, stall 0.55,
  liveSince 0.52, H-lo 1.66, L-lo 1.07, I-lo 0.39, P1-lo 0.81, JK 2.86, M 0.42, N-lo 6.22, N-nolo 6.06, N-3840-nolo
  6.08, N-3840-lo 6.08 min; mutation sample 0.35 min (unit), m11 2.44. Every timing run exited 0. Budget record
  (03:21:25Z): projection 448 min of 720, verdict ok (spent 50.72).
- Tier 2 (03:21-06:05Z, with the switch; 3840 and arm I Run lines without it per O61/O65): all 361 unit mutations red
  and all 29 e2e mutations red, every Expect matched. a19a `red, 2/2 failed` (880 s); O69's o69a `red, 1/1 failed`
  (146 s); GateFix14's gf14a and gf14b each `red, 1/17 failed`.
- Tier 3, e2e-chromium (06:05-06:30Z; `ORDO_E2E_NO_PICTURE_ARMS=1 pnpm e2e --project=chromium --grep-invert
  '@nightly|@w3840' --retries=0`, with the switch, 4 CPUs, not pinned; load1 4.16 at start): PASS, 149 passed, 0
  failed, 1 skipped by its spec (the Pages demo VM), 25.02 min. Epoch 14's three failures (sw2-seams :194 (A),
  chaos-operator :674, units-live :192) all passed; O70's re-run did not apply.
- Tier 3, e2e-chromium-3840 (06:30-06:32Z; the same command with `--grep '@w3840'`, without the switch under O61; load1
  2.44): 1 passed, 5 failed, 4 not run (serial follow-ups of live-frame (A)), 1.53 min. All five failures match the
  Q134 `compositor` pattern, so all five are voids; the cap for 10 judged is 2 x ceil(10/30) = 2, so the driver stopped
  with `void-cap`. The other tier 3 items (picture-arms, picture-arms-3840, phones, shell, fidelity-pro7,
  fidelity-census, goldens-local) did not run.

### The stop: five 3840 tests lose WebGPU in this container without the switch (main the same)

```
  ✘   1 e2e/effect-units.spec.ts:101:1 › shadows past the effect budget and the soft edge are drawn on the Audience screens @w3840
    Received: "WebGPU device lost 3 times in a minute (Device was destroyed.); using Canvas 2D"
  ✘   2 e2e/effect-units.spec.ts:168:1 › hostile lone line art is drawn on the Audience screens, as the harness draws it @w3840
    Received: "WebGPU device lost 3 times in a minute (Device was destroyed.); using Canvas 2D"
  ✓   3 e2e/live-by-ref.spec.ts:195:1 › the service by reference: ... on two Audience windows and the Stage @w3840
  ✘   4 e2e/live-frame.spec.ts:360:1 › (A) a crowded slide is drawn whole on both Audience screens @w3840
    Received: "WebGPU device lost 3 times in a minute (A valid external Instance reference no longer exists.); using Canvas 2D"
  ✘   9 e2e/pptx-lineart.spec.ts:65:1 › line art past the slide budget is drawn whole on the Audience screens, as the harness draws it @w3840
    Received: "WebGPU device lost 3 times in a minute (Device was destroyed.); using Canvas 2D"
  ✘  10 e2e/pptx-native.spec.ts:75:1 › an imported PowerPoint deck draws like the harness, shows its text everywhere and skips its hidden slide @w3840
    Expected: "webgpu"
    Received: "2d"
```

- Each failure is the telemetry error or renderer check at the end of the test: the drawing checks before it passed
  (for example `line art on the Audience screens: 1080p: black share 0.204 (ink 0.233), SSIM 1.0000; 4k: black share
  0.196 (ink 0.233), SSIM 0.9943`). The window's WebGPU device is lost three times within a minute and the output falls
  back to Canvas 2D. These are not flip or timing failures, so the flip ring has nothing to say; the traces
  (diag-e15a1/gate-test-results/*/trace.zip) show the device loss and the 2d fallback, no product error before it.
- Re-runs (diagnosis, not gate runs; under the heavy lock, retries 0, 4 CPUs not pinned, workers 1):

  | code and switch                                                             | tests | failed | the five      | minutes |
  | --------------------------------------------------------------------------- | ----- | ------ | ------------- | ------- |
  | head 191b28c, the gate's 3840 command, no switch (as the gate)              | 10    | 5      | the same five | 1.7     |
  | head 191b28c, the gate's 3840 command, CHROMIUM_KEEP_GL_SWITCHES=1          | 10    | 0      | all passed    | 4.1     |
  | main 4c712d2, the four spec files whole, no switch (main has no @w3840 tag) | 6 run | 5      | the same five | 1.6     |

  So the failure is deterministic here (3 of 3 runs without the switch, head and main alike) and is this container's
  Chromium without `--use-angle=swiftshader` at 3840: exactly the environment O35's `compositor` voids describe. With
  the switch the 3840 part passes whole in 4.1 min (the switch's cost is small for these ten correctness tests, unlike
  the arms O41 and O61 were written for). Logs: diag-e15a1/head-3840-noswitch-r2.log, head-3840-switch.log,
  main-5files-noswitch.log, and the gate's log and JSON copied there.
- This is the first epoch to reach e2e-chromium-3840 since O61 split it from the 1080 suite (epochs 12 and 14 stopped
  in the 1080 part), so the collision of O61 (no switch for any 3840 run in tiers 1-3) with Q134's cap (2 per 30) was
  not seen before. Tier 0's N-3840 arms ran without the switch and passed; picture-arms-3840 has not run in tier 3.

Nothing was fixed, loosened or re-run as a gate run. Under O71 the gate returns to the owner. The stop is sticky at
e78dc5b36d8d1971. Gate-mut is clean at 191b28c with no mutation lock; Integrate-main is unchanged at 4c712d2. Evidence
in scratchpad b1r/gate/diag-e15a1/.

Asks for the owner (O71: the gate returns to the owner):

1. (blocking for another epoch) e2e-chromium-3840 without the switch fails five tests on WebGPU device loss in this
   container, deterministically, on head and on main alike; with the switch all ten pass (4.1 min). Decide how tier 3
   runs or judges its 3840 Chromium part: for example run e2e-chromium-3840 (correctness tests, not arms) with the
   switch, narrowing O61 to arms and timing Run lines; or judge these five `compositor` failures as main's
   environment beyond Q134's cap; or another ruling. Nothing is changed here.
2. (not blocking, same question ahead) picture-arms-3840 also runs without the switch under O61 and has not run in
   tier 3 yet; the ruling on ask 1 may need to say whether it covers that item too.

## Epoch 14 (O67): attempt 1 at 302f0d85c32ebf6d (head 7e8986e): STOPPED at tier 3 on e2e-chromium (3 of 150 failed)

Worktree /home/user/wt/Gate rebased to 7e8986e (origin/claude/gallant-cray-w126y8 after GateFix13 and O67); a fresh
code key, nothing in the ledger before. Machine `up 2 min` (rebooted), load 2.1, no driver or test process running.
/home/user/wt/Gate-mut was clean at 13ec6ed with no mutation lock (the driver moved it to 7e8986e). `pnpm install
--offline` in both: up to date; `node --test gate.test.mjs` 50/50 pass. Driver started 17:28:25Z (`gate.mjs run`,
preflights passed; output scratchpad b1r/gate/driver-1728.out, pid file driver-1728.pid). It exited 2 at 21:44:09Z
with `GATE STOP tier 3 e2e-chromium #0: blocking-fail`. Logs are the `302f0d85c32ebf6d-*` files under scratchpad
b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status | runs | failures | voids |
| ----------------------------------------------------- | ------ | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass   | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass   | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | pass   | 433  | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | STOP   | 1    | 1        | 0     |

Machine time 254.43 min (this is the key's only attempt).

- Tier 1 (17:28-17:41Z, with the switch): lint 0 (0.09 min), typecheck 0 (2.34), unit 0 (8.71), build 0 (1.18),
  bundle 0 (0.01).
- Tier 0 (17:41-18:24Z, no switch): H-nolo 2.51, L-nolo 1.08, I-nolo 0.41, P1-nolo 0.43, Q 0.85, S7 0.59, stall 0.53,
  liveSince 0.59, H-lo 1.70, L-lo 1.13, I-lo 0.42, P1-lo 0.52, JK 3.39, M 0.47, N-lo 6.41, N-nolo 6.04, N-3840-nolo
  6.08, N-3840-lo 6.10 min; mutation sample 0.46 min (unit), m11 2.78. Every timing run exited 0. Budget record
  (18:23:55Z): projection 471 min of 720, verdict ok (spent 54.82).
- Tier 2 (18:24-21:20Z, with the switch): all 359 unit mutations red and all 28 e2e mutations red, every Expect
  matched. a19a (epoch 13's stop) went `red, 2/2 failed, every Expect matched` (886 s).
- Tier 3 (21:20-21:44Z): e2e-chromium (`ORDO_E2E_NO_PICTURE_ARMS=1 pnpm e2e --project=chromium --grep-invert
  '@nightly|@w3840' --retries=0`, with the switch, 4 CPUs, not pinned; load1 1.31 at start): 141 passed, 3 failed,
  6 not run (1 skipped by the spec, 5 serial follow-ups of the failed tests), 24.53 min. No void (none matches a Q134
  pattern). O64's one re-run does not apply: units-live :192 did not fail alone. The other tier 3 items did not run.

### Failure 1: sw2-seams.spec.ts:194 (A), one late flip from the hub restart to the GO back (new at head)

```
  ✘  149 [chromium] › e2e/sw2-seams.spec.ts:194:1 › (A) a crowded slide on a screen that holds the service: a restarted hub sends its state by name and the top square is still drawn (11.0s)
    Error: no late flip from the restart to the GO back
    Expected: 0
    Received: 1
      > 276 |   expect(await lateFlips(w), 'no late flip from the restart to the GO back').toBe(late);
```

- The other checks passed (the first state 41129 B, the one after the restart 1097 B, by name; no reload; both squares
  drawn after the restart and after the GO back). Only the output's `lateFlips` counter rose by one over the two GOs
  after the restart (to cue 1 and back to cue 0, the 230-square slide).
- This window is not in test mode for the arms: `__ordo.ring()` and `__ordo.trace()` are absent, so there is no flip
  ring for it. The trace (diag-e14a1/sw2-seams--A-*/trace.zip) has no console line naming the late flip.
- Re-runs alone (diagnosis, not gate runs; same flags `CHROMIUM_KEEP_GL_SWITCHES=1 ORDO_E2E_NO_PICTURE_ARMS=1`, retries
  0, 4 CPUs not pinned, workers 1, under the heavy lock; a temporary uncommitted line printed the before and after
  `lateFlips` and the telemetry, reverted afterwards):

  | code                                         | runs | failed | late flips before the restart (runs with 1+) |
  | -------------------------------------------- | ---- | ------ | -------------------------------------------- |
  | head 7e8986e, pictures on (as the spec pins) | 6    | 2      | 2                                            |
  | head 7e8986e, pictures off (temporary edit)  | 10   | 3      | 0                                            |
  | 13ec6ed (before GateFix13), pictures on      | 10   | 5      | 2                                            |
  | main 4c712d2 (/home/user/wt/Integrate-main)  | 10   | 0      | not printed                                  |

  So it is not GateFix13 (13ec6ed fails as often) and not the picture path alone (pictures off fails too). It is a
  difference between the B1 head and main in how often a GO on this crowded slide flips late on 4 CPUs with the
  switch. Epoch 12 passed this test once. Its cause was not found here. Logs: diag-e14a1/sw2A-x6.log,
  head-picoff-sw2A-x10.log, 13ec6ed-sw2A-x10.log, main-sw2A-x10.log.

### Failure 2: chaos-operator.spec.ts:674, the probe missed the hand-back window (main's rate)

```
core killed during the hand-back, phase: missed (authority hub)
  ✘   14 [chromium] › e2e/chaos-operator.spec.ts:674:1 › the core dies while handing the service back to the hub: the hub ends up with the operator state (13.2s)
    Expected pattern: not /missed/
    Received string:      "missed (authority hub)"
```

- The test polls the operator every 2 ms for the moment the hand-back starts (fallback authority with the hub
  connected) to kill the core then; here the authority was already `hub` at a poll, so the kill never happened. A
  test-side race on the hand-back's length, not a wrong state seen by the operator.
- Re-runs alone (same flags as above, `--repeat-each=6`): head 1 of 6 missed (phases otherwise `awaitState` and
  `adopting`); main 4c712d2 1 of 6 missed, the same message. chaos-operator.spec.ts is unchanged from main
  (`git diff 4c712d2 HEAD -- e2e/chaos-operator.spec.ts` empty). Logs: diag-e14a1/chaos674-ul192-x6.log and
  main-sw2A-chaos674-x6.log.

### Failure 3: units-live.spec.ts:192, the GO 50 ms after the arm flipped 20.7 ms after its GO time (bound 17)

```
GO 50 ms after the arm: flip 20.7 ms after its GO time, late flips 0
  ✘  146 [chromium] › e2e/units-live.spec.ts:192:1 › a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades in (10.6s)
    Expected: <= 17
    Received:    20.72998046875
```

- O64's test (main's race; listed with O29). Alone at head, `--repeat-each=6` with the other two: 1 of 6 failed (flip
  23.1 ms), the others -7.0 to 3.3 ms. Under O64 the gate re-runs it once only when it fails alone; here it failed with
  two others, so the stop stands on all three.

Nothing was fixed, loosened or re-run as a gate run. Under O67 the gate returns to the owner. The stop is sticky at
302f0d85c32ebf6d; `reopen` refuses it. Gate-mut is clean at 7e8986e with no mutation lock; Integrate-main was rebuilt
at main 4c712d2 for the comparison (its tree unchanged); the temporary worktree Gate-e14diag (13ec6ed) was removed.
Evidence in scratchpad b1r/gate/diag-e14a1/ (the gate log and JSON, the three failures' traces and error contexts).

Asks for the owner (O67: the gate returns to the owner):

1. (blocking for another epoch) sw2-seams.spec.ts:194 (A) fails at head about 1 run in 3 (2/6 pictures on, 3/10
   pictures off; 5/10 at 13ec6ed) and 0/10 on main, always one late flip, on 4 CPUs with the switch. It is a B1
   regression of unknown cause (not GateFix13, not the picture jobs alone). Decide: find and fix it failing-first
   (instrument the late-flip count with the GO and frame that caused it), or another ruling. Nothing is loosened here.
2. (blocking for another epoch) chaos-operator.spec.ts:674 misses its hand-back window about 1 in 6 on head and on
   main alike (the test's 2 ms probe, not a wrong state). Decide how the gate judges it (for example O18/O64's
   re-run-once rule, or a test fix that holds the hand-back open for the kill).
3. (blocking for another epoch) units-live.spec.ts:192: O64's re-run-once applies only when it fails alone. Decide
   whether it also applies when it fails together with tests that are themselves re-run or ruled main's.

## Epoch 13 (O66): attempt 1 at ec325568d9147c06 (head 13ec6ed): STOPPED at tier 2 on a19a (arm J survived the mutation)

Worktree /home/user/wt/Gate fast-forwarded to 13ec6ed (origin/claude/gallant-cray-w126y8 after O64/O65's driver change
and the Answers21 notes); a fresh code key, nothing in the ledger before. Machine `up 39 min`, load 5.4 falling, no
driver or test process running (only kernel workers in `ps`). /home/user/wt/Gate-mut clean at 33445bf with no mutation
lock (the driver moved it to 13ec6ed). `pnpm install --offline`: up to date; `node --test gate.test.mjs` 50/50 pass.
Driver started 01:52:36Z (`gate.mjs run`, preflights passed; output scratchpad b1r/gate/driver-0152.out, driver pid
12693 in driver-0152.pid). It exited 2 at 03:42:10Z with `GATE STOP tier 2 mut-e2e-a19a #0: mutation-error`. Logs are
the `ec325568d9147c06-*` files under scratchpad b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 376  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 109.05 min (this is the key's only attempt). The tier 2 "2 failures" are one stop counted twice by
`status` (the a19a mutation record, verdict `error`, and its chunk's run-end).

- Tier 1 (01:52-02:01Z, with the switch): lint 0 (0.08 min), typecheck 0 (1.57), unit 0 (6.40), build 0 (0.98),
  bundle 0 (0.01).
- Tier 0 (02:01-02:43Z, no switch): H-nolo 2.81, L-nolo 1.02, I-nolo 0.36, P1-nolo 0.39, Q 0.43, S7 0.49, stall 0.47,
  liveSince 0.52, H-lo 1.65, L-lo 1.07, I-lo 0.72, P1-lo 0.82, JK 2.98, M 0.42, N-lo 6.04, N-nolo 6.04, N-3840-nolo
  6.05, N-3840-lo 6.05 min; mutation sample 0.32 min (unit), m11 2.24. Every timing run exited 0. Budget record
  (02:42:59Z): projection 451 min of 720, verdict ok (spent 49.93).
- Tier 2 (02:43-03:42Z, with the switch): all 356 unit mutations red, every Expect matched (gf12a-e among them). The
  first e2e id, a19a, ended `error` and the driver stopped. The other 27 e2e ids were not run. No void: the failure
  matches none of the Q134 patterns.

### The stop: a19a (O58, the forced stand-in window without its fallback hold) red on arm K only

Run line (the mutation runner, /home/user/wt/Gate-mut at 13ec6ed, CHROMIUM_KEEP_GL_SWITCHES=1): `taskset -c 0,1 pnpm -s
exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm [JK]: "`. The clean-tree baseline
passed (2 passed, 6.0 min). With the mutation applied:

```
arm J forced: 30 stand-ins (30 replaced), rank order ok
arm J forced job costs (ms, p50/p95/n): standin 0.6/5.8/58, picture 24.2/34.6/44
arm J forced: stand-in path on 30 of 30 GOs, held content first 0 (none allowed)
  ✓  1 [chromium] › e2e/prerender-arms.ts:266:50 › B1 pictures, hub without LibreOffice › arm J: random-order GOs: none lost, never stale, live jobs first @nightly (3.3m)
arm K forced job costs (ms, p50/p95/n): fallback 4.8/10.7/19, standin 1.0/15.5/43, picture 26.5/37.6/32
arm K forced: stand-in path on 0 of 25 GOs, held content first 7
  ✘  2 [chromium] › e2e/prerender-arms.ts:266:50 › B1 pictures, hub without LibreOffice › arm K: revisits and jumps: none lost, a first visit never serves a revisit @nightly (2.8m)
a19a	error	734	red for another reason: no failed test matches /prerender\.spec\.ts > B1 pictures, hub without LibreOffice > arm J: random-order GOs: none lost, never stale, live jobs first/; failed: prerender.spec.ts > B1 pictures, hub without LibreOffice > arm K: ...
```

Diagnosis (nothing changed or fixed):

- The mutation took effect: arm K's forced window flipped the unheld fallback first on 18 GOs (`first flip fallback
  +8.9` to `+26.2 ms`), as the plan's row expects. Arm J ran in the same worker and the same compiled file, yet its
  forced window looks like the baseline: every GO took the stand-in path and the window's job costs list no fallback
  job at all (none completed), where a killing run lists `fallback .../30` and `stand-in path on 0 of 30`.
- So arm J does not always kill a19a. In epochs 11 and 12 the same mutation went red on both arms (`red, 2/2 failed,
  every Expect matched`, logs `80a820bfa7735329-...a19a...` and `58e272b4c93afe43-...a19a...`: arm J forced `0 stand-ins`,
  `fallback 3.3/10.5/30`, `stand-in path on 0 of 30`). The code between 33445bf and 13ec6ed changes only the operator's
  draft journal, its test and gf12a-e (`git diff --stat`), nothing on the picture path or the arms.
- Re-run after the stop (diagnosis, not a gate run; Gate-mut with a19a applied, arm J alone, same switch and pinning,
  `--repeat-each=3 --trace on`, under the heavy lock, 03:43-03:54Z): 2 of 3 red as expected (`stand-in path on 0 of 30
  GOs`, fallback n=30), 1 of 3 passed with the stop's shape (`standin 0.3/3.4/57, picture 27.3/37.7/44`, no fallback,
  `stand-in path on 30 of 30 GOs`). Mutation reverted afterwards (`git status` clean, no lock). Log
  diag-e13a1/J-mutant-x3.log.
- The surviving windows are all-or-nothing (30 of 30 GOs, none with a fallback), which points at a window-wide
  condition that keeps every live fallback from starting before the 200 ms picture hold ends (and the fallback is
  then cancelled unstarted), not at per-GO timing. In the asset worker a live fallback waits on its layer's chain and
  on the fonts gate (`gate: fonts$`, apps/output/src/asset.worker.ts `fallback:`); which of these held it was not
  established here (the arms' trace does not record when a queued fallback starts or is dropped). This is a
  hypothesis only.
- No product behaviour is wrong in the stop itself (arm J's surviving window lost no GO and showed its stand-in on every
  GO); what fails is the mutation's kill on arm J, i.e. the forced window does not reliably put arm J's fallback ahead
  of the give-up when the hold is removed.
- Evidence in scratchpad b1r/gate/diag-e13a1/: the gate run's log and JSON, arm K's trace and error context
  (K-mutant/), and the re-run's log and the two red repeats' traces (J-mutant-x3/; the passing repeat kept none). Under O66 the gate returns to the owner. `reopen`
  refuses this stop (not a docs-only lint stop).

Asks for the owner (O66: the gate returns to the owner):

1. (blocking for another epoch) a19a's arm J kill is not reliable: at 13ec6ed arm J survived the mutation in the gate
   (1 of 1) and in 1 of 3 re-runs, each time with no live fallback started in the whole forced window. Decide: find
   and fix why arm J's forced window sometimes starts no fallback (instrument, then make the window or the mutation
   force the race), failing-first; or change a19a's Expect to the arm that kills it reliably (K), with J's rate
   recorded; or another rule. Nothing is loosened here.
2. (not blocking) Tier 3 has still run only its first item (epoch 12); the e2e mutation ids after a19a were not run at
   this key.

## Epoch 12 (O62): attempt 1 at 58e272b4c93afe43 (head 33445bf): STOPPED at tier 3 on e2e-chromium (2 of 150 failed)

Worktree /home/user/wt/Gate fast-forwarded to 33445bf (origin/claude/gallant-cray-w126y8 after O61's driver change and
the Answers20 notes); a fresh code key, nothing in the ledger before. Machine `up 1:23`, load 1.5, no driver or test
process running. /home/user/wt/Gate-mut was clean at 210fea4 with no mutation lock (the driver moved it to 33445bf).
`pnpm install --offline`: already up to date. Driver started 17:01:16Z (`gate.mjs run`, preflights passed, plan
dd9f91c714fcf1b8; output scratchpad b1r/gate/driver-1703.out, pid file driver-1703.pid). It exited 2 at 21:31:32Z with
`GATE STOP tier 3 e2e-chromium #0: blocking-fail`. Logs are the `58e272b4c93afe43-*` files under scratchpad
b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status | runs | failures | voids |
| ----------------------------------------------------- | ------ | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass   | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass   | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | pass   | 425  | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | STOP   | 1    | 1        | 0     |

Machine time 269.02 min (this is the key's only attempt).

- Tier 1 (17:01-17:13Z, with the switch): lint 0 (0.10 min), typecheck 0 (2.25), unit 0 (8.13), build 0 (1.17),
  bundle 0 (0.01). The unit suite passed on its first try.
- Tier 0 (17:13-17:55Z, no switch): H-nolo 2.50, L-nolo 1.09, I-nolo 0.41, P1-nolo 0.45, Q 0.51, S7 0.60, stall 1.04,
  liveSince 0.71, H-lo 1.68, L-lo 1.12, I-lo 0.40, P1-lo 0.52, JK 3.21, M 0.48, N-lo 6.09, N-nolo 6.08, N-3840-nolo
  6.09, N-3840-lo 6.08 min; mutation sample 0.39 min (unit), m11 2.59. Every timing run exited 0. Budget record
  (17:55:33Z): projection 458 min of 720, verdict ok (spent 53.7).
- Tier 2 (17:55-21:01Z): all 379 mutations red with every Expect matched (351 unit, 28 e2e), no void. O61's selection
  ran five e2e Run lines without the switch (each printed by the driver: gf11c, gf11f, m17 and m18e's arm Q/Q2 lines,
  o33's `arm N 3840:`); every other Run line kept it. m18e, epoch 11's stop, passed its baseline and went red; the 8
  e2e ids no epoch had reached (m18f, m19, m20, m23-m26, o33) all went red.
- Tier 3 (21:01-21:31Z): the first item, `e2e-chromium` (the 1080 part of CI's two Chromium shards, run whole with the
  switch, retries 0, not pinned), ran 150 tests: 147 passed, 2 failed, 1 skipped (pages-demo-vm.spec.ts, which skips
  itself without the Pages VM build; tier 2's i1 runs that spec with its build). The driver stopped on the 2 failures.
  The other tier 3 items (e2e-chromium-3840, the prerender specs, phones, shell, fidelity, goldens) were not run. No
  void: neither failure matches a Q134 pattern.

### Stop 1: editor-format.spec.ts:216 'shrink to fit', a 'Restore unsaved drafts?' dialog after Save and reload

```
  ✘   40 [chromium] › e2e/editor-format.spec.ts:216:1 › shrink to fit: the overflow edge and the note, then Shrink text to fit (4.0m)
    Error: locator.click: Test timeout of 240000ms exceeded.
      - <div data-keys="off" class="backdrop">…</div> intercepts pointer events
        at openSlide (/home/user/wt/Gate/e2e/editorhelpers.ts:323:6)
        at /home/user/wt/Gate/e2e/editor-format.spec.ts:247:9
```

Diagnosis (trace and error context copied to scratchpad b1r/gate/diag-e12a1/; nothing changed):

- Every check up to the reload passed: the overflow edge and note, Shrink text to fit clearing them, the save, the
  stored presentation equal to the draft, and after the reload the editor holding the stored presentation exactly
  (editorhelpers.ts saveAndReload). The next click (line 247, `openSlide(page, 2)`) waited 235 s behind a modal. The
  trace's last DOM snapshot shows it: `Restore unsaved drafts?` / `Unsaved changes from an earlier session were found:
  • Presentation: <the test's deck>` with Discard all and Restore.
- Trace times (ms from the worker): text typed 551111-551535, Shrink text to fit checked 552180, Save clicked 552271,
  saved 552480, reload 552487, dialog in the snapshot at 553191.
- Mechanism (from the code, apps/operator/src/state/draftJournal.ts and draftRecovery.ts): the IndexedDB draft
  journal writes through a 400 ms debounce (`DEBOUNCE_MS`). The typed draft (no autofit) is committed about 400 ms
  after typing. Save then queues `journalRemove` for the key, which replaces the pending shrink-state put. The reload
  216 ms after Save comes before that debounce fires. `pagehide` calls `journalFlushNow()`, but its IndexedDB writes
  are async and the page can unload before they land. The reloaded editor then finds a journal entry (the typed draft
  without `autofit: 'shrink'`) that differs from the hub's copy (`checkStartupDraftRecovery`) and asks.
- Not new in B1: draftJournal.ts, draftRecovery.ts, editorStore.ts, e2e/editor-format.spec.ts and e2e/editorhelpers.ts
  are unchanged from main 4c712d2 (`git diff --stat 4c712d2 HEAD` empty for these files). Same test, same flags
  (CHROMIUM_KEEP_GL_SWITCHES=1, retries 0, `--repeat-each=10`, not pinned, under the heavy lock):
  - head 33445bf in /home/user/wt/Gate (21:33-21:51Z): 4 of 10 failed (repeats 1, 3, 7, 8);
  - main 4c712d2 in /home/user/wt/Answers12-main (21:51-22:05Z): 3 of 10 failed (repeats 2, 4, 9).
- Every one of those failures has the same dialog in its trace (`Restore unsaved drafts?` found in each trace.zip;
  copies in diag-e12a1/ef-head-x10/ and ef-main-x10/). So it is a race in main's draft journal (or in the test's
  save-then-reload timing), at about the same rate on both. No earlier epoch reached tier 3, and the earlier
  whole-suite runs in these notes did not list it.

### Stop 2: units-live.spec.ts:192, the GO 50 ms after the arm flipped 17.13 ms after its GO time (bound 17)

```
GO 50 ms after the arm: flip 17.1 ms after its GO time, late flips 0
  ✘  146 [chromium] › e2e/units-live.spec.ts:192:1 › a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades in (8.7s)
    Error: within the lead plus one frame
    Expected: <= 17
    Received:    17.1298828125
      > 272 |     expect(soon.flipLate, 'within the lead plus one frame').toBeLessThanOrEqual(17);
```

- The jump step of the same test passed (flip 7.0 ms, line art faded in 467 ms). The failing step flipped on its frame
  (`late flips 0`) and missed the 17 ms bound by 0.13 ms, 146th of 150 tests, 29 min into the suite.
- The plan already knows this test: O24/O29 (2 pinned CPUs: head 25/40, main 31/40 failed; listed as a pre-existing
  2-CPU limit, bound not loosened). Integrate recorded it green on 4 CPUs. This run was on 4 CPUs (not pinned) with
  the switch, inside the whole suite.
- Re-run alone (diagnosis, not a gate run; same flags, 4 CPUs, under the heavy lock, 22:05-22:10Z):
  `--repeat-each=10` passed 10/10 at head (GO-after-arm flips -5.1 to 15.1 ms) and 10/10 on main 4c712d2 (-6.0 to
  8.3 ms). Logs: diag-e12a1/ul-Gate-x10.log and ul-Answers12-main-x10.log. So the miss is rare and late in the suite.
  The flip ring and the trace (diag-e12a1/units-live-*/trace.zip) show no late flip. Its cause was not found here.
- Not fixed, not re-run as a gate run, nothing loosened. Under O62 the gate returns to the owner. The stop is sticky
  at 58e272b4c93afe43; `reopen` refuses it (not a docs-only lint stop). Gate-mut is clean at 33445bf with no mutation
  lock after the stop.

Asks for the owner (O62: the gate returns to the owner):

1. (blocking for another epoch) editor-format.spec.ts:216 fails at head 4/10 and on main 3/10 the same way: the
   draft journal's debounced IndexedDB write does not land before a reload 216 ms after Save, so a 'Restore unsaved
   drafts?' dialog blocks the page. It is pre-existing and not a B1 file. Decide: fix the race in B1 (for example
   Save flushes the journal removal before it reports saved, or the startup check drops an entry whose base the hub
   has already replaced), failing-first; or fix the test's save-then-reload; or list it as main's and handle it
   another way. Nothing is loosened here.
2. (blocking for another epoch) units-live.spec.ts:192 missed its 17 ms bound by 0.13 ms once, inside the whole suite
   on 4 CPUs with the switch. Alone it passed 10/10 at head and on main. O29 lists its 2-CPU rate as main's. Decide
   how the gate judges it on 4 CPUs under the switch (for example diagnose further first, or treat it as O29 does).
3. (not blocking) Tier 3's other items (the 3840 part without the switch, the prerender specs, phones, shell,
   fidelity, goldens) have not run in any epoch.

## Epoch 11 (O60): attempt 1 at 80a820bfa7735329 (head 210fea4): STOPPED at tier 2 on m18e (arm Q2 timeout, SwiftShader)

Worktree /home/user/wt/Gate rebased to 210fea4 (origin/claude/gallant-cray-w126y8 after GateFix10, O58-O60 and
Answers19); a fresh code key, nothing in the ledger before. Machine `up 3:20`, load 4.4 falling, no driver or test
process running. /home/user/wt/Gate-mut was clean at f3251b1 with no mutation lock (the driver moved it to 210fea4 and
rebuilt its dist). `pnpm install --offline`: already up to date. Driver started 02:50:10Z (`gate.mjs run`, preflights
passed; output scratchpad b1r/gate/driver-0251.out, pid file driver-0251.pid). It exited 2 at 06:07:52Z with
`GATE STOP tier 2 mut-e2e-m18e #0: mutation-error`. Logs are the `80a820bfa7735329-*` files under scratchpad
b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 401  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 197.02 min. The tier 2 "2 failures" are one stop counted twice (the m18e record and its chunk's run-end).

- Tier 1 (02:50-03:01Z, with the switch): lint 0 (0.08 min), typecheck 0 (1.75), unit 0 (7.48), build 0 (1.17),
  bundle 0 (0.01). The unit suite passed on its first try: no O18 re-run was needed (smartart.test.ts:431 and
  pptx-rasters-import H6 did not fail).
- Tier 0 (no switch): H-nolo 2.34, L-nolo 1.04, I-nolo 0.40, P1-nolo 0.44, Q 0.42, S7 0.57, stall 0.55, liveSince
  0.58, H-lo 1.70, L-lo 1.12, I-lo 0.41, P1-lo 0.47, JK 2.86 (now with O58's forced window), M 0.42, N-lo 6.07, N-nolo
  6.05, N-3840-nolo 6.08, N-3840-lo 6.06 min; mutation sample 0.41 min (unit), m11 2.68. Every timing run exited 0.
  Budget record (03:41:53Z): projection 445 min of 720, verdict ok (spent 51.16).
- Tier 2 (03:41-06:07Z, with the switch): all 347 unit mutations red (every Expect matched). e2e, all red with every
  Expect matched: a19a (O58's forced window without its hold, 883 s, `2/2 failed`), ef12 (160 s), ef16 (157 s), ef8
  (158 s), fx1 (96 s), fx2 (100 s), fx3 (1298 s, `3/3 failed`; its clean-tree baseline passed: arm L, arm J 30/30 ok
  in the plain, hooked and forced windows, arm K 25/25 ok in all three; epoch 10's stop did not recur), fx4 (241 s),
  hubops-record (110 s), i1 (1296 s), m11 (161 s), m14e (146 s), m16 (160 s), m17 (162 s), m18a (101 s), m18b (116 s),
  m18c (113 s). Then m18e's clean-tree baseline for its second Run line (`taskset -c 0,1 ... e2e/prerender.spec.ts
  --project=chromium --retries=0 -g "arm Q2:"`) failed and stopped the driver; its first Run line (S7c) had passed
  (11.0 s). The 8 e2e ids after it were not run (m18f, m19, m20, m23-m26, o33). No void: the failure matches none of
  the three Q134 patterns.

### The stop: arm Q2 ran past its 240 s test timeout under SwiftShader; every check of the arm had passed

This is the first gate run of arm Q2 with CHROMIUM_KEEP_GL_SWITCHES=1: m18e gained its Q2 Run line on 2026-12-05 (93896a7, before O39)
and no earlier epoch's tier 2 reached m18e (epoch 8 stopped at i1, epochs 9 and 10 earlier). Tier 0 runs arm Q2
without the switch.

The log (`80a820bfa7735329-t2-mut-e2e-m18e-00-try1.log`):

```
arm Q2 1920: flips after the edit [["other","sl|60831cae60a",30],["fallback","sl|60831cae60a",1691],["picture","pic|9e954848cf",1773]]
arm Q2 1920: pixel at 90 % {"r":210,"g":60,"b":40}, the new picture's [210,60,40]
arm Q2 3840: flips after the edit [["other","sl|60831cae60a",18],["fallback","sl|60831cae60a",1696],["picture","pic|9e954848cf",1834]]
arm Q2 3840: pixel at 90 % {"r":210,"g":60,"b":40}, the new picture's [210,60,40]
O11 arm Q2 1920: longest beat gap warm 73.5 ms (gen 0), bare 73.5 ms, fresh 81.9 ms (gen 0); gens 0; limit 160 ms at 1920x1080; no fault injected
O11 arm Q2 3840: longest beat gap warm 122.6 ms (gen 0), bare 122.6 ms, fresh 45.5 ms (gen 0); gens 0; limit 400 ms at 3840x2160; no fault injected
  ✘  1 [chromium] › e2e/prerender-arms.ts:263:46 › B1 pictures, hub without LibreOffice › arm Q2: an edited slide across a 1920 and a 3840 window on one hub shows its new picture on both, never the old (4.4m)
    Test timeout of 240000ms exceeded.
    Error: apiRequestContext.post: connect ECONNREFUSED 127.0.0.1:26600
       at endLive (/home/user/wt/Gate-mut/e2e/prerender-arms.ts:376:13)
       at /home/user/wt/Gate-mut/e2e/prerender-arms.ts:1249:11
m18e	error	320	mutation m18e: baseline is not green (already red on the clean tree) for: taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm Q2:" --reporter=list,json
```

Diagnosis (nothing changed in code; evidence in scratchpad b1r/gate/diag-e11a1/: the failed run's trace.zip,
error-context.md and hub log copied from Gate-mut, the unpacked traces, eight more runs and a per-process CPU/RSS
sample):

- Every assertion of the arm passed: neither window flipped the old picture, both ended on the new picture, nothing of
  a 3840 file, the pixel at 90 % was the new picture's colour in both windows, and both O11 beat-gap checks were in
  bound. The time ran out after them. The ECONNREFUSED is a consequence: the test timed out inside its `finally`, the
  hub fixture was torn down, and `endLive`'s POST found no hub. The hub log is clean (last line the seed of the edited
  picture; no error).
- Where the 240 s went (the failed run's Playwright trace, test.trace; ms from the worker's start): the arm's own work
  through its last `waitForTimeout` ends at 21.5 s; then `page.screenshot` of a 1x1 clip in the 1920 window took
  54.0 s (23.1 to 77.2 s) and in the 3840 window 82.6 s (77.4 to 160.0 s), each stalled after Playwright's "fonts
  loaded"; then `p2.close` 5 ms and `ctx2.close` (the 3840 window's context) 112.0 s (161.5 s, still pending at the
  240 s timeout).
- The mechanism is the one Answers16 measured for O48 and Answers12 for O41: under `--use-angle=swiftshader` every
  canvas draw of the output runs on SwiftShader in Chromium's GPU process, which on the two pinned CPUs works slower
  than the output presents (GateFix9's 250 ms idle floor still draws both windows, one at 3840x2160). A screenshot
  waits for the GPU process to produce a frame, and the context's close waits for its queue to drain. Sampled run
  (scratchpad diag-e11a1/sampled-ps.txt, every 15 s): the GPU process at 137-181 % CPU (both pinned CPUs) from 30 s to
  the end, RSS 0.5 GB rising to 1.76 GB after the 3840 window closed; both renderers 5-13 % and falling; the
  Playwright worker idle.
- Not this run's chance alone: at the same code key in /home/user/wt/Gate (`-g "arm Q2:"`, CHROMIUM_KEEP_GL_SWITCHES=1,
  taskset 0,1, under the heavy lock, 06:08-06:43Z) arm Q2 took 4.0, 3.8, 3.9, 2.8, 3.7 min and passed (5 runs), 3.7
  min and passed (the sampled run), and 4.2 min and timed out again in a run with `--trace on` (screenshots 54.3 and
  80.3 s, `ctx2.close` 102.8 s; every check passed again). So 2 of 8 runs at this key fail on the 240 s timeout, and
  the passing ones end 0-70 s short of it. Without the switch (same conditions, 2 runs) arm Q2 takes 15.9 and 14.1 s
  and passes.
- So the stop is the gate running arm Q2, a correctness arm, under SwiftShader, where its screenshots and the 3840
  context's close cost minutes in the GPU process's queue; the arm's picture checks pass. It is not a picture defect
  and not one of the Q134 voids. Whether main draws alike in Q2's two-window shape was not measured here (Answers16
  measured main's drain at 3840 at about the same order as head's `?picture=off` path). Not fixed, not re-run as a
  gate run, nothing loosened.
- Under O60 the gate returns to the owner. The stop is sticky at 80a820bfa7735329; `reopen` refuses it (not a
  docs-only lint stop).

Asks for the owner (O60: the gate returns to the owner):

1. (blocking for another epoch) m18e's arm Q2 Run line under the tier 2 switch: arm Q2's two windows (1920 and 3840) on
   SwiftShader sit at their 240 s test timeout (2 of 8 runs over it, the rest 0-70 s short), all of it in
   `page.screenshot` and the 3840 context's close waiting on the GPU process; without the switch the arm takes 15 s.
   Decide how the gate runs it: for example m18e's Q2 Run line without the switch (as O41 runs the timing tiers and the
   3840 arms), or arm Q2 changed so that its pixel check and teardown do not wait on SwiftShader's queue (failing-first,
   nothing loosened), or otherwise. The same question holds for any other arm with a 3840 window that a tier 1-3 item
   runs with the switch.
2. (not blocking) The 8 e2e mutations after m18e (m18f, m19, m20, m23-m26, o33) and tier 3 have still not run in any
   epoch with the switch; some of them may meet the same SwiftShader cost.

## Epoch 10 (O56, O57): attempt 1 at 072dae6f29998119 (head f3251b1): STOPPED at tier 2 on fx3 (arm J hook, one late GO)

Worktree /home/user/wt/Gate rebased to f3251b1 (origin/claude/gallant-cray-w126y8 after GateFix9, Answers18 and O57); a
fresh code key, nothing in the ledger before. Machine `up 1:22`, load 1.06, no driver or test process running.
/home/user/wt/Gate-mut was clean at c2054c7 with no mutation lock (the driver moved it to f3251b1 and rebuilt its
dist). `pnpm install --offline`: already up to date. Driver started 16:57:40Z (`gate.mjs run`, preflights passed,
plan d274d72fe5b0cce8; output scratchpad b1r/gate/driver-1700.out, pid file driver-1700.pid). It exited 2 at
19:07:06Z with `GATE STOP tier 2 mut-e2e-fx3 #0: mutation-error`. Logs are the `072dae6f29998119-*` files under
scratchpad b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 375  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 128.75 min. The tier 2 "2 failures" are one stop counted twice (the fx3 record and its chunk's run-end).

- Tier 1 (16:57-17:09Z, with the switch): lint 0 (0.09 min), typecheck 0 (2.24), unit 0 (8.36), build 0 (1.31),
  bundle 0 (0.01). The unit suite passed on its first try: no O18 re-run was needed, so O57's two load flakes
  (smartart.test.ts:431, pptx-rasters-import H6) did not fail here.
- Tier 0 (no switch): H-nolo 2.38, L-nolo 1.16, I-nolo 0.41, P1-nolo 0.47, Q 0.47, S7 0.77, stall 0.58, liveSince
  0.76, H-lo 1.72, L-lo 1.31, I-lo 0.61, P1-lo 0.53, JK 2.02, M 0.49, N-lo 6.09, N-nolo 6.09, N-3840-nolo 6.05,
  N-3840-lo 6.10 min; mutation sample 0.40 min (unit), m11 2.71. Every timing run exited 0. Budget record (17:51Z):
  projection 459 min of 720, verdict ok (spent 53.13).
- Tier 2 (17:51-19:07Z, with the switch): all 345 unit mutations red (every Expect matched). e2e: ef12 red (199 s),
  ef16 red (191 s; epoch 9's arm M reload stop did not recur), ef8 red (181 s), fx1 red (114 s), fx2 red (116 s).
  Then fx3's clean-tree baseline (`taskset -c 0,1 ... e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm
  [JKL]: "`, 458 s) failed and stopped the driver. The e2e ids after it were not run. No void: the failure matches
  none of the three Q134 patterns.

### The stop: arm J's hooked window, GO 7 (cue 7) flipped its picture at +209.8 ms with no stand-in shown

The log (`072dae6f29998119-t2-mut-e2e-fx3-00-try1.log`; arm L and arm K passed in the same run):

```
arm J: 30 GOs: 30 ok, 0 stand-in only, 0 superseded-unseen, 0 lost (0 late, 0 unseen, 0 stale), 0 excused by lag/timer
arm J hook: 30 GOs: 29 ok, 0 stand-in only, 0 superseded-unseen, 1 lost (1 late, 0 unseen, 0 stale), 0 excused by lag/timer
  arm J hook GO 4 cue 7: late (LOST), flip +209.8 ms (picture), successor +746.3 ms; hold 209.8 ms, lag 0.0, timer late 0.1: 209.6 vs 183.3 ms FAIL (hold 209.8 ms - 0.1 ms (timer) = 209.6 ms > 183.3 ms)
  ✘  2 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm J: random-order GOs: none lost, never stale, live jobs first @nightly (2.6m)
    Error: arm J: FAIL (fail)
      arm J: 0/30 lost
      arm J hook: 1/30 lost (1 late)
fx3	error	458	mutation fx3: baseline is not green (already red on the clean tree) for: taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm [JKL]: " --reporter=list,json
```

Diagnosis (nothing changed in code; evidence in scratchpad b1r/gate/diag-e10a1/: the failed run's trace.zip and
error-context.md copied from Gate-mut, the decoded link trace and flip ring of both windows, lat.py, and five more
runs):

- The hooked window delays every picture decode by 150 ms (JK_DECODE_MS, e2e/prerender-arms.ts:1729), so that the
  150 ms first-draw wait gives up and the stand-in is shown first. The link trace shows it held for every live picture
  of the window: send to jobstart 149.8-168.8 ms, each starting right after the giveup at +150-157 ms. In 29 of 30 GOs
  the giveup showed the stand-in (`shown standin`) and the picture replaced it ("29 stand-ins (29 replaced)").
- The late GO (trace go 7, the arm's GO 4 of the window, cue 7, at link mono 1796843009232): the render worker saw
  the GO at +5.9 ms (ring `seen`). The live stand-in job 27 for cue 7 ran at +12.3 ms and was answered `gone` at
  +12.4 ms with no `held`: the render worker refused it. So the giveup at +160.0 ms showed nothing (`giveup ...
  shown none`), the delayed picture decoded (+161.2 to +201.6 ms) and flipped at +211.1 ms (ring `flip` +219.1 ms).
  The fallback (job 25) was cancelled when the picture was held, as designed. Without the hook this GO would have
  been in bound (pictures start 1-10 ms after send in the plain window).
- Before it: cue 7 had been the armed cue after GO 5 (cue 6); its armed stand-in (job 20) and armed picture (job 21)
  were held, then GO 6 jumped to cue 13, so both were cancelled and dropped (`gone` at -552.5 and -363.6 ms). GO 7
  returned to cue 7 with nothing held.
- The refusal happened once in each window of this run, both at the same point of the seeded script (cues 6, 13, 7,
  6): in the plain window the live stand-in of the cue-6 GO after 13 and 7 was also `gone` without `held` at +24.9 ms,
  harmless there because its picture flipped in bound. In every other of the 58 live stand-ins of the run it was held
  2-62 ms after send.
- Why the render worker refused it is not in the evidence: the link's `gone` trace record has no `why`, and
  packages/renderer/src/cue-flip.ts offerStandIn (lines 234-248) refuses a stand-in for three reasons: its cue is
  neither a held (pending) cue nor the expected cue (an `expectFlip` for cue 7 not yet applied when the stand-in
  arrived), the layer's slot belongs to another held cue (O5: cue 13's stand-in, shown at GO 6's giveup, not yet
  released), or the host's offerStandIn returned false. Not settled here.
- Not this environment's starvation (epoch 9): the hub log is clean, every job cost is normal (picture p50 33.8 ms),
  beat gaps 58 ms (limit 160), no watchdog ping, no respawn, lag 0.0 ms, timer late 0.1 ms. One note: the second
  window's `newPage` took 40.4 s (trace call@1227), before the window started; it did not touch the GOs.
- Reproduced at the same code key in /home/user/wt/Gate (`-g 'arm J: '`, CHROMIUM_KEEP_GL_SWITCHES=1, taskset 0,1,
  under the heavy lock, 19:09-19:25Z): 5 runs, 5 passed, every window 30/30 ok, plain and hooked. So 1 of 6 arm J
  runs at this key fails this way. Passing runs keep no trace (`retain-on-failure`), so how often the refusal itself
  happens in a passing run is not known.
- What changed since epoch 7, where fx3's baseline was red-free at this step (arm J 0/30 and 0/30 hooked): GateFix8
  (hub), GateFix9 (the 250 ms idle floor of O54 in apps/output) and Answers18 (the flip-ring glue test and the L2
  conformance fixes of O55). Whether the idle floor changed this ordering is not shown.
- So the stop is a product ordering defect, not an environment void: a live stand-in that arrives for a cue the
  render worker has just been told about can be refused, and when the picture is slow (the hook) the cue then shows
  nothing until the picture lands past the 183.3 ms bound. Not fixed, not re-run as a gate run, nothing loosened.
- Under O56 the gate returns to the owner. The stop is sticky at 072dae6f29998119; `reopen` refuses it (not a
  docs-only lint stop).

Asks for the owner (O56: the gate returns to the owner):

1. (blocking for another epoch) Arm J's hooked window, a live stand-in refused by the render worker after a return to
   a cue whose held content was dropped: find which of offerStandIn's three refusals fired (carry `why` into the
   link's `gone` trace record, red first) and fix the cause failing-first, or decide otherwise.
2. (not blocking) The second arm window's `newPage` took 40 s in the failed run (as epoch 9's 40 s freeze, but before
   any GO).


## Epoch 9 (O53): attempt 1 at 8d6732db206879d1 (head c2054c7): STOPPED at tier 2 on ef16 (arm M baseline, reload)

Worktree /home/user/wt/Gate fast-forwarded to c2054c7 (origin/claude/gallant-cray-w126y8 after GateFix8, O52/O53 and
Answers17); a fresh code key, nothing in the ledger before. The machine had rebooted again (`up 45 min` at 09:38Z, load
1.4, only this session's processes). /home/user/wt/Gate-mut was clean with no mutation lock. Driver started 09:38:47Z
(`gate.mjs run`, preflights passed; output scratchpad b1r/gate/driver-0938.out). It exited 2 at 11:40:02Z with
`GATE STOP tier 2 mut-e2e-ef16 #0: mutation-error`. Logs are the `8d6732db206879d1-*` files under scratchpad
b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 354  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 120.54 min. The tier 2 "2 failures" are one stop counted twice (the ef16 record and its chunk's run-end).

- Tier 1 (09:38-09:52Z, with the switch): lint 0 (0.11 min), typecheck 0 (2.07), unit 0 (8.77), build 0 (1.30, dist
  82d528eee3ca73fb), bundle 0 (0.01). GateFix8 holds: review2 item 6 (epoch 8's stop) took 1096 ms in the whole suite.
  The unit run passed through the driver's O18 re-run alone: packages/pptx-scene/src/smartart.test.ts:431 "leaves
  SmartArt to LibreOffice past the drawings a deck may read (one drawing named from 40 slides)" took 5146 ms against
  its 5000 ms bound in the whole suite (`expected 5124.705174000001 to be less than 5000`; Test Files 1 failed | 630
  passed, Tests 1 failed | 8033 passed | 1 skipped) and 4162 ms alone. The same test in earlier gates' whole suites:
  3.0-4.7 s. A thin margin on this slower box, not a stop; listed for the owner below.
- Tier 0 (09:52-10:36Z, no switch): H-nolo 2.72, L-nolo 1.11, I-nolo 0.43, P1-nolo 0.49, Q 0.53, S7 0.96, stall 0.62,
  liveSince 0.59, H-lo 1.77, L-lo 1.51, I-lo 0.43, P1-lo 0.73, JK 2.76, M 0.83, N-lo 6.13, N-nolo 6.08, N-3840-nolo
  6.17, N-3840-lo 6.63 min; mutation sample 0.45 min (unit), m11 3.31. Every timing run exited 0. Budget record:
  projection 491 min of 720, verdict ok (spent 56.51).
- Tier 2 (10:36-11:40Z, with the switch): all 333 unit mutations red (every Expect matched), hw1-hw4 (O52) among them.
  e2e: ef12 red (277 s, `4/118 failed, every Expect matched; 1/1 failed, every Expect matched`). Then ef16's
  clean-tree baseline (arm M, `taskset -c 0,1 ... e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:"`)
  failed and stopped the driver. The 23 e2e ids after it were not run. No void: the failure matches none of the three
  Q134 patterns.

### The stop: arm M's reload step; the output page's main thread did not answer for about 40 s after the reload

The log (`8d6732db206879d1-t2-mut-e2e-ef16-00-try1.log`):

```
heldCue: no cue for the held key ''
arm M reload: state {"held":[{"live":"","armed":"","queued":""},{"live":"pic|d0a2cbbd8833...|1920","armed":"sl|...|5|ps5|","queued":"sl|...|6|ps6|"},...],"inflight":[],"errors":{}}
  ✘  1 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm M: after a render or asset worker restart and a reload the live cue is shown again and the next GO is in bound @nightly (1.0m)
    Error: reload: the live cue again
    Expected: 5
    Received: null
    Call Log:
    - Timeout 20000ms exceeded while waiting on the predicate
      > 2024 |                   .toBe(cue);
ef16	error	119	mutation ef16: baseline is not green (already red on the clean tree) for: taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:" --reporter=list,json
```

Diagnosis (nothing changed in code; evidence in scratchpad b1r/gate/diag-e9a1/: the failed run's trace.zip,
error-context.md and hub log, copied from Gate-mut, and five more runs with a `top` sampler):

- The render and asset restarts passed; the failure is the third step, the page reload. The Playwright trace of the
  failed run (monotonic ms): reload 28972-29196; `state().mode` is `live` at 29857; the first `heldCue` read at 29896
  returns `''` (8 ms). The second read starts at 30023 and returns only at 70488 (40464 ms), and its value is
  `sl|...|5|ps5|`, cue 5: the right cue. The test's failure-path `__ordo.trace()` started at 49897 returned at 70549
  (20652 ms). The "before" DOM snapshot of that trace() call, taken in the page, is stamped 70507, so the page did not
  run script from about 30.03 s to 70.5 s (11:39:17.5Z-11:39:58.0Z). After that it answered at once (`state()` 13 ms).
- The flip ring says the product had done its part: after the reload, the link's records show the GO of cue 5 at
  +15 ms, the fallback flip at +100 ms and the picture of cue 5 flipped at +207 ms (records `flip picture 5
  pic|d0a2cbbd88` at 1796816356625, the reload at 1796816356418), then nothing more until the test ended. No record of
  an older cue flipped after the reload. The `held` view on the main thread reached cue 5 only after the freeze: the
  worker's messages sat in the main thread's queue. So the test's question, "the live cue again", was true on the
  screen inside the 20 s window, but the page's main thread could not answer it.
- The hub log is clean (requests 2-9 ms, no error). No network request from the page during the freeze.
- Reproduced at the same code key in /home/user/wt/Gate (same command, CHROMIUM_KEEP_GL_SWITCHES=1, taskset 0,1, under
  the heavy lock, 11:41-11:48Z): 5 runs, 4 passed (1.0-1.2 min), run 2 failed identically (`Expected: 5, Received:
  null`; two `''` reads, then the third read never answered; `trace()` took 17749 ms; page unresponsive about 29.4 to
  66.9 s). So 2 of 6 arm M runs at this key fail this way.
- The `top` sampler (every 2 s) of the five runs: in every run, passing or not, one Chromium process at nice -8 (the
  GPU process; SwiftShader under the switch) uses 160-210% CPU, both of the two pinned CPUs, for the whole test.
  During run 2's freeze (11:43:29-11:44:07Z) that process ran at 170-210% while the page's renderer (nice 0) got about
  10% (4.54 s to 5.41 s of CPU time over 28 s). The renderer was not busy computing; it was starved by, or waiting
  on, the GPU process that held both pinned CPUs at a higher priority.
- What changed since epoch 7, where ef16's baseline was red-free (168 s) at this step: product code only in the hub
  (GateFix8: pool.ts, golive-worker.ts, worker-heap.ts) and importers; nothing in apps/output, e2e/ or the arm. The
  box itself is slower since its reboots (epoch 8's note; here typecheck 2.07 min and unit 8.77 min against 1.68 and
  6.99 in epoch 7; the smartart bound above). Arm M's earlier stops (epochs 3 and 5, "never flipped") were a different
  failure, closed by O46; this is the first stop on the reload step.
- So the stop is the output page's main thread starved for about 40 s right after a reload, with SwiftShader's GPU
  process holding both CPUs that ef16's Run line pins (taskset 0,1, the switch on per O39/O41). It is not a wrong
  flip and not a product state error: the right cue was live. Whether it is only this environment (SwiftShader on 2
  pinned CPUs of a slower host) or also a product cost (what keeps SwiftShader at about 2 CPUs with no GO in flight)
  is not settled here; main 4c712d2 has no arm M to compare. Not fixed, not re-run as a gate run, nothing loosened.
- Under O53 the gate returns to the owner. The stop is sticky at 8d6732db206879d1; `reopen` refuses it (not a
  docs-only lint stop).

Asks for the owner (O53: the gate returns to the owner):

1. (blocking for another epoch) Arm M's reload step on 2 pinned CPUs with SwiftShader: trace where SwiftShader's
   GPU process spends about 2 CPUs while no GO is in flight and fix it in the product if it is ours, or decide how
   ef16's baseline runs (for example on 4 CPUs, as O37 did for fx4). Nothing is loosened until decided.
2. (not blocking) smartart.test.ts:431's 5 s bound had 4.2-5.1 s on this box (passed through O18 alone).


## Epoch 8 (O51): attempt 1 at 89f254503ec9a588 (head 99d9b6f): STOPPED at tier 1 on unit (review2 item 6, 20 s bound)

Worktree /home/user/wt/Gate rebased to 99d9b6f (origin/claude/gallant-cray-w126y8 after GateFix7 and O51); a fresh
code key, nothing in the ledger before. The machine had rebooted at about 06:39Z (`up 1 min` at 06:40Z, load 0.14,
only this session's processes). Before the start: /home/user/wt/Gate-mut still held epoch 7's i1 lock
(`{"id":"i1","pid":16077}`, pid gone, tree clean); `pnpm mutate i1 --revert` there with ORDO_VM_NODE set (the
reverse apply failed, as the tree was already reverted, and the lock was removed; tree clean). No other change.
Driver started 06:40:54Z (`gate.mjs run`, O44 and GateFix7 preflights passed, plan d274d72fe5b0cce8; output scratchpad
b1r/gate/driver-0641.out). It exited 2 at 06:51:30Z with `GATE STOP tier 1 unit #0: fail`. Logs are the
`89f254503ec9a588-*` files under scratchpad b1r/gate/logs/. The stop is sticky at this code key.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | not run | 0    | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | STOP    | 3    | 1        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | not run | 0    | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 10.59 min. Tier 1 (with the switch): lint 0 (0.06 min), typecheck 0 (2.23), unit 1 (8.30, the O18
re-run alone included). Build and bundle were not reached.

### The stop: apps/hub/test/review2.test.ts item 6 took 21.8 s against its 20 s bound, and 20.1 s alone

Whole suite (`Test Files 1 failed | 628 passed (629)`, `Tests 1 failed | 8024 passed | 1 skipped (8026)`, load1 10.08
at its start, just after typecheck):

```
   × item 6: a runaway parse fails inside its worker > fails the task with a clear message within seconds and replaces the worker 21772ms
     → expected 21759 to be less than 20000
 ❯ apps/hub/test/review2.test.ts:455:18
    455|       expect(ms).toBeLessThan(budgetMs(20_000));
```

The driver's O18 re-run of that test alone (06:51:06Z) failed too, so the stop is not a load void:

```
   × item 6: a runaway parse fails inside its worker > fails the task with a clear message within seconds and replaces the worker 20127ms
     → expected 20118 to be less than 20000
```

Diagnosis (nothing changed; flip ring and traces do not apply, no browser ran):

- The test runs fixtures/oom.worker.mjs in a CpuPool worker with `resourceLimits` 512 MB old space
  (apps/hub/src/pool.ts:86) and measures, by the wall clock, how long V8 takes to fill the heap and the pool to report
  the out-of-memory error. The bound is `budgetMs(20_000)`: 20 s here (TIME_SCALE 1; no CI or ORDO_TEST_TIME_SCALE in
  the gate). The work is GC-bound, single-threaded, and scales with the machine's speed.
- No product or test code changed since epoch 7: `git diff --stat 22dc98c 99d9b6f` outside docs/design/29-b1/ is
  tools/mutate.mjs and tools/mutate.runner.test.ts only (GateFix7).
- The same test in every earlier gate's tier 1 (the unit JSON reports): 16.6 s (54f353d8, epoch 1), 13.8 (d44fb582),
  13.5 (d7e75f5b), 13.8 (7bd33692), 13.5 (09c63ec3), 15.5 s (9d9b012a, epoch 7, 03:14Z). Now 21.8.
- Three more runs alone, idle, under the heavy lock (06:52-06:53Z, `vitest run apps/hub/test/review2.test.ts -t
  "runaway parse"`): 21.0, 21.1, 20.4 s, all over 20 s. It fails every time on this machine as it is now, not now
  and then.
- The whole box is slower since the reboot, not only this test. Tier 1 across all gates: typecheck 1.49-1.99 min
  before, 2.23 now (the slowest yet); unit 6.11-7.59 min before, 8.30 now. This test went from 15.5 s to about 21 s
  (+35%), typecheck from 1.68 to 2.23 min (+33%) since epoch 7 at the same product code. The CPU reports `Intel(R)
  Xeon(R) Processor @ 2.10GHz`, 4 CPUs, 16 GB, no swap; earlier notes do not record the model, so whether the VM
  landed on another host cannot be shown. The evidence is the matching slowdown of unrelated CPU-bound work.
- So the stop is this machine's speed against a fixed wall-clock bound, in a test whose margin was 3.4-6.5 s
  before (17-33% of the bound). It is not a product regression. The test already says how to run it on a slower
  machine (`ORDO_TEST_TIME_SCALE`, timing.test-util.ts), but the gate's plan does not set it, and setting it would
  loosen a bound. Not done here. CPU steal since the boot is about 1% (`/proc/stat`, 06:54Z), so it is the host's
  speed, not other guests' load.
- Evidence: scratchpad b1r/gate/logs/89f254503ec9a588-t1-unit-00-try1.log and .json (the whole suite),
  `...-try1-o18-0.log` (the re-run alone), and b1r/gate/diag-e8a1/isolated.txt (the three idle runs).
- Under O51 the gate returns to the owner. The stop is sticky at 89f254503ec9a588. `reopen` refuses it (it is not a
  docs-only lint stop), so another epoch needs a code change (a new key) or a named decision.

## Epoch 7 (O49): attempt 1 at 9d9b012ae298c1ca (head 22dc98c): STOPPED at tier 2 on i1 (NOT RESTORED, exit 3)

Worktree /home/user/wt/Gate at 22dc98c (origin/claude/gallant-cray-w126y8 after Answers16 and the mutation worktree's
dist fix); a fresh code key. The driver started 03:05:43Z (O44 preflight passed) and ran tiers 1 and 0 and the first
unit chunk; the machine rebooted at about 03:58Z with mut-unit-01 running (ab42 applied in /home/user/wt/Gate-mut with
its lock). Before the resume: `pnpm mutate ab42 --revert` in Gate-mut (tree clean, lock gone), no other change.
Resumed 04:01:05Z (`gate.mjs run`, output scratchpad b1r/gate/driver-0405.out; load 0.91, only this session's
processes). On resume the ledger gave `interrupted` for mut-unit-01 (2.34 min, `killed: [[8787, false]]`: its recorded
group was gone after the reboot, nothing killed) and the driver ran it again (try 2). It exited 2 at 05:32:21Z with
`GATE STOP tier 2 mut-e2e-i1 #0: mutation-error`. Logs are the `9d9b012ae298c1ca-*` files under scratchpad
b1r/gate/logs/.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 364  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 143.65 min (the interrupted try included). The tier 2 "2 failures" are one stop counted twice (the i1
record and its chunk's run-end).

- Tier 1 (03:05-03:15Z, with the switch): lint 0 (0.05 min), typecheck 0 (1.68), unit 0 (6.99), build 0 (0.99, dist
  498ae3b318afc7fb), bundle 0 (0.01).
- Tier 0 (03:15-03:56Z, no switch): H-nolo 2.67, L-nolo 1.07, I-nolo 0.40, P1-nolo 0.43, Q 0.45, S7 0.55, stall 0.50,
  liveSince 0.90, H-lo 1.69, L-lo 1.27, I-lo 0.40, P1-lo 0.45, JK 1.97, M 0.47, N-lo 6.03, N-nolo 6.07, N-3840-nolo
  6.03, N-3840-lo 6.39 min; mutation sample 0.27 min (6 unit ids), m11 1.85. Budget record: projection 419 min of
  720, verdict ok (spent 49.58). Every timing run exited 0 (L-nolo too, unlike epochs 5 and 6).
- Tier 2 (03:55-05:32Z, with the switch): all 329 unit mutations red (every Expect matched). e2e: ef12 (173 s), ef16
  (arm M, 168 s), ef8, fx1, fx2, fx3 (1270 s; its Run now selects only the 1080 arms, `-g "arm [JKL]: "`, and the
  baseline finished inside the limit: `red, 3/3 failed, every Expect matched`), fx4 and hubops-record red. Then i1
  stopped the driver. The 16 e2e ids after it were not run (m11, m14e, m16, m17, m18a-c, m18e, m18f, m19, m20,
  m23-m26, o33). No void: the failure matches none of the three Q134 patterns.

### The stop: i1's Build line cannot build the Pages VM in the gate's environment (ORDO_VM_NODE not set)

tools/mutations/i1.patch: `Build: sh -c "pnpm -s build && pnpm -s build:pages"`, Run `pnpm -s exec playwright test
e2e/pages-demo-vm.spec.ts --project=chromium --retries=0`; its header says it needs ORDO_VM_NODE (and in this
container ORDO_VM_EXTRA_CA, ORDO_VM_CACHE). The gate plan's environment is only `CHROMIUM_KEEP_GL_SWITCHES=1`
(gate-plan.json `env`), and the driver's shell had no ORDO_VM_* variable. The log
(`9d9b012ae298c1ca-t2-mut-e2e-i1-00-try1.log`) in order:

```
Running 1 test using 1 worker
  -  1 [chromium] › e2e/pages-demo-vm.spec.ts:146:1 › the Pages demo runs the real hub in the browser: resume, relay, save, live outputs, boot, reset
  1 skipped
...
demo seed: 5 presentations, 1 playlist(s), 3 media, 5 file(s)
The VM hub needs Node 24: run with Node 24, set ORDO_VM_NODE to a Node 24 binary, or ORDO_VM=off.
...
demo seed: 5 presentations, 1 playlist(s), 3 media, 5 file(s)
The VM hub needs Node 24: run with Node 24, set ORDO_VM_NODE to a Node 24 binary, or ORDO_VM=off.
i1	NOT RESTORED	154	mutation i1: NOT restored (reverted=true rebuilt=false); lock kept
 ELIFECYCLE  Command failed with exit code 3.
```

Diagnosis (from the log, the runner's code and the worktree; nothing was re-run or changed in this step; flip ring and
traces do not apply, no picture arm ran):

- The clean-tree baseline was accepted although its only test was skipped: Gate-mut has no site/vm/ (never built
  there), so e2e/pages-demo-vm.spec.ts:44 skips (`site/vm is not built`). i1 has no `Baseline: expected` header, so
  tools/mutate.mjs `baselineWhy` (line 155) judges it plain: exit 0, no failed test, `total` 1 (the skip counts), so
  green. A baseline that ran none of its Expect tests passes as green there.
- With the mutation applied, the Build line's `pnpm -s build` passed and `pnpm -s build:pages` exited non-zero at the
  VM step (the Node 24 message above; `node` is v22.23.5, /opt/node24/bin/node v24.22.3 exists but nothing points
  ORDO_VM_NODE at it). The runner then reverted (`reverted=true`, the tree is clean) and ran the Build line again on
  the clean tree, which failed the same way (`rebuilt=false`), so it kept the lock and exited 3; the exit-3 detail
  replaces the earlier "Build failed with the mutation applied".
- Not a product failure: no test of i1 ran in either state. i1 had never been reached in a gate before (epochs 3 and 5
  stopped at ef16, epoch 6 at fx3). CI's ci.yml and pages.yml set ORDO_VM_NODE to a Node 24 binary for this build.
- What a fix would need (not made here): the gate to give i1 ORDO_VM_NODE=/opt/node24/bin/node, ORDO_VM_EXTRA_CA and
  ORDO_VM_CACHE as D.md's runs did (a plan env or a per-mutation env), and, separately, the plain baseline judgement
  not to count a run whose tests were all skipped as green (or i1 to carry `Baseline: expected`). Both are inside the
  code key (tools/), so the next epoch gets a new key. Asked; not decided here.
- State left: /home/user/wt/Gate-mut at 22dc98c's code, `git status` clean, with i1's lock
  (`tools/mutations/.applied`, `{"id":"i1","pid":16077,...}`, pid exited) and dist rebuilt by the clean-tree
  `pnpm -s build` (site/ without vm/). `pnpm mutate i1 --revert` there needs the same VM environment to pass its
  Build; not run here.

## Epoch 6 (O47): attempt 1 at 09c63ec33cd9513f (head fda302b): STOPPED at tier 2 on fx3's baseline (30-minute limit)

Worktree /home/user/wt/Gate rebased to fda302b (origin/claude/gallant-cray-w126y8 after Answers15, the O46 fix); a
fresh code key with nothing in the ledger before. The machine was idle at the start (load 0.59, only this session's
processes in `ps`). Driver started 17:15:20Z (`gate.mjs run`, output scratchpad b1r/gate/driver-1716.out); the O44
preflight passed. It exited 2 at 19:28:56Z with `GATE STOP tier 2 mut-e2e-fx3 #0: mutation-error`. Logs are the
`09c63ec33cd9513f-*` files under scratchpad b1r/gate/logs/.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 357  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 133.47 min. The tier 2 "2 failures" are one stop counted twice (the fx3 record, verdict `error`, and its
chunk's run-end).

- Tier 1 (17:15-17:24Z, with the switch): lint 0 (0.07 min), typecheck 0 (1.52), unit 0 (6.22), build 0 (0.97),
  bundle 0 (0.00).
- Tier 0 (17:24-18:04Z, no switch): H-nolo 2.46, L-nolo 1.04, I-nolo 0.69, P1-nolo 0.39, Q 1.05, S7 0.48, stall 0.50,
  liveSince 0.51, H-lo 1.66, L-lo 1.08, I-lo 0.40, P1-lo 0.60, JK 1.94, M 0.46, N-lo 6.05, N-nolo 6.05, N-3840-nolo
  6.04, N-3840-lo 6.36 min; mutation sample 0.30 min (6 unit ids), m11 2.03. Budget record: projection 419 min of
  720, verdict ok (spent 48.87). Every timing run exited 0 except L-nolo (exit 1, below).
- Tier 2 (18:04-19:29Z, with the switch): all 328 unit mutations red (every Expect matched); e2e ef12, ef16, ef8, fx1,
  fx2 red. ef16 is arm M, whose clean-tree baseline stopped epochs 3 and 5: its baseline passed this time and the
  mutation was red (`red, 4/118 failed, every Expect matched; red, 1/1 failed, every Expect matched`, 157 s). Then
  fx3's clean-tree baseline hit the runner's limit and the driver stopped. The 19 e2e ids after fx3 were not run. No
  void: the failure matches none of the three Q134 patterns.

### The stop: fx3's clean-tree baseline (arms J, K, L at 1080 and 3840) ran past `pnpm mutate`'s 1800 s limit

Command (baseline, clean tree in /home/user/wt/Gate-mut at fda302b's code): `taskset -c 0,1 pnpm -s exec playwright
test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm J|arm K|arm L"` with `CHROMIUM_KEEP_GL_SWITCHES=1`.
tools/mutations/fx3.patch has no `Timeout:` header, so tools/mutate.mjs uses its e2e default of 1800 s. Output:

```
  ✓  1 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm L: rapid GOs: none lost, the residue against ?picture=off bounded @nightly (2.9m)
  ✓  2 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm L 3840: rapid GOs: none lost, the residue against ?picture=off bounded @nightly (10.4m)
  ✓  3 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm J: random-order GOs: none lost, never stale, live jobs first @nightly (4.4m)
arm J 3840: REPORT-ONLY (O32 (Q159): 3840 timing, report-only on every CPU count and hub; the gap against main is a known regression): pass
id	verdict	seconds	detail
fx3	error	1800	mutation fx3: baseline is not green (already red on the clean tree) for: taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm J|arm K|arm L" --reporter=list,json
```

Arm J 3840's error-context (the kill): `Error: Channel closed`. Diagnosis (from the logs, the hub log and the ledger;
nothing was re-run or changed in this step):

- No assertion failed. Every window that finished judged pass: arm L 0/13 lost in all four windows (hooked window
  holds 0 of 13 over 183.3 ms), arm L 3840 pass (report-only), arm J 0/30 and 0/30 hooked, arm J 3840 0/30 and 0/30
  hooked (its verdict line printed). The runner's timer killed the run 1800 s after its start (18:58:56Z to
  19:28:56Z) while arm J 3840 was still finishing; arm K and K 3840 never started. The runner reports a timeout of the
  baseline the same way as a red baseline (`baseline is not green`).
- Cause: the `-g "arm J|arm K|arm L"` filter also selects the 3840 variants (added in Answers7, after fx3 was written;
  its Expect lines name only the 1080 tests), and tier 2 now runs under SwiftShader (O39, O41). Without the switch
  this baseline took about 6.5 min (code key d44fb582c02ed52d, epoch 2: L 60 s, L 3840 1.1 min, J 1.1, J 3840 1.1, K
  43 s, K 3840 48 s). With it: L 2.9 min (3x), L 3840 10.4 min (9.5x), J 4.4 min (4x), J 3840 more than 12 min. The
  same switch slowed tier 0's JK from 2.13 to 9.64 min in epoch 3 attempt 1 (before O46), so the slowdown predates
  O46. fx3 had never run under the switch in a gate before (epochs 3 and 5 stopped at ef16, the id before it).
- Where the 3840 time goes (hub log, scratchpad b1r/gate/diag-e6a1/hub-26600.log, no-LibreOffice hub on 26600): each
  3840 window's GOs take about 30-35 s, and between windows the hub sees nothing for 94-117 s (arm L 3840) while the
  page closes and the next 3840 output loads and prepares. Arm J 3840: plain window 19:16:43-19:17:18Z, then 463 s
  with no hub request, hooked window 19:25:01-19:25:32Z, verdict printed, then 204 s more without the test ending
  before the kill. That 463 s gap and the 204 s tail are 4-5x arm L 3840's between-window gaps; the time is outside
  the hub (no request, no error) and on the page side (close or load of a 3840 output under SwiftShader). Its cause is
  not established: there is no trace (retries 0), and no earlier gate ran a 3840 arm with the switch, so whether O46's
  cross-origin isolation (Document-Isolation-Policy) changes it cannot be told from this run.
- Flip ring: no arm failed, so no ring was printed; the ring lines of the finished windows show nothing late.
- Evidence kept in scratchpad b1r/gate/diag-e6a1/ (hub-26600.log, error-context.md of arm J 3840, mutations.json).
  The runner left the baseline's webServer hub (process group 3695: sh, hub main, library and live children, cwd
  /home/user/wt/Gate-mut, started by this driver's fx3 run, orphaned when the runner killed playwright) holding port
  26600; it was ended with `kill -TERM -3695` at 19:29:43Z, nothing else killed. Gate-mut is clean at fda302b (no
  mutation applied, `git status` empty).
- O47: "If it stops again, the gate returns to the owner." The gate returns to the owner. The ways on (not taken here):
  a `Timeout:` header on fx3 (with the switch the six tests likely need more than 40 min, by the times above), an fx3 filter that runs only the
  1080 arms its Expect lines name, or tier 2's e2e mutations without the switch for timing arms; and whether the
  3840 page-side gap is examined first.

### Tier 0 timing note: arm L on the hub without LibreOffice exited 1 (as in epoch 5)

Not a tier 1-3 verdict (tier 0 records time only; arm L is tier 4). Log `09c63ec33cd9513f-t0-L-nolo-00-try1.log`:
windows 0-2 with pictures lost 0 of 13 each; the hooked window lost 1 of 13 (`GO 7 cue 3: unseen (LOST), never drawn,
successor +179.1 ms`), every stand-in hold in bound (0 of 7 over 183.3 ms on 4 CPUs), so `arm L: FAIL (fail)`. The same
hooked-window margin epochs 2 and 5 reported (GOs at about 180 ms spacing against the 183.3 ms bound). Tier 4 runs
arm L-nolo 15 times and would judge it.

## Epoch 5 (O45): attempt 2 at 7bd3369204ca04c0 (reopened under O44): STOPPED at tier 2 on ef16's baseline (arm M)

Worktree /home/user/wt/Gate rebased to ab21214 (origin/claude/gallant-cray-w126y8 after Answers14; code key still
7bd3369204ca04c0, the key Answers14 reopened at 10:06:24Z with `reopen O44`, cause docs-lint-stop). The machine was
idle (only this session's processes in `ps`; load 3.67 falling, the driver waits for quiet before timing runs).
Driver started 10:07:27Z (`gate.mjs run`, output scratchpad b1r/gate/driver-1008.out); the O44 preflight
(`biome check docs/design/29-b1/`) passed and the driver went on. It exited 2 at 11:41:33Z with `GATE STOP tier 2
mut-e2e-ef16 #0: mutation-error`. Logs are the `7bd3369204ca04c0-a2-*` files under scratchpad b1r/gate/logs/.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 340  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time this attempt 93.97 min (all attempts at this key 94.02). The tier 2 "2 failures" are one stop counted
twice by `status`: the ef16 mutation record (verdict `error`) and its chunk's run-end.

- Tier 1 (10:07-10:16Z, with the switch): lint 0 (0.04 min), typecheck 0 (1.49), unit 0 (6.11), build 0 (0.96, dist
  2de7612620ab3882), bundle 0 (0.01).
- Tier 0 (10:16-10:55Z, no switch): H-nolo 2.45, L-nolo 1.03, I-nolo 0.34, P1-nolo 0.35, Q 0.39, S7 0.47, stall
  0.46, liveSince 0.49, H-lo 1.81, L-lo 1.06, I-lo 0.54, P1-lo 0.46, JK 1.91, M 0.41, N-lo 6.03, N-nolo 6.02,
  N-3840-nolo 6.05, N-3840-lo 6.55 min; mutation sample 0.04 min per unit id (6 ids, 0.25), m11 1.99. Budget record:
  projection 414 min of 720, verdict ok (spent 47.67). Every timing run exited 0 except L-nolo (exit 1); tier 0 only
  times, so this is not a gate verdict, but it is what tier 4 would judge (below).
- Tier 2 (10:55-11:41Z, with the switch): all 320 unit mutations red (every Expect matched), e2e ef12 red (`4/117
  failed, every Expect matched; 1/1 failed`); then ef16's clean-tree baseline failed (the runner's exit 2,
  `baseline is not green (already red on the clean tree)`), and the driver stopped. The 23 e2e ids after ef16 were
  not run. No void: the failure matches none of the three Q134 patterns. load1 at ef16's start 4.57 (ef12's
  browser run had just ended; ef12 started at 0.74); the baseline runs at taskset 0,1 (`nproc 2` in its log).

### The stop: arm M (hub without LibreOffice), reload step, cue 5's picture drawn 7.2 ms after GO 6

Command (baseline, clean tree in /home/user/wt/Gate-mut at ab21214's code): `taskset -c 0,1 pnpm -s exec playwright
test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:"` with `CHROMIUM_KEEP_GL_SWITCHES=1`. Red output:

```
  ✘  1 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm M: after a render or asset worker restart and a reload the live cue is shown again and the next GO is in bound @nightly (44.7s)
    Error: reload: a flip of another cue after the GO
    - Array []
    + Array [
    +   5,
    + ]
    > 2089 |               expect(others, `${what}: a flip of another cue after the GO`).toEqual([]);
```

The same step and shape as epoch 3 attempt 2's stop. This time the arm printed its ring (GateFix3). Times are ms
from the link's GO 6 record (`R` the screen's flip ring, `L` the link trace); the records that decide it:

```
L held   picture 5  pic|d0a2cbbd88  -8.9     (cue 5's picture job ended -8.9)
L flip   picture 5  go 1            -8.8     (the link commits cue 5's picture: BEFORE GO 6)
R go     picture 5  flipSeq 2       -8.8
L go     6          go 2             0.0     (GO 6 received by the link)
L pcancel standin 5                  0.1
R flip   picture 5  flipSeq 2  drawn +7.2    (the render worker draws the committed cue-5 picture)
R go     other   6  flipSeq 3       +7.9     (the screen ring's GO 6)
R go     picture 6  flipSeq 4      +20.8
L flip   picture 6  go 2           +22.2
R flip   picture 6  flipSeq 4  drawn +29.2   (cue 6's first drawn flip)
```

Diagnosis (from the ring only; nothing was re-run or changed in this step):

- The cue-5 flip was committed by the link 8.8 ms before GO 6 arrived and drawn by the render worker 7.2 ms after;
  the render side had not yet seen GO 6 (its go at +7.9). It is not an upgrade sent after the GO (the link sent no
  cue-5 flip after 0; its only post-GO cue-5 record is the stand-in cancel at +0.1) and not an older cue drawn after
  a newer one (cue 6's first drawn flip is at +29.2, after cue 5's at +7.2), so Q131's order holds.
- This is the residual in-frame window O42 describes and keeps (a frame the render worker had already started when
  the GO arrived draws the replaced cue's upgrade, up to about 7 ms after the link's receipt of the GO). Here it is
  7.2 ms. The arm's assertion (`others` must be empty) counts any flip of another cue after the GO's record, so the
  window O42 kept still fails arm M whenever a GO lands inside it.
- O42: "If arm M stops the last gate epoch on this window, the gate returns to the owner." O45: "If epoch 5 does not
  pass, the gate returns to the owner." Both apply; the gate returns to the owner.
- Evidence kept in scratchpad b1r/gate/diag-e5a1/ (trace.zip, error-context.md, the hub log hub-26600.log); the full
  ring line is in the ef16 log (`7bd3369204ca04c0-a2-t2-mut-e2e-ef16-00-try1.log`, line `arm M reload: ring ...`).
- Gate-mut is clean at ab21214 after the stop (`git status` empty, no mutation lock).

### Tier 0 timing note: arm L on the hub without LibreOffice exited 1

Not a tier 1-3 verdict (tier 0 records time only; arm L is tier 4). Its log (`...-a2-t0-L-nolo-00-try1.log`):
windows 0-2 with pictures lost 0 of 13 each; the hooked window lost 2 of 13 with pictures (`GO 2 cue 6: stale
(LOST), flip +183.8 ms (picture), successor +180.8 ms`; `GO 7 cue 3: unseen (LOST), never drawn, successor +177.6
ms`), every stand-in hold in bound (0 of 8 over 183.3 ms), so `arm L: FAIL (fail)` with `hook: 2 lost GOs`. This is
the hooked-window margin epoch 2 diagnosed (GOs at ~180 ms spacing against a 183.3 ms bound). Tier 4 runs arm L-nolo
15 times and would judge it; reported here so the owner sees it with the stop.

## Epoch 4, attempt 1: STOPPED at tier 1 on lint (code key 7bd3369204ca04c0, head 4678bd7)

Driver started 09:38:33Z at 4678bd7 (origin/claude/gallant-cray-w126y8 after Answers13), the same driver and plan
file as epoch 3 attempt 2, a fresh code key with nothing in the ledger before. The machine was idle at the start
(load 0.64, only this session's processes in `ps`). Output scratchpad b1r/gate/driver-0938.out; it exited at
09:38:36Z with `GATE STOP tier 1 lint #0: fail`. The stop is sticky at this code key. Nothing was fixed in this step.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | not run | 0    | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | STOP    | 1    | 1        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | not run | 0    | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time 0.05 min.

### The stop: `pnpm lint` (biome check .) exit 1 on a markdown table in the Answers13 notes

The only error (the other diagnostics are the 31 warnings the earlier epochs also had):

```
docs/design/29-b1/notes/Answers13.md format ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  × Formatter would have printed the following content:
     21     │ - |·batch·|·head····|·window·(UTC)········|·runs·|·passed·|·failed······························|
         21 │ + |·batch·|·head····|·window·(UTC)········|·runs·|·passed·|·failed·································|
Found 1 error.
Found 31 warnings.
```

- Cause: the column padding of the two tables in docs/design/29-b1/notes/Answers13.md (lines 21-24 and 61-65),
  committed in 4678bd7 at 09:37:35Z, one minute before the gate started. `biome check --diagnostic-level=error .` at
  the head lists this file and nothing else; formatting a copy (scratchpad b1r/gate/diag-e4a1-lint/) changes only
  the padding of those rows. No code, test or bound is involved; CI's lint job fails the same way at this head.
- Flip ring and traces do not apply (no browser ran).
- The fix is `biome format --write docs/design/29-b1/notes/Answers13.md`; not made here (this step does not fix a
  stop). Every commit on top of 4678bd7 fails lint until it is made, this notes commit included.
- The file is under docs/design/29-b1/, which the code key leaves out. A commit that fixes only it keeps code key
  7bd3369204ca04c0, where this stop is sticky (`gate.mjs run` answers "stopped at code key"; `reopen` refuses
  after a stop). The next epoch needs either a code change with the fix (a new key) or a named decision on how a
  stop caused only by the left-out docs is reopened. Asked; not decided here.

## Epoch 3, attempt 2 (reopened under O41): STOPPED at tier 2 on ef16's baseline (code key d7e75f5beacd04e4)

Reopened at 378a87b with `gate.mjs reopen O41` (01:05:01Z, plan 6f8a77001de42c11): tiers 1-3 run with
`CHROMIUM_KEEP_GL_SWITCHES=1`, tiers 0, 4, 5 without (O41). The machine rebooted at about 02:16Z with the driver in
tier 2 (mut-unit-09 running). Resumed 02:17Z at f5776b8 (same code key; f5776b8 changes only the driver's log names,
attempt 2 logs are `-a2`). On resume the ledger gave `interrupted` for mut-unit-09 (`killed: [[17582, false]]`: its
recorded group was already gone, nothing killed) and the driver ran it again. Before the resume, the mutation worktree
/home/user/wt/Gate-mut held ea51 applied with its lock (`{"id":"ea51","pid":17598}`, pid dead after the reboot);
restored with `pnpm mutate ea51 --revert` (tree clean, lock gone), no other change. Driver output scratchpad
b1r/gate/driver-0217.out; it exited 02:40:15Z with `GATE STOP tier 2 mut-e2e-ef16 #0: mutation-error`.

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | STOP    | 330  | 1        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

Machine time this attempt 92.2 min (all attempts at this key 223.75 + this resume).

- Tier 1 (01:05-01:14Z): lint 0 (0.04 min), typecheck 0 (1.52), unit 0 (6.41), build 0 (0.99, dist 5d58839fab248c59),
  bundle 0 (0.01).
- Tier 0 (01:14-01:54Z, no switch): H-nolo 2.65, L-nolo 1.04, I-nolo 0.37, P1-nolo 0.44, Q 0.41, S7 0.5, stall 0.48,
  liveSince 1.01, H-lo 1.69, L-lo 1.23, I-lo 0.4, P1-lo 0.5, JK 2.13, M 0.44, N-lo 6.04, N-nolo 6.04, N-3840-nolo 6.06,
  N-3840-lo 6.71 min, every exit 0; mutation sample 0.05 min per unit id, m11 1.95. Budget record: projection 422 min
  of 720, verdict ok (spent 49.38 at that point). The four N runs now exit 0 without the switch (epoch 3 attempt 1:
  exit 1 with it), as O41 expected.
- Tier 2 (01:54-02:40Z, with the switch): all 310 unit mutations red (every Expect matched), e2e ef12 red; then ef16's
  clean-tree baseline failed, which the runner reports as an error (exit 2), and the driver stopped. 23 e2e ids after
  ef16 were not run. No void: the failure matches none of the three Q134 patterns.

### The stop: arm M (hub without LibreOffice), reload step, a flip of cue 5 after GO 6

Command (baseline, clean tree, Gate-mut at f5776b8's code): `taskset -c 0,1 pnpm -s exec playwright test
e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:"` with `CHROMIUM_KEEP_GL_SWITCHES=1`. Red output:

```
  ✘  1 [chromium] › e2e/prerender-arms.ts:224:50 › B1 pictures, hub without LibreOffice › arm M: after a render or asset worker restart and a reload the live cue is shown again and the next GO is in bound @nightly (45.7s)
    Error: reload: a flip of another cue after the GO
    - Array []
    + Array [
    +   5,
    + ]
      at e2e/prerender-arms.ts:2044:17
```

The render and asset steps passed; at the reload step the live cue 5 was shown again and GO 6's own hold was in
bound (the `h.v.ok` expect before it passed), but the flip ring holds a flip of cue 5 with `at` after GO 6's record.
Evidence kept in scratchpad b1r/gate/diag-e3a2-ef16/ (trace.zip, error-context, hub log, baseline report). The test
prints the ring only on success, so the failing run's ring records are not in the evidence.

Diagnosis runs (02:40-03:03Z, the same command under the heavy lock, taskset 0,1, the switch on, in Gate-mut with a
temporary uncommitted dump of the snap after each step via ARMS_DUMP, reverted after; the code is unchanged):
**0 of 26 failed**. What the 26 rings show at the reload step:

- After the reload the welcome replays GO 5; cue 5 is flipped first as `other` (the live-drawn slide), then upgraded
  (`fallback` and/or `picture`). The test sends GO 6 as soon as the screen's held cue is 5, i.e. after the first flip,
  while cue 5's upgrades are still coming.
- GO 6 arrived 31-266 ms after cue 5's last upgrade flip (26 runs; median 96 ms). In two runs cue 5's picture
  never flipped before GO 6 (superseded, as it should). Cue 6's first flip came 2-24 ms after GO 6 every time.
- So the failing run is cue 5's upgrade flip (picture or fallback of the cue being replaced) landing after GO 6's
  receipt: either in flight from before the GO (committed before, drawn after: O38 classes that 'stale') or sent after
  it (a missing cancel of the older cue's upgrade at GO). The ring alone cannot tell them apart, and it is not known
  whether the cue-5 flip came before or after cue 6's first flip (after it would be an older cue on screen after a
  newer one, which Q131 forbids).
- The render and asset steps never come close: GO next was 646-937 ms (render) and 6.5-7.7 s (asset) after the
  previous cue's last flip. Only the reload step sends a GO inside the old cue's upgrade window.
- The failing run's hub log shows the GO after the reload 25.6 s after the previous GO (612.97 s against 587.39 s
  hub time), so that reload and cache wait were long; the passing runs' hub logs were not kept, so this is not
  compared.

Not decided here (no fix in this step): whether this is a product defect (an older cue's upgrade flip allowed after a
newer GO's receipt) or the arm's own window (a GO sent inside the replaced cue's upgrade). Either way the stop rule
holds: the stop is sticky at this code key, and the next attempt is at the fixed code key from tier 1.

## Epoch 3, attempt 1: OVER BUDGET at tier 0, projection 955 min of 720 (code key d7e75f5beacd04e4, head 208360f)

Driver started 19:14:07Z at 208360f (Answers11: O37 switch, O39 gate env, O40 tier 6), the same driver as epoch 2
plus Answers11's O39 `env`, plan with tier 5 now holding `N-3840-nolo` and `N-3840-lo` (O40). Start line: `GATE: runs
with CHROMIUM_KEEP_GL_SWITCHES=1 (O39); void patterns kept as a backstop (O35): browser-crash, compositor,
hub-start`. 4 CPUs, node v22.23.5. Output scratchpad b1r/gate/driver-1914.out; table from `gate.mjs status` over the
ledger at this key. The driver exited 21:49:16Z with `GATE projection 955 min of 720: OVER` (exit 3). Per Q137 the
gate stops here; tiers 2 and 3 were not started at this key. Nothing was fixed in this step.

| tier                                                  | status      | runs | failures | voids |
| ----------------------------------------------------- | ----------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | over-budget | 20   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass        | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | not run     | 0    | 0        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run     | 0    | 0        | 0     |

Machine time spent 155.05 min of 720.

### Tier 1 (19:14-19:24Z): pass

lint exit 0 (0.1 min); typecheck exit 0 (1.6); unit exit 0 (6.9); build exit 0 (1.08); bundle exit 0 (0.01).

### Tier 0 (19:24-21:49Z): projection 955 min, over the 720-minute ceiling

Minutes per timed run, this epoch against epoch 2 (same driver, same box; epoch 3 runs Chromium with the suite's
`--use-angle=swiftshader` kept, O39):

| item (n in the plan)  | epoch 2 | epoch 3 | exit (e3) |
| --------------------- | ------- | ------- | --------- |
| H-nolo (15)           | 2.49    | 3.19    | 0         |
| L-nolo (15)           | 1.08    | 2.66    | 0         |
| I-nolo (15)           | 0.37    | 1.85    | 0         |
| P1-nolo (10)          | 0.45    | 1.59    | 0         |
| Q (1)                 | 0.63    | 11.44   | 1         |
| S7 (1)                | 0.67    | 2.19    | 0         |
| stall (1)             | 0.5     | 1.79    | 0         |
| liveSince (1)         | 0.89    | 1.89    | 0         |
| H-lo (30)             | 1.71    | 3.06    | 0         |
| L-lo (30)             | 1.12    | 4.4     | 0         |
| I-lo (30)             | 0.57    | 2.36    | 0         |
| P1-lo (10)            | 0.66    | 2.02    | 0         |
| JK (2)                | 2.63    | 9.64    | 0         |
| M (1)                 | 0.63    | 2.23    | 0         |
| N-lo (1)              | 6.13    | 22.64   | 1         |
| N-nolo (1)            | 6.42    | 22.63   | 1         |
| N-3840-nolo (1, new)  | -       | 22.7    | 1         |
| N-3840-lo (1, new)    | -       | 22.69   | 1         |
| mutation sample, unit | 0.06/id | 0.06/id | 0         |
| mutation sample, m11  | 2.17    | 4.05    | 0         |

Projection (the budget record): spent 155.05; tier 2 310 unit ids x 0.06 + 25 e2e ids x 4.05 = 120; tier 3 105
(the plan's estimates); tier 4 149; tier 5 427 (H-lo 92, L-lo 132, I-lo 71, P1-lo 20, JK 19, M 2, the four N runs
91). Total 955. Epoch 2's was 409 with the same tiers less the two 3840 N runs. Load at each tier-0 start was 2.4-4.5
(epoch 2: 0.6-2.8); nothing but the gate's own runs was on the box (`ps` checked at 19:42Z and 21:49Z).

Tier 0 records exits and does not judge them, but four of the six non-zero exits are blocking arms of tier 5 and bear
on the next attempt:

- Q (tier 4, 11.44 min): arm Q2 `Test timeout of 240000ms exceeded`, `Fixture "trace recording" timeout of 120000ms
exceeded during setup`; arm Q `Tearing down "context" exceeded the test timeout of 180000ms`. Both test bodies had
  printed their checks as passing (Q: hold 14.1 vs 183.3 ms ok, pixel distance 0, longest beat gap 48.8 ms of 400;
  Q2 1920: the new picture's pixel; Q2 3840 flips other, fallback, picture). The failures are the time limits.
- N-lo, N-nolo (1080) and N-3840-nolo, N-3840-lo: arm N memory FAIL, then `Tearing down "context" exceeded the test
timeout of 900000ms`:
  - `arm N: memory 33 samples, early median 1073.0 MB, late median 2718.7 MB, max 2995.0 MB, slope 439.70 MB/min:
FAIL (max 2995.0 MB > ceiling 680.0 MB; ...)` (N-nolo; N-lo the same form, max 2985.2 MB);
  - `arm N 3840: memory 33 samples, early median 1509.3 MB, late median 3794.4 MB, max 4199.4 MB, slope 606.42
MB/min: FAIL (max 4199.4 MB > ceiling 950.0 MB; ...)` (N-3840-nolo; N-3840-lo max 4162.3 MB).

  Epoch 2's N runs at 1080 were flat: `early median 451.5 MB, late median 461.3 MB, max 463.0 MB, slope 2.07 MB/min:
ok`.

### Diagnosis: O39's kept SwiftShader GL triples the arms' cost and grows the GPU process without bound in arm N

Diagnostic runs after the stop (not gate evidence), /home/user/wt/Gate at 208360f with the gate's tier-1 build,
`taskset -c 0,1`, under the heavy lock, not niced; logs in scratchpad b1r/gate/diag-e3/:

1. 21:49:56-21:56:00Z, arm N 1080 no-LO hub (the gate's N-nolo command) with `CHROMIUM_KEEP_GL_SWITCHES=0`: `1
passed (6.1m)`, `arm N: memory 33 samples, early median 447.6 MB, late median 456.6 MB, max 464.3 MB, slope 2.04
MB/min: ok`. Same code, same pin: the product's memory is flat without the kept switch.
2. 21:56:10-22:01:03Z, the same command with `CHROMIUM_KEEP_GL_SWITCHES=1`, per-process RSS every 25 s, then stopped
   by its recorded process groups (23184, 23213, 23307; nothing left after). The GPU process alone grows, at about 7
   MB/s, while it uses 185% CPU of the two pinned CPUs; the browser (140 MB) and the renderers (233-237 and 86 MB)
   stay flat:

   ```
   21:59:23 gpu-process 1467 MB 184%   renderer 233 MB 7.1%
   21:59:48 gpu-process 1635 MB 185%   renderer 233 MB
   22:00:13 gpu-process 1823 MB 185%   renderer 235 MB
   22:00:38 gpu-process 1998 MB 185%   renderer 237 MB
   22:01:03 gpu-process 2179 MB 185%   renderer 235 MB
   ```

   During tier 0's Q run the GPU process was at 362% CPU on 4 CPUs (`ps`, 19:42Z).

The Chromium wrapper in this container says why: `--use-angle=swiftshader moves all drawing, not just WebGL, onto
SwiftShader, for up to several times the CPU`. O39 keeps that switch for the whole gate (to match CI's browser for the
compositor golden and pptx-text :83). The effect on the gate:

- every timing arm costs 1.3-5x its epoch-2 time, which alone puts tier 5 at 427 min and the gate at 955;
- arm N's GPU process grows linearly (440 MB/min at 1080, 605 MB/min at 3840), so all four N runs fail their memory
  gate (blocking, rule `zero`, O33/O34) and hit the 900 s test timeout; Q and Q2 hit their test timeouts.

Not proven here, and for the fix step or the owner: whether the GPU-process growth is a SwiftShader backlog (the GPU
process saturating both pinned CPUs and queueing frames) or a product leak of GPU-side resources (textures, GPU-backed
canvases or ImageBitmaps not released) that only shows when drawing goes through a GL backend. Run 1 shows no growth in
the plain launch. Whether CI's runners (which keep the switch) show the same growth in arm N is unknown; arm N is
`@nightly`.

## Epoch 2, attempt 1: STOPPED at tier 2, fx4's baseline (arm L, no-LO hub) red on the clean tree (code key d44fb582c02ed52d, head b9dc365)

Driver started 11:42:59Z at b9dc365 (GateFix1: ab5 and c1au reach their guards again), the same driver and plan as
epoch 1 (plan hash dfa76571c5bd2cab), node v22.23.5, 4 CPUs, base origin/main 4c712d2, 334 mutations (309 unit).
Output in scratchpad b1r/gate/driver-1143.out. The table is `gate.mjs status` over the ledger (459 records at this
key).

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 18   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | FAIL    | 339  | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

(Tier 2's 2 failures are one event: fx4's chunk run-end `fail` and its mutation record `error`.) Machine time
108.39 min of 720.

### Tier 1 (11:42:59-11:53Z): pass

lint exit 0 (0.05 min); typecheck exit 0 (1.72); unit exit 0, `Test Files 626 passed (626)`, `Tests 7965 passed | 1
skipped (7966)` (7.12); build exit 0 (1.12), dist pinned cc49d96f3462200b; bundle exit 0 (0.01).

### Tier 0 (11:53-12:22Z): projection 409 min of 720, ok

Minutes per timed run (no nice; tier 5 on CPUs 0,1): H-nolo 2.49, L-nolo 1.08, I-nolo 0.37, P1-nolo 0.45, Q 0.63, S7
0.67, stall 0.5, liveSince 0.89, H-lo 1.71, L-lo 1.12, I-lo 0.57, P1-lo 0.66, JK 2.63, M 0.63, N-lo 6.13, N-nolo
6.42; mutation sample a17, a17b, a18, a4, a6, ab1 0.33 min, m11 2.17 min. Budget record: 409 min projected, 39.47
spent at the projection.

Tier 0 records exits and does not judge them (guidance 27 :297; tier-0 runs never count in a tier's n). Two timing
runs exited 1. They belong to the tier 4-5 group and are listed here because they bear on it:

- L-nolo (11:55Z, unpinned, load 0.63): `arm L hook pictures: 2/13 lost (2 stale)`, `GO 0 cue 2: stale (LOST), flip
+179.6 ms (picture), successor +179.1 ms` and GO 1 cue 4 the same form (+179.5 vs +178.6). The same failure as the
  stop below.
- N-lo (1080, LO hub): `arm N memory: FAIL (error)`, O11's check: `a warm beat gap of 257.3 ms (limit 160 ms) with no
fault injected, not one one-turn draw`. Not diagnosed here (tier 5's group).

### Tier 2 (12:22-13:31Z): 315 red, then the stop

- All 309 unit ids red in 16 chunks, 44.95 min in all (0.145 min an id; the tier-0 sample said 0.06, so the
  projection under-counts tier 2 by about 27 min; still far under the ceiling). ab5 red now (mut-unit-02, 3.32 min).
- e2e ids, one per run: ef12 (2.35 min), ef16 (2.31), ef8 (2.24), fx1 (1.32), fx2 (1.38), fx3 (13.16) red, every
  Expect matched.
- fx4 (13:30-13:31Z, 1.21 min), exit 2. `pnpm mutate` runs each e2e mutation's command on the clean tree first; that
  baseline failed:

```
arm L hook pictures: 13 GOs: 4 ok, 8 stand-in only, 0 superseded-unseen, 1 lost (1 late, 0 unseen, 0 stale), 0 excused by lag/timer
  arm L hook pictures GO 10 cue 9: late (LOST), flip +191.9 ms (standin), successor +203.3 ms; hold 191.9 ms, lag 0.0, timer late 2.2, sched 3.0: 186.7 vs 183.3 ms FAIL (hold 191.9 ms - 5.2 ms (sched) = 186.7 ms > 183.3 ms); 3 stalled frames
arm L: FAIL (fail)
fx4	error	72	mutation fx4: baseline is not green (already red on the clean tree) for: taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm L:" --reporter=list,json
GATE STOP tier 2 mut-e2e-fx4 #0: mutation-error {"bad":[["fx4",2,"mutation fx4: baseline is not green (already red on the clean tree) ..."]],"missing":[]}
```

The stop is sticky at code key d44fb582c02ed52d. Not run: 18 of the 25 e2e mutations (the ids after fx4 in order)
and all of tier 3.

### Diagnosis: arm L's hooked window (O22) has no margin on this box; three forms seen

What fails is a blocking arm on the CLEAN tree, not the mutation: arm L on the hub without LibreOffice (tier 4, 15
runs zero failures), in its hooked window only (prerender-arms.ts:1628-1660: jumps of two every 170 ms, `pictureDelay`
150 ms on decode, `fallbackDelay` 250 ms, so each GO gives up at 150 ms and shows its stand-in). Windows w0-w2 (no
hook) were 0 lost in every run here.

Diagnostic runs (not gate evidence): /home/user/wt/Gate-mut at b9dc365 (same product code as the gate's pin; the only
code difference from its built dist at 68d3b51 is tests and patches), each under the heavy lock, 13:32-13:48Z, with a
temporary one-line ARMS_DUMP of the hooked window's GO classes, trace and flip ring (removed after; the tree is clean).
Dumps and logs: scratchpad b1r/gate/diag-fx4/ (L-run1..14.log and .hook.json, L-run10-timeline.txt, the baseline's
trace.zip).

| runs                                        | where               | arm L result     |
| ------------------------------------------- | ------------------- | ---------------- |
| tier-0 L-nolo (gate)                        | unpinned, load 0.63 | FAIL (2 stale)   |
| fx4 baseline (gate)                         | CPUs 0,1, load 2.8  | FAIL (1 late)    |
| diag 1-6 (`pnpm e2e ... -g 'arm L: rapid'`) | unpinned            | 6/6 pass         |
| diag 7-14 (fx4's command, `taskset -c 0,1`) | CPUs 0,1            | 6/8 pass, 2 FAIL |

So 4 failures in 16 clean runs here: 1 of 7 unpinned, 3 of 9 on two CPUs. Epoch 1's single tier-0 run passed. Per
GO, from the dumps (`go` = the ring's decision record, `flip` = the drawn frame):

1. **Clock skew pushes every give-up past the next GO (diag 10: 7 lost, 3 unseen and 4 stale).** In this run every GO
   carried `schedMs` 15-22 (`link-core.ts:588`: how far the GO's `at` is ahead of this window's hub clock; the flip
   waits for it). In the other 13 dumps it was 0-7. The give-up came at GO +166..176 ms, not +150..161. The stand-in
   frame was drawn 8-32 ms after its decision, so at +180..200 ms. The next GO arrived at +182..193 ms (170 ms gap
   plus send overhead). Timeline of GO 0 (cue 2):
   - `171.8 giveup ... lateness 0.6`
   - `179.9 RING go cue 2 standin`
   - `182.8 TRACE go cue 4`, with no drawn flip of cue 2 before it: unseen.
     For GO 2 (cue 6): `543.5 RING go cue 6 standin`, `546.4 RING go cue 6 picture`, `558.4 TRACE go cue 8`, `560.2
RING flip cue 6 picture`. The frame was committed before the newer GO and drawn 1.8 ms after its receipt: stale.
     Open: why this window's clock ran about 20 ms behind the hub with rttMs 0 (a clock-sync sample taken during a
     stall is one candidate; not checked).
2. **A stalled frame delays the stand-in (diag 11: 1 late, the burst's last GO).** The give-up was on time:
   - `150.3 giveup ... lateness 0`
   - `150.3 RING go cue 13 standin`
   - `154.2 RING stall-run frames 1 maxDur 83.4`
   - `242.7 RING flip cue 13 standin`
     One 83 ms frame on two CPUs while the live picture decode (`153.5 jobstart`, slice 183-184) ran. Its verdict:
     hold 242.7 ms - 1.0 (sched) = 241.7 ms > 183.3. The fx4 baseline is the same form at a smaller size: 186.7 vs 183.3
     ms with 3 stalled frames.
3. **The picture lands on the next GO (tier-0 L-nolo, unpinned).** cue 2's picture flip was drawn at +179.6 ms, 0.5
   ms after cue 4's GO receipt (+179.1). No dump was taken for that run. Its timing matches the window's arithmetic:
   150 ms decode hook + about 15 ms decode + about 10 ms to the frame, against a 170 ms GO gap (178-199 ms as
   received).

Common cause: the hooked window budgets about 20 ms between the stand-in or picture becoming drawable (+150..175 ms)
and the next GO (+178..199 ms). A 20 ms clock skew, one 83 ms frame or a decode finishing at the gap loses a GO. Its
classes are the strict ones (stale and unseen are never excused; Q109.a). The product behaved as specified in each
case: give-up on time, no older flip decided after a newer GO, the newer GO cancelling the older cue's jobs (`pcancel`,
`fbcancel`). Two things remain unproven, and both are product-side candidates for the fix step:

- the 20 ms skew in form 1;
- whether a frame committed before a GO but drawn after it should count as stale.

What a fix must decide (for the next step and the owner, not done here):

- Whether the hooked window's spacing (170 ms against a 150 ms give-up plus one frame) is the test's design margin or
  the product's. Changing the gap, the hook or the stale rule is a change to a test bound or an O22 rule, so it needs
  an owner answer. It is not something a worker may loosen.
- Whether the form-1 clock skew is a product defect (clock sync) to find and fix.

Any fix changes the code key, so the next attempt starts again at tier 1 and tier 0.

## Epoch 1, start 2: STOPPED at tier 2, mutation ab5 stayed GREEN (code key 54f353d82331cd9f, head 68d3b51)

Driver started 09:32:37Z at 68d3b51 (GateFix1, O35 void patterns and Baseline: expected, O36 split-full fix), plan
hash dfa76571c5bd2cab, node v22.23.5, 4 CPUs. The verdict below is `gate.mjs status` over the ledger (143 records at
this key).

| tier                                                  | status  | runs | failures | voids |
| ----------------------------------------------------- | ------- | ---- | -------- | ----- |
| 0 timing pass and projection                          | pass    | 18   | 0        | 0     |
| 1 lint, typecheck, unit, build, bundle                | pass    | 5    | 0        | 0     |
| 2 mutation sweep (`pnpm mutate --all`)                | FAIL    | 63   | 2        | 0     |
| 3 PR-equivalent e2e, phones, shell, fidelity, goldens | not run | 0    | 0        | 0     |

(Tier 2's "2 failures" are one event counted twice by `status`: the chunk's run-end `fail` and the mutation's
`GREEN` record.) Machine time spent: 47.07 min of 720.

### Tier 1 (09:32:37-09:43:27Z, each under the heavy lock)

| item      | min  | result                                                              |
| --------- | ---- | ------------------------------------------------------------------- |
| lint      | 0.09 | exit 0 (`biome check .`, 31 warnings, pre-existing)                 |
| typecheck | 1.99 | exit 0                                                              |
| unit      | 7.59 | exit 0: 7962 passed, 1 skipped (7963); O18's pair passed in the run |
| build     | 1.17 | exit 0 (`pnpm build && ORDO_VM=off pnpm build:pages`); dist pinned  |
| bundle    | 0.01 | exit 0 (`tools/bundle-report.mjs --check`)                          |

### Tier 0 (09:43-10:12Z): projection 417 min of 720, ok

One timed run of every tier 4-5 item (no nice; tier 5 items under `taskset -c 0,1`; each waited for load <= 1.5
inside the lock), every one exit 0. Minutes per run: H-nolo 2.66, L-nolo 1.23, I-nolo 0.38, P1-nolo 0.45, Q 0.47, S7
0.72, stall 0.71, liveSince 0.57, H-lo 1.71, L-lo 1.10, I-lo 0.74, P1-lo 0.64, JK 2.35, M 0.48, N-lo 6.06, N-nolo
6.09. Mutation sample in /home/user/wt/Gate-mut: 6 unit ids (a17, a17b, a18, a4, a6, ab1) in 0.33 min (0.06 per
id), m11 in 2.15 min. Budget record: projected 417 min (309 unit x 0.06 + 25 e2e x 2.15; tier 3 from estMin, marked
estimate, 105 min; tiers 4-5 n x tier-0 minutes; tiers 0-1 as spent, 39.69 min). Under the 720-min ceiling, so the
gate went on to tier 2.

### Tier 2 (10:12-10:20Z): 59 red, 1 GREEN, then the stop

Chunks of 20 unit ids, `pnpm mutate --all --grep '^(...)$'` in /home/user/wt/Gate-mut at 68d3b51:

- mut-unit-00: 0.86 min, 20 red.
- mut-unit-01: 3.28 min, 20 red.
- mut-unit-02 (ab45-ab57, ab5-ab9, b1, b2): 3.24 min, exit 1, 19 red and ab5 GREEN. ab44-ab47's "Baseline:
  expected" ran as built in Answers10 (red, every Expect matched).

```
ab5  run 1  0/37  stayed GREEN  (npx vitest run packages/renderer/src/cue-flip.test.ts)
GATE STOP tier 2 mut-unit-02 #0: mutation-green {"bad":[["ab5",1,"stayed GREEN"]],"missing":[]}
```

The stop is sticky at code key 54f353d82331cd9f. 250 unit ids and all 25 e2e mutations were not run; tier 3 was not
run.

### Diagnosis (unit only: no flip ring or trace is involved)

ab5 (AB2, 80d8d47) mutates the stand-in branch of `CueFlips.flipCue` in packages/renderer/src/cue-flip.ts:354:

```
-        if (ls.flipPending && this.flipOwner(x.layer, ls.flipKey) !== m.cue) ls.cancelFlip();
+        if (ls.flipPending && this.flipOwner(x.layer, ls.flipKey) === -2) ls.cancelFlip();
```

Its test, cue-flip.test.ts:508 "an older cue's pending real flip never shows after a newer cue's stand-in on that
layer", sends cue 2's expectFlip with `go: 2` (:512) before the stand-in flip. Since review correctness-2 (6d85fde,
2026-12-06), `expectFlip` with go > 0 calls `dropOlder`, which already cancels cue 1's pending real flip of 'A' on
layer 1 (it is not one of cue 2's targets). By the time the stand-in flip runs, `ls.flipPending` is false, so the
mutated guard is never reached by this test, and the test passes with or without it. The mutation was red at AB2
(notes/AB2.md) and went stale when 6d85fde added the earlier drop; no later run of ab5 caught it.

Diagnostic runs (not gate evidence), /home/user/wt/Gate-mut at 68d3b51, 10:20-10:21Z, CPUs 2,3 nice 19, the tree
restored clean after:

- ab5 applied, the test file as committed: `Tests 37 passed (37)` (GREEN, as the gate saw).
- ab5 applied and :512 changed to `go: 0` (an arm's expectFlip, which skips `dropOlder`): `× CueFlips > an older
cue's pending real flip never shows after a newer cue's stand-in on that layer`, `AssertionError: expected 'A' to
be 'si:N'`, `Tests 1 failed | 36 passed (37)`.
- ab5 reverted, :512 still `go: 0`: `Tests 37 passed (37)`.

So the guard at :354 is still live code, reachable on the go 0 path (an arm's expectFlip) and by any flip whose
expectFlip did not drop the older pending flip; only its test stopped reaching it. Not a product regression.

What a fix needs (for the next step, not done here): a case that reaches :354 with an older pending real flip still
in place, for example the existing case with `go: 0`, or a second case beside it, shown red under ab5 and green
without it; ab5's Expect line then names that case (`pnpm mutate ab5 --learn`). The fix changes the code key, so the
next attempt starts at tier 0 again (its projection and tiers 1-2 re-run).

## Epoch 1, start 1: STOPPED at tier 2 input check (code key 42b276bd0af28cea, head 6c3d255, 02:51Z)

`tools/mutations/hubops-record.patch` had a Run line with no Expect line, which `pnpm mutate --all` refuses (exit
2); found by the driver's static check before any run. Fixed by GateFix1 (50200fa). ab44-ab47's baseline (WebGPU
frame differs from Canvas 2D in this container) was settled by Answers10 under O35 ("Baseline: expected", void
pattern).

## The driver (built here; it executed only up to the stop)

`docs/design/29-b1/gate/gate.mjs` and `gate-plan.json` follow guidance 27. Both live under docs/design/29-b1/, so they
are outside the code key. Plan hash at gate-start: c998b38937fd9a45 (`sha(JSON.stringify(plan))`).

- The verdict comes from the ledger only: `gate.mjs status [--json]` recomputes the tiers from ledger.jsonl.
- Code key: sha256 of `git ls-tree -r HEAD` without the docs/design/29-b1/ lines, truncated to 16 hex characters.
- Interrupted runs: a run-start with no run-end becomes `interrupted` on resume and is run again. Interrupt cap: 3 per
  item.
- Kills: only the process group recorded in `run-pid` is killed, and only if its leader's command line still names
  that run's log base. Nothing is killed by name.
- Stop rule: a stop is sticky per code key. A changed plan at the same key is refused.
- Locks: one driver at a time (flock -n on driver.lock). Each run holds /dev/shm/b1/heavy.lock for that run only.
  Machine minutes count from when the lock is held.
- Timing runs: no nice. Tier 5 runs under taskset 0,1. The load-average quiet wait (at most 10 min, then STOP
  not-quiet) applies only to timing runs, and runs inside the lock.
- Q134: the void reasons are fixed in gate-plan.json (browser-crash, compositor, hub-start) as patterns over a failed
  test's error messages in the Playwright JSON report. The cap is 2 x ceil(judged/30) per item. A voided run is
  replaced by one re-run of the voided tests' spec files.
- O18: a unit failure that is only review2 item 6 and/or smartart M6 is re-run once alone. Any other unit failure is
  red.
- Tier 0: one run of every tier 4-5 item, plus a mutation sample (the first 6 unit ids and m11). The projection adds:
  - tier 1 as spent;
  - 309 unit x sample and 25 e2e x m11 for tier 2;
  - tier 3 from the estMin figures (Integrate-measured walls plus margin, marked "estimate" in the record);
  - n x minutes for tiers 4-5.
    If the projection is over 720 min, the driver exits 3 before any tier 2 or 3 spending.
- Tier 2 runs `pnpm mutate --all --grep '^(ids)$'` in chunks of 20 unit ids and one e2e id per run, in
  /home/user/wt/Gate-mut, so the gate's pinned dist is never mutated. It resumes per id. Any verdict that is not red
  stops the gate.
- Tier 3 runs Chromium e2e whole (CI's two shards, Chromium part), picture-arms with every listed arm ran
  (arms-ran's rule), phones (Android and tablet), shell (no skips allowed), the pro7 and census ratchets, and goldens
  locally compared against origin/main. A run checks the dist hash and a clean tree first.
- Self-test (`GATE_SELFTEST=1` with a scratch plan and ledger, 02:49-02:51Z): an item killed mid-run gave
  `interrupted` with `killed: [[32096, true]]` (its own group only) and was re-run as try 2 (pass, 0.67 min). The dist
  pin, tier-end and the budget record were written. Fixed after the self-test: the NaN projection when no e2e sample
  exists, and the mutation worktree's own install and build.
- Not exercised yet: the tier 0, 2 and 3 paths against real runs, the Playwright and vitest JSON judging on real
  reports, and the goldens comparison. Tiers 4-5 have commands for timing only. Their arm verdict parser (cause,
  causal, dropped, wrap) belongs to the group that runs them.

## Known before the next attempt (environment, from earlier notes; not run here)

- No WebKit: webkit-ipad, webkit-ipad-portrait and webkit-iphone are CI only.
- No Docker daemon: goldens are a local comparison only.
- No VM cache: pages-demo-vm skips and is CI only.
- WebGPU device loss in this container (HubOps, Integrate): effect-units, live-frame, pptx-lineart, pptx-native and
  slide-media fail with "WebGPU device lost 3 times in a minute". The compositor void pattern covers that message.
- Pre-existing at retries 0 (Integrate notes):
  - split-full :220 (g): 5/5 on main;
  - chaos-output (d) and local-golive :37: load-sensitive.

  split-full (g) was fixed by Answers10 (7866598, O36).

## Open items (epoch 1; superseded below)

- Tier 2 from mut-unit-02 on (250 unit ids, 25 e2e ids) and all of tier 3 were not run: the gate stopped on ab5 at
  code key 54f353d82331cd9f. The next attempt, at the fixed code key, starts from tier 0.

## Asks (epoch 1)

- None blocking. Answers10's non-blocking ask (export `CHROMIUM_KEEP_GL_SWITCHES=1` for tiers 1-3) is still open;
  this start ran as built (O35: void, CI decides), and no compositor void occurred before the stop.

## Open items (epoch 2, attempt 1)

- Tier 2 from fx4 on (fx4 and the 17 e2e ids after it) and all of tier 3 were not run. The gate stopped at code key
  d44fb582c02ed52d on arm L's clean-tree failure. The next attempt is at the fixed code key and starts from tier 1.

## Asks (epoch 2, attempt 1)

- (blocking for the next gate attempt; owner) Arm L's hooked window (O22) fails on the clean tree: 4 of 16 local runs,
  3 of 9 on two CPUs, 1 of 7 unpinned. The window's margin is about 20 ms. Choose one:
  - (a) diagnose and fix the 20 ms clock skew (form 1) and the 83 ms frame (form 2) as product defects, with the
    window unchanged;
  - (b) widen the hooked window's GO spacing, for example to 200 ms or 250 ms. This is a test-bound change and needs
    your approval;
  - (c) both.
    Also say whether a frame committed before a newer GO and drawn after its receipt stays 'stale' (lost), as
    flipring.ts classes it now.
- (non-blocking; tier 4-5 group) N-lo at 1080 failed its tier-0 timing run on O11's warm beat gap (257.3 ms against
  160 ms). It was not diagnosed here.

## Open items (epoch 3, attempt 1)

- Tiers 2 and 3 were not run at code key d7e75f5beacd04e4: the gate stopped over budget after tier 0 (Q137). The
  stop is the budget record at this key; the next attempt needs an owner answer below, and starts at tier 1 if the
  code key changes.

## Asks (epoch 3, attempt 1)

- (blocking for the next gate attempt; owner) With O39 (`CHROMIUM_KEEP_GL_SWITCHES=1` for every run) the projection is
  955 min of the 720-minute ceiling, and arm N fails its memory gate at both sizes on both hubs (GPU process growing
  about 440-605 MB/min; flat at 450 MB without the switch, same code). Choose one:
  - (a) keep O39 for tiers 1-3 only (the goldens and pptx-text it was made for) and run the timing arms of tiers 0, 4
    and 5 as before O39 (epoch 2's projection was 409 min);
  - (b) keep O39 everywhere and raise the ceiling (a Q137 change), with arm N's memory failure diagnosed first as a
    product leak or a SwiftShader artifact;
  - (c) keep O39 everywhere and treat arm N's GPU-process growth as a product defect to find and fix before the gate.
- (non-blocking; owner) Say whether a CI nightly run of arm N with the switch kept should be checked before deciding
  the ask above.

## Open items (epoch 3, attempt 2)

- Tier 2 from ef16 on (ef16 and the 23 e2e ids after it) and all of tier 3 were not run at code key
  d7e75f5beacd04e4: the gate stopped on arm M's clean-tree baseline. The stop is sticky; the next attempt is at the
  fixed code key and starts from tier 1 (tier 0 again if the plan asks for a projection at the new key).

## Asks (epoch 3, attempt 2)

- (blocking for the next gate attempt; orchestrator or owner) Arm M's reload step failed once on the clean tree (a flip
  of cue 5 after GO 6), 0 of 26 since. Name the fix step: (a) find, failing-first, whether an older cue's upgrade flip
  (fallback or picture) can be drawn after a newer GO's receipt, and fix it in the product if so (cancel or drop the
  replaced cue's pending upgrade at the GO); (b) if the flip was committed before the GO and only drawn after it, O38
  keeps it 'stale', so the product must not commit an upgrade of a cue that a GO is about to replace any later than
  the GO: also (a); (c) any change to the arm (waiting for cue 5's upgrades to settle before GO 6, or printing the
  ring on failure) is a test change and needs a decision, since it would no longer exercise a GO inside the upgrade
  window. The arm should print its ring on failure either way, so the next stop carries its own evidence.

## Open items (epoch 5)

- Tier 2 from ef16 on (ef16 and the 23 e2e ids after it) and all of tier 3 were not run at code key
  7bd3369204ca04c0 (attempt 2): the gate stopped on arm M's clean-tree baseline. The stop is sticky; per O42 and O45
  the gate now returns to the owner.

## Asks (epoch 5)

- (blocking for any further gate epoch; owner, per O42 and O45) Arm M's reload step failed on the clean tree on the
  window O42 kept: cue 5's picture, committed by the link 8.8 ms before GO 6, drawn 7.2 ms after the link's receipt of
  GO 6 and before cue 6's first flip (+29.2). O42 keeps the product as is, but arm M's reload assertion (no flip of
  another cue after the GO) still fails on it. Decide one: (a) the product closes the window (the render worker drops
  or does not draw an upgrade of a cue once a newer GO has reached the link), found and fixed failing-first; (b) arm
  M's reload assertion excuses a flip of the replaced cue that the link committed before the GO and that is drawn
  within the O42 window, ahead of the new cue's first flip (a test change, which this step does not make); (c) the
  release ships with arm M reported, not blocking, as CI decides. And whether a further gate epoch is run after it.
- (non-blocking; owner) Arm L on the no-LibreOffice hub failed its tier-0 timing run (hooked window, 2 of 13 lost,
  stand-in holds in bound). Tier 4 was not reached, so it is not judged; say whether it is looked at before the next
  epoch.

## Open items (epoch 8)

- Tiers 0, 2 and 3 not run at 89f254503ec9a588 (the tier 1 stop is sticky).

## Asks (epoch 8)

- Q (blocking): epoch 8 stopped in tier 1 because apps/hub/test/review2.test.ts item 6 (runaway parse, 20 s
  wall-clock bound) takes 20.1-21.8 s on this machine since its 06:39Z reboot. Its earlier gates took 13.5-16.6 s, and
  typecheck and the whole suite are about a third slower too, with the same product code. The gate cannot go on at
  this key. Steal time since the boot is about 1% (/proc/stat at 06:54Z), so the slowdown is not other guests'
  load, and a CPU-time bound (`cpuMs`) would likely grow alike. Options for the owner: (a) run epoch 9 on a machine
  of the earlier speed (needs a new key or a named reopen of this one); (b) a named decision for this machine's
  speed on this one bound; (c) another decision. Nothing is loosened here.
  Not decided here.
