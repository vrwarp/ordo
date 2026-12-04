# 71 - TICKET: e2e/flipring.ts per-GO holds, gen matching, stand-in class, late-send deadline

Read at origin/claude/gallant-cray-w126y8: e2e/flipring.ts (341 lines), e2e/flipring.test.ts (336),
apps/output/src/picture-contract.ts:94-124 (LinkTraceKind/Record), FakeRing (picture-fakes.test-util.ts:114,119).
Builds on G6 #3 #5 #8 and G24 item 1 (RingRecord.what / gen, standInFlips, e16). Not run; line numbers are the branch's.

## 0. Dependency (contract commit first, G21/G24; this ticket only consumes it)

- `RingRecord` 'go'/'flip' gain `gen?: number`; 'flip' gains `what?: 'picture'|'fallback'|'standin'|'hold'`.
- `FakeRing.go(cue, at, gen?)`, `FakeRing.flip(cue, at, opts?: {what?, gen?})` (test-util :114, :119).
- Link trace: a GO-receipt mark (G6 #8) carrying `gen`; 'giveup' carries `gen` (LinkTraceRecord.gen exists, :122).
  If the contract commit is not in yet, land sections 1.1, 1.2, 1.6 (no contract need) first; 1.3-1.5 after.

## 1. Changes in e2e/flipring.ts

### 1.1 holds keyed by GO index, lag per GO (flipring.ts:134-141, 247, 254, 273) - fixes G6 #5

- :196 `export type GoMark = { cue: number; at: number; gen?: number; dueFrom?: number }`.
- :247 replace `holds?: ReadonlyMap<number, Omit<HoldInputs,'holdMs'>>` (keyed by CUE today) with

  ```ts
  /** Link lag meter gaps (>= LAG_METER_MIN_GAP_MS), mono: the gap ran [end - ms, end]. */
  lagGaps?: readonly { end: number; ms: number }[];
  /** The trace's 'giveup' records (mono, lateness, cue, gen?). */
  giveups?: readonly { mono: number; cue: number; lateness: number; gen?: number }[];
  /** Override per GO, keyed by the GO's INDEX in at-order (never by cue). */
  holds?: ReadonlyMap<number, Omit<HoldInputs, 'holdMs'>>;
  ```
- :254 do not sort silently: `for i>0: if (gos[i].at < gos[i-1].at) throw new Error(`${arm}: GO marks not in receipt
  order at ${i}`)`, so "index" means the caller's index. Also throw when a `holds` key is not in [0, gos.length).
- New exported pure helper (unit-tested alone):

  ```ts
  export function holdInputsFor(go: GoMark, flipAt: number, successorAt: number, i: number,
      lagGaps = [], giveups = []): Omit<HoldInputs,'holdMs'> & { lagFullMs: number } {
    const from = go.dueFrom ?? go.at;
    let lagMs = 0, lagFullMs = 0;
    for (const g of lagGaps) {
      const s = g.end - g.ms;
      const ov = Math.min(g.end, flipAt) - Math.max(s, from);   // clipped overlap with [from, flipAt]
      if (ov > 0) { lagMs = Math.max(lagMs, ov); lagFullMs = Math.max(lagFullMs, g.ms); }
    }
    const gu = giveups.find(r => r.cue === go.cue && (go.gen !== undefined && r.gen !== undefined
        ? r.gen === go.gen : r.mono >= from && r.mono < successorAt && r.mono <= flipAt + 1));
    return { lagMs, lagFullMs, ...(gu ? { giveupLatenessMs: gu.lateness } : {}) };
  }
  ```

  Largest single overlapping gap (max, never sum: same rule as :177). A give-up AFTER the flip is not this hold's.
- :273 becomes `holdVerdict({ holdMs: flipAt - from, ...(input.holds?.get(i) ?? holdInputsFor(go, flipAt,
  successorAt, i, input.lagGaps, input.giveups)) }, boundMs)`.
- :137 doc of `lagMs`: "largest link gap OVERLAPPING [GO, flip], clipped to it" (delete "in the window").

### 1.2 lag > 150 fails (flipring.ts:185-187)

Today only `late > lateFailMs` fails; a 200 ms link gap turns a 380 ms hold into "180 ok". Change to
```ts
if (late > lateFailMs)
  reasons.push(`the give-up timer fired ${late.toFixed(1)} ms late (> ${lateFailMs} ms)`);
const lagFull = finite(hold.lagFullMs, 'lag gap') || lag;
if (lagFull > lateFailMs)
  reasons.push(`the link stalled ${lagFull.toFixed(1)} ms during the hold (> ${lateFailMs} ms)`);
```
Add `lagFullMs?: number` to HoldInputs (:134). The clipped figure is what is subtracted; the full gap is what fails.

### 1.3 gen matching for revisits (flipring.ts:259-267, 270-271) - G3.A6, G6 #3

```ts
const useGen = go.gen !== undefined;
if (useGen && flips.some((f) => f.gen === undefined))
  throw new Error(`${arm}: contract: ring 'flip' has no gen`);
const mine = useGen
  ? flips.filter((f) => f.gen === go.gen)
  : flips.filter((f) => f.cue === go.cue && f.at >= go.at && f.at < sameCueNext);
if (useGen)
  for (const f of mine) {
    if (f.cue !== go.cue)
      throw new Error(`${arm}: flip gen ${f.gen} is cue ${f.cue}, its GO is cue ${go.cue}`);
    if (f.at < go.at - 1)
      throw new Error(
        `${arm}: flip of GO ${i} is ${(go.at - f.at).toFixed(1)} ms BEFORE its GO: clock domain`,
      );
  }
const flip = mine[0];
```
All gens or none: throw when some GoMarks have gen and others not. Duplicate gen in `gos` throws. With gen, a
late flip of visit 1 that lands inside visit 2 of the same cue is 'stale' for GO 1 and does NOT satisfy GO 2 (today
:266 gives it to GO 2 as a fast 'ok' and GO 1 reads 'unseen'/'superseded').

### 1.4 stand-in-only class (flipring.ts:198, 208-215, 268-275, 296-304) - G6 #8 last bullet

- :198 `GoClass = 'ok'|'standin'|'late'|'superseded'|'unseen'|'stale'`; ClassifiedGo gains `what?`, `replacedAt?`,
  `replacedBy?: 'picture'|'fallback'`.
- After the hold verdict passes on the FIRST flip of the GO (`mine[0]`): if `mine[0].what === 'standin'` and no later
  `mine[k]` with `what` 'picture'/'fallback' and `at < successorAt` -> `cls = 'standin'` (not lost; counted apart);
  if replaced -> 'ok' with replacedAt/replacedBy set and the line gains `, stand-in replaced +N ms by picture`.
  A hold that fails stays 'late' whatever was drawn. `what === undefined` -> class as today (no inference from giveup).
- :296 counts gets `standin: 0`; :301 summary: `${counts.ok} ok, ${counts.standin} stand-in only, ...`; :303 already
  prints every non-ok line. `Classification` gains `standin: ClassifiedGo[]`.
- s1Residue (:322) unchanged (stand-in only was drawn); add to its line the count of on-arm 'standin' where off is 'ok'.

### 1.5 standInFlips helper (new, after s1Residue)

```ts
export type StandInFlip = {
  cue: number;
  gen?: number;
  at: number;
  replacedAt?: number;
  replacedBy?: 'picture' | 'fallback';
};
export function standInFlips(
  ring: RingSnapshot,
  o: { arm: string; cues?: ReadonlySet<number> },
): StandInFlip[] {
  assertNoDrops(ring, 'flip ring', o.arm);
  const fl = ring.records.filter((r) => r.kind === 'flip');
  const bad = fl.find((f) => f.what === undefined);
  if (bad) throw new Error(`${o.arm}: contract: RingRecord.what missing on flip seq ${bad.seq}`);
  const out: StandInFlip[] = [];
  fl.forEach((f, k) => {
    if (f.what !== 'standin' || (o.cues && !o.cues.has(f.cue))) return;
    const s: StandInFlip = { cue: f.cue, at: f.at, ...(f.gen !== undefined ? { gen: f.gen } : {}) };
    for (let j = k + 1; j < fl.length; j++) {
      const n = fl[j]!;
      if (n.cue !== f.cue || (f.gen !== undefined && n.gen !== f.gen)) break; // another GO took the screen
      if (n.what === 'picture' || n.what === 'fallback') {
        s.replacedAt = n.at;
        s.replacedBy = n.what;
        break;
      }
    }
    out.push(s);
  });
  return out;
}
```
An empty ring with zero flips returns [] - arms must also assert flips.length >= GOs drawn (else vacuous).

### 1.6 superseded deadline for late-send (flipring.ts:270, 273, 276-277) - G6 #8 second bullet

`const from = go.dueFrom ?? go.at;` (throw if `dueFrom < at` or not finite). Then
- :270 `successorAt < from + deadlineMs ? 'superseded' : 'unseen'` (strict `<` kept: successor exactly at +150 = unseen);
- :273 holdMs = `flipAt - from`; - :276 `end = flipAt ?? Math.min(successorAt, from + boundMs)`; realFramesBetween from `go.at`.
- line prints `, due from +${(from-go.at).toFixed(1)} ms (late send)` when dueFrom is set.
  Restart/take-over arms pass `dueFrom = max(goReceipt, sendAt)`; every other arm leaves it unset.

## 2. Tests (e2e/flipring.test.ts; vitest; FakeRing; TAKEN = 20_000)

Each: name / setup / assertion / red-first mutation (apply, see red, revert).

| #   | describe > it                                                                      | setup                                                                                                   | assert                                                                                  | mutation that must turn it red                                                                                         |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| T1  | classifyLost > "a cue GOed twice keeps each GO its own give-up lateness"           | gos [{1,1000},{2,3000},{1,5000}]; flips 1@1160, 2@3050, 1@5280; giveups [{cue1,mono 1150,lateness 100}] | gos[0] ok; gos[2] 'late', lost.length 1                                                 | key by cue (`giveups.find(r=>r.cue===go.cue)` without the time/gen window) -> 280-100=180 ok                           |
| T2  | "a link gap elsewhere in the window subtracts nothing"                             | gos [{1,1000},{2,9000}]; flips 1@1050, 2@9300; lagGaps [{end 5120, ms 120}]                             | gos[1] late; hold.subtractedMs 0                                                        | window-wide lag (`Math.max(...lagGaps.map(g=>g.ms))`) -> 300-120=180 ok                                                |
| T3  | "a gap is clipped to [GO, flip]"                                                   | go {1,1000}; flip 1@1200; lagGaps [{end 1010, ms 120}]                                                  | late; subtractedMs 10                                                                   | use `g.ms` instead of `ov` -> 80 ok                                                                                    |
| T4  | "the overlapping gap is subtracted"                                                | go {1,1000}; flip @1200; lagGaps [{end 1150, ms 60}]                                                    | ok; source 'lag'; effective 140                                                         | drop lagGaps handling -> late                                                                                          |
| T5  | holdVerdict > "a link gap over 150 ms fails on its own"                            | {holdMs 330, lagMs 160}                                                                                 | ok false; reasons match /link stalled 160.0/ ; {holdMs 330, lagMs 150} -> ok (strict >) | delete the lag check (today's code) -> ok true                                                                         |
| T6  | "holds override is by GO index and rejects an unknown index"                       | holds Map([[2,{giveupLatenessMs 35}]]) on T1's gos with flip 1@5185                                     | gos[2] ok, gos[0] unaffected; Map([[7,..]]) throws /index/                              | `holds.get(go.cue)` -> gos[2] late                                                                                     |
| T7  | "GO marks out of receipt order throw"                                              | gos [{1,2000},{2,1000}]                                                                                 | toThrow /receipt order/                                                                 | restore the sort                                                                                                       |
| T8  | "with gen, a late flip of the first visit is stale and does not serve the revisit" | gos [{1,1000,gen 1},{2,1100,gen 2},{1,1200,gen 3}]; flips: 2@1110 g2, 1@1210 g1                         | gos[0] 'stale'; gos[2] 'unseen'; lost 2                                                 | match by cue+time (old :266) -> gos[2] ok, gos[0] superseded                                                           |
| T9  | "with gen, a flip stamped before its GO is a clock-domain error"                   | go {1,1000,gen 1}; flip 1@990 g1                                                                        | toThrow /BEFORE its GO/; flip @999.5 passes (1 ms)                                      | remove the check -> 'ok' with hold -10                                                                                 |
| T10 | "gen on GOs but not on ring flips is a contract error"                             | go gen 1; flip without gen                                                                              | toThrow /contract/                                                                      | fall back to cue match silently                                                                                        |
| T11 | "a cue whose only flip is the stand-in is 'standin', not ok and not lost"          | go {1,1000,gen1},{2,3000,gen2}; flips 1@1160 standin g1, 2@3040 picture g2                              | counts {ok 1, standin 1}; lost 0; lines[0] has '1 stand-in only'                        | class from first flip only -> ok 2                                                                                     |
| T12 | "a stand-in replaced before the successor is ok with replacedAt"                   | flips 1@1160 standin, 1@1900 picture (g1)                                                               | cls ok; replacedAt 1900; replacedBy 'picture'                                           | scan `mine` with `f.at <= successorAt`+ignore what -> standin never set (T11 red) / use last flip for the hold -> late |
| T13 | "a replace after the successor does not rescue stand-in only"                      | as T12, picture g1 @3100 (successor 3000)                                                               | 'standin'                                                                               | drop `at < successorAt` -> ok                                                                                          |
| T14 | "a stand-in flip outside the bound is late, not standin"                           | standin g1 @1300 no lateness                                                                            | 'late', lost                                                                            | class standin before the hold verdict                                                                                  |
| T15 | standInFlips > "lists every stand-in flip with its replacement"                    | flips 1 standin@100, 1 picture@700, 2 picture@1000, 3 standin@1500, 4 picture@1600                      | [{cue1,at100,replacedAt700,replacedBy picture},{cue3,at1500}]                           | e16: only the LAST flip per cue considered -> cue 1 missing                                                            |
| T16 | "does not take another cue's or another gen's flip as the replacement"             | 1 standin g1@100, 2 picture g2@200, 1 picture g3@900                                                    | [{cue1,at100}] (no replacedAt)                                                          | remove the `break` on cue/gen change                                                                                   |
| T17 | "throws on a flip without what, and on a wrapped ring"                             | FakeRing flip without opts; FakeRing(4) with 9 records                                                  | /what missing/ ; /dropped/                                                              | return [] when what undefined (vacuous green)                                                                          |
| T18 | "cues filter"                                                                      | cues Set([3]) on T15                                                                                    | only cue 3                                                                              | ignore filter                                                                                                          |
| T19 | classifyLost > "late send: superseded is judged from dueFrom + 150"                | gos [{1,at 1000,dueFrom 1400},{2,at 1500}]; no flip of 1; flip 2@1540                                   | gos[0] 'superseded'; lost 0                                                             | `go.at + deadlineMs` -> 'unseen', lost 1                                                                               |
| T20 | "late send: the hold runs from dueFrom"                                            | go {1,1000,dueFrom 1400}; flip 1@1560                                                                   | ok, hold.effectiveMs 160; successor exactly at dueFrom+150 with no flip -> 'unseen'     | `flipAt - go.at` -> 560 late                                                                                           |
| T21 | "dueFrom before the GO throws"                                                     | {1, at 1000, dueFrom 900}                                                                               | toThrow                                                                                 | -                                                                                                                      |
| T22 | holdInputsFor > "a give-up after the flip is not this hold's"                      | giveups [{cue1, mono 1400, lateness 90}], flip @1170, successor 2000                                    | giveupLatenessMs undefined                                                              | drop `r.mono <= flipAt + 1`                                                                                            |

Keep the existing 24 cases; rewrite :233 ("applies the hold verdict with the cue lateness figures") to pass `holds`
by index (Map([[0, ...]])) and :251 (revisit) to stay the no-gen path. s1Residue :299 add one 'standin' row.

Mutation ledger (G14 numbering continues): e16 standInFlips last-flip-only (T15); e17 holds by cue (T1/T6);
e18 window-wide lag (T2); e19 unclipped gap (T3); e20 no lag>150 fail (T5); e21 cue+time match under gen (T8);
e22 deadline from go.at (T19); e23 hold from go.at (T20); e24 standin classed ok (T11).

## 3. Arm call sites (e2e/armhelpers.ts per G24 item 2, and any spec calling classifyLost)

- `snap()` builds GoMark with `gen` from the GO-receipt trace mark, `lagGaps` from the link lag meter records,
  `giveups` from trace kind 'giveup'; never builds a Map by cue. grep `holds:` / `new Map` in e2e/*.spec.ts at
  integration: any `holds.set(cue, ...)` is a type-silent bug (key is still `number`) - T6's throw on unknown index
  catches most, but review by hand.
- Prepared-cue arms: `expect(c.counts.standin).toBe(0)` AND `standInFlips(ring,{arm}).length === 0`. Q125 arm:
  `standInFlips` entries each have replacedAt, print `replacedAt - at` (report, bound per G24).
- Restart/take-over arm (G24:161): `dueFrom = Math.max(goReceipt, sendAt)`.

## 4. Order

1. Contract (`what`, `gen`, FakeRing params) - T0/contract freeze commit, with G24's trace kinds.
2. 1.1 + 1.2 + 1.6 with T1-T7, T19-T22 (no contract need; can land before step 1).
3. 1.3 with T8-T10; 1.4 with T11-T14; 1.5 with T15-T18.
4. Arm call sites (section 3) in the same PR as armhelpers.ts. One commit per step; each records its mutation
   red -> green in the commit body.

## 5. Risks / decisions to state

- Breaking signature: `holds` changes meaning (cue -> index) with the same TS type. Rename it `holdsByIndex` so every
  old call site fails to compile. Recommended.
- 'standin' is not lost: a prepared deck arm that only checks `lost.length === 0` would pass with every cue a
  stand-in. Hence section 3's explicit `counts.standin === 0`; add it to the arm template, not per arm.
- Clipped lag can under-subtract when the gap straddles the flip (link frozen while render flips): correct - the
  link's freeze after the flip did not delay it.
- Give-up matching without gen uses a time window; a giveup record written 1+ ms after the ring flip (clock hop) is
  missed -> hold may read late. Prefer gen; the +1 ms tolerance is the same as T9's.
- lag>150 fail on FULL gap but subtraction on clipped: a 400 ms gap that ends 5 ms into the hold fails the GO
  ("link stalled") although the hold itself is fine. Intended: the link was dead across a GO receipt, the GO mark is
  not trustworthy. If the owner disagrees, fail on clipped only (one-line change, T5 unaffected).

## 6. Additions from G3 items 4-8 (same file, small)

- **G3.4 excused count** (after :298): `Classification.excused = out.filter(g => g.hold?.ok && g.hold.subtractedMs > 0
  && g.hold.effectiveMs + g.hold.subtractedMs > boundMs)` (GOs that pass ONLY because of a subtraction); summary line
  gains `, ${excused.length} excused by lag/timer`. New export `excusedVerdict(arm, on, off, extra = 2)`: fails when
  `on.excused.length > off.excused.length + extra` (the feature must not buy its holds with link stalls).
  Test T23 "counts a GO that passes only by subtraction, not one that passes raw": holds 185 (late timer 35) and 100
  (lag 30) -> excused.length 1. Mutation e25: `subtractedMs > 0` only -> 2. T24 excusedVerdict on 5 vs 1 fails, 3 vs 1 ok.
- **G3.6 no gen, repeated cue**: when GoMarks carry no gen and a cue repeats in `gos`, require the caller to say so:
  `allowRevisitWithoutGen?: boolean`, else throw `${arm}: cue ${cue} is GOed twice and the marks carry no gen`.
  Existing test :251 passes the flag; T25 asserts the throw. Arms never pass the flag (they must have gen).
- **G3.7 residue blocking**: `s1Residue(arm, on, off, { max?: number })` returns `ok = max === undefined ||
  residue.length <= max`; arms H and L pass `max` (owner/orchestrator number, proposal 2); line prints `FAIL` when over.
  T26: 3 residue with max 2 -> ok false; without max -> ok true. Mutation e26: `<` vs `<=` boundary case at exactly max.
- **G3.8 click time**: `GoMark.sentAt?: number` (the test's own send, mono of the same machine); ClassifiedGo gains
  `fromSendMs = flipAt - sentAt` and `receiptDelayMs = at - sentAt`; printed in the line when receiptDelayMs > 20;
  never changes a class (report-only, like frames). Throw when `sentAt > at + 1`. T27 asserts both figures and that
  the class is unchanged with sentAt 300 ms before `at`.
- Final signature: `classifyLost({arm, gos, ring, takenAt?, since?, boundMs?, deadlineMs?, lagGaps?, giveups?,
  holdsByIndex?, allowRevisitWithoutGen?})`; `GoMark = {cue, at, gen?, dueFrom?, sentAt?}`;
  `GoClass` adds 'standin'; `Classification` adds `standin`, `excused`; `counts.standin`.
