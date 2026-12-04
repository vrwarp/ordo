# 43. messages.ts unions and every handler that must change with them

Read at origin/claude/gallant-cray-w126y8 (fetched 2026-12-04 00:50Z). Nothing run. Builds on guidance 21 (the frozen
shapes); this ticket is the MSG half of that freeze plus the handlers. MSG = packages/renderer/src/messages.ts,
RC = packages/renderer/src/picture-contract.ts, AW/RW/LC = apps/output/src/{asset.worker,render.worker,link-core}.ts.

## 0. The finding that shapes the ticket: NO switch is compile-time exhaustive today

Adding a union member breaks no build. Every new message would be dropped silently:

| switch                     | file:line       | today                                                                                                             | effect of a new member                                                                                                                                                           |
| -------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onJobMessage(m: ToAsset)` | AW:1573-1716    | `default: return;` (AW:1714)                                                                                      | `standIn`, `rerank`, `admit` swallowed, no report, no span: the link waits for a stand-in that never comes                                                                       |
| `scope.onmessage`          | AW:1737-1771    | `default: onJobMessage(m)`                                                                                        | fine (forwards), but main can send link-only messages; leave                                                                                                                     |
| `handle(m: ToRender)`      | RW:185-239      | no default, return type `void`                                                                                    | TS does not check a void switch: a new `ToRenderPicture` member falls out of the bottom                                                                                          |
| `attachAsset` content copy | RW:124-166      | copies fields BY NAME into the offer (`key, kind, bitmap, x, y, opaque, scale, cueIndex, refresh, refreshFadeMs`) | `what`, `standIn`, `job`, `gen` on `AssetToRender` are dropped before `cueFlips.offer`: the ring says 'other' for everything and a stand-in becomes a stack offer (breaks 21 D2) |
| `onRender(m: FromRender)`  | LC:2287-2350    | `default: return;` (LC:2347)                                                                                      | `flipAck`, `pictureHeld`, `pictureGone`, `ring` ignored. NOTE: LC has no picture case at all today (grep `pictureHeld                                                            | flipAck | 'beat' | 'span'` in LC: 0 hits) |
| `onAsset(m: FromAsset)`    | LC:2352-2495    | no default, void                                                                                                  | `picture`, `standIn`, `beat`, `span` fall out                                                                                                                                    |
| `onRender` in host.ts      | host.ts:768-838 | `default: return;`                                                                                                | must name the picture members as no-ops (main never acts on them)                                                                                                                |

So step 1 is to MAKE them exhaustive, in the same commit as the union change, so the compiler lists the work.

## 1. Changes, in order

### 1.1 RC: add the helper (one line, used by all five switches)

```ts
/** Compile-time exhaustiveness; at run time (a newer peer after a partial reload) it is a no-op, never a throw. */
export function unhandled(_m: never): void {}
```
Not `throw`: a worker restarted from a newer bundle may send a member the old peer does not know; throwing in
`onmessage` would kill the lane. Export from packages/renderer/src/index.ts beside the other RC exports.

### 1.2 MSG edits (exact)

- MSG:3-10 import: add `ContentWhat, StandInMeta` (and drop `PictureRank` if 265 no longer uses it).
- MSG:79 `AssetToRender`, after `cueIndex?: number;` (MSG:~96) add:
```ts
  /** B1: what this content is (RC `ContentWhat`); absent = 'other'. Echoed by the flip ring and `pictureHeld`. */
  what?: ContentWhat;
  /** B1: goes to the layer's stand-in slot only, never the stack (21 D2/D3). `key` must be a `standInKey`. */
  standIn?: true;
  /** B1: the link's send number and the asset generation of the job that made it (0/absent: main's path). */
  job?: number;
  gen?: number;
```

- MSG:148 and MSG:177 `AssetJob` slide arm: today it ends `} & FallbackFields)` (MSG:177) and RC:92-97
  `FallbackFields` is `{ fallbackFor?: string; gen?: number }`, all optional, ON THE JOB. Delete `& FallbackFields`
  at MSG:177 and the comment at MSG:148; the fields move to the message (next bullet) and RC `FallbackFields`
  becomes guidance 21's required shape. Readers to move with it: AW:1487
  (`job.kind === 'slide' && job.gen !== undefined ? { gen: job.gen }`) reads the message's `fallback.gen/job`
  handed into `run`; grep `fallbackFor` in apps/output/src/picture-decode.ts, pictures.ts and
  picture-fakes.test-util.ts (the fake's `case 'job'` at :368) and move each to `m.fallback`.
- MSG:265 replace
  `| { t: 'job'; job: AssetJob; role?: JobRole; rank?: PictureRank }` with
  `| { t: 'job'; job: AssetJob; role?: JobRole; fallback?: FallbackFields }`
  (rank lives inside `fallback`, always RANK_LIVE_FALLBACK; a top-level `rank` without ids is unrepresentable).
- MSG after 280 (`units`) add:
  `| { t: 'standIn'; job: Extract<AssetJob, { kind: 'slide' }>; meta: StandInMeta }`
- MSG:308-310 `FromAsset` 'done': keep `gen?: number`, add `job?: number` (the echo of `fallback.job`).
- `ToAssetPicture` / `FromAssetPicture` / `ToRenderPicture` / `FromRenderPicture` grow in RC per guidance 21
  (`rerank`, `admit`; `StandInReport`; `PictureGone`). MSG picks them up through the existing spreads
  (MSG:76, 295, 437 and the FromRender tail), no MSG edit.

### 1.3 AW

- AW:1584 `case 'job'`: AW:1615-1618 becomes
```ts
      if (m.fallback && job.kind === 'slide') { pictures.fallback(job, m.role ?? 'live', m.fallback); return; }
