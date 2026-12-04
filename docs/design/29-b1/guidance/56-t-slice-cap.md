# Guidance 56: ticket T-slice-cap (Q128 a, the 50 ms slice cap)

Read-only advisor ticket. Read at origin/claude/gallant-cray-w126y8: apps/output/src/lanes.ts, asset.worker.ts,
picture-decode.ts, pictures.ts, prepare/{index,tables,units}.ts, lanes.test.ts (headers), guidance 2 section 3 and
guidance 30. Nothing was run or measured; line numbers are from `git show <branch>:<path> | cat -n`. Not read:
packages/renderer/src/{frame,units,bake}.ts bodies, the link's watchdog, picture-contract.ts. Builds on guidance 2
section 3 (shared canvas, unmeasured work, false kills) and 30 (the 178 ms picture draw is gone; what is left is
the slide draw slice and the warm prepare slice).

## 0. Decision in one paragraph

Do NOT split the slide draw (asset.worker.ts:1347) in this ticket. Make the cap observable first, then enforce
it on the prepare steps only:
1. label every slice, and report the label of the longest and of every slice over 50 ms (A);
2. measure the thread's real longest stretch without a yield from the beat timer's lateness (B);
3. guard the "one turn" rule of the shared canvas with a check that fails loudly (C);
4. only then cap the steps that the labels name (D). The draw gets its own canvas (E) only if the labels show
   the draw itself, not a prepare step, is what exceeds 50 ms at 1920x1080 with pictures on.

Why this order: Phase 0 has p95 28-36 ms for the draw and 143-170 ms outliers with no step name. Splitting blind
risks the corrupted-picture bug of guidance 2 section 3.1 for a slice that may not be the offender.

## 1. Where the synchronous steps run today (all on the asset worker thread)

