# Freeze notes: the B1 contract freeze (2026-12-04, 01:06Z-)

Worktree /home/user/wt/Freeze, branch b1r/Freeze from origin/claude/gallant-cray-w126y8 7322e00. Guidance 41-47 (the
tickets), 21 (shapes, D1-D8) as amended by O5, 7 (fake drift), 48 (slot rule; its `promoteQueued` move refactor was
NOT needed for compile and is not done: it is Track A's with the slot). Owner answers and O1-O10 win on conflict.

## What

One freeze commit (types + unions + exhaustive handlers + fakes + suite + bounds + docs, which only compile and stay
green together), then the mutation patches, then these notes.

- packages/renderer/src/picture-contract.ts (RC, guidance 41): header states D1-D8 and the freeze's picks; `MonoMs`,
  `HubMs`; `unhandled(m: never)` (no-op at run time); stand-in keys (`STANDIN_KEY_PREFIX`, `standInKey`, `isStandInKey`);
  `ContentWhat` = 'picture' | 'fallback' | 'standin' | 'other' (O5: ONE spelling 'standin', also `shown`, span and
  trace kinds); `WHAT_ORDER`, `worstWhat`; `RANK_LIVE_STANDIN` (-1), `JobRank`, `isLiveRank(JobRank)`; `JobIds`
  {gen, job, go} on PictureJob, FallbackFields (all required), StandInMeta; `RerankItem`; ToAssetPicture `watch.sliceMs`,
  `rerank`, `admit`; PictureReport `job`; `StandInReport`; `AssetBeat` why/work/liveWork/liveOpen; `JobSpan` job/role and
  kind 'standin'; FlipLayer `standIn`; FlipCue/ExpectFlip `go`; PictureHeld slot/cue/job/what; `PictureGone`; RingRecord
  flipSeq/go/what.
- packages/renderer/src/messages.ts (MSG, guidance 43): `AssetToRender` gains `what?`, `standIn?: {cue}`, `job?`,
  `gen?`; the slide AssetJob loses `& FallbackFields`; `{t:'job'}` carries `fallback?: FallbackFields` (no loose
  `rank`); `{t:'standIn', job, meta}`; `done.job?`.
- apps/output/src/picture-contract.ts (OC, guidance 42, absorbs wip-C1.patch's hunk: `pcancel`, `standin`, `jobKind`,
  `role`): SLICE_CAP_MS 50, SILENT/HUNG comments (Q128.a, O4), WATCHDOG_KILLS_PER_GO 1, `StallWhy`; HEARTBEAT_MS comment
  (50 + 40 < 120); ADMIT_WINDOW_MIN_MS "measured before the cap"; LINK_TRACE_PER_GO 24, LINK_TRACE_RECORDS 131,072 (O9:
  grow on demand, test mode or trace switch only); 17 trace kinds; `LinkTraceRecord` with go/job/jobKind/role/rank/what/
  flipSeq/why/shown/goAt/windowMs/dup; `TRACE_REQUIRED` (`satisfies Record<LinkTraceKind, ...>`, every kind),
  `traceMissing`; `PictureClient` (guidance 43 1.6).
- Exhaustive handlers (guidance 43): `default: unhandled(m)` in asset.worker `onJobMessage` (cases standIn, rerank,
  admit; main-only init/ports/resize/svgRaster named), render.worker `handle`, link-core `onRender` (flipAck, pictureHeld,
  pictureGone, ring to `this.pictures?`; snapshot closed; needCanvas/canvasUnused) and `onAsset` (picture, standIn, beat,
  span; `done` calls `onFallbackDone(key, gen, job)` first), host.ts `onRender` (link-only members named as no-ops).
  link-core holds `private pictures?: PictureClient` (undefined: pictures off, main's behaviour).
- Real sides, compile fixes only: cue-flip.ts `offer(..., {what, job, cue})` echoes them in `pictureHeld` (slot 'stack');
  ring.ts snapshot writes flipSeq 0, go 0, what 'other' (cap `ring`); render.worker closes a stand-in content (no slot
  yet) and passes what/job/cue; picture-decode.ts takes `fallback(job, role, ids)`, echoes `job`/`role` in spans and
  reports, `watch(gen, beatMs, sliceMs)`, beats carry why/work/liveOpen (liveWork 0: cap `beats`), `standIn`/`rerank`/
  `admit` accepted and ignored; asset.worker echoes a fallback's gen/job in `done` (WeakMap of its ids).
- Fakes (guidance 44, 45), apps/output/src/picture-fakes.test-util.ts: the render fake is a model of LayerStack +
  CueFlips (expectKey and holdKey apart, held only when kept, `pictureGone`, superseded cue = one flip record, queued key
  'ok', '' layer ok, hub-time `at` with `clockOffset`, a flip whose key left stays pending) plus the stand-in slot (D3 as
  amended by O5: held cue first, else expected; moved on its flip's frame; released when its cue presents the real key or
  is neither held nor expected), `standIn()`, `bitmaps()`, `presents()`. The asset fake: slots by kind (pictures `slots`,
  one fallback, one stand-in), draws on ONE thread in slices of `sliceMs` (nothing starts during a slice; messages are
  read at once), a draw starts at the next thread turn (a cancel read before drops it unstarted), the same-key rule
  (waiting replaced by key, in flight adopted, cancelled in flight new), `running` keyed by arrival (guidance 7 6.2), rank
  - kind tie-break + admission (pending draws count), `admit` with a one-shot timer and a delivery gate, `rerank`, beats
    (one at `watch`, timer beats not while blocked, a 'work' beat per slice end and settle), `hangKey`, `blockOf`,
    `oversizeOf`, `failOf` with causes, generations (older waiting dropped, in flight muted), `ignoreAdmit` and
    `sharedSlots` switches beside `unprotected` and `ignoreRank`. Builders `fallbackSend`, `standInSend`; `fallbackJob`
    lost its picture-key argument (the ids are on the send now).
- Suite (guidance 46, 47), apps/output/src/picture-contract.suite.test-util.ts: `renderSideContract(name, make, caps)`
  and `assetSideContract(name, make, caps)`; existing cases kept (literals gain `go`, `sliceMs`, `job`; 'reports every
  key it is offered' became 'it KEEPS' and checks slot/cue/job/what; the error case checks causes; the property became
  per kind with liveness) plus S1-S13 and S5b (O5) and Q1-Q12 with Q3b, Q3c (the per-kind start rule, guidance 45
  section 5 choice (i)), Q7a-c. A case needing a cap the side lacks is `it.skip` for that side, never deleted.
- Caps (owner of each per the step: A slot, gone, ring; B rerank, admit, beats). Real render: all false; real asset: all
  false. Each real runner has `it.fails('every ... contract cap is built (flipped at C1-int)')`. Mapping in
  docs/b1-contracts.md "Capabilities".
- apps/output/src/messages.types.test.ts (guidance 43 test 1): a `Record<Union['t'], true>` per union (a new member fails
  the typecheck) and a scan: every receiver has `case '<tag>'` for every tag and ends in `unhandled(m)`.
- picture-contract.test.ts: type tests (members in the unions, `AssetIn` extends `ToAsset`, required fields with
  `@ts-expect-error`), ranks with -1, stand-in keys, worstWhat, the fakes' own cases (guidance 45 F1, F5, F7/F8, F13,
  F15, F18-F20 shapes, render clock offset, shown keys not gone), the suite on the fakes.
- bounds.test.ts (guidance 42 section 2), docs/b1-contracts.md (rewritten for the freeze: decisions, files, caps,
  messages, trace, `PictureClient`, table with SLICE_CAP_MS, WATCHDOG_KILLS_PER_GO, LINK_TRACE_PER_GO, 131072),
  design/29 chain item 4 (Q128.a sentence; "may exceed the 150 ms first-draw bound" kept).
- e2e/causalcheck.ts: the local `jobKind`/`role` widening dropped (`TraceRecord = LinkTraceRecord`).
- asset.worker.test.ts: its B1 `send` is typed `ToAsset` now; the fallback case sends `fallback` ids and checks the echo
  (gen 3, job 9) and the span's job/role (guidance 43 test 5).

## Decisions the freeze made (also in RC's header and docs/b1-contracts.md "The freeze")

- O5 applied: slot owned by the held cue first, else the expected; 'standin' as the one spelling (guidance 21 D8's
  'stand-in' label is gone everywhere).
- `AssetToRender.standIn` is `{cue}` (guidance 21/46), not `true` (guidance 43): the slot needs the cue.
- The render side API takes the stand-in through `offer(..., {standIn: {cue}})` (guidance 46), mirroring the message;
  guidance 44's separate `offerStandIn` method is the fake's internal.
- A stand-in flip MOVES the slot's bitmap into live on its frame, armed and queued untouched (S3/S4: the picture landing
  after it arms normally). Guidance 48's `takeStandIn` 'wait' answer and armed-to-queue displacement are Track A's
  real-side detail; the suite does not pin them.
