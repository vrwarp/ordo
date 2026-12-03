# Recovered owner decisions Q98-Q103 and B1 contents

## Summary of the decisions

| Q    | Asked (created_at)   | Header     | Chosen option                                  | Answered             |
| ---- | -------------------- | ---------- | ---------------------------------------------- | -------------------- |
| Q98  | 2026-11-27T07:40:40Z | G6 gate    | (a) "More samples, then land (Recommended)"    | 2026-11-27T08:00:09Z |
| Q99  | 2026-11-27T07:40:40Z | Bundle     | (a) "Lazy-load in B2 (Recommended)"            | 2026-11-27T08:00:09Z |
| Q100 | 2026-11-27T21:12:56Z | Late flips | (a) "Fix the cause, strict rule (Recommended)" | 2026-11-27T22:49:17Z |
| Q101 | 2026-11-27T21:12:56Z | CI time    | (b) "Move arm E to nightly"                    | 2026-11-27T22:49:17Z |
| Q102 | 2026-11-28T00:23:12Z | Arm E rule | (a) "Rank test, stated alpha (Recommended)"    | 2026-11-28T00:32:35Z |
| Q103 | 2026-11-28T08:00:23Z | Q103 arm E | (a) "Per-GO figure, then (a) (Recommended)"    | 2026-11-28T09:08:08Z |

No free-text notes were attached to any of these answers (the tool results quote only the chosen labels).

## Q98 and Q99 (asked together)

#### Context: orchestrator log of the B1 stop that led to Q98/Q99

- created_at: `2026-11-27T07:40:28.797976Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; cat >> plan.md <<'EOF'

## 2026-11-27 07:40Z B1 wf_634a8c1b-939 returned: STOPPED at integrate (stopAndAsk)
- Heads verified in git: live-guard cf2477c, outputs-picture cc0385b, editor-light d8676a2, golive-lines 21a330a, integrate 8195e3c. origin/main still db22746. Nothing pushed.
- All gates met on the final runs; lint/typecheck/unit (7068 pass)/build/pages/bundle --check/phones (54 pass) green.
- Ask 1: G6 failed once on the LibreOffice-hub arm of prerender (H): pictures 2 late flips (8/31/139 ms) vs 0 and 0 off arms; re-run same head passed (0 vs 1,1). Not loosened.
- Ask 2: operator initial bundle +7.4% of an 8% budget (0.6 pt headroom).
- Also: outputs-picture worker saw arm E fail 3 of 6 runs on noise (passed at integrate).
- Review and Land not run. Waiting for owner.
EOF
```

#### AskUserQuestion (full options): first question = Q98, second = Q99

- created_at: `2026-11-27T07:40:40.004307Z` (assistant)
- block: tool_use:AskUserQuestion
```
{
  "questions": [
    {
      "header": "G6 gate",
      "multiSelect": false,
      "options": [
        {
          "description": "Before review, change arms E and H to judge over more windows (e.g. 5 per arm) and compare medians, keeping every limit as it is. Re-run the gates, then review, 0.13.0, PR and merge on green. This keeps CI from becoming a coin toss.",
          "label": "More samples, then land (Recommended)"
        },
        {
          "description": "Treat the one failure as the base's own spread and go straight to review, 0.13.0, PR and merge. CI may be flaky on these two arms.",
          "label": "Count it as noise, land now"
        },
        {
          "description": "Find out why the LibreOffice hub had late flips before anything lands.",
          "label": "Hold B1 and investigate"
        }
      ],
      "question": "B1 stopped before review: the G6 gate (first GO with no picture must be as on time as with pictures off) failed once on the LibreOffice hub: 2 late flips vs 0 and 0. A re-run on the same code passed (0 vs 1 and 1), and the arm-E GO-timing test failed 3 of 6 runs on one worker's machine from noise alone. How should I treat this?"
    },
    {
      "header": "Bundle",
      "multiSelect": false,
      "options": [
        {
          "description": "Land B1 as is, and make loading the picture card and strip slot lazy the first item of B2, before any other operator change.",
          "label": "Lazy-load in B2 (Recommended)"
        },
        {
          "description": "Do the lazy-loading in B1 before landing. That adds about 1 to 2 hours.",
          "label": "Lazy-load in B1"
        }
      ],
      "question": "The operator's first-load bundle is at +7.4% against its 8% budget, so it passes with 0.6 points left. What should happen about that?"
    }
  ]
}
```

#### Answer

- created_at: `2026-11-27T08:00:09.194695Z` (user)
- block: tool_result
```
Your questions have been answered: "B1 stopped before review: the G6 gate (first GO with no picture must be as on time as with pictures off) failed once on the LibreOffice hub: 2 late flips vs 0 and 0. A re-run on the same code passed (0 vs 1 and 1), and the arm-E GO-timing test failed 3 of 6 runs on one worker's machine from noise alone. How should I treat this?"="More samples, then land (Recommended)", "The operator's first-load bundle is at +7.4% against its 8% budget, so it passes with 0.6 points left. What should happen about that?"="Lazy-load in B2 (Recommended)". You can now continue with these answers in mind.
```

#### Assistant text right after

- created_at: `2026-11-27T08:01:02.599251Z` (assistant)
- block: text
```
I'm writing a follow-up workflow that harden the two GO-timing tests (more windows and medians, with the same limits), reviews B1 from four angles, and then lands 0.13.0.
```

#### Recorded as Q98.a / Q99.a in owner-questions.md

- created_at: `2026-11-27T08:02:35.560213Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; cat >> owner-questions.md <<'EOF'

2026-11-27 owner: Q98.a more samples, then land: arms E and H judge over about 5 windows per arm, interleaved, compare medians, every limit kept; re-run gates, then review, 0.13.0, PR, merge on green.
2026-11-27 owner: Q99.a operator initial bundle (+7.4 % of 8 %) lands as is; lazy picture card and strip slot is the FIRST item of B2.
EOF
cat >> plan.md <<'EOF'
- 2026-11-27 owner answered Q98.a (more samples, medians, limits kept) and Q99.a (lazy-load first in B2).
- LAUNCHED b1-continue wf_066fb13c-b77 (task w5ul6a21o, Sonnet workers): harden E/H + mutation proof, two skeptics, four-lens review with 2 verifiers per finding, repair, full CI-shaped e2e gates, land 0.13.0 + pr-body.
EOF
```

#### Assistant explanation to the owner

- created_at: `2026-11-27T08:02:43.446221Z` (assistant)
- block: text
```
I've started the B1 follow-up run with your two answers. Nothing is pushed yet. Before it was paused, every check had passed: lint, types, 7,068 unit tests, the builds, the bundle check, the 54 phone tests and the 2-minute run with a live change every 5 seconds.

**Your answers, recorded as Q98.a and Q99.a:**
- **Q98.a:** the two GO-timing tests will judge over about 5 windows per side, alternating between pictures and no pictures, and compare medians. Every limit stays the same. Each window is still checked on its own against the hard limits, so one very late window still fails the test.
- **Q99.a:** the bundle lands as it is, and lazy-loading the Picture card and the strip's picture slot becomes the first item of B2.

**What the run does, in order:**
1. **Timing tests:** it measures how often the two tests fail on noise today, including at 2 CPUs to look like a CI runner, then makes the change and measures again.
2. **Proof nothing was loosened:** it injects real regressions, such as a GO that waits for a picture, and checks that the new tests catch them at least as often as the old ones did.
3. **Two independent checkers:** one reads the test change line by line; the other injects a regression of its own. If either finds the change loosened anything, the run stops and comes to you.
4. **Review from four angles:** live safety, stale pictures and correctness, data and security and phones, and tests and wording. Two checkers verify each finding: one tries to disprove it, one tries to reproduce it.
5. **Repair:** each real bug is fixed with a test that fails first.
6. **Final checks:** the whole end-to-end suite, sharded the way CI does it, which integration hadn't run yet. Then the phone job and the picture tests three more times.
7. **Land:** 0.13.0 as the last commit, plus the PR text.

When it finishes, I'll check the commits in git, push, open the PR, watch CI and merge on green. If it stops early, I'll bring you the measured numbers.
```

## Q100 and Q101 (asked together)

#### Context: orchestrator log of the stop that led to Q100/Q101

