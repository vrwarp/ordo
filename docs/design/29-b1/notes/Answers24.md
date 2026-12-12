# Answers24: O76 (compositor goldens harness), O77 (worktree roots in goldens-local), O78 (Electron preflight)

Worktree /home/user/wt/Answers24, branch b1r/Answers24 from origin/claude/gallant-cray-w126y8 at 81c493e. No product
code and no bound changed; the engine is unchanged (the mutation patch o76a touches engine.ts only when applied).
APP_VERSION unchanged (0.12.5). No gate ledger record was written and the gate was not started. Raw logs are in the
scratchpad under a24/ (not committed). Every heavy run below ran under `flock /dev/shm/b1/heavy.lock`, with
CHROMIUM_KEEP_GL_SWITCHES=1 (the switch the driver selects for these tier 3 commands).

## O76: the compositor goldens harness keeps the last drawn image

What: packages/renderer/golden/compositor-page.ts, `Side.read()`. It took the frame with
`canvas.transferToImageBitmap()`, which leaves the canvas empty; since GateFix9 (2414b12) the engine draws no frame
that would show what the last drawn frame shows, so the strip loop's second read while a due flip waits for its
strips got an empty canvas. `read()` now remembers the image it took and the engine's `framesDrawn` at that moment;
a read with `framesDrawn` unchanged (no frame drawn since) returns a copy of that image, as an output's canvas keeps
showing its last drawn frame. A drawn frame is always read from the canvas. Nothing the cases assert changed.

Red first, at 81c493e before the fix (17:28:19Z, whole command, exit 1):

```
  strip-full-frame:during: MISMATCH (ref 100.000% (max 244); 2d 100.000% (max 244))
  strip-sprite:during: MISMATCH (ref 100.000% (max 255); 2d 95.184% (max 255))
  strip-scene-tight-over:during: MISMATCH (ref 100.000% (max 244); 2d 100.000% (max 244))
golden:compositor: 3 failure(s); images in <worktree>/test-results/compositor-golden
```

Green after (17:28:46Z, then 5 reruns 17:34:31-17:35:18Z): 6 of 6 exit 0, 43 cases ok, 0 MISMATCH, every strip case
`ok (ref 0.000% (max 1); 2d 0.000% (max 0))` (strip-scene-tight-over:after `2d 0.000% (max 24)`), the probe "the
flip waits for the strips" ok. A seventh whole run inside goldens-local below: exit 0.

