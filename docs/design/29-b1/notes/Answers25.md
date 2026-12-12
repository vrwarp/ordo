# Answers25: O80 (goldens-local counts head-only passing cases as equal)

Worktree /home/user/wt/Answers25, branch b1r/Answers25 from origin/claude/gallant-cray-w126y8 at b1af24e. Only
docs/design/29-b1/gate/ changed (gate.mjs, gate.test.mjs, gate-plan.json's goldens-local `about`); no product code,
no product test and no bound changed. APP_VERSION unchanged (0.12.5). No gate ledger record was written and the gate
was not started. Raw logs are in the scratchpad under a25/ (not committed).

## O80: head-only passing cases

What: gate.mjs, exported `goldenCompare(head, main, headExit, mainExit)` on the two `goldenNorm`ed outputs, used by
`goldens()` in place of `a !== b || h.exit !== m.exit`. Equal when both exit codes match, main's lines all appear in
the head's in order, and every head line between them is a case line (`  <name>: <verdict>`) that reads `ok` for a
case main does not have. A changed line, a line only main has, a head-only case that is not ok, a head-only line that
is not a case, and a case main has printed again all still differ. `goldens()` prints, per command, `<cmd>: N case(s)
only the head has, each ok:` and the lines, and the run-end record carries `added: [[cmd, N], ...]`.

gate.test.mjs case 72 (new ok cases equal, anywhere in the output, and are returned; a new MISMATCH case differs; a
missing case differs, mid-output and last; a changed case differs, mid-output and last; a case gone ok to MISMATCH
differs; a case printed twice differs; a new non-case line differs; exit codes differing differ, with identical
output and with only new ok cases). Red first by temporary edits of `goldenCompare`, each restored from a saved copy
(18:43:55-18:44:51Z):

```
== strict (line by line, as before O80)
not ok 1 - O80: goldens-local counts a head-only passing case as equal; any other difference still differs
    new ok cases are equal
== lax (exit codes only)
not ok 1 - O80: ...
    a new MISMATCH case
  expected: false
  actual: true
== exit codes not compared
not ok 1 - O80: ...
    exit codes differ
== any ok line counts as new, main's lines not all required
not ok 1 - O80: ...
    a missing last case
== any head-only ok line counts as new (name not checked against main)
not ok 1 - O80: ...
    a case printed twice
```

(The last two mutants first survived the case; the "last case" and "printed twice" assertions were added so that each
rule of `goldenCompare` is held by one on its own.) Green: `# pass 72 # fail 0`.

## Found on the way: the driver's loadavg line

goldens-local had not run through the driver's `exec` in any epoch. `exec` writes `cat /proc/loadavg` as the first
line of every log, and `goldenNorm` kept it, so under the driver all three golden commands compared DIFFERENT on that
line alone. Run 1 below (at c5e866e, O80's compare in place) shows it:

```
pnpm --filter @ordo/renderer golden: head exit 1 (0.08 min), main exit 1 (0.07 min): DIFFERENT
pnpm --filter @ordo/renderer late-font: head exit 0 (0.03 min), main exit 0 (0.03 min): DIFFERENT
pnpm --filter @ordo/renderer golden:compositor: head exit 0 (0.14 min), main exit 0 (0.15 min): DIFFERENT
diff main head (golden):
1c1
< 0.48 0.26 0.10 1/176 4150
---
> 0.26 0.21 0.09 2/172 4019
```

(the same single line for late-font; golden:compositor that line plus the five scaled-* lines.) Fix: `goldenNorm`
drops a line of exactly the /proc/loadavg shape (`LOADAVG_LINE`). gate.test.mjs case 73 (two logs differing only in
that line compare equal; a case line holding such numbers, and a near-miss shape, stay). Red first at c5e866e, before
the fix (18:46:52Z):

```
not ok 2 - O80: goldens-local drops the /proc/loadavg line the driver's exec writes at the top of each log
    + '0.26 0.21 0.09 2/172 4019\n  late-font: ok in #'
    - '  late-font: ok in #'
```

Green: `# pass 73 # fail 0`.

## goldens-local as the driver runs it (outside the gate, no ledger record)

Harness: scratchpad a25/h/goldens.mjs, cwd the head worktree. Each command runs with `exec`'s inner command verbatim
(tier 3: t0 file, heavy.owner line, `cat /proc/loadavg`, `bash -c <cmd>`, no quiet wait, no pin) under `flock
/dev/shm/b1/heavy.lock`, env `runEnv(process.env, {}, 3, false)` (CHROMIUM_KEEP_GL_SWITCHES=1), head in
/home/user/wt/Answers25, main in /home/user/wt/Scout16-main (4c712d2); judged with this head's `goldenNorm(_, [head,
main])` and `goldenCompare`, printing as `goldens()` does.

| run | head    | when (UTC)        | golden (exits)  | late-font (exits) | golden:compositor (exits)                      | goldens-local |
| --- | ------- | ----------------- | --------------- | ----------------- | ---------------------------------------------- | ------------- |
| 1   | c5e866e | 18:46:11-18:46:41 | 1 / 1 DIFFERENT | 0 / 0 DIFFERENT   | 0 / 0 DIFFERENT (loadavg line; 5 new ok cases) | fail          |
| 2   | def4295 | 18:47:32-18:48:02 | 1 / 1 equal     | 0 / 0 equal       | 0 / 0 equal, 5 new ok cases printed            | pass          |
| 3   | def4295 | 18:48:07-18:48:38 | 1 / 1 equal     | 0 / 0 equal       | 0 / 0 equal, 5 new ok cases printed            | pass          |

Run 2's printed lines:

```
pnpm --filter @ordo/renderer golden:compositor: 5 case(s) only the head has, each ok:
  scaled-opaque: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
  scaled-fade: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
  scaled-fractional: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
  scaled-over-sprite: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
  scaled-hole-over-sprite: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))
```

`golden` exits 1 on both with the same 33 container-only MISMATCH lines (as in Answers24); golden:compositor has 43
ok lines on the head and 38 on main.

## Checks

| what                                               | when (UTC)                  | where                         | result                                                                                   |
| -------------------------------------------------- | --------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------- |
| `node --test docs/design/29-b1/gate/gate.test.mjs` | 18:47Z and before the push  | CPUs 2,3, nice 19             | 73 pass, 0 fail                                                                          |
| `biome check docs/design/29-b1/`                   | before each commit and push |                               | clean                                                                                    |
| `pnpm typecheck`                                   | 18:48-18:51Z at def4295     | CPUs 2,3, nice 19             | exit 0                                                                                   |
| `pnpm lint`                                        | 18:51Z at def4295           | CPUs 2,3, nice 19             | 31 warnings as before; 1 error, only in this file then unformatted (fixed before commit) |
| `npx vitest run tools/`                            | 18:51-18:52Z at def4295     | CPUs 2,3, nice 19             | 48 files, 755 passed                                                                     |
| whole unit suite (`pnpm test`)                     | 18:52-19:09Z at def4295     | heavy lock, CPUs 2,3, nice 19 | 636 files, 8113 passed, 1 skipped, exit 0                                                |

## Open items

None. Epoch 16 (O79) can run goldens-local.
