# GateFix17: gate epoch 17 tier 2 stop (a19a baseline, arm J `?picture=off`, one GO never drawn)

Worktree /home/user/wt/GateFix17, branch b1r/GateFix17 from origin/claude/gallant-cray-w126y8 at e9392a6. The stop:
epoch 17, tier 2, a19a's clean-tree baseline at code key 15ed4d37c7507261. In arm J's O82 `?picture=off` window,
`GO 8 cue 6: unseen (LOST), never drawn, successor +431.3 ms`. This step answers epoch 17's ask (a): trace the link's
`ensureContent` decision, find the skip, fix it failing-first. Nothing here loosens a test or a bound, or re-runs the
gate. APP_VERSION is unchanged (0.12.5). Raw data is in scratchpad gf17/: d1 and d2 (diagnosis runs), e2e/ (the gate's
Run line at the fix), red-1.txt, and the diagnosis patch GateFix17-diag.patch (never in a gate build).

## Diagnosis

1. The diagnosis build (worktree /home/user/wt/GateFix17-diag, detached at e9392a6) adds link trace records of kind
   'arm' (test mode only) for every slide `ensureContent` decision, job send, `done`, and each held report's slide keys,
   each with the link's view of the key: in heldSet, in inflight (and its role), in assetInflight, and the age of its
   `delivered` stamp. A `DIAG_OFF_N` switch in arm J runs only the `?picture=off` window, N times, and dumps every window
   with a lost GO.
2. d1 (12:57-13:03Z, taskset -c 0,1, not niced, heavy lock, CHROMIUM_KEEP_GL_SWITCHES=1, `-g "arm J: random"`,
   DIAG_OFF_N=12): **2 of 12 windows lost a GO**, the same form as the gate's:
   `arm J off 3 GO 4 cue 7: unseen (LOST), never drawn, successor +726.4 ms` and
   `arm J off 9 GO 17 cue 11: unseen (LOST), never drawn, successor +1331.9 ms`.
3. Both dumps show the same sequence. Window 9, GO 17 (link `go` 19) to cue 11, ms from the window's t0:

   ```
   14832.0 go   cue 11
   14832.1 ec:live  sl|..11  held 0 inflight 0 delivered -      -> job:live  sl|..11
   14834.9 ec:armed sl|..12  held 0 inflight 0 delivered -      -> job:armed sl|..12
   14836.4 flip cue 11                                            (sent after BOTH jobs)
   14836.8 done sl|..11 (live), done sl|..12 (armed)
   14843.6 held report, slide layer: live sl|..6, armed sl|..12   (cue 11 not held)
   14843.7 ec:live  sl|..11  held 0 inflight 0 delivered 7 ms    -> skipped: has() by the delivered grace
   ... nothing for 1320 ms: no held report (nothing changed), no sync ...
   16163.9 go   cue 3
   ```

   Window 3 (GO 4, cue 7) is the same: both jobs sent, then the flip 5 ms after the GO, both `done` within 7 ms, the held
   report shows `live 13, armed 8`, and `ensureContent` skips cue 7 at `delivered 7 ms`.
4. Cause, in order:
   - `sync` sent, per layer, the live job, then the armed cue's job, then the flip (link-core.ts, the PLAN_LAYERS loop;
     main 4c712d2 has the same order, link-core.ts:1120-1130 there).
   - The asset worker posts drawn content straight to the render worker. Drawing a slide whose units are cached takes
     about 1-3 ms, so both contents can reach the render worker before the link's flip.
   - With no flip pending, `LayerStack.offer` puts the GO's slide in the armed stack, and then the armed cue's slide in
     the same armed stack: the GO's slide is let go. The flip then waits for a key that is not armed (`tickFlip`, "not
     armed yet: hold the previous content").
   - The link took the key as held: `has()` is true for DELIVERED_GRACE_MS (1500 ms) after its `done`. The held report
     that did not show it was 7 ms after the delivery, younger than the 250 ms after which such a key is taken as let
     go, and the render worker reports only when what it holds changes, so no later report came. Only the 2 s sync
     (once the grace has passed) or the next GO armed it again.

   So `ensureContent`'s skip was the `delivered` grace, not a stale heldSet or a leftover inflight entry; the loss
   before it was the send order.
