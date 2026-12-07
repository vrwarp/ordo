# GateFix2: arm L's hooked window red on the clean tree (gate epoch 2, fx4 baseline) (2026-12-07)

Worktree /home/user/wt/GateFix2, branch b1r/GateFix2, from origin/claude/gallant-cray-w126y8 at 61fbcf4. Commits
50dd1f5 (the fix, its test and mutation gf2a) and dfed2a5 (a print-only clock line in arm L's hooked window).

## Diagnosis (from the gate's 14 diagnostic dumps, scratchpad b1r/gate/diag-fx4/)

The gate notes named three forms. The first one has a product cause:

- **Every GO in every dump carried `rttMs 0`.** That is 14 of 14 dumps, about 190 GOs. A real WebSocket round trip
  through the hub is 1-2 ms (see the runs below). `HubConnection` added the welcome as a clock sample with its read
  time as its send time (`addSample(Date.now(), m.hubMs, Date.now())`, packages/client/src/hub.ts, unchanged since
  main). RTT 0 is the minimum, and `estimateOffset` keeps the minimum-RTT sample of the last 8. A page sees the
  welcome plus 4 burst pings, then one ping every 3 s, so the welcome stays the chosen sample for every arm window.
  Its offset is `hubMs - readTime`, minus the delay between the hub's stamp and the window's read of it. The window
  reads the welcome while it is loading the page, and a busy load gives a large delay. Hub and window share one PC
  and one Date.now(), so the true offset is 0. Diagnostic run 10 read its welcome about 20 ms late. Its hub clock
  then ran about 20 ms behind for the whole page, which is the gate's `schedMs 15-22`. Each GO's flip and its 150 ms
  give-up (due = max(receipt, send, `at`) + 150) waited those 20 ms, so the stand-ins were drawn at +180..200 ms,
  behind the next GO (form 1: unseen and stale). The tier-0 L-nolo failure (form 3: two picture or stand-in flips
  at +179.5 ms, 0.5-0.9 ms after the next GO) matches this arithmetic too. No dump was taken for that run, so this
  is inferred, not shown.
- This is a product defect, not one of the test's. Every output window on a slow page load ran up to its welcome's
  read delay behind the hub, and every scheduled flip waited for it. On one PC that is a skew between screens. It
  was also present on main.

Form 2 (one 83 ms frame between the give-up and the stand-in's draw) has no product cause in the dumps. The give-up
was on time, and the frame coincides with the hooked picture decode starting at the give-up, on 2 pinned CPUs. See
the residual below.

## Fix (50dd1f5)

`HubConnection` stamps `helloAt` when the socket opens and sends its hello. The welcome's sample is now
`addSample(helloAt, hubMs, readTime)`: a real round trip (hello to read). A late-read welcome now has a large RTT,
and the burst pings' small RTTs set the clock. The midpoint keeps a welcome-only estimate within RTT/2. Nothing else
changed: no bound, no rule, no window spacing.

Test: packages/client/src/hub.test.ts, a new describe 'HubConnection clock sync (GateFix2 ...)'. The hello goes out,
the hub stamps 5 ms later, and the window reads the welcome 20 ms after that (thread blocked). The test asserts
`rtt` 25 and |offset| <= 12.5 after the welcome. After the four burst pongs it asserts `rtt` <= 1 and |offset| <= 1.

Red first, at the parent's hub.ts (13:53Z, CPUs 2,3, nice 19):

```
FAIL  packages/client/src/hub.test.ts > HubConnection clock sync (GateFix2: ...) > a welcome read late does not set the clock: the burst pings with a smaller round trip do
AssertionError: expected +0 to be 25 // Object.is equality
```

I also ran it red with the two welcome assertions removed, to show that the decisive assertion fails on its own:

```
AssertionError: expected 20 to be less than or equal to 1
 ❯ packages/client/src/hub.test.ts:504:36   expect(Math.abs(clock.offset)).toBeLessThanOrEqual(1);
```

Green with the fix: 20 of 20 in hub.test.ts, and 68 of 68 in packages/client.

Mutation tools/mutations/gf2a.patch puts the zero-RTT welcome sample back. `pnpm mutate gf2a -- npx vitest run
packages/client/src/hub.test.ts` gave: `gf2a run 1 1/20 red, 1/20 failed, every Expect matched ... mutation gf2a: red
as expected, reverted`.

dfed2a5 adds `clockLine` to arm L's hooked window. It prints `arm L hook: clock schedMs max X p50 Y over N GOs, rttMs
...`. It is print only, and no verdict reads it.

## Runs at the fix (build of 50dd1f5 plus the print; fx4's command: `taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts --project=chromium --retries=0 -g 'arm L:'`, each under the heavy lock, not niced)

These are diagnostic runs, not gate evidence. Logs are in scratchpad gf2/ (fix-1..10.log, dump-1..6.log and
.hook.json; the dump runs had a temporary GF2_DUMP line, since removed).

| runs                | load (1 min) | result                                                                          |
| ------------------- | ------------ | ------------------------------------------------------------------------------- |
| fix-1..5 13:55-14:00 | 7-29         | CONTAMINATED: my own typecheck (`pnpm -r --parallel`, CPUs 2,3) overlapped them |
| fix-6..10 14:00-14:05 | 1.6-5        | 3 pass, 2 FAIL (late, see below)                                                |
| dump-1..6 14:06-14:12 | 1.5-2.4      | 6 of 6 pass                                                                     |

The contaminated runs are listed for completeness. fix-1 and fix-3 passed. fix-2 and fix-4 lost two hooked GOs each
(late, and one stale at +187.3 vs successor +182.8). fix-5 failed O11 in window 0, with a warm beat gap of 215.3 ms.
I do not count them either way. That was my error: unlocked work should not have run beside a timing run.

- **Clock: fixed in all 17 runs.** `schedMs max 0.0 p50 0.0` on every hooked window, with `rttMs` 0-2 (0 is a ping
  whose RTT rounds to 0 ms). At the parent, the gate's dumps showed `rttMs 0` on every GO and `schedMs` up to 22.
- **Residual: a stand-in hold over 183.3 ms, 2 of 11 clean runs.** It is always a GO with no skew:
  - fix-7, GO 12 cue 13 (the burst's last GO): `hold 189.8 ms - 0.2 ms (timer) = 189.6 ms > 183.3 ms; 2 stalled
    frames`.
  - fix-9, GO 9 cue 7: `hold 188.5 ms - 3.5 ms (timer) = 185.0 ms > 183.3 ms; 0 stalled frames (+1 runs at the
    edges)`.

  The 78 stand-in GOs of the 6 dump runs split the hold into parts. Each line gives min / p50 / p90 / max in ms:

  | part                                     | min   | p50   | p90   | max   | note                           |
  | ---------------------------------------- | ----- | ----- | ----- | ----- | ------------------------------ |
  | receipt to first job send                | 0.1   | 0.4   | 3.2   | 9.7   | the give-up anchors on the send |
  | receipt to give-up                       | 150.3 | 150.9 | 155.0 | 160.3 | 150 plus the send delay        |
  | give-up to the render worker's flipCue   | 0.0   | 0.4   | 9.1   | 12.4  | the worker is busy in a frame  |
  | flipCue to drawn (rAF plus draw)         | 4.4   | 10.8  | 19.4  | 24.8  |                                |
  | hold (receipt to drawn)                  | 155.1 | 167.0 | 174.8 | 181.8 |                                |

  The bound leaves 33.3 ms (two frames) after the 150 ms give-up. The parts after it add up to about 47 ms at
  their maxima. Their sum stays under 33.3 in a typical GO. One or two stalled frames on 2 pinned CPUs push it over.
  Q141 does not subtract the send delay, and guidance 58's test #1 fixes it (`due = max(receipt, sendAt) + 150`).
  This tail was present at the parent too: the fx4 baseline itself was this form (186.7 vs 183.3 with 3 stalled
  frames, sched 3.0), and so was diagnostic run 11.

No fix for the residual is made here. Every candidate changes a recorded rule or a test bound. See the ask.

## Checks at the head

- At dfed2a5, under the heavy lock (14:14Z): typecheck exit 0 and lint exit 0 (31 warnings, as before). Unit:
  `Test Files 626 passed (626)`, `Tests 7967 passed | 1 skipped (7968)`.

## Test-honesty review of the fix (guidance 26, lens 4)

1. Mutation row: gf2a restores the defect exactly, a one-line revert of the sample's send time. It goes red for the
   stated reason: the Expect names the new case, and the failing assertion is the RTT and then the offset, not a
   compile error. It ran red as shown above. There is no e2e mutation. The e2e evidence is the print line, the
   gate's parent dumps (rttMs 0, schedMs 15-22) against 17 runs at the fix (schedMs 0). I label this as
   diagnostic, not as a gate verdict.
2. Assertion versus claim. Claim: a welcome read late no longer sets the window's hub clock once round trips with a
   smaller RTT exist. The weakest program that passes would ignore the welcome entirely (no sample). That program
   passes the after-pings assertions but fails `rtt === 25` after the welcome. A program that stamps the welcome's
   send time anywhere other than the hello's send fails `rtt === 25` too. A program that resets samples on each pong
   would pass, and it does not have the defect. No program with the defect passes: the zero-RTT welcome gives offset
   20.
3. Stand-in bound: unchanged. Arm L still fails a stand-in drawn over 183.3 ms. The residual above is that check
   working, not hidden.
4. and 5. Arm I's causal check and the report-only scope are untouched.
6. No `.skip`, retry, loosened bound or widened tolerance. The e2e diff adds one print line, and no verdict reads it.
7. Labels: the clock line is print only. The residual figures are diagnostic, and I name them so.
8. Fakes: FakeWebSocket answers pings at once (RTT 0). A real hub answers in 1-2 ms. The test's after-pings bound
   (<= 1) holds with the fake. The real runs show RTT 0-2 and schedMs 0, so nothing passes only on the fake.

Verdict: PASS for the fix's test. The residual is open (ask below).

## Open items

- Arm L's hooked window still fails on 2 pinned CPUs in about 2 of 11 clean runs (form 2: stand-in hold
  185.0 and 189.6 ms against 183.3). The gate's fx4 baseline would still go red at that rate. This needs the owner
  (ask).
- The non-blocking N-lo O11 warm-gap item from the gate is not looked at here (tier 4-5 group).

## Asks

- (blocking for the next gate attempt; owner) The clock skew is fixed (form 1, and form 3 by inference). What remains
  is that arm L's hooked window fails the 183.3 ms stand-in hold on 2 pinned CPUs in about 2 of 11 clean runs. The
  parts after the 150 ms give-up are the send delay (up to 10 ms), the render worker's message wait (up to 12 ms),
  and rAF plus draw (up to 25 ms), plus any stalled frame. Choose:
  - (a) Anchor the give-up at the GO's receipt when its first job is sent in the GO's own handling. This keeps
    max(receipt, send) for liveSince cases only. It changes guidance 58's rule #1 and saves up to 10 ms.
  - (b) Post the stand-in flip to the render worker at the GO, scheduled at receipt + 150 ms, and cancel it if the
    picture or fallback lands first. This is a product change with a new cancel path. It saves the message wait.
  - (c) Accept the 2-CPU tail for this hooked window only: run it on 4 CPUs, or make it report-only on 2 pinned
    CPUs. This is a test-scope change.
  - (d) Leave the bound and the window as they are, so the gate stays red here.

  The gate's question also stands: is a frame committed before a newer GO but drawn after its receipt still
  'stale'? It was seen once, in contaminated run fix-4.
