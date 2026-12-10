# Answers20: O61 (3840 runs of tiers 1-3 without the switch) and the e2e mutations not yet run with the gate's settings

Worktree /home/user/wt/Answers20, branch b1r/Answers20 from origin/claude/gallant-cray-w126y8 at a9a545c. The mutation
runs used a second worktree, /home/user/wt/Answers20-mut, a clean checkout of c739c90. Edits to notes in the first
worktree therefore could not upset the runner's tree check. APP_VERSION unchanged (0.12.5). No product code changed. No
test, bound or timeout was loosened, skipped or voided. Raw logs are in the scratchpad, under a20/ (`mut/<id>.log`,
`mut/summary.txt`, `armI/<on|off>-<n>.log`, `guard-red.log`, `gate-red.txt`, `wide.txt`, `unit.log`). None of them are
committed.

## What O61 needed, and how 3840-ness is decided

The gate runs each mutation as one `pnpm mutate --all --grep '^(<id>)$'` process. m18e has a 1080 Run line (S7c) and a
3840 one (arm Q2), so the switch has to be chosen per Run line, not per process. Tier 3's two Chromium suites also mix
1080 and 3840 tests. Five spec files in e2e-chromium open 3840 windows, and so do arm Q and arm Q2 in picture-arms.

3840-ness comes from the tests' own declared sizes, and two checks hold those declarations true:

- **e2e/wide.ts** (new):
  - `TAG_3840 = '@w3840'`.
  - `opens3840(size, extra)`: the window's viewport, or its `?res=`, is 3840 wide or 2160 high.
  - `wideRefusal(tags, size, extra)`.
- **e2e/pptxlive.ts `roleWindow`.** Every output window of these specs is opened here, so it refuses a 3840 window to a
  test without the tag. A new 3840 test cannot run untagged.
- **Tagged tests.** The test option `{ tag }` leaves titles unchanged, so every mutation's Expect lines still match.
  - effect-units.spec.ts: both tests.
  - live-by-ref.spec.ts: its one test.
  - live-frame.spec.ts: all five tests. The file is one serial group around its 3840 tests (A) and (D), so it is tagged
    whole and always runs together.
  - pptx-lineart.spec.ts: its 3840 test.
  - pptx-native.spec.ts: its first test.
  - prerender-arms.ts:
    - `arm3840` for arm Q and arm Q2.
    - `nightlyAt(res)` for the 3840 registrations of arms J, K, L and N, and for arm E4k.
    - Both are defined below `let hub`, so ea43's patch context is unchanged. ea43 still goes red:
      `ea43 run 1 1/3 red, every Expect matched`.
- **e2e/wide-tags.test.ts** (new) pins the exact set of tagged tests, spec by spec. It lists Playwright's chromium
  project: 24 tests, 7 arms on each hub plus 10 in five other specs. It also checks that the 1080 arms of the same names
  are not tagged.
- **e2e/prerender-nightly.test.ts.**
  - The LibreOffice file's "no other tag spelling" check now also accepts `w3840`, and only that tag.
  - This is the one change to an existing test. The LibreOffice-hub 3840 arms must carry the tag, or roleWindow refuses
    them.
  - The check is no looser overall: wide-tags.test.ts pins exactly which tests have the tag.
  - The test title is unchanged, so ea43 still matches it.
- **tools/mutate.mjs: `MUTATE_RUN_ENV`.**
  - It is a JSON object keyed by a Run line's text. A string sets a variable for that Run; null removes it. It applies
    to the Run's baseline and to its mutant run.
  - The runner prints, for example, `m18e: Run "...": MUTATE_RUN_ENV unsets CHROMIUM_KEEP_GL_SWITCHES`.
  - Anything that is not such an object is a runner error (exit 2).
  - Helpers: `runEnvSpec`, `runEnvFor`, `runEnvNote`.
