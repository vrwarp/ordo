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

| run (label)                 | switch | pictures      | GOs x gap   | GPU first-last MB | GPU slope MB/min | GPU CPU | renderer MB | browser MB |
| --------------------------- | ------ | ------------- | ----------- | ----------------- | ---------------- | ------- | ----------- | ---------- |
| main-on 22:07Z              | 1      | none (main)   | 222 x 1.5 s | 128-1218          | 192.2            | 188%    | 169-188     | 112-111    |
| head-on 22:25Z              | 1      | seeded, shown | 222 x 1.5 s | 189-2895          | 477.9            | 186%    | 255-236     | 147-144    |
| head-off 22:46Z             | 0      | seeded, shown | 222 x 1.5 s | 127-128           | 0.3              | 76%     | 319-303     | 143-146    |
| main-off 22:52Z             | 0      | none (main)   | 222 x 1.5 s | 109-119           | 1.2              | 73%     | 216-240     | 112-113    |
| head-on-slow 22:58Z         | 1      | seeded, shown | 56 x 6 s    | 190-1548          | 241.9            | 190%    | 256-237     | 146-144    |
| main-on-slow 23:23Z         | 1      | none (main)   | 56 x 6 s    | 110-1060          | 164.3            | 190%    | 169-179     | 112-111    |
| head-on-picoff 23:40Z       | 1      | `picture=off` | 222 x 1.5 s | 95-1220           | 194.0            | 189%    | 170-187     | 108-111    |

Reading so far:

- With the switch both main and head grow their GPU process linearly while it holds both pinned CPUs (186-190%);
  the browser and renderer processes stay flat. Without it both are flat (head 127-128 MB, main 109-119 MB). Main's
  teardown after the cycle took 11.8 min (the context close waits for the GPU process), head's longer (head-on and
  head-on-slow hit the test's limit in teardown).
- Head with `?picture=off` grows as main does (194.0 against 192.2 MB/min): the base path is alike.
- Head with pictures grows faster. Splitting the growth into time and GOs from the fast and slow runs (equal 335 s):
  main about 159 MB/min plus about 0.9 MB per GO; head about 162 MB/min plus about 8.1 MB per GO. The per-minute part
  is the same on both (SwiftShader); the per-GO part on head is about one 1920x1080 RGBA frame (8.3 MB) per GO,
  which only head's picture path has.
- A window of 960x540 (head-on-540) kept the GPU process at 186%: the window size does not unload it.

In progress at this commit: the 640x360 window runs (whether a GPU process that keeps up still grows by GO on head),
then the decision under O41 (SwiftShader behaviour or a product leak).
