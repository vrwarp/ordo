# 80. Ticket T-DOCS-ADR: exact doc edits, bounds repoint, m21b, version paragraph, final trim

Read-only advisor ticket. Builds on 19 (docs and PR), 38 (hygiene, section 4), 4 B (hub integrate). Line numbers are
at origin/claude/gallant-cray-w126y8 as fetched 2026-12-04 00:50Z; re-check with `grep -n` before editing, since C1
and the integrate step move them. Nothing here was run; every "must be red/green" is a check for the implementer.

## 0. Order (four commits, all before the version bump, which stays last per Q122)

1. D1 "docs: ADR 0017 and the B1 chain as decided": new ADR, README row, design/29 chain block + constants block,
   bounds.test.ts repoint, m21b regenerated, `git rm docs/b1-contracts.md`, comment repoints. ONE commit: the test,
   the doc and the patch only agree together (38 section 4).
2. D2 "docs: design 10/13/14/23/26/27 follow the switch": line edits of section 4 below.
3. D3 "docs: drop the B1 working files": the `git rm` list of section 7, with its grep checks.
4. Bump: `APP_VERSION` 0.13.0 + version.test.ts paragraph and RECORDED (section 6). Gate runs on this head.

Dependencies: D1 needs C1's final wording of the watchdog and stand-in (Q128/Q129) to be in code, because the block
states behaviour; D3 needs D1 (ADR is the new home of the owner answers) and must come after every reviewer has read
the plan; the bump needs the flip (PRERENDER_ON true) already in. `pnpm lint` after each (biome formats markdown and
re-pads tables: run the formatter BEFORE regenerating m21b, or the patch context goes stale).

## 1. docs/adr/0017-b1-picture-chain.md (new) and docs/adr/README.md

README: add after the 0015 row (0016's row is MISSING from the table at this head: `tail -6 docs/adr/README.md`
ends at 0015 (:22) although `0016-client-webcodecs-and-hub-remux.md` exists; add both rows, 0016 as a one-line fix):

