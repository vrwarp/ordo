# Scout16: the seven tier 3 parts no epoch reached, scouted once outside the gate (O75), and `reopen` on a run-mode answer

Worktree /home/user/wt/Scout16, branch b1r/Scout16 from origin/claude/gallant-cray-w126y8 at 00bffc2 (the plan's
O75). Main for comparison: /home/user/wt/Scout16-main (detached at 4c712d2, built); bisect worktree
/home/user/wt/Scout16-bisect. Nothing was fixed in product code or tests; no gate ledger record was written and the
gate was not started. APP_VERSION unchanged (0.12.5). Raw logs are in the scratchpad under s16/ (`head/`,
`rerun-gold-1..3/`, `rerun-shell/`, `gold/`, `shell/`, `red-*.txt`, `build-*.log`, `checks.log`), not committed.

## (A) The seven parts, run once each at the head as the driver would

Harness: s16/scout.mjs imports the driver (docs/design/29-b1/gate/gate.mjs) and, per part, uses its own
`suiteSelection`, `dropsSwitch`, `switchLine`, `runEnv(process.env, {...}, 3, drop)` and `judgePlaywright` (with the
`everyListed` listing count and the `noSkips` rule), the plan's exact command, under `flock /dev/shm/b1/heavy.lock`,
not pinned (tier 3 is not pinned). The goldens part runs the plan's three commands at the head and at main and
compares them with the driver's own normalisation, as `goldens()` does. `GATE_LEDGER` pointed at an unused scratch
file. Before the runs: `pnpm build && ORDO_VM=off pnpm build:pages` at the head (tier 1's build line, exit 0,
10:06-10:08Z). Run 10:08:37-10:18:43Z, load1 1.1-5.5.

| part              | switch (printed by the driver's `switchLine`)                                          | result                                   | counts                                                                                                           | classification                                                                         |
| ----------------- | -------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| picture-arms      | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)`                                 | pass, 5.1 min                            | listed 19, 19 passed, 0 failed, 0 void, 0 skipped                                                                | -                                                                                      |
| picture-arms-3840 | `CHROMIUM_KEEP_GL_SWITCHES off (O61: 2 tests open a 3840 window: arm Q2; arm Q)` (O73) | pass, 0.46 min                           | listed 2, 2 passed                                                                                               | -                                                                                      |
| phones            | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)`                                 | pass, 3.0 min                            | 37: 31 passed, 6 skipped by their specs (WebKit-only), 0 failed                                                  | - (no `noSkips` on this part)                                                          |
| shell             | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)`                                 | ERROR (`8 skipped`, `noSkips`), 0.05 min | 8 listed, 8 skipped                                                                                              | environment: no Electron binary in the worktree                                        |
| fidelity-pro7     | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)`                                 | pass (exit 0), 0.3 min                   | 19 slides, 5 decks, mean SSIM 99.97%, ratchet held                                                               | -                                                                                      |
| fidelity-census   | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)`                                 | pass (exit 0), 0.28 min                  | 113 decks, 1072 slides, 0 regressions                                                                            | -                                                                                      |
| goldens-local     | `CHROMIUM_KEEP_GL_SWITCHES=1 on (O39, O61: 1080 only)` (each command)                  | FAIL: 2 of 3 commands DIFFERENT          | `golden` head 1 / main 1 (DIFFERENT), `late-font` 0 / 0 (equal), `golden:compositor` head 1 / main 0 (DIFFERENT) | two causes: B1 change vs a harness assumption (compositor), driver comparison (golden) |

The phones skips: phone/split.spec.ts (5) and (7) skip outside `webkit-iphone`, ipad/group.spec.ts and three
ipad/touch.spec.ts tests skip outside WebKit (their own `test.skip` lines); CI runs them on WebKit.

### Failure 1: goldens-local, `golden:compositor`: the strip cases' `:during` images (B1 change, harness reads)

```
  strip-full-frame:during: MISMATCH (ref 100.000% (max 244); 2d 100.000% (max 244))
  strip-sprite:during: MISMATCH (ref 100.000% (max 255); 2d 95.184% (max 255))
  strip-scene-tight-over:during: MISMATCH (ref 100.000% (max 244); 2d 100.000% (max 244))