5. A third hole of the same kind, found reading `offer`: a GO during a fade queues its slide (the armed stack is the
   outgoing one), and the next cue's content then replaced it in the one-deep queue, even with the flip pending.

## Fix

- bd4f891, packages/renderer/src/stacks.ts `offer`: a pending flip's target in the queue is never evicted, as a B1
  protected target is not; the newcomer is let go, and the let-go marks the layer dirty, so a held report follows and
  the link sees the newcomer is not held.
- 7724049, apps/output/src/link-core.ts:
  - `sync`: each layer's flip is sent right after its live content, before the armed cue's job of that layer. The
    armed cue's content is drawn only after the flip was posted, so the flip is pending when that content comes, and the
    stack queues it behind the flip's target (the existing `flipPending && armedKey === flipKey` rule). The rule g
    condition moved into `companionHeld`, unchanged.
  - `pruneDelivered` (DELIVERED_REPORT_MS 250, the value the held handler already used): a delivered key that a held
    report does not show while younger than 250 ms is looked at again when it is 250 ms old, and a sync follows when it
    was let go. A let-go key is armed again about 250 ms after its delivery, not at the 2 s sync or the next GO.

No flip is delayed, no bound or arm is touched, and both compositors take the same path.

## Tests, red first

Red at 7724049's tests with the two source files reverted (13:15:38Z, scratchpad gf17/red-1.txt):

```
AssertionError: GO 0: the flip, before the armed job: expected 3 to be less than 2
 ❯ apps/output/src/link-core.test.ts:1346:65
AssertionError: the let-go slide armed again within 250 ms of its delivery (+ a timer turn): expected 1 to be 2
 ❯ apps/output/src/link-core.test.ts:1388:101
AssertionError: expected { live: 'L', armed: '', queued: 'N' } to deeply equal { live: 'L', armed: '', queued: 'G' }
 ❯ packages/renderer/src/stacks.test.ts:440:27
      Tests  3 failed | 126 skipped (129)
```

- link-core.test.ts "GateFix17: a GO sends its slide flip to the render worker before the armed cue's job of that
  layer" (order across both ports, two GOs).
- link-core.test.ts "GateFix17: a GO's slide the render worker let go right after its delivery is armed again within
  DELIVERED_REPORT_MS" (not at once, then once at 250 ms; a held key is never sent again).
- stacks.test.ts "GateFix17: the pending flip's target in the queue (a GO during a fade) is not evicted by the next
  cue", with the old latest-wins rule kept when no flip targets the queue.

Committed mutations (b2482fd), plan section 6 rows (9a2ea60). `pnpm mutate <id> --run`, 13:27Z:

- gf17a, armed job before the flip again: `red, 1/86 failed, every Expect matched` (the flip-order case).
- gf17b, no look again at a young let-go key: `red, 1/86 failed, every Expect matched` (the re-arm case).
- gf17c, the queue target not protected: `red, 1/43 failed, every Expect matched` (the queue case).
- gf17d, the let-go not reported: `red, 1/43 failed, every Expect matched`, assertion `let go: reported, so the link
  sees N is not held: expected false to be true` at stacks.test.ts:443.

An earlier version also looked again after every `done` with no held report. Nine units-live cases went red on it:
their fake render worker never reports, so every delivery was taken as let go. A real render worker reports within
40 ms of a change, so the look again is now started only by a held report, which is what the gate's case needs. Those
nine cases are unchanged and pass.

Green: apps/output + packages/renderer 175 files, 2314 tests (13:32Z, after the rebase onto origin, no new commits);
`pnpm typecheck` exit 0; `pnpm lint` exit 0.