```
| [0016](0016-client-webcodecs-and-hub-remux.md)   | Hub H.264 remux, client WebCodecs pre-transcode, non-destructive trim |
| [0017](0017-b1-picture-chain.md)                 | B1 "Pictures on" (0.13.0): outputs show a 1920 picture, the live draw as fallback from the GO, a per-cue stand-in at 150 ms, a no-progress watchdog; one switch for every hub |
```
(take 0016's summary from its own title line; let biome pad the columns).

ADR skeleton (0016's head is `# ADR 0016: <title>` then `## Context` directly, no Status/Date lines: follow that, so put the
status and date sentence as the first paragraph of Context rather than as header fields):

```
# ADR 0017: B1 picture chain ("Pictures on", 0.13.0)

Status: accepted (owner decisions Q98-Q129, QD1, QD2). Date: 2026-12-04.
Deviates from: design/29 §1.6 (the fallback chain) and §1.11 (the switch); design/29 is edited in the same PR
(design/24: a deviation is an ADR plus the design edit).

## Context
- Pre-rendered pictures were built behind PRERENDER_ON (design/29, 0.10.0-0.12.x) and never read by screens.
- On a 2-CPU hub with LibreOffice, GOs flipped late with pictures on (126/188/270 ms, 3 of 7); 3840 decodes and
  wall-time watchdogs were part of it. Phase 0 figures: longest non-preemptible slice 169.5 ms; 43.3 flip records/s.
- The first B1 branch was lost; this is the rebuild. Six decisions (Q98-Q103) were recovered from history; Q116.a's
  150 ms late-timer check is a reconstruction (source not recovered) and is marked so.

## Decision
1. Picture: at most 1920 wide on any screen; wider windows upscale at composite; default 1920x1080 at any DPR.
2. Fallback: the stored slide drawn live, started at the GO only if the cache probe says not ready; first ready wins;
   a late picture replaces the fallback only for the still-live cue.
3. Stand-in: sent by the asset worker with the arm for each armed and live cue (text and colours, no photos), kept
   in a per-layer slot of the render worker (about two 1080 bitmaps); flipped 150 ms after the link received the GO
   (monotonic clock), then the hold image. Test bound 183.3 ms.
4. Watchdog: 120 ms without a heartbeat or 400 ms without progress (heartbeat, decode settle, slice end); slices
   capped at 50 ms; stand-in at about 450 ms; worker replaced; only the live cue resent. May exceed 150 ms.
5. Next cue: its fallback stays armed and warm as before; a jump to an unprepared photo-heavy cue shows the stand-in
   at +150 ms and the slide when ready (about 0.6-1.3 s on a 2-CPU LibreOffice hub).
6. Switch: one for every hub (ORDO_PRERENDER auto = on); VM demo hub and shell-started hub follow it; the
   service-worker demo hub (?hub=legacy) answers off; no bake in the demo (heavy slides go live with W33).
7. Slide pages stay unread by screens (PRERENDER_FILES, GOLIVE_SLIDE_PAGES false).

## Owner decisions
| Id | Decision | Where it lands |
(one row per id; text from 19 section C, ids verbatim. Must contain at least:)
| Q98.a  | arms E and H judge over about 5 interleaved windows per arm, medians, every limit kept | e2e timing arms |
| Q99.a  | operator bundle lands as is; lazy picture card and strip slot is the next release's first item | backlog |
| Q100.a | fix the cause of late flips; arm E compares medians against pooled no-picture windows | arm E |
| Q101.b | arm E is @nightly | nightly.yml |
| Q102.a | one-sided Mann-Whitney, at most 1 % false alarms per run, about 15 windows a side | arm E |
| Q103   | (recovered text, from recovered-history.md before it is removed) | |
| Q104-Q119 | one row each from 19 C (Q105.a default 1080; Q106 upscale; Q107 150 ms; Q109.a superseded-unseen is
            not a lost GO; Q109.b venue GPU run; Q110.c 1920 cap; Q112.a/Q116.a 183.3 and lateness; Q119 fallback at GO) |
| Q105.d | above-1080 timing alarms go to Diagnostics, 1080 bounds keep the banner (ORCHESTRATOR'S READING of the
           recovered words "4K alarms move to Diagnostics"; say so in the row) | operator Diagnostics |
| Q120   | one switch for all hubs, demo VM hub included | config.ts, apps/demo |
| Q121   | Q98-Q103 recovered verbatim; none governs the chain, 4K size, switch or defaults | this table |
| Q122   | one PR, 0.13.0 bump as last commit | PR |
| Q123.a | 120 ms / 400 ms, stand-in about 450 ms, may exceed 150 ms | picture-contract.ts |
| Q124.a | LO-hub variants of arms H and I @nightly retries 0; no-LO variants in PR CI | ports.ts, nightly.yml |
| Q125 a+b | next cue's fallback armed and warm; unprepared jump: stand-in at +150, slide in 0.6-1.3 s | chain 2-3 |
| Q126   | state "not asked" or the answer if one exists by then; do not invent | |
| Q127.a | monotonic clock for the give-up and its lateness; wall clock only in the trace | link worker |
| Q128.a | watchdog counts only no-progress time; slices capped at 50 ms | watchdog, asset worker |
| Q129.a | per-cue stand-in sent with the arm, per-layer slot | asset and render workers |
| QD1.a  | ?hub=legacy demo hub stays off (no store, no routes) | apps/demo |
| QD2.a  | no bake in the demo; heavy slide goes live with W33, drawn live | apps/demo |

## Consequences
- Known limits (19 D, each with cause, rate, evidence): fallback-only cues under rapid GOs on a 2-CPU LO hub;
  the stall path over 150 ms; 4K screens show an upscaled 1920 picture; no 3840 bake; demo has no bake.
- Nightly evidence: a workflow not on the default branch cannot be dispatched, so the evidence is the local
  retries-0 gate plus the PR's own jobs (Q122 answer); first real nightly is after merge.
- Next: banded picture draws, persistent canvas, 3840 bake, lazy picture card (Q99.a), venue GPU run (Q109.b).
- Rollback: ORDO_PRERENDER=off on the hub (stored pictures kept, Q36.b); ?picture=off is test mode only.
```
Rules for the ADR: no deck names, no model or session words (the plan's line "Workers for the rebuild run ..." must
NOT be carried over), no scratchpad paths, no commit ids that will not exist on main (605d348 is a lost commit: write
"rebuilt" without the id). Fill Q103/Q104-Q119 from recovered-history.md and 19 C BEFORE D3 deletes the sources.

## 2. design/29 chain block rewrite (docs/design/29-prerender-and-limits.md:653-679)

Keep the markers and keep these five substrings byte-exact (bounds.test.ts:57-64 asserts them after whitespace fold):
"never decodes a picture wider than 1920", "The give-up comes 150 ms after the link RECEIVED the GO",
"The hold bound the tests apply is 183.3 ms (150 + two frames at 60 Hz)", "may exceed the 150 ms first-draw bound".
The fifth, "no heartbeat for 120 ms, or a job past 400 ms", becomes false under Q128.a: change doc AND test together.

Edits:
- :654 "The owner's decisions Q104-Q119, Q123 and Q127 replace" -> "The owner's decisions Q104-Q120, Q123, Q125 and
  Q127-Q129 replace the chain above for this release ([ADR 0017](../adr/0017-b1-picture-chain.md));".
- :661 "4K alarms go to Diagnostics." -> "The timing alarms of a screen running above 1080 (over the 1080 bound,
  within the relaxed 4K ceiling) go to the operator's Diagnostics, not the live banner; the 1080 bounds keep their
  banner (Q105.d, read from the recovered words '4K alarms move to Diagnostics')."
