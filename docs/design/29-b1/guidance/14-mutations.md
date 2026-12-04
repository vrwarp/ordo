# 14. Mutation testing: gaps against section 6 (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 = 38ee080. Nothing was run except `git apply --check` of each patch on
an exported copy of the tip (all 34 apply). No mutation was executed by me: "red" below is what the notes claim.

## State in one screen

34 patches: t0a t0b | m2 m2b m8 m9 m21 m21b | a4 a6 a17 a17b | b1-b6 | c2a | e1-e15.
Runner: tools/mutate.mjs (`pnpm mutate <id> -- <cmd>`); tools/mutate.test.ts checks only "first line has
`<id>: ... Red:`" and "`git apply --check` is clean". There is NO sweep command and NO CI step: section 5 gate
item 2 ("every mutation red") and section 6 ("the gate applies each") have no executable form yet.

Section 6 rows against committed patches (patch ids do not follow the table's ids):

| row                                        | committed                        | status                                                            |
| ------------------------------------------ | -------------------------------- | ----------------------------------------------------------------- |
| m1 flip-before-arm order                   | none                             | MISSING (C1 link picture path not built)                          |
| m2 expectFlip protection                   | m2, m2b, t0a (fake)              | unit done; C1-int half missing                                    |
| m3 give-up anchored at arm                 | none                             | MISSING                                                           |
| m4 fallback not cancelled                  | none                             | MISSING                                                           |
| m5 later picture replaces non-live cue     | none                             | MISSING                                                           |
| m6 cancelSuperseded off                    | none                             | MISSING (unit AND S7b e2e)                                        |
| m7 Q116 subtraction / tick check           | e2 (helper, subtraction only)    | PARTIAL: no late-timer check mutation, no C1 half                 |
| m8 pools merged                            | m8                               | done (unit)                                                       |
| m9 ring 256                                | m9                               | unit done; "every arm" e2e half missing                           |
| m10 no revalidation at flip                | a4 (named a4, not m10)           | render side done; link side missing                               |
| m11 watchdog off                           | none                             | MISSING                                                           |
| m12 rank ignored                           | b1, t0b (fake)                   | unit done; arm L half missing                                     |
| m13 plain GO runs probe/job/timer          | none                             | MISSING                                                           |
| m14 causal: busy loop + 3 holes            | e5 e6 e7 e8 (synthetic)          | unit done; real busy-loop e2e missing                             |
| m15 picture holds general permit           | none                             | MISSING and blocked: trace has no `jobKind` (E-helpers open item) |
| m16 P1 file missing/corrupt                | none                             | MISSING                                                           |
| m17 upscale removed; stale across sizes    | a17, a17b (WebGPU unit)          | PARTIAL: no Canvas 2D, no pixel e2e, no staleness                 |
| m18 S7a/b/c                                | none                             | MISSING                                                           |
| m19 give up at once for late-sent job      | none                             | MISSING                                                           |
| m20 fallback error unhandled               | none                             | MISSING                                                           |
| m21 150/183.3/150 without the doc          | m21 (code 150), m21b (doc 183.3) | PARTIAL: third value and reverse directions not mutated           |
| m22 output reads rows while capability off | none                             | MISSING                                                           |

13 of 22 rows have no patch; all 13 need C1 or the E arms, which are not on the branch. Extra, not in the
table: a6, b2-b6, c2a, e1, e3, e4, e9-e15 (fine; add them to the table or to a "helpers" appendix so the gate
list and the directory agree).

## Ranked list

### 1. Runner counts ANY non-zero exit as red (wrong-reason red, highest risk)

tools/mutate.mjs: `status = spawnSync(...).status ?? 1`, then `status !== 0` = "red as expected". So these all
pass as red: command not found (ENOENT gives status null -> 1), killed by a signal, "No test files found" after
a file is renamed, a patch that makes the module fail to transform/import, an unrelated flaky test in the same
file, a test already red on the clean tree, a timeout. e9's Run line is red BY timeout by design, so any hang
is indistinguishable from it.
Add to the runner:
- baseline: run the command on the clean tree first and require exit 0 (or a `--no-baseline` flag for slow e2e,
  recorded in the output);
- treat `status === null`, `error` set, or signal as exit 2 (runner error), not red;
- an `Expect:` line in each patch (regex over failing test names); run vitest with `--reporter=json`
  (playwright `--reporter=json`) and require: at least one failing test matches, the file collected (>0 tests
  ran), and print the failed/passed counts. A red with zero matching names = exit 2.
- self-tests in tools/mutate.test.ts (the runner has none today): `-- true` -> 1; `-- false` with no Expect
  match -> 2; `-- /nonexistent` -> 2; a stale patch -> 2; tree identical before and after (`git diff` hash).

### 2. No sweep, so "applies" stands in for "still red" (wrong-reason green, silent)

mutate.test.ts proves a patch applies, not that it still bites. A patch keeps applying while becoming a no-op
when the mutated line stops being on the path. Concrete candidates now:
- m9 mutates the constructor DEFAULT (`capacity = 256`), not FLIP_RING_RECORDS: any caller passing the constant
  explicitly (C1, the worker, an arm) is untouched and the e2e half would stay green. Mutate the constant in
  packages/renderer/src/picture-contract.ts (and let bounds.test.ts be excluded from that Run line), or add m9c.
- m8 mutates `decodePoolOf`; once C1 routes pictures another way it is dead code.
- m2/m2b/a4/a6 were run red at 09:55Z (notes A); 416dc6e later rewrote `presented`/settled in cue-flip.ts. The
  notes list green runs after it, not a mutation re-sweep. Re-run all four at the tip.
- b1-b6, m8 were swept at 7dc291e; e1-e15 at 677642c; t0a/t0b at cde5c0e. None at 38ee080.
  Add `pnpm mutate --all [--grep unit]`: parse each patch's `Run:` line (already uniform), run item 1's protocol,
  print one table, exit non-zero on any green/stale/runner error. Wire the unit sweep (34 short vitest runs) into
  ci.yml or at least the release gate script; e2e mutations into nightly. Also have mutate.test.ts assert that a
  `Run:` line exists and that every path it names exists, and that the quoted test titles in `Red:` still occur
  in those files (cheap grep; catches renamed tests such as m8's `-t B1` filter, which if it matched nothing
  would be reported green, loud but confusing).

### 3. Tree and build hygiene of the runner (can poison the real arms)

- No clean-tree precondition: start only when `git diff --quiet -- <files in patch>`; otherwise a leftover
  mutation or local edit is mixed in.
- Revert is in `finally`, which does not run on SIGINT/SIGKILL/timeout of the runner itself: add a SIGINT/SIGTERM
  handler and a lock file (`tools/mutations/.applied`) that `pnpm mutate`, the e2e global setup and the gate
  script refuse to run past.
- e2e mutations run against a BUILT output (c2a's own description says "after an output build"). Two failures:
  stale dist -> mutation not in the bundle -> green (loud); worse, the mutated bundle stays in dist after the
  source is reverted -> later arms measure mutated code, silently. For e2e mutations the runner must build
  after apply AND rebuild (or restore dist) after revert; state it in the patch (`Build:` line).

### 4. Critical behaviours with no mutation at all

a. Flip order (m1). Nothing, on real code or fakes. When C1 lands: swap the link's send order so the next cue's
arm goes before the current cue's flipCue. Red: C1 test 2 order pin and C1-int on the real pair. Today's
render-side stand-in: none exists; add one on the fake pair so the pin is proven before C1 (t0c: FakeRenderSide
processes arm before flip).
b. Monotonic give-up (m3, m19, Q127.a). Only the constant is pinned (m21). Add with C1: (m3) due = armAt + 150
instead of goReceipt + 150; (m3b) due computed from Date.now()/hub time instead of monoNow, red under a test
that steps wall time backwards; (m19) late-sent job: due = goReceipt + 150 instead of max(goReceipt, sendAt)
- 150. Helper side now: (e2b) in e2e/flipring.ts holdVerdict delete the `late > lateFailMs` reason; e2 only
       covers the subtraction, so the "separate check stays unchanged" half of Q116.a has no mutation.
       c. Never-stale (m5, m18 S7c, m17 second half). Nothing. Render side can be done now, in cue-flip.ts `presented`:
       (a7) `if (done) this.ring.flip` -> `if (done || gone)`: a superseded cue is recorded as flipped; (a8) drop
       the `gone` branch: a superseded cue stays pending and keeps its hold forever (leak plus a late false flip);
       (a9) release the hold without the "another pending cue flips the same key" check. Link side with C1: (m5)
       picture landing for a cue that is no longer live is offered/flipped; (S7c) picture keyed without its
       version so an edit serves the old bitmap, asserted by pixel/key.
       d. No partial flip on `missing`. a4 removes revalidation entirely. Not covered: flipping the layers that ARE
       held while acking `missing` (a4b: move the `holdFlip`/`host.flip` loop above the `missing` return). Red
       should be "NO layer flips" in cue-flip.test.ts / render-side contract; if no such assertion exists the
       mutation will show it.
       e. Cancel close. b3 covers one of three close sites in picture-decode.ts settlePicture. Add: (b3b) over-size
       decoded bitmap not closed (`b.width > PICTURE_MAX_WIDTH` branch; b4 only removes the pre-decode refusal by
       declared size, so also (b4b) remove the post-decode size check: a row lying about w/h gets delivered);
       (b3c) bitmap not closed when `host.deliver` throws; (b3d) double close (close in both the cancel path and the
       decode host), red on "closes once"; plus the link/renderer side with C1: (m4) fallback not cancelled when the
       picture lands, (m6) cancelSuperseded off with unit AND S7b red. Note link-core.ts already has a
       `cancelSuperseded` for scene content: m6 must name which one it disables.
       f. dropped === 0. e4 mutates the body of assertNoDrops and e7 removes one call site. Not covered: (e4b) remove
       the call in classifyLost (flipring.ts:252), (e4c) remove it in realFramesBetween (:92); (m9b) FlipRing's
       `get dropped()` returns 0: m9's own red assertion is "expected N to be +0", which a lying counter PASSES,
       so only ring.test.ts "counts dropped exactly on overflow" guards it; prove that with m9b. And the plan's
       "dropped assertion (every arm)": when arms exist, one e2e mutation (ring 256 in the built output) must turn
       every arm red, one Run line per arm.
       g. Causal check. e5-e8 exist. Gaps: (e5) is broader than hole 1: it rewrites how EVERY jobend finds its span
       (`find(k.endsWith('|key'))`), so its red may come from ordinary jobend matching, not from the cancel case.
       Make it minimal: keep the jobend branch and add a separate `fbcancel` branch that ends the span; confirm the
       failing test is the hole-1 case (item 1's Expect line). Missing: (e8b) `s.key !== w.key` removed (a job is
       its own offender); (e8c) `w.waitMs > frameMs` -> `>= 0` and -> `> 10 * frameMs`; (e8d) skipFirst default
       flipped (Q113.a); (e8e) `ok` ignores pictureBlockedMs (m15 unit half: `ok = offenders.length === 0`);
       (e8f) pictureBlockedMs summed over `checked` instead of `waits`. Real halves owed by E-arms: busy loop in
       the asset worker's picture lane -> exactly one offender; m15 needs `jobKind` in LinkTraceRecord first.
       h. Watchdog (m11), plain GO untouched (m13, m22), fallback error (m20), P1 (m16), S7a 1.5 s (m18): nothing;
       each is an e2e mutation, so item 3 applies to all of them.

### 5. Smaller holes in existing patches

- m21 family: the table says "150/183.3/150". Committed: code 150 (PICTURE_FIRST_DRAW_MS) and doc 183.3. Add
  m21c LATE_TIMER_FAIL_MS in code, m21d HOLD_BOUND_MS in code (derived: check it is not recomputed from the
  mutated 150, which would move both together and could hide a derivation test), m21e the design/29 chain block.
- t0a/t0b mutate the FAKES (picture-fakes.test-util.ts). They prove the contract suite can fail, not that real
  code is guarded; keep them out of the count of "rows covered" (m2 and b1 are the real ones).
- a17/a17b are WebGPU only. Notes A say the Canvas 2D scale was held back for a later push: m17 has no Canvas 2D
  mutation and no pixel check; add a17c when that lands.
- m2 is `return false && ...` in `protects()`: it disables expectFlip AND holdFlip together. Add m2c (expectKey
  only) and m2d (holdKey only) so a test that only passes through one of them is seen; a4's hold-until-presented
  claim has no mutation otherwise.
- a6 `if (false && ...)`, b5 `if (w && false)`: fine for vitest, but they are lint errors; keep the sweep on
  vitest only, never through a lint/typecheck step, or the red is the linter's.
- c2a's e2e half (shell.spec after a build) is described but has no Run line: one Run line per patch is all the
  sweep can execute. Allow several `Run:` lines, each required red.
- Ids: a4 is the table's m10, b1 is m12, e5-e8 are m14, e2 is m7. Add a "patch ids" column to section 6 so the
  gate can check "every row has >= 1 patch and every patch has a row" mechanically (a 20-line test).

## Order of work

1. Runner: null/ENOENT/signal != red, baseline green, Expect match, clean-tree and lock (items 1, 3).
2. `pnpm mutate --all`, re-sweep the 34 at the tip, record the table in the notes (item 2).
3. Cheap unit mutations available today: a4b, a7, a8, a9, m2c, m2d, m9b, m9c, b3b, b3c, b3d, b4b, e2b, e4b,
   e4c, minimal e5, e8b-e8f, m21c-e.
4. With C1: m1, m3, m3b, m4, m5, m6, m10 link half, m13, m19, m22. With E-arms: m11, m14 e2e, m15, m16, m17 e2e,
   m18, m20, m9 e2e. Each e2e mutation with Build line and post-revert rebuild.