- Span end at the settle, report at an admission-held delivery (guidance 45 open point a); in-flight resend adopted
  with the new job on the end span (47 Q7b); old-gen in-flight work silent (47 Q11); without watch standIn/admit/rerank
  ignored (Q12); per-kind start rule, choice (i) of guidance 45 section 5 (pinned by Q3c, gated `admit`).
- caps instead of guidance 41's `supports` flag: same mechanism, the step's owner names.

## Red and green

Red first: each new case went red under a committed mutation (tools/mutations/f1-f29, run with `pnpm mutate <id> --
<cmd>`, 01:38Z-01:41Z, exit 0 = went red; every one also reds only its own case(s)). Quotes (first assertion):
- f1 stand-in through the stack: S1-S5b, S7-S9 (8 failed) "expected [] to deeply equal [ ObjectContaining{…} ]".
- f2 slot accepts any cue: S2 "expected [ Array(1) ] to deeply equal []".
- f3 O5 blocked dropped: S5b "expected 'si:G' to be 'si:F'". f4 prune ignores the held cue: S3, S4, S5, S5b red.
- f5 first layer's what: S7 "expected { kind: 'flip', ... } to match object { ..., what: 'standin' }".
- f6 no gone on eviction: S12. f7 go without flipSeq: S11 "expected [ [ 'go', 1, +0, 3 ], …". f8 presents only while
  pending: S10 "expected +0 to be 5". f9 standIn layer not revalidated: S6. f10 slot counts for a stack flip: S9.
