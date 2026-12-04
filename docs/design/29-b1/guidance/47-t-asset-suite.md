# 47 - Asset-side contract suite: Q1-Q12 as test code (builds on guidance 7 sec. C, 21 sec. 1/5)

Target: `apps/output/src/picture-contract.suite.test-util.ts` at origin/claude/gallant-cray-w126y8 (372 lines).
`assetSideContract` is lines 197-372; existing cases end at 303; the property test is 305-369. All line numbers
below are that file unless said otherwise. Assumes guidance 21's frozen shapes (JobIds `{gen, job, go}`,
`standIn`, `rerank`, `admit`, `watch.sliceMs`, `AssetBeat.why/work/liveWork/liveOpen`, `StandInReport`,
`JobSpan.job/role`, `RANK_LIVE_STANDIN`). If a name differs when T0 lands, rename; the scenarios stand.

## 0. Order and dependencies

1. T0 commit "contract: stand-in, rerank, admit, beats" changes `picture-contract.ts` (guidance 21 sec. 1) AND
   in the SAME commit: fakes (0.1), suite helpers (0.2), Q1-Q12 (sec. 1), property extensions (sec. 2). Suite and
   fake never land apart (guidance 7 item 190).
2. Red-first is done on the FAKE: for each Q apply the listed one-line mutation to `FakeAssetSide`, see only that
   Q (and the named property) fail, revert. Record the 12 mutations in the commit body ("Q3: red with ...").
3. Track B then runs `assetSideContract('real', ...)` unchanged from `picture-asset.contract.test.ts`; the real
   worker needs the test seams of 0.1 (`hangKey`, `blockOf`) as injected decode/draw stubs, not production flags.
4. C1's watchdog tests W1-W6 (guidance 21) consume Q8/Q9/Q10 outputs; land Q8-Q10 before C1 starts W*.

### 0.1 Fake changes (`picture-fakes.test-util.ts`)

- `AssetIn` (259-264): add `| { t: 'standIn'; job: FallbackJob; meta: StandInMeta }`,
  `| { t: 'rerank'; items: RerankItem[] }`, `| { t: 'admit'; goAt: number | null; windowMs: number; go: number }`;
  `watch` gains `sliceMs: number`; `job` variant gains `fallback?: FallbackFields`.
- `AssetOut` (267-271): add `StandInReport`; `beat` becomes `AssetBeat`.
- `FakeAssetOptions` (285-293) and the suite's `make` option type (199-203) gain:

  ```ts
  /** A key whose job never settles (decode promise never resolves) but lets the timer run: the HUNG input. */
  hangKey?: string;
  /** A key whose job blocks the thread this long when it starts (no beat, no settle): the SILENT input. */
  blockOf?: (key: string) => number;
  ```
- `Entry` (295-304): add `job: number; go: number; role: 'live'|'armed'; kind: ...|'standin'; held: boolean`
  (decoded but delivery admission-held), `left: number` (ms of draw left, for slicing).
- Slice model: a `slide`/`standin` job of duration D runs in slices of `min(left, sliceMs)`; at each slice end:
  emit a 'work' beat, then if a LIVE stand-in waits, run it whole before the next slice. Picture decode is one
  unit (not sliced), 'work' beat at its settle.
- `pictureJob` (516): defaults add `job: 0, go: 0`; `fallbackJob` (533): `o` gains `job?`, `go?`.

### 0.2 Suite helpers (insert after line 195, next to `reports`/`spans`)

