# Guidance 29: questions for the owner (Q130 onward) and what the orchestrator can decide alone

Advisor, read-only. Sources: guidance 1-20 (all read for owner items), rebuild-plan.md both "Owner answers" sections
(:300-321), recovered-history.md:691, goLive.ts:541-545 on origin/claude/gallant-cray-w126y8. Folder re-checked for
new files: see the last section.

Result in one line: 5 questions really need the owner (Q130-Q134), 1 more only if a measurement triggers it (Q135),
9 items the orchestrator can decide alone, 4 items are "tell the owner in the PR, do not ask".

**New fact that changes one candidate:** the checklist sentence is NOT lost. recovered-history.md:691 has Q78.a
verbatim: no Go-live dialog, keep the strip line and "Make the pictures now", and add one checklist sentence
"Press Make the pictures now before Go live". The problem is different: that button is not in this build
(guidance 10: no picture card, no strip slot, no Make now button; Q99.a moved them to the next release), so the
recovered sentence would name a button that does not exist. That is Q133 below.

## A. Ask the owner (ranked by what they block)

Blocks: Q131 blocks C1 (the +150 rule); Q130 and Q134 block the gate; Q132 and Q133 block only the last wording
commit. Ask all five in one message.

### Q130. The nightly test run on the pull request: what counts as green?

You accepted in Q118 that one timing test (arm I on the small 2-CPU LibreOffice hub) fails about 1 run in 10-14,
because a GO sometimes lands inside a picture draw that already started; the fix (drawing pictures in strips) comes
after B1. That same test runs once, with no retry, on every push to the pull request, and the plan forbids
re-running until green. So about 1 push in 10 goes red for a reason you already accepted, and the merge can get stuck.
- (a) RECOMMENDED. When that test fails in exactly the accepted way (the check proves the wait was behind a picture
  draw, and the wait is no longer than the longest seen in the Q118 data), the run prints it as a stated outcome and
  stays green. Any other failure is red. The PR states the count from 30 local runs (limit 5 of 30).
  Why: it keeps Q118 and the "no re-run" rule both true. Consequence: a real worsening of this one fault from about
  10 % to 20 % would often go unnoticed (it passes the 5-of-30 limit 43 % of the time); the size limit on the wait
  catches the worse cases.
- (b) Keep it red, but allow exactly one re-run when this is the only failure, and say so in the PR beforehand.
  Consequence: about 1 push in 10 costs two more hours; the "no re-run" rule gets one written exception.
- (c) Keep it red with no exception. Consequence: about 1 push in 10 cannot be merged by the plan's own rules; the
  only ways out are another push or building the strips now (Q118 said later).
  (Sources: 16-ci.md:47-55, 5-critic.md section 2, 3-tests-gate.md:35 and :50.)

### Q131. A jump to a slide nobody prepared, and after 150 ms there is nothing at all to show

Q125 says such a jump shows the simple stand-in (text and colours) at 150 ms. In two rare cases there is no stand-in
yet: the operator jumps and the drawing worker stalls at that moment, or the stand-in itself takes longer than
150 ms on a busy 2-CPU hub. Q107 says a screen never shows a stale cue. What should the screen show until the
first thing for the new slide is ready (after a stall: about half a second or more, measured, not promised)?
- (a) RECOMMENDED. The previous slide stays until the stand-in or the slide is ready; the case is written to
  Diagnostics and counted in the tests and the PR. Why: this is what today's release does on every slow slide (the
  GO simply appears late), and nothing wrong is ever shown as if it were the new slide. Consequence: in this rare
  case the old words stay up longer than 150 ms; we read Q107 as "never show an older cue after a newer one was
  shown", not "never keep the last slide while waiting".
- (b) The screen goes to the plain background at 150 ms. Consequence: the old words are gone on time, but the
  congregation sees an empty screen flash, on every such case, and an empty screen can look like a fault.
- (c) Make it impossible: keep a stand-in ready for every slide of the service, not only the live and next one.
  Consequence: much more memory on the screen computers (one full-screen image per slide) and more work; this
  cannot be done inside B1 without moving the date.
  (Sources: 5-critic.md section 5, 1-race.md item 20.)

### Q132. The warning line at Go live says something that does not happen

