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

### Correction to Change 2 (after reading P:179-185)

`presentationsMentioningPrerender()` is `SELECT id FROM presentations WHERE json LIKE '%"prerender":%'`: a full scan of
every presentation's JSON. Do NOT run it in `start()`. Use a flag instead of the eager set:
```ts
private scanned = false;            // false from start() until scanAll has listed the ids
private clean = new Set<string>();  // ids a fill completed for (or a save wrote) before the scan
dirty(id) { ... return (!this.scanned && !this.clean.has(id)) || this.unscanned.has(id) || pending/queue/current/failed }
```
`scanAll` (timer, K:333): `unscanned = ids minus clean; scanned = true; clean.clear(); later(unscanned)`. `fill` true ->
`clean.add(id)` while `!scanned`. Before the scan every presentation is dirty, also one with no pre-rendered slide: its
`fill` is one `presentations.get` and a loop with no plan, returns true, no pool call. So the cost at Go live is one
`fill` per presentation of the playlist, only for the first Go live after a start.

## Change 5: Go live uses it

Two-process hub (LP, the bundle route, the one a venue runs):
- LP:295-321. First statement of the handler, before LP:297 reads anything:

  ```ts
  const pl = lib.playlists.get(id);
  const ids = (Array.isArray(pl?.items) ? pl.items : []).flatMap((it) => it?.kind === 'presentation' && typeof it.presentationId === 'string' ? [it.presentationId] : []);
  const stillDirty = new Set(locks.mode === 'live' ? ids.filter((i) => prerenderKeys.dirty(i)) : await prerenderKeys.fillNow(ids));
  ```

  then the existing body unchanged (it re-reads the playlist and the presentations after the await, so the bundle is
  one synchronous snapshot), and LP:321 `goLiveExtras(lib, presentations, { skipRows: (pid) => stillDirty.has(pid) || prerenderKeys.dirty(pid) })`.
  (`|| dirty` covers a change that landed during the await.) While `locks.mode === 'live'` (a second playlist prepared
  during a service, W67 path) no fill runs: rows of dirty presentations are just not listed.
- P:836-842 `goLiveExtras(..., opts)`: add `skipRows?: (id: string) => boolean`; P:868-873 becomes
  `if (!opts.skipRows?.(id)) { const g = ...; keys; rows; files }`. Heads, pages and shape files (P:852-867) stay listed:
  the slide is drawn live from its file (W33: late but right). Log one `warn` line with the ids.
  One-process hub (H, L):
- L:143 `librarySource(lib, keys?: Pick<PrerenderKeys, 'dirty'>)`; L:159-160:
  `prerenders: (id) => (keys?.dirty(id) ? [] : lib.prerenderIndex.goLive(...).rows)`, same for `prerenderKeys` -> `[]`.
  H: `prerenderKeys` (H:193) must be built before the `Live`/`librarySource` construction; pass it.
- `goLiveInputs` is synchronous (L:80, used at L:784 inside the command), so the one-process hub cannot await there. Give it
  the same chance to be clean: in R, the route that accepts the goLive command (and the WS command entry, the place that
  calls `live` with `cmd.k === 'goLive'`, cf. L:878) awaits `hub.prerenderKeys.fillNow(idsOf(playlistId))` before
  handing the command to `live` when `live.state.mode === 'idle'`. If that entry is not a single place, ship the
  no-rows fallback alone for the one-process hub and say so in the notes (tests and dev only).
  Known cost of the fallback (say it in the PR): with no key listed, hubevents.ts:28 drops a picture PUT for that
  presentation during the service, so its heavy slides are drawn live until End service. That is why `fillNow` comes
  first and the fallback only covers the deadline (3 s) and pool failures.

## Tests (apps/hub/test/prerender-keys.test.ts unless said; reuse `setup()`, `pre()`, `bigSlide()`, `until`, the counting pool of prerender-keys-pin.test.ts:171-185)

