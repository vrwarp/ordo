# 9. Hub and domain picture logic: findings (advisor, read-only)

Read on origin/claude/gallant-cray-w126y8 by code reading only; nothing was run. Line numbers are of that branch.
Files: apps/hub/src/prerenders.ts (P), prerenderkeys.ts (K), library.ts, routes.ts, hubevents.ts, libproc.ts,
store.ts, collect.ts; packages/domain/src/goLive.ts (G), prerender.ts; packages/live-state/src/index.ts.
Ranked by (chance on a Sunday) x (wrong pixels or silent late flip).

## 1. HIGH. Key rows lag font and media changes; goLive serves the old picture as the slide's OWN

- K:36 `KEYS_START_DELAY_MS = 120_000`, K:38 debounce 300 ms, K:378-396 `fill` one slide at a time (pool call + 5 ms),
  K:353/364 never while live, queue in memory only. P:398 `goLive` and P:125 `keySet` trust the rows as they are.
- Scenario A: operator replaces a picture file (or uploads a font) and presses Go live before `fill` reaches that
  presentation (300 ms + every queued presentation before it; a font or media change queues ALL of them, K:317).
  The newest row is still the old key, so the old picture (old photo, old font) is listed as current: no `standby`, no
  W33/W39. `fill` is then held for the whole service (K:392), so it stays wrong until End service.
- Scenario B: the hub restarts with the queue non-empty (or the change happened while ORDO_PRERENDER=off, K:301 drops
  it). For 120 s plus the scan, every stale row is served as current.
- Fix: (a) `PrerenderKeys.dirty(id)` = pending, queued or running; goLive (live.ts:159-160 and the libproc bundle) either
  awaits `fillNow(ids of the playlist)` or lists no rows for a dirty presentation (W33, drawn live: late but right).
  (b) at start with the switch on, everything is dirty until `scanAll` has run; run it before the first goLive, not at 120 s.

## 2. HIGH. A slide with only a 3840 row counts as pictured; the screens have nothing and nobody is told

- G:627-643 sets `pictured = true` for a row of ANY size; G:666 raises W33 only when `!pictured`. `screenFiles(…, 1920)`
  (G:273-279) then drops the 3840 file, so a screen has no picture of the slide.
- Scenario: the two sizes are two separate PUTs (P:649). The baker dies, gets 507 `budget` or 503 between them, or uploads
  3840 first and Go live lands in between. Result: the heavy slide is drawn live (the late flip B1 exists to remove), with no
  W33 line.
- Same hole at the cap: G:630 `PRERENDERS_MAX` breaks mid-slide and P:427 lists 3840 before 1920, so the last slide under
  the cap keeps 3840 and loses 1920.
- Fix: `pictured` only for a row with `size <= 1920`; list `[1920, 3840]` in P:427. Test: a 3840-only slide gives W33.

## 3. HIGH. "Newest row wins" breaks on a revert (A -> B -> A) and on a clock step

- P:112-122 `currentRows` orders by `created_at DESC, rowid DESC`. K:388 skips a slide whose sig already has a row,
  and `addKeys` is INSERT OR IGNORE (P:161).
- Scenario: a font is uploaded (key B added beside A), then deleted (or a picture file is replaced, then the original put
  back). The sig is A's again, the A row exists, `fill` skips it, B stays newest.
  - If B was baked: the picture made with the removed font or the replaced photo is served as OWN, until the next save.
  - If B was not baked: A's correct picture is marked `standby` (false W39), and during a service a PUT of A is dropped
    by the reducer (A is not in `prerenderKeys`).
- Same effect when the hub clock steps back (a box without RTC, NTP correction): a row added later gets a smaller
  `created_at` and loses to the old key.
- Also: a new sig that maps to an existing key (the sig covers more than the key: every fallback face, K:170, and stand-in
  fields) is ignored by P:161, so that slide is recomputed by the pool on every font or media burst, forever.
- Fix: in `fill`, when the sig-matching row is not the slide's newest at this rev, re-insert it (delete + insert);
  make `addKeys` an upsert that updates sig; order `currentRows` by `rowid DESC` alone (insertion order, no clock).
  Test: ON4 extended with "font deleted again -> key A is the slide's key, A's picture is not a stand-by".

## 4. MEDIUM-HIGH. PUT against Go live: a picture stored in the window is never announced

- P:677 reads `live` once, before `await this.store.receive` (P:697, up to 32 MiB over Wi-Fi). P:750 announces only if
  that early `live` was true. P:692-696: once live, an existing row answers `dropped: true` with no announcement.
- Scenario: the go-live bake uploads slide N; Go live resolves during the upload (the bundle has no row yet); the
  insert lands with `live === false`, so no `prerender.add`. Every retry during the service gets `dropped: true`. The
  slide is drawn live for the whole service with W33 standing, though the hub has its picture. Likely exactly at Go.
- Fix: read the mode again after the insert; and in the `existing && live` branch, when the key is current and the
  presentation locked, announce the existing row (hubevents.ts skips it when `resolved.prerenders` or `state.prerendered`
  already holds the same slide, key, size and file, so no seq is spent). Or reconcile on idle -> live: compare
  `index.goLive(id)` with `resolved.prerenders` for the locked presentations and announce what is missing.
