# Guidance 60: TICKET - pure watchdog verdict module (apps/output/src/watchdog.ts)

Builds on 1 B (#7-10), 6 #1-2, 21 D6, 39 #2. Read at origin/claude/gallant-cray-w126y8. No respawn/verdict code
exists yet on the branch (only constants and message types), so this is a new file plus two constant additions.

## 0. What exists (pointers)

- apps/output/src/picture-contract.ts:39 `LAG_METER_MIN_GAP_MS = 20`; :47 `HEARTBEAT_MISS_MS = 120`;
  :50 `JOB_HARD_LIMIT_MS = 400`; :56 `HEARTBEAT_MS = 40`; :59 `WATCHDOG_STANDIN_MS = 450`; :94-105 LinkTraceKind
  already has `'stall'` and `'respawn'`.
- packages/renderer/src/picture-contract.ts:139 `AssetBeat = { t:'beat'; gen; at }` (at = sender monoNow());
  :148-159 `JobSpan` (phase start/end, kind, gen, at); :125-136 `PictureReport` (gen, decodeEndAt);
  :111 `{ t:'watch'; gen; beatMs }`.
- apps/output/src/bounds.test.ts:50,61,81-84 pin 120/400/450.
- Tests in apps/output are colocated `src/*.test.ts` (vitest), so the new test is `src/watchdog.test.ts`.

## 1. Files to add / change

### 1a. apps/output/src/picture-contract.ts (after line 59) - two engineering constants

```ts
/** Engineering choice (guidance 39 #2): respawns the link's watchdog may ask for inside one window. */
export const WATCHDOG_RESPAWN_MAX = 2;
/** The window of the respawn budget; past the budget pictures are off until the window has emptied. */
export const WATCHDOG_RESPAWN_WINDOW_MS = 60_000;
```
bounds.test.ts (near :81): `expect(C.WATCHDOG_RESPAWN_MAX).toBe(2)`, `WINDOW_MS` toBe 60_000, and
`WATCHDOG_RESPAWN_MAX` < the Supervisor's 5-per-minute restart budget (packages/client/src/isolation.ts:141-148;
import or restate the 5 with a comment) so the watchdog can never exhaust the Supervisor (guidance 1 #7).

### 1b. NEW apps/output/src/watchdog.ts - pure, no timers, no Date.now(), no performance.now(), no imports but constants

All times are monoNow() ms passed in. The caller (link-core.ts) owns the timer, the trace and the port.

```ts
import {
  HEARTBEAT_MISS_MS,
  JOB_HARD_LIMIT_MS,
  LAG_METER_MIN_GAP_MS,
  WATCHDOG_RESPAWN_MAX,
  WATCHDOG_RESPAWN_WINDOW_MS,
} from './picture-contract';

export type WatchdogState = {
  gen: number; // generation being judged; events of another gen are ignored
  firstBeatAt: number | null; // this gen's first beat.at; null = not judged yet (guidance 1 #8)
  lastBeatAt: number; // max beat.at seen for this gen (sender clock, NOT receipt time)
  lastLiveWorkAt: number; // max `at` of live-job progress (span start/end, slice end, report settle)
  live: readonly string[]; // keys of outstanding LIVE-role jobs (fallback/picture/standin for the live cue)
  armedAt: number | null; // when live went 0 -> 1 ; null while unarmed
  respawns: readonly number[]; // mono times of respawns this module ordered, pruned to the window
  offUntil: number | null; // pictures off until this mono time (budget spent)
};
export type WatchdogEvent =
  | { e: 'watch'; gen: number } // link sent `watch` to a (new) generation: resets judging
  | { e: 'beat'; gen: number; at: number }
  | { e: 'liveStart'; key: string; now: number } // link sent a live-role job
  | { e: 'liveWork'; gen: number; at: number } // JobSpan start/end or slice end of a LIVE job
  | { e: 'liveEnd'; key: string; gen: number; at: number } // report/span end/cancel of that key
  | { e: 'respawned'; now: number }; // caller did terminate + respawn
export type Verdict = 'idle' | 'ok' | 'defer' | 'silent' | 'hung';
export type Judgement = {
  verdict: Verdict;
  action: 'none' | 'recheck' | 'respawn' | 'picturesOff';
  flipStandin: boolean; // stalled AND the live cue is not already shown
  forMs: number; // the measured gap (trace `stall`)
  state: WatchdogState; // only offUntil/respawns pruning change here
};
export function initial(gen: number): WatchdogState;
export function step(s: WatchdogState, ev: WatchdogEvent): WatchdogState;
export function judge(
  s: WatchdogState,
  q: {
    now: number; // link monoNow() at the check
    linkGapMs: number; // link's own gap since its last turn (the lag meter)
    deferred: boolean; // this is the re-check after a deferral
    liveCueShown: boolean; // the live cue's FULL slide (fallback or picture key) is presented
  },
): Judgement;
export function picturesAllowed(s: WatchdogState, now: number): boolean; // offUntil === null || now >= offUntil
```

Rules of `judge`, in this order (each line is one test + one mutation below):
1. `live.length === 0` -> `idle`, none. Armed only with a live job (D6, guidance 1 #7).
2. `firstBeatAt === null` -> `ok`, none. Never judged before the generation's first beat (boot + fonts of a
   respawned worker take longer than 120 ms; guidance 1 #8).
3. `linkGapMs >= LAG_METER_MIN_GAP_MS && !deferred` -> `defer`, action `recheck` (caller re-runs judge in a new
   macrotask with `deferred: true`, after queued beats were read; guidance 1 #10). No state change, no trace.
4. SILENT: `now - s.lastBeatAt >= HEARTBEAT_MISS_MS` (strictly on the beat's own `at`; receipt time is never
   stored). Base is lastBeatAt only, NOT reset by arming: beats flow with or without jobs, so a worker already
   blocked when the GO arrives is caught at once.
5. HUNG: beats fine, and `now - max(lastLiveWorkAt, armedAt) >= JOB_HARD_LIMIT_MS`. A beat never feeds
   lastLiveWorkAt (6 #1: otherwise HUNG is unreachable); a non-live job's span never feeds it either.
6. Else `ok`.
7. On silent/hung: prune `respawns` to `> now - WINDOW`. If `offUntil` is set and now < offUntil -> action
   `none` (already off, no kill). Else if `respawns.length < WATCHDOG_RESPAWN_MAX` -> action `respawn`. Else ->
   action `picturesOff`, `offUntil = respawns[0] + WATCHDOG_RESPAWN_WINDOW_MS` (the window empties), NO terminate.
8. `flipStandin = (silent|hung) && !liveCueShown` for every action (also picturesOff: the cue still needs
   something). If the live cue is shown: no flip, ever (guidance 1 #19: never replace a correct slide), the
   respawn itself still happens.

Rules of `step`:
- `watch`: `{...initial(gen), respawns, offUntil, live}` kept (live jobs are re-issued by the caller as liveStart;
  simplest: clear `live`, caller re-sends liveStart after re-issue). firstBeatAt = null.
- `beat` of another gen: ignored. Same gen: firstBeatAt ??= at; lastBeatAt = max(lastBeatAt, at) (never backwards).
- `liveStart`: add key (idempotent); if live was empty: armedAt = now, lastLiveWorkAt = now.
- `liveWork` same gen: lastLiveWorkAt = max(.., at). `liveEnd`: remove key; also lastLiveWorkAt = max(.., at)
  (another live job may remain); live empty -> armedAt = null.
- `respawned`: respawns = [...pruned, now]. Caller follows with `watch` for the new gen.
- When `offUntil !== null && now >= offUntil` in judge: offUntil = null, respawns pruned (pictures back on).

### 1c. Caller wiring (C1, apps/output/src/link-core.ts; NOT part of this ticket, listed for order)

- One check per HEARTBEAT_MS tick while `live.length > 0`; no timer exists when unarmed or `?picture=off`
  (guidance 1 #30). `recheck` -> `setTimeout(0)` once. `respawn` -> trace `stall` (forMs) + `respawn`, flip
  stand-in if flipStandin, ask host to terminate, `step(respawned)`, then `watch` first on the new port.
- `picturesOff`: trace `stall`, set the switch off until offUntil (`picturesAllowed`), surface in health.
- link-core.ts:658 (asset worker restarted by the Supervisor) -> `step({e:'watch', gen:new})`, so two restart
  sources give one generation step (guidance 1 #9).

## 2. Tests: NEW apps/output/src/watchdog.test.ts (all pure, a `run(events)` helper folding `step`)

Helper: `armed(t0)` = initial(1) + watch + beat(at t0) + liveStart('k', t0). `q(now, over?)` defaults
linkGapMs 0, deferred false, liveCueShown false. Beats every 40 ms unless stated.

| #   | name                                                        | setup -> assertion                                                                                                                                                 | red-first mutation                               |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1   | idle without a live job                                     | beats stop for 10 s, no liveStart -> `idle`, action none                                                                                                           | drop rule 1                                      |
| 2   | SILENT at 120, not at 119                                   | armed(0), last beat at 0; judge(119) ok; judge(120) silent, respawn, forMs 120                                                                                     | `>=` -> `>`; 120 -> 400                          |
| 3   | one late beat is not a stall                                | beat 0, beat at 130 judged at 131 -> ok                                                                                                                            | lastBeatAt not updated on beat                   |
| 4   | beats only for 2 s with live job is HUNG at 400, not before | armed(0), beats to 2000, no liveWork: judge(399) ok, judge(400) hung                                                                                               | beat feeds lastLiveWorkAt (HUNG unreachable)     |
| 5   | liveWork resets the HUNG clock                              | liveWork at 390 -> judge(700) ok, judge(790) hung                                                                                                                  | liveWork ignored                                 |
| 6   | a non-live job's span is not liveWork                       | (caller contract) only `liveWork` events move the clock; `beat` + `liveEnd` of unknown key do not                                                                  | liveEnd of unknown key sets lastLiveWorkAt = now |
| 7   | HUNG clock starts at arming, not at the last idle work      | lastLiveWorkAt 0, idle 5 s, liveStart at 5000 -> judge(5100) ok; judge(5400) hung                                                                                  | armedAt not in the max                           |
| 8   | SILENT clock is NOT reset by arming                         | last beat 0, liveStart at 1000 -> judge(1000) silent                                                                                                               | base = max(lastBeatAt, armedAt)                  |
| 9   | judged on beat.at, not receipt                              | beat event delivered "late" (step called after judge time) carrying at = now-10 -> ok; and a beat received now with at = now-200 -> silent                         | store receipt time / use q.now on beat           |
| 10  | beat.at never moves backwards                               | beats at 100 then 60 -> lastBeatAt 100                                                                                                                             | plain assignment                                 |
| 11  | link lag defers once                                        | silent condition, linkGapMs 20 -> `defer`/`recheck`, state unchanged; linkGapMs 19 -> silent                                                                       | drop rule 3; `>=` -> `>`                         |
| 12  | deferred re-check judges                                    | same, deferred true, no new beat -> silent/respawn; with queued beat stepped in between -> ok (guidance 1 #10 "link blocked 500 ms with beats queued -> no stall") | defer ignores `deferred` (infinite recheck)      |
| 13  | not judged before the generation's first beat               | watch(gen 2), liveStart, no beat for 600 ms -> ok; first beat at 600, then silence 120 -> silent                                                                   | rule 2 dropped                                   |
| 14  | a beat of an old generation is ignored                      | gen 2 watched, beat{gen:1} -> firstBeatAt still null                                                                                                               | gen check dropped                                |
| 15  | `watch` resets judging but keeps the budget                 | respawned at 100, watch(2) -> respawns [100], firstBeatAt null                                                                                                     | watch = initial(gen)                             |
| 16  | budget: two respawns, the third is picturesOff              | stalls at 1 s, 10 s, 20 s (step respawned + watch + beat + liveStart between) -> actions respawn, respawn, picturesOff; offUntil = 1000 + 60000                    | MAX 2 -> 3; no budget                            |
| 17  | while off: no kill, verdict still reported                  | stall at 30 s -> action none, picturesAllowed false                                                                                                                | off branch returns respawn                       |
| 18  | window empties: pictures back, budget fresh                 | now = 61_000 -> picturesAllowed true; stall at 62 s -> respawn                                                                                                     | offUntil never cleared; respawns not pruned      |
| 19  | respawns older than 60 s do not count                       | respawns at 0 and 61 s, stall at 62 s -> respawn (1 in window)                                                                                                     | no pruning                                       |
| 20  | no flip if the live cue is shown                            | silent, liveCueShown true -> flipStandin false, action respawn                                                                                                     | flipStandin = stalled                            |
| 21  | flip when not shown, also on picturesOff                    | #16's third stall, liveCueShown false -> flipStandin true                                                                                                          | flip only on respawn                             |
| 22  | liveEnd of the last job disarms                             | liveEnd('k') -> judge after 10 s silence -> idle                                                                                                                   | live never shrinks                               |
| 23  | two live jobs: end of one keeps it armed                    | liveStart a, b; liveEnd a -> still judged, HUNG clock = liveEnd.at                                                                                                 | armedAt nulled on any liveEnd                    |
| 24  | pure and clock-free                                         | source of watchdog.ts read as text contains no `Date.now`, `performance`, `setTimeout`, `setInterval` (guidance 1 #28); judge twice with same input -> deep-equal  | add Date.now()                                   |
| 25  | judge never mutates its input                               | Object.freeze(state) deep, run all verdict paths -> no throw                                                                                                       | push into respawns                               |
| 26  | Phase 0 shape: healthy 900 ms job with slices               | beats every 40, liveWork every 150 ms for 900 ms -> ok at every 40 ms tick                                                                                         | HUNG limit 400 -> 120                            |

Each mutation is applied by hand once, the named test seen red, then reverted (record the 26 red lines in the
PR body; guidance 14). Tests 2, 4, 11, 16, 20 are the five the topic names; the rest close the holes in 1 B / 6.

## 3. Order and dependencies

1. 1a constants + bounds.test.ts pins (touches the frozen contract file: do it in the contract-freeze commit,
   guidance 21, or as its first follow-up; nobody else edits those lines).
2. watchdog.test.ts written first, all red (module absent), then watchdog.ts. No dependency on host.ts,
   link-core.ts, fakes or the browser: can be built in parallel with every other arm.
3. C1 wires it (1c) after its clock/give-up and stand-in work (guidance 1 order); host.ts respawn last.
4. Stall e2e asserts per guidance 1 #1 (respawn record within WATCHDOG_E2E_LIMIT_MS + full slide), unchanged here.

## 4. Readings to tell the owner (not decided by owner text)

- "Pictures off for the window" is read as: off until the OLDEST counted respawn is 60 s old (not 60 s from
  the third stall). One-line change (`offUntil = now + WINDOW`) if the other reading is wanted; test 16 pins it.
- SILENT is not reset by arming (test 8). If a venue box throttles idle worker timers this would false-fire at
  a GO; the lag deferral does not cover it. If Phase 0 traces show idle beat gaps > 120 ms, switch the base to
  max(lastBeatAt, armedAt) and flip test 8.
- HUNG still respawns a worker whose live job legitimately needs > 400 ms between two progress events
  (6 #2: uncapped 169 ms slices are fine, a single > 400 ms sync slice is SILENT first). The budget bounds the
  damage to two respawns per minute.
