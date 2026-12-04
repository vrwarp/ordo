# 53 - Ticket: PictureQueue (apps/output/src/picture-decode.ts) - pump per kind, rerank, dedupe, beat guard, admit window, stand-in kind

Line numbers are at origin/claude/gallant-cray-w126y8. Builds on guidance 2 (1.1, 1.5, 1.6 / section 4), 11 (A2),
21 (contract freeze: D2, D7, D8, `rerank`, `admit`, `StandInMeta`, `JobIds`). Nothing here repeats their analysis;
this is the change list. Depends on: the contract-freeze commit (guidance 21) landing first in
picture-contract.ts (types `JobIds`, `RerankItem`, `StandInMeta`, `StandInReport`, `JobRank`, `RANK_LIVE_STANDIN`).

## 1. Changes in picture-decode.ts

### 1.1 Types (lines 65-106)

- `type Kind = 'picture' | 'fallback' | 'standin'` (line 89; spelling per 21 D8).
- `Entry` (91-101) gains: `job: number; go: number; role: 'live' | 'armed'; hash?: string;`
  `standIn?: { job: FallbackJob; meta: StandInMeta }`. `rank: JobRank` (admits -1).
- `PictureHost` (65-82) gains two members:

  ```ts
  /** A one-shot timer; returns its cancel. */
  after(ms: number, fn: () => void): () => void;
  /** Draw the stand-in (text and colours only); settle once with the bitmap, an error, or cancelled. */
  standIn(job: FallbackJob, meta: StandInMeta, run: Run,
          settled: (r: { ok: true; bitmap: B; drawStartAt: number; drawEndAt: number }
                     | { ok: false; error: string } | { ok: false; cancelled: true }) => void): void;
  deliverStandIn(meta: StandInMeta, bitmap: B): void;
  ```

  The queue (not the host) delivers a stand-in, so the admit hold (1.6) covers it exactly as a picture.
- `slots` (121-124): add `standin: Math.max(1, o.slots?.standin ?? 1)`. Its own slot: a stand-in must never wait
  behind a fallback that is awaiting a photo decode (that wait is the reason the stand-in exists).
- `isLive(e) = e.role === 'live'` replaces `isLiveRank(e.rank)` inside the queue (a reranked job's role is the
  truth; rank only orders). Keep `isLiveRank` exported for the link.

### 1.2 Pump per kind (lines 253-264) - guidance 2 item 1.1

Replace the body:
```ts
private static readonly KINDS: readonly Kind[] = ['standin', 'fallback', 'picture'];
private pump(): void {
  for (let moved = true; moved; ) {
    moved = false;
    const liveWaits = this.waiting.some(isLive);
    const held = this.inWindow();
    for (const kind of PictureQueue.KINDS) {
      if (this.busy(kind) >= this.slots[kind]) continue;
      let best: Entry | undefined;
      for (const e of this.waiting) if (e.kind === kind && (!best || order(e, best) < 0)) best = e;
      if (!best) continue;
      if (!isLive(best) && (liveWaits || held)) continue;   // admission rule + admit window
      this.waiting = this.waiting.filter((w) => w !== best);
      this.start(best);
      moved = true;
      break;            // recompute liveWaits: start() may settle synchronously and re-enter
    }
  }
}
```
Re-entrancy: `start` -> host settles synchronously -> `end` -> `pump` (line 290). Add `private pumping = false`
and `private again = false`: a nested call sets `again` and returns; the outer loop runs once more. Without it the
nested pump starts a job the outer `liveWaits` snapshot would have refused.
The existing test at test:192 ("an R2 decode never starts while a live job waits...") must stay green unchanged.

### 1.3 Dedupe by (kind, key) (lines 236-241) - guidance 2 item 1.5

```ts
private enqueue(e: NewEntry): void {
  for (const r of this.running) {
    if (r.kind !== e.kind || r.key !== e.key || r.cancelled) continue;
    if (e.kind === 'picture' && r.hash !== e.hash) continue;      // other content under the key: decode it
    this.relabel(r, e);                                           // rank = min, role live wins, job/go = newcomer's
    return;                                                       // no second decode, no second delivery
  }
  this.waiting = this.waiting.filter((w) => !(w.kind === e.kind && w.key === e.key));
  this.waiting.push({ ...e, n: this.n++, cancelled: false, startedAt: -1 });
  this.pump();
}
```

- The filter at line 238 today drops ANY kind with the key: a fallback and a picture never share a key now, but a
  stand-in key is distinct only by the `si:` prefix (21 D2); make the kind explicit so that is not load-bearing.
- A running entry that is `cancelled` is not reused (the host may already have skipped the decode on
  `run.cancelled`): the newcomer waits for the slot. State this in the comment; it is the one case of two decodes.
