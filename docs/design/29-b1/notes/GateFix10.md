# GateFix10: the gate's epoch 10 stop (fx3 baseline, arm J hooked window, a refused live stand-in) (2026-12-09)

Worktree /home/user/wt/GateFix10, branch b1r/GateFix10, from origin/claude/gallant-cray-w126y8 at 3153ae1. Commits:
the fix with its tests and the rebased mutations, the two new mutations with their plan section 6 rows, these notes.
APP_VERSION unchanged (0.12.5).

## Result: the refusal is found (`not-owner`) and fixed failing-first; the trace now says which rule refused

Asks of the gate (epoch 10, gate.md 'Epoch 10'): (1) carry `why` into the link's `gone` trace record, red first, find
which of offerStandIn's three refusals fired, fix it failing-first. Done, below. (2) the 40 s `newPage`: not touched
(non-blocking, open item).

## Diagnosis (from the failed run's decoded link trace and flip ring, scratchpad b1r/gate/diag-e10a1/)

Arm J's hooked window, trace GO 7 (cue 7, a jump back after GO 6 to cue 13, the deck's last cue, so nothing was
armed: the render worker's expected cue was -1). Times in ms from the link's GO record:

| record                                                | ms     |
| ----------------------------------------------------- | ------ |
| L go 7 (cue 7); goSeen posted to the render worker    | 0.0    |
| L fbstart / send fallback, picture, stand-in (job 27) | +0.4   |
| R seen cue 7 go 7, `frames` 0 (by the goSeen MESSAGE) | +5.9   |
| L jobstart / gone si:7 / jobend of job 27 (one burst) | +12.3  |
| L giveup cue 7 `shown none`                           | +150.7 |
| L held picture 7 (decode delayed 150 ms by the hook)  | +192.3 |
| R flip cue 7 picture                                  | +209.8 |

The link posts, in its GO turn and on the link-to-render port: goSeen (at receipt), then expectFlip (cue 7, go 7),
before it sends the stand-in job to the asset worker. The asset worker posts the stand-in on its OWN port to the render
worker. The render worker was busy for 5.9 ms after the GO (its `seen` came by message, not by the counter), so when it
turned, goSeen, expectFlip and the stand-in were all queued. Messages of two MessagePorts have no order between them
(each port's messages are dispatched one task at a time; the ports interleave): goSeen ran, then the stand-in, then the
expectFlip. At the stand-in, cue 7 was neither held (no flipCue yet) nor expected (the expectFlip not yet run; the
expected cue was -1), so `offerStandIn` refused it as not owned (D3). Of the three reasons: not 'slot-held' (goSeen had
settled every older pending cue, so no held cue owned the slot) and not 'host' (a 1920 bitmap of the same draw as the
other 58 held stand-ins). The give-up then had nothing to show (Q131) and the hook-delayed picture flipped at +209.8.

Why only here: on a GO to the armed cue the expected cue already is that cue, so the race is harmless; on a jump to an
unarmed cue it needs the render worker to be busy long enough for the asset worker's stand-in draw to finish first.
The plain window's one "live stand-in gone without held" (cue 6 at its GO 7) is a different, harmless case: cue 6's
fallback had already presented (+3.7) and the link had armed cue 7 (+4.9) before the stand-in came, so it was rightly
refused (cue 6 shown, not held). The plain window's 15 armed stand-ins gone without held are the O5 rule at work (the
live cue's stand-in still held its slot when the next cue's armed stand-in came; inferred from the order of records,
the trace had no reason then); they are not this defect and not changed.

## Fix (efbe7bf)

- packages/renderer/src/picture-contract.ts: `PictureGone.refusal` (`GoneRefusal`: 'not-owner', 'slot-held',
  'malformed', 'host', 'standin-key', 'stack', 'fit'); CueFlips sets it on every 'refused' report.
- apps/output/src/picture-contract.ts, picture-link.ts: the link's `gone` trace record carries `why`, `slot` and
  `refusal`; TRACE_REQUIRED.gone is now ['why', 'slot'].
