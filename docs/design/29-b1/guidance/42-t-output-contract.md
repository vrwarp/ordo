# 42. Ticket T-output-contract: apps/output picture-contract.ts + bounds.test.ts + docs table (builds on 21, 6, 7)

Scope: ONE commit by T0 (orchestrator owns these files). Files, all at origin/claude/gallant-cray-w126y8:
- OC = apps/output/src/picture-contract.ts (147 lines)
- BT = apps/output/src/bounds.test.ts (92 lines)
- DOC = docs/b1-contracts.md (table lines 94-113; link trace prose 82-84; open decisions 115-123)
- D29 = docs/design/29-prerender-and-limits.md, chain block lines 653-679, item 4 at 671-673
  No runtime file changes here; apps/output/src/link-trace.ts stays a stub (C1 fills it), only its doc comment (lines 4-6) gains the new kinds.

Guidance 21 section 2 gave the shapes. This ticket fixes what 21 left loose and what does not compile as 21 wrote it.

## 0. Three corrections to guidance 21's snippet (verified against the branch)

1. `JobRank` and `ContentWhat` do NOT exist in packages/renderer/src/picture-contract.ts. What exists: `PictureRank`
   (line 58), `JobSpan` (148), `RingRecord` (213). So in OC use `rank?: PictureRank`, and for `what` either (a) land
   the renderer-contract ticket first (it adds `ContentWhat`), or (b) write `what?: 'picture' | 'fallback' | 'stand-in' | 'base'`
   here and replace it with the RC type in that ticket. Pick (a) if the RC ticket is in the same T0 pass; else (b).
2. OC line 11 is `export * from '@ordo/renderer/picture-contract.ts'`: that re-exports but brings NOTHING into
   OC's own scope. Add below it:
   `import type { JobSpan, PictureRank } from '@ordo/renderer/picture-contract.ts';`
   (without it `JobSpan['kind']` is a type error; typecheck is the red signal).
3. `JobSpan['kind']` today may not include `'standin'` (RC ticket adds it). If RC is not yet changed, the union
   `jobKind?: JobSpan['kind'] | 'standin'` keeps OC compiling in either order; drop the `| 'standin'` after RC.

## 1. OC edits, by line

### 1a. Header, lines 7-8

Replace with: "Owner-pinned numbers (not re-derived; `bounds.test.ts` fails if one changes without the docs): 150,
183.3, the 150 ms late-timer check, the watchdog's 120 and 400 (as redefined by Q128.a: time with NO progress), the
50 ms slice cap. Engineering choices are marked as such."

### 1b. Watchdog block, lines 41-59. Replace 43-50 and 58-59 with:

```ts
/**
 * Owner (Q128.a): slide draw and picture prepare slices in the asset worker are capped at this, so the heartbeat
 * keeps coming. A target per slice, not a guarantee for one non-preemptible call (Phase 0 measured single calls of
 * 143-170 ms): a slice over the cap is a defect to fix in the worker, never a reason to widen the watchdog.
 */
export const SLICE_CAP_MS = 50;

/**
 * SILENT (Q128.a, owner 120 ms): no `beat` of the CURRENT generation reached the link for this long. Judged only
 * while a live-role job is outstanding and only after that generation's first beat. A beat is evidence the thread
 * turns; it is NOT progress of a job.
 */
export const HEARTBEAT_MISS_MS = 120;

/**
 * HUNG (Q128.a, owner 400 ms): beats arrive, a live-role job is outstanding, and for this long no progress event
 * of a live-role job arrived: no slice end, no decode or read settle, no report. NOT wall time in flight: a cold
 * fallback of 600-1000 ms that keeps settling decodes is healthy. The clock restarts at each progress event and at
 * the moment a job first becomes live (send at R0/R1, or `rerank` to live).
 */
export const JOB_HARD_LIMIT_MS = 400;

/** Engineering: at most this many watchdog kills per GO; a further verdict for the same GO is traced, not acted on. */
export const WATCHDOG_KILLS_PER_GO = 1;

export type StallWhy = 'silent' | 'hung';
```
and line 58-59 comment becomes: "The stand-in flips at min(GO + 150, the stall verdict). Q123.a's 'about 450 ms' is
the worst case of HUNG: the 400 ms no-progress limit plus the link's check period and one frame."
HEARTBEAT_MS comment (53-55): keep value 40; change text to "two whole beats plus a capped slice fit inside one miss
window (40 + 50 < 120)". "Three beats inside one miss window" is false as soon as a 50 ms slice sits between beats.

