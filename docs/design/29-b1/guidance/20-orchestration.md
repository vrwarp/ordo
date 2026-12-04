# 20 Orchestration: robustness and throughput (advisor, read-only)

Written 2026-12-04 00:45Z from a 6-minute read of the script, the brief, plan sections 2 and 5, and the live machine.
Items marked (unverified) I did not have time to confirm.

## State right now (00:42Z, container up since about 00:35Z)

- origin/claude/gallant-cray-w126y8 = 38ee080, 54 commits over main. The root checkout is detached at the same sha.
- Run wf_67e34490-65d is live: C1 and AB2 started, no result yet. AB2 has 3 uncommitted files and a vitest running.
- Every worktree in /home/user/wt is ahead=0 of origin: nothing unpushed anywhere. No rebase-merge/rebase-apply
  directory, no `*.lock` under .git. The AUTO_MERGE files in B, C2, E-helpers, phase0 are harmless leftovers.
- /dev/shm/b1 is empty (tmpfs, wiped by the restart). No browser, hub or soffice process survived the restart.
- Disk 53 GB free, memory 14 GB free. A worktree with node_modules is about 0.9 GB by `du`.
- The scratchpad and /root/.claude (journals) survived both restarts; the first loss was a container CHANGE, which
  takes the disk too. Only origin is durable.

## Ranked risks and fixes

### 1. The Gate is one agent call lasting many hours: a restart loses all of it

The gate is 6 to 10 hours of serial runs (estimate below) inside ONE `agent()` call. The journal caches only finished
calls, so a restart in hour 7 restarts the gate from tier 1 with a fresh agent that knows nothing.
- Split the Gate into one `agent()` per tier (or per tier group 1-3, 4, 5, 6, 7-8). Each finished tier is then cached.
  Editing the tail of the script does not disturb cached earlier calls, so do it before the Gate is reached.
- Whatever the shape: the gate worker commits and pushes docs/design/29-b1/notes/gate.md after EVERY tier and every
  10-run block (head sha, tier, runs done, failures), and its prompt says "read notes/gate.md first; continue from
  the first incomplete tier IF the head is unchanged, else restart from tier 1".
- The same applies in smaller measure to C1-int's arm H (100 runs) and E-arms: a ledger pushed per block.

### 2. A dead step is silently treated as done

`agent()` returns null when a subagent dies on a terminal API error. The script then does `note('C1', null)` and
goes on: C1-int would start with `C1: null` and no C1 on the branch; Integrate would "verify every track" late.
- After each step: `if (!c1 || !ab2) return { stopped: 'C1 or AB2 returned nothing' }`, likewise c1int, earms, integ.
- Also check `r.head` equals `git ls-remote origin <branch>` at that moment, and that notes/<step>.md is on origin.
- Gate loop: `!/STOP|not passed|failed/i.test(gate.open)` matches "nothing failed" or "0 failed" and would start a
  second multi-hour gate round. Add a boolean `passed` to the gate schema and branch on that.

### 3. Resume: what is and is not cached

- Journal: /root/.claude/projects/-home-user-ordo/59de8d68-d788-50c0-9fba-2ec7fa311cc3/subagents/workflows/wf_67e34490-65d/journal.jsonl
  (`started` and `result` lines keyed by a hash per call). Relaunch with
  `Workflow({scriptPath, resumeFromRunId: 'wf_67e34490-65d'})`; the unchanged prefix of calls returns from cache.
- Every prompt contains COMMON. Editing COMMON, or any earlier step's text, changes that call and everything after:
  finished steps would run again. Today nothing has finished, so a COMMON edit is free only until C1 or AB2 returns.
  After that, put additions in a second constant used by steps that have not run yet.
- If one of the C1/AB2 pair finishes and the other is cut off, the documented rule is "longest unchanged prefix":
  AB2 (second call) may run again although it finished (unverified). Read the journal before relaunching.
- A re-run step is a fresh agent with the same prompt and no memory. The brief covers unpushed commits but NOT
  uncommitted files. A dirty tree may hold a deliberate red state (a temporarily reverted fix, an applied
  `pnpm mutate <id>` with no command, which stays applied by design). A fresh agent could commit it or wipe it.
  The checklist below handles this before relaunch; the durable fix is one sentence for not-yet-run steps:
  "first read notes/<step>.md on origin and `git stash list`; a stash named restart-* is the previous run's
  uncommitted work and may be a deliberate red state".

### 4. Push races between two workers