- packages/renderer/src/cue-flip.ts: the cue of the newest goSeen (message or GO counter) owns the stand-in slot as
  the expected cue does (`ownsSlot`, also in `prune`), until its own expectFlip (any) or an ok flipCue of that cue, or
  a base flip of it. A stand-in that is not owned first polls the GO counter (when the window shares memory) and
  applies a GO it shows as goSeen would, so a stand-in that overtakes even the goSeen message is kept. The O5 rule
  (a held cue's stand-in is never displaced) is unchanged: the GO seen ranks with the expected cue, after a held one.
- apps/output/src/picture-fakes.test-util.ts: the render fake models the same rule (goCue) and refusal reasons.
- Mutations ab7, ab14, c1bf, f2, f3, f4, m2b: the same breakages rebased on the moved lines (f4 keeps the GO-seen
  owner, so it still drops only the held cue's ownership). Each `pnpm mutate <id> --run`: red, every Expect matched.

Owner decisions checked: O5 (held first, else expected) kept, with the GO seen read as the expected cue learned early;
Q131 unchanged (nothing held and no stand-in: the previous slide stays); O46 counter use unchanged (the counter is only
read, outside a frame, as the goSeen message would apply it). No bound, arm or assertion changed.

## Red first (quoted)

Trace and refusal reasons, before the code (11 red, scratchpad gf10/red1.txt):

```
× B1 picture race on the fake sides ... > a 'gone' record carries the report's why, slot and refusal (GateFix10: ...)
× B1 picture race on the real sides ... > a 'gone' record carries the report's why, slot and refusal (GateFix10: ...)
× CueFlips > every refusal names its rule (GateFix10: the link trace says which one fired)
× render side contract (fake|real) > S2 / S5b / S8 / S13 (refusal 'not-owner' / 'slot-held' / 'standin-key' / 'stack')
Tests  11 failed | 248 passed (259)
```

The fix's contract case S5c (goSeen, then the GO's stand-in, then its expectFlip), before the owner rule, on both
sides, with the refusal reason the new trace field gives (the epoch's form exactly):

```
FAIL apps/output/src/render-side.contract.test.ts > render side contract (real) > S5c GateFix10: ...
- Expected  ObjectContaining { "key": "si:E", "slot": "standIn", "why": "evicted" }
+ Received  { "at": 12, "key": "si:F", "layer": 1, "refusal": "not-owner", "seq": 1, "slot": "standIn",
              "t": "pictureGone", "why": "refused" }
Tests  2 failed | 2 passed | 92 skipped (96)      (S5c fake and real red; S5d green, it holds the old rule too)
```

The GO counter case (a stand-in before any message of its GO), with the counter poll removed:

```
× CueFlips > GateFix10: a GO's live stand-in that comes before any message of the GO is kept when the link's GO counter shows the GO
AssertionError: expected [ [ 'pictureGone', 'si:7', …(1) ] ] to deeply equal [ [ 'pictureHeld', 'si:7', '' ] ]
```

S5d (the GO seen owns the slot only until its own messages) with expectFlip's `goCue = -1` removed:
`× render side contract (real) > S5d ... → expected [] to deeply equal [ ObjectContaining{…} ]`.

Committed mutations (plan section 6 rows gf10a, gf10b): `pnpm mutate gf10a --run`: `gf10a run 1 1/26 red, 1/26
failed, every Expect matched`; `pnpm mutate gf10b --run`: `gf10b run 1 1/48 red, 1/48 failed, every Expect matched`.

## Runs

All times UTC, 2026-12-09.

- Unit (renderer and output, while coding): 174 files, 2298 tests; then the whole suite at efbe7bf under the heavy lock
  (20:00-20:09): 632 of 633 files passed, 8067 tests passed, 1 failed: packages/pptx-scene/src/smartart.test.ts M6
  "leaves SmartArt to LibreOffice past the drawings a deck may read" (`expected 5176.33 to be less than 5000`), an
  O18 test; re-run once alone under the lock: 20 of 20 passed (3939 ms). An earlier whole-suite run (before the seven
  mutations were rebased) failed tools/mutate.test.ts for ab7, ab14, c1bf, f2, f3, f4, m2b ("applies to the code as it
  stands"); they were rebased into the fix commit before it was pushed (no red commit), and tools/mutate.test.ts then
  passed 377 of 377. Typecheck 0, lint 0 errors at the pushed head (db13996).
- Mutations, `pnpm mutate <id> --run`: ab7, ab14, c1bf, f2, f3, f4, m2b, gf10a, gf10b: all red, every Expect matched.
- Build under the lock 20:10Z, exit 0. Arm J at 1920 (`CHROMIUM_KEEP_GL_SWITCHES=1 flock ... taskset -c 0,1 pnpm -s
  exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g "arm J: "`, the fx3 baseline's form):
  six runs at the fix (20:10-20:26Z), then four at the base 3153ae1 (own worktree /home/user/wt/GateFix10-base, its
  own build) alternated with four at the fix (20:27-20:49Z).

The hooked window runs in one of two modes: in most runs the live fallback draw (5 ms) lands before the 150 ms
give-up, so the hook's late pictures never need the stand-in ("0 stand-ins"); in some runs the fallback does not
start before the picture and the stand-in path carries every GO ("28-30 stand-ins"). Only the second mode exercises
this defect. In the gate's own logs for this code key, 13 of 15 hooked windows ran in the first mode.

| side         | runs | hooked windows in stand-in mode | of those failed (late GO)                                                                                                   | other failures                                                                             |
| ------------ | ---- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| base 3153ae1 | 4    | 2 (28 and 29 stand-ins)         | 2: base-3 GO 4 cue 7 +193.7 ms (the epoch's GO), base-2 GO 23 cue 10 +190.6 ms (live stand-in refused, `giveup shown none`) | base-2 also GO 25 cue 4: a 133 ms render frame stall delayed the flipAck, sends at +104 ms |
| fix efbe7bf  | 10   | 3 (30, 30, 30 stand-ins)        | 0 (90 GOs, 0 lost, 90 stand-ins replaced)                                                                                   | 2, in the PLAIN window (below)                                                             |

Base-2's GO 26 (trace numbering) shows the defect again: the live stand-in of cue 10 `gone` at +4.9 ms with no held,
the give-up `shown none` at +150.6, the picture at +174.8 (decoded from base-2's trace.zip with scratchpad
gf10/dec.py; the base has no `refusal` field yet).

The two failures at the fix, both in the plain window (no hook, no stand-in), not in the path this step changes:

- run 5: GO 28 cue 10 flipped its picture at +196.2 ms with the link's give-up timer 12.5 ms late (183.7 against
  183.3): the link thread was late (the trace was overwritten by run 6, so no more is known).
- run 6: O11 failed: a warm asset beat gap of 206.4 ms "with no fault injected, not one one-turn draw". From its
  trace: the window's very first picture decode (job 2, armed, right after the first job, a stand-in, ended, so the
  generation was warm) ran one decode slice of 253 ms (from -226.4 to +26.8 ms around the gap's end) on a fresh page;
  no GO was near it. Not this step's code (the asset worker and the link are unchanged here); listed for the owner
  below. Nothing was re-run to make it pass.

## Lens 4 (test honesty) review of the fix (guidance 26)

1. Rows and patches: gf10a (S5c real side) and gf10b (cue-flip counter case) are in plan section 6 and under
   tools/mutations/, apply at this head (tools/mutate.test.ts green) and go red for the stated reason (Expect matched,
   quoted above). The fake's rule has no own mutation; f4 now also turns fake S5c red, and S5c runs on the fake.
2. Claim versus assertion. Claim: "a GO's live stand-in that reaches the render worker after the GO's goSeen and before
   its expectFlip is kept and flips at the give-up". S5c asserts held (not refused), the slot kept through the GO's own
   expectFlip and a frame, the stand-in flipCue 'ok' and the stand-in live. Weakest passing program: one that accepts
   every stand-in (no owner rule); S2, S5d (both parts) and f2 rule it out. One that keeps the GO seen as an owner
   forever: S5d's second part (a newer expectFlip, then a late stand-in of the GO's cue: refused) rules it out (shown
   red with the clear removed). One that never clears on flipCue/baseFlip: not caught by a unit case; it only keeps a
   late stand-in of a shown cue until the next expectFlip prunes it (no flip: the link never flips a stand-in over a
   shown cue, cue-flip 'a stand-in is never flipped over a cue already shown'). Listed, not a finding of the claim.
3. Stand-in versus bound: the fix makes a stand-in flip possible where none was; it cannot make a late real slide pass
   arm J/L, whose verdicts count a stand-in-only GO and require the real slide (O22 STANDIN_REPLACE_MS) unchanged.
4. Not a causal-check change. 5. No report-only change. 6. No `.skip`, retry, bound or tolerance changed; existing
   assertions only gained the `refusal` field (S2, S5b, S8, S13) and S5b's caps gained 'gone' (it now reads goneMsgs;
   both sides have the cap). 7. Labels: the race itself (two ports) is reconstructed in unit form (S5c sends the
   messages in the epoch's order); the browser proof is the arm J runs above, which cannot force the interleaving
   (the failure was 1 in 6 runs). 8. Fake versus real: S5c and S5d run on both; the counter case is real only (the fake
   has no counter).

## Open items

- The arm J (and K) hooked window exercises the stand-in path only when the fallback does not win the race (2 of 15
  gate windows at this key, 5 of 14 here): a run can pass the hooked window without testing it. Not changed (an arm
  change is a test change for the owner); asked below.
- Run 6's O11 stop form (the first picture decode of a fresh page blocking the asset thread 206-253 ms just after the
  fresh grace ended) and run 5's 12.5 ms late link timer could stop the next epoch's arm J or fx3 baseline; not
  investigated in this step (outside its change); asked below.

- Ask 2 of the gate (non-blocking): the second arm window's 40 s `newPage` in the failed run; not investigated here.
- The plain window's armed stand-ins refused by O5 while the live cue's stand-in held the slot (15 in one window): a GO
  to such an armed cue has no stand-in if its picture is not held. By design (O5, the Q131 comment in picture-link.ts
  newGo); the new `refusal` field will show them as 'slot-held' in future traces.

## Continuation 2 (2026-12-09, 20:50-21:20Z): the open items, investigated (no code change)

The fix, its tests and mutations are at b588d39 and unchanged. This continuation looked into the two open items
under "Open items" that could stop the next epoch. Nothing was committed to code, and nothing was loosened.

### Run 6's O11 stop: what blocked the asset thread is not the picture decode

From run 6's decoded link trace (scratchpad gf10/run6/snap-0.json), times in ms from the 206.4 ms gap's end:

| record                                          | ms              |
| ----------------------------------------------- | --------------- |
| send job 1 (armed stand-in), job 2 (armed pic)  | -570.6          |
| jobstart 1 (stand-in); fresh gap 168.6 ms ends  | -545.1; -375.0  |
| jobend 1 (generation now warm); jobstart 2      | -358.3          |
| decode slice of job 2                           | -226.4 to +26.8 |
| warm gap 206.4 ms (beats stopped at about -206) | 0.0             |
| jobend 2, held picture 0                        | +37.4           |

The window's other 43 decode slices took 13-56 ms (cue 6's own picture, decoded again later: 25.5 ms). The base's
base-2 first window shows the same 223 ms first decode, but there jobs 1 and 2 started together (+195.5, +195.6) and
the gaps it caused (up to 98.9 ms) began while the generation was still fresh. So whether a window fails O11 depends
on whether the stand-in job ends before the first decode starts. Across the gate's and this step's arm J/K/L logs at
1920 (188 windows), the warm gap was over 160 ms in 3 windows: run 6 (logged twice) and one hooked window, which is
exempt (fault injected).

Two measurements show that the decode is not what blocks the thread:

- A bare Chromium worker (the suite's switches, taskset 0,1, under the lock; scratchpad gf10c/exp.mjs) decoded a
  1920x1080 PNG with the same 0.35 noise, from memory and from OPFS. First and second decode: 9-29 ms. The 5 ms
  interval's longest gap stayed 5-7 ms. createImageBitmap(blob) does not block a worker's thread, and the first decode
  costs nothing extra. (A first attempt that timed the base64 conversion with the decode read about 200 ms and was
  discarded.)
- A Chrome trace of one arm J run at the fix (a local, uncommitted startTracing around the plain window, reverted;
  scratchpad gf10c/t1.json, 21:00Z, the run passed: warm 60.6, fresh 81.5). The window's first picture decode ran on
  a ThreadPoolForegroundWorker (`ImageDecoder::DecodeFrameBufferAtIndex` 16.6 ms), not on the asset worker's thread.
  On the asset worker's thread, the fresh page spent 194.7 ms in `v8.compileModule` and 313.6 ms in
  `v8.evaluateModule` of asset.worker-*.js, before its first job. The render worker's thread had 11
  `V8.InvokeApiInterruptCallbacks` of 10-73 ms (421 ms in all, no child events) inside microtask runs.

So the 206 ms in run 6 was something else on the asset worker's thread (or the thread was descheduled) while the
decode ran on the pool. Run 6's trace was not a Chrome trace, so its cause is not known. Candidates the passing trace
shows: module evaluation that has not finished, interrupt callbacks of 40-70 ms, and the two pinned CPUs being shared
with SwiftShader's GPU process (epoch 9's note). This is not fixed here; it needs a Chrome trace of a failing window,
and the failure rate is about 1 in 90 plain windows. Asked below.

### Ask 2 of the gate: the second window's 40 s newPage

This was not traced here. It has the same form as epoch 9's arm M freeze (gate.md "Epoch 9": the page's main thread
starved for about 40 s, with SwiftShader's GPU process at 170-210 % of the two pinned CPUs). That is already the
owner's question under O53, ask 1, and this step adds nothing to it.

### Checks at 8411fe0

- Lint: 0 errors.
- Typecheck: 0.
- Whole unit suite under the heavy lock (21:07-21:30Z): 633 of 633 files, 8068 tests passed, 1 skipped.

### Open items after continuation 2

None of this step's plan items are left. Asked of the owner:

- Arm J/K hooked windows use the stand-in path in only some runs (above). Changing that is a test change.
- Run 6's O11 form (a warm 206 ms beat gap on a fresh page) can stop an epoch about once in 90 plain windows. Its
  cause is not the decode. Tracing it needs a Chrome trace of a failing window (a diagnostic switch in the arm) or an
  owner decision.