- created_at: `2026-11-27T21:12:50.090509Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; cat >> plan.md <<'EOF'

## 2026-11-27 b1-continue wf_066fb13c-b77 STOPPED at Check (skeptic: loosened)
- harden e8891a9 (not pushed): E = median of 5 picture windows vs HIGHEST of 10 base windows; H G6 = median vs pooled median; new abs cap 2200 ms; E +12-15 min per CI shard.
- Before: E failed 10/12 hub runs, H 1/12. After: E 15/16, H 16/16+8/8. Mutations (100 ms hold, 60 ms decode, 40 ms wait) caught by old and new alike; sub-16 ms delays invisible to both.
- Skeptic 1: max-of-10 is weaker than owner's "medians, same rule"; median hides 2 of 5 bad windows; 2200 ms cap is loose. Skeptic 2: no loss on its mutation.
- REAL signal: pictures on adds +0.4 to +1.1 late flips per 19 GOs on a software canvas (2 CPU LO 1.7 vs 0.98).
- Review: 1 verified IMPORTANT stale bug (hub prerenders.ts goLive lists an old-media picture as current: fill() INSERT OR IGNORE adds a key beside the old at same rev). Minors: editor GET /capabilities unguarded on light sessions (PR #47 rule); stale PRERENDER_ON-false docs (11,13,29:27,10); checklist sentence embedded not exact; ports.ts order; off-valve still refuses live fix on recorded slides; 20 commits carry Sonnet trailer.
- Not run: repair, gates, land. Asking owner.
EOF
```

#### AskUserQuestion (full options): first question = Q100, second = Q101

- created_at: `2026-11-27T21:12:56.918161Z` (assistant)
- block: tool_use:AskUserQuestion
```
{
  "questions": [
    {
      "header": "Late flips",
      "multiSelect": false,
      "options": [
        {
          "description": "Arm E uses median vs median of the pooled no-picture windows, like G6. Workers find why pictures cost flips on a slow canvas (most likely the picture decode competing with drawing; bring forward the decode-ahead step that was deferred) and fix it until the strict rule passes. Then review fixes, gates, land. Costs several more hours.",
          "label": "Fix the cause, strict rule (Recommended)"
        },
        {
          "description": "Keep the worst-of-10 rule, explicitly approved by you, and land B1 with the small excess recorded for a conformance round. A venue PC with a GPU may not show it at all.",
          "label": "Accept it, land now"
        },
        {
          "description": "Replace both rules with a one-sided permutation test at a fixed 1% false-alarm rate over the pooled windows. It is principled, but it is a new kind of rule.",
          "label": "Statistical test"
        }
      ],
      "question": "With more windows, B1 found a small real slowdown: with pictures on, a slow software-drawn 4K screen misses its flip frame about 1 extra time per 19 GOs (2 CPUs: 1.7 vs 0.98 per window). The worker's new arm-E rule (median vs the WORST of 10 no-picture windows) passes it, and a skeptic rightly calls that looser than your 'medians, same rule'. A plain median-vs-median rule would fail on this slowdown, as it should. What do you want?"
    },
    {
      "header": "CI time",
      "multiSelect": false,
      "options": [
        {
          "description": "CI gets slower but the gate is trustworthy.",
          "label": "Yes, keep 5 windows (Recommended)"
        },
        {
          "description": "Run the long timing arm on a schedule instead of on every PR; PRs keep G5, G6 and Hold blank.",
          "label": "Move arm E to nightly"
        }
      ],
      "question": "The longer arm E adds about 12 to 15 minutes to one CI shard (each test is 5 windows instead of 1). Is that acceptable?"
    }
  ]
}
```

#### Answer

- created_at: `2026-11-27T22:49:17.114103Z` (user)
- block: tool_result
```
Your questions have been answered: "With more windows, B1 found a small real slowdown: with pictures on, a slow software-drawn 4K screen misses its flip frame about 1 extra time per 19 GOs (2 CPUs: 1.7 vs 0.98 per window). The worker's new arm-E rule (median vs the WORST of 10 no-picture windows) passes it, and a skeptic rightly calls that looser than your 'medians, same rule'. A plain median-vs-median rule would fail on this slowdown, as it should. What do you want?"="Fix the cause, strict rule (Recommended)", "The longer arm E adds about 12 to 15 minutes to one CI shard (each test is 5 windows instead of 1). Is that acceptable?"="Move arm E to nightly". You can now continue with these answers in mind.
```

#### Recorded as Q100.a / Q101.b in owner-questions.md

- created_at: `2026-11-27T22:49:49.318008Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; cat >> owner-questions.md <<'EOF'
2026-11-27 owner: Q100.a fix the cause of the extra late flips with pictures on; arm E uses the strict rule median vs median of the pooled no-picture windows (like G6).
2026-11-27 owner: Q101.b move arm E (the long GO-timing arm) to a nightly CI run; PRs keep G5, G6, Hold blank.
EOF
echo "- owner: Q100.a fix cause + strict median rule; Q101.b arm E nightly." >> plan.md
grep -n "^const MODEL\|^const UNIT_SCHEMA\|^const HEAD0\|^const STATE" r2b/b1/b1-cont.js; git -C /home/user/ordo rev-parse b1/integrate
```

#### Assistant explanation to the owner

- created_at: `2026-11-27T22:51:48.169571Z` (assistant)
- block: text
```
I've started a third B1 run with your two answers: find and fix the extra late flips under the strict median rule (Q100.a), and move the long GO-timing test (arm E) to a nightly CI run (Q101.b). It is running in the background and nothing is pushed yet.

The last run stopped because one checker said arm E's new rule was looser than you asked. It judged the median of 5 windows with pictures against the worst of 10 windows without them, and that hid a small real cost of pictures.

**Also found by the review:** one real stale-picture bug. After you change a slide's media, the hub can still list the picture made from the old media as current, so the screens would draw it. It will be fixed with a test that fails first. Smaller items:
- the editor asks the hub a question a phone session isn't allowed to ask;
- a few docs still say pictures are off;
- your checklist sentence isn't its own sentence yet;
- the ports table is out of order.

**What the run does, in order:**
1. Fix the review's bugs.
2. **Strict rule and nightly run:** arm E compares medians against all the no-picture windows pooled together. PR CI keeps every other test, including G5, G6 and Hold blank.
3. **False-alarm check first:** run the rule with pictures off in both sides. If it fails more than 20% of the time with two identical sides, it stops and brings you the numbers rather than going on.
4. **Find the cause:** one worker profiles the late flips, another traces the code. My guess is that the picture decode competes with drawing on a slow screen, so the decode-ahead step we deferred may come forward.
5. **Fix it:** up to three tries, changing the product, never the test. "Fixed" means the strict rule passes 8 of 8 runs, half of them at 2 CPUs.
6. **Review and land:** a second review from three angles with each finding checked twice, then the full CI-shaped suite, the 2-minute live-change run, and 0.13.0 as the last commit.

The Sonnet co-author lines on the workers' commits are accurate, so I'm leaving them as they are rather than rewriting history. When the run finishes, I'll verify the commits in git, push, open the PR, watch CI and merge on green. If it stops early, I'll come back to you with the numbers.
```

## Q102

#### AskUserQuestion (full options) = Q102

- created_at: `2026-11-28T00:23:12.492427Z` (assistant)
- block: tool_use:AskUserQuestion
```
{
  "questions": [
    {
      "header": "Arm E rule",
      "multiSelect": false,
      "options": [
        {
          "description": "A one-sided rank test (Mann-Whitney) per figure. The four figures together get at most a 1% false-alarm rate per run. Nightly has time for more windows, about 15 per side. Before use, an A/A run must show false alarms of 5% or less, and a mutation run must show it catches the measured +0.7 late flips. Then fix the cause until it passes.",
          "label": "Rank test, stated alpha (Recommended)"
        },
        {
          "description": "Keep medians but allow a fixed margin you name (e.g. +1 late flip per window, +5 ms p95). It's simpler, but it is a tolerance.",
          "label": "Stated margin"
        },
        {
          "description": "Keep the strict rule as you asked. The nightly run will mostly fail on noise until the cause is fixed, and maybe after it too.",
          "label": "Strict rule, failing nightly"
        }
      ],
      "question": "The false-alarm check came back bad: with pictures OFF on both sides (identical product), the strict 'median of 5 vs median of 10' rule still failed 3 of 4 runs (85% when resampled). That's arithmetic: each figure passes about half the time by chance, and the rule checks four figures. So it can't tell a real slowdown from noise. How should arm E (now nightly) judge?"
    }
  ]
}
```

#### Answer

