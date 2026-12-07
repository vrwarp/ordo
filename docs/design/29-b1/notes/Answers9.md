# B1 rebuild, step Answers9: owner answer Q161 (O34), the 3840 memory ceiling is 950 MB

Worktree /home/user/wt/Answers9, branch b1r/Answers9 from origin/claude/gallant-cray-w126y8 at 61f0d7e. Machine: 4
CPUs (nproc). Unit work `taskset -c 2,3 nice -n 19`; the build, e2e and the whole unit suite under
`flock /dev/shm/b1/heavy.lock`; e2e `taskset -c 0,1` (2 CPUs) unless a run says 4 CPUs (`taskset -c 0-3`), retries
0, `ORDO_PRERENDER=on`, hub without LibreOffice unless stated. Times are UTC from `date -u` (2026-12-07).

## 1. O34 (Q161): MEMORY_CEILING_3840_MB 950, 1080 stays 680

- a794f33: `apps/output/src/picture-contract.ts` MEMORY_CEILING_3840_MB 950 (replacing O33's 800; its comment
  names O34 and the observed 742-876 MB); MEMORY_CEILING_1080_MB 680 unchanged. design/29's constants block states
  950 (O34, 742-876 MB seen). ADR 0017: an O34 row (950 MB replacing O33's 800, 1080 stays 680, the observed
  742-876 MB, the memory gate judges the maximum and blocks with its growth, bitmap-balance, ring and
  every-GO-drawn checks); the engineering heading reads O1-O34; Consequences state 950 MB and 742-876 MB. Arm N's
  comments (e2e/prerender-arms.ts) and e2e/reportonly.ts name O34. Mutation o33's description names 950.
- Red first (bounds.test.ts edited before the code and docs, 00:35Z):
  `× B1 bounds > the owner-pinned values are the decided ones → expected 800 to be 950 // Object.is equality` and
  `× B1 bounds > ADR 0017 lists the answer to Q161 (O34): the 3840 memory ceiling and the observed range →
  expected '# ADR 0017: B1 picture chain ("Pictur…' to match /\| O34\b/` (2 failed | 12 passed); green after: 14
  passed.