```ts
const beatsOf = (o: AssetOut[]) => o.filter((m): m is AssetBeat => m.t === 'beat');
const standIns = (o: AssetOut[]) => o.filter((m): m is StandInReport => m.t === 'standIn');
const startsOf = (o: AssetOut[]) =>
  spans(o)
    .filter((s) => s.phase === 'start')
    .map((s) => s.key);
const endsOf = (o: AssetOut[]) => spans(o).filter((s) => s.phase === 'end');
const watch = (a: AssetSide, gen = 0, beatMs = 1000, sliceMs = SLICE_CAP_MS) =>
  a.send({ t: 'watch', gen, beatMs, sliceMs });
const standIn = (
  a: AssetSide,
  fbKey: string,
  o: { role?: 'live' | 'armed'; cue?: number; gen?: number; job?: number; go?: number } = {},
) =>
  a.send({
    t: 'standIn',
    job: fallbackJob(fbKey, `p-${fbKey}`, { cue: o.cue, gen: o.gen }),
    meta: {
      layer: 1,
      key: standInKey(fbKey),
      cue: o.cue ?? 0,
      role: o.role ?? 'live',
      gen: o.gen ?? 0,
      job: o.job ?? 0,
      go: o.go ?? 0,
    },
  });
const fb = (a: AssetSide, key: string, pic: string, ids: { gen?: number; job?: number; go?: number } = {}) =>
  a.send({
    t: 'job',
    job: fallbackJob(key, pic, ids),
    role: 'live',
    rank: RANK_LIVE_FALLBACK,
    fallback: {
      fallbackFor: pic,
      rank: RANK_LIVE_FALLBACK,
      gen: ids.gen ?? 0,
      job: ids.job ?? 0,
      go: ids.go ?? 0,
    },
  });
```
Imports to add at 5-17: `type AssetBeat, type StandInReport, SLICE_CAP_MS, RANK_LIVE_STANDIN, standInKey,
type JobRank`. Existing cases: every `{ t: 'watch', gen, beatMs }` (lines 207, 224, 235, 251, 263, 287, 300, 330)
gains `sliceMs: SLICE_CAP_MS` (or use `watch(a, ...)`). Existing "beats every beatMs" (298): the count assertion
stays `>= 9` but filter `why === 'timer'`.

## 1. Q1-Q12 (insert between line 303 and the property test at 305)

```ts
it('Q1 a live stand-in overtakes a fallback mid-draw at the next slice boundary', () => {
  const a = make({ durationOf: (k) => (k === 'F' ? 200 : 20) }); // F: 4 slices of 50; stand-in 20 (< one slice)
  watch(a, 1, 1000, 50);
  fb(a, 'F', 'P', { gen: 1, job: 1, go: 1 });
  a.advance(60); // inside F's 2nd slice
  standIn(a, 'F', { role: 'live', gen: 1, job: 2, go: 1 });
  a.advance(400);
  const out = a.take();
  const si = standIns(out)[0]!;
  const done = out.find((m) => m.t === 'done' && m.key === 'F');
  expect(si).toMatchObject({ key: standInKey('F'), gen: 1, job: 2, outcome: 'delivered' });
  expect(out.indexOf(si)).toBeLessThan(out.indexOf(done!));
  expect(si.drawStartAt).toBe(100); // the slice boundary, not 60, not 200
  expect(si.drawEndAt! - si.drawStartAt!).toBeLessThanOrEqual(SLICE_CAP_MS);
  const sp = spans(out).filter((s) => s.key === standInKey('F'));
  expect(sp.map((s) => [s.phase, s.kind, s.role, s.pool, s.job])).toEqual([
    ['start', 'standin', 'live', 'general', 2],
    ['end', 'standin', 'live', 'general', 2],
  ]);
  expect(
    spans(out)
      .filter((s) => s.key === 'F')
      .map((s) => s.phase),
  ).toEqual(['start', 'end']); // F not restarted
});
```
Red: fake queues a live stand-in at R0 FIFO instead of RANK_LIVE_STANDIN -> `drawStartAt` 200, order flips.
Second red: fake preempts mid-slice -> `drawStartAt` 60.

```ts
it('Q2 an armed stand-in runs before its cue picture; inside an admit window neither starts', () => {
  const a = make({ durationOf: () => 20 });
  watch(a);
  a.send({ t: 'admit', goAt: 100, windowMs: 40, go: 0 }); // window [60, 140]
  a.advance(70);
  a.send({ t: 'picture', job: pictureJob('P', { cue: 3, job: 1 }) }); // sent FIRST
  standIn(a, 'F', { role: 'armed', cue: 3, job: 2 }); // sent second, still runs first
  a.advance(69); // now 139
  expect(spans(a.take())).toEqual([]);
  a.advance(200);
  const out = a.take();
  expect(startsOf(out)).toEqual([standInKey('F'), 'P']);
  expect(spans(out)[0]!.at).toBe(140);
});
```
Red: armed stand-in enqueued behind same-cue picture (plain FIFO in R2) -> starts `['P', 'si:F']`.

