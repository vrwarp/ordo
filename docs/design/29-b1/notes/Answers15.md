# Answers15: O46 (Q167), arm M's in-frame window closed in the product (2026-12-08)

Worktree /home/user/wt/Answers15, branch b1r/Answers15, from origin/claude/gallant-cray-w126y8 at c3a98e1. Commits:
41d3700 (the ring's `seen` record), 3b47deb (renderer: GO counter, frame guard, layer checkpoint), 4fbec54 (output
wiring, the link's write, the hub's Document-Isolation-Policy, ADR 0003 and design/21), 954b7f3 (a typecheck fix of
4fbec54's test), c257b43 (mutations gc1-gc8, gs2 and ef2 rebased, plan section 6 rows), and these notes.
APP_VERSION unchanged (0.12.5). O38 and arm M's assertions are unchanged; no bound, test or tolerance was loosened.

## 1. The ring record and the window before the fix

- The flip ring has a fourth kind, `seen` (packages/renderer/src/ring.ts, picture-contract.ts): one record per GO at
  the render worker's receipt, with the GO's cue and the link's GO number; `frames` 1 when the GO counter showed it at
  a frame, 0 when its `goSeen` message did. FLIP_RING_RECORDS' derivation now counts five records per GO (42,180, still
  under 2^16; ring.test.ts drives it). Arm M's printed ring (`aroundGo`) includes the `seen` records.
- Red first (ring.test.ts and cue-flip.test.ts with the product change stashed): `TypeError: r.seen is not a function`
  (2 cases) and `AssertionError: expected [] to deeply equal [ [ 6, 6, 31.25, +0 ], …(1) ]`.

Measurement: GateFix3's aimed-GO stress variant 'arm Mx' (temporary, uncommitted; rebased onto this head, and it also
prints the `seen` offset and, through a temporary uncommitted ring mark, the start and length of every frame that
flipped a layer; a negative length marks a frame the guard took back). The variant and marks are saved as scratchpad a15/stress-and-marks-post.patch.txt (outputs a15/mx-pre-_.txt and
a15/mx-post-_.txt). 4 runs x 33 aimed GOs, taskset 0,1, the heavy
lock per run, CHROMIUM_KEEP_GL_SWITCHES=1, the hub without LibreOffice.

| build                         | GOs | a flip of another cue after the GO's receipt | `seen` after the receipt (ms)         |
| ----------------------------- | --- | -------------------------------------------- | ------------------------------------- |
| before (41d3700 + the stress) | 132 | 7 (0, 1, 3, 3 per run)                       | median 0.8-1.9, p90 2.7-9.3, max 19.9 |
| after (954b7f3 + the stress)  | 132 | 0 (0, 0, 0, 0)                               | median 0.9-1.1, p90 3.9-6.6, max 8.2  |

