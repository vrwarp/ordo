# Answers14: O44 gate driver: docs lint preflight and docs-only lint reopen (2026-12-08)

Worktree /home/user/wt/Answers14, branch b1r/Answers14, from origin/claude/gallant-cray-w126y8 at 8744c86. Commits:
44d89e9 (driver and tests) and this notes commit. Only docs/design/29-b1/gate/ changed; no package changed, so the
whole unit suite was not re-run (per the step). APP_VERSION unchanged (0.12.5).

## What

docs/design/29-b1/gate/gate.mjs:

1. `run`: after the sticky-stop and over-budget checks and before gate-start, `biome check
   --diagnostic-level=error docs/design/29-b1/`. When it fails, the driver prints `GATE: not started at <key>: ...`
   with biome's output and exits 5 (new exit code, in the header), writing no ledger record. `docsLintPreflight(r)`
   is the pure decision; the biome command is `pnpm exec biome` (override `GATE_BIOME`, used by the test).
2. `reopen O<n>`: an attempt with a stop is still refused, except when `docsLintStopRefusal` passes: exactly one
   stop, tier 1, item `lint`, reason `fail`; the only non-pass run-end is that lint run with exit 1 (biome's error
   exit, not a crash); and now both `biome check --diagnostic-level=error docs/design/29-b1/` and the same over the
   whole tree pass. Why the whole-tree check proves the error was confined to the folder: the code key hashes every
   tracked path outside docs/design/29-b1/ and tier 1 stops on a dirty tree, so the files outside the folder are the
   ones the stopped run linted; they pass now, so they passed then. (The stop's log cannot show it: biome's default
   20-diagnostic limit hid the one error behind 31 warnings in the epoch 4 log.) The biome checks run only for a stop
   of that shape. The reopen record carries `cause: docs-lint-stop` (or `over-budget`). A same-plan reopen is allowed
   for this cause (the plan did not cause the stop). A named decision is still required.

gate.test.mjs: six O44 cases (the preflight decision; a subprocess `run` in a temporary git repo with a misformatted
docs/design/29-b1/slip.mjs: exit 5, the file named, no ledger file; reopen accepted for the epoch 4 stop's exact
ledger shape; refused while the folder fails; refused (sticky) when the whole tree still fails; and sticky with biome
never consulted for a unit test failure, a lint crash (exit 137), a dirty-tree lint stop and a tier-2 stop).

## Red first (each change reverted alone; quoted)

- R0, driver at 8744c86: `SyntaxError: The requested module './gate.mjs' does not provide an export named
  'docsLintPreflight'` (`# pass 0 # fail 1`).
- R1, preflight wiring removed (`const pre = null`): `not ok 2 - O44: run refuses to start (exit 5) and writes no
  ledger record ...` `expected: 5` `actual: 4` (the old driver went on past gate-start).
- R2, old rule (every stop sticky): `not ok 3 - O44: reopen accepts a lint-only stop ...` `actual: 'the attempt
  stopped: a stop is sticky per code key'`; `not ok 4 - ... still refuses while docs/design/29-b1/ fails biome`.
- R3, whole-tree check dropped: `not ok 5 - O44: a lint stop with an error outside docs/design/29-b1/ stays sticky`
  `actual: ~`.
- R4, stop-shape checks dropped: `not ok 6 - O44: a test failure, a lint crash or any other stop stays sticky, and
  biome is not consulted` `error: 'lintNow called for a stop that is not lint-only'`.
- Green: `node --test docs/design/29-b1/gate/gate.test.mjs` 26 pass, 0 fail (20 earlier cases unchanged).
- Control for the subprocess case: the same temporary repo with the file formatted, `biome check
  --diagnostic-level=error docs/design/29-b1/` exits 0, so the exit 5 is the slip and not the setup.

The preflight caught this step's own slip before push: the first test draft failed `biome check docs/design/29-b1/`
(formatter, gate.test.mjs); formatted, then green.

## Runs at 44d89e9

- `biome check --diagnostic-level=error docs/design/29-b1/`: 119 files, 0 errors. `pnpm lint`: exit 0 (31 warnings,
  as before). `pnpm typecheck` (taskset 2,3, nice 19): exit 0. gate.test.mjs: 26/26.

## Reopen of 7bd3369204ca04c0

`gate.mjs status` at 44d89e9 still gave code key 7bd3369204ca04c0, attempt 1, stopped at tier 1 lint. At
10:06:24Z: `node docs/design/29-b1/gate/gate.mjs reopen O44` -> `GATE: new attempt at 7bd3369204ca04c0 after O44;
plan 6f8a77001de42c11` (exit 0); ledger record `type: reopen, decision: O44, cause: docs-lint-stop, head 44d89e9`.
`status` now: attempt 2, not stopped, every tier not-run. Epoch 5 (O45) can start at this key; attempt 2's logs take
the `-a2` names.

## Open items

None.
