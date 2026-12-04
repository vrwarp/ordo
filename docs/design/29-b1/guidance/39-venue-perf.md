# 39. Whole-system behaviour on a weak venue box with pictures on (advisor, read-only)

Setup judged: a 2-CPU mini PC runs the hub, LibreOffice and one output window (1080 by Q105.a); stage screens and
phones on Wi-Fi; the operator on a 4K laptop (Q104). Read at branch head b7c1515. Nothing was run. Builds on guidance
8 (Phase 0), 9 (hub store), 12 (memory), 18 (arm H); not repeated here.

## Who fetches pictures (read, not assumed)

| client                    | fetches picture files?                                                                                                                                                                                                                                                                                                              | where                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| output window             | YES, every file of `resolved.files`, 3840 included                                                                                                                                                                                                                                                                                  | apps/output/src/link-core.ts:1958, fill at :1988/:2012, concurrency 3 (:2050)                                |
| output asset worker       | YES, a second time when the file is not in OPFS yet                                                                                                                                                                                                                                                                                 | apps/output/src/asset.worker.ts:341-346 (`source: 'network'`)                                                |
| operator (role `operate`) | YES, every file, 3840 included, into its Cache API                                                                                                                                                                                                                                                                                  | apps/operator/src/core/engine.ts:1152-1159, 1268-1274, fill at :1300 (concurrency 3); `offlineDownload` :915 |
| phone                     | bakes nothing (gate `unsupported`, bake chunk never loaded: services/bakeBoot.ts:18-52), BUT the fill guard is only `role !== 'operate'` (engine.ts:1152): no phone or compact test in engine.ts. A phone holding the operate role downloads the whole manifest. Verify the role a phone gets; if it can be `operate`, this is real |
| stage screen              | NO. Fonts only: apps/stage/src/link-core.ts:531-547 (`loadFonts`); model.ts:280 uses the picture slide's text. No `prerender`/`files` read anywhere in apps/stage/src                                                                                                                                                               |

`screenFiles` (packages/domain/src/goLive.ts:273) exists and is tested but has NO caller outside tests
(`git grep screenFiles -- apps/output apps/operator/src apps/stage` is empty). D.md D2 says "once C1 applies it".

## Where pictures-on adds load, ranked by what the congregation can see

### 1. HIGH. Go live then the first GOs: the fill, times every client, on the box that also draws

- Measured (notes/D.md D8): 40 pictured slides = 219.8 MB with 3840 copies vs 44.0 MB with `screenFiles(r,1920)`.
  That run had ONE filling client, loopback, no browser. The output's own cost (download, OPFS `createWritable`
  writes, packages/cache/src/index.ts:51-65) on the same 2 CPUs and the same disk was not measured.
- Venue: output (loopback, a burst) + operator laptop (220 MB over Wi-Fi, tens of seconds of hub socket work) +
  possibly a second operator or an operate-role phone, all starting at the same goLive. On a mini PC with eMMC the
  output writes a second copy of files the hub already holds on the same disk.