- f11 live stand-in without its rank: Q1 + the fake's stand-in case. f12 picture before stand-in in a rank: Q2
  "expected [ 'P', 'si:F' ] to deeply equal [ 'si:F', 'P' ]". f13 no one-shot admit timer: Q2, Q3, fake admit case
  "expected [ 'a', 'b' ] to deeply equal [ 'a', 'b', 'c' ]". f14 no delivery gate: Q3, fake parked case. f15 rerank
  no-op: Q4, Q5 "expected [ 'busy', 'old', 'promo' ] to deeply equal [ 'busy', 'promo', 'old' ]". f16 no adopt: Q7b
  "expected [ [ 'K', 2 ], [ 'K', 3 ] ] to deeply equal [ [ 'K', 3 ] ]". f17 liveWork for every job: Q8 "expected [[
  'work', 1, 1, +0 ] ] to deeply equal [ [ 'work', 1, +0, +0 ] ]". f18 timer ticks as work: Q9 and the beats case.
  f19 re-watch keeps the queue: Q11. f20 stand-in before watch: Q12. f21 single most urgent only (choice ii): Q3c.
- f23 traceMissing `!r[k]`: "expected [ 'lateness' ] to deeply equal []". f24 SLICE_CAP_MS 80: 4 bounds cases ("expected
  80 to be 50"). f25 LINK_TRACE_RECORDS 65,536: "LINK_TRACE_RECORDS: code 65536, docs/b1-contracts.md 131072". f29 design
  29 item 4 back to "a job past 400 ms": chain block red.
- f26 isStandInKey of every key: 20 failed. f27 WHAT_ORDER swapped: worstWhat case.
- f28 asset.worker `case 'rerank'` removed: messages.types "has no case for: expected [ 'rerank' ] to deeply equal []"
  (and the typecheck, `unhandled(m)` no longer `never`).
- Type pins: `sliceMs?` made optional in RC -> tsc "src/picture-contract.test.ts(77,5): error TS2578: Unused
  '@ts-expect-error' directive." and "src/asset.worker.ts(1720,39): error TS2345".
- A finding on the way, fixed before commit: the first draft of the asset fake let a job sent while the thread was busy
  start before a cancel sent right after it (property red 5 of 5 runs, e.g. counterexample push R0, wait 1, push R3,
  cancel); messages are now read at once and only starts wait for the thread; the property then held 2 x 20,000 runs.
- Existing mutations regenerated for the new code (same breakage): t0a (5 red, S12 among them), t0b (10 red), b5, m21b;
  re-run red: a4, a6, b1-b4, b6, m2, m2b, m21, m9, e5-e8 (all exit 0). tools/mutate.test.ts 63 passed (every patch applies).
- With every real cap set true (temporary, not committed): the real asset side fails Q1, Q2, Q3, Q3b, Q3c, Q4, Q5, Q7b,
  Q8, Q11 (B's list) and passes Q6, Q9, Q10; the real render side fails S1-S5, S5b, S7-S13 (A's list), passes S6; both
  `it.fails` cap tests then fail, as designed.

Green at the commit: typecheck (`pnpm typecheck`, all packages + e2e config) 0 errors; `biome check .` 0 errors, 31
warnings (main's count); unit: see "Runs".

## Runs

- Baseline before any edit (renderer + output, taskset 2,3 nice): 157 files, 1799 tests passed (3 m 45 s).
- After: picture-contract.test.ts 63 passed; render-side.contract.test.ts 23 (14 skipped by caps, 1 it.fails);
  picture-decode.test.ts 34 (13 skipped by caps, 1 it.fails); bounds 6; messages.types 5; causalcheck 14.
- Whole unit suite (`pnpm test`, flock heavy.lock, taskset 2,3 nice, 01:42Z-02:05Z, 1397 s): 603 files, 7095
  passed, 28 skipped, 2 failed: asset.worker.test.ts's B1 fallback case (it still sent the pre-freeze `rank`; fixed
  in the freeze commit before it was made) and apps/hub/test/review2.test.ts "item 6: a runaway parse" (30,081 ms
  against its 30 s timeout under the 2-CPU nice load; known timing-flaky, recovered-knowledge.md item 8; untouched
  here). Both files re-run at 02:06Z: 2 files, 96 passed. The 28 skipped are the 27 cap-gated suite cases on the real
  sides plus one pre-existing skip in packages/pptx-scene color.test.ts.

## wip-AB2.patch absorbed (02:08Z)

- The stopped AB2 worker's Canvas 2D composite scale (canvas2d.ts drawSource, opaque copy and damage rect at
  `Stack.scale`; four canvas2d.sprites cases; the picture-version digest re-recorded, PRERENDER_VERSION unchanged)
  applied unchanged on the frozen code: it touches no contract file (guidance 21), and its recorded digest matches the
  sources at the freeze (the freeze's renderer files are NOT_PIXELS).
- Red without canvas2d.ts (02:09Z): 4 failed | 13 passed (the version guard "The drawing sources changed (digest
  a0e4e7cb...)" and three scale cases, e.g. "a crossfade into a scaled picture mixes over the scaled rect: expected [[ 'clearRect', +0, +0, …(2) ], …(2) ] to deeply equal ..."); the fourth case (scale 1 draws the 1:1 call) is a
  regression guard and passes both ways. Committed mutation a18 (drawSource 1:1): 2 failed | 8 passed, exit 0.
- Green: renderer typecheck; biome 0 errors; renderer + tools unit 179 files, 1891 passed (02:10Z, heavy lock).
- wip-C1.patch: its only hunk (OC `pcancel`, `standin`, `jobKind`, `role`) is absorbed in the freeze commit (with
  `role` widened by 'none' for main's jobs, and TRACE_REQUIRED); nothing else in it.

## Open items (for the orchestrator and the tracks)

- Track A: build the slot (D3/O5 rule, guidance 48 `offerStandIn`/`takeStandIn`/prune with cues, the stacks.ts
  `promoteQueued` -> `move` refactor), `pictureGone` (ST.offer's `lastGone`), the present step while expected, ring
  flipSeq/go/what (typed arrays); flip caps `slot`, `gone`, `ring`.
- Track B: rerank + in-flight adopt (PD enqueue still decodes a key resent in flight twice), admit with a one-shot timer
  and delivery gate, the per-kind start rule (PD's pump today returns when the most urgent's slot is busy: choice ii),
  beats per the contract (a 'work' beat at EVERY slice end and settle, liveWork, liveOpen at job end), slices at
  `sliceMs`, the stand-in job (own slot, live at a slice boundary), generations; `what: 'picture'/'fallback'/'standin'`
  on content; flip caps.
- C1: PictureClient, link-trace body, the watchdog on `liveWork`, the order rule D4, `go` on every stall/giveup; at
  C1-int flip both `it.fails` cap tests.
- Not done here (other steps' tickets): guidance 44 section 3's differential property test fake-vs-real (its own
  order puts it last, after A's slot, gone and ring: until then the real side answers differently by design), guidance
  43 tests 2-4 and 6-8 (render.worker stand-in routing, AW observables, link stream tests: A, B, C1 tickets).
  Guidance 47 section 2 is done (continuation 2 below).

## Continuation 2 (02:15Z-): guidance 47 section 2, the widened asset properties

The one open item of this step's own tickets: guidance 47 section 2 (property extensions), in
apps/output/src/picture-contract.suite.test-util.ts, commit 69a26c1.

- The existing property ('per kind every start takes the most urgent waiting job ...') is kept unchanged and ungated:
  the real asset side still runs it.
- New 'property (widened)', gated `rerank` + `admit` (skipped on the real side until B flips them): ops push, standIn
  (live/armed), cancel (a waiting job OR one in flight: started, not reported), rerank (a picture to R1 live; an even
  pick prefers a waiting one), resend (waiting: replaced; in flight: adopted; cancelled: runs again, Q7c), admit
  (goAt = now + 0..80, w 1..60), admitOff, wait (1 ms steps, so a report is judged against the window at the time it
  was sent). Weighted so queues build up. Checks P1 (per kind rank order; window-held armed jobs exempt; no non-live
  start while a live job waits), P2 (no key#job starts twice), P3 (a start and every report carry the key's newest
  job), P4 (no armed start inside a window), P5 (one report per job, none for a cancelled key, none for an armed job
  inside a window), P6 (at the end, after admit null: everything not cancelled started AND reported), P7 (created -
  closed = delivered pictures). 200 runs plus the shrunk counterexamples of f30-f36 pinned as `examples`.
- New 'property (beats)', gated `beats`: push/standIn/cancel/wait with per-key durations 1..200 ms (a stand-in capped
  at one slice, the contract's one-slice stand-in), watch(beatMs 40, sliceMs 50): work and liveWork never decrease,
  liveWork <= work, liveOpen >= 0 and 0 at the end, no gap between consecutive beats over 40 + SLICE_CAP_MS (bounds'
  SLICE_CAP_MS + HEARTBEAT_MS < HEARTBEAT_MISS_MS made observable). 200 runs plus f37's counterexample.
- Guidance 47's 'rerank pick rank 0|1' became R1 only: rank 0 is the fallback rank, a picture is never reranked to it.

### Two fake gaps the widened property found (fixed in apps/output/src/picture-fakes.test-util.ts)

- Red on the fake as committed at 1cf7d1d (02:19Z): "Counterexample: [[{"op":"standIn","role":"armed"},{"op":"standIn",
  "role":"live"}]] ... AssertionError: expected -1 to be greater than or equal to 2": a draw that took its slot ran its
  first slice at the next thread turn even when a more urgent job of its kind, or any live job, had arrived meanwhile
  (or it was armed and a window had opened). Fix `requeueOvertaken()`: at its turn such a draw gives the slot back and
  the most urgent job then is picked (as a lane worker picks at its turn). Guarded against ping-pong: it yields only
  to a job that could start in its place.
- Then (02:20Z, 2 of 5 runs): "Counterexample: [[{"op":"standIn","role":"armed"},{"op":"push","rank":2},{"op":"push",
  "rank":3}]] ... expected 2 to be greater than or equal to 3": a waiting picture held back (behind a same-rank draw
  about to start) let a less urgent picture start. Fix: per kind the most urgent waiting picture or none (an armed
  picture held by the window steps aside, as P1 allows).