The 7 hits before the fix (ms from the link's GO record; the frame that drew the flip, start and length; `seen`):

| flip of the replaced cue | flip at | its frame (start, length) | `seen` at |
| ------------------------ | ------- | ------------------------- | --------- |
| picture                  | +1.4    | -6.4, 7.8                 | +7.5      |
| picture                  | +6.7    | -23.8, 30.5               | +17.4     |
| picture                  | +7.4    | -5.7, 13.1                | +13.2     |
| other (base path, twice) | +3.4    | +3.1, 0.3                 | +9.3      |
| picture                  | +3.8    | -16.4, 20.2               | +4.9      |
| picture                  | +5.1    | -3.6, 8.7                 | +12.1     |
| picture                  | +6.6    | -19.3, 25.8               | +19.9     |

So the window was measured, not inferred: in six hits the frame that drew the replaced cue's picture began before the
GO and drew for 7.8-30.5 ms (a first draw of a 1920x1080 picture on SwiftShader), and the render worker took `goSeen`
only after it (4.9-19.9 ms after the receipt). In one hit the frame began 3.1 ms after the receipt, but `goSeen` was
still queued (taken at +9.3): a frame that starts after the GO can draw the older cue too, because the message waits
behind other tasks.

After the fix: in the 132 GOs the counter applied 12 GOs at a frame before their message, and 8 frames were taken back
and drawn again (frames that began 2.7-7.3 ms before the receipt and lasted 5.6-14.5 ms in all); none left a flip of
another cue stamped after the receipt, and no GO failed to flip.

## 2. The fix

The read at the frame has to be synchronous, and no web API gives a worker another thread's state during a task
except shared memory: postMessage, MessagePort and BroadcastChannel are queued tasks, and the frame is one task. The
output window was not cross-origin isolated (no COOP, ADR 0003), so it had no SharedArrayBuffer. It is now, by
`Document-Isolation-Policy: isolate-and-credentialless` on output origins (apps/hub/src/static.ts): this isolates the
document without COOP, so the opener handle stays (checked in this Chromium 158: `crossOriginIsolated` true in the page
and its workers, `window.opener` kept; without the header both false). Credentialless: a cross-origin subresource
without CORP still loads, without cookies (the output loads only its own origin today). A browser without the header,
or a page that is not a secure context, is not isolated: then there is no counter and the output works as before with
`goSeen` alone (the window of section 1 stays there). ADR 0003 and design/21 state the header.

- packages/renderer/src/go-counter.ts: a 3-Int32 SharedArrayBuffer (sequence, odd while written; cue; GO number).
  `GoCounterWriter.write` (one writer), `GoCounterReader.changed` and `take` (the newest GO; a write in progress is
  waited out, bounded; a writer terminated mid-write is closed by the next write).
- The link (apps/output/src/picture-link.ts `goReceived`) writes the counter for a GO that moved the live cue (as
  `goSeen`), BEFORE it stamps the receipt (the trace `go` record). The host makes one buffer when
  `crossOriginIsolated` and hands it to every link and render worker generation (link init, render init).
- The render worker's engine (packages/renderer/src/engine.ts, `EngineHost.goGuard`, bound to `CueFlips.goGuard`):
  1. before the frame flips anything, every GO the counter shows is applied as its `goSeen` (an older cue's pending
     flips dropped, older pending cues settled, a `seen` record with `frames` 1);
  2. when a flip may happen this frame, every layer is checkpointed (`LayerStack.checkpoint`; bitmaps the frame lets
     go wait in a preallocated list until `commit`);
  3. after the draw the frame is stamped (the stamp `afterFrame` uses, `CueFlips.takeStamp`), THEN the counter is
     read. A GO that arrived while the frame flipped a layer takes the frame back: the layers return to the
     checkpoint (`restore`; nothing they let go is released), the GO is applied, and the frame is ticked and drawn
     again, at most GUARD_REDRAWS (3) times. A GO during a frame that flipped nothing is applied before the frame's
     presented cues are settled.
- Why it holds: the counter is written before the link's stamp, and the frame is stamped before the counter is read;
  Atomics are sequentially consistent. If the read sees no new GO, the link's write comes after the read, so the
  link's stamp is after the frame's stamp: that frame is not 'after the GO' by O38. If it sees one, the frame is taken
  back. A frame is committed when its task ends, after the stamp, as before.
- No flip is delayed: the GO's own flips come later by their own messages; a frame taken back is ticked again in the
  same task and every flip the GO does not drop (another layer's, the base path's) happens on that same frame. The
  cost is one more draw in the rare frame that a GO lands in (5.6-14.5 ms in all in the 8 cases above).

Tests, each red first:

- packages/renderer/src/go-guard.test.ts (the real engine and cue flip, a recording compositor, the link played by a
  GoCounterWriter that writes inside `draw`). With engine.ts and stacks.ts at 41d3700:
  `AssertionError: a flip of the replaced cue stamped after the GO receipt: expected [ [ 5, 'picture' ] ] to deeply
  equal []`; `expected [ '|F5', 'bg2|P5' ] to deeply equal [ 'bg2|P5', 'bg2|F5' ]`; `expected '|P5' to be '|F5'`;
  `expected [ '|A', '|P5' ] to deeply equal [ '|P5', '|A' ]`. The no-counter case passes on both (the old path).
- apps/output/src/picture-link.test.ts 'O46 (Q167): the GO counter at the link', with the write after the stamp:
  `expected [ [ 'go', 1, null ], [ 'go', 2, 1 ] ] to deeply equal [ [ 'go', 1, 1 ], [ 'go', 2, 2 ] ]`.
- apps/hub/test/output-isolation.test.ts without the header: `expected undefined to be 'isolate-and-credentialless'`.
- go-counter.test.ts and the stacks.test.ts checkpoint cases are new modules' tests; each is red under its mutation.
- Mutations (tools/mutations, plan section 6 rows), Expect lines learned, then `pnpm mutate <id> --run`: 'red as
  expected, reverted' for gc1 (no take-back after the draw: the check removed; 3 go-guard cases), gc2 (the write after
  the stamp), gc3 (no apply before the flips), gc4 (a write in progress taken), gc5 (a take-back releases what the
  restored frame shows), gc6 (restore forgets an upload of unmoved content), gc7 (no header), gc8 (the counter GO
  taken, not applied). gs2 and ef2 were stale on the new code and were rebased (red as expected again).
  tools/mutate.test.ts 357/357.