- Reverse race (live at P:677, End service during the upload) is harmless: hubevents.ts:28 drops it.

## 5. MEDIUM. A key shared by duplicate slides is announced for one slide only

- The key has no slide id (domain prerender.ts:796-834: the drawn part's digest), so a duplicated slide shares key and
  stand-by id. P:206-216 `keyInfo` returns ONE slide (`ORDER BY rev DESC LIMIT 1`, arbitrary among slides of a rev), and
  P:753 announces that one. live-state index.ts:225 keys `prerendered` by slide.
- Scenario: a heavy slide used twice, baked during the service: one copy flips to the picture, the other stays live.
  The goLive listing itself is right (P:429 matches by key per slide).
- Fix: announce for every slide of the current rev that has the key.

## 6. MEDIUM. Replacing or dropping a file a just-started service names

- P:742-744 `replacePicture` then `release(old)`; store.ts:380-387 deletes the file when no DB row names it. A running
  service's `resolved.files` is not a reference.
- Scenario: idle at P:677, operate role, existing row, different bytes (a re-bake); Go live resolves during the upload
  naming the OLD hash; the replacement deletes that file. Screens that have not cached it get 404 for a listed
  picture. Whether they then draw live is the link's business (C1); there is no line for the operator.
- Same exposure in the two-process hub: libproc.ts:188-193, `mode()` is `locks.mode` while `known()` is false (a
  restarted library before the supervisor's first word). `put` never asks `known()`, so during a service it accepts
  any presentation's picture, replaces and releases files, and announces nothing.
- Fix: `put` refuses 503 `paused_during_service` while `!known()`; a replacement checks the mode again after the upload
  and, if live, keeps the old file (no replace during a service, as P:693 intends).
- DELETE (routes.ts:1453) is guarded by `assertPresentationUnlocked`: fine. Budget drops (P:481-498) exclude every
  current-rev key and stand-by: fine for a running service.

## 7. MEDIUM. A save racing a font or media change can write a stale key as the new revision's only key

- K:100-129 `keysFor` plans the sigs, then awaits the pool (seconds for a big deck); routes.ts:743/761 save after it.
- Scenario: a font or media change lands during that await. `fill` adds the fresh key at the OLD rev; the save then writes
  the stale key (stale sig) at the new rev. Nothing queues the presentation again (K:322 `lacksRows` sees a row).
  The stale picture is served as OWN until the next change or the restart scan.
- Fix: a generation counter bumped at K:305-308; `keysFor` returns the one it planned with; after the save, if it
  moved, `later([id])`. With item 1's `dirty`, goLive also holds back meanwhile.

## 8. LOW-MEDIUM. Mixed rows per slide across sizes

- P:427-435 picks per size on its own: 3840 may be the own key while 1920 is a stand-by of an older key. Screens (<= 1920)
  show the stand-by. Any "is this slide a stand-by" test (W39, the operator's card) must look at the <= 1920 row.
- P:431 takes the newest-created stand-by among all old keys, not the nearest one; a late bake of an older key wins over a
  newer key's picture. Cosmetic.

## 9. LOW. Budget and bookkeeping

- P:487-489 `freed` is per row: two droppable rows naming one file each count 0, so the budget can refuse (507, drawn
  live) although dropping both would free the bytes.
- P:709 then P:745: two concurrent PUTs both pass the check; the budget can be passed by one picture.
- db.ts:231 `prerender_failures(key PRIMARY KEY)` has no presentation: a copied presentation shares keys, so P:314 and
  P:523-528 clear the other presentation's failure, and one failure shows in both listings.
- P:338 `listing` returns the keys of every kept revision without saying which are current; a baker that bakes all it
  lists spends budget on superseded keys, which P:481 then drops first.
- golive-worker.ts cached copy: its rows may name files since replaced or dropped. I did not verify that G:627 `list`
  rejects them offline (G:665 says there is no index then). Worth one test.

## Checked and found sound

- `prerender.add` of a superseded key during a service: `put` accepts it (P:197 any current-rev row) but hubevents.ts:28
  and the reducer drop it (`resolved.prerenderKeys` holds the newest only). No stale picture.
- Unclaimed collection: P:465 is conditional in one statement; collect.ts:164 prunes key rows with their revisions.
- Insert race of two first uploads (P:745): the first wins, the second's file is released only if unnamed.
- Stand-by id: same key means same source means same stand-by id; no cross-slide leak beyond identical drawn content.
- Switch: config.ts:180-191 off gives `store: false` (PUT 503 `prerender_off`, no rows, no key set, no W33);
  routes.ts:569 /health and :664 /capabilities read the same config. Domain `PRERENDER_ON` is still false
  (prerender.ts:43): 'auto' hubs are off until the flip commit.
- Picture bytes are served by content hash, so one URL can never return another key's bytes; staleness is only in
  which row is listed (items 1, 3, 7). I found no picture-specific GET route.

## Tests worth adding first (all hub-level, no e2e)

1. 3840-only slide -> W33 (item 2). 2. font added then removed -> original key current, not stand-by (item 3).
2. PUT whose upload spans Go live -> announced, or reconciled (item 4). 4. media replaced, goLive before `fill` -> no
   stale own row (item 1). 5. duplicate slide baked during a service -> both slides in `state.prerendered` (item 5).