T1 `is dirty from the font change until its row exists, and not after (PK11)`: `pre()`; upload a font the head names;
assert `hub.prerenderKeys.dirty(id) === true` synchronously after the `lib.emit`; `await idle()`; `dirty(id) === false`
and `keySet(id)` is the new key. Red-first: `dirty` returns `this.queue.has(id)` only (drop `pending`): red in the 300 ms.
T2 `fillNow fills at once, without the debounce or the pace (PK11)`: font change, then `await fillNow([id])` -> `[]`,
`keySet(id)` new key, elapsed < 300 ms + pool time measured against a stub pool (use a stub `Pool` that resolves at
once: assert the stub was called before any timer of 300 ms could fire, with `vi.useFakeTimers` not advanced).
Red-first: `fillNow` implemented as `await this.idle()`.
T3 `a library that starts with stale rows is dirty before the scan and clean after fillNow (PK12)`: new
`PrerenderKeys(..., { startDelayMs: 60_000 })` on a library whose presentation was saved without keys (PK7's setup,
test at :401); `start()`; `dirty(id) === true`; `await fillNow([id])` -> `[]`; rows exist; `dirty(id) === false`;
a presentation with no pre-rendered slide: `fillNow` -> `[]`, pool stub never called. Red-first: `scanned = true` in the constructor.
T4 `fillNow gives the id back when the pool fails or is slow, and the bundle then lists no row (PK12)`: stub pool that
rejects (and one that never resolves, `deadlineMs: 30`); `fillNow([id])` -> `[id]`; `dirty(id)` stays true.
Red-first: `failed.add` removed.
T5 `a save racing a font upload writes the new faces' key (PK13)`: stub pool whose first `run` awaits a gate; start
`keysFor(p)`; while gated, upload the font (emit the `font` change); open the gate; the returned rows' `sig` equals
`plan` of the same slide computed after the upload, and the pool was called twice with `fonts` holding the new face
the second time. Save with those rows: `keySet(id)` equals the key a clean hub computes with the font present.
Red-first: delete `this.gen++` at K:305 (the first, stale rows are returned).
T6 `changed twice during one save: saved, queued and dirty (PK13)`: gate both pool calls, change a font in each;
`keysFor` returns; `dirty(p.id) === true`; after the save and `idle()`, the newest row carries the final sig.
T7 apps/hub/test/prerender-golive.test.ts, `lists no key and no picture of a dirty presentation, keeps its heads (ON-dirty)`:
the :116 setup (bundle with `prerenderKeys: { [id]: [key] }`), then make it dirty with a pool that fails; GET
`/internal/golive/:playlistId`: `prerenderKeys?.[id]` and `prerenders?.[id]` undefined, `slideHeads[ref]` present; the resolved
copy (as :160) has `prerenderKeys` `[]` and warning W33 for the slide. Red-first: drop `skipRows` at P:868.
T8 same file, `Go live right after a font upload serves the new key, not the old picture (ON-dirty)`: real pool, upload
the font, request the bundle immediately (no wait): `prerenderKeys[id]` equals `[newKey]`, the old key's picture is
listed only as `standby` (or not at all). Red-first: remove the `await fillNow` at LP:295 (bundle shows `[oldKey]`).
T9 apps/hub/test/golive-worker.test.ts or the one-process live test: `librarySource(lib, { dirty: () => true })`
`.goLiveInputs(pl)!.prerenders(id)` -> `[]`, `.prerenderKeys(id)` -> `[]`. Red-first: ignore `keys`.
Existing PK7 (:401, `startDelayMs: 20`, "once, after the delay, never while live") must stay green unchanged.

## Order and dependencies

1. Change 1 + T1 (pure addition). 2. Change 2 (corrected) + T3. 3. Change 3 + T2, T4. 4. Change 4 + T5, T6 (independent
   of 2-3; can go first if the arm is split). 5. Change 5 + T7, T8, T9 (needs 1-3).

- Depends on nothing outside K/P/L/LP/H/R. Touches the same lines as guidance 9 item 3 (K:388 re-insert, P:112-122 order
  by rowid): land item 3 first or in the same arm, else T1/T8 "newest key" assertions flip on a revert case.
- Guidance 9 item 4 (PUT against Go live) is separate: `fillNow` lengthens the window between the baker's PUT and the
  bundle read by up to 3 s, so item 4's "read the mode again after the insert" matters more once this lands.
- Docs: design/29 section 1.3 ("paced, never while live") gains one sentence: Go live fills the playlist's presentations
  first, at most 3 s, else lists no rows for them. No new warning code: W33 already says it.

## Addenda (read these with the body above)

- Change 2's first snippet (the eager `unscanned` set in `start()`) is superseded by the "Correction" block: use the
  `scanned` flag and the `clean` set.
- One-process hub, exact place for the await: L:876-878 `submitQueued` already returns a Promise and special-cases
  `cmd.k === 'goLive'` for a source with `bundle`. Add an optional `LiveSource.ready?(playlistId): Promise<void>` (L:80
  interface); `librarySource(lib, keys)` implements it as `fillNow(ids of the playlist)` when given a full
  `PrerenderKeys`; in `submitQueued`, for a trusted goLive by playlist id with no `source.bundle` and `source.ready`,
  `return this.goLiveChain = this.goLiveChain.then(() => this.source.ready!(playlistId)).then(() => <the existing
  direct path>)` (keep `goLiveGen`'s check as the bundle path does at L:880, so an End service during the wait
  cancels). The synchronous path L:838-841 (`resolve` inside the command) keeps the no-rows fallback of L:159-160.
- Test T1 as written fails under the corrected Change 2: with the default 120 s delay every presentation is dirty
  until the scan. In T1, T5, T6 first `await hub.prerenderKeys.fillNow([id])` (expect `[]`) to make it clean, then
  run the scenario. Add to T3: `dirty` of a presentation saved AFTER start, before the scan, is true and `fillNow`
  clears it with zero pool calls (its rows carry the right sig: K:388 skips).
- `stop()` (K:274): also resolve nothing new; `fillNow` returns `[]` when stopped, and its race timer is `unref`ed.
- `idle()` (K:288-294) must not count `failed` or the unscanned state as busy (tests await it at :258, :352, :364).
- Not verified (no run): the 3 s default against a real pool on a venue box; `fill` reads pages from disk per slide
  (K:223). A presentation with many changed heavy slides will hit the deadline and fall back to no rows: record the
  count in the `warn` line so the orchestrator can see it in the hub log of the e2e run.