- prerender-version.test.ts: go-counter.ts is in NOT_PIXELS (presentation; the digest is unchanged).

## 3. Arm M x50 (O43's procedure, as tier 2 runs it)

At c257b43 (the product as pushed; built with `pnpm build` under the lock), 16:10-16:56 UTC: 50 runs of
`CHROMIUM_KEEP_GL_SWITCHES=1 flock /dev/shm/b1/heavy.lock taskset -c 0,1 pnpm -s exec playwright test
e2e/prerender.spec.ts --project=chromium --retries=0 -g 'arm M:'`, one run per hold of the lock, nothing else heavy.

- 50 of 50 passed. No 'a flip of another cue after the GO', no 'never flipped', no other failure, so no ring to
  diagnose and no fix.
- Arm M's reload step, the next GO's picture hold: min 2.8, median 13.7, max 45.2 ms (bound 183.3 ms).
- Against the gate: epochs 3 (attempt 2) and 5 each stopped on this reload step once, at one baseline run each.

## Checks

- Whole unit suite at c257b43 under the heavy lock (taskset 0,1), 16:56-17:14 UTC: exit 0, 629 files, 8016 passed,
  1 skipped (the same skip as earlier green heads).
- `pnpm typecheck` 0 and `pnpm lint` 0 at c257b43; `biome check docs/design/29-b1/` clean with these notes.
- Honesty about pushed heads: 3b47deb and 4fbec54 were pushed with a typecheck error in the new picture-link test (the
  trace wrapper returned void; vitest ran it green). 954b7f3, pushed with them, fixes it; every head from 954b7f3 on
  typechecks.
- An earlier run of the renderer, output and hub suites under the lock (before c257b43) failed only
  prerender-version.test.ts: go-counter.ts, a new renderer file, was digested; it is presentation and is now in
  NOT_PIXELS (the recorded digest is unchanged, 7/7).

## Open items

- None of this step's plan items. The gate's epoch 6 (O47) is the next step, not this one.

## Asks

- (non-blocking; owner) O46 needed shared memory, so the output window is now cross-origin isolated by
  `Document-Isolation-Policy: isolate-and-credentialless` (no COOP: the opener of ADR 0003 stays). Please confirm the
  header. Where it does not apply (a browser without it, a page that is not a secure context such as plain http to a
  LAN address, the Pages demo), there is no counter and the in-frame window of section 1 remains as under O42.
