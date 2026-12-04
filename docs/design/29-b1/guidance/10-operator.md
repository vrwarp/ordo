# 10 - Operator side once pictures are on (advisor, read-only)

Read from origin/claude/gallant-cray-w126y8 (no build, no test run; sizes are quoted from phase0.md/C2.md, not re-measured).
Paths are repo-relative. "Verified" = read in the code; "inferred" = follows from it but not run.

## What the operator actually sees today (the whole surface)

- **The bake status store has no reader.** `useBake`, `pictureOf`, `progressOf`, `bakeActions`, `missingPictures`
  are imported by nothing outside `services/bake*.ts` and `state/bake.ts` (grep over apps/operator/src and e2e: only
  App.tsx:228 loads `bakeBoot`, controller.ts:21 calls `holdBakesForGoLive`). There is no picture card, no strip slot,
  no "Picture ready", no Make now / Make again button, no progress. The only reader is `window.__ordo.bake` in test
  mode (bakeBoot.ts:77-111). The header comment in bake.ts:87 ("what the editor and the Go-live check read") and
  capabilities.ts:265 ("shows Picture ready") describe UI that is not on this branch.
- **The only operator-visible signal about pictures is the W33/W40 line in the live banner**, after Go live
  (views/live/DegradedBanner.tsx, mounted only in LiveView.tsx:35), plus the generic "screen checks" tag in the top bar.
- lib/checklist.ts has no sentence about pictures (D.md:90 leaves it open: owner words "Q78.a" lost).
- Q105.d is NOT built (C2.md:94): nothing in the operator knows a screen's size.

So the four states map to:
| State                                                | What the operator sees                                             | What they can do |
| ---------------------------------------------------- | ------------------------------------------------------------------ | ---------------- |
| missing (never baked)                                | nothing before Go live; after it, W33 in the live banner           | nothing (see 1)  |
| baking                                               | nothing                                                            | nothing          |
| failed / unsupported computer / hub hold / disk full | nothing                                                            | nothing          |
| stale (edit, font upload, replaced picture file)     | nothing before; W33 or a stand-by silently after                   | nothing          |
| screen above 1080                                    | raster/upload alarm as a top-bar "screen check" (wrong per Q105.d) | open Diagnostics |

## Ranked findings

### 1. W33 promises something that cannot happen during the service, and there is nothing to act on (HIGH, wording + flow)

- packages/domain/src/goLive.ts:541-544: "... no picture yet. Until a picture is ready, the screens draw the slide
  themselves, so it may appear a moment late."
- services/bake.ts:360-376: the bake holds for the whole service (`mode==='live' || held || authority==='fallback'`),
  the worker is terminated at the press (bake.ts:1433-1438), `makeNow`/`makeAgain` refuse with `service`
  (bake.ts:1370, 1392). The hub accepts a live key's PUT during a service (D.md ON5), but no operator code ever sends
  one: `missingPictures` (bakePlan.ts:505, "for the Go-live check") has no caller, so `state.prerendered` is never
  filled by this build.
- Scenario: volunteer goes live, reads "until a picture is ready", waits. No picture comes until End service + 120 s
  (BAKE_RESUME_MS) and only if a desktop page stays open. Wrong outcome: a "critical" line that is not actionable and
  implies self-healing. On the demo VM hub (QD2: no bake, canBake refuses at capabilities.ts:272) it is permanently
  false for every heavy deck a visitor tries.
- Also: `resolved.degraded` is computed at goLive; even if a picture did arrive (`prerender.add`), the line would stay
  until dismissed (DegradedBanner reads only `state.resolved`).
- Cheapest fix (domain string only, ~0 net bytes): say what is true, e.g. "N slides of "T" have no picture, so the
  screens draw them themselves and they may appear a moment late in this service." Keep PICTURE_MARK
  (' no picture yet. ') in step or `degradedKind` (goLive.ts:545) stops classifying it and the D4 tests go red.
  The demo needs no separate wording then.

