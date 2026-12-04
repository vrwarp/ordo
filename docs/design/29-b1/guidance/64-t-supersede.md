# 64 t-supersede: cancelSuperseded need-set, liveSince, re-draws never give up, rerank on GO

Builds on guidance 1 items 14, 21, 22. All line numbers: apps/output/src/link-core.ts at
origin/claude/gallant-cray-w126y8 (2856 lines; the file there is still the base code, no picture race yet, so
this ticket is what Track C1 must write, not a diff against existing picture code).

## Facts at the branch head (read, not run)

- cancelSuperseded :1250-1268. `need` = one key per PLAN_LAYERS of livePlan and armedPlan (:1252-1253) plus
  propsKey (:1254). Everything else in `assetInflight` is cancelled, deleted from inflight / inflightRole
  (:1257-1259) and counted (`laneStats.cancelled` :1266). Called from sync() :1141 (last but one), syncWarm
  :1220, syncProps tick :1933.
- job() :1554-1562 is the only place that adds to assetInflight. So ANY new job key (picture, fallback,
  stand-in) that is not literally a plan layer key is cancelled by the very next sync(), every sync.
- ensureContent :1345-1352: GO to a cue whose armed job is in flight -> `hurry` (:1486-1490), which only flips
  inflightRole armed->live and posts {t:'hurry'}; it is slide-only (:1487) and does not reorder a queue.
  :1372 `if (this.inflight.has(key) && !stale) return;` means nothing is re-sent at GO.
- Re-draw entry points of a key already held: refreshKeys (:1260, :2120-2131 late image, :2511/:2517 font),
  unitRefresh (:1384), stale scene (:1344), remakeUnits (:1370), props second (:1932). `onScreen` is already
  computed at :1388 (`this.livePlan?.slide.key === key`), `refresh` at :1387.

## Changes

### C1. One function for the key family of a cue (new, next to `shown` :1271)

```ts
/** Every asset key the picture race may have in flight for a planned slide: the plan key itself (the
 *  picture or the drawn slide), its fallback job and its stand-in. One place, used by job(), the need-set
 *  and the cancel at GO, so the three can never disagree. */
private raceKeys(p: FramePlan | undefined): string[] {
  const k = p?.slide.key; if (!k) return [];
  return [k, fallbackKey(k), standInKey(k)];
}
```
`fallbackKey` / `standInKey` are pure functions exported from the contract module frozen in guidance 21
(derive by prefix from the slide key, e.g. `fb|`+k, `si|`+k; do NOT store them in a side map that
cancelSuperseded has to consult, a map entry deleted early re-creates the bug). If the picture job has its own
key distinct from the slide key (contract decision), add `pictureKey(k)` to the same list.

### C2. cancelSuperseded :1251-1254