Whole unit suite (`pnpm test`, heavy lock, taskset -c 2,3, 13:52-14:08Z, 970 s): 635 of 636 files passed, 8121 tests
passed, 1 skipped, and **2 failed**: tools/mutate.test.ts `c1ax.patch applies to the code as it stands` and
`q148b.patch applies to the code as it stands`. 7724049 had moved the lines both patches cut (sync's layer loop), and
this was pushed before the whole suite ran. Fixed in 1f49b12: both re-cut against the new loop, the same breaks (c1ax
drops rule g's companions and the companionHeld check; q148b drops the release of the next cue's live-drawn slide).
`pnpm mutate c1ax --run` and `pnpm mutate q148b --run`: each `red, 1/86 failed, every Expect matched`;
tools/mutate.test.ts 402/402 pass. Nothing else in the suite failed.

## Runs (taskset -c 0,1, not niced, heavy lock, CHROMIUM_KEEP_GL_SWITCHES=1, retries 0)

- d2, the diagnosis build with the fix (13:16-13:26Z, DIAG_OFF_N=24): 19 off windows ran before the test's own 600 s
  timeout cut the loop (a diagnosis-loop artefact, not a product failure): **0 lost of 570 GOs**, against 2 of 12 windows
  (2 of 360 GOs) before the fix in d1. At d1's rate, 19 clean windows would come by chance with p = (10/12)^19 = 0.03.
- The gate's a19a Run line at 9a2ea60's build (`pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium
  --retries=0 -g "arm [JK]: "`, no-LO hub), 4 runs, 13:27-13:52Z, all exit 0, every window of each run:
  `arm J: 0/30`, `hook 0/30`, `forced 0/30`, `off 0/30`; `arm K: 0/25`, `hook 0/25`, `forced 0/25`, `off 0/25` lost.

## Test-honesty review (guidance 26, lens 4) of this fix

1. Rows and patches: gf17a-gf17d have rows in plan section 6 and patches under tools/mutations/. Each applies at the
   head and goes red for its stated reason, the named assertion, not a compile error or a timeout (outputs above).
2. Claims, the weakest passing program, and how each test fails it:
   - "A GO's flip reaches the render port before the armed cue's job of that layer is posted." Passing programs: flip
     before the live job too (still correct: the claim only needs it before the armed job); flip after the armed job
     fails (gf17a). A program that sends no armed job fails the `armedJob >= 0` check, so it cannot pass vacuously.
   - "A delivered key that a held report does not show is armed again at 250 ms, not at once and not later." Pruning at
     once on the report fails `sync(); sent() === 1`. Never looking again fails at 400 ms (gf17b). Re-arming every key
     on a timer fails `armed sent once`.
   - "A pending flip's target in the queue is kept; the newcomer is let go and reported." Always protecting the queue
     fails the second half (latest wins without a flip). Not reporting fails `ls.dirty` (gf17d). Not protecting fails
     (gf17c).
3. Gap, stated: the flip-order fix relies on the render worker receiving the link's flip before content that the asset
   worker drew from a job the link posted after that flip (two different MessagePorts). The unit test pins the send
   order only, on fakes. Real frames are judged by arm J and arm K's off windows, with 23 clean windows in 4 gate-line
   runs and 19 diagnosis windows after the fix. If cross-port order ever inverted, the stack would still lose the slide,
   and `pruneDelivered` now arms it again about 250 ms later (a late GO, still counted lost by the arm). A stack-side
   rule that does not depend on port order would need the content to carry its job's role (a renderer protocol
   change); it is asked below, not built.
4. Nothing was skipped, loosened or retried. No e2e file, playwright config or bound changed. The diagnosis patch stays
   in the scratchpad, and its loop is not committed.

## Open items

None for this step.

## Asks

- (non-blocking; owner) The stack could also protect a GO's content without relying on port order. The content message
  would carry its job's role (live or armed), and `LayerStack.offer` would not let an armed-role newcomer evict a
  live-role content that no flip has taken yet. That is a renderer protocol change, so it is not built. Build it in B1,
  or list the cross-port assumption (lens 4 item 3 above) in the PR? The sticky stop at 15ed4d37c7507261 is cleared by the new code key; epoch 18 starts from tier 1.