| label to give                      | call site                                                                                    | what runs in the turn                                                                                                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame-split`                      | asset.worker.ts:604 `steps.slice(() => frameOf(...))`                                        | frame split of a slide                                                                                                                                                                                                    |
| `prepare` (host)                   | asset.worker.ts:623 `slice: (fn) => steps.slice(fn)` in `jobHost`                            | every prepare/* step: prepare/index.ts:77, 108; prepare/tables.ts:46 (`TABLE_SLICE_MS` budgeted); prepare/units.ts:154-166; and through them packages/renderer/src/frame.ts:458, 680-721, units.ts:872, 1003, bake.ts:520 |
| `picture-prepare` / `picture-band` | pictures.ts:117 (whole `decoder.prepare`, NOT banded) and pictures.ts:122 (`g.next()` bands) | photo scaling/effects for a slide                                                                                                                                                                                         |
| `replan`                           | asset.worker.ts:802                                                                          | late units re-split                                                                                                                                                                                                       |
| `warm-ready`                       | asset.worker.ts:1056                                                                         | warm-up bookkeeping                                                                                                                                                                                                       |
| `draw`                             | asset.worker.ts:1347                                                                         | measure + raster + `transferToImageBitmap` (1152) + `deliver` (1431): one turn by design (1344)                                                                                                                           |
| `probe` / `probe-misses`           | asset.worker.ts:1426, 1427                                                                   | coverage probe, PROBE_CHARS=32                                                                                                                                                                                            |

Not in any slice, so invisible to `longestMs` (guidance 2 section 3.2): the B1 picture path
(asset.worker.ts:231-280: read, `steps.decode(createImageBitmap)`, handover), `readFile` continuations (341-356),
font sync (421), the code of `run()` between awaits (e.g. 1358-1378 `lateFor`, `keepUnits`, `heavySlide`),
message handling, structured clone of results. Only the beat timer sees these (B).

Shared state: one module `canvas` (asset.worker.ts:131) with `fresh` (140); `measuring()` 432, `measure()` 447
resizes it to 1x1, `surface(w,h)` 462 resizes/clears it, `take` 1152 transfers it. Every draw closure (1326-1342)
calls `measure()` then `sprite()` (479) inside the single turn. Any job on another chain that gets a turn between
two parts of a draw would resize or clear it.

## 2. Changes

### A. Labelled slices (lanes.ts) -- first, no behaviour change

- lanes.ts:71 `slice<T>(fn: () => T, label?: string): Promise<T>;`
- lanes.ts:58-66 `JobTiming` add `longestLabel: string` ('' when unlabelled) and `overCap: number` (slices of
  this job longer than `SLICE_CAP_MS`).
- lanes.ts near 52: `export const SLICE_CAP_MS = 50;`
- lanes.ts:108-119 `Entry` add `longestLabel: string; over: number;` (init where Entry is built in `push`).
- lanes.ts:135 `onProgress?: (kind: 'slice' | 'decode', ms: number, info?: { label: string; key: string; rank: number }) => void;`
  (third argument optional: existing callers and tests keep compiling).
- lanes.ts:374-389:

  ```ts
  slice: async <T>(fn: () => T, label = ''): Promise<T> => {
    ...
        const d = this.now() - t0;
        e.busy += d; e.slices++;
        if (d > e.longest) { e.longest = d; e.longestLabel = label; }
        if (d > SLICE_CAP_MS) e.over++;
        this.onProgress?.('slice', d, { label, key: e.job.key, rank: e.job.rank });
  ```
- lanes.ts:363-371 `timing()`: return `longestLabel` (the running slice's label when it is the longest: keep the
  running label in `Entry.sliceLabel`, set beside `sliceAt` at 379) and `overCap`.
- pictures.ts:90, prepare/index.ts:34, packages/renderer/src/units.ts:669: add the optional `label?: string`
  to each `slice` signature (structural typing: hosts that ignore it stay valid).
- Call sites: pass the labels of the table in section 1. asset.worker.ts:623 becomes
  `slice: (fn, label) => steps.slice(fn, label ?? 'prepare')`; prepare/units.ts:154-166 forwards `label`;
  prepare/tables.ts:46 `'table-layout'`; pictures.ts:117 `'picture-prepare'`, 122 `'picture-band'`; renderer
  frame.ts/units.ts/bake.ts sites: `'frame-band'`, `'frame-compose'`, `'units'`, `'bake'` (one word per site is
  enough; pick while editing, keep them stable: tests and the e2e print them).
- asset.worker.ts:193-197:

  ```ts
  onProgress: (kind, ms, info) => {
    if (kind === 'slice' && ms > SLICE_CAP_MS) longSlices.note(info?.label ?? '', ms, info?.key ?? '');
    pictures.progress();
  },
  ```

  `longSlices`: a small ring (last 16: label, ms, key hashed/shortened) plus per-label count and max, sent with
  the existing diagnostics/health path the worker already uses for `rasterMs` (see `done(...)` at 1387 and
  lane-stats.ts); add `longestLabel`/`overCap` to what `done` reports from `steps.timing()`. Keys of sermon decks
  must not reach logs that leave the machine: report the label and ms, not slide text.

### B. Beat-timer lateness as ground truth (picture-decode.ts)

- picture-decode.ts:166 the timer callback is `() => this.beat()`. Change to `() => this.tick()`:

  ```ts
  /** Longest the beat timer fired after it was due since the last read: the thread's longest stretch without a yield. */
  private dueAt = 0; private worstLateMs = 0;
  private tick(): void {
    const w = this.watching; if (!w) return;
    const now = this.host.now();
    const late = now - this.dueAt;
    if (late > this.worstLateMs) this.worstLateMs = late;
    this.dueAt = now + w.beatMs;          // setInterval re-arms from the firing, not from the due time: do not accumulate
    this.beat();
  }
  takeLateness(): number { const v = this.worstLateMs; this.worstLateMs = 0; return v; }
  ```

  and in `watch()` (163-167) set `this.dueAt = this.host.now() + beatMs` before `every`. Progress beats (182-185)
  must NOT touch `dueAt`: they prove slices are short, the timer proves the thread yielded.
- Report: `takeLateness()` read where the worker sends its periodic health/lane stats (same message as A's
  `longSlices`). If the frozen contract (guidance 21) allows one optional field on the beat, `late?: number` on
  `{ t: 'beat' }` (picture-decode.ts:211) is the simplest carrier; otherwise keep it out of the contract and send
  it with diagnostics. Ask the orchestrator which; do not change the beat shape silently.
- Chromium note (knowledge, not measured): worker `setInterval` is not throttled like a hidden page's, but verify
  at taskset 0,1 that an idle worker's lateness is < 5 ms before asserting on it.

### C. Guard the one-turn draw on the shared canvas (asset.worker.ts)

- New module flag beside 140: `let drawTurn = 0; let drawOpen = 0;`
- asset.worker.ts:1347 wrap: at the top of the slice `drawOpen = ++drawTurn;`, at the end (finally)
  `drawOpen = 0;`. In `measure()` 447 and `surface()` 462: if `drawOpen === 0` and the caller is not the
  coverage probe's own 1x1 canvas (171: it has its own) -> in test mode throw `Error('canvas used outside a draw turn')`,
  in production count it (`canvasOutsideTurn++` to diagnostics). Check first which other callers exist:
  `git grep -n "measure()\|surface(\|measuring()" asset.worker.ts` (I saw 1327, 1334, 485 only; the late/units
  path through prepare/* may raster into its own surfaces: confirm before making it throw).
- Keep the comment at 1344 and add: "do not split this slice while `canvas` is shared (guidance 56 C/E)".

### D. Cap the prepare steps (only what A names)

Candidates in order of likelihood, each a separate small commit after A's labels are seen in a run:
1. pictures.ts:117: decoders without `prepareSteps` run a whole `decoder.prepare(src, t)` in one turn. Find
   which decoder lacks `prepareSteps` (decode.ts) and give it bands, or decode at use size (guidance 2 3.3).
2. asset.worker.ts:604 `frameOf` and 802 `replan` and 1003 `unitsOfSlide`: whole-slide planning in one turn;
   if labelled long, split per shape with a time budget like `TABLE_SLICE_MS` (prepare/tables.ts:46 is the model:
   `prepareTableLayout(m, o, env, budgetMs)` returns done=false and is called again in the next turn).
3. renderer frame.ts:680-721 bands: check the band height gives < 50 ms at 3840 on 2 CPUs (guidance 33).
   A single `drawImage`/filter call that exceeds 50 ms cannot be capped: list it by label as a known exception with
   its measured max instead of pretending.

### E. Per-job canvas (ONLY if `draw` itself is over the cap)

If needed: replace module `canvas`/`ctx`/`fresh` (131-140) by a `DrawSurface` class `{ canvas, ctx, fresh;
measure(); surface(w,h); take() }`, one instance per chain (`job.layer` + one for props), kept in a
`Map<string, DrawSurface>` (chains run one job at a time, lanes.ts:9-12, so a chain's surface is never shared);
`sprite()` 479 and `take` 1152 receive the surface. Cost: one more software backing per layer (a 4K RGBA backing
is 33 MB: with 3-4 chains that is 100+ MB, see guidance 12/31 before choosing this). Then the draw may be split
into measure / raster / take+deliver turns; take+deliver must stay one turn and must `steps.check()` first so a
cancelled job never sends. Without E, never split 1347.

## 3. Tests (all deterministic, fake clock; no real timers)

### lanes.test.ts (harness at 6-63: `clock`, `now: () => clock`, slices advance the clock by `o.ms`)

Extend the harness's job helper to pass a label and to collect `onProgress` calls into `progress: {kind, ms, info}[]`.

1. `'labels each slice: onProgress gets its label, key and rank'`: one job, slices `[{ms:10,label:'a'},{ms:70,label:'draw'}]`;
   assert `progress` equals `[{kind:'slice',ms:10,info:{label:'a',key,rank}}, {…ms:70…label:'draw'}]`.
   Red-first: drop the third argument at lanes.ts:388.
2. `'timing names the longest slice and counts the slices over the cap'`: slices 10 'a', 70 'draw', 51 'prep', 50 'edge';
   `steps.timing()` after: `longestMs 70, longestLabel 'draw', overCap 2` (50 is not over: `>` not `>=`).
   Red-first: (i) `>=` in the cap test -> overCap 3; (ii) set `longestLabel` unconditionally -> 'edge'.
3. `'a timing read inside the longest slice names it'` (beside the existing test at 329): read `timing()` inside
   a 70 ms slice labelled 'draw' after a 10 ms 'a' -> `longestLabel 'draw'`. Red-first: omit `sliceLabel`.
4. `'an unlabelled slice reports the empty label'`: back-compat, `info.label === ''`.
5. `'a slice that throws is still timed and labelled'`: fn throws after 60 ms -> progress has it, overCap 1.
   Red-first: move the accounting out of `finally`.

### picture-decode.test.ts (fake `PictureHost`: `now`, `every` capturing fn, `post` collecting)

6. `'the beat timer records how late it fired: the longest stretch without a yield'`: `watch(1, 100)` at t=0;
   t=100 fire -> lateness 0; t=200 due but fire at t=380 -> `takeLateness() === 180`; second `takeLateness() === 0`.
   Red-first: compute against `lastBeatAt` instead of `dueAt` (then test 7 fails) / never update `worstLateMs`.
7. `'progress beats do not hide a late timer'`: watch(1,100); at t=60 `progress()` (posts a beat: >= half);
   t=120 `progress()`; timer due at 100 fires at t=250 -> `takeLateness() === 150` and the beats posted were 4.
   Red-first: reset `dueAt` in `beat()`.
8. `'lateness does not accumulate across ticks'`: fire at 130, then at 230 -> second lateness 0 (due re-armed
   from the firing). Red-first: `dueAt += beatMs`.
9. `'no lateness before watch and after a new watch'`: `takeLateness()` 0 before; after `watch(2, 50)` the due is
   reset. Red-first: forget to set `dueAt` in `watch`.

### asset worker (asset.lanes.browser.test.ts / its page util), only for C

10. `'a draw uses the shared canvas only inside its own turn'`: run a slide job and a props job side by side in
    test mode; assert the worker's `canvasOutsideTurn` diagnostic is 0 and both pictures match their solo
    renders (pixel hash). Red-first: split 1347 into two `steps.slice` calls (draw, then deliver) in a scratch
    mutation -> the props job's `surface()` lands between them and the hash of the slide differs or the guard throws.

### e2e / gate (print, then assert; guidance 3 and 27 own the gate)

11. In each arm print: max timer lateness, the top 3 labels of slices over 50 ms with max ms, respawn count.
    Assert (non-chaos arms, taskset 0,1): respawns 0. Assert on lateness only after one baseline run gives the
    number: propose `<= 120 ms` (the miss threshold of guidance 2 item 8), NOT 50, until D has landed; then
    tighten per label. The stall chaos arm (`block(ms)`, asset.worker.ts:219) must show lateness >= its stall:
    that is the red-first of the whole measurement (remove `tick()` -> lateness stays 0 under a 300 ms block).

## 4. Order and dependencies

1. A (lanes.ts + signatures + labels) with tests 1-5. Pure, mergeable alone. Touches Steps: tell whoever owns
   pictures.ts/prepare hosts (guidance 2, 30) so the optional parameter is added once.
2. B with tests 6-9. Depends on the contract answer (beat field or diagnostics): guidance 21.
3. Wire A+B into diagnostics and the e2e printout (test 11, print only). Run once, read the labels.
4. C with test 10 (cheap insurance, independent of the readings).
5. D per label that the run names; each with a lanes-level fake-clock test of its budget loop
   (model: the table layout's budget test) and the e2e number before/after.
6. E only on evidence that `draw` exceeds 50 ms with pictures on at the venue size; needs the memory budget of
   guidance 12/31 first. Otherwise record in the release notes: "the slide draw is one turn (p95 about 30 ms)".

## 5. Risks

- Q128 (a) says a slice-level beat counts as progress: A/B keep both signals apart on purpose, so the watchdog
  can keep using beats while the gate reads timer lateness. Do not feed lateness into the kill decision in B1.
- `now()` is called once more per slice only for nothing new (d is already computed): no hot-path cost.
- Labels are strings in a hot loop: use literals, no template strings per call.
- I did not verify which other code calls `measure()`/`surface()` outside 1347 (late units, warm): do that grep
  before C throws in test mode.

## 6. Addendum (checked after the first draft)

- Callers of the shared canvas at the branch: `measure()` at asset.worker.ts:1189, 1310, 1327, 1334; `surface`
  and `take` passed at 485 (`sprite`) and 1189-1191 (the slide/video draw helper). All are reached from the
  draw closures run by the slice at 1347, as far as the grep shows; 1189 is inside a function, so confirm its
  only caller is a `draw = () => ...` closure before C throws in test mode. If so, C's guard has no known
  exception and can throw in test mode from the start.
- decode.ts:319 does provide `prepareSteps` (`preparePictureSteps`): the unbanded branch at pictures.ts:117 is
  then only reached by test decoders or a decoder without it. D.1 is therefore less likely than D.2/D.3; the
  143 ms warm prepare outlier of Phase 0 is more probably one band (a single scale/filter call) or a renderer
  frame/units step. The labels of A decide; label `picture-band` with the band's kind if the generator can
  yield it (`g.next()` value), so a long band names its step.
