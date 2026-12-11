# Answers21: O64 (units-live :192 under the O18 rule in tier 3) and O65 (arm I's mutation lines without the switch)

Worktree /home/user/wt/Answers21, branch b1r/Answers21 from origin/claude/gallant-cray-w126y8 at 6f6a907. The mutation
runs used a second worktree, /home/user/wt/Answers21-mut, a clean detached checkout of cb52a85. APP_VERSION unchanged
(0.12.5). No product code or test bound changed. Nothing was skipped, loosened or voided. Raw logs are in the
scratchpad, under a21/: `gate-red-stubs.txt`, `red-A.txt`, `red-B.txt`, `red-C.txt`, `gate-green.txt`, `wide.txt`,
`harness/`, `mut/<id>.log`, `mut/summary.txt`, `tc.log`, `lint.log`, `tools.log` and `unit.log`. None of them are
committed.

## O64: units-live.spec.ts:192 in tier 3

The test is named once, in gate-plan.json `raceRerun`, by its file and exact title:

- file: `units-live.spec.ts`
- title: 'a GO to a slide not prepared, or 50 ms after its arm, flips at once and its line art fades in'
- tiers: `[3]`

It is not named by pattern. A gate.test.mjs case checks that the title is the one declared at the spec's line 192.

docs/design/29-b1/gate/gate.mjs:

- **`raceTest(o, tier)`** returns the named test only in one case: a judged run of a plan tier has outcome `fail`,
  exactly one failed test, and that test is the named one (status `unexpected`, retries 0) with no void. Every other
  test then passed, or was skipped as the item allows (judgePlaywright makes an unallowed skip an `error`). Otherwise
  it returns null. Null covers:
  - a different test failing alone
  - :192 failing together with another test, or with a void
  - an `error` outcome
  - a pass
  - any other tier
  - a title that differs at all (another describe path, a suffix, another file)
- **`raceRerunCmd(cmd, t)`** is the item's own command, so its flags, project, reporter and `--retries=0` are kept,
  plus `e2e/units-live.spec.ts -g ' units-live\.spec\.ts <escaped title>$'`. Playwright matches `-g` against
  'project file title'. The leading space and the `$` make the name exact. A gate.test.mjs case runs Playwright's own
  listing of the re-run command at this head, and it lists that one test and nothing else.
- **`raceVerdict(t, report, exit)`** reads the re-run:
  - `pass` only when the report has exactly that one test, it passed, and the exit was 0.
  - `fail` when that test failed.
  - `error` otherwise: no report, another test or more than one, or a non-zero exit with the test passed.
- **tier3Item.** After judging, when `raceTest` names the test:
  - It prints `GATE: O64 t3 <item>: first run: <file > title> failed alone (<n> of <m> passed): <error>`.
  - It prints the re-run's switch line.
  - It re-runs the test under the heavy lock, with the first run's environment (`wide` as the first run had it, the
    same tier) and its own JSON report `<base>-o64.json`.
  - It prints `GATE: O64 t3 <item>: re-run alone: <file > title> passed|failed|error (exit, min, log)`.
  - It adds the re-run's minutes to the run's.
  - It writes one run-end with outcome = the re-run's verdict, `cause`, and
    `o64: { test, first, rerun: { outcome, exit, min, log, ... } }`. The first failure also stays in `failed`.
  - Only a `fail` or `error` re-run stops (`blocking-fail` or `error`, as before).
  - The run-end is written after the re-run. If the driver is interrupted in between, the item has no run-end, and on
    resume it runs again in full. It is never taken as decided half-judged.

Driver path exercised end to end (scratchpad a21/harness, 01:21Z): a throwaway git repo, a scratch copy of gate.mjs
exporting tier3Item, a fake Playwright command writing a JSON report, and its own ledger and lock. Four cases:

| first run                       | re-run | result                                                                                       |
| ------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| :192 alone fails                | passes | `RESULT null` (item passes); run-end outcome `pass`, `o64.rerun.outcome: pass`; both printed |
| :192 alone fails                | fails  | `GATE STOP tier 3 e2e-fail #0: blocking-fail`, `o64.rerun.outcome: fail`; both printed       |
| :192 and another test fail      | none   | `GATE STOP ... blocking-fail ... "cause":"2 failed"`                                         |
| another test fails, :192 passes | none   | `GATE STOP ... blocking-fail ... "cause":"1 failed"`                                         |

The re-run's argv was `["e2e/units-live.spec.ts","-g"," units-live\\.spec\\.ts a GO to ... fades in$"]`, and its
switch line was `CHROMIUM_KEEP_GL_SWITCHES=1 on`, as the first run's was.

PR draft (release-notes-draft.md, 'Decided by CI'): units-live :192 is listed as main's race with O29's counts and
GateFix12's:

- O29, 2 pinned CPUs: head 25 of 40 and main 31 of 40.
- GateFix12, 4 CPUs, alone with the gate's flags: main 1 of 20, head 0 of 20.
- Epoch 12's one failure in tier 3.
- How O64 judges it.

The bound and the lead are unchanged.

## O65: arm I's 1080 mutation Run lines without the switch

gate-plan.json `mutationSwitchOff.tests` names
`prerender.spec.ts > arm I: no live job waits behind picture work (real decodes, jumps in pairs)`. Its name has the same
'spec file > title' form as O61's listing.

gate.mjs:

- `listedIn` parses Playwright's JSON listing once. `taggedIn` (O61) and the new `o65In` both read from it.
- `listingOf`, `wideTitles` and `o65Titles` list a command's own selection.
- `mutRunLines` (now exported) lists each Run line once and reads both the tag and the O65 names.
- `mutRunEnv(runs, wideOf, tier, o65Of)` gives MUTATE_RUN_ENV `{CHROMIUM_KEEP_GL_SWITCHES: null}` to a Run line that
  is 3840 (O61) or selects a named test (O65). This applies in tiers 1-3 only, so tier 0's m11 sample is unchanged.
- `switchLine(name, tier, wide, o65)` prints `off (O65: arm I's 1080 mutation Run line: <test>)`.
- The chunk's ledger `runLines` record `o65`.
- Tier 3's suites do not read O65: picture-arms keeps the switch for its arm I test, as O65 names only the mutation
  Run lines (ask 1).

`node docs/design/29-b1/gate/gate.mjs wide` at cb52a85 (01:22Z, scratchpad a21/wide.txt): 37 lines, 28 on, 9 off. The
off lines:

- O61, as before: t3 e2e-chromium-3840, t3 picture-arms-3840, gf11c, gf11f, m17, m18e's arm Q2 line, o33.
- O65, new: m14e and m26, each `CHROMIUM_KEEP_GL_SWITCHES off (O65: arm I's 1080 mutation Run line: prerender.spec.ts >
  arm I: no live job waits behind picture work (real decodes, jumps in pairs))`.

Every other line is unchanged from Answers20's table.

### The two mutations with the driver's tier-2 environment

The environment came from the driver's own selection (scratchpad a21/mutenv.mjs): `mutRunLines([id], 2, wt)` for the
spec, then `runEnv(process.env, { ...PLAN.mutations.env, MUTATE_RUN_ENV }, 2)`. The process had
`CHROMIUM_KEEP_GL_SWITCHES=1` (`GL=1` in each log), and the runner unset it for the arm I Run line (`MUTATE_RUN_ENV
unsets CHROMIUM_KEEP_GL_SWITCHES`). That applied to both the baseline and the mutant run. Each `pnpm mutate <id> --run`
ran once, under `flock /dev/shm/b1/heavy.lock`, Run lines pinned `taskset -c 0,1` by the patch.

