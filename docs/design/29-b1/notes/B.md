# Track B notes: asset worker (2026-12-03, 09:38Z-10:10Z)

Worktree /home/user/wt/B, branch b1r/B from origin/claude/gallant-cray-w126y8 697615f (T0). Plan section 4 "Track B",
built against T0's contract (picture-contract.ts) and its shared asset-side suite. Holds: Q128 and Q129 (no stand-in
job built; heartbeat built so it serves every Q128 option).

## 1. Named decode pools, job hooks, progress in the lanes (faa5808)

- Files: apps/output/src/lanes.ts, lanes.test.ts.
- `LaneJob.decodePool` (absent: 'general', main's 2 permits); `LanesOptions.pools` adds pools ('picture': 1 in the
  worker). A pool's permits never go to another pool's waiters. `LaneJob.started` (right before run) and `settled`
  ({ran, cancelled}: after run and every decode it started settled, or at once when dropped from the queue).
  `LanesOptions.onProgress('slice'|'decode', ms)` after each slice and each settled decode (the B1 beat hook).
  Main's behaviour unchanged (one pool, same grant order; the 18 existing lanes cases pass unchanged).
- Red (temporary edits): poolOf always 'general' -> "expected [ 'photo1', 'photo2' ] to deeply equal [ 'photo1',
  'photo2', 'pic' ]"; hooks/progress removed -> "expected [ 'start a', 'decode a' ] to deeply equal [ ..., …(1) ]",
  "expected [] to deeply equal [ 'slice 12' ]". Green 22/22.

## 2. The picture queue (90758df)

- Files: apps/output/src/picture-decode.ts (new), picture-decode.test.ts (new).
- `PictureQueue` (pure apart from its host): one queue by PictureRank; only the most urgent waiting job may start,
  so no R2/R3 decode starts while an R0/R1 job waits (admission). A picture slot (1) and a fallback slot (1): a live
  cue's picture decodes beside its fallback's sliced draw (Q119's race), never behind it. Rows above 1920x1080
  refused undecoded; a decode that comes out larger is closed and refused. Cancel: queued dropped silently; running
  marked, bitmap closed when the decode settles, span end then. After `watch`: spans (start when it really starts,
  end at the real settle), a beat every beatMs, and `progress()` beats between pieces of work once half a beat has
  passed. Render port gone -> bitmap closed, error 'unavailable'. `stall` capped at 30 s.
- picture-decode.test.ts runs T0's `assetSideContract('real', ...)` on the real queue (host on a ManualClock, the
  thread blocked by `stall`) plus 8 own cases (picture beside fallback; R2 held behind a waiting R0 with its own slot
  free; cap incl. a lying file; no port; microbench 20 rapid cancelled pictures -> closed == created - 1 delivered,
  every span closed; progress beat; spans before/after watch; stall cap). 17/17 green.
- Red (committed mutations, section 4): b1 rank ignored (2 red), b2 admission removed (2 red: "expected [ 'fb1',
  'next' ] to deeply equal [ 'fb1' ]", property), b3 no close on cancel (2 red: "expected { created: 1, closed: +0 }"),
  b4 no cap (2 red), b5 no progress beat (1 red), b6 span ends at cancel (1 red: "expected 10 to be greater than or
  equal to 80").

## 3. Wired into the asset worker (4e73424)

- Files: apps/output/src/asset.worker.ts, asset.worker.test.ts.
- `picture`: read (OPFS, else hub), decode in the lanes' picture pool (`decodePoolOf`: `job.kind === 'picture' ?
  'picture' : undefined`), chain 'picture', lane rank live for R0/R1 else armed; delivered as `content` SRC_BITMAP
  with `cueIndex: job.cue`; errors carry cause missing/unavailable/invalid. `job` with `rank` -> the queue as a
  fallback (a live slide job in its layer chain; its 'done' echoes `gen`). `cancel` -> queue and lanes. `watch` ->
  beats + spans for every lane job (slide, image, warm, other; pool 'general'); `stall` -> spin. Unranked jobs: main's
  path (before `watch` no beats or spans are posted, so main's stream is unchanged).
- Tests (last describe of asset.worker.test.ts, 10 cases): delivered with gen/bytes/spans; a picture decodes while two
  slides' photo decodes hold the general pool; cancel mid-decode (span open until settle, bitmap closed, no report);
  queued picture dropped; refusal + lying 3840 file closed; missing file -> error 'missing'; ranked fallback 'done'
  with gen and fallback spans; slide spans with watch gen and no gen on 'done'; beats every 40 ms (fake interval);
  stall blocks.
- Red: m8 (picture pool merged into general) -> "a picture's decode never waits for the slides' photo decodes":
  "expected [] to deeply equal [ [ 'pb', 'delivered' ] ]" (and the later picture cases, stuck behind it).

## 4. Mutations (7dc291e)

- tools/mutations/m8, b1-b6; each run with `pnpm mutate <id> -- <Run line>` went red and reverted cleanly;
  tools/mutate.test.ts 35/35 (patches apply).

## Checks before each push

- biome: 0 errors, 31 warnings. typecheck apps/output (both configs): clean.
- Unit apps/output + packages/renderer at 10:00Z: 1760 passed, 2 failed, both renderer timing bounds under load
  average 13.7 (table.fuzz 2246 ms vs 2000; textwarp 5.49 vs 5 ms), files Track B does not touch; rerun alone 40/40
  green. asset.lanes.browser.test.ts (real worker bundled, headless Chromium) green.

## Open

- Q128: beats are posted between slices (progress) and every decode settle; spans give the settle. Slices are NOT
  capped at 50 ms (Phase 0's 143-170 ms draw/prepare slices remain); if Q128(a) is chosen, capping the slide draw and
  picture prepare slices is a further B task (prepare/ code). The beat does not say why it was sent (timer, slice,
  decode); if C1 needs that, `AssetBeat` would need an optional field (a T0 contract change).
- Q129: no stand-in job built (hold).
- The admission WINDOW around an imminent GO (ADMIT_WINDOW_MS) is not in the worker: the worker only knows rank; the
  goAt is the link's (C1), or a contract field would be needed.
- No headless-Chromium case yet for a real picture decode (real createImageBitmap, OPFS); the lanes browser test
  passes with the new code bundled.
- A cue with pictures on two layers decodes them one after the other (picture pool 1, picture slot 1).
