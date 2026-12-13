# GateFix18: ef16's arm M Run line went green under O84 (gate epoch 18, tier 2) (2026-12-13)

Worktree /home/user/wt/GateFix18, branch b1r/GateFix18, from origin f2c4546 (gate epoch 18 notes).

## What the gate saw

Epoch 18 (code key fac9ce18fe4a1157, head c27bc8d) stopped in tier 2 at `mut-e2e-ef16 #0: mutation-green`. ef16's
unit Run line was red (4/120, every Expect matched). Its e2e Run line (arm M) stayed green: `arm M render: ... the live
cue 3 shown again within 3925 ms`, `next GO cue 4: other hold 6.6 ms`. The gate's own check (notes/gate.md, Epoch 18)
showed ef16 alone green 3 of 3, ef16 plus o84a red 2 of 2, o84a alone green 1 of 1.

## Cause

ef16 sets `liveAcked = true` in `PictureLink.onRenderGen` (apps/output/src/picture-link.ts:312). The link then arms the
next cue on the new render worker before the live cue's flip there is acked (D4 broken). Before O84 the armed content
evicted the live cue's content from the new stacks, so the screen never showed the live cue again, and arm M's
`heldCue` poll was red. O84 (1753e61) added a second guard in the render stack: an armed-role newcomer never evicts
live-role content that no flip has taken. With that guard the screen is right even when D4 is broken, so arm M's only
signal for ef16 (the screen) went away. The product is not wrong at the head. The arm stopped checking the link's
D4 rule and checked only its effect on screen, which O84 now also prevents.

## Fix (test only; no product change, no mutation row changed)

`e2e/prerender-arms.ts`, arm M, render step only. Before the kill the arm reads the link trace's `seq` (`seq0`).
After the live cue is shown again, it polls up to 10 s until the link trace has an `arm` record with `seq >= seq0`
(message `render: the next cue armed again`). It then asserts that before that first arm there is a `flip` record of
the live cue with `flipSeq > 0`, after `seq0`. Only `PictureLink.onFlipAck` writes that record, just before it sets
`liveAcked`. The base path's slide flip has `flipSeq 0` and does not count. The arm prints `arm M render: first arm
(cue N) after K acked flip(s) of the live cue C`. A new helper, `linkTrace(p)`, reads `__ordo.trace()`.

Scope: the asset step is excluded. `onAssetGen` re-arms at once by design and does not touch `liveAcked`. The reload
step is excluded too: it starts a new link with no live entry. The `seq` boundary is used instead of the trace's
`mono`, because `mono` is `performance.timeOrigin + performance.now()` and the page's `performance.now()` is on
another origin.

ef16's patch and its plan row are unchanged. Its Run 2 is red again for the reason it states (D4 not held on the new
renderer), at the link, where the rule lives. O84's o84a row still covers the stack guard on its own.

## Red first (heavy lock, taskset -c 0,1, not niced, CHROMIUM_KEEP_GL_SWITCHES=1)

`pnpm mutate ef16 --run` at 17:59-18:01Z (log scratchpad gf18-red3.log). The baseline was green first (`✓ ... arm
M ... (21.4s)`), then:

```
    Error: render: the next cue 4 armed before the live cue 3's flip was acked on the new renderer (D4): [["arm",4,"",4],["flip",3,4,26]]
ef16  run 1  4/120  red, 4/120 failed, every Expect matched  (npx vitest run apps/output/src/picture-link.test.ts)
ef16  run 2  1/1  red, 1/1 failed, every Expect matched  (taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm M:" --reporter=list,json)
```

The trace shows the mutated link arming cue 4 four records after the kill, and the live cue's acked flip 22 records
later. Two earlier runs with a `--` command (17:55Z, 17:57Z) gave the same failing assertion, but the runner could not
match Expect lines for that ad-hoc command, so `--run` is the one that counts.

At the head without the new assertion, the same mutation was green 3 of 3 (the gate's check above).

## Green and the other arm M mutation

- Clean build, then arm M 3 times (18:01-18:03Z): 3 passed. Each run printed `first arm (cue 4) after 1 acked flip(s)
  of the live cue 3`. Next-GO holds were 12.0, 8.7 and 8.8 ms (bound 183.3).
- `pnpm mutate ef12 --run` (18:03Z): run 1 red 4/120, run 2 red 1/1, every Expect matched.
- typecheck 0, `biome check .` 0 (31 warnings, none new), and the whole unit suite (`pnpm test`): see the Runs line
  below.

## Lens 4 review of the fix (guidance 26, test honesty)

1. Row and patch: arm M is covered by ef16 and ef12 (plan section 6 and tools/mutations). Both apply at the head.
   Both go red for their stated reason. ef16's failure text names D4 on the new renderer, which is the patch's own
   description. ef12 is unchanged.
2. Claim: "after a render restart the link arms the next cue only after the live cue's flip on the new renderer is
   acked." The weakest program that passes would emit a `flip` trace with `flipSeq > 0` for the live cue before arming,
   without a real ack. In the product only `onFlipAck` with outcome `ok` writes such a record, so that program does not
   exist without a fake trace record. One gap remains: any acked flip counts, including a stand-in flip. That matches
   D4 as written (`liveAcked` is set on any ok ack), so it is not a defect.
   Vacuity: if no arm happens at all, the poll fails. The assertion cannot pass on an empty trace.
3. Stand-in bound: not touched. The next-GO bound and the no-other-flip check in arm M are unchanged.
4. Causal (Q115.a): not applicable.
5. Report-only: none added. The new check blocks, like the rest of arm M, and its poll has a 10 s deadline inside the
   arm's 300 s timeout.
6. No skip, retry, loosened bound or widened tolerance. `git diff` touches only additions in arm M and one helper.
   The existing `heldCue` poll, next-GO bound and other-flip check are unchanged.
7. Label: the new check reads the link's own trace, not the screen. The comment says so ("the screen alone no longer
   shows this").
8. Fakes: e2e on the real workers; no fake involved.

Residual risk (not a finding): a flip ack from the old render worker could arrive between the `seq0` read and the
kill, and then count as the acked flip. The live cue was flipped seconds earlier, so no such ack is pending. Also, the
pre-existing failure diagnostic in arm M filters link records by `r.mono >= t1 - 6000`, which mixes the trace's
timeOrigin-based clock with the page's `performance.now()`. That filter only affects a print on failure (it prints
every record), so it is left alone and listed as an open item for whoever next edits arm M.

## Runs

| when (UTC)  | what                            | result                                                              |
| ----------- | ------------------------------- | ------------------------------------------------------------------- |
| 17:55-17:57 | ef16 with `--` e2e command (x2) | baseline green; mutated red on the D4 assertion                     |
| 17:59-18:01 | `pnpm mutate ef16 --run`        | run 1 red 4/120, run 2 red 1/1, Expects matched                     |
| 18:01-18:03 | build + arm M x3 clean          | 3/3 passed                                                          |
| 18:03-18:05 | `pnpm mutate ef12 --run`        | red on both runs, Expects matched                                   |
| 18:05-18:08 | typecheck, lint                 | 0, 0                                                                |
| 18:08-18:25 | `pnpm test` (whole unit suite)  | 636 files, 8130 passed, 1 skipped (color.test.ts, not touched here) |

## Open items

- None for this step. The gate decides the next epoch (O85: the owner).
- The failure-print filter in arm M (`r.mono >= t1 - 6000`, two clocks) is cosmetic and was left unchanged.
