# Answers27: O84 (Q198), content carries its role; the stack no longer depends on two ports' order

Worktree /home/user/wt/Answers27, branch b1r/Answers27 from origin/claude/gallant-cray-w126y8 at 6d916e2. The step
builds the plan's O84 before gate epoch 18: GateFix17's lens-4 gap (item 3) said the flip-order fix relied on the
render worker receiving the link port's flip before content the asset worker drew from a job posted after it. Now
the content says whose it is, and the stack keeps a GO's content whatever order the two ports deliver in. GateFix17's
send order (flip before the armed job) and `pruneDelivered` are kept unchanged. No bound, arm, e2e file or playwright
config changed. APP_VERSION is unchanged (0.12.5).

## What

- 1753e61, packages/renderer:
  - `StackContent.role?: 'live' | 'armed'` (stacks.ts) and `ContentRole` on both content message types
    (messages.ts: `AssetToRender.role`, the link's `ToRender` 'content'.role).
  - `Stack.liveRole`: live-role content no flip has taken yet. `LayerStack.offer`: an armed-role newcomer with
    another key never evicts it, from the armed stack (no fade running) or from the queue (a GO during a fade). The
    newcomer is let go and the layer marked dirty (`letGo`, the same path as GateFix17's queue let-go), so a held
    report follows and the link's `pruneDelivered` arms it again.
  - The role is spent when a flip takes the content into the live stack (`tickFlip`, `showStandIn`), and when a flip
    is requested to another key (`requestFlip`: a newer GO moved on, so a stale GO's content cannot block arming for
    ever). The same key offered again keeps a live role (`assign`). `move`, `clearStack` and O46's `copyStack`
    (checkpoint/restore) carry the flag. Content with no role (main's path, golden pages, benches) keeps the old rules.
- 45820c5, apps/output:
  - asset.worker.ts `contentRole`: a slide/scene content's role is 'live' for a live job, a hurried one (its cue went
    live while it ran) and a fade-in re-draw ('late' with `refreshFadeMs`); 'armed' otherwise, the same rule as the
    layer's unit hold. A picture carries the role its queue entry has at delivery (picture-decode.ts `deliver(job,
    bitmap, role)`: a held armed picture reranked live is delivered live-role).
  - link-core.ts: a video's SRC_VIDEO content is live-role when the live plan shows it (background or media), else
    armed-role.
  - render-frame.ts `assetContent` (moved out of render.worker.ts `attachAsset` for a unit test): the asset message's
    stack content, role kept. render.worker.ts passes the link's content role too.
- 8fc1077: mutations o84a (the stack's role check dropped) and o84b (the render worker's glue drops the role); plan
  section 6 rows.
- 1e11435: gf17c and gf17d re-cut against the new `offer` (the queue condition and the let-go moved), same breaks.

## Tests, red first (each quoted with the fix's source file reverted, the test kept)

stacks.ts reverted, 14:55:49Z, `vitest run packages/renderer/src/stacks.test.ts -t O84`:

```
FAIL ... O84: the armed cue's content delivered before the GO's flip (the inverted order) never evicts the GO
AssertionError: expected { live: 'L', armed: 'N', queued: '' } to deeply equal { live: 'L', armed: 'G', queued: '' }
FAIL ... O84: during a fade the GO's queued live-role content is not evicted by an armed-role newcomer
AssertionError: expected { live: 'L', armed: '', queued: 'N' } to deeply equal { live: 'L', armed: '', queued: 'G' }
FAIL ... O84: a flip requested to another key spends a live role; without roles the stack keeps its old rules
AssertionError: expected 'Q' to be 'P' // Object.is equality
      Tests  3 failed | 43 skipped (46)
```

stacks.ts reverted, 14:56:43Z, apps/output/src/render-frame.test.ts (the real RenderEngine and CueFlips, the content
through `assetContent`; the GO's flip after both contents and the GO drawn on that frame, not late):

```
FAIL ... render worker: content carries its role (O84, Q198) > the armed cue's content delivered before the GO's flip (the inverted order) still lets the GO draw on its frame
AssertionError: expected { live: 'L', armed: 'N', queued: '' } to deeply equal { live: 'L', armed: 'G', queued: '' }
```

asset.worker.ts reverted, 14:57:10Z (role assertions added to two existing cases):

```
AssertionError: O84: the armed job's content carries its role: expected undefined to be 'armed'
AssertionError: O84: a hurried job's cue went live: its content is live-role: expected undefined to be 'live'
      Tests  2 failed | 30 passed | 71 skipped (103)
```

picture-decode.ts reverted, 14:57:51Z: `AssertionError: expected [ [ 'A', undefined ] ] to deeply equal [ [ 'A', 'live' ] ]`
(the reranked-live held delivery case, plus a new armed delivery).

link-core.ts reverted, 14:58:24Z, link-core.scene.test.ts "a background video offered to the renderer carries its
role": `AssertionError: expected undefined to be 'live'`.

Green: apps/output + packages/renderer, 175 files, 2319 tests (15:01-15:04Z); `pnpm typecheck` exit 0; `pnpm lint`
exit 0 (the 31 warnings are the tree's own, the same count without this change); tools 50 files, 788 tests.

## Mutations

- `pnpm mutate o84a --run` (15:05Z): `red, 4/48 failed, every Expect matched` (three stacks O84 cases and the
  render-frame case).
- `pnpm mutate o84b --run` (15:05Z): `red, 1/2 failed, every Expect matched`.
- tools/mutate.test.ts first failed `gf17c.patch applies` and `gf17d.patch applies` (this step moved the lines they
  cut). Re-cut (1e11435): gf17c drops the pending flip's target from the queue's protection, gf17d leaves the queue's
  let-go unreported. `pnpm mutate gf17c --run`: `red, 1/46 failed, every Expect matched`; gf17d: red as expected
  (also red: the O84 fade case, which checks the let-go is reported).
- Sweep: `pnpm mutate --all --unit --grep '<every id whose Run line names packages/renderer or apps/output>'`
  (288 ids, e2e-only ones skipped by --unit), in a detached worktree at 1e11435, taskset -c 2,3 nice. 15:08-15:48Z, exit 0: **281 of 281 rows red, every Expect matched** (the other 7 ids have only e2e Run lines). Among
  them: gf17a `1/86`, gf17b `1/86`, gf17c `1/46`, gf17d `2/46`, o84a `4/48`, o84b `1/2`.

## Runs (heavy lock, taskset -c 0,1, not niced, CHROMIUM_KEEP_GL_SWITCHES=1, retries 0, build at 1e11435)

a19a's Run line, `playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm [JK]: "`, x3
(15:10-15:28Z), every run exit 0, 2 passed, and in each run every window:
`arm J: 0/30`, `hook 0/30`, `forced 0/30`, `off 0/30`; `arm K: 0/25`, `hook 0/25`, `forced 0/25`, `off 0/25` lost.

Arm M, `-g "arm M:"`, x3 (15:28-15:30Z): 3 of 3 passed; the reload's next GO held 16.0, 17.3, 14.4 ms against the
183.3 ms bound.

Whole unit suite (`pnpm test`, heavy lock, taskset -c 2,3, 15:30-15:47Z, at 1e11435): exit 0, **636 of 636 files,
8130 tests passed, 1 skipped**.

## Test-honesty review (guidance 26, lens 4)

1. Rows and patches: o84a and o84b have rows in plan section 6 and patches under tools/mutations/; each applies at
   the head and goes red for its stated reason, on the named assertions, not a compile error or a timeout. gf17a-gf17d
   stay red (gf17c, gf17d re-cut, same breaks).
2. Claims, the weakest passing program, and how each test fails it:
   - "An armed-role newcomer never evicts live-role content no flip has taken." Ignoring roles fails the inverted-order
     and fade cases (o84a). Protecting every armed content from every newcomer fails `offer('H','live'); offer('K',
     'live')` (a live newcomer still replaces) and the after-flip `offer('N','armed')` (armed normally once the GO is
     live). Never reporting the let-go fails `ls.dirty`.
   - "The role is spent by a flip, or a flip to another key." Keeping it for ever fails the `requestFlip('H')` half
     (N must take the armed stack); dropping it on any re-offer fails the P/Q half.
   - "The GO is drawn on its frame in the inverted order." The render-frame case uses the real engine and CueFlips:
     the flip is due one frame on and the live key must be G after that frame with no late flip added. Dropping the
     role in the glue fails it (o84b).
   - "The role rides from the job to the content." Asset worker: armed, live and hurried cases; pictures: reranked
     live and plain armed; link video: live and armed. Each goes red with its source reverted (above). A program
     that always sends 'live' fails the armed assertions; always 'armed' fails the live ones.
3. Gaps, stated:
   - The asset worker's 'late' mapping (a fade-in re-draw live-role, else armed) is not asserted by its own case; it
     only matters for a non-live key (the live key takes the refresh path before any role check).
   - A cue already armed (held, armed-role) when its GO comes is not live-role: the link sends no new job for it, so
     only GateFix17's flip-before-armed-job order and B1 `expectFlip`/`holdFlip` protect it. An inversion there needs
     the next cue's job to be drawn and cross the asset port before a flip the link posted earlier on the direct port.
     Not built: the stack would need the role re-sent with the flip. Listed here for the PR.
   - Real frames are judged by arms J/K (all four windows, off included) and arm M, 3 runs each, 0 lost; the unit
     cases pin the inverted order the gate cannot force.
4. Nothing was skipped, loosened or retried. No e2e file, playwright config or bound changed.

## Open items

None for this step.