- created_at: `2026-11-28T00:32:35.504281Z` (user)
- block: tool_result
```
Your questions have been answered: "The false-alarm check came back bad: with pictures OFF on both sides (identical product), the strict 'median of 5 vs median of 10' rule still failed 3 of 4 runs (85% when resampled). That's arithmetic: each figure passes about half the time by chance, and the rule checks four figures. So it can't tell a real slowdown from noise. How should arm E (now nightly) judge?"="Rank test, stated alpha (Recommended)". You can now continue with these answers in mind.
```

#### Recorded as Q102.a in owner-questions.md, and the RANK text written into b1-fix.js (excerpt: the first lines of the command)

- created_at: `2026-11-28T00:33:10.708832Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; echo "2026-11-28 owner: Q102.a arm E judges by a one-sided rank test (Mann-Whitney) per figure, family false-alarm <=1 % per run, about 15 windows per side on nightly; A/A must show <=5 % false alarms and a mutation must catch the measured +0.7 late flips before use; then fix the cause until it passes." >> owner-questions.md
cat >> plan.md <<'EOF'
## 2026-11-28 b1-fix wf_8f010ebd-c68 STOPPED at Rules: strict median rule A/A false alarm 75 % (85 % resampled)
- repair done f128536 (stale key fix 94db8f8 etc.); rules 0fd4ae9 strict + A/A mode, 3d9cd96 nightly.yml + --grep-invert @nightly. Owner: Q102.a rank test.
EOF
cd r2b/b1; python3 - <<'EOF'
p='b1-fix.js'; s=open(p).read()
a=s.index("const rules = await agent(`");
[...]
```

#### Assistant explanation to the owner

- created_at: `2026-11-28T00:33:36.772810Z` (assistant)
- block: text
```
I've restarted the B1 run with the rank test you chose (Q102.a). Nothing is pushed yet. The review repairs from the last run are kept, so the run picks up at the step that sets the timing rule.

**Already done and committed locally:**
- **Stale picture fixed:** after a slide's media or font changes, the hub lists only its newest picture as current. A hub test failed on this before the fix and passes after it.
- **Editor:** it now asks the hub for its capabilities only where the hub allows that, so phone sessions are left alone.
- **Live text fixes:** with `ORDO_PRERENDER=off`, they work again on slides that have a stored picture.
- **Small items:** your checklist sentence is now its own sentence, the docs are corrected, and the ports table is in order.
- **Nightly run:** arm E now runs nightly. Exactly two tests left PR CI (201 down to 199). G5, G6 and Hold blank still run on every PR.

**The strict median rule is dropped.** In the false-alarm check, with pictures off on both sides, it failed 3 of 4 runs (85% when resampled), so it couldn't tell a real slowdown from noise.

**What the run does, in order:**
1. **Rank test:** a one-sided Mann-Whitney test per figure, with a 1% chance of a false alarm per run across all figures, over about 15 windows per side.
2. **Prove it before using it:** the false alarms must stay at 5% or below with pictures off on both sides. It must also catch an injected cost the size of the one we measured (+0.7 late flips) at least 80% of the time. If either fails, it stops and brings you the numbers.
3. **Find and fix the cause:** one worker profiles the late flips, another traces the code. Then up to three tries to fix the product, never the test, until arm E passes 4 of 4 runs, 2 of them at 2 CPUs.
4. **Review:** three angles, each finding checked twice, then repairs.
5. **Final checks and land:** the whole suite as PR CI runs it, the phone job, the nightly run, and the 2-minute run with a live change every 5 seconds. Then 0.13.0 as the last commit, plus the PR text.

When it finishes, I'll check the commits in git, push, open the PR and merge on green.
```

## Q103

#### Context and the options as logged to owner-questions.md before asking

- created_at: `2026-11-28T08:00:17.622226Z` (assistant)
- block: tool_use:Bash
```
P=/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup; cat >> $P/plan.md <<EOF
## $(date -u +%FT%TZ) b1-fix wf_8f010ebd-c68 STOPPED at Rules (rank test): A/A ok (1/8 runs, ~0.6 % resampled), power 1/4 mutation (7-12 % resampled; 80 % needs 80-110 windows/side = 2.5-3.3 h/hub job). Real arm passes 3/3. Heads: b1/integrate 0818b34 (4b9a34f rank test, 0818b34 nightly matrix docs). Asking owner Q103.
EOF
cat >> $P/owner-questions.md <<'EOF'
## Q103 (2026-11-28) arm E rank test has no power at 15 windows a side
a) keep 15/side as gross-regression gate; cost to venue-PC conformance. b) 80-110/side, split nightly across runners. c) pooled per-GO flip-delay figure, same rank test, own A/A + power check (fallback a).
EOF
```

#### AskUserQuestion (full options) = Q103

- created_at: `2026-11-28T08:00:23.458628Z` (assistant)
- block: tool_use:AskUserQuestion
```
{
  "questions": [
    {
      "header": "Q103 arm E",
      "multiSelect": false,
      "options": [
        {
          "description": "(c) Judge every GO's flip delay (about 19 GOs per window, ~285 a side) by the same rank test, with its own A/A and power check. If it still lacks power, fall back to (a). Costs about 4–6 h of calibration runs.",
          "label": "Per-GO figure, then (a) (Recommended)"
        },
        {
          "description": "Keep 15 a side as a gate for big regressions only. Move the +0.4–1.1 late-flip cost to venue-PC conformance (B2+). B1 goes on to review, gates and land now, with no failing test for the Fix step.",
          "label": "(a) Gross-regression gate"
        },
        {
          "description": "Split the nightly across several runners (about 2.5–3.3 h of runner time per hub job). Calibrating this takes about a day of runs before the Fix step.",
          "label": "(b) Pay for 80–110 windows"
        }
      ],
      "question": "B1 stopped at arm E's rank test. False alarms are fine (1 of 8 runs; about 0.6% resampled, limit 5%). But it caught the injected +0.7 late-flip cost in only 1 of 4 runs (7–12% resampled, needs 80%), and the real picture arm passes 3 of 3. Catching it 80% of the time needs 80–110 windows a side (2.5–3.3 h per hub job, over the 90-min nightly limit). How should arm E be judged?"
    }
  ]
}
```

#### Answer

- created_at: `2026-11-28T09:08:08.873093Z` (user)
- block: tool_result
```
Your questions have been answered: "B1 stopped at arm E's rank test. False alarms are fine (1 of 8 runs; about 0.6% resampled, limit 5%). But it caught the injected +0.7 late-flip cost in only 1 of 4 runs (7–12% resampled, needs 80%), and the real picture arm passes 3 of 3. Catching it 80% of the time needs 80–110 windows a side (2.5–3.3 h per hub job, over the 90-min nightly limit). How should arm E be judged?"="Per-GO figure, then (a) (Recommended)". You can now continue with these answers in mind.
```

#### Recorded as Q103.a in owner-questions.md

- created_at: `2026-11-28T09:08:14.247401Z` (assistant)
- block: tool_use:Bash
```
cd /tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup/r2b/b1; echo "- Q103.a: per-GO flip-delay figure by rank test, own A/A + power; fall back to (a) gross gate if no power." >> ../../owner-questions.md; grep -n "RANK\|phase(\|stopAndAsk\|label:" b1-fix.js | head -60; wc -l b1-fix.js
```

#### The Q102.a RANK constant as it stood in b1-fix.js (excerpt of the tool result)

- created_at: `2026-11-28T09:08:17.785958Z` (user)
- block: tool_result
```
[...]
const RANK = `Q102.a (owner, 2026-11-28, after the strict median rule failed its A/A check: with both arms ?picture=off it failed 3 of 4 hub runs, 85 % resampled, logs ${SCR}/strict/aa/): arm E judges each figure (late flips per window; per-window p95 flip time over the heavy slides; for each Audience window) by a ONE-SIDED RANK TEST (Mann-Whitney U, exact or with tie correction; alternative: the picture windows are stochastically LARGER than the no-picture windows), with a Bonferroni split so the family of all figures of one run has at most a 1 % false-alarm rate (alpha = 0.01 / number of figures). About 15 windows per side (interleaved, rotated order), on the nightly run. Before use, an A/A check (both arms ?picture=off) must show a family false-alarm rate of 5 % or less, and a mutation that adds the measured cost (about +0.7 late flips per 19 GOs) must be caught. Then the cause is fixed until the real arm passes.`
[...]
```

#### Assistant explanation to the owner

- created_at: `2026-11-28T09:09:35.430449Z` (assistant)
- block: text
```
I've restarted B1 with your choice: judge arm E by each GO's flip delay, with the per-window test as the fallback. Nothing is pushed yet.