- Step 2, append: "The next cue's fallback stays armed and warm as before B1 (Q125); only a jump to a cue that was
  not prepared pays the full draw: the stand-in at +150 ms, the slide when ready, about 0.6-1.3 s for a photo-heavy
  slide on a 2-CPU hub with LibreOffice."
- Step 3, replace the first sentence: "**Stand-in**, flipped at the give-up if neither is held, then the hold image.
  The stand-in is the cue's own (text and colours, no photos): the asset worker sends it with the arm for each armed
  and live cue, and the render worker keeps it for exactly those cues in a per-layer slot, about two 1080 bitmaps
  (Q129.a)." Rest of step 3 unchanged.
- Step 4, replace: "**A stalled asset worker** (no progress for 120 ms of heartbeats, or a job with no progress for
  400 ms, while a live cue waits; progress is a heartbeat, a decode settling or a slice ending, not wall time in
  flight, Q123.a and Q128.a; slide draws and picture prepares yield every 50 ms so the heartbeat keeps coming): the
  cue's stand-in or the hold image is flipped at once (about 450 ms after the stall began), the worker is replaced,
  and only the live cue's jobs are sent again; this path may exceed the 150 ms first-draw bound."
  and bounds.test.ts:60-62 becomes
  `` `no progress for ${C.HEARTBEAT_MISS_MS} ms of heartbeats, or a job with no progress for ${C.JOB_HARD_LIMIT_MS} ms` ``
  plus two new asserts: `` `about ${C.WATCHDOG_STANDIN_MS} ms after the stall began` `` and, if C1 exports the slice
  cap (propose `SLICE_CAP_MS = 50` in picture-contract.ts, kind owner, source Q128.a), `` `yield every ${C.SLICE_CAP_MS} ms` ``.
  If C1 named it differently, use C1's name; the table test then forces the row.
- :678 "listed in the release notes" -> "listed in the pull request and in ADR 0017".
- After `<!-- /b1:chain -->` add the constants block, moved from docs/b1-contracts.md:93-114, row format unchanged:

