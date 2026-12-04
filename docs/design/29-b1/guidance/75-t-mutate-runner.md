# 75. Ticket: mutation runner hardening + the cheap unit mutations (builds on 14)

Read at origin/claude/gallant-cray-w126y8. Nothing was run; test titles quoted below were read from the files.
Files: tools/mutate.mjs (64 lines), tools/mutate.test.ts (36 lines), tools/mutations/*.patch (34), package.json:19
(`"mutate": "node tools/mutate.mjs"`), vitest.config.ts:9 (`tools/**/*.test.ts` is already collected), .gitignore.

Guidance 14 said WHAT is wrong (any non-zero = red, no sweep, no tree/build hygiene). This ticket is HOW.

## 0. Three facts that shape the implementation (not in 14)

1. `spawnSync` (mutate.mjs:52) blocks the event loop: a `process.on('SIGINT')` handler cannot run while the
   child runs, so "add a SIGINT handler" does nothing unless the child is started with async `spawn`. The
   runner must become async (top-level await is fine in .mjs).
2. The runner self-tests must NOT apply patches to the real tree: `pnpm test` runs vitest files in parallel, so a
   self-test that mutates packages/renderer/src while cue-flip.test.ts runs poisons that run. Give the runner a
   root override (`MUTATE_ROOT` env) and run every self-test in a throwaway git repo under `os.tmpdir()`.
3. Vitest reports a test timeout (e9's intended red) as a FAILED TEST in the JSON report, while a hang of the
   whole process, ENOENT, an import/transform error and "No test files found" produce no failed test with a
   name. So "Expect: matched against failed test names in the JSON report" separates all of 14's wrong-reason
   reds with one rule, and e9 needs no special case.

## 1. Patch header format (replaces the two-line header)

```
<id>: <what it breaks>. Red: <files/titles, prose>
Run: pnpm mutate <id> -- <command>            (1..n; ALL must go red)
Expect: <regex>                               (1..n after each Run; binds to the Run above it)
Build: <command>                              (0..1; marks an e2e mutation)
Timeout: <seconds>                            (0..1; default 180 unit, 1800 with Build)
<blank>
diff --git ...
```

- `Run:` is parsed after the literal `--`; tokens split on spaces with "double quotes" honoured (m8 uses
  `-t B1`; no shell, keep `shell: false`).
- `Expect:` is a JS regex source, tested against `"<relative file> > <describe> > <title>"` of each FAILED test.
  A Run is red only if every one of its Expect lines matches at least one failed test.
- Several `Run:` lines = several independent commands (14 item 4f: "one Run line per arm"); the mutation is red
  only if every Run is red. Any green Run -> exit 1 naming that Run.
- All 34 existing patches need an `Expect:` line added (one commit, mechanical: take the title the `Red:` prose
  already names). Example for a4:
  `Expect: cue-flip\.test\.ts > CueFlips > evicted after the probe, before the flip`.
  e9: `Expect: memsample\.test\.ts > .*` plus the title of the hung-read test (a timeout fails that test).

## 2. tools/mutate.mjs: rewrite (keep the CLI; add `--all`, `--no-baseline`, `--unit`)

Exit codes (document in the header comment, lines 5-8):
0 red as expected | 1 stayed green | 2 runner error, NOT red | 3 could not revert/rebuild | 130 interrupted, reverted.

Line pointers:
- :16 `const ROOT = process.env.MUTATE_ROOT ?? join(...)`.
- :19-21 `git()` -> add a capturing variant (`stdio: 'pipe', encoding: 'utf8'`) for status/numstat.
- :24-32 `--list` unchanged; add a third column `unit|e2e` (Build present).
- :39 `--revert`: also delete the lock; if `git apply -R` fails fall back to `git checkout -- <patch files>`.
- :40-43 before apply: preconditions (below). Stale patch stays exit 2.
- :45-48 "apply and leave applied": write the lock too, so the gate refuses to run past it.
- :49-58 replace with the protocol below. :59-64 replace with the verdict table.

Protocol for one id (`runOne(id, opts)` returning `{id, verdict, detail}`; `--all` loops it):

```js
const files = gitOut(['apply', '--numstat', patch])
  .split('\n')
  .filter(Boolean)
  .map((l) => l.split('\t')[2]);
