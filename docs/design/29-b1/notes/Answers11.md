# Answers11: O37 (Q164), O39, O40 (2026-12-07)

Worktree /home/user/wt/Answers11, branch b1r/Answers11, from origin/claude/gallant-cray-w126y8 at 331333c. Commits:
3f4f32f (O37 switch, its unit tests, arm L's hooked window), bccd388 (fx4 Run on 4 CPUs), f9980bb (O39 gate env),
abced83 (O40 tier 6 plan, arm N 3840 in tier 5), 6543f55 (PR draft known limit). This file was not written by the
earlier continuation; the red-first runs below were redone at 6543f55 by this continuation (times from `date -u`).
O38 (stale stays lost) needed no code: `hookedStandinHolds` never moves a stale GO out of the blocking list (unit
test case GO 5).

## O37 (Q164): arm L's hooked window

- `e2e/reportonly.ts`: `hookedStandinHoldBlocks(cpus)` (4 or more: blocking) and `hookedStandinHolds(arm, gos, cpus,
  boundMs)`. Below 4 CPUs a lost GO is report-only only when it is `late`, shown by its stand-in, and its hold's one
  and only reason is the hold over 183.3 ms. Stale (O38), unseen, a late picture, a hold that also has a late give-up
  timer, and O22's stand-in replacement still block on every CPU count. Every stand-in hold is printed against the
  bound, with `[report-only, O37]` on the ones excused. Guidance 58 rule #1 untouched (no give-up code changed).
- `e2e/prerender-arms.ts` arm L hooked window: failures use `holds.blocking` (was `c.lost`); the hold lines are
  printed; CPU count from `availableParallelism()` (affinity-aware, so `taskset -c 0,1` gives 2). Arm L's other
  windows are unchanged.
- Red first (18:45:52Z, `hookedStandinHoldBlocks` temporarily `cpus >= 0`, i.e. blocking everywhere):

  ```
  × ... > blocks at 4 CPUs and more, and is report-only below
  AssertionError: expected [ true, true, true, true, true ] to deeply equal [ false, false, false, true, true ]
  × ... > on 2 CPUs only a stand-in hold over the bound and nothing else is report-only; each hold is printed
  AssertionError: expected [] to deeply equal [ 1, 2 ]
        Tests  2 failed | 11 passed (13)
  ```

  Restored: 13 passed (13).
- Mutation fx4's Run is `taskset -c 0-3` (bccd388). `CHROMIUM_KEEP_GL_SWITCHES=1 pnpm mutate fx4 --run` under the
  heavy lock, not niced, 18:46:10-18:50:33Z, affinity mask f checked on the playwright process:
  - clean baseline: `1 passed (1.8m)`; hooked window `arm L hook: stand-in holds against 183.3 ms on 4 CPUs:
    BLOCKING; 0 of 13 over, 0 reported only`, holds 151.2-168.2 ms, `clock schedMs max 0.0 p50 0.0 over 14 GOs,
    rttMs 1`.
  - mutated: `arm L hook: 13 GOs shown only by their stand-in (off: 0); stand-in replaced within 2000 ms while live:
    FAIL (1)`, `arm L: FAIL (fail)`, and `fx4 run 1 1/1 red, 1/1 failed, every Expect matched`; `mutation fx4: red
    as expected, reverted`.
- PR draft (`release-notes-draft.md`) lists the 2-CPU tail (185.0 and 189.6 ms, 2 of 11 clean runs after 50dd1f5)
  as a known limit.

## O39: the gate runs Chromium with CHROMIUM_KEEP_GL_SWITCHES=1

- `gate-plan.json` `env: { CHROMIUM_KEEP_GL_SWITCHES: "1" }` (with `envAbout`); `gate.mjs` `runEnv` (caller env, then
  the plan's, then the run's) used by `exec`; `envLine()` printed at every start, naming the O35 void patterns kept
  as a backstop; each void printed (`GATE: void (O35 backstop) ...`) in tier 2 and tier 3; `gate-start` records env.
- Red first (18:45:58Z, the plan's `env` line deleted), `node --test docs/design/29-b1/gate/gate.test.mjs`:

  ```
  not ok 8 - O39: the plan sets CHROMIUM_KEEP_GL_SWITCHES=1 and every run gets it, over the caller environment
  not ok 9 - O39: the start line names the browser setting and the O35 void patterns kept as a backstop
    actual: 'GATE: runs with  (O39); void patterns kept as a backstop (O35): browser-crash, compositor, hub-start'
  # pass 9
  # fail 2
  ```

## O40: the print-only tier 6 against O32/O34

Checked: O32 makes J, K, L (and N's lateness) at 3840 report-only on every CPU count and hub; O34 makes arm N's
3840 memory gate block at 950 MB. The plan had tier 6 as a bare note. Now tier 6 (evidence, not in
`blockingTiers`, pinned 0,1) runs `arm [JKL] 3840: ` on both hubs with rule `print`; arm N at 3840 is in blocking
tier 5 (`N-3840-nolo`, `N-3840-lo`, rule `zero`), its lateness printing REPORT-ONLY inside the test. The gate
driver itself runs tiers 1-3 and times tiers 4-5 (tier 0); executing tier 6 is unchanged (evidence after the gate).

- Red first (18:46:02Z, gate-plan.json from f9980bb, i.e. before abced83):

  ```
  not ok 10 - O40: tier 6 is print-only and runs J, K and L at 3840 on both hubs; no blocking tier runs them
    error: "Cannot read properties of undefined (reading 'length')"
  not ok 11 - O40: arm N at 3840 (its memory gate at 950 MB, O34) runs in a blocking tier on both hubs, rule 'zero'
  # pass 9
  # fail 2
  ```

  Restored: `# pass 11`, `# fail 0`.

## Checks at 6543f55 plus this file

| what                                 | when (UTC)         | where                         | result                                                           |
| ------------------------------------ | ------------------ | ----------------------------- | ---------------------------------------------------------------- |
| `pnpm typecheck`                     | 18:50:45-18:53:40Z | CPUs 2,3, nice 19             | exit 0                                                           |
| `pnpm lint` (`biome check .`)        | same               | CPUs 2,3, nice 19             | exit 0 (31 warnings, pre-existing)                               |
| `node --test .../gate/gate.test.mjs` | 18:46Z             | CPUs 2,3, nice 19             | 11 of 11                                                         |
| whole unit suite (`pnpm test`)       | 18:53:44-19:12:57Z | heavy lock, CPUs 2,3, nice 19 | exit 0; 626 files, 7970 passed and 1 skipped (the existing skip) |

## Open items

None of this step. The 2-CPU hold tail is a known limit by O37, not an open item.