```
<!-- b1:constants -->
**B1 constants.** `apps/output/src/bounds.test.ts` fails if a value here and in `picture-contract.ts` differ. "Owner"
values are pinned by owner decisions and are not re-derived; "engineering" values may be tuned with data.

| Constant              | Value | Kind        | Source |
| --------------------- | ----- | ----------- | ------ |
| PICTURE_FIRST_DRAW_MS | 150   | owner       | Q107; from the link's receipt of the GO, monotonic (Q127.a) |
... (all 18 rows as they stand, plus any constant C1 added) ...
<!-- /b1:constants -->
```
Row fixes while moving: RING_STALL_MS source "605d348 (lost, rebuilt); Phase 0 kept it" -> "rebuilt; Phase 0 kept
it"; WATCHDOG_E2E_* "plan 1.3" -> "tells about 450 ms from a 10 s injected stall"; ADMIT_WINDOW_MS "provisional,
arm H (C1 M1) sets it" -> the settled value and "arm H" (no track names); HEARTBEAT_MISS_MS / JOB_HARD_LIMIT_MS
source "Q123.a, counted as no-progress time (Q128.a)".
- Then a short list "**B1: known limits and what comes next.**" (19 item 4 last bullet): banded picture draws;
  persistent canvas; 3840 bake; lazy picture card and strip slot (Q99.a); venue GPU run (Q109.b).
- §1.11, after `<!-- /store-2:switch -->` (:853), add a marked paragraph:
  "<!-- b1:switch --> **B1 (0.13.0).** `PRERENDER_ON` is true, so `auto` is on for every hub: a shell-started hub
  and the demo's VM hub follow the one switch (Q120). The demo's service-worker hub (`?hub=legacy`) keeps answering
  off: it has no picture store or routes (QD1). The demo bakes nothing: a heavy slide goes live with the W33 line and
  the screens draw it live (QD2). `?picture=off` on an output (test mode only, like `?unitTurnMs=`; only the value
  `off`) is the base path, its message stream equal to 0.12.5's. <!-- /b1:switch -->"
  Also fix :847-848 "under auto before the release's switch commit the hub is exactly the 0.10.0 hub" to past tense
  ("was, until 0.13.0"); check with 4 B that `testPrerender` text still describes the helper after the flip.
- §5 Owner questions (:1466) and §7 (:1541): add one line pointing at ADR 0017 for Q98-Q129.

## 3. bounds.test.ts repoint (apps/output/src/bounds.test.ts)

- :7-10 comment: "must change design/29's B1 chain block and its constants block in the same commit".
- :23-33 `contractTable()`:
```ts
/** design/29's B1 constants block (`<!-- b1:constants -->`): name -> the value as written. */
function contractTable(): Map<string, string> {
  const doc = readFileSync(`${ROOT}docs/design/29-prerender-and-limits.md`, 'utf8');
  const m = /<!-- b1:constants -->([\s\S]*?)<!-- \/b1:constants -->/.exec(doc);
  if (!m) throw new Error('design/29 has no <!-- b1:constants --> block');
  const rows = new Map<string, string>();
  for (const line of m[1]!.split('\n')) {
    const r = /^\|\s*([A-Z][A-Z0-9_]+)\s*\|\s*([0-9.]+)\s*\|/.exec(line);
    if (r) {
      if (rows.has(r[1]!)) throw new Error(`design/29 lists ${r[1]} twice`);
      rows.set(r[1]!, r[2]!);
    }
  }
  return rows;
}
```
The marker cut matters: design/29 §2.2 has limit tables whose first cell can be an upper-case name with a numeric
second cell; an unmarked scan would make the "and nothing else" assertion red or, worse, let a stray row stand in.
- :66 test name -> "design/29's constants block lists every constant with the code's value, and nothing else";
  :75 message -> `design/29 ${written}`.
