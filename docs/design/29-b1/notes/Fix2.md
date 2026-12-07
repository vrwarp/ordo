# B1 rebuild, step Fix2: the recheck's findings (recheck-1, recheck-2)

Worktree /home/user/wt/Fix2, branch b1r/Fix2 from origin/claude/gallant-cray-w126y8 at a6e808f. Machine: 4 CPUs
(nproc). Unit work `taskset -c 2,3 nice -n 19`; the browser (L2) runs and the whole unit suite under
`flock /dev/shm/b1/heavy.lock`, nice 19, unpinned. Times are UTC from `date -u` (2026-12-07).

The recheck (review head fa54d70, recheck head a6e808f) found 0 blockers: 14 items hold, performance-1 partly holds
(its residual is recheck-1), ci-ops-docs-privacy-3 and -4 are gate items for the bump commit and the PR (not this
step), and 2 new findings. This step fixes both new findings.

## 1. recheck-1: performance-1's fix site under test (c86c523)

- What: an L2 case in `apps/output/src/picture.workers.browser.test.ts` (page side `narrow()` in
  `picture.workers.page.test-util.ts`): the REAL asset worker, `init` at 1680x944, decodes a 1920x1080 noise PNG
  from OPFS and sends it straight to the REAL render worker on a 1680x944 canvas (Canvas 2D). Asserted: the asset
  report is `delivered`, no `pictureGone` for the key, one `pictureHeld`, its flipCue acks `ok`, and the ring shows
  its flip. 1680x944 is a window the aspect check accepts (1080 x 1680/1920 = 945, one row off) and that the old
  proportional decode (945 rows) made the render worker refuse.
- Green (02:24Z): `L2 narrow (1680x944): {"report":"delivered","held":1,"gone":[],"ack":"ok","presented":true}`,
  1 passed | 3 skipped (`-t 1680x944`).
- Red, committed mutation `tools/mutations/rvp1w.patch` (the asset worker's decode site at asset.worker.ts:339
  restored to round(bw x W/bw), round(bh x W/bw)), 02:25Z:
  `AssertionError: the render worker did not refuse it: expected [ 'refused' ] to deeply equal []`;
  `rvp1w  run 1  1/4  red, 1/4 failed, every Expect matched`.
- design/23's mutation table: a `perf-1` row (rvp1w L2, rvp1 unit).

## 2. recheck-2: committed patches for the five fixes that had hand reverts only (0717eab)

Each one `pnpm mutate <id> --learn`, its learned Expect lines checked against the fix commit's own test, then
`--run` (02:28-02:31Z, unit, 1 run each):

| id    | fix commit (finding)    | broken                                                    | red                                                                               |
| ----- | ----------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| rvc2a | 6d85fde (correctness-2) | a GO's expectFlip no longer calls dropOlder               | 2/37: `expected 'si:F6' to be 'A'`, `expected 'F6' to be 'A'`                     |
| rvc2b | 6d85fde (correctness-2) | the base flip no longer cancels an older stand-in flip    | 1/37: `expected 'si:F6' to be 'A'`                                                |
| rvo1  | 56f4a4b (ordering-1)    | supersede no longer releases the older fallback (GO BACK) | 1/195: `expected -1 to be greater than -1`                                        |
| rvp1  | 874b677 (performance-1) | pictureDecodeSize proportional again (the helper)         | 1/37: `1680x944: expected false to be true`                                       |
| rvo3  | 465e8df (ordering-3)    | an unscheduled flip sent at max(hubNow, at) again         | 2/115: `cue 1 presented within 120 ms of its GO: expected 0 to be greater than 0` |
| rvo4  | 6dc6041 (ordering-4)    | the 'missing' answer's give-up anchored at its receipt    | 2/115: `expected 175 to be 150`                                                   |

Every run: `red, ... failed, every Expect matched`. The recheck's hand revert of correctness-2 (both sites together,
3 red) is split in two so each site has its own red. Ids carry an `rv` prefix (c2a was taken). design/23's table has
rows corr-2, ord-1, ord-3, ord-4; its catalogue count is now 334 patches (was stated 325; 327 were tracked).

## 3. Runs at the head

- `tools/mutate.test.ts`: 337 passed (every patch applies, headers well formed).
- `pnpm -s typecheck`: exit 0. `pnpm -s lint`: 1841 files, 31 warnings (as before), exit 0.
- Whole unit suite: section 5.

## 4. Not changed, and why

- performance-1's other residual (9d47994: a picture the render worker refuses for another reason is re-sent at
  each arm/GO): kept. 9d47994 removed 'refused -> failed' because the render worker also answers 'refused' for an
  offer its stack did not keep (a transient; S7f went red 3 of 6). A fit refusal can no longer happen for any size
  the aspect check accepts (stacks.test.ts scan, now held by rvp1 and, at the decode site, by rvp1w), so what is
  re-sent is the transient case, which should be re-sent.
- test-honesty-1's lens-4 note (the m18f oracle subtracts the worker's jobstart->jobend span) is a note, not a
  finding; not changed.
- ci-ops-docs-privacy-1 (O10 trim of docs/design/29-b1), -3 (APP_VERSION 0.13.0 bump) and -4 (the PR's CI run) are
  for the release's last commits and the PR, not this step. The 3840 arms, fx3 and the LO hub stay in the PR's
  Not verified as the recheck lists.

## 5. Whole unit suite

At 0717eab (02:32-02:40Z, `flock heavy.lock nice -n 19 npx vitest run`, 4 CPUs, 1 run): `Test Files 626 passed
(626)`, `Tests 7955 passed | 1 skipped (7956)`, exit 0 (the recheck's run: 7947 passed; +8 = the L2 case and 7
patch-applies cases). The L2 case printed `L2 narrow (1680x944): {"report":"delivered","held":1,"gone":[],"ack":"ok","presented":true}`.

## 6. Open items

None for this step. Not run: e2e (this step touched no e2e path or e2e mutation).
