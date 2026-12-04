# 62 - Ticket: the link trace (real ring), `__ordo.trace()`, `__ordo.ring()`, `e2e/armhelpers.ts snap()`

Builds on guidance 21 (frozen `LinkTraceKind`/`LinkTraceRecord`/`TRACE_REQUIRED`, D8 spelling), 24 (0.1/0.2: what the
arms read, `snap()`), 11 A4 (real ring, keys only, test-mode probe only). Line numbers are at
origin/claude/gallant-cray-w126y8.

## State on the branch (verified)

- No trace code exists. `apps/output/src/picture-contract.ts:85-131` has only the types and `LINK_TRACE_RECORDS =
  65_536` (old 11-kind union at :94-105, record at :112-124 without go/job/jobKind/role/what/flipSeq/why/shown).
  `apps/output/src/link-core.ts` (2856 lines) has no `trace`, no picture path.
- `{t:'ring'}` exists only link->render: `apps/output/src/render.worker.ts:230-232` -> `cueFlips.postRing()`
  (`packages/renderer/src/cue-flip.ts:94-96`). Nothing asks for it outside tests.
- `window.__ordo` (`apps/output/src/main.ts:51-67`) = telemetry/state/host/chaos. `chaos` is the only test-mode
  member (`main.ts:66`); hooks are `host.ts:1054-1063` -> `toLink({t:'chaos',...})` (`host-protocol.ts:117-118`),
  handled at `link.worker.ts:119-122`.
- `e2e/armhelpers.ts` does not exist (e2e has helpers.ts, linkhelpers.ts, editorhelpers.ts, flipring.ts,
  causalcheck.ts). `e2e/causalcheck.ts:38-39` widens the record type locally (`TraceRecord`), to delete.
- The model to copy for the ring: `packages/renderer/src/ring.ts:20-60` (preallocated, `seq`, `dropped =
  max(0, seq - capacity)`, slot `seq % capacity`).

## Order and dependencies

1. T0 contract (guidance 21 section 2 must land first, same commit as this if not yet in): replace
   `picture-contract.ts:94-124` with 21's union/record, add `TRACE_REQUIRED`, fix the `LINK_TRACE_RECORDS` sum.