golden:compositor: 3 failure(s)
```

Every other case, the `:after` halves included, is ok on the head; main 4c712d2 has the same strip cases and passes.

- Re-runs, same command and switch, under the heavy lock (10:19:30-10:20:40Z): head 3 of 3 exit 1 with exactly these
  three mismatches; main 3 of 3 exit 0, 0 mismatches. Three more whole goldens-local passes through the harness
  (10:26-10:28Z): the same, every time.
- Bisect (`golden:compositor --case strip`, switch on, heavy lock) in Scout16-bisect: 2414b12~1 exit 0, every strip
  case ok; **2414b12 exit 1, the same three mismatches** (GateFix9, "do not draw a frame that shows what the last
  drawn frame shows"); 39b3810~1 and 39b3810 (GateFix14) the same as 2414b12. So the first bad commit is 2414b12.
  Answers16's whole `golden:compositor` run (exit 0) was at f72a332, before it.
- Cause: the harness's `Side.read()` (packages/renderer/golden/compositor-page.ts:759) takes the frame with
  `canvas.transferToImageBitmap()`, which hands over the canvas's current image and leaves it empty. The strip loop
  (:1199-1214) reads after every frame while the flip waits for its strips. Since 2414b12 the engine does not draw a
  frame that would show what the last drawn frame shows (the waiting frames show the previous picture), so the second
  read in the wait gets an empty canvas: 100% of pixels differ from both the reference and Canvas 2D, max delta 244/255
  (the content against the clear). A real output does not read its canvas that way (apps/output/src/host.ts:408 and
  :944 hand the canvas over with `transferControlToOffscreen`, which keeps showing the last drawn frame).
- Diagnostic only (a scratch edit in Scout16-bisect at the head, reverted, not committed): the strip loop reusing the
  last image when `engine.framesDrawn` did not change in that frame gives `strip-*:during: ok (ref 0.000% (max 1);
  2d 0.000% (max 0))` for all three, exit 0 (s16/gold/diag-reuse.log). The probe "the flip waits for the strips" still
  passed.
- Why no epoch saw it: goldens-local was never reached, the tier-1 unit suite does not run the goldens, and the
  compositor mutations (ab44-ab47) run named `scaled-*` cases only (strips run only when named).
- CI: the `goldens` job runs the same `pnpm --filter @ordo/renderer golden:compositor` (ci.yml:344), so the PR's CI
  would fail on it as well.
- Classification: test-side harness assumption (the harness reads by transfer), turned red by a B1 product change
  (2414b12); not main alike (main passes 3 of 3).

### Failure 2: goldens-local, `golden`: the driver's comparison sees the worktree path (test-side, driver)

`pnpm --filter @ordo/renderer golden` exits 1 at the head and at main alike: 33 cases differ from the pinned
container's pictures in this container, the same 33 with the same percentages on both (expected without Docker; CI's
pinned job is the gate for them). After the driver's normalisation the only difference is the line pnpm prints on a
failed script:

```
-/home/user/wt/Scout16/packages/renderer:
+/home/user/wt/Scout16-main/packages/renderer:
```

3 of 3 re-runs: the same two lines and nothing else; `golden:compositor`'s failure output carries the same kind of path
line (and its image folder path). In the gate the worktrees are /home/user/wt/Gate and /home/user/wt/Gate-main, so
`goldens()` would report `golden` DIFFERENT and stop (`blocking-fail`) on identical results, every epoch. Main alike by
construction; classification: test-side (the driver's `norm` does not remove the worktree root). Note also that
/home/user/wt/Gate-main does not exist yet; the driver creates it from origin/main (4c712d2) on first use.

### Failure 3: shell: no Electron binary in the worktree (environment)

```
  8 skipped