- **docs/design/29-b1/gate/gate.mjs.**
  - `listCmdOf(cmd)` turns a run into the command that lists its own selection. It keeps the spec files, the project
    and `-g`/`--grep`/`--grep-invert`. It drops the pin, xvfb, the reporter, the retries and --forbid-only.
  - `wideTitles(cmd, cwd)` runs that listing with `--reporter=json`, and `taggedIn` reads the tag from it.
  - `switchOn(tier, wide)`: tiers 1-3 and not wide.
  - `runEnv(base, extra, tier, wide)`: a wide run drops the plan's env keys. Tiers 0, 4, 5 and 6 are unchanged: never.
  - `mutRunEnv(runs, wideOf, tier)`: MUTATE_RUN_ENV for a chunk's 3840 Run lines, in tiers 1-3 only. Tier 0's m11
    sample stays as O41 set it.
  - `switchLine` is printed for every run. `runPlain` also records `gl: on|off` in run-start, with the wide titles and
    the chunk's `runLines`. The goldens' head and main runs print their line too.
  - A listing that fails stops the gate with the error. It is never guessed.
  - `gate.mjs wide` prints the whole table below.
- **gate-plan.json.**
  - `wide.tag` added.
  - Tier 3 splits e2e-chromium into e2e-chromium and e2e-chromium-3840, and picture-arms into picture-arms and
    picture-arms-3840.
  - The 1080 part runs with `--grep-invert '@nightly(\s|$)|@w3840(\s|$)'`. The 3840 part runs with
    `--grep '@w3840(\s|$)' --grep-invert '@nightly(\s|$)'`.
  - picture-arms-3840 keeps everyListed with its own list. Everything else in the commands is unchanged (pinned by a
    gate.test.mjs case).
  - Tiers 0, 4, 5 and 6 are untouched.

## Every tier 1-3 Playwright run and its switch (`node docs/design/29-b1/gate/gate.mjs wide`, at c739c90)

Tier 1 has no e2e run. Its lint, typecheck, unit, build and bundle items keep the switch. The goldens in tier 3 and the
two fidelity items are not Playwright runs and keep it too.

