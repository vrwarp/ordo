# Answers13: O42 (Q165) and O43 (Q166), arm M x50 before the last gate epoch (2026-12-08)

Worktree /home/user/wt/Answers13, branch b1r/Answers13, from origin/claude/gallant-cray-w126y8 at 328fd6c. Commits:
cb40577 (the no-frame check judges again after a pause; test), 959388f (mutations pz1, pz2; plan section 6 rows),
31c5a71 (the no-frame check starts its count again when the page paints after a pause; test), 48284d5 (mutation pz3;
row), 715895e (arm M prints the workers' generations, restart reasons and the ring's seq when a GO never flipped),
and this notes commit (with Answers13-freeze.patch.txt, the temporary e2e freeze used below; not part of the
product or the arms). APP_VERSION unchanged (0.12.5).

- O42: arm M's residual in-frame window is unchanged. Nothing in this step touches cue-flip.ts, picture-link.ts or
  arm M's assertions.
- O43: arm M 50 times at the head, then a failure, a fix, and 50 more at the new head.

All runs: `CHROMIUM_KEEP_GL_SWITCHES=1 flock /dev/shm/b1/heavy.lock taskset -c 0,1 pnpm -s exec playwright test
e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:" --reporter=list,json` (tier 2's command), one run per
lock hold, the build made under the lock just before each batch. Logs and json per run, and test-results for each
failing run: scratchpad a13/batch1, a13/batch2.

## Counts

| batch | head    | window (UTC)        | runs | passed | failed                              |
| ----- | ------- | ------------------- | ---- | ------ | ----------------------------------- |
| 1     | 328fd6c | 06:09:34 - 06:49:40 | 50   | 49     | 1 (run 50: cue 6 (GO 2) never flipped) |
| 2     | 715895e | 08:40:22 - 09:20:56 | 50   | 50     | 0                                   |

The reload step's next-GO hold: batch 1 (49 passing runs) min 3.8, median 13.2, max 31.1 ms; batch 2 (50 runs) min 3.5,
median 11.2, max 31.2 ms (bound 183.3). The render and asset steps passed in every run of both batches.

## The failure (batch 1 run 50, 06:49 UTC)

Printed: `Error: cue 6 (GO 2): never flipped` at the reload step, with the ring and link records around GO 2:
only link records (`["L","go","",6,2,"",0]`, `["L","flip","picture",6,2,"pic|778d1e1536",9.8]`, cue 7 armed at +10,
...); not one ring record. From the run's trace.zip (the snap's evaluate result, decoded):

- The ring the snap read was empty: `{seq: 0, dropped: 0, capacity: 65536, records: []}`. A ring of the render worker
  that drew cue 5 after the reload and acked cue 6's flip would hold their go and flip records. seq 0 is a render
  worker that had recorded nothing: a new one.
- The link trace: GO 6 received at mono ...554435.6, cue 6's picture flip committed +9.8 ms, cue 7 armed and drawn by
  +43.9 ms, asset beats to +2074 ms, then nothing until +23 747.9 ms, where the link sends cue 6's fallback, picture and
  stand-in again (`fbstart` cue 6, go 2), which is what the link does for the live cue after a render worker restart.
  The trace was taken at +23 754.2 ms.
- The test runner: its `waitForTimeout(1500)` returned at 26.8 s (driver side) but the test's next call started at
  49.0 s: the runner was stopped for about 22 s too. The hub's log has nothing in that window. So the whole machine
  paused about 21.6 s, from about 2.1 s after the GO to just before the snap.
- At the resume the link's no-frame check (link-core.ts `checkRenderer`, health tick every 1 s, wall clock) saw no
  frame presented and no render telemetry for 21.6 s with the page painting again. A silence of 6 s or more is its
  "supervisor's restart overdue" case, so it posted `restartWorker render 'no frame presented for 3 s while live'`.
  The supervisor itself does not judge across its own thread's stall (packages/client isolation.ts `check`, gap over
  4 ticks), so this check was the one that acted. The new render worker's ring was empty when the snap read it.

This is a product defect, not the harness: a pause of the output's page (a laptop suspend, a VM pause, a long stall)
restarts a healthy render worker at the resume, and a second within two minutes reloads the window.

### Reproduced, and a second form

A temporary e2e hook (Answers13-freeze.patch.txt) stops the browser's processes with SIGSTOP for 21 s after the reload
step's GO and polls the workers after SIGCONT. In this container the page's own threads kept running (the link's
check ran every 1001 ms through the freeze; the browser and GPU processes, so the page's rAF and frames, were
stopped). Results, each run under the heavy lock:

| build                           | runs | render worker restarted at the resume ('no frame presented for 3 s') |
| ------------------------------- | ---- | -------------------------------------------------------------------- |
| cb40577 with pz1 applied        | 6    | 1 (pre-4)                                                            |
| cb40577 (fix 1)                 | 25   | 4 (post-4, 11, 12, 25)                                               |
| 31c5a71 (fix 1 and fix 2)       | 12   | 0                                                                    |

(The first two pre runs, with a broken first version of the hook, are not counted. The commit messages of 31c5a71
say '2 of 6 runs before cb40577, 2 of 14 after it'; these counts, from the run logs, replace them.)

The reason printed by a temporary instrumentation at cb40577 (run post-25): `gap=1001 seen=20996 silent=149 raf=111`:
checks on time, telemetry fresh, the last presented frame 21 s old, the page painting again for 111 ms. While the
page did not paint, the check returned without moving its count; at the first painted tick it compared with the
last frame before the pause. The same restart, from a pause of the display rather than of the whole machine.

## Fix (apps/output/src/link-core.ts `checkRenderer`)

1. cb40577: a gap of more than 4 s (`RENDER_CHECK_GAP_MS`) between two runs of the check means this thread, or the
   page, or the machine, was paused: the check re-bases its count at the resume and returns, and a silent render
   worker's silence counts from the resume (`Math.max(renderTelAt, renderResumedAt)`). The supervisor's own rule.
2. 31c5a71: while the page does not paint, the check re-bases its count (as for a hidden page) and judges nothing;
   the 3 s count starts again when it paints.

What is kept: a renderer that talks but presents nothing is still restarted 3 s after the resume (or after the page
paints again); a renderer that stays silent is still acted on once the supervisor's restart is overdue (6 s, counted
from the resume), and the second stall within two minutes still reloads. No bound or delay changed.

## Red first (quoted)

- link-core.test.ts 'Answers13 (arm M reload, never flipped): a pause of the whole page is not a stuck renderer; the
  check judges again from the resume', red before cb40577:
  `AssertionError: a restart of a healthy render worker at the resume: expected [ { t: 'restartWorker', …(2) } ] to
  deeply equal []` (received `reason: "no frame presented for 3 s while live"`).
- link-core.test.ts 'Answers13: after the page stopped painting, a renderer gets 3 s from the resume to present
  again', red at cb40577 (before 31c5a71): `AssertionError: a restart at the first painted tick after the pause:
  expected [ { t: 'restartWorker', …(2) } ] to deeply equal []`.
- Mutations (tools/mutations, plan section 6 rows), `pnpm mutate <id> --run`, each 'red as expected, reverted':
  - pz1 (no gap guard): 1/83 at 959388f, 1/84 at 48284d5; `a restart of a healthy render worker at the resume`.
  - pz2 (silence not from the resume): 1/83, 1/84; `silent: not before 6 s after the resume: expected [ 'restartWorker',
    'reload' ] to deeply equal [ 'restartWorker' ]` (the keep clause bites).
  - pz3 (no re-base while not painting): 1/84; the painting case.
- No existing test changed. The existing 'render worker that died' and 'GPU rebuild' cases pass unchanged (the first
  has a 25 s jump between its checks, which the guard now re-bases; its expectations hold).

## Harness

715895e: when arm M's `holdOf` finds a GO never flipped, arm M also prints every worker's generation, restart count
and last restart reason and the ring's seq, so an empty ring names the restart that emptied it. Print only; no
assertion, bound or timeout changed.

## Checks

- Typecheck exit 0; `pnpm lint` (biome) exit 0 (31 warnings, all existing).
- Whole unit suite at 715895e under the heavy lock (taskset 0,1), 08:22-08:38 UTC: 1 failed, 7990 passed, 1 skipped:
  apps/output/src/picture.workers.browser.test.ts 'conformance subset, cold decodes without a stall verdict, a real
  hang seen once' (`the picture was delivered to the render port: expected null not to be null`). The file does not
  use LinkCore. Alone under the lock it passed 4 of 4. GateFix3 notes the same file failing once next to the whole
  suite. The final whole-suite run is below.
- Whole unit suite at 715895e under the heavy lock (taskset 0,1), 09:21-09:37 UTC: exit 0, 626 files, 7991 tests
  passed, 1 skipped. This notes commit adds only docs.

## Open items

None of this step's plan items. O42 needed no change. O43: batch 1 failed once (fixed), batch 2 passed 50 of 50.

## Asks

None.
