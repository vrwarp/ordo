# GateFix13: gate epoch 13's stop (a19a: arm J's forced window sometimes ran no fallback at all)

Worktree /home/user/wt/GateFix13, branch b1r/GateFix13 from origin/claude/gallant-cray-w126y8 at 3641128. The stop:
epoch 13 (O66) at code key ec325568d9147c06, tier 2, mutation a19a (the forced stand-in window without its fallback
hold): arm K went red as expected, arm J passed, so a19a's Expect for arm J did not match
(docs/design/29-b1/notes/gate.md, epoch 13). The cause is a product defect in the asset worker, fixed failing-first
below. a19a, its Expect lines, arms J and K and every bound are unchanged. APP_VERSION unchanged (0.12.5). Nothing was
loosened, skipped or voided. Raw logs: scratchpad gf13/ (`jmut.log`, `clean.log`, `unit-all.log`, `snaps-r0.json`,
`bin/`).

## Diagnosis (from the gate's logs and the re-run's traces)

1. The surviving windows are all-or-nothing: no fallback job completes in the whole window. The same shape is in
   windows that were never checked for it. Over every gate log in scratchpad b1r/gate/logs/, the job-cost lines show no
   fallback in 5 of 28 arm J hook windows and 9 of 27 arm K hook windows (pictures held 150 ms, fallbacks NOT held),
   while every plain window had its 30 (J) or 18 (K) fallbacks. So it is not the forced window and not the mutation:
   on some pages no live fallback ever runs. (Arm L's windows list one or two fallbacks at most by design, so their
   missing fallback line says nothing here.)
2. The re-run's first repeat (diag-e13a1/J-mutant-x3, red in its forced window) kept its trace, and its HOOK window
   was such a window (`arm J hook: 30 stand-ins (30 replaced)`, job costs with no fallback). The link trace in the
   Playwright trace (the `snap` evaluate result, decoded by scratchpad gf13/bin/snaps.mjs) shows, from the window's
   first GO:

   ```
   39.3  go       cue 1 go 1
   47.5  send     fallback  sl|...|1|  job 1  live rank 0
   47.7  send     picture   job 2, standin job 3
   55.9  pcancel  picture job 2, standin job 3
   56.0  fbcancel fallback job 1            (no jobstart of it before)
   ...   31 fallback sends in the window, 31 fbcancel, 0 jobstart:fallback
   ```

   The window's first fallback was cancelled 8.5 ms after its send, before its lane ran it. After that no fallback
   started in the window: every later GO showed its stand-in at the give-up, then its picture.
3. The code: apps/output/src/asset.worker.ts's picture-queue glue pushes a fallback to the lanes with
   `settled: () => { if (go) settled(); }`, `go` set only when the lane calls `started`. A lane job that the lanes end
   without starting it (cancelled while it queues, or while it waits at its fonts gate: lanes.ts `exec` awaits the
   gate, then throws `Cancelled` before `started`) never told the picture queue. Its entry stayed in `running`:
   picture-decode.ts `busy('fallback')` counts it (only a cancelled picture is excluded, Q151), so the one fallback
   slot was held for the rest of the worker's life, and `liveOpen` counted it in every beat. The stand-in glue had the
   same guard (stand-in slot held for ever) and so did the picture glue (a live picture queued behind a cancelled
   decode in the 'picture' chain: a live job counted open in every beat; its slot is freed by Q151).
4. So with a19a, arm J's forced window kills only when its page did not leak the slot at its first GO. With the leak,
   no fallback runs, every GO takes the stand-in path and the window passes, which is what the gate saw. The fonts gate
   was the hypothesis's second candidate; it is where the first fallback waits when the cancel lands, not what holds
   the later ones.

In production the same leak means that after one such cancel, a jump to an unprepared pictured cue never draws its
full slide live for the rest of that asset worker's life: it shows the stand-in at +150 ms and then only the picture.

## Fix (c2f56de)

The three lane jobs (picture decode, fallback, stand-in) settle their queue entry whenever the lanes end them, started
or not: `settled: () => settled()` and `settled: () => tell({ ok: false, cancelled: true })`. A run that ran has told
already (`tell` is once only). A job that gave its slot back (`started()` false: overtaken) is already waiting again,
and picture-decode.ts `end` ignores its settle (`withdrawn`). An unstarted settle ends no span (`entrySpan` 'end' only
if started) and reports nothing (cancelled).

## Tests (apps/output/src/asset.worker.test.ts), each red first

