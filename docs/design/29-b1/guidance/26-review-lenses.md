# 26. Review phase: five lens prompts, verifier prompt, critic prompt (advisor, read-only)

Sources: plan section 7 and 5, both Owner answers sections, recovered-knowledge.md (round-8 result and critic), guidance 1-20 headings (5, 1, 2, 6, 7, 9, 12, 13, 14, 16, 19 used). Nothing was run. Prompts below are ready to paste; `${HEAD}` = the sha under review, `${WT}` = the reviewer's clean worktree, `${G}` = docs/design/29-b1/guidance.

## A. How to run the phase (ranked)

1. **Findings are data, not prose.** Every lens returns `{lens, head, findings:[{id, severity:'blocker'|'major'|'minor', claim, file, line, scenario, expected, actual, evidence:{kind:'run'|'mutation'|'code-path'|'doc-vs-code', command, logPath, quote}, ownerDecision:null|'Qnnn', notChecked:[]}], checkedAndSound:[], notChecked:[]}`. The orchestrator loops on the fields, never on words like "blocks" (guidance 5 item 1 found the gate loop reading prose both ways wrong).
2. **Round 8 failed here: 0 of 5 verdicts held and the critic still found things no verifier ran** (causal-check mutation run by one verifier only and never committed; arm H green 3/3 at 4 CPUs while the defect was at 2). So each lens must state CPU count, hub kind and repeat count for every run it cites, and a finding or a "sound" claim with no run and no file:line is returned as `notChecked`, not as a verdict.
3. **One verifier per blocker/major finding, in parallel (4-5 wide, read-only, no pushes).** Verifier prompt in section C. Minor findings go straight to the critic's list unverified, labelled so.
4. **Heavy runs by reviewers** only under `flock /dev/shm/b1/heavy.lock nice -n 19`, at most 3 repeats of one arm per reviewer; anything larger is a request to the gate ledger, not a reviewer run. Otherwise five reviewers starve the gate.
5. **Re-review rule.** A fix moves the head: re-run the blocked lens AND lens 4 on the fix's tests (a fix inside review otherwise ships with an unmutated test, the round-8 S7 pattern).
6. **Common header for every prompt** (prepend; not counted in the 400 words): "Read-only in ${WT} at ${HEAD}. Do not push, commit, or edit tracked files. Sermon decks are private: never write their names or text. Name no AI model. Read `date -u` before any timestamp. Never kill processes by name. Read docs/design/29-b1/rebuild-plan.md (the two Owner answers sections override the body) and recovered-knowledge.md first. Owner decisions (Q98-Q129, QD1, QD2) are out of scope: if you disagree with one, record it under ownerDecision with the Q number and severity 'minor'; if the CODE does not do what a decision says, that is in scope and usually a blocker. Return the JSON schema, nothing else."

## B. The five lens prompts

### Lens 1: correctness / never-stale

You review whether a screen can ever show the wrong cue. Rule (Q107, Q119): the first of picture or fallback that is ready is shown; a late picture may replace the fallback or stand-in only while that cue is still live; never a stale cue, never an older cue.

Check in this diff, each with file:line:
1. Every path that delivers `content` to the render worker (picture, fallback, stand-in) carries enough identity (cue, key, generation) to be rejected when late. Round-8 and ${G}/1,2,12: content after an asset-worker respawn carries no generation. Trace one late bitmap from the dead worker to the stack.
2. packages/renderer/src/stacks.ts offer/requestFlip: an armed GO target evicted when the next arm precedes its flip (round-8 d0b8c00; only a contract test pinned sender order). Is it fixed at the stack, or still dependent on link send order?
3. Stand-in (Q129): slot holds exactly armed and live cues; a stand-in flip must not count as the cue's slide being shown, must not evict a held picture the link believes held, and must be replaced by the full slide. What is on screen when +150 arrives with no stand-in (jump plus stalled worker)?
4. Edit while live, take-over, hub restart, picture error near the bound, fallback that also errors.
5. Cross-size: one hub, a 3840 window and a 1920 window, slide edited while pictured. Hub side (${G}/9): key rows lagging font/media change, 3840-only row treated as pictured, A->B->A revert, PUT spanning Go live.
6. `liveSince`: long-live cue whose job is sent late gives up at once; safe?
7. `?picture=off` and prerender-off hubs give the base stream exactly (pre-flip equality test).

