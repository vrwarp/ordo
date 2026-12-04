# 7. T0 contract: will it hold the new answers, are the fakes faithful, suite gaps

Read at origin/claude/gallant-cray-w126y8 38ee080 (read-only; nothing run). Paths: RC = packages/renderer/src/picture-contract.ts,
OC = apps/output/src/picture-contract.ts, FK = apps/output/src/picture-fakes.test-util.ts,
SU = apps/output/src/picture-contract.suite.test-util.ts, PD = apps/output/src/picture-decode.ts,
CF = packages/renderer/src/cue-flip.ts, ST = packages/renderer/src/stacks.ts, AW = apps/output/src/asset.worker.ts,
DOC = docs/b1-contracts.md.

Verdict: the contract does NOT hold Q129 (a) or the admission goAt as written, holds Q128 (a) only by an unstated
convention that makes the 400 ms rule dead, and lacks the two trace fields E already reads. Four contract changes
are needed before C1 starts (items 1-4). The fakes are looser than the real sides in ways C1 will code against
(items 5-6).

## A. Contract vs the new answers (ranked)

### 1. Q129 (a) stand-in does not fit; DOC says it does (BLOCKER for C1)

DOC "Open decisions": "under Q129 (a) the asset worker sends it with the arm and expectFlip/flipCue treat it like any
key. No new message is needed". Wrong on the real stack:

- A layer has three places (live, armed, queued) and ONE protected key per kind: ST:145-146 `expectKey`, `holdKey`
  are single strings; CF:62-65 `expectFlip` sets one key per layer (two entries for one layer: the last wins).
  RC:185 `ExpectFlip.layers: FlipLayer[]` cannot say "this layer's picture AND its stand-in".
- Scenario a (stand-in arrives after the picture): picture P armed and protected; stand-in S offered -> ST:228-243
  queues it; the next offer on that layer (latest wins) evicts S. At +150 the link sends `flipCue` S -> 'missing'
  (CF:74) -> no stand-in; the hold image shows.
- Scenario b (stand-in first): S armed; P offered -> not protected (expectFlip names P) -> S evicted at once.
- Scenario c (stand-in protected instead): P is evictable by the next cue's arm, the round-8 defect the stack exists
  to prevent.
