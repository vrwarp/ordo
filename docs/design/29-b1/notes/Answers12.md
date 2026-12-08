# Answers12: O41 (2026-12-07/08)

Worktree /home/user/wt/Answers12, branch b1r/Answers12, from origin/claude/gallant-cray-w126y8 at 7ac00cd. Main for the
comparison: /home/user/wt/Answers12-main, detached at 4c712d2 (`pnpm install --offline`, `pnpm build`, nothing
changed in its tree but the measurement spec copied in for a run and removed after it).

## 1. O41's scope: the switch for tiers 1-3 only (a203c57)

- `gate-plan.json`: `envTiers: [1, 2, 3]` next to `env: { CHROMIUM_KEEP_GL_SWITCHES: "1" }`; `envAbout` says why.
- `gate.mjs`: `runEnv(base, extra, tier)` gives the plan's keys only to a tier in `envTiers`; for every other tier
  (0, 4, 5, 6, and the evidence tiers 7 and 8, all "as before O39") it removes the plan's keys, also when the caller's
  environment has them. A run without an integer tier throws. `exec` takes `tier`; every call names it (`runPlain`
  passes its own; tier 1's O18 re-runs and the goldens' head/main pair pass `tier.n`). Tier 0's timing runs and its
  mutation sample therefore run without the switch. `envLine()` (printed at every start) now reads `GATE: tiers 1, 2,
  3 run with CHROMIUM_KEEP_GL_SWITCHES=1 (O39, O41); tiers 0, 4, 5, 6, 7, 8 without; void patterns kept as a backstop
  (O35): browser-crash, compositor, hub-start`.
- Red first (22:04:11Z, the new tests against the unchanged driver and plan),
  `node --test docs/design/29-b1/gate/gate.test.mjs`:

  ```
  not ok 8 - O39/O41: the plan sets CHROMIUM_KEEP_GL_SWITCHES=1 for tiers 1, 2 and 3 only
  not ok 10 - O41: runs of tiers 0, 4, 5 and 6 run without the switch, even when the caller has it set
    actual: true
  not ok 11 - O41: a run with no tier is refused, so no run picks the switch up by default
    error: 'Missing expected exception.'
  not ok 12 - O41: every exec call in the driver names its tier
    actual: 'opts.cmd ?? item.cmd, base, opts'
  not ok 13 - O41: the start line names the tiers with the switch and those without, and the O35 backstop
    actual: 'GATE: runs with CHROMIUM_KEEP_GL_SWITCHES=1 (O39); void patterns kept as a backstop (O35): ...'
  # pass 10
  # fail 5
  ```

  Green: `# pass 15`, `# fail 0`. Two single reverts after green (22:04:55Z), each red alone: `runPlain` passing
  `opts` without its tier (`not ok 12 - O41: every exec call in the driver names its tier`), and `runEnv` giving the
  switch to every tier (`not ok 10 - O41: runs of tiers 0, 4, 5 and 6 run without the switch ...`).
- For the gate restart: the code key does not change (the driver and plan are under docs/design/29-b1/), and the
  ledger has epoch 3's over-budget record at d7e75f5beacd04e4, so `gate.mjs run` exits 3 at that key unless the
  orchestrator starts a new key or sets GATE_CEILING_RAISED; the plan hash changed, so a gate-start at the old key is
  refused ('the plan changed after gate-start'). That is the gate step's to decide, not changed here.

## 2. Arm N's GPU process under the switch: head against main 4c712d2

### The measurement