```ts
it('Q3 admission: an armed job neither starts nor is delivered inside the window; live work is untouched', () => {
  const a = make({ durationOf: () => 30, slots: 1 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('early', { job: 1 }) }); // starts at 0, settles at 30
  a.send({ t: 'admit', goAt: 50, windowMs: 30, go: 0 }); // window [20, 80]
  a.send({ t: 'picture', job: pictureJob('late', { job: 2 }) });
  a.advance(79);
  let out = a.take();
  expect(reports(out)).toEqual([]); // 'early' settled at 30 but is held
  expect(startsOf(out)).toEqual(['early']);
  a.advance(1); // now 80: NO message sent, own timer
  out = a.take();
  expect(reports(out).map((r) => r.key)).toEqual(['early']);
  expect(startsOf(out)).toEqual(['late']);
  expect(spans(out).find((s) => s.key === 'late')!.at).toBe(80);
});
it('Q3b a live job starts inside the window; admit null releases at once; a cancelled held job stays silent', () => {
  const a = make({ durationOf: () => 10 });
  watch(a);
  a.send({ t: 'admit', goAt: 100, windowMs: 100, go: 0 }); // [0, 200]
  a.send({ t: 'picture', job: pictureJob('armedA', { job: 1 }) });
  a.send({ t: 'picture', job: pictureJob('armedB', { job: 2 }) });
  a.send({ t: 'picture', job: pictureJob('live', { job: 3, role: 'live', rank: RANK_LIVE_PICTURE, go: 1 }) });
  a.advance(20);
  let out = a.take();
  expect(startsOf(out)).toEqual(['live']);
  expect(reports(out).map((r) => r.key)).toEqual(['live']);
  a.send({ t: 'cancel', keys: ['armedB'] });
  a.send({ t: 'admit', goAt: null, windowMs: 0, go: 0 });
  a.advance(0);
  expect(startsOf(a.take())).toEqual(['armedA']); // at once, same tick
  a.advance(500);
  out = a.take();
  expect(reports(out).map((r) => r.key)).toEqual(['armedA']);
  expect(spans(out).map((s) => s.key)).not.toContain('armedB');
});
```
Red (Q3): fake's window-end timer removed (resumes only on the next message) -> `late` never starts at 80.
Red (Q3 delivery): hold applied to start only -> `early` report at 30. Red (Q3b): admission tested on rank
(>= R2) instead of role... equivalent here; use "admission holds every job" -> `live` does not start.
NOTE for Track B: `a.advance(0)` must flush microtasks; if the real harness cannot, use `advance(1)`.

```ts
it('Q4 rerank of a waiting job moves it ahead of an older job of the old rank; the job number is kept', () => {
  const a = make({ durationOf: () => 50 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
  a.send({ t: 'picture', job: pictureJob('old', { job: 2 }) });
  a.send({ t: 'picture', job: pictureJob('promo', { job: 3 }) });
  a.send({ t: 'rerank', items: [{ key: 'promo', job: 3, rank: RANK_LIVE_PICTURE, role: 'live', go: 7 }] });
  a.advance(500);
  const out = a.take();
  expect(startsOf(out)).toEqual(['busy', 'promo', 'old']);
  expect(reports(out).find((r) => r.key === 'promo')).toMatchObject({ job: 3, outcome: 'delivered' });
  expect(
    spans(out)
      .filter((s) => s.key === 'promo')
      .map((s) => [s.role, s.job]),
  ).toEqual([
    ['live', 3],
    ['live', 3],
  ]);
});
```
Red: rerank relabels role but leaves the entry in its old queue -> `['busy','old','promo']`.

