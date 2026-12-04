# 69. TICKET t-keys-dirty: key rows never lag a Go live (builds on guidance 9 items 1 and 7)

Read-only advice; nothing was run. Lines are of origin/claude/gallant-cray-w126y8.
K = apps/hub/src/prerenderkeys.ts, P = apps/hub/src/prerenders.ts, L = apps/hub/src/live.ts,
LP = apps/hub/src/libproc.ts, R = apps/hub/src/routes.ts, H = apps/hub/src/hub.ts.

## Problem (one line each)

- K:266-269 start-up scan at 120 s; K:339-349 debounce 300 ms; K:361-375 queue in memory; K:353/364/392 held while live.
  L:159-160 and P:868-869 list rows as they are, so a Go live before `fill` reaches a presentation serves the old
  picture as the slide's OWN for the whole service (guidance 9 item 1, scenarios A and B).
- K:100-129 `keysFor` plans sigs, awaits the pool, R:744/762/792 save afterwards: a font or media change in that await
  makes the save write a stale key as the new revision's only key (guidance 9 item 7).

## Change 1: K, state and `dirty(id)` (no behaviour change alone)

Add fields after K:85:
```ts
private gen = 0;                       // bumped by every font or media change
private unscanned = new Set<string>(); // start-up: presentations not yet looked at by fill
private failed = new Set<string>();    // fill ended without every row (pool error, interrupted)
private current?: string;              // the id fill is working on
private chain: Promise<void> = Promise.resolve(); // one fill at a time: drain and fillNow share it
```
```ts
/** Whether this presentation's rows may be older than its fonts, pictures or revision. Closed switch: false. */
dirty(id: string): boolean {
  if (!this.isOpen()) return false;
  return this.unscanned.has(id) || this.pending.has(id) || this.queue.has(id) || this.current === id || this.failed.has(id);
}
```

- K:305-308: `this.gen++` in both the `font` and the `media` branch.
- K:300-319 `onChanges`: a `presentation` change with `deleted` removes the id from `unscanned`, `failed`, `pending`, `queue`.
- K:378 `fill(id, opts?: { force?: boolean }): Promise<boolean>`: returns true only when every pre-rendered slide with a
  plan has a row with its sig at `p.rev`. Set `this.current = id` at entry, clear in `finally`. On true:
  `unscanned.delete(id); failed.delete(id)`. `rows.length === 0` after K:389 (pool error) -> remember `ok = false`, go on;
  at the end `failed.add(id)`. K:392-395 (live): unchanged for the job (re-queue, return false); skipped when `force`.
  Also re-read `this.gen` around K:389: if it moved during the `await this.compute`, do not `addKeys` that row, plan the
  slide again (the row would carry a sig of faces that are no longer the library's).
- K:367 drain: `await (this.chain = this.chain.then(() => this.fill(id)).then(() => {}, () => {}))` so `fillNow` never
  overlaps a paced fill of the same slide.

## Change 2: K, the start-up scan is "dirty at once, filled at the first need"

K:264-272 `start()`:
```ts
start(): void {
  this.lib.onChange((changes) => this.onChanges(changes));
  if (this.isOpen()) for (const id of this.lib.prerenderIndex.presentationsMentioningPrerender()) this.unscanned.add(id);
  // the paced background fill keeps its delay (a start must stay light); Go live does not wait for it (fillNow)
  const t = setTimeout(() => { this.timers.delete(t); this.scanAll(); }, this.opts.startDelayMs ?? KEYS_START_DELAY_MS);
  ...
}
```
K:333-337 `scanAll` queues `this.unscanned` (same ids). `presentationsMentioningPrerender()` is a DB-only read (PK9 keeps
it parse-free); it now runs synchronously in `start()`: measure it once on the 2,000-presentation fixture and keep it
out of `start()` only if it is over ~50 ms (then set a single `allUnscanned = true` flag and resolve it in `scanAll`).
While live at start (a restart during a service) nothing changes: goLive is not called, the resolved copy stands.

## Change 3: K, `fillNow`

```ts
/** Go live: bring these presentations' rows up to date now, unpaced. Returns the ids still dirty at the deadline. */
async fillNow(ids: string[], deadlineMs = 3000): Promise<string[]> {
  if (!this.isOpen() || this.stopped) return [];
  const todo = ids.filter((id) => this.dirty(id));
  if (!todo.length) return [];           // the common case: no await beyond one microtask
  const end = Date.now() + deadlineMs;
  const work = (async () => {
    for (const id of todo) {
      if (Date.now() > end) break;
      this.pending.delete(id); this.queue.delete(id);
      await (this.chain = this.chain.then(() => this.fill(id, { force: true })).then(() => {}, () => {}));
    }
  })();
  let t: NodeJS.Timeout;
  await Promise.race([work, new Promise((r) => { t = setTimeout(r, deadlineMs); t.unref(); })]);
  clearTimeout(t!);
  this.settle();
  return todo.filter((id) => this.dirty(id));
}
```
An id whose fill is cut by the deadline stays `current` (dirty) until the fill ends; it is re-queued by `failed`.
After End service, `onLiveMode('idle')` (K:283) also moves `failed` back into `queue` once (one retry per End service).

## Change 4: K, the generation closes the save race (item 7)

K:100-129 `keysFor`: wrap the plan + compute in a loop:
```ts
for (let tries = 0; ; tries++) {
  const gen = this.gen;
  ...plan (K:103-117), compute (K:118-127)...
  if (gen === this.gen) return out;            // same turn as the caller's save: nothing can land in between
  if (tries === 1) { this.later(new Set([p.id])); return out; } // changed twice: the job repairs it, dirty meanwhile
}
```
Why this is enough: R:743-744, R:761-762 and R:791-792 call `savePresentation`/`restoreRevision` synchronously in
the continuation of `await keysFor`; the last `gen` check and the return are one turn, and `onChanges` runs on the
loop, so no change fits between the check and the save. `later` is safe before the save: the debounce is 300 ms and
`pending` already makes the id dirty. The second pass costs only the changed sigs' pool call (`previousRows` is read
again; `files` and `faceCache` must be rebuilt: move the `files` map inside the loop, `faceCache` is reset at K:306).
