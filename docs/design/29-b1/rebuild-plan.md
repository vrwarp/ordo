# B1 "Pictures on" (0.13.0) REBUILD PLAN, revision 2, on main 4c712d2 (APP_VERSION 0.12.5)

Basis: recover/knowledge.md, four read-only area maps, and a second read of main for revision 2 (ci.yml, playwright.config.ts, tools/bundle-baseline.json, apps/demo, apps/shell, apps/output/src/main.ts). Nothing here was run. Sermon decks are private: never name them or quote text in code, fixtures, tests, logs, PR text. Fixtures are synthetic (e2e/bakefixtures.ts style).

What changed in revision 2 (details in the Challenge log appendix): a worker-liveness watchdog; a stated rank and cancel rule for the Q119 fallback; fallback cost measured before Q119 is locked; arm H investigated before C is designed, with a sequential off/on gate and an admission rule; flip-time readiness revalidation; a monotonic clock for Q116; Track C split into C1 (race) and C2 (defaults); T0 ships fakes plus stubs so A, B, C1 merge in any order; one owner per shared file; a staged-PR landing instead of one 17k-line PR; a measured gate with statistics, a budget and a stop rule; a mutation table; nightly arms made a pre-merge requirement; questions Q120-Q127.

## 1. Scope on current main

Main has the hub, domain, operator-bake side of pictures (PrerenderStore, keys, goLive rows `resolved.prerenders`, `state.prerendered`, `prerender.add`, `slideContent(opts.picture)`, operator bake, PUT API). Main has NO output side: no picture job in link-core/asset.worker, no decode pool, no composite scale, no flip/trace rings, no ?picture=off, no 1080 default (apps/output/src/main.ts:26-40 uses dpr and a 3840 cap), no e2e prerender spec/flipring/memsample/reportonly, no nightly.yml, no @nightly tag, no worker watchdog. `PRERENDER_ON=false`. apps/demo/src/hub.ts:654 answers `prerender: { state: 'off' }`. Under ORDO_PRERENDER=auto the store is already open, so rows can exist while `on` is false. B1 is an output-side rebuild plus the flip.

There is no single messages.ts on main: link<->asset<->render message types are inline in apps/output/src/link-core.ts, asset.worker.ts, render.worker.ts and host-protocol.ts (MainToLink, LinkToMain, ChaosHooks). T0's first step is to map them and add the contract in one new file (see T0).

B1 = pictures drawn by the output, safely, with every decision built in from the first commit:

### 1.1 Picture path and size