The fetch, rebase, push line is safe against lost commits (a non-fast-forward push is refused). What it does not cover:
- Checks run before the rebase. C1 and AB2 both edit packages/renderer/src/picture-contract.ts; a clean textual
  rebase can still break typecheck. Rule: if the rebase brought in commits touching a package you touched, rerun
  typecheck and that package's unit tests, THEN push. After each step returns, the orchestrator runs typecheck,
  lint and the unit suite at the head (plan section 2's sweep) before starting the next step.
- A rebase conflict interrupted by a restart leaves `rebase-merge` in the worktree's git dir. Recovery is
  `git rebase --abort` (returns to the local commits, loses nothing). Never `--skip`.
- Two fetches at once share one object store and can fail with "cannot lock ref"; that is a retry, not an error.
- build-notes.md in the scratchpad: the round-1 helper syncD.sh reads and rewrites the whole file. Two workers
  doing that lose each other's section. Append with `>>` only, or write build-notes.<step>.md. The committed
  notes/<step>.md is the copy that counts.
- Exposure between pushes: the scratchpad cannot serve as backup and no other branch may be pushed. So: commit and
  push at least every 30 to 45 minutes of work, not only at step end.

### 5. The heavy lock

- It cannot go stale: flock dies with its holder, and /dev/shm/b1 is recreated by `mkdir -p`. No clean-up needed.
- It can be held by an orphan: a backgrounded 30-run block whose agent died (workflow killed without a container
  restart, as on Dec 3). Find the holder with `fuser /dev/shm/b1/heavy.lock` or `lsof`, and have each holder write
  step, PID and `date -u` to /dev/shm/b1/heavy.owner.
- A foreground Bash call ends at 10 minutes at most. Runs longer than that must be backgrounded with a log file,
  and one lock per RUN, not per 30-run block, so the other worker gets a turn.
- The lock does not protect timed runs from unlocked work. `taskset -c 0,1` pins the test, but the other worker's
  vitest, typecheck and pnpm install run on all four CPUs, 0 and 1 included. Arm H/I/L numbers taken while another
  worker is checking a push are noise. Rule for every step not yet started: unlocked work runs as
  `taskset -c 2,3 nice -n 19 ...`; timed arms keep 0,1. During gate tiers 4 to 7 nothing else runs at all.
- AB2's Q128 unit test ("no 120 ms gap between progress events on 2 CPUs") is a timing test inside the unit suite.
  It will be run unlocked by every later worker before every push, next to e2e runs. Either it is deterministic
  (fake clock) or it runs under the lock; otherwise it becomes the flaky test nobody may loosen.
- Port bases are a hash of the worktree path over 15 slots. Planned worktrees collide: AB2 = C1-int (25000),
  Integrate = review-correctness (27000), E-arms = review-critic (22000), Fix = review-test-honesty (20000),
  Fix2 = review-ordering (16000), Gate = some verify worktrees (28000), root checkout = review-performance (19000).
  Harmless while every e2e run is under the lock and no orphan hub holds a port; an EADDRINUSE after a killed step
  is this. Give review and verify agents an explicit ORDO_E2E_PORT_BASE if they run e2e.

### 6. Review phase disk and time

Each verifier makes its own worktree (`verify-<lens>-<i><j>`), two per finding. Thirty findings is 60 worktrees
and 60 installs. Let verifiers reuse the lens's review worktree read-only (same sha), and remove review and verify
worktrees when the phase ends. The old round-1 worktrees (A, B, C2, D, E-helpers, T0, phase0) are all ahead=0 and
can go now; phase0-meas has uncommitted measurement instrumentation (a copy of the patch is in scratchpad p0/).

### 7. Stray processes

A container restart kills everything; strays come from a killed workflow or a dead agent. LibreOffice runs with a
per-run profile (`-env:UserInstallation`, apps/hub/src/pptx/fallback.ts:193), so no shared profile lock.
Identify orphans by working directory, not by name: `for p in /proc/[0-9]*; do readlink $p/cwd; done | sort | uniq -c`
and kill by PID only those under a worktree whose step has no live agent.

## Wall-time estimate of what remains

Basis: round 1 ran 8 agents in 83 minutes before it was killed; CI shards take 16.6 and 20.1 minutes of tests on
this class of machine before the new arms; a VM build about 25 minutes; I assumed 1.5 to 3 minutes per arm run
(not measured: E-arms should record minutes per arm, the plan asks for that table).

| Step                                                    | Heavy-lock time | Wall       |
| ------------------------------------------------------- | --------------- | ---------- |
| Round2 (C1 with AB2)                                    | under 0.5 h     | 2 to 3 h   |
| C1-int and arm H (5 toggles x10, off and on)            | 2.5 to 4 h      | 4 to 6 h   |
| E-arms (about 15 arms x 2 hubs, about 20 mutation runs) | 2 to 3 h        | 3 to 5 h   |
| Integrate (suite, shards, phones, shell, VM, every arm) | 2 to 3 h        | 3 to 4 h   |
| Review (5 lenses, 2 verifiers per finding, 2 wide)      | little          | 3 to 5 h   |
| Fix and re-review                                       | 0.5 to 1 h      | 1.5 to 3 h |
| Gate (about 250 arm runs, shards, tier 7 on two heads)  | 6 to 10 h       | 7 to 11 h  |

Total 23 to 37 hours of wall time; about 15 to 22 of them are serial lock time that no parallelism removes.
Two restarts in about 18 hours means two to four more are likely before the end. Owner questions (AB2 item 5,
banded draws in C1-int) stop the script before the gate anyway, so the gate tail can be rewritten then.

## What can run in parallel beyond the 2-wide cap (ranked by gain over risk)

The cap is min(16, CPUs minus 2) = 2 per workflow. Agents are bound by the model, not by CPU, when they read and
write; they are bound by the lock when they run. So only read-mostly work gains.

1. Review lenses and verifiers, 4 to 5 wide as separate agents, after Integrate. Read-only, no pushes. Saves 2 to
   3 hours. Condition: unlocked work on CPUs 2,3; none of it during gate tiers 4 to 7.
2. Early review of what is already on the branch (T0, A, B, C2, D, E-helpers: 54 commits), now, for the lenses
   test-honesty and ci-ops-docs. Findings go to the Fix list. Shrinks the later review and finds contract faults
   before C1-int builds on them. No conflict with C1 or AB2.
3. Gate tier 7's main baseline (pptx-media:133 x20 on main) and the minutes-per-run table: independent of the
   branch head, lock-bound, can run in any quiet lock window before the gate.
4. Integrate's independent parts prepared now as their own small step: the QD1 demo-hub "off" test, the runbook
   sentence in lib/checklist.ts, the design 10/13/27 edits prepared as a patch that lands with the flip. Files are
   owned by D and Integrate, so no clash with C1 or AB2. Saves about 30 to 45 minutes.
5. E-arms in parallel with C1-int: only the authoring of arms that do not depend on the arm H fix (J, K, M, N, Q,
   P1, E). Gain 1 to 2 hours, real risk: both write under e2e/ (fix by file ownership: E-arms owns
   prerender*.spec.ts, C1-int its own spec file), and E-arms' runs would disturb the arm H measurement. I would
   do this only with the CPU 2,3 rule in force and E-arms' e2e runs deferred until C1-int's measurement is over.

Not parallel: C1-int's arm H measurement, Integrate's full runs, the Gate. Anything timed needs the machine alone.

## Recovery checklist after any restart (in order, about 5 minutes)

1. `date -u; uptime`. `git -C /home/user/ordo fetch origin claude/gallant-cray-w126y8`, note the head; compare with
   the last head a step returned.
2. If /home/user/ordo or /home/user/wt is gone (container change): clone, `pnpm install`, and go to step 7.
   Everything pushed is safe; nothing else is.
3. `git -C /home/user/ordo worktree prune`; `find /home/user/ordo/.git -name '*.lock'` and remove any found (no git
   process is alive after a restart).
4. For each worktree: ahead count against origin, `git status --porcelain`, and `ls` its git dir for
   rebase-merge or rebase-apply. Half-rebased: `git rebase --abort`. Ahead with green checks: rebase and push
   them yourself now.
5. For each DIRTY worktree: save `git diff` to the scratchpad, test whether a mutation is applied
   (`for p in tools/mutations/*.patch; do git apply -R --check $p 2>/dev/null && echo APPLIED $p; done`), then
   `git stash push -u -m restart-<step>-<time>`. Do not let a fresh agent inherit an unexplained dirty tree.
6. `ps -eo pid,ppid,etimes,rss,args` and `fuser /dev/shm/b1/heavy.lock`: after a true restart both are clean; after
   a workflow kill, end orphans by PID as in item 7 above. `df -h /`, `free -g`.
7. Read the journal: which calls have a `result` line. Confirm each finished step's notes/<step>.md is on origin.
8. Run typecheck, lint and the unit suite at the head (CPUs 2,3) before relaunching, so a red head is found by you
   and not by the next step.
9. Relaunch with `resumeFromRunId`, the script unchanged up to the first call that has no result. Apply the script
   changes of items 1 and 2 only below that point.
10. If a gate or arm-H ledger exists on origin, check that its head sha is still the branch head.

## Two things outside my area that I noticed

- The brief tells workers to sign commits with a fixed model trailer; the session's own attribution reminder I
  was given names a different one. Someone should decide which is right before 100 more commits carry it.
- The script's `parallel` in Round2 is a barrier: if AB2 finishes an hour before C1, nothing uses that hour.
  Option 2 or 4 above fills it.