Today's line: 'N slides of "T" have no picture yet. Until a picture is ready, the screens draw the slide themselves,
so it may appear a moment late.' In truth no picture is made while a service is live (the making stops at Go live
and resumes two minutes after End service), and in the demo no picture is ever made (QD2). A volunteer may wait for
something that will not come.
- (a) RECOMMENDED. One wording for everyone: 'N slides of "T" have no picture yet. In this service the screens draw
  them themselves, so they may appear a moment late.' Why: true in a real service and in the demo, no extra code,
  no extra bytes. Consequence: the line no longer hints that it will clear by itself (it does not).
- (b) Keep today's words; note the gap in the docs. Consequence: the misleading promise stays, most visibly in
  the demo, where the "critical" line can never clear.
- (c) (a) plus a separate demo sentence ("This demo does not make pictures."). Consequence: clearest for visitors,
  but the demo flag must reach the wording code and the operator bundle is 0.6 points under its size limit.
  Engineering note (not for the owner): the words ' no picture yet. ' must stay as they are (PICTURE_MARK,
  packages/domain/src/goLive.ts:545) or the banner stops classifying the line. Also fix the heading count
  (10-operator.md finding 6: "One slide went live with a warning" above "12 slides ...") with the count-free title;
  that is a defect fix, no question. (Sources: 10-operator.md finding 1, 17-shell-demo.md:45-52, 4-hub-integrate.md A6.)

### Q133. The checklist sentence about pictures

You decided (Q78.a) on one checklist sentence: "Press Make the pictures now before Go live". That button is not in
this release (the picture card and the strip line moved to the next release, Q99.a). In B1 pictures are made by
themselves, only while ordo is open on a desktop computer and no service is live. Nothing tells a volunteer that
before Go live; the existing checklist even says "press Go live" first, and that press stops the making.
- (a) RECOMMENDED. A sentence that is true for B1 (your words wanted; proposal): "After importing or editing slides,
  leave ordo open on this computer for a few minutes before the service. Pictures of heavy slides are made only
  while no service is live." Your Q78.a sentence comes back with the button in the next release. Why: the only
  thing a volunteer can do in B1 is leave the page open, and one sentence costs almost no bytes.
  Consequence: still no way to see whether pictures are ready before Go live (known gap, stated in the PR).
- (b) No sentence in B1; the PR lists it as a known gap. Consequence: at most venues the first weeks every heavy
  deck goes live with the warning line and nobody knows what to do differently.
- (c) Build the "Make the pictures now" button now and use your sentence. Consequence: new screen work and tests,
  the operator bundle most likely goes over its size limit (about 3 KB left), and the date moves.
  (Sources: recovered-history.md:691, 10-operator.md findings 2 and :60-66, 4-hub-integrate.md:149.)

### Q134. A test run that died for a reason unrelated to the release

The gate is about 150 blocking runs with zero failures allowed. On this machine about 1 run in 100 dies for an
outside reason (the browser crashes, the graphics layer does not start, the hub does not start). With that rate
the chance that all 150 pass is about 1 in 5, so a correct release would fail the gate four times out of five, and
each attempt takes many hours.
- (a) RECOMMENDED. A short written list of "void" reasons (browser crash, graphics not started, hub not started),
  checked by code, decided before the gate starts. A void run is replaced by a new one, at most 2 per 30, and each
  is listed in the PR. Everything else stays a failure. Why: without a rule fixed beforehand this turns into
  re-running until green. Consequence: a fault of ours that looks exactly like a crash could be voided up to
  twice per 30 runs; the cap and the list in the PR keep it visible.
- (b) No voids: any red run stops the gate. Consequence: several gate attempts are likely (each 6-11 hours).
- (c) Voids without a cap, each listed. Consequence: fastest, but a real crash bug could hide behind it.
  (Source: 3-tests-gate.md:36.)

### Q135. ASK ONLY IF MEASURED: one step that cannot be cut and runs past the watchdog

Q128 caps work slices at 50 ms so the worker keeps showing signs of life. Some single steps cannot be cut (decoding
one very large photo). Ask only if AB2 measures such a step above 120 ms (worker looks dead) or above 400 ms (job
looks hung) on the 2-CPU hub: the watchdog would then restart a healthy worker, possibly in a loop.
- (a) RECOMMENDED. Shrink large photos while decoding (to the 1920 picture size) so no step is that long.
  Consequence: no visible change at 1920; one more thing to test.
- (b) Raise the two limits to the measured worst case plus a margin. Consequence: a truly stalled worker is
  noticed later than the 120/400 ms you approved in Q123.
