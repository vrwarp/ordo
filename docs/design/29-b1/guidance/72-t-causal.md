# 72 - Ticket: e2e/causalcheck.ts hardening (builds on 3 A1-A3 A9-A10, 14 4g, 5-critic #3)

Advisor, read-only, at origin/claude/gallant-cray-w126y8 (2026-12-04 00:50Z-00:57Z). Read e2e/causalcheck.ts (237 lines),
the test titles of e2e/causalcheck.test.ts, apps/output/src/picture-contract.ts:112-132. Nothing was run. Line numbers
are of e2e/causalcheck.ts unless stated. Not read: the bodies of tools/mutations/e5-e8.patch and the asset worker's
key scheme (step 4 depends on it; confirm before coding).

## 1. Changes, in order

### 1.1 Contract first (apps/output/src/picture-contract.ts:112-124) - dependency of everything else

Add to `LinkTraceRecord` (after `cancelled?`):
```ts
  /** On 'send': whether the job is for the live cue or an armed one. REQUIRED on every 'send' (causal check throws). */
  role?: 'live' | 'armed';
  /** On 'jobstart'/'slicestart': the JobSpan kind. REQUIRED on every 'jobstart' (causal check throws). */
  jobKind?: JobSpan['kind'];
```
and add two kinds to `LinkTraceKind`: `'slicestart' | 'sliceend'` (key, gen as on jobstart), emitted by the asset
worker for each run-to-yield slice of a sliced job (Q128, 50 ms cap). Emitters: C1's link 'send' site sets `role`;
the worker's JobSpan relay sets `jobKind`. Trace capacity: slices add 2 records per slice of PICTURE jobs only (beats
stay counters, 5-critic #9); re-derive capacity from arm N's measured rate, keep `assertNoDrops`.

### 1.2 Delete the local widening (lines 21-27 of the header, 37-39)

Remove `TraceRecord`/`TraceSnapshot` types; use `LinkTraceRecord`/`LinkTraceSnapshot` directly (in the test file,
`type Rec = Partial<LinkTraceRecord> & ...` as now). Rewrite header lines 24-27: no fallbacks exist.

### 1.3 Required role / jobKind: throw (lines 55-58, 132)

- New `assertTraceFields(trace, arm)` called at line 179 right after `assertNoDrops`:
```ts
for (const r of trace.records) {
  if (r.kind === 'send' && r.role === undefined)
    throw new Error(`${arm}: link trace 'send' seq ${r.seq} has no role`);
  if (r.kind === 'jobstart' && r.jobKind === undefined)
    throw new Error(`${arm}: link trace 'jobstart' seq ${r.seq} has no jobKind`);
}
```

- Line 132 becomes `const live = r.kind === 'fbstart' || r.role === 'live';` and delete `liveCue` (128, 130).
- `isPictureWork` (55-58) becomes `s.kind === 'picture'` only; `Span.kind` is non-optional. Delete the pool/lane
  fallback. (The existing test "recognises picture work by kind or pool, not by the lane name" is rewritten: kind only;
  a general-pool span with kind 'picture' is picture work, a lane named 'picture-x' with kind 'slide' is not.)

### 1.4 (key, kind) exclusion instead of key (line 195; guidance 3 A10)

