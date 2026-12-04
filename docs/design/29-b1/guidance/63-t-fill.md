# 63 t-fill: IMPLEMENTATION TICKET. The fill: screenFiles wired, rank order, yields to live, worker read joins the fill

Builds on 39 #1 (a-d), 4 A2, 33. Line numbers at origin/claude/gallant-cray-w126y8 (read 2026-12-04).
State today: `screenFiles` (packages/domain/src/goLive.ts:273) has no caller outside goLive.prerender.test.ts.
`PICTURE_MAX_WIDTH = 1920` is packages/renderer/src/picture-contract.ts:30. VERIFIED: it is NOT re-exported by
packages/renderer/src/index.ts. The output reaches it through apps/output/src/picture-contract.ts (as
picture-decode.ts:7 does); the operator must import the subpath `@ordo/renderer/picture-contract.ts` (package
exports has `"./*": "./src/*"`; apps/operator already depends on @ordo/renderer). Do not add it to the index and do
not copy the number: one constant, and apps/output/src/bounds.test.ts:46 pins it.

## Step 1 (blocking, smallest): wire screenFiles

### 1a. Output: apps/output/src/link-core.ts:1958 (`ensureFiles`)

```ts
// was: for (const f of state.resolved?.files ?? []) files.set(f.hash, f);
// A screen never decodes a picture wider than PICTURE_MAX_WIDTH: the 3840-only files are not fetched (design/29 §1.6).
for (const f of state.resolved ? screenFiles(state.resolved, PICTURE_MAX_WIDTH) : []) files.set(f.hash, f);
```
Imports: `screenFiles` in the `@ordo/domain` block (:19); `PICTURE_MAX_WIDTH` from `./picture-contract.ts` (the
output's own module, T0 owns it: import only, no edit).
Consequences to check, not to change:
- `manifestSig` (:1984) is built from the kept files, so the sig, `manifestFiles`, `cacheProgress.total`,
  `findCorrupt`/verify and the prune keep-set all exclude 3840 files. A complete live fill then PRUNES a 3840 file
  left from an earlier build: wanted (frees the slot), but state it in the commit.
- Media, fonts, logo, holding media, preview media are added after and unaffected. A file that a 1920 row, a medium
  or a font also names stays (screenFiles' `kept`), tested in goLive.prerender.test.ts:398-402.
- A state from an older hub has no `prerenders`: screenFiles returns `[...files]`.
- The link's row choice must also be `size <= PICTURE_MAX_WIDTH` (guidance 33 line 74): if the link ever arms a
  3840 row, the asset worker reads it from the network (asset.worker.ts:346) and step 1 is defeated silently. The
  "zero 3840 GETs" test below must therefore count the WORKER's reads too (e2e, hub request log), not only the fill.

### 1b. Operator: apps/operator/src/core/engine.ts

One private helper next to `fillOwnCache` (:1282), used at every site:
```ts
/** The files this PC keeps for a service: what a screen fetches (no picture wider than a screen decodes). */
private keptFiles(r: Pick<ResolvedPlaylist, 'files' | 'prerenders' | 'media' | 'fonts'>): ManifestFile[] {
  return screenFiles(r, PICTURE_MAX_WIDTH);
}
```

- :1159 `void this.fillOwnCache(this.keptFiles(resolved), resolved.manifestId);`
- :1274 same.
- :915 `files = this.keptFiles(this.resolveLocal(playlistId));` (offline download).
- :889, :900, :905 (offline check): take `const files = this.keptFiles(resolved)` once and use it for `present`,
  `missing` and the `files:` count. Otherwise, after 1b, the check reports every 3840 file as missing forever
  ("12 files missing" with a hash prefix as its name, since `names` has no picture entries) and the operator is told
  the service is not ready offline. This is the easy one to forget: it is a blocker of its own.
- `ownCache.total` (:1297) follows from the argument. `fillingManifest` stays the hub's manifestId (not changed).
  Why the operator need not hold 3840: the output never asks the fallback bus for a hash outside its own manifest
  (fetchBody :1991 is only called for fill files). Guard that with test T3.

### 1c. FOUND WHILE READING: pictures baked during the service are in no fill at all

link-core.ts at this head has NO reader of `resolved.prerenders` or `state.prerendered` (grep is empty): the picture
arm is C1's and not on the branch. `state.prerendered` (live.ts:260, the go-live bake's rows added by
`prerender.add`) names files that are NOT in `resolved.files` (the manifest is frozen at goLive). So when C1 lands,
`ensureFiles` must also add, after :1958:
```ts
for (const r of state.prerendered ?? [])
  if (r.size <= PICTURE_MAX_WIDTH) files.set(r.file, { hash: r.file, bytes: <see below>, mime: 'image/webp' });
```
`PrerenderPicture` carries no bytes/mime: `ManifestFile` needs both (fillStreaming checks sizes via `accepted`).
Either the row gains `bytes` (contract change, guidance 21/7) or the fill accepts an unknown size for these
(check how `acceptedSizes` and `findCorrupt` treat `bytes: 0`). Decide in C1, not here; without it every picture
baked after goLive is a network read by the asset worker on each first show (39 #1d's duplicate, permanently), and
the same `size <= PICTURE_MAX_WIDTH` filter is what keeps T10 green for them. The operator (1b) has the same gap
for the fallback bus: `keptFiles` should take the view's `prerendered` too once the output asks for them.
Test T1b: a live state with `prerendered: [{size:1920,file:Q1080},{size:3840,file:Q4K}]` not in `files` -> the fill
fetches Q1080, never Q4K; adding a row mid-service changes `manifestSig` and the running downloads are joined, not
restarted (Downloads.retain, :2021). Red: drop the loop / drop the size test.

## Step 2: fill rank order (link-core.ts:2031)

Today: fonts 0, `image/*` 1, rest 2; pictures are `image/*` so they compete with media images in manifest order.
New pure function, new file apps/output/src/fill-order.ts (unit-testable without LinkCore):
```ts
/** Fill order: what has no fallback first. A picture has one (the live draw); a media image or a clip has none. */
export function fillOrder(
  files,
  o: { fonts: ReadonlySet<string>; near: ReadonlySet<string>; pictures: ReadonlyMap<string, number> },
): ManifestFile[];
// rank: font 0; media image (image/* and not in pictures) 1; picture in `near` 1; other media (video, audio) 2;
// remaining pictures 3, sorted by pictures.get(hash) (distance in cues from the live position, wrapping forward).
// Stable within a rank (manifest order).
```
Inputs built in `ensureFiles`: `pictures` = hash -> cue distance for every `resolved.prerenders` row with
`size <= PICTURE_MAX_WIDTH` whose file is NOT also a medium/font file (a shared hash ranks as media);
`near` = picture files of the live cue and the next 3 cues. Rows in the state are `PrerenderPicture
{ presentationId, slideId, key, size, file }` with `file` the content hash (packages/domain/src/live.ts:31-37):
map `presentationId + slideId` -> first cue
index with that slide in the resolved playlist, with the lookup the link already uses to arm a picture (do not
write a second one). A slide used in several cues takes its smallest forward distance. Pass through `fill(files, fontHashes, sig, live, order)`.
Do NOT put the live position in `manifestSig`: a GO must not restart the fill. The order is computed when a fill
starts; a later re-rank is step 3's job (the gate), not a new fill. Idle (no live cue): distance = playlist order.

## Step 3: the fill yields to live work

apps/output/src/opfs.ts `fillStreaming` options (:268): add
```ts
/** Called before a file's download starts; the fill waits for it. Lets live work go first. */
gate?: (f: ManifestFile) => Promise<void> | void;
```
awaited in the worker loop just before :327/:339 (after the `has`/size check, so present files are never gated;
check `opts.signal?.aborted` again after the await). In link-core `fill` (:2050) pass
```ts
gate: (f) => (pictureHashes.has(f.hash) && !near.has(f.hash) ? this.liveQuiet() : undefined),
```
`liveQuiet()`: resolves at once when no live-role asset job is in `assetInflight` (role map at :223) and
`clock.now() >= lastGoAt + FILL_YIELD_MS`; otherwise a promise resolved from `onAsset` (:2352) when the last live job
answers, or by a timer at `lastGoAt + FILL_YIELD_MS`. `const FILL_YIELD_MS = 400` next to :121 (one number; the
same 400 ms as the owner's Q123.a in-flight bound, apps/output/src/picture-contract.ts:49, so a GO's own draw is
over or already judged late; a plain link constant, NOT a new entry in the frozen contract file). Only NOT-yet-started rank-3 picture downloads wait:
running downloads are never paused or aborted (an abort wastes bytes and `Downloads.run` is shared), and fonts, media
and near pictures never wait. Must have a ceiling: the gate also resolves after `FILL_YIELD_MAX_MS = 5000` so rapid
GOs (one every 300 ms) cannot starve the fill for a whole song; and it resolves on `ac.signal` abort.
Health: count `fillYields` in the diagnostics line (`cache: n/m files in t ms, k yields`).

## Step 4: the asset worker's network read joins the fill's download

asset.worker.ts:341-357 `readFile`: OPFS miss -> its own `fetch` of the same hash the link is streaming into OPFS.
Protocol: packages/renderer/src/messages.ts, `ToAsset` :250 and `FromAsset` :304 (a contract file: the two members
go through the orchestrator as one additive change; both sides ignore an unknown `t`, check the default branches):
- FromAsset: `{ t: 'want'; hash: string; n: number }`
- ToAsset: `{ t: 'wanted'; n: number; stored: boolean }`
  Link (`onAsset`): `if (this.downloads.has(hash)) this.downloads.run(hash, <never called: joins>)` ... simpler and
  safe: keep a `Map<hash, Promise<Outcome>>` view via a new `Downloads.wait(hash): Promise<Outcome> | undefined`
  (opfs.ts:208, returns the in-flight promise, starts nothing). If undefined, answer `stored:false` at once. Else
  answer when it settles, `stored` = outcome ok. If the hash is queued but not started (gated, step 3), mark it
  `near` so the gate lets it through and answer `stored:false` at once (the worker fetches; `Downloads.has` at :327
  is false so the fill may later download it again: accept, count it).
  Worker: on OPFS miss post `want`, await the answer raced with `JOIN_WAIT_MS = 100` (inside the 150 ms picture
  clock: a join must never turn a would-be hit into a stand-in); `stored:true` -> `store.get(hash)` (source 'opfs');
  otherwise, or on timeout, the existing fetch. A worker restart or a link without the handler: timeout -> fetch, so
  old/new pairs stay compatible. Trace: `source: 'network'` picture reads counted (39 #1d), plus `joined`.

## Tests (each with its red-first mutation)

T1 apps/output/src/link-core.test.ts, "the fill fetches no file only a 3840 row names (zero 3840 GETs)".
Setup: `setup({ fetchNetwork: async (h) => { got.push(h); return new Blob([bytes(h)]); } })`; live state whose
`resolved` has media M, font F, prerenders `[{file:P4K,size:3840},{file:P1080,size:1920}]` and `files` listing all
four; run the fill to completion. Assert `got` has P1080, M, F and `not.toContain(P4K)`; `cacheProgress.total`
is 3; `store.has(P4K)` false. Second case: P4K pre-seeded in the store, complete live fill -> pruned.
Third: a hash both a 3840 row and a medium name IS fetched. Red: revert :1958.
T2 apps/operator/test/engine.test.ts (and apps/operator/test/cacheCheck.test.ts for the offline check), "the operator's fill and the
offline download fetch no 3840-only file, and the offline check does not call it missing". Stub `fetch`, record
URLs; assert no URL ends in P4K for: goLive welcome (:1274), afterChange (:1159), offlineDownload (:915); and
`offlineCheck` after a full download returns `missing: []`, `files: 3`. Red: revert each site in turn (four
mutations; the :889-905 one is caught only by the `missing: []` assertion).
T3 link-core.test.ts, "on the fallback bus the output asks the operator for no 3840 file": `link.bus='fallback'`,
fake `fallback.requestFile` records hashes; assert P4K never asked. Red: revert :1958.
T4 apps/output/src/fill-order.test.ts: (a) fonts, media images, near pictures, video, far pictures in that order;
(b) far pictures ordered from the live position forward, wrapping; (c) a hash shared by a medium and a picture
ranks as media; (d) stable within a rank; (e) no prerenders -> today's order exactly (regression pin).
Red: return rank 1 for every `image/*`.
T5 link-core.test.ts, "a GO does not restart the fill": start a fill, GO to another cue, assert `fillStreaming`'s
fetch count has no repeats and `manifestSig` unchanged. Red: add the live cue to the sig.
T6 apps/output/src/opfs.test.ts, "fillStreaming waits at the gate before a download, never for a stored file":
gate promise held -> fetch not called for that file, called for ungated ones; stored file -> gate not called;
abort while gated -> returns, no fetch. Red: call the gate after the fetch.
T7 link-core.test.ts (fake clock), "far picture downloads wait while a live job is drawing, and no longer than
5 s": live job in flight -> far picture fetch not started, media fetch started; job answers + 400 ms -> started;
with GOs every 300 ms for 6 s -> started by 5 s. Red: `liveQuiet` returns undefined; second red: remove the cap.
T8 asset.worker.test.ts, "a read of a file the fill is downloading joins it: one GET": link answers
`wanted stored:true` after the store is written -> worker `fetch` not called, source 'opfs'. And "no answer in
100 ms -> the worker fetches" (source 'network'). Red: drop the `want` post (fetch count 1 -> fails first test);
second red: remove the timeout (second test hangs/fails).
T9 link-core.test.ts, "want: in flight -> answered when stored; unknown hash -> stored:false at once".
T10 e2e (blocking, guidance 39 item 1): e2e/pictures-fill.spec.ts, seeded pictured service (e2e/prerender-seed.ts),
one output page + one operator page, go live, step through every cue, wait for both fills complete. The hub's
own request log is off (apps/hub/src/http.ts:118 `disableRequestLogging: true`; the `onRequest` hook at :142 is
access control), so count in the test: Playwright `context.on('request')` on BOTH browser contexts covers page
and worker fetches (set `serviceWorkers: 'block'` as the other specs do; confirm worker requests are reported for
the output's dedicated workers in this Playwright version, else add a test-only counter behind the existing
e2e hub switch, never a product log); assert zero `GET /files/<hash>` for every hash in `files` minus `screenFiles(resolved, 1920)`, and
that set is non-empty (else the test proves nothing: assert `only3840.length > 0` first). Red: revert 1a (output
GETs appear) and, separately, 1b (operator GETs appear): the assertion message must name the client (user agent
or session) so the two reds are distinguishable.

## Order and dependencies

1. Step 1a + T1, T3. 2. Step 1b + T2. 3. T10 (needs 1a, 1b, and the row-pick `size <= PICTURE_MAX_WIDTH` from C1;
   if 33's "hub bakes no 3840" lands first, T10's `only3840.length > 0` precondition fails: then keep T1/T2 with
   synthetic rows as the guard and make T10 assert the manifest has no row wider than 1920 instead).
2. Step 2 + T4, T5 (independent of 3-4). 5. Step 3 + T6, T7 (needs step 2's `pictures`/`near` sets).
3. Step 4 + T8, T9 (needs step 3's gate only for the "queued, not started" case; can ship without it).
   Steps 1 are release-blocking; 2-4 are each a separate commit and each can be dropped without breaking the others.
   Phones (39 table): the operate-role fill guard is role only; 1b covers it (a phone that fills now skips 3840 too).
