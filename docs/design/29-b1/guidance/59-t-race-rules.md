# Ticket 59: picture race rules in link-core.ts (C1; builds on guidance 1 and 40)

Read at origin/claude/gallant-cray-w126y8, apps/output/src/link-core.ts (2856 lines). Nothing was run. Line numbers
are that head's. The file has NO picture path yet: `sync()` :1054, `ensureContent` :1328, `cancelSuperseded`
:1250-1268, `sendFlip` :1681-1688 (per-layer `flip`), content report handling :2312-2406. Contract types exist
(packages/renderer/src/picture-contract.ts: PictureJob :78, FallbackFields :92, FlipCue :172, ExpectFlip :185,
FlipAck :196, PictureHeld :205; ranks :54-57; apps/output/src/picture-contract.ts PICTURE_FIRST_DRAW_MS :18).
Fakes: apps/output/src/picture-fakes.test-util.ts (ManualClock :31, FakeRenderSide :159, AssetSide :274).

## 1. Shape: a pure race machine, wired from link-core.ts

New file `apps/output/src/picture-race.ts` (no DOM, no ports; link-core.ts stays the only caller). Reason: every
rule below is then testable with ManualClock alone, and arm H ("plain cue never touches the picture path") is a
one-line guard in link-core.ts.

```ts
export type RaceLayer = { layer: number; pictureKey?: string; fallbackKey: string; standInKey?: string };
export type RaceDeps = {
  now(): number; // monoNow
  after(ms: number, fn: () => void): () => void; // returns cancel
  held(layer: number, key: string): boolean; // SlotMirror + pictureHeld set (see 2a)
  postPicture(l: RaceLayer, rank: PictureRank): void;
  postFallback(l: RaceLayer, rank: PictureRank): void; // slide AssetJob with fallbackFor = pictureKey
  cancel(keys: string[]): void; // {t:'cancel',keys}
  flipCue(layers: FlipLayer[], cue: number, inPlace: boolean): number; // returns seq
  trace(kind: LinkTraceKind, cue: number, extra?: unknown): void;
};
export class PictureRace {
  go(cue: number, layers: RaceLayer[], receipt: number): void;
  onHeld(layer: number, key: string): void; // pictureHeld / content delivered
  onPictureReport(key: string, ok: boolean, cause?: 'unavailable' | 'invalid' | 'missing'): void;
  onFlipAck(seq: number, outcome: 'ok' | 'missing' | 'unsupported', missing?: string[]): void;
  onTick(): void; // render tick: late-timer check (guidance 1 item 17)
  superseded(cue: number): void; // newer GO or cue left live
  liveCue(): number | undefined;
}
```

Per-GO state: `{cue, receipt, due: receipt + PICTURE_FIRST_DRAW_MS, layers, shown: Map<layer, 'none'|'standIn'|
'fallback'|'picture'>, fallbackPosted: Set<layer>, flipSeq?, done}`.

## 2. Rules (scenario -> outcome), in the order `go()` applies them

a. **Probe counts the stack slot only, never the stand-in.** `ready(l) = held(l.layer, l.pictureKey) ||
   held(l.layer, l.fallbackKey)`. `held` must be asked with the exact key; a held `standInKey` is NOT ready