### 2. Nobody learns pictures are not ready BEFORE Go live (HIGH, the real UX gap; costs bytes)

- Bakes run only when: a regular-layout desktop page is open and signed in (App.tsx:224-237), 15 s after start
  (BAKE_START_DELAY_MS), one slide at a time with a 1 s gap, up to 60 s each, never in a service.
- Scenario A (Sunday import): deck imported 5 minutes before the service, operator presses Go live as the runbook says
  (checklist.ts:28 "press Go live. Wait until Cache shows 100 %"). The press kills the running bake; W33; every heavy
  slide of the new deck falls back, which Phase 0 measured at p95 0.7-1.3 s cold on 2 CPUs (plan line 220). The top bar
  shows Cache 100 % green, which reads as "ready".
- Scenario B (browser closed after the service): resume is 120 s after End service; the volunteer closes Chrome at
  once. Nothing bakes until someone opens ordo on a desktop next week, 15 s + N slides before the service.
- Scenario C (silent failure): a slide whose bake failed (state `failed`, code/fix in state/bake.ts:45-76) is never
  retried by itself (Q30.d) and nothing shows it; it is W33 every week.
- With ~3 KB raw headroom a picture card cannot be added to the first load (Q99.a defers it). Smallest honest
  options, in order of bytes: (a) one runbook sentence in checklist.ts ("leave ordo open on this computer for a few
  minutes after importing or editing; pictures of heavy slides are made while no service is live") - needs the owner's
  words (Q78.a lost): ask, do not guess; (b) put any status UI in a lazy chunk (Diagnostics panel or the editor), reading
  `useBake` - but note state/bake.ts is then pulled wherever it is imported; keep it out of TopBar/Shell.
  Report this as a known gap in the PR text rather than leave the comments claiming a UI exists.

### 3. The venue PC may silently never bake: canBake `unsupported` has no surface (HIGH if it hits, verify once)

- capabilities.ts:279-290: unsupported when not a secure context, coarse primary pointer, deviceMemory < 4 GB, compact
  layout, phone, no desktop-Chromium marker, `?bake=off` or localStorage `ordo.bake=off`.
- Scenarios: (i) the runbook URL is `location.origin` of whoever printed it (ChecklistView.tsx:7); a venue PC opening
  `http://<LAN address>` is not a secure context -> never bakes; (ii) a touchscreen venue PC reports a coarse pointer;
  (iii) a 2-4 GB mini PC; (iv) a support `ordo.bake=off` left in localStorage forever (bakeWorld.ts:19-21, 34).
  Outcome in each: zero pictures, W33 on every heavy deck, every week, and no place says why. `gate` is in the store
  (`setGate`) with no reader.
- Advice: one line in Diagnostics (lazy chunk, cheap): "This computer makes pictures: yes / no (reason)" from
  `realGate()` (bakeGate.ts is small and already in the boot chunk). Also check what origin the Electron shell and the
  venue runbook use; if it is plain http on a LAN name, pictures are made by nobody at a typical venue and the flip
  changes less than expected. This is worth one manual check before PR-4.

### 4. Q105.d is unbuilt and today's behaviour contradicts it (MEDIUM, small fix, needs a discriminator)

- lib/health.ts:63-78 gives `raster` and `upload` level `warn`; TopBar.tsx:148-154 puts every `warn` in the amber
  "N screen checks" tag; health.ts:13 turns the output dot amber. No size test anywhere.
- Scenario: an output opened with `?res=3840x2160` (budget 30 ms raster, packages/renderer/src/health.ts:184) runs
  over its budget: the alarm shows on the live top bar. Q105.d says Diagnostics only.
- The health report has no size (`HealthReport`, renderer health.ts:78-117; `size` is only in HealthInputs:72), and no
  operator code puts `?res` on an output URL (C2.md:88), so only a hand-typed URL or the shell reaches this.
- Smallest fix without a protocol change: `h.budgets.rasterP95Ms > 10` is true exactly above 1080 (`perfBudgets`
  interpolates from 10 at <= 1080p); in `outputIssues` make the two alarms `level: 'note'` then. `note` rows already
  render in PerformanceTable (DiagnosticsPanel.tsx:184-192) and are filtered out of TopBar and the dot. About 60-100 B
  in the first load. Pin it with a test at 1920x1080 (stays `warn`) and 3840x2160 (`note`), and one at 2560x1440.
  Fragile coupling to the constant 10: export a predicate from the renderer's health.ts only if it tree-shakes
  (type-only imports there today); otherwise a comment plus the test.
- Trap: a wording gap remains. "This computer is slow to prepare slides" (health.ts:67) for a 4K screen should say the
  screen runs above 1080; putting that in `detail` (already shown in Diagnostics) costs a sentence (~120 B).
- Also the output's own log line `performance alarm at WxH` (perf-health.ts:142) is unaffected; fine.

### 5. Bundle: the 3,079 B is RAW bytes of the operator's initial JS, and this branch has already spent some (MEDIUM, gate risk)

- tools/bundle-report.mjs check: limit = floor(558,385 x 1.08) = 603,055 raw; main measured 599,976 (phase0.md:18).
  A user-facing sentence is 100-250 B raw; a small React component 0.5-1.5 KB.
- Already added on this branch after that measurement: `bannerGroup`/BANNER_GROUPS (lib/degraded.ts) and +25 lines in
  packages/domain/src/goLive.ts (d3a0fbe). C2.md:72 says "+7.4 %, unchanged" but that predates or excludes D's commit:
  re-measure on the integrated head before anything else is added.
- What lands in the operator's FIRST load from other tracks (inferred from imports, verify with the report's names):
  - packages/protocol/src/index.ts health zod schema (lateFlips at :17, rasterAlarmMs at :50): every new health field
    (flip-ring `dropped`, picture counters, late-flip figures, a size) is a zod member in operator, output and stage.
  - packages/domain (goLive.ts strings, live.ts `PrerenderPicture`, `prerender.add`, DegradedKind): operator imports
    domain statically; new reason strings and schema members are not tree-shaken.
  - lib/capabilities.ts (`canBake`, in main.tsx/App.tsx first load), lib/health.ts, lib/degraded.ts,
    services/bakeHold.ts (controller.ts:21), TopBar.
  - Not in the first load: bake.ts, bakePlan.ts, state/bake.ts, bakeBoot.ts (lazy, App.tsx:228), DiagnosticsPanel
    (check it is still its own chunk), the workers.
