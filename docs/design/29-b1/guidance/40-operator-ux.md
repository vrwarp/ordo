# 40 - What the room experiences with B1 (operator + audience). Advisor, read-only.

Read from origin/claude/gallant-cray-w126y8 (no build, no run). Builds on 10-operator.md (not repeated: bake store has
no reader, W33 "until a picture is ready" is false in a service, Q105.d unbuilt + `budgets.rasterP95Ms > 10` fix,
banner count wording, bundle headroom ~3 KB). "Verified" = read in code; "inferred" = follows, not run.

## Verdict on the question: stand-in first, or hold the previous slide?

Stand-in first (Q125/Q129 as answered) is the right default, but ONLY under four conditions; without them it is worse
than a hold. Reasoning, in the room:
- A 0.6-1.3 s hold is the classic double-press trap: the volunteer presses, nothing changes for a second, presses
  again, and the service is now one slide ahead. A change at +150 ms (any change) stops the second press. That alone
  justifies the stand-in.
- For text-led slides (sermon points, scripture, lyrics-as-PowerPoint) the words ARE the content; words at 150 ms and
  the photo a second later reads as "the picture loaded", which audiences know from every web page.
- It reads as a glitch (worse than a hold) when: the text moves or restyles between the two frames; the frame goes
  through black; the text is illegible; or the second change replays a transition.

### Conditions (ranked; each is a concrete risk in the code as it stands)

