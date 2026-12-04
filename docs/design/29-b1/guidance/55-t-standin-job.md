# 55 - Ticket: the asset worker's stand-in job

Branch read: origin/claude/gallant-cray-w126y8. Builds on guidance 21 (contract freeze: `standIn` message,
`StandInMeta`, `StandInReport`, `standInKey`, `RANK_LIVE_STANDIN = -1`, span kind `'standin'`) and guidance 40
(`empty` rule). Nothing of this exists on the branch yet: `asset.worker.ts` has no `standIn` case, and
`picture-decode.ts:89` knows only `Kind = 'picture' | 'fallback'`.

Verified: `packages/domain/src/index.ts:3` is `export * from './size.ts'`, so `minimalSlide` and a new
`standInSlide` reach the worker as `@ordo/domain` exports. Verified: `surface()` (asset.worker.ts:462-473) resizes
and clears the ONE shared `canvas`, and `take()` (1151) transfers it; lanes slice jobs across chains (lanes.ts:25:
a more urgent job waits at most the slice running then). So a stand-in that interleaves with a fallback's slices
MUST draw on its own `OffscreenCanvas` (a module-level `standInCanvas`, 1920x1080 at most, about 8 MB, made on first
use), or it wipes the fallback's half-drawn frame. Not verified (time): whether `AssetToRender`
content already has a scale field (guidance 21 D-items / 33 / 34 decide the render side). Check both first.

## 1. What the job is (scenario -> outcome)

| Scenario                                                                                        | Outcome                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `standIn` for a slide with text, output 1920x1080                                               | one bitmap, `minimalSlide(slide)` drawn at scale 1, content posted under `standInKey(job.key)` with `standIn: {cue}`; report `delivered`                   |
| output 3840x2160                                                                                | bitmap is 1920x1080 (scale 0.5 of the output), content carries `scale: 2`; never a 3840 surface                                                            |
| slide with no visible text (photo only, blank text, text objects all `hidden`/empty after trim) | NO bitmap drawn or posted; report `outcome: 'delivered'` is wrong here: report `empty: true` (see 2.1) so the link never flips to it (guidance 40 item 1a) |
| a live fallback of the same layer is queued or running in `layer N`                             | the stand-in starts anyway and finishes first (own chain, rank below live)                                                                                 |
| a font load sent before the stand-in is still pending                                           | the stand-in waits for it (`gate: fonts$`), as every text draw; a font sent after does not hold it                                                         |
| the slide is edited (new `standIn` for the same layer+cue, or same key with a higher `gen`)     | the older one is cancelled if waiting, its result dropped if running; only the newer reports                                                               |
| cancelled (`cancel` by the `si:` key)                                                           | no content, no report (guidance 21: "a cancelled stand-in never reports"); end span has `cancelled: true`                                                  |
| `?picture=off` / no `watch`                                                                     | the link never sends `standIn`; the worker needs no switch                                                                                                 |

## 2. Changes

### 2.1 packages/protocol (with guidance 21's contract PR, before this ticket)

- `StandInReport.outcome` gains `'empty'`: `'delivered' | 'empty' | 'error' | 'unsupported'`. Prefer an outcome
  over a separate `empty: true` flag: one field, exhaustive switch in the link. Guidance 40 wrote `empty: true`;
  say in the contract that `'empty'` is that flag.