Evidence a finding needs: a concrete message sequence (who sends what, in which order, with which ids) ending in the wrong pixels or the wrong key held, plus either a failing unit test you wrote in ${WT} (untracked; paste it) or the exact lines that let it through. "Could be stale" without a sequence is `notChecked`.

Out of scope: the 150 ms and 183.3 ms values, Q109.a (superseded-unseen is not a defect), Q125 (jump shows stand-in then slide in 0.6-1.3 s), Q108/Q114 (3840 on the LO hub).

### Lens 2: ordering / races / clocks

You review message order, cancellation, timers and the watchdog.

Check:
1. Clock bases (Q127 a): the 150 ms deadline and give-up lateness use performance.now; Date.now only in the trace. Find every comparison mixing hub time, rAF timestamps and monotonic time (${G}/6: ring 'flip' stamped with the rAF time, 'go' with monoNow, so a flip can precede its GO; flipCue.at in hub time).
2. Q116: lateness subtraction = max(link lag meter, the timer's own fired-minus-due). Is it applied per cue, not per window (${G}/6 item 5 over-subtraction)? Is the separate "timer more than 150 ms late fails" check still there?
3. Q119: fallback starts at the GO when the probe says not ready. Show how the fallback is cancelled when the picture lands first or the cue is superseded, and that the probe does not treat a held stand-in as ready. Fast GOs must not double the asset-worker load.
4. Q128/Q123 watchdog: 120 ms and 400 ms count only time with NO progress. Are the two limits distinct (a beating worker with a hung decode must still trip one; round-8 cue 21 arrived 10.5 s late)? Judged on link receipt time: can a link stall read as a worker stall? Clock running across a respawn or before the first beat? Kill-reissue-kill loop on an honestly slow cold slice? Supervisor restart budget and its own 5000 ms check as a second restart source.
5. Slices capped at 50 ms (Q128): what is the largest non-preemptible call left, and does any test use 50 where the real number is larger?
6. Cancel paths: a cancelled job keeps its decode (createImageBitmap continues); same key enqueued twice or at a higher rank; replace-on-enqueue by key only, not kind.
7. sync() order and "apply message" versus "check deadline" on one link message.

Evidence: an interleaving written as a numbered timeline with times in ms, the file:line of each step, and either a fake-clock unit test (untracked, pasted) or a trace excerpt from a run you made, with CPU count and hub kind stated.

Out of scope: the constants 120, 400, 150, 183.3, 50; banded render-side draws (Q118, after B1); the arm I LO rate of about 1 in 10-14 (Q118).

### Lens 3: performance / hot path / memory

You review cost on the paths that run during a GO and bitmap lifetimes.

Check:
1. Hot-lint clean on the files this diff touches; no allocation, JSON, or logging per frame in render.worker, stacks, compositor paths; trace and ring writes are O(1).
2. Bitmap lifetimes: every ImageBitmap has one owner and one close. Stand-in slot use-after-close (${G}/12 items 2-3); late bitmap after respawn; decode at file size before the 1920 cap check (Q110.c); picture sent without `scale`/`opaque` and not decoded at job size (${G}/2 item 2).
3. Compositors: Canvas 2D honours `scale` exactly as WebGPU does; `opaqueLive` float comparison; bitmap wider than the frame; ring records "presented" when nothing was drawn (device loss, draw throw) (${G}/13).
4. Rings: the flip ring and the link's 4096-record trace cannot wrap inside the longest arm window at RING_STALL_MS 25 (round 8: arm N dropped 1293 and 1152 records). Is `dropped === 0` asserted in EVERY arm, and is there a wrap guard in the causal check?
5. Arm N: can it see a leaked bitmap at all (${G}/12 item 1), or only JS heap?
6. Rank/admission: a live picture waiting behind a blocked fallback slot (${G}/2 item 1); stand-in rank above the fallback for the newest live GO.
7. Bundle: operator initial JS against the budget, measured at ${HEAD}, not quoted from notes (round 8 was +7.4 % of +8 %); tools/bundle-baseline.json untouched (Q126).
8. Q105: output default 1080, `?res=3840x2160` kept.

Evidence: a number you measured (command, log path, CPUs, repeats) or a lifetime trace by file:line from create to close showing the missing or double close. A cost claim without a measurement is `minor` at most.

Out of scope: 3840 on the LO hub memory runaway (Q114), persistent canvas and WebGPU composite scale (after B1), lazy-loading the picture card (Q99.a), in-flight byte budget.

### Lens 4: test honesty

You review whether each test proves what the PR will claim. Round 8's lesson: S7b stayed green with cancelSuperseded disabled; S7c passed a stale picture; S7a could not tell 150 ms from 1.5 s.

Check:
1. For every e2e and arm in the diff, find its row in plan section 6 and its patch under tools/mutations/. Missing row = finding. For each patch: does it still apply at ${HEAD}, and does the test go red FOR THE STATED REASON (${G}/14: the runner counts any non-zero exit, including a compile error or timeout, as red)? Run `pnpm mutate <id>` for at least the unit-level ones and five e2e ones you pick as weakest; record the failing assertion text.
2. Assertion versus claim: write the claim in one sentence, then the weakest program that passes the assertion. If that program has the defect, it is a finding.
3. Stand-in: can a stand-in flip satisfy the 150/183.3 bound in arms H, L, I while the real slide is late? Does the ring record what was flipped; do prepared-cue arms assert zero stand-in flips; is there a bound on slide-replaces-stand-in?
4. Q115.a causal check: per-slice spans, job tail after cancel, wrap guard, decodes outside picture lanes. Q117: permit-wait max-vs-max is printed and does not fail; pictureBlockedMs 0 still blocks. Q113.a first send skipped and printed.
5. Report-only exactly per Q108, Q114, Q109.b and Q105.b (arm E non-blocking) and nowhere else; a report-only arm that hangs hits a hard deadline; a blocking arm that hangs fails. A run where every arm skipped must not be green (${G}/16 item 2).
6. No `.skip`, `.fixme`, retries above 0 on prerender tests, loosened bound, or widened tolerance against main: `git diff origin/main...${HEAD}` over e2e/, playwright.config.ts and every changed expect.
7. Labels: "unit only", "reconstructed", "pinned by owner decision" present for each such assertion; realFramesBetween stated as part estimate.
8. Fakes: where the render fake accepts what the real stack rejects (${G}/7 section B), list tests that pass only on the fake.

Evidence: the mutation or the weakest-passing program, with the command and the green output that should have been red.

Out of scope: the statistics rule (30 consecutive, k <= 5 of 30 for arm I LO), which arms are @nightly (Q101.b, Q124).

### Lens 5: CI / ops / docs / privacy

You review what runs where, and whether every written statement is true at ${HEAD}.

Check:
1. Privacy, first and exhaustively: `git diff origin/main...${HEAD}` and `git log origin/main..${HEAD}` for sermon deck names or text, the owner's email, AI model names, session internals (${G}/19 item 1 found a model name in tracked docs; plan Owner answers contain one). Fixtures and screenshots included. Any hit is a blocker with no verifier debate.
2. ci.yml / nightly.yml: `--grep-invert @nightly` selects what the plan says; the specs nightly names exist; a retry on a prerender test cannot make CI green silently; `paths` and `concurrency` behave on the single PR; shard minutes under the 90-minute limit; no claim of a workflow_dispatch run that cannot have happened before the file is on main (Q122 answer).
3. PR notes and docs against logs: every count (unit total, runs, k/N, bundle %) matches a log line you opened (round 8: notes said 7236 and a failing test; the log said 7238 and 0). Arm H mentioned. Goldens stated as CI-only if no pinned container ran locally. pptx-media.spec.ts:133 listed with head and main rates, not as fixed. WebGPU real-GPU run stated open.
4. docs/design/29 and the digest/ADR rules (${G}/19 items 2, 4, 5, 7): chain text matches Q119, Q125, Q128, Q129; "about 450 ms" stall text corrected; docs/b1-contracts.md deleted or kept by decision.
5. Hub and demo (Q120, QD1, QD2): one switch; `?hub=legacy` answers off; W33 wording true during a service (${G}/10 item 1); Q105.d 4K alarms in Diagnostics.
6. Security (${G}/11): picture routes auth and size limits, query-param parsing.
7. APP_VERSION 0.13.0 is the LAST commit and tiers 1-3 ran at that head; commit trailers and PR footer per the standing rules.

Evidence: the quoted sentence, the file:line, and the log line or code that contradicts it. For workflows, the exact `gh api` or local command showing the selection.

Out of scope: one PR versus staged (Q122), which arms are nightly (Q124), wording preferences.

## C. Verifier prompt (one per blocker/major finding)

You are given ONE finding. Your job is to try to refute it, and to say plainly if you cannot.

1. Restate the claim as a testable sentence. If you cannot, return `unclear` with the question.
2. Try in this order: (a) reproduce it exactly as described at ${HEAD}; (b) look for the guard the reviewer missed (another layer rejecting the message, a test that already goes red); (c) check whether an owner decision already accepts it (give the Q number and quote); (d) check whether it exists on origin/main unchanged (then it is pre-existing: keep it, relabel, do not drop).
3. Verdicts: `confirmed` (you reproduced it or found no guard), `refuted` (you show the guard by file:line AND a run or test in which the described scenario does not produce the stated outcome), `accepted-by-owner` (Q number), `pre-existing`, `unclear`.
4. Rules that keep real blockers alive:
   - "It did not reproduce in N runs" is NOT a refutation for a timing finding. State the 95 % upper bound (about 3/N) and the CPU count and hub. Round 8: arm H was 3/3 green at 4 CPUs and 3/7 red at 2. Timing findings are reproduced at `taskset -c 0,1` on the LibreOffice hub or returned `unclear`.
   - A guard that lives only in a fake, in sender order, or in a comment is not a guard.
   - Privacy findings are never refuted by argument; only by showing the string is absent.
   - You may narrow a finding (smaller scenario, lower severity with reason) but you may not drop it; the critic sees every finding with your verdict.
   - If refuting needs a heavy run beyond 3 repeats, return `unclear` with the exact command for the gate ledger.
5. Return `{id, verdict, severityAfter, evidence:{command, logPath, quote, cpus, hub, runs}, guard:file:line|null, residual}`.

## D. Critic prompt (last)

You decide whether B1 can go to the gate and the PR. You get: the five lens returns, every verifier return, the mutation ledger, the gate ledger if any, plan sections 5-7 and both Owner answers sections. You may BLOCK. Check git yourself; do not trust a sha, a count or a "green" you did not open.

1. Coverage first. Build a table from recovered-knowledge.md: round-8 open items (1)-(11) and critic items 1-11, one row each: state at ${HEAD} (fixed with red-first evidence / accepted by Q number / still open / not looked at), who checked, with what run. Any "not looked at" row is assigned back to a lens before you rule. Do the same for owner answers Q116-Q129, QD1, QD2: is each one built, tested, and described in the docs as answered?
2. Then the returns: every `confirmed` blocker blocks. Every `refuted` blocker: re-read the guard yourself; overturn it if the guard is a fake, sender order, or an N-run non-reproduction at the wrong CPU count. Every `unclear` on a blocker counts as open.
3. Cross-lens gaps nobody owns: stand-in satisfying the timing bounds while the slide is late; per-slice causal check after the 50 ms cap; watchdog 120 versus 400 definitions and the restart loop; late content after respawn with no generation; Canvas 2D scale and the digest re-record; ring wrap asserted in every arm; the bump commit being the tested head.
4. Evidence audit: list what was run by one agent only, what was never run at 2 CPUs on the LO hub, what is unit-only, what is reconstructed, what only CI can check (pinned goldens). These go to the PR's "Not verified" section verbatim; an omission from that section is itself a blocker.
5. Stop-rule audit: any rerun-until-green, any loosened bound, any skipped or newly report-only arm outside Q108/Q114/Q109.b/Q105.b, any retry on a prerender test.
6. Owner decisions are not yours to reopen. List separately, as new questions with a recommended answer each (next free label), anything where two answers conflict (known: Q118 deferral versus Q128 slices; Q124 green nightly versus Q118 known arm I LO rate; "never stale" versus nothing held at +150) or where the code needs a decision nobody gave.

Return `{verdict:'PASS'|'BLOCKS', blockers:[{id, lens, why, needed}], reReview:[lens], notVerified:[...], ownerQuestions:[...], coverageTable:[...]}`. BLOCKS re-runs only the listed lenses plus lens 4 on any new test.

## E. Not checked by this advisor

The diff itself was not read line by line (time limit); checklist items citing guidance 1-20 rest on those advisors' findings and may already be fixed at the current head, so reviewers must confirm against ${HEAD} before reporting them. Prompt lengths were not word-counted mechanically; lens 4 and the critic are near the 400-word limit.
