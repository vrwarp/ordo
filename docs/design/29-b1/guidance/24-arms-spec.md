# 24. E-arms: per-arm spec for e2e/prerender.spec.ts (no-LO) and e2e/prerender-lo.spec.ts (LO)

Advisor, read-only, at origin/claude/gallant-cray-w126y8 b7c1515. Read: plan 1.1-1.8, Track E, arm H, sections 5-6,
both Owner answers; notes/E-helpers.md; guidance 3, 14, 15; e2e/{flipring,causalcheck,memsample,reportonly,ranktest,
prerender-seed,ports,hubproc}.ts exports; both picture-contract.ts files; host-protocol.ts ChaosHooks. Nothing run.
Runtimes are estimates from window lengths (19 GOs at 1.5 s, fresh hub), not measurements: replace on first runs.
Builds on 3/14/15; where they already say it I only cite (G3.A4 = guidance 3, section A, item 4).

## 0. Blockers to settle BEFORE writing any arm (ranked)

1. **Stand-in flips cannot be counted from anything on the branch.** `RingRecord` (packages/renderer/src/
   picture-contract.ts:213-221) is `{seq, kind:'go'|'flip'|'stall-run', at, cue, frames, maxDur, totalDur}`: a 'flip'
   does not say WHAT was presented. `LinkTraceKind` (apps/output/src/picture-contract.ts:94-105) has 'giveup' and
   'stall' but no stand-in flip and no "replaced" record. So "prepared cues: zero stand-in flips" and "Q125 jump: full
   slide replaces the stand-in within a bound" would have to be inferred (giveup => stand-in), which passes when the
   stand-in is flipped by another path (watchdog, `missing` ack) or when a giveup flips the fallback that landed in
   the same tick. Proposal (T0/A/C1, one contract commit):
   - `RingRecord.what?: 'picture' | 'fallback' | 'standin' | 'hold'` on 'flip' (the render worker knows which slot it
     presented; Q129 gives it a per-layer stand-in slot), and a ring kind `'replace'` (or a second 'flip' for the same
     cue with a different `what`) when a picture/fallback replaces a shown stand-in. Add `gen` (the GO's generation)
     to 'go'/'flip' at the same time: G3.A6 needs it and arms K (revisit) cannot be judged without it.
   - Link trace: `'standin'` kind (with `cue`, and `lateness`-style `why: 'due'|'stalled'|'missing'`), plus `role` on
     'send' and `jobKind` on 'jobstart'/'jobend' (E-helpers open item; G3.A1, m15).
   - New helper in e2e/flipring.ts (unit-tested, with a mutation e16 "counts only what==='standin' of the last flip"):
     `standInFlips(ring, {arm, cues?}) -> {cue, at, replacedAt?, replacedBy?}[]`, asserting `dropped===0` first.
     Until this exists, do not write the stand-in assertions as inference; write the arm with a `test.fixme`-free
     explicit `throw new Error('contract: RingRecord.what missing')` so it is red, not vacuously green.
2. **How a spec reads the ring and trace.** Only `{t:'ring'}` link->render exists; nothing on `window.__ordo`
   (main.ts:53-62 has telemetry/state/chaos). C1-int must expose, test mode only: `__ordo.ring(): Promise<RingSnapshot>`
   and `__ordo.trace(): Promise<LinkTraceSnapshot>` and `__ordo.goMarks()` (or 'go' receipt in the trace: there is no
   'go' kind in LinkTraceKind either; classifyLost wants "the link's receipt times, mono"). One shared spec helper
   `snap(page) -> {ring, trace, gos, takenAt, compositor, res}` in a new e2e/armhelpers.ts, used by every arm; it
   calls `assertNoDrops` on both before returning (so no arm can forget; m9 e2e half then reddens every arm).
3. **Clock domain** (G3.C9): ring `at` (render worker) minus GO mark (link worker). The `snap` helper must assert a
   sanity relation (every 'flip' at >= its 'go' at - 1 ms; ring 'go' within one frame + lag of the link receipt) and
   fail with "clock domains differ" otherwise; else every hold figure is meaningless and may be negative-green.
4. **Test-mode switches the arms need, none on the branch:** `?picture=off` exists (pictureSwitch). Needed from C1:
   `__ordo.chaos.stallAsset(ms)` (declared optional, "absent until C1 wires it", host-protocol.ts:189-192: the stall
   arm must assert `typeof === 'function'` and fail, not skip); a decode-delay/picture-error hook ("the hook" of
   "J, K, L with and without the hook"; recovered-knowledge:120) e.g. `chaos.pictureDelay(ms)` and
   `chaos.pictureFail(key|'all', atMs)`, `chaos.fallbackFail()`; arm H toggles (b)-(e). Each hook is test-mode only
   and each arm prints which hooks were set.
5. **Pin the compositor and size per arm** (G3.C7): `?renderer=2d&res=1920x1080` for blocking arms; print
   `telemetry.compositor` per run and pass it to `reportOnlyFor`. An arm that asked for webgpu and got canvas2d
   fails as "void: compositor not acquired" (a pre-registered void, G3.C6), never silently runs the other path.
6. **Hub asserts in beforeAll** (G15.3-4): prerender.spec sets `hub.env.ORDO_LIBREOFFICE='off'`,
   `hub.env.ORDO_PRERENDER='on'` and asserts capabilities say LO off, prerender on; prerender-lo asserts LO
   `available` + version, prerender on, and prints `nproc`/affinity. Ports: rows 600-603 / 610-613 (ports.ts).

## 1. File layout, tags, gating wrapper

- Both files: `test.describe` default mode (NOT serial), `beforeAll` hub via `HubProcess.fresh(port)`, each test
  imports its own deck/presentation (no state shared between arms), H last in each file. For the 30-run gate use
  30 separate invocations (fresh hub and data dir; print hub pid), not `--repeat-each` (G3.C4).
- Tags with the tag option only, `{ tag: '@nightly' }` (G3.D5). Proposal consistent with Q124.a and G15.7:
  **every test in prerender-lo.spec.ts is @nightly** (E, E4k, H, I, J, K, L, N, P1, Q-LO fidelity, stall, Q125 jump),
  add the vitest guard "every title in prerender-lo carries @nightly". Reason: an untagged LO test would enter PR
  shards at retries 1, which Q124.a forbids for H/I and is as bad for P1/stall. The plan says P1 and stall are
  "both hubs, blocking": blocking is about `gatedWith`, not about the tag; nightly.yml runs on `pull_request` for
  picture paths, so the LO P1/stall still run on the release PR at retries 0. State this reading in the PR.
- prerender.spec.ts: untagged (PR CI) = H, I, P1, Q, S7a-d, stall, Q125 jump, liveSince (4 cases), pre-flip
  safety, prepared-cue zero-stand-in; `@nightly` = E, E4k, J, K, L, M, N and every 3840 variant.
- Every arm body is `await gatedWith(arm, reportOnlyFor(arm, lo, res, gpu), judge, {deadlineMs})`. Ask E-helpers to
  change `gatedWith` so report-only tolerates 'fail' and 'deadline' only; 'error' (TypeError, page crash,
  dropped>0) throws (G3.A11). Arm E/E4k are NOT in reportOnlyFor (Q105.b): the arm itself prints and returns, but
  must still throw on error/dropped/zero windows.
- Seeding (G15.9): pictures via `seedBothSizes` BEFORE Go live, noise 0.35, PNGs built once per file; edit arms use
  `keyOf(..., {not: prevKey})`. Read "what is shown" from the ring/`what`, never `testPixelCue` (G15.10).

## 2. Arms

Legend: B = blocking, RO = report-only, PR = PR CI (untagged, no-LO file), N = @nightly. Helpers: fr = flipring.ts,
cc = causalcheck.ts, ms = memsample.ts, ro = reportonly.ts, rk = ranktest.ts, seed = prerender-seed.ts.
J/K/L identities are a RECONSTRUCTION from recovered-history:548 ("rapid, random, revisit and jump GO tests (J, K, L)")
plus Q109.b/"rapid verifier's arm L": L = rapid for certain; J = random order and K = revisit+jump is my assignment.
List it in the PR as a reconstruction.

### E (GO timing at 1080) and E4k: both hubs, @nightly, NON-blocking (Q105.b), E4k FYI

- Drives: one deck with heavy pictured slides; windows of 19 GOs at 1.5 s; 15 windows a side, pictures on and
  `?picture=off` INTERLEAVED in time (on, off, on, ...; Q98.a/Q102.a), same hub, fresh page per window. E4k: the
  same at `?res=3840x2160`, 5 a side.
- Prints (asserts nothing on timing): `armEFigures(on, off, 'per-window'|'per-go')`, `rankGate(figs, 0.01)`,
  `aaRate`/`powerRate`/`chooseArmERule` on the real windows, the rule chosen, the smallest attainable p (G3.C8),
  medians (Q98), and the separate FIRST-GO figure per window (Q113.a "never silently dropped"). Undrawn GOs get a
  censored delay and count late (G3.C8 survivor bias): do it in the arm when building `EGo`.
- Still throws on: ring/trace dropped>0 (`assertNoDrops`), zero windows on a side, non-finite figure, page error.
- Stand-in: prints `standInFlips` count per side (prepared deck: expect 0; non-zero printed in red text, not failed
  here; the blocking zero-stand-in check is the "prepared" arm below).
- Helpers: fr (classifyLost for `late`, quantile), rk (all), ro none. Mutation: none in section 6 (e13-e15 cover the
  helper); add nothing. Runtime: E about 18-20 min per hub; E4k about 6 min; gate "30 a side" about 35 min.

### H (plain GO to a cue with NO picture is as on time as the base): no-LO PR + B; LO @nightly + B; last in file

- Drives: deck where the GO targets have no picture row but the NEXT cue is a photo-heavy pictured cue (so the
  next cue's arm/decode competes). SEQUENTIAL layout (plan): an off window run, then an on window run, never
  paired. About 5 windows a side of 19 GOs (Q98.a: medians PRINTED only; G3.C1).
- Asserts (B): per GO, `holdVerdict(hold, 183.3, 150)` ok on the on side; `classifyLost` lost === 0 on both sides;
  on-lateness <= off per-position maximum + FRAME_MS (G3.C2: run the off-vs-off A/A x30 once before trusting the
  rule and record it); zero stand-in flips on the on side (a plain GO must never show a stand-in: there is no
  picture to wait for; `standInFlips(...).length === 0`); zero 'giveup'/'fbstart'/picture 'send' records for the
  plain cues in the trace (m13's observable). Also prints click-to-flip measured from the test's own send time next
  to receipt-to-flip (G3.A8); a gap > 1 frame between the two measures fails.
- Guards on vacuity: judged GOs === GOs sent; lag subtraction used on at most as many GOs as the off side (G3.A4).
- Helpers: fr (assertNoDrops, holdVerdict, classifyLost, realFramesBetween for attribution print, s1Residue), ro.
- Mutation: m13 (plain GO runs probe/job/timer) -> red on the trace-records assertion deterministically (do not rely
  on timing going red; G3.B4: 3 of 3 red or call it unit-only). m9 e2e half red here too.
- Runtime: about 5 min a run (no-LO), 6 min LO at taskset 0,1. Gate: no-LO x15 = 75 min, LO x30 = 150-180 min.

### I (real decode, no hook: live sends never wait behind picture work): no-LO PR + B; LO @nightly + B (Q118 rate)

- Drives: pictured deck seeded with noise pictures (real decode cost), steady GOs at 1.5 s through about 20 cues,
  an on window and an off window; NO chaos hook.
- Asserts (B): `causalCheck(trace, {arm, frameMs: FRAME_MS, skipFirst: true})` ok (offenders empty) and
  `pictureBlockedMs === 0`; judged waits >= GOs - 1 (G3.A3); an unstarted live send older than one frame at
  takenAt fails (G3.A2: needs the helper change, else assert `unstarted === 0` in the arm). Prints: max/p99 wait,
  the skipped first send's figure (Q113.a), `permitWaitLine` (Q117: PRINT ONLY, never an expect), unattributed
  wait max on vs off (G3.A9: propose blocking at off max + 2 frames; if not adopted, print).
- Q118: on the LO hub a causal true positive fails the run; no loosening, no retry. The arm prints a one-line
  machine-readable cause (`I-FAIL form=causal wait=…ms overlap=…ms key=…`) so the gate can apply "k <= 5 of 30,
  all Q118 form". Not report-only.
- Helpers: cc (all), fr.assertNoDrops, ro. Needs `role`/`jobKind` in the trace (0.1).
- Mutations: m14 e2e half = committed patch adding a busy loop (about 130 ms) in the asset worker's picture lane
  for ONE key -> exactly one offender (assert `offenders.length === 1` under an env switch
  `ORDO_E2E_EXPECT_OFFENDERS=1` read by the arm, so the mutation's red is the normal assertion "expected 1 to be 0"
  and its Expect line names it); m15 = picture job takes a general permit -> `pictureBlockedMs > 0`.
- Runtime: about 2 min a run. Gate: no-LO x15 = 30 min, LO x30 = 60 min.

### J (random-order GOs) / K (revisit + jump): both hubs @nightly; B at 1080 and at 3840 no-LO; RO at 3840 LO (Q108/Q114)

- Drives: about 40 GOs over a 20-cue pictured deck; J: seeded-random order (print the seed) at 0.4-1.5 s spacing;
  K: A,B,A,B revisits and jumps of +5/-7 (unprepared targets). Each run twice: with the picture-delay hook
  (deterministic late picture -> fallback/stand-in path exercised) and without; gate also with `?picture=off`.
- Asserts: `classifyLost` lost === 0 (late/unseen/stale all fail; superseded allowed only by the strict rule, and
  spacing here is > 150 ms + 2 frames so superseded must be 0 too: assert it); `holdVerdict` per GO; never-stale:
  every 'flip' cue equals the newest GO at flip time (K needs `gen`, 0.1; without it K must throw on a repeated cue,
  G3.A6); stand-in: without the hook, cues that were PREPARED (armed next cue, or picture held at GO) show zero
  stand-in flips; jumps to unprepared cues may show one stand-in each and it must be replaced (same rule as the
  Q125 arm, bound below); print counts per class.
- Helpers: fr (all), ro (`reportOnlyFor('J'|'K', lo, res, gpu)`), seed.
- Mutations: m5 (later picture replaces a non-live cue) should be red in K by the never-stale assert (unit is the
  named red; record K as extra); m9. Runtime: about 2.5 min each per variant; 3840 LO RO deadline 10 min each.

### L (rapid GOs, hold bound): no-LO @nightly (PR-equivalent gate tier 4) + LO @nightly; B at 1080; RO at 3840 LO and on WebGPU-SwiftShader (Q109.b)

- Drives: bursts of Next at 150-200 ms through 25+ pictured cues, 3 windows, then a slow tail; with and without
  the hook.
- Asserts (B): `holdVerdict(hold, 183.3, 150)` for every drawn GO, keyed by GO index (G3.A5); `classifyLost` with
  lost === 0; the last GO of each burst is 'ok'; S1 residue `s1Residue(arm, on, off)` printed AND (proposal, G3.A7)
  on-undrawn <= off-undrawn + 1 blocking; lag-excused GOs <= off side's; prints fallback cost and picture cost p50/
  p95 (plan 1.2 "both cost figures are printed in arm L"), give-up lateness max.
- Stand-in: prints stand-in flips per window; asserts every stand-in shown for a cue that stayed live >= 1.5 s
  (the tail) was replaced by picture/fallback.
- Helpers: fr (all), ro (`reportOnlyFor('L', lo, res, {compositor, swiftshader})`), seed.
- Mutations: m1 (flip-before-arm removed), m3 (clock anchored at arm), m7 (Q116 subtraction/tick check removed),
  m12 (rank ignored). Each needs a DETERMINISTIC red here or the table must say unit-only (G3.B4): m3 -> with the
  delay hook, give-up 'giveup' mono minus GO receipt must be within [150, 150+1 frame+lateness] (assert it, it is
  timing-free); m12 -> trace order: after a GO, the first 'jobstart' is that cue's fallback; m1 -> trace order
  'flip' before next cue's 'arm'; m7 -> inject a late timer via hook and expect the hold verdict to use lateness.
- Runtime: about 2 min a run. Gate: no-LO x15 = 30 min, LO x30 = 60 min.

### M (restarts, no-LO only; arm M "is defined only on the no-LO hub"): @nightly, B

- Drives: live pictured cue, then (i) render worker restart (`restartWorker`), (ii) asset worker restart, (iii)
  page reload; a GO right after each.
- Asserts: after each restart the live cue is presented again within liveSince rule (due = max(goReceipt, sendAt)
  - 150; hold from sendAt <= 183.3 via `holdVerdict`); the next GO is 'ok'; no flip of an older cue; ring is a new
    ring after a render restart: use `since` snapshots and state so (realFramesBetween coverage would otherwise fail).
- Helpers: fr, ro. Mutation: m19 (give up at once for a late-sent job) red here and in liveSince. Runtime: 2 min.
- The plan's PR-CI "liveSince" tests (late-send, render restart, take-over, hub restart, each with a live cue
  mid-flight) are the short blocking versions; keep them separate tests (PR), M is the long nightly one.

### N (long run, memory): both hubs @nightly; B at 1080 and 3840 no-LO; RO at 3840 LO (Q114; it hung 1 h in round 8)

- Drives: 222 GOs over about 333 s through a deck with distinct pictures (more than the cache holds).
- Asserts: `sampleMemory(read, {count, everyMs: 10_000, deadlineMs})` then `memBounds(samples, {arm, warmup,
  minSamples: 6, ceilingBytes, growthRatio})` with BOTH bounds passed (they are optional: G3.A12) and
  `timedOut`/`reason` failing a blocking run; `read` = browser process-tree RSS via CDP
  (`SystemInfo.getProcessInfo`) or /proc of the browser pids, not page JS heap (bitmaps live in workers/GPU);
  ring and trace dropped === 0 (this is THE arm that wrapped: 1293/1152 dropped); `classifyLost` lost === 0; ring
  record count printed against capacity (headroom >= 2x asserted). Ceiling/ratio are the arm's to name
  (RECONSTRUCTION): take them from 3 investigation runs (max x 1.3, ratio 1.15), commit as constants with the runs
  cited. Data root off tmpfs (G15.8).
- Helpers: ms (both), fr, ro (`'N'`), `gatedWith` deadline 12 min (3840 LO: 15 min, printed outcome).
- Mutation: m9 (ring 256; mutate FLIP_RING_RECORDS, not the constructor default, G14.2) -> "flip ring dropped"
  red; add n1 (new): bitmap not closed on cancel/evict in the built output -> memBounds growth red (proves `read`
  sees bitmaps; if it stays green the read is wrong). Runtime: about 7 min a run.

### P1 (fallback when the picture cannot be had): both hubs; no-LO PR + B; LO @nightly + B; x10 per hub in the gate

- Drives: pictured cue whose picture is (a) missing (row present, file 404), (b) corrupt (seeded bytes that fail
  decode), (c) arrives after +150 (delay hook). GO to it; then GO onward.
- Asserts: flip `what==='fallback'` (or 'picture' in (c) after a stand-in/fallback) for the cue; first presentation
  within 183.3 ms of GO receipt (`holdVerdict`); when the fallback also is not ready at +150, exactly one stand-in
  flip followed by the fallback within STANDIN_REPLACE (below); pixel check of the final frame against the live
  draw of the slide (ink share, not `testPixelCue`); no error banner; next GO 'ok'.
- Helpers: fr, seed (`seedPicture` with corrupt bytes: needs an option or a raw PUT), ro.
- Mutation: m16 (picture missing/corrupt AND fallback disabled) -> red: nothing but stand-in/hold shown, "expected
  what 'fallback'". Runtime: about 1 min; gate 10 + 10 runs = 25 min incl. hub starts.

### Q (3840 window uses the 1920 copy, upscaled; staleness across sizes): no-LO PR + B (short); 3840 fidelity @nightly

- Drives: (Q1) `?res=3840x2160&renderer=2d` window, pictured cue seeded with a 1920 picture carrying a 2-colour
  edge pattern and a DIFFERENT 3840 file (so using the 3840 file is visible). (Q2) one hub, one 3840 window and one
  1920 window in TWO browser contexts, each brought to front before reading (G15.10); a pictured cue live; edit the
  slide (new key), seed new pictures with `keyOf(..., {not: oldKey})`.
- Asserts: Q1: network log shows only the 1920 file requested; decoded width <= 1920 (trace/telemetry); pixel
  check that the pattern fills the full 3840 canvas (sample the right and bottom thirds: an unscaled draw leaves
  them empty) and edge position at 2x; WebGPU variant RO-printed if not acquired. Q2: after the edit both windows
  present the NEW key (state held key + pixel colour of the new picture) within 5 s, and neither ever flips the
  old key after the edit time (ring/trace by key); the 3840 window shows the new 1920 copy.
- Helpers: seed (seedBothSizes, keyOf not), fr.assertNoDrops, ro (`'Q'` is always blocking).
- Mutation: m17a upscale removed -> "pattern absent in right third"; m17b stale bitmap after edit (key without
  version) -> old colour/old key. a17c (Canvas 2D) is owed per G14.5. Runtime: Q1 1 min, Q2 2 min.

### stall / watchdog (1.3, Q123.a, Q128.a): both hubs; no-LO PR + B; LO @nightly + B

- Drives: pictured cue A live; `__ordo.chaos.stallAsset(WATCHDOG_E2E_STALL_MS = 10_000)`; 50 ms later GO to an
  UNPREPARED cue B (so the chain needs the asset worker). Second case: stall while a slow but progressing job runs
  (Q128: heartbeat keeps coming) -> NO respawn.
- Asserts: B's first flip is `what==='standin'` at <= GO + WATCHDOG_E2E_LIMIT_MS (1000; expected 150-450) and
  > 0; trace has one 'stall' then exactly one 'respawn' (no double respawn); after respawn the full slide
  (fallback or picture) replaces the stand-in within STANDIN_REPLACE of the respawn; no result of the old
  generation is flipped (`gen`); print stall-to-standin ms. Healthy-slow case: zero 'stall'/'respawn'.
  Hook absent -> fail loudly (0.4).
- Helpers: fr, new standInFlips, ro (`'stall'`), constants from picture-contract.ts (never literals).
- Mutation: m11 watchdog disabled -> stand-in flip at about 10 s: "expected <= 1000". Note: with the watchdog off
  the +150 give-up still flips the stand-in (it needs no asset job, Q129) so m11 may stay GREEN on "stand-in within
  1000 ms". The assertion that m11 must redden is therefore the REPLACEMENT bound (full slide within about 2 s of
  the stall, versus 10 s) and the 'respawn' record. Check this before committing m11; it is the likeliest
  wrong-reason green in the table. Runtime: 30 s (both cases), LO 1 min.

### stand-in / Q125 jump (new; Q125 a+b, Q129 a): both hubs; no-LO PR + B; LO @nightly + B

- Drives: photo-heavy deck (noise pictures; on LO a real imported photo slide from the committed fixtures, never a
  private deck). Case 1 "prepared": step Next through 10 cues at 1.5 s (each next cue armed and warm). Case 2
  "jump": from cue 2 jump to cue 9 (never armed, picture not in cache, fallback not warm).
- Asserts, case 1: `standInFlips(ring).length === 0` over all 10 GOs, every flip `what` in {'picture','fallback'},
  zero 'giveup' in the trace, holds <= 183.3. Case 2: first flip for cue 9 is 'standin' at GO + [150, 183.3]
  (`holdVerdict` on the stand-in flip); then a 'replace' to 'picture'|'fallback' for the SAME cue and gen within
  STANDIN_REPLACE_MS of the GO; the stand-in is shown at most once; cue 9 still live at replace time; a second
  jump away before the replace -> the late result is NOT flipped (never-stale).
- Bound: propose constants in the spec, cited to Q125 "about 0.6-1.3 s on a 2-CPU LibreOffice hub":
  STANDIN_REPLACE_MS = 2000 blocking on both hubs at 1080 (1.3 s x 1.5), and print the figure; 3840: print only.
  Flag as a RECONSTRUCTION (owner gave "about", not a limit) and list in the PR; if Phase 0's fallback p95 at
  2 CPUs is known, use p95 x 1.5 instead and cite the note.
- Also assert the stand-in content rule cheaply (Q129: text and colours, no photos): pixel sample at a photo's
  centre during the stand-in equals the slide background/placeholder colour, and at replace time differs.
- Helpers: fr + standInFlips, seed, ro (blocking; add 'standin' to `ArmName` in reportonly.ts and to its
  exhaustive test). Mutations (new, add rows to section 6): m23 "stand-in flipped for a held picture" (give-up
  ignores the held key) -> case 1 red "expected 1 to be 0"; m24 "picture/fallback arriving after the stand-in is
  dropped" -> case 2 red on the replace bound; m25 "stand-in replaced after the cue is no longer live" -> red on
  never-stale. Runtime: 1 min no-LO, 2 min LO.

### S7 cases (no-LO, PR, B; each judged by flip time from the ring, each with its mutation)

- S7a picture error near the bound: `chaos.pictureFail(key, at 140 ms)`. Assert first flip (fallback or stand-in)
  at <= 183.3 from GO receipt by ring time (`holdVerdict`), NOT by when sampling began; error counter 1.
  Mutation m18a: fallback delayed to 1.5 s -> with the stand-in at +150 the FIRST flip stays in bound, so assert
  ALSO the full slide (`what==='fallback'`) within STANDIN_REPLACE_MS... which 1.5 s passes. Therefore S7a must
  assert the fallback flip time against the measured fallback cost: fallback 'jobstart' at <= GO + 1 frame (it is
  posted AT the GO, Q119) and 'flip what=fallback' <= jobend + 2 frames; m18a (delay before start) reddens the
  first. Decide this now: with Q129 the old "150 ms vs 1.5 s by first flip" oracle no longer separates.
- S7b superseded jobs cancelled: GO A (slow picture, delay hook), GO B 100 ms later. Assert trace: A's picture and
  fallback each get 'jobend cancelled:true' or never 'jobstart' after B's GO; no 'flip' of A after B's GO; B 'ok'.
  Mutation m6 (cancelSuperseded off; name which one, G14.4e) -> "A job started after newer GO".
- S7c stale picture after edit: live pictured cue, edit slide, old picture bytes still cached. Assert by key AND
  pixel that the flip after the edit shows the new key's colour, never the old. Mutation m18c: key without version.
- S7d fallback also errors: `pictureFail` + `fallbackFail`. Assert stand-in flipped at +150..183.3, stays (no
  blank/hold image unless no stand-in held), one error reported in telemetry, link alive: the next GO is 'ok'.
  Mutation m20 (fallback error unhandled) -> next GO never flips / unhandled rejection.
- S7e take-over and S7f hub restart with a live cue mid-flight (ports index 1 for the second hub; same-port
  restart only in the restart case, G15.8): assert liveSince: first flip within max(goReceipt, sendAt)+183.3 and
  not a give-up at once (no 'giveup' within 150 of sendAt). Mutation m19.
- Helpers: fr, ro('S7'), linkhelpers (proxy/take-over), hubproc. Runtime: about 1 min each, 6-7 min total.

### pre-flip safety (PR, B, no-LO) and "every arm" items

- Capability off + rows present, `?picture=off`, plain GO with no row: link message stream identical to base
  (this is mostly the link-level unit; the e2e asserts zero picture requests on the network and zero
  'arm'/'send' picture records). Mutation m22. After the flip commit the "capability off" case needs
  `hub.env.ORDO_PRERENDER='off'` on port index 3.
- m9 e2e half: one Run line per arm, all red on `assertNoDrops` (through the shared `snap`).

## 3. PR-CI time and mutation mechanics

- PR additions (no-LO, untagged): H 5, I 2, P1 1, Q 3, stall 0.5, Q125 1, S7 7, liveSince 3, pre-flip 1 = about
  24 min local, 35-45 on a runner, in shard 2 by file order (G3.D6: 33 + 40 + set-up > 90). Give the two files
  their own ci.yml job at `--retries=0 --grep-invert @nightly` and exclude them from the shards; or trim PR-CI H to
  2 windows a side (the 30-run gate is the evidence, G3.D1).
- Every e2e mutation patch: `Build:` line, `Run:` with `--grep "<exact title>" --retries=0`, `Expect:` regexp on
  the failure message, rebuild after revert (G14.3, G3.B2). Give each arm a stable title prefix
  `arm H:`/`arm S7b:` so Run/Expect lines survive edits. Require 3 of 3 red for timing-based reds.
- nightly needs >= 1 @nightly test in each file and (proposal) a JSON-report step requiring arm ids E, E4k, J, K,
  L, M, N, H-LO, I-LO, P1-LO, stall-LO, Q125-LO present, passed, zero skipped (G3.A13); `--forbid-only`.

## 4. Order of work for E-arms

1. Contract adds (0.1, 0.2, 0.4) + `standInFlips` + `gatedWith` error rule + armhelpers `snap`. 2. Q125/stand-in
   arm, stall, P1, S7 (deterministic, cheap; they prove the hooks and the `what` field). 3. H no-LO with its A/A.
2. I, L. 5. J, K, M, N, Q, E. 6. Mutations per arm as each arm lands (red recorded 3/3), then LO variants.

## Not checked

C1/C1-int code (not on the branch): trace record order, whether 'go' receipt is exposed, key scheme. The J/K
split, STANDIN_REPLACE_MS = 2000, N's ceiling/ratio and the "all of prerender-lo is @nightly" reading are my
proposals, not recovered facts. All runtimes are estimates.
