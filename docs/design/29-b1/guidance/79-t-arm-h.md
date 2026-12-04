# 79. Ticket: arm H as code (toggles, windows, attribution, A/A, ledger, driver)

Advisor, read-only, at origin/claude/gallant-cray-w126y8. Builds on 18 (causes H1-H7, Step 0 table), 23 step 4
(order, two extra classes, per-GO counts, stop rule), 3 C1-C2 (vacuous causal check without `role`; off-vs-off A/A).
Not run. Line numbers are from `git show` at the branch tip on 2026-12-04; recheck before editing.

## Facts found in the code (what exists, what does not)

- `apps/output/src/switches.ts:49-53` parses `?picture=off` (test mode only) into `OutputSwitches.picture`.
  **It is not consumed**: `apps/output/src/main.ts:39-49` builds `OutputHost` without it, and `host.ts:44-48`
  (`HostOptions`) has no picture field. Toggle (a)/(d) is therefore a no-op today. This is the first thing to fix.
- No arm H toggles (b)-(g) exist anywhere; the link trace itself is a stub (see Addendum). `ChaosHooks` (`host.ts:1054-1064`) has only killWorker, injectDelta,
  verifyCache: no trace or ring dump hook.
- `LinkTraceKind` (`picture-contract.ts:94-105`) has no `'go'` kind and `LinkTraceRecord` (112-124) has no `role`,
  `jobKind`, `hubAt`, `standin`. `e2e/causalcheck.ts:38` already widens the type locally with `jobKind`/`role`, so
  the check compiles but is vacuous until the producer writes them (guidance 3 C1).
- `ADMIT_WINDOW_MS = 200` (`picture-contract.ts:83`) is marked PROVISIONAL, "arm H sets the value".
- Hub: `ORDO_PRERENDER` (`apps/hub/src/config.ts:88,167-255`) is the only picture switch; the bake refuses with
  `paused_during_service` (`prerenders.ts:685`); seeding helpers are in `e2e/prerender-seed.ts:131,166`.
- Cache fill entry: `link-core.ts:1988` (`void this.fill(this.manifestFiles, ...)`), body at 2012.
- The CPU sampler exists: `tools/b1/hub-go-cpu.ts`, matrix shell `tools/b1/hub-go-cpu-matrix.sh`.
- There is no `e2e/prerender.spec.ts` on the branch yet (27-gate-driver assumes `-g 'arm H'` in it).

## 1. Changes

### 1.1 One switch grammar: `?h=` (test mode only), in `switches.ts`

Add beside `picture` (after line 53); T0 owns picture-contract.ts, so the type goes there via the orchestrator.

```ts
// picture-contract.ts, after pictureSwitch()
export const ARM_H_PARAM = 'h';
export type ArmHToggle = 'order' | 'nonext' | 'admit' | 'nofill' | 'latefill';
export type ArmHSwitches = {
  order: 'flipfirst' | 'armfirst';
  nextPicture: boolean;
  admit: boolean;
  fill: 'all' | 'screen' | 'after';
};
export const ARM_H_DEFAULT: ArmHSwitches = {
  order: 'flipfirst',
  nextPicture: true,
  admit: false,
  fill: 'all',
};
export function armHSwitches(value: string | null): ArmHSwitches; // comma list; unknown token -> throws in test mode
```

| Variant                 | URL (output window)                                                          | Hub side                                                                                                       | Where it acts                                                  |
| ----------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| (a) off                 | `?test=1&picture=off`                                                        | unchanged (rows present)                                                                                       | link-core: never probe/job/timer (base path)                   |
| (b) order               | `?h=order`                                                                   | -                                                                                                              | link-core GO handler: send arm before flip (pre-d0b8c00 order) |
| (c) no next-cue picture | `?h=nonext`                                                                  | -                                                                                                              | link-core warm-next call site: skip R2 picture job for cue+1   |
| (d) rows absent         | pictures on                                                                  | hub started `ORDO_PRERENDER=off` (`config.ts:255`) OR deck not seeded                                          | hub `prerenderkeys.ts:53` returns no rows                      |
| (e) admission           | `?h=admit`                                                                   | -                                                                                                              | link-core scheduler: ADMIT_WINDOW_MS rule (the fix candidate)  |
| (f) bake idle           | pictures on                                                                  | hub with `ORDO_LIBREOFFICE` unset + rows seeded by `seedBothSizes` (`prerender-seed.ts:166`) before the window | no soffice process during the window                           |
| (g) fill                | `?h=nofill` (screen files only) or `?h=latefill` (fill starts at window end) | -                                                                                                              | `link-core.ts:1988`: filter `manifestFiles`, or defer the call |