```ts
it('Q5 rerank of a decode in flight relabels it: one decode, one report, delivered inside an admit window', () => {
  const a = make({ durationOf: () => 60 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('P', { job: 4 }) }); // armed, starts at 0
  a.advance(10);
  a.send({ t: 'admit', goAt: 50, windowMs: 100, go: 9 }); // [-50, 150] covers the settle at 60
  a.send({ t: 'rerank', items: [{ key: 'P', job: 4, rank: RANK_LIVE_PICTURE, role: 'live', go: 9 }] });
  a.advance(55); // now 65 < 150
  const out = a.take();
  expect(reports(out)).toHaveLength(1);
  expect(reports(out)[0]).toMatchObject({ key: 'P', job: 4, outcome: 'delivered' });
  expect(spans(out).map((s) => [s.phase, s.role])).toEqual([
    ['start', 'armed'],
    ['end', 'live'],
  ]);
  expect(a.bitmaps().created).toBe(1);
  a.advance(500);
  expect(reports(a.take())).toEqual([]);
});
```
Red: rerank in flight = cancel + requeue -> `created` 2 and two start spans. Second red: role not relabelled on
the running entry -> report absent at 65 (held to 150).

```ts
it('Q6 rerank of an unknown key, or a known key with another job number, does nothing', () => {
  const a = make({ durationOf: () => 50 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
  a.send({ t: 'picture', job: pictureJob('x', { job: 2 }) });
  a.send({ t: 'picture', job: pictureJob('y', { job: 3 }) });
  a.take();
  a.send({
    t: 'rerank',
    items: [
      { key: 'ghost', job: 9, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 },
      { key: 'y', job: 99, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }, // stale job number
    ],
  });
  expect(a.take().filter((m) => m.t !== 'beat')).toEqual([]);
  a.advance(500);
  const out = a.take();
  expect(startsOf(out)).toEqual(['x', 'y']);
  expect(reports(out).map((r) => r.key)).toEqual(['busy', 'x', 'y']);
  expect(spans(out).every((s) => s.role === 'armed')).toBe(true);
});
```
Red: rerank matches by key only -> `['y','x']`.

```ts
it('Q7a a key resent while waiting replaces the waiting job: one start, one report, the new job number', () => {
  const a = make({ durationOf: () => 50 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('busy', { job: 1 }) });
  a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
  a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
  a.advance(500);
  const out = a.take();
  expect(startsOf(out).filter((k) => k === 'K')).toHaveLength(1);
  expect(
    reports(out)
      .filter((r) => r.key === 'K')
      .map((r) => r.job),
  ).toEqual([3]);
});
it('Q7b a key resent while in flight adopts the decode: one decode, one report, the new job number', () => {
  const a = make({ durationOf: () => 50 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
  a.advance(10);
  a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
  a.advance(500);
  const out = a.take();
  expect(reports(out).map((r) => [r.key, r.job])).toEqual([['K', 3]]);
  expect(a.bitmaps().created).toBe(1);
  expect(endsOf(out).map((s) => s.job)).toEqual([3]);
});
it('Q7c a key resent after its in-flight decode was cancelled runs again: old span cancelled, new one reports', () => {
  const a = make({ durationOf: () => 50, slots: 2 });
  watch(a);
  a.send({ t: 'picture', job: pictureJob('K', { job: 2 }) });
  a.advance(10);
  a.send({ t: 'cancel', keys: ['K'] });
  a.send({ t: 'picture', job: pictureJob('K', { job: 3 }) });
  a.advance(500);
  const out = a.take();
  expect(endsOf(out).map((s) => [s.job, s.cancelled ?? false])).toEqual([
    [2, true],
    [3, false],
  ]);
  expect(reports(out).map((r) => r.job)).toEqual([3]);
  expect(a.bitmaps()).toEqual({ created: 2, closed: 1 });
});
```
Red 7a: resend appends -> two starts. Red 7b: resend-in-flight ignored -> report job 2. Red 7c: cancel marks
by key and the resend inherits `cancelled` -> no report. (7b's "end span carries the new job" is a pick; if T0
picks "end span keeps 2", change that one line and say so in DOC.)