(guidance 1 item 5). In link-core.ts keep stand-in keys out of whatever set `has()` reads (:2318 uses
`this.has(k)`): store them in a separate `standInHeld: Map<number, string>` filled from `pictureHeld` when the
key carries the stand-in mark T0 defines (guidance 1 item 4).
b. **All pictured layers ready at the GO** -> one `flipCue` (all layers, real keys), zero `postFallback`, zero
`postPicture`, no timer armed until the ack; `missing` ack -> rule e for the named keys, `due` NOT re-anchored.
c. **Not ready at the GO (Q119)** -> in the same turn as the GO receipt: `postFallback(l, RANK_LIVE_FALLBACK)`
first, then `postPicture(l, RANK_LIVE_PICTURE)` unless in flight (then re-rank per guidance 1 item 22), then
`expectFlip`, then arm the give-up at `due`. Nothing flipped yet.
d. **Picture first** (onHeld(pictureKey) while shown is 'none'/'standIn') -> `cancel([fallbackKey])` if posted and
not held, one `flipCue` (not in place when shown is 'none'; in place when a stand-in is up), shown='picture',
race done. A fallback bitmap that still lands afterwards is not flipped (ignored; render drops/evicts it).
e. **Picture missing / errored** (`onPictureReport(ok=false)` any cause, or probe finds no file hash for the
slide's picture) -> fallback posted AT ONCE at R0 if not already; never wait for `due`. Both fail -> stand-in
at `due` (or at once if `due` passed), no retry loop (one fallback post per GO per layer).
f. **Fallback first** (onHeld(fallbackKey), shown 'none'/'standIn') -> one `flipCue`, shown='fallback'; the
picture job is NOT cancelled. **Then the picture** -> replace only while `liveCue() === cue` and the layer's
current key is still this fallbackKey: `flipCue(..., inPlace=true)` (fade in place, REFRESH_FADE_MS, no
transition, no second 'go' in the ring; guidance 40 item 3 expects one transition flip + one refresh per cue).
Cue no longer live (superseded, Prev, clear) -> picture dropped: no flip, `cancel` if still in flight.
g. **Mixed cue at `due`** (some layers held, some not) -> exactly ONE `flipCue`: held layers with their real key,
the slide layer with `standInKey` if held (and non-empty per guidance 40 item 2), other not-held layers omitted
(stay). Something that became held by the time the give-up is CHECKED wins over the stand-in (guidance 40
item 4). Trace `giveup` with what each layer got.
h. **Give-up only on first draw** (guidance 1 item 14): if `shown` for the cue is already fallback/picture, the
timer does nothing. `onTick()` runs the same check when `now() >= due` (late timer).
i. **Superseded** -> cancel both jobs of the older cue at once, clear its timer, drop its late arrivals.
j. **Plain cue (no pictureKey on any layer), capability off, `?picture=off`** -> `PictureRace.go` is NOT called;
link-core.ts takes today's path untouched (`ensureContent` + `sendFlip` :1681). Guard at the call site:
`if (!this.picturesOn || !layers.some((l) => l.pictureKey)) return basePath();`.

## 3. link-core.ts changes

1. :200 class fields: `private race = new PictureRace({...})`, `private standInHeld`, `private goReceipt` stamped
   in the GO message handler before `requestSync`'s microtask (:1006-1010; guidance 1 item 12; a duplicate GO for
   the same cue index + state seq does not restamp).
2. :1122 (`ensureContent(name, lp, live, state, 'live')`): before the loop, build `RaceLayer[]` from the live
   plan; if rule j says pictured, call `race.go(cue, layers, goReceipt)` and SKIP `ensureContent`/`sendFlip` for
   those layers (the race owns their flip); non-pictured layers of the same cue are passed as layers with
   `fallbackKey` only so they ride the one `flipCue` (rule g), not a separate `flip`.
3. :1250-1268 `cancelSuperseded`: add the live and armed cues' picture, fallback and stand-in keys to `need`
   (guidance 1 item 21).
4. Render-port message handler (where content delivery lands, near :2312): route `pictureHeld` -> `race.onHeld`,
   `flipAck` -> `race.onFlipAck`; asset handler: `picture` report -> `race.onPictureReport`.
5. :1681 `sendFlip` unchanged. Add `sendFlipCue(layers, cue, inPlace)` beside it: posts `FlipCue` with
   `at` = max(hub `at` of the GO, now) and `fadeMs` = inPlace ? REFRESH_FADE_MS : the cue's fade; records
   `this.flips[layer]` for each layer so the :1684 dedup still works. If the contract has no in-place mark, T0
   adds `inPlace?: boolean` to FlipCue (:172) so the ring records it as a refresh, not a second flip.

