# 45. Ticket: asset fake (FakeAssetSide) brought to the frozen contract

FK = apps/output/src/picture-fakes.test-util.ts at origin/claude/gallant-cray-w126y8 (550 lines; asset side FK:253-511).
SU = apps/output/src/picture-contract.suite.test-util.ts. PD = apps/output/src/picture-decode.ts.
RC = packages/renderer/src/picture-contract.ts. Builds on guidance 7 section B item 6 (the eight drifts) and
guidance 21 sections 1, 5, 6 (frozen types, Q1-Q12). This ticket is the exact FK edit and the fake's OWN tests
(a new file, so the fake is pinned before SU and C1 lean on it). It belongs in the freeze commit (guidance 21:
one commit, orchestrator, types + fakes + suite); it cannot compile before RC has `rerank`, `admit`, `StandInMeta`,
`StandInReport`, `AssetBeat.why/work/liveWork/liveOpen`, `JobSpan.job/role/kind 'standin'`, `JobIds`.
Today RC/OC have none of them (grep of OC for rerank|admit|standIn|sliceMs: no hit).

## 1. Edits to FK, by line

### 1.1 Types (FK:255-304)

FK:259-264 `AssetIn` becomes (rank REQUIRED on a fallback: guidance 7 item 6.6):
```ts
export type AssetIn =
  | { t: 'picture'; job: PictureJob }
  | { t: 'job'; job: FallbackJob; fallback: FallbackFields } // was role+rank loose
  | { t: 'standIn'; job: FallbackJob; meta: StandInMeta }
  | { t: 'rerank'; items: RerankItem[] }
  | { t: 'admit'; goAt: number | null; windowMs: number; go: number }
  | { t: 'cancel'; keys: string[] }
  | { t: 'watch'; gen: number; beatMs: number; sliceMs?: number }
  | { t: 'stall'; ms: number };
```
FK:267-271 `AssetOut` adds `| StandInReport`; 'done' gains `job: number`.
FK:285-293 options:
```ts
export type FakeAssetOptions = {
  clock?: ManualClock;
  /** PICTURE decodes at once (default 1, as PD:121-124). Fallback draws have their own single slot. */
  slots?: number;
  durationOf?: (key: string) => number;
  /** A key whose decode fails. A string keeps meaning cause 'invalid' (old tests compile unchanged). */
  failOf?: (
    key: string,
  ) => string | { error: string; cause: 'invalid' | 'missing' | 'unavailable' } | undefined;
  /** A key whose DECODED bitmap is larger than the cap though its declared size is not (PD:320-323). */
  oversizeOf?: (key: string) => boolean;
  /** A job that never settles: timer beats go on, no 'work' beat, no end span (the HUNG input). */
  hangKey?: string;
  /** Read time before the decode starts (span start != decodeStartAt, guidance 7 item 6.5). Default 0. */
  readMsOf?: (key: string) => number;
};
```
FK:295-304 `Entry`:
```ts
type Kind = 'picture' | 'fallback' | 'standin';
type Entry = {
  key: string;
  layer: number;
  cue: number;
  rank: JobRank;
  role: 'live' | 'armed';
  kind: Kind;
  gen: number;
  job: number;
  go: number;
  n: number; // arrival order, the queue's tiebreak and the `running` map key
  cancelled: boolean;
  startedAt: number;
  decodeAt: number;
  /** settled, waiting for the admit window to end before delivery */
  parked: boolean;
};
```

### 1.2 State (FK:318-330)

- FK:319 `running = new Map<string, Entry>()` -> `new Map<number, Entry>()` keyed by `e.n` (fixes guidance 7
  item 6.2: with a key map, cancel + resend of a key in flight overwrote the entry and the first settle deleted it).
- add `private sliceMs = 0; private work = 0; private liveWork = 0; private admit: {goAt:number; w:number} | null = null;`
  `private stopAdmit: (() => void) | null = null; private parked: Entry[] = [];`
- add `ignoreAdmit = false` and `sharedSlots = false` test switches beside `ignoreRank` (FK:330), each making a
  named SU case red (the fake proves the suite has teeth, as `ignoreRank` does today).

### 1.3 receive (FK:357-399)