- Scenario: Go live, first GO within 1-3 s. The first cue's picture is not in OPFS -> the asset worker fetches it
  from the hub itself (a duplicate of the fill's download) while 3 fill downloads run -> picture misses 150 ms ->
  fallback live draw also needs its media images, which sit in the same fill rank as the pictures -> stand-in at
  +150 ms, full slide 0.6-1.3 s later (Phase 0 cold figures; slower under the fill).
- Proposals:
  a. Wire `screenFiles(state.resolved, PICTURE_MAX_WIDTH)` at link-core.ts:1958 (C1, already intended) AND at
  engine.ts:1159, :1274 and :915 (operator fill and offline download: the output never asks the fallback bus for
  a 3840 file, so the operator need not hold one). Blocking e2e: the hub's request log shows zero GETs of a
  3840-only hash from any client in a pictured service.
  b. Fill order (link-core.ts:2031, `rank`): pictures are `image/*`, so today they sort with media images in
  manifest order. Change to: fonts 0; media images 1; picture files of the live cue and the next 3 cues 1;
  other media 2; remaining picture files 3, in playlist order from the live position. Reason: a picture has a
  fallback (the live draw), a media image or a video has none, and the fallback needs the media images.
  c. Fill yields to live work: while a live job (R0/R1) is queued or inside ADMIT_WINDOW_MS, picture-file
  downloads drop to concurrency 1 (or pause). One number, a link unit test.
  d. De-duplicate: the asset worker's network read (asset.worker.ts:346) of a hash the fill is downloading should
  join that download (the link already has `downloads.run(hash)`), or the fill skips a hash the worker reports
  as fetched. Count `source: 'network'` picture reads in the trace and print them in arm E.

### 2. HIGH. The watchdog under CPU starvation: a slow thread is not a stalled thread

- Q128 counts time with no progress (120 ms beat, 400 ms). On 2 CPUs with the hub, the compositor, the fill's writes
  and a decode all runnable, the asset thread can be descheduled for more than 120 ms without being stuck.
  Phase 0 already saw slices of 143-170 ms on a container far faster than a venue mini PC.
- Scenario: a false STALLED -> stand-in flip, worker terminated and respawned (new worker: chunk parse, every font
  reloaded, bitmap cache and warm next-cue fallback lost) -> the respawn is itself the heaviest thing on the box ->
  next GO is cold -> another miss. A respawn loop is the worst congregation outcome here: stand-ins (text and
  colours, no photos) for many cues in a row.
- No respawn code exists yet (`git grep -i respawn -- apps/output/src/host.ts link-core.ts` is empty), so this can
  be built in:
  a. Respawn budget: at most 2 respawns in 60 s per window; on the third, stop terminating, set pictures off for
  this window until End service (fallback live draw only, as before B1), one Diagnostics line. Unit test with
  fake timers; mutation: budget removed -> third respawn happens.
  b. Measure the respawn: ms from terminate to the first job done on the new worker (fonts included), at 2 CPUs.
  Print it in the stall e2e. If it exceeds about 1 s, the re-issued live fallback cannot beat the stand-in and
  the plan should say so.
  c. Starvation arm (report-only, nightly): arm L under `taskset -c 0` (one CPU) or a cgroup `cpu.max` of 50 % on
  two; pass condition printed, not gated: zero STALLED verdicts where the worker's own spans show progress.
  This is the only way to see a false positive before a venue does.

### 3. HIGH (unmeasured). The 1920 picture decode itself

- notes/phase0.md:144: "B1's own picture decode (1920 PNG/WebP) is not measured (no path)". Bakes are exact PNG
  (packages/renderer/src/bake.ts:813); a photographic 1920x1080 PNG is several MB and its decode is not
  pre-emptible, in a pool of ONE (B.md:10, :78: two layers decode one after the other).
- Scenario: rapid Next at 150-300 ms on a photo deck. Each GO's picture waits behind the previous arm's in-flight
  decode (admission stops new R2 decodes but cannot stop one already running). If one decode is over about 75 ms on
  the venue CPU, a two-layer cue cannot make 150 ms cold, and every jump shows the stand-in.
- Measure before the bounds are argued: decode p50/p95 of a noisy 1920 PNG at taskset 0,1, alone and beside a
  fallback draw; print in arm E/L. Decide from it whether a cold jump is expected to show the stand-in (then say so
  in the PR text as Q125 already does for the fallback) rather than discover it as an arm failure.

### 4. MEDIUM. Jump to an unprepared cue, and an edited slide during the service

- Owner-accepted (Q125): stand-in at +150 ms, full slide 0.6-1.3 s. Additions the plan does not state:
  - A slide edited during the service has no picture until End service (PUT answers 503 `paused_during_service`,
    apps/hub/src/prerenders.ts:685; guidance 9 item 4). Every GO of it is a live draw. Paced Next keeps it warm;
    a jump to it is the cold case, each time. Count "live cues drawn without a picture" per service in Diagnostics.
  - The stand-in is drawn by the asset worker and sent with the arm (Q129). After a respawn or for a jump target
    that was never armed there is none: the hold image shows. Make the e2e for a jump state which of the two it saw.

### 5. MEDIUM. After End service and before the service: bake, PUTs, LibreOffice together

- Not seen as a wrong slide, but the output window may be showing a holding loop or a video.
- Laptop: per slide three exact encodes (1920, 3840, 640; bakeConsts.ts BAKE_UPLOAD_ORDER) and three PUTs, 1 s gap
  (BAKE_GAP_MS), about 11 MB a slide in D8's data. Hub: `store.receive` of up to 32 MB a PUT (prerenders.ts:697)
  plus the budget query, while imports (LibreOffice, refused during a service: pptx/clientScene.ts:50,
  rasterStore.ts:329) restart. BAKE_RESUME_MS is 120 s after End service; two operator computers both bake
  (guidance 10).
- Measure once: output frame stalls (flip ring) on the 2-CPU box playing a video while one client PUTs 40 slides
  and LibreOffice converts a deck. If stalls appear, the cheap cap is on the baker: no PUT while the hub's
  `/health` reports an import running.
- Memory: LibreOffice stays resident beside the hub and the output's bitmaps (guidance 12 table). On a 4 GB box
  check swap, not only heap: a swapped asset worker looks exactly like item 2.

### 6. LOW-MEDIUM. Disk

- Hub: up to 1 GiB a presentation (PRERENDER_BUDGET_BYTES, prerenders.ts:31), most of it 3840 copies nobody draws
  in B1. Output OPFS holds its own copy of what it fills. Without `screenFiles` the output doubles the 3840 bytes
  on the same disk; with it, about 20 %. On a full disk the fill gives up per file (link-core.ts:2146-2172) and the
  screens fall back to live draws for the whole service: correct, but nobody is told why pictures are off. One
  Diagnostics line: "pictures not cached on this screen: N (disk)".

### 7. LOW. Stage screens and phones during a service

- Stage: no added load (fonts only). Phones: none unless the operate-role fill applies (table above).
- The hub's GO fan-out is unchanged by pictures (D8: delta p50 1.2-1.3 ms in every variant).

## What B1 should measure or cap that the plan does not yet (ordered)

1. Wire `screenFiles` in output AND operator fills; blocking assertion of zero 3840 GETs. (item 1a)
2. Respawn budget with pictures-off after the third in 60 s; respawn cost printed. (item 2a, 2b)
3. 1920 PNG decode p95 at 2 CPUs, alone and beside a draw. (item 3)
4. First-GO arm with a cold OPFS and TWO filling clients (an output and an operator page), GO at +0.5 s and +2 s
   after goLive; print fill MB, fill ms, network picture reads, stand-in count. Report-only is enough. (item 1)
5. Fill order and "fill yields to live". (item 1b, 1c)
6. Starvation arm at one CPU or 50 % quota: false STALLED count. (item 2c)
7. Whether a phone can hold the operate role and therefore fill; if so, skip the fill on phone-class devices or
   apply `screenFiles` there too. (table)
8. Counters in Diagnostics, all cheap and in the lazy chunk: live cues without a picture, stand-in flips,
   respawns, pictures not cached. A venue cannot be debugged from a flip ring nobody downloads.

## Worst case in one line

Go live on a photo-heavy service, first GOs at once, a false watchdog verdict during the fill: the congregation sees
text-and-colour stand-ins for several consecutive slides, each filled in up to a second or more later, until the
fill ends. Items 1 and 2 remove most of it; item 3 says whether the rest is inside the owner's Q125 answer.

## Not checked

fillStreaming's hashing cost in the link worker (the thread that owns the 150 ms clock); the session role a phone
receives; whether the operator's own preview reads picture rows; any real venue hardware number.
