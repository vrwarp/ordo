# 41. Ticket: packages/renderer/src/picture-contract.ts edits for the contract freeze

Read at origin/claude/gallant-cray-w126y8 (RC = packages/renderer/src/picture-contract.ts, 229 lines). Nothing run.
Shapes are those of guidance 21 section 1 (decisions D1-D8) and 7; this ticket does not re-argue them, it gives the
hunk-by-hunk edit of RC, the call sites each hunk breaks, and the tests. Line numbers are RC's at the branch tip.
Owner of the edit: the orchestrator, in the ONE freeze commit (21 "Who and how"). Workers do not touch RC afterwards.

## 1. Hunks, top to bottom

H1. Header, RC:10-15. Replace the "dormant" paragraph (10-11): it is no longer true on the branch. New text states
the id rule (21 D1: `gen` only from `gens.asset`; `go`, `job`, flip `seq` restart at 1 per link), the stand-in key
rule (D2), the slot rule (D3), the order rule (D4), the probe rule (D5: only `slot === 'stack'` makes a layer ready).
After RC:21 add:
```ts
/** Doc aliases only (no brand): which clock a number is on. FlipCue.at is the ONLY HubMs in this contract. */
export type MonoMs = number;
export type HubMs = number;
```
and change `monoNow(): number` (RC:19) to `monoNow(): MonoMs`.

