# GateFix4: the gate's epoch 4 lint stop (Answers13 notes' table padding) (2026-12-08)

Worktree /home/user/wt/GateFix4, branch b1r/GateFix4, from origin/claude/gallant-cray-w126y8 at 4eaf4c9. Commits:
94d39dc (the format fix) and this notes commit. APP_VERSION unchanged (0.12.5). No package changed.

## Diagnosis

From the gate's ledger (scratchpad b1r/gate/ledger.jsonl, key 7bd3369204ca04c0): gate-start 09:38:33.639Z at head
4678bd7, run-start tier 1 `lint` 09:38:33.662Z, run-end exit 1 at 09:38:36.661Z (0.05 min), stop 09:38:36.669Z. The
lint log (logs/7bd3369204ca04c0-t1-lint-00-try1.log) has exactly one error ("Found 1 error.", 31 warnings, the same
warnings as every earlier green head). No browser ran, so there is no flip ring or trace for this stop.

Reproduced at 4eaf4c9 in this worktree: `pnpm lint` exit 1; `biome check --diagnostic-level=error .` names one file,
docs/design/29-b1/notes/Answers13.md, formatter only: the column padding of the two markdown tables at lines 21-24
(the batch counts; row 1's failed cell got longer than the header's padding) and 61-65 (the build table; its first
column was padded wider than its longest cell). The file came in with 4678bd7 (Answers13), pushed without a lint run.

Cause: a docs commit pushed without the binding rule's lint run before the push. Not a code, test or bound defect.

## Fix

`biome format --write docs/design/29-b1/notes/Answers13.md` (94d39dc). Only padding changes: the file with spaces and
dashes removed is byte-identical before and after (`diff <(git show HEAD:... | tr -d ' -') <(tr -d ' -' < ...)`
prints nothing), so no number or word in the Answers13 notes changed.

## Red first, then green (quoted)

- Red at 4eaf4c9: `pnpm lint` -> `Checked 1853 files in 4s. No fixes applied. Found 1 error. Found 31 warnings.`
  `× Some errors were emitted while running checks.` `ELIFECYCLE Command failed with exit code 1.`; the error:
  `docs/design/29-b1/notes/Answers13.md format ... × Formatter would have printed the following content:` (the two
  tables above).
- Green at 94d39dc: `pnpm lint` exit 0 (the same 31 warnings, 0 errors).
- No new test: the failing check is lint itself, run red and green above. A test that re-runs biome over the notes
  would duplicate the gate's tier-1 lint item.

## Runs at the pushed head

At 94d39dc (code tree identical to 4678bd7 and 4eaf4c9):

- `pnpm lint`: exit 0 (0 errors, 31 warnings, as before).
- `pnpm typecheck` (taskset 2,3, nice 19), 09:41-09:43Z: exit 0.
- `pnpm test` (whole unit suite, heavy lock, taskset 2,3, nice 19), 09:43:36-10:00:02Z: exit 0, 626 test files
  passed, 7991 tests passed, 1 skipped (the existing skip; no test file changed here).
- `node --test docs/design/29-b1/gate/gate.test.mjs`: 20 pass, 0 fail.

## Test-honesty review of the fix (guidance 26, lens 4)

- Claim: "lint is green at this head". Weakest program that passes: one that changes the notes' bytes in any way
  biome accepts. The fix is formatter output only and the cell-content diff above is empty, so it cannot hide a
  changed number. The gate's claims about arm M (Answers13's 49/50 and 50/50) are untouched.
- Item 6 (no skip, no loosened bound, no tolerance change): the diff is one markdown file under
  docs/design/29-b1/notes/; no e2e/, playwright.config.ts, biome.json, expect or mutation changed. biome.json's
  `files.includes` was not touched (excluding the notes from lint would have been a loosening and was not done).
- Item 1 (mutation rows): no test or arm in the diff, so no plan section 6 row is due. The red side is the lint run
  at 4eaf4c9 quoted above, red for the stated reason (one formatter error in this file, no other diagnostics).
- The gate driver's own tests (`node --test docs/design/29-b1/gate/gate.test.mjs`): 20 pass, 0 fail, unchanged.
- Finding (not fixed here; ask below): the code key leaves docs/design/29-b1/ out, while the gate's tier-1 lint
  checks it. A lint failure confined to that tree therefore makes a sticky stop that no fix can clear with a new
  key. `gate.mjs status` after the fix still reports code key 7bd3369204ca04c0, attempt 1, stopped.

## Open items

- None of this step's work. The next gate epoch cannot start at key 7bd3369204ca04c0 (sticky stop) until the ask
  below is answered.

## Asks

- (blocking for the next gate epoch; orchestrator or owner) The fix is docs-only and keeps code key
  7bd3369204ca04c0, where the stop is sticky and `reopen` refuses (it reopens only over-budget attempts). Choose:
  (a) a named decision allowing a reopen at this key for a stop whose only failure is in docs/design/29-b1/ (with a
  gate.mjs change and test for that case); (b) include in the code key every path the gate's lint checks
  (docs/design/29-b1/ notes then change the key; a gate.mjs and gate.test.mjs change); (c) wait for the next code
  change, which gives a new key. No code change was invented here to move the key.
- (non-blocking) A biome run is already in the push rule; a pre-push check of `biome check docs/design/29-b1/` in the
  gate driver's `run` before gate-start (refusing to start, writing no stop) would keep a docs slip from burning a key.
