# 28 - Opening, driving and merging the one PR (Q122): advisor guidance

Read at branch head b7c1515 (58 ahead, 0 behind origin/main 4c712d2), 2026-12-04 00:44-00:50Z. Builds on 16-ci.md
and 19-docs-pr.md; body text, docs trim and workflow fixes are theirs and not repeated. Nothing was written to
GitHub. Not tested: any POST/PUT/PATCH below (shapes are the REST API's; the ccr routes are quoted from the
proxy's own route list).

## Facts checked with `gh api` (repo vrwarp/ordo, public)

- Token permissions: admin/maintain/push all true. It can open and merge.
- No PR is open for the branch. `pulls?head=vrwarp:claude/gallant-cray-w126y8&state=all` lists the six earlier
  wave PRs of the SAME branch name (#1, #23, #27, #29, #40, #47), all closed: always add `state=open`.
- main: NO branch protection (404 "Branch not protected"), NO rulesets (`rules/branches/main` = []). So there are
  no required checks, no required review, no "up to date" rule: nothing on GitHub stops a merge on red. The gate
  is ours alone.
- Repo settings: merge commit, squash and rebase all allowed; `allow_auto_merge: false` (the ccr `auto_merge`
  route cannot be used; do not try); `delete_branch_on_merge: false`; `allow_update_branch: false`.
- No PR template, no CODEOWNERS, no CONTRIBUTING in `.github/` (only `workflows/`). House body style is PR #63/#65
  (Summary / Testing / "first runs for real after merge"), as 19-docs-pr.md section B already uses.
- CORRECTION to 19-docs-pr.md item 1 ("main merges by squash"): the small feature PRs are squashed (one parent,
  `(#65)` subject), but every wave PR from THIS branch was merged with a MERGE COMMIT by the owner's account:
  #27 (117 commits), #29 (187), #40 (207), #47 (151, merge 15df519 "Merge pull request #47 from
  vrwarp/claude/gallant-cray-w126y8", two parents). See item 2.
- Workflows a PR from this branch starts: CI (7 jobs), PR Preview (Cloudflare Pages; deploys the demo and posts
  one bot comment), Docker build (dry run), Shell build (only if apps/shell/**, its workflow file or
  pnpm-lock.yaml is in the PR diff), and Nightly (2 jobs) once nightly.yml is in the diff (it is).
  A merge to main then starts: CI on main, Docker publish (pushes the hub image), GitHub Pages demo deploy, Shell
  build + the rolling `shell-latest` release if apps/shell changed. Merging IS publishing; there is no tag step
  (no `v*` tag or release exists; only `shell-latest`).
- CI wall time on #65: 35 min (03:28 -> 04:02). #47's first PR run failed, the second passed; the release PRs have
  needed more than one run before.
- Check-run names on main today (the seven CI ones are what "CI green" means):
  `Lint, types, unit tests, build`, `End-to-end (shard 1 of 2)`, `End-to-end (shard 2 of 2)`,
  `End-to-end, phones and Android tablet`, `End-to-end, Electron shell`, `Goldens (pinned container)`,
  `Fidelity ratchets (ProPresenter 7, golden-pptx census)`; plus `deploy` (PR preview), `build` (docker dry run),
  `Windows x64 (unsigned zip)` (shell). Nightly adds `Picture arms @nightly (lo)` and `Picture arms @nightly (no-lo)`.
  If the shards go to 3 (16-ci.md item 7) the e2e names change; the script below takes names from a list, edit it.

## Ranked guidance

### 1. Open the PR as a DRAFT early, but not before the two nightly specs exist; use ci.yml dispatch until then

Why early: (a) per-shard minutes on a real runner are needed before the gate (16-ci.md item 7) and only a PR run
gives them for the PR's own ci.yml; (b) it is the only way to learn whether the `pull_request` Nightly run starts
at all, 2 hours before it matters instead of at the end; (c) `subscribe_pr_activity` then delivers check results
as events; (d) `refs/pull/N/head` is one more server-side ref of the work.
Why not today: Nightly fails in its list step until `e2e/prerender-lo.spec.ts` and `e2e/prerender.spec.ts` exist
with a `@nightly` test (16-ci.md item 1), so every push would produce two red runs; a failed run mails the account
that triggered it (the owner's). Cloudflare also gets one preview deployment per push.
Scenario -> outcome:
- Draft opened now, 30 pushes before the arms land -> 30 x (11 jobs started, most cancelled, 2 failed) and up to
  30 failure mails; nothing learned.
- Draft opened when Track E's first arms are in and local lint/typecheck/unit are green -> first run gives shard
  minutes, proves the Nightly trigger, shows the preview with pictures on.
- PR opened only after the local gate -> the first runner evidence arrives when a red result costs a gate tier.
  Until the draft exists, a full CI run at a chosen head needs no PR (ci.yml is on main with workflow_dispatch; the
  run uses the BRANCH's copy of ci.yml):
  gh api -X POST repos/vrwarp/ordo/actions/workflows/ci.yml/dispatches -f ref=claude/gallant-cray-w126y8
  gh api "repos/vrwarp/ordo/actions/runs?branch=claude/gallant-cray-w126y8&event=workflow_dispatch&per_page=3"\
  --jq '.workflow_runs[]|[.id,.status,.conclusion,.head_sha[0:7],.html_url]|@tsv'
  A dispatch run is in group `ci-refs/heads/claude/gallant-cray-w126y8`; PR runs are in `ci-refs/pull/N/merge`. So a
  dispatch run is NOT cancelled by later pushes (only by another dispatch). Keep using it after the PR is open when a
  complete run at a mid-work head is wanted while workers keep pushing. A dispatch run tests the branch head alone,
  not the merge with main: it is progress evidence, never the merge evidence.

Open (title in the wave-PR house form, see #40/#47; body from a file, filled in later by PATCH):
gh api -X POST repos/vrwarp/ordo/pulls -f base=main -f head=claude/gallant-cray-w126y8 -F draft=true\
-f title='B1 "Pictures on" (version 0.13.0): <one line of what a venue gets>'\
-F body=@<scratchpad>/b1r/pr-body.md --jq '[.number,.html_url,.draft,.mergeable_state]|@tsv'
Then `subscribe_pr_activity {owner: vrwarp, repo: ordo, pullNumber: N}` and record N in the plan notes.
The first draft body must already carry: "Draft. Not for merge. Version bump and gate evidence come last", the
sentence that Nightly on this PR is a pull_request run (19-docs-pr.md item 9), and no deck names, no model names,
no scratchpad paths, no workflow ids. Check the body file with
`grep -n -i -E '/tmp/|/home/user|wf_|session_' pr-body.md` plus the model-name list before every POST/PATCH.
Editing the body or title (`PATCH pulls/N`) and marking ready fire `edited` / `ready_for_review`, which are not in
the default pull_request types: they start no run and cancel none. Closing and reopening, or changing the base, DO
start runs: never do either.

### 2. Decide the merge method before the gate: merge commit (precedent) or squash (clean history)

- Merge commit = what #27/#29/#40/#47 did; keeps "the bump is the last commit" visible on main, keeps the mutation
  patches and each step bisectable. Cost: all branch commits land in main's history, including the four
  `docs: B1 advisor guidance` commits and the old versions of docs/design/29-b1/recovered-history.md and
  rebuild-plan.md:312 that name a model and quote session internals. The trim of 19-docs-pr.md item 3 cleans the
  TREE only.
- Squash = one commit on main, those blobs never enter main's history (they stay reachable through the PR's
  commit list on GitHub either way). Cost: "last commit" means nothing on main; a 17k-line single commit.
  Recommendation: merge commit, as the four earlier waves, AND say in the PR's "Docs" section that the branch history
  contains working notes that the tree no longer has. If the owner's "no model names" rule is meant to cover main's
  history, squash is the only route short of rewriting the branch (a force push: not without the owner's word). This
  is the one point here worth one line to the owner; default if unanswered: merge commit.
  Also fix now, tree-side: `tools/b1/hub-go-cpu.ts:197` hard-codes `appVersion: '0.12.5'`; after the bump the hub
  answers `bye version` (apps/hub/src/ws.ts:465). Import APP_VERSION from @ordo/protocol in an ordinary commit
  before the bump, or delete the tool with the trim.

### 3. Push batching once the PR is open (each push cancels up to 11 running jobs)

ci.yml:11-13 and nightly.yml:39-41 cancel in progress per PR. Rules:
- Workers keep the fetch / rebase / push line among themselves (no PR exists yet, or the cost is accepted while it
  is a draft); nobody waits for a draft run unless it was asked for.
- A PR run that is WANTED (shard minutes, first Nightly) = announce a freeze, push once, no push for the run's
  whole length (CI about 35-60 min, Nightly up to 120 + set-up), commit locally meanwhile.
- A cancelled run is not a result: the check-runs list shows `conclusion: cancelled`; never count it green, never
  read it as red.
- A pull_request run does not start while the PR conflicts with main (`mergeable: false`): no checks appear at
  all, which looks like "pending forever". After every push that matters, read
  `gh api repos/vrwarp/ordo/pulls/N --jq '[.head.sha[0:7],.mergeable,.mergeable_state,.draft]|@tsv'`
  (`mergeable: null` = still computing, ask again after some seconds; `dirty` = conflict, go to item 4).
- Re-running a failed job (`POST actions/runs/{id}/rerun-failed-jobs`) is allowed ONLY for a failure proved to be
  outside the code (apt mirror, runner lost, action download, Cloudflare deploy), with the log line quoted in the
  PR. A failed test is never re-run to green (plan section 5 stop rule); a re-run of an arm is rerun-until-green.

### 4. main drifting: merge main in, never rebase; how to treat RECORDED

main moved 8 times in three days at the end of November and five of the last PRs bumped APP_VERSION (0.12.1 to
0.12.5, version.test.ts:79-93), so a moved main with a version conflict is the likely case, not the rare one.
Check before every step that matters (before the gate starts, before the bump, before the merge):
git fetch -q origin main && git rev-list --count HEAD..origin/main && git diff --name-only HEAD...origin/main
- 0 behind -> nothing.
- Behind: `git merge --no-ff origin/main` in ONE worktree (the orchestrator's; workers stop pushing meanwhile),
  never `git rebase origin/main` on the PR branch (it rewrites 58+ pushed commits, needs a force push, detaches
  every worktree in /home/user/wt and the PR's review anchors). The workers' own `git rebase
  origin/claude/gallant-cray-w126y8` of unpushed commits stays as it is: that is not a rebase onto main.
- Conflict at packages/protocol/src/index.ts:7 or version.test.ts:95-97: BEFORE the bump commit take main's
  version (the branch stays at main's version until its one bump: version.test.ts "Main's version kept through
  wave r2b's sub-waves ... merged digest recorded at main's version"), keep both comment paragraphs, then run
  `pnpm --filter @ordo/protocol test -- version` and record the digest it prints, in the merge commit itself.
  Even with no textual conflict the digest can change (main touched a SHARED file): always run that test after a
  main merge. Also rerun typecheck and the unit tests of every package main touched.
- main moves AFTER the bump commit (during the final runs):
  a) main's new commits touch none of the SHARED sources of version.test.ts, none of the files in this PR's diff
  and no workflow -> do not merge main in; merge the PR as it is and state in the PR "CI and Nightly ran on the
  merge with main <old sha>; main has since gained <shas>, disjoint files". Check with
  `comm -12 <(git diff --name-only <old main>..origin/main|sort) <(git diff --name-only origin/main...HEAD|sort)`.
  b) otherwise merge main in. If main published a new version, the resolution keeps 0.13.0 (above main's) with the
  recomputed digest. The merge commit is then the last commit and the bump the last non-merge commit: say so in
  the PR in those words rather than reverting and redoing the bump. All final-head evidence (CI, Nightly, and
  the local gate tiers the merged files can affect) is void and is taken again at the new head.
- Ask the owner, in the draft PR's first lines, to hold other merges to main during the final window, with the
  expected hours. It is cheaper than case b.

### 5. The last commit: `chore: bump APP_VERSION to 0.13.0`

Preconditions at the commit before it: local gate green at that head; 0 behind main; `pnpm lint`, typecheck and
unit green; RECORDED's digest already equal to the current digest at version 0.12.5 (the flip, the Q129 stand-in
message and the contract files will have changed SHARED sources: each track re-records the digest at 0.12.5 as it
lands, the bump only changes the version).
The commit touches exactly two files:
- packages/protocol/src/index.ts:7 -> `export const APP_VERSION = '0.13.0';`
- packages/protocol/src/version.test.ts: `version: '0.13.0'` at :96, digest UNCHANGED (normalize() drops the
  APP_VERSION line, :109), and one comment paragraph above RECORDED in the form of :79-93: "0.13.0 for B1
  'Pictures on' (design/29): <the shared fields and messages a stale client would mis-handle: the prerender
  capability on, the stand-in with the arm, the 1080 default ...>; the one bump of the pull request, its last
  commit." No decision ids that the tree does not explain, no session words.
  Verify before pushing: `pnpm --filter @ordo/protocol test`, `pnpm lint`, and
  `git grep -n -F "'0.12.5'" -- . ':!pnpm-lock.yaml'` shows only history comments (today it also shows
  tools/b1/hub-go-cpu.ts:197, item 2). `git show --stat HEAD` = 2 files. Scenario: the digest line changes in this
  commit -> a shared source changed since the gate head; that is not a bump, stop and find the commit.
  Because the gate ran at the commit before, the PR says "local gate at <sha~1>; the head differs by the version
  constant and its test record only (2 files)", and CI + Nightly run at the bump sha itself.

### 6. The final window and the merge-on-green rule (GitHub enforces none of it)

After pushing the bump: no push by anyone until every run below ends (a push 80 minutes into Nightly discards it).
Merge only when ALL hold, checked by command, at ONE sha:
1. `pulls/N`: `head.sha` = the bump (or the item 4b merge) sha, `mergeable_state` = `clean`, `draft` false.
2. Check runs at that sha: every one `completed`; the 7 CI names and both Nightly names present with
   `success`; `deploy`, `build`, and the shell build if present, `success`; none `cancelled`, `skipped`,
   `timed_out`, `neutral`. "Absent" is a failure (paths filter or conflict), not a pass.
3. Both `e2e-report-<k>` artifacts read: zero tests with status `flaky` in prerender files (design/23; 16-ci.md
   item 6 automates it; until that step exists this is a manual read and must be done).
4. Nightly's JSON: skipped 0, flaky 0, expected = listed (16-ci.md item 2), and the arm I LO meaning settled
   beforehand (16-ci.md item 3): a red `lo` job is red unless the owner said in advance what else counts.
5. Local gate log green at the head or its parent (item 5), within the Q118 allowance, stop rule never invoked
   after the last fix.
6. 0 behind main, or item 4a's disjointness written in the PR.
7. PR body final: evidence table with sha, run URLs, per-arm counts; grep-clean (item 1).
8. No unresolved review thread: `gh api repos/vrwarp/ordo/pulls/N/ccr/review_threads`, and no unanswered owner
   comment in `issues/N/comments` (the preview bot's comment aside).
   Commands:
   SHA=$(gh api repos/vrwarp/ordo/pulls/N --jq .head.sha)
   gh api "repos/vrwarp/ordo/commits/$SHA/check-runs?per_page=100"\
   --jq '.check_runs[]|[.name,.status,.conclusion,.details_url]|@tsv' | sort
   gh api "repos/vrwarp/ordo/actions/runs?head_sha=$SHA&per_page=20"\
   --jq '.workflow_runs[]|[.id,.name,.event,.run_attempt,.status,.conclusion,.html_url]|@tsv'
   gh api repos/vrwarp/ordo/actions/runs/<run id>/artifacts --jq '.artifacts[]|[.id,.name,.size_in_bytes]|@tsv'
   gh api repos/vrwarp/ordo/actions/artifacts/<id>/zip > <scratchpad>/b1r/gate/<name>.zip
   gh api repos/vrwarp/ordo/actions/jobs/<job id>/logs > <scratchpad>/b1r/gate/<job>.log # job id = check-run id
   pull_request check runs attach to the PR HEAD sha, so the first command sees them; `run_attempt` > 1 on any run
   must be explained in the PR (item 3). check-runs returns the latest attempt per name by default.
   Ready, then merge (`sha` makes GitHub refuse with 409 if the head moved since the checks were read):
   gh api -X PATCH repos/vrwarp/ordo/pulls/N -F body=@<scratchpad>/b1r/pr-body.md --jq .html_url
   gh api -X POST repos/vrwarp/ordo/pulls/N/ccr/ready_for_review
   gh api -X PUT repos/vrwarp/ordo/pulls/N/merge -f merge_method=merge -f sha="$SHA" --jq '[.merged,.sha]|@tsv'
   (for squash instead: `-f merge_method=squash -f commit_title='<PR title> (#N)' -F commit_message=@<short file>`;
   without commit_message GitHub concatenates every commit message of the branch.)
   A 405 "not mergeable" or 409 means the state changed: re-read, do not retry blindly. Do not delete the branch
   (earlier waves reuse the name; `delete_branch_on_merge` is off).

### 7. After the merge (still part of the release)

- `unsubscribe_pr_activity`; `git fetch origin main`; confirm `git diff <PR head sha> origin/main --stat` is empty
  for a merge commit on an unmoved main.
- Watch the push runs on the merge sha (`commits/<merge sha>/check-runs`): CI on main, Docker publish, Pages
  deploy, shell release. A red CI on main after a green PR is a release defect to report at once, not to rerun.
- Nightly is now on main: `gh api repos/vrwarp/ordo/actions/workflows --jq '.workflows[]|[.path,.state]|@tsv'`
  must list `.github/workflows/nightly.yml` active. Start the first real dispatch instead of waiting for 03:17Z:
  `gh api -X POST repos/vrwarp/ordo/actions/workflows/nightly.yml/dispatches -f ref=main`, and report its result
  as the first run of the path that Q124's wording names (the "Not verified" line of 19-docs-pr.md section B).
- Worktrees: next work starts from the new main; the branch name will be reused, so reset it only from a clean
  state and only after the owner has the merge.

### 8. Wording traps in the plan and workflow that the PR must not repeat

- rebuild-plan section 5 ("dispatches nightly.yml on the PR branch") and section 8 ("nightly dispatch green") and
  the first Q124 answer line say "workflow_dispatch"; the 2026-12-03 Q122 answer replaced that with the
  pull_request run. One attempt at a branch dispatch after the first PR run is harmless
  (`... nightly.yml/dispatches -f ref=claude/gallant-cray-w126y8`; 404 expected). Whatever happens, the PR names
  the event of the run it cites.
- "Required before merge" (Q124) is a process rule: with no branch protection nothing is required on GitHub, and
  Nightly must never be made a required status check (paths filter, 16-ci.md item 8). If the owner wants
  protection later, require only the seven CI names, and only after the shard count is final.
- "Merge on green" for this PR = CI green AND Nightly (pull_request) green AND local gate green, at one sha
  (plan section 5); the PR Preview and Docker dry run are also expected green but a Cloudflare outage alone is the
  one failure that may be waived, in writing in the PR.

## Order

1 fix hub-go-cpu.ts:197; settle merge method and the arm I LO meaning with the owner (one message) ->
2 arms exist: open draft, subscribe, one frozen push for shard minutes and the first Nightly -> 3 work continues,
dispatch runs for mid-work evidence -> 4 trim/docs, main merged in if behind -> 5 local gate -> 6 bump commit,
freeze -> 7 item 6 checklist -> 8 PATCH body, ready, merge with sha -> 9 item 7.