Rules: every token refused outside test mode exactly like `unitTurnMs` (`switches.ts:43`, push to `refused`);
default with no `?h` is the shipping behaviour; the parsed value is echoed in `telemetry().armH` and in the first
trace record so a dump proves which variant ran (a variant that silently did not apply is the top risk, as (a) shows).

Wiring: `main.ts:39-49` add `picture: switches.picture, armH: switches.armH`; `host.ts:44` add both to
`HostOptions`; `host.ts:311` (link init, beside `testMode`) carry them; `host-protocol.ts:91` add to the link init
message; `link.worker.ts:75` pass to `LinkCore`; `link-core.ts:160` add to options.

### 1.2 Trace additions (picture-contract.ts:94-124, via orchestrator)

- `LinkTraceKind` += `'go'`, `'probe'`, `'variant'`.
- `LinkTraceRecord` += `role?: 'live'|'armed'|'next'`, `jobKind?`, `hubAt?: number` (hub send time from the message,
  on `'go'`), `clickAt?: number` (operator click time if the delta carries it), `standin?: boolean` (on `'flip'`),
  `hasRow?: boolean` (on `'go'`: does the cue have a picture row).
- `'go'` is written at link receipt, first statement of the GO handler, before any await.

### 1.3 Dump hooks (`host.ts:1054`, test mode only)

```ts
dumpTrace: () => Promise<LinkTraceSnapshot>; // link worker
dumpRing: () => Promise<{ records: FlipRecord[]; dropped: number; compositor: 'webgpu' | '2d' }>; // render worker
dumpBeats: () => Promise<{ at: number[]; dropped: number }>; // asset heartbeat times
clockProbe: () => Promise<{ link: number; render: number; asset: number }>; // offsets, 23 clock check 3
```

### 1.4 New files

- `e2e/armh/classify.ts` (pure, vitest-tested): `classifyGo(go, trace, ring, beats) -> Class`.
- `e2e/armh/window.ts`: `runWindow(page, {gos, gapMs}) -> GoRow[]`.
- `e2e/armh.spec.ts`: the spec (`arm H:` title prefix, per 24 line 280), one variant per run by env `ARMH_VARIANT`.
- `tools/b1/armh-driver.ts`: the investigation driver (section 4).
- `docs/design/29-b1/notes/armH-ledger.jsonl`: one line per run, appended and pushed.

## 2. Measurement: both clocks, per GO

For each GO the row is:

```ts
type GoRow = {
  run: string;
  variant: string;
  idx: number;
  cue: number;
  hasRow: boolean;
  clickAt: number; // page monoNow() when the test issued the GO (operator side or API call start)
  hubAt: number | null; // hub send time, from the 'go' record
  goAt: number; // link receipt, 'go' record mono
  flipAt: number; // render ring presented time for this cue
  holdRx: number; // flipAt - goAt   (link receipt -> flip; the gated figure, bound HOLD_BOUND_MS 183.3)
  holdClick: number; // flipAt - clickAt (click -> flip; reported, not gated)
  transit: number; // goAt - clickAt   (H7 when large)
  cls: Class | 'ok';
  compositor: string;
};
```

Both are always printed: `late(rx)` gates; `late(click)` is reported with the transit p50/p99/max so a hub or
socket delay is visible and not hidden by measuring from receipt. A run whose clock probe shows |offset| >= 5 ms
at start or end is an infrastructure failure (decided before, 23 clock check 3).

## 3. Attribution table as code (`classifyGo`), first match wins

| #   | Predicate over [goAt, flipAt]                                                                              | Class                                   |
| --- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 0   | trace.dropped>0 or ring.dropped>0 or beats.dropped>0                                                       | VOID (run void, not a late GO)          |
| 1   | a `respawn` or `stall` record in the interval                                                              | W (watchdog; C1 defect, not arm H)      |
| 2   | `transit > 50` or `hubAt` late vs clickAt                                                                  | H7                                      |
| 3   | !hasRow and (a `probe`, picture `jobstart` with role live, `giveup`, or flip.standin for this cue)         | H3                                      |
| 4   | flip ack missing, or 2 live `jobstart` for this cue                                                        | H5                                      |
| 5   | ring stall run (frame gap > 2 frames) overlapping a picture bitmap arrival/upload                          | H4                                      |
| 6   | picture span (role next, `isPictureWork`, causalcheck.ts:55) overlapping [goAt, fbstart] and no ring stall | H1                                      |
| 7   | ring stall and beat gap > HEARTBEAT_MISS_MS, no picture span; GC mark-compact in window -> H6 else H2      |
| 8   | none                                                                                                       | U (unclassified: print the raw records) |

## 4. Windows, A/A, ledger, driver