```ts
const need = new Set<string>();
for (const p of [this.livePlan, this.armedPlan]) {
  if (!p) continue;
  for (const n of PLAN_LAYERS) need.add((p[n] as LayerPlan<{ key: string }>).key);
  for (const k of this.raceKeys(p)) need.add(k);
}
if (this.propsKey) need.add(this.propsKey);
```
Two more rules in the same function:
- A fallback the link itself cancelled because the picture landed first (plan 1.2 "picture lands first ->
  post cancel [fbKey]") must be removed from assetInflight at that moment, by the code that posts the cancel.
  Otherwise cancelSuperseded never sees it as gone (it is in `need`) and it sits in assetInflight for the life
  of the cue: the stuck-job report at :662 then names it. Add a small `forget(key)` helper doing
  :1257-1259 and use it in both places.
- The stand-in key must be in `need` ONLY while the race for that cue is unresolved or the stand-in is what
  the layer shows. Simplest correct form: always in `need` for live and armed (cost: nothing, it is a text
  draw). Do that.
- :1260 `missingImages` -> refreshKeys: apply it to the base key of a cancelled fallback/stand-in too
  (strip the prefix), or a late image never re-draws a cue whose fallback was cancelled.

### C3. GO cancels the older cue's race at once (plan 1.2 rank and cancel rule)

sync() runs cancelSuperseded at :1141, after ensureContent. That order sends the new live cue's jobs BEFORE the
old cue's are cancelled, so for one message turn the worker holds both. Add a call at the top of the GO path
(where livePlan is replaced, before the first ensureContent of this sync): `this.cancelSuperseded()` once with
the NEW livePlan/armedPlan already assigned. Keep the :1141 call (it covers warm and props). Assert order in
the test (T3): on the asset port, `cancel(old keys)` precedes `job(new live fallback)`.

### C4. Rerank on GO (item 22) -> cancel + resend, link side only

Choose cancel + resend, not a new re-rank message: the contract (guidance 21) stays frozen at `job`,
`cancel`, `hurry`. In ensureContent, replace :1345-1352's picture path:

```ts
if (role === 'live' && name === 'slide') {
  for (const k of this.raceKeys(plan)) {
    if (this.inflight.has(k) && (this.inflightRole.get(k) ?? 'armed') !== 'live') {
      this.postAsset({ t: 'cancel', keys: [k] });
      this.forget(k);                 // so :1372 does not return and the job below is sent again, role 'live'
      this.laneStats.reranked?.(1);   // NOT laneStats.cancelled: a rerank is not a superseded job
    }
  }
  ...existing hurry for the warm job stays...
}
```
Constraints this puts on the worker (state them in the worker ticket, test in C1-int):
(a) a `job` for a key whose cancel is still being processed must be accepted, never dedup'd against the
cancelled one; cancel and job are two messages on one port so order is kept, the worker must drop the old
entry synchronously in its cancel handler; (b) the old job's late answer must not be taken for the new one:
give every job a monotonically rising `gen` (link: `this.jobGen++` in job() :1554, echoed in the answer);
the answer handlers at :2358 and :2428 ignore an answer whose gen is not the one in a new
`Map<string, number> inflightGen`. Without (b) a decode that could not be pre-empted answers `error`/`done`
for the cancelled job and deletes the resent one from assetInflight.
Exception: if the armed job is already STARTED (worker trace `start` seen for that key), do not cancel it,
only `hurry` it: cancelling a running 1920 decode to restart it costs more than it saves. The link knows this
from the per-job trace (plan 1.4); if the trace is not there yet, cancel+resend only jobs not yet started is
not decidable -> then always hurry and send nothing, and take the T0 re-rank message instead. Decide in the
contract freeze; default here is gen + cancel/resend.

### C5. liveSince late-send rule (plan line 23)

New fields: `private goReceipt = new Map<number, number>()` is overkill; one pair is enough:
`private liveCueKey = ''; private liveSince = 0;` set where livePlan changes to a different slide key, from
`performance.now()` (the core's injected monotonic clock, never Date.now(), never the hub's `at`).
In job() for the first-draw race of the LIVE cue record `firstSendAt.set(key, mono())` once (not on resend
by C4: keep the first value, or a rerank moves the deadline out by up to 150 ms; but on a render restart,
take-over or hub restart the map is cleared at :668 / :923 so the new send is a real first send).
`due = Math.max(this.liveSince, firstSendAt) + PICTURE_FIRST_DRAW_MS`.
Give-up check runs from the timer AND from every sync()/tick (plan test 3: a timer 35 ms late gives up at the
first tick).

### C6. Re-draws never give up to a stand-in (item 14)

One predicate, used by the give-up timer, the tick check and the watchdog flip:
```ts
/** The race may put a stand-in up only for a cue the layer is not showing yet. */
private firstDraw(key: string): boolean { return !this.has(key) && this.flips.slide?.key !== key; }
```
(`has` = renderer holds the key; use the acked-held set, not "job sent".) Rules:
- at :1387-1388, when `refresh || onScreen&&this.has(key)`: send the job with NO deadline, no fallback job,
  no stand-in; the old content stays until the new answer; an error keeps the old content (do not quarantine
  the key that is on screen: quarantine makes `shown()` :1271 return '' and blanks the layer; quarantine only
  the refresh, i.e. delete from refreshKeys/unitRefresh and log).
- a live EDIT changes the slide key. That is a new key, so `has(newKey)` is false and firstDraw would be
  true: wrong, the layer shows the cue. Condition must be on the CUE, not the key: add
  `private shownCue = -1` set when the slide flip of a cue is acked (sendFlip :1129 passes
  `live.slideCue`); firstDraw(cue) = `this.shownCue !== live.slideCue`. A key change with the same slideCue
  while shownCue === slideCue is a re-draw: old key stays flipped until the new one is held (this needs the
  flip at :1129 to keep the previous key while the new one is not held and shownCue matches; today `shown(lp.key)`
  flips to the new key at once -> add `this.has(lp.key) || firstDraw ? lp.key : this.flips.slide.key`).
- props second (:1932): never part of the race; the props key has no fallback/stand-in. Assert only.
- STALLED watchdog: stall attributed to the armed cue's keys (key not in raceKeys(livePlan)) -> respawn, no
  flip on the live layer.

## Tests (apps/output/src/link-core.test.ts, in the describe at :964, same fakes: setup(), pictureDeck(),

jobs(t), t.toAsset, tick())