// (a) lock
if (existsSync(LOCK))
  fail(2, `lock ${LOCK} exists (${readFileSync(LOCK, 'utf8')}); run: pnpm mutate <id> --revert`);
// (b) clean tree: the patch's files must equal HEAD (index and worktree)
if (gitOut(['status', '--porcelain', '--', ...files]) !== '')
  fail(2, 'files the mutation touches are modified');
const before = gitOut(['diff', 'HEAD', '--stat']); // whole-tree fingerprint (use a sha1 of `git diff HEAD`)
// (c) baseline: each distinct Run command on the clean tree must exit 0 with >0 tests and 0 failed
for (const run of runs)
  if (!opts.noBaseline && !baselineCache.has(run.key)) {
    const r = await exec(run); // see exec below
    if (r.error || r.signal || r.code !== 0 || r.failed.length || r.total === 0)
      fail(2, `baseline is not green for: ${run.text}`); // "already red on the clean tree"
    baselineCache.set(run.key, true);
  }
// (d) apply under lock, handlers installed BEFORE apply
writeFileSync(LOCK, JSON.stringify({ id, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
let child = null,
  interrupted = false;
const onSig = () => {
  interrupted = true;
  child?.kill('SIGTERM');
}; // revert happens in finally below
process.on('SIGINT', onSig);
process.on('SIGTERM', onSig);
process.on('SIGHUP', onSig);
let results = [];
try {
  if (!git(['apply', patch])) fail(2, 'patch does not apply');
  if (build && (await exec(build)).code !== 0) fail(2, 'Build failed with the mutation applied (not red)');
  for (const run of runs) {
    if (interrupted) break;
    results.push(await exec(run));
  }
} finally {
  const reverted = git(['apply', '-R', patch]) || git(['checkout', '--', ...files]);
  let rebuilt = true;
  if (reverted && build) rebuilt = (await exec(build)).code === 0; // dist must hold clean code again
  if (reverted && rebuilt && sha(gitOut(['diff', 'HEAD'])) === beforeSha) rmSync(LOCK, { force: true });
  else {
    console.error(`mutation ${id}: NOT restored (reverted=${reverted} rebuilt=${rebuilt}); lock kept`);
    process.exitCode = 3;
  }
}
if (interrupted) process.exit(130);
```

`exec(run)`: async `spawn(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: false })` wrapped in a promise that
resolves `{ code, signal, error, total, failed: string[] }`; `child` is set while it runs; a `Timeout:` timer
kills it and marks `error: 'timeout'`. JSON report:
- command contains `vitest`: append `--reporter=default --reporter=json --outputFile.json=<tmp>/r.json`.
  Read `numTotalTests` and every `testResults[].assertionResults[]` with `status === 'failed'`; name =
  `relative(ROOT, testResults[].name) + ' > ' + fullName.replace(/ /, ...)`: simplest is
  `[file, ...ancestorTitles, title].join(' > ')`. A `testResults[]` entry with `status: 'failed'` and no
  assertionResults (import/transform error) contributes NO name -> cannot match Expect -> exit 2.
- command contains `playwright`: set env `PLAYWRIGHT_JSON_OUTPUT_NAME=<tmp>/r.json` and append
  `--reporter=line,json`; walk `suites[].suites[].specs[]`, failed = a spec with `ok === false`, name =
  `[file, ...suite titles, spec.title].join(' > ')`; total = `stats.expected + stats.unexpected + stats.flaky`.
- anything else (`true`, `false`, scripts): no report; total and failed unknown -> can only be green (exit 0 of
  the command) or runner error. This is what makes `-- false` exit 2.

Verdict per Run, in this order:
1. `error` (ENOENT, timeout) or `signal` or `code === null` -> **2** "runner error, not red".
2. `code === 0` -> **1** "stayed GREEN".
3. report missing/unparseable, or `total === 0` -> **2** "no tests ran (renamed file? filter matched nothing?)".
4. some Expect line matches no failed test -> **2** "red for another reason", print the failed names.
5. else red. Print `id  run#  failed/total  matched Expect`. Failed tests matching no Expect are printed as
   "also red" (allowed: the baseline was green, so the mutation caused them).
   Mutation verdict = worst over its Runs with precedence 3 > 2 > 1 > 0.

`--all [--unit] [--grep <re>] [--no-baseline]`: require `git status --porcelain --untracked-files=no` empty
for the whole tree; ids sorted; `--unit` skips patches with `Build:`; baseline cached by command string (m2, a4,
a6, a7-a9 share the same three files: one baseline, not ten); after each id re-check the tree sha; stop at the
first exit 3; print one table (id, verdict, failed/total, seconds) and write `test-results/mutations.json`;
exit = worst verdict. A patch with no `Expect:` is exit 2 in `--all` (single-id mode may warn only until the
header commit lands, then make it exit 2 too).

Lock: `tools/mutations/.applied`; add it to .gitignore (it must not count as a dirty tree). Three readers:
mutate.mjs (above), the e2e global setup (guidance 15 owns that file: first line
`if (existsSync('tools/mutations/.applied')) throw new Error('a mutation is applied; pnpm mutate <id> --revert')`),
and the gate driver (guidance 27) before every arm. `-- <command>` given on the CLI still works and overrides the
patch's Run lines, but the patch's Expect lines still apply (so `pnpm mutate a4 -- false` is exit 2, never red).

## 3. tools/mutate.test.ts

Keep the two existing tests; tighten the static one and add runner self-tests in a temp repo.

Static (extend the test at :20-29, and add one):
- header: line 1 `^<id>: .*Red: `; at least one `Run: pnpm mutate <id> -- `; at least one `Expect:` per Run and
  each compiles with `new RegExp`; at most one `Build:`; nothing else before the blank line.
- `every path a Run or Expect names exists`: tokens of Run ending in `.ts` exist under ROOT; the file part of
  each Expect (text before the first `>`, unescaped) exists; the title part, unescaped, occurs in that file
  (plain `includes` on the literal prefix up to the first regex metacharacter). Catches renamed tests and files
  without running anything. Red-first: rename the title in a4's Expect -> this test names a4.
- `no mutation is applied`: `tools/mutations/.applied` does not exist.

Self-tests (`describe('mutate runner')`; helper `repo()` = mkdtemp, `git init`, write `v.txt` = `1\n`, a
`check.mjs` that exits 0 iff v.txt is `1`, a fake reporter script `rep.mjs <out> <status> <name>` that writes a
vitest-shaped JSON to the path given after `--outputFile.json=` and exits 1 when status is failed; commit; write
`tools/mutations/x.patch` changing v.txt to `2`; run `node <real mutate.mjs>` with `MUTATE_ROOT=<tmp>`).
To let the fake stand in for vitest, the runner detects vitest by the token `vitest` in argv, so name the fake
`vitest-fake.mjs` or pass a literal `vitest` argument it ignores.

| test name                                                             | setup                                                                                                                        | assert                                                                                     | red-first mutation of the runner                                              |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| a command that passes with the mutation applied is green: exit 1      | Run = fake that always passes                                                                                                | status 1, v.txt back to `1`                                                                | return 0 when code === 0                                                      |
| a failing test that matches Expect is red: exit 0                     | fake fails test `t.test.ts > s > bites`; Expect `bites`                                                                      | status 0, stdout has `1/1`                                                                 | - (the positive control)                                                      |
| a failure that matches no Expect is a runner error, not red           | fake fails `other`; Expect `bites`                                                                                           | status 2, stderr `another reason`                                                          | drop verdict step 4 (today's behaviour)                                       |
| a command that cannot start is a runner error, not red                | CLI `-- /nonexistent-cmd`                                                                                                    | status 2                                                                                   | `status ?? 1` (mutate.mjs:52 as it is)                                        |
| a command killed by a signal is a runner error                        | fake does `process.kill(process.pid,'SIGKILL')`                                                                              | status 2                                                                                   | ignore `signal`                                                               |
| no tests collected is a runner error                                  | fake writes `numTotalTests: 0`, exits 1                                                                                      | status 2                                                                                   | drop step 3                                                                   |
| baseline already red is a runner error and the patch is never applied | make check fail on the clean tree                                                                                            | status 2; v.txt never `2` (fake appends v.txt content to a log each run; log has only `1`) | skip the baseline                                                             |
| `--no-baseline` skips it and says so                                  | same, with flag                                                                                                              | stdout `baseline skipped`                                                                  | -                                                                             |
| a stale patch is a runner error and leaves no lock                    | patch against other content                                                                                                  | status 2; no `.applied`                                                                    | -                                                                             |
| refuses a dirty file the patch touches                                | write v.txt `1 \n` uncommitted                                                                                               | status 2; content untouched                                                                | drop precondition (b)                                                         |
| refuses to start while the lock exists                                | pre-create `.applied`                                                                                                        | status 2; v.txt `1`                                                                        | drop (a)                                                                      |
| the tree is identical before and after, and the lock is gone          | any red run                                                                                                                  | `git status --porcelain` empty; no `.applied`                                              | remove the revert                                                             |
| SIGINT during the run reverts and exits 130                           | fake sleeps 30 s after touching a `started` file; test spawns the runner async, waits for `started`, `runner.kill('SIGINT')` | exit 130; v.txt `1`; no lock; within 5 s                                                   | go back to spawnSync (the handler never runs; test times out)                 |
| Build runs after apply and again after revert                         | Build = script copying v.txt to `dist.txt` and appending to `build.log`                                                      | build.log has 2 lines; dist.txt `1` at the end; the Run saw dist.txt `2`                   | drop the rebuild in `finally` (dist.txt stays `2`: 14 item 3's silent poison) |
| a Build that fails with the mutation applied is a runner error        | Build exits 1 when v.txt is `2`                                                                                              | status 2, reverted                                                                         | count it as red                                                               |
| a failed rebuild keeps the lock and exits 3                           | Build fails on its 2nd call                                                                                                  | status 3; `.applied` exists                                                                | -                                                                             |
| several Run lines: all must be red                                    | two Runs, second passes                                                                                                      | status 1 naming run 2                                                                      | `some` instead of `every`                                                     |
| `--all` sweeps every patch, prints one row each, exits with the worst | patches x (red), y (green), z (no Expect match)                                                                              | status 2; three rows; tree clean                                                           | exit with the last verdict                                                    |
| `--all --unit` skips patches with a Build line                        | add w with Build                                                                                                             | w absent from the table                                                                    | -                                                                             |
| `--all` refuses a dirty tree                                          | modify an unrelated tracked file                                                                                             | status 2 before any apply                                                                  | -                                                                             |

Each self-test takes well under a second except SIGINT (~1 s); give the describe a 20 s timeout.

## 4. The cheap unit mutations (add after the runner; all vitest, no Build)

Write each as a patch with the new header. "Expect" is the existing title I read; where none exists the test to
add is given: add the test FIRST, see it green, then confirm the patch turns it red through the runner.

| id   | file:line at tip                                   | change                                                                                                                                        | Run files                                                               | Expect (title) / test to add                                                                                                                                                                                                                                                                                                                           |
| ---- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a4b  | packages/renderer/src/cue-flip.ts:76-79, 85-88     | move the `holdFlip`/`host.flip` loop above `if (missing.length)`, guarded `if (ls && (x.key === '' or ls.holds(x.key)))`; ack stays `missing` | cue-flip.test.ts, apps/output/src/render-side.contract.test.ts          | `evicted after the probe, before the flip: the answer is missing(key) and no layer flips` (:95). If green: that test evicts the only layer; ADD `a two-layer cue with one key evicted flips neither layer` (slide held, media evicted -> host.flip never called, no holdKey set)                                                                       |
| a7   | cue-flip.ts:130                                    | `if (done)` -> `if (done or gone)`                                                                                                            | cue-flip.test.ts                                                        | `a cue superseded by a newer GO on its layer releases its holds and records no flip` (:150)                                                                                                                                                                                                                                                            |
| a8   | cue-flip.ts:126                                    | delete the line (never `gone`)                                                                                                                | cue-flip.test.ts                                                        | same :150 title (holds not released). Also ADD `a superseded cue leaves nothing pending` asserting a later frame records no flip for it                                                                                                                                                                                                                |
| a9   | cue-flip.ts:139                                    | delete the `pending.some(...)` continue                                                                                                       | cue-flip.test.ts                                                        | none found by title: ADD `two pending cues flip the same key on a layer: settling the first keeps the hold for the second` (flip cue 1 and cue 2 to key K on the slide layer plus a second layer that supersedes cue 1; after the frame `layers[slide].holdKey === K`; then an offer of another key does not evict K)                                  |
| m2c  | packages/renderer/src/stacks.ts:272                | `key !== '' && key === this.holdKey` (expectKey ignored)                                                                                      | stacks.test.ts, cue-flip.test.ts                                        | `a multi-layer cue: the next cue armed between expectFlip and flip evicts none of the layers` (:52) and the stacks `B1 eviction safety` case                                                                                                                                                                                                           |
| m2d  | stacks.ts:272                                      | `key !== '' && key === this.expectKey` (holdKey ignored)                                                                                      | same                                                                    | `the next cue's expectFlip does not unprotect a GO that has not presented` (:135)                                                                                                                                                                                                                                                                      |
| m9b  | packages/renderer/src/ring.ts:43                   | `get dropped()` returns 0                                                                                                                     | ring.test.ts, e2e/flipring.test.ts                                      | `counts dropped exactly on overflow and keeps the newest records, oldest first` (ring :48); second Expect `fails a snapshot whose records are not the contiguous newest ones` only if that test builds its snapshot from a real FlipRing (else one Expect)                                                                                             |
| m9c  | packages/renderer/src/picture-contract.ts:44       | `FLIP_RING_RECORDS = 256` (the constant, not m9's constructor default)                                                                        | ring.test.ts (NOT bounds.test.ts, so the red is behaviour, not the pin) | `holds arm N's worst window at the Phase 0 peak rate without dropping` (ring :80)                                                                                                                                                                                                                                                                      |
| b3b  | apps/output/src/picture-decode.ts:321              | delete `b.close()` in the over-size branch                                                                                                    | picture-decode.test.ts                                                  | `refuses a picture taller than 1080, or a decode that came out larger than the cap, closing it` (:205)                                                                                                                                                                                                                                                 |
| b4b  | picture-decode.ts:320-324                          | delete the whole post-decode size branch                                                                                                      | picture-decode.test.ts                                                  | same :205 (delivered instead of refused)                                                                                                                                                                                                                                                                                                               |
| b3c  | picture-decode.ts:328                              | delete `b.close()` in the `catch`                                                                                                             | picture-decode.test.ts                                                  | `a picture the render port cannot take is closed and reported unavailable` (:221)                                                                                                                                                                                                                                                                      |
| b3d  | picture-decode.ts:317                              | `b.close(); b.close();`                                                                                                                       | picture-decode.test.ts                                                  | `microbench: 20 rapid pictures cancelled one after the other close every bitmap they decoded` (:231) ONLY if it counts closes per bitmap exactly; if green, change its assertion from "closed" to `closes === 1` per bitmap in the fake bitmap                                                                                                         |
| e2b  | e2e/flipring.ts:185-187                            | delete the `late > lateFailMs` reason                                                                                                         | e2e/flipring.test.ts                                                    | `fails a timer more than 150 ms late on its own, even when the subtraction would pass the hold` (:149)                                                                                                                                                                                                                                                 |
| e4b  | e2e/flipring.ts:252                                | delete the `assertNoDrops` call in classifyLost                                                                                               | e2e/flipring.test.ts                                                    | `refuses a wrapped ring before classifying` (:270). Watch: classifyLost may reach realFramesBetween (:92), which asserts too -> stays red by the other call or green; if the Expect matches through :92 the mutation is not minimal: make the test's wrapped ring fail BEFORE any realFramesBetween call (assert the message names classifyLost's arm) |
| e4c  | e2e/flipring.ts:92                                 | delete the call in realFramesBetween                                                                                                          | e2e/flipring.test.ts                                                    | `fails a ring that dropped records before counting anything` (:116)                                                                                                                                                                                                                                                                                    |
| m21c | apps/output/src/picture-contract.ts:33             | `LATE_TIMER_FAIL_MS = 151`                                                                                                                    | apps/output/src/bounds.test.ts                                          | `the owner-pinned values are the decided ones` (:41)                                                                                                                                                                                                                                                                                                   |
| m21d | picture-contract.ts:27                             | `HOLD_BOUND_MS = 183.3` literal -> `PICTURE_FIRST_DRAW_MS + 3 * FRAME_MS_60`                                                                  | bounds.test.ts                                                          | `the derived values keep their derivations` (:79). And check m21 (150 -> other) reddens BOTH :41 and :79: add both as Expect lines to m21 so a derivation test that recomputes from the mutated value is seen                                                                                                                                          |
| m21e | docs/design/29-prerender-and-limits.md:666 or :669 | `150 ms` -> `160 ms` in the chain block                                                                                                       | bounds.test.ts                                                          | `design/29's B1 chain block states the same numbers` (:53). If green the test reads only one of the three 150s: make it check each occurrence in the block                                                                                                                                                                                             |

Note for the doc mutations (m21b, m21e): the clean-tree precondition is on the patch's files, so a doc edit in
progress blocks only these two; that is intended.

## 5. Order and dependencies

1. Runner rewrite + self-tests (sections 2, 3) in one commit; `.gitignore` gets `tools/mutations/.applied`.
   No dependency on C1 or the arms. Self-tests first (they are red against today's runner: ENOENT -> "red",
   no-Expect -> "red", SIGINT leaves the tree mutated).
2. Header commit: `Expect:` on all 34 patches; then `pnpm mutate --all --unit` at the tip. Expect surprises here
   (14 item 2: m2/m2b/a4/a6 not re-swept since 416dc6e rewrote `presented`); fix patches, not the runner.
3. Section 4's patches, each with its added test where the table says ADD; re-run `--all --unit`.
4. Hand-offs: guidance 16 (CI) gets one step `pnpm mutate --all --unit` after the unit tests (it needs a clean
   checkout, which CI has; about 50 short vitest runs plus cached baselines); guidance 15 gets the lock check in
   the e2e global setup; guidance 27 (gate driver) runs `pnpm mutate --all` (with Build mutations) and refuses to
   start an arm while the lock exists; c2a gets a second Run (the shell spec) with `Build:` once the driver
   exists.
5. Not in this ticket: the C1/E-arm mutations (m1, m3-m6, m11, m13, m15-m20, m22); they use the same header and
   need `Build:`.

## 6. Risks to watch while implementing

- Do not run `pnpm mutate` (real tree) concurrently with `pnpm test`, the gate or another worktree's build of
  the same checkout; the lock covers one checkout only (/home/user/wt/* have their own).
- `git apply -R` can fail if a formatter-on-save touched the file mid-run; the `git checkout -- <files>` fallback
  is safe only because precondition (b) proved those files equal HEAD.
- Vitest's JSON goes to a temp file, never stdout (stdout stays the human reporter); delete it per Run so a
  stale report from the baseline cannot satisfy the mutated run.
- A baseline doubles the sweep time; cache by exact command string and keep `--no-baseline` out of CI.
- `a6`/`b5` style `if (false && ...)` patches trip lint only if lint runs with a mutation applied: it never
  should (lock).