- link picks a row from resolved.prerenders / state.prerendered when look is 'authored' (slideContent opts.picture); the link WORKER decides file existence. Chain: picture -> fallback (live draw of the inline slide; PRERENDER_FILES and GOLIVE_SLIDE_PAGES stay false) -> stand-in (resident in the render worker, needs no asset job, verify at Phase 0 audit) -> hold image.
- Q110.c/Q106: decoded picture never larger than 1920. A 3840 window upscales at composite time (canvas2d drawImage dest rect; gpu rect uniform scale + linear sampler, clamp). `?res=3840x2160` stays an override and uses the 1920 copy. Hub rows/sizes untouched unless the manifest check in D shows the link would prefetch 3840 files (then the link's fill skips them).
- Q105.a: output default 1080 regardless of dpr (Track C2): 16:9 inside the screen, ?res override and regex kept, raster scale = width/1920; 4K alarms to Diagnostics (Q105.d); bounds gate at 1080, 4K relaxed ceiling; E at 1080 non-blocking plus E4k FYI; 3840 bake later; import sizes unchanged. Shell (#63) and demo (#60/#61) output windows use the same resolution(): see 1.9.

### 1.2 Race, clock and fallback (Q107 + Q119), one design, Track C1

Clock. The first-draw clock is anchored at the LINK'S LOCAL RECEIPT of the GO (the message that makes the cue live), read from a monotonic clock (performance.now). Hub time is never used for a deadline; Date.now() is kept only as a trace field. due = goReceipt + PICTURE_FIRST_DRAW_MS (150). If the cue is already live when its picture job is first sent (render restart, late rows, take-over, hub restart): due = max(goReceipt, sendAt) + 150, never give up at once (liveSince rule). Blocking e2e in PR CI (no-LO hub): late-send, render restart, take-over, hub restart, each with a live cue mid-flight.
Timer robustness (Q116). The give-up does not depend on a single setTimeout: the deadline is also checked on every link message and every render tick (held report, frame report), so a 35 ms-late timer cannot by itself make a 185 ms hold; the first check to see now >= due fires it. The give-up record carries its own lateness (fired minus due) from the monotonic clock, plus the Date.now() figure for the trace. Q112.a subtraction = max(link lag meter, that lateness); the lag meter (gaps >= 20 ms only) is never the sole source, so by construction a sub-20 ms gap cannot hide a late timer. The separate check that fails a timer more than 150 ms late is rebuilt as LATE_TIMER_FAIL_MS=150 (its source was not recovered: flagged "reconstruction" in the PR).
At the GO (cache probe, Q119). Probe says ready (armed in the stack, render-held key, or bitmap ready) -> flip posted, no fallback job (a fast GO adds zero worker work). Not ready -> post the fallback live draw AT THE GO with the newest-GO rank (below). Probe staleness: readiness is REVALIDATED AT FLIP TIME. The render worker answers every flip with ok or `missing(key)`; on `missing` (bitmap evicted between probe and flip) the link starts the fallback at once at the same rank, never waits for the 150 ms give-up. Unit test: evict after the probe, before the flip.
Nothing held at +150. At due, if neither picture nor fallback is held the link flips the STAND-IN at once (render worker, no asset job, at most one frame later), then keeps the chain alive; a picture or fallback arriving later replaces the stand-in only while the cue is still the live cue.
Rank and cancel rule (Q119 starvation). Asset-worker queue ranks, highest first: R0 the NEWEST live GO's fallback; R1 the newest live GO's picture; R2 arm of the next cue's picture; R3 everything else. At each new GO, every older cue's picture AND fallback jobs are cancelled at once (waiters rejected; an in-flight decode cannot be pre-empted, its bitmap is closed on resolve). A not-yet-started job is never started when a higher rank is waiting; a non-preemptible in-flight decode is not started at all (admission) when a live (R0/R1) job is waiting. Stale-order property test over random GO/arrival sequences INCLUDING rank: the live cue's fallback is always the next job started after the in-flight one; no older cue's job ever starts after a newer GO.
Admission window (arm H, below). No picture decode or upload for the NEXT cue starts within ADMIT_WINDOW_MS around an imminent GO (goAt known from the hub's pre-announcement or the previous cue's timing) or just-sent GO, or while a live job is queued; it is deferred to idle. ADMIT_WINDOW_MS is derived from the Phase 0 H investigation, not guessed.
Picture lands first -> post {t:'cancel', keys:[fbKey]}, bitmap closed on resolve. Fallback lands first -> picture replaces it only if the cue is the LIVE cue at report time (key check; never older, never after a newer GO). cancelSuperseded (still last in sync()) includes fallback keys.
Fallback cost: Phase 0 measures the fallback draw at 1080 on 2 CPUs (Round 8 saw 137 ms, leaving about 46 ms inside the 183.3 ms bound). Q119 is locked only after that number exists. If its p95 exceeds 100 ms, the idle-time pre-arm of the NEXT cue's fallback (a GO is then only a flip) is built; that is a shape change to Q119, so it goes to the owner first (Q125). Both cost figures are printed in arm L.

### 1.3 Asset-worker liveness watchdog (new, Track B emits, Track C1 decides)

Round 8 S1 cue 21 was delivered 10.5 s late after a worker stall; the chain picture -> fallback -> stand-in sits on ONE asset worker, so a stall stalls the safety path too.
- The asset worker posts a heartbeat every HEARTBEAT_MS and a job-start/job-end trace (key, kind, lane, pool, startedAt, settledAt).
- The link declares the worker STALLED when (a) a job has been in flight longer than JOB_HARD_LIMIT_MS while a live cue wants a result, or (b) no heartbeat for HEARTBEAT_MISS_MS. Values are proposed in Q123 (recommend 120 ms miss, 400 ms hard limit), derived from the Phase 0 job-length distribution.
- On STALLED: flip the stand-in (or hold image if the stand-in is not held) at once for the live cue, terminate and respawn the asset worker (host.ts owned by C1), re-issue only the live cue's fallback (and picture if still wanted) on the new worker; all other queued jobs are dropped and re-planned by sync(). A late result from the dead worker is discarded by generation id.
- Unit tests (fake timers): hard limit, missed heartbeat, respawn, generation discard, no double respawn, healthy slow job (below limit) not killed.
- e2e (blocking, both hubs): a chaos hook (test-mode ChaosHooks entry in host-protocol.ts) blocks the asset worker for 10 s during a live cue; the flip ring must show the stand-in flipped within WATCHDOG_BOUND_MS (hard limit + one frame, about 450 ms), asserted at < 1000 ms so the assertion tells 150-450 ms from 10 s; mutation: watchdog disabled -> red (flip at about 10 s).

### 1.4 Rings and traces (Track A ring, C1 trace)

- Render flip ring records every GO/flip with #seq plus stalled frames (> RING_STALL_MS=25). Consecutive stalled frames are RUN-LENGTH COALESCED into one record {startAt, frames, maxDur, totalDur}, which bounds the record rate and keeps the frame count exact (realFramesBetween sums frames; the time/16.7 estimate is dropped entirely). Backing store: typed array of at least 65536 records, sized in Phase 0 from the stalled-frame record rate MEASURED ON THE LO HUB UNDER LOAD (2 CPUs, rapid GOs), not the no-LO figure; formula: peak records/s x longest arm window x 2, with N's 222-GO window as the worst case.
- Both rings and the link trace expose seq and `dropped`. EVERY arm, and the causal check, asserts dropped===0 first and fails loud with a message naming the ring and arm. realFramesBetween FAILS the arm if the ring did not cover the window and prints the coverage figure.
- Link trace ring: seq, dropped, same loud failure; the causal check refuses a wrapped trace.

### 1.5 Q115.a causal check (Track E helper, trace from B/C1)

Steady-state live send that waited more than one frame fails only if a picture job was running in the asset worker during the wait. Holes closed: (1) a job span ends at the worker's REAL decode settle (createImageBitmap promise settled and bitmap closed), not at the link's cancel/drop record; (2) decodes outside the picture pool are attributed by lane/pool label; (3) wrap guard. Max and p99 waits are printed (Q115). Hard tests: a cancelled in-flight createImageBitmap keeps its span open until it settles. Mutation per hole, COMMITTED as unit tests on synthetic traces (cancel record before decode end; trace with wrap; decode in a non-picture lane), each red with the hole present. Because the check fires only on coincidence, a deliberate busy-loop in the picture lane must produce exactly one offender in unit and in e2e (mutation file committed under e2e/ and tests, never only in a scratch dir).
Arm I: permit-wait max-vs-max is PRINT ONLY from the first commit (Q117; never write `picturesPermitWaitMax <= offPermitWaitMax + FRAME_MS`); pictureBlockedMs===0 blocking; Q113.a: each window's first live send is skipped from the verdict BUT its figure is printed, and arm E carries a separate non-blocking first-GO number so the cold start is never silently dropped. Q118: known rate on the LO hub is stated in the PR; no loosening, no report-only, no rerun until green.

### 1.6 Classification (Q109.a, Track E classifyLost)

"Superseded unseen" is strict: (a) a successor GO arrived BEFORE the cue's own 150 ms deadline, and (b) the cue was never drawn. Everything else is a lost GO: a late delivery (10.5 s), a cue delivered 6-26 ms before its successor (it WAS drawn), a cue with its deadline passed before the successor. Unit tests over synthetic traces for each. The S1 residue (cues never drawn with pictures where the off arm draws them) is printed per arm and listed in the PR as known, with the Q119 effect measured before and after Q119 (Q119 off/on build switch in test mode only for this measurement).

### 1.7 Pre-flip safety and the switch

- The output half can merge before the switch with NO live behaviour change: PRERENDER_ON is false in the hub capability, and under ORDO_PRERENDER=auto rows already exist. Link-level test: with capability off and rows present the output ignores rows and takes the exact base path (message stream byte-identical to base). Also ?picture=off stream identical; plain GO to a cue with no picture row: stream identical (unit invariant C11).
- The flip = `PRERENDER_ON=true` in ONE commit; hub and output suites are run both ways (constant false then true) and recorded. prerender.test.ts:115 updated; hub tests added with `on:true`.
- Dormant by design: go-live bake, no-backdrop variant, PRERENDER_ANCHORED, PRERENDER_FILES, GOLIVE_SLIDE_PAGES, 3840 bake, persistent canvas, byte budget, strips.

### 1.8 Reports and bounds

- Pinned constants, NOT re-derived (owner decisions): PICTURE_FIRST_DRAW_MS=150, hold bound 183.3 ms, LATE_TIMER_FAIL_MS=150. Derivation comment in code: 183.3 = 150 first-draw wait + 2 frames at 60 Hz (33.3). RING_STALL_MS=25 is an engineering choice (documented, may be tuned with Phase 0 data); ring sizes are derived (1.4). A unit test (bounds.test.ts) reads the constants and the numbers in docs/design/29 and fails if either changes without the other.
- Q108/Q114 report-only ONLY for arms J, K, L, N at 3840 on the 2-CPU LO hub (reportOnlyFor(kind, lo, res)); gatedWith keeps everything else blocking. Q109.b: WebGPU SwiftShader rapid-GO report-only (venue GPU run wanted, stated in PR). A deadline firing on a REPORT-ONLY arm is a printed outcome. A hang or deadline in a BLOCKING arm FAILS it; reportonly.ts has a unit test for both.

### 1.9 Other surfaces new on main

- Demo VM hub (apps/demo: hub.ts:654 answers prerender off; vm-config.ts, build-vm.ts, e2e/pages-demo*.spec.ts): demo keeps `prerender: {state:'off'}` (decision proposed in Q120); Track D audits that hub.ts shim against the new capability contract (on:true on the real hub), that the demo's output windows with the 1080 default behave (browser-run, possibly small screens), that the output ignores rows when capability is off (1.7 test), and runs apps/demo tests and pages-demo e2e. Check Dockerfile/ORDO_PRERENDER env consistency (grep; docker-pr.yml).
- Electron shell (#63): its output window runs the same main.ts resolution(); the 1080 default changes what a shell user on a 4K or dpr-2 display gets (an owner-decided effect of Q105). C2 adds a unit test of resolution() at dpr 1/2 and a 4K screen, an assertion in an e2e/electron spec (e2e-shell job, display + Electron present only in CI) that the output canvas is 1920x1080, and a note in apps/shell/README. No shell code change expected; if the audit finds one, it is C2's.
- CI is Node 22 with actions on Node 24 majors (#65); toolchain unchanged, but the shard times are re-measured on the first staged PR (3).

## 2. Operating rules (every track)

- Worktrees /home/user/wt/<track> (branch b1r/<track>). All tracks push ONLY to claude/gallant-cray-w126y8: `git fetch && git rebase origin/claude/gallant-cray-w126y8 && git push origin HEAD:claude/gallant-cray-w126y8` (fast-forward only, small steps). Pushes to a plain branch do not run CI on main's ci.yml (it has pull_request, push main, workflow_dispatch only), so: before EVERY push run typecheck, lint and the unit tests of the touched packages locally; and the orchestrator dispatches ci.yml by hand on the branch (gh api workflow dispatch) after each merged track, plus a nightly full local sweep (unit, typecheck, lint) at the branch head so one track's broken push cannot block the others.
- Backup: origin is the only durable store (a scratchpad or container-local bundle is exactly what was lost). Every step is pushed; dormant parts land on MAIN through staged PRs (section 8) as soon as green, which gives real backups and real CI.
- Red evidence, no history rewriting: a red test is demonstrated by temporarily reverting the fix in the working tree (or applying the committed mutation patch under tools/mutations/ via `pnpm mutate <id>`), output pasted in the track notes; there is NO red commit and NO squash. Mutation patches are committed (the previous mutation file was lost) and listed in the table in section 6.
- File ownership (one owner per shared file; others request through the owner or the orchestrator):
  - apps/output/src/picture-contract.ts (new), fake/stub implementations and test utils, e2e/ports.ts + ports.test.ts, docs/b1-contracts.md (temporary, deleted at Integrate): T0 only.
  - Message-union edits in link-core.ts / asset.worker.ts / render.worker.ts / host-protocol.ts: T0 adds the variants once; after T0, link-core.ts, link.worker.ts, host.ts, host-protocol.ts belong to C1; asset.worker.ts, lanes.ts, lane-stats.ts to B; render.worker.ts, packages/renderer to A.
  - docs/design/29 and 11, 12, 15 and the hub docs: D only (T0 puts contract drafts in docs/b1-contracts.md, not in 29). docs/design/23-testing.md: E only. docs/design/24 and the protocol/prerender digests: Integrate (orchestrator) only; tracks report need in notes.
  - playwright.config.ts: E only; default is NO edit (the electron-shell project from #63 stays as is; nightly selection uses CLI --grep, not config).
  - .github/workflows/{ci.yml,nightly.yml}: E only. tools/bundle-baseline.json: nobody (Q126).
  - apps/output/src/{main.ts,switches.ts,diagnostics.ts,perf-health.ts}, apps/shell README and e2e/electron additions, resolution unit tests: C2. apps/demo and its tests: D.
- Heavy runs: `flock /dev/shm/b1/heavy.lock nice -n 19`; 2-CPU: `taskset -c 0,1`. Read `date -u` before stamping logs. Never kill processes by name. No skip/disable/quarantine/loosening; no empty commits; no closing/reopening a PR; no rerun-until-green: a failed blocking arm is diagnosed, not rerun (stop rule, section 5).
- Honest rebuild: e2e sources were not recovered. Arm shapes are reconstructed from names. The PR lists every assertion as "reconstructed" or "pinned by owner decision" (150, 183.3, 25 from 605d348, the 100 ms flip-skew in pptx-media), so reviewers do not assume eight rounds of review cover them.

## 3. Phase 0: measurements BEFORE contracts freeze (orchestrator, one worker, read-mostly)

None of these is optional; each has a recorded number and decides a constant or a design branch.
1. Baselines on main 4c712d2: `tools/bundle-baseline.json` is read as output initial 185256 B (gzip 55888), budget 0.08; run `bundle-report --check` on main NOW (needs a build) and record pass/fail; if main already fails, ask Q126 before any work. Test counts per shard (ci.yml cites 91/78): `pnpm e2e --list --shard=k/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait` counts, recorded.
2. pptx-media.spec.ts:133 x20 under load on main 4c712d2 (baseline, before any blame), including the 100 ms flip-skew assertion near line 315 (read it on main); rate and failing assertion list recorded. Same x20 at head later (Integrate).
3. Fallback draw cost at 1080 on 2 CPUs (taskset 0,1, LO hub) on a synthetic pictured deck: p50/p95/p99 of the live-draw job, and under rapid GOs. Decides Q119 lock and Q125.
4. Worker load on RAPID GOs on the LO hub (not only fast GOs): jobs per GO, queue depth, job lengths; derives HEARTBEAT/hard-limit values (Q123), ring size (1.4), ADMIT_WINDOW_MS input.
5. Audit: where the message types live (1.), whether the stand-in is resident in the render worker, host.ts worker spawn/respawn, apps/demo shim vs capabilities, shell output window, whether the link's file fill fetches every manifest file.
6. Arm H investigation (it needs the picture path, so it starts at milestone M1 of C1, see 4); everything else above finishes before T0 freezes.
   The Phase 0 numbers are appended to this plan (section 9) and cited in docs/design/29.

## 4. Tracks, dependency graph, merge order

Graph: Phase 0 -> T0 (contracts + fakes + stubs + shared-file prep) -> {A, B, C1, C2, D, E-helpers} fully parallel -> C1-int (needs real A and B) -> E-arms -> Integrate. A, B, C1 have NO build-time dependency on each other.

How A, B, C1 stay independent (decision, replacing "C develops against contracts and resolves at rebase"): T0 lands (a) the contract file; (b) FAKE implementations faithful to the contract: fake render side (stack with the eviction semantics, flip ok/missing, ring emitter), fake asset side (picture and fallback jobs with controllable decode time, settle events, cancel), written to be run as test doubles; (c) compile-ready STUBS in the real modules (no-op expectFlip, empty ring, trace emitter, picture job answering `unsupported`), all dormant; (d) ONE shared contract suite (e.g. picture-contract.test.ts) parameterised over {fake, real} implementation per side; A's and B's tracks must make their real implementation pass it; C1's tests run against the fakes. So merge order is a statement about passing contract tests, not about who finishes first. The first test that needs the real pair (C1-int: link-core with the real LayerStack and real asset-lane code in one process, including "GO within 150 ms when the successor arm arrives first" on the real stack) is a small step after A and B merge; C1's own version of that test runs on the fake.

### T0 Contracts, fakes, stubs (orchestrator, merge first)

Files: apps/output/src/picture-contract.ts (new: types and constants), fake/stub files, the message-union variants (once), e2e/ports.ts + ports.test.ts (rows for prerender LO, prerender no-LO, one spare), docs/b1-contracts.md.
Contracts: (1) AssetJob 'picture' {key, hash, w, h, cue, role, fallbackFor?, rank, gen}; AssetReport {key, decodeStartAt, decodeEndAt, bytes, gen}; heartbeat {gen, at}; cancel semantic "decode already started is closed on resolve"; (2) render 'flip' {layers:[{layer,key}], at, fadeMs, cue, seq} (ALL layers of a cue in one message, one frame), flip ack ok | missing(key), held report {key, at, seq}, `expectFlip(keys)`; ring record {seq, kind: go|flip|stall-run, at, frames, maxDur, totalDur} and `dropped`; (3) link trace {#seq, t, mono, kind: arm|flip|held|giveup|fbstart|fbcancel|jobstart|jobend|send|stall|respawn, key, cue, lateness?} and `dropped`; (4) switch grammar `?picture=off` (test-mode gated like unitTurnMs; a documented venue switch is an open default, see Q-list note); (5) constants: PICTURE_FIRST_DRAW_MS=150, PICTURE_MAX_WIDTH=1920, RING sizes (from Phase 0), RING_STALL_MS=25, LATE_TIMER_FAIL_MS=150, watchdog constants (placeholders until Q123), HOLD_BOUND_MS=183.3 with the derivation comment; bounds.test.ts.
Tests: type-level, ports.test.ts, contract suite against the fakes. Acceptance: typecheck/lint/unit green; APP_VERSION stays 0.12.5; no behaviour change; pushed (and in the first staged PR).

### Track A: renderer (stacks, composite scale, flip ring)

Files: packages/renderer/src/{stacks.ts,stacks.test.ts,engine.ts,gpu.ts,canvas2d.ts, new ring.ts}, apps/output/src/render.worker.ts, golden configs (no re-record unless composite changes pixels at scale 1).
Work: eviction-safe stack: `expectFlip(keys)` protects the armed GO target of EVERY layer of the cue until its flip (cross-layer flip on one frame), not only flipPending (main stacks.ts:213-222 / stacks.test.ts:112 covers only flipPending); flip ack `missing(key)` when the target was lost; 1920->window scale at composite; coalescing ring with `dropped`.
Tests (red by temporary revert, mutation patch committed): (1) offer(A); offer(B) before requestFlip(A) keeps A (red at stacks.ts:221), queued B promoted after flip, latest wins; (2) later arm never evicts while expectFlip(A) set; (3) multi-layer cue: arm of next cue between expectFlip and flip evicts none of the layers; flip of all layers in one frame; (4) evict after the probe, before the flip -> `missing`; (5) canvas2d 1920x1080 bitmap onto a 3840x2160 target at dest 3840x2160 (call-trace), gpu rect-uniform scale test and clamp; hot-lint green; (6) ring: GO/flip with #seq, stall runs coalesced with exact frame counts, `dropped` increments exactly on overflow, snapshot ordered, size test derived from the Phase 0 rate; size-256 mutation turns the dropped assertion red; (7) lateFlips unchanged. Acceptance: renderer unit green; contract suite green with the real stack; pixel-identical when bitmap == window size; goldens local compare equal to main (docker unavailable; the PR CI golden job is the real gate, notes say so).

### Track B: asset worker (picture job, pools, 1920 cap, cancel, heartbeat)

Files: apps/output/src/{asset.worker.ts,lanes.ts,lane-stats.ts,asset.worker.test.ts,lanes.test.ts,asset.lanes.browser.test.ts, new picture-decode.ts}.
Work: job kind 'picture' (OPFS read, createImageBitmap of the 1920 PNG/WebP, never above 1920; defensively refuses a >1920 row); Lanes named permit pools, `decodePool: job.kind==='picture' ? 'picture' : undefined` (main has one pool, maxDecodes 2 at lanes.ts:155); rank-ordered queue with the admission rule of 1.2 (never start a non-preemptible decode while R0/R1 waits); fallback job as a separate chain; cancel: waiters reject at once, in-flight createImageBitmap closes its bitmap on resolve; job span end = real decode settle; per-job trace to the link (start/end, pool, lane, gen); heartbeat.
Tests (red first): picture and photo decodes never wait on each other; cancelled in-flight decode closes the bitmap exactly once and span end >= decode end; a cancelled job never reports delivered; rank order and admission (stale-order property test with rank, shared with C1 on the fake); fallback chain does not block the next arm; corrupt picture -> error report/quarantine; heartbeat cadence under a long decode; hot-lint. Microbench: 20 rapid pictures cancelled, bitmaps closed == created. Acceptance: unit + lanes browser test.

### Track C1: link race and fallback (the single point of risk, now smaller)

Files: apps/output/src/{link-core.ts,link.worker.ts,link-core*.test.ts,host.ts,host-protocol.ts (chaos hook)}.
Work: everything in 1.2, 1.3 (link side: watchdog, respawn, generation discard), 1.4 (link trace), 1.7 (capability-off base path), liveSince.
Tests (red first, on the fakes): (1) GO within 150 ms of the GO when the successor arm arrives first; (2) contract pin: message order flip(N) then arm(N+1) per layer; (3) give-up at GO+150 by monotonic clock, not at arm; a timer 35 ms late plus a tick check gives up at the first tick, no 185 ms hold; wall-clock step or hub skew changes nothing; (4) probe ready -> zero fallback jobs; not ready -> fallback at the GO; (5) probe ready then evicted -> `missing` -> fallback started at once; (6) picture first -> fallback cancelled and closed; fallback first -> picture replaces only while live; stale-cue property test with rank; (7) superseded cue's picture and fallback cancelled; (8) liveSince late-send, take-over, hub restart, render restart; (9) Q116 lateness recorded with fake timers; (10) picture error, failing fallback (both fail -> stand-in, no loop), quarantine; (11) neither held at +150 -> stand-in flipped; (12) watchdog cases (1.3); (13) capability-off/?picture=off/plain GO message streams equal to base; (14) trace ring dropped counter and wrap. Acceptance: link-core suites green; bundle check; one local 1080 rapid-GO smoke at taskset 0,1.
C1-int (after A and B): real-stack version of (1) and (5), cross-layer cue, plus the stall e2e smoke.

### Track C2: output defaults (nearly independent; ships early as its own PR)

Files: apps/output/src/{main.ts,switches.ts,switches.test.ts,diagnostics.ts,perf-health.ts}, apps/shell/README.md, e2e/electron additions.
Work: resolution() default 1080 (Q105.a) at dpr 1/2 and on a 4K screen, ?res override and regex kept, header comment, hold-image size, 4K alarms to Diagnostics (Q105.d), `?picture=off` switch parsing (grammar from T0), shell/demo audit result (1.9). It changes behaviour while the picture constant is still false, so it needs its own unit tests, the existing e2e that read output size run locally, the goldens compare, and a review lens; it can be its own small PR before B1 (Q122).

### Track D: hub, domain, operator gate, demo, docs (flip prepared, not merged)

Files: packages/domain/src/{prerender.ts,prerender.test.ts,goLive.ts}, apps/hub/{src,test}/prerender-_, golive tests, apps/hub/src/pptx/_, apps/operator/src/{services,lib} gate tests, apps/demo and its tests, docs/design/{29,12,15,11}, apps/hub/src/pptx/README.md.
Work: (1) tests with `prerender:{on:true,store:true}` end to end: goLive rows (3840+1920, stand-by), manifest `files`, W33 critical line, /capabilities and /health, import whole-slide plan on a no-LO hub (Q120), LO hub keeps plan (Q27.b), prerender.add accept/ignore (stale key ignored); (2) manifest handling: if the link's file fill loads every manifest file, the link skips 3840 rows (C1/C2 request through contract) else the hub omits 3840 from `files` only, with a goLive test; (3) e2e seeding helper: PUT API with exact dims, known key, before and during GO (paused_during_service for non-current keys), synthetic fixtures; (4) W33 effect on the operator checklist with fixtures lacking pictures; (5) apps/demo audit and tests (1.9); (6) the flip commit prepared (prerender.test.ts:115, design 29 s1.11/s2.5/s9) and NOT pushed until Integrate, with hub tests run both ways; (7) design 29 s1.6 text; (8) a HUB-SIDE hypothesis for arm H: measure CPU at the GO (goLive rows, W33 judgment) on 2 CPUs, fix belongs to D if it is the cause. Acceptance: hub vitest files, domain tests, `pnpm test` unit green; nothing changes while the constant is false (run before/after).

### Track E: test infrastructure and arms

Helpers first (E-helpers, parallel, unit tests on synthetic traces, no browser): e2e/flipring.ts classifyLost (strict 1.6, `dropped===0` precondition, S1 residue print), realFramesBetween on recorded frames only with coverage failure, holdVerdict(hold, 183.3, 150) subtracting max(lag, giveup lateness), causalCheck (1.5, wrap guard, pool-attributed spans, busy-loop mutation test, one offender), memsample.memBounds with deadline, reportonly.ts with the blocking-hang-fails rule, queue permit-wait print-only.
Spec layout (to protect shards and avoid serial-mode masking): LO-hub arms live in their OWN file e2e/prerender-lo.spec.ts, no-LO in e2e/prerender.spec.ts; each arm is self-contained (resets its own state), describes use default mode with a beforeAll hub, NOT serial, so one failure never skips the rest; where an arm truly needs order it is placed last in its file (H goes last until closed). Hubs: LO with ORDO_PRERENDER=on, no-LO with ORDO_LIBREOFFICE=off + on. Placement: the LO file goes into the lighter shard, chosen from Phase 0 counts and re-measured after the arms are written, not "check if skews".
Arms: E (GO timing at 1080 non-blocking plus E4k FYI plus first-GO number), H, I, J, K, L, M (no-LO only), N, P1 (both hubs, repeated, with mutation), Q (3840 cap: ?res=3840x2160 uses the 1920 copy upscaled, fidelity, and a pictured cue edited across a 3840 and a 1920 window on ONE hub: staleness across sizes; mutation), stall/watchdog (1.3), S7 cases: take-over, hub restart, picture error near the bound, fallback that also errors, each measured by flip time from the ring (tells 150 ms from 1.5 s) and each with a mutation (section 6). Tags: @nightly = E, J, K, L, M, N and the LO-hub variants of H and I (Q124 decides); PR CI = no-LO H and I, P1, Q, S7, stall, liveSince, pre-flip safety.
CI: nightly.yml does not exist on main (workflows: audit, ci, docker-*, pages, pr-preview, shell-build). It is created with schedule + workflow_dispatch, retries 0 (CLI `--retries=0`, ORDO_CI unset), `--grep @nightly`, timeout 120 min as a backstop, trace artifacts. ci.yml's e2e step (`pnpm e2e --shard=k/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait`) gains `--grep-invert @nightly`; shard composition is re-derived from `--list` counts after the change. Because GitHub generally only dispatches a workflow file that exists on the default branch, nightly.yml and the ci.yml change land in the FIRST staged PR (section 8), so it can be dispatched on the later PR branches. Because retries 1 would mask arm failures, CI annotations "flaky" (passed on retry) in any prerender file are treated as a FAIL by the release gate (read the JSON report), and the PR says what the retry does.
Acceptance: helper unit tests green; arms pass the gate (5).

### Arm H design (the round-8 open defect: plain GOs flipped 126/188/270 ms late, 3 of 7 at 2 CPUs, off arms 0-1 late, cause unknown)

The commits 1f643a3 and d0b8c00 are LOST, so "against 1f643a3" cannot be run; the equivalent is a set of toggles on the rebuilt code (test-mode switches) whose combinations are compared sequentially: (a) base path (?picture=off), (b) pictures on with flip-before-arm order, (c) pictures on with the next cue's picture job suppressed, (d) pictures on with hub rows absent (hub work at GO), (e) pictures on with the admission rule. Sequence: at milestone M1, run each variant x10 at taskset 0,1 on the LO hub in a SEQUENTIAL off/on layout like the original arm (off window, then on window, separate runs, never paired in one run, so shared noise cannot cancel a defect); use the flip ring to attribute (next cue's decode/upload during the plain GO; hub goLive/W33 at GO; arm/flip reorder). Only then C1b and D fix the cause; the fix may be the admission rule (C1), a hub change (D), or both.
Gate for H: sequential off/on comparison (pictures-on lateness <= off + one frame for every GO) AND the 30-run acceptance of section 5; plus the unit invariant C11 (plain GO stream equals base, a by-construction guard, not the proof).

## 5. Release gate (final head, retries 0, heavy lock, logs under scratchpad/b1r/gate/ AND copied into the PR via artifacts or a gist-free log summary)

Statistics (replaces flat counts). With zero failures in N runs, the 95% upper bound on the true failure rate p is about 3/N: 10 runs -> 26%; 20 -> 14%; 30 -> 10%. Observed old rates: H 43% (3/7), L 10%, I 7-10% (Q118). Therefore: H and L on the LO hub at taskset 0,1: 30 consecutive runs with zero failures (bound 10%), preceded by the 10-run investigation runs; H on no-LO and L on no-LO: 15 runs zero failures; P1: 10 per hub zero failures plus 1 mutation run (defect rate not previously observed); E: 30 a side, printed, non-blocking. Arm I on the LO hub cannot have zero failures by Q118: 30 runs, print k/30 and each failure's cause; allowance = every failure is the Q118 form (real picture-held wait, causal check true positive) AND k <= 5 of 30 (about 17%, above the 1-in-10 to 1-in-14 owner-accepted rate with noise margin); anything else (non-causal failure, pictureBlockedMs>0 with no overlap evidence, wrap, dropped>0, hang) is a stop. Arm I on no-LO: 15 runs zero failures.
Order and budget (cheapest decisive first; a measured minutes-per-run table from Phase 0/E fills the budget; ceiling 12 machine-hours, a gate over budget stops and reports): 1) lint, typecheck, unit, build, bundle check; 2) contract/mutation suite (section 6: every mutation red) ; 3) PR-equivalent e2e at retries 0, shards 1/2 and 2/2, phones, shell, fidelity, goldens locally-equal; 4) no-LO 1080 arms (H, I, L, P1, Q, S7, stall, liveSince); 5) LO 1080 arms at taskset 0,1 (H x30, L x30, I x30, P1 x10, J/K with and without ?picture=off, M no-LO, N both hubs, ring dropped===0 everywhere); 6) 3840 no-LO J, K, L, P1 x3, Q, N blocking; LO J, K, L, N report-only with deadline; WebGPU SwiftShader report-only; 7) pptx-media.spec.ts:133 x20 under load, head vs main (Phase 0 baseline), listed in PR, not "fixed"; 8) overload check at 1080 (phones-live-load style; ORDO_E2E_REAL_GPU only if a GPU exists, else stated open).
Stop rule: ONE failure of a blocking arm outside the Q118 allowance, any dropped>0, any arm wrap, or any mutation that stays green = STOP, diagnose with the flip ring and traces, fix, then restart that tier. No rerun-until-green.
Local vs CI disagreement: CI is the merge gate and also the stricter on environment (pinned goldens, 2/4-CPU runners); a local pass with a CI failure = stop and diagnose; a CI pass that needed a retry on any prerender test = fail; a local failure with a CI pass = stop (retries 0 is stricter). The orchestrator dispatches nightly.yml on the PR branch and requires it GREEN at the final head before merge, logs linked in the PR (including the 3840 LO hard deadline outcome, printed). "Merge on green" (standing Q2.b) is therefore "CI green AND nightly dispatch green AND local gate green".
Gate fits CI: after the first staged PR, record per-shard minutes on the runner (Node 22 toolchain; actions on 24 majors) and the LO-file placement; the new PR specs must stay under the 90-minute limit with margin (shard 2 was about 33 min of tests).

