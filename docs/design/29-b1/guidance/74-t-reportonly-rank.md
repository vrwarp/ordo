# 74 Ticket: report-only must not swallow errors; rank test input, censoring, attainable p, real A/A

Advisor, read-only, at origin/claude/gallant-cray-w126y8 (read 2026-12-04 00:50Z). Nothing was run. Builds on guidance 3, points A11 and C8 (not repeated). Line numbers are of the branch files. Only e2e/reportonly.ts, e2e/ranktest.ts and their two test files change; no arm spec calls them yet (grep: only nightly.yml path filter, memsample.ts comment, tools/mutations e11/e13/e14).

## 1. e2e/reportonly.ts: 'error' always throws

Today (line 96): `if (!reportOnly && outcome !== 'pass') throw`. A report-only arm whose page crashed, whose ring dropped records, or whose judging has a TypeError returns `{outcome:'error'}` and is green.

Change:
- Line 91-93, head: when `reportOnly && outcome === 'error'`, print `${arm}: FAIL (error; report-only covers a failed verdict and the deadline, not an error) (${reportOnly})`.
- Line 96: `if (outcome === 'error' || (!reportOnly && outcome !== 'pass')) throw new Error(out.join('\n'));`
- Doc: lines 11-13 and 56-58: "A report-only arm prints a failed verdict and the deadline as its outcome; an error (a throw from the judging: crash, dropped ring records, a bug in the arm) fails it like a blocking arm."
- Return type: `Gated.outcome` can no longer be 'error'; narrow to `Exclude<GateOutcome,'error'>` so callers cannot branch on it.
- Contract for the arms (write in the doc comment): invalid measurement must THROW from `judge`, never be `{ok:false}`: dropped > 0 on the flip ring, zero GOs sampled, compositor not the pinned one, page closed. `{ok:false}` means "measured, and the figure is over the limit" only.
- Deadline stays tolerated for report-only (arm N at 3840 hanging is the Q108/Q114 gap). But a deadline hides an error raised after it; so on 'deadline' add the line `judging was still running at the deadline; errors after it are not seen`.
- tools/mutations/e11.patch has a hunk at `@@ -93,6 +93,6`; its context changes, regenerate it in the same commit and rerun `pnpm mutate e11 -- npx vitest run e2e/reportonly.test.ts`.

Tests, e2e/reportonly.test.ts:
- Replace the test at line 81 ('a report-only arm prints a failure, an error and a hang ... never throws') by two:
  - `a report-only arm prints a failed verdict and a hang as its outcome and does not throw`: reportOnly 'Q108', judge returns `{ok:false, lines:['x']}` -> resolves `{outcome:'fail'}`; judge never resolves, deadlineMs 20 -> resolves `{outcome:'deadline'}`, signal aborted.
  - `a report-only arm whose judging THROWS fails (dropped records, a crash)`: reportOnly 'Q108', judge `async () => { throw new Error('the flip ring dropped 9 records'); }` -> `rejects.toThrow(/FAIL \(error.*\n {2}the flip ring dropped 9 records/)`; also a synchronous throw (`() => { throw ... }` cast) rejects the same way; logged lines contain the reason 'Q108'.
- Red-first mutation (new patch, e15 is taken; next free id is e16): restore line 96 to `!reportOnly && outcome !== 'pass'`. Red: the second test.

## 2. e2e/ranktest.ts: reject empty and non-finite input

- Line 120 `if (!n1 || !n2) return {... p: 1}` -> `throw new Error(`mannWhitneyGreater: an empty side (n ${n1}/${n2}); no test is possible`)`.
- Before line 121: `for (const [i, v] of [...x, ...y].entries()) if (!Number.isFinite(v)) throw new Error(`mannWhitneyGreater: value ${i} is ${v}`)` (NaN makes the comparator return NaN and the sort order unspecified; `quantile` of a window with no GOs is NaN, flipring.ts:332).
- rankGate line 163: wrap so the figure is named: `try { r = mannWhitneyGreater(...) } catch (e) { throw new Error(`rank test, figure "${f.name}": ${e.message}`) }`. Also `if (!figures.length) throw` (line 161 `Math.max(1, ...)` makes zero figures "no alarm").
- armEFigures line 184: `if (!pictures.length || !off.length) throw`; for every window `if (!w.gos.length) throw new Error(`arm E window ${i} (${side}) has no GOs`)`.
- aaRate/powerRate line 233 `draw`: `if (!pool.length) throw` (today `pool[NaN]` is undefined and crashes later with a TypeError); `if (!(opts.runs > 0)) throw` (rate 0/0 = NaN, and `NaN <= 0.05` is false only by luck).
- chooseArmERule line 295: `if (!Number.isFinite(aa.rate) || !Number.isFinite(power.rate)) throw`.