2. T1 `link-trace.ts` + its unit test (no dependency on the picture path; can land before C1's link code).
3. T2 call sites in link-core (lands with / after C1's picture path; each emit is one line).
4. T3 exposure: host-protocol + link.worker + host + main (`trace()`, `ring()`).
5. T4 `e2e/armhelpers.ts` + `e2e/armhelpers.test.ts`; delete the widening in causalcheck.ts.
   Arms (guidance 24) depend on 3-5; nothing in 1-2 depends on them.

## T0 `apps/output/src/picture-contract.ts`

- :88-92 comment and constant: about 16 records a GO now (21 line 215): 16 x (1000/150 = 6.67 GO/s) = 107/s x 333 s
  x 2 = 71k > 65,536. Set `LINK_TRACE_RECORDS = 131_072` and write that sum. (Arm N wrapped once already: 24:173.)
- :94-124: paste guidance 21 lines 185-213 verbatim (kinds add go, gone, pcancel, rerank, admit, standin).
- :127-131 `LinkTraceSnapshot`: add `takenAt: number` (mono at snapshot; `snap()` needs it to map windows) and
  `invalid: number` (records that failed TRACE_REQUIRED in production, see T1). Keep records/seq/dropped/capacity so
  `flipring.ts:30-36 assertNoDrops` still fits.
- Add `export const TRACE_KEY_OK = /^[0-9a-zA-Z_.:#@+-]{0,96}$/;` with the sentence: "a trace key is a cache key
  (64-hex, optionally with a suffix); never a URL, a file name or slide text (a URL would carry the token)".

## T1 new `apps/output/src/link-trace.ts` (about 90 lines)

```ts
import {
  LINK_TRACE_RECORDS,
  TRACE_REQUIRED,
  TRACE_KEY_OK,
  type LinkTraceKind,
  type LinkTraceRecord,
  type LinkTraceSnapshot,
} from './picture-contract.ts';

export type TraceExtra = Omit<LinkTraceRecord, 'seq' | 't' | 'mono' | 'kind' | 'key' | 'cue'>;
export type TraceClock = { now(): number; mono(): number };

/** The link trace: a ring of `capacity` slots allocated once and overwritten in place. Never grows. */
export class LinkTrace {
  private readonly slots: (LinkTraceRecord | undefined)[];
  private seq = 0;
  private bad = 0;
  constructor(
    private readonly clock: TraceClock,
    private readonly strict: boolean,
    readonly capacity = LINK_TRACE_RECORDS,
  ) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error(`link trace capacity ${capacity}`);
    this.slots = new Array(capacity).fill(undefined); // one allocation; length never changes
  }
  get dropped(): number {
    return Math.max(0, this.seq - this.capacity);
  }
  /** Returns the record's seq. `key` '' and `cue` -1 when the record is about nothing. */
  add(kind: LinkTraceKind, key: string, cue: number, extra?: TraceExtra): number {
    let k = key;
    if (!TRACE_KEY_OK.test(k)) {
      this.fail(`${kind}: key is not a cache key`);
      k = '';
    }
    const need = TRACE_REQUIRED[kind];
    if (need)
      for (const f of need)
        if (extra?.[f as keyof TraceExtra] === undefined) this.fail(`${kind}: missing ${String(f)}`);
    const s = this.seq++;
    this.slots[s % this.capacity] = {
      ...extra,
      seq: s,
      t: this.clock.now(),
      mono: this.clock.mono(),
      kind,
      key: k,
      cue,
    };
    return s;
  }
  private fail(msg: string): void {
    if (this.strict) throw new Error(`link trace: ${msg}`); // test mode and unit tests: loud
    this.bad++; // production: counted, never thrown on the GO path
  }
  snapshot(): LinkTraceSnapshot {
    const n = Math.min(this.seq, this.capacity);
    const records: LinkTraceRecord[] = new Array(n);
    for (let i = 0; i < n; i++) records[i] = this.slots[(this.seq - n + i) % this.capacity]!;
    return {
      records,
      seq: this.seq,
      dropped: this.dropped,
      capacity: this.capacity,
      invalid: this.bad,
      takenAt: this.clock.mono(),
    };
  }
}
```
Rules to state in the header: (a) `extra` is spread FIRST so seq/t/mono/kind/key/cue cannot be overridden;
(b) the message of `fail` never includes the offending key (it may be the URL); (c) no method takes free text: the
only strings in a record are `key` (pattern-checked) and closed unions (`kind`, `jobKind`, `role`, `what`, `why`,
`shown`, `pool`) plus `lane`; type `lane` as the worker's lane-name union, not `string`, or check it against
`/^[a-z0-9-]{1,16}$/` in `add`; (d) beats: there is no 'beat' kind and `add` is never called from the beat
handler; the watchdog writes 'stall'/'respawn' only on a verdict.
`strict` = `deps.testMode` (`link-core.ts:160`). Production keeps the ring (it is the technician's evidence on a
venue machine) but nothing reads it: no message handler returns it unless testMode (T3).

### Tests: new `apps/output/src/link-trace.test.ts`

Clock fake: `let n = 0; const clock = { now: () => 1_700_000_000_000 + n, mono: () => n++ }`.
1. "holds the newest capacity records, oldest first, and counts what it overwrote": capacity 4, add 6 'arm'.
   Expect `seq 6, dropped 2, capacity 4, records.map(r => r.seq)` = [2,3,4,5], mono strictly rising. Then
   `assertNoDrops(snap, 'link trace', 'x')` (import from e2e/flipring.ts) throws /dropped 2/. Red-first: make
   `dropped` return 0 -> red; make slots a pushed array (`this.slots.push`) -> test 2 red.
2. "never grows": capacity 8, add 10,000 records; reach the private array
   (`(tr as unknown as { slots: unknown[] }).slots.length`) === 8, and `snapshot().records.length === 8`. Red-first:
   replace the ring by `records.push(...)` with a `shift()` only in snapshot.
3. "refuses a record without its required fields (TRACE_REQUIRED), every kind": table-driven:
   `for (const [kind, need] of Object.entries(TRACE_REQUIRED)) for (const f of need)` build a full `extra` (a
   fixture `FULL: Required<TraceExtra>`), delete `f`, expect `add` to throw `/missing <f>/`; with the full extra it
   does not throw. Plus a completeness guard: `Object.keys(TRACE_REQUIRED)` contains
   go, flip, giveup, standin, stall, send, jobstart, jobend, pcancel, rerank, respawn (so deleting a row from the
   table is red). Red-first: remove the `need` loop.
4. "production counts, does not throw": `strict: false`, add 'flip' with no extra -> no throw,
   `snapshot().invalid === 1`, the record is there.
5. "a key that is not a cache key is not stored": strict false: `add('send', 'https://hub/api/v1/files/ab?token=s3',
   3, {...})` -> stored `key === ''`, `invalid === 1`, and `JSON.stringify(snapshot())` does not contain 'token',
   'http' or '/'. strict true: throws, and the error message does not contain 'token'. Also a 64-hex key and
   `<64hex>:1920` pass. Red-first: drop the `TRACE_KEY_OK` test.
6. "the fixed fields cannot be overridden": `add('arm', K, 1, { seq: 99, mono: -1 } as never)` -> record seq 0.
7. "snapshot is a copy of the order, not a live view": take snapshot, add one more, first snapshot's
   `records.length` and `seq` unchanged.

## T2 call sites in `apps/output/src/link-core.ts` (with C1's picture path)

- Field next to `private dropped` (:354): `private readonly trace = new LinkTrace({ now: Date.now, mono: monoNow },
  this.deps.testMode);` and `traceSnapshot(): LinkTraceSnapshot { return this.trace.snapshot(); }`.
- One private helper per kind family so required fields are compile-time too, e.g.
  `private trJob(kind: 'send'|'jobstart'|'jobend'|'pcancel', key, cue, job, jobKind, role, extra?)`,
  `private trGo(go, cue, dup)`, `private trFlip(key, cue, go, what, flipSeq)`. No call site calls `trace.add` raw.
- Where (C1 names; guidance 21/24): GO receipt -> 'go' FIRST thing in the handler, before any await or planning
  (mono = the 150 ms anchor; a second copy `dup: true`); postRender of expectFlip -> 'arm'; `sendFlip`
  (:1681) picture path -> none (the 'flip' record is written on the FlipAck, with `flipSeq` and `what` from the ack);
  PictureHeld -> 'held'; asset `tell`/JobSpan start/end -> 'jobstart'/'jobend' with the worker's mono? NO: `mono` is
  always the link's receipt clock; carry the worker's own times only inside existing JobSpan fields if the contract
  has them; give-up timer -> 'giveup' {go, shown, lateness}; stand-in flipCue -> 'standin'; watchdog verdict ->
  'stall' {go, why, gen}; respawn -> 'respawn' {gen}.
- Beats: the beat handler updates the watchdog's last-beat mono only. Unit test in `link-core.test.ts`:
  "beats are not traced": feed 1,000 beats of the current generation through the fake asset side
  (`picture-fakes.test-util.ts`), `core.traceSnapshot().seq` unchanged. Red-first: add `this.trace.add('arm','',-1)`
  in the beat handler (or a 'beat' kind: the union refuses it at compile time; note that in the test header).
- T1 of guidance 21 ("every record of a recorded run satisfies TRACE_REQUIRED"): in `link-core.test.ts`, run the
  scripted scenario C1 already has (GO picture, held, GO plain, give-up, stand-in, stall+respawn) with testMode
  true (strict: any missing field throws at the emit), then assert over the snapshot: every `kind` in
  `Object.keys(TRACE_REQUIRED)` occurs at least once (else the scenario did not exercise it), `invalid === 0`,
  `dropped === 0`, `seq` contiguous, `mono` non-decreasing, every `key` matches `TRACE_KEY_OK`, and
  `JSON.stringify(snap)` contains none of: the hub origin, 'token', the fixture slide's text.
  Red-first: drop `role` from the 'send' emit -> throws at the emit.
- Scale test: "a 333 s arm-N cadence does not wrap": fake clock, 2,222 GOs at 150 ms through the core,
  `dropped === 0` and `seq < capacity / 1.5`. Red-first: `LINK_TRACE_RECORDS = 65_536`... only red if the real
  count per GO exceeds 29; so ALSO assert `seq / 2222 <= 20` (records per GO budget) and put that number in the
  contract comment. This is the test that keeps the derivation honest.

## T3 exposure (test mode only)

`apps/output/src/host-protocol.ts`
- :117-118 add `| { t: 'chaos'; action: 'trace'; id: number } | { t: 'chaos'; action: 'ring'; id: number }`.
- LinkToMain (:162-) add `| { t: 'probe'; id: number; trace?: LinkTraceSnapshot; ring?: RingSnapshot; error?: string }`.
- ChaosHooks (:184) unchanged; trace/ring are siblings of chaos on `__ordo`, not inside it (guidance 24:29).

`apps/output/src/link.worker.ts:119-122`
```ts
case 'chaos':
  if (!testMode) return;                       // the link refuses too, not only main (11 A4)
  if (m.action === 'injectDelta') c.injectDelta(m.delta);
  else if (m.action === 'trace') post({ t: 'probe', id: m.id, trace: c.traceSnapshot() });
  else if (m.action === 'ring') c.askRing(m.id);   // see below
  else void c.verifyCache(true);
  return;
```
(`testMode` from the init message, link.worker.ts:75. Check that the existing two actions are also meant to be
test-only before adding the guard for them; if not, guard only the two new ones.)

Ring route: see "Ring route" at the end (decided by where `cueFlips`' post goes).

`apps/output/src/host.ts` next to `chaos()` (:1054): one pending map and two methods
```ts
private probeId = 0;
private probes = new Map<number, { ok: (v: never) => void; no: (e: Error) => void; timer: number }>();
private probe<T>(action: 'trace' | 'ring', pick: (m: ProbeMsg) => T | undefined): Promise<T> {
  return new Promise<T>((ok, no) => {
    const id = ++this.probeId;
    const timer = window.setTimeout(() => { this.probes.delete(id); no(new Error(`${action}: no answer in 2 s`)); }, 2000);
    this.probes.set(id, { ok: ok as never, no, timer });
    this.toLink({ t: 'chaos', action, id });
  });
}
trace(): Promise<LinkTraceSnapshot> { return this.probe('trace', (m) => m.trace); }
ring(): Promise<RingSnapshot> { return this.probe('ring', (m) => m.ring); }
```
and in the link message switch (near `case 'view'`, host.ts:584) `case 'probe'`: resolve/delete/clearTimeout; unknown
id ignored. On a link or render worker restart reject all pending (`no(new Error('worker restarted'))`): a spec
must see that, not a snapshot of a fresh empty ring passed off as the run's. The timeout matters: a hung render
worker (arm stall case) must fail the probe with a named error, not hang the spec to its 30 s limit.

`apps/output/src/main.ts:53-67`
```ts
trace?: () => Promise<LinkTraceSnapshot>;   // test mode only
ring?: () => Promise<RingSnapshot>;         // test mode only
...
trace: testMode ? () => host.trace() : undefined,
ring: testMode ? () => host.ring() : undefined,
```
`host` itself is on `__ordo` in production (main.ts:65), so `host.trace()` must itself throw
`'test mode only'` when `!this.opts.testMode` (and the link refuses, above). Two locks, both tested.

Tests
- `apps/output/src/host.test.ts` (or the existing host test file; if the host has no unit harness, do these in
  link.worker's test with a fake scope): "trace() answers with the link's snapshot" (fake link echoes
  `{t:'probe', id, trace}`), "two concurrent probes resolve to their own ids" (answer in reverse order),
  "no answer -> rejects after 2 s" (fake timers), "production: host.trace() rejects 'test mode only' and posts
  nothing to the link", "link worker, testMode false: a chaos trace message posts nothing". Red-first for the last
  two: remove each guard in turn.
- e2e, in the first arm spec that lands (or `e2e/output-probe.spec.ts`, 2 tests, tier 1):
  "test mode: __ordo.trace() and __ordo.ring() answer": open the output with `?test=1`, one GO, then
  `snap(page)`: `trace.records.some(r => r.kind === 'go')`, ring.seq > 0, both dropped 0.
  "production: no probe": open without test mode: `await page.evaluate(() => typeof window.__ordo.trace)` ===
  'undefined', same for ring, and `page.evaluate(() => window.__ordo.host.trace().then(() => 'ok', (e) => e.message))`
  === 'test mode only'. Red-first: drop the `testMode ?` in main.ts.

## T4 new `e2e/armhelpers.ts`

```ts
import type { Page } from '@playwright/test';
import type { RingSnapshot } from '../packages/renderer/src/picture-contract.ts';
import type { LinkTraceSnapshot, LinkTraceRecord } from '../apps/output/src/picture-contract.ts';
import { assertNoDrops } from './flipring.ts';

export type Snap = {
  ring: RingSnapshot;
  trace: LinkTraceSnapshot;
  /** The 'go' records, first copies only (dup !== true), in receipt order: mono = the link's receipt. */
  gos: LinkTraceRecord[];
  takenAt: number;
  compositor: string;
  res: { width: number; height: number };
};

/** One consistent read of one output window. Throws when either ring wrapped (`arm` names it in the message). */
export async function snap(page: Page, arm: string): Promise<Snap> {
  const raw = await page.evaluate(async () => {
    const o = window.__ordo;
    if (!o.trace || !o.ring) throw new Error('snap: the output is not in test mode');
    // trace FIRST, then ring: every flip the trace knows of was acked, so it is already in the ring read after it.
    const trace = await o.trace();
    const ring = await o.ring();
    const c = document.getElementById('out') as HTMLCanvasElement;
    return {
      trace,
      ring,
      compositor: String(o.telemetry().compositor ?? ''),
      res: { width: c.width, height: c.height },
    };
  });
  assertNoDrops(raw.ring, 'flip ring', arm);
  assertNoDrops(raw.trace, 'link trace', arm);
  if (raw.trace.invalid) throw new Error(`${arm}: the link trace has ${raw.trace.invalid} invalid records`);
  return { ...raw, gos: goRecords(raw.trace), takenAt: raw.trace.takenAt };
}
export function goRecords(trace: LinkTraceSnapshot): LinkTraceRecord[] {
  return trace.records.filter((r) => r.kind === 'go' && r.dup !== true);
}
```
(Check the telemetry field that names the compositor: host.ts:770 keeps `this.compositor`; read it from
`o.state()`/`telemetry()` whichever carries it, else add it to `workerStats`.) Order trace-then-ring is a rule, state
it in the header: the reverse order can show a 'flip' in the trace with no ring record yet, which the arms would
read as a lost flip. Both clocks: trace `mono` is the link worker's `monoNow()`, ring `at` the render worker's;
guidance 21 says one origin (timeOrigin-based); `snap` does not convert, and the header says so.

Tests: `e2e/armhelpers.test.ts` (vitest, pure): `goRecords` drops `dup: true` copies and keeps order; a `Snap`
built from fixtures passes `causalCheck` types without the local widening. Then delete `e2e/causalcheck.ts:37-39`
(`TraceRecord`/`TraceSnapshot`) and use `LinkTraceRecord`/`LinkTraceSnapshot`; `causalcheck.test.ts` must still pass
(its synthetic records now need `role`/`jobKind` where TRACE_REQUIRED says; add a test "every synthetic fixture
record satisfies TRACE_REQUIRED" so the fixtures cannot drift from what the link emits).

## Scenario -> outcome (acceptance)

- 2,222 GOs at 150 ms -> trace dropped 0, <= 20 records a GO.
- Capacity 4, 6 records -> records seq 2..5, dropped 2; `snap()` throws "<arm>: the link trace dropped 2 records".
- 'send' emitted without role, test mode -> throws at the emit (unit test red); production -> invalid 1, GO unharmed.
- 1,000 beats -> trace seq unchanged.
- A URL passed as key -> not stored ('' in production, throw in test mode); snapshot JSON has no 'http', '/', 'token'.
- Production window -> `__ordo.trace`/`ring` undefined; `host.trace()` rejects; link ignores the message.
- Render worker hung -> `__ordo.ring()` rejects "ring: no answer in 2 s" (spec reports it; does not hang).

## Ring route (verified: the ring answer goes to the LINK, not to main)

`render.worker.ts:105` builds `new CueFlips(e, postLink)`; `postLink` (:43-48) posts on the link port. So
`{t:'ring', ring}` arrives at `link-core.ts:2287 onRender` (port wired at :654-656), which has no `case 'ring'` today
(only 'held' at :2304 etc.). Route `__ordo.ring()` through the link; do not add a second main->render path:

```ts
// link-core.ts
private ringAsks: number[] = [];                       // probe ids waiting, FIFO; bounded: refuse past 8
askRing(id: number): void {
  if (!this.deps.testMode) return;
  if (!this.renderPort) { this.post({ t: 'probe', id, error: 'no render port' }); return; }
  if (this.ringAsks.length >= 8) { this.post({ t: 'probe', id, error: 'too many ring probes' }); return; }
  this.ringAsks.push(id);
  this.postRender({ t: 'ring' });
}
// onRender (:2287) add:
case 'ring': {
  const id = this.ringAsks.shift();
  if (id !== undefined) this.post({ t: 'probe', id, ring: m.ring });
  return;
}
```

- New render port (:649-656, a render restart): answer every waiting id with `error: 'render worker restarted'`
  and clear `ringAsks`; the new worker's ring is empty and must not answer an old ask.
- `host.probe` rejects when the message has `error`.
- The snapshot is 131k/65k records of structured clone twice (render->link->main): fine for a probe, never on a
  timer. State "test mode, on request only" at `postRing` (`packages/renderer/src/cue-flip.ts:94`).
- Production guard on the render side is not needed for secrecy (the ring holds numbers only: kind, cue, frames,
  at, durations; ring.ts:20-25), but the link never sends `{t:'ring'}` outside test mode (guard above).

Tests (`apps/output/src/link-core.test.ts`, with the fake render side `picture-fakes.test-util.ts:213-214`, which
already answers 'ring'):
- "askRing answers the probe with the render ring": testMode true, `core.askRing(7)` -> fake render gets
  `{t:'ring'}`, replies -> posted `{t:'probe', id: 7, ring: {seq, dropped: 0, capacity}}`.
- "two asks answer in order" (ids 1, 2 -> probes 1 then 2).
- "a render restart fails the waiting ask": ask, swap the render port, expect `{t:'probe', id, error: /restarted/}`
  and a later stray 'ring' message posts nothing.
- "production never asks": testMode false, `askRing(1)` -> nothing sent to render, nothing posted.
  Red-first: remove the testMode guard; remove the `ringAsks` clear on restart.

## Risks to tell the implementer

- Do not snapshot the trace into `view`/telemetry (link-core.ts:446-455 publishes the view on a timer): that would
  ship up to 131k records to main every publish and put keys on `__ordo.telemetry()` in production.
- Do not log trace records through `diagLog` (hub logs are uploaded as CI artifacts; 11:40).
- `{...extra}` allocates one object per record (about 107/s at arm N): acceptable; do not pre-optimise into typed
  arrays unless arm O's memory figure moves. If it does, the ring.ts column layout is the pattern.