'picture' (FK:359-367): also refuse `j.w <= 0 || j.h <= 0` (PD:131); reports carry `job: j.job`.
```ts
this.enqueue({
  key: j.key,
  layer: j.layer,
  cue: j.cue,
  rank: j.rank,
  role: j.role,
  kind: 'picture',
  gen: j.gen,
  job: j.job,
  go: j.go,
});
```
'job' (FK:368-376): `rank: m.fallback.rank, role: 'live', kind: 'fallback', gen: m.fallback.gen, job: m.fallback.job,
go: m.fallback.go, cue: m.job.cueIndex`. Delete the `?? RANK_OTHER` and `?? 0` defaults (FK:372, :374).
'standIn': `rank: m.meta.role === 'live' ? RANK_LIVE_STANDIN : 2, role: m.meta.role, kind: 'standin', key: m.meta.key, ...`.
'cancel' (FK:377-385): running lookup becomes `for (const r of this.running.values()) if (keys.has(r.key)) r.cancelled = true;`
and `this.parked` entries with a cancelled key are closed (`closed++`), span end `cancelled`, no report.
'rerank':
```ts
for (const it of m.items) {
  const e =
    this.queue.find((q) => q.key === it.key && q.job === it.job) ??
    [...this.running.values(), ...this.parked].find((q) => q.key === it.key && q.job === it.job);
  if (!e) continue; // unknown key or job: ignored, no answer (Q6)
  e.rank = it.rank;
  e.role = it.role;
  e.go = it.go;
}
this.releaseParked(); // a parked job that became live is delivered now (Q5)
this.pump();
```
'admit':
```ts
this.stopAdmit?.();
this.stopAdmit = null;
this.admit = m.goAt === null ? null : { goAt: m.goAt, w: m.windowMs };
if (this.admit) {
  const end = this.admit.goAt + this.admit.w;
  // ONE-SHOT: the worker's own timer ends the window; nothing else needs to settle (guidance 7 item 3).
  if (end > this.clock.now())
    this.stopAdmit = this.clock.after(end - this.clock.now(), () =>
      this.onThread(() => {
        this.releaseParked();
        this.pump();
      }),
    );
  // window start is also a timer event only for parking; starts are checked in pump() by `inWindow()`.
}
this.releaseParked();
this.pump();
```
with
```ts
private inWindow(): boolean {
  if (!this.admit || this.ignoreAdmit) return false;
  const t = this.clock.now();
  return t >= this.admit.goAt - this.admit.w && t < this.admit.goAt + this.admit.w;
}
```
(half-open at the end so the timer firing exactly at goAt + w finds the window closed; SU Q3 "starts at goAt + w".)
'watch' (FK:386-393): set `sliceMs = m.sliceMs ?? 0`, reset `work = liveWork = 0`, then BEAT AT ONCE before the
`every` (PD:167):
```ts
this.watching = { gen: m.gen };
this.stopBeat?.();
this.beat('timer');
this.stopBeat = this.clock.every(m.beatMs, () => {
  if (!this.blocked()) this.beat('timer');
});
```
```ts
private beat(why: 'timer' | 'work'): void {
  if (!this.watching) return;
  this.out.push({ t: 'beat', gen: this.watching.gen, at: this.clock.now(), why, work: this.work,
                  liveWork: this.liveWork, liveOpen: this.liveOpen() });
}
private liveOpen(): number {  // received and not ended, role live NOW (rerank moves it)
  return [...this.queue, ...this.running.values(), ...this.parked].filter((e) => e.role === 'live' && !e.cancelled).length;
}
private workDone(e: Entry): void { this.work++; if (e.role === 'live') this.liveWork++; this.beat('work'); }
```

### 1.4 enqueue: the same-key rule (FK:401-404)

```ts
private enqueue(e: Omit<Entry, 'n' | 'cancelled' | 'startedAt' | 'decodeAt' | 'parked'>): void {
  // A WAITING job re-sent under its key is replaced in place: one decode, one report, the new job number (PD:238).
  this.queue = this.queue.filter((q) => !(q.key === e.key && q.kind === e.kind));
  // One IN FLIGHT and not cancelled: the new send adopts it (relabel job/rank/role/go), no second decode.
  const live = [...this.running.values(), ...this.parked].find((r) => r.key === e.key && r.kind === e.kind && !r.cancelled);
  if (live) { Object.assign(live, { job: e.job, rank: e.rank, role: e.role, go: e.go, gen: e.gen }); this.releaseParked(); return; }
  // One in flight but CANCELLED: it settles silently (span end cancelled); this one queues and decodes afresh.
  this.queue.push({ ...e, n: this.n++, cancelled: false, startedAt: -1, decodeAt: -1, parked: false });
  this.pump();
}
```
CHECK against PD:238 before freezing: if PD decodes twice for "resent while in flight", the fake must match PD or
PD must change; guidance 21 Q7 says "in flight (one report, new job)", so the adopt branch is the contract.