Tests, e2e/ranktest.test.ts:
- Line 129 test 'every value tied is no evidence at all (p 1); an empty side too': keep the tied half; replace the empty half by `it('an empty side throws: no windows is not "no alarm"')`: `expect(() => mannWhitneyGreater([], [1,2])).toThrow(/empty side/)`, same with sides swapped, and `rankGate([{name:'late', pictures:[], off:[1]}])` throws `/figure "late"/`.
- `it('a non-finite value throws')`: `[1, NaN]`, `[Infinity]`, `[undefined as never]` each throw; `armEFigures([{gos:[]}], [win], 'per-window')` throws `/no GOs/`.
- Mutation (e17): put back `return { n1, n2, u: 0, p: 1, method: 'exact' }` at line 120. Red: the empty-side test. Mutation (e18): delete the isFinite loop. Red: the non-finite test.

## 3. Censored delay for undrawn GOs (survivor bias)

`EGo.delayMs: number` cannot express "never flipped"; an arm that drops such GOs makes the pictures side look faster.

Add to ranktest.ts (after line 22):
```ts
/** A GO as the arm measured it: delayMs null when it never flipped inside its window (undrawn). */
export type RawGo = { delayMs: number | null; late: boolean; openMs?: number };
export type EGo = { delayMs: number; late: boolean; censored?: true };
/** Undrawn GOs get a censored delay and count as late. The delay is a LOWER bound: the largest of the window's
 *  drawn delays and the GO's own open time (GO to window end, when known), plus one frame. Throws on a window with
 *  no GOs, and on a window with no drawn GO and no openMs. */
export function censorWindow(gos: readonly RawGo[], frameMs: number): EWindow;
```
Rules that matter:
- A drawn GO with `late:false` keeps its value; a censored GO is `late: true, censored: true`.
- per-window figures: late count includes censored; p95 uses the censored value (a lower bound, so p95 is a lower bound: say so in the printed line).
- per-GO pooled figure (armEFigures line 186): the window-local censored value can rank BELOW a slow drawn GO of another window. In `armEFigures` 'per-go', replace every censored delay on both sides by one value: `max(all drawn delays of both sides, all censored values) + frameMs`, so censored GOs tie at the top rank (the correct treatment of right-censoring in a rank test).
- Add a third per-window figure only if Owner wants it; otherwise print, not test: `censored GOs: pictures c1 of n1, off c2 of n2`. rankGate lines get this line when either count > 0 (pass counts through `Figure.censored?: {pictures:number; off:number}`).
- The arm must build windows from the list of GOs SENT (the driver's log), joined to flips by GO id, never from the flips seen. Write this in the type's comment; guidance 24 arm spec should cite it.

Tests:
- `it('an undrawn GO is late with a delay above every drawn one of its window')`: gos `[{8,false},{30,true},{null,true}]`, frame 16.7 -> third is `{delayMs: 46.7, late:true, censored:true}`; with `openMs: 400` -> 416.7.
- `it('dropping undrawn GOs would hide the cost: censored, the per-GO test alarms')`: off = 15 windows x 19 GOs at delays 5..12 (seeded); pictures = same draw but 3 GOs a window undrawn (null). `rankGate(armEFigures(censored pictures, off, 'per-go')).alarm === true`; and the same data with the null GOs filtered out gives `alarm === false` (this second half documents the bias and proves the test has teeth).
- `it('per GO, censored GOs rank above a slower drawn GO of another window')`: window A drawn max 10 + one undrawn (censored 26.7), window B on the off side has a drawn 200: in the pooled figure the censored value is > 200.
- `it('a window of only undrawn GOs without openMs throws')`.
- Mutation (e19): in censorWindow, `filter(g => g.delayMs !== null)` instead of censoring. Red: tests 1 and 2. Mutation (e20): drop the pooled re-censoring in 'per-go'. Red: test 3.

## 4. Smallest attainable p, printed

With 5 a side and two figures (alpha 0.005 each) only complete separation without ties alarms (1/252 = 0.00397); with ties a figure may be unable to alarm at all.

Add:
```ts
/** The smallest p this data's tie structure can give: p of the most extreme split (the n1 largest pooled values on
 *  the first side), same method as the test. */
export function minAttainableP(x: readonly number[], y: readonly number[]): number {
  const s = [...x, ...y].sort((a, b) => b - a);
  return mannWhitneyGreater(s.slice(0, x.length), s.slice(x.length)).p;
}
```

- rankGate results (line 162-165): add `pMin` and `canAlarm: pMin < alphaEach`; RankGate gets `blind: string[]` (names of figures with canAlarm false).
- Line 172 print: `..., p 0.0794 exact, smallest attainable 0.0794: CANNOT alarm at 0.005` / `smallest attainable 0.00397`.
- Line 168 headline: when `blind.length`, `no alarm (BLIND for: late flips per window)`, never a bare "no alarm". When every figure is blind the headline is `NO TEST (no figure can alarm)`.

Tests:
- `it('5 a side without ties: smallest p is 1/252; 4 a side 1/70')`: toBeCloseTo(1/252, 12), (1/70).
- `it('ties raise it: counts [1,1,1,2,2] vs [0,0,1,1,1] cannot go below 20/252')`: pooled has six 1s, the top five takes three of them: C(6,3)/C(10,5) = 20/252.
- `it('rankGate says a figure cannot alarm')`: two figures, 5 a side, the tied one above -> `results[0].canAlarm === false`, lines match `/CANNOT alarm at 0\.005/`, headline matches `/BLIND for: late/`; 4 a side for both -> headline `/NO TEST/`.
- `it('all values tied: smallest attainable p is 1')`.
- Mutation (e21): `canAlarm: true` constant. Red: the third test. Mutation (e22): minAttainableP sorts ascending. Red: the first test (gives 1).

## 5. A real A/A helper

`aaRate` (line 242) resamples one pool with replacement: it removes drift over time and is not the A/A Q102.a asked for. Keep it, rename its printed label to "resampled A/A", and add:
```ts
/** Splits windows measured in time order A,B,A,B,... (or B first) into the two sides. Throws unless the sides
 *  differ by at most one window and there are at least 2 a side. */
export function splitInterleaved(
  ws: readonly EWindow[],
  first: 'a' | 'b' = 'a',
): { a: EWindow[]; b: EWindow[] };
/** A real A/A: runs where BOTH sides were measured without pictures, in the slots and order of the real arm (side
 *  `a` = the slots pictures would have). Each run goes through the same rankGate as the arm. */
export function realAa(
  runs: readonly { a: readonly EWindow[]; b: readonly EWindow[] }[],
  opts: { mode: RuleMode; familyAlpha?: number },
): Calibration & { upper95: number; lines: string[] };
```

- `upper95`: exact one-sided Clopper-Pearson; for 0 alarms it is `1 - 0.05 ** (1 / runs)` (1 run: 0.95; 30 runs: 0.095; 59 runs: 0.0495). For alarms > 0 solve the binomial tail by bisection (20 lines).
- Lines: `real A/A (off vs off, interleaved, 15/15 windows, per-go): 0 alarms in 30 runs; with 95 % confidence the rate is at most 9.5 %` and, when `upper95 > AA_MAX_RATE`, `this does NOT show the <= 5 % of Q102.a (59 clean runs would)`. One run "at least once" is evidence of nothing but a gross fault; the line must say so rather than print "A/A ok".
- Any alarm in a real A/A is printed with its run index and figure.
- `chooseArmERule` (line 291): add optional `realAa?: Calibration`; `ok` also needs `realAa.alarms === 0` when given, and the line names both A/A kinds. Do not let the resampled A/A alone print "A/A <= 5 %" without the word "resampled".
- Layout guard (C8 last point): arm E calls `splitInterleaved`; arm H (sequential sides) must not. Give `armEFigures` no layout argument; instead arm H gets its own off-vs-off function in its own helper (guidance 18), and a comment at line 184 says "interleaved windows only".
- Drift test of the helper itself, which shows why the resampled check is not enough.

Tests:
- `it('splitInterleaved alternates and refuses unequal sides')`: 6 windows tagged 0..5 -> a = 0,2,4; `first:'b'` -> a = 1,3,5; 5 windows ok (3/2); `[w]` throws.
- `it('real A/A counts alarms and gives an honest upper bound')`: 30 synthetic clean runs (seeded, 15 a side) -> alarms 0, upper95 toBeCloseTo(1 - 0.05 \*\* (1/30), 6), lines match `/does NOT show/`; 59 runs -> no such line.
- `it('one real A/A run is said to show nothing')`: 1 run -> upper95 0.95 and the "does NOT show" line.
- `it('drift over a run alarms a sequential split and not an interleaved one')`: 30 windows whose delays rise 0.5 ms per window; sides = first 15 vs last 15 with a = last -> alarm true; `splitInterleaved` of the same -> alarm false. (Documents the layout point.)
- Mutation (e23): `upper95` returns `alarms / runs`. Red: tests 2 and 3. Mutation (e24): splitInterleaved returns first half/second half. Red: tests 1 and 4.

## 6. Order and dependencies

1. Section 2 (throws) first: sections 3-5 rely on "bad input throws", and it changes one existing test (line 129).
2. Section 1 (reportonly), independent, one commit with the regenerated e11.patch.
3. Section 3 (censoring), then 4 (pMin), then 5 (real A/A; uses rankGate's new fields in its lines).
4. Each mutation patch goes in tools/mutations with the header format of e13 ("eNN: ... Red: file." and a Run line); e1-e15 exist on the branch, so the new ones are e16-e24.
5. Unit tests only: `npx vitest run e2e/reportonly.test.ts e2e/ranktest.test.ts`; no e2e run needed. nightly.yml:26-27 already list e2e/reportonly.ts and e2e/ranktest.ts in the path filter.
6. Hand to the arm authors (guidance 24): judge throws on invalid measurement; windows are built from GOs sent; arm E prints rankGate lines including BLIND/NO TEST, censored counts, resampled A/A, real A/A with its bound, and the power line. The PR text (guidance 19) must quote "smallest attainable p" and the real A/A bound, since arm E is non-blocking (Q105.b) and "no alarm" will otherwise be read as "no cost".

Not checked: whether mutate.mjs requires ids to be contiguous; whether any spec on another branch already calls gatedWith and reads `outcome === 'error'`.