- `relabel` adopts the newcomer's `job` and `go` so the single report carries the id the link last sent
  (the link's pending map is by job number; a report with the old number would be dropped as stale). CHECK with
  the link owner: if the link keeps both numbers pending, post the report under both instead.
- `cancel` (150-160) stays by key over all kinds. Add `cancel` of held deliveries (1.6).

### 1.4 `rerank(items: RerankItem[])` (new, after `cancel`) - 21 D7

```ts
rerank(items: Iterable<RerankItem>): void {
  let moved = false;
  for (const it of items) {
    const hit = (e: Entry) => e.key === it.key && e.job === it.job && !e.cancelled;
    const w = this.waiting.find(hit);
    if (w) { w.rank = it.rank; w.role = it.role; w.go = it.go; moved = true; continue; }
    for (const r of this.running) if (hit(r)) { r.rank = it.rank; r.role = it.role; r.go = it.go; }
    const h = this.held.find((x) => hit(x.e));
    if (h) { h.e.role = it.role; h.e.go = it.go; if (it.role === 'live') this.release(h); }
  }
  if (moved) this.pump();
}
```
Unknown key or job number: ignored, no answer (contract). `n` is NOT renewed: a promoted job keeps its arrival
order inside the new rank. A demotion (live -> armed) of a waiting job is allowed and re-applies admission.
`entrySpan` (219-230) reads `e.role`/`e.job` at post time, so the end span carries the new label.

### 1.5 `watch` beatMs guard (lines 163-168) - guidance 11 A2

```ts
const ms = Number.isFinite(beatMs) && beatMs >= 1 ? Math.min(beatMs, BEAT_MAX_MS) : HEARTBEAT_MS;
this.watching = { gen: Number.isFinite(gen) ? gen : 0, beatMs: ms };
```
`BEAT_MAX_MS = 1000` exported here (the test at test:179 uses beatMs 1000: keep it legal). Import `HEARTBEAT_MS`
from picture-contract.ts:56. Today `Math.max(1, NaN)` is NaN and `setInterval(fn, NaN)` is a 0 ms interval; also
`progress()` (184) with NaN never beats. Same guard for `sliceMs` when the watch message gains it (21).

### 1.6 Admit window (new) - guidance 2 section 4, 21 `admit`

State: `private admitted: { goAt: number; windowMs: number; go: number } | null = null;`
`private stopAdmit: (() => void) | null = null;` `private held: { e: Entry; fire: () => void }[] = [];`
```ts
admit(goAt: number | null, windowMs: number, go: number): void {
  this.stopAdmit?.(); this.stopAdmit = null;
  const w = Number.isFinite(windowMs) ? Math.min(Math.max(0, windowMs), ADMIT_WINDOW_MAX_MS) : ADMIT_WINDOW_MS;
  const end = goAt === null || !Number.isFinite(goAt) ? -Infinity : goAt + w;
  if (end < this.host.now()) { this.admitted = null; this.resume(); return; }   // cleared or already over
  this.admitted = { goAt: goAt!, windowMs: w, go };
  this.stopAdmit = this.host.after(end - this.host.now() + 1, () => {
    this.stopAdmit = null; this.admitted = null; this.resume();
  });
}
private inWindow(): boolean {
  const a = this.admitted; if (!a) return false;
  const t = this.host.now(); return t >= a.goAt - a.windowMs && t <= a.goAt + a.windowMs;
}
private resume(): void { for (const h of this.held.splice(0)) h.fire(); this.pump(); }
```

- ONE one-shot timer, at the window's END only. The window's start needs none: `pump` and `settle*` ask
  `inWindow()` at the moment they act. A newer `admit` cancels the older timer first (test 2.8).
- `ADMIT_WINDOW_MAX_MS = 1000` (new, exported here): a hostile or buggy `windowMs`/far-future `goAt` must not
  hold armed work for ever. Also cap the hold: if `goAt - now > ADMIT_WINDOW_MAX_MS` treat as not yet in window
  (inWindow is false until then anyway) but arm the timer for `min(end - now, 2 * ADMIT_WINDOW_MAX_MS)` and
  re-evaluate there. Check 200 >= ADMIT_WINDOW_MIN_MS 170 (picture-contract.ts:74-83) is kept by the link, not here.
- Delivery hold: in `settlePicture` (303-342) after the cancelled and cap checks, before `deliver` (325):
  `if (e.role === 'armed' && this.inWindow()) { this.held.push({ e, fire: () => this.finishPicture(e, job, r) }); return; }`
  and move lines 325-341 into `finishPicture`, which first re-checks `e.cancelled` (close, no report).
  Same shape for the stand-in. The END SPAN is still posted at settle (the work is over; the watchdog judges
  work, 21 D6); only deliver + report wait. The slot is free at settle, but nothing armed starts in the window, so
  `held.length <= slots.picture + slots.standin` (assert it in a test, 2.9: memory bound of two bitmaps).
- `cancel` (150-160): `for (const h of this.held) if (set.has(h.e.key)) h.e.cancelled = true;` then fire and
  remove those at once (closes the bitmap now, not at the window's end).
- Live-role jobs are never held; `rerank` to live releases (1.4).

### 1.7 Stand-in kind (new public `standIn(job, meta)`; `start` lines 293-299)

```ts
standIn(job: FallbackJob, meta: StandInMeta): void {
  if (!isStandInKey(meta.key)) return;            // 21 D2: only si: keys; anything else is a link bug, drop
  this.enqueue({ kind: 'standin', key: meta.key, role: meta.role, gen: meta.gen, job: meta.job, go: meta.go,
    rank: meta.role === 'live' ? RANK_LIVE_STANDIN : RANK_NEXT_PICTURE, standIn: { job, meta } });
}
```

- `order` (345-347): `a.rank - b.rank || kindOrder(a) - kindOrder(b) || a.n - b.n` with standin < fallback <
  picture, so an armed stand-in (R2) runs ahead of that cue's picture (R2) whatever the arrival order (21).
- `start`: third branch `host.standIn(...)`, settle -> `settleStandIn`: cancelled -> close, no report (21: "a
  cancelled stand-in never reports"); bitmap above the cap -> close + `outcome: 'error'`; hold if armed and in
  window; `deliverStandIn` in try/catch (close + error) ; report `{ t: 'standIn', layer, key, cue, gen, job,
  outcome: 'delivered', drawStartAt, drawEndAt }`.
- `entrySpan` (225-226): lane `standin`, pool `'general'`, kind `'standin'`; add `job: e.job, role: e.role`.
- Never put the slide's text in a span, report or error string (pass `(err as Error).name` only for stand-ins).
- asset.worker.ts: route `t: 'standIn' | 'rerank' | 'admit'` to the queue; `after: (ms, fn) => { const t =
  setTimeout(fn, ms); return () => clearTimeout(t); }` beside `every` (asset.worker.ts:287). Gate `stall` (11 A1).

## 2. Tests - apps/output/src/picture-decode.test.ts (describe at :177, fake host `RealAssetSide` at :37)

Harness first: add to the fake host `after: (ms, fn) => this.clock.after(ms, ...)` (must return a cancel: check
ManualClock.after; add one if it returns void), `standIn` (like `fallback` at :101 but settling a counted
bitmap), `deliverStandIn` (push to `deliveredStandIns`), and let `send` take `rerank`, `admit`, `standIn`.
Each test is written red first against the mutation named.

| #    | name                                                                                                           | setup                                                                                                                                  | assert                                                                                                                                                                                                         | red-first mutation                                                                                                                                             |
| ---- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1  | `a live picture starts although the fallback slot is held by a cancelled draw`                                 | durations fb1=1000, others 40; send fb1 (R0); `cancel(['fb1'])`; send fb2 (R0) + pic2 (R1)                                             | `starts` contains `pic2` before any advance; after 40 ms pic2 delivered; fb2 starts only after 1000                                                                                                            | today's pump (single `best`): pic2 not started                                                                                                                 |
| 2.2  | (existing :192) R2 never starts while a live job waits                                                         | unchanged                                                                                                                              | unchanged                                                                                                                                                                                                      | drop `liveWaits` in the new pump -> `next` starts at once                                                                                                      |
| 2.3  | `a key sent again at live rank while it decodes is reranked, not decoded twice`                                | duration 100; send `next` R2 armed job 1; advance 50; send same key+hash R1 live job 2                                                 | `a.decodes` = ['next']; `a.delivered` = ['next'] after 50 more; report `job: 2`; end span `role: 'live'`; `queued()` empty                                                                                     | remove the running loop in `enqueue` -> 2 decodes                                                                                                              |
| 2.4  | `the same key with another hash is decoded again`                                                              | as 2.3 with a different hash                                                                                                           | 2 decodes, 2 reports                                                                                                                                                                                           | remove the hash check                                                                                                                                          |
| 2.5  | `a picture and a stand-in of one key do not replace each other`                                                | fill slots; enqueue picture 'k' and (forced) standin 'si:k' plus fallback 'k'                                                          | `queued()` holds both kinds                                                                                                                                                                                    | key-only filter (line 238)                                                                                                                                     |
| 2.6  | `rerank moves a waiting job and only relabels a running one; unknown is ignored`                               | slot busy with R1; waiting a(R3), b(R3); `rerank [{key:'b',job,rank:R1,role:'live'}]`; also `{key:'zz'}` and b with a wrong job number | `queued()` = ['b','a']; no post from the unknown ones; running relabel shows in its end span                                                                                                                   | no-op `rerank`                                                                                                                                                 |
| 2.7  | `watch with a NaN, zero, negative or huge beatMs beats at a sane period`                                       | `it.each([NaN, undefined, 0, -5, Infinity, 1e9])`; advance 1000                                                                        | beats in 1000 ms between 1 and 26 (HEARTBEAT_MS 40) ; the `every` period recorded by the fake is finite and >= 1                                                                                               | `Math.max(1, beatMs)` (line 165): fake `every(NaN)` -> assert fails. Make the fake clock throw on a non-finite period so the old code is red for a real reason |
| 2.8  | `no armed job starts inside the admit window; it starts at the window's end by one timer`                      | clock 1000; `admit(goAt 1100, 200, 0)`; send R2 armed at 1000                                                                          | not started at 1000..1300; started at 1301; `clock.pendingTimers` shows exactly one one-shot; a second `admit(1500,200)` at 1050 leaves one timer and the start moves to 1701; `admit(null)` starts it at once | `inWindow` returns false; and (second mutation) not cancelling the old timer -> two timers                                                                     |
| 2.9  | `an armed decode that settles inside the window is delivered at its end; a live one at once`                   | R2 armed running (100 ms) from t=0; at 50 `admit(goAt 120, 200)`; live R1 sent at 120                                                  | at 100: end span posted, no report, `delivered` empty, `held` size 1; live picture delivered at 120+40 inside the window; at 321 the armed one delivered then reported; created == closed + delivered          | no hold in `settlePicture`                                                                                                                                     |
| 2.10 | `a held delivery that is cancelled is closed at once and never reports; reranked to live is delivered at once` | as 2.9, then `cancel` / `rerank` inside the window                                                                                     | closed count +1 and no report / delivered at that instant                                                                                                                                                      | cancel not touching `held`                                                                                                                                     |
| 2.11 | `a far-future or NaN admit cannot hold armed work beyond the cap`                                              | `admit(NaN,200)`, `admit(1e12, 1e12)`                                                                                                  | armed job starts by now + 2*ADMIT_WINDOW_MAX_MS                                                                                                                                                                | no clamp                                                                                                                                                       |
| 2.12 | `a live stand-in starts beside a blocked fallback and a decoding picture, and reports`                         | fb (1000 ms) and pic (100 ms) running; send live standIn 'si:fb' (10 ms)                                                               | starts at once (own slot); `deliveredStandIns` = ['si:fb'] at +10; report `t:'standIn', outcome:'delivered'`; span kind 'standin'                                                                              | one shared slot with fallback                                                                                                                                  |
| 2.13 | `an armed stand-in runs before that cue's picture and obeys admission and the window`                          | live fb waiting; send armed picture then armed stand-in                                                                                | after the live job frees: stand-in span starts before the picture's; neither starts while live waits                                                                                                           | `order` without kind tie-break                                                                                                                                 |
| 2.14 | `a cancelled stand-in closes its bitmap and never reports; a non-si key is dropped`                            | cancel during draw                                                                                                                     | closed == created; no `standIn` report                                                                                                                                                                         | settle without the cancelled check                                                                                                                             |
| 2.15 | `pump is not re-entered: a host that settles synchronously cannot start an R2 past a waiting live job`         | fake decode with duration 0 settling inside `decode`                                                                                   | order of starts honours rank                                                                                                                                                                                   | remove the `pumping` guard                                                                                                                                     |

Extend the microbench (:231, 20 rapid cancels) with stand-ins and an open admit window: created == closed + delivered.

## 3. Order and dependencies

1. Contract freeze (guidance 21) in picture-contract.ts - prerequisite; nothing below compiles without it.
2. Commit A (no contract need, can go first if 1 is late): 1.2 pump per kind + 2.1/2.2/2.15; 1.5 beat guard + 2.7.
3. Commit B: Entry fields (job/go/role/hash), 1.3 dedupe, 1.4 rerank + 2.3-2.6. Link side must send `rerank` at a
   GO instead of cancel + resend (D7) in the same PR, else 1.3 is the only protection.
4. Commit C: host `after`, 1.6 admit + 2.8-2.11; the link sends `admit` on GO and on a predicted GO.
5. Commit D: 1.7 stand-in kind + 2.12-2.14; needs the render side's stand-in slot (guidance 2 section 2, 21 D3)
   before any e2e, but the queue tests need only the fake host.
6. asset.worker.ts wiring (`after`, routes) with commit C/D; update the header comment (14-39) and
   docs/b1-contracts.md in each commit.
   Open checks for the implementer: (a) which job number the link expects on a deduped report (1.3); (b) whether
   ManualClock.after returns a cancel; (c) the stand-in slot count on 2 CPUs (a stand-in draw beside a fallback
   slice and a decode: three things on one thread - measure GO -> stand-in presented, guidance 2 item 2.7).