### 1.5 pick / pump: slots by kind (FK:406-424)

```ts
private free(kind: Kind): boolean {
  if (this.sharedSlots) return this.running.size < this.slots;
  const n = [...this.running.values()].filter((r) => r.kind === kind).length;
  return n < (kind === 'picture' ? this.slots : 1);       // fallback: 1; standin: 1 (its own order)
}
private startable(e: Entry): boolean {
  if (!this.free(e.kind)) return false;
  if (this.ignoreRank) return true;
  if (e.role === 'armed' && this.inWindow()) return false;                 // admission: start gate
  // never start a non-live job of this kind while a live job of the SAME kind waits
  if (!isLiveRank(e.rank) && this.queue.some((q) => q.kind === e.kind && isLiveRank(q.rank))) return false;
  return true;
}
private pump(): void {
  if (this.blocked()) return;
  for (;;) {
    const order = this.ignoreRank ? [...this.queue]
      : [...this.queue].sort((a, b) => a.rank - b.rank || a.n - b.n);
    const e = order.find((x) => this.startable(x));
    if (!e) return;
    this.queue = this.queue.filter((q) => q !== e);
    this.start(e);
  }
}
```
`isLiveRank` must return true for RANK_LIVE_STANDIN (-1): check its body in OC/RC; if it tests `rank <= 1` fine,
if it tests `rank === 0 || rank === 1` change it in the freeze commit and pin it in bounds.test.ts.
Note the old FK:420 `return` stopped the whole pump on the first held job; with kinds that would let a held armed
picture block a live fallback. The loop above skips, it does not stop.

### 1.6 start / settle (FK:441-491)

```ts
private start(e: Entry): void {
  e.startedAt = this.clock.now();
  this.running.set(e.n, e);
  this.started.push(e.key);
  this.span(e, 'start');
  const read = e.kind === 'picture' ? this.readMsOf(e.key) : 0;
  e.decodeAt = e.startedAt + read;
  if (e.key === this.hangKey) return;                      // beats go on, never settles
  const dur = this.durationOf(e.key);
  // slice ends of a drawn job (fallback, stand-in): a 'work' beat each sliceMs, strictly inside the job
  if (this.sliceMs > 0 && e.kind !== 'picture')
    for (let t = this.sliceMs; t < dur; t += this.sliceMs)
      this.clock.after(read + t, () => this.onThread(() => { if (this.running.has(e.n)) this.workDone(e); }));
  if (read > 0) this.clock.after(read, () => this.onThread(() => { if (this.running.has(e.n)) this.workDone(e); }));
  this.clock.after(read + dur, () => this.onThread(() => this.settle(e)));
}
```
settle:
```ts
private settle(e: Entry): void {
  this.running.delete(e.n);
  this.workDone(e);                                         // a decode/draw settle is progress, cancelled or not
  const f = this.failOf(e.key);
  const fail = typeof f === 'string' ? { error: f, cause: 'invalid' as const } : f;
  if (!fail) this.created++;
  if (e.cancelled) { if (!fail) this.closed++; this.span(e, 'end', true); return this.pump(); }
  if (fail) { this.span(e, 'end'); this.report(e, { outcome: 'error', error: fail.error, cause: fail.cause,
              decodeStartAt: e.decodeAt, decodeEndAt: this.clock.now() }); return this.pump(); }
  if (e.kind === 'picture' && this.oversizeOf(e.key)) {     // refusal AFTER decode: bitmap closed, span, 'refused'
    this.closed++; this.span(e, 'end'); this.report(e, { outcome: 'refused' }); return this.pump();
  }
  if (e.role === 'armed' && this.inWindow()) { e.parked = true; this.parked.push(e); return this.pump(); } // delivery gate
  this.deliver(e); this.pump();
}
private releaseParked(): void {
  const go = this.parked.filter((e) => e.role === 'live' || !this.inWindow());
  this.parked = this.parked.filter((e) => !go.includes(e));
  for (const e of go) this.deliver(e);
}
private deliver(e: Entry): void {   // span end at the DELIVERY (decide: or at the settle; SU Q3 must say which)
  this.span(e, 'end');
  if (e.kind === 'picture') this.report(e, { outcome: 'delivered', decodeStartAt: e.decodeAt, decodeEndAt: e.settledAt, bytes: 1000 });
  else if (e.kind === 'standin') this.out.push({ t: 'standIn', layer: e.layer, key: e.key, cue: e.cue, gen: e.gen,
       job: e.job, outcome: 'delivered', drawStartAt: e.startedAt, drawEndAt: this.clock.now() });
  else this.out.push({ t: 'done', layer: e.layer, key: e.key, ms: this.clock.now() - e.startedAt, gen: e.gen, job: e.job });
}
```
(add `settledAt` to Entry, set in settle; `report(e, x)` pushes `{t:'picture', layer, key, gen, job, ...x}`.)
A stand-in that fails reports `StandInReport` 'error', never a PictureReport.
`span()` (FK:426-439): add `job: e.job`, `role: e.role`, `kind: e.kind`, pool `'picture'` for a picture else
`'general'`; lane for 'standin' = `standin ${e.layer}`.
`stall` (FK:394-397) unchanged; the blocked check already stops timer beats; 'work' beats go through `onThread`
so they arrive after the block, in order.
Gen rule: on a new `watch` with a different gen, drop queue and parked, mark running cancelled-and-mute (a
`mute` flag: no span, no report) so nothing of the older gen is emitted (Q11).