**Where the last run stopped:**
- **False alarms:** within the limit. One of 8 runs with pictures off on both sides failed, about 0.6% when resampled, against a 5% limit.
- **Catching a real cost:** too weak. An added cost the size of the real one was caught in only 1 of 4 runs.
- **The real picture arm:** it passed all 3 runs, so there was no failing test for the Fix step to work from.

Two commits were added there: the rank test (`4b9a34f`) and docs for the nightly run, which is now one job per hub without a retry (`0818b34`).

**What the restarted run does:**
1. **Check the existing logs first.** If the runs already done recorded each GO's flip delay, the worker rechecks the false-alarm rate and the power from them before running anything new.
2. **New runs.** At least 4 runs with pictures off on both sides (the false-alarm check), 3 with the added cost (the power check), and 3 of the real picture arm. Each takes about 27 minutes.
3. **Choose the rule.**
   - The per-GO rule is kept if the false alarms stay at 5% or below and the added cost is caught at least 80% of the time.
   - Otherwise the per-window test stays as a gate for big regressions only. The extra late flips from pictures then become a follow-up for checks on the venue PC.
4. **Fix the cause, only if needed.** The Fix step runs only if the per-GO rule is kept and the real picture arm fails it.
5. **Then the rest.** Review, the final checks, 0.13.0 as the last commit and the PR text. After that I push, open the PR and merge on green.

The runs alone take about 4–5 hours.
```

## Later restatements of Q98-Q103 (for interpretation)

#### Compaction summary (user-role synthetic): decisions and the answer labels

- created_at: `2026-11-28T03:32:51.989693Z` (user)
- block: text
```
[...]
     - **Q98.a:** more samples, then land. Arms E and H judge over about 5 windows per arm, interleaved, with medians; every limit is kept.
     - **Q99.a:** the operator initial bundle (+7.4 % of an 8 % budget) lands as is. Making the picture card and the strip's picture slot lazy is B2's first item.
     - **Q100.a:** fix the cause of the extra late flips with pictures on. Arm E uses the strict rule, median vs median of the pooled no-picture windows.
     - **Q101.b:** move arm E to a nightly CI run. PRs keep G5, G6, Hold blank and the other arms.
     - **Q102.a:** arm E judges each figure by a one-sided rank test (Mann-Whitney), Bonferroni-split so the family false-alarm rate is at most 1 % per run, with about 15 windows per side, on the nightly run.
       - Before use, an A/A check must show at most 5 % false alarms.
       - A mutation adding the measured cost (+0.7 late flips) must be caught.
       - Then fix the cause until the real arm passes.
[...]
     - G6: the first GO with no picture has no more late flips than the ?picture=off arms; median vs pooled median, in PR CI.
[...]
     - owner-questions.md: Q98-Q102 appended.
[...]
     - It holds the constants HEAD1=e8891a9 and STATE, and a new `RANK` constant carrying the Q102.a text.
[...]
     - Land: 0.13.0 last, then pr-body.md with labels through Q102.a.
[...]
   - **wf_634a8c1b-939 stopAndAsk** (the G6 flake and the bundle): asked the owner, who answered Q98.a and Q99.a.
   - **wf_066fb13c-b77, skeptic said "loosened"**: E's median of 5 vs the worst of 10 hid a real cost. The 2200 ms per-window cap is loose. The owner answered Q100.a and Q101.b.
   - **wf_8f010ebd-c68, strict-rule A/A failed** (75 %, 85 % resampled; arithmetic: four figures, each passing about half the time). The owner answered Q102.a.
[...]
     - G6: "More samples, then land (Recommended)". Bundle: "Lazy-load in B2 (Recommended)".
     - Late flips: "Fix the cause, strict rule (Recommended)". CI time: "Move arm E to nightly".
     - Arm E rule: "Rank test, stated alpha (Recommended)".
[...]
   I edited b1-fix.js for Q102.a and resumed it: `Workflow({scriptPath: ".../r2b/b1/b1-fix.js", resumeFromRunId: "wf_8f010ebd-c68"})`, as task wtjac1ers. I logged "- RESUMED wf_8f010ebd-c68 (task wtjac1ers) with the Q102.a rank-test Rules step; repair step cached." in plan.md. I then gave the user a short status: the rank test is being calibrated, then the cause of the late flips gets fixed, then review, gates and land.
[...]
   - If Land succeeded, push, open the PR, watch CI and merge on green. This follows the standing Q2.b rule and the owner's Q102.a: "then fix the cause until it passes".
[...]
```

#### Compaction summary: Q98-Q103 as listed

- created_at: `2026-11-29T06:02:28.865535Z` (user)
- block: text
```
[...]
     - Q98.a: more samples.
     - Q99.a: the bundle lands as is; the lazy picture card and strip slot come first in B2.
     - Q100.a: fix the cause.
[...]
     - Q102.a: a one-sided Mann-Whitney test with family alpha 0.01, A/A ≤5 %, the injected cost caught.
     - **Q103.a (this segment):** "Per-GO figure, then (a)". Judge every GO's flip delay by the rank test, with its own A/A and power checks. Fallback (a): keep the per-window test as a gross-regression gate, and move the late-flip cost to venue-PC conformance.