IMPORTANT for C1/Track B (state it in the comment, one line): progress is carried by a message the RC ticket
defines (guidance 21 D6 `liveWork` / 'work'); if RC does not land it, HUNG cannot be told from "busy", and the
orchestrator must not ship HUNG as wall-time-in-flight (that is Q123, overridden).

### 1c. ADMIT_WINDOW_MIN_MS, lines 72-76

Keep 170 and the word "measured", add: "Measured BEFORE the 50 ms slice cap. Re-measure after Track B caps slices;
until then 170 stays (the floor only falls with data)." Do not lower it in this commit.

### 1d. Trace block, lines 85-124

```ts
/**
 * The most records one GO can put in the link trace (upper bound, not all co-occur): go 1, admit 1, rerank 1,
 * send 3 (fallback, stand-in, next picture), jobstart 3, jobend 3, held 2, fbstart 1, fbcancel 1, pcancel 1, arm 1,
 * flip 1, gone 1, giveup 1, standin 1, stall 1, respawn 1 = 24. The link traces job spans of kind picture,
 * fallback and standin ONLY: spans of slide/image/warm jobs are not per-GO and would unbound this sum. Beats are
 * never traced.
 */
export const LINK_TRACE_PER_GO = 24;

/**
 * Records the ring holds before it wraps: LINK_TRACE_PER_GO x one GO every 150 ms (6.67/s) x 333 s (arm N's
 * window) x 2 = 106,560, rounded up to 2^17. The causal check refuses a trace with dropped > 0, so the ring must
 * hold a whole arm-N run.
 */
export const LINK_TRACE_RECORDS = 131_072;
```
Then `LinkTraceKind`, `LinkTraceRecord` and `TRACE_REQUIRED` exactly as guidance 21 lines 185-213, with corrections
of section 0, plus these four fixes:
- add `'admit'` and `'held'` rows to TRACE_REQUIRED: `admit: ['goAt', 'windowMs']`, `held: ['job', 'what']`
  (21 lists them as REQUIRED in field comments but leaves them out of the map: the map is what the test reads);
  `fbstart: ['job', 'go']`, `fbcancel: ['job', 'go']` likewise.
- `goAt?: number | null` (an `admit` release carries null). TRACE_REQUIRED must then mean "key present", not
  "value non-null": say so in its doc comment ("required = `k in record` and value !== undefined").
