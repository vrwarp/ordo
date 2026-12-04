# 57. Ticket: AssetBeat {why, work, liveWork, liveOpen}: emit points, rate limit, never traced, tests

Read at origin/claude/gallant-cray-w126y8 (nothing run). Builds on guidance 21 section 1 (the frozen `AssetBeat`
shape, D6) and guidance 6 #1 (a timer beat must not count as job progress, or the 400 ms rule never fires).
PD = apps/output/src/picture-decode.ts, AW = apps/output/src/asset.worker.ts, LN = apps/output/src/lanes.ts,
RC = packages/renderer/src/picture-contract.ts, FK = apps/output/src/picture-fakes.test-util.ts,
SU = apps/output/src/picture-contract.suite.test-util.ts.

## 0. What is there today (the gap)

- RC:139 `AssetBeat = { t:'beat'; gen; at }`. No reason, no counters.
- PD:163-168 `watch()` starts the timer and beats once at once (good: the first beat on watch exists already).
- PD:182-185 `progress()` beats only when `now - lastBeatAt >= beatMs/2`, and the beat is identical to a timer beat.
- PD:281-291 `end()` calls `progress()` after the end span (a decode/read settle of a queue job).
- AW:196 `onProgress: () => pictures.progress()` drops both arguments; LN:388 (`'slice'`) and LN:408 (`'decode'`)
  do not say WHICH job made the progress, so nothing can tell live work from armed work.
- AW:255 `readFile(job.hash)` settles with no progress call at all (a read settle is invisible until the decode).
- FK:386-392 the fake does NOT beat on `watch` (real does): fake and real already disagree.
- Exact-shape assertions that will break: asset.worker.test.ts:256 and :262 (`toEqual([{t:'beat',gen,at}])`).

Scenario the ticket closes: createImageBitmap of the live cue never settles, event loop alive -> timer beats go on
-> today the link cannot tell that from a healthy worker -> picture slot held forever. With `liveWork` flat and
`liveOpen` 1, the link has the HUNG input.

## 1. Decisions (state each in the PD header comment)

- B1 Counters are cumulative per generation and are bumped at EVERY work event, whether or not a beat is posted.
  The rate limit applies to the POST only. So a suppressed work beat loses nothing: the next beat (timer at the
  latest, <= beatMs later) carries the risen counters. The link judges progress on `liveWork` rising, NEVER on
  `why` (a rise may arrive on a 'timer' beat). `why` is for humans and for the test of the emit points.
  Cost: the link learns of a rise up to beatMs (40 ms) late; against HUNG 400 ms that only delays a verdict, it
  never causes a false one.