```

e2e/electron/shell.spec.ts skips when apps/shell/node_modules/electron/dist is missing (outside CI). Re-runs with the
same flags, 3 each: head 3 of 3 `8 skipped`; main 3 of 3 `7 skipped` (main has 7 tests; its first try failed to start
the web server because Scout16-main was not built yet, so it was built and re-run). After `pnpm --filter @ordo/shell
electron:install` (offline, from ~/.cache/electron) in both: head 3 of 3 `8 passed` (23.7, 24.0, 25.0 s), main 3 of 3
`7 passed`; the harness's whole shell part then judged `pass; judged 8 passed 8`. The gate's worktree
/home/user/wt/Gate has no apps/shell/node_modules/electron/dist either (checked 10:23Z), so epoch 16 would stop on
`shell` with `8 skipped`. Classification: environment (the same on main); not changed here.

## (B) The code key and `reopen` (O75)

- Code key at every commit since epoch 15 (`codeKeyOf(git ls-tree -r <c>)`): 191b28c, 4eb8f53, 73b2344, b050ad8,
  8046005 and 00bffc2 all `e78dc5b36d8d1971`. `git diff --name-only 191b28c 00bffc2` lists only files under
  docs/design/29-b1/. The ledger has epoch 15's `stop` (tier 3, e2e-chromium-3840, void-cap) at that key, and
  `gate.mjs reopen O72` (unchanged rule) answers `reopen refused at e78dc5b36d8d1971: the attempt stopped: a stop is
  sticky per code key`.
- Driver (9fb51ea): `reopen O<n> --run-mode <plan entry> <run id> [--dry-run]`. `runModeRefusal` accepts a stop only
  when the decision is named, the named plan entry exists in the plan, the run id is the stopped run (`runIdOf`: the
  last run-start of the stop's tier, item and index, `t3-e2e-chromium-3840-00-try1`), the plan differs from the one at
  gate-start, and the switch the driver now selects for the stopped item (`glNowOf`: its own listing under O61/O72,
  or its tier) differs from the `gl` the stopped run recorded. Anything else stays sticky (no recorded switch, a stop
  the driver cannot recompute, the same switch). The record is `reopen` with `cause: 'run-mode'`, `entry`, `run`,
  `glWas`, `glNow`, printed as `GATE: new attempt at <key> after O72 (run-mode: plan entry renderer2d, stopped run
  ..., switch off -> on)`; `--dry-run` prints `dry run: reopen would be accepted ...; nothing written` and writes no
  record. Without `--run-mode` every rule is as before.
- gate.test.mjs cases 65-68 (pure cases on epoch 15's shape, and a CLI case in a temporary repository and ledger: a
  wrong run id refused, a dry run writing nothing, the real one recording every field). Red first, each by a temporary
  edit of gate.mjs restored from a saved copy, never committed (`node --test`, CPUs 2,3, nice 19):

  | mutation                                      | red                                  |
  | --------------------------------------------- | ------------------------------------ |
  | A: `reopenRefusal` ignores `--run-mode`       | `not ok` 65, 66, 68; 65 pass, 3 fail |
  | B: `runModeRefusal` accepts anything          | `not ok` 66, 67, 68; 65 pass, 3 fail |
  | C: no switch comparison                       | `not ok` 66; 67 pass, 1 fail         |
  | D: `--dry-run` writes the record              | `not ok` 68; 67 pass, 1 fail         |
  | E: any run id accepted                        | `not ok` 66, 68; 66 pass, 2 fail     |
  | F: the record without entry, run and switches | `not ok` 68; 67 pass, 1 fail         |

  Before the driver change the file failed to load (`does not provide an export named 'runIdOf'`). Green: `# pass 68
  # fail 0`.