- Scenario d (live cue's stand-in, "kept for exactly those cues"): after the flip nothing protects a second content
  for the live cue; the stalled-worker flip for a live cue (render restart, late rows) finds nothing.
- Scenario e (Q125 jump to an unprepared cue): the stand-in must be drawn after the GO inside 150 ms. As a slide job
  with a rank it goes to PD's 'fallback' kind (AW:1615, PD:139), whose slot is ONE (PD:123): it waits behind the
  cue's own fallback draw (0.6-1.3 s on the LO hub) -> never ready at +150. There is no rank for it either
  (RC:54-57: R0 is the fallback).

Needed (T0, then A and B):
- Asset: a stand-in job (`ToAsset` `{t:'job', job: slide + standIn:true}` or `{t:'standIn', job}`) with its own
  kind in PD (own slot, never behind a fallback), ranked above R0 for a live cue and with the arm otherwise;
  `JobSpan.kind` gains 'standin' (RC:152); a report (reuse 'done' with gen, or `PictureReport`-like).
- Asset -> render: `AssetToRender` content flagged `standInFor: cue` (messages.ts:79-113 has no such field).
- Render: a per-layer stand-in slot keyed by cue, kept while that cue is the expected (`expectFlip.cue`) or live
  cue, closed otherwise; `FlipLayer` gains `standIn?: true` (or `FlipCue.standIn`), and `flipCue` revalidates the
  slot; `PictureHeld` gains `slot: 'stack' | 'standIn'` and `cue`; `HeldKeys` gains `standIn`.
- Ring: RC:213-221 `RingRecord` has no key or content class, so "the stand-in flipped within 450 ms" (plan 1.3 e2e)
  cannot be read from the ring: a late fallback flip looks the same. Add `what: 'picture'|'fallback'|'standIn'` (a
  small int in the typed array) or assert it by joining the link trace by cue; decide which and say so.
- Memory: two 1080 bitmaps per layer is about 16.6 MB each; arm N's memBounds must count the slot.
- Fake + suite cases: see C.

### 2. Q128 (a) progress: carried only as extra `beat`s; the 400 ms rule cannot fire; nothing pinned

- B sends "progress" as an ordinary `AssetBeat` (PD:182-185, AW:196); RC:139 and DOC still say "every beatMs". No
  message distinguishes a timer beat from a slice end or decode settle.
- Owner text: no progress = "no heartbeat, no decode settle, no slice end". Since a heartbeat is progress, "400 ms
  without progress" implies "400 ms without a beat", which the 120 ms rule already caught. Scenario: createImageBitmap
  never settles (thread free, timer beats every 40 ms): 120 never fires, 400 never fires under the literal reading;
  the live cue gets the stand-in at +150 but the worker is never respawned and its one picture slot stays taken
  for good (PD:258: every later picture waits). Plan 1.3's unit test "hard limit fires" cannot be written against
  FK either (FK:389-392 beats through any decode).
- Decide and write into RC: either (i) the hard limit counts per-JOB progress (beats excluded), which needs a
  work counter the link can see, e.g. `AssetBeat {gen, at, work: number}` (count of slice ends + decode settles) or
  `JobSpan phase:'progress'`; or (ii) the 400 rule is declared subsumed and JOB_HARD_LIMIT_MS only names the
  stand-in delay. Ask the orchestrator; do not let C1 choose silently (OC:44-50 comments still say "the definition
  questions of Q128 are the orchestrator's").
- The 50 ms slice cap is an owner number with no constant: add `SLICE_CAP_MS = 50` to OC, DOC table and
  bounds.test.ts (which today pins the design/29 phrase "no heartbeat for 120 ms, or a job past 400 ms": that
  sentence changes with Q128 and the test with it). Check: HEARTBEAT_MISS_MS (120) >= 2 x SLICE_CAP_MS + HEARTBEAT_MS.
- Fake drift: real beats at once on `watch` (PD:167) and between slices; FK:389 first beats at +beatMs and only on
  the timer. A C1 watchdog that arms "last beat" at `watch` send passes on the fake either way; one that waits for the
  first beat before judging behaves differently. Make FK beat on `watch` and add a `sliceMs` option that emits
  progress beats.

### 3. Admission goAt: no field, no timer, delivery not gated

- Plan 1.2: no NEXT-cue decode or upload starts within ADMIT_WINDOW_MS of an imminent or just-sent GO. RC has only
  "not while a live job waits" (RC:49-53); DOC: "the admission window around a GO is the link's". The link cannot
  enforce it for a job already sent: R2 job sent at T-500 waits behind a busy decode and starts at T-20
  (PD:253-264 pumps on settle with no notion of time). B notes line 75 says the same ("or a contract field would be
  needed").
- Needed: `ToAssetPicture` `{t:'admit', goAt: number /* monoNow */, windowMs}` (or `holdUntil` in mono time), the
  queue holding non-live picture starts inside [goAt - w, goAt + w]; `PictureHost` needs a one-shot timer
  (PD:65-82 has only `every`), otherwise a held job never starts when nothing else settles. State the clock: goAt
  is monoNow (the link converts hub time); RC:172-179 `FlipCue.at` is hub time, every other `at` is mono, both
  plain `number` (see item 8).
- "or upload": the texture upload happens in the render worker on the offer. The contract has no hold for an offer,
  so a decode admitted at T-250 that settles at T-10 is delivered and uploaded on the GO's frame. Gate `deliver`
  (PD:326) by the same window, or state that the upload is not gated and let arm H measure it.
- Fake + suite: R2 inside the window does not start, starts after it without any other event; R0/R1 unaffected;
  a cancelled held job never starts.

### 4. Trace `jobKind` / `role`: read by E, absent from the contract

- OC:112-124 `LinkTraceRecord` has neither; its `kind` is the trace kind, so `JobSpan.kind` has nowhere to go.
  e2e/causalcheck.ts:38 widens the type locally (`LinkTraceRecord & {jobKind?, role?}`), so C1 can omit both, it
  typechecks, and the check silently falls back to pool/lane and the newest-flip rule (causalcheck.ts:25-26, :132):
  a picture decoded in the general pool is then not an offender and mutation m15 cannot go red (E-helpers.md:54-57,
  :132-133).
- Add to OC: `jobKind?: JobSpan['kind']` (set on every 'jobstart'/'jobend'), `role?: 'live' | 'armed'` (set on every
  'send'), delete the local widening, and add a unit test in C1 that every jobstart/send record carries them.
  Also a trace kind for a picture cancel (only 'fbcancel' exists, OC:94-105) and 'standin' kinds once item 1 lands.
- `JobSpan` (RC:148-159) has no cue, role or rank: "while a live cue wants a result" and "next cue's picture ran
  inside the window" are decided by joining on key in the link. A key re-sent after a cancel (GO back and forth)
  gives two spans with one key and no job id. Add `job: number` (the queue's `n`) to spans and reports, or `cue`
  and `rank`.

## B. Fakes that pass where the real side would not

### 5. Render fake (FK:159-251) vs CF/ST

1. FK:187 reports `pictureHeld` for EVERY offer; real reports only content the stack kept (CF:58), and drops a
   newcomer with no report when the queue holds a protected target (ST:235-240). Also FK's one-deep queue reports B
   held, then C replaces it silently. C1 logic "held seen -> cancel the fallback / stop waiting" passes on the fake
   and on the real side waits to the give-up, or flips a key that is gone ('missing', one more round trip inside the
   150 ms). The contract has no "dropped/evicted" report: add one, or state in RC:205 that `pictureHeld` is "kept
   now, may be evicted" and that only the ack is authoritative. DOC says "for every content offered" (fake's
   meaning), CF says "kept".
2. FK:219-237 presents a pending flip unconditionally, even when its key was evicted. With FK's single `protect`
   (FK:193-194, :208) the usual order "flipCue N ok -> expectFlip N+1 -> offer N+1 -> frame" evicts N (protect now
   names N+1's key, FK:184 false) and still flips N. Real keeps `holdKey` apart (ST:261-266). The fake hides its own
   bug, and the suite has no case for this order although it happens at every GO.
3. Superseded cue: two `flipCue`s on a layer before a frame. FK flips both in order, two 'flip' records; real
   supersedes the first (CF:126-131), ONE record. E's lost-GO classes and C1's flip accounting see different
   rings.
4. FK:201 answers 'missing' for a key in `queued`; real answers 'ok' (ST:276-279, CF:26). Jump to the cue whose
   picture queued behind a protected target: fake -> C1 starts a fallback; real -> flips. Tests of the "missing"
   branch pass on the fake for a state that never produces it.
5. Key '' (a cue with an empty layer): real accepts (CF:74 `x.key !== ''`); FK:201 answers missing [''] once the
   layer has any content.
6. FK:220 compares `flipCue.at` (hub time) with the frame's mono `at` as one clock; real converts by `clockOffset`
   and presents on the rAF whose vsync is at or after `at` (render-side.contract.test.ts:16-20 sets frameMs 0 to
   match). A C1 test that passes `at: monoNow()` passes on the fake and is about a clock offset wrong for real.
7. expectFlip before the content arrives: FK:184 protects only when `armed === protect`; check ST gives the same
   order of events (not in the suite).

### 6. Asset fake (FK:313-511) vs PD/AW

1. One shared slot pool (FK:416) vs one picture slot AND one fallback slot (PD:121-124). On the fake a live fallback
   waits behind a decode in flight; real draws beside it. C1 race timings (who wins at +150) differ; SU:235-249
   passes on both only because it checks order, not time. The suite's `slots` option maps to pictures only in B's
   adapter (picture-decode.test.ts:122).
2. FK:402 does not replace a waiting job re-sent under the same key (PD:238 does): the fake decodes and reports
   twice. FK:319 `running` is a Map by key: with slots > 1, cancel + re-send of a key in flight overwrites the
   entry, the first settle deletes it (FK:450), a later cancel no longer marks the running one -> delivered after
   cancel.
3. Errors: FK:466 always 'invalid'. Real gives 'missing' (not in the cache: the likeliest real failure, wants a
   refetch), 'unavailable' (hub read, or no render port: PD:327-334), and reports decode times on error. C1's
   handling of 'missing'/'unavailable' has no fake to run on. Add `failOf` returning `{error, cause}`.
4. Refusal: real also refuses w or h <= 0 (PD:131) and a bitmap larger than the cap AFTER decoding, with a span
   and a closed bitmap (PD:320-323). FK:361 only the declared size.
5. FK:442/477: span start == decodeStartAt. Real: span start when the lane job starts, then an OPFS/hub read, then
   the decode (AW:251-262). Code that takes span start as decode start is wrong only for real.
6. Routing: a fallback reaches the ranked queue only when `rank` is set (AW:1615); `ToAsset` has `rank?` and
   `role?` optional (messages.ts:265), FK's `AssetIn` requires both and defaults a missing rank to R3 in the
   queue (FK:372). A C1 send without `rank` is unranked, span kind 'slide' not 'fallback', gen not stamped.
   Make `fallbackFor` without `rank` a type error (a `FallbackSend` type in RC).
7. The "real" asset suite runs PD on a ManualClock host (picture-decode.test.ts:37-125), not AW + Lanes: the two
   queues in series (PD then `lanes`, AW:245-248, :306-314), the layer chain shared with an armed slide draw, and
   "span end at the real settle" through `Lanes.settled` are covered by no contract test. That is where round 8's
   holes were. Wanted: one worker-level test (or e2e) for cancel-in-flight span end and for a live fallback behind an
   armed draw of its layer.
8. Beats: see item 2. No fake of 'unsupported'. Fallback gen: FK:374 `?? 0`, real `?? watch gen` (PD:144).

## C. Contract-suite gaps (add to SU so fake and real are held to them)

Render: (1) expectFlip(N+1) + offers between flipCue(N) ack and its frame: N still flips, N+1 stays armed/queued;
(2) superseded cue: ring go, go, one flip; holds released; (3) flipCue to a queued key; (4) key ''; (5) flipCue of
the live key; (6) a newer expectFlip releases the old key; an expectFlip for a cue that never flips (jump) is
cleared; (7) an offer let go produces no pictureHeld; same key offered twice; (8) a stall run split by a go/flip
record (FK:115-121 ends the run; check real); (9) every stand-in case of item 1 (kept through the next arm on all
layers, flipped at +150, closed when its cue is neither expected nor live, 'missing' when absent).
Asset: (1) live picture beside its fallback (two kinds); (2) same key re-sent while waiting and while in flight;
(3) causes 'missing'/'unavailable', deliver failure; (4) zero size and oversize-after-decode; (5) a report or span
of an older gen after a new `watch`; (6) beat at `watch`, progress beats between slices, no beat while blocked with
a job in flight and span end after the block; (7) admission window (item 3); (8) the property (SU:317-370) runs one
slot, waits <= 60, fallbacks only at R0, never cancels a job in flight: add slots 2, in-flight cancels and
"no non-live start while a live job waits" as its own assertion; (9) stand-in job never waits behind a fallback.

## D. Smaller

8. Units: `FlipCue.at` hub time, all else mono, all `number`. Brand them (`type Mono = number & {__mono: true}`) or
   rename to `atHub`; RC:13-15 says "every `at` that crosses a thread is monoNow()", which FlipCue contradicts.
9. DOC is stale: files table still lists STUBS for A and B; "Open decisions" lists Q125/Q128/Q129 as open; no
   `SLICE_CAP_MS`; T0.md "Q129 (a) does not change the contract's shape" is wrong (item 1).
10. ADMIT_WINDOW_MS 200 is still PROVISIONAL (OC:83) and bounds.test.ts pins it: arm H's value must go through T0.
11. `PictureJob.role` (RC:86) is not used by PD (rank decides); either drop it or define what it adds (trace role).

## Order of work

T0 first, one commit each, fakes and suite in the same commit: (1) stand-in messages + slot semantics, (2) Q128
progress definition + SLICE_CAP_MS, (3) admit/goAt, (4) trace fields; then fake fixes 5.1-5.3 and 6.1-6.3 before C1
writes race tests. A and B then re-run the suite "unchanged"; C1 codes only after (1)-(4) are in.