- After both: 25 x 200 runs of the three properties green (02:22Z), then green in every later run.

### Red first (mutations f30-f37, `pnpm mutate fNN -- npx vitest run apps/output/src/picture-contract.test.ts -t
property`, each exit 0 = red, 2 runs each at 02:34Z after pinning the examples; before pinning, f31 was red 2/3, f34

1/3, f32 and f35 0/3, which led to the weights, the in-flight cancel and cancelled resend ops, and the pinned examples)

- f30 requeueOvertaken off: "expected -1 to be greater than or equal to 2" (P1).
- f31 a held picture steps aside for a less urgent one: "expected 2 to be greater than or equal to 3" (P1).
- f32 (47 2a) rerank does not move a waiting job: "expected 1 to be greater than or equal to 2" (P1).
- f33 (47 2b) resend appends: "expected 2 to be 3" (P3).
- f34 (47 2c) admission only for the job just sent: "expected true to be false" (P4).
- f35 (47 2d) a resent key inherits the in-flight cancel: "expected [ 'k0' ] to deeply equal []" (P6).
- f36 (47 2e) rerank in flight decodes again: "expected true to be false" (P2).
- f37 no 'work' beat at a slice end: "expected 91 to be less than or equal to 90" (beats gap).
- f21 regenerated for the new pump context (same breakage): Q3c, both new properties red.
- tools/mutate.test.ts: 72 passed (every patch applies, each description names its red test).

### Runs

- apps/output + tools (02:38Z-02:41Z, heavy lock, taskset 2,3 nice): 75 files, 797 passed, 29 skipped, 1 failed
  (mutate.test.ts: the f32-f36 descriptions did not start 'fNN: '; fixed, re-run 72 passed). The 29 skipped: the 27
  cap-gated cases on the real sides + the 2 new gated properties on the real asset side.
- typecheck 0 errors; biome 0 errors, 31 warnings (main's count).
- Whole unit suite at 69a26c1 (`pnpm test`, heavy lock, taskset 2,3 nice, 02:44Z-03:04Z): 603 files passed, 7112
  passed, 30 skipped (the 27 cap-gated cases, the 2 new gated properties on the real asset side, the pre-existing
  pptx-scene skip), exit 0.

### Open items of this step

None. The remaining items listed above belong to Tracks A, B and C1 (and guidance 44 section 3 to A, after its caps).
