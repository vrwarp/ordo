# GateFix5: the gate's epoch 5 stop (arm M reload, O42 window) (2026-12-08)

Worktree /home/user/wt/GateFix5, branch b1r/GateFix5, from origin/claude/gallant-cray-w126y8 at 86e4dcc. One commit:
these notes. No product, test, mutation or gate-driver file changed. APP_VERSION unchanged (0.12.5).

## Result: diagnosed, not fixed, because the owner kept this window (O42) and routed this stop to the owner (O42, O45)

The step asked for a failing-first fix of the cause. The plan's owner decisions, which win over a step's text, rule
out each fix that exists for this stop:

- O42 (Q165): arm M's residual in-frame window "is kept as is. O38 and arm M are unchanged and no flip is delayed.
  If arm M stops the last gate epoch on this window, the gate returns to the owner."
- O45: epoch 5 is the last epoch; "If epoch 5 does not pass, the gate returns to the owner."
- O38: a frame committed before a newer GO but drawn after the GO's receipt stays classed stale (lost).

A product change that closes the window keeps nothing "as is"; a change to arm M's reload assertion is a test change
O42 forbids (and would loosen it); a rerun is not allowed. So nothing was changed and the choice is the owner's
(blocking ask below). The diagnosis below confirms the stop is the O42 window and not a new defect.

## Diagnosis (ledger, printed ring, product code at 86e4dcc; nothing re-run)

Ledger (scratchpad b1r/gate/ledger.jsonl, key 7bd3369204ca04c0, attempt 2): `run-start` tier 2 mut-e2e-ef16
11:40:35.490Z (load1 4.57, the ef12 browser run had just ended), `mutation` ef16 verdict `error` 11:41:33.786Z
("baseline is not green (already red on the clean tree)" for `taskset -c 0,1 ... -g "arm M:"`), `stop`
`mutation-error` 11:41:33.788Z. One failure, counted twice by `status` (mutation record and run-end).

Red output (gate log, quoted in gate.md): `Error: reload: a flip of another cue after the GO`, `+ Array [ 5, ]`, at
e2e/prerender-arms.ts:2089 (`expect(others, ...).toEqual([])`, where `others` are ring flips with `at` after the
link's GO record `h.g.mono` and a cue other than the GO's).

Printed ring, ms from the link's GO 6 record:

| record                              | ms    |
| ----------------------------------- | ----- |
| L flip picture 5 (link commits)     | -8.8  |
| R go picture 5, flipSeq 2           | -8.8  |
| L go 6 (link receives GO 6)         | 0.0   |
| L pcancel standin 5                 | +0.1  |
| R flip picture 5, flipSeq 2 (drawn) | +7.2  |
| R go other 6, flipSeq 3             | +7.9  |
| R flip picture 6, flipSeq 4 (drawn) | +29.2 |

The mechanism, against the code at 86e4dcc:

1. apps/output/src/picture-link.ts:254 `goReceived` posts `{ t: 'goSeen' }` to the render worker at the link's
   receipt (0.0), ahead of the GO's own messages (GateFix3).
2. packages/renderer/src/cue-flip.ts:321-354 `goSeen` cancels the slide layer's pending flip of an older cue
   (`ls.cancelFlip()`) and settles older pending cues as superseded. Had it run before the frame that drew cue 5,
   that frame would have drawn nothing of cue 5.
3. Cue 5's flip was pending in the worker from -8.8 (flipSeq 2) and was drawn by the frame ending at +7.2: about one
   16.7 ms frame after it was queued. The worker is single-threaded, so `goSeen` (posted at 0.0) runs only after the
   frame in progress; the drawn flip at +7.2 means that frame had begun before `goSeen` was handled. The worker's
   first GO-6 record is at +7.9, right after that frame.
4. Q131's order holds: the link sent no cue-5 flip after 0.0 (only the stand-in cancel at +0.1), and cue 6's first
   drawn flip (+29.2) is after cue 5's (+7.2).

So this is exactly the window O42 describes: a frame already started when `goSeen` arrived draws the replaced cue's
upgrade, here 7.2 ms after the link's receipt (O42: "up to about 7 ms"). No flip was sent late, no older cue followed a
newer one, no worker restarted between the reload and the GO (the arm's restart printout did not fire: `holdOf`
succeeded and the failure is the next assertion).

