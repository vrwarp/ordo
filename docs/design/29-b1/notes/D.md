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

## D5 the demo (apps/demo) under Q120 "one switch for all"

Audit (main): two hubs serve the demo (docs/design/26-pages-demo.md). The VM hub is the real hub in an Alpine guest,
configured only by `VM_GUEST.env` (apps/demo/src/vm-config.ts): ORDO_LIBREOFFICE=off and NO ORDO_PRERENDER, so it is
`auto` and follows PRERENDER_ON: it answers prerender on after the flip with no demo code change, and as a hub
without LibreOffice its imports keep heavy slides whole (T4). The service-worker hub (`?hub=legacy`, browsers without
JSPI; apps/demo/src/hub.ts:654) answers `prerender: {state:'off'}` and has no picture store or routes; it stays off
(owner question below). Dockerfile, docker-*.yml, ci.yml and playwright.config.ts's shared web server set no
ORDO_PRERENDER either: after the flip every one of them is on (the e2e shared hub included: Integrate/E should expect
W33 lines and keys on any spec that goes live with heavy slides). Specs that need a setting already pin it
(bake.spec.ts, pptx-raster.spec.ts, pptx-prerender-import.spec.ts).
The operator never bakes in the demo (`canBake`: `input.demo` -> off, before the hub's answer), so on the VM hub a heavy
slide goes live without a picture: the W33 line shows and the screens draw it live (the fallback), as before the flip.
Test: apps/hub/test/demo-vm-prerender.test.ts (3): the VM env leaves ORDO_PRERENDER unset and LibreOffice off,
`prerenderConfig(env)` = auto/PRERENDER_ON/store; a hub started with that config tells the operator
`{state: PRERENDER_ON ? 'on' : 'off', setting:'auto'}`; the SW hub's /capabilities stays `{state:'off'}`. It reads the
constant, so it holds both ways and means "on" after the flip (run both ways in D6).

## D8 the hub-side hypothesis for arm H: hub CPU and GO latency at the GO, pictures on vs off, 2 CPUs

Tool: tools/b1/hub-go-cpu.ts (+ hub-go-cpu-matrix.sh). A real hub (supervisor, library and live processes, sources via
tsx, LibreOffice present) pinned `taskset -c 0,1` under `nice -n 19` and the heavy lock, data seeded once through the
routes: 20 plain song presentations interleaved with 20 pre-rendered slides (1200+ squares each, slide files) with
both picture sizes (synthetic, 35 % noisy rows: about 9 MB at 3840 and 2 MB at 1920; 219.8 MB of manifest in all).
Each window: goLive, then 40 GOs 300 ms apart on the operator's socket; per GO the ack time (operator socket) and the
delta time (a second socket); the hub process tree's CPU (/proc ticks) over the window. Variants: `on`/`off`
(ORDO_PRERENDER, same data: off lists no rows) x fill: none, `all` (a screen-like client downloads every manifest file
from the GO window's start, as a link's cache fill at Go live), `screen` (only `screenFiles(r,1920)`). Three sequential
rounds of on-none, off-none, on-all, on-screen, off-all (2026-12-03 09:08:45-09:13:04 UTC; raw lines in
notes/D-hub-go-cpu.jsonl). Other workers' jobs shared the machine (not controlled).

| variant    | rows | fill files / MB / ms          | goLive ms     | hub CPU % of 12.2 s (ms) | delta p50 / p95 / max ms                | GOs > 16.7 ms |
| ---------- | ---- | ----------------------------- | ------------- | ------------------------ | --------------------------------------- | ------------- |
| on, none   | 40   | 0                             | 419, 480, 374 | 3, 1, 2 (400, 180, 260)  | 1.3/1.9/2.2; 1.3/2.5/2.6; 1.3/4.5/7.6   | 0, 0, 0       |
| off, none  | 0    | 0                             | 467, 556, 439 | 1, 1, 2 (150, 160, 270)  | 1.3/2.9/6.2; 1.2/3.3/4.2; 1.2/2.1/2.9   | 0, 0, 0       |
| on, all    | 40   | 60 / 219.8 / 1173, 1034, 1295 | 465, 558, 426 | 7, 5, 7 (890, 630, 870)  | 1.2/3.5/4.7; 1.1/6.2/19.7; 1.1/5.1/9.9  | 0, 1, 0       |
| on, screen | 40   | 40 / 44.0 / 581, 375, 271     | 647, 483, 402 | 3, 2, 3 (350, 230, 400)  | 1.3/8.2/16.4; 1.1/5.5/15.1; 1.3/3.4/3.6 | 0, 0, 0       |
| off, all   | 0    | 20 / 0.0 / 58, 65, 46         | 394, 533, 484 | 1, 1, 2 (170, 170, 270)  | 1.4/2.8/6.9; 1.4/8.2/13.1; 1.3/3.4/8.8  | 0, 0, 0       |

Reading: the hub's own work at a GO does not change with pictures on: the delta reaches a socket in about 1.2 ms
(p50) in every variant, the worst GO of all 600 was 19.7 ms (on, all, while 220 MB were being served), and goLive
takes about the same time on and off. Arm H's late plain GOs were 126/188/270 ms, an order of magnitude above anything
the hub showed here, so the HUB-SIDE hypothesis (goLive rows, W33, prerender.add work at the GO) is not supported:
no hub fix is proposed. What pictures-on does add is the cache fill: 220 MB with the 3840 copies (hub CPU 5-7 % of
the window, concentrated in the first 1-1.3 s, i.e. the first 3-4 GOs) against 44 MB with `screenFiles` (-80 %). This
run measures only the hub serving it; the OUTPUT side of that fill (download, hashing, OPFS writes of 176 MB of 3840
copies on the same 2 CPUs during the first GOs) is not measured here and is a plausible contributor to late early GOs:
recommended as an arm H variant (fill with and without the 3840 copies) once C1 applies `screenFiles`.
Limits: loopback, no browser, nice 19 on a shared machine, per-window CPU only (10 ms ticks), sequential not paired.

## D6 the flip, prepared as docs/design/29-b1/flip.patch (NOT applied; for Integrate)

Content (made with `git diff` on a scratch worktree at 93812da; `git apply --check` clean on the branch): PRERENDER_ON =
true with its comment (every hub on auto, the demo VM hub included, Q120); prerender.test.ts's pin (on since B1); design
29 line 27, §1.11 "true since B1, 0.13.0", §9 r2b.1 "B1 lifted it"; design 11 (two "(false)"), design 12 (auto = on since
B1). Not in it, for Integrate (not D's files): design 10, 13 and 27 mention the switch as false; the protocol/prerender
digests; APP_VERSION. The patch does not need any test change: the constant-dependent tests were made independent on
the branch first (ba400cd: two goLive tests pin `prerenderOn:false`; 93812da: PS5 follows the constant).
Apply at Integrate: `git apply docs/design/29-b1/flip.patch && git rm docs/design/29-b1/flip.patch` in ONE commit.

Both ways, full `vitest run` (taskset 2,3 and 0,1, nice 19, concurrently, 09:15-09:36 UTC):
- flip (constant true) at 286877e + patch: 1 failed | 6810 passed | 1 skipped (590 files). The failure was PS5 "a live
  service without the option is as it was" (it read the default as off); fixed on the branch (93812da), then
  prerender-switch + review2 with the flip: 34 passed.
- no flip (constant false) at 286877e: 1 failed | 6810 passed | 1 skipped. The failure: review2.test.ts "item 6: a runaway
  parse fails inside its worker" (21 s, a timing test under nice 19 on 2 shared CPUs; the round-8 notes record review2
  as timing-flaky on main); alone it passes (34 passed with prerender-switch). Not changed.
  The first trial (goLive.prerender, 3 failures) is in D6 prep above.

## D5 continued: the demo VM hub with the flip

Spec: e2e/pages-demo-vm.spec.ts now asserts the VM hub's public /health `prerender` equals `PRERENDER_ON ? 'on' : 'off'`
right after the first visit (Q120), so with flip.patch applied it asserts `on`.
Run with the flip (scratch worktree with flip.patch, `pnpm build`, then `pnpm build:pages` with ORDO_VM_NODE=/opt/node24,
ORDO_VM_CACHE, and ORDO_VM_EXTRA_CA=/root/.ccr/ca-bundle.crt for this container's TLS-inspecting proxy, heavy lock,
09:37-10:00 UTC): the apps built; the static ffmpeg built and cached; the Alpine system image built (177 MiB); the
snapshot step FAILED: "the hub in the VM did not become healthy in 600 s" (the guest's process list shows no node
process; build-vm.ts prints no hub.log, so the cause inside the guest is not visible). The same flipped hub build,
started on the host with the VM's environment (ORDO_LIBREOFFICE=off, no ORDO_PRERENDER, ORDO_MIN_FREE_GB=0), was healthy
in under 1 s and answered `"prerender":"on"`, library up. A no-flip VM build for comparison was not run (another 25
minutes of heavy lock), so whether the guest failure is this container's (likely: proxy, guest downloads) or the flip's
is OPEN. The pages-demo-vm spec was therefore NOT run. Recommendation: Integrate runs the e2e job that builds the VM in
CI (pages.yml / e2e) on the PR with the flip, or a local no-flip VM build first to tell the two apart.

## Requests, open items and owner questions (Track D)

Contract requests: (1) C1 (link-core manifest step): fill `screenFiles(state.resolved, PICTURE_MAX_WIDTH)` instead of
`state.resolved.files`, with a link test (D2). (2) E: an arm H variant with the cache fill with and without the 3840
copies (D8); expect W33 lines and keys on any spec that goes live with heavy slides once the flip lands (the shared e2e
hub is on auto). (3) Integrate: apply flip.patch in one commit and delete it; update design 10, 13, 27 and the digests
where they say the switch is false.

Open: the VM e2e with the flip (above); the runbook sentence for pictures in lib/checklist.ts (owner's words lost);
docs/design/15 not touched (nothing there names the switch).

Owner questions:
- QD1 The service-worker demo hub (`?hub=legacy`, browsers without JSPI) has no picture store or routes. Options: (a) it
  keeps answering prerender off (recommended: nothing there can store or serve a picture; Q120 is met by the VM hub,
  the real hub); (b) answer on without routes (the operator would be told pictures are on, but nothing can make one).
- QD2 The operator never bakes in the demo (`canBake` refuses on `demo` first), so on the VM hub a heavy slide goes live
  with the W33 line and is drawn live by the screens. Options: (a) keep it (recommended: the VM runs in the operator
  tab with 768 MiB; baking 3840 PNGs there competes with it; the screens' fallback is the tested path); (b) allow the
  bake in the VM demo (more realistic, heavier, needs its own measurement).