```ts
it('Q8 beats: one on watch; a work beat per slice end and per decode settle; liveWork only for live jobs', () => {
  const a = make({ durationOf: (k) => (k === 'F' ? 120 : 30) });
  watch(a, 2, 10_000, 50);
  let b = beatsOf(a.take());
  expect(b).toMatchObject([{ gen: 2, why: 'timer', work: 0, liveWork: 0, liveOpen: 0 }]);
  a.send({ t: 'picture', job: pictureJob('armed', { gen: 2, job: 1 }) }); // 30 ms, one settle
  a.advance(40);
  b = beatsOf(a.take());
  expect(b.map((x) => [x.why, x.work, x.liveWork, x.liveOpen])).toEqual([['work', 1, 0, 0]]);
  fb(a, 'F', 'P', { gen: 2, job: 2, go: 1 }); // 120 ms = slices 50, 50, 20
  expect(beatsOf(a.take())).toEqual([]); // receipt alone is not work
  a.advance(60);
  b = beatsOf(a.take());
  expect(b.map((x) => [x.why, x.work, x.liveWork, x.liveOpen])).toEqual([['work', 2, 1, 1]]);
  a.advance(200);
  b = beatsOf(a.take());
  expect(b.map((x) => [x.work, x.liveWork])).toEqual([
    [3, 2],
    [4, 3],
  ]);
  expect(b.at(-1)!.liveOpen).toBe(0);
  for (const x of b) expect(x.at).toBeLessThanOrEqual(a.now());
});
```
Red: `liveWork++` for every job -> first work beat `[1,1,0]`. Red 2: `liveOpen` decremented at report instead
of span end / never -> last `liveOpen` 1. (Pick stated here: the final beat of a job is sent AFTER its end is
counted, so it shows liveOpen 0. C1's HUNG rule needs exactly that.)

```ts
it('Q9 a hung live job: timer beats go on, liveWork stays flat, liveOpen stays 1', () => {
  const a = make({ hangKey: 'H', durationOf: () => 30 });
  watch(a, 0, 40, 50);
  a.send({ t: 'picture', job: pictureJob('H', { role: 'live', rank: RANK_LIVE_PICTURE, job: 1, go: 1 }) });
  a.advance(1000);
  const out = a.take();
  const b = beatsOf(out);
  expect(b.filter((x) => x.why === 'timer').length).toBeGreaterThanOrEqual(24);
  expect(b.filter((x) => x.why === 'work')).toEqual([]);
  expect(new Set(b.slice(1).map((x) => `${x.liveWork}/${x.liveOpen}`))).toEqual(new Set(['0/1']));
  expect(reports(out)).toEqual([]);
  expect(spans(out).map((s) => s.phase)).toEqual(['start']);
});
```
Red: fake emits a 'work' beat on each timer tick while a job is open -> `work` list non-empty (this is the
mutation that would blind the HUNG rule).

```ts
it('Q10 a job that blocks the thread: no beat of any kind during the block, its span ends after it', () => {
  const a = make({ blockOf: (k) => (k === 'B' ? 300 : 0), durationOf: () => 10 });
  watch(a, 0, 40, 50);
  a.advance(100);
  a.take();
  const t0 = a.now();
  fb(a, 'B', 'P', { job: 1, go: 1 });
  a.advance(299);
  expect(beatsOf(a.take())).toEqual([]);
  a.advance(100);
  const out = a.take();
  expect(beatsOf(out).length).toBeGreaterThan(0);
  expect(beatsOf(out).every((x) => x.at >= t0 + 300)).toBe(true);
  expect(endsOf(out).find((s) => s.key === 'B')!.at).toBeGreaterThanOrEqual(t0 + 300);
  expect(beatsOf(out).filter((x) => x.why === 'timer' && x.at < t0 + 340).length).toBeLessThanOrEqual(1); // no backlog burst
});
```
Red: beats driven by an independent clock in the fake (not gated on `blockedUntil`) -> beats inside the block.

```ts
it('Q11 every span and report carries job and gen; after a new watch nothing of the older gen is sent', () => {
  const a = make({ durationOf: () => 40, slots: 1 });
  watch(a, 1);
  a.send({ t: 'picture', job: pictureJob('old1', { gen: 1, job: 1 }) }); // in flight at the re-watch
  a.send({ t: 'picture', job: pictureJob('old2', { gen: 1, job: 2 }) }); // waiting at the re-watch
  a.advance(10);
  a.take();
  watch(a, 2);
  a.send({ t: 'picture', job: pictureJob('new', { gen: 2, job: 3 }) });
  fb(a, 'F', 'new', { gen: 2, job: 4, go: 1 });
  standIn(a, 'F', { gen: 2, job: 5, go: 1 });
  a.advance(1000);
  const out = a.take();
  const tagged = out.filter((m) => m.t !== 'done') as { gen: number; job?: number; t: string }[];
  expect(tagged.every((m) => m.gen === 2)).toBe(true);
  for (const m of [...spans(out), ...reports(out), ...standIns(out)]) expect([3, 4, 5]).toContain(m.job);
  expect(out.find((m) => m.t === 'done')).toMatchObject({ key: 'F', gen: 2 });
  expect(a.bitmaps().created - a.bitmaps().closed).toBe(1); // old1's bitmap closed, only 'new' open
});
```
Red: re-watch keeps the queue -> a `gen: 1` report for old2. Red 2: old1's settle closes nothing -> open 2.
(Pick: old-gen in-flight work settles silently and closes its bitmap; old-gen waiting work is dropped. No
`cancelled` end span of gen 1 either - "nothing of an older gen".)

```ts
it('Q12 without watch: no beat and no span; standIn, admit and rerank are ignored', () => {
  const a = make({ durationOf: () => 20 });
  a.send({ t: 'admit', goAt: 10, windowMs: 1000, go: 0 });
  a.send({ t: 'picture', job: pictureJob('P', { job: 1 }) });
  standIn(a, 'F', { job: 2 });
  a.send({ t: 'rerank', items: [{ key: 'P', job: 1, rank: RANK_LIVE_PICTURE, role: 'live', go: 1 }] });
  a.advance(200);
  const out = a.take();
  expect(out).toEqual([expect.objectContaining({ t: 'picture', key: 'P', outcome: 'delivered' })]);
});
```
Red: admit honoured before watch -> no report by 200. Red 2: standIn drawn before watch -> a 'standIn' report.
This pins "ignored, as main's stub" (guidance 21 Q12 pick); the existing 'a failed decode reports an error'
(line 279, no watch) already depends on unwatched pictures being decoded - keep it.

## 2. Property test extensions (lines 305-369)

Keep the existing property; widen it, and add one new property. Changes:

- Op type (307-310) adds:

  ```ts
  | { op: 'standIn'; role: 'live' | 'armed' }
  | { op: 'rerank'; pick: number; rank: 0 | 1 }
  | { op: 'resend'; pick: number }
  | { op: 'admit'; inMs: number; w: number }   // goAt = now + inMs
  | { op: 'admitOff' }
  ```

  arbitraries: `standIn` role constantFrom; `rerank` pick nat(50); `admit` inMs 0..80, w 1..60.
- Model state (331-334) adds `role: Map<string,'live'|'armed'>`, `jobOf: Map<string, number>`,
  `win: {from: number; to: number} | null`, `started: Set<string>`, `open` (started, not ended), and an
  effective rank `eff(k)` = -1 for a live stand-in, else rank (after rerank). Push sets role 'live' for ranks
  0/1, 'armed' for 2/3; every send carries a fresh `job: ++j`.
- `check` (336-344) becomes, per span in order:

  ```ts
  if (s.phase === 'start') {
    expect(cancelled.has(s.key)).toBe(false);
    expect(started.has(`${s.key}#${s.job}`)).toBe(false);                 // P2 no job starts twice
    started.add(`${s.key}#${s.job}`);
    expect(s.job).toBe(jobOf.get(s.key));                                  // P3 the newest job of the key
    for (const w of waiting) if (w !== s.key && !heldByWindow(w, s.at))
      expect(eff(w)).toBeGreaterThanOrEqual(eff(s.key));                   // P1 rank order, admission-aware
    if (role.get(s.key) === 'armed' && win) expect(s.at < win.from || s.at >= win.to).toBe(true); // P4
    waiting.delete(s.key);
  }
  ```

  `heldByWindow(w, at)` = `role.get(w) === 'armed' && win && at >= win.from && at < win.to`. The window model
  must be updated BEFORE check on an admit op and P4 evaluated against the window in force at `s.at` (keep a
  list of `{from,to,setAt,clearedAt}`; a start is illegal only if some window was in force at `s.at`).
  Boundary pick: start AT `goAt + w` is legal (Q2 expects 140), AT `goAt - w` is not.
- Reports: for each `picture`/`standIn` report: P5 exactly one per `key#job`, never for a cancelled key, and for
  an armed (not reranked) job not inside a window in force at... the report has no `at`; so assert via order
  instead: call `check()` after every op and assert that a report of an armed job seen in a `take()` taken at
  `now` has `now` outside the window (ops advance at most 60 ms, so add `wait` granularity: make the property
  advance in 1 ms steps inside a window: `for (i<ms) { a.advance(1); check(); }`). numRuns stays 200; maxLength 40.
