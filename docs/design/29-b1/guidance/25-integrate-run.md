# 25. Integrate: the runnable command list that reproduces ci.yml locally (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8, 2026-12-04 00:44-00:50Z: .github/workflows/ci.yml, nightly.yml, package.json,
playwright.config.ts, the package scripts, tools/golden-docker.sh, notes/*.md. NOTHING was run: every wall time is an
estimate, taken from the notes where one exists (source given) and guessed otherwise (marked "guess"). Complements
guidance 4 section C (the order) and guidance 3 section E (the gate tiers); this is only "which command, how long, what
replaces it".

## 0. What this container has (checked now)

| thing                         | state                                                                                  | effect                                                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| CPUs / RAM                    | 4 / 15 GB                                                                              | everything heavy is serial under `flock /dev/shm/b1/heavy.lock`                                                                   |
| Node                          | 22.23.5 default; Node 24 at /opt/node24/bin/node                                       | VM build needs `ORDO_VM_NODE=/opt/node24/bin/node`                                                                                |
| Playwright Chromium           | /opt/pw-browsers/chromium-1243 (PLAYWRIGHT_BROWSERS_PATH is set)                       | no `playwright install` needed; check once with `pnpm exec playwright install --dry-run chromium` that 1.63.0 wants revision 1243 |
| Playwright WebKit             | NOT installed                                                                          | webkit-ipad, webkit-ipad-portrait, webkit-iphone are CI only                                                                      |
| Electron                      | ~/.cache/electron has one build; xvfb-run present                                      | the shell project runs here (C2.md:66: 8/8 in 44.1 s)                                                                             |
| Docker                        | client only, no /var/run/docker.sock                                                   | tools/golden-docker.sh cannot run; goldens are CI only                                                                            |
| WebGPU on SwiftShader         | not acquired here (A.md:97-101)                                                        | golden:compositor fails the same on main and head; pptx-media:133 is not a gate here                                              |
| LibreOffice, ffmpeg, pdftoppm | present                                                                                | the shared hub imports as CI's does (LO plan)                                                                                     |
| Fonts                         | carlito, caladea, liberation, noto, inter, dejavu, freefont, ipa all listed by fc-list | the fidelity job's font list is met                                                                                               |
| /home/user/ordo               | detached HEAD, no node_modules, no dist                                                | Integrate runs in its own worktree: `pnpm install --frozen-lockfile` first (guess 1-2 min, store warm)                            |

## 1. The commands, in CI's order

Run from the Integrate worktree at the exact head that will be pushed. Print `git rev-parse HEAD; date -u` before each.
Prefix heavy ones with `flock /dev/shm/b1/heavy.lock` (no `nice` on anything whose time you report).

### Job "check" (ci.yml:20-61)

| #   | command                                                                | wall (4 CPUs)      | notes                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `pnpm lint`                                                            | under 30 s (guess) | expected: 0 errors, 31 warnings (A.md:96, C2.md:89). Biome formats the markdown too: a new docs/notes file without a blank line after a heading fails it (phase0.md).                                                                                                                   |
| 2   | `pnpm typecheck`                                                       | 2-4 min (guess)    | `pnpm -r --parallel typecheck` THEN `tsc -p tsconfig.e2e.json`. Workers ran only per-package tsc; the root command at the merged head is new evidence.                                                                                                                                  |
| 3   | `ORDO_CI=1 pnpm test`                                                  | 4-8 min (guess)    | ORDO_CI=1 is the point: without it tools/find-chromium.ts lets the browser unit tests SKIP; with it a missing Chromium throws (find-chromium.ts:35-52). Record "Test Files N passed, Tests N passed, 0 skipped". Run it at constant false and again after the flip (guidance 4 C3, C7). |
| 4   | `pnpm build`                                                           | 2-4 min (guess)    | all of apps/* (includes apps/shell `node build.mjs`). Needed before 5, 7 and every e2e run: the e2e hub is `node apps/hub/dist/main.js`, so a stale dist tests old code. Rebuild after EVERY commit that touches apps/ or packages/.                                                    |
| 5   | `node tools/bundle-report.mjs --check --json test-results/bundle.json` | seconds            | operator had 3,079 B of headroom on main (phase0.md item 1). Paste the three "initial" lines into the PR.                                                                                                                                                                               |
| 6   | `ORDO_VM=off pnpm build:pages`                                         | 1-2 min (guess)    | writes ./site without site/vm.                                                                                                                                                                                                                                                          |
| 7   | `pnpm audit --prod --audit-level high`                                 | skip               | continue-on-error in CI; goes through the proxy. Not evidence.                                                                                                                                                                                                                          |

### Job "e2e" shards (ci.yml:63-139)

CI: `ORDO_CI=1 pnpm e2e --shard=K/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait --grep-invert @nightly --reporter=list,html,json`, after `pnpm build` and the FULL `pnpm build:pages` (with the VM).

Locally the same command line does not work and must not be imitated literally:
- Without WebKit the two ipad projects are not defined (playwright.config.ts:7,45-70); naming them is an error.
- With `--project=chromium` alone the shard slices are NOT CI's (160 chromium tests cut 80/80, CI cuts 186 as 93/93).
  So do not shard locally. Run the chromium part whole:

  `flock /dev/shm/b1/heavy.lock pnpm e2e --project=chromium --grep-invert @nightly --retries=0 --reporter=list,json` with `PLAYWRIGHT_JSON_OUTPUT_FILE=test-results/e2e-chromium.json`

  Wall: 35-45 min before the new arms. Source: ci.yml:70-74 gives 16.6 + 20.1 min of test time for the two shards "on
  the integration machine", which includes about 26 WebKit tests; the new PR-CI arms add to it (unmeasured).
- Leave ORDO_CI unset and pass `--retries=0`: CI's retry would hide a 1-in-N failure. From the JSON, also list tests
  with status "flaky"; with retries 0 there are none, which is the stricter reading.
- To know what CI will put in each shard (for the 90-minute limit, guidance 16 item 7), only LIST:
  `ORDO_E2E_WEBKIT=1 pnpm e2e --list --shard=K/2 --project=chromium --project=webkit-ipad --project=webkit-ipad-portrait --grep-invert @nightly` for K=1,2 (seconds each; phase0.md:22-25 had 93 and 93). Record both counts and which shard holds the new picture specs.
- Two e2e runs can never overlap, in any worktree: one shared port (e2e/ports.ts SHARED_PORT), `reuseExistingServer:
  false`, and the web server command starts with `rm -rf .e2e-data/web-PORT`. A worker's e2e run during Integrate's
  fails one of the two at start-up. The heavy lock is what prevents it; hold it for every e2e command.
- pages-demo.spec.ts needs ./site (step 6). pages-demo-vm.spec.ts SKIPS silently when site/vm/manifest.json is missing
  (pages-demo-vm.spec.ts:38-41): in the local list output, count it as "skipped, CI only", never as passed.
- NOT run here: 26 webkit-ipad tests (13 landscape, 13 portrait, e2e/ipad/). Evidence: CI shard 2.

### pptx-guard (named separately because the flip changes its no-LO half, guidance 4 A1)

`pnpm e2e --project=chromium --retries=0 e2e/pptx-guard.spec.ts` : 1-2 min (guess; two tests at :120 and :155, each
with its own hub). It is inside the chromium run above; run it alone x3 (`--repeat-each=3`) after the spec pins of A1
land and again after the flip commit, as the recovered run list did (recovered-knowledge.md:119).

### Job "e2e-phones" (ci.yml:141-178)

CI: `ORDO_CI=1 pnpm e2e --project=webkit-iphone --project=chromium-android --project=chromium-tablet`.
Local: `pnpm e2e --project=chromium-android --project=chromium-tablet --retries=0` : 3-4 min (CI comment ci.yml:145:
61 tests in 5.4 min for all three projects). Needs ./site built with ORDO_VM=off (step 6 is exactly CI's).
NOT run here: webkit-iphone (e2e/phone/ on WebKit). Evidence: CI job "End-to-end, phones and Android tablet".

### Job "e2e-shell" (ci.yml:182-218)

`xvfb-run -a pnpm e2e --project=electron-shell --retries=0` : about 1 min (C2.md:66: 8/8 in 44.1 s). Needs `pnpm build`
only. If Electron is missing in the new worktree's node_modules: `pnpm --filter @ordo/shell electron:install` (uses
~/.cache/electron; a download goes through the proxy). Limits (guidance 17): xvfb is 1280x1024 at dpr 1, so the
"own display at 1080" branch is not proven here or in CI; say so, do not claim it.

### Job "fidelity" (ci.yml:220-250)

| command                                                                                                                                            | wall            | notes                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ordo/pro7-fidelity start -- --corpus --out test-results/pro7-fidelity --baseline tools/pro7-fidelity/pro7-baseline.json --ratchet` | 3-6 min (guess) | scores pixels with this machine's text rasteriser. If it fails, run the same command in a main worktree in THIS container before believing it: same failure on main = environmental, CI decides.                                                                                                                  |
| `pnpm --filter @ordo/pptx-fidelity census:ratchet`                                                                                                 | 2-5 min (guess) | classes and reasons per slide of golden-pptx/ against golden-census-baseline.json; not pixel-based, so a local red is real. This is the one that can move with importer changes (wholeSlidesFor, the guard): check it explicitly after the flip. Writes test-results/census-golden.jsonl and census-ratchet.json. |
| Neither needs `pnpm build` (tsx). Both run in CI even if the other failed (`if: success()                                                          |                 | failure()`): run both.                                                                                                                                                                                                                                                                                            |

### Job "goldens" (ci.yml:257-293): CANNOT be reproduced here

CI runs, inside mcr.microsoft.com/playwright:v1.63.0-noble: `pnpm --filter @ordo/renderer golden --strict`,
`pnpm --filter @ordo/renderer late-font`, `pnpm --filter @ordo/renderer golden:compositor`. The local equivalent is
`tools/golden-docker.sh`, which needs a Docker daemon: none here.
Replacement, weaker, say so in the notes and PR (recovered-knowledge.md:204,243 requires the sentence):
1. Same-container comparison: run the three commands at head and in a worktree of origin/main, save both outputs,
   `diff` them. Known state: 33 golden diffs on both (recovered-knowledge.md:145), and golden:compositor ends
   "uploads did not settle ... 2 failure(s)" on both (A.md:97-99). Identical lines = "no change seen", not "pass".
   Wall: 3-5 min a side (guess).
2. The gate is the CI job "Goldens (pinned container)" on the PR head. If it is red, its artifact `golden-images` plus
   `tools/golden-from-artifact.sh` adopts pictures; adopt only for a change the PR explains.
   Track A held a canvas2d.ts change (guidance 4 C5): that is the commit most likely to move a golden; look at the CI job
   of the first push that contains it, not only of the final head.

### The VM demo build (ci.yml:95-107 in the e2e job) and pages-demo-vm

Local command, as D ran it (D.md:187-196):
`ORDO_VM_NODE=/opt/node24/bin/node ORDO_VM_EXTRA_CA=/root/.ccr/ca-bundle.crt pnpm build:pages`
then `pnpm e2e --project=chromium --retries=0 e2e/pages-demo-vm.spec.ts`.
Wall: about 25 min for the build when .cache/vm is cold (D.md:193; ffmpeg alone about 5 min, ci.yml:98), then 10 min
more if the snapshot step times out again (600 s). D's run FAILED at the snapshot ("hub in the VM did not become
healthy in 600 s") and no no-flip control exists, so the cause is open.
Ranked proposal:
1. Do ONE local attempt, at the pre-flip head (constant false), reusing D's .cache/vm if it survived
   (`ORDO_VM_CACHE=<that dir>`). Pass -> build again after the flip and run the spec: real local evidence. Fail the
   same way -> the container cannot build the VM at all; stop, spend no more lock time, and write exactly: "VM demo not
   built locally (snapshot step fails in this container with and without the flip); evidence is CI".
2. CI evidence to read on the flip push, in BOTH e2e shards' logs (each builds the VM): "snapshot: hub healthy after
   N s" and "N MiB machine, N MiB free" (build-vm.ts:352,368, per guidance 17 item 1), compared with the last main run;
   and in the shard that holds pages-demo-vm.spec.ts, that the test is listed as passed on the first attempt, not
   skipped and not flaky (the JSON artifact e2e-report-K.json has the status).
3. After a full build:pages, ./site contains site/vm. The phones job and the check job build with ORDO_VM=off; if you
   run phones after the VM build locally you test a different site than CI. Rebuild with ORDO_VM=off first, or run
   phones before the VM build.

## 2. One order that wastes the least lock time (about 75-90 min for one pass, VM attempt excluded)

1. install; lint; typecheck; `ORDO_CI=1 pnpm test` (10-15 min, guidance 3 tier 1)
2. `pnpm build`; bundle check; `ORDO_VM=off pnpm build:pages` (5 min)
3. shell under xvfb (1 min); phones, two chromium projects (4 min)
4. chromium e2e whole, retries 0, JSON kept (35-45 min plus arms)
5. census ratchet, pro7 ratchet (5-10 min); golden same-container diff against main (10 min)
6. VM attempt (25-35 min), last, because it changes ./site
   Steps 1 and 5 do not use the shared port, but they do load the CPUs: do not run them beside step 4 if step 4 contains
   timing arms (guidance 3 E). Any commit after step 4 that touches apps/ or packages/ voids steps 2-4 for that head; a
   docs-only or version-only last commit (APP_VERSION + RECORDED, guidance 4 C10) still changes the built hub's version
   string, so rebuild and rerun at least: the one version test, `pnpm build`, bundle check, shell, and a short e2e smoke
   (pptx-guard + pptx-prerender-import). State in the PR which runs are at the final head and which at its parent.

## 3. What CI proves that this container cannot (write this table into the PR, with run links)

| not runnable here                                                  | why                                                                                      | CI evidence to cite                                                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| webkit-ipad, webkit-ipad-portrait (26 tests)                       | no WebKit                                                                                | job "End-to-end (shard 2 of 2)"                                                                             |
| webkit-iphone                                                      | no WebKit                                                                                | job "End-to-end, phones and Android tablet"                                                                 |
| goldens in the pinned image, WebGPU half                           | no Docker daemon, no WebGPU adapter                                                      | job "Goldens (pinned container)"                                                                            |
| VM demo with the flip (unless proposal 1 passes)                   | snapshot step failed here                                                                | both e2e shard logs + pages-demo-vm status in the JSON report                                               |
| CI's exact shard split and its minutes against the 90-minute limit | slices differ without WebKit; runner is about 1.65x slower (ci.yml:73)                   | per-shard test minutes of the first push; record them in the ci.yml comment (still says 169 = 91/78 at :70) |
| the @nightly arms on a 2-CPU-pinned runner                         | nightly.yml is not on main, so workflow_dispatch does not exist yet (guidance 16 item 4) | local `--grep @nightly --retries=0` runs under `taskset -c 0,1` are the only evidence before merge; say so  |
| retry masking                                                      | local runs are retries 0                                                                 | in CI, any "flaky" in e2e-report-K.json counts as a failure (ci.yml:116)                                    |

Do not write "CI green" as one fact: name the seven jobs (check, e2e 1, e2e 2, phones, shell, fidelity, goldens) and
the head SHA they ran on. `concurrency: cancel-in-progress` (ci.yml:12-13) cancels a run when the next push lands, so
the final head needs a push followed by silence until all seven finish.
Reading CI from here: `gh api repos/OWNER/REPO/commits/SHA/check-runs` (REST only).

## Not checked

- No command above was executed by me; the "guess" times have no measurement behind them. Time each with
  `date -u` before and after on the first pass and replace my figures.
- Whether Playwright 1.63.0 accepts /opt/pw-browsers/chromium-1243 (the tracks ran e2e here, so very likely yes).
- Whether `playwright install webkit` could work through the proxy with system deps; I assumed not, as every note did.
- Whether D's .cache/vm still exists in a worktree (I was told not to touch /home/user/wt).
