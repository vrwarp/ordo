# Answers23: O72 (O61 narrowed to runs whose windows are all renderer=2d) and O73 (picture-arms-3840 stays off)

Worktree /home/user/wt/Answers23, branch b1r/Answers23 from origin/claude/gallant-cray-w126y8 at 73b2344 (the plan's
O72-O74). Driver commit b050ad8. APP_VERSION unchanged (0.12.5). No product code, no test outside the gate's own
gate.test.mjs and no bound changed; the Q134 void cap is unchanged. Raw logs are in the scratchpad under a23/
(`red-A.txt` to `red-D.txt`, `wide-after.txt`, `e3840.log`, `e3840.json`, `build.log`, `tc.log`, `lint.log`,
`tools.log`, `unit.log`), not committed.

## What changed

The property is declared, not guessed: gate-plan.json gains `renderer2d.files`, the spec files whose output windows
are all `renderer=2d`:

- `prerender.spec.ts`, `prerender-lo.spec.ts` (the picture arms; both register their arms from e2e/prerender-arms.ts,
  which opens every window through `roleWindow` with a `test=1&renderer=2d&...` query: lines 83, 92, 1133, 2008,
  2297, 2483 at this head).

docs/design/29-b1/gate/gate.mjs:

- `listedIn` rows carry their spec file. `gpuIn(out)` lists the tests of a listing outside `renderer2d.files`.
- `dropsSwitch(wide, o65, gpu)`: true only when O61 (`wide`, a 3840 test) or O65 (`o65`, arm I's mutation Run line)
  asks for it and `gpu` is empty. `switchOn`, `runEnv` and the O41 tiers are as before; every caller now passes
  `dropsSwitch(...)` instead of "wide or o65".
- `suiteSelection(cmd)`: one listing of a tier 3 suite read for `wide` and `gpu`. tier3Item uses it, passes `gpu` to
  `runPlain`, and the O64 re-run uses the same `dropsSwitch(wide, [], gpu)` as its first run.
- `mutRunLines` lists `gpu` per Run line; `mutRunEnv(runs, wideOf, tier, o65Of, gpuOf)` gives MUTATE_RUN_ENV only to a
  Run line that drops the switch under the rule above.
- `switchLine(name, tier, wide, o65, gpu)` prints, for a run that O61 or O65 would have taken off the switch but that
  keeps it, `CHROMIUM_KEEP_GL_SWITCHES=1 on (O72: <n> tests outside renderer2d.files (windows not all renderer=2d):
  <tests>)`. The ledger's run-start (and a mutation chunk's `runLines`) record those tests as `o72`.
- `gate.mjs wide` prints the result (below).

Tier 0, 4, 5 and 6 are untouched (O41: never the switch).

## The driver's switch table (`node docs/design/29-b1/gate/gate.mjs wide`, 09:33Z, at the driver commit)

38 lines, 30 on, 8 off. The only line that changed from the same table before this step (09:28Z) is:

- `GATE: t3 e2e-chromium-3840: CHROMIUM_KEEP_GL_SWITCHES=1 on (O72: 10 tests outside renderer2d.files (windows not all
  renderer=2d): effect-units.spec.ts > shadows past ...; ...; pptx-native.spec.ts > an imported PowerPoint deck ...)`.
  It was `off (O61: 10 tests open a 3840 window: ...)`.

The 8 lines still off (all prerender.spec.ts, all renderer=2d):

- O61: t3 picture-arms-3840 (arm Q2, arm Q; O73), gf11c, gf11f, m17, m18e's arm Q2 line, o33.
- O65: m14e, m26 (arm I).

## Failing first (`node --test docs/design/29-b1/gate/gate.test.mjs`)

Eight new cases (57-64) and one updated source pin (51, O64's re-run: it pinned `wide: wide.length > 0`, now
`wide: dropsSwitch(wide, [], gpu)`, i.e. still "the re-run has the first run's switch"). Shown red by temporary edits,
each restored from a saved copy, never committed:

| mutation                                                                | red                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A: `dropsSwitch` ignores `gpu` (O61 as before)                          | `not ok` 60, 61 (MUTATE_RUN_ENV gave the mixed line `CHROMIUM_KEEP_GL_SWITCHES: null`), 62, 63 (`e2e-chromium-3840 keeps the switch`: `false !== true`); 60 pass, 4 fail                               |
| B: `renderer2d` removed from the plan                                   | `not ok` 55, 57, 59, 63, 64 (`the O61 and O65 mutation Run lines ... still drop it`: `+ [] - ['gf11c', 'gf11f', ...]`, so picture-arms-3840 and every arm line would keep the switch); 59 pass, 5 fail |
| C: the O64 re-run keeps `wide: wide.length > 0`                         | `not ok` 51 and 63 (`did not match /wide: dropsSwitch\(wide, \[\], gpu\)/`); 62 pass, 2 fail                                                                                                           |
| D: prerender-arms.ts `const Q = 'test=1&renderer=webgpu&res=1920x1080'` | `not ok 58 - O72: every output window the declared files open is renderer=2d` (`+ actual - expected`); 63 pass, 1 fail                                                                                 |

Green after: `# pass 64 # fail 0` (before each push).

Case 58 is the pin that keeps the declaration honest: the two spec files open no window themselves and import their
arms from prerender-arms.ts; prerender-arms.ts has no `newPage` or `goto`, every `renderer=` in it is `renderer=2d`, and
every `test=1...` query literal starts `test=1&renderer=2d&`. A new arm that opens a webgpu window turns it red.

## e2e-chromium-3840 with the driver's environment

Under `flock /dev/shm/b1/heavy.lock` (09:34:29Z-09:39:20Z): `pnpm build` (exit 0), then the plan's own command run with
the environment the driver computes (`suiteSelection`, `dropsSwitch`, `runEnv(process.env, {...}, 3, drop)`; scratchpad
a23/run3840.mjs; the caller had no CHROMIUM_KEEP_GL_SWITCHES set). Printed `CHROMIUM_KEEP_GL_SWITCHES=1`, then:

```
  10 passed (4.3m)
exit 0
```

JSON stats: expected 10, unexpected 0, flaky 0, skipped 0. The five tests that were voided in epoch 15 (effect-units
:101, :168, live-frame :360 (A), pptx-lineart :65, pptx-native :75) all passed, as GateFix15's run with the switch did.

## Checks

| what                                               | when (UTC)              | where                         | result                                    |
| -------------------------------------------------- | ----------------------- | ----------------------------- | ----------------------------------------- |
| `node --test docs/design/29-b1/gate/gate.test.mjs` | before each push        | CPUs 2,3, nice 19             | 64 pass, 0 fail                           |
| `biome check docs/design/29-b1/`                   | before each push        |                               | clean                                     |
| `pnpm typecheck`                                   | 09:39-09:41Z at b050ad8 | CPUs 2,3, nice 19             | exit 0                                    |
| `pnpm lint`                                        | 09:41-09:42Z at b050ad8 | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)           |
| `npx vitest run tools/`                            | 09:42-09:44Z at b050ad8 | CPUs 2,3, nice 19             | 48 files, 754 passed                      |
| whole unit suite (`pnpm test`)                     | 09:44-10:05Z at b050ad8 | heavy lock, CPUs 2,3, nice 19 | 636 files, 8112 passed, 1 skipped, 1220 s |

## Open items

None of this step's plan items are open. Epoch 16 (O74) is the next step.