### 1.7 Builders (FK:515-550)

`pictureJob` defaults gain `job: 0, go: 0` and a module counter is WRONG (determinism): tests pass `job` explicitly
where they assert it. Add:
```ts
export function fallbackSend(
  key: string,
  pictureKey: string,
  o: { layer?: number; cue?: number; gen?: number; job?: number; go?: number } = {},
): Extract<AssetIn, { t: 'job' }>;
export function standInSend(
  fallbackKey: string,
  o: { layer?: number; cue?: number; role?: 'live' | 'armed'; gen?: number; job?: number; go?: number } = {},
): Extract<AssetIn, { t: 'standIn' }>;
```
`standInSend` uses `standInKey(fallbackKey)`. Existing call sites of `{t:'job', job, role, rank}` in SU and
picture-decode.test.ts change to `fallbackSend(...)` (mechanical; grep `t: 'job'` in both).

## 2. Tests: new file apps/output/src/picture-fakes.test.ts (the fake's own; vitest, ManualClock)

Each: setup -> assertion -> red-first mutation (a switch or a one-line revert in FK).
Common: `const a = new FakeAssetSide({ durationOf: (k) => D[k] ?? 20 }); a.send({t:'watch', gen:1, beatMs:40, sliceMs:10});`

F1 "a live fallback draws beside a decode in flight". send picture p (dur 100, R2); advance 10; send fallbackSend f
(dur 20). advance 20 -> take() has 'done' f at t=30; p not yet reported. Red: `sharedSlots = true` -> done at 120.
F2 "two pictures never decode at once with slots 1; a second fallback waits for the first". started order and
span starts: p2 start >= p1 end. Red: `free()` returning true.
F3 "resent while waiting: one decode, one report, the new job". slots 1; p0 running; send x job 5, send x job 6;
advance to end -> exactly one span start for x, report.job === 6, bitmaps().created counts x once.
Red: delete the queue filter line in enqueue -> two reports.
F4 "resent while in flight: adopted". x job 5 running; send x job 6 role live -> one report, job 6, end span role
'live'; created 1. Red: remove the adopt branch -> two decodes.
F5 "cancelled in flight then resent: old settles silently, new reports; a later cancel still reaches the new one".
slots 2; send x(5); cancel [x]; send x(6); cancel [x] -> zero reports, two end spans both `cancelled`,
created === closed === 2. Red: `running` keyed by key (FK:319 as today) -> the second cancel misses, one
'delivered' after cancel. THIS is the regression test for guidance 7 item 6.2.
F6 "error causes". failOf: m -> {error:'not cached', cause:'missing'}, u -> {..., 'unavailable'}, s -> 'bad'
(string). Reports carry cause missing / unavailable / invalid, each with decodeStartAt <= decodeEndAt, and
bitmaps().created === 0. Red: hard-code `cause: 'invalid'` (FK:466 today).
F7 "refused undecoded: w 0, h 0, w 1921". no span, no created. Red: drop the `<= 0` test.
F8 "refused after decode". oversizeOf o. -> span start + end, report 'refused', created 1, closed 1, no
'delivered'. Red: skip the `closed++` -> created != closed (the leak the real PD:320-323 guards).
F9 "beat on watch". a fresh fake: send watch at t=0 -> take() is exactly one beat {why:'timer', at:0, work:0,
liveOpen:0}. Red: remove `this.beat('timer')` before `every` (today's FK:389: first beat at +40).
F10 "a work beat per slice and per settle". live fallback dur 35, sliceMs 10 -> 'work' beats at 10, 20, 30 and 35;
`work` 1..4, `liveWork` 1..4; liveOpen 1 until 35 then 0; timer beats at 40, 80 unaffected and carry work 4.
Armed picture dur 35: one 'work' beat (settle), liveWork stays 0. Red: `workDone` not incrementing liveWork /
slice loop bound `<=` (a double beat at the settle).
F11 "hangKey". live fallback = hangKey; advance 1000 -> >= 25 timer beats, all liveWork 0, liveOpen 1, no end span,
no report. Red: let the hang settle.
F12 "stall: no beat in the block, the settle and its work beat come after". stall 200 at t=5 with a job due at 20
-> no output with 5 < at < 205; end span at >= 205. (Exists in SU; keep here for the new beat fields.)
F13 "stand-in has its own order". fallback f mid-draw (dur 100), picture p in flight; send standInSend live at
t=10, dur 5 -> StandInReport 'delivered' at 15, span kind 'standin' role 'live', before 'done' f.
Red: `free('standin')` sharing the fallback slot -> at 105.
F14 "armed stand-in runs before its cue's picture and is admission-held". slots 1, both waiting behind p0:
stand-in (R2, n earlier) starts first; inside a window neither starts. Red: stand-in rank 3.
F15 "stand-in failure reports StandInReport error, cancelled stand-in never reports".
F16 "rerank waiting". slots 1; p0 running; send a (R2, job 1), b (R2, job 2); rerank b -> rank 1 role live;
-> started order p0, b, a; b's report.job === 2. Red: rerank a no-op.
F17 "rerank in flight relabels". b running as armed; rerank live -> one start span, end span role 'live', one
report; liveOpen goes 0 -> 1 -> 0. Unknown key / right key wrong job -> nothing changes, take() empty of reports.
F18 "admit holds an armed start and the one-shot timer releases it". t=0: admit {goAt: 300, windowMs: 200};
advance 150 (t=150, inside [100,500)); send armed picture a (dur 20). advance 349 -> not started
(`waiting()` has a, no span). advance 1 (t=500) -> span start at exactly 500 with NO other send; delivered 520.
Red: `ignoreAdmit = true` (starts at 150); and delete the `clock.after(end...)` line -> never starts (the
guidance 7 item 3 scenario: nothing else settles).
F19 "admit holds a delivery". a starts at t=50 (dur 100, settles 150, inside); -> no report until 500, then
'delivered' with decodeEndAt 150; bitmaps created 1 closed 0. cancel [a] while parked -> closed 1, end span
cancelled, never reported. Red: drop the delivery gate in settle.
F20 "live jobs ignore the window; rerank to live releases a parked job at once; admit null releases at once; a
newer admit replaces the older timer (the old one must not fire a release into the new window)".
Last clause: admit(300,200) then at t=150 admit(1000,200) with a waiting since 120 -> a starts at 150 (now
outside [800,1200)), and nothing odd at 500. Then admit(1000) again: a job sent at 900 starts at 1200 once.
Red: not calling `stopAdmit` -> harmless double pump here, so ALSO assert `started` has each key once.
F21 "nothing of an older gen after a new watch". job in flight under gen 1; watch gen 2; advance -> no span or
report with gen 1; beats gen 2 with work 0.
F22 "without watch: no beats, no spans; reports still come" (main's stub behaviour, Q12).

## 3. Suite (SU) wiring

SU gets guidance 21's Q1-Q12; F1, F3-F5, F6, F8, F9, F10, F18, F19 here are the same scenarios, so write them
ONCE as SU cases taking an `AssetSide` factory + caps and call them from picture-fakes.test.ts (fake, all caps
true) and picture-decode.test.ts (PD adapter, caps false until built). Only F2, F11, F12, F20-last, F22 and the
red-switch tests are fake-only. `AssetSide` (FK:274-283) needs no new method; hang/oversize/readMs are factory
options, so add them to the SU factory options type: `{slots, durationOf, failOf, oversizeOf, hangKey}`.
A test "the switches bite": with `sharedSlots`, `ignoreAdmit`, `ignoreRank` set, run the matching SU case inside
`expect(() => ...).toThrow()` (as the existing `ignoreRank`/`unprotected` self-tests do).

## 4. Order and dependencies

1. RC/MSG types of guidance 21 section 1 (blocks everything; same commit).
2. FK 1.1-1.2, 1.7 (types, map by n, builders) + fix SU/picture-decode.test.ts call sites -> suite green unchanged.
3. FK 1.4 same-key + F3-F5. 4. FK 1.5 slots by kind + F1, F2 (expect SU:235-249 timing asserts to need no change:
   they check order). 5. FK 1.6 causes/refusal + F6-F8. 6. beats + F9-F12. 7. stand-in + F13-F15.
   8. rerank + F16-F17. 9. admit + F18-F20. 10. gen + F21-F22. Each step red first with the named mutation.
   Open points to settle in the freeze, not in C1: (a) span end of a parked job: at settle or at delivery (1.6 picks
   delivery; the causal check reads spans, so say it in RC); (b) PD:238 behaviour for "resent in flight"; (c)
   `isLiveRank(-1)`; (d) whether a live stand-in waits for the fallback's next slice boundary (guidance 21 Q1) or
   runs at once: the fake above runs it at once in its own slot; to model the boundary, delay its start to the next
   multiple of sliceMs of the running fallback and push that fallback's settle by the stand-in's duration.

## 5. Checked against the branch after writing (settles open points b, c; adds one PD finding)

- (c) RC:65-67 `isLiveRank(rank: PictureRank) { return rank <= RANK_LIVE_PICTURE; }`: true for -1 already; only
  the PARAMETER TYPE must widen to `JobRank` in the freeze commit. No body change.
- (b) PD:236-241 `enqueue` replaces only a WAITING job (`this.waiting.filter((w) => w.key !== e.key)`, by key,
  any kind) and never looks at `running`: a key re-sent while in flight is decoded and reported TWICE in the real
  side today. So fake 1.4's adopt branch is ahead of PD: SU case Q7 "in flight" is red on PD until Track B adds the
  adopt (put it under the `rerank` cap, since rerank needs the same lookup of a running entry by key + job).
  Match PD's filter exactly in the fake: by key only, drop the `q.kind === e.kind` term in 1.4 (a stand-in can
  never collide: its key has the 'si:' prefix).
- PD:251-264 `pump` takes the single most urgent waiting job and RETURNS when its kind's slot is busy ("while it
  waits for its slot nothing else starts"). Scenario: fallback f1 drawing, fallback f2 (R0) waiting, live picture
  p (R1) waiting, picture slot FREE -> real PD starts nothing; p's decode waits for f1's draw to end. Fake 1.5
  (the skipping loop) starts p at once. Two choices, pick one in the freeze and pin it with an SU case
  "a live picture starts beside a waiting live fallback when its slot is free":
  (i) PD changes to per-kind most-urgent (the fake's 1.5 as written; better for the first draw at +150), or
  (ii) the fake copies PD: in 1.5 replace `order.find(startable)` by `const e = order[0]; if (!e || !startable(e)) return;`.
  Recommended (i), with the one guard PD's comment wants kept: a non-live job never starts while ANY live job
  waits (so in `startable` use `this.queue.some((q) => isLiveRank(q.rank))` without the same-kind term; a live
  job of another kind may still start). Fake test F2b: f1 drawing, f2 R0 waiting, p R1 sent -> p span start at the
  send time; an R2 picture q sent instead of p -> q does NOT start until f2 has started. Red for the first half:
  choice (ii) code; red for the second: the same-kind term.
- SU call sites to move to `fallbackSend`: SU:243, :289, :351; picture-decode.test.ts:181, :195, :196. SU:201 is
  the `slots` factory option (pictures only in both adapters after this ticket; say so in its comment).
- PD:225-226 span lane for a fallback is `layer ${layer}` and pool 'general': the fake's span() keeps exactly
  these strings (causalcheck reads pool/lane), adding only job/role and kind 'standin'.