- e9b8bcd: the PR draft (release-notes-draft.md) states 950 MB (O34, replacing O33's 800), the observed 742-876 MB
  (Answers8) and this step's 737-794 MB; 'Not verified' says arm N's memory check at 3840 blocks at 950 MB.
- Mutations re-cut: neither patch needed a new hunk (o33 changes `memoryCeilingMb`, m21b the HOLD_BOUND row; neither
  touches the 800/950 lines). m21b: `m21b run 1 1/14 red, 1/14 failed, every Expect matched`. o33: see section 3.

## 2. Arm N at 3840 against 950 MB: 5 of 5 under, every blocking check passing

`-g "arm N 3840:"` alone, build of a794f33 (00:37-00:38Z). Each run: `arm N 3840 memory: pass` (every GO received
and drawn, bitmaps balanced with render held 3, rings, ceiling, growth); no watchdog ping, no confirmed verdict, no
respawn; the timing gate printed `REPORT-ONLY (O32 ...)` (lost GOs below, all late).

| run                    | time (Z)          | max PSS  | early / late median | slope MB/min | lost (late) | flip ring / trace | O11 warm gap | result   |
| ---------------------- | ----------------- | -------- | ------------------- | ------------ | ----------- | ----------------- | ------------ | -------- |
| 2 CPU r1               | 00:38:47-00:44:56 | 774.5 MB | 695.2 / 702.4       | 1.72         | 64/222      | 5093 / 4737       | 153.6 ms     | 1 passed |
| 2 CPU r2               | 00:44:56-00:51:03 | 769.8 MB | 700.8 / 708.7       | 5.38         | 67/222      | 5196 / 4713       | 138.6 ms     | 1 passed |
| 2 CPU r3               | 00:51:03-00:57:07 | 793.7 MB | 722.3 / 709.3       | 6.51         | 65/222      | 5235 / 4738       | 158.7 ms     | 1 passed |
| 4 CPU r1               | 00:57:07-01:03:10 | 736.9 MB | 700.3 / 704.2       | 2.08         | 14/222      | 4797 / 4786       | 86.8 ms      | 1 passed |
| LibreOffice hub r1     | 01:03:10-01:09:16 | 737.3 MB | 703.5 / 707.5       | 0.38         | 49/222      | 5188 / 4717       | 118.6 ms     | 1 passed |
| o33 baseline 1 (2 CPU) | 01:09-01:15       | 825.9 MB | 789.9 / 795.2       | 2.34         | -           | -                 | -            | passed   |
| o33 baseline 2 (2 CPU) | 01:29-01:35       | 844.2 MB | 758.7 / 764.0       | 2.74         | -           | -                 | -            | passed   |

Rings are of 65536 (flip) and 131072 (trace). The LibreOffice hub reported `libreoffice {"state":"available",
"version":"24.2.7.2"}, nproc 2`. Every maximum is under 950 MB (737-844 MB here, 742-876 MB in Answers8); nothing
was over, so the step did not stop.

## 3. Mutation o33 (the 3840 ceiling left at 680) still red

`pnpm mutate o33 --run`, 01:29:15-01:41:32Z, exit 0: `o33  run 1  1/14  red, 1/14 failed, every Expect matched`
(bounds.test.ts), `o33  run 2  1/1  red, 1/1 failed, every Expect matched` (arm N 3840, 2 CPUs: `arm N 3840: memory
33 samples, early median 773.8 MB, late median 770.1 MB, max 803.5 MB, slope 2.14 MB/min: FAIL (max 803.5 MB >
ceiling 680.0 MB)`, `Error: arm N 3840 memory: FAIL (fail)`), `mutation o33: red as expected, reverted`. Its clean
baseline in the same call passed (max 844.2 MB).

The first call (01:09-01:21Z) went red on arm N's memory line too (`arm N 3840: memory 33 samples, early median
694.0 MB, late median 701.1 MB, max 739.0 MB ...: FAIL (max 739.0 MB > ceiling 680.0 MB)`, `Error: arm N 3840
memory: FAIL (fail)`; its clean baseline max 825.9 MB passed), but the runner ended `NOT restored ... lock kept`
(exit 3): I edited release-notes-draft.md in the worktree during the run, so the tree hash differed at the end. The source was reverted (`git diff apps` empty); I removed the lock of that
finished run (its pid was gone) and ran o33 again with the tree untouched (above).

## 4. Unattributed O11 warm-gap failures, for the gate to watch

Not reproduced or attributed in this step (none of the runs above ran these arms); recorded so the release gate
watches for them:

- The LibreOffice-hub stand-in arm (`e2e/prerender-lo.spec.ts -g "stand-in: prepared cues"`), 1 of 10 in Answers8
  (21:25-21:30Z, 2 CPUs): `O11 standin-prepared: longest beat gap warm 203.5 ms (gen 0) ... limit 160 ms at
  1920x1080; no fault injected`; the gap ended at a picture decode slice and its job end. A different form from
  Answers7's give-up on the window's first GO.
- Arm Q2's 1920 window, one O11 warm beat gap in an Answers8 debug run (21:46Z, a debug build that printed every
  trace record, run while unit tests used CPUs 2 and 3): `O11 arm Q2 1920`.

## 5. Checks

- Typecheck 0 and `pnpm lint` (biome check) 0 errors (31 warnings, as before) at a794f33.
- Output, e2e and tools unit tests at a794f33: 106 files, 1604 passed.
- Whole unit suite, ORDO_CI=1, alone under the heavy lock, `taskset -c 0-3`, at e9b8bcd's tree, 01:21:49-01:29:06Z:
  626 files, 7947 passed, 1 skipped, 0 failed.

## 6. Open

- None of this step. Unchanged from Answers8: the two unattributed O11 warm gaps (section 4); performance-5,
  performance-6, the critic's LO-hub timing measurements at 2 CPUs, arm N on main, the WebGPU arm L not run.

Note: 1271ef0 (this file's first commit) was pushed with the table above unformatted (`pnpm lint`: 1 error, biome's
formatter on this file; my piped lint check before the push hid the exit code); fixed in the next commit.