```
(`pictures.fallback` takes the whole `FallbackFields`; its content post sets `what: 'fallback', job, gen`.)
- AW:1705-1713 add, before `default`:
```ts
    case 'standIn': pictures.standIn(m.job, m.meta); return;
    case 'rerank':  pictures.rerank(m.items); return;
    case 'admit':   pictures.admit(m.goAt, m.windowMs, m.go); return;
    case 'watch':   pictures.watch(m.gen, m.beatMs, m.sliceMs); return;   // sliceMs is new in 21
    case 'init': case 'ports': case 'resize': case 'svgRaster': return;     // main-only, named so default is never
    default: unhandled(m); return;
```

- Content posts AW:296 and AW:1437: add `what` only where the job is a fallback (`'fallback'`); the base path
  leaves it absent. The picture post in picture-decode.ts sets `what: 'picture'`, the stand-in post
  `what: 'stand-in', standIn: true`.

### 1.4 RW

- RW:137-163 (the SRC_BITMAP branch at 152-163 of `attachAsset`, and the SRC_SCENE branch above it): pass `what: a.what,
  job: a.job, gen: a.gen` into the offer; and BEFORE building the offer:
```ts
    if (a.standIn) { (engine && cueFlips) ? cueFlips.offerStandIn(a.layer, c) : (a.bitmap.close(), 0); return; }
```
An early stand-in (before the engine) is closed, not queued in `earlyOffers`: its `expectFlip` cannot have
been processed, so the slot would refuse it anyway (21 D4). Also refuse `isStandInKey(a.key) && !a.standIn`
(close the bitmap, post `pictureGone why:'refused'`).
- RW:185-239 `handle`: after `case 'ports': return;` add `default: unhandled(m); return;`. New
  `ToRenderPicture` members from 21 (none beyond flipCue/expectFlip/ring unless the freeze adds one) then fail
  the build here.
- RW:114-117 drain order after init is `earlyOffers` THEN `early`: an early stand-in would be offered before its
  early `expectFlip` is handled, which is the second reason to close it instead of queueing it. Early stack
  offers keep today's order.

### 1.5 LC

- LC:2347 `default: return;` in `onRender` becomes explicit cases:
```ts
      case 'flipAck':     this.pictures?.onFlipAck(m); return;
      case 'pictureHeld': this.pictures?.onHeld(m); return;
      case 'pictureGone': this.pictures?.onGone(m); return;
      case 'ring':        this.pictures?.onRing(m.ring); return;
      case 'snapshot': case 'needCanvas': case 'canvasUnused': return;   // main-only members
      default: unhandled(m); return;
```
CAUTION `snapshot` carries an ImageBitmap: if it can ever arrive on the link port, close it (host.ts:341 does).
- LC:2352 `onAsset`: after `case 'fonts'` (LC:2489) add
```ts
      case 'picture': this.pictures?.onReport(m); return;
      case 'standIn': this.pictures?.onStandIn(m); return;
      case 'beat':    this.pictures?.onBeat(m); return;
      case 'span':    this.pictures?.onSpan(m); return;
      default: unhandled(m); return;