- One run = ONE variant for its whole life (never on and off paired in a run; 18 run order 1). Within a run,
  sequential windows: 10 windows x about 19 GOs, each window preceded by 2 s quiet; window index in the row.
- **A/A (3 C2)**: `ARMH_VARIANT=off` run twice per batch as `offA`, `offB` (first and last slot). Gate on the pair:
  per-GO holdRx p99 of offB within max(10 ms, 15%) of offA and late counts both <= 1. A failed A/A voids the
  batch (box noisy), decided before reading the on results.
- Ledger line per run (JSON, one line, pushed):
  `{"ts","build","variant","run","cpus":"0,1","hub":"lo|nolo","load1","compositor","gos","lateRx","lateClick",
  "maxHoldRx","p99HoldRx","transitP99","classes":{"H1":n,...},"dropped":0,"clock":[..],"void":null|"reason","log"}`
- Driver `tools/b1/armh-driver.ts <plan.json>`: for each `{variant, n}` in order: take the lock; print `uptime`
  and void by the fixed rule (load1 > 0.5); start the hub with the variant's env; `taskset -c 0,1 pnpm e2e
  e2e/armh.spec.ts --retries=0` with `ARMH_VARIANT`, `ARMH_RUN`; append the ledger line (also on crash, with
  `void`); release the lock; `git add` ledger + `git push` every run. Default plan (23 step 4):
  `offA x1, on x20, off x10, offB x1` -> classify -> `nonext x10` -> open ones of `bakeidle, nofill, order,
  norows` x10 -> `admit x10`. Resume: skip `(variant, run)` already in the ledger and not void.
- Summary command `armh-driver.ts --table`: per variant runs, late runs, late GOs / GOs, class counts, and the
  decision lines of 18 (e.g. "(c) 0/20 while on >= 4/20: H1 or H4").

## 5. Tests (red first)

| File / test                                                                                         | Setup                                             | Assertion                                                       | Mutation that must turn it red                                                            |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `switches.test.ts` "h tokens parse, refused outside test mode"                                      | `outputSwitches(q('h=nonext,admit'), true/false)` | parsed / in `refused`                                           | drop the testMode guard                                                                   |
| `switches.test.ts` "unknown h token is refused"                                                     | `h=nonxt`                                         | in `refused`, defaults kept                                     | accept unknown silently                                                                   |
| `link-core.test.ts` "picture=off: plain and picture GOs send the base stream"                       | fake hub with rows, `picture:'off'`               | sent messages deep-equal a core with no rows; 0 probe/job/timer | remove the wiring in main/host (the present state): red today                             |
| `link-core.test.ts` "h=nonext starts no job for cue+1"                                              | GO on cue n, row on n+1                           | no `jobstart` role next                                         | ignore the toggle                                                                         |
| `link-core.test.ts` "h=admit: no next job inside ADMIT_WINDOW_MS of a GO or while a live job waits" | fake clock                                        | first next `jobstart` >= flip and >= go+window                  | window = 0                                                                                |
| `link-core.test.ts` "go record first, with hasRow and hubAt"                                        | one GO                                            | record[0].kind==='go' before any send                           | write it after the await                                                                  |
| `e2e/armh/classify.test.ts` one synthetic case per class 0-8                                        | hand-built trace/ring                             | exact class                                                     | swap rows 5 and 6 (H1/H4 order) -> the H4 case goes red                                   |
| `classify.test.ts` "wrapped ring is VOID"                                                           | dropped=1                                         | VOID                                                            | skip row 0                                                                                |
| `armh.spec.ts` "arm H: variant echo"                                                                | each variant                                      | `telemetry().armH` and trace `variant` equal env                | toggle not carried through host init                                                      |
| `armh.spec.ts` "arm H: late(rx)=0"                                                                  | on, 2 CPUs                                        | every holdRx <= 183.3; prints both tables                       | `?unitTurnMs=200`-style injected 200 ms asset slice at a GO: red 3 of 3 and classified H1 |
| driver test `tools/b1/armh-driver.test.ts` "ledger line on crash, resume skips done"                | fake runner                                       | line with `void`, no rerun                                      | drop the finally                                                                          |

## 6. Order

1. Wire `picture` through main -> host -> link (1.1), with the red-today unit test. Blocks everything.
2. Trace fields + `go` record (1.2) and dump hooks (1.3); causalcheck then stops being vacuous (3 C1).
3. `?h=` grammar and the five in-output toggles; unit tests.
4. classify.ts + tests (pure; can be done in parallel with 2-3 against the type).
5. armh.spec.ts + driver + ledger; one smoke run per variant for the echo test.
6. A/A pair, then the batch plan. `ADMIT_WINDOW_MS` is changed only after (e) x10, through the orchestrator.

## Addendum: exact hook points found after the first pass (same branch tip)

- **The link trace is a stub and is not wired.** `apps/output/src/link-trace.ts:10-22`: `emit()` has an empty body
  and `snapshot()` returns no records ("T0 STUB ... Track C1 replaces the body"); `link-core.ts` does not import
  it (no `trace.` call in the file). So today every arm H attribution, and the causal check, would run on an EMPTY
  trace and pass. Order step 2 therefore includes: implement the ring (overwrite oldest, `dropped++`), construct it
  in `LinkCore`, and add to `armh.spec.ts` the guard **"arm H: trace is not empty"**: `records.length >= 3 * gos`
  and exactly one `go` and at least one `flip` record per GO. Mutation: restore the stub body -> red. Without this
  guard a zero-late result from an empty trace reads as "clean".
- Emit points in `link-core.ts`:
  - `'go'`: in the delta/state path that leads to `onState()` (line 904), at receipt, before the look re-resolve;
    carry `hasRow` (row lookup for the new live cue) and `hubAt`.
  - `'flip'` (link side: the send): `sendFlip()` lines 1681-1688, after the dedupe return at 1685, with `cue`.
    The second flip post at line 1937 (no `cueIndex`) needs the same record or a comment saying why not.
  - `'jobstart'/'jobend'` role `next`: `syncWarm()` lines 1203-1214, where `this.warmJob(plan)` is called (1211,
    definition 1228). This is also where toggles act: `?h=nonext` returns before 1211 when the warmed cue has a
    picture row (keep the unit warm of main, drop only the picture job, so (c) differs from `?warm=off`);
    `?h=admit` defers the call until the live cue's flip is acknowledged and `ADMIT_WINDOW_MS` has passed since
    the `go` record.
  - `?h=order`: the two sends in the GO path (arm post and `sendFlip`); swap them behind the toggle only.
  - `?h=nofill` / `?h=latefill`: `link-core.ts:1988`; filter `this.manifestFiles` to the screen-size files, or
    hold the call until a `chaos` message `releaseFill` that the spec sends after the last window.
- **Presented time.** I found no flip ring with a `dropped` counter in `render.worker.ts` or `host-protocol.ts`
  (the only `dropped` there is `SlotStatus.dropped`, host-protocol.ts:130, a media slot count). If Track A has
  not landed one on this branch, `dumpRing` (1.3) needs it first: per presented frame `{at, cue, key, standin}`,
  fixed capacity, `dropped`. Until then `flipAt` can only come from the test pixel (`host.ts:958-961`, cue index
  encoded in a 1x1 pixel in test mode), which is page-side polling with one-frame error: acceptable for the
  per-run late count, not for H1/H4 separation. Say which source was used in every ledger line (`"flipSrc"`).
- **Click time.** I found no `sentAt`/`issuedAt`/`clickAt` field in `packages/protocol/src`. So `hubAt` and
  `clickAt` cannot come from the message without a protocol change. Proposal that needs none: the spec records
  `clickAt = monoNow()` in the page just before it issues the GO (operator page click, or the API call), and the
  hub time is taken from the hub log line of the GO (`tools/b1/hub-go-cpu.ts` already reads hub-side GO timing).
  Both pages are in one browser on one box, so `timeOrigin + performance.now()` is comparable; the clock probe
  covers the workers. H7's predicate then uses `transit = goAt - clickAt` only.
- **Hub variants.** `HubProcess.env` (`e2e/hubproc.ts:12-13`, applied at 75) is the place: (d) `env.ORDO_PRERENDER
  = 'off'`; (f) leave `ORDO_LIBREOFFICE` unset and seed with `seedBothSizes`. Print the hub pid per run (3 C4: does
  `beforeAll` re-run per `--repeat-each` index). The driver starts one fresh hub per run, never `--repeat-each`.

## Decisions for the orchestrator

1. Is the `?h=` grammar accepted into picture-contract.ts (T0 file)? If not, keep it in `switches.ts` only.
2. Flip time source: is a render-side presented ring on the branch plan (Track A)? Without it H1 and H4 are
   reported merged as "H1/H4".
3. Click time by page-side stamp (no protocol change), as above.
4. A/A tolerance max(10 ms, 15%) on p99 holdRx is my proposal, not measured; fix it before the first batch.

## Not verified

No code was run. I did not read the body of `link-core.ts` between 904 and 1203 (the exact GO handler and the arm
post), `render.worker.ts`, or the plan's arm H text; the toggle letters follow guidance 18. The GO count per run
(about 190) and minutes per run (about 5) are from guidance 23, not measured.