- End (366-367): after `a.send({t:'admit', goAt:null,...}); a.advance(5000); check();` add
  P6 liveness: `expect([...waiting]).toEqual([])` (everything not cancelled started - the existing test never
  asserted this; a fake that drops reranked jobs passes today), and
  P7 `a.bitmaps().created - a.bitmaps().closed === delivered picture reports` (no leak on cancel/resend/rerank).
- New property 'beats: work and liveWork never decrease, liveOpen equals the model, timer gaps <= beatMs + slice':
  same op stream with `watch(a, 0, 40, 50)`, no `hangKey`/`blockOf`; over all beats in order:
  `work[i] >= work[i-1]`, `liveWork[i] <= work[i]`, `0 <= liveOpen`, and at the end `liveOpen === 0`;
  consecutive beats `at` gap `<= 40 + 50` (this is bounds.test's `SLICE_CAP_MS + HEARTBEAT_MS < HEARTBEAT_MISS_MS`
  made observable: with it, SILENT at 120 can never fire on an honest worker). `durationOf` here must be an
  arbitrary per key (fc 1..200) so slices matter; picture decode durations capped... NOT capped: a 200 ms decode
  has timer beats every 40, fine.
  Red: slice loop without the 'work' beat and with timers starved during a slice -> gap up to 200.