```
and in `case 'done'` (LC:2354) pass `m.gen, m.job` to `this.pictures?.onFallbackDone(m.key, m.gen, m.job)`
BEFORE `this.delivered.set` so a done from a dead generation (gen !== gens.asset) is dropped, not counted.
- LC:1561 `postAsset(role ? { t: 'job', job, role } : { t: 'job', job })`: the only `job` send. The fallback send
  is a second call site in the picture path: `{ t: 'job', job, role: 'live', fallback }`. Do not add `fallback`
  to 1561 (main's path stays byte-identical: flag off = today's messages; assert in the test below).
- LC:1268 `cancel`: when a fallback key is cancelled, its `si:` key is NOT in the list unless the link means it
  (21 D2). Add the stand-in key explicitly where the cue is abandoned.

### 1.6 host.ts and fakes

- host.ts:768-838 `onRender`: ends `default: return;` (verified). Name `telemetry, frames, held, flipAck,
  pictureHeld, pictureGone, ring` as no-op cases and end with `default: unhandled(m)`.
- apps/output/src/picture-fakes.test-util.ts: the fake render switch (:191-213: expectFlip, flipCue, ring) and the
  fake asset switch (:358-394: picture, job, cancel, watch, stall) are on the same unions; add `standIn`,
  `rerank`, `admit` to the fake asset in the freeze commit and give both the same `default: unhandled(m)` so a fake cannot lag the contract.

## 2. Tests (red first)

1. `apps/output/src/bounds.test.ts` (or a new `messages.types.test.ts`), "every ToAsset/ToRender/FromAsset/
   FromRender tag has a handler": a `Record<ToAsset['t'], true>` literal per union
   (`const TO_ASSET: Record<ToAsset['t'], true> = { init: true, ... }`) and a source scan asserting AW contains
   `case '<tag>'` for each key (same for RW/LC). Red-first mutation: delete `case 'rerank'` in AW -> scan fails;
   add a member to the union -> the Record literal fails typecheck.
2. `render-side.contract.test.ts`, "a stand-in content is never a stack offer": post AssetToRender
   `{key: standInKey('k'), standIn: true, what: 'stand-in'}` with `expectFlip` for that cue first; assert
   `heldKeys()` live/armed/queued do not contain the key and `pictureHeld.slot === 'standIn'`.
   Mutation: remove the `if (a.standIn)` branch in RW -> key appears in `queued`.
3. Same file, "what/job/gen reach the ring": offer `what:'fallback', job: 7, gen: 2`, flipCue, `ring` ->
   record `what === 'fallback'`. Mutation: drop `what: a.what` from the RW copy -> 'other'.
4. Same file, "an si: key without standIn is refused": bitmap closed (spy `close`), `pictureGone why 'refused'`.
5. `asset.worker.test.ts`, "a job with fallback goes to the picture queue with its ids": send
   `{t:'job', job, role:'live', fallback:{fallbackFor, rank:0, gen:3, job:9, go:1}}`; assert the end span has
   `kind:'fallback', job:9, gen:3` and `done` echoes `gen:3, job:9`. Mutation: revert AW:1615 to `m.rank` -> the
   job runs on main's lane, span `job:0`.
6. `asset.worker.test.ts`, "standIn / rerank / admit are not swallowed": each produces its observable
   (StandInReport; reordered start spans; no armed start span inside the window). Mutation: remove the case.
7. `link-core.test.ts`, "flag off sends exactly today's messages": record every `postAsset`/`postRender` for a
   GO with pictures off; assert no object has `fallback`, `standIn`, `what`, and tags are a subset of main's.
   Mutation: add `fallback` at LC:1561.
8. `link-core.test.ts`, "a done from an old generation is not delivered": onAsset `{t:'done', key, gen: old}`
   after new ports -> `delivered` lacks key. Mutation: drop the gen check.

## 3. Order and dependencies

1. (orchestrator, one commit, with guidance 21's freeze) RC shapes + `unhandled` + MSG 1.2 + ALL `default:
   unhandled(m)` lines + stub cases that call no-op methods (`pictures.standIn` etc. as empty functions) + test 1.
   Typecheck green is the gate; this is what lets C1 and AB2 restart without touching unions.
2. (render-side worker) 1.4 + tests 2-4. Depends on `offerStandIn` in the cue-flip module (21 D3).
3. (asset-side worker, C1) 1.3 bodies + tests 5-6.
4. (link, after 2 and 3) 1.5 + tests 7-8.
   Rule for workers: a case body may change; a `case` label, a union member or a field name may not (message the
   orchestrator). `unhandled` in every switch makes a violation a build failure, not a silent drop.

## 4. Verified against the branch / not verified

Verified by reading: MSG:43-76, 79-116, 147-177, 250-295, 304-437; RC:92-123, 139, 161, 166-229; AW:1573-1771;
RW:124-256; LC:2287-2350, 2352-2495 (no picture case in either), LC:1268, 1561; host.ts:768-838; fakes switch tags.
Checked: apps/output/src/pictures.ts is the image cache (decode targets, preload), not a link-side picture client,
and LC/link.worker.ts reference no picture client. So `this.pictures?.onX` in 1.5 names a module that does not
exist yet on the branch (the link half of the release). In the freeze commit declare it as an interface in OC
(apps/output/src/picture-contract.ts): `PictureClient { onFlipAck, onHeld, onGone, onRing, onReport, onStandIn,
onBeat, onSpan, onFallbackDone }`, with LC holding `private pictures?: PictureClient` (undefined = flag off =
main's behaviour). It must be fed ONLY through onAsset/onRender (LC:656-657 own the two ports' `onmessage`); a
second listener on either port is the silent-drop bug in another form.
Not verified (time): the bodies of picture-decode.ts (`pictures.fallback/watch` signatures in AW).