## 6. Mutation table (test -> mutation -> expected red), gate item 2

Each mutation is a committed patch under tools/mutations/<id>.patch applied by a script; the gate applies each and requires the named test red, then reverts.

| id    | test(s)                      | mutation                                                                                                                                                     | expected red                                                |
| ----- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| m1    | C1 test 2 and C1-int         | remove flip-before-arm order                                                                                                                                 | order pin; arm L hold                                       |
| m2    | A tests 1-3, C1-int          | remove expectFlip protection (incl. one layer of a multi-layer cue)                                                                                          | stack unit; cross-layer test                                |
| m3    | C1 test 3, arm L             | anchor give-up clock at arm instead of GO                                                                                                                    | give-up test                                                |
| m4    | C1 test 6                    | fallback not cancelled when picture lands                                                                                                                    | cancel test                                                 |
| m5    | C1 test 6                    | later picture replaces a non-live cue                                                                                                                        | stale-cue property                                          |
| m6    | C1 test 7, S7b               | disable cancelSuperseded                                                                                                                                     | unit AND S7b (e2e must go red)                              |
| m7    | C1 test 9, arm L             | remove Q116 subtraction / tick check                                                                                                                         | lateness + hold verdict                                     |
| m8    | B tests                      | picture pool merged with photo pool                                                                                                                          | pool test                                                   |
| m9    | A test 6                     | ring size 256                                                                                                                                                | dropped assertion (every arm)                               |
| m10   | C1 test 5                    | no revalidation at flip time (probe trusted)                                                                                                                 | evict-after-probe test                                      |
| m11   | C1 test 12, stall e2e        | watchdog disabled                                                                                                                                            | about 5-6 s (Supervisor)                                    |
| m12   | rank property, arm L         | rank ignored (fallback below next arm)                                                                                                                       | stale-order property                                        |
| m13   | arm H unit C11, H            | plain GO runs probe/job/timer                                                                                                                                | stream-equality; H sequential gate                          |
| m14   | arm I / causal unit          | busy-loop in picture lane; plus one mutation per hole (cancel record before decode end; wrap; non-picture lane decode)                                       | exactly one offender; each hole's synthetic red             |
| m15   | arm I                        | pictureBlockedMs: picture holds a general permit                                                                                                             | pictureBlockedMs>0                                          |
| m16   | P1 (both hubs)               | picture file missing/corrupt, fallback disabled                                                                                                              | P1 red                                                      |
| m17   | Q                            | upscale removed (3840 window draws 1920 unscaled); stale bitmap after edit across 3840 and 1920 windows                                                      | scale pixel check; staleness by pixel/key                   |
| m18   | S7a-c                        | S7a: fallback delayed to 1.5 s; S7b: cancelSuperseded off (m6); S7c: stale picture served after edit (asserted by pixel/key, not "squares or picture drawn") | each red; flip time from ring distinguishes 150 ms vs 1.5 s |
| m19   | liveSince e2e                | give up at once for late-sent job                                                                                                                            | liveSince/take-over/hub-restart e2e                         |
| m20   | S7 fallback-errors           | fallback error unhandled                                                                                                                                     | e2e (not unit-only)                                         |
| m21   | bounds.test.ts               | change 150/183.3/150, the watchdog's 160/400 (Q144) or the fresh grace 400 (Q145) without the doc                                                            | unit red                                                    |
| m22   | pre-flip link test           | output reads rows while capability off                                                                                                                       | stream-equality red                                         |
| ef17  | bounds, watchdog, O11 helper | HEARTBEAT_MISS_MS back at 120 (Q144)                                                                                                                         | bounds pinned values, watchdog Q144, armhelpers O11 limit   |
| ef18  | watchdog, picture-link       | fresh grace unscaled in the watchdog (Q145)                                                                                                                  | Q145 unit cases (fake and real sides)                       |
| ef19  | link-core                    | LinkCore passes the 1080 fresh grace (Q145)                                                                                                                  | link-core Q145 wiring                                       |
| ef20  | watchdog, bounds             | fresh grace capped at 400 (Q145)                                                                                                                             | Q145 values and docs                                        |
| ef21  | watchdog, picture-link       | HUNG judged while the thread is silent (O4 'beats but no progress')                                                                                          | Q145 with O4; fresh 3840 long first draw                    |
| ef22  | armhelpers (arms' O11 check) | fault-free check misses fresh verdicts and respawns                                                                                                          | watchdogVerdicts unit case                                  |
| ef23  | picture-link                 | a flipAck 'missing' of what was held at the GO sends only the fallback (no expectFlip, no live stand-in; F13)                                                | F13 not-ready GO after a missing ack (fake and real sides)  |
| gs1   | picture-link, link-core      | the link posts no goSeen at a GO's receipt (GateFix3, arm M reload)                                                                                          | GateFix3 cases (fake and real sides; LinkCore)              |
| gs2   | cue-flip, picture-link       | the render worker ignores goSeen                                                                                                                             | cue-flip goSeen cases; GateFix3 case (real side)            |
| gs3   | cue-flip                     | goSeen drops every layer's pending flip                                                                                                                      | cue-flip goSeen keep cases (own cue, companions)            |
| gs4   | cue-flip                     | a base-path re-send of the live key is a ring flip on the next frame                                                                                         | cue-flip re-send case                                       |
| gs5   | cue-flip                     | goSeen leaves an older cue's flipCue of a key already live                                                                                                   | cue-flip settle case                                        |
| gs6   | cue-flip                     | goSeen keeps an older plain cue's pending base flip                                                                                                          | cue-flip base-path drop case                                |
| gs7   | link-core                    | goSeen posted for a GO the state ignored                                                                                                                     | link-core GateFix3 case                                     |
| pz1   | link-core                    | the no-frame check judges across a pause of the page (Answers13, arm M reload 'never flipped')                                                               | link-core Answers13 pause case                              |
| pz2   | link-core                    | after a pause, a silent render worker's silence counts from its last telemetry, not the resume                                                               | link-core Answers13 pause case (silent clause)              |
| pz3   | link-core                    | while the page does not paint, the no-frame check keeps its count (restart at the first painted tick after a pause)                                          | link-core Answers13 painting case                           |
| gc1   | engine                       | after the draw the frame is never taken back when a GO arrived during it (O46, arm M in-frame window)                                                        | go-guard in-frame cases                                     |
| gc2   | picture-link                 | the GO counter written after the receipt is stamped (O46)                                                                                                    | picture-link O46 case                                       |
| gc3   | engine                       | no GO from the counter applied before the frame flips (O46)                                                                                                  | go-guard between-frames case                                |
| gc4   | go-counter                   | a GO the link is still writing is taken (torn cue and go) (O46)                                                                                              | go-counter write-in-progress case                           |
| gc5   | stacks                       | a frame taken back releases the bitmaps the restored frame shows (O46)                                                                                       | stacks checkpoint case; go-guard bitmaps                    |
| gc6   | stacks                       | a restore forgets an upload of content the frame did not move (O46)                                                                                          | stacks checkpoint upload case                               |
| gc7   | hub static                   | outputs served without Document-Isolation-Policy (no GO counter) (O46)                                                                                       | output-isolation header case                                |
| gc8   | cue-flip                     | the counter GO taken but not applied at the frame (O46)                                                                                                      | go-guard cases                                              |
| fx3   | arms J, K, L (1080, no-LO)   | every flip of a GO scheduled at the hub's now + 200 ms, not at once (O26: the arms' timing mutation; Run selects the 1080 arms only)                         | arms J and K late (hold); arm L lost                        |
| o48   | canvas2d sprites             | the opaque full-frame layer drawn with 'copy' again (O48: an extra full-canvas pass every frame in Chromium)                                                 | canvas2d opaque layer case                                  |
| hw1   | hub CPU pool                 | the pool starts its worker without letWorkerLimitsHold (O52: NODE_OPTIONS=--max-old-space-size=8192 gives it an 8 GB heap)                                   | worker-heap cpu case                                        |
| hw2   | hub goLive worker            | the goLive worker starts without letWorkerLimitsHold (O52: an 8 GB heap under the same flag)                                                                 | worker-heap golive case                                     |
| hw3   | importers runBounded         | runBounded starts its worker without unsetting the V8 heap flags (O52: the *.limits heaps are 8 GB)                                                          | bounded-run cases (all three)                               |
| hw4   | hub worker heap              | letWorkerLimitsHold leaves --max-semi-space-size set (O52: a wider young generation, 704 MB against 608)                                                     | worker-heap cpu and golive cases                            |
| gf9a  | engine idle frames           | every frame is drawn again (before GateFix9: an unchanged frame redrawn 60 times a second)                                                                   | engine.idle cut, floor, video, uploads                      |
| gf9b  | engine idle frames           | a running fade counts as unchanged                                                                                                                           | engine.idle crossfade                                       |
| gf9c  | engine idle frames           | the frame that ends a fade is not drawn                                                                                                                      | engine.idle crossfade                                       |
| gf9d  | engine idle frames           | a new live stack version (flip, refresh in place) counts as unchanged                                                                                        | engine.idle cut and refresh                                 |
| gf9e  | engine idle frames           | a new video frame of the same generation counts as unchanged                                                                                                 | engine.idle video                                           |
| gf9f  | engine idle frames           | a new clear colour counts as unchanged                                                                                                                       | engine.idle clear                                           |
| gf9g  | engine idle frames           | a new test pixel counts as unchanged                                                                                                                         | engine.idle test pixel                                      |
| gf10a | cue-flip stand-in slot       | goSeen does not make the GO's cue an owner of the stand-in slot (epoch 10: a live stand-in before its expectFlip refused)                                    | contract S5c (real side)                                    |
| gf10b | cue-flip stand-in slot       | a stand-in before any message of its GO does not poll the GO counter                                                                                         | cue-flip GO counter case                                    |
| gf9h  | engine idle frames           | the last drawn compositor is not compared                                                                                                                    | engine.idle context restored                                |
| gf9i  | engine idle frames           | no IDLE_REDRAW_MS floor                                                                                                                                      | engine.idle floor                                           |
| gf9j  | engine idle frames           | a frame not drawn uploads no armed content                                                                                                                   | engine.idle uploads                                         |
| gf9k  | engine idle frames           | no contextrestored listener (a blank restored 2D canvas waits for the floor)                                                                                 | engine.idle context restored                                |
| a18a  | render worker frame glue     | a frame skipped because the canvas shows it counts as undrawn for the B1 flip ring (O55: render-frame.ts counts framesDrawn only)                            | render-frame glue                                           |
| a19a  | arms J, K forced window      | the forced stand-in window without its hold (no fallbackDelay: the fallback can beat the give-up; O58)                                                       | arms J and K: a GO whose first flip was not its stand-in    |
| gf11a | engine frame copies          | changedOnly ignored: an idle floor redraw of an unchanged frame is copied again (before GateFix11)                                                           | engine.idle copies                                          |
| gf11b | output snapshot request      | the main thread never asks for changed-only copies                                                                                                           | snapshotRequest                                             |
| gf11c | render worker snapshot       | the render worker drops the snapshot message's changedOnly                                                                                                   | arm Q2: copies of an unchanged screen                       |
| gf11d | engine frame copies          | a new snapshot period takes no fresh copy of an unchanged frame                                                                                              | engine.idle period change                                   |
| gf11e | engine frame copies          | the frame that ends a fade does not count as new (a copy of the last fading frame stays the hold's)                                                          | engine.idle fade end                                        |
| gf11f | engine frame copies          | changed-only copies are never taken (the hold keeps its first copy)                                                                                          | engine.idle copies; arm Q2: copies since the edit           |
| gf13a | asset worker picture glue    | a fallback the lanes drop unstarted never ends its queue entry (the one fallback slot held for ever; gate epoch 13, arm J)                                   | asset worker GateFix13 fallback case                        |
| gf13b | asset worker picture glue    | a picture the lanes drop unstarted never ends its queue entry (a live job counted open in every beat)                                                        | asset worker GateFix13 picture case                         |
| gf13c | asset worker picture glue    | a stand-in the lanes drop unstarted never ends its queue entry (the stand-in slot held for ever)                                                             | asset worker GateFix13 stand-in case                        |
| gf14a | engine frame skip            | a frame with a flip pending under the GO guard is drawn though it shows nothing new (gate epoch 14, sw2-seams A: the due flip late)                          | engine.idle GateFix14 not-due case                          |
| gf14b | engine frame skip            | a frame not drawn while a flip waits under the GO guard leaves its checkpoint open (bitmaps let go are never closed)                                         | engine.idle GateFix14 commit case                           |
| gf16a | stand-in then real flip      | a real flip on its stand-in's own frame fades from the unseen stand-in (gate epoch 16 tier 5, arm L hook: the frame ended after the next GO)                 | stacks GateFix16 cut case                                   |
| gf16b | stand-in then real flip      | every flip from a stand-in is a cut, also over a stand-in on screen (guidance 40's refresh fade lost)                                                        | stacks GateFix16 cut case, second half                      |
| gf17a | link flip order              | the armed cue's job of a layer is sent before that layer's flip (gate epoch 17, arm J ?picture=off: the armed content took the GO's slide's stack)           | link-core GateFix17 flip-order case                         |
| gf17b | link delivered re-arm        | a delivered key a held report did not show while young is not looked at again (the GO's slide off screen until the 2 s sync or the next GO)                  | link-core GateFix17 re-arm case                             |
| gf17c | stack queue                  | the next cue's content takes the queue from a pending flip's target (a GO during a fade loses its slide)                                                     | stacks GateFix17 queue case                                 |
| gf17d | stack queue                  | a newcomer let go behind a protected or flip target is not reported (no held report tells the link)                                                          | stacks GateFix17 queue case (dirty)                         |
| o84a  | stack content role           | an armed-role newcomer evicts a GO's live-role content that came before its flip (the stack depends on the two ports' order again; Q198)                     | stacks O84 cases; render-frame O84 case                     |
| o84b  | render worker content role   | the render worker's asset glue drops the content's role (every content role-less: the armed cue's content evicts the GO's again)                             | render-frame O84 case                                       |
| o69a  | operator hand-back           | the operator never reconciles with the hub's state in fallback (the hand-back never completes; O69)                                                          | chaos-operator: core dies during the hand-back              |
| o76a  | compositor goldens harness   | a held frame (GateFix9's skip) is drawn blank and counted as drawn (O76: the harness keeps the last drawn image only for undrawn frames)                     | golden:compositor strip-*:during (3 cases)                  |

Unit-only items that remain (listed in the PR as pins, not proofs): the contract-order pin between link send order and stack behaviour on the fakes (real pair covered by C1-int), A2b/U6-style stack cases not reproducible end to end, and anything else the review lens 4 finds without an e2e.

## 7. Review lenses (five reviewers + one critic, each in a clean worktree at head)

1. Correctness/never-stale: stale cue, older cue, edit-while-live, take-over, cross-size edit. 2. Ordering/races/clocks: sync() order, cancel paths, timers vs ticks, monotonic anchor, restart, watchdog. 3. Performance/hot path: hot-lint, bitmap lifetimes, memory (N), rank/admission cost, bundle. 4. Test honesty: every e2e has a mutation in section 6, no assertion weaker than its claim, "unit only" labelled, "reconstructed" labelled, report-only exactly per Q108/Q114/Q109.b, blocking hangs fail. 5. CI/ops/docs/privacy: workflows, shard balance, nightly dispatch evidence, docs match, no sermon names, PR notes accurate (unit counts exact). Critic last, may BLOCK; fix and re-review the blocked lens only.

## 8. Land: staged PRs (default; Q122)

Only dormant or behaviour-neutral parts are staged against main early; they create real CI and a real backup on origin.
- PR-1 "test infrastructure": T0 contract/fakes/stubs, e2e/ports rows, helpers + unit tests, mutation tooling, nightly.yml, ci.yml `--grep-invert @nightly` (shard counts re-derived), docs/design/23-testing.md. Behaviour-neutral. First CI timing of the new workflow shape.
- PR-2 "output defaults": Track C2 (1080 default, Diagnostics alarms, ?picture=off parse), with its e2e/golden/shell evidence. Behaviour change by owner decision Q105.
- PR-3 "pictures dormant": A + B + C1 (+ C1-int) + D tests, hub side with `PRERENDER_ON=false`; all output code dormant; pre-flip test proves base-path equality.
- PR-4 "Pictures on" (0.13.0): the flip commit, arms, docs, gate evidence, nightly dispatch green, `chore: bump APP_VERSION to 0.13.0` as the LAST commit.
  Version rule: Q122. Each PR gets the usual release-gate subset: CI green, plus for PR-3 and PR-4 the arms they contain. PR-4's body facts: scope; Q104-Q119 applied; arms and evidence (numbers, counts, mutation proofs); Q118 known arm I LO rate with cause and strips later; @nightly arms (E,J,K,L,M,N and LO H/I) not in PR CI, evidence = nightly dispatch logs and worker-run logs; goldens only in the pinned container in PR CI; WebGPU real-GPU run is an open risk; Q108/Q114 3840 LO memory runaway known and shipped; pptx-media flake pre-exists on main with measured rates (Phase 0 and head); S1 residue printed per arm; reconstructed assertions list; retry-masking statement; unit counts exact.
  Push, open PR via `gh api`, subscribe_pr_activity, merge on green per the rule in section 5.

## 9. Unknowns and how the plan handles them

- Q98.a, Q99.a, Q100.a, Q101.b, Q102.a, Q103.a: contents unknown; the docs on main state none (no Q-numbers in design 29). "Depends on none" was an assumption, not a safety: they were in force and might govern the chain, 3840 rows or the switch. Asked NOW as Q121, before T0 freezes contracts; default on conflict stays the Q104-Q119 text.
- e2e source not recovered: arm shapes and non-pinned thresholds are reconstructed (flagged in the PR).
- Link manifest fill of 3840 rows: Phase 0 audit + D step 2.
- Bundle margin: previous build used 7.4 % of the 8 % budget; output baseline 185256 B read from tools/bundle-baseline.json on main. Check on main in Phase 0, again at each staged PR; picture code lives in the asset worker chunk but link-core and the render worker also grow, so the output initial is measured, not assumed; Q126 only if exceeded.
- Real-GPU behaviour: unknown (SwiftShader only).
- Phase 0 numbers (fallback cost, rapid-GO load, ring rate, shard counts, pptx-media baseline): appended here when measured.

### 9.1 Phase 0 numbers (measured 2026-12-03 08:13Z-09:08Z on 14a1c07 = main 4c712d2 + docs; details docs/design/29-b1/notes/phase0.md)

- Bundle check on main: PASS (no Q126). Output initial 186,355 B vs 185,256 (+0.6 % of +8 %, headroom 13,721 B). The "+7.4 %" is the OPERATOR (599,976 B vs 558,385; headroom 3,079 B); stage +1.0 %.
- e2e shard counts (chromium + webkit-ipad + webkit-ipad-portrait): shard 1/2 = 93 tests (31 files), shard 2/2 = 93 (39 files: 67 chromium, 13 + 13 iPad); total 186 (ci.yml's "169, 91/78" is stale).
- pptx-media.spec.ts:133 x20 on main, retries 0: 0/20 at taskset 0,1 and 0/20 at 4 CPUs in this container. Failures: compositor not 'webgpu' (L247) 16 and 18; flip skew > 100 ms (L315) 2 and 2 (179.5, 11,678.2; 215.5, 11,034.6 ms); repeated WebGPU device loss (L607) 2 and 0. SwiftShader WebGPU is mostly not acquired here, so Integrate compares per assertion in the same container.
- Fallback (plain live draw) at 1080, LO hub, taskset 0,1, photo-heavy synthetic deck (9 photos a slide), cold at the GO: 12 MP photos p50 1027 / p95 1322 / p99 1370 ms (n 153); 3 MP photos p50 587 / p95 732 / p99 754 ms (n 78). Decode-bound: worker CPU busy p95 45-54 ms, synchronous draw p95 28-32 ms. Prepared (armed, paced Next): p95 189 ms (12 MP) / 62 ms (3 MP). p95 > 100 ms: Q125 is triggered.
- Worker load per GO: paced Next 1 job + 1 warm, 0-1 cancels, 1 in flight; rapid Next (300/150 ms) 1-2 jobs + 1 warm, 2 cancels, 3 in flight; jumps 2 jobs + 1 warm, 3 cancels, 4 in flight. Job run time p50 182 / p95 1161 / p99 1933 / max 2551 ms (12 MP); 231 of 670 jobs over 400 ms. Longest synchronous slice p99 52-115 ms, max 169.5 ms (2 of 670 over 120 ms).
- Q123 watchdog 120/400: not confirmed (a 400 ms in-flight limit kills healthy cold decodes; a 120 ms heartbeat miss on the asset thread is crossed by 143-170 ms slices): Q128.
- Flip ring: peak 8 coalesced stall runs/s, about 21 records/s with GO/flip records at 150 ms GOs; 65,536 records confirmed (theoretical coalesced maximum 43.3/s x 333 s x 2 = 28,800). RING_STALL_MS 25 kept.
- ADMIT_WINDOW_MS input: >= the longest non-preemptible slice (max 170 ms here) plus B1's decode-to-upload; arm H sets the value.
- Audit: message unions live in packages/renderer/src/messages.ts (premise in section 1 corrected); the stand-in is NOT resident in the render worker (Q129); the asset worker heartbeats only to the main thread every 250 ms (dead after 5 s); the link fill downloads every prerender row's file, 3840 included; the demo hub answers prerender off without `setting`.

Q128. (Raised by Phase 0.) The Q123 numbers on main's data: a 400 ms hard limit on a job in flight would kill the asset worker on most cold photo-heavy fallbacks (p50 587-1027 ms, waiting on asynchronous decodes while the thread is free), and a 120 ms heartbeat miss on the asset thread is crossed by synchronous draw slices of 143-170 ms. Options: (a) keep 120/400 but redefine: the hard limit counts time with NO progress (no heartbeat and no decode settle or slice event), the heartbeat is posted between slices and slices are capped at 50 ms (design 29's 50 ms raster task) so 120 ms means stalled; (b) raise the numbers (for example 250 ms miss, 2.5 s hard limit: the stand-in then flips up to about 2.6 s after a stall); (c) keep 120/400 as wall-time limits and accept restarts on cold decodes. Recommendation: (a).

Q129. (Raised by Phase 0.) There is no stand-in resident in the render worker: every slide drawing runs in the asset worker, so at +150 ms with nothing held, and on a stalled asset worker, nothing new can be flipped without an asset job. Options: (a) the asset worker sends each armed and live cue's stand-in bitmap (cheap: text and colours, no photos) ahead with the arm, and the render worker keeps it for exactly those cues (memory: two 1080 bitmaps); (b) the render worker learns to draw a minimal stand-in (text on the background colour) itself; (c) "stand-in" means the hold image (the last frame stays) plus the degraded line, no new drawing. Recommendation: (a).

## 10. Owner questions (only where a decision is genuinely needed)

Q120. The flip of PRERENDER_ON also turns on the import side effects on hubs WITHOUT LibreOffice (whole-slide plan with stand-in and record, raster pictures of many-point shapes, CONVERTER_VERSION 3 paths), design 29 s1.11 says one switch. Hubs without LibreOffice include the demo VM hub (apps/demo, browser-run) and a hub started for the Electron shell. Options: (a) one switch for all hubs, demo included (the demo's shim then answers on:true); (b) one switch for real hubs, the demo hub stays `prerender: off` (recommended: demo is a browser VM, no store budget, no operator bake); (c) split the switch so no-LO import keeps today's behaviour. Recommendation: (b), LO hubs keep today's plan (Q27.b). Needed before the flip, not before T0.

Q121. Please restate, or confirm none governs, Q98.a, Q99.a, Q100.a, Q101.b, Q102.a, Q103.a: their text was lost with the container and they were "in force". This plan builds the chain, the 3840 handling and the switch from Q104-Q119 only. Options: (a) restate them now; (b) confirm they concern none of: the fallback chain, the stand-in, the 3840 rows, PRERENDER_ON, the output defaults, the arms (recommended if true); (c) skip, accept that a late conflict can invalidate frozen contracts. Recommendation: (a) or (b) before T0 freezes.

Q122. Landing shape. Options: (a) four staged PRs (infra, output defaults, dormant pictures, pictures on) as in section 8 (recommended: behaviour-neutral parts reach main and CI early, no 17k-line single PR, real backups); (b) two PRs (everything dormant, then the flip); (c) one PR as before. Also: does each staged PR bump APP_VERSION (standing rule "one bump per PR as last commit"), or only the final PR (0.13.0)? Recommendation: (a), bump only PR-4 because PR-1 to PR-3 change no venue behaviour except PR-2, which gets 0.12.6 if you want the 1080 default visible.

Q123. Asset-worker stall policy (the watchdog). Declare the worker stalled when a job is in flight longer than a hard limit while a live cue waits, or no heartbeat arrives; then flip the stand-in (or hold image), respawn the worker, redo only the live cue's fallback. Options for the numbers: (a) 120 ms missed heartbeat, 400 ms hard limit, stand-in flip within about 450 ms of the stall (recommended; derived from Phase 0 job lengths, adjustable); (b) tighter 60/250 (risks killing a legitimately slow decode of a large picture on 2 CPUs); (c) no kill, only flip the stand-in and wait (the stalled worker keeps all later cues late: not recommended). Also confirm that this stand-in/hold flip is allowed to exceed the 150 ms first-draw bound (it is a stall path, not a normal GO). Recommendation: (a) and yes.

Q124. Where the LO-hub, 2-CPU-sensitive arms run. PR CI uses retries 1, so a real 1-in-10 failure (arm I, Q118; arm H history) passes on retry about 90% of the time and fails about 1% of PRs: it hides rather than gates. Options: (a) LO-hub H and I are @nightly (retries 0), the no-LO variants run in PR CI, and a green nightly workflow_dispatch on the PR branch is required before merge (recommended); (b) a separate PR job for the LO arms with retries 0 on the runner (strongest, but arm I fails about 1 in 10-14 by the Q118 rate, so it would randomly block PRs); (c) leave them in PR CI with retries 1 and say in the PR that retries mask it. Recommendation: (a), with the PR stating the nightly evidence.

Q125. (Only if Phase 0 shows the fallback draw p95 at 1080 on 2 CPUs above 100 ms.) Arm the NEXT cue's fallback during idle time so a GO is only a flip? This changes Q119 ("start the fallback at the GO") for cues that are not yet live: more idle CPU and memory, zero GO-time work. Options: (a) yes, idle pre-arm, cancelled on any live activity (recommended if the number is above 100 ms); (b) no, start at the GO as decided and accept the margin (about 46 ms at 137 ms); (c) lower fallback quality at 1080 on LO hubs. Not asked if the number is under 100 ms.

Q126. (Only if triggered.) The output initial bundle exceeds the +8% budget (output baseline 185256 B on main), or `bundle-report --check` already fails on main in Phase 0. Options: (a) split code into the asset worker chunk, no re-baseline (default); (b) re-baseline tools/bundle-baseline.json, owner-visible; (c) cut scope. Recommendation: (a).

Q127. Q116 said the give-up timer's own lateness is recorded "from Date.now()". A wall-clock step or hub skew can make that figure immediate or infinite, so this plan measures it from a monotonic clock (performance.now), anchors the 150 ms clock at the link's local receipt of the GO, and keeps Date.now() only in the trace. Options: (a) monotonic primary, Date.now in trace (recommended, same intent: the timer's own lateness is subtracted, the 183.3 bound unchanged); (b) keep Date.now() literally. Recommendation: (a).

## Appendix: Challenge log

Two reviews were received (R1 "round-8 defects", R2 "plan/process"); items are labelled R1b/R1i, R2b/R2i by order. "Took" means built into the plan above; where I took it partly, the part and the reason are given.

### R1 blockers

- R1b1 worker stall watchdog: TOOK in full (1.3, Q123): heartbeat, hard limit, stand-in flip, respawn with generation discard, injected-stall e2e with a bound that separates ~450 ms from 10 s, mutation m11. Not taken: "draw the fallback elsewhere" (no other thread on main draws slides; only noted as a Phase 0 audit question about the render worker).
- R1b2 Q119 ranking starvation: TOOK (1.2): R0 newest live fallback, older cues' jobs cancelled at once, admission rule for non-preemptible decodes, property test with rank (m12), rapid-GO worker load measured on the LO hub (Phase 0 item 4).
- R1b3 fallback cost vs bound: TOOK (Phase 0 item 3, 1.2): measure before locking Q119; idle pre-arm built only if p95 > 100 ms and only after the owner agrees (Q125, because it changes Q119); stand-in at +150 when nothing is held.
- R1b4 arm H: TOOK mostly. Took: next-cue picture admission window, sequential off/on gate (the paired-in-one-run control is DROPPED because shared noise could hide the defect), investigation before C1b design, H x10 at taskset 0,1 plus the 30-run acceptance, no serial-mode masking (own file, default mode, H last). Not taken as stated: "against 1f643a3-equivalent": those commits are lost, so I use toggle variants on the rebuilt code instead.
- R1b5 stale cache probe: TOOK (1.2, tests): revalidate at flip, `missing` ack, fallback at once, evict-after-probe test (m10), cross-layer protection of the armed target (A test 3, m2).
- R1b6 Q116 timer/clock: TOOK with one owner-visible deviation: monotonic clock instead of Date.now() (Q127 asks to confirm), local receipt anchor, tick checks, lag-meter gap kept out of subtraction by construction; the 183.3 bound and the 150 ms late-timer check unchanged.
### R1 improvements

- Ring sizing/coalescing/dropped in every arm/size-256 mutation: TOOK all (1.4, m9); typed array >= 64k plus coalescing, sized from the LO-under-load rate.
- Causal check holes, mutation per hole, busy-loop one offender, print max/p99: TOOK all (1.5, m14), mutations committed.
- Q109.a strict superseded: TOOK (1.6), synthetic unit tests, S1 residue printed and listed, Q119 effect measured before/after via a test-mode switch.
- S7 mutations, 150 ms vs 1.5 s bound, cross-size edit e2e, fallback-errors e2e, P1 on both hubs repeated: TOOK all (arms list, m6, m16-m20). Unit-only items listed as pins.
- liveSince blocking in PR CI with take-over and hub restart: TOOK (1.2, no-LO hub, m19).
- Q113 first draw skip: TOOK: printed per window, plus first-GO figure in E.
- Pre-flip safety link test and both-ways flip: TOOK (1.7, m22).
- Process: required nightly run at final head, derivations in comments, test that fails when a bound changes: TOOK (section 5, 1.8, m21). Partly: 3840 LO hard deadline is a printed report-only outcome, not a blocking one, per Q108.
- Hold-bound honesty (drop time/16.7, fail on no coverage, print coverage): TOOK (1.4).
### R2 blockers

- R2b1 Track C not independent: TOOK, and chose T0 fakes + stubs + one shared contract suite so A, B, C1 merge in any order (section 4).
- R2b2 Track C oversized: TOOK: C1 (race, fallback, liveSince, watchdog link side, trace) and C2 (1080, Diagnostics, ?picture=off parse, shell/demo notes).
- R2b3 file ownership leaks: TOOK: a single-owner list (section 2); design/29 is D only, ports.ts T0 only, design/23 E only, design/24 and digests Integrate only, playwright.config.ts E with default no edit; message types located (inline in link-core/asset.worker/render.worker/host-protocol, no messages.ts) and added once by T0 in a new contract file.
- R2b4 Arm H design and confidence: TOOK: investigation before design (milestone M1), sequential gate, 30-run acceptance with the 3/N bound, hub-side hypothesis assigned to D. Retries-1 CI masking addressed in R2b5.
- R2b5 retries 1 masks LO arms, shard budgets, serial skips: TOOK: Q124 recommends @nightly for LO H/I with no-LO in PR CI; "passed on retry" counts as a gate fail; separate LO file in the lighter shard, shard counts measured in Phase 0 and after; non-serial describes. Not decided alone: the CI placement itself is an owner call (Q124).
- R2b6 nightly.yml missing, grep-invert, cron-only: TOOK: nightly.yml is created in PR-1 (dispatchable later), ci.yml `--grep-invert @nightly` with shard re-derivation, nightly workflow_dispatch green on the PR branch before merge.
- R2b7 red-first and mutation discipline, squash vs no rewrite: TOOK: table (section 6) mapping every test to a mutation; no red commits and no squash: red proven by temporarily reverting or by committed mutation patches.
- R2b8 demo VM hub: TOOK: Track D audit (1.9), demo stays off proposed in Q120, apps/demo tests and pages-demo e2e, Dockerfile/ORDO_PRERENDER check.
- R2b9 shell and Node 24: TOOK: C2 unit test and e2e-shell assertion, README note (1.9). Corrected a premise: ci.yml's project node-version is 22 (#65 moved the actions to Node 24 majors), so the gate is re-timed on the first staged PR rather than assuming a toolchain change.
- R2b10 bound hygiene, report-only deadline: TOOK: 150, 183.3 and 150 late-timer are pinned (not re-derived), 25 is documented as an engineering choice, deadline firing on report-only is a printed outcome and a blocking hang fails (1.8).
- R2b11 Q98.a-Q103.a: TOOK: asked now (Q121), the plan no longer claims independence.
- R2b12 release gate vs CI, budget, stop rule: TOOK (section 5): CI is the merge gate, disagreement rules, ordered tiers, a 12-hour ceiling, stop rule.
- R2b13 bundle budget: TOOK: baseline file read (185256 B), `--check` on main measured in Phase 0 before T0; the Q126 trigger is stated.
### R2 improvements

- Dependency graph with stubs: TOOK (section 4).
- Split C: TOOK (C1/C2); C2 may ship as an early PR (Q122).
- Earlier dormant PRs: TOOK as the default (section 8, Q122). The "mirror to a second remote or bundle file" idea is NOT taken: the durable place is origin plus main through staged PRs; a local bundle is what was lost.
- Statistical acceptance: TOOK (section 5), with 30 runs for H and L on the LO hub; arm I allowance by Q118 stated.
- Honest rebuild flagging: TOOK (section 2, PR body).
- Causal-check hole unit tests first with the three synthetic cases: TOOK (1.5, m14).
- pptx-media baseline in Phase 0 and the 100 ms skew assertion read on main: TOOK (Phase 0 item 2).
- Q120 asked now, not default-yes, including demo and shell hub: TOOK (Q120).
- Shard balance counts and own spec file in the lighter shard: TOOK (section 4 Track E, Phase 0 item 1).
- CI rule for the branch with no PR: TOOK, adapted: main's ci.yml does not run on other branches, so local typecheck/lint/unit before each push, a nightly local sweep, and a manual ci.yml dispatch on the branch after each merged track.

## Owner answers (2026-12-03)

- Q122: one PR (B1 at 0.13.0, the bump as the last commit). Work in progress is pushed to the PR branch after every step.
- Q120: one switch for all hubs, the demo VM hub included.
- Q123 (a): watchdog at 120 ms missed heartbeat and a 400 ms hard job limit; the stand-in flips about 450 ms after a stall; this stall path may exceed the 150 ms first-draw bound.
- Q121: Q98-Q103 recovered verbatim from the session history (recovered-history.md): all six concern how arms E and H judge GO timing (samples, medians, rank test, per-GO figure, nightly) and the operator bundle; none governs the fallback chain, the 4K picture size, the switch or the output defaults.
- Q124, Q125, Q126, Q127: not asked yet.
- Q124 (a): the LibreOffice-hub variants of arms H and I are @nightly (retries 0); their no-LO variants run in PR CI; a green nightly workflow_dispatch on the PR branch is required before merge, and the PR states that evidence.
- Q127 (a): the give-up timer's lateness and the 150 ms clock use a monotonic clock (performance.now); Date.now() is kept only in the trace.
- Q120 is "one switch for all": the demo VM hub and a shell-started hub follow the same switch (on). This REPLACES the plan's proposal (b): apps/demo answers prerender on, and Track D tests the demo with pictures on.
- Q122 is "1 PR": section 8's staged PRs are replaced by ONE PR from claude/gallant-cray-w126y8 with APP_VERSION 0.13.0 as its last commit. nightly.yml and the ci.yml change still go in that PR; since a workflow file that is not on the default branch generally cannot be dispatched, the nightly evidence is the gate's local retries-0 runs plus, after the PR is open, the `pull_request` run of any job the PR adds; the PR says so.
- Q98-Q103 (recovered, recovered-history.md): Q98.a arms E and H judge over about 5 interleaved windows per arm comparing medians, every limit kept; Q99.a the operator bundle lands as is, lazy-loading the picture card and strip slot is the next release's first item; Q100.a fix the cause of late flips, arm E compares medians against pooled no-picture windows; Q101.b arm E is @nightly; Q102.a arm E uses a one-sided Mann-Whitney rank test, at most 1 % false alarms per run, about 15 windows a side, with an A/A false-alarm check (<= 5 %) and an injected +0.7 late-flip power check before use; Q103.a it judges every GO's flip delay with that rank test (own A/A and power checks), falling back to a per-window gate for big regressions only if power is lacking. Q105.b later made arm E non-blocking at 1080 with an E4k FYI arm: arm E's rank test is built and printed with its A/A and power checks, and does not gate.
- Workers for the rebuild run the worker model at medium effort.

## Owner answers (2026-12-04)

- Q129 (a): the asset worker sends each armed and live cue's stand-in bitmap (text and colours, no photos) with the arm; the render worker keeps it for exactly those cues (a per-layer stand-in slot, about two 1080 bitmaps). The +150 flip and the stalled-worker flip show that stand-in.
- Q128 (a): the watchdog keeps 120 ms and 400 ms but counts only time with NO progress (no heartbeat, no decode settle, no slice end), not wall time in flight. Slide draw and picture prepare slices are capped at 50 ms so the heartbeat keeps coming.
- Q125 (a)+(b): the next cue's fallback stays armed and warm as on main; a jump to an unprepared photo-heavy cue shows the stand-in at +150 ms and the full slide when ready (about 0.6-1.3 s on a 2-CPU LibreOffice hub). Q119 is unchanged.
- QD1 (a): the service-worker demo hub (`?hub=legacy`) keeps answering prerender off; it has no picture store or routes. The VM demo hub follows the one switch (Q120).
- QD2 (a): no bake in the demo; on the VM demo hub a heavy slide goes live with the W33 line and the screens draw it live.
- Q105.d (orchestrator reading of the recovered text "4K alarms move to Diagnostics"): timing alarms of a screen running above 1080 (over the 1080 bound but within the relaxed 4K ceiling) are reported in the operator's Diagnostics, not as live-banner alarms; the 1080 bounds keep their banner behaviour.

## Owner answers (2026-12-04, second batch)

- Q130 (a): in the nightly pull_request run, an arm I failure on the LibreOffice hub of exactly the Q118 form (causal check true positive) within a wait-size limit is printed as a stated outcome and the run stays green; any other failure is red. No re-run until green.
- Q131 (a): when nothing is held and no stand-in is ready at +150 ms (a fresh worker, or a photo-only slide whose stand-in is empty), the previous slide stays until the stand-in or the slide is ready; logged to Diagnostics and counted. Never an older cue after a newer one was shown.
- Q134 (a): gate void runs only for a fixed, code-checked list of environment reasons (browser crash, compositor not acquired, hub not started), fixed before the gate starts, at most 2 per 30 runs, each listed in the PR.
- Q137 (a): the 12-hour ceiling covers the blocking runs; print-only runs (3840 report-only, arm E, the pptx-media comparison) run afterwards as evidence on the same code.
- 4K uploads (a): the operator uploads and requires only the 1920 picture and the 640 preview; the hub lists only 1920 rows to screens until a screen can draw 3840; the hub still accepts 3840 PUTs; stored pixels and PRERENDER_VERSION unchanged.
- Q132/Q138 (a): W33 reads 'N slides of "T" have no picture yet. In this service the screens draw them themselves, so they may appear a moment late.' (PICTURE_MARK kept), for every hub including the demo, and stays critical.
- Q133 (a): the checklist gets 'After importing or editing slides, leave ordo open on this computer for a few minutes before the service so it can make pictures.' Q78.a's sentence ('Press Make the pictures now before Go live', recovered-history.md) returns with the button.
- Q136 (a): the PR is squash-merged; the squash message is the PR summary with one trailer pair.

## Orchestrator decisions (2026-12-04, from the advisor guidance in docs/design/29-b1/guidance/)

- O1 Q118 vs Q128: Q128 (later) wins for the asset worker's prepare and slide-draw slices; Q118's deferral covers only the render worker's draw/upload of a finished picture. The slide draw stays one slice until labelled measurements name it (guidance 56); the largest remaining gap is reported and arm I's rate re-measured after slicing; the causal check reasons per slice.
- O2 Q125 "armed and warm": exactly one bitmap armed per layer, the picture if ready, otherwise main's live-drawn slide; one flip record per GO.
- O3 W33 counts a slide as pictured only with a row of size <= 1920 (guidance 67).
- O4 Watchdog: SILENT = no beat of the current generation for 120 ms; HUNG = beats but no progress of a live job (slice end, decode/read settle, report) for 400 ms; judged only with a live job outstanding and after the generation's first beat; respawn budget 2 per 60 s, then pictures off for that window until the oldest counted respawn is 60 s old (guidance 60); no stand-in flip when the live cue is already shown.
- O5 Stand-in slot: owned by the held (flipping) cue first, else the expected cue (guidance 48 amendment to guidance 21 D3); a stand-in flip parks the pending real cue instead of settling it (guidance 49). One spelling 'standin' everywhere. The stand-in draws on its own canvas (guidance 55); an empty stand-in (no visible text) is never flipped (Q131).
- O6 Q105.d: every raster/upload alarm of a screen whose raster budget is above the 1080 budget is a Diagnostics note (guidance 66).
- O7 e2e specs at the flip: decided per file in writing (guidance 77: 3 pinned off, 11 on), no blanket pin.
- O8 Arm I allowance gains a wait-size limit and prints the interval for k/30.
- O9 Link trace: 131,072 records, recorded only in test mode or behind the trace switch (guidance 42, 62).
- O10 Before merge: docs/design/29-b1/ (plan, recovered-*, notes, guidance) does not land on main; decisions move to ADR 0017 (guidance 38, 80).

## Owner answers (2026-12-04, third batch, 16:32Z)

- **Q139, watchdog on a fresh worker: grace.** A newly started or respawned asset-worker generation is judged SILENT against a longer limit, 400 ms (the HUNG limit), until its first job ends. After that the normal 120 ms (HEARTBEAT_MISS_MS) applies. A worker that never beats at birth is still caught, at 400 ms. HUNG is unchanged. This refines O4.
- **Q140, arm H: keep deferred.** The render-side cost of compositing the outgoing finished picture stays deferred (Q118/O1) and goes on the post-B1 list. Arm H blocks only on late plain GOs (over 183.3 ms); the P50/P99 split is printed as evidence.
- **Q141, Q125 jump hold: subtract the scheduled wait.** The stand-in hold verdict subtracts the GO's deliberate scheduled wait (the trace field `schedMs`, clamped at 0) as well as link lag and give-up timer lateness. It does not allow for a missed render frame: a missed frame still fails.
- **Q142, slide draw in one piece: known exception.** The asset worker's slide draw stays one turn, an exception to the Q128 50 ms slice cap. The release notes record it: typically 40-53 ms, at most about 100 ms on 2 CPUs. Splitting it (one more canvas per layer: about 8 MB at 1080, 33 MB at 4K) goes on the post-B1 list.

## Orchestrator decisions (third batch)

- **O11.** The gate prints the longest gap between asset beats as the link sees it, per run, warm and fresh generations apart. If a warm generation's longest gap in a run with no fault injected reaches HEARTBEAT_MISS_MS (120 ms), that is a defect to fix before merge, not a print-only finding.

## Owner answers and orchestrator decisions (fourth batch, 2026-12-05)

- **Q143, 4K: a longer silence limit (owner).** The SILENT limit scales with the window's pixel count: HEARTBEAT_MISS_MS (120) × max(1, w×h / (1920×1080)), capped at the HUNG limit (400 ms). So 1920×1080 stays 120 ms and 3840×2160 is 400 ms. The fresh-generation grace (Q139) is unchanged at 400 ms. O11's warm-gap rule uses the window's scaled limit. The 1920 window's 118.5 ms on the LibreOffice hub stays inside 120 ms; the gate prints it.
- **O12, F3 (picture and fallback both fail).** Q131 decides it: when the stand-in is ready at +150 ms, it stays on screen. The link must not flip the base path's undrawn slide key over a held, ready stand-in. The asset worker reports a failed fallback draw to the link, and the link counts and logs it. This is fixed before the gate.
- **O13, F5 (no live key after a render restart).** This is a blocking liveSince case (plan 1.2), fixed before the gate. After the Supervisor restarts the render worker, the live cue is redrawn: its picture if it is held, otherwise the stand-in or the base path.
- **O14, F4 (downloads with the capability off).** When the picture capability is off or unknown, the output requests no picture files: plan 1.7 and guidance 24 want zero picture requests. Arm pre-flip safety asserts 0, and m22's baseline follows.
- **O15, F2 (HUNG after a live rerank).** The watchdog counts only jobs the asset worker has started and not ended. A picture reranked or queued without a job start is not a live job. Fix it with a red-first unit case; arms K and Q must not respawn without a fault.
- **O16.** The unattributed-wait bound against the off arm stays print-only. The base path's message stream is not changed, not even in test mode.
- **O17.** O11 is judged over the whole run, as built.
- **O18.** apps/hub review2 item 6 and pptx-scene smartart M6 are pre-existing load-sensitive wall-clock tests, identical on main 4c712d2. They are not changed in B1 and are not loosened. The gate runs the unit suite under the heavy lock with nothing else heavy running. A failure of either is re-run once alone and reported in the PR as load-sensitive. Any other failure is red. A follow-up issue is listed in guidance 36.

## Owner answers (fifth batch, 2026-12-05)

- **Q144, base silence limit 160 ms (owner).** HEARTBEAT_MISS_MS becomes 160. The warm SILENT limit is 160 × max(1, w×h / (1920×1080)), capped at 400. So 1920×1080 is 160 ms and 3840×2160 is 400 ms. O11's warm-gap rule uses that limit. This replaces Q143's 120 ms base and the 120 ms in Q123a and O4.
- **Q145, the fresh grace scales too (owner).** A fresh or respawned generation's grace is 400 × max(1, w×h / (1920×1080)): 400 ms at 1080 and 1600 ms at 3840. It holds only until the generation's first job ends. HUNG (400 ms with no progress on a started live job) is unchanged.
- **O19.** O15 is read this way, as built: HUNG counts only started, not-ended live jobs, and SILENT is judged while any live job is outstanding, started or not.

## Owner answers (sixth batch, 2026-12-05)

- **Q146, ping before a verdict (owner).** When the watchdog reaches a SILENT or HUNG verdict, it does not respawn at once. It posts a ping on the asset port and waits up to 400 ms (PING_CONFIRM_MS). Any message from the current generation in that window cancels the verdict: a pong, a delayed beat, or any other message. For HUNG, cancelling also needs progress on the live job, or a pong whose reply says the job is still running (the worker includes its current job and last progress stamp). Only a window with nothing from the generation confirms the verdict and respawns. The trace records each ping, its outcome and the wait. A frozen worker is caught at most 400 ms later than before. The respawn budget counts only confirmed verdicts.
- **Q147, stand-in draw in one piece (owner).** The stand-in draw stays one turn, a documented exception like Q142's slide draw. O11 prints, and does not fail, a warm gap over the limit when the trace shows the gap is one known one-turn draw (slide or stand-in) and no verdict was confirmed. Any confirmed fault-free respawn still fails the arm.
- **O20.** A1 is read this way, as built by EFix2: HUNG is judged only while the generation beats within its warm limit. A silent thread is judged by SILENT.

## Owner answers and orchestrator decisions (seventh batch, 2026-12-06)

- **Q148, "ready" means held (owner).** Until the render worker holds the cue's picture, main's live-drawn slide is also armed for that cue. A GO then shows the picture if it is held, otherwise the full live-drawn slide, with the Q125 stand-in only for an unprepared jump. Once the picture is held, the live-drawn arm may be released.
- **Q151, free the slot on cancel (owner).** Cancelling a picture decode frees the asset worker's picture slot at once. A late result from the cancelled decode is closed and dropped, never shown. Bitmap accounting must balance.
- **Q152, accept the live text fix and drop the picture (owner).** This replaces Q76.a for B1. A live text fix on a slide with a picture row is accepted. That slide's picture rows stop matching: the link compares row.key, so a stale row never fits. The slide is drawn live until it is rendered again. The operator menu's 'fix its text in the editor after the service' refusal for pictured slides is removed. The critic's e2e case: hotfix, then GO shows the corrected text, with no old picture.
- **Q153, build the 4K arms; the GPU arm is listed (owner).** Build J, K, L and N at 3840: blocking on the hub without LibreOffice, report-only on the LibreOffice hub (Q108/Q114). The WebGPU arm L (Q109.b) is listed as not run in the PR, because this machine has no working GPU.
- **O21 (Q149).** The reading is confirmed. A generation that never beats is judged SILENT at its fresh grace, counted from the watch, then the Q146 ping, then the budget.
- **O22 (Q150).** Arm L fails if, while its cue is live, a GO shown only by its stand-in is not replaced by its full slide within STANDIN_REPLACE_MS. The stand-in-only count is printed against ?picture=off.
- **O23 (F-I1).** chaos-output (d) failed 2 of 20 at head against 0 of 20 on main: after a reload the output stays black. This is investigated and fixed before merge as a possible regression. If the cause is shown to be the environment (device loss that main shows equally under the same load), the evidence goes in the PR. The test is not loosened.
- **O24 (F-I2).** units-live :192 fails 8-10 of 10 at head against 4 of 10 on main, on 2 pinned CPUs, with pictures on or off. The difference between head and main is found and fixed before merge. Main's own 4 of 10 is listed in the PR as a pre-existing 2-CPU limit. The bound is not loosened.
- **O25 (F-I4).** Where the device cannot bake (deviceCanBake false: the demo, phones), the import card and the PowerPoint report use the W2 wording, 'made on a computer with Chrome or Edge'.
- **O26 (Q154).** Arms J, K and L may be shown red by a timing mutation only (fx3). Their rank and revisit rules stay held by unit mutations (guidance 24 G3.B4), and the PR says so.

Owner answer, 2026-12-06 (Q155):

- **O27 (Q155).** The four 3840 arms (J, K, L, N) are first run on main at 3840 on 2 pinned CPUs without LibreOffice, with the ?picture=off sides, by the same harness and counts. If main also loses or lates GOs there, the 3840 arms block only on the full 4-CPU run and are report-only on 2 CPUs, and the PR prints both sides' counts. If main keeps up on 2 CPUs where head does not, it is a regression and is found and fixed before merge. No bound is loosened.

Owner answers, 2026-12-06 (Q156-Q158), and orchestrator decision O31:

- **O28 (Q158).** The 3840 regression in arms J and K (bilinear 2x upscale at composite) is fixed by pre-scaling: each picture and stand-in is scaled to the window size once, when the render worker receives it (and again on a window resize), not on every frame. Smoothing stays linear, so the look and the WebGPU parity are unchanged. This replaces Q106 and Q110.c for the upscale. The extra memory (about 33 MB per held 3840 bitmap) is counted in the Q114 budget; if the budget would be exceeded, the step stops and asks. Proof: J and K at 3840 on 2 pinned CPUs keep up as main does (same harness and counts as O27), red first, plus a mutation that restores the per-frame upscale.
- **O29 (Q156).** O24 is closed: units-live :192 failed 25/40 at head and 31/40 on main, run alternately on 2 pinned CPUs. Main's rate is listed in the PR as a pre-existing 2-CPU limit. The bound is not loosened.
- **O30 (Q157).** O23 is closed: the 'never showed cue 1' form did not reproduce (0/40 head, 0/20 main; 2 of 60 head runs over both sessions). The PR states the earlier 2 failures, that they did not reproduce, and the white-screen rates on both.
- **O31.** After O28, the 3840 arms are re-run on 4 CPUs. The hooked windows and arm N, which main cannot run, block on 4 CPUs by O27. If they still fail there after O28, the cause is found and fixed; if the fix would conflict with a recorded decision, it is asked.

Owner answers, 2026-12-06 (Q159, Q160):

- **O32 (Q159).** O28's pre-scale in the render worker stays as built (3ab8257). The 3840 timing arms (J, K, L, N, including the hooked windows) are report-only on every CPU count and hub; they are committed, run, and their counts printed against main's. The PR lists the 3840 timing gap against main (J and K on 2 CPUs) as a known regression. This replaces O27's and O31's blocking rule for 3840 timing. Nothing is decoded above 1920 in the asset worker (Q110.c stands). The 1920 arms stay blocking as before.
- **O33 (Q160).** The Q114 memory ceiling at 3840 is raised to 800 MB; the 1080 ceiling is unchanged. Arm N's memory check at 3840 blocks at 800 MB (its lateness is report-only by O32). The constants block, ADR 0017 and the PR state the new 3840 figure.

Owner answer, 2026-12-07 (Q161):

- **O34 (Q161).** The 3840 memory ceiling is 950 MB (replacing O33's 800 MB); 1080 stays at 680 MB. Arm N's 3840 memory gate keeps judging the maximum and stays blocking, as do its growth, bitmap-balance, ring and every-GO-drawn checks. The constants block, bounds test, ADR 0017 and the PR state 950 MB and the observed 742-876 MB.

Owner answers, 2026-12-07 (Q162, Q163):

- **O35 (Q162).** WebGPU in this container (no GPU): the failing WebGPU checks (mutations ab44-ab47's golden:compositor baseline, 'WebGPU acquired but its frame differs from Canvas 2D on 100.0% of the background'; pptx-text :83 'Expected: webgpu, Received: 2d', 2 of 5) are first run on main 4c712d2 in this container by the same commands and counts. If main shows the same behaviour, they are excused locally (a void pattern for exactly these messages, the tier 2 driver may re-run a baseline that failed only by it), CI's runners decide them, and the PR lists them. If only the head shows it, the cause is found and fixed before merge.
- **O36 (Q163).** e2e split-full :220 (g), which fails 5/5 on main and at head in this container, is diagnosed and fixed before the gate, not voided. The fix is failing-first; if the cause is outside the product (the container or the harness), the fix goes where the cause is, and nothing is loosened.

Owner answer, 2026-12-07 (Q164), and orchestrator decisions O38-O40:

- **O37 (Q164).** Arm L's hooked window (GO every 170 ms, 150 ms give-up, decode hook) judges the 183.3 ms stand-in hold as blocking only on 4 CPUs; on 2 pinned CPUs it is report-only and prints each hold against the bound. The PR lists the 2-CPU tail (185.0-189.6 ms in about 2 of 11 clean runs after the clock fix 50dd1f5) as a known limit. Guidance 58 rule #1 (give-up anchored at max(receipt, send)) stands. Mutation fx4's baseline runs on 4 CPUs so it is judged where the hold blocks. Arm L's other windows are unchanged.
- **O38.** A frame committed before a newer GO but drawn after the GO's receipt stays classed 'stale' (lost); no reclassification.
- **O39.** The gate runs this container's Chromium with CHROMIUM_KEEP_GL_SWITCHES=1, so it keeps the suite's --use-angle=swiftshader as CI does (Answers10: with it, the compositor golden and pptx-text :83 pass 5/5 on main and head). The O35 void patterns stay as a backstop and any void is printed.
- **O40.** The 3840 timing arms are report-only (O32); arm N's 3840 memory gate blocks at 950 MB (O34). The print-only tier 6 follows these.

Orchestrator decision, 2026-12-08 (O41, replacing O39's scope):

- **O41.** O39's CHROMIUM_KEEP_GL_SWITCHES=1 put every gate run on SwiftShader. The timing tiers then ran 1.3-5x slower (tier 0 projected 955 min against 720), and arm N's GPU process grew about 7 MB/s (max 2995 MB at 1080, 4199 MB at 3840) where without it arm N stayed flat (max 464 MB). O39 now applies only to tiers 1-3 (correctness and goldens, as CI runs them). Timing tiers 0, 4 and 5 and tier 6 run as before O39. Before the gate restarts, the GPU-process growth under SwiftShader is compared with main 4c712d2: the same long cue cycle on the same deck, both with the switch on, sampling per-process RSS. If main's GPU process grows alike, it is SwiftShader and is listed in the PR as CI-decided; if only head grows, it is a product leak of GPU-side resources, found and fixed failing-first before merge.

Owner answers, 2026-12-08 (Q165, Q166):

- **O42 (Q165).** Arm M's residual in-frame window (a frame the render worker had already started when `goSeen` arrived can still draw the replaced cue's upgrade, up to about 7 ms after the link's receipt of the GO; 9 of 132 aimed GOs after GateFix3, 0 of 99 at arm M's own timing) is kept as is. O38 and arm M are unchanged and no flip is delayed. If arm M stops the last gate epoch on this window, the gate returns to the owner.
- **O43 (Q166).** Before the last gate epoch, arm M runs 50 times at the head, at taskset 0,1 with the switch as tier 2 runs it, under the heavy lock. If 'never flipped' (or any other arm M failure) recurs, it is diagnosed from the printed ring and fixed failing-first before the gate; nothing is loosened. Each failure and the count go in the notes.

Orchestrator decisions, 2026-12-08 (O44, O45):

- **O44.** Gate epoch 4 stopped in tier 1 on lint, caused only by biome table padding in a notes file under docs/design/29-b1/ (fixed in 94d39dc, padding only). The code key leaves that folder out, so the stop at key 7bd3369204ca04c0 could not be cleared. Two changes to the gate driver, each with a gate.test.mjs case shown red first: (1) `run` checks `biome check docs/design/29-b1/` before gate-start and, when it fails, refuses to start without writing a stop, so a docs slip never uses a code key; (2) `reopen` also accepts a key whose stop's only failure is a lint error confined to docs/design/29-b1/, and only once that folder passes biome. Every other stop stays sticky.
- **O45.** Epoch 4 ran no product test, so the gate gets one more epoch (5). If epoch 5 does not pass, the gate returns to the owner.

Owner answers, 2026-12-08 (Q167, Q168), replacing O42:

- **O46 (Q167).** Arm M's in-frame window (the replaced cue's picture flip, committed by the link before a GO, drawn up to about 7 ms after the link received the GO) is closed in the product, without delaying any flip. Direction: just before the render worker commits a frame, it checks a GO counter the link writes the moment a GO arrives, and drops an older cue's pending flip then. A ring record of when goSeen (or the counter change) reaches the render worker measures the window before and after. Failing-first; O38 and arm M's assertions are unchanged.
- **O47 (Q168).** After the fix, the gate runs one more epoch (6) at the fixed code. If it stops again, the gate returns to the owner.

Owner answers, 2026-12-09 (Q169, Q170):

- **O48 (Q170).** Before gate epoch 7, arm J 3840's page-side gap under SwiftShader (about 7.5 min idle between its two windows and about 7 min from its verdict to the test's end, the same before and after O46) is traced to where the time goes (page close, output prepare, or elsewhere). If the cause is in the product, it is fixed failing-first; if it is SwiftShader's own cost, the PR lists it as such for a report-only arm. Nothing is loosened.
- **O49 (Q169).** After O48, the gate runs epoch 7 at the new code key. If it stops again, the gate returns to the owner.
- **O50.** fx3 gets a row in plan section 6 (GateFix6's non-blocking ask).

Owner answer, 2026-12-09 (Q171):

- **O51 (Q171).** Epoch 7's stop (mutation i1: no Node 24 for the Pages VM build, and a baseline whose only test was skipped taken as green) is fixed in GateFix7 (4550a98, ca4b0a3). The gate runs epoch 8 at the new code key without a separate rehearsal of the remaining e2e mutations. If it stops again, the gate returns to the owner.

Owner answers, 2026-12-09 (Q172, Q173):

- **O52 (Q173).** GateFix8's worker heap fix (letWorkerLimitsHold in apps/hub pool.ts and golive-worker.ts, and runBounded's reset) gets committed mutations and plan section 6 rows before epoch 9: at least one that drops the pool's call and one that drops the goLive call, each red with its Expect matched.
- **O53 (Q172).** After O52, the gate runs epoch 9 at the new code key. If it stops again, the gate returns to the owner.

Owner answers, 2026-12-09 (Q174-Q176):

- **O54 (Q175).** GateFix9's idle floor is 250 ms, not 500 ms: an output whose frame has not changed still draws at least once every 250 ms. The PR and the release notes say that this changes main's behaviour too (an idle output no longer draws 60 frames a second).
- **O55 (Q176).** Before gate epoch 10: the render worker's flip-ring glue (a skipped frame counts as drawn) gets a unit test, red first, and a committed mutation. apps/output/src/picture.workers.browser.test.ts's conformance case, which fails about 1 in 10 runs on this machine before GateFix9 as well, is diagnosed; a cause in the product or the test is fixed failing-first; nothing is loosened.
- **O56 (Q174).** After O54 and O55, the gate runs epoch 10 at the new head. If it stops, the gate returns to the owner.

Orchestrator decision, 2026-12-09 (O57):

- **O57.** Answers18's whole unit suite under the heavy lock failed two tests that are not in the packages it changed and that passed alone 3 of 3 times: smartart.test.ts:431's 5 s bound (5152 ms) and apps/hub pptx-rasters-import.test.ts H6, seen once. Per O56 the gate runs epoch 10; tier 1 judges both under the O18 re-run rule. If H6 fails again in the gate, it is diagnosed, not re-run away.

Owner answers, 2026-12-09 (Q177-Q179):

- **O58 (Q178).** Arms J and K keep their hooked window as it is and gain a forced stand-in window: the fallback draw is held back (test-mode hook) so every GO in that window runs the stand-in path that GateFix10 changed. The window is judged against the same 183.3 ms bound; a check that the stand-in path ran on every GO is part of the window, shown red first (it fails when the hold is removed).
- **O59 (Q179).** The arms gain an env-gated Chrome-trace switch, off by default and test-only. Before epoch 11 it is used to catch a window with GateFix10's run 6 form (a warm beat gap of about 206 ms on a fresh page); a cause in our code is fixed failing-first; if the cause is outside our code, the evidence goes in the notes and the PR's 'Decided by CI' section. Nothing is loosened.
- **O60 (Q177).** After O58 and O59, the gate runs epoch 11 at the new head. If it stops, the gate returns to the owner.

Owner answers, 2026-12-10 (Q180-Q182):

- **O61 (Q180).** In tiers 1-3, every e2e run that opens a 3840 window (for example m18e's arm Q2 line, and any other mutation Run line or suite whose arms open a 3840 window) runs without CHROMIUM_KEEP_GL_SWITCHES=1, as O41 does for the timing tiers. Runs with only 1080 windows keep the switch. The driver selects this from the grep or spec, red first in gate.test.mjs, and prints which runs dropped the switch.
- **O62 (Q181).** After O61, the gate runs epoch 12 at the new head. If it stops, the gate returns to the owner.
- **O63 (Q182).** The gate does not set ARMS_CHROME_TRACE. If a gate stops on GateFix10's run 6 form, it is traced then.

Owner answers, 2026-12-11 (Q183, Q184):

- **O64 (Q183).** e2e units-live.spec.ts:192 (a GO-hurried arm job that can finish a few ms after its GO time, so the flip lands just past the 17 ms bound) is main's race: alone with the gate's flags, main 4c712d2 failed it 1 of 20 and the head 0 of 20. It is listed with O29's limit in the PR's 'Decided by CI' section with these counts. In tier 3 the gate judges it under the O18 rule: a failure of this test alone is re-run once, alone, and the gate stops only if that re-run fails; both results are printed. No bound is changed.
- **O65 (Q184).** Arm I's 1080 mutation Run lines (m14e, m26) run without CHROMIUM_KEEP_GL_SWITCHES=1, as the timing tiers and O61's 3840 runs do (with the switch arm I's Q115.a causal check failed 2 of 11 times; without it 0 of 10).
- **O66 (Q184).** After O64 and O65, the gate runs epoch 13 at the new head. If it stops, the gate returns to the owner.

Owner answer, 2026-12-11 (Q185):

- **O67 (Q185).** GateFix13's fix (a picture, fallback or stand-in job its lane drops unstarted now ends its queue entry, c2f56de) answers epoch 13's ask; a19a and its Expect lines are unchanged. The gate runs epoch 14 at the new head. If it stops, the gate returns to the owner.

Owner answers, 2026-12-12 (Q186-Q188):

- **O68 (Q186).** sw2-seams.spec.ts:194 (A) is a B1 regression to fix, not to list. GateFix14 found the cause without a bisect (GateFix9's frame skip drew a not-due flip frame under O46's GO guard, so the due frame's callback started late) and fixed it failing-first (39b3810; mutations gf14a and gf14b, c9c2c51). Alone with the gate's flags: 0 of 32 after the fix, 12 of 54 with the old frame skip. This answers ask (a) of epoch 14.
- **O69 (Q187).** e2e chaos-operator.spec.ts:674's hand-back probe (a 2 ms poll that can miss the hand-back window, about 1 in 6 on head and on main) is reworked on this branch so it observes the hand-back reliably, without loosening what the test asserts: the hand-back must still be required, and a change that breaks the hand-back must still fail it. The miss is reproduced first (the old probe failing alone with the gate's flags), then the new probe passes repeatedly, and a mutation that breaks the hand-back goes red with every Expect matched. The PR lists this as a change to a test main also has.
- **O70 (Q188).** O64's re-run-once rule for units-live.spec.ts:192 applies whenever that test fails in a tier 3 run, whatever else failed in the run. Every other failure in the run is still judged by its own rule; the re-run's result is recorded and printed.
- **O71.** After O69 and O70, the gate runs epoch 15 at the new head. If it stops, the gate returns to the owner.

Owner answers, 2026-12-12 (Q189, Q190):

- **O72 (Q189).** O61 is narrowed: in tiers 1-3 only runs whose windows are all renderer=2d (the arms and the timing and mutation Run lines O61 and O65 name) run without CHROMIUM_KEEP_GL_SWITCHES=1. Every run that opens a renderer=webgpu window, at any size (e2e-chromium-3840 included), runs with the switch, as CI does. Reason (GateFix15): without the switch this container's Chromium has no shared-image backing for a WebGPU swap chain at any size, so WebGPU tests fail on head and main alike. The driver selects this, red first in gate.test.mjs, and prints which runs dropped the switch. The Q134 void cap is unchanged.
- **O73 (Q190).** picture-arms-3840 (renderer=2d windows only) stays under O61, without the switch. GateFix15's suggestion to add an end-of-test WebGPU check to pptx-text:157 and the like is not taken in B1.
- **O74.** After O72, the gate runs epoch 16 at the new head. If it stops, the gate returns to the owner.

Owner answer, 2026-12-12 (Q191):

- **O75 (Q191).** Before gate epoch 16, the seven tier 3 parts no epoch has reached (picture-arms, picture-arms-3840, phones, shell, fidelity-pro7, fidelity-census, goldens-local) are scouted once each outside the gate, with the gate's commands and switch selection, so every remaining failure comes back in one round. Failures are re-run alone and compared with main, diagnosed and classified, not fixed; they go to the owner together. Because Answers23 changed only docs/design/29-b1/gate/ (outside the code key), the driver's `reopen` also accepts a stop the owner answered with a change to how the stopped run is run (O72 for epoch 15's e2e-chromium-3840 stop), naming the plan entry, recorded and printed; any other stop stays sticky. Then O74's epoch 16 runs.

Owner answers, 2026-12-12 (Q192-Q194):

- **O76 (Q192).** The compositor goldens harness (golden:compositor, the strip-*:during cases) is fixed on this branch: a read after a frame the engine did not draw (GateFix9's skip) returns the last drawn image instead of the empty canvas transferToImageBitmap leaves. Red first (the strip cases at the head before the fix), and a mutation that blanks the held frame still goes red with every Expect matched. The engine is not changed. The PR lists this as a change to a test main also has.
- **O77 (Q193).** The gate driver normalizes each worktree root to one placeholder before comparing head and main output, red first in gate.test.mjs.
- **O78 (Q194).** Electron is installed in the gate worktree from the local cache (`pnpm --filter @ordo/shell electron:install`, offline), and the driver refuses to start, writing no record, when the shell part's Electron binary is missing, red first in gate.test.mjs.
- **O79.** After O76-O78, the gate runs epoch 16 at the new head. If it stops, the gate returns to the owner.

Owner answer, 2026-12-12 (Q195):

- **O80 (Q195).** goldens-local counts a golden command's head and main output as equal when both exit codes match and every difference is a line only the head has, for a case that reads ok (a new passing case, such as B1's five scaled-* compositor cases). The driver prints those lines and their count. Any changed, missing or failing case still differs. Red first in gate.test.mjs. Then O79's epoch 16 runs.

Owner answers, 2026-12-13 (Q196, Q197):

- **O81 (Q196).** Epoch 16's tier 5 stop (arm L's hooked window on the LO hub: a GO never drawn) is traced and fixed in the product, not ruled. GateFix16 did this: a Chrome trace and a diagnosis ring showed the frame that first shows a stand-in also started the crossfade to a picture committed before that stand-in was ever seen, a full-frame mix inside rAF that the next GO's guard took back. Fix 7fac53d (a real flip on its stand-in's own frame is a cut), red first, mutations gf16a and gf16b. O37 is not extended.
- **O82 (Q197).** Arms J and K gain a ?picture=off window in test mode, so tier 5 can run the J/K off side. Red first where the driver or a unit test asserts the window exists; the J/K bounds are unchanged.
- **O83.** After O82, the gate runs epoch 17 at the new head. If it stops, the gate returns to the owner.

Owner answer, 2026-12-13 (Q198):

- **O84 (Q198).** GateFix17 fixed epoch 17's tier 2 stop (arm J's ?picture=off window, a GO never drawn; the send order is main's too). Before epoch 18 the render stack also stops depending on the order the render worker receives messages from two ports: content carries its job's role (live or armed), and an armed-role newcomer never evicts live-role content that no flip has taken yet. Red first (a unit case that delivers the armed content before the flip and still draws the GO), with a committed mutation and plan section 6 row; GateFix17's mutations stay red. Arms J and K (both windows, off included) and arm M run once after, as their mutation baselines run them.
- **O85.** After O84, the gate runs epoch 18 at the new head. If it stops, the gate returns to the owner.

Owner answers, 2026-12-13 (Q199, Q200):

- **O86 (Q199).** Epoch 18's tier 2 stop (ef16's arm M line stayed green because O84's role check keeps the live cue on screen) is answered in the test, not the row. GateFix18 (434c985) makes arm M's render step read the link trace and assert that an acked flip of the live cue comes before the first arm on the new renderer (D4). ef16's row is unchanged and red again for its stated reason; o84a still covers the stack guard. Options (a), cutting ef16 together with o84a, and (b), dropping ef16's e2e line, are not taken.
- **O87 (Q200).** After O86, the gate runs epoch 19 at the new head from tier 0. If it stops, the gate returns to the owner.