## 4. Tests: new `apps/output/src/picture-race.test.ts` (ManualClock + recording deps), red-first mutation each

| #   | name                                                 | setup                                                    | assert                                                                                         | mutation that must turn it red                  |
| --- | ---------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | probe: only stand-in held is not ready               | held = {standInKey} ; go at t0                           | postFallback once at t0 rank 0; no flipCue before +150                                         | `ready` also accepts standInKey                 |
| 2   | probe ready -> zero jobs                             | held = {pictureKey}                                      | 1 flipCue, 0 postFallback, 0 postPicture                                                       | always post fallback                            |
| 3   | not ready -> fallback at the GO                      | held = {}                                                | postFallback before postPicture, both at t0, same turn                                         | post fallback from a 1 ms timer / on first tick |
| 4   | picture first cancels fallback                       | onHeld(picture) at +40                                   | cancel([fallbackKey]) once; 1 flipCue inPlace=false; fallback landing at +90 -> no 2nd flipCue | drop the cancel; or flip on late fallback       |
| 5   | fallback first, picture replaces in place while live | onHeld(fb) +30, onHeld(pic) +400                         | 2 flipCue: 2nd inPlace=true, same cue, picture key                                             | inPlace=false; or ignore late picture           |
| 6   | fallback first, picture after supersede              | onHeld(fb) +30, superseded(cue) +200, onHeld(pic) +400   | exactly 1 flipCue for the cue; cancel includes pictureKey                                      | remove the liveCue check                        |
| 7   | missing picture -> fallback at once                  | go ready-by-probe; onFlipAck('missing',[pic]) at +5      | postFallback at +5 (not +150); due still t0+150                                                | wait for give-up; re-anchor due                 |
| 8   | picture report error -> fallback at once, no loop    | onPictureReport(false) twice                             | postFallback exactly once                                                                      | post per report                                 |
| 9   | mixed cue at +150 is one flipCue                     | 2 layers: bg held, slide only stand-in held; advance 150 | 1 flipCue with [bg real, slide standIn]; trace giveup                                          | two flipCue calls; or wait for all              |
| 10  | held when checked beats stand-in                     | onHeld(fb) queued in the same turn as the +150 timer     | flipCue names fallbackKey, never standInKey                                                    | check timer before draining                     |
| 11  | give-up by tick when timer is late                   | timer suppressed; onTick at +151                         | flipCue at +151                                                                                | onTick no-op                                    |
| 12  | re-draw of shown cue never gives up                  | shown='picture', new key for same cue, +150 passes       | 0 stand-in flips                                                                               | give-up ignores `shown`                         |
| 13  | both fail -> stand-in once                           | picture error, fallback error                            | 1 stand-in flipCue at due, no further posts                                                    | retry on error                                  |

In `apps/output/src/link-core.test.ts` (existing harness): **14 "plain cue never touches the picture path"**: run
the same plain deck GO stream with pictures on and off; `postAsset`/`postRender` message arrays deep-equal, no
`flipCue`/`expectFlip`/`picture` message, PictureRace.go spy count 0. Mutation (m13): remove the rule j guard.
**15 "cancelSuperseded keeps race keys"**: three syncs with picture + fallback in flight -> zero `cancel`.
Contract suite (picture-contract.suite.test-util.ts): add case 9 against FakeRenderSide so the real stack can run
it in C1-int (one frame presents both layers).

## 5. Order

T0 first (stand-in key mark, `inPlace` on FlipCue, `go` trace kind) -> picture-race.ts + tests 1-13 red then
green on fakes -> link-core.ts wiring (3.1-3.5) + tests 14-15 -> C1-int with the real LayerStack (cases 5, 9) ->
watchdog (guidance 1 B) on top; the watchdog's stand-in flip calls the same rule g path, not its own.
Open for the orchestrator: whether not-held non-slide layers at +150 stay (assumed here) and the in-place fade
length (assumed REFRESH_FADE_MS).