docs/design/29-b1/notes/Answers12-o41-gpu.spec.ts.txt (kept out of e2e/ so no suite runs it; copied to
e2e/o41-gpu.spec.ts for a run and removed after). Arm N's cue cycle with only helpers main has: a fresh hub without
LibreOffice (ORDO_PRERENDER=on), the arms' deck (14 synthetic text slides marked pre-rendered), the slides' 1920
pictures seeded where e2e/prerender-seed.ts exists (head; main's output has no picture path), the output window at
1920x1080 with `test=1&renderer=2d&res=1920x1080`, 222 GOs 1500 ms apart (335 s), and every 5 s the VmRSS and CPU
share of each Chromium process (`SystemInfo.getProcessInfo` types; /proc/<pid>/status and stat). One run at a time
under the heavy lock, `taskset -c 0,1`, not niced; Chromium 158.0.8127.36 (the container's). Raw JSON lines and logs:
scratchpad a12/ (per run `<label>.jsonl`, `<label>.log`). Figures by a least-squares slope over the 68 samples.

| run (label)           | switch | pictures      | GOs x gap   | GPU first-last MB | GPU slope MB/min | GPU CPU | renderer MB | browser MB |
| --------------------- | ------ | ------------- | ----------- | ----------------- | ---------------- | ------- | ----------- | ---------- |
| main-on 22:07Z        | 1      | none (main)   | 222 x 1.5 s | 128-1218          | 192.2            | 188%    | 169-188     | 112-111    |
| head-on 22:25Z        | 1      | seeded, shown | 222 x 1.5 s | 189-2895          | 477.9            | 186%    | 255-236     | 147-144    |
| head-off 22:46Z       | 0      | seeded, shown | 222 x 1.5 s | 127-128           | 0.3              | 76%     | 319-303     | 143-146    |
| main-off 22:52Z       | 0      | none (main)   | 222 x 1.5 s | 109-119           | 1.2              | 73%     | 216-240     | 112-113    |
| head-on-slow 22:58Z   | 1      | seeded, shown | 56 x 6 s    | 190-1548          | 241.9            | 190%    | 256-237     | 146-144    |
| main-on-slow 23:23Z   | 1      | none (main)   | 56 x 6 s    | 110-1060          | 164.3            | 190%    | 169-179     | 112-111    |
| head-on-picoff 23:40Z | 1      | `picture=off` | 222 x 1.5 s | 95-1220           | 194.0            | 189%    | 170-187     | 108-111    |
| head-on-540 23:56Z    | 1      | seeded, shown | 222 x 1.5 s | 109-1482          | 242.1            | 188%    | 180-234     | 114-144    |
| main-on-540 00:16Z    | 1      | none (main)   | 222 x 1.5 s | 119-1082          | 175.0            | 189%    | 168-183     | 111-111    |
| head-on-360 00:33Z    | 1      | seeded, shown | 222 x 1.5 s | 107-141 (max 158) | 2.8              | 157%    | 250-234     | 144-144    |
| main-on-360 00:39Z    | 1      | none (main)   | 222 x 1.5 s | 93-108 (max 111)  | 0.4              | 112%    | 168-185     | 112-113    |

The -540 runs ask for `res=960x540` in the 1920x1080 window; the -360 runs use a 640x360 window with `res=640x360`
(`O41_RES`, `O41_VIEW`). Each run's wall time (test body 5.6 min of cycle plus set-up, then the context's teardown):
main-on 17.8 min, head-on over its 900 s limit in teardown (`Tearing down "context" exceeded the test timeout of
900000ms`), head-off 5.8, main-off 5.8, head-on-slow over its limit in teardown, main-on-slow 16.5, head-on-picoff
16.5, head-on-540 20.0, main-on-540 17.1, head-on-360 5.8, main-on-360 5.8. With the switch and a saturated GPU
process, the teardown waits 10-15 minutes for it; where it keeps up (360) the teardown is immediate.

GPU-process RSS of head-on-360, every 5 s (MB): 107 115 118 122 124 129 132 135 142 146 148 145 148 135 141 141 145
149 150 142 141 143 144 149 155 137 139 143 146 155 152 141 147 143 145 148 150 136 139 144 146 148 152 135 140 142
146 147 152 137 140 146 147 148 158 143 141 146 147 149 152 137 139 146 146 154 151 141: a saw-tooth between 135 and
158 MB through 222 GOs, each GO's picture uploaded and freed.

### Reading

- With the switch, main's GPU process grows too (192.2 MB/min at 1080, 175.0 at 540) while it holds both pinned CPUs
  (188-190%); the browser and renderer processes stay flat on both. Without the switch both are flat (head 127-128 MB,
  main 109-119 MB).
- Head with `?picture=off` grows as main does (194.0 against 192.2 MB/min): the base path is alike.
- Head with pictures grows faster at 1080 (477.9 MB/min). Splitting the growth into time and GOs from the fast and slow
  runs (both 335 s): main about 159 MB/min plus about 0.9 MB per GO; head about 162 MB/min plus about 8.1 MB per GO.
  The per-minute part is the same on both; the per-GO part on head is about one 1920x1080 RGBA picture (8.3 MB): the
  upload of the GO's picture, which only head's picture path makes.
- That per-GO part is not kept by the product. Where the GPU process keeps up (the 640x360 window: 157% CPU, not
  saturated), head's GPU process stays bounded through the same 222 GOs with the switch on (107-158 MB, saw-tooth, 2.8
  MB/min against 477.9 at 1080), as main's does (93-111 MB). A picture texture, ImageBitmap or canvas kept by head
  would grow there by about 0.9 MB per GO (a 640x360 picture), about 200 MB over the window; it does not.