- `AssetToRender` content: `standIn?: { cue: number }` (guidance 21 line 226) and, if absent, `scale?: number`
  (the bitmap's pixel -> output pixel factor, 1 omitted).

### 2.2 packages/domain/src/size.ts

- Line 551: `plainText` is module-private. Do not export it; the worker needs only `minimalSlide` (line 401).
- Add after `minimalSlide` (about line 420), pure and tested in domain, so the worker and the link agree:

```ts
/** The slide a stand-in draws (B1): `minimalSlide`, and whether it shows any text at all. */
export function standInSlide(slide: Slide): { slide: Slide; empty: boolean } {
  const s = minimalSlide(slide);
  const empty = !objectsOf(s).some(
    (o) =>
      !o.hidden && ((o.type === 'text' && o.text.trim() !== '') || (o.type === 'shape' && tableHasText(o))),
  );
  return { slide: s, empty };
}
```

`tableHasText`: any cell with non-blank text. Field names (`hidden`, `text`) to be matched to the schema; a
lyric-only look that hides the slide's text is the look's matter: pass the look and treat "look draws no text
object" as empty too if `slideContent` (design/27 section 5) is what `run` uses (asset.worker.ts:1238 onwards).
A slide whose only content is `backgroundMediaId` or the plain page rect is `empty` (the black/white flash of
guidance 40).

### 2.3 apps/output/src/picture-decode.ts

- Line 89: `type Kind = 'picture' | 'fallback' | 'standin'`; entry gains `standIn?: { job: FallbackJob; meta: StandInMeta }`.
- `PictureHost` (line 65): add `standIn(job, meta, run: Run, settled: () => void): void`.
- New method beside `fallback` (line 139): `standIn(job, meta)`; rank `meta.role === 'live' ? RANK_LIVE_STANDIN : R2`.
  Before enqueue: drop any waiting `standin` entry of the same `layer` + `meta.cue` (and mark a running one
  superseded so its `settled` posts no report): this is "edit replaces it".
- Slots (line 123): `standin: 1`, its OWN slot, so it never shares the fallback slot.
- Start rule (line 260): a live stand-in (rank -1) is exempt from every hold: it starts whenever its slot is free,
  whatever waits. An armed stand-in obeys `admit` like any armed job (guidance 21 line 86-88).
- Span (line 225): `kind: 'standin'`, `lane: 'standin'`, `pool: 'none'`.

### 2.4 apps/output/src/asset.worker.ts

- Host, after `fallback:` (lines 305-316), add:

```ts
standIn: (job, meta, r, settled) => {
  lanes.push({
    key: meta.key,                 // standInKey(job.key): `cancel` by key reaches it and never the fallback
    chain: `standin ${job.layer}`, // NOT `layer N`: the fallback's chain would put it behind the fallback
    rank: meta.role === 'live' ? RANK.props : RANK.armed, // live: ahead of RANK.live
    gate: fonts$,                  // the font gate, captured at arrival
    started: () => r.started(),
    settled: () => settled(),
    run: (steps) => runStandIn(job, meta, steps),
  });
},
```

`RANK.props` (lanes.ts:52, value 0) is reused so no new lane rank is needed; if props jobs must stay first, add
`standin: 0.5` is not possible with integer-keyed order: instead renumber or add `RANK.standin` between props
and live. Decide with lanes.ts in hand; the requirement is only "strictly ahead of RANK.live".
- New `runStandIn` next to `run` (before line 1238). It does NOT call `run`: no units, no frames, no late job,
  no preload of pictures (minimal slide keeps picture objects: skip them, draw text/tables/page rect only, so it
  never reads OPFS or the network):

```ts
async function runStandIn(job: SlideJob, meta: StandInMeta, steps: Steps): Promise<void> {
  const drawStartAt = monoNow();
  const { slide, empty } = standInSlide(job.slide);
  if (empty) return void post({ t: 'standIn', layer: job.layer, key: meta.key, cue: meta.cue, gen: meta.gen,
                                job: meta.job, outcome: 'empty' });
  const w = Math.min(width, PICTURE_MAX_WIDTH);            // 1920 cap
  const f = w / width;                                       // 1, or 0.5 at 3840
  const h = Math.round(height * f);
  const scale = w / LOGICAL_WIDTH;
  const c = standInSurface(w, h);                            // its OWN canvas, never surface() (line 462, shared)
  drawSlideText(c, slide, job.look, scale);                  // the same text path `run` uses, one slice
  await steps.turn?.();                                      // cancel point before posting
  const bitmap = takeFrom(c);
  port.postMessage({ t: 'content', layer: job.layer, key: meta.key, kind: SRC_BITMAP, bitmap,
                     cueIndex: meta.cue, standIn: { cue: meta.cue }, ...(f !== 1 ? { scale: 1 / f } : {}) }, [bitmap]);
  post({ t: 'standIn', ..., outcome: 'delivered', drawStartAt, drawEndAt: monoNow() });
}
```

Care (verified, see top): own canvas, and `takeFrom` = `standInCanvas.transferToImageBitmap()` without
touching `fresh` (line 1153 belongs to the shared canvas). "Never waits behind a fallback" means: own chain,
rank ahead of RANK.live, so it starts at the fallback's next slice end (at most one slice, `sliceMs` of
`watch`), never after the whole slide. Also `measuring()` (432) notes text calls for glyph coverage: the
stand-in must not feed `coverage`, or the fallback's `fontFallbacks` report gets its characters twice.
Errors: `UnavailableError` (no port) -> `outcome: 'error'`; `Cancelled` -> nothing.
- `onJobMessage` (line 1573), new case beside `'picture'` (line 1705):

