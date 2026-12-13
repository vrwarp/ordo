# Answers26: O82 (Q197), arms J and K gain a ?picture=off window

Worktree /home/user/wt/Answers26, branch b1r/Answers26 from origin/claude/gallant-cray-w126y8 at 9caaeb5. O81 needs
nothing here: GateFix16 fixed epoch 16's tier 5 stop, and this step does not touch it. No product code changed. No
bound changed. APP_VERSION is unchanged (0.12.5). The gate (epoch 17, O83) was not run in this step.

## What

- `e2e/prerender-arms.ts`, the arm J and arm K tests. The 1080 and 3840 tests share one body. After their three
  pictures-on windows (plain, hooked, forced), each test now runs the same script again with `${q}&picture=off`. This
  is the test-mode base path, built like arm L's off windows: `runWindow(context, 'J', script, { q: ... })` with no
  hooks.
  - The off window is judged by `judgeScripted(..., false)`, the plain window's rules: none lost, none superseded,
    no stand-in as the end state, the rank, no verdict, and the beat-gap check.
  - Its count (`arm J off: n/30 lost`, `arm K off: n/25 lost`) and any failures go into `gateArm`, so the count is
    printed as a gate line.
  - The on-side windows, their order, the J/K bounds, the hooks and the report-only rules at 3840 are unchanged. The
    off window comes last, so the on windows run exactly as before.
- `docs/design/29-b1/gate/gate-plan.json`, tier 5 item JK. It gains
  `"printed": ["^arm J off: \\d+/\\d+ lost", "^arm K off: \\d+/\\d+ lost"]`, and its `about` says each run has both
  sides. `n` stays 2, and the command is unchanged. Changing the plan changes the plan hash, which is expected with the
  new code key at epoch 17.
- `docs/design/29-b1/gate/gate.mjs`, `armJudge`. For an item with `printed`, a passing run counts as an error
  (`not printed: <patterns>`) unless every pattern matches a printed line (read with `pwStdout`). The matched lines are
  returned, and `armRun` prints them as `GATE: t5 JK #i: arm J off: 0/30 lost`. Items without `printed` are judged as
  before.

## Red first

There are two new tests in `gate.test.mjs`: "O82: arms J and K each run a ?picture=off window" (it reads the spec) and
"O82: tier 5 JK passes only a run that printed both arms' ?picture=off counts".

- Before any change, at 10:00:56Z: `not ok 89 - O82: arms J and K each run a ?picture=off window ...`
  (`error: 'arm J has a ?picture=off window'`) and `not ok 90 - O82: tier 5 JK passes only ...` (`+ undefined` vs
  `- [ '^arm J off: \\d+/\\d+ lost', '^arm K off: \\d+/\\d+ lost' ]`). Result: `# pass 88 # fail 2`.
- With the spec and plan changed but the driver reverted to HEAD, at 10:02:21Z: `ok 1` (the window) and `not ok 2`:
  `+ undefined - [ 'arm J off: 0/30 lost', 'arm K off: 0/25 lost' ]`. armJudge returned no printed lines.
- Green after the change: `node --test gate.test.mjs` gives `# pass 90 # fail 0`.

## The run (tier 5's JK item, once)

The build ran under the heavy lock, 10:08:07-10:08:24Z. The run then used the item's own command
(`armCmd`: `pnpm e2e --project=chromium --retries=0 e2e/prerender-lo.spec.ts -g 'arm [JK]: ' --forbid-only
--reporter=list,json`) as the driver runs tier 5:

- under `flock /dev/shm/b1/heavy.lock`;
- after the quiet wait (load at most 1.5; 1.39 at the start);
- `taskset -c 0,1`, not niced;
- without `CHROMIUM_KEEP_GL_SWITCHES` (tier 5 is off the switch, O41);
- with `PLAYWRIGHT_JSON_OUTPUT_FILE` set.

It started at 10:10:06Z, and the result was `2 passed (3.7m)`, `EXIT 0`.

- arm J: pass. `0/30 lost` (plain), `hook 0/30`, `forced 0/30` (stand-in path on 30 of 30), and **`arm J off: 0/30
  lost`** (30 GOs: 30 ok, 0 superseded, rank order ok, longest beat gap 0 ms).
- arm K: pass. `0/25 lost`, `hook 0/25`, `forced 0/25` (stand-in path on 18 of 25, held content first 7), and **`arm K
  off: 0/25 lost`** (25 GOs: 25 ok, rank order ok).
- The driver's `armJudge` on that JSON report: `pass [ 'arm J off: 0/30 lost', 'arm K off: 0/25 lost' ]`.
- The off windows send no picture jobs, so their job-cost line is empty and the rank check has nothing to rank.

## Checks at the head

- `pnpm typecheck`: exit 0.
- `biome check .`: no errors. The 31 warnings were already there.
- `node --test docs/design/29-b1/gate/gate.test.mjs`: 90 of 90 pass.
- The whole unit suite (`pnpm test`, vitest, which includes the tools and e2e unit tests), run at 10:24-10:40Z:
  `Test Files 636 passed (636)`, `Tests 8116 passed | 1 skipped (8117)`.

## Open items

None for O82. Epoch 17 (O83) is the gate's step.
