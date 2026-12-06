# 38 repo hygiene: what the B1 branch must not ship to main as is

Read at branch head b7c1515 against origin/main (138 files, +14921). Builds on 19-docs-pr (its keep/delete table for
docs/design/29-b1 stands; I do not repeat its reasons) and 11-security. New here: the scan results per area, the
dangling references a delete creates, the tools, and one exact order of work.

## 0. Scan result in one paragraph

Every privacy or process hit in the diff is inside `docs/design/29-b1/`. Outside that folder the added lines are clean:
no `/tmp/claude-0`, `/root`, `/home/user/wt`, session uuid, workflow id, artifact or session link, model name, or
e-mail (the one `/home/user/ordo` hit, e2e/ports.test.ts:83, is a pre-existing test string). No committer's name token
appears in added lines. No presentation file name appears (all `.key`/`.pptx` hits are code fields like `job.key`,
`sl.pptx`). No `.bak/.orig/.rej/.log/~` file is in the tree. The three data files (notes/D-hub-go-cpu.jsonl,
phase0-summary-2048.txt, -4032.txt) hold numbers only, no path or host. I cannot prove a deck title or slide text is
absent from the prose files (I do not know the names); that is a reason to delete the transcript-like files, not to
grep them harder.

So: deleting or reshaping `docs/design/29-b1/` clears every finding at once. Nothing else needs a scrub.

## 1. Ranked problems

1. BLOCKER, privacy: `docs/design/29-b1/recovered-history.md` is a session transcript: private artifact link at :580,
   model names on 4 lines, 22 lines of scratchpad//root paths/workflow ids, 17 lines of raw tool-call JSON. Delete.
