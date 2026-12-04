# 19. Documentation and the final PR (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 = 38ee080 (54 commits over main 4c712d2), 2026-12-04 00:40Z.
State at that head: `PRERENDER_ON = false` (packages/domain/src/prerender.ts:43), `APP_VERSION = '0.12.5'`, no open PR,
no check runs on the head. Not verified: anything on worktrees (untouched), C1 (not on the branch yet), CI.

## A. Ranked actions

### 1. BLOCKER: a model name and session internals are in tracked docs

"No model names except in commit trailers" is broken in the tree (not in commit messages):
- `docs/design/29-b1/rebuild-plan.md:312` ("Workers for the rebuild run <model> at medium effort").
- `docs/design/29-b1/recovered-history.md`: 4 lines with model names (e.g. :108), 18 lines with scratchpad paths or
  workflow ids; it is a raw session transcript (68 KB), and it quotes the privacy rule itself (:695).
- `recovered-knowledge.md` 6 lines, every `notes/*.md` line 3, `phase0.md`, and `docs/design/14-output-renderer.md:104`
  (already on main) carry `/tmp/claude-0/...` or `/home/user/wt/...` paths.
  Fix by the trim in item 3, and delete line 312 whatever else is kept. Main merges by squash (`(#65)` subjects), so the
  tree at the head is what lands; the branch history does not need rewriting.
  Private decks: I found no deck file name in docs/design/29-b1 or docs/b1-contracts.md (the only `.pptx` hits are the
  `sl.pptx?.class` field), and "sermon" appears only as the rule text and in pre-existing synthetic e2e fixtures. A grep
  cannot prove a deck title or slide text is absent from recovered-history.md: one more reason to delete that file.

### 2. BLOCKER: design/24 requires an ADR for a deviation, in the same PR

design/24:108: "Any deviation from a design document is made in the same PR as a new ADR plus an edit to the design
doc." B1 replaces design/29 §1.6's chain (the block says so itself). Last ADR is 0016. Add
`docs/adr/0017-b1-picture-chain.md` + a row in `docs/adr/README.md`: context (round 8, 2-CPU LibreOffice hub),
decision (the chain: 1920 cap and upscale, 1080 default, fallback at the GO, first ready wins, 150 ms give-up on a
monotonic clock, per-cue stand-in, no-progress watchdog 120/400, one switch for all hubs), the owner decision table
(section C below, verbatim ids), consequences (section D). This ADR is the durable home of the owner answers, so the
plan file can go.

### 3. What stays in the repo (docs/design/29-b1/ and docs/b1-contracts.md)

Squash merge drops branch history once the branch is deleted, so anything worth keeping must be in the tree or the PR
body. Commit 2ef843f already labels the folder "work in progress, not the release text". Recommended end state:

| File                                                                            | Action                                                                                                                                                   | Why                                                                        |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `recovered-history.md` (68 KB)                                                  | DELETE                                                                                                                                                   | raw transcript, model names, scratchpad paths, privacy risk                |
| `recovered-knowledge.md`                                                        | DELETE after its Q104-Q119 list is in ADR 0017                                                                                                           | session summary, superseded                                                |
| `rebuild-plan.md` (67 KB)                                                       | DELETE; move §5 gate rule (CI + nightly + local, retries 0, stop rule, 3/N statistics) and §6 mutation table into design/23; owner answers into ADR 0017 | plan, not design; has line 312                                             |
| `flip.patch`                                                                    | DELETE once applied (it edits design/11, 12, 29, prerender.ts and its test)                                                                              | applied patch is dead weight                                               |
| `notes/A,B,C2,D,E-helpers,T0.md`                                                | DELETE; lift each file's "open items" into design/29 "B1: known limits and what comes next"                                                              | worktree paths, track logistics                                            |
| `notes/phase0.md`, `phase0-summary-2048.txt`, `-4032.txt`, `D-hub-go-cpu.jsonl` | KEEP (as `docs/design/29-b1/phase0.md` + data), strip the scratchpad and worktree paths                                                                  | the measured basis of Q123/Q125/Q128 numbers; `tools/b1-phase0/*` cites it |
| `docs/b1-contracts.md`                                                          | DELETE as its own header says ("temporary; deleted at Integrate"), but see below                                                                         |                                                                            |

Deleting is not free. These read or cite the files and must change in the same commit:
- `apps/output/src/bounds.test.ts:23-75` READS `docs/b1-contracts.md`'s constant table, and :15-19 reads design/29's
  `<!-- b1:chain -->` block. Move the constant table into design/29 (inside or right after the chain block) or
  design/14, repoint the test, and keep the markers. Any rewording of the chain block must keep the pinned figures
  (150, 183.3, 120/400, 1920) or the test goes red.