- type the map so a typo fails to compile and no kind is forgotten:
  `export const TRACE_REQUIRED = {...} as const satisfies Record<LinkTraceKind, readonly (keyof LinkTraceRecord)[]>;`
  with every kind present (`arm: []`, `gone: []`). `Partial<>` (21's form) lets a new kind slip in unchecked.
- record doc comment (107-110): add "`go` is the link's GO counter (the same number `admit.go` carries), -1 never
  appears: omit the field when a record belongs to no GO."

Memory note (guidance 12): 131,072 object records is tens of MB if the ring is preallocated. Rule for C1's
link-trace.ts, state it at OC next to the constant: the array grows on demand, and the ring records only in test
mode or with the trace switch on; a venue output allocates nothing. If C1 will not do that, keep 65_536 and
instead bound the causal run (333 s x 2 -> 333 s x 1.2): decide here, do not leave the old sum (12 x 6.7).

## 2. BT edits

- lines 6-10 header: add "the 50 ms slice cap".
- line 51, after WATCHDOG_STANDIN_MS: `expect(C.SLICE_CAP_MS).toBe(50); expect(C.WATCHDOG_KILLS_PER_GO).toBe(1);`
- lines 60-62 (pins the Q123 sentence): replace with

  ```ts
  expect(b).toContain(`no heartbeat for ${C.HEARTBEAT_MISS_MS} ms, or no progress of the live cue's job for ${C.JOB_HARD_LIMIT_MS} ms`);
  expect(b).toContain(`slices are capped at ${C.SLICE_CAP_MS} ms`);
  expect(b).not.toContain('a job past');
  ```
- line 81: keep, add above it `// worst case of HUNG: no-progress limit + a frame`.
- line 85: replace `HEARTBEAT_MS * 2 < MISS` with
  `expect(C.SLICE_CAP_MS + C.HEARTBEAT_MS).toBeLessThan(C.HEARTBEAT_MISS_MS);` (90 < 120)
  and `expect(C.HEARTBEAT_MISS_MS).toBeLessThan(C.JOB_HARD_LIMIT_MS);`
  Do NOT assert 2 x slice + beat (140 > 120, guidance 7's form is red at the owner's numbers).
- line 89: replace with

  ```ts
  expect(C.LINK_TRACE_RECORDS).toBeGreaterThanOrEqual(C.LINK_TRACE_PER_GO * (1000 / C.PICTURE_FIRST_DRAW_MS) * 333 * 2);
  expect(Math.log2(C.LINK_TRACE_RECORDS) % 1).toBe(0);
  ```
- new test `'TRACE_REQUIRED names every kind and only real fields'`:
  setup: `const kinds: C.LinkTraceKind[] = [...]` is not derivable at runtime, so assert on the map itself:
  `Object.keys(C.TRACE_REQUIRED).length === 17` (the kind count: go arm flip held gone giveup fbstart fbcancel pcancel jobstart jobend send rerank admit standin stall respawn; `satisfies Record<>` makes the compiler hold the
  set), every kind's list has no duplicates, and the per-GO sum is consistent:
  `expect(C.LINK_TRACE_PER_GO).toBeGreaterThanOrEqual(Object.keys(C.TRACE_REQUIRED).length)`.
  Also `expect(C.TRACE_REQUIRED.giveup).toContain('lateness')` and `expect(C.TRACE_REQUIRED.go).toEqual(['go'])`
  (the two the hold verdict and Q127.a depend on).
- new exported helper in OC (pure, so C1's T1 and e2e/causalcheck.ts share it, and BT tests it now):

  ```ts
  /** The fields of TRACE_REQUIRED a record lacks ([] when complete). */
  export function traceMissing(r: LinkTraceRecord): string[] {
    return TRACE_REQUIRED[r.kind].filter((k) => r[k] === undefined);
  }
  ```

  BT test `'traceMissing reports a giveup without lateness'`: base `{seq:1,t:0,mono:0,kind:'giveup',key:'k',cue:3,go:7,shown:'none'}`
  -> `['lateness']`; with `lateness: 0` -> `[]` (0 is a value: red-first mutation `!r[k]` instead of `=== undefined`
  fails this); `admit` with `goAt: null, windowMs: 200` -> `[]`.

BT's table test (66-77) needs no code change, but note two traps: its regex `[0-9.]+` reads the value column only
as digits (write `131072`, not `131,072` or `2^17`), and "nothing else" means the three new numeric exports
(SLICE_CAP_MS, WATCHDOG_KILLS_PER_GO, LINK_TRACE_PER_GO) each need a row in the same commit or the test is red.
TRACE_REQUIRED is an object: the `typeof number` filter (line 36) skips it. Good.

## 3. DOC and D29 edits (same commit)

DOC table: change rows, add three (keep column padding; prettier will complain otherwise):
```
| HEARTBEAT_MISS_MS     | 120    | owner       | Q123.a, Q128.a: SILENT, no beat of the current generation, judged only while a live job is outstanding |
| JOB_HARD_LIMIT_MS     | 400    | owner       | Q123.a, Q128.a: HUNG, no progress (slice end, decode settle, report) of a live job; not wall time      |
| SLICE_CAP_MS          | 50     | owner       | Q128.a: slide draw and picture prepare slices                                                           |
| WATCHDOG_KILLS_PER_GO | 1      | engineering | stops kill, re-issue, kill for one GO                                                                   |
| WATCHDOG_STANDIN_MS   | 450    | owner       | Q123.a "about 450 ms": the worst case of HUNG; the flip is at min(GO + 150, verdict)                    |
| HEARTBEAT_MS          | 40     | engineering | a capped slice plus a beat fit inside one miss window (50 + 40 < 120)                                   |
| LINK_TRACE_PER_GO     | 24     | engineering | upper bound of records one GO writes (sum in picture-contract.ts)                                       |
| LINK_TRACE_RECORDS    | 131072 | engineering | 24 x 6.67 GO/s x 333 s x 2 = 106,560, rounded to 2^17                                                   |
| ADMIT_WINDOW_MIN_MS   | 170    | measured    | Phase 0, before the 50 ms slice cap; re-measure after it                                                |
```
DOC 82-84 (link trace prose): replace the field and kind lists with the new ones and "required fields per kind:
`TRACE_REQUIRED`". DOC 119-120: delete the Q128 bullet from "Open decisions" (decided: (a)); move one sentence to
the watchdog section. (Q125/Q129 bullets belong to other tickets.)
D29 671: "4. **A stalled asset worker** (no heartbeat for 120 ms, or no progress of the live cue's job for 400 ms:
no slice end, no decode settle; Q123.a as redefined by Q128.a; slide draw and picture prepare slices are capped at
50 ms so the heartbeat keeps coming): ..." Keep "may exceed the 150 ms first-draw bound" (BT line 63 pins it).
Mind the line wrap: BT folds whitespace (`flat`), so wrapping is free, but the pinned phrases must be contiguous words.

## 4. Red-first mutations (run each, see red, revert)

| Mutation                                   | Test that must go red                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------- |
| SLICE_CAP_MS = 80                          | 'owner-pinned values', 'derived values' (80 + 40 = 120 not < 120), table, chain block |
| D29 item 4 left as "a job past 400 ms"     | chain block (`not.toContain('a job past')`)                                           |
| delete the SLICE_CAP_MS row from DOC       | table test (key sets differ)                                                          |
| LINK_TRACE_RECORDS back to 65_536          | 'derived values' (65,536 < 106,560)                                                   |
| LINK_TRACE_PER_GO = 12 with RECORDS 131072 | 'TRACE_REQUIRED names every kind' (12 < 17)                                           |
| remove `giveup: [...'lateness']`           | TRACE_REQUIRED test + traceMissing test                                               |
| add kind 'foo' to LinkTraceKind only       | typecheck (`satisfies Record<LinkTraceKind, ...>`)                                    |
| traceMissing uses `!r[k]`                  | traceMissing test (lateness 0, goAt null)                                             |

## 5. Order and dependencies

1. RC ticket first if it is in the same pass (ContentWhat, 'standin' span kind, progress message). Otherwise use
   the fallbacks of section 0 and leave a `// T0: replace with RC type` at each.
2. This commit: OC + BT + DOC + D29 + link-trace.ts comment together (BT is red for any subset). Run
   `pnpm --filter @ordo/output exec vitest run src/bounds.test.ts` and the workspace typecheck, then prettier on DOC.
3. Consumers that break at typecheck, fix in the same commit: `git grep -n "LinkTraceKind\|LinkTraceRecord"` shows
   only link-trace.ts on the branch today (stub); e2e/causalcheck.ts (when it exists in a worktree) must drop its
   local type widening and call `traceMissing`.
4. After it: C1 (link-trace.ts body, watchdog W1-W7 of guidance 21, T1 = every record of a recorded fake run has
   `traceMissing(r).length === 0`), Track B (slice cap; a unit test that no slice span exceeds SLICE_CAP_MS on the
   fake clock), arm H (ADMIT_WINDOW_MS, through T0).

## 6. Open points for the orchestrator (decide, do not leave)

- Ring size vs memory: 131,072 with grow-on-demand and test-mode-only recording (proposed), or 65,536 with a
  shorter causal window. Guidance 6 item at line 131 (spans of slide/image/warm jobs in the trace) is closed by the
  "picture, fallback, standin spans only" rule; if C1 wants all spans traced, the per-GO bound is void and the
  causal check must use its own window instead of the whole ring.
- `go` on 'stall': required by 21, but a SILENT verdict can come with a live job from a restart (no GO in this
  page's life). Proposal: the link numbers a "first send of an already-live cue" as a GO (its anchor is
  max(goReceipt, sendAt), OC line 16), traces kind 'go' for it with `mono = sendAt`, so `go` is always present.
- WATCHDOG_KILLS_PER_GO = 1 means a second hang on the same GO leaves the stand-in up until the next GO: that is
  the intended outcome (stand-in, not a kill loop); say so in the release notes' known limits.