| run                                                             | switch | 3840 tests it lists                                                                     |
| --------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------- |
| t3 e2e-chromium                                                 | on     | none                                                                                    |
| t3 e2e-chromium-3840                                            | OFF    | 10: effect-units x2, live-by-ref, live-frame (A)-(E), pptx-lineart, pptx-native's first |
| t3 picture-arms                                                 | on     | none                                                                                    |
| t3 picture-arms-3840                                            | OFF    | arm Q2, arm Q (hub without LibreOffice; the LibreOffice hub's are @nightly)             |
| t3 phones                                                       | on     | none                                                                                    |
| t3 shell (Electron; its 4K case emulates a screen, canvas 1920) | on     | none                                                                                    |
| t2 m18e Run 2 `-g "arm Q2:"`                                    | OFF    | arm Q2                                                                                  |
| t2 gf11c `-g "arm Q2:"`                                         | OFF    | arm Q2                                                                                  |
| t2 gf11f `-g "arm Q2:"`                                         | OFF    | arm Q2                                                                                  |
| t2 m17 `-g "arm Q:"`                                            | OFF    | arm Q                                                                                   |
| t2 o33 `-g "arm N 3840:"`                                       | OFF    | arm N 3840                                                                              |

Every other Playwright Run line keeps the switch:

- a19a (`arm [JK]: `)
- ef12 and ef16 (`arm M:`)
- ef8 and m20 (`S7d`)
- fx1, fx2, fx3 (`arm [JKL]: `) and fx4 (`arm L:`)
- both of hubops-record's Run lines
- i1
- m11 (`stall`)
- m14e and m26 (`arm I:`)
- m16 (`P1`)
- m18a, m18b and m18c
- m18e's Run 1 (`S7c`)
- m18f
- m19's two Run lines
- m23, m24 and m25

The vitest Run lines are not e2e and are not listed.

## Failing first

| change                                                | red first                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MUTATE_RUN_ENV (tools/mutate.runner.test.ts, 2 cases) | before the runner change: `expected 'wide 1 1\nnarrow 1 1\nwide 2 1\nnarro…' to be 'wide 1 -\nnarrow 1 1\nwide 2 -\nnarro…'`; `[1]: expected +0 to be 2` (no check of the spec)                                                     |
| e2e/wide.test.ts (3 cases)                            | against a stub that returns false: `expected false to be true`, `expected '' to match /@w3840.*3840/`; against one that returns true, the 1080 case: `expected true to be false`                                                    |
| e2e/wide-tags.test.ts                                 | before tagging: `expected [] to deeply equal [ …(24) ]`. The 1080 case, with a temporary over-tag (`nightlyAt` always 3840): `prerender-lo.spec.ts :: arm L: rapid GOs ...: expected [ 'nightly', 'w3840' ] to not include 'w3840'` |
| roleWindow's refusal (e2e)                            | arm Q with its tag removed, 15:49Z, heavy lock, taskset 0,1: `Error: O61: this test opens a 3840 window (1920x1080, ?res=3840x2160) without the tag @w3840 (e2e/wide.ts) ... at pptxlive.ts:110`, failed in 277 ms                  |
| gate.test.mjs (7 new cases, `node --test`)            | against stubs, all 7 `not ok` (33-39). Two examples: `tier 1 ... true !== false` (runEnv/switchOn) and m18e's real listing `0 !== 1`. Green after: `# pass 39 # fail 0`                                                             |

## The rehearsal: `pnpm mutate <id> --run` with the driver's tier-2 environment, heavy lock per id

The environment was the one the driver builds:

```js
runEnv(process.env, { ...PLAN.mutations.env, MUTATE_RUN_ENV }, 2);
```

MUTATE_RUN_ENV comes from `mutRunEnv` over Playwright's own listing (scratchpad a20/mutenv.mjs). The process had
`CHROMIUM_KEEP_GL_SWITCHES=1`. Each log shows `GL=1` and the MUTATE_RUN_ENV it got. The runner's Build line (`pnpm -s
build`) ran on the clean tree, after the patch and after the revert, as in the gate.

| id   | UTC               | switch per Run                                                         | result                                                                                                                                                |
| ---- | ----------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| m18e | 15:55:37-15:58:54 | S7c on; arm Q2 OFF (`MUTATE_RUN_ENV unsets CHROMIUM_KEEP_GL_SWITCHES`) | baselines passed: S7c 21.6 s, arm Q2 27.5 s (with the switch, GateFix11 measured 2.1-2.6 min). `run 1 1/1 red`, `run 2 1/1 red`, every Expect matched |
| m18f | 15:58:57-16:01:23 | on                                                                     | baseline 2 passed (27.8 s); `run 1 2/2 red`, every Expect matched                                                                                     |
| m19  | 16:01:27-16:04:35 | on (both e2e Runs)                                                     | baselines 22.8 s and 30.3 s; `run 1 12/13`, `run 2 1/1`, `run 3 1/1` red, every Expect matched                                                        |
| m20  | 16:04:37-16:06:42 | on                                                                     | baseline 21.7 s; `run 1 1/1 red`, every Expect matched                                                                                                |
| m23  | 16:06:44-16:09:29 | on                                                                     | baseline 43.4 s; `run 1 1/1 red`, every Expect matched                                                                                                |
| m24  | 16:09:31-16:11:32 | on                                                                     | baseline 18.2 s; `run 1 1/1 red`, every Expect matched                                                                                                |
| m25  | 16:11:34-16:13:29 | on                                                                     | baseline 18.5 s; `run 1 1/1 red`, every Expect matched                                                                                                |
| m26  | 16:13:31-16:14:37 | on                                                                     | ERROR, exit 2: `baseline is not green (already red on the clean tree)`. Arm I's Q115.a causal check failed on the clean tree (below).                 |
| o33  | 16:14:40-16:26:57 | arm N 3840 OFF                                                         | baseline passed in 6.1 min (memory max 832.2 MB, ceiling 950; timing report-only). `run 1 1/14`, `run 2 1/1` red, every Expect matched                |

### m26's baseline: arm I's causal check under the switch (diagnosed; not fixed, not voided)

The log, with the start load at 4.74 after the back-to-back builds:

```
arm I: causal check (Q115.a) FAIL: 42 live waits judged, max 45.4 ms, p99 33.8 ms, 1 with picture work running, pictureBlockedMs 0.0, ... max offender overlap 44.7 ms
  OFFENDER send pic|fc39...|1920 (cue 2) waited 45.4 ms during picture pic|c692...|1920 pool picture lane picture ...475.7..555.1 cancelled
I-FAIL form=causal wait=45.4ms overlap=44.7ms
```

The live picture send for cue 2 waited 45 ms while cue 7's picture decode ran. That decode was already cancelled (the
arm jumps in pairs), but a decode in progress cannot stop before it settles. No general permit was held
(pictureBlockedMs 0).

To find out whether this belongs to the product or to the gate's environment, arm I ran alone at c739c90 in the
mutation worktree, 10 times with the switch and then 10 times without, from 16:27Z to 16:39Z. Each run was taskset 0,1
under the heavy lock, back to back as tier 2 runs them:

- With the switch: 9 passed and 1 failed (run 6). Run 6:

  ```
  OFFENDER send si:sl|...|7|ps7| (cue 7) waited 170.8 ms during picture pic|c692...|1920 ... 229202.7..229226.6
  long wait, no picture work: send pic|c692...|1920 (cue 7) waited 170.9 ms during fallback ... pool general ... 229042.4..229202.6
  ```

  Cue 7's slide-image send waited 171 ms. For 160 ms of that it waited behind cue 7's own fallback in the general lane,
  slow on SwiftShader. Only the last 24 ms overlapped cue 7's own picture decode.
- Without the switch: 10 of 10 passed, max offender overlap 0.0 ms every time.
- Tier 0 and tier 4 run arm I without the switch (I-nolo 15 times per gate). No arm I failure has been recorded there.

Counting m26's baseline, arm I with the switch failed 2 of 11 times, and both failures are the causal form. Without the
switch it failed 0 of 10. In both failures the waits are long because SwiftShader takes the two pinned CPUs: a fallback
that takes 160 ms at the switch. The picture span only overlaps the tail of a wait whose cause was CPU time (the general
lane), not a picture permit.

That is the same kind of environment cost O41 and O61 took out of the timing tiers and the 3840 runs. But arm I's
windows are 1080, so O61 keeps the switch for m14e and m26. Nothing in the product changes the result here, and the
causal rule is the owner's (Q115.a, Q118): it is not loosened, and the run is not re-run until it passes. With the
measured rate of about 2 in 11 per Run line, and two arm I lines in tier 2 (m14e, m26), epoch 12 can stop on one of
them. See ask 1.

## Checks

| what                                       | when (UTC)              | where                         | result                                                     |
| ------------------------------------------ | ----------------------- | ----------------------------- | ---------------------------------------------------------- |
| `node --test .../gate/gate.test.mjs`       | before each push        | CPUs 2,3, nice 19             | 39 pass, 0 fail                                            |
| `pnpm typecheck`                           | 15:52Z at c739c90       | CPUs 2,3, nice 19             | exit 0                                                     |
| `pnpm lint`                                | 15:55Z at c739c90       | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)                            |
| biome check docs/design/29-b1/ e2e/ tools/ | before each push        |                               | clean (one regex warning in the new test fixed in 69574ee) |
| vitest tools/ e2e/                         | 16:00Z at 69574ee       | CPUs 2,3, nice 19             | 68 files, 955 passed                                       |
| whole unit suite (`pnpm test`)             | 16:38-16:59Z at 69574ee | heavy lock, CPUs 2,3, nice 19 | exit 0; 636 files, 8092 passed, 1 skipped                  |

## Open items

None of this step's plan items are open. The gate's epoch 12 (O62) is the next step.

## Asks

1. (not blocking) With the switch, arm I failed its Q115.a causal check 2 times in 11 (m26's clean-tree baseline, and
   1 of 10 alone). Without the switch it failed 0 times in 10, and it has never failed in tiers 0 and 4. The cause
   measured is SwiftShader's CPU time on two pinned CPUs, which lengthens a live wait that a picture decode then
   overlaps at its tail. O61 keeps the switch for arm I's 1080 lines (m14e, m26), so epoch 12 can stop on either of
   them. Should m14e's and m26's arm I lines in tier 2 keep running with the switch, as O61 has it now? Or should arm I,
   like the timing tiers and the 3840 runs, run without it?