Mutation o76a (tools/mutations/o76a.patch, plan section 6 row added): a frame the engine holds (GateFix9's skip) is
drawn blank (the clear colour, no layers) and counted as drawn. Run line `pnpm --filter @ordo/renderer
golden:compositor --case strip`, three Expect lines (the three `:during` cases). `pnpm mutate o76a --run` with the
switch (17:29:49Z): baseline green (6 strip cases ok, exit 0), then

```
o76a  run 1  7/8  red, 7/8 failed, every Expect matched  (pnpm --filter @ordo/renderer golden:compositor --case strip)
o76a  also red: golden:compositor > strip-full-frame:after
o76a  also red: golden:compositor > strip-sprite:after
o76a  also red: golden:compositor > strip-scene-tight-over:after
o76a  also red: golden:compositor > Canvas 2D draws scene video
mutation o76a: red as expected, reverted
```

(The Canvas 2D side skips held frames too, so the mutant also blanks its references: the `:after` cases and the scene
video check go red as well.) The PR draft (release-notes-draft.md, the list of changes to tests main also has) has
the entry with these counts.

## O77: goldens-local maps each worktree root to one placeholder

What: docs/design/29-b1/gate/gate.mjs: the comparison's `norm` is now the exported `goldenNorm(s, roots)` with
`roots = [ROOT, item.mainWorktree]`, each written as `<worktree>`, the longest first (/home/user/wt/Gate-main holds
/home/user/wt/Gate). Timing and timestamp removal and the dropped lines are as before.

gate.test.mjs case 69 (identical outputs of the two worktrees compare equal, the main root is mapped whole, a real
difference stays one). Red first by a temporary edit of `goldenNorm` (no root mapping), restored from a saved copy:

```
not ok 1 - O77: goldens-local maps each worktree root (head and main) to one placeholder before comparing
    identical results in the two worktrees compare equal
    +   'golden:compositor: 1 failure(s); images in /home/user/wt/Gate/test-results/compositor-golden\n' +
    +   '/home/user/wt/Gate/packages/renderer:\n' +
    -   'golden:compositor: 1 failure(s); images in /home/user/wt/Gate-main/test-results/compositor-golden\n' +
    -   '/home/user/wt/Gate-main/packages/renderer:\n' +
```

Green: `# pass 69 # fail 0`.

## O78: Electron in the gate worktree, and the driver's preflight

- `pnpm --filter @ordo/shell electron:install` in /home/user/wt/Gate (17:32:24Z, offline from ~/.cache/electron):
  exit 0, apps/shell/node_modules/electron/dist present. Gate's tree stays clean (`git status` empty).
- gate-plan.json: the shell item declares `requires: [{ path: apps/shell/node_modules/electron/dist, what, how }]`.
  gate.mjs: exported `requiresRefusal(plan, root, exists)`; `run` checks it after the docs-lint and Pages VM
  preflights and before gate-start, printing `GATE: not started at <key>: tier 3 shell needs the Electron binary
  (...): <root>/apps/shell/node_modules/electron/dist is missing (pnpm --filter @ordo/shell electron:install
  (offline, from ~/.cache/electron)) (no record written)`, exit 5.
- gate.test.mjs cases 70 (the plan's shell item requires the binary; missing refuses, present passes) and 71 (the
  CLI `run` in a temporary repository that passes the earlier preflights: exit 5, the message, the ledger still
  empty). Red first by a temporary edit (`requiresRefusal` never refuses), restored from a saved copy:

  ```
  not ok 70 - O78: the plan's shell part requires the Electron binary; a missing required file refuses the start
  not ok 71 - O78: the CLI run without the Electron binary: not started, exit 5, no record written
    Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/gate-o78-.../tools/mutate.mjs' ...
    4 !== 5
  # pass 69
  # fail 2
  ```

  Green: `# pass 71 # fail 0`.

## The parts as the driver runs them (outside the gate, no ledger record)

Harness: scratchpad a24/h/part.mjs imports this head's gate.mjs and plan, uses the driver's `switchLine`, `runEnv`
(tier 3), `suiteSelection`/`dropsSwitch`, `judgePlaywright` (with `noSkips`), `goldenNorm` and `requiresRefusal`,
each command under the heavy lock, not pinned.

| part          | where                                                                   | when (UTC)        | result                                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shell         | /home/user/wt/Gate (5e2ac69; e2e/ and apps/shell/ as at head)           | 17:33:11-17:33:36 | `requiresRefusal: null`; switch on; exit 0, 0.4 min, **pass; judged 8 passed 8, failed 0, skipped 0**                                                                                  |
| goldens-local | head /home/user/wt/Answers24, main /home/user/wt/Scout16-main (4c712d2) | 17:33:41-17:34:16 | `golden`: head exit 1, main exit 1, **equal** (33 container-only MISMATCH lines on both; O77); `late-font`: 0 / 0, equal; `golden:compositor`: head exit 0, main exit 0, **DIFFERENT** |

`golden:compositor` passes on the head (exit 0, every case ok), but goldens-local still compares it DIFFERENT: the
only difference after `goldenNorm` is five lines the head has and main does not, B1's new compositor cases, all ok:

```
>   scaled-opaque: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
>   scaled-fade: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
>   scaled-fractional: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
>   scaled-over-sprite: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
>   scaled-hole-over-sprite: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
```

(head 43 ok lines, main 38.) The driver compares line by line, so epoch 16 would stop goldens-local on
`blocking-fail` (diffs: golden:compositor) on a head that passes. Scout16 saw this command DIFFERENT for the strip
failures and did not separate this cause. Not changed here (a ruling on how added cases are judged): ask 1.

## Checks

| what                                               | when (UTC)                 | where                         | result                                    |
| -------------------------------------------------- | -------------------------- | ----------------------------- | ----------------------------------------- |
| `node --test docs/design/29-b1/gate/gate.test.mjs` | 17:38Z and before the push | CPUs 2,3, nice 19             | 71 pass, 0 fail                           |
| `biome check docs/design/29-b1/`                   | before each commit         |                               | clean                                     |
| `pnpm typecheck`                                   | 17:35-17:37Z at 23940a9    | CPUs 2,3, nice 19             | exit 0                                    |
| `pnpm lint`                                        | 17:37-17:38Z at 23940a9    | CPUs 2,3, nice 19             | exit 0, 31 warnings as before             |
| `npx vitest run tools/`                            | 17:38-17:40Z at 3458e8b    | CPUs 2,3, nice 19             | 48 files, 755 passed                      |
| whole unit suite (`pnpm test`)                     | 17:40-17:56Z at 3458e8b    | heavy lock, CPUs 2,3, nice 19 | 636 files, 8113 passed, 1 skipped, exit 0 |

## Asks

1. (blocking for epoch 16) goldens-local compares each golden command's output line by line, so the five compositor
   cases B1 adds (scaled-*, all ok on the head, absent on main) make `golden:compositor` DIFFERENT although head and
   main both exit 0 with every case ok; epoch 16 would stop there. Options: (a) the driver treats a command as equal
   when both exits match and every difference is a head-only case line that reads `ok` (a new passing case), and
   prints those lines and counts, red first in gate.test.mjs; (b) judge `golden:compositor` by exit code and its
   MISMATCH lines only; (c) another ruling.

## Open items

None of O76-O78's items are open. Ask 1 blocks epoch 16 (O79).