- (c) Keep the limits; after one restart the same job is not killed again and the stand-in stays until it is done.
  Consequence: an honest slow photo costs one needless restart (about half a second of stand-in).
  If the measured maximum is under 120 ms: no question, state the number in the PR. (Sources: 5-critic.md sections 3
  and 4, 8-phase0.md:92 and :117, 2-render-asset.md:65.)

## B. The orchestrator can decide alone (with the decision)

| #   | Item                                                                        | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Why no owner needed                                                                                                                                                          |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Q118 "strips later" against Q128 "slices capped at 50 ms"                   | Q128 is the later answer and wins for the asset worker's prepare and slide-draw work (that is what AB2 builds). Q118's deferral keeps covering only the render worker's draw/upload of a finished picture. Send this one sentence to AB2 and C1-int; C1-int's STOP applies only to the render-side residue. AB2 reports the largest remaining gap; that number feeds the watchdog test (and Q135 if it is too big). Re-measure the arm I rate after slicing; e2e/causalcheck.ts must reason per slice. | Reconciles two answers without changing what either promised; no visible behaviour changes. Tell the owner in the PR.                                                        |
| O2  | Q125 "next cue's fallback stays armed and warm as on main"                  | Exactly one bitmap armed per layer: the picture when it is ready, otherwise main's live-drawn slide (as on main). Never both in render; a picture arriving before the GO replaces the armed live-drawn one. Warm = photos/units kept prepared in the asset worker. Test: paced Next -> exactly one flip record per GO, no promotion flip.                                                                                                                                                              | It is the reading that fits the owner's words, the layer stack and plan 1.2; the other reading (second bitmap) causes a second visible flip and a full photo decode per arm. |
| O3  | W33 judged on any-size row (goLive.ts:626-634, :666)                        | Count a slide as pictured only if a row of size <= PICTURE_MAX_WIDTH (1920) exists. Test: 3840 row only -> one W33 line.                                                                                                                                                                                                                                                                                                                                                                               | Plain defect: the screen reads only the 1920 copy, so the operator gets no warning today. Q110.c already says 1920.                                                          |
| O4  | What 120 ms and 400 ms mean (Q123 against Q128)                             | 120 ms = nothing at all from the worker -> stalled, restart. 400 ms = signs of life but the job a LIVE cue waits for had no slice end and no decode settle -> stalled. After a restart the re-issued job is not killed again by the 120 rule (bounded). Fix the "about 450 ms" text: a dead worker now flips the stand-in at about 120 ms plus a frame, which is earlier than promised.                                                                                                                | Matches Q123's words ("missed heartbeat", "hard job limit") and Q128's "no progress"; the outcome is faster than what the owner approved.                                    |
| O5  | recovered-history.md / recovered-knowledge.md in the PR (11-security.md P1) | Do not land them on main: move the decisions into the ADR/decision table, drop both files (and the guidance/ copies under docs/design/29-b1/) in the trim commit. At least remove the private artifact link (recovered-history.md:580), session ids and tool-call JSON.                                                                                                                                                                                                                                | The cautious direction of a standing privacy rule; nothing is lost that the PR needs. Note they stay in the branch history: say so in the PR.                                |
| O6  | Q105.d not built (10-operator.md finding 4)                                 | Build the one-liner in lib/health.ts (`rasterP95Ms > 10` -> level `note`), tests at 1080/1440/2160. Keep the "orchestrator's reading" label in the decision table.                                                                                                                                                                                                                                                                                                                                     | Already an owner answer in the plan (:321); this is only building it.                                                                                                        |
| O7  | e2e specs that change meaning with pictures on (15-e2e-infra.md)            | No blanket `ORDO_PRERENDER=off` or `bake=off`. Per file, in writing: subject is the old drawing -> pin off with a comment naming Q120; subject is what screens show -> keep on and update the expectation.                                                                                                                                                                                                                                                                                             | The rule (no loosening) is already set; a permanent blanket pin would be the thing needing the owner, so do not do it.                                                       |
| O8  | Arm I allowance has little power (3-tests-gate.md:35)                       | Add the size limit on the accepted wait from the Q118 data and print the interval for k/30.                                                                                                                                                                                                                                                                                                                                                                                                            | Tightening only. (It is also part of Q130 option a.)                                                                                                                         |
| O9  | Gate longer than 12 hours (5-critic.md section 1)                           | Time one run per arm first; if the total is over 12 h, report the figure to the owner before spending it, and continue unless told otherwise.                                                                                                                                                                                                                                                                                                                                                          | A report, not a decision.                                                                                                                                                    |