`liveWaits` records the started job's kind: add `jobKind` to `LiveWait` (set from the matching 'jobstart'), and also
match the 'jobstart' by gen when the 'send' carries `gen` (else a jobstart of an OLDER send of the same key closes
the wait; with no gen keep first-jobstart-after-send). Line 195:
```ts
const own = (s: Span) => s.key === w.key && s.kind === w.jobKind && s.start === w.startAt;
const during = spans.filter((s) => !own(s) && overlapRuns(s, w.sendAt, w.startAt) > 0);
```
i.e. exclude only the wait's OWN span (same key, same kind, the span that started at startAt). A picture job of the
same key (the cue's picture blocking its own fallback) is then an offender. Apply the same to pictureBlockedMs (190).

### 1.5 Unstarted live sends are offenders (lines 122-144, 181, 193-204; guidance 3 A2)

- `causalCheck` opts gain `takenAt: number` (REQUIRED, same clock as `mono`; the arm reads `monoNow` in the link when
  it takes the snapshot; if the snapshot has no such field add `takenAt` to `LinkTraceSnapshot`).
- `liveWaits`: an unstarted entry is `superseded` when a later 'flip' to another cue, or a later live 'send'/'fbstart'
  for another cue, or a 'respawn', follows it (track in the loop: on those records, mark every pending entry of a
  different cue `superseded = true`; keep it in `unstarted`).
- In `causalCheck`, for each unstarted `u` with `!u.superseded` and `takenAt - u.sendAt > frameMs`: synthesise
  `wait = { ...u, startAt: takenAt, waitMs: takenAt - u.sendAt, jobKind: undefined }` and push an Offender with
  `spans` = picture spans overlapping [sendAt, takenAt] (may be empty) and a new field `neverStarted: true`.
  It fails `ok` WHATEVER overlaps (a live job that never ran is the worst form). Line: `  OFFENDER never started: ...`.
  The skip-first rule does not apply to it. A superseded one is printed only, with the count.
- pictureBlockedMs loop (188-192) also runs over these synthesised waits.

### 1.6 Minimum judged waits (lines 183-184, 208; guidance 3 A3)

opts gain `minJudged: number` (REQUIRED; the arm passes its steady-state GO count minus 1). After `checked`:
`const enough = checked.length + neverStartedOffenders >= minJudged;` and `ok = enough && ...`; add to CausalResult
`judgedShort: boolean` and the line `  FAIL: ${checked.length} live waits judged, at least ${minJudged} required`.
No default: omitting it is a type error (so no arm passes on zero waits by forgetting).

### 1.7 Per-slice reasoning (lines 42-52, 65-104, 165-167; 5-critic #3)

- `Span` gains `runs: [number, number][]`. In `jobSpans`: 'slicestart' opens a run on the open span of that key|gen
  (push `[mono, Infinity]`), 'sliceend' closes the last run; 'jobend'/'respawn' close an open run at their mono. A span
  that had no slice record gets `runs = [[start, end]]` at the end (unsliced job: unchanged behaviour).
- `overlapRuns(s, a, b)` = sum over runs of the interval overlap. The OFFENDER rule (195-201) uses `overlapRuns`:
  picture work counts only while a slice of it was actually running. `overlapMs` = sum over picture spans (not max).
- pictureBlockedMs (190) keeps the WHOLE span (`overlap`, start..end): a decode permit is held across yields, so the
  hold, not the running time, is what Q117 measures. Say so in the doc comment.
- A 'slicestart' with no open span of its key|gen throws (a lost jobstart must not hide work).
- Print in the head line `max offender overlap X ms`: the arm applies the Q118 magnitude bound to it (3 C5).

### 1.8 Unattributed waits: bound against the off arm (lines 158-159, 203; guidance 3 A9)

New pure function, called by arm I after both arms' causalCheck:
```ts
export function unattributedBound(
  arm: string,
  pictures: CausalResult[],
  off: CausalResult[],
  frameMs = FRAME_MS_60,
): { ok: boolean; line: string };
```
Take every checked wait NOT an offender in each side (not only the > frame ones): `maxOn`, `p99On`, `maxOff`,
`p99Off`. `ok = maxOn <= maxOff + 2 * frameMs && p99On <= p99Off + frameMs`; throws if either side has no waits
(no vacuous pass). The two slacks are proposals: state them in the PR and print both sides always. This is not the
Q117 permit-wait max-vs-max (print only); it bounds waits no picture span explains (upload, GC, main thread).
If the owner reads Q117 as forbidding it, ship it report-only and ask; do not drop the print.

## 2. Tests (e2e/causalcheck.test.ts) with the red-first mutation each

Helpers: `send()` (line 29) defaults `role: 'armed'`, `liveCue()` (61) uses `role: 'live'`; `start()` (37) defaults
`jobKind: 'slide'` (use whatever JobSpan['kind'] names the non-picture kind), `pic()` (56) sets `jobKind: 'picture'`.
All existing causalCheck calls add `takenAt` (last mono + 1) and `minJudged: 0` unless stated.

| #   | test name                                                                          | setup                                                                                              | assert                                          | mutation (tools/mutations)                                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1  | throws on a send with no role                                                      | window(3) with one send's role deleted                                                             | toThrow(/no role/)                              | e8g: delete the 'send' line of assertTraceFields                                                                                                                                                                                     |
| T2  | throws on a jobstart with no jobKind                                               | one start without jobKind                                                                          | toThrow(/no jobKind/)                           | e8h: delete the 'jobstart' line                                                                                                                                                                                                      |
| T3  | a live send before its flip is judged (role, not flip order)                       | send(role live) at 100, flip at 110, picture span 90..400, jobstart 400 (plus a first cue to skip) | 1 offender                                      | e8i: restore `r.cue === liveCue`                                                                                                                                                                                                     |
| T4  | a live job that never starts is an offender                                        | skip cue; live send at 1000, picture span 990..open, takenAt 1400                                  | ok false, offenders[0].neverStarted, waitMs 400 | e8j: drop the unstarted loop                                                                                                                                                                                                         |
| T4b | ...even with no picture work overlapping                                           | same, no picture span                                                                              | ok false                                        | e8j2: require `spans.length` there                                                                                                                                                                                                   |
| T4c | superseded or younger than one frame: printed, not failed                          | (i) flip to another cue at 1050; (ii) takenAt 1010                                                 | ok true, line matches /never started/           | e8k: ignore `superseded`                                                                                                                                                                                                             |
| T5  | fails when fewer waits are judged than minJudged                                   | window(1), minJudged 3; and trace with only armed sends                                            | ok false, judgedShort                           | e8l: `enough = true`                                                                                                                                                                                                                 |
| T6  | a cue's own picture job blocking its fallback is an offender                       | pic('k7') 100..300 kind picture; fbstart('k7') at 110; jobstart k7 kind slide at 300               | 1 offender, span key 'k7'                       | e8b (14 4g): exclusion back to `s.key !== w.key` -> T6 red; e8b2: exclusion removed -> existing "passes a window of short waits"/a new "a long wait alone is not its own offender" (live kind picture, wait 40 ms, nothing else) red |
| T7  | sliced picture job: a wait inside a yield gap is not attributed                    | picture span 0..400 with slices 0..50, 100..150; live wait 55..95 (40 ms)                          | offenders 0, unattributed 1                     | e8m: offender rule uses whole-span `overlap`                                                                                                                                                                                         |
| T7b | sliced job: a wait across a running slice is attributed with the slice's overlap   | wait 90..160                                                                                       | 1 offender, overlapMs 50                        | e8n: runs ignored (`runs = []`)                                                                                                                                                                                                      |
| T7c | pictureBlockedMs counts the whole hold of a sliced picture job in the general pool | T7's trace, pool general                                                                           | pictureBlockedMs 40, ok false                   | e8o: blocked uses overlapRuns                                                                                                                                                                                                        |
| T7d | a slice with no open job throws                                                    | slicestart alone                                                                                   | toThrow                                         | e8p                                                                                                                                                                                                                                  |
| T8  | unattributedBound                                                                  | on max 60 vs off max 20 -> false; 30 vs 20 -> true; empty side -> throws                           | as stated                                       | e8q: `ok = true`; e8r: no throw on empty                                                                                                                                                                                             |
| T9  | type-level: `satisfies LinkTraceRecord` on the helpers (no widening)               | compile                                                                                            | pnpm typecheck                                  | n/a                                                                                                                                                                                                                                  |

Existing mutations, made minimal (14 4g):
- e5: keep the jobend branch; the patch only ADDS `else if (r.kind === 'fbcancel' /* the link's cancel kind */) { end the open span }`.
  Expect line: only "hole 1: a picture decode the link cancelled..." (and the jobSpans hole-1 unit) red.
- e8c: two patches, `w.waitMs > frameMs` -> `>= 0` (red: "a wait of one frame or less is never an offender") and
  -> `> 10 * frameMs` (red: "busy loop ... exactly one offender"; make that wait < 10 frames, e.g. 100 ms).
- e8d: `opts.skipFirst ?? false` (red: "skips the window first live send").
- e8e: `ok = offenders.length === 0` (red: "hole 2 ... in the general pool it is blocking": needs a case where the
  general-pool picture span overlaps ONLY waits of one frame or less, so no offender exists and ok hangs on
  pictureBlockedMs alone; add it if the current case also has an offender).
- e8f: blocked summed over `checked` (red: new test "pictureBlockedMs counts the skipped first wait too": the only
  overlap is with waits[0]).
  Each patch header: `# Expect: <test title> / <message regexp>` (3 B1); mutate.mjs must check that title failed.

## 3. Order and dependencies

1. Contract fields + kinds (1.1) - with C1/AB2 emitting them; arm specs cannot go green before. STOP item if the
   worker cannot emit slice records: then 1.7 ships with runs = whole span and the PR states arm I's k/30 was
   measured with whole-job overlap (false positives possible), per 5-critic #3.
2. 1.2 + 1.3 with T1-T3 (tests red first against the fallback code), then 1.4 (T6) after confirming the key scheme.
3. 1.5, 1.6 (T4, T5): arm I spec must pass `takenAt`, `minJudged`.
4. 1.7 (T7*), then 1.8 (T8) and wire into arm I (both hubs).
5. Rewrite e5, add e8b-e8r; run tools/mutate.mjs on each: red on the named test only, 1 patch = 1 line of logic.
6. Re-measure Q118's k/30 after slicing and state it (5-critic #3).

## 4. Verified after the first draft (00:52Z)

- picture-contract.ts:94-102: `LinkTraceKind` has 'fbcancel' (so e5's cancel kind is 'fbcancel'); add 'slicestart' |
  'sliceend' there. `LINK_TRACE_RECORDS = 65_536` (line 92): re-check against arm N after slice records exist.
- causalcheck.test.ts:18 `type Rec = Omit<TraceRecord, 'seq' | 't'>` -> `Omit<LinkTraceRecord, 'seq' | 't'>`;
  line 29 `send()` has NO role today and line 63 `liveCue()` relies on the flip-order fallback: set
  `role: 'live'` in liveCue's send and make `send()` take role as a required 4th argument (no default, so a test
  cannot forget it). `start()` (37) has no jobKind default: add `jobKind: 'slide'`. `trace()` (21) returns no
  takenAt: have it return `{ snap, takenAt: lastMono + 1 }` or add the field to the snapshot.
- e5.patch today: `r.kind === 'jobend' || r.kind === 'fbcancel'` AND the lookup rewritten to
  `find(([k]) => k.endsWith('|key'))` (ignores gen). Minimal form, replacing it:

  ```
  +    } else if (r.kind === 'fbcancel') {
  +      const s = open.get(id(r))?.shift() ?? [...open.values()].find((l) => l[0]?.key === r.key)?.shift();
  +      if (s) { s.end = r.mono; s.endedBy = 'jobend'; s.cancelled = true; }
  ```

  leaving the jobend branch untouched; "pairs start and end by key and generation" must stay GREEN under e5.
- e8.patch today removes the time overlap on line 195 and keeps `s.key !== w.key`; after 1.4/1.7 it must be re-cut
  against the new line (`!own(s)` only, no overlapRuns). e8b/e8b2 are separate patches on the same line: they cannot
  be applied together, mutate.mjs applies one at a time (confirm it reverts between).
- T3's pre-fix red: at this head a live send recorded before its flip is not judged (line 132), so T3 fails with
  "0 offenders" before 1.3 and passes after; that is the red-first proof for the role change itself.
