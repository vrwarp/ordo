# GateFix3: arm M's reload step, a flip of the replaced cue after the next GO (gate epoch 3 attempt 2, ef16 baseline) (2026-12-08)

Worktree /home/user/wt/GateFix3, branch b1r/GateFix3, from origin/claude/gallant-cray-w126y8 at ffd1542. Commits:
c1060c6 (goSeen: the fix and its tests), 2441bbf (arm M prints its ring on this failure), 9467d11 (mutations
gs1-gs3), c983cc1 (goSeen settles already-live cues and drops an older plain cue's base flip; a re-sent live key is
no ring flip; only a GO that moved the cue), 2ac8bc2 (mutations gs1-gs7 at c983cc1, plan section 6 rows), 31fee34
(the arms print the ring and link records around a GO that never flipped; `aroundGo` shared with arm M's print),
dc0ee54 (ab6, ci5 and rvc2b rebased on c983cc1's cue-flip.ts), and this notes commit. APP_VERSION unchanged (0.12.5).

## Diagnosis

From the gate's ledger entry, its 26 rings (scratchpad b1r/gate/diag-e3a2-ef16/sw-*.M-reload.json) and the code:

- The link stamps the GO's receipt in the mirror's `change` handler (`goReceived`) and only then plans the new
  state (`onMirrorChange` -> `sync`). The GO's `expectFlip` or `flipCue` reaches the render worker at the end of that
  plan. In the 26 rings the render worker received the new cue's message 0.3-16.5 ms after the link's receipt (run
  4: 16.5 ms, run 16: 11.6 ms). The ring's `go` record is the render worker's receipt of a `flipCue`.
- Meanwhile an upgrade of the replaced cue (fallback -> picture, committed by the link before the GO) is still
  pending in the render worker. A picture flip waits for its upload: 5-27 ms from the render worker's receipt of
  its `flipCue` to the ring's `flip` in these rings. A frame that presents it after the link's receipt is a flip of
  the older cue after the GO. Runs 4 and 16 had cue 5's picture `flipCue` at -12.3 and -8.7 ms and no ring flip of
  it: the new cue's message arrived first and replaced it. A few ms the other way, and the run fails as the gate's
  did.
- The link side cannot be the cause by itself: `goReceived` and the sync run in one handler. `supersede` cancels the
  replaced cue's asset jobs at the GO, so no upgrade is committed after the receipt. The failing window is the link's
  planning time plus the render worker's upload frames.

So it is a product timing defect: the render worker learned of the GO only after the link's whole plan. A stress
variant of the reload step (below) found two more forms of the same stop. Both are ring records of a frame that
changed nothing on screen, so they are product defects of the ring:

- The race's `flipCue` of a slide the base path already shows (after a reload, the live-drawn slide is the fallback
  key). The stack ignores the flip, but `presented` records the cue's flip on the next frame, which can be after the
  GO.
- The base path re-sends the live key (the fade changes once the cover comes down; `sendFlip` sends again). The stack
  ignores it, but `baseFlip` set `base` and the next frame recorded a ring flip `other` of that cue.

## Fix

- `GoSeen` (packages/renderer/src/picture-contract.ts): `{ t: 'goSeen', cue, go }`, link -> render. The link posts
  it from `goReceived`, right after the trace's `go` record and before the plan (apps/output/src/picture-link.ts). It
  posts only when the GO made `cue` the live cue (`LinkCore` passes `mirror.state.live === ev.cueIndex`). A GO that
  the state ignores, such as a GO to a cue the service does not have, drops nothing on screen.
- `CueFlips.goSeen` (packages/renderer/src/cue-flip.ts), on the render worker's receipt:
  - drops every older cue's pending stand-in flip;
  - drops the slide layer's pending flip if an older B1 cue owns it, or if it is the base path's flip of an older
    plain cue (LinkCore sends the GO's slide whatever it sent before, because its flips compare the cue);
  - settles every older pending cue as superseded, with no ring flip and holds released (the settle code is now
    `release`, shared with `presented`).

  It keeps the GO's own cue's flips and the other layers' flips (rule g companions, which the new cue may name too).
- `CueFlips.baseFlip` records nothing for a re-send of the key already live with no flip pending, because
  `requestFlip` ignores it.
- render.worker.ts routes `goSeen`. The fake render side (picture-fakes.test-util.ts) mirrors the drop and the
  settle, and the real-side util routes it.
- Arm M prints the ring's go/flip records and the link's records from 1.5 s before to 0.5 s after the GO when a flip
  of another cue follows the GO (2441bbf), so the next stop carries its own evidence. No bound or assertion changed.

## Red first (quoted)

- picture-link.test.ts, new case 'GateFix3 (arm M reload): an upgrade of the older cue committed just before a GO
  is not drawn after the GO's receipt while the link plans the new state' (fake and real sides; the link's plan
  takes 20 ms). Red before the link posted goSeen:
  `AssertionError: expected [ [ 5, 'picture', 4 ] ] to deeply equal []` (both sides): cue 5's picture was drawn 4 ms
  after GO 6's receipt.
- cue-flip.test.ts, the three goSeen cases. All three were red with `goSeen` a no-op:
  `Expected: "F5" Received: "P5"`, `Expected: "A" Received: "si:F5"`, and the companions case. The keep clauses were
  red with `goSeen` dropping every layer: `Expected: "B" Received: "A"`.
- cue-flip.test.ts 'a base-path flip of the key already live (a re-send: no flip happens) records no ring flip':
  `expected [ [ 10, 10 ], [ 10, 27 ] ] to deeply equal [ [ 10, 10 ] ]`.
- cue-flip.test.ts 'a GO seen drops an older plain cue's pending base-path slide flip': `Expected: "slide-4"
  Received: "slide-5"`.
- cue-flip.test.ts 'a GO seen settles an older cue's flipCue of a key the base path already shows':
  `expected [ [ 10, 'other', +0 ], …(1) ] to deeply equal [ [ 10, 'other', +0 ] ]`.
- link-core.test.ts 'GateFix3: a GO that moved the live cue tells the render worker at its receipt ...; a GO the
  state ignored does not', red with goSeen posted unconditionally:
  `AssertionError: expected [ { t: 'goSeen', cue: 99, go: 3 } ] to deeply equal []`.
- Mutations gs1-gs7 (tools/mutations/, plan section 6 rows) with learned Expect lines. `pnpm mutate <id> --run`
  gives 'red as expected, reverted' for each of the seven at 2ac8bc2.
- Existing test changed: picture-link 'not ready at the GO: expectFlip, fallback R0, picture R1 and the live
  stand-in, all in the GO turn (Q119)'. It asserted `toRender[0]` is the expectFlip; goSeen now precedes it. It now
  asserts the exact sequence `['goSeen', 'expectFlip']` with both messages' fields, which is stricter.
- My own c1060c6 case 'a GO seen leaves the base path's pending flip ...' asserted that a goSeen for cue 9 kept cue
  8's base flip. c983cc1 changes that behaviour (an older plain cue's base flip is dropped), so the case now asserts
  the keep for the GO's own cue (goSeen cue 8) and the ring flip `[8, 'other']`. The drop has its own case (gs6).

## Runs (taskset 0,1, heavy lock, CHROMIUM_KEEP_GL_SWITCHES=1, hub without LibreOffice)

The stress variant is a temporary, uncommitted test 'arm Mx' in e2e/prerender-arms.ts (saved as scratchpad
gf3/mx-stress.patch.txt). It reloads the output with cue c live, then sends GO c+1 aimed at the moment the link
commits cue c's picture upgrade. The aim is the median from the picture's send to the link's flip, plus 12 ms, plus a
jitter of -20..+20 ms, less the GO's own latency (about 7 ms). It runs 11 cues x 3 per run. It counts the ring flips
of any cue other than c+1 after GO c+1's receipt. "Before" is the fix's own mutation gs1 applied (no goSeen;
render-side code as at c1060c6) and built.

| build                                   | runs | GOs | a flip of the replaced cue after the GO | ms after the GO's receipt                  |
| --------------------------------------- | ---- | --- | --------------------------------------- | ------------------------------------------ |
| before (gs1 applied), aim +5 (two runs) | 2    | 66  | 2 (picture 5.6, picture 4.9)            |                                            |
| before (gs1 applied), aim +12           | 4    | 132 | 16 (6, 5, 0, 5)                         | 0.1-15.1 (picture 10, fallback 3, other 3) |
| after (c983cc1), aim +12                | 4    | 132 | 9 (2, 5, 1, 1)                          | 1.3-7.1 (picture 8, other 1)               |

- Before: the render worker received the replaced cue's successor message 5.8-39.7 ms after the GO in the 16 hits.
  The forms were picture upgrades, first flips (fallback, with the base 'other' of the same key), and the two
  record-only forms above.
- After: every hit is a frame that presented within 7.1 ms of the link's receipt (dumps scratchpad gf3/dump-post-*.json).
  In each dump the replaced cue's `flipCue` reached the render worker 7.5-22.3 ms before the GO. Its upload frame
  was in progress when goSeen was posted: the frame that presents it started before the render worker could take
  goSeen from its queue, and its callback stamps the flip after the draw. One hit is a base-path first flip whose
  content arrived from the asset worker just before the GO (1.3 ms).
- The same stress with arm M's own timing (`MX_MODE=armm`: cache ready, heldCue poll, then the GO), after the fix:
  3 runs, 99 GOs, 0 flips of the replaced cue after the GO, 0 GOs never flipped. Aimed at the upgrade with the
  never-flipped check added: 3 runs, 99 GOs, 1 flip after the GO, 0 never flipped.
- The committed arm M (unaimed), after the fix: 24 runs; 23 passed. Run 5 of the first 12 failed at the reload step
  with `Error: cue 6 (GO 2): never flipped` (holdOf). Its test-results were overwritten by the later runs, and the
  arm printed nothing on that path, so there is no ring for it. 12 more runs with a temporary dump on that path
  passed 12/12, and the 198 stress GOs above never missed. The cause is not known. Nothing in this step is shown to
  cause it, and it is not shown that nothing does. 31fee34 makes the next occurrence print its ring.
  One more run of the committed arm M at 31fee34: passed (reload GO 6 picture hold 15.0 ms).

## The residual (ask)

A frame the render worker began before goSeen was in its queue cannot be stopped: the worker processes no message
inside a frame. Under SwiftShader on 2 pinned CPUs a picture upload frame lasts several ms, and the 9 hits after the
fix are all inside 7.1 ms of the receipt. O38 classes such a frame 'stale', so arm M's reload check still fails when
a GO lands there. The aimed stress puts a GO there in about 7 % of tries. Arm M's own reload step put the GO 31-266
ms after the last upgrade in the gate's 26 rings, so it lands there far less often. It is still not never, and the
gate runs retries 0. Closing the rest needs a decision, not a test change by this step:

- (a) Keep O38 and arm M as they are. The gate may stop again on this residual at a lower rate.
- (b) Delay a flip that had to wait for its upload by one frame, so the frame that commits it starts after the
  render worker has drained its queue. The window shrinks to message delivery plus a draw of an already-uploaded
  texture. Every such flip gets about 16.7 ms later, including a GO's first flip when it waits for an upload. That
  touches arms H, L and I.
- (c) Have arm M's reload check (and O38's class) count a flip of an older cue only from the render worker's receipt
  of the GO (a ring record of the goSeen receipt), not the link's. That is a test change and a decision on O38.

## Test-honesty review of the fix (guidance 26, lens 4)

1. Rows and patches. gs1-gs7 have rows in plan section 6 and patches under tools/mutations/. Each one applies at
   2ac8bc2 and is red for its stated reason. All seven `--run` results say 'red as expected', and their Expect lines
   name the cases (learned, then verified). gs1 also turns the Q119 message-order case red, which is expected
   because goSeen is the first message of the GO turn. No e2e patch was added. Arm M's assertion is unchanged, and
   its existing mutation ef16 covers it. The new print runs only when that assertion is about to fail. Three older
   patches (ab6, ci5, rvc2b) edit cue-flip.ts lines this step moved. They were rebased onto the same edits and are
   red as expected again.
2. Claim against assertion. The claim: "an older cue's pending flip committed before a GO is not drawn after the
   GO's receipt, unless its frame was already in progress".
   - Weakest program passing the unit cases: drop the older flips at the GO's own expectFlip or flipCue, but
     instantly. The picture-link case makes the link's plan take 20 ms between the receipt and the GO's
     messages, so that program fails on both sides (gs1).
   - A render worker that drops the flips on goSeen but still records the frame: the settle case and the ring
     assertions catch it (gs5).
   - A goSeen that drops everything: the keep cases catch it (gs3).
   - A goSeen sent for a GO the state ignored: the link-core case catches it (gs7).
     The residual is stated above and not claimed away.
3. Stand-ins: goSeen drops only older cues' stand-in flips. The cue-flip stand-in case asserts the older stand-in is
   never shown and that the GO's own cue's flip still presents. No bound is involved.
4. and 5. Not touched: no causal-check, report-only or deadline change.
5. No `.skip`, `.fixme`, retries, loosened bound or widened tolerance. `git diff ffd1542..HEAD -- e2e/` is the print
   block only. The one changed existing assertion is stricter (item 'Existing test changed').
6. Labels: the picture-link case runs on the fake and the real render side. On the fake side it passes only through
   the fake's own goSeen mirror. gs2 (render ignores goSeen) turns only the real side and the cue-flip cases red,
   as its header says. The fake's mirror is a pin, not a proof.
7. Fakes: the fake render side accepts goSeen and settles as the real one does. No test passes only on the fake: the
   GateFix3 picture-link case is green on the real side at head and red there under gs1 and gs2.

## Checks at the pushed head

- Typecheck exit 0, biome (error level) exit 0.
- apps/output and packages/renderer unit tests under the heavy lock (taskset 0,1): 170 files, 2261 tests passed. The
  C1-int L2 browser file failed once when run unlocked under nice on CPUs 2-3 next to the whole suite. It passed 4/4
  alone under the lock; it is a browser test and belongs under the lock.
- The whole unit suite at 31fee34 under the lock: 3 failed, 'B1 mutations > ab6.patch / ci5.patch / rvc2b.patch
  applies to the code as it stands'. c983cc1 moved the cue-flip.ts lines those three patches edit. 2ac8bc2 was
  pushed after only the apps/output and packages/renderer suites, so the pushed heads c983cc1 and 2ac8bc2 were not
  whole-suite green. dc0ee54 rebases the three patches, each red as expected (`--run`: ab6 1/69, ci5 6/45, rvc2b 1/45,
  every Expect matched), and tools/mutate.test.ts passes 346/346.
- Whole unit suite at dc0ee54 under the heavy lock (taskset 0,1): exit 0, 626 files, 7986 tests passed, 1 skipped.

## Open items

- The residual above: it needs a decision.
- Arm M 'cue 6 (GO 2): never flipped' at the reload step, 1 of 24 runs after the fix. There is no evidence of its
  cause, and it did not reproduce in 12 runs plus 198 stress GOs. It was never seen on the clean tree before this
  step (gate rings: cue 6 flipped 2-24 ms after GO 6 in 26 of 26). Arm M now prints its ring on this path.

## Asks

- (blocking for the next gate attempt; orchestrator or owner) Arm M's reload stop is fixed for the link's planning
  window and for the two record-only forms. A frame already being drawn when goSeen reaches the render worker can
  still present the replaced cue's upgrade up to about 7 ms after the link's receipt (9 of 132 aimed GOs; 16 of 132
  before the fix). Choose (a) keep O38 and arm M as they are and accept a lower stop rate, (b) delay upload-waiting
  flips by one frame (about 16.7 ms on those flips; arms H, L and I move), or (c) judge 'after the GO' from the
  render worker's receipt of goSeen (a ring record; a test change and an O38 decision).
- (non-blocking; orchestrator) Arm M once failed 'cue 6 (GO 2): never flipped' after the fix (1 of 24; 0 in 12 runs
  and 198 stress GOs since; no ring kept). Decide whether the next gate attempt starts at this head, given that the
  arm now prints its evidence on that path, or waits for a longer arm M run here first.
