# GateFix6: the gate's epoch 6 stop (fx3's clean-tree baseline past the runner's 30-minute limit) (2026-12-08)

Worktree /home/user/wt/GateFix6, branch b1r/GateFix6, from origin/claude/gallant-cray-w126y8 at 31496dc. Commits:
4295133 (runner), e404c3d (fx3 filter and its check), 7ae66cc (the check covers the LibreOffice spec), and these
notes. No product file changed; APP_VERSION unchanged (0.12.5). The gate was not re-run: by O47 the next epoch is the
owner's call (ask below).

## Diagnosis (gate.md epoch 6, the ledger, and runs here)

The stop was not a product failure. Every window that finished passed (gate.md); fx3's baseline was killed by
tools/mutate.mjs's 1800 s e2e default. Three defects, two of them in the runner:

1. **fx3's filter over-selected.** `-g "arm J|arm K|arm L"` also picks the three 3840 arms added in Answers7 (listed
   here: `Total: 6 tests in 1 file` against `Total: 3` for the 1080 titles). fx3's Expect lines name only the 1080
   arms, and the 3840 timing arms are report-only (O32), so they cannot make fx3 red; they only spent the time limit
   (arm L 3840 10.4 min, arm J 3840 more than 12 min under SwiftShader in epoch 6). A listing of every mutation Run
   against the prerender suite showed fx3 is the only Run that selects a 3840 arm it does not name (m11's one unnamed
   test is stall S4, a 1080 test).
2. **The runner called a timeout "already red on the clean tree".** baselineWhy returned `runner error (timeout)`, but
   the plain-baseline message dropped it.
