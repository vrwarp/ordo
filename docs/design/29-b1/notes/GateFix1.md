# GateFix1, second run: ab5 stayed GREEN in tier 2; c1au found stale by a full unit sweep (2026-12-07)

Worktree /home/user/wt/GateFix1, branch b1r/GateFix1, rebased on origin/claude/gallant-cray-w126y8 at 3276bf4.

## Diagnosis

Ledger (gate scratchpad ledger.jsonl), 10:20:09Z, code key 54f353d82331cd9f, head 68d3b51, chunk mut-unit-02:
`"id":"ab5","verdict":"GREEN","seconds":3,"detail":"stayed GREEN"`, then `stop` with reason `mutation-green`. The
other 59 ids judged were red with every Expect matched. Unit only: no flip ring or trace is involved.

Confirmed the gate notes' diagnosis at 3276bf4. ab5 changes the stand-in branch of `CueFlips.flipCue`
(packages/renderer/src/cue-flip.ts:354, the guard that cancels an older cue's pending real flip). Its only test,
cue-flip.test.ts:508, sends cue 2's expectFlip with `go: 2`. Since 6d85fde, a GO's expectFlip runs `dropOlder`, and
that already cancels cue 1's pending flip of 'A'. So `ls.flipPending` is false when the stand-in flip arrives, and
the test passes with or without the guard. The guard is still reachable in two ways:

- after an arm's expectFlip (`go: 0`, apps/output/src/picture-link.ts:392), which skips `dropOlder`;
- after a GO whose expectFlip names the older pending key among its targets, because `dropOlder` keeps such a flip
  (cue-flip.ts:393).

Not a product regression. The defect is a test that stopped reaching its mutation.

## Fix (5bfeb14)

- packages/renderer/src/cue-flip.test.ts: two new cases beside :508. Each one keeps cue 1's pending real flip of 'A'
  in place until cue 2's stand-in flip, and asserts it is still pending first (`flipPending` true):
  - "a newer cue's stand-in drops an older cue's pending real flip that only an arm's expectFlip preceded" (`go: 0`);
  - "a newer GO's stand-in drops an older cue's pending real flip of a key the GO also expects" (`go: 2`, targets N
    and A).
    Both assert that the stand-in stays on screen at 1010 ms (cue 1's flip was due at 1000), and that the ring holds
    only cue 2's flip.
- The :508 case is kept unchanged. It still pins the go-2 path, where `dropOlder` does the drop.
- tools/mutations/ab5.patch: the stale Expect line was removed and the header's Red prose updated. `pnpm mutate ab5
  --learn` then wrote two Expect lines, one per new case.
- No product code changed. No test, bound or Expect was loosened. ab5 now expects two failures where it expected one.

Red first (ab5 applied, 10:23:05Z, CPUs 2,3, nice 19):

```
FAIL  packages/renderer/src/cue-flip.test.ts > CueFlips > a newer cue's stand-in drops an older cue's pending real flip that only an arm's expectFlip preceded
AssertionError: expected 'A' to be 'si:N' // Object.is equality
 ❯ packages/renderer/src/cue-flip.test.ts:537:25
FAIL  packages/renderer/src/cue-flip.test.ts > CueFlips > a newer GO's stand-in drops an older cue's pending real flip of a key the GO also expects
AssertionError: expected 'A' to be 'si:N' // Object.is equality
 ❯ packages/renderer/src/cue-flip.test.ts:562:25
      Tests  2 failed | 37 passed (39)
```

Green (reverted): `Tests  39 passed (39)`. After learn, `pnpm mutate ab5 --run`:
`ab5  run 1  2/39  red, 2/39 failed, every Expect matched`.

## Lens 4 (test honesty) review of the fix

1. **Mutation, stated reason.** ab5 applies at 5bfeb14. It goes red on the two new cases, for the reason its header
   states: cue 1's 'A' shows after cue 2's stand-in (`expected 'A' to be 'si:N'`). It is not a compile error or a
   timeout. Both Expect lines matched.
2. **Claim versus weakest passing program.** The claim: an older cue's pending real flip never shows after a newer
   cue's stand-in flip on that layer, whatever expectFlip came before.
   - Weakest program for case 1: drop the older flip earlier, in an arm's expectFlip, by calling `dropOlder` for
     `go: 0` too. Tried (not committed). Case 1 fails on its `flipPending` precondition, not silently. Two existing
     tests also go red: "the next cue's expectFlip does not unprotect a GO that has not presented" and "the next
     cue's arm (expectFlip go 0) keeps the live cue's pending stand-in flip". So a future change cannot again hide
     the guard and leave the test vacuous.
   - Weakest program for case 2: drop the target exception in `dropOlder`. Tried (not committed). Only case 2's
     precondition (:557) goes red. No other cue-flip unit test pins that exception. It is now pinned, indirectly,
     through the precondition. Recorded below as an observation, not a finding of this fix.
3. **Stand-in bound.** Not touched. The cases assert what is on screen and what the ring records (cue 2 only). They
   do not assert timing.
4. **No loosening.** No `.skip`, no retries, no bound or tolerance changed. The :508 case was kept as written.

Verdict: PASS.

Observation (outside this step): `dropOlder`'s target exception (cue-flip.ts:393) has no mutation of its own under
tools/mutations/. A later step may add one with case 2 as its Expect.

## Runs (second run)

| run                                                                                   | time (UTC)         | lock and CPUs                 | result                                                                                                   |
| ------------------------------------------------------------------------------------- | ------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| cue-flip.test.ts, fix applied                                                         | 10:22:54Z          | CPUs 2,3, nice 19             | 39/39 pass                                                                                               |
| ab5 applied (red first)                                                               | 10:23:05Z          | CPUs 2,3, nice 19             | 2 failed, 37 passed (quoted above)                                                                       |
| `pnpm mutate ab5 --learn`, then `--run`                                               | 10:24Z             | CPUs 2,3, nice 19             | red, every Expect matched                                                                                |
| weakest-program probes (two, reverted)                                                | 10:25Z             | CPUs 2,3, nice 19             | 3 failed, then 1 failed (item 2)                                                                         |
| typecheck, `biome check .`                                                            | 10:26-10:27Z       | CPUs 2,3, nice 19             | exit 0, exit 0 (31 warnings, pre-existing)                                                               |
| `pnpm mutate --all --unit` at 5bfeb14, part 1                                         | 10:27:26-10:38:04Z | heavy lock, CPUs 2,3, nice 19 | 74 judged red, every Expect matched; stopped at c1ak with exit 3, "NOT restored" (my mistake, see below) |
| the same, part 2: c1ak and the 234 ids not judged                                     | 10:38:29-11:11:49Z | heavy lock, CPUs 2,3, nice 19 | 235 judged: 234 red with every Expect matched, **c1au stayed GREEN** (`c1au  run 1  0/80  stayed GREEN`) |
| renderer + tools unit tests at 5bfeb14 (/home/user/wt/GateFix1-push)                  | 10:42Z             | CPUs 2,3, nice 19             | 182 files, 2258 passed; 5bfeb14 pushed 10:43:27Z                                                         |
| whole unit suite at 5bfeb14                                                           | 10:43:31-11:06:27Z | CPUs 2,3, nice 19             | 626 files, 7964 passed and 1 skipped (the skip is the existing one)                                      |
| bisect of c1au's green (/home/user/wt/GateFix1-bisect, 46 output commits)             | 11:13Z             | CPUs 2,3, nice 19             | first bad: 56f4a4b                                                                                       |
| link-core.test.ts with c1au applied (red first)                                       | 11:15Z             | CPUs 2,3, nice 19             | 1 failed, 80 passed (quoted below)                                                                       |
| `pnpm mutate c1au --learn`, then `--run`                                              | 11:16Z             | CPUs 2,3, nice 19             | red, every Expect matched                                                                                |
| apps/output typecheck; link-core + tools/mutate tests                                 | 11:16Z             | CPUs 2,3, nice 19             | exit 0; 419 passed                                                                                       |
| typecheck, `biome check .`, whole unit suite at 2146557 (the code of the pushed head) | 11:18:23-11:41:48Z | CPUs 2,3, nice 19             | exit 0; exit 0 (31 warnings, pre-existing); 626 files, 7965 passed and 1 skipped                         |

Part 1 stopped because I edited this notes file while the sweep ran. The runner compares a hash of `git diff HEAD`
before and after each mutation, so the edit looked like a tree the revert did not restore. c1ak's own files were
restored (`git status` showed only the notes). I removed the lock and moved the notes edit out of the tree. Part 2
then started from c1ak, and c1ak was red there (`1/80 failed, every Expect matched`). No product or test file was
left changed. Together the two parts judged all 309 unit ids.

## c1au: the second stale mutation (found by the sweep, not yet by the gate)

The gate had judged 60 unit ids when it stopped, so c1au was still ahead of it. The unit sweep above found it.
c1au deletes `if (livePic) this.cancelSuperseded(false);` (apps/output/src/link-core.ts:1370). That is LinkCore's
early need-set cancel on a pictured GO, which runs before the new live cue's first job. Its only test, "a GO
cancels the older cue's race before the new live cue's first job (guidance 64 T3)" (link-core.test.ts:2801), stays
green with c1au applied.

Bisect: the first bad commit is 56f4a4b (review ordering-1). Since that commit, `PictureLink.supersede` releases the
older live cue's fallback itself, through `release` -> `LinkCore.releaseJob`, before the new jobs. The T3 case
covers only the older live cue's keys, so the early cancel is no longer needed for it.

The line is still live code. A jump GO (cue 0 live and cue 1 armed, then a GO to cue 2) leaves cue 1's armed slide
job (role 'armed') in flight, and only LinkCore's need-set cancels it. Probe of the stream after the GO:

- fix: `cancel [sl|..0.., sl|..1..]`, then the picture link's cancel, then cue 2's fallback job, picture and
  stand-in;
- c1au applied: cue 1's `cancel [sl|..1..]` comes last, after cue 2's jobs.

### Fix (0a27034)

- New case in apps/output/src/link-core.test.ts, beside the T3 case: "a jump GO cancels the older armed cue's slide
  job before the new live cue's first job (guidance 64 T3)". It asserts three things:
  - the armed job is out before the GO;
  - its cancel comes before the new cue's first job;
  - the new cue never sends that key.
- The T3 case is kept unchanged.
- tools/mutations/c1au.patch: the header now names the new case and says why the T3 case stays green. The stale
  Expect line was removed, and `--learn` wrote the new one.
- No product code changed.

Red first (c1au applied):

```
 FAIL  apps/output/src/link-core.test.ts > link worker core: B1 pictures (C1) > a jump GO cancels the older armed cue's slide job before the new live cue's first job (guidance 64 T3)
AssertionError: expected 5 to be less than 2
 ❯ apps/output/src/link-core.test.ts:2847:22
      Tests  1 failed | 80 passed (81)
```

Green: `Tests  81 passed (81)`. After learn: `c1au  run 1  1/81  red, 1/81 failed, every Expect matched`.

### Lens 4 on the c1au fix

1. **Mutation, stated reason.** c1au applies and goes red on the new case. The cause is ordering: the cancel is at
   index 5 and the first new job at index 2. It is not a compile error or a timeout.
2. **Claim versus weakest passing program.** The claim: at a pictured GO, no older cue's job is still queued when
   the new live cue's first job is sent.
   - The weakest program that passes the new case cancels cue 1's armed slide job anywhere before cue 2's first
     job. That is the claim, so it is not a finding.
   - A program that never cancels the job fails `cancelAt > -1`.
   - A program that only stops sending the key again (no cancel) fails the same assertion.
3. **No loosening.** The T3 case and its assertions are unchanged. No retry, skip or bound changed.
4. **Fakes.** The case runs on LinkCore's real need-set with the test's fake ports. It asserts message order only,
   as the T3 case does.

Verdict: PASS.

Not covered here: the 25 e2e mutations were not swept in this step (they need builds and the heavy lock, about 2
min each). The gate's tier 2 runs them.

## Open items (second run)

None of this step's. The fixes change the code key, so the next gate attempt starts again at tier 0. All 309 unit mutations were red with every
Expect matched: 308 at 5bfeb14 (ab5 after its fix) and c1au at 0a27034 (its fix adds a test only).

---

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