H2. After RC:44 (constants), new block:
```ts
export const STANDIN_KEY_PREFIX = 'si:';
export function standInKey(fallbackKey: string): string {
  return STANDIN_KEY_PREFIX + fallbackKey;
}
export function isStandInKey(key: string): boolean {
  return key.startsWith(STANDIN_KEY_PREFIX);
}
export type ContentWhat = 'picture' | 'fallback' | 'stand-in' | 'other';
/** Worst first: a cue's flip record carries the worst `what` among its layers. */
export const WHAT_ORDER: readonly ContentWhat[] = ['stand-in', 'fallback', 'picture', 'other'];
export function worstWhat(ws: readonly ContentWhat[]): ContentWhat {
  for (const w of WHAT_ORDER) if (ws.includes(w)) return w;
  return 'other';
}
```
`worstWhat` is my addition to 21: the rule then has one implementation (ring writer, the fake at
apps/output/src/picture-fakes.test-util.ts:116-121, and the link's trace `flip.what`) instead of three.

H3. RC:58-67 (ranks). Keep `PictureRank` as is. Add after RC:62:
```ts
/** Ordering only, not a fifth queue: a waiting LIVE stand-in runs before the next slice of any other job. */
export const RANK_LIVE_STANDIN = -1;
export type JobRank = PictureRank | typeof RANK_LIVE_STANDIN;
```
Change `isLiveRank(rank: PictureRank)` (RC:65) to `isLiveRank(rank: JobRank)`; body unchanged (`-1 <= 1` is true,
which is the wanted answer). Callers compile unchanged: picture-decode.ts:260, asset.worker.ts:248,
picture-fakes.test-util.ts:420. picture-contract.test.ts:45 gains `-1 -> true`.

H4. RC:69-97 (PictureJob, FallbackFields). Add `export type JobIds = { gen: number; job: number; go: number };`
(`go` 0 = an arm). `PictureJob` = current fields minus `gen` (RC:88) `& JobIds`. Rewrite the `gen` doc bullet
RC:73-74: delete "or the link's count of its own respawns on top of it" (D1 forbids a private counter).
`FallbackFields` (RC:92-97) becomes `{ fallbackFor: string; rank: typeof RANK_LIVE_FALLBACK } & JobIds`, all
required. Add `StandInMeta` and `RerankItem` exactly as 21 section 1.
BREAKS (must be fixed in the same commit):
- packages/renderer/src/messages.ts:265 `{ t:'job'; job; role?; rank? }` -> add `fallback?: FallbackFields`; and
  messages.ts:~310 (the slide AssetJob's loose `fallbackFor?`/`gen?` intersected from FallbackFields): remove.
  Then asset.worker.test.ts:2414 (`slideJob({ fallbackFor:'pa', gen:3 })`), picture-fakes.test-util.ts:547,
  picture-decode.ts:138 (ranked slide job reads `job.fallbackFor`) and picture-contract.test.ts:39 (the
  `['fallbackFor']` type assertion: replace with `Extract<ToAsset,{t:'job'}>['fallback']` equals
  `FallbackFields | undefined`) all move to `msg.fallback`.
- every `PictureJob` literal gains `job`, `go`: picture-fakes.test-util.ts (its job builder), picture-decode.test.ts,
  asset.worker.test.ts, the suite (picture-contract.suite.test-util.ts:200-340), and the link's sender.

H5. RC:99-112 (ToAssetPicture). `watch` gains `sliceMs: number`; add `rerank` and `admit` variants (21 section 1
text verbatim, including the doc comments: they are the spec the worker codes to). Doc bullets at RC:102-107 gain
one line each for rerank (waiting job moves; in-flight job only relabelled; unknown key/job ignored, no answer) and
admit (no 'armed' job STARTS or is DELIVERED in [goAt-windowMs, goAt+windowMs]; newer replaces; null clears; live
and reranked-to-live never held). BREAKS: every `{ t:'watch', gen, beatMs }` literal (suite :209-:330 nine sites,
picture-decode.test.ts:180-269 five, asset.worker.test.ts:2285, picture-contract.test.ts:34,
picture-fakes.test-util.ts:263 which re-declares the shape: replace that local union by
`Extract<ToAssetPicture,{t:'watch'}>`), plus the link's sender. Use `sliceMs: SLICE_CAP_MS` (OC) everywhere.

H6. RC:114-161 (asset -> link). `PictureReport` gains `job: number`; `at` fields typed MonoMs. Add
`StandInReport`. `AssetBeat` (RC:139) gains `why: 'timer'|'work'; work; liveWork; liveOpen`. `JobSpan` gains
`job: number` (0 = unranked main path), `role: 'live'|'armed'|'none'`, and `'standin'` in `kind` (RC:152).
RC:161 `FromAssetPicture = PictureReport | StandInReport | AssetBeat | JobSpan`. BREAKS: span/beat/report emitters
in picture-decode.ts and asset.worker.ts, the fake asset (picture-fakes.test-util.ts:255-560), link-trace.ts
consumers of JobSpan['kind'] (exhaustive switches must add 'standin').

H7. RC:163-187 (link -> render). `FlipLayer` gains `standIn?: true`; `FlipCue` gains `go: number`, `at: HubMs`;
`ExpectFlip` gains `go: number` and the doc sentence "Also opens each layer's stand-in slot for `cue`".
BREAKS: cue-flip.test.ts:39,58,123,139; suite :40-:159 (eight literals); the link's sender.

H8. RC:189-229 (render -> link). RC:205 `PictureHeld` becomes
```ts
export type PictureHeld = {
  t: 'pictureHeld';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number;
  slot: 'stack' | 'standIn';
  cue: number /* -1 unknown */;
  job: number /* 0 unknown */;
  what: ContentWhat;
};
export type PictureGone = {
  t: 'pictureGone';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number /* same counter as pictureHeld */;
  slot: 'stack' | 'standIn';
  why: 'evicted' | 'refused' | 'released';
};
```
`RingRecord` (RC:213-221) gains `flipSeq: number; go: number; what: ContentWhat` (0, 0, 'other' on a stall run);
its doc (RC:207-212) gains: "'go' here = flipCue RECEIVED, not the operator's GO: the hold is measured from the
link trace 'go' record, never from this." RC:229 union gains `PictureGone`.
BREAKS: cue-flip.ts:59 (the post: add `slot:'stack', cue, job, what` from the offered content's new
`AssetToRender.what/standIn/job` fields, messages.ts, absent -> 'other'/-1/0); cue-flip.test.ts:169-170;
picture-fakes.test-util.ts:116,121,135 (ring writes) and :187 (held); suite :147-152. FlipAck unchanged
(RC:196-202); add to its doc: "'missing' may name a stand-in key (slot empty): nothing flips, no retry".

## 2. Tests (all in the freeze commit; red-first = write the test, see tsc/vitest fail on the old RC)

T1 apps/output/src/picture-contract.test.ts, "stand-in keys": `standInKey('fb|1') === 'si:fb|1'`,
`isStandInKey('si:x')` true, `isStandInKey('x')` false, `isStandInKey(standInKey(standInKey('x')))` true.
Mutation: prefix changed to '' -> second assertion red.
T2 same file, "worstWhat": `worstWhat(['picture','stand-in'])==='stand-in'`, `(['picture','fallback'])==='fallback'`,
`(['other','picture'])==='picture'`, `([])==='other'`; and `WHAT_ORDER` has 4 distinct members. Mutation: swap
the first two entries of WHAT_ORDER -> first assertion red.
T3 same file :45: `[-1,0,1,2,3].map(isLiveRank)` equals `[true,true,true,false,false]`.
T4 type tests (expectTypeOf, same file :28-40): `PictureGone` and `StandInReport` match FromRender/FromAsset;
`{t:'rerank',items:[]}` and `{t:'admit',goAt:null,windowMs:0,go:0}` match ToAsset; `PictureJob['job']` number;
`FallbackFields['rank']` equals `0`; `RingRecord['what']` equals ContentWhat; `// @ts-expect-error` on a
`watch` without `sliceMs`, on a `flipCue` without `go`, and on a PictureHeld without `slot`. Mutation: make any
of those fields optional -> the ts-expect-error line fails typecheck (needs `tsc` in the gate, it is).
T5 suite, render side (picture-contract.suite.test-util.ts, new cases; fakes first, then cue-flip via
render-side.contract.test.ts): (a) an offer reports `pictureHeld` with `slot:'stack'`, echoing job/what;
(b) content with `standIn:{cue:2}` after `expectFlip(cue 2)` reports `slot:'standIn'` and a second stack offer
does NOT evict it; (c) the same content with expectFlip on cue 3 reports `pictureGone why:'refused'`; (d) a
newer expectFlip for another cue reports `pictureGone why:'released' slot:'standIn'`; (e) held and gone share
one strictly increasing `seq`; (f) ring 'go' and 'flip' records carry FlipCue.seq as `flipSeq`, `go`, and
`what` = worst of the layers; a stall-run has 0/0/'other'. Mutation for (c): fake accepts any cue -> red.
T6 suite, asset side: (a) `rerank` of a waiting armed job to live rank makes it start before an earlier-queued
armed job, its end span has role 'live' and the new `go`; rerank of an unknown job: no message out; (b) `admit`
with goAt = now: an armed job does not start until now+windowMs (fake clock), a live job starts at once;
`admit goAt:null` releases at once; (c) every span/report echoes `job`; beats carry `liveOpen` = live jobs
outstanding. Mutation for (b): drop the window check -> red.

## 3. Order

1. RC H1-H8 + messages.ts (`fallback?`, AssetToRender `what?/standIn?/job?`) in one edit; run tsc: the BREAKS
   lists above are the expected errors, nothing else should appear (anything else = an unlisted consumer; report).
2. Fakes (picture-fakes.test-util.ts) to the new shapes, then suite cases T5/T6 green on fakes, T1-T4.
3. Real sides compile-fixed MINIMALLY in the freeze commit (cue-flip.ts:59 fills slot:'stack', cue -1, job 0,
   what 'other'; emitters fill job 0, role from the job; rerank/admit/standIn accepted and ignored). New suite
   cases the real sides cannot pass yet are `it.todo` in the real-side runners ONLY via a `supports` flag on the
   suite harness (not by deleting cases), each flag owned by a worker (A: slot/gone/ring; B: rerank/admit/beat).
   The flags must all be gone at C1 integration: add a grep to the gate (`supports:` count 0).
4. Then C1 and AB2 restart on top (21). OC edits (21 section 2) are the sibling ticket; RC must land with them
   because OC re-exports RC and bounds.test.ts imports through OC.

## 4. Risks to state in the commit message

- Required-field changes are intentional compile breaks; do not soften to optional to get green (T4 guards it).
- `isLiveRank(-1)` true means a waiting live stand-in also holds R2/R3 decodes (admission): intended (21 rule 1).
- Two spellings ('standin' job/trace kind vs 'stand-in' `what`), 21 D8: decide in this commit, never later.
- Line numbers outside RC were taken from grep at the branch tip and not opened; verify each before editing.