2. BLOCKER, rule "name no model": `rebuild-plan.md:312` names one. `recovered-history.md` 4 lines. Nowhere else
   (the other "claude" hits are the branch name `claude/gallant-cray-w126y8`, which also goes when notes are reshaped:
   notes/*.md line 3 or 4, rebuild-plan.md:75 and :310).
3. BLOCKER, self-reference: `docs/design/29-b1/guidance/` (20 files, about 290 KB) is advisor output committed to the
   branch. guidance/11-security.md:15 and 19-docs-pr.md quote the artifact link prefix and the private paths while
   reporting them; guidance/20-orchestration.md has 8 path/journal lines. These are process notes, not design. Delete
   the whole folder; do not add this round's guidance (21 and up) to the branch at all.
4. HIGH, stale tool: `tools/b1-phase0/instrument.patch` no longer applies at b7c1515 (`git apply --check` against the
   branch tree fails; it patches apps/output/src/link-core.ts and render.worker.ts, both changed since). The spec and
   summariser depend on it. Unlike tools/mutations there is no test that keeps it applicable. Shipping it means
   shipping a tool that cannot run. Drop the four files (see 3).
5. HIGH, self-declared temporary: `docs/b1-contracts.md` line 1 says "(temporary; T0, deleted at Integrate)". It is
   read by `apps/output/src/bounds.test.ts:25` and patched by `tools/mutations/m21b.patch`, and cited in comments at
   bounds.test.ts:9,23,66,75, apps/output/src/picture-contract.ts:3, picture-decode.ts:16,
   picture-fakes.test-util.ts:21, packages/renderer/src/picture-contract.ts:3. Removing it is a 3-part change (see 4).
6. MEDIUM, dead weight: `docs/design/29-b1/flip.patch` still applies at b7c1515 and `PRERENDER_ON` is still `false`
   (packages/domain/src/prerender.ts:43): the flip has not happened. Apply it as a commit, then delete the file in the
   same commit. A patch file in docs/ for a change that is in the tree is noise; one for a change that is NOT in the
   tree means the release is not done.
7. MEDIUM, dangling references after the delete. These lines cite `docs/design/29-b1/rebuild-plan.md`:
   e2e/ports.ts:300, e2e/ports.test.ts:162, tools/mutate.mjs:2, tools/mutate.test.ts:8 ("rebuild plan section 6"),
   docs/b1-contracts.md:5, tools/b1-phase0/measure.spec.ts:13, summarise.mjs:1. Repoint to design/23 (gate and
   mutation rule) or design/29 §1.6, or drop the clause.
8. LOW, process words in shipped text. Mutation headers and code comments speak of tracks and rounds a reader on main
   cannot look up: a17 "plan m17", c2a "Q105.a undone", e1 "round 8's lax Q109 reading", e9 "round 7's arm N hang",
   m2 "main's stack", t0a "before Track A", picture-fakes.test-util.ts:21 "written by T0". Q-numbers are fine IF the
   ADR lists them (19 proposes ADR 0017); "round N", "Track X", "T0", "plan mNN" are not. Reword to the behaviour.

## 2. Repo conventions I checked

- docs/design/ on main is numbered single files (10..30) plus ONE asset folder, `28-mobile/` (10 PNGs that
  28-mobile.md shows). No release folder, no plan, no notes folder exists for any earlier release.
- There is no CHANGELOG. Release record = docs/milestones.md + ADRs (docs/adr/0001..0016) + dated
  `docs/review-YYYY-MM-DD*.md`. docs/design/24-repo-conventions.md:108: a deviation from a design doc is a new ADR
  plus the design edit in the same PR.
- Main already tolerates the phrase "scratchpad m9/..." as a provenance pointer (design/27 :862, :1729, :1764, :3149)
  and one absolute path (design/14:104, `<session tmp>`, pre-existing, not from this branch). So a relative
  "scratchpad" mention is within convention; absolute session paths are not. Fix design/14:104 while there (19 says
  the same).
- vitest.config.ts:9 runs `tools/**/*.test.ts`, so tools/mutate.test.ts is in the unit run and keeps every mutation
  patch applicable: all 34 apply at b7c1515. That is a real, maintained gate.

## 3. Keep / move / drop

| Path                                                                                   | Verdict               | Exact action                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| docs/design/29-b1/recovered-history.md                                                 | DROP                  | no extract                                                                                                                                                                                                                                                                                                                                    |
| docs/design/29-b1/guidance/* (20)                                                      | DROP                  | no extract; findings already live in code, tests, design docs                                                                                                                                                                                                                                                                                 |
| docs/design/29-b1/recovered-knowledge.md                                               | DROP                  | after its owner-answer list is in the ADR (19)                                                                                                                                                                                                                                                                                                |
| docs/design/29-b1/rebuild-plan.md                                                      | DROP                  | gate rule + mutation table -> design/23; owner answers -> ADR 0017 (19)                                                                                                                                                                                                                                                                       |
| docs/design/29-b1/flip.patch                                                           | APPLY then DROP       | one commit                                                                                                                                                                                                                                                                                                                                    |
| docs/design/29-b1/notes/A, B, C2, D, E-helpers, T0 .md                                 | DROP                  | lift only measured figures that a design doc cites                                                                                                                                                                                                                                                                                            |
| notes/phase0.md + phase0-summary-2048.txt, -4032.txt, D-hub-go-cpu.jsonl               | KEEP, MOVE            | to `docs/design/29-prerender/` (asset folder beside 29-prerender-and-limits.md, same pattern as 28-mobile/): `phase0.md`, the two `.txt`, `hub-go-cpu.jsonl`. Strip line 3-4 of phase0.md (worktree, branch, base hash wording -> "measured on main 4c712d2 plus the measurement patch"). Link it from design/29 where the figures are quoted |
| docs/b1-contracts.md                                                                   | MOVE table, DROP file | see 4                                                                                                                                                                                                                                                                                                                                         |
| tools/b1-phase0/* (4 files)                                                            | DROP                  | patch is stale; phase0.md keeps the method in prose. If the orchestrator wants it rerunnable, the price is: refresh the patch AND add an applies-check like mutate.test.ts. Not worth it for a one-off baseline                                                                                                                               |
| tools/b1/hub-go-cpu.ts, hub-go-cpu-matrix.sh                                           | KEEP, RENAME          | it runs against shipped hub code with no patch, and produced the kept .jsonl. Move to `tools/hub-go-cpu/` (repo tools are named by purpose: soak, image-smoke, pptx-fidelity; none by release). Update the two usage lines (hub-go-cpu.ts:10, matrix.sh:5,7). One line in design/23 saying it is manual, not CI                               |
| tools/mutate.mjs, mutate.test.ts, tools/mutations/* (34, 30 KB)                        | KEEP                  | wired: package.json:19 `pnpm mutate`, design/23:554, vitest. Reword headers per 1.8; fix mutate.mjs:2 and mutate.test.ts:8                                                                                                                                                                                                                    |
| e2e/causalcheck, flipring, memsample, ranktest, reportonly (+tests), prerender-seed.ts | KEEP                  | product test code                                                                                                                                                                                                                                                                                                                             |
| .github/workflows/nightly.yml                                                          | KEEP                  | names no tools/b1 path                                                                                                                                                                                                                                                                                                                        |
| new src and tests under apps/, packages/                                               | KEEP                  | only comment rewording per 1.7, 1.8                                                                                                                                                                                                                                                                                                           |

Result: `docs/design/29-b1/` does not exist on main. Net removal about 560 KB of text.

If the owner wants a record of the rebuild kept, the convention-fitting form is one dated file,
`docs/review-2026-12-0X-b1.md`, written fresh (what was lost, what was recovered verbatim, what was re-derived, the
measured results), not the raw plan. 19's PR-body section already holds that content; it can be the same text.

## 4. Removing docs/b1-contracts.md without breaking the gate (exact steps, one commit)

1. Move the constant table (keep its exact row format) into design/29 §1.6 inside or right after the `<!-- b1:chain -->`
   block (19 proposes the same place).
2. apps/output/src/bounds.test.ts:25: read `docs/design/29-prerender-and-limits.md` and cut the table by markers
   (e.g. `<!-- b1:constants -->` ... `<!-- /b1:constants -->`) so prose elsewhere in a 29 that large cannot match;
   fix the strings at :9, :23, :66, :75.
3. Regenerate `tools/mutations/m21b.patch` against the new file (header line 1 and the diff at :4-7); otherwise
   tools/mutate.test.ts "applies to the code as it stands" goes red, which is the check doing its job.
4. Run `pnpm mutate m21 -- <bounds test>` and `pnpm mutate m21b -- ...`: both must still be red, and the plain run green.
5. Fix the four comment references (1.5). The "Files / Owner after T0" and "Ownership" sections of the contracts file
   are process: drop them; the message types are documented by the code.

## 5. Order of work and a final check

Order: (a) apply flip.patch; (b) step 4; (c) move phase0 data and hub-go-cpu tool; (d) write ADR + design/23 extracts
(19); (e) `git rm -r docs/design/29-b1 tools/b1-phase0 docs/b1-contracts.md`; (f) repoint comments; (g) run the check.
Do (e) late so tracks can still read the plan, but before APP_VERSION 0.13.0, which is the last commit.

Check to run on the final tree (expect no output from each):

    git grep -nE '29-b1|b1-contracts|b1-phase0|tools/b1/|rebuild.plan|recovered-' -- .
    git diff origin/main...HEAD | grep -E '^\+' | grep -E '/tmp/claude|/root/|/home/user/wt|claude\.ai/(artifact|code)|session_0|wf_[0-9a-f]{6}|toolu_'
    git diff origin/main...HEAD | grep -E '^\+' | grep -iwE "$MODEL_WORDS"   # MODEL_WORDS: the AI model family names (kept out of tracked files)
    git diff origin/main...HEAD | grep -E '^\+' | grep -E "Track [A-E]\b|round [0-9]|\bT0\b|claude/gallant"

Squash note: with one PR (Q122) squash-merged, the deleted files leave main's history entirely, but they stay
readable on the remote branch and in the PR's commit list until the branch is deleted. Because recovered-history.md
carries a private link, delete the remote branch after merge; do not paste any of its text into the PR body. The
commit trailers (Co-Authored-By, Claude-Session) are the only place a session link belongs; a squash commit message
assembled by the host concatenates all 50-odd trailers, so edit the squash message down to one pair.