3. **The runner left the run's processes running after a timeout.** It sent SIGTERM to the leader only. Reproduced
   here at 31496dc with a scratch patch (Timeout: 45 s, arm J at 1080, the switch on): after the runner returned, the
   web server hub (its own process group), Playwright's worker with its spec hub and children, and the browser were
   all still running 49 s later (ended by me, PIDs I started). Epoch 6's orphaned hub (group 3695) was this. With
   `pnpm -s exec` in the command, even a SIGINT to the whole group (a terminal's Ctrl-C) left the web server orphaned
   (group gone after 32 s, hub alive); Playwright run directly exits cleanly on SIGINT after about 81 s. So a SIGINT
   first (Playwright's graceful stop, its report written), then SIGKILL, then a sweep of the process groups the run's
   descendants lead.

## Fix

- tools/mutate.mjs: a run is spawned as a process-group leader. On a timeout or an interrupt the runner notes the run's
  descendants (one `ps` listing), sends the group SIGINT, SIGKILL after the grace (90 s, `MUTATE_KILL_GRACE_MS`), and,
  once the group is gone, kills every process group a noted descendant leads (Playwright's web server and browser).
  The timeout reads `timeout after N s`; a baseline that is not green says why (`baseline is not green (runner error
  (timeout after 1800 s))`; `already red on the clean tree` only when it is). The gate's `/baseline is not green/`
  match and its O35 baseline-report path are unchanged.
- tools/mutations/fx3.patch: `-g "arm [JKL]: "` (exactly the three tests its Expect lines name). Description and Expect
  lines unchanged. The 3840 J, K and L arms still run in the gate's print-only tier 6 (gate-plan.json
  `JKL-3840-nolo`, `JKL-3840-lo`).
- tools/mutate.test.ts: a new case lists e2e/prerender.spec.ts and e2e/prerender-lo.spec.ts once (`playwright test
  --list --reporter=json`, about 1 s) and fails on any mutation Run whose `-g` selects a 3840 arm none of its Expect
  lines name.

Nothing else considered was taken: a `Timeout:` header on fx3 would keep spending 20+ minutes of tier 2 on tests that
cannot be red; running tier 2's timing arms without the switch would change O41's scope (owner's).

## Red first, then green

- `a baseline that runs past its Timeout is reported as a timeout, not as red on the clean tree` (tools/mutate.runner.test.ts),
  before the fix: `AssertionError: expected '\nid\tverdict\tseconds\tdetail\nx\ter…' to match /^x\terror\t.*baseline is not green \…/m`
  (the row said `already red on the clean tree`).
- `a run stopped at its Timeout gets SIGINT first, then leaves no process behind, its own process groups included`
  (fake command in Playwright's shape: a worker in the group that ignores SIGINT and SIGTERM, a server in a group of its
  own that nothing stops, a graceful exit on SIGINT), before the fix: `expected { worker: true, server: true } to deeply
  equal { worker: false, server: false }`; with the group SIGINT and SIGKILL but no sweep: `expected { worker: false,
  server: true } ...`. Temporary mutations of the fix, each red: SIGKILL in place of the first SIGINT, `the command
  got SIGINT (a graceful stop) first: expected false to be true`; `detached: false`, `the runner returned: expected
  null to be 2` (the runner hangs on the run; the case's 15 s spawn timeout).
- `a Run of the prerender arms selects no 3840 arm its Expect lines do not name` (tools/mutate.test.ts) at the old fx3:
  `expected [ …(3) ] to deeply equal []` with `fx3: prerender.spec.ts > B1 pictures, hub without LibreOffice > arm L
  3840: ...`, `... arm J 3840: ...`, `... arm K 3840: ...`; green at the new filter. Same red after 7ae66cc.
- Real Playwright, the fixed runner, scratch patch (Timeout: 45 s, arm J at 1080, switch on, heavy lock), 19:52:54Z:
  `exit 2 after 77 s`, `mutation zz: baseline is not green (runner error (timeout after 45 s))`, and no hub, worker,
  Playwright or browser process left (`ps` empty for them). An interrupt (SIGINT to the runner during fx3's baseline,
  19:59:26Z) stopped it in 6 s with nothing left.

## fx3 under the gate's tier-2 conditions at e404c3d

`CHROMIUM_KEEP_GL_SWITCHES=1 node tools/mutate.mjs fx3 --run` (the Run line's taskset -c 0,1; heavy lock; a clean
worktree at e404c3d, built first), 20:02:49-20:24:09Z, load1 7.6 at the start (the unit suite ran on CPUs 2,3 at
the same time): exit 0 after 1280 s.

- Baseline: `3 passed (10.6m)` (arm L 2.9m, arm J 4.5m, arm K 3.1m), every window 0 lost (arm L hook 4 ok, 9 stand-in
  only, report-only on 2 CPUs by O37).
- Mutant: `3 failed` (L 2.6m, J 4.5m, K 2.7m): arm L pictures 13/13 lost in w0-w2 (S1 residue 6, 5 ... at most 2: FAIL);
  arm J 30/30 lost (30 late) and hook 30/30 (29 late, 1 unseen); arm K 25/25 (22 late, 3 unseen) and hook 25/25.
  `fx3  run 1  3/3  red, 3/3 failed, every Expect matched`, `mutation fx3: red as expected, reverted`.
- Each of the two Playwright runs used about a third of the 1800 s limit.

## The 3840 page-side gap (gate.md's open point), measured at head and before O46

Arm J 3840 once each, with the switch, taskset -c 0,1, heavy lock, every output line stamped:

| code                             | run (UTC)         | total | plain window's verdict to hook window's verdict | hook verdict to test end |
| -------------------------------- | ----------------- | ----- | ----------------------------------------------- | ------------------------ |
| e404c3d (O46 in; code = fda302b) | 20:24:58-20:40:14 | 15.2m | 457 s (20:25:38 to 20:33:15)                    | 419 s                    |
| c3a98e1 (before O46)             | 20:40:14-20:56:10 | 15.8m | 464 s (20:41:00 to 20:48:44)                    | 446 s                    |

So the gap predates O46: Document-Isolation-Policy plays no part in it. The plain window itself took 36-39 s from the
hub's start, so the time is spent between the windows (closing the first 3840 output page and opening and preparing
the second; runWindow closes each page in its `finally`) and in the context's teardown after the verdict, all under
SwiftShader. Which of these steps holds the time was not traced (not needed for the stop; the arm is report-only and
runs in tier 6). The pre-O46 run's hooked window lost 1 of 30 (GO 3 cue 13, hold 199.1 ms against 183.3 ms; report-
only at 3840 by O32); the head run lost 0 of 30 in both windows.

## Checks

At e404c3d (pushed 20:20:51Z): `pnpm lint` 0 (31 warnings, as before), `pnpm typecheck` 0, `pnpm test` 0 (629
files, 8019 passed, 1 skipped, the same skip as earlier green heads); tools/ 48 files 710 passed. At ec2d75e (7ae66cc plus these notes), 20:58-21:17Z, taskset 2,3 nice 19: `pnpm typecheck` 0, `pnpm lint` 0 (31 warnings), `pnpm test` 0 (629 files, 8019 passed, 1 skipped); `biome check docs/design/29-b1/` clean (123 files).

## Lens 4 (test honesty) review of this fix (guidance 26)

- Item 1, rows and reds. fx3 goes red for its stated reason at the new filter (J and K late, L lost; quoted above),
  not by timeout or a compile error. fx3 has no row in plan section 6 (only O26 names it); this was so before this step
  and is listed as an open point for the orchestrator, not changed here. The new runner cases were each red first for
  the reason they state, and three temporary mutations of the fix were red (above).
- Item 2, assertion versus claim. (a) Claim: "no mutation Run of the prerender arms selects a 3840 arm it does not
  name". The check applies the Run's `-g` as a JavaScript regexp to `file > describe > title`; Playwright matches its
  grep against the title path joined by spaces (and tags). For the filters in the tree (plain words and classes) both
  select the same tests (fx3's old filter selects the same 6 in both; the new one the same 3). The weakest passing
  program: a Run that selects 3840 arms by a `--grep=`/`-g=` spelling, `--grep-invert`, or a spec path other than
  `e2e/prerender(-lo).spec.ts`. None exists now; such a Run would be read as having no filter (stricter) or skipped (a
  gap). Recorded, not fixed. (b) Claim: "a timed-out run leaves nothing running". The sweep covers the descendants
  noted at the stop; a process that leaves the run's group after the stop (a new `setsid` child) would escape. The
  group SIGKILL is not separately reddened: its effect is also reached by the per-pid sweep in the fake. Recorded.
- Item 5, report-only scope. Unchanged: the 3840 J, K, L arms stay report-only (O32) and keep running in tier 6; fx3
  never judged them (its Expect lines name the 1080 arms). Arm N 3840 (blocking memory, O34) is named by o33's Expect.
- Item 6, nothing loosened: no `.skip`, `.fixme`, retry, bound or tolerance changed; no e2e or playwright.config.ts
  change; fx3's Expect lines unchanged; the runner's 1800 s default unchanged (fx3 gets no `Timeout:` header). The
  baseline of fx3 judges the same three tests it was meant to; no rerun-until-green (fx3 ran once).
- Finding for the owner (honesty of the gate record): epoch 6's "baseline is not green (already red on the clean
  tree)" was a mislabel of a timeout; with 4295133 such a stop now says `runner error (timeout after N s)`.

## Open items

- None of this step's own. Not done by choice: the plan section 6 row for fx3 (orchestrator's file; pre-existing gap),
  and a trace of where the 3840 between-window time goes (report-only arm, not part of the stop).

## Asks

- (blocking for any further gate epoch; owner, per O47) The epoch 6 stop is fixed in the harness (fx3 runs its three
  1080 arms, about 21 min for baseline and mutant together under the switch; the runner reports a timeout as such and
  leaves no process behind). Should the gate run another epoch at the new code key?
- (non-blocking; owner) Arm J 3840 spends about 7.5 min between its two windows and about 7 min in teardown under
  SwiftShader, before and after O46 alike. Should that be traced (page close versus output prepare) before release, or
  listed in the PR as a SwiftShader cost of a report-only arm?
- (non-blocking; owner, carried from gate.md) Arm L on the hub without LibreOffice lost 1 GO in its tier-0 hooked
  window (tier 4 judges it).
