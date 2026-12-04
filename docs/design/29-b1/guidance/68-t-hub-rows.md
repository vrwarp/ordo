# 68. TICKET t-hub-rows: hub picture rows (prerenders.ts) — sizes, row order, upsert, put/announce races, DELETE

Read-only advice; nothing run. Lines are of origin/claude/gallant-cray-w126y8.
P = apps/hub/src/prerenders.ts, K = apps/hub/src/prerenderkeys.ts, R = apps/hub/src/routes.ts,
T = apps/hub/test/prerenders.test.ts. Builds on guidance 9 items 2-6, 11 H2, 33 (option b).
Not verified (no time): the primary key of `prerender_keys` in the schema; step 3 assumes a UNIQUE/PK over
(presentation_id, rev, slide_id, key) on a rowid table (P:116 already reads `k.rowid`, so it is not WITHOUT ROWID).
Check db.ts before coding step 3.

## Order

1 (constant) -> 2 (rowid order) -> 3 (upsert + fill) -> 4 (put recheck, announce existing, no replace when live,
`known()`) -> 5 (duplicate slides; needs 4's `announce` helper) -> 6 (DELETE). 1, 2, 6 are independent one-liners;
3 depends on 2; 5 depends on 4. One commit each, test red first.

## 1. `GOLIVE_PICTURE_SIZES = [1920]` (guidance 33 b, 9 item 2)

- P:23 after `PICTURE_SIZES` add:

  ```ts
  /** The sizes a goLive lists and a running service is told of. 3840 is stored but not listed until a screen draws it. */
  export const GOLIVE_PICTURE_SIZES: readonly number[] = [1920];
  ```
- P:407 `size IN (3840, 1920)` -> `size IN (${GOLIVE_PICTURE_SIZES.join(',')})` (constant numbers, no user input).
- P:427 `for (const size of [3840, 1920] as const)` -> `for (const size of GOLIVE_PICTURE_SIZES as readonly (3840 | 1920)[])`.
- P:750 `if (live && (size === 3840 || size === 1920))` -> `GOLIVE_PICTURE_SIZES.includes(size)` (inside the
  `announce` helper of step 4). P:555 `Accepted.size` stays `3840 | 1920` (the event schema is frozen; do not narrow).
- P:393-396 doc comment: "per slide and size (1920: GOLIVE_PICTURE_SIZES)".
- Stored rows untouched: PUT of 3840 still 201, listing still shows `sizes: [1920, 3840]`, budget counts it.
- Tests:
  - T, describe PP4, new `it('lists and announces only the 1920 picture: a 3840 one is stored and stays out of the service')`:
    `setup()`, PUT 3840 (`makePng(3840, 2160)`) idle -> 201; `hub.lib.prerenderIndex.goLive(p.id, h => hub.lib.getFile(h)).rows`
    is `[]` and `.keys` is `[key]`; go live (as T:386-390); PUT... (3840 exists -> dropped) so use a second slide/key or PUT
    3840 only after go live: 201 and `seen` is `[]`; then PUT 1920 -> `seen` has one entry of size 1920.
    Red-first: with `[3840, 1920]` restored the first assertion gets a 3840 row.
  - apps/hub/test/prerender-on.test.ts ON2 expects rows 3840+1920: change to 1920 only (find `3840` in that file and in
    prerender-golive.test.ts, golive-worker.test.ts, demo-vm-prerender.test.ts; each expectation of a listed 3840 row
    becomes "stored, not listed").
  - Domain W33 follow-on (guidance 9 item 2) is then right by construction; keep the domain guard `size <= 1920` as a
    second guard (other ticket).

## 2. `currentRows` by insertion order, no clock (guidance 9 item 3)

- P:116 `ORDER BY k.slide_id, k.created_at DESC, k.rowid DESC` -> `ORDER BY k.slide_id, k.rowid DESC`.
- P:107 comment: "NEWEST row = the last inserted (rowid), never the clock".
- Test: new file apps/hub/test/prerender-rows.test.ts (index only, fast):
  `it('takes the last inserted row as the slide's key when the clock stepped back')`: `setup()`-like hub; insert by SQL
  a second row for the same (presentation, rev, slide) with key `'b'.repeat(64)` and `created_at = 1` (older than the
  first); expect `hub.lib.prerenderIndex.keySet(p.id)` toEqual `['b'.repeat(64)]`.
  Red-first: the current ORDER BY returns the old key.

## 3. `addKeys` puts the row last again (revert A -> B -> A) (guidance 9 item 3)

- P:159-167: `INSERT OR IGNORE` -> `INSERT OR REPLACE`. On the unique conflict SQLite deletes the old row and inserts a
  new one with a new, largest rowid: the re-added key is the slide's newest, and its `sig` and `standby_id` are the
  new ones (ends the "recomputed on every burst forever" case). Comment: "a key added again becomes the slide's
  newest". If the table turns out to have an explicit INTEGER PRIMARY KEY id or foreign keys ON DELETE, use instead
  `DELETE ... WHERE presentation_id=? AND rev=? AND slide_id=? AND key=?` then plain INSERT in the same transaction.
- New index method after P:156:

  ```ts
  /** The newest row of one slide at a revision (currentRows' order). */
  newestKeyRow(presentationId: string, rev: number, slideId: string): KeyRow | undefined {
    const r = this.db.prepare(`SELECT slide_id, key, standby_id, sig FROM prerender_keys
      WHERE presentation_id = ? AND rev = ? AND slide_id = ? ORDER BY rowid DESC LIMIT 1`).get(presentationId, rev, slideId) as ...;
    return r && { slideId: r.slide_id, key: r.key, standbyId: r.standby_id, sig: r.sig };
  }
  ```
- K:388 `if (idx.keysAt(id, p.rev).some((r) => r.slideId === slide.id && r.sig === w.sig)) continue;` ->
  `if (idx.newestKeyRow(id, p.rev, slide.id)?.sig === w.sig) continue;` (skip only when the NEWEST row has the sig;
  an older row with the sig is recomputed and re-put last). Also removes a full `keysAt` read per slide.
- Check every other `addKeys` caller (grep `addKeys(` in K and library.ts): a save writes a new rev, no conflict, same
  result. If a caller re-adds ALL rows of a rev in slide order, REPLACE keeps per-slide order: fine.
- Tests:
  - prerender-rows.test.ts `it('a key added again is the slide's key again (A, B, A)')`: `addKeys(id, rev, [A])`,
    `[B]`, `[A]` (same slide, sig a/b/a) -> `keySet` is `[A]`; put a 1920 picture row for A and for B ->
    `goLive(...).rows` has one row, key A, no `standby`. Red-first: `OR IGNORE` gives `[B]` and (B's picture as OWN).
  - apps/hub/test/prerender-keys.test.ts ON4, extend: "font uploaded -> key B; font deleted again -> wait for fill ->
    key A is the slide's key, A's picture is listed without `standby`". Red-first: K:388 unchanged skips the slide.
  - `it('the same key with a new sig is recorded once and not recomputed')`: addKeys A sig s1, then A sig s2 ->
    `keysAt` has one row with sig s2. Red-first: IGNORE keeps s1.

## 4. `put`: mode read again after the upload; announce what is stored; no replacement in a service (9 items 4, 6)

- New private helper in `PrerenderStore` (replaces P:750-757):

  ```ts
  /** Tell the running service of a stored picture, if the key is one of its locked presentation's current keys. */
  private announce(presentationId: string, key: string, size: number, file: FileRef): void {
    if (!GOLIVE_PICTURE_SIZES.includes(size) || !this.serves(presentationId, key)) return;
    for (const slideId of this.lib.prerenderIndex.slidesOfCurrentKey(presentationId, key))   // step 5
      for (const fn of this.accepted) { try { fn({ presentationId, slideId, key, size: size as 1920, file }); } catch (e) { ...warn as P:755 } }
  }
  private serves(presentationId: string, key: string): boolean {
    return this.live.mode() === 'live' && this.live.locks().presentations.has(presentationId)
      && this.lib.prerenderIndex.isCurrentKey(presentationId, key);
  }
  ```
- P:677 before it, add (guidance 9 item 6, two-process hub): `if (!this.live.known()) return refuse(503 paused_during_service, retryAfterS: PAUSED_RETRY_S)`.
  Check liveview.ts:10 `known()` is true in the one-process hub and in the tests' default hub, else every test PUT breaks.
- P:693-696 (existing row, live or not operate): before `return`, when `live`:
  `const f = this.lib.getFile(existing.hash); if (f) this.announce(presentationId, key, size, f);`
  (hubevents/reducer already drop a repeat of the same slide, key, size, file; confirm in packages/live-state that an
  identical `prerender.add` spends no seq: if it does, guard here with a small Set of `${id}|${key}|${size}|${hash}`
  cleared when `mode()` is idle).
- After P:704 (header checked) and again just before P:742, the second read:

  ```ts
  const liveNow = this.live.mode() === 'live';
  if (liveNow && !this.serves(presentationId, key)) throw paused_during_service (503, retryAfterS);   // went live for another playlist
  const now = idx.picture(presentationId, key, size);          // re-read: `existing` is from before the upload
  if (now && (liveNow || ctx.role !== 'operate' || now.hash === r.hash)) {
    await discard();
    if (liveNow) { const f = this.lib.getFile(now.hash); if (f) this.announce(presentationId, key, size, f); }
    return { status: 200, body: { dropped: true, hash: now.hash } };
  }
  ```

  So a replacement that began idle and finishes live keeps the OLD file (the goLive bundle names it): no 404.
  Use `now` (not `existing`) for `checkBudget(..., now)`, `replacePicture` and the status at P:759.
- P:749-757 -> `this.healthAt = 0; this.announce(presentationId, key, size, ref);` (no `live &&`: `announce` reads the
  mode now). No `await` may stand between the second mode read and `replacePicture`/`insertPicture` except
  `checkBudget` and `store.put`; so do the `liveNow`/`now` block AFTER `store.put` (P:722), directly before P:742
  (then on the dropped path call `this.release(r.hash)` as P:746 does, not `discard()`), and keep the block
  synchronous through the insert. That closes the window fully in the one-process hub; in the two-process hub a
  lag of one IPC message remains (accept it; the announce-existing branch heals it on the baker's retry).
- Tests (T, new describe 'a picture against Go live'); gate the upload with a held stream: PUT through
  `hub.prerenders.put(id, key, 1920, readable, { role: 'operate' })` with a `PassThrough` you end after going live:
  - `it('announces a picture whose upload began before Go live and ended after')`: start put (do not end stream),
    POST goLive, end stream -> 201 and `seen` has `{ key, size: 1920 }`; `hub.live.state.prerendered` holds the slide.
    Red-first: restore `live &&` from the first read: `seen` is `[]`.
  - `it('answers a retry during the service with the stored picture and tells the service')`: idle PUT 1920 -> 201;
    go live with a bundle... (the bundle already lists it, so instead:) insert the picture row by `insertPicture`
    after goLive without announcing, then PUT -> 200 `dropped: true` and `seen` has it. Red-first: remove the
    announce in the existing branch.
  - `it('keeps the picture a just-started service names: a replacement that ends after Go live is dropped')`:
    idle PUT 1920 bytes X (edit), start operate PUT bytes Y held, go live, end -> 200 `dropped: true, hash: X`;
    `GET /files/X` (the route the screens use) still 200; `picRows` hash is X; no file Y left
    (`hub.lib.getFile(Y)` undefined). Red-first: use the early `existing`/`live`: row becomes Y, X is 404.
  - `it('refuses 503 when the service that started during the upload is another playlist's')`: held PUT for q, go
    live with p only, end -> 503 `paused_during_service`, no row for q, temp file gone.
  - `it('refuses 503 while the library does not yet know the service state')`: build `PrerenderStore` with a stub
    LiveView `{ known: () => false, mode: () => 'idle', locks }` -> 503. Red-first: remove the guard.

## 5. A key two slides share is announced for both (guidance 9 item 5)

- New index method after P:203:

  ```ts
  /** The slides of the current revision that have this key (a duplicated slide shares it). */
  slidesOfCurrentKey(presentationId: string, key: string): string[] {
    return (this.db.prepare(`SELECT DISTINCT k.slide_id FROM prerender_keys k JOIN presentations p ON p.id = k.presentation_id AND p.rev = k.rev
      WHERE k.presentation_id = ? AND k.key = ? ORDER BY k.slide_id`).all(presentationId, key) as { slide_id: string }[]).map((r) => r.slide_id);
  }
  ```

  Stricter and better: only slides whose NEWEST row is the key: `this.currentRows(presentationId).filter(r => r.key === key).map(r => r.slide_id)`
  (use this; `isCurrentKey` at P:197-203 has the same looseness: an older key of a slide at the current rev passes
  the live gate at P:680. Change `isCurrentKey` to `this.keySet(id).includes(key)`? No: P:108 wants a bake begun
  before a font change to still land. Leave `isCurrentKey`, filter only the announcement.)
- Used by `announce` (step 4). `keyInfo` (P:206) stays for the stored row's `slideId`; make it deterministic:
  `ORDER BY rev DESC, slide_id LIMIT 1` (as `listing` P:352 does).
- Test (T, describe PA1): `it('tells the service of a shared picture for every slide that has the key')`:
  presentation with the same `fullOf().standIn` twice under two slide ids (same drawn part -> same key; assert
  `keysOf(p.id)` has length 1 and two key rows), go live, PUT 1920 -> `seen` has two entries with both slide ids and
  `hub.live.state.prerendered` has both. Red-first: announce `info.slideId` only -> one entry.

## 6. DELETE validation (guidance 11 H2)

- R:1453-1459:

  ```ts
  const { id, key } = params(req);
  if (!KEY_RE.test(key!)) throw badRequest('key is 64 hex characters', 'bad_key');
  const raw = (req.query as Record<string, unknown>).size;
  const size = raw === undefined ? undefined : Number(raw);
  if (size !== undefined && !PICTURE_SIZES[size]) throw badRequest('size is 3840, 1920 or 640', 'bad_size');
  assertPresentationUnlocked(id!);
  await hub.prerenders.remove(id!, key!, size);
  ```

  (`size=abc` -> NaN -> today deletes nothing silently and answers 204; `size=` -> 0 the same.) Import
  `PICTURE_SIZES` from P. Validation before the lock check so a malformed call is 400 in both modes; if the existing
  PP6 423 test sends a valid key it is unaffected.
- Also P:314 `DELETE FROM prerender_failures WHERE key = ?` runs for ANY key string, with no presentation: a caller
  with edit on one presentation clears another presentation's failure of the same key (keys are content digests, so
  only for identical slides: harmless, but) guard it: run it only `if (this.hasKey(presentationId, key))`, and only
  when `size === undefined` or no row of the key remains.
- R:1460-1466 `/failed`: add the same `KEY_RE` check (P:778 already answers 409 for an unknown key; fine either way).
- Tests (T, describe PP6): `it('refuses a malformed key or size on "Make picture again" and deletes nothing')`:
  PUT 640 + 1920; `DELETE ...?size=abc` -> 400 `bad_size`; `?size=100` -> 400; key `'zz'` -> 400 `bad_key`;
  `picRows` still 2; then `?size=640` -> 204 and one row left; no size -> 204 and none. Red-first: current code
  answers 204 to `size=abc`.
  `it('leaves another presentation's failure alone')`: two presentations with the same slide (same key), POST failed
  on A... failures are keyed by key only (one row), so assert instead: DELETE on a presentation that does NOT have
  the key leaves the failure row. Red-first: remove the `hasKey` guard.

## Risks to watch

- Step 1 changes the manifest for services with pictures: grep tests for `size: 3840` in goLive expectations.
- Step 3 with `OR REPLACE`: if `prerender_keys` has triggers or a second unique index, REPLACE may delete more than
  the one row; read the DDL first.
- Step 4: every early `return`/`throw` after `store.receive` must remove the temp file (`discard`) or release the
  stored file (`release(r.hash)` after `store.put`); PP3b (T:146) is the leak test, run it after the change.
- Do not narrow `Accepted.size` or the event schema (contract freeze, guidance 21).

## Verified after the first draft (overrides the "not verified" notes above)

- db.ts:217-222: `prerender_keys` PRIMARY KEY (presentation_id, rev, slide_id, key), a rowid table, two plain indexes,
  no trigger, no foreign key. `INSERT OR REPLACE` in step 3 is safe and gives the re-added row the largest rowid.
- `addKeys(` has ONE caller: K:390 (`fill`). A save's rows are written elsewhere (library.ts save path, plain insert
  for a new rev), so step 3 changes only the fill path.
- REQUIRED for step 4's "announce the existing row": the reducer does NOT skip a repeat.
  packages/live-state/src/index.ts:222-233 filters the same (presentation, slide, key, size) out and appends it again,
  and apps/hub/src/hubevents.ts:28-31 calls `live.apply(e)`, so every baker retry during a service would spend a seq
  and a journal row. Guidance 9 item 4 said hubevents skips it; it does not. Add in hubevents.ts after :29:

  ```ts
  const has = (l?: readonly { presentationId?: string; slideId: string; key: string; size: number; file: unknown }[]) => ...
  if (s.prerendered?.some((p) => p.presentationId === e.presentationId && p.slideId === e.slideId && p.key === e.key
        && p.size === e.size && p.file === e.file)) return undefined;
  if (s.resolved.prerenders?.[e.presentationId]?.some((r) => r.slideId === e.slideId && r.key === e.key
        && r.size === e.size && r.file.hash === e.file && !r.standby)) return undefined;
  ```

  (the event's `file` is a string, index.ts:1079; a `resolved` row's is a FileRef: compare the hash. Check the exact
  field shapes before writing.) Do it in hubevents.ts, not in the reducer (the reducer is contract-frozen and replays
  old journals).
  Test (T, describe PA1): `it('spends no seq on a picture the service already has')`: go live with a 1920 picture
  stored before (listed in `resolved.prerenders`); PUT the same key and size again -> 200 dropped; `hub.live.state.seq`
  unchanged and `prerendered` empty; then announce a picture twice through `applyHubEvent` -> second returns undefined.
  Red-first: without the guard the seq moves by one each time.
- `known()` is declared at liveview.ts:10 and read only in collect.ts:655 today; before adding the step 4 guard, read
  its one-process implementation (must be constant true) so the default test hub is unaffected.
- Order amended: the hubevents guard lands BEFORE step 4's announce-existing branch (same commit or the one before).