Red-first for the widened property (each must fail within 200 runs; if one does not, the generator is too weak:
raise that op's weight with `fc.oneof({weight})`): (a) rerank does not move the entry -> P1; (b) resend appends
-> P2/P3; (c) admission checks start only at enqueue, not at slot-free -> P4; (d) cancelled+resent key inherits
the flag -> P6; (e) rerank-in-flight re-decodes -> P7.

## 3. Risks to state in the ticket

- `advance(n)` semantics: several assertions use exact times (100, 140, 80). The fake's ManualClock gives them;
  the real worker under fake timers must schedule slice boundaries and the admit timer on the injected clock, or
  Track B needs `toBeGreaterThanOrEqual`/`<= +SLICE` forms. Decide in T0: export `const EXACT = name === 'fake'`
  is NOT acceptable (suite must run unchanged); instead make `make()` return a side whose clock is the only time
  source (inject `monoNow` + `setTimer` into the real picture path).
- Q1 assumes the stand-in draw fits one slice (durationOf 20). The real stand-in is "no photo, no unit, no
  await" (guidance 21 l.222); Track B's stub draw must honour `durationOf`.
- Q7b and Q11's picks (end-span job number; silent old-gen settle) are the two places this ticket decides
  something guidance 21 left open. Put both sentences in the contract DOC in the T0 commit.
- Not verified here: that T0's contract file already has any of these names on the branch (the suite at the tip
  still uses `watch` without `sliceMs` and has no rerank/admit/standIn) - so all of sec. 0.1 is new work.