- Rules for the remaining work: put Q105.d's test in health.ts as a one-liner; put any new words in domain reasons
  only by REPLACING text (finding 1), put any new UI in DiagnosticsPanel or another lazy chunk; do not import
  state/bake.ts or bakeGate.ts from Shell/TopBar/LiveView. Do not re-record the baseline to get through (Q99.a: "lands
  as is"); if the integrated head is over, the cheapest give-backs are words in first-load strings.
- The flip itself (`PRERENDER_ON = true`, packages/domain/src/prerender.ts:43) costs 0 B.

### 6. Banner arithmetic and grouping read wrong for W33/W40 (LOW-MEDIUM, wording)

- lib/degraded.ts:23 maps `picture` and `slideFile` to group `other`; DegradedBanner.tsx:26 titles the group
  "`${slides(n)} went live with a warning:`" where n = number of ROWS, and W33 is one row per presentation.
- Scenario: one deck with 12 pictureless slides -> "One slide went live with a warning: <first cue label> - 12 slides
  of "<title>" have no picture yet...". The count contradicts itself and the row label is the presentation's first
  cue, which is not one of the affected slides in general.
- Scenario: W33 + W40 + a file-cap line all pile under one "warning" heading with different severities.
- Fix within budget: for group `other` use a count-free title ("Went live with a warning:"), which is shorter than
  the current template (saves bytes). Test: summarizeDegraded with one W33 row of n>1.

### 7. Dismissal and the 20-row cap (LOW)

- lib/degraded.ts:52-55: key = `${manifestId}:${degraded.length}`. Dismissed once = gone for the service, and a later
  resolve with the same count (one line swapped for another) stays dismissed. With W33 on at most venues' first weeks,
  volunteers will learn to dismiss the banner by reflex, hiding the `empty` group (quarantined slides) with it.
  W33 is "critical, never blocks" by decision; consider ordering so `empty` stays first (it is) and W33 last (it is,
  via `other`) - no change needed, but do not move `other` up.
- `summarizeDegraded` caps at 20 cue rows sorted by cueIndex (degraded.ts:38-42): a service of many pictureless decks
  can push later `empty` rows out of the banner. Before the flip this cap was rarely reached. Cheap guard: sort
  `empty` first before the slice, or cap per group.

### 8. Staleness the operator cannot see (LOW-MEDIUM, mostly hub-side, listed for the operator consequence)

- Edit a heavy slide, upload a font, or replace a picture file shortly before the service: the key changes; the old
  picture is a stand-by (ON4, W39) or nothing (ON4b -> W33). bake.ts:1111-1118 relists once per key (`staleOnce`) and
  then waits for the next library change or the 5 min idle sweep (BAKE_IDLE_SWEEP_MS).
- Scenario: last-minute typo fix on a heavy slide, Go live 20 s later -> settle 3 s + keys + bake may not finish; the
  screens show the stand-by (old text? - confirm with the hub/output advisor whether a stand-by of an EDITED slide can
  be listed; D.md says stand-bys are for the same revision with another key, i.e. font/media changes, which is safe).
  The operator gets no "this slide's picture is being remade" signal either way.
- `pausedUntil = now + Math.max(BAKE_PAUSED_MAX_MS, retry)` (bake.ts:1041): at least 10 minutes after any
  `paused_during_service` 503 unless End service is seen (reset at bake.ts:1261) or Make now is pressed (no button
  exists). A second computer that missed the End service state update bakes nothing for 10 minutes. The name says
  MAX but the code takes the larger; check it is meant as a floor.

### 9. Smaller traps

- `holdForGoLive` holds 60 s after any Go-live press even when the go-live is abandoned (BAKE_GO_LIVE_HOLD_MAX_MS);
  fine, but with no UI a tester will think the bake hung: e2e/bake.spec.ts timings should account for it.
- Two operator computers both bake (BAKE_ROLES includes `edit`): harmless by "never a replace", but both burn CPU;
  an editor's laptop on battery gets no notice. No fix proposed.
- `bakeActions.refresh` loads the service chunk when the hub's switch is off (bakeBoot.ts:173) to give "the editor its
  words": no editor reads them, so nothing calls it; dead path until the card exists.
- Comments that describe absent UI (bake.ts:87, capabilities.ts:264-265, state/bake.ts header, App.tsx:219-223) should
  be corrected in the PR or reviewers will assume the card shipped.

## Suggested order if time is short

1. Re-measure the operator's initial size on the integrated head (blocks everything else).
2. Finding 1 wording (domain, net ~0 B) + finding 6 title (saves bytes) + their tests.
3. Finding 4 (Q105.d one-liner in lib/health.ts + tests).
4. Finding 3 manual check (secure context / pointer on the venue PC and the shell) and a Diagnostics line in the lazy chunk.
5. State findings 2, 7, 8 in the PR as known gaps with the owner question for the runbook sentence (Q78.a).

## Not verified

- No build or bundle report was run; all byte figures are from notes or estimates.
- Whether DiagnosticsPanel is a lazy chunk, and whether protocol/domain additions really land in the operator's
  initial chunk, is inferred from imports, not from a build.
- Whether the venue PC's page is a secure context was not checked (hub TLS / shell origin not read).
- bake.ts was read in parts (holds, API faults, stale, makeNow/makeAgain), not all 1,527 lines.