- `tools/mutations/m21b.patch` patches `docs/b1-contracts.md`: regenerate it against the new home;
  `tools/mutate.test.ts` checks every committed patch still applies.
- Comment references to fix: `.github/workflows/nightly.yml:11`, `e2e/ports.ts:300`, `e2e/ports.test.ts:162`,
  `e2e/causalcheck.ts`, `flipring.ts`, `memsample.ts`, `reportonly.ts`, `tools/mutate.mjs:2`, `tools/mutate.test.ts:8`,
  `tools/b1-phase0/measure.spec.ts:13`, `summarise.mjs:1`, `apps/output/src/picture-contract.ts:3`,
  `picture-decode.ts:16`, `picture-fakes.test-util.ts:21`, `packages/renderer/src/picture-contract.ts:3`. Point them
  at design/29 §1.6, design/23 or ADR 0017. Final check: `git grep -nE 'b1-contracts|29-b1|rebuild.plan'` returns
  only the kept phase0 files.
  If the orchestrator prefers to keep the plan as a record (the repo does keep dated `docs/review-*.md`), the minimum is
  still: delete recovered-history.md, flip.patch and line 312, and strip the paths.

### 4. design/29 chain block is behind the 2026-12-04 answers

`docs/design/29-prerender-and-limits.md:653-679` cites "Q104-Q119, Q123 and Q127" only. Edits needed:
- Step 4 says "no heartbeat for 120 ms, or a job past 400 ms". Q128.a: both count only time with NO progress (no
  heartbeat, no decode settle, no slice end); draw and prepare slices are capped at 50 ms.
- Step 3 "Stand-in": Q129.a: the asset worker sends each armed and live cue's stand-in bitmap (text and colours, no
  photos) with the arm; the render worker holds it per layer (about two 1080 bitmaps); the +150 flip and the stall
  flip show that bitmap.
- Q125 (a)+(b): the next cue stays armed and warm; a jump to an unprepared photo-heavy cue shows the stand-in at
  +150 ms and the full slide about 0.6-1.3 s later on a 2-CPU LibreOffice hub. Not in the block today.
- "4K alarms go to Diagnostics" should carry the Q105.d reading (timing alarms of a screen above 1080, within the
  relaxed 4K ceiling, go to Diagnostics; 1080 bounds keep the banner), and say it is the orchestrator's reading.
- Q120/QD1/QD2 belong in §1.11 (switch): one switch for every hub, VM demo and shell-started hub included; the
  `?hub=legacy` service-worker demo stays off; no bake in the demo, heavy slides go live with W33.
- :678 ends "listed in the release notes". There is no release-notes file (item 6): write "in the pull request's
  description" or name the ADR.
- :690 is fine. §1.7's fill order text still mentions "wider both" nowhere else; re-read §1.7/§1.8 for 3840 rows once
  C1 lands.
- Add a short "B1: known limits and what comes next" list (banded picture draws / 4 strips; persistent canvas; 3840
  bake; lazy picture card and strip slot, Q99.a "next release's first item"; venue GPU run, Q109.b).

### 5. Other design docs that the flip makes false

- design/10:93 "being built behind `PRERENDER_ON`" -> on since 0.13.0.
- design/13:122-123 "nothing sends them while `PRERENDER_ON` is false" -> past tense; if C1 adds or changes any
  message in `packages/protocol/src/index.ts`, the "Pre-render messages" list too.
- design/14: worker table and Supervision (:15, :33-34, :115) know only the 250 ms / 5 s asset-worker supervisor. Add
  the picture watchdog (120/400, no progress, replace the worker, resend only the live cue), the named decode pools,
  the per-layer stand-in slot, the flip ring, the WebGPU composite scale, and the 1920x1080 default with
  `?res=3840x2160` and test-only `?picture=off`. Remove the scratchpad path at :104 while there.
- design/27:54 "at each output's device resolution" and :102 -> outputs draw at 1920x1080 by default (Q105.a).
- design/11 and design/12: covered by flip.patch (check they still apply after C1).
- design/15: Diagnostics now receives the above-1080 timing alarms (Q105.d).
- design/26 (demo): VM hub follows the switch, legacy hub off, W33 line, no bake (Q120, QD1, QD2).
- design/22 CI list (:138-146): add the Nightly workflow. design/23 is already updated (CI table, Nightly, helpers);
  it should receive the gate rule and mutation table from the plan.