- New tests (same file):
  a. "the chain block cites every decision it applies": for each of `['Q105', 'Q106', 'Q109', 'Q110', 'Q112', 'Q116',
     'Q119', 'Q123', 'Q125', 'Q127', 'Q128', 'Q129']` expect `chainBlock()` to contain it. Red-first: run before the
  §2 rewrite (Q125/Q128/Q129 absent -> red), green after. Mutation m21c: delete "Q129.a" from the block.
  b. "ADR 0017 holds the same pinned numbers": read docs/adr/0017-b1-picture-chain.md, expect it to contain
  `${C.PICTURE_FIRST_DRAW_MS} ms`, `${C.HOLD_BOUND_MS.toFixed(1)} ms`, `${C.HEARTBEAT_MISS_MS} ms`,
  `${C.JOB_HARD_LIMIT_MS} ms`, `${C.PICTURE_MAX_WIDTH}`. Red-first: before the ADR exists (ENOENT). Mutation:
  existing m21 (code 160) must now fail this test too (expect "4 failed" or more instead of 3).
  c. "no document still points at the removed files": `git ls-files docs apps packages tools e2e` is too slow for a
  unit test; instead put it in D3's grep check (section 7), not in vitest.

## 4. m21b regeneration (tools/mutations/m21b.patch)

After D1's doc edit is formatted (`pnpm lint` / biome), in a clean tree:
```
sed -i 's/^| HOLD_BOUND_MS         | 183.3 /| HOLD_BOUND_MS         | 185.0 /' docs/design/29-prerender-and-limits.md
{ printf '%s\n%s\n\n' \
  'm21b: the hold bound (owner-pinned 183.3) changed in design/29'"'"'s constants block without the code. Red: apps/output/src/bounds.test.ts.' \
  'Run: pnpm mutate m21b -- npx vitest run apps/output/src/bounds.test.ts'; \
  git diff -- docs/design/29-prerender-and-limits.md; } > tools/mutations/m21b.patch
git checkout -- docs/design/29-prerender-and-limits.md
```
Check the header shape against a sibling patch (two header lines, blank, diff; `git show <branch>:tools/mutations/m21.patch`)
and that the sed changed exactly one line (`git diff --stat` = 1 insertion, 1 deletion) BEFORE writing the patch: the
chain block's prose "183.3 ms" must not be touched, or the mutation would be red for the wrong test.
Expected: `pnpm mutate m21b -- npx vitest run apps/output/src/bounds.test.ts` red with exactly the table test failing
(1 failed); plain run green; `npx vitest run tools/mutate.test.ts` ("applies to the code as it stands") green; m21
red. Also add m21d (optional, closes 14's "PARTIAL: reverse direction"): chain block prose "183.3 ms" -> "185.0 ms",
red on "design/29's B1 chain block states the same numbers".

## 5. Design 10/13/14/23/26/27 line edits (D2)

- docs/design/10-architecture.md:93 "(design/29, being built behind `PRERENDER_ON`)" -> "(design/29; on since
  0.13.0, the chain in §1.6 and ADR 0017)".
- docs/design/13-protocol.md:123 "(nothing sends them while `PRERENDER_ON` is false)" -> "(sent since 0.13.0; a hub
  started with `ORDO_PRERENDER=off` sends none)". If C1 or 4 B changed any message in packages/protocol/src/index.ts
  (`git diff origin/main..HEAD -- packages/protocol/src/index.ts`), mirror it in "Pre-render messages" (:8 points
  there); a stand-in sent with the arm is a worker message, not a protocol one: say that in one clause, do not list it.
