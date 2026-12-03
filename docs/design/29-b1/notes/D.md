# Track D notes (B1 rebuild): hub, domain, operator gate, demo, docs; the flip prepared

Worktree /home/user/wt/D, branch b1r/D from origin/claude/gallant-cray-w126y8 (14a1c07). Owner answer in force for this
track: Q120 "one switch for all": the demo VM hub follows PRERENDER_ON like every hub (on after the flip).

## D2 manifest: a screen skips the files only a 3840 row names (`screenFiles`)

Audit (read on main): the link fills EVERY file of `state.resolved.files` (apps/output/src/link-core.ts ~1958-1988:
`for (const f of state.resolved?.files ?? []) files.set(f.hash, f)` then `fill(this.manifestFiles, ...)`), and goLive puts
both picture sizes of every listed row into `files` (packages/domain/src/goLive.ts geomFiles, `add(r.file.hash, r.file)`
for 3840 and 1920 rows). So with pictures on, every screen would download and cache the 3840 copies it never decodes
(Q110.c/Q106: decode at most 1920, upscale at composite).

Decision per plan D(2): the LINK skips them; the hub's manifest is unchanged (its `files`, `geoms` and manifestId serve the
operator PC and the live process too). Hub/domain side built here as a pure function the link calls:

    screenFiles(resolved: Pick<ResolvedPlaylist, 'files'|'prerenders'|'media'|'fonts'>, maxWidth: number): ManifestFile[]

It returns `files` without the hashes that only rows wider than `maxWidth` name; a hash also named by a row <= maxWidth, a
medium or a font stays; it never mutates `resolved`.

CONTRACT REQUEST (to T0 / C1): in link-core's manifest step, replace the `state.resolved?.files` loop with
`screenFiles(state.resolved, PICTURE_MAX_WIDTH)` (import from '@ordo/domain/goLive.ts' or '@ordo/domain'); PICTURE_MAX_WIDTH
is T0's constant (1920). A link test: with a resolved playlist carrying a 3840 and a 1920 row, the fill list excludes the
3840 hash. The `prerendered` pictures added during a service (`state.prerendered`, prerender.add) are not in `files`; how
the link fetches those (only the 1920 size) is C1's.

