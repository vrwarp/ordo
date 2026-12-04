# 70. TICKET: the operator sends 1920 and 640 only; a key is ready with its 1920

Read on origin/claude/gallant-cray-w126y8. Builds on guidance 33 (B1-1, B1-2, B1-5) and 10 item 9. Operator only,
plus one optional renderer step (S5). No hub change, no key or PRERENDER_VERSION change, no golden change.

## 1. Changes (file:line at the branch tip)

### S1. apps/operator/src/services/bakeConsts.ts:45-48

```ts
/** The sizes the renderer's bake makes, in its order: the renderer's `BAKE_UPLOAD_ORDER` (a test holds them equal). */
export const BAKE_UPLOAD_ORDER: readonly number[] = [1920, 3840, 640]; // unchanged: pinned to the renderer
/** The sizes this release uploads, in order: the picture a screen draws, then the preview. The 3840 picture is
 *  made (the 1920 copy comes from it) and not sent: no screen reads it yet. */
export const BAKE_SEND_SIZES: readonly number[] = [1920, 640];
/** A key that has these is ready: the one size a screen draws. */
export const BAKE_READY_SIZES: readonly number[] = [1920];
```
Keep `BAKE_UPLOAD_ORDER` (bakeService.test.ts:1190 pins it to the renderer's text; the worker still returns three).

### S2. apps/operator/src/services/bakePlan.ts

- :22-26 import `BAKE_SEND_SIZES`; drop `BAKE_UPLOAD_ORDER` from the import if nothing else in the file uses it.
- :148 and :152 (`unknown`, `pending`): `missingSizes: [...BAKE_SEND_SIZES]`.
- :163 unchanged in text (`BAKE_READY_SIZES.every`), now true with 1920 alone.
- :178 `missingSizes: BAKE_SEND_SIZES.filter((s) => !have.has(s))`.
- :140-141 comment: "A key is ready with its 1920 picture (the one a screen draws); its 640 preview is not made
  again for being absent (D8), and the 3840 picture is not sent in this release."

### S3. apps/operator/src/services/bake.ts

- :56 import `BAKE_SEND_SIZES`; :1164 `for (const size of BAKE_SEND_SIZES) {`.
- The `missingSizes.includes(size)` filter at :1165 stays (a second guard: a stale item carrying 3840 sends nothing
  for it).
- `bytes` in the "picture made" log and `madeFacts` now counts sent bytes only (1920 + 640): intended.

### S4. Order inside one slide

1920 first, 640 second: Go live between the two leaves the key ready (S1) and the preview absent, which D8 already
accepts. Do not reorder.

### S5. (renderer, optional in B1, first in the later list otherwise) packages/renderer/src/bake.ts:901-904

```ts
const checked = await verifyPicture(big, source, { opaque: made.opaque });
if (!checked.ok) return fail('verify', checked.detail);
const checkedMid = await verifyPicture(mid, half.canvas, { opaque: made.opaque });   // the picture screens show
ms.verify = Math.round(now() - t8);
if (!checkedMid.ok) return fail('verify', `1920: ${checkedMid.detail}`);
```

- `verifyPicture` (bake.ts:647-690) already takes any blob and canvas and compares sizes, so no signature change;
  fix its comment at :648 ("the 3840 PNG just made" -> "a PNG just made"). Cost: one 1920 decode plus 64 tile reads
  (design 29 :631: 27-50 ms decode). Both checks stay: the 3840 one proves the draw, the 1920 one proves the file
  that is shown.
- If S5 is not taken in B1, write it as the first line of the later list and say in the PR body that the shown
  picture has a header check only.

### S6. Stale comments (guidance 10 item 9), same PR, text only

| Where                                      | Now says                                                                                           | Write instead                                                                                                                                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bakeConsts.ts:47                           | "The two sizes a screen draws ... (the 640 preview is nobody's yet)"                               | S1's text                                                                                                                                                                                   |
| bakePlan.ts:140-141                        | "ready with its 1920 and 3840 pictures (the two a screen draws)"                                   | S2's text                                                                                                                                                                                   |
| services/bake.ts:87                        | "(state/bake.ts: what the editor and the Go-live check read)"                                      | "what the Go-live check reads; no editor view reads it in this release"                                                                                                                     |
| lib/capabilities.ts:264-265                | "an iPad qualifies and shows \"Picture ready\""                                                    | "an iPad qualifies to read it; nothing shows it in this release"                                                                                                                            |
| state/bake.ts:5-6                          | "the editor's status line and the Go-live check read it, and so do the words of the import report" | name only the readers that exist on the branch (grep `useBake(` and `pictureOf(` outside tests first; list what the grep finds, say "the picture card is not in this release" for the rest) |
| App.tsx:219-223                            | accurate about loading; no UI claim                                                                | leave, unless the grep above shows otherwise                                                                                                                                                |
| packages/renderer/src/bake.ts:818-823      | "the three pictures the hub keeps"                                                                 | "the three pictures the bake makes (the operator sends the 1920 and the 640 in this release)"                                                                                               |
| docs/design/29-prerender-and-limits.md:499 | "upload" of three                                                                                  | add one "As built in B1" line: 1920 and 640 sent, a key ready with 1920; do not rewrite the design body                                                                                     |

Do not touch: apps/hub/src/prerenders.ts (still accepts 3840 on PUT; listing is guidance 33 B1-3, another ticket),
packages/renderer `BAKE_UPLOAD_ORDER`/`BAKE_SIZES`, workers/bakeJob.ts, `lastMade.pictures` (bake.ts:1015: still
the three made sizes with `ms.png3840`, so the wasted encode stays readable on a venue PC).

## 2. Tests

All in apps/operator/test unless said. "Red first" = run the new test before the source change (or with the named
mutation) and see it fail for the stated reason.

### T1. bakeService.test.ts, new pin next to :1190

`'the sizes sent are the 1920 picture and the 640 preview, in that order; a key is ready with its 1920'`
```ts
expect([...BAKE_SEND_SIZES]).toEqual([1920, 640]);
expect([...BAKE_READY_SIZES]).toEqual([1920]);
expect(BAKE_SEND_SIZES.every((s) => BAKE_UPLOAD_ORDER.includes(s))).toBe(true); // only sizes the bake makes
expect(BAKE_READY_SIZES.every((s) => BAKE_SEND_SIZES.includes(s))).toBe(true); // THE INVARIANT: see below
```
The last line is the one that matters: a ready size that is never sent means every key stays queued and is baked
again each sweep, forever (guidance 33's trap). Mutation: `BAKE_READY_SIZES = [1920, 3840]` with the new send set
-> red on the last line.

### T2. bakePlan.test.ts:273-280, rewrite the table (title: `'1920 first, never a size the hub already holds; a key with its 1920 is ready without its 640 or a 3840'`)

```ts
expect(at([])).toMatchObject({ state: 'queued', missingSizes: [1920, 640] });
expect(at([640])).toMatchObject({ state: 'queued', missingSizes: [1920] });
expect(at([3840])).toMatchObject({ state: 'queued', missingSizes: [1920, 640] }); // a seeded 4K copy alone is not ready
expect(at([3840, 640])).toMatchObject({ state: 'queued', missingSizes: [1920] });
expect(at([1920])).toMatchObject({ state: 'ready', missingSizes: [], sizes: [1920] });
expect(at([1920, 640])).toMatchObject({ state: 'ready', missingSizes: [] });
expect(at([1920, 3840])).toMatchObject({ state: 'ready', missingSizes: [], sizes: [1920, 3840] });
```
Red first: every line with `[1920]` alone fails today (`queued`, `[3840, 640]`). Mutations: S1 only (ready
`[1920]`, send set old) -> lines 1 and 3 red (`[1920, 3840, 640]`); :178 left on `BAKE_UPLOAD_ORDER` -> line 3 red.
Also in this file:
- :141 `const ALL = [...BAKE_SEND_SIZES]` (used at :269, :312, :763 for unknown / pending / failure-cleared: these
  then pin :148 and :152; mutation: leave :152 on `BAKE_UPLOAD_ORDER` -> the pending case red).
- :470 the item test: listing `[1920]` no longer yields an item at all. Change its listing to `sizes: []` and expect
  `missingSizes: [1920, 640]`; add beside it `'a key with its 1920 is no item'`: same world with `[1920]` ->
  `items` has no entry for the slide.
- :302, :677, :776, :801-802 use `[1920, 3840]` as "ready": still ready, leave them (they double as "a 3840 the hub
  holds does no harm").

### T3. bakeService.test.ts:822 B15, rewrite: `'B15 the upload is exactly the 1920 picture then the 640 preview, with their content types; the 3840 picture is never sent'`

- World as today (`w.know('p1', slide, [])`, `w.made()` gives all three pictures). Assert
  `puts` = `[['1920','image/png'], ['640','image/webp']]` and `w.puts().some((p) => p.query.get('size') === '3840')`
  is false and `w.puts()` has length 2.
- Second half: `w2.know('p1', other, [640])` (a preview without its picture) -> one job, puts `['1920']`.
- Mutation: :1164 back to `BAKE_UPLOAD_ORDER` with S2 in place -> still green on its own (the :1165 filter drops
  3840). So add the direct guard case: a hand-made listing cannot produce a stale item, therefore pin the loop with
  `w.made({ sizes: [3840, 1920, 640] })` (worker order shuffled) -> puts still `['1920', '640']` in THAT order
  (order comes from the constant, not the worker), and the real mutation is `BAKE_SEND_SIZES = [1920, 3840, 640]`
  -> B15 red with three PUTs.

### T4. bakeService.test.ts:846 B16, adjust

`toHaveLength(2)`; `n === 2` still hits (the 640 PUT is the dropped one); `sizes: [640, 1920]` exactly (use
`toEqual`, not `arrayContaining`, so a sent 3840 would show); `bytes: 1930 + 650`. `lastMade.pictures` stays
`[1920, 3840, 640]` (what was made). Red first: length 3 today.

### T5. bakeService.test.ts, new: `'a ready sweep sends nothing: keys with their 1920 only make no job, no PUT and no POST'`

- Two heavy slides, `w.know('p1', a, [1920])`, `w.know('p1', b, [1920, 640])`; `await w.begin()`; advance the fake
  clock past `BAKE_IDLE_SWEEP_MS` twice with `w.flush()`.
- Assert `w.allJobs()` is empty, `w.puts()` empty, no POST, both `slideEntry` states `ready`, and no idle-sweep
  timer left (the :"while something is still pending" rule: the snapshot's next wake is undefined; use whatever
  the existing "everything ready" case at :643-660 reads).
- Red first: today both are `queued` and a job is posted for `a`. Mutation: T1's (`READY = [1920, 3840]`) -> a job
  each sweep, red.

### T6. bakeService.test.ts, new: `'Go live after the 1920 leaves the key ready: nothing is made again after End service'`

- `know(slide, [])`, begin, `made()`; a rule makes the first PUT succeed and then sets the store to a live service
  (as the existing "returns between sizes" case does) -> exactly one PUT (`1920`).
- End service, advance `BAKE_RESUME_MS` + a sweep, relist with the hub's listing `[1920]`.
- Assert no second job for that key and state `ready`. This is guidance 33 Scenario A; today it bakes the slide
  again for the 3840. If the 640 should be retried later, that is a deliberate non-goal (D8): say so in the test's
  comment.

### T7. (with S5) packages/renderer/src/bake.browser.test.ts, next to E4 (:~325-340)

`'E4b the 1920 picture has its own round trip'`: in the page helper's `encode`, accept a test hook that replaces
the 1920 blob before the checks (or call `verifyPicture(corrupt(mid), halfCanvas, { opaque })` through the
existing `roundTrip` helper with `size: 1920`): fresh -> ok, 64 tiles; one changed row -> `ok: false`; truncated ->
`ok: false`. And `encode` of an ordinary subject still `ok` (the smoothed copy equals itself: the check compares the
file with the canvas it was written from, not with the 3840). Mutation: delete the `checkedMid` lines -> the
changed-row case through `encodeBake` stays `ok: true` -> red. Opaque and alpha subjects both (limit 0 and 2).

### Not needed / do not add

- No hub test changes: `prerender-on.test.ts` ON2 seeds both sizes itself.
- e2e: `seedBothSizes` stays. Any e2e that WAITS for the operator's own bake to list 3840 must wait for 1920 only:
  `git grep -n "3840" e2e/` and fix each wait (not checked here for lack of time).

## 3. Order and dependencies

1. T1, T2, T3, T4, T5, T6 written and seen red (one commit "red" is not required; the red run goes in the notes).
2. S1 + S2 + S3 in ONE commit. Never split: S1 alone changes nothing for Go-live timing; S3 alone bakes forever.
3. S6 comments in the same PR (separate commit is fine).
4. S5 + T7 last and separable (renderer browser test, slower lane). Depends on nothing above.
5. Independent of guidance 33 B1-3 (hub lists 1920 only) and of C1's `screenFiles`; it makes both cheaper because
   no new 3840 row appears. Budget relief (33 B1-2) comes with step 2, no further work.
6. Gate: operator unit lane (bakePlan, bakeService, bakeState), renderer bake.test.ts (untouched pin), bundle
   report (one constant of two numbers: a few bytes; guidance 10 item 5's raw headroom still applies).

## 4. Left open (say so in the notes, do not fix here)

- packages/renderer/src/bake.ts:878-883: a 3840 PNG over 32 MiB still fails the whole bake with `size` although it
  is never sent. Rare (design 29: largest real 5.4 MB). Later: apply the bound to sent sizes only.
- The 3840 encode and its verify still run on the operator PC and are thrown away (`ms.png3840`, `ms.verify` in
  `lastMade`). Removing them needs the bake to learn which sizes are wanted: later work, guidance 33 item 3.
- A second operator on an older bundle would still send 3840: harmless (hub accepts, key already ready).

## 5. Addendum (checked after the first draft)

- **e2e/bake.spec.ts WILL go red with S1-S3 and must change in the same commit** (the ticket's biggest miss risk):
  - :27 header and :137 title ("1920, 3840, 640") -> "1920 then 640".
  - :38 `const SIZES = [640, 1920, 3840]` -> `[640, 1920]` wherever it is the listing the operator's own bake
    should produce (keep 3840 only where the spec seeds it itself).
  - :161-166 the expected uploads: drop the `{ size: 3840, key }` row; :230 and :281
    `toEqual([1920, 3840, 640])` -> `toEqual([1920, 640])`; :424 drop `{ size: 3840, key: key8 }`.
  - Any wait of the form "listing shows all three sizes" becomes "listing shows 1920" (ready) then 640.
    The e2e should also get faster: the largest upload is gone.
- e2e/prerender-seed.ts:24, :173 (`seedBothSizes`) untouched: it PUTs to the hub directly.
- state/bake.ts:5-6, :13-14: on the branch `useBake(`, `pictureOf(` and `progressOf(` (the bake one) have NO caller
  in apps/operator/src outside the file itself (the `progressOf` hits in views/library/ImportTab.tsx are another,
  local function). So the header's "the editor's status line and the Go-live check read it" describes nothing
  that exists: rewrite as "written by the bake service; read by tests and `window.__ordo.bake` in this release;
  the editor's line and the Go-live check are the picture card's, not shipped". Re-run the grep on the integrated
  head before writing, since the lazy picture card (guidance 35) may have landed by then.
- services/bake.ts:826-833 `stillWanted` uses `item.missingSizes` against the fresh listing: with S2 it is true only
  while 1920 or 640 is absent. Correct without change; T6 covers it (a second computer uploads 1920 and 640 while
  this one waits its turn -> the job is not started). Add that as a line in T5 if there is room:
  `know(a, [])`, begin, before the job starts replace the listing with `[1920, 640]` -> no job.
- T3's first mutation note stands: reverting only :1164 is caught by nothing while S2 is in place (the :1165 filter
  hides it). That is acceptable (behaviour is identical); the pins that matter are T1's invariant line and B15's
  two-PUT count under `BAKE_SEND_SIZES = [1920, 3840, 640]`.