- B2 Rate limit for 'work' beats: at most one per `beatMs / 2` (keep PD:184's rule), EXCEPT a work event that ends
  a live-role job (liveOpen falls) is posted at once, unlimited: the link stops judging on it. Without a limit,
  coverage probing (AW:1409-1427, about 1.5 ms slices) posts ~600 messages/s to the link.
  Guidance 21's "sent at once" is therefore "sent at once unless one was sent in the last beatMs/2"; the
  contract comment at RC must say so (ask the orchestrator: one sentence, no shape change).
- B3 What is a work event: (i) a slice end (LN:388), (ii) a decode settle (LN:408), (iii) a read settle (new,
  AW:255), (iv) a queue job's settle (PD `end`). (ii) and (iv) fire back to back for one picture: both count;
  nobody may assert an exact `work` value on the real worker, only "rose" (exact values only on the PD unit host).
- B4 What is live: a QUEUE entry (picture / fallback / stand-in) whose role is 'live' at the moment of the event
  (after a `rerank`, the new role). Unranked main-path jobs (job 0) count in `work`, never in `liveWork`/`liveOpen`:
  the link's `liveOutstanding` is by job number and they have none.
- B5 `liveOpen` = live-role entries waiting + running (received, not ended). A cancelled WAITING entry leaves at
  the cancel; a cancelled RUNNING one stays until its settle (its slot is really held; PD:29-30).
- B6 `watch(gen)` with a new gen zeroes `work` and `liveWork`; `liveOpen` is recomputed, not zeroed. Same gen
  again (a re-sent watch): counters kept, timer restarted, one beat.
- B7 A blocked thread (`stall`) sends nothing; the first beat after it is whatever fires first, no catch-up burst.

## 2. Changes

### 2.1 RC:139 (orchestrator's freeze commit, guidance 21; not this ticket's worker)

The 21 shape as is. Add to its comment: "A 'work' beat is skipped when a beat was sent less than beatMs/2 ago,
unless it ends a live job; counters are cumulative, so judge on `liveWork`, not on `why`."

### 2.2 LN:135, 173, 388, 408: say which job

```ts
onProgress?: (kind: 'slice' | 'decode', ms: number, key: string) => void;
// 388: this.onProgress?.('slice', d, e.key);     408: if (ran) this.onProgress?.('decode', this.now() - t0, e.key);
```
(`e` is the lane entry in scope at both lines; if its key field has another name, use that.)

### 2.3 PD

- :91-101 `Entry` gains `role: 'live' | 'armed'` (picture: `job.role`; fallback: the `role` argument at :139;
  stand-in: `meta.role`). `rerank` (guidance 21) rewrites it in place for waiting and running entries.
- :112 `watching: { gen; beatMs; sliceMs }`; new fields `private work = 0; private liveWork = 0;`.
- :163 `watch(gen, beatMs, sliceMs)`: `if (this.watching?.gen !== gen) { this.work = 0; this.liveWork = 0; }`
  then as today, ending `this.beat('timer')`. The interval callback: `() => this.beat('timer')`.
- :182 replace `progress()`:
```ts
/** A work event on this thread: a slice end, a decode or read settle. `key` = the lane job that did it. */
progress(key?: string): void { this.worked(key !== undefined && this.isLive(key), false); }

private isLive(key: string): boolean {
  for (const e of this.running) if (e.key === key) return e.role === 'live';
  return false;
}
private liveOpen(): number {
  let k = 0;
  for (const e of this.waiting) if (e.role === 'live') k++;
  for (const e of this.running) if (e.role === 'live') k++;
  return k;
}
private worked(live: boolean, endsLive: boolean): void {
  this.work++;
  if (live) this.liveWork++;
  const w = this.watching;
  if (!w) return;
  if (endsLive || this.host.now() - this.lastBeatAt >= w.beatMs / 2) this.beat('work');
}
```

- :206 `beat(why)` posts `{ t:'beat', gen, at, why, work: this.work, liveWork: this.liveWork, liveOpen: this.liveOpen() }`.
- :281-291 `end()`: read the role BEFORE `running.delete(e)` is irrelevant (role is on `e`); replace
  `this.progress()` at :289 with `this.worked(e.role === 'live', e.role === 'live')`. Order stays: end span,
  then beat, then pump (so the beat's `liveOpen` already excludes `e`: `running.delete` is at :284).
- Counting before `watch`: `worked` counts but posts nothing; `watch` zeroes on a new gen, so pre-watch work
  never leaks into a generation.

### 2.4 AW

- :196 `onProgress: (_kind, _ms, key) => pictures.progress(key),`
- :255 after `const { blob } = await readFile(job.hash);` add `pictures.progress(job.key);` (read settle; also in
  the catch path it is covered by `tell` -> `end`).
- :1709 `pictures.watch(m.gen, m.beatMs, m.sliceMs);`
- :325 `post()`: nothing to change; confirm no diagnostic/log sink is fed from it (it is `linkPort.postMessage` only).

### 2.5 Never traced (link side, C1's file; a rule for C1 plus one test)

In the link's from-asset handler, `case 'beat'` updates watchdog state and returns BEFORE any trace write; the
trace producer's input type is `Exclude<FromAssetPicture, AssetBeat>` so a beat cannot be passed by mistake
(compile-time). At 25 beats/s plus work beats a 333 s window would hold > 8000 beat records and evict the 'go' /
'giveup' records the hold verdict needs. A stall is traced as ONE 'stall' record carrying the last beat's
`at`, `liveWork`, `liveOpen` (that is where the beat data surfaces).

### 2.6 FK:386-392 and the fake's job ends

Beat on `watch` at once; carry `why/work/liveWork/liveOpen`; the fake's `sliceMs` option emits a 'work' beat per
slice of a running job under the same beatMs/2 rule; `hangKey` job: timer beats only, `liveWork` flat (21 Q9).

## 3. Tests (each red first by the named mutation)

PD unit host, in apps/output/src/asset.worker.test.ts `describe('asset worker picture queue (Track B)')`
(manual clock; fix :256/:262 to the new shape first):
1. "the first beat of a generation is sent on watch, why timer, counters zero": send watch gen 2 beatMs 40 ->
   `[{t:'beat',gen:2,at:0,why:'timer',work:0,liveWork:0,liveOpen:0}]`. Mutation: drop `this.beat('timer')` in watch.
2. "a slice end of a live job raises work and liveWork and beats why work": live fallback running, advance 20,
   `queue.progress(key)` -> one beat `why:'work', work:1, liveWork:1, liveOpen:1`. Mutation: `isLive` returns false.
3. "work of an armed or unknown job raises work only": armed picture running, `progress(key)` and `progress('x')`
   at +20 and +40 -> `work:2, liveWork:0`. Mutation: `if (live)` removed (liveWork++ always). This is guidance 6's
   "beats count as job progress" mutation at the source.
4. "a work beat is skipped inside half a beat, and the next timer beat carries the count": progress(key) x5 at
   +1 ms steps after a beat -> no beat; advance to the timer -> one beat `why:'timer', work:5, liveWork:5`.
   Mutations: (a) limit removed -> 5 beats; (b) counter bumped only when posted -> work 0.
5. "the settle of a live job beats at once, inside the limit, with liveOpen 0": live picture, decode settles 1 ms
   after a timer beat -> a beat `why:'work', liveOpen:0`, after the end span in the out list. Mutation:
   `endsLive` ignored.
6. "liveOpen counts waiting and running live jobs; a cancelled waiting one leaves, a cancelled running one stays
   until it settles": two live pictures (slot 1) -> next beat liveOpen 2; cancel the waiting -> 1; cancel the
   running -> still 1; settle -> 0. Mutation: count `running` only.
7. "a new generation zeroes the counters, the same generation keeps them": work to 3, watch gen 2 again -> beat
   work 3; watch gen 3 -> work 0. Mutation: zero always.
8. "a hung live decode: timer beats go on, liveWork flat, liveOpen 1" (decode never settles; advance 1000) ->
   > = 20 beats, all `why:'timer'`, all the same `liveWork`, all `liveOpen:1`. Mutation: timer beat bumps liveWork.
9. (with rerank) "an armed job reranked to live counts from then on": progress before -> liveWork 0, liveOpen 0;
   rerank; progress -> liveWork 1, liveOpen 1. Mutation: rerank leaves `role`.

Real worker, asset.worker.test.ts `describe('asset worker: B1 picture jobs')` (:2257, after :2441):
10. "a live picture's read and decode raise liveWork; liveOpen returns to 0": send a live picture, run it out ->
among beats: first `liveOpen` 1 seen, `liveWork` of the last > of the first, last `liveOpen` 0, and at least
one `why:'work'`. Assert "rose", never an exact count (B3). Mutations: AW:196 passes no key -> liveWork flat;
remove the AW:255 line -> add a sub-case with a decode that hangs after the read: liveWork must be >= 1.
11. "a general-pool slide (unranked) raises work, not liveWork". Mutation: `isLive` true for unknown keys.

LN, apps/output/src/lanes.test.ts: 12. "onProgress names the job": two lanes, keys a and b, one slice each and
one decode -> calls `['slice', n, 'a']`, `['slice', n, 'b']`, `['decode', n, 'a']`. Mutation: pass `''`.

Suite SU (:300-314, both fake and real): 13. beat on watch (fails on today's FK); 14. every beat has
`why`, and `work >= liveWork >= 0`, `work` and `liveWork` never fall within a gen; 15. 21's Q9 (hangKey).

Link (C1, with its watchdog tests): 16. "beats are never written to the trace": 200 beats in, trace length
unchanged and no record of kind 'beat'; plus `expectTypeOf` that the trace input excludes `AssetBeat`.
Mutation: trace every from-asset message. 17. guidance 6's pair on the counters: beats keep coming with
`liveWork` flat for 400 ms and `liveOpen` 1 -> HUNG; a beat with `liveWork` +1 at 390 ms (even `why:'timer'`)
-> not. Mutation: "any beat is progress" -> red; "only why=work is progress" -> red on the timer-carried rise.

## 4. Order and dependencies

1. Orchestrator: RC/OC/MSG freeze (guidance 21) incl. the B2 sentence; FK + SU cases 13-15 in the same commit
   (suite red on 'real' until step 3: land 1-3 as one PR or mark the real side `fails` for one commit).
2. Track B: LN key (2.2) + test 12. No behaviour change.
3. Track B: PD 2.3 + AW 2.4 + tests 1-8, 10, 11; fix :256/:262.
4. Track B, after `rerank` exists: test 9.
5. C1: watchdog reads `liveWork`/`liveOpen` (21 section 4), 2.5, tests 16-17. C1 must not start its HUNG rule
   before step 3 is in: with today's beats it can only be built on spans.
   Open for the owner/orchestrator: B2 (rate limit softens 21's "sent at once") and B4 (unranked live slides are
   outside liveWork) are readings, not owner text.
