# GateFix7: gate epoch 7's stop on i1 (2026-12-09)

Worktree /home/user/wt/GateFix7, branch b1r/GateFix7, from origin/claude/gallant-cray-w126y8 at 6c31d5c. The stop
(gate.md, epoch 7): `GATE STOP tier 2 mut-e2e-i1 #0: mutation-error`, i1 NOT RESTORED (exit 3), at code key
9d9b012ae298c1ca. No picture arm ran in i1, so the flip ring and traces do not apply. The diagnosis comes from the
ledger, the i1 log (`9d9b012ae298c1ca-t2-mut-e2e-i1-00-try1.log`) and the runner's code.

## Cause (two faults, one stop)

1. **The gate's mutation runs had no Pages VM environment.** i1's Build line is `pnpm -s build && pnpm -s build:pages`.
   apps/demo/build.mjs builds the VM hub with a Node 24 binary: its own Node when that is 24 or later, else the binary
   ORDO_VM_NODE names. The gate set only CHROMIUM_KEEP_GL_SWITCHES=1. The driver runs Node v22.23.5, and
   /opt/node24/bin/node (v24.22.3) was never named. So the Build failed with the mutation applied ("The VM hub needs
   Node 24 ...") and failed again on the reverted tree (exit 3, lock kept).
2. **The runner accepted a baseline that ran nothing.** The baseline ran before any Build, on the mutation worktree as
   it stood. That worktree had no site/vm/, so e2e/pages-demo-vm.spec.ts:44 skipped its only test. The plain
   `baselineWhy` counted the skipped test in `total` and called the run green. With the environment fixed, i1 would
   still have reached its mutant run on a baseline that proved nothing.

## Fix

- tools/mutate.mjs (4550a98):
  - `readReport` now lists skipped tests: vitest `skipped`, `pending` and `todo`, and a Playwright spec whose tests
    are all `skipped`. A report a command writes for itself in Playwright's shape, with no `tests`, never counts as
    skipped.
  - `baselineWhy`, in both modes: when there is a report, the baseline is not green if every test was skipped ("no
    test ran on the clean tree: N skipped"), or if every test an Expect line matches was skipped ("skipped on the
    clean tree: ...").
  - A patch with a Build line runs that line on the clean tree before its baseline, so the baseline sees the same tree
    the rebuild after the revert leaves. If that build fails, the runner exits 2 before any patch or lock. The step is
    left out when every Run's baseline is already cached (`--all`) and under `--no-baseline`.
- docs/design/29-b1/gate/ (ca4b0a3, outside the code key):
  - gate-plan.json `mutations.env` sets ORDO_VM_NODE=/opt/node24/bin/node, ORDO_VM_EXTRA_CA=/root/.ccr/ca-bundle.crt
    (this container's TLS-inspecting proxy, for the guest's apk downloads) and ORDO_VM_CACHE (the warm cache from
    Integrate: scratchpad int/vmcache). D's and Integrate's VM builds used the same settings.
  - gate.mjs passes that environment to every mutation run: the tier 2 chunks and the tier 0 sample.
  - Before gate-start, `vmNodeRefusal` checks every Build line that runs build:pages without ORDO_VM=off. ORDO_VM_NODE
    must be set, must run, and must report Node 24 or later, and any ORDO_VM_EXTRA_CA it names must exist. If a check
    fails, `run` exits 5 and writes no record, the same as the O44 docs preflight, so a missing binary never uses up a
    code key.

The change to tools/ gives the next epoch a new code key. Nothing was loosened. The new rules only add reasons for a
baseline not to be green, plus one clean build before it.

### Cost to the gate

Each e2e mutation with a Build line (24 of them) now builds once more before its baseline. In tier 1, `pnpm -s build`
took about 1 min, so this adds about 23 min. i1 adds one VM build: about 2.5 min with the warm cache (below).
Epoch 7's projection was 419 of 720 min.

## Red first

- Runner, five new cases in tools/mutate.runner.test.ts, written before the change (05:40Z): `Tests 5 failed | 24
  passed (29)`:
  - `a baseline in which every test was skipped is not green` → `x  run 1  0/1  stayed GREEN  (node fake.mjs vitest
    skip bites)`, exit 1, not 2.
  - `a plain baseline whose Expect tests were all skipped ... though another test passed` → `x  run 1  0/2  stayed
    GREEN  (node pw.mjs demo)`.
  - `'Baseline: expected': a named test that was skipped on the clean tree stops before the patch` → `x  run 1  0/2
    stayed GREEN`.
  - `with a Build line the baseline runs on the clean tree that Build line built` → `expected '2\n1\n' to be
    '1\n2\n1\n'`. There was no build before the baseline.
  - `a Build line that fails on the clean tree is a runner error before the baseline` failed: the old runner went on
    to apply the patch.
- After the change: `Tests 388 passed (388)` (mutate.runner.test.ts and mutate.test.ts); tools/ 716 of 716.
- Gate, five new cases in gate.test.mjs:
  - First, with the exports missing: `SyntaxError: ... does not provide an export named 'mutationBuilds'`.
  - Then, with the functions in place but before the plan env and the main() check:
    - `not ok 30 - GateFix7: the plan's mutation environment builds i1's VM here` with actual `i1: its Build line
      builds the Pages VM (sh -c "pnpm -s build && pnpm -s build:pages") and the plan's mutations.env names no
      ORDO_VM_NODE (a Node 24 binary)`. This is epoch 7's cause, word for word.
    - `not ok 31` (no mutation env), `not ok 32` (main() did not check), `# pass 29 # fail 3`.
  - After: `# pass 32 # fail 0`.

## Runs

- **i1 end to end in this worktree**, with the gate's mutation environment and CHROMIUM_KEEP_GL_SWITCHES=1 as tier 2
  runs it, under the heavy lock, starting with no site/ (as Gate-mut had none), 05:46:45-06:08:25Z, 21.7 min:
  - Clean-tree build: `snapshot: hub healthy after 84 s`.
  - Baseline `1 passed (4.6m)`. The test ran; it was not skipped.
  - Mutant build `hub healthy after 61 s`. Mutant run `1 failed`, `Error: W33 among ["PowerPoint slide with something
    ordo cannot draw (decoration shapes): it is left out"]`.
  - Rebuild `hub healthy after 59 s`.
  - `i1  run 1  1/1  red, 1/1 failed, every Expect matched`, EXIT 0. Lock gone, tree clean.
  - Log: scratchpad gf7/i1.log.
- **The stricter baseline rule on the other mutations.**
  - Test files with a skip construct (`.skip`, `skipIf`, `runIf`, `todo`) that a unit mutation's Run or Expect names:
    11 mutations. Their clean-tree baselines were run and judged with the new `baselineWhy` (heavy lock, switch on,
    05:43-05:44Z). All 13 Run lines were GREEN; no Expect-matched test was skipped (for example hubops-1920: 51 of 52
    skipped by `-t`, its Expect test ran).
  - e2e mutations other than i1 run e2e/prerender.spec.ts, pptx-tables.spec.ts and pptx-text.spec.ts, none of which
    has a `test.skip`.
- Lint 0 (31 warnings, as before), typecheck 0. Whole unit suite: see the end of this file.

## Lens 4 (test honesty) on this fix's tests

Claim: "a mutation's clean-tree baseline counts as green only when the tests it vouches for actually ran, on the tree
its Build line builds; the gate gives a VM Build line a Node 24 binary or does not start."

Each check below takes out one part of the fix as a temporary edit, runs the suite, and restores the file with `git
checkout` (06:10Z):

| removed part                                                | red                  |
| ----------------------------------------------------------- | -------------------- |
| M1 plain mode ignores skips (`return null`)                 | runner cases 1 and 2 |
| M1b plain mode loses only "no test ran" (Expect check kept) | runner case 1        |
| M2 expected mode loses the Expect-skipped check             | runner case 3        |
| M3 no build before the baseline                             | runner cases 4 and 5 |
| M6 readReport stops reading Playwright skips                | runner cases 2 and 3 |
| M7 `ORDO_VM=off` builds treated as VM builds                | gate 29              |
| M8 tier 0 sample without the mutation env                   | gate 31              |
| M9 a Node 22 binary accepted (`m < 0`)                      | gate 28              |
| M10 main() logs the refusal but goes on                     | gate 32              |

Weakest passing program, and labels:

- **Gate cases 31 and 32 read the driver's source.** They match the `runPlain(... env: mutEnv())` calls and the
  position of `vmNodeRefusal` / `return 5` in main(). A driver that passed the env some other way, or refused through
  another path, would fail them; a driver that kept the shape but did something else would pass. Label: "source
  shape, not behaviour". This matches the existing O41 exec-tier check.
- **Gate case 30 depends on this container.** It runs `/opt/node24/bin/node -v` and checks the CA file exists. It
  proves the plan works here, not on another machine. Label: "this container".
- **The runner cases use fakes.** pw.mjs writes Playwright's JSON shape (spec `tests[].status`). Playwright 1.x writes
  that shape for a `test.skip` spec. The real proof that it reads it is the i1 run above: before the fix, the gate log
  showed `1 skipped` and the baseline taken as green; after it, the same report shape is read as skipped.
- No test was skipped, loosened or retried.

## State left, and open

- /home/user/wt/Gate-mut still holds i1's lock from epoch 7 (`tools/mutations/.applied`, its pid exited; the tree is
  clean). Not touched here: it belongs to the gate step. Before the next epoch, `pnpm mutate i1 --revert` there, with
  the plan's `mutations.env` set, so its rebuild can build the VM. Otherwise mutWorktreeReady stops with "mutation
  lock present".
- Under O49 the gate returns to the owner after epoch 7. Whether a further epoch runs at the new key is the owner's
  call (asked).

## Whole unit suite

ORDO_CI=1 `pnpm test` at ca4b0a3, heavy lock, 06:10:09-06:17:11Z: `Test Files 629 passed (629)`, `Tests 8025 passed
| 1 skipped (8026)`, exit 0 (the one skip as on earlier heads).