T1 `keeps the picture, fallback and stand-in jobs of the live and armed cues across syncs`. State
at(first, first+1); answer nothing; emit the same state three times with rising seq (tick(30) between), plus
one props tick. Assert: no `cancel` message on t.toAsset; `telemetry().lanes.cancelled === 0`; each of the
six keys sent exactly once. Mutation (red): drop the `raceKeys` line in C2 -> 4 cancels per sync and resends.

T2 `a picture that lands first cancels its fallback once and forgets it`. Answer the live picture; assert
exactly one cancel [fbKey], fbKey not resent on next two syncs, `core.telemetry()` stuck/in-flight list
empty. Mutation: omit forget() -> stuck list names fbKey; omit need-set entry -> fine here, so T1 covers it.

T3 `a GO cancels the older cue's race before the new live fallback is sent`. at(first, first+1), nothing
answered, then GO to first+1 (armed first+2). Assert message order on t.toAsset: index of cancel containing
old live picture+fallback+stand-in < index of first job with role 'live'; cancels do not contain any key of
first+1. Mutation: remove the early cancelSuperseded of C3 -> order reversed -> red.

T4 `GO to a cue whose armed picture is still queued sends it again as live` (rerank). at(first, first+1),
armed picture unanswered and no worker `start` trace for it; GO. Assert: cancel [armedPic], then job same key
role 'live' with higher gen; lanes.cancelled unchanged (reranked counted apart). Then deliver the OLD gen's
answer: ignored (key still in flight, no flip); deliver the new gen's: flip. Mutation A: keep :1348 hurry only
-> no second job -> red. Mutation B: drop the gen check -> old answer flips / clears inflight -> red.
T4b same but with a `start` trace before the GO -> only `hurry`, no cancel.
C1-int (real queue, apps/output asset worker test): two R2 jobs queued behind a running decode, GO for the
second -> it is the next job started; and cancel immediately followed by job for the same key runs once.

T5 `liveSince: a job first sent for a cue that is already live gives up 150 ms after the send`. Fake
monotonic clock. GO at t=0 with no assetPort / rows missing; port arrives at t=1000 (also variants: render
worker restart via the :668 path, bus take-over, hub restart: four `it.each` rows). Assert: no stand-in flip
at t=1001 or t=1149; stand-in flip at first tick >= 1150. Mutation (m19): due = liveSince + 150 -> stand-in
at 1001 -> red. Extra row: wall clock stepped back/forward 10 s between GO and send -> same result.

T6 `a re-draw of the cue on screen never puts a stand-in up` it.each over: late image (emit the fill that
triggers :2120-2131), font ready (:2505 path), unit refresh (unitsReady), props second, live edit (same
slideCue, new slide key). Setup: cue shown (picture answered, flip acked). Trigger the re-draw, never answer
it, advance 2000 ms. Assert: no flip to a `si|` key, no fallback job sent, slide flip key is still the old
key, no quarantine. Then answer -> flip/replace to the new content. Mutation: firstDraw() returns true ->
stand-in at +150 in all five rows. Second mutation for the edit row: condition on key instead of cue -> only
the edit row red (proves the row is needed).

T7 `an error on a re-draw keeps the slide on screen`. As T6 late image, answer `error`. Assert flip key
unchanged and not '', quarantine does not contain the shown key. Mutation: quarantine on any error -> ''.

T8 `a stall in the armed cue's job does not touch the live layer`. Live shown, armed picture stalls past the
watchdog bound. Assert respawn requested, zero flips on the slide layer.

T9 (existing :1100 test) extend: after re-arming first+3, cancels contain picture AND fallback AND stand-in
of first+1, none of first; `lanes.cancelled` rises by exactly the number of keys.

## Order and dependencies

1. Contract freeze (guidance 21): key derivation functions, `gen` on job/answer, decision C4 (cancel+resend
   vs re-rank message). Blocks everything below.
2. C1 + C2 + forget() with T1, T2, T9 (pure link side, base fakes; can land before the race itself by
   sending the extra keys from a test-only job).
3. C5 + C6 with T5, T6, T7, T8 (needs the give-up timer of Track C1).
4. C3 + C4 with T3, T4, T4b; then C1-int on the real queue (needs the worker's rank queue, plan 1.2).
5. Mutation table: add T1 (need-set), T4-B (gen), T6 (firstDraw) as rows next to m12/m19 (guidance 14).
   Risks: (i) apps/stage/src/link-core.ts is a separate file; if stage gets pictures it needs the same
   need-set or stage cancels every tick. (ii) `hurry` at :1487 is slide-only and role-gated: after C4 a
   resent job has role 'live', so hurry is a no-op for it, correct. (iii) warm job (:1262-1265) stays outside
   `need` by design; a GO to the warmed cue hurries it (:1349), do not cancel it in C4.