- docs/design/14-output-renderer.md (verified: Supervision at :33-34 "250 ms heartbeat ... 5 s for the asset
  worker"; :104 holds a `<session tmp>` experiment path, replace with "experiment pages, not kept"):
  add after :34 and to the worker table: the picture watchdog (120 ms / 400 ms of no progress, replace the asset
  worker, resend only the live cue; separate from the 250 ms / 5 s supervisor, which stays), the 50 ms slice cap, the
  per-layer stand-in slot in the render worker, the flip ring (65,536 records), the 1920x1080 default with
  `?res=3840x2160` and test-only `?picture=off`. Remove the scratchpad path at :104.
- docs/design/23-testing.md: CI table and Nightly are in; add (a) the gate rule (final head, retries 0), (b) the
  mutation table moved from rebuild-plan section 6 (:161-191) with the `pnpm mutate <id> -- <test>` form, (c) one
  line: "bounds.test.ts ties picture-contract.ts to design/29's `b1:chain` and `b1:constants` blocks and ADR 0017".
  This must land in D2, before D3 deletes the plan.
- docs/design/26-pages-demo.md: at :10 (service-worker hub) add "it answers prerender off: no picture store or routes
  (QD1)"; at :68 (VM hub) add "it follows the hub's one switch: pictures on (Q120); the demo bakes nothing, so a heavy
  slide goes live with the W33 line and is drawn live (QD2)"; at :191 note that e2e/pages-demo.spec.ts drives the
  legacy hub, so it runs with pictures off, and name the spec that covers the VM hub with pictures on (Track D's).
- docs/design/27-pptx-native-renderer.md:54 "at each output's device resolution" -> "at the output's render size:
  1920x1080 by default whatever the display's pixel ratio, 3840x2160 with `?res=3840x2160` (design/29 §1.6, Q105.a)";
  :57 "Rasterizing at device resolution is already crisp at 4K" -> "Rasterizing at the render size is crisp; a 4K
  screen at the default shows the 1080 raster upscaled at composite". :102 (verified) only quotes raster cost "3.2 ms at 1080p and 14.4 ms at 4K": leave it, or add "(4K only with `?res=3840x2160`)".
- Also (19 item 5, unchanged): design/15 Diagnostics alarm line (Q105.d); design/22 CI list gets Nightly;
  docs/README.md:77 row for design/29 gains "pictures on since 0.13.0"; design/11, design/12 per flip.patch.

## 6. packages/protocol/src/version.test.ts (bump commit)

Insert after :94, before `const RECORDED` (:95):
```ts
// 0.13.0 for B1 "Pictures on" (ADR 0017, design/29 §1.6): PRERENDER_ON is true, so a hub at `auto` tells
// operators prerender on and outputs show the pre-rendered picture, the live draw as fallback from the GO and a
// per-cue stand-in at 150 ms; outputs draw at 1920x1080 by default. <name each SHARED file that changed and why>.
```
Then `version: '0.13.0'` (:96) and the new digest (:97) taken from the failing test's output, never hand-typed.
Fill the last sentence from `git diff origin/main..HEAD --stat -- $(the SHARED list at :101 onward)`: the paragraph
must name what changed in the shared sources (house style of the 0.12.x paragraphs). If NO shared source changed the
digest stays a3c19a0e... and the paragraph says "no shared source changed; the version marks the switch". Two red-first
checks: (1) bump APP_VERSION only -> the test must be red on version mismatch; (2) with a shared source changed and
RECORDED untouched -> red on digest. Also grep every other place the version is pinned:
`git grep -n "0\.12\.5" -- . ':!pnpm-lock.yaml'` must return only history comments after the bump.

## 7. Final trim (D3): `git rm` list and grep checks

```
git rm -r docs/design/29-b1/guidance          # 40 advisor files
git rm docs/design/29-b1/rebuild-plan.md docs/design/29-b1/recovered-history.md \
       docs/design/29-b1/recovered-knowledge.md docs/design/29-b1/flip.patch
git rm docs/design/29-b1/notes/A.md docs/design/29-b1/notes/B.md docs/design/29-b1/notes/C2.md \
       docs/design/29-b1/notes/D.md docs/design/29-b1/notes/E-helpers.md docs/design/29-b1/notes/T0.md \
       docs/design/29-b1/notes/D-hub-go-cpu.jsonl
# docs/b1-contracts.md already removed in D1
```
Keep or drop Phase 0 (38 section 3 decides): if kept, move `notes/phase0.md` + the two `phase0-summary-*.txt` to
`docs/design/29-phase0/` (or fold the six figures the constants cite into the constants block and drop them);
tools/b1-phase0/ stays only if phase0.md stays, since it is its method. Any new note files C1/D/E added since this
fetch (`git ls-tree -r --name-only HEAD docs/design/29-b1`) go on the list too. flip.patch: confirm it is applied
(`git apply --check -R docs/design/29-b1/flip.patch` succeeds) before removing it.

Before the rm, move out what must survive: owner answers -> ADR 0017 (section 1); mutation table and gate rule ->
design/23 (section 5); known limits -> design/29 and ADR; ports rationale -> the comments below.

Comment repoints (same commit; found by grep at this head):
- e2e/ports.ts:300 and e2e/ports.test.ts:162 "docs/design/29-b1/rebuild-plan.md, T0 ..." -> "ADR 0017 (Q124.a)".
- tools/mutate.mjs:2 "(docs/design/29-b1/rebuild-plan.md sections 2 and 6)" -> "(docs/design/23-testing.md)".
- tools/b1-phase0/measure.spec.ts:13, tools/b1-phase0/summarise.mjs:1 -> the kept phase0 doc, or removed with it.
- D1 already repointed: apps/output/src/picture-contract.ts:3,7; picture-decode.ts:16; picture-fakes.test-util.ts:21;
  packages/renderer/src/picture-contract.ts:3; docs/design/29:(any "b1-contracts").

Grep checks (each must print nothing; run at the D3 head and again at the bump head):
```
git grep -n "29-b1\|b1-contracts\|rebuild-plan\|recovered-\(history\|knowledge\)\|flip\.patch" -- . ':!pnpm-lock.yaml'
git grep -n -i "scratchpad\|/home/user\|/tmp/claude\|\bwt/" -- docs apps packages e2e tools .github
git grep -n -i -w -E "$MODEL_WORDS|claude|anthropic|advisor|orchestrator" -- docs apps packages e2e tools .github   # MODEL_WORDS: the model family names, kept out of tracked files
git grep -n -i -w -E "$MODEL_WORDS" -- docs apps packages e2e tools .github ':!apps/demo/scripts/build-ffmpeg.sh'
git grep -n "Track [A-E]\b\|\bC1 M1\b\|\bT0\b" -- docs apps packages e2e tools
git grep -n "605d348" -- .
git ls-files docs/design/29-b1 docs/b1-contracts.md
```
Notes on the checks: the audio codec in apps/demo/scripts/build-ffmpeg.sh is a legitimate hit for one of those words (an audio codec; excluded);
"orchestrator" appears today in docs/b1-contracts.md:91 and in the Q105.d wording: in shipped docs write "read from
the recovered words" instead. The private-deck check cannot be a committed grep (the names must not be written):
run it from an untracked list file outside the repo, `git grep -n -i -F -f <list>` over the whole tree AND over
`git log origin/main..HEAD --format=%B`. Markdown links: `pnpm lint` plus
`git grep -n "](\(\.\./\)\?\(design/\)\?29-b1" -- docs` empty.

Then: `npx vitest run apps/output/src/bounds.test.ts tools/mutate.test.ts e2e/ports.test.ts
packages/protocol/src/version.test.ts`, `pnpm lint`, `pnpm test`, and every `tools/mutations/*.patch` still applies
(mutate.test.ts covers it). PR body "Docs" section (19 B) lists: ADR 0017, design/29 §1.6 and §1.11, design
10/13/14/15/22/23/26/27, and states that the working files of the rebuild were removed from the branch.

## 8. Risks to watch

- Editing step 4's sentence without the test (or the reverse) is red by design: one commit.
- biome re-pads the constants table when a wider Source cell is added; regenerate m21b last.
- docs/adr/README.md has no 0016 row at this head: adding only 0017 leaves a visible gap.
- If a history rewrite is not planned, the removed files (and the one model-name line in rebuild-plan.md's
  2026-12-03 answers) remain in the branch history; a squash merge keeps them out of main. State the merge mode in
  the PR (19 item 1, 38).
