# GateFix1: the tier 2 input stop (hubops-record) (2026-12-07)

Worktree /home/user/wt/GateFix1, branch b1r/GateFix1, from origin/claude/gallant-cray-w126y8 at 61cca50.

## Diagnosis

The gate stopped at tier 2 before any run (ledger: `gate-start` and `stop`, both 02:51:10Z; no run record, so no flip
ring or trace applies). The cause is the input check: `tools/mutations/hubops-record.patch` (0b4b0f1) had one Run line
and no Expect line. `pnpm mutate --all` refuses that.

The Run line was also wrong in two other ways:

- It ended in prose after the closing quote: `...'; then rebuild the hub (pnpm --filter @ordo/hub build)`. The runner
  spawns without a shell, so `;`, `then`, `rebuild`, ... became extra argv words of `sh -c` (`$0`, `$1`, ...). The
  "rebuild after" step never ran. The mutated hub dist stayed in apps/hub/dist after the revert. `treeSha` cannot see
  it, because dist is untracked.
- It ran `sh -c`, so no JSON report reached the runner. `--learn` could not have written Expect lines from it.

Why the unit suite let it in: `tools/mutate.test.ts` checked that a Run exists and that Expect lines compile. It did not
check what `--all` refuses (a Run with no Expect), or a Run that is not one command.

## Fix (50200fa)

- hubops-record header:
  - `Build: pnpm -s build`: the operator's import worker and the hub both plan records, so every app is built with the
    mutation and rebuilt after the revert. This is what the prose meant to do.
  - Two Runs, one per spec, each `pnpm -s exec playwright test <spec> --project=chromium --retries=0 -g ...
    --reporter=list,json`.
  - One Expect line per Run, written by `--learn`.
- tools/mutate.test.ts, new case "every Run has an Expect line and is one command (no shell operator outside its
  quotes)": the line after each Run must be an Expect line, and the Run with its quoted parts removed must not contain
  any of `; & | ( ) < >`.

## Red first (02:59Z, CPUs 2,3, nice 19)

New case on the old patch:

```
× B1 mutations > every Run has an Expect line and is one command (no shell operator outside its quotes)
AssertionError: hubops-record.patch: the Run "Run: pnpm mutate hubops-record -- sh -c '...'; then rebuild the hub (pnpm --filter @ordo/hub build)" has no Expect line: expected '' to match /^Expect: /
Tests  1 failed | 337 skipped (338)
```

Old patch with a temporary `Expect: x` inserted, so the second assertion runs (restored right after, from a copy):

```
AssertionError: hubops-record.patch: a shell operator outside the quotes of "Run: pnpm mutate hubops-record -- sh -c '...'; then rebuild the hub (pnpm --filter @ordo/hub build)": expected 'Run: pnpm mutate hubops-record -- sh …' not to match /[;&|()<>]/
```

Green after the fix: tools/mutate.test.ts 338/338.

## The mutation, red for its stated reason (heavy lock, CPUs 0,1)

- `pnpm mutate hubops-record --learn --no-baseline`, 02:59:22-03:00:34Z, exit 0. Both Runs went red on the record line:
  - run 1, pptx-tables :327: `expect(slides.map((s) => s.prerender)).toEqual([undefined, undefined])` at :123,
    "- undefined, - undefined" against the records it got;
  - run 2, pptx-text :83: "Error: browser ... Received: {"live": [], "why": []}" at :134
    (`prerender ... toBeUndefined()`). This line comes before the WebGPU line at :157, so under the mutation the test
    always stops on the record.
- `pnpm mutate --all --grep '^hubops-record$'` (what the gate runs), clean tree at 50200fa, 03:00:51-03:02:31Z, exit 0.
  Both baselines passed (pptx-tables 11.6s, pptx-text 10.1s):

  ```
  hubops-record	red	100	red, 1/1 failed, every Expect matched; red, 1/1 failed, every Expect matched
  ```

  No `.applied` lock afterwards, and the tree was clean.

## Environment risk found on the way (not a fix; see asks)

pptx-text's clean baseline is intermittently red in this container. It fails on its WebGPU line (:157, "Expected:
\"webgpu\" Received: \"2d\""), after its record lines pass:

| run                                      | time (UTC)         | baseline result                                       |
| ---------------------------------------- | ------------------ | ----------------------------------------------------- |
| first baseline                           | 02:57Z             | 1 of 1 red                                            |
| `--all` baseline                         | 03:00Z             | 1 of 1 green                                          |
| `--repeat-each=5` (heavy lock, CPUs 0,1) | 03:02:37-03:04:06Z | 2 of 5 red (repeats 2 and 4), both "Received: \"2d\"" |

The trace has no console message about the compositor. This failure is the same family as the gate notes' ab44-ab47
finding (WebGPU here does not hold up). The gate's `compositor` void pattern does not match "Received: \"2d\"". So
the tier 2 sweep can error on hubops-record run 2 ("baseline is not green"), about 3 times in 7 here. Tier 3's
pptx-text can fail the same way. I did not loosen or split the test.

## Lens 4 (test honesty) review of this fix

1. **Patch applies and goes red for the stated reason.** It applies (`git apply --check`, unit case). Both Runs are
   red on the record assertions quoted above, not on a timeout, a compile error or WebGPU. The Expect lines match test
   names only. That is enough for run 2, because the record check comes before the WebGPU check in the same test, and
   the mutation makes the record check fail deterministically. The baseline guard keeps out an environment-red tree.
2. **Assertion vs claim.** Claim: "a patch that `--all` would refuse, or whose Run is not one command, fails the unit
   suite."
   - The Expect half holds: `--all` needs at least one Expect per Run, and the case requires the next line to be one.
     That is stricter, because the runner would also accept an Expect after an intervening Build line. All 334
     patches pass.
   - The weakest passing program for the second half: trailing prose made only of words, with no operator (for
     example `'...' then rebuild`), passes the check and still becomes argv words. Plain words cannot be told apart
     from real arguments without knowing each command, so this check is partial.
   - The runtime side covers the rest. A wrong Run either fails its baseline or gives a report whose failed names do
     not match the Expect lines, and `--all` reports that as error or GREEN.
   - Not a blocker. Recorded as a known limit.
3. **No loosening.**
   - No test, bound, retry or tolerance changed.
   - The unit check only got stricter.
   - The mutation still guards both specs. It is not cut down to the spec that is green here.
   - The old single Run, which never rebuilt after the revert, is replaced by a Build line that rebuilds after the
     revert too.
4. **Labels.** The header says that run 2 cannot be judged where WebGPU is not acquired.

Verdict: PASS, with the known limit in item 2 and the environment risk above.

## Runs

| run                                        | time (UTC)         | lock and CPUs        | result                                                                                                                                                                  |
| ------------------------------------------ | ------------------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| build                                      | 02:57:10Z          | heavy lock           | 21.7s, exit 0                                                                                                                                                           |
| baseline, both specs                       | 02:57:34-02:58:13Z | heavy lock, CPUs 0,1 | pptx-tables pass, pptx-text fail (WebGPU)                                                                                                                               |
| learn                                      | 02:59-03:00Z       | heavy lock, CPUs 0,1 | as above                                                                                                                                                                |
| `--all --grep`                             | 03:00-03:02Z       | heavy lock, CPUs 0,1 | red                                                                                                                                                                     |
| pptx-text x5                               | 03:02-03:04Z       | heavy lock, CPUs 0,1 | 3 of 5 pass                                                                                                                                                             |
| typecheck, `biome check`; tools unit tests | 03:05-03:08Z       | CPUs 2,3, nice 19    | typecheck exit 0, lint exit 0 (31 warnings, pre-existing), tools/mutate.test.ts 338/338; the whole unit suite (started 03:08:40Z) had not finished when this was pushed |

## Open items

None of this step's.

## Asks

- (non-blocking for this step; needed before the next gate start; orchestrator or owner) pptx-text :83 fails its
  WebGPU line ("Received: \"2d\"") in 2 of 5 clean runs here. The same holds for hubops-record run 2's baseline under
  `pnpm mutate --all` and for tier 3's pptx-text. This decision goes with the gate notes' ab44-ab47 ask (WebGPU in this
  container). Options:
  - (a) add "Expected: \"webgpu\" ... Received: \"2d\"" on a `renderer=webgpu` window to the Q134 compositor void
    pattern for tier 3, and have the tier 2 driver re-run a baseline that failed only by that pattern;
  - (b) mark pptx-text and hubops-record run 2 as CI-only, run where WebGPU works;
  - (c) find why the output falls back to 2d here first (a diagnosis step).