- docs/milestones.md: one line for B1 at 0.13.0 if milestones are tracked there; docs/README.md needs no row unless a
  `29-b1/` phase0 file is kept (then mention under design/29).

### 6. Changelog / release notes convention (found)

- There is NO CHANGELOG file. design/22:145 says a `vX.Y.Z` tag creates a GitHub release "with the changelog", but
  the only release is `shell-latest`; no version tags are in use.
- The de facto ledger is the comment block in `packages/protocol/src/version.test.ts`: one paragraph per
  APP_VERSION saying what changed and why a stale tab must reload. The 0.13.0 bump commit must add one ("0.13.0 for
  B1, Pictures on: ..., that pull request's one bump, its last commit").
- Release notes otherwise = the PR description (design/24:69 also requires bundle numbers there when the baseline
  is re-recorded).

### 7. Digest rules to state in the PR

- `packages/protocol/src/version.test.ts` fingerprints 11 SHARED files (live-state, domain chart/content/cues/live/
  schemas/three-names, protocol index.ts, renderer plan.ts). On the branch so far only `packages/domain/src/goLive.ts`
  changed in domain/protocol, which is NOT shared, and flip.patch touches `prerender.ts`, also not shared: the digest
  is unchanged at 38ee080. The bump is still required (meaning changes: screens show pictures). If C1 or Integrate
  touches a shared file, the integrator records the merged digest once, after the last merge. PR sentence: "digest
  unchanged / re-recorded at 0.13.0 because <file>".
- `packages/renderer/src/prerender-version.test.ts` (drawing sources -> `PRERENDER_VERSION`, design/29:300-306): Track
  A changed renderer code; notes/A.md says the Canvas 2D scale was held back for this digest. PR must say whether
  `PRERENDER_VERSION` or `FALLBACK_FACES_DIGEST` moved; if it moved, stored pictures are re-made after upgrade.
- `tools/bundle-baseline.json`: state output and operator bundle numbers against the 8 % budget; Q99.a (operator
  bundle lands as is) and Q126 (not asked: say whether it triggered).
- APP_VERSION 0.13.0 is the LAST commit (Q122), after docs and trim.

### 8. Commit messages on the branch: clean

All 54 commits: author `Claude <noreply@anthropic.com>`, exactly one `Co-Authored-By` and one `Claude-Session`
trailer each, same session. No model name in any subject or body outside the trailer (0 hits). Two notes:
- New commits from this session must use this session's attribution trailer, not copy the older commits' one.
- Style: design/24:110 asks for `area: imperative summary`; the branch uses `feat(output):`, `test(e2e):`, `docs:`,
  as main's recent commits do. Fine. Squash title suggestion: `feat(output): B1 "Pictures on" (0.13.0)`. Before
  merging, read the squash message GitHub proposes (54 concatenated bodies) and replace it with the PR summary plus
  one trailer pair.

### 9. Nightly evidence: say exactly what ran

nightly.yml is not on main, so `workflow_dispatch` on the branch generally cannot be used (owner answer under Q122).
The file has a `pull_request` trigger with `paths`; path filters compare the whole PR diff, so every push to the PR
runs it (the concurrency group cancels the older run), up to 120 min per hub job. The PR must say "Nightly ran as a
pull_request run at <final head sha>", link the run, and not call it a dispatch. The final head is the bump commit:
wait for that run, not an earlier one. Also read each shard's `e2e-report-<n>.json` artifact: a prerender test that
passed on retry is a gate failure (design/23).

## B. PR body skeleton (matches the house style of PR #63: Summary / Tests / Not verified)

```
feat(output): B1 "Pictures on" (0.13.0)

## Summary
Audience screens show the pre-rendered picture of a heavy slide. `PRERENDER_ON` is true for every hub (one switch).
[3-5 bullets: picture path and 1920 cap; fallback started at the GO, first ready shown, never a stale cue; give-up
150 ms after the link received the GO (monotonic), stand-in then full slide; asset-worker watchdog; outputs default
to 1920x1080.]

## Behaviour a venue will notice
- Outputs draw at 1920x1080 whatever the display (`?res=3840x2160` keeps 4K); a wider window upscales the 1920 picture.
- A jump to a cue that was not prepared, photo-heavy: its stand-in (text and colours, no photos) at +150 ms, the
  full slide about 0.6-1.3 s later on a 2-CPU hub with LibreOffice.
- Timing alarms of a screen above 1080 appear in Diagnostics, not the live banner.
- Demo: the VM hub has pictures on (no bake; heavy slides show the W33 line); `?hub=legacy` stays off.
- Open tabs reload (APP_VERSION 0.13.0).

## Owner decisions applied
[table from section C: id, decision, where built, test or arm that holds it]

## Known limitations (shipped by decision)
[section D]

## Rebuilt after the lost branch
[section E]

## Evidence at <final head sha>
- CI: [run link]; every job green; e2e shards N and N tests, none passed on a retry (JSON reports read).
- Nightly (pull_request run, retries 0, both hub jobs): [run link]; arm I LibreOffice: k of n, each failure's cause.
- Local gate (retries 0, taskset 0,1 for the LibreOffice hub): per arm "runs / failures":
  H LO x30, L LO x30, I LO x30 (k/30, all of the Q118 form, k <= 5), P1 x10 per hub, H/L/I no-LO x15, J/K with and
  without `?picture=off`, M, N both hubs, 3840 rows (blocking no-LO; report-only LO with deadline outcome printed),
  WebGPU SwiftShader report-only, ring dropped = 0 everywhere, S1 residue per arm.
- Mutations: n of n red (`pnpm mutate`), list.
- Unit counts (exact), lint, typecheck, build, bundle numbers vs baseline, goldens in the pinned container only.
- Digests: shared-source digest [unchanged|re-recorded]; PRERENDER_VERSION [unchanged|bumped].
- pptx-media.spec.ts:133 under load: head vs main rates (pre-existing flake, not fixed here).

## Not verified
- No run on a real GPU (WebGPU only on SwiftShader); a venue GPU run is wanted (Q109.b).
- nightly.yml has never run on main's schedule; workflow_dispatch untested until merged.
- [anything the gate skipped or ran fewer times than the plan says, with the number actually run]

## Docs
ADR 0017; design/29 §1.6 and §1.11; design/10, 11, 12, 13, 14, 15, 22, 23, 26, 27; work notes removed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```
Fill counts only from logs of the final head. A number from an earlier head is labelled with its sha.

## C. Owner decisions to list (every id; "lost text" marked)

| Id            | Decision                                                                                                                                                                                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q98.a         | arms E and H judge over about 5 interleaved windows per arm, medians, every limit kept (recovered)                                                                                                                                                                                                                                                                                    |
| Q99.a         | operator bundle lands as is; lazy picture card and strip slot is the next release's first item (recovered)                                                                                                                                                                                                                                                                            |
| Q100.a        | fix the cause of late flips; arm E compares medians against pooled no-picture windows (recovered)                                                                                                                                                                                                                                                                                     |
| Q101.b        | arm E is @nightly (recovered)                                                                                                                                                                                                                                                                                                                                                         |
| Q102.a        | arm E: one-sided Mann-Whitney, <= 1 % false alarms, about 15 windows a side, A/A and power checks (recovered)                                                                                                                                                                                                                                                                         |
| Q103.a        | every GO's flip delay judged by that rank test; per-window gate only if power is lacking (recovered)                                                                                                                                                                                                                                                                                  |
| Q104          | correct at every size; screens are 1920x1080, the operator computer is 4K                                                                                                                                                                                                                                                                                                             |
| Q105.a-h      | outputs default to 1080 with the `?res` override; arm E at 1080, non-blocking, plus E4k FYI; 3840 bake later; 50 ms bounds gate at 1080, relaxed ceiling at 4K; 4K alarms to Diagnostics (Q105.d is the orchestrator's reading of recovered text: say so); operator-at-4K checks; import sizes unchanged. Only 7 items survive for 8 letters: say the letter mapping is not recovered |
| Q106          | pictures above 1920 are upscaled                                                                                                                                                                                                                                                                                                                                                      |
| Q107          | 1080 fallback and race; first ready shown; never a stale cue; a GO waits at most 150 ms                                                                                                                                                                                                                                                                                               |
| Q108          | known gap, ship: 3840 on the 2-CPU LibreOffice hub is report-only for J, K, L                                                                                                                                                                                                                                                                                                         |
| Q109.a / .b   | superseded-unseen is not a lost GO / SwiftShader rapid-GO runs report-only, venue GPU run wanted                                                                                                                                                                                                                                                                                      |
| Q110.c        | cap pictures at 1920                                                                                                                                                                                                                                                                                                                                                                  |
| Q111.a        | real frames                                                                                                                                                                                                                                                                                                                                                                           |
| Q112.a        | subtract the timer's lateness                                                                                                                                                                                                                                                                                                                                                         |
| Q113.a        | arm I skips each window's first live send, printed                                                                                                                                                                                                                                                                                                                                    |
| Q114          | ship, fix later (3840 LibreOffice memory runaway, known)                                                                                                                                                                                                                                                                                                                              |
| Q115.a        | causal check for arm I                                                                                                                                                                                                                                                                                                                                                                |
| Q116.a        | record the give-up timer's own lateness; bound 183.3 unchanged                                                                                                                                                                                                                                                                                                                        |
| Q117          | arm I max-vs-max printed only; pictureBlockedMs causal form stays blocking                                                                                                                                                                                                                                                                                                            |
| Q118          | ship, strips later; rule unchanged and blocking                                                                                                                                                                                                                                                                                                                                       |
| Q119          | fallback starts at the GO when the probe says the picture is not ready                                                                                                                                                                                                                                                                                                                |
| Q120          | one switch for all hubs, VM demo and shell hub included                                                                                                                                                                                                                                                                                                                               |
| Q121          | answered by recovery of Q98-Q103: none governs the chain, 4K size, switch or defaults                                                                                                                                                                                                                                                                                                 |
| Q122          | one PR, 0.13.0, bump as last commit                                                                                                                                                                                                                                                                                                                                                   |
| Q123.a        | watchdog 120 ms / 400 ms; stand-in about 450 ms after a stall; may exceed 150 ms                                                                                                                                                                                                                                                                                                      |
| Q124.a        | LibreOffice-hub H and I are @nightly at retries 0; no-LO variants in PR CI                                                                                                                                                                                                                                                                                                            |
| Q125 (a)+(b)  | next cue stays armed and warm; unprepared jump shows the stand-in at +150 ms; Q119 unchanged                                                                                                                                                                                                                                                                                          |
| Q126          | not asked (state whether the bundle budget triggered it)                                                                                                                                                                                                                                                                                                                              |
| Q127.a        | monotonic clock for the 150 ms and the timer lateness; Date.now only in the trace (amends Q116's wording)                                                                                                                                                                                                                                                                             |
| Q128.a        | watchdog counts only time with no progress; slices capped at 50 ms                                                                                                                                                                                                                                                                                                                    |
| Q129.a        | per-cue stand-in bitmap sent with the arm, kept per layer                                                                                                                                                                                                                                                                                                                             |
| QD1.a / QD2.a | `?hub=legacy` demo stays off / no bake in the demo, W33 line                                                                                                                                                                                                                                                                                                                          |

Check the Q113-Q115 wording against recovered-knowledge.md:150-152 before pasting; I read those lines only as short
answers.

## D. Known limitations to state, each with cause, rate, evidence

1. Q118: arm I on the 2-CPU LibreOffice hub fails about 1 run in 10-14: the causal rule correctly flags a real
   picture-held wait. Rule unchanged and blocking, not re-run until green; arm I blocks on the no-LO hub; banded
   picture draws come after B1. Give k/30 from the gate and the nightly run, with each failure's cause.
2. Q125/Q129: unprepared jump to a photo-heavy cue: stand-in at +150 ms, full slide 0.6-1.3 s later (2-CPU LO hub).
3. Q108/Q114: 3840 on the 2-CPU LibreOffice hub is report-only for J, K, L; memory runaway there is known and
   shipped; print the hard-deadline outcome.
4. Q123: the stalled-worker path may exceed the 150 ms first-draw bound (about 450 ms).
5. Rapid GOs on that hub can leave a cue drawn only by its fallback (S1 residue), printed per arm (design/29:677).
6. Q109.b: no real-GPU run. 7. Arm E prints and does not gate (Q105.b). 8. Arm H: state the round-8 defect
   (126/188/270 ms late, 3 of 7) and the measured result now. 9. Q99.a operator bundle. 10. pptx-media flake
   pre-exists on main.

## E. "Rebuilt after the lost branch" section

State plainly: the first B1 branch was lost with its container; this PR is a rebuild from recovered notes. List
(a) what was recovered verbatim (Q98-Q103 text, briefs), (b) what was re-derived (Q105 letters, the Q105.d reading),
(c) every assertion or bound reconstructed from memory of the old tests, with the test name, and (d) round-8 numbers
quoted from notes that were not re-measured. Phase 0 numbers were measured anew on 14a1c07 (2026-12-03).

## F. Order of the last commits

1 apply flip (code + design/11, 12, 29) -> 2 docs sync (items 4, 5) + ADR 0017 -> 3 trim (item 3) with bounds.test.ts,
m21b.patch and comment repointing; `pnpm lint` (biome formats markdown), `pnpm test` -> 4 gate at that head ->
5 `chore: bump APP_VERSION to 0.13.0` with the version.test.ts paragraph, last -> CI + nightly PR run on that sha ->
PR body filled from those logs.