## C. Tell the owner in the PR text, do not ask

1. Q125 in numbers: at a pace of one Next every 1.5 s with 12 MP photos, about 5 % of plain Next presses show the
   stand-in first (8-phase0.md:115); replace with the figure measured at the final head.
2. Q106's visible side: on a 4K screen a pictured slide whose late parts or an edit are then drawn live goes from
   soft to sharp in one fade (13-compositor.md:90).
3. Q105.a's visible side: the hold image on a 4K or dpr-2 screen is now 960x540 instead of 1920x1080
   (4-hub-integrate.md:130).
4. No status before Go live: nothing in the operator shows whether pictures are ready, baking or failed; a failed
   bake is never retried by itself (10-operator.md findings 2, 7, 8). Known gap, next release's first item (Q99.a).

## D. Checked and NOT owner questions

- Stand-in rank above R0, flip record carrying what was flipped, stand-in counts per arm (5-critic.md section 5):
  engineering, needed so the tests stay honest.
- Render stall counted as a late GO or attributed (6-timing.md:105): print the attribution; if a residue rate
  appears, it joins Q130's rule only with the owner's word, so report it first.
- Dispatch of nightly.yml on the branch: already answered under Q122 (plan :310); only section 5's text needs the
  same words.

## Folder re-check

Re-checked at 2026-12-04 00:54Z: files 21-28 and 30-80 are now present. Read only by grep for owner items (time
limit), not in full. They add three questions for B1 and several for later; nothing in them changes Q130-Q135.
21 and 42 (contract freeze) already apply decision O4 (SILENT 120 / HUNG 400); 21's D3 and D6 are "tell the owner".

### Q136. How the pull request is merged (from 28-pr-merge.md:82-88)

The branch history holds working notes that the final files no longer have (among them a line naming an AI model,
plan :312, and session notes).
- (a) RECOMMENDED if your "name no AI model" rule covers the history of main: squash into one commit. Consequence:
  those notes never enter main's history; main gets one very large commit, and "version bump as the last commit"
  (Q122) is no longer visible on main.
- (b) Merge commit, as the four earlier waves; the PR says the history holds working notes. Consequence: the notes
  stay in main's history for good. This is the default if you do not answer.
- (c) Rewrite the branch history first (force push), then merge commit. Consequence: clean history and separate
  commits, but review links to old commits break; never done without your word.

### Q137. Time for the final gate (from 27-gate-driver.md:300-306)

One clean pass of the gate is about 15 machine-hours, and one stop with a fix is likely, so about 25-30 hours in
all; the plan's 12-hour figure cannot be met.
- (a) RECOMMENDED. Keep 12 hours for the blocking runs and run the printed-only runs (report-only arms, arm E)
  after it as evidence on the same code; arm H runs shortened from 10 to 6 windows only if the off-against-off
  check still passes 30 of 30. Consequence: no blocking count changes; the evidence runs finish a few hours later.
- (b) Raise the limit to 18 hours per attempt and keep everything as planned. Consequence: simplest, slowest.
- (c) Cut run counts (30 to 20). NOT advised: at 20 clean runs a fault as frequent as 1 in 7 can still pass.

### Q138. Is the "no picture yet" line critical or a warning? (from 40-operator-ux.md Q-UX3; ask with Q132)

- (a) RECOMMENDED: keep it critical in B1 (your earlier decision), revisit with the picture card next release.
  Consequence: at venues' first weeks a red-level line appears on most heavy decks though nothing is broken.
- (b) Make it a warning now; a slide whose file is missing stays critical. Consequence: calmer banner, but a
  wording and test change late in B1.

Extends Q131 (ask together): a photo-only slide has no text for a stand-in (40 Q-UX1b). Under Q131 (a) the
previous slide stays until the photo is ready; say so in the question. 40 Q-UX1 (stand-in text first, against
holding the previous slide up to 0.45 s) reopens Q125 and needs a screen recording first: not for B1.

For later, not B1 (do not ask now): 31-byte-budget.md section 7 (fallbacks on a 4K window drawn at 1920; arm N
blocking at 3840, reversing Q114), 33-bake-3840.md:83 (hub lists 1920 rows only: with O3 above this needs no
question in B1), 34 (narrowing Q108), 32 (venue GPU run needs the owner's 30 minutes), 40 Q-UX4/Q-UX5.
Correction for 36-backlog.md item 22 and 40:102: the Q78.a words are not lost (recovered-history.md:691).