```ts
case 'standIn':
  pictures.standIn(m.job, m.meta);
  return;
```

It must NOT run the `role === 'live'` block of lines 1586-1611 (dropping late jobs, stopping the warm-up,
rushing armed jobs): the fallback's `job` message does that.
- `case 'cancel'` (line 1692): confirm an `si:` key reaches both `pictures` and `lanes`.
- Header comment lines 94-97: add one sentence on the stand-in.

## 3. Tests (each red first)

apps/domain: `packages/domain/src/size.test.ts`
1. "standInSlide: a slide with text is not empty and has no runs" - mutation: return `empty: true` always.
2. "standInSlide: photo-only, blank text, hidden text and an empty table are empty" (4 rows, `it.each`) -
   mutation: drop the `.trim()`; drop the `hidden` test.

`apps/output/src/picture-decode.test.ts`
3. "a live stand-in starts while a live fallback and a picture wait or run" - enqueue fallback (R0, never
settled), picture, then standIn; assert `host.standIn` called. Mutation: give it the fallback slot.
4. "a second stand-in for the same layer and cue replaces the first: one report, of the newer gen" - mutation:
remove the supersede.
5. "an armed stand-in is held inside the admit window; a live one is not" - mutation: remove the exemption.
6. "a cancelled stand-in posts an end span with cancelled and no report".

`apps/output/src/asset.worker.test.ts`, new `describe('asset worker: the stand-in job (B1)')`, using the file's
`slideJob` (line 349), `text` (314) and fake context (110):
7. "draws the minimal slide under the si: key with standIn set" - assert content key `standInKey(job.key)`,
`standIn: {cue}`, and the recorded ops hold the text and no run style. Mutation: draw `job.slide`.
8. "at 3840x2160 the bitmap is 1920x1080 and the content says scale 2" - mutation: remove the `Math.min`.
9. "a slide with no visible text sends no content and reports empty" - mutation: skip the `empty` return.
10. "does not wait behind the layer's live fallback" - send a live `job` whose draw is held open (the file's
lane tests at 590-627 show how), then `standIn`; the stand-in's content arrives first. Mutation: chain
`layer N`.
11. "waits for a font load sent before it, not for one sent after" - mutation: drop `gate`.
12. "an edit replaces it: a second standIn while the first is held yields one content, of the edited text".
13. "makes no unit, frame or late job and reads no file" - assert no fetch/OPFS read, no `lateJobs` report.

## 4. Order

1. Contract (guidance 21) with `'empty'` and `scale` -> 2. domain `standInSlide` + tests 1-2 -> 3. queue
   (2.3) + tests 3-6 -> 4. worker (2.4) + tests 7-13 -> 5. render slot and link flip rule (other tickets; the link
   must treat `'empty'` as "hold the previous frame", guidance 40).
   Steps 2 and 3 are independent of each other; 4 needs both.

2. (asset.worker.test.ts) "a stand-in drawn between two slices of a fallback leaves the fallback's frame whole"
   - hold the fallback after its first slice, run the stand-in, release; the fallback's bitmap holds every op
     of the slide. Mutation: draw the stand-in with `surface()`. This is the test that pins the own-canvas rule.