1. **Illegible or empty stand-in (HIGH, verified in domain).** `minimalSlide` (packages/domain/src/size.ts:401-419) keeps
   a background only when it has a `fill` or gradient (`plainBackground`, :426-428 returns undefined otherwise). A slide
   whose background is a photo (the usual "photo-heavy" slide) gets NO backdrop in its stand-in. Scenarios:
   - dark text over a light photo -> dark text on black (or on the look's backdrop): unreadable for a second;
   - a photo-only slide (no text) -> the +150 flip shows an empty/black frame, then the photo: a black flash between
     two slides. This is strictly worse than holding the previous slide.
     Proposals: (a) rule in the link: if the stand-in bitmap has nothing visible besides backdrop (no text object with
     non-empty text), do NOT flip it at +150; hold the previous frame until fallback/picture (the watchdog path still
     flips at ~450 ms so a dead worker cannot freeze the screen; there the hold image is acceptable). One boolean sent
     with the arm (`empty: true`), decided in the asset worker when it draws the stand-in. (b) Backdrop for a
     picture-background slide: draw the stand-in over the look's/master's background colour, and if text luminance vs
     that colour is under a contrast threshold, pick black or white backdrop by text colour. If (b) is too much for B1,
     do (a) and list (b) as a known limit. Add one unit test each: photo-only slide -> `empty`; dark-text-on-photo slide.
2. **The second change must be a short cross-fade in place, never a cut, never the cue transition again (HIGH, unbuilt:
   link-core.ts has no give-up path yet; inferred from b1-contracts.md:121 "a stand-in is content under its own key ...
   `expectFlip`/`flipCue` treat it like any key").** If the stand-in is "just another key", stand-in -> full is a second
   flip that will run `look.transition` (link-core.ts:1915) again: a 500 ms crossfade into text, then another 500 ms
   crossfade into the slide, or with a cut look a hard pop. Proposal: stand-in -> full uses the existing late-refresh
   fade (`refreshFadeMs`, REFRESH_FADE_MS 300, late.ts:16, messages.ts:102-104), exactly like "late parts fade in"
   (design/29 §1.6 point 2). The GO's own transition applies once, to previous -> stand-in. e2e: on a cold jump assert
   exactly one 'flip' of kind transition and one refresh for that cue in the link trace.
3. **Text must not jump (MEDIUM-HIGH, verified).** `plainText` (size.ts:551-555) drops `runs` and `paras`: mixed sizes,
   bold titles, per-paragraph alignment, bullets and indents collapse to the box style. The stand-in then wraps at
   different places than the full slide, so at the cross-fade every line moves. On a text-heavy sermon slide this is
   the most visible artefact. This is inherent in the stand-in form; do not fix the form in B1. Mitigate: (a) the 300 ms
   fade of condition 2 (a fade hides reflow far better than a cut); (b) measure it: a tools/ or e2e check over the
   public golden decks only that screenshots stand-in vs full and reports text-pixel overlap, printed FYI in the PR,
   so the owner sees real numbers before deciding Q-UX1 below. Never use private decks for the report.
4. **No one-frame flicker (MEDIUM).** Fallback ready at +160 ms means the stand-in is on screen for one frame. With
   condition 2 this is a 300 ms fade starting at once (fine). Without it, it is a visible flash on every warm-ish jump.
   Either way add the rule: a fallback/picture that is ready when the give-up is CHECKED wins (the plan says the
   give-up is "checked on every link message and render tick"; check readiness first, then give up). Test: result
   arriving in the same tick as the timer -> no stand-in flip.

Also for the audience, lower:
5. **Stage display** reads the stand-in's text (design/29:643) so the speaker sees the words at once; nothing to do,
say it in the notes (a speaker glancing down sees text while the wall still fades).
6. **Stream/recording**: a text-then-picture change is recorded. One line in the release notes for the stream operator.
7. **Rapid GOs** (plan: "can still leave a cue drawn only by its fallback"): arrowing fast through a photo deck
shows a run of text-only frames. Acceptable, but it is what a volunteer will describe as "the pictures did not
show"; put that sentence in the notes in those words.

## Operator: what they should be told (ranked)

1. **W33 wording must describe what the room sees and when (HIGH; extends 10 §1).** Today (goLive.ts:541-544): "...no
   picture yet. Until a picture is ready, the screens draw the slide themselves, so it may appear a moment late."
   After Q125/Q129 the truthful, actionable line is (keep `PICTURE_MARK` ' no picture yet. ' intact, goLive.ts:545):
   `N slides of "T" have no picture yet. Going to the next slide is on time; if you jump to one of them, the screens
   show its text first and the rest about a second later. Press once and wait.`
   "Press once and wait" is the one behaviour that matters. Needs the owner's words (ask, Q-UX2). Domain string, not
   operator bundle bytes (verify which bundle carries goLive.ts strings: the operator imports @ordo/domain, so count it).
2. **Severity (MEDIUM).** W33 is "critical, never blocks" (lib/degraded.ts:20). With pictures now ON for every hub and
   the demo (Q120, QD2), a fresh deck produces a "critical" line in most first services, and on the demo always.
   Alarm fatigue hides W40 (which really is a wrong-looking screen). Propose W33 = warning tone, W40 stays critical,
   and W40 listed first. Owner question Q-UX3.
3. **A stand-in on the wall should be visible to the operator after the fact, in Diagnostics, not live (MEDIUM).** The
   link trace already records 'giveup' and 'stall' (picture-contract.ts LinkTraceKind). Surface per output two
   counters in the health report: `textFirst` (give-up flips this service) and `longestTextFirstMs`. Diagnostics row:
   `Hall screen: showed text first 3 times this service (longest 1.2 s).` Level `note` (same channel 10 §4 proposes
   for Q105.d: note rows render in PerformanceTable, DiagnosticsPanel.tsx:184-192, and stay out of the top bar). No
   live banner for it: the operator can do nothing mid-service. A watchdog 'stall'/'respawn' is different: one
   `warn` "screen check" is right (a worker was replaced).
4. **Q105.d wording (MEDIUM; 10 §4 has the mechanism).** Diagnostics text for a screen above 1080:
   `This screen runs above 1920x1080, so slides take longer to prepare. Pictures are shown from the 1920 copy.`
   Not "This computer is slow" (health.ts:67). And the live banner/top bar must say nothing for it.
5. **Program view / previews (LOW, verify).** If the operator's Program view mirrors the real output frame it shows the
   stand-in too, which is honest and stops the second press. If it draws its own copy it will show the full slide
   while the wall shows text; then the operator has no cue at all. Verify which, and state it in the PR.
6. **Bake progress / Drawing card (per 10: not on this branch).** Do not let comments or notes claim them
   (bake.ts:87, capabilities.ts:265). If any status lands in B1 it should answer one question before Go live:
   `Pictures: 12 of 40 ready` / `Pictures: all ready` / `Pictures are not made on this computer` in a lazy chunk
   (Checklist or Diagnostics), never in TopBar. Otherwise list as known gap.

## What to document for users, and where (there is NO docs/user and no help page)

User-facing text lives in exactly these places (verified):
- `apps/operator/src/lib/checklist.ts` `buildChecklist` (the printed runbook; ChecklistView.tsx, DeviceSetupView.tsx;
  README.md:132 "a volunteer runs a full rehearsal alone from the printed checklist"). This is the real user manual.
- README.md "Before the first service" (:122), deploy/README.md, apps/shell/README.md (already has the Q105.a text, :25).
- Release notes = the PR body (19-docs-pr.md).

Proposed additions (owner words needed for checklist lines: Q78.a is lost; ask, do not guess):
1. checklist "Before the service", after the Go live line (:28): `After importing or changing slides, leave ordo open
   on this computer for a few minutes before Go live: pictures of detailed slides are made only while no service is live.`
   Note the trap in 10 §2: "Cache shows 100 %" reads as ready; this sentence is the only counterweight in B1.
2. checklist "During the service" (:40-44) or "What the colours mean": `A detailed slide may show its text first and
   its pictures about a second later when you jump to it. Press once and wait; do not press again.`
3. checklist "If something goes wrong": `A slide showed only text and stayed that way: press the slide again. If it
   happens on every slide, press Relaunch.` (only if true once C1 lands: verify a re-GO restarts the fallback.)
4. README "Before the first service": add a rehearsal gate: jump (double-click) to five photo slides out of order on
   the venue PC and watch the wall; expected text-first under about a second, never black.
5. PR/release notes "What the room will see": the three behaviours in plain words (next = on time; jump to unprepared
   photo slide = text at 0.15 s, full by 0.6-1.3 s on a slow PC; stalled drawing = text at ~0.45 s), the 4K note, the
   rapid-GO residue, and that the demo always shows the W33 line (QD2).
   Bytes: three checklist sentences are ~450 B raw in whatever chunk checklist.ts lands in; check it is not the first
   load (DeviceSetupView imports it; if that is in the initial chunk, the sentences eat 15 % of the 3,079 B headroom:
   measure with the bundle `--check` before adding, and trim sentence 3 first).

## Questions for the owner (ranked, each with a default)

- Q-UX1: On a jump to a detailed slide that is not ready, the wall shows the slide's plain text after 0.15 s and
  the full slide fades in up to about a second later; the text can sit in slightly different places in the two
  frames. Keep this (default), or (b) hold the previous slide until the full slide is ready, capped at about 0.45 s
  and then text? Show the owner a screen recording of both on a golden deck before asking; this cannot be judged in words.
- Q-UX1b: A slide with no text (photo only) has nothing to show early. Default: hold the previous slide (no black
  frame) until the photo is ready.
- Q-UX2: the exact W33 sentence and the two checklist sentences (proposals above).
- Q-UX3: W33 as a warning rather than critical now that pictures are on everywhere (default: warning; W40 critical).
- Q-UX4: "text shown first N times" in Diagnostics after the service (default: yes, note level, no live alarm).
- Q-UX5: should the fade from text to full slide be the 0.3 s late-part fade (default) or the look's own transition?

## Tests worth pinning (cheap)

- unit: stand-in of a photo-only slide is `empty` -> no +150 flip; watchdog path still flips.
- unit: result ready in the give-up tick -> no stand-in.
- e2e (existing cold-jump arm): one transition + one refresh per cold cue; no frame darker than both neighbours
  (mean luma of the frames between GO and full >= min(prev, full) - margin) to catch a black flash.
- domain: W33 string keeps PICTURE_MARK (`degradedKind` still classifies it).
