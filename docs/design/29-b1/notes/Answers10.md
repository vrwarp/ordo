# Answers10: GateFix1's unit suite, O35 (Q162) and O36 (Q163) (2026-12-07)

Worktree /home/user/wt/Answers10, branch b1r/Answers10, from origin/claude/gallant-cray-w126y8 at eb94980 (GateFix1
e8753d9 plus the plan's O35/O36). Main for comparison: /home/user/wt/Integrate-main at 4c712d2, clean, rebuilt
08:55Z. Every browser, build and e2e run below held /dev/shm/b1/heavy.lock for that run only; nothing else heavy ran
inside it. Times are UTC.

## 1. GateFix1's unfinished check

- Whole unit suite alone under the heavy lock, at eb94980, 08:47:44-08:56:10Z, 4 CPUs: 7954 passed, 2 failed, 1
  skipped (626 files). The two failures are exactly O18's pair:
  - apps/hub/test/review2.test.ts item 6: "expected 20570 to be less than 20000";
  - packages/pptx-scene/src/smartart.test.ts M6: "expected 6254.107114 to be less than 5000".

  Not alone in the strict sense: my typecheck and lint ran on CPUs 2,3 at nice 19 from 08:48:51 to 08:52:32Z inside
  that window. By O18 both were re-run once alone (heavy lock, 08:56:33-08:57:05Z): 35 of 35 passed. Nothing else was
  red, so no fix was needed.
- Typecheck at eb94980: exit 0. `biome check`: exit 0 (31 warnings, pre-existing).
- The whole suite at this step's head: section 5.

## 2. O35 (Q162): WebGPU here, main against head

### Same commands, same counts (heavy lock, 4 CPUs, the container's default browser)

| check                                                                          | main 4c712d2                                                        | head                                                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ordo/renderer golden:compositor --case scaled-opaque`, 5x each | 5 of 5 exit 1: "Error: uploads did not settle", compositor none     | 5 of 5 exit 1: "WebGPU acquired but its frame differs from Canvas 2D on 100.0% of the background" |
| e2e pptx-text :83, `--repeat-each=5 --retries=0`                               | 0 of 5 failed                                                       | 0 of 5 failed                                                                                     |
| the same, pinned `taskset -c 0,1` (GateFix1's condition), 2 blocks of 5 each   | 5 of 10 failed (4 + 1), all "Expected: \"webgpu\" Received: \"2d\"" | 3 of 10 failed (2 + 1), all the same message                                                      |

Main's golden has no `--case` (it ran every case) and no "frame differs" check (added at db3f00f), so it fails
earlier, on the same cause: its WebGPU side never settles. Main shows the same WebGPU behaviour, and on 2 CPUs the
same pptx-text message at least as often as the head.

### The cause (found on the way; environment)

The container's `chromium_headless_shell-1243/.../chrome-headless-shell` is a wrapper script, not Playwright's
download. Among other edits it removes `--use-angle=swiftshader` (and `--use-gl=...`) from the launch unless
`CHROMIUM_KEEP_GL_SWITCHES=1`, and it starts a Chromium 158 build unless `CHROMIUM_HEADLESS_SHELL=playwright` (which
starts the downloaded 153, CI's). CI's job log for 4c712d2 downloads Chrome for Testing 153.0.8010.12 and passes the
flag through. Same commands with the wrapper told to behave (each 5x per side, heavy lock):

| variant                                | golden main | golden head | pptx-text main | pptx-text head |
| -------------------------------------- | ----------- | ----------- | -------------- | -------------- |
| K: keep GL switches (158)              | 5 of 5 pass | 5 of 5 pass | 5 of 5 pass    | 5 of 5 pass    |
| KP: keep GL switches, Playwright's 153 | 5 of 5 pass | 5 of 5 pass | 5 of 5 pass    | 5 of 5 pass    |
| P: Playwright's 153, switches dropped  | 5 of 5 fail | 5 of 5 fail | 1 of 5 failed  | 0 of 5 failed  |

K pinned to CPUs 0,1 (GateFix1's condition), pptx-text :83 x5 per side, 09:28-09:31Z: main 0 of 5, head 0 of 5
failed (against 5 of 10 and 3 of 10 without the flag).

So the dropped `--use-angle=swiftshader` is the cause, on main and head alike. Not a B1 regression.

### What was built (O35's "main shows it" branch)

- **Void pattern** (docs/design/29-b1/gate/gate-plan.json, compositor reason): exactly
  `Expected: "webgpu"\nReceived: "2d"` and `WebGPU acquired but its frame differs from Canvas 2D on \d+\.\d% of the
  background`. `voidReason` now matches with the report's colour codes removed (Playwright's JSON report keeps them:
  `Expected: \u001b[32m"webgpu"\u001b[39m`).
- **Tier 2 re-run** (gate.mjs `mutChunk`, `baselineVoid`): the runner now saves a non-green baseline's report at
  `test-results/mutate-baseline/<id>.json` (tools/mutate.mjs). A mutation whose baseline's every failed test is a
  listed void reason is recorded `void` and run again alone, once; a second void, or more than the Q134 cap, stops
  the gate. `status` counts it as a void of tier 2, not a failure.
- **ab44-ab47 under `--all`**: a per-patch header line `Baseline: expected` that the runner honours. The baseline
  still runs; it is judged by the tests the Expect lines name (each must be in the clean run's report and pass), not
  by the exit code or the run's other specs ("the run" fails without WebGPU). An Expect that names no test of the
  clean run, or a named test already red, stops before the patch. Any other `Baseline:` value is a runner error. The
  four headers carry the line and no longer prescribe `--no-baseline`.
- **PR draft**: release-notes-draft.md, new section "Decided by CI, not in the build container".

### Red first

- tools/mutate.runner.test.ts, five new cases (08:53:36Z) on the old runner: 3 failed, 18 passed:

  ```
  × 'Baseline: expected': the baseline runs and judges only the named tests; red under --all
    AssertionError: expected '\nid\tverdict\tseconds\tdetail\nx\ter…' to match /^x\tred\t/m
  × 'Baseline: expected': an Expect line that names no test of the clean run stops before the patch
  × a Baseline line other than "expected" is a runner error
    AssertionError: expected 'mutation x: baseline is not green (al…' to match /Baseline/
  ```

  The two that passed on the old runner (a plain baseline red outside its Expect lines; a named test already red)
  are guards of behaviour that already held: the old runner refused every non-zero baseline.
- "a baseline that is not green leaves its report for the gate" (09:04:23Z, old runner): `AssertionError: expected
  false to be true`. Green after: tools 360 of 360.
- docs/design/29-b1/gate/gate.test.mjs (`node --test`), new file: red first with the O35 messages not void (`+ null
  - 'compositor'`) and judgePlaywright giving `fail`; then `SyntaxError: ... does not provide an export named
    'baselineVoid'`; then status counting the void as a failure (`1 !== 0`). Green: 7 of 7.

### The real mutations

`pnpm mutate --all --grep '^ab4[4-7]$'` at the head (clean tree, heavy lock): every baseline ran (8 "WebGPU
unavailable" lines: 4 clean, 4 mutant) and

```
ab44	red	4	red, 1/3 failed, every Expect matched
ab45	red	4	red, 1/3 failed, every Expect matched
ab46	red	5	red, 2/4 failed, every Expect matched
ab47	red	4	red, 1/3 failed, every Expect matched
exit 0
```

## 3. O36 (Q163): split-full :220 (g)

### Diagnosis

The failure is `expect(loads).toBe(2) Received: 1` at :237, after `fetches == 2` passed: the live view came up, but
without a reload. A probe page (a module whose first fetch is aborted, then `import()` twice in one document):

```
version 158.0.8127.36  ["fail Failed to fetch dynamically imported module: …","ok 42"] fetches 2
version 153.0.8010.12  ["fail Failed to fetch dynamically imported module: …","fail Failed to fetch …"] fetches 1
```

The container's Chromium 158 fetches a failed dynamic import again; Playwright's pinned 153 (CI's) keeps the failure,
as the product's comment says. So on 158 the gate's Retry succeeds by its own import and does not reload, which is
the right product behaviour there. The old (g) passes 5 of 5 on 153 here (`CHROMIUM_HEADLESS_SHELL=playwright`),
and in CI's job log for 4c712d2. The cause is the test's assumption about the browser, not the product.

### Fix (test, failing-first)

(g) measures, in the browser it runs in, whether a failed import is fetched again (`refetchesFailedImport`, its own
context and routed origin; the probe's two answers are checked whole), and expects exactly one path: `loads == 2`
(a reload) where the failure is kept, `loads == 1` (Retry's import) where it is fetched again; `fetches == 2` and
the live view in both. Nothing else changed; pages.ts's comment now names the Chromium versions.

- Red: the old (g) on 158, 5 of 5 (Integrate) and again 08:59:26Z ("Expected: 2 Received: 1").
- Red: the new (g) under a temporary product mutation, Retry always reloads (no import first), on 158:
  "Expected: 1 Received: 2".
- Red: the new (g) under a temporary product mutation, Retry never reloads, on 153: `expect(locator).toBeVisible()
  failed` (the live view never shows). On 158 that mutation stays green, as it should: no reload is needed there.
- Both mutations were rebuilt, reverted and rebuilt (`build clean 0`), and the tree was clean after.
- Green at 7866598 (the test as committed; heavy lock, 09:18-09:19Z): (g) 5 of 5 on 158 and 5 of 5 on 153; the whole
  spec 7 of 7 on 158 and 7 of 7 on 153.

## 4. Runs

| run                                                  | time (UTC)         | lock, CPUs           | result                                                                                                                                           |
| ---------------------------------------------------- | ------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| whole unit suite, eb94980                            | 08:47:44-08:56:10Z | heavy lock, 4        | 7954 passed, 2 failed (O18 pair)                                                                                                                 |
| O18 pair alone                                       | 08:56:33-08:57:05Z | heavy lock, 4        | 35 of 35                                                                                                                                         |
| typecheck, lint, eb94980                             | 08:48:51-08:52:32Z | 2,3 nice 19          | exit 0, exit 0 (31 warnings)                                                                                                                     |
| builds main and head                                 | 08:55-08:57Z       | heavy lock           | exit 0 each                                                                                                                                      |
| golden 5x main/head, alternating                     | 08:57-08:58Z       | heavy lock, 4        | 5/5 fail each (section 2)                                                                                                                        |
| pptx-text :83 x5 main, head                          | 08:57-08:59Z       | heavy lock, 4        | 5 passed each                                                                                                                                    |
| probe 158 and 153; split-full (g) old, trace         | 08:59Z             | heavy lock           | section 3                                                                                                                                        |
| old (g) x5 on 153                                    | 08:59-09:00Z       | heavy lock           | 5 passed                                                                                                                                         |
| KP, K, P golden 5x and pptx-text x5 per side         | 09:00-09:13Z       | heavy lock, 4        | section 2 table                                                                                                                                  |
| pptx-text pinned 0,1, 2 blocks of 5 per side         | 09:13-09:18Z       | heavy lock, CPUs 0,1 | main 4+1, head 2+1 failed                                                                                                                        |
| new (g) x5 158 and 153, mutations M1/M2 (build each) | 09:00-09:04Z       | heavy lock           | section 3                                                                                                                                        |
| `pnpm mutate --all --grep '^ab4[4-7]$'`              | 09:05Z             | heavy lock, 4        | 4 red, exit 0                                                                                                                                    |
| split-full whole and (g) x5, 1d760ef (pre-fixup)     | 09:05-09:06Z       | heavy lock, 4        | 7 passed; 5 passed                                                                                                                               |
| tools and apps/operator unit tests, typecheck, lint  | 09:06-09:17Z       | 2,3 nice 19          | 2148 of 2148; typecheck found TS2307 in the new probe and lint a format line, both fixed in their commits before any push (exit 0, exit 0 after) |
| (g) x5 and whole spec on 158 and 153, 7866598        | 09:18-09:19Z       | heavy lock, 4        | 5, 7, 5, 7 passed                                                                                                                                |

The pptx-text runs against the head's dist overlapped in time (never in the lock) with the M1/M2 builds of section 3
only through 09:04Z; those mutations touch `retryOrReload` alone, which pptx-text never calls.

## 5. Whole suite at the head

At 7866598 (this step's code; the notes commit after it changes docs only), alone under the heavy lock, 4 CPUs,
09:19:45-09:28:08Z: 626 of 626 files, 7962 passed, 1 skipped, 0 failed (O18's pair passed in it). Typecheck exit 0
and `biome check` exit 0 (31 warnings, pre-existing) at 7866598 (09:13-09:17Z).

## Open items

None of this step's.

## Asks

- (non-blocking; before the next gate start; orchestrator or owner) The container's Chromium wrapper drops
  `--use-angle=swiftshader` (and runs a 158 build, where CI runs Playwright's 153). With `CHROMIUM_KEEP_GL_SWITCHES=1`
  the compositor golden and pptx-text :83 pass 5 of 5 on main and on the head, so the WebGPU checks could be judged
  here instead of voided. Should the gate export `CHROMIUM_KEEP_GL_SWITCHES=1` (and possibly
  `CHROMIUM_HEADLESS_SHELL=playwright`, CI's 153) for tiers 1-3 and the mutation sweep? It changes the local browser:
  the wrapper notes that SwiftShader drawing costs more CPU, so the timing tiers 4-5, measured without it, would keep
  today's launch. Not applied here: O35 says void and CI decides, and that is what was built.