- So the growth is SwiftShader's: with `--use-angle=swiftshader` all drawing runs on SwiftShader in the GPU process,
  which at 1080 (and at 540 in a 1080 window) cannot keep up with a 60 Hz output on two CPUs; the work queued for it
  (each frame's commands and, on head, each GO's picture upload) grows until it is processed, which is also why a
  context's teardown then waits 10-15 minutes. Main shows it at the same per-minute rate; head adds the queued uploads
  of the pictures it shows. Without the switch, and with the switch where the GPU process keeps up, head is flat.
- Decision under O41: SwiftShader behaviour, not a product leak; no product change. Recorded in the PR draft's
  'Decided by CI' section. Arm N in tier 5 runs without the switch (section 1), where it was flat in epoch 2
  (max 463.0 MB) and in the gate's diagnostic run 1 (max 464.3 MB).

The measurement spec has no assertion: it is a measuring tool, not a test, so it has no red-first run. No product
code changed in this step, so no mutation.

## Checks

| what                                 | when (UTC)         | where                         | result                                                                         |
| ------------------------------------ | ------------------ | ----------------------------- | ------------------------------------------------------------------------------ |
| `node --test .../gate/gate.test.mjs` | 22:04Z, 00:00Z     | CPUs 2,3                      | 15 of 15                                                                       |
| `pnpm typecheck`                     | 00:21:14-00:22:30Z | CPUs 2,3, nice 19             | exit 0                                                                         |
| `pnpm lint` (`biome check .`)        | 00:24Z             | CPUs 2,3, nice 19             | exit 0 after 2fc207b (facd927's run table was not formatted: fixed by 2fc207b) |
| whole unit suite (`pnpm test`)       | 00:45:39-01:02:22Z | heavy lock, CPUs 2,3, nice 19 | exit 0; 626 files, 7970 passed and 1 skipped (the existing skip)               |

## Open items

None of this step.

## Asks

- (non-blocking; owner) Tier 0's mutation sample now runs without the switch (tier 0 by O41), while tier 2 itself runs
  with it (O39 for tiers 1-3). Epoch 3 measured m11's sample at 4.05 min with the switch against 2.17 without, so the
  projection's tier-2 estimate may read low by about that ratio for the e2e mutations. Say whether the sample should
  run with the switch (as the tier it estimates) or stay in tier 0's environment as built.
- (non-blocking; owner) CI's runners keep `--use-angle=swiftshader`. If their GPU process is saturated by a 1080 output
  as this container's is, nightly arm N (`@nightly`, memory gate 680 MB at 1080) could fail there by SwiftShader's
  queue, not by the product. Say whether a nightly run of arm N on CI should be checked before merge.