One thing the evidence cannot show: the ring has no record of when `goSeen` reached the worker, so "the frame had
already started" is inferred from the single-threaded worker and the cancel path in step 2, not observed. If the
owner wants the window measured rather than inferred, a ring record at `goSeen` (product instrumentation, new code
key) is the way; it is listed as an option below, not done.

### Rate against O42's premise

O42 was decided on "9 of 132 aimed GOs after GateFix3, 0 of 99 at arm M's own timing". The gate has now stopped on
this same arm M reload step twice at arm M's own timing (epoch 3 attempt 2, and this epoch 5), each on a single
baseline run at taskset 0,1 on a loaded box (load1 4.57 here). With O42 and O38 both standing, arm M's baseline is a
blocking assertion on a window the product keeps, so a further gate epoch can stop on it again with no code defect.

## Arm L (tier 0, not judged)

The gate's tier-0 timing run of L-nolo exited 1 (hooked window lost 2 of 13 GOs with pictures; every stand-in hold
within bound). Tier 0 only times; tier 4 would judge it and was not reached. Not looked at here; the gate's
non-blocking ask stands.

## Lens 4 (test honesty) review of this step's outcome

Per guidance 26 lens 4, applied to the stop and to the absence of a fix (there is no new test or mutation to
review, so items 1, 3, 4 and 8 have nothing in a diff):

- Item 2, assertion versus claim. Claim of arm M's reload step: "after a worker restart and a reload, the next GO is
  in bound and no other cue flips after it." The assertion counts ring flips drawn after the link's GO receipt
  (`r.at > h.g.mono`), which is O38's definition of stale. The weakest program that passes it must not draw any
  frame of the replaced cue after the receipt, so the assertion is not weaker than the claim; on this run it is red
  for the stated reason (the quoted message and the array `[5]`), not a timeout or compile error. Finding: none.
- Item 5, report-only scope. Arm M is blocking; O42 did not make it report-only and this step did not. No finding.
- Item 6, no `.skip`, `.fixme`, retries above 0, loosened bound or widened tolerance: `git diff 86e4dcc..HEAD` is
  this notes file only (checked below). Nothing loosened, no rerun-until-green: arm M was not re-run.
- Honesty of the gate record: the stop is not voided (it matches none of the Q134 void patterns) and is reported as
  a fail, not a pass; that is correct. The gate's "2 failures" for tier 2 is one stop counted twice (stated in
  gate.md); not a finding.
- Open honesty point for the owner: under O38 plus O42 the blocking assertion fails on behaviour the owner accepted.
  Either the assertion or the decision has to move for the gate to be able to pass honestly; which one is the
  owner's choice (ask below).

## Checks at this head

Only docs/design/29-b1/notes/GateFix5.md changed (no package touched). At 86e4dcc plus this file, 11:44-12:00Z,
taskset 2,3 nice 19: `biome check docs/design/29-b1/` clean (121 files), `pnpm lint` 0, `pnpm typecheck` 0, `pnpm
test` 0 (626 files, 7991 passed, 1 skipped, the same skip as earlier green heads).

## Open items

- None of this step's own: the fix is withheld by O42 and O45, pending the owner's answer below.

## Asks

- (blocking; owner, per O42 and O45) The gate's epoch 5 stopped on arm M's reload step on the window O42 kept (cue 5's
  picture, committed 8.8 ms before GO 6, drawn 7.2 ms after the link's receipt of GO 6, before cue 6's first flip at
  +29.2; Q131 order held). This is the second gate stop on this step at arm M's own timing, against O42's "0 of 99".
  Decide one: (a) the product closes the window without delaying any flip, found and fixed failing-first (for
  example the worker checking a shared GO counter, written by the link at receipt, just before it commits a frame,
  and dropping an older cue's pending flip then; optionally first add a ring record of `goSeen` arrival to measure
  the window); (b) arm M's reload assertion excuses a flip of the replaced cue that the link committed before the GO
  and that is drawn within a stated bound after it, before the new cue's first flip (a test change, and a
  reclassification against O38); (c) arm M's reload step becomes report-only, printing every such flip. And whether
  a further gate epoch (6) is run after it.