Tests (packages/domain/src/goLive.prerender.test.ts, describe "screenFiles"): 4 cases.
Red (stub returning `resolved.files`): 2 failed | 13 passed: "expected [ …(7) ] to not include '5555…'" (the 3840 file
kept) and "not to be … // Object.is equality" (same array returned). The two guard cases stay green on the stub, so they
were shown red by a mutation (every row's file skipped, `r.size > maxWidth ? wide : wide`): 3 failed | 12 passed, incl.
"expected [ …(5) ] to include '6666…'" (a 1920 file shared with a 3840 row dropped). Green: 15 passed.

## D1 an on hub end to end (apps/hub/test/prerender-on.test.ts) and a stale-picture defect fixed

Coverage that already existed on main and is NOT duplicated: PR1-PR3/PS1-PS7 (prerender-switch.test.ts: capabilities,
health, log, the route/keys/goLive per setting), T4 (pptx-whole-import.test.ts: on + no LibreOffice keeps heavy slides
whole with the record; on + LibreOffice keeps today's plan, Q27.b; off/auto-false the plan of before), GL1-GL3
(prerender-golive.test.ts: bundle rows, stand-by), PA1-PA4 (prerenders.test.ts: prerender.add applied/ignored).
New, on a hub started with `prerenderConfig('on')` (the state of every hub after the flip):
- ON1 /capabilities `{state:'on',setting:'on'}`, public /health `prerender:'on'`.
- ON2 both sizes PUT under the hub's key -> goLive lists rows 3840+1920 with their files, prerenderKeys=[key], files hold
  both hashes, no W33 line; `screenFiles(r,1920)` keeps the 1920 file and drops only the 3840 one.
- ON3 a pictureless pre-rendered slide -> one W33 line at the presentation's cue; none once its picture exists.
- ON4 font upload of the slide's family (no save) -> the keys job adds the new key BESIDE the old one at the same rev;
  the goLive must list the old pictures as stand-bys (W39) and the new key alone as the service's key; the new key's own
  picture then replaces the stand-by.
- ON4b a newer key with ANOTHER stand-by id (what a replaced picture file produces) -> the old picture is not listed,
  the slide gets the W33 line (design/29 §1.4 trigger 3: "a replaced picture file has none, so those slides are drawn
  by the screens until remade").
- ON5 during a service: the live key's PUT is accepted and announced (seq+1, state.prerendered); another presentation's
  key is 503 paused_during_service until End service, then 201.

DEFECT found by ON4/ON4b (it is the round-7 review's "IMPORTANT stale bug: goLive lists an old-media picture as
current: fill() INSERT OR IGNORE adds a key beside the old at same rev", recovered-history.md, never fixed on main):
`PrerenderIndex.goLive` and `keySet` (apps/hub/src/prerenders.ts) took EVERY key row of the current revision as the
slide's key, so after a font upload or a replaced picture file the OLD picture was listed as current (no stand-by mark,
no W33), and the old key stayed in `prerenderKeys`, so a late bake of it during a service would be applied as current.
Red (on main's code): ON4 "expected [ …(2) ] to deeply equal [ Array(1) ]" (prerenderKeys held both keys), ON4b same;
2 failed | 4 passed.
Fix: a slide's key is its NEWEST row at the current revision (`currentRows`: ORDER BY created_at DESC, rowid DESC);
older rows stay (a bake that started before the change still lands, the PUT keeps accepting them), their pictures are a
stand-by only when their stand-by id is the newest row's. Both the in-process source (live.ts: keySet + goLive rows) and
the library bundle (libproc: goLive) read it. Green: 6 passed; whole hub suite 96 files, 1086 tests passed.

## D3 the e2e seeding helper (e2e/prerender-seed.ts) and its test (apps/hub/test/prerender-seed.test.ts)

`listedKeys`, `keyOf` (the hub's key from its listing, polled), `picturePng(w,h,rgb)` (one-colour PNG of the exact size,
cached), `seedPicture(api, id, {size, slideId?, key?, rgb?})` returning the stored hash or the refusal `{status, code}`
(503 paused_during_service, 409 unknown_key) without throwing, `seedBothSizes`. API = the `get`/`put` subset of
Playwright's APIRequestContext (relative to /api/v1/), so the vitest test drives a real in-process hub through fetch.
Test: 3 cases (exact size and 16:9; both sizes under the hub's key, listing shows [1920,3840]; during a service: live key
ok, other presentation 503 paused_during_service, after End service ok, unknown key 409 unknown_key). Red by mutation
(`heightOf` = size*10/16): 3 failed, incl. "400 bad_picture: A picture of size 1920 is exactly 1920x1080".

## D4 W33 on the operator side (apps/operator/src/lib/degraded.ts, views/live/DegradedBanner.tsx)

Audit: goLive's W33 line ("N slide(s) of "<title>" has/have no picture yet. Until a picture is ready, the screens draw
the slide themselves, ...", design/29 §3: critical, never blocks) lands at the presentation's first cue with
`degradedKind` 'picture' (and W40 with 'slideFile'). The live banner had groups only for empty, media, drawing and
other, so BOTH lines were silently left out of the banner: with the switch on, the operator would never see W33.
Fix: `bannerGroup(kind)` maps every kind to a banner group (picture and slideFile -> 'other', "went live with a warning:"
with the line's own words; no new wording), rows carry `group`, the banner filters by it. Tests (apps/operator/test/
degraded.test.ts): a real `resolvePlaylist` of a synthetic pictureless pre-rendered slide with prerenderOn true -> one row
[0,'picture'], group 'other' in BANNER_GROUPS; prerenderOn false -> no row; every DegradedKind has a group.
Red (identity mapping, today's behaviour): 2 failed | 5 passed ("expected false to be true"; "picture: expected [ Array(4) ]
to include 'picture'"). Green 7 passed; operator suite green.
The go-live bake gate: `canBake` refuses in the demo (`input.demo`) before anything else (apps/operator/src/lib/
capabilities.ts:272), so a demo service with heavy slides shows W33 and draws them live (see the owner question below).
Open: the runbook sentence for pictures in lib/checklist.ts (the owner's exact words, "Q78.a", were in a lost brief;
not guessed).

## D6 prep: goLive tests made independent of the constant, and an offline W33 defect fixed

Trial flip (PRERENDER_ON=true in a scratch worktree, /home/user/wt/D-flip) of `packages apps/operator apps/output
apps/demo apps/editor e2e tools` (taskset 2,3): 3 failed | 5656 passed | 1 skipped, all three in
packages/domain/src/goLive.prerender.test.ts. Two read the default switch while meaning "off" (a missing use; W40 slide
file); they now pin `prerenderOn: false` (their subject is not W33, which the next assertion tests with `prerenderOn:
true`; nothing is loosened). The third is a real defect: an OFFLINE resolve (no file index: the operator PC from its
cache) has no picture rows to read, yet with the switch on it judged every pre-rendered slide pictureless and wrote a
W33 line. geomFiles now judges only with an index ("nothing is judged missing" offline, as its own comment says). New
assertion in the offline case: `prerenderOn: true` -> no degraded line. Red: "expected [ { cueIndex: +0, …(2) } ] to be
undefined", 1 failed | 14 passed. Green: domain 464 passed (incl. operator degraded).

## D7 design 29 §1.6: the B1 chain

A `<!-- b1:chain -->` block in §1.6 states the chain B1 ships (picture at most 1920 and upscaled; fallback live draw at
the GO when the probe says not ready, revalidated at the flip; stand-in at GO-receipt+150 ms on a monotonic clock with
tick checks and the liveSince rule; the 183.3 ms bound; the stalled-worker path 120/400 ms; cancel and rank; Q109.a
classification and the printed residue), with the owner question numbers; §1.7's "A screen fetches only the sizes it
draws" now says the 1920 copy only (`screenFiles`). It states decisions, not measurements; the tracks building the
output side (A, B, C1) and Integrate correct it if the built code differs.