- Check only (10:12:38Z, the real ledger, md5 unchanged before and after
  `145195e9a169f1a6e23ce7778e8f5b98`): `reopen O72 --run-mode renderer2d t3-e2e-chromium-3840-00-try1 --dry-run` ->
  `GATE: dry run: reopen would be accepted at e78dc5b36d8d1971 after O72 (run-mode: plan entry renderer2d, stopped
  run t3-e2e-chromium-3840-00-try1, switch off -> on); plan 43649f11025ffc3a; nothing written`, exit 0. With `-try2`
  it is refused (`name the stopped run (t3-e2e-chromium-3840-00-try1; got ...try2)`), with entry `nope` refused.

## Checks

| what                                               | when (UTC)              | where                         | result                                                                                                       |
| -------------------------------------------------- | ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `node --test docs/design/29-b1/gate/gate.test.mjs` | before each push        | CPUs 2,3, nice 19             | 68 pass, 0 fail                                                                                              |
| `biome check docs/design/29-b1/`                   | before each push        |                               | clean                                                                                                        |
| `pnpm typecheck`                                   | 10:29-10:31Z at 9fb51ea | CPUs 2,3, nice 19             | exit 0                                                                                                       |
| `pnpm lint`                                        | 10:31Z at 9fb51ea       | CPUs 2,3, nice 19             | exit 1 on this notes file while still a draft (format only); after formatting: exit 0, 31 warnings as before |
| `npx vitest run tools/`                            | 10:32-10:34Z at 9fb51ea | CPUs 2,3, nice 19             | 48 files, 754 passed                                                                                         |
| whole unit suite (`pnpm test`)                     | 10:34-10:53Z at 9fb51ea | heavy lock, CPUs 2,3, nice 19 | 636 files, 8112 passed, 1 skipped, 1162 s                                                                    |

## Asks (for the owner, before epoch 16)

1. (blocking) goldens-local `golden:compositor`: the three `strip-*:during` cases fail at the head, 3 of 3, and pass
   on main, 3 of 3; first bad commit 2414b12 (GateFix9's frame skip). The harness reads frames with
   `transferToImageBitmap`, which empties the canvas, and the engine now rightly draws no frame that would show the
   same picture, so the next read is empty. CI's `goldens` job runs the same command and would fail too. Options:
   (a) change the harness so a read after a frame the engine did not draw returns the last drawn image (the
   diagnostic above: all strip cases ok), failing first, with a mutation that blanks the held frame in the engine
   still going red, and list it in the PR as a change to a test main also has; (b) make the engine draw every frame
   while a due flip waits on its strips (undoes part of GateFix9 for that window; arm M's reload cost would need a
   new look); (c) another ruling.
2. (blocking) goldens-local `golden`: the driver's comparison reports DIFFERENT on identical results, because pnpm's
   failure line prints the worktree root (/home/user/wt/Gate vs /home/user/wt/Gate-main); both sides exit 1 with the
   same 33 container-only differences. Options: (a) the driver's `norm` maps each worktree root to one placeholder
   (gate.test.mjs case red first); (b) judge `golden` by exit code and the list of MISMATCH lines only; (c) another
   ruling.
3. (blocking) shell: /home/user/wt/Gate has no Electron binary, so all 8 shell tests skip and `noSkips` makes the part
   an error (head and main alike: an environment cause). With the binary: head 8 of 8 passed 3 of 3, main 7 of 7 3 of
   3. Options: (a) run `pnpm --filter @ordo/shell electron:install` (offline, from ~/.cache/electron) in the gate
   worktree before epoch 16, as Integrate did; (b) also make the driver refuse to start (no record) when the binary
   is missing, red first; (c) another ruling.

## Open items

None of this step's items are open. The three failures above go to the owner as asks 1-3; nothing was fixed. The
other five parts (picture-arms, picture-arms-3840, phones, fidelity-pro7, fidelity-census) passed; with ask 3's
binary, shell passes too.