[...]
     - r2b/b1/ contains b1-fix.js (with the rules:per-go step, PERGO, the RESUME NOTE, skipFix/fixHead; Land lists Q103.a), b1-fix.pre-q103.js, rules.md, rules-q102-rank-15-history.md, rules-strict-median-history.md, followups.md, rank/ (the 15-a-side logs and scripts), and pergo/ (logs/*.log, an.py, run.sh, all2.sh, resample.py).
[...]
     - finish the Q103.a rules decision (the remaining power and A/A runs, the current run at 2 CPUs, mode perGo or gross, design 23);
[...]
```

#### Workflow brief STATE constant: "THE OWNER'S DECISIONS (2026-11-27)" and B1 merge state (excerpt)

- created_at: `2026-11-29T19:27:27.617430Z` (user)
- block: tool_result
```
[...]
const HEAD1 = 'e8891a9a51d3818d24c3a275c1b165cc2e670566'
const STATE = `STATE (read it in git, never trust this summary): b1/integrate is at ${HEAD1}: merges of b1/live-guard, b1/outputs-picture, b1/golive-lines over ${MAIN} db22746; the switch 6537509 (PRERENDER_ON true); digests 8195e3c; e8891a9 'judge the pictures timing arms over five interleaved windows'. APP_VERSION is still 0.12.6. Reports: ${OUT}/integrate.md, ${OUT}/harden.md (READ IT: before/after rates, raw windows, mutations, open points), the unit reports in ${OUT}; the first review's verified findings and the two skeptics' verdicts are in ${OUT}/review-1.json.
WHAT WAS FOUND: with five interleaved windows, arm (E) of e2e/prerender.spec.ts showed a REAL cost: with pictures on, a software-drawn 4K Audience window has more late flips per 19-GO window than with ?picture=off (pooled means: 2 CPUs LibreOffice hub 1.7 vs 0.98, other hub 2.17 vs 1.42; 4 CPUs 2.75 vs 1.94 and 2.83 vs 2.36; p95 flip time not worse). The worker's committed E rule (median of 5 picture windows vs the HIGHEST of 10 base windows) tolerates that, and the owner's skeptic called it looser than asked.
THE OWNER'S DECISIONS (2026-11-27): Q98.a more windows (about 5 per arm), interleaved, medians, every limit kept. Q100.a FIX THE CAUSE and use the STRICT rule for arm E: the picture arm's median over windows no worse than the median of the POOLED no-picture windows (the same form G6 already uses), for late flips per window and for per-window p95 flip time; no margin, no tolerance. Q101.b arm (E) moves to a NIGHTLY CI run (pull requests keep G5, G6 and Hold blank of arm H, and every other arm); arm E still gates every release locally. Q99.a the operator initial bundle (+7.4 % of 8 %) lands as is; lazy picture card and strip slot is B2's first item, not done here. Never loosen anything else; if the owner's rule cannot be met, stop and report numbers.`


[...]
```

#### Compaction summary: owner decisions list

- created_at: `2026-11-30T11:27:39.976806Z` (user)
- block: text
```
[...]
     - Q98.a: more samples.
     - Q99.a: the bundle lands as is.
     - Q100.a: fix the cause.
[...]
     - Q102.a: a one-sided Mann-Whitney test.
     - Q103.a: per-GO figure first, with fallback.
[...]
```

## "what is expected to be part of this next pr" and the answer (B1 contents)

#### User message

- created_at: `2026-12-01T23:27:28.005833Z` (user)
- block: text
```
what is expected to be part of this next pr
```

#### Assistant answer (verbatim)

- created_at: `2026-12-01T23:28:00.398721Z` (assistant)
- block: text
```
The next PR is **B1 "Pictures on"**, shipping as version 0.13.0. So far it holds 144 commits across 113 files, about 17,000 added lines (mostly tests and the design notes).

**What changes for the operator and the screens:**
- **Slides keep their pictures.** Picture-heavy slides that were imported in a reduced form are now kept whole. `ORDO_PRERENDER=off` still gives today's behaviour.
- **A GO never waits for a picture.**
  - If a cue's picture isn't ready within 150 ms of the GO, the slide is drawn without the finished picture, whole and correct (the "fallback").
  - The picture keeps preparing in the background, and whichever is ready first is shown.
  - An older or stale cue is never shown (Q107).
- **Pictures are prepared at 1920×1080 at most.** Bigger windows (4K) show them scaled up when the frame is put together (Q106, Q110). This applies to both drawing paths, Canvas 2D and WebGPU.
- **Picture work runs separately from live drawing.** It has its own decode pool and job queue, so picture preparation can't hold up a GO's live draw.
- **Fixes to lost or late GOs.** Several fixes found while building this:
  - a GO's content was sometimes dropped during a fade;
  - the 150 ms timer sometimes waited on a 2-second sync;
  - an answer for a cancelled picture job was sometimes treated as the slide's;
  - a stuck job blocked the next one;
  - and a few others.
- **4K windows redraw only when something changed.** On Canvas 2D, a window wider than 1920 only redraws when something on it changed, which saves a 33 MB copy per frame.

**Tests that come with it:**
- Rapid, random, revisit and jump GO tests (arms J, K, L), the no-hook real-decode test (I), restart tests (M), a long-run memory test (N), the fallback test (P1), and a 4K scaled-picture test.
- A 200-GO race test.
- The fix to the PowerPoint import test, which now checks the exact result both with pictures on and with them off.
- The Q108 rule: only the 4K results on the 2-CPU LibreOffice hub are report-only. Everything else blocks.

**Still to add before the PR opens:**
1. Finish round 7 (running now). Its commits are landing, but its independent checks and final review haven't reported.
2. The Q105 work for 1080 screens:
   - output windows default to 1080;
   - the GO-timing test (arm E) runs at 1080 as non-blocking, plus an extra 4K run for information only;
   - 4K alarms move to Diagnostics;
   - checks with the operator screen at 4K;
   - performance gates at 1920;
   - docs.
3. An overload check at 1080.
4. Version bump to 0.13.0 as the last commit. Then I push, open the PR, and merge on green.

**Not in this PR (later):**
- the full 4K prepared-picture work (Q105.c);
- reworking how the output canvas is kept between frames;
- nightly 1080 comparison and power runs;
- a GO-timing run on the venue's real GPU (Q109.b);
- the B2–B5 milestones and task #377.
```

## B1 tracks and design (b1/live-guard, b1/outputs-picture, b1/editor-light, b1/golive-lines, the switch)

#### Assistant: breadth-first roadmap, B1 contents (before "proceed")

- created_at: `2026-11-27T04:35:37.635240Z` (assistant)
- block: text
```
Yes. I've rewritten [Ordo pre-render roadmap (revised)](https://claude.ai/artifact/QZ6kGVZrkuLnckoVYEzw8V) to work breadth first, and recorded that as a standing rule. Nothing has started or been pushed.

**Breadth pass: every feature gets a working, safe baseline first (about 50–67 hours in all).**

| Release | What it delivers | Est. hours |
|---|---|---|
| B1 Pictures on | The screens' picture path, the editor's Picture card, a warning line with "Make the pictures now", banner rows found by slide id, and the live typo guard | 12–16 |
| B2 Moving slides get pictures (Q24.a) | The still part of a video or lyric slide is pictured, with the moving part drawn live on top | 12–16 |
| B3 PowerPoint text | Bent WordArt and embedded fonts | 10–13 |
| B4 Song tools | Split reveal, Convert to song, bilingual band | 8–10 |
| B5 Editing and effects | Pictured shapes made editable again (Q62), reflection and inner shadow | 8–12 |

A baseline means it:
- works end to end behind its own off switch;
- is live-safe and data-safe, with no stale picture ever drawn;
- keeps CI green with nothing loosened;
- has unit tests and one end-to-end happy path;
- gets one safety review.

**What moves out to the conformance rounds:**
- the timing benches and measure tables;
- the census runs and the Traffic Dark gate;
- fidelity targets beyond "not worse than today";
- the slide-file route, plates and slow-slide pictures, built only if a census finds a real slide that needs one;
- retiring `pptx-preview`.

**Conformance rounds:** each round measures every shipped feature together, ranks the gaps by how many real slides they touch, fixes the top of that list in a time box, and ships as one release. The full first-round backlog is in the doc.

**Decisions changed:**
- Q87, Q89 and Q93 are gone, replaced by the new structure.
- Q86 (hub-carry's four fixes) now defaults to the conformance backlog.
- Four new ones, each with a default:
  - **Q94:** pictures on by default in B1. They're backed by today's measurements and can be turned off per hub with `ORDO_PRERENDER=off`.
  - **Q95:** the breadth order above.
  - **Q96:** design 27's remaining 3-D, chart and EMF drawing stays on its picture or LibreOffice fallback.
  - **Q97:** a conformance round is about 15–20 hours.

B1 can start on the defaults once you're happy with it.
```

#### Assistant: B1 launch message listing the units, integrate, switch, gates, review, land

- created_at: `2026-11-27T04:50:33.032213Z` (assistant)
- block: text
```
B1 (0.13.0) is running as workflow `wf_634a8c1b-939`, with all your open questions at their defaults. Every worker is on Sonnet 5.5; I'm orchestrating on Opus 5.5.

**What it does, in order:**
1. **Build, three units in parallel:**
   - The live typo guard: it refuses a live text fix on a pictured slide, with your card words, and caps fixes at 2,000 characters each and 50 per service.
   - The screens' picture path, finished to a baseline.
   - The editor's Picture card, with its lost end-to-end test rewritten.
2. **Then the Go-live lines:** the warning line and "Make the pictures now" button in the readiness strip, and banner rows that find a slide by its id.
3. **Integrate on top of `main`:** turn the switch on as its own commit (`ORDO_PRERENDER=off` stays the valve), record the drawing fingerprints, and run the bundle check, lint, types, unit tests, builds, the affected end-to-end specs and the phones job.
4. **Safety gates:** the two jump and first-GO timing checks, and one short run with live adjustments every 5 seconds. If a gate isn't met, it stops and asks you rather than loosening anything.
5. **Review:** one safety-and-correctness review, one repair round.
6. **Land:** 0.13.0 as the last commit, plus the PR text.

The benches, census and Traffic Dark numbers are deliberately left out of B1. They move to the first conformance round.

When it finishes, I'll check the result in git, push it, open the PR, watch CI and merge on green. The RAM disk was wiped once more before launch, so the workers commit early and often to avoid losing work.
```

#### STATE: b1/integrate = merges of b1/live-guard, b1/outputs-picture, b1/golive-lines; the switch 6537509 (excerpt)

- created_at: `2026-11-29T19:27:27.617430Z` (user)
- block: tool_result
```
[...]
const STATE = `STATE (read it in git, never trust this summary): b1/integrate is at ${HEAD1}: merges of b1/live-guard, b1/outputs-picture, b1/golive-lines over ${MAIN} db22746; the switch 6537509 (PRERENDER_ON true); digests 8195e3c; e8891a9 'judge the pictures timing arms over five interleaved windows'. APP_VERSION is still 0.12.6. Reports: ${OUT}/integrate.md, ${OUT}/harden.md (READ IT: before/after rates, raw windows, mutations, open points), the unit reports in ${OUT}; the first review's verified findings and the two skeptics' verdicts are in ${OUT}/review-1.json.
[...]
```

#### Compaction summary (user-role synthetic): the B1 build plan per branch (excerpt)

- created_at: `2026-11-27T07:40:07.770989Z` (user)
- block: text
```
[...]
   - **packages/live-state/src/index.ts ~450-462:** editText refuses only `sl.pptx?.class === 'picture'` (verified on main). live-guard extends this to slides with `sl.prerender`.
[...]
     - Build: b1/live-guard from origin/main; b1/outputs-picture from r2b4/outputs-picture-2; b1/editor-light from r2b4/editor-light, then b1/golive-lines from it. Worktrees under /dev/shm/b1/<key>/wt; heavy runs use flock /dev/shm/b1/heavy.lock.
     - Integrate on b1/integrate: merges, the switch commit (PRERENDER_ON true), digests, bundle check, full checks, the phones job, gates G5/G6 plus the Hold-blank row, the short W5 run. It stops if anything lands in stopAndAsk.
[...]
```

#### Assistant Workflow tool_use: the full B1 workflow script b1-pictures-on (the track briefs, verbatim)

- created_at: `2026-11-27T04:50:16.295360Z` (assistant)
- block: tool_use:Workflow
```
export const meta = {
  name: 'b1-pictures-on',
  description: 'Breadth release B1 (0.13.0): pictures on at a safe baseline: live-guard, the screens picture path, the editor Picture card, the Go-live lines; integrate, switch on, one safety review, version last',
  phases: [
    { title: 'Build', detail: 'live-guard, outputs-picture, editor-light in parallel; golive-lines after editor-light' },
    { title: 'Integrate', detail: 'merge the four onto main, switch on, digests, bundle, checks, safety gates G5/G6 and the short W5 run' },
    { title: 'Review', detail: 'one safety-and-correctness review, one repair round' },
    { title: 'Land', detail: 'version 0.13.0 as the last commit, PR text' },
  ],
}

const REPO = '/home/user/ordo'
const SCR = '/tmp/claude-0/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/scratchpad/regroup'
const OUT = `${SCR}/r2b/b1`
const MAIN = 'origin/main'   // db22746, APP_VERSION 0.12.5
const LOCK = '/dev/shm/b1/heavy.lock'

const COMMON = `You are a worker on the ordo repository (pnpm monorepo: a browser-native church presentation system: operator app, hub, output and stage screens, PowerPoint import, renderer). Checkout ${REPO}; main is ${MAIN} = db22746 (APP_VERSION 0.12.5). READ GIT, never trust a summary, this one included.

THE RELEASE: B1 'Pictures on', the first release of the owner's BREADTH-FIRST roadmap (read ${SCR}/r2b/roadmap-4/roadmap.md only for background; the owner's doc rewrote its section 3 as follows). BREADTH FIRST means: every feature gets a working, safe BASELINE before any fidelity or timing polish. A baseline MUST have: it works end to end in the product behind its own off switch; live safety (a GO never waits, nothing is made during a service, a picture under way stops within a quarter second); data safety (nothing stored is lost; ORDO_PRERENDER=off returns to today's behaviour); security bounds on untrusted input; no stale picture is ever drawn; CI green with NOTHING loosened, skipped or quarantined; unit tests plus ONE end-to-end happy path per feature. It does NOT need, in this release: the timing benches and measure matrices of the old briefs (M1-M5, cost tables, the 340/1,000-object editor measures, bench.sh runs), census runs, the Traffic Dark gate, fidelity scores beyond 'not worse than today', words or layout polish beyond the owner's exact sentences. Do those NOT; note them under 'deferred to conformance' in your report.
The owner's decisions in force for B1 (defaults applied, the owner said proceed): Q76.a a live text fix on a slide that has a picture record is REFUSED with the card message "fix its text in the editor after the service"; Q77.a live text fixes are bounded: at most 2,000 characters per fix and 50 fixes per service; Q78.a no Go-live dialog (a GO never waits), keep the strip line and 'Make the pictures now' and add one checklist sentence "Press Make the pictures now before Go live"; Q79.a the picture line sits in the shared readiness strip (apps/operator/src/components/PlaylistReadinessStrip.tsx, fed by lib/playlists.ts computePlaylistReadiness) on Live and Playlists as a wrapping WARNING line (never error/red) with the button on its own row, judging the saved playlist and saying "Saving your changes first" when a draft differs; Q80.a count slides hidden for this service and slides in a skipped item, not slides cut by a per-service section order; Q81.a the owner's exact sentences from the old briefs, one status line plus button, cause and details in a fold; Q82.a version 0.13.0; Q83.a measure the bundle first, make new code lazier if over budget, never re-record the baseline on your own; Q86.a hub-carry is NOT in B1; Q88.b a hub with LibreOffice keeps LibreOffice's page (already in main); Q90.a the short W5 run gates; Q94.a pictures ON by default (PRERENDER_ON true) once the safety gates pass, ORDO_PRERENDER=off is the per-hub valve; Q58.a slide files stay off (PRERENDER_FILES false). Q51: a fidelity drop that a named later conformance round recovers does not hold the release; it never covers live safety, data safety, security or correctness.
Sources (read what your task needs): the old track briefs ${SCR}/r2b/sw3/briefs-3.track-outputs-picture.json, -editor-light.json, -golive-lines.json, -store-2.json (its M4 part); the maps of main's changes ${SCR}/r2b/roadmap-4/map-live.md, map-ui.md, map-media.md and the rebase reports rebase-*.md there; docs/design/29-prerender-and-limits.md; docs/adr/0015-closed-manifest-live-adjustments.md; docs/design/30-pro-tool-ui.md.
Rules: commit early and often (the RAM disk /dev/shm was wiped twice by container restarts; an uncommitted file is lost); every commit message ends with exactly these two lines, last:
${TRAILER}
and names no model or tool anywhere else. Sermon decks are private: never write a sermon deck's name or text anywhere. Do not push, do not touch origin, do not touch branches other than your own. Machine: 16 GB RAM, 4 CPUs, /dev/shm 16 GB RAM disk, root disk about 5 GB free. Worktrees go under /dev/shm/b1/<key>/wt with TMPDIR=/dev/shm/b1/<key>/tmp; install offline: 'pnpm install --frozen-lockfile --offline --store-dir /root/.local/share/pnpm/store/v10 --package-import-method copy'. Run every heavy command (builds, end-to-end runs, the whole unit suite) niced AND under the shared lock: 'mkdir -p /dev/shm/b1 && flock ${LOCK} nice -n 19 <cmd>'; apps/hub vitest with --maxWorkers=1; delete /tmp/ordo-* folders you leave and kill browsers or hubs you started. Ports: read e2e/ports.ts and e2e/ports.test.ts; a new spec takes a free row. Playwright's Chromium and WebKit are pre-installed; never run 'playwright install'. Failing-first for every fix: show the red, then the green.`

const UNIT_SCHEMA = {
  type: 'object',
  properties: {
    branch: { type: 'string' }, head: { type: 'string' }, worktree: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    done: { type: 'string' },
    runs: { type: 'array', items: { type: 'object', properties: { what: { type: 'string' }, command: { type: 'string' }, outcome: { type: 'string' } }, required: ['what', 'outcome'] } },
    deferred: { type: 'array', items: { type: 'string' } },
    openPoints: { type: 'string' },
  },
  required: ['branch', 'head', 'done', 'runs', 'deferred'],
}

const UNITS = [
  { key: 'live-guard', from: MAIN, task: `NEW small unit in packages/live-state (and the operator's card): (1) the live reducer's slide.editText (packages/live-state/src/index.ts, around lines 430-481: today it refuses only sl.pptx?.class === 'picture') also refuses a slide that has a pre-render record (sl.prerender set; read packages/domain/src/prerender.ts for the record's shape), and the operator's live hotfix card (apps/operator/src/views/live/SlideGrid.tsx around 47-52 and 900-906) does not offer the edit there and shows "fix its text in the editor after the service" (Q76.a); (2) the size bound Q77.a: at most 2,000 characters per fix and 50 fixes per service, refused with a plain message, enforced in the reducer (the one place every path goes through) and mirrored in the card; read ADR 0015 and the existing adjustment tests for patterns; keep every existing adjustment behaviour. Unit tests failing first; one end-to-end happy path (extend the existing live-adjustment spec if one exists, else a small new spec with a ports row) that a hotfix on a pictured slide is refused with the card words and on a plain slide still works. Docs: one sentence each in ADR 0015's notes section or design 29 section 1.5 and design 15.` },
  { key: 'outputs-picture', from: 'r2b4/outputs-picture-2', task: `FINISH the screens' picture path to a BASELINE. The branch r2b4/outputs-picture-2 (62be0d7, 13 commits over main) already has: the planner's picture wish, the asset-worker picture job, the link worker, ?picture=off, the end-to-end spec (e2e of 'the screens draw a stored picture, fade a late one in and fall back to the live draw', arms E and G), docs. Read its commits, its notes.md if any, ${SCR}/r2b/roadmap-4/rebase-outputs-picture-2.md and the brief's steps and gates. Do now ONLY what correctness and the two live-safety gates need: (1) the gates G5 and G6 as stated in the brief (a jump to a picture slide flips on time and the picture is on screen within 0.1 s at 1080p / 0.3 s at 4K; the first GO after an import with no picture draws the slide live and whole inside the lead, as today) checked by the existing end-to-end spec (make the spec assert them if it does not yet; never loosen a number: if this shared machine cannot meet one, record the measured value, keep the assertion as the brief states it, and report it); (2) releasing Hold blank (#54/#55) onto a heavy picture slide draws the picture (one end-to-end row) and a song's synthetic title slide never asks for a picture (one unit test); (3) the stale-picture rule: a picture whose key no longer matches its slide is never drawn (a failing-first unit test if none pins it); (4) the PRERENDER_ON comment fix in packages/domain/src/prerender.ts if the brief names one. Do NOT run the M1-M5 measures or bench.sh, no decode-ahead. The two digest tests (version.test.ts, prerender-version.test.ts) stay red on this branch on purpose: do not re-record them. Run the spec on Chromium and the screens' unit tests.` },
  { key: 'editor-light', from: 'r2b4/editor-light', task: `FINISH the editor's Picture card to a BASELINE. The branch r2b4/editor-light (918e073, 7 commits over main) has: re-plan of the record at Save, Save sending the planned copy, the lifted add/paste limits with the 'becomes heavy' words, a slide copy keeping its live set, the Picture card of the Slide tab with the words of a picture and Make picture again, docs. Its uncommitted ports row was lost in a container restart: re-apply ${SCR}/r2b/roadmap-4/editor-light.wip.patch (an e2e/ports.ts row 'editor-prerender', offset 580, 2 ports; check the table is still free there) and COMMIT it. Then: (1) rewrite the lost end-to-end spec e2e/editor-prerender.spec.ts as ONE happy path (with ORDO_PRERENDER=on: open a heavy slide, the card says the picture's state in the owner's words from the brief, Save re-plans and the card updates, Make picture again works; with the switch off the card is absent and Save sends the draft as it is); (2) the card line for a slide kept in a slide file (Q54) only if apps/operator/src/views/editor/fileForm.ts makes it a few lines; else defer it; (3) stable data-picture-* test hooks, no hard-coded sizes (design/30 restyles later). Do NOT run the old brief's editor measures (340/1,000 objects, save cost, hostile paste, re-plan cost). Unit tests of the touched files and the spec on Chromium.` },
]

const GOLIVE = `Build golive-lines to a BASELINE, starting from the FINISHED editor-light branch b1/editor-light (it creates lib/pictureWords.ts; branch b1/golive-lines from it). The old brief ${SCR}/r2b/sw3/briefs-3.track-golive-lines.json was written before main's ADR 0015 and design/30: read ${SCR}/r2b/roadmap-4/map-live.md (its golive-lines rows) and map-ui.md and follow THEM where they differ. Build: (1) the words guard and the domain picture check as a PURE function (pictureCheck: heavy slides with no picture yet, counted per Q80.a), using the existing goLive W33/W40 code paths where the brief says; (2) the readiness strip gets an extra WARNING issue line (never error) plus a pictures slot for the 'Make the pictures now' button and its progress (Q79.a: judging the saved playlist; "Saving your changes first" when a draft differs); OfflineControl.tsx, PlaylistPane.tsx and PlaylistEditor.tsx stay untouched if the strip's props allow it; words wrap in a 280 px pane; 44 px touch target; (3) the banner rows (apps/operator/src/lib/degraded.ts summarizeDegraded) look the cue up by presentationId/slideId against the current cues, falling back to the stored index (ADR 0015 reorders cues; a failing-first test with an arranged item), banner groups for pictures per the brief, banner height capped; no change to packages/live-state; (4) the import report's progress line if the brief's words exist for it; (5) the checklist sentence of Q78.a in lib/checklist.ts and the runbook split the brief names, re-based on main's words. The owner's exact sentences come from the brief and lib/pictureWords.ts (pinned by tests). One end-to-end happy path (switch on: a playlist with a heavy slide without a picture shows the warning line and the button; pressing it makes the picture and the line clears; the strip never turns red for pictures), a wrap check at 1024 and 390 px in that spec if cheap. Unit tests failing first where you fix a bug. No measures.`

phase('Build')
const lg = agent(`${COMMON}\n\nYOUR UNIT: ${UNITS[0].key}. Make branch b1/${UNITS[0].key} from ${UNITS[0].from} in /dev/shm/b1/${UNITS[0].key}/wt ('git -C ${REPO} worktree prune; git -C ${REPO} worktree add -b b1/${UNITS[0].key} /dev/shm/b1/${UNITS[0].key}/wt ${UNITS[0].from}').\n${UNITS[0].task}\nReport the head read from git and write the report also to ${OUT}/${UNITS[0].key}.md.`, { label: 'build:live-guard', phase: 'Build', schema: UNIT_SCHEMA, model: MODEL })
const op = agent(`${COMMON}\n\nYOUR UNIT: ${UNITS[1].key}. Make branch b1/${UNITS[1].key} from ${UNITS[1].from} in /dev/shm/b1/${UNITS[1].key}/wt ('git -C ${REPO} worktree prune; git -C ${REPO} worktree add -b b1/${UNITS[1].key} /dev/shm/b1/${UNITS[1].key}/wt ${UNITS[1].from}').\n${UNITS[1].task}\nReport the head read from git and write the report also to ${OUT}/${UNITS[1].key}.md.`, { label: 'build:outputs-picture', phase: 'Build', schema: UNIT_SCHEMA, model: MODEL })
const elGl = (async () => {
  const el = await agent(`${COMMON}\n\nYOUR UNIT: ${UNITS[2].key}. Make branch b1/${UNITS[2].key} from ${UNITS[2].from} in /dev/shm/b1/${UNITS[2].key}/wt ('git -C ${REPO} worktree prune; git -C ${REPO} worktree add -b b1/${UNITS[2].key} /dev/shm/b1/${UNITS[2].key}/wt ${UNITS[2].from}').\n${UNITS[2].task}\nReport the head read from git and write the report also to ${OUT}/${UNITS[2].key}.md.`, { label: 'build:editor-light', phase: 'Build', schema: UNIT_SCHEMA, model: MODEL })
  if (!el || !el.head) return [el, null]
  const gl = await agent(`${COMMON}\n\nYOUR UNIT: golive-lines. Make branch b1/golive-lines from b1/editor-light (its head should be ${el.head}: check with git) in /dev/shm/b1/golive-lines/wt ('git -C ${REPO} worktree prune; git -C ${REPO} worktree add -b b1/golive-lines /dev/shm/b1/golive-lines/wt b1/editor-light').\n${GOLIVE}\nReport the head read from git and write the report also to ${OUT}/golive-lines.md.`, { label: 'build:golive-lines', phase: 'Build', schema: UNIT_SCHEMA, model: MODEL })
  return [el, gl]
})()
const [lgR, opR, [elR, glR]] = await Promise.all([lg, op, elGl])
const built = { 'live-guard': lgR, 'outputs-picture': opR, 'editor-light': elR, 'golive-lines': glR }
const missing = Object.entries(built).filter(([, v]) => !v || !v.head).map(([k]) => k)
log(`built: ${Object.keys(built).filter((k) => !missing.includes(k)).join(', ')}; missing: ${missing.join(', ') || 'none'}`)
if (missing.length) return { built, stopped: `units without a head: ${missing.join(', ')}` }

const INT_SCHEMA = {
  type: 'object',
  properties: {
    branch: { type: 'string' }, head: { type: 'string' }, worktree: { type: 'string' },
    merges: { type: 'array', items: { type: 'string' } },
    gates: { type: 'array', items: { type: 'object', properties: { gate: { type: 'string' }, measured: { type: 'string' }, met: { type: 'boolean' } }, required: ['gate', 'measured', 'met'] } },
    runs: { type: 'array', items: { type: 'object', properties: { what: { type: 'string' }, command: { type: 'string' }, outcome: { type: 'string' } }, required: ['what', 'outcome'] } },
    bundle: { type: 'string' },
    stopAndAsk: { type: 'array', items: { type: 'string' } },
    deferred: { type: 'array', items: { type: 'string' } },
  },
  required: ['branch', 'head', 'merges', 'gates', 'runs', 'bundle', 'stopAndAsk'],
}

phase('Integrate')
const integ = await agent(`${COMMON}

YOUR TASK: integrate B1. The four unit branches (read each with git; their reports are in ${OUT}): ${JSON.stringify(Object.fromEntries(Object.entries(built).map(([k, v]) => [k, { branch: v.branch, head: v.head }])))}.
1. Make b1/integrate from ${MAIN} in /dev/shm/b1/integrate/wt. Merge, with --no-ff and a short message each (the two trailer lines last): b1/live-guard, b1/outputs-picture, b1/golive-lines (it contains b1/editor-light; merge b1/editor-light first if you prefer two merges). Resolve conflicts keeping main's and each unit's intent; no change beyond what the merge needs.
2. The switch, as ONE commit of its own: PRERENDER_ON true (find it with git grep; ORDO_PRERENDER auto then follows it; off stays the valve; PRERENDER_FILES stays false), with the docs sentence that says so (design 29's switch section, the hub README if it names the default). Q94.a.
3. Digests: run packages/protocol/src/version.test.ts and packages/renderer/src/prerender-version.test.ts; re-record each ONLY by the test's own printed value at the SAME versions, after proving in one sentence each why the hashed change cannot alter what it protects (the protocol: wire and shared sources; the picture digest: the drawing of a slide's picture, same pixels; if slide pixels changed, PRERENDER_VERSION must move instead: stop and report). One commit.
4. Bundle (Q83.a): build and run 'node tools/bundle-report.mjs --check'; report the five numbers against tools/bundle-baseline.json. If it fails, make the new code lazier (a dynamic import of the picture card or the strip's picture slot) and re-check; never re-record the baseline: if it still fails, put it in stopAndAsk.
5. Checks (each under the lock, niced): lint (main's warning count, 0 errors), typecheck of every package, the whole unit suite (pnpm test with --maxWorkers=2 if memory needs it), pnpm build, pnpm build:pages; the end-to-end specs of the four units plus their neighbours on Chromium (bake, pptx-prerender-import, live-safety, units-live, live-frame, live-by-ref, degraded, outputs, editor-keys, editor-reimport, the ADR 0015 adjustment spec, the playlist/live specs main added in #49: find them with git log --stat), and the phones job as CI runs it ('pnpm e2e --project=webkit-iphone --project=chromium-android --project=chromium-tablet'): a phone must make no request the hub refuses. Report each with its counts.
6. GATES (live safety; never loosened): G5 and G6 from the outputs-picture spec, with the switch ON at the integrated head; the Hold-blank row; and the SHORT W5 run (Q90.a): the hub's live process under picture traffic with one live adjustment (item.arrange or slide.editText) every 5 s for about 2 minutes, recording the hub loop p99 and the GO acknowledgement, against the limits in the store-2 brief's M4 part (read it; if it gives no limit for W5, use its W1/W3 limits and say so). One run, under the lock. A gate not met: do NOT loosen, do NOT continue past it: put it in stopAndAsk with the measured value.
7. Write ${OUT}/integrate.md (merges, conflicts, gates with numbers, runs, bundle, deferred list). Do NOT make the version commit (that is the Land step's, after the review). Leave the worktree clean.`, { label: 'integrate', phase: 'Integrate', schema: INT_SCHEMA, model: MODEL })
if (!integ || !integ.head) return { built, integ, stopped: 'integration returned no head' }
if (integ.stopAndAsk && integ.stopAndAsk.length) return { built, integ, stopped: 'integration asks the owner' }

phase('Review')
const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['accept', 'fix'] },
    findings: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['important', 'minor'] }, where: { type: 'string' }, what: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'where', 'what', 'evidence'] } },
    summary: { type: 'string' },
  },
  required: ['verdict', 'findings', 'summary'],
}
const review = await agent(`${COMMON}

YOUR TASK: the ONE review of B1, lens SAFETY AND CORRECTNESS, against git: 'git -C ${REPO} diff ${MAIN}..b1/integrate' (head ${integ.head}), the integrator's report ${OUT}/integrate.md and the unit reports in ${OUT}. With pictures now ON by default, check: (1) live safety: no picture is made or fetched in a way that can delay a GO; a Go live during a bake or a hub picture stops it within a quarter second; nothing new runs during a service; the live-guard covers every path that changes slide text live (reducer, card, keys, phone, after-service persistence) and its bounds cannot be bypassed; (2) no stale picture is drawn after an editor save, a live fix (refused now), a re-import, a reset slide or an arranged item; (3) data safety: ORDO_PRERENDER=off returns to today's behaviour and leaves stored pictures alone; an older build reading what this one stores; (4) security: every new hub input bounded; (5) the phones: no request a phone's capped session is refused; (6) tests: nothing skipped, loosened or quarantined; every expectation that changed on an existing test is justified; (7) the owner's words are exact and the strip never turns red for pictures; (8) commit messages: trailers last, no model or tool names elsewhere, no sermon deck text. You may run tests in /dev/shm/b1/integrate/wt (do not commit there; a scratch worktree for mutation runs under /dev/shm/b1/review and remove it after). Return 'fix' with findings if anything important, else 'accept'.`, { label: 'review:safety', phase: 'Review', schema: REVIEW_SCHEMA, model: MODEL })

let repair = null
if (review && review.verdict === 'fix') {
  repair = await agent(`${COMMON}

YOUR TASK: repair B1 on b1/integrate (/dev/shm/b1/integrate/wt, head ${integ.head}). The review's findings: ${JSON.stringify(review.findings)}. Verify each against the code first; fix every real IMPORTANT one with a failing-first test, one commit each; fix minors that are a few lines; list rejected ones with why. Re-run the checks and the gates that the fixes touch (under the lock). No version commit. Write ${OUT}/repair.md and return its summary with the new head read from git.`, { label: 'repair', phase: 'Review', model: MODEL })
}

phase('Land')
const land = await agent(`${COMMON}

YOUR TASK: land B1 on b1/integrate (/dev/shm/b1/integrate/wt). Read ${OUT}/integrate.md, ${OUT}/repair.md if it exists, the review result: ${JSON.stringify(review || {}).slice(0, 6000)}.
1. If the review found an important issue that is still open (read repair.md and git), STOP: write it to ${OUT}/land.md and return it; make no version commit.
2. Else make the version commit LAST: APP_VERSION 0.13.0 in packages/protocol/src/index.ts and the recorded version in packages/protocol/src/version.test.ts, nothing else (read ${SCR}/r2b/integrate-3/scripts/version-commit-3.sh and use it if it fits, else do the same by hand); the protocol digest is unchanged by it (the test passes); the commit message says what 0.13.0 is for in one paragraph, trailers last.
3. Write the pull request text to ${OUT}/pr-body.md: first line the title ('B1, version 0.13.0: pictures of heavy slides are on (breadth-first baseline)' or better), then the body for the owner in plain words: what changes for them (pictures on by default, ORDO_PRERENDER=off as the valve, the live typo guard and its words, the Picture card, the warning line and 'Make the pictures now', the banner rows), what is in it (the four units and the switch), safety (the gates with their measured numbers, the W5 run), what is deferred to the conformance rounds (each item), the owner's decisions applied with their labels (Q76.a, Q77.a, Q78.a, Q79.a, Q80.a, Q81.a, Q82.a, Q83.a, Q86.a, Q88.b, Q90.a, Q94.a, Q58.a), how it was checked (counts), housekeeping (version last, digests). End the body with exactly:

🤖 Generated with [Claude Code](https://claude.com/claude-code)

4. Return: the head read from git, the commit list ${MAIN}..HEAD (one line each), and the path of pr-body.md.`, { label: 'land', phase: 'Land', model: MODEL })

return { built, integ, review, repair: repair ? String(repair).slice(0, 4000) : null, land: String(land || '').slice(0, 6000) }

```