| id   | UTC               | baseline (clean tree, switch off)                                                                    | mutant                                                                                                                                                                                                                      |
| ---- | ----------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| m14e | 01:23:13-01:25:30 | passed 16.5 s; causal check ok, 41 waits, max 10.4 ms, max offender overlap 0.0 ms; bitmaps balanced | `m14e run 1 1/1 red, 1/1 failed, every Expect matched`; `causal check (Q115.a) FAIL: ... max 109.8 ms ... 10 with picture work running ... max offender overlap 109.6 ms` (I-FAIL form=causal, waits 20-110 ms)             |
| m26  | 01:25:31-01:27:41 | passed 16.1 s; causal check ok, max 13.0 ms, overlap 0.0 ms; bitmaps balanced                        | `m26 run 1 1/1 red, 1/1 failed, every Expect matched`; `bitmaps render {"created":20,"received":73,"closed":7,...}: FAIL (render: 66 bitmaps open by the counters, 3 held)` (its stated reason; the causal check stayed ok) |

Both exited 0: `mutation <id>: red as expected, reverted`. m26 started at load 20.06, after m14e's builds and with this
step's own niced tools tests on CPUs 2 and 3. Its baseline passed all the same.

## Failing first

| change                                     | red first                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 11 new gate.test.mjs cases (`node --test`) | Against stubs (`raceTest` null, `raceRerunCmd` the bare command, `raceVerdict` always `fail`, `o65In` [], plan keys absent), 9 were `not ok` (40, 41, 43-49), for example: 43 `actual: "... --reporter=list,json"` without the file and `-g`; 48 `actual: 'GATE: t2 m14e Run "x": CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)'`; 49 m14e's real line `expected: 'off' actual: 'on'`; 40 and 46 `Cannot read properties of undefined (reading 'tiers'/'tests')`. |
| 42 'any other failure stops as before'     | Green on the stubs, so it was shown red by mutations of the finished code. A: `raceTest` re-runs any single failure, giving `not ok 3 ... a different test failing alone ... expected: ~` (red-A.txt). B: :192 is re-run when it fails with another test, giving `not ok 3 ... together with another test` (red-B.txt).                                                                                                                                                  |
| 50 'tier 3 suites keep O61 only'           | Mutation C: tier3Item adds `o65Titles(cmd)` to `wide`, giving `not ok 5 - O65: tier 3's suites keep O61's selection only` (red-C.txt).                                                                                                                                                                                                                                                                                                                                   |

Green after: `# pass 50 # fail 0`. The mutations were temporary edits, restored from a saved copy, and never committed.

## Checks

| what                                               | when (UTC)              | where                         | result                                    |
| -------------------------------------------------- | ----------------------- | ----------------------------- | ----------------------------------------- |
| `node --test docs/design/29-b1/gate/gate.test.mjs` | before each push        | CPUs 2,3, nice 19             | 50 pass, 0 fail                           |
| `pnpm typecheck`                                   | 01:23-01:24Z at cb52a85 | CPUs 2,3, nice 19             | exit 0                                    |
| `pnpm lint`                                        | 01:24-01:26Z at cb52a85 | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)           |
| `biome check docs/design/29-b1/`                   | before each push        |                               | clean                                     |
| `npx vitest run tools/`                            | 01:26-01:28Z at cb52a85 | CPUs 2,3, nice 19             | 48 files, 748 passed                      |
| whole unit suite (`pnpm test`)                     | 01:30-01:48Z at 376c9cb | heavy lock, CPUs 2,3, nice 19 | 636 files, 8101 passed, 1 skipped, 1083 s |

An earlier whole-suite run at 01:29Z did not finish: its log ends after one test file's stderr with `ELIFECYCLE`, and
no test is reported failed in it. It stopped before its summary, for a reason the log does not show. It was rerun in
full above, and it passed.

## Open items

None of this step's plan items are open. The gate's epoch 13 (O66) is the next step.

## Asks

1. (not blocking) O65 names arm I's mutation Run lines (m14e, m26), and the driver does just that. Tier 3's
   picture-arms suite also runs arm I at 1080, and it keeps the switch because the suite is 1080. That is where
   Answers20 measured arm I's causal check failing 2 of 11 times. Should picture-arms run arm I without the switch too?
   For example, a third tier-3 part like O61's 3840 split. Or does it stay as it is, so that epoch 13 can stop there?