| test                                                                                                                                             | red before the fix (c2f56de's parent, `-t GateFix13`, 04:21Z)   |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 'a live fallback its lane drops before running it (cancelled at its fonts gate) frees the fallback slot: the next fallback is drawn (GateFix13)' | `expected [] to deeply equal [ 'fbg13\|2' ]` at the 'done' wait |
| 'a live picture its lane drops while it queues behind a cancelled decode leaves no live job open (GateFix13)'                                    | `expected 1 to be +0` (beat `liveOpen`), alone with `-t`        |
| 'a live stand-in its lane drops before running it (cancelled at its fonts gate) frees the stand-in slot: the next one is drawn (GateFix13)'      | `expected [] to deeply equal [ [ 'si:g13b', 'delivered' ] ]`    |

Committed mutations (51ad573, plan section 6 rows), each restoring one `if (go)` guard, run with the runner at this
head:

```
gf13a  run 1  2/103  red, 2/103 failed, every Expect matched  (npx vitest run apps/output/src/asset.worker.test.ts)
gf13a  also red: ... a live picture its lane drops while it queues behind a cancelled decode leaves no live job open (GateFix13)
gf13b  run 1  1/103  red, 1/103 failed, every Expect matched  (npx vitest run apps/output/src/asset.worker.test.ts)
gf13c  run 1  1/103  red, 1/103 failed, every Expect matched  (npx vitest run apps/output/src/asset.worker.test.ts)
```

gf13c was run again after 95c5074 (the stand-in case's no-span check): same line.

## e2e runs (all under the heavy lock, pinned `taskset -c 0,1`, retries 0, dist built at c2f56de)

- a19a applied, arm J alone, with CHROMIUM_KEEP_GL_SWITCHES=1 (the tier 2 conditions), `--repeat-each=5`
  (04:26-04:46Z, jmut.log): 5 of 5 red, each only on the forced window's own check (`arm J forced: stand-in path on 0
  of 30 GOs`, 150 of 150 GO lines `did not take the stand-in path`, `0/30 lost` in every window). Every one of the 15
  windows listed its fallbacks (n 30-32), the hook windows included. Before the fix: 0 of 1 in the gate and 2 of 3 in
  the gate's diagnosis re-run.
- Clean tree, arms J, K, L at 1080 on the hub without LibreOffice (04:46-04:58Z, clean.log): with the switch 3 passed
  (8.2 min), without it (tier 0's form) 3 passed (3.8 min). Arm J forced `stand-in path on 30 of 30 GOs`, arm K forced
  `20 of 25 GOs, held content first 5`, as in the baselines before. Both hook windows list their fallbacks.
- The other arms that run fallbacks (H, I, M, N, Q, S7, the 3840 windows and the LibreOffice hub) were not re-run
  here: the gate's tier 0 and tier 2 run them at the new code key.

## Checks at the head

- lint 0, typecheck 0 (after the rebase, 04:47-04:52Z), apps/output 40 files 725 passed.
- Whole unit suite under the heavy lock (04:58-05:05Z, unit-all.log): 636 files, 8107 passed, 1 skipped.

## Lens 4 (test honesty) review of the fix (guidance 26)

1. Mutations: each new test has a committed mutation, run at this head, red with every Expect matched (above). No
   compile error or timeout counted as red. gf13a also turns the picture case red: the leaked fallback stays open in
   the same worker's beats. That is shared worker state in this file, stated here; the picture case alone is red
   under gf13b.
2. The claim: 'a lane job the lanes end without starting it ends its queue entry: no slot and no live count is held'.
   Weakest programs:
   - (a) the old guard: gf13a, gf13b, gf13c.
   - (b) settle only when the lane reports `cancelled`: passes these tests, and is the same program in practice (the
     lanes end a job unstarted only on a cancel). Not a gap in the claim.
   - (c) a test that passes without reaching the drop path: if the lanes stopped yielding at a resolved fonts gate,
     the fallback and stand-in would start before the cancel and the cases would pass vacuously. Each case therefore
     checks that the dropped job never started (no span of its key); the stand-in case got that check in this review
     (95c5074).
   - (d) the settle after a withdrawal (`started()` false): no new test. picture-decode.ts `end` returns on
     `withdrawn`, and a re-run of the waiting entry gets a new `Run`. Unchanged code, not claimed here.
3. e2e: no e2e file, bound, Expect or tolerance changed. The e2e proof is a19a's own arm J kill: unreliable before the
   fix (1 survivor of 1 in the gate, 1 of 3 in the re-run), 5 of 5 after it. That rate is a sample, not a proof that
   it can never survive. The leak itself is caught by the unit cases.
4. Labels: the unit cases use the worker file with its fakes (fetch, createImageBitmap, OffscreenCanvas). The drop at
   the gate depends on lanes.ts awaiting the gate, which is real code, not a fake.
5. Fakes: no test passes only because of a fake. Removing the fix turns each one red.

Verdict: PASS.

## Open items

None of this step. For the owner (not blocking this step): the gate's next epoch runs at a new code key. a19a and its
Expect lines are unchanged, because the cause was in the product. So the epoch 13 ask (fix it, or move the Expect to K)
is answered by the first option.
