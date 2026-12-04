# 48 — Ticket: per-layer stand-in slot in `LayerStack` (stacks.ts) + stacks.test.ts cases

Builds on guidance 2 section 2 (items 1-5), 12 findings 2-3, 21 D2/D3/D4. Line numbers are
`origin/claude/gallant-cray-w126y8:packages/renderer/src/stacks.ts` (560 lines) unless said otherwise.
Nothing of the slot exists yet on the branch (grep `standIn` in stacks.ts / cue-flip.ts / engine.ts: no hits).

## 0. Facts found that the ticket depends on

- `LayerStack.reset()` (378-389) has NO production caller on the branch (only tests; engine.ts:347 calls
  `resetUploads` only). So "reset releases the slot" is only a unit guarantee until someone calls it: the
  look/size-change and teardown paths must be checked by the engine ticket (if they clear by offering '' keys,
  the slot survives a look change -> stale stand-in at the old size). Stated risk, not solved here.
- Every eviction path closes: `assign` 481-482, `promoteQueued` 432-433, `clearStack` 460-461. The slot must
  therefore never share a bitmap reference with a stack (12 finding 2).
- A layer has one `expectKey` and one `holdKey` (145-146); `protects()` 270-273 is by key. The stand-in key is
  `'si:' + k` (21 D2), so it never equals a real key: `holds(realKey)` (276-281) stays false for a slot-only
  stand-in without any change, PROVIDED the slot is not added to `holds()`. Do not add it.
- D3/D4 hole: `expectFlip(N+1)` is sent after `flipAck(N)` 'ok', which is the ACK of the request, not the
  presentation. So N's stand-in can still sit in the slot (waiting for +150) when `expectFlip(N+1)` arrives. D3
  as written ("a newer expectFlip for another cue closes it") would then destroy the +150 picture of the cue
  the operator just pressed GO on. Rule proposed below (2.3): the HELD cue outranks the EXPECTED cue.

## 1. Changes in stacks.ts

### 1.1 State (insert after line 155, next to `incoming`)

```ts
/** B1 stand-in (Q129): the first-draw picture of ONE cue, outside the stacks; never drawn from here. */
readonly standIn = new Stack<B>();
/** The cue that owns the slot; -1 when empty. */
standInCue = -1;
/** The cues of `expectKey` / `holdKey` (-1 none): who may own the slot. */
expectCue = -1;
holdCue = -1;
```
`Stack` is reused so `assign`/`clearStack` work; the slot's `ready`/`version` are meaningless while in the slot
(no upload happens there, guidance 2 item 8).

### 1.2 `expectFlip` (256-258) and `holdFlip` (265-267): add the cue

```ts
expectFlip(key: string, cue = -1): void {
  this.expectKey = key; this.expectCue = cue;
  this.pruneStandIn();
}
holdFlip(key: string, cue = -1): void {
  this.holdKey = key; this.holdCue = cue;
  this.pruneStandIn();
}
/** The slot's owner is neither held nor expected any more: close it. Returns nothing; sets dirty. */
private pruneStandIn(): void {
  if (this.standInCue !== -1 && this.standInCue !== this.holdCue && this.standInCue !== this.expectCue)
    this.dropStandIn();
}
```
Default `cue = -1` keeps all 7 existing eviction tests (255-342 of stacks.test.ts) and cue-flip.ts:63,64,82,86,140
compiling unchanged; the cue-flip ticket then passes `m.cue`. NOTE cue-flip.ts:63 clears every layer with
`expectFlip('')` before setting the new keys (and :82 likewise): with the code above that intermediate call
prunes a slot owned by the same cue that is re-set one line later. Either cue-flip must call
`expectFlip(key, cue)` once per layer (compute the new value first), or pruning must be a separate explicit
call `settleStandIn()` made by cue-flip after both loops. Recommended: the latter (no hidden order trap):
keep `expectFlip`/`holdFlip` pure setters with the cue, and have cue-flip call `ls.pruneStandIn()` (public)
after it has written both. Test 2.3 below pins this.

### 1.3 Offer into the slot (new public method, after `offer`, ~line 249)

```ts
/** Returns false when refused (bitmap released): the caller reports `pictureGone`. */
offerStandIn(c: StackContent<B>, cue: number): boolean {
  const owner = cue !== -1 && (cue === this.holdCue || cue === this.expectCue);
  // The held cue's stand-in is never displaced by the expected cue's (GO pressed outranks armed).
  const blocked = this.standInCue !== -1 && this.standInCue !== cue && this.standInCue === this.holdCue;
  if (!owner || blocked || c.kind !== SRC_BITMAP || !c.bitmap) {
    if (c.bitmap) this.release(c.bitmap);
    if (c.over) this.release(c.over);
    return false;
  }
  this.assign(this.standIn, c);      // releases the same cue's older stand-in (stale text, guidance 2 item 6)
  this.standInCue = cue;
  this.dirty = true;
  return true;
}
```
And in `offer` (line 190, first statement): refuse a stand-in key that comes as a stack offer (21 D2):
`if (c.key.startsWith('si:')) { release both; return; }` (the move in 1.4 uses the private path, not `offer`).

### 1.4 The move (new public method): slot -> armed or queued, single owner

```ts
/** 'moved': the layer now holds `key` (flip it with requestFlip). 'missing': not in the slot.
 *  'wait': a protected real target sits where the stand-in would go; do not flip the stand-in. */
takeStandIn(key: string): 'moved' | 'missing' | 'wait' {
  const s = this.standIn;
  if (this.standInCue === -1 || s.key !== key || !s.bitmap) return 'missing';
  const useQueue = this.fading;                       // armed is the outgoing side of a fade
  const dest = useQueue ? this.queued : this.armedStack;
  const occupied = useQueue ? this.hasQueued : dest.key !== '';
  if (occupied && this.protects(dest.key)) return 'wait';      // 12 finding 3 / guidance 2 item 3
  if (!useQueue && occupied && !this.hasQueued) this.moveArmedToQueue();  // keep N+1's arm, do not close it
  // (when the queue is taken too, `moveInto` releases the unprotected armed content; `dirty` tells the link)
  this.moveInto(dest, s);              // field copy as promoteQueued 432-455: release dest's old, null the slot
  if (useQueue) this.hasQueued = true;
  this.standInCue = -1;
  this.dirty = true;
  return 'moved';
}
```

- `moveInto(dest, src)`: factor the body of `promoteQueued` (430-454) into `private move(a, q)` and call it from
  both; it already releases `a`'s old bitmaps unless identical, copies every field, gives a new version, sets
  `ready = !gated || !holdsBitmaps(a)` and NULLS the source (452-454). That nulling is the move semantics.
- `moveArmedToQueue()`: `move(this.queued, this.armedStack)` + `hasQueued = true` (armed is then empty key '').
- After 'moved' the caller does `holdFlip(key, cue)` + `requestFlip(key, ...)`: the stand-in is then protected
  like any held target and flips through the existing tick paths (328-331 for the queue-during-fade case).
- The 'wait' also covers "real key armed but not `ready`" (uploading): it is protected (`holdKey`), so the
  stand-in is not flipped over it; cue-flip retries next frame or lets the real flip win. If the real key is
  armed AND ready the caller should not ask at all (it flips the real one); if it asks, 'wait' is still right.

### 1.5 Drop and lifetime

```ts
dropStandIn(): void { if (this.standInCue === -1 && this.standIn.key === '') return;
  this.clearStack(this.standIn); this.standInCue = -1; this.dirty = true; }
get standInKey(): string { return this.standInCue === -1 ? '' : this.standIn.key; }
```

- `reset()` 378-389: add `this.dropStandIn(); this.expectCue = -1; this.holdCue = -1;` (before `dirty`).
- `resetUploads()` 507-513: do NOT add `standIn` to the loop at 509 and do not release it (device loss keeps
  the slot; it is uploaded only after the move, where `move` sets `ready` from `gated`). Add a comment saying so.
- Presented with a non-stand-in key -> slot closed (D3): done by cue-flip calling `holdFlip('', -1)` +
  `pruneStandIn()` at cue-flip.ts:140; no tick change. `tick` (310-363) is NOT touched: nothing @hot changes.
- `heldKeys()` 182-188: leave the shape; the engine reads `standInKey` for its stand-in held report (guidance 2
  item 5). `holds()` unchanged.

## 2. Tests to add (stacks.test.ts, new `describe('LayerStack: B1 stand-in slot (Q129; contract D2/D3)')`

after line 342). Helper in the describe: `const si = (ls, k, cue) => ls.offerStandIn({ key: 'si:' + k, kind:
SRC_BITMAP, bitmap: bmp('si:' + k) }, cue)`; extend `setup()` to return `bmp` and a `double: string[]` list
filled when `release` gets a bitmap whose `closed` is already true.

1. `the move leaves the slot empty: evicting the moved stand-in later closes it once, and the slot offers nothing`
   expectFlip('a',1); si('a',1); holdFlip('si:a',1); takeStandIn('si:a') -> 'moved'; requestFlip+tick -> live
   'si:a'; offer('a') flip to it; offer('b') (evicts si:a from the outgoing stack).
   Assert released contains 'si:a' exactly once, `double` empty, `ls.standInKey === ''`,
   `takeStandIn('si:a') === 'missing'`, live bitmap not closed.
   Red-first: in `move` keep `q.bitmap` (drop the nulling) -> second take returns 'moved' with a closed bitmap.
2. `resetUploads keeps the slot; reset releases it`
   si('a',1); resetUploads(true) -> standInKey 'si:a', released []; takeStandIn -> armed.ready === false
   (gated), bitmap not closed. Then a second layer: si; reset() -> released ['si:a'], standInKey '', expectCue -1.
   Red-first: (a) add `this.dropStandIn()` to resetUploads -> first half red; (b) omit it from reset -> second red.
3. `keyed by cue: the expected cue's stand-in never displaces the held cue's; a stranger is refused`
   expectFlip('a',1); si('a',1) true; holdFlip('a',1); expectFlip('b',2); pruneStandIn() -> slot still 'si:a';
   si('b',2) === false, released ['si:b']; si('c',3) === false. holdFlip('',-1); pruneStandIn() -> released has
   'si:a'; si('b',2) true. Loop of 20 cues (expect n, si n, hold n, expect n+1, si n+1 refused, take n, flip,
   hold clear) -> every bitmap released at most once, at most 1 slot bitmap alive at any step.
   Red-first: drop the `blocked` term in offerStandIn -> 'si:a' closed while cue 1 is held.
4. `never evicts a near-ready real target: takeStandIn answers wait and the real flip presents`
   ls.gated = true; expectFlip('a',1); offer('a') (armed, ready false); si('a',1); holdFlip('a',1);
   requestFlip('a',0,0,0); takeStandIn('si:a') === 'wait'; released []; armedStack.key 'a';
   armedStack.ready = true; tick -> live 'a'. Then holdFlip('',-1); pruneStandIn() -> 'si:a' released once.
   Red-first: delete the `protects(dest.key)` line -> 'a' is in `released` (closed while wanted).
5. `an unprotected next arm is displaced to the queue, not closed`
   expectFlip('a',1); si('a',1); offer('n') (armed, unprotected); takeStandIn -> 'moved'; released [];
   heldKeys() = { live:'', armed:'si:a', queued:'n' }; after flip, 'n' is promoted to armed.
   Red-first: remove the `moveArmedToQueue` line -> released ['n'].
6. `during a fade the stand-in goes to the queue and flips through the fade-ending path`
   live x, flip to y with fade 500 (fading); expect/si('a',1); takeStandIn -> 'moved', queued 'si:a';
   holdFlip('si:a',1); requestFlip; tick -> live 'si:a' (endFade path 329-331). With a protected real target
   already queued -> 'wait'. Assert also `armedStack.key === 'x'` and x not closed right after the take (the
   fade still draws its outgoing side). Red-first: `useQueue = false` -> x leaves the armed stack mid-fade.
7. `a stand-in key offered to the stacks is refused; holds(real) stays false with only a stand-in`
   offer('si:a') -> released ['si:a'], heldKeys all ''. si('a',1): holds('a') false, holds('si:a') false;
   after take: holds('si:a') true, holds('a') false. Red-first: remove the `startsWith('si:')` guard.
8. `a newer stand-in of the same cue replaces the old one (edited text)` — si twice with different bitmaps under
   the same cue (key 'si:a@1' then 'si:a@2'): first released once; takeStandIn('si:a@1') 'missing'.
9. `lateFlips/flips are unchanged by slot traffic` — offers, refusals and drops alone leave flips === 0.

Also: the 7 existing eviction tests and the 4 in-place-fade tests must pass unmodified (API additions only).
The mutation run (guidance 14) should list `takeStandIn`'s three guards and `blocked` as must-kill.

## 3. Order and dependencies

1. Contract first (21 D2/D3 text): record the amendment "held cue outranks expected cue; expectFlip for
   another cue closes the slot only when its owner is not the held cue" and the 'wait' answer -> cue-flip maps
   'missing' to `flipAck missing`, 'wait' to "keep waiting for the real key". Owner of D3 must agree.
2. stacks.ts: refactor `promoteQueued` into `move` (no behaviour change; all current tests green) — own commit.
3. stacks.ts 1.1-1.5 + tests 1-9, each test written red against the stated mutation first.
4. cue-flip.ts (separate ticket): pass cues at :63/:64/:82/:86/:140, call `pruneStandIn()` after both loops,
   call `takeStandIn` at +150, re-issue the real flip after a stand-in flip (guidance 2 item 1.10).
5. engine.ts: route `standIn` content to `offerStandIn`, report refusals as `pictureGone` and the slot in the
   held report; decide who calls `reset()` (section 0). No digest/re-record impact: stacks.ts is not digested
   (guidance 2 line 40) and `tick` is untouched, so the @hot allocation gate is unaffected.

## 4. Checked against cue-flip.ts on the branch (why the rules above fit)

- cue-flip.ts:80-83: an accepted `flipCue(N)` clears `expectKey` on every layer and :85 sets `holdKey`. So from
  the ack on, the slot's owner must be recognised through `holdCue` (pass `m.cue` at :85), or the stand-in is
  pruned at the very moment it becomes needed. Test 3 covers it (expect -> hold hand-over keeps the slot).
- A layer has ONE `holdKey`: `flipCue(N+1)` while N is pending overwrites hold key and cue, so N's slot is
  pruned. Intended (N is superseded; guidance 2 item 2 "the oldest pending cue loses"). Add to test 3:
  holdFlip('b',2) + pruneStandIn() while the slot is cue 1's -> 'si:a' released once.
- After `takeStandIn` the caller sets `holdFlip('si:a', cue)`, which REPLACES the hold on the real key 'a'.
  Safe by construction: the take only succeeds when 'a' is not in the destination; and if 'a' arrives before
  the stand-in has flipped (upload under `gated`), `offer` finds armed = 'si:a' protected (229-233) and queues
  'a' (242) instead of closing either. Add as test 10: `the real picture arriving between the take and the
  stand-in's flip is queued, then promoted` (gated; take; holdFlip('si:a',1); requestFlip; offer('a') ->
  released [], queued 'a'; ready = true; tick -> live 'si:a', armed 'a' after promotion at 360).
  Red-first: skip the holdFlip('si:a') call in the test's flow -> offer('a') closes 'si:a' (use after close).
  cue-flip must then re-issue the real flip (guidance 2 item 1.10); its `presented()` must not treat the
  stand-in flip as the cue being done (the slot/hold cue stays N until the real key presents or N is superseded).
- cue-flip.ts:58 posts `pictureHeld` from `ls.holds(key)`: unchanged and still false for a slot-only stand-in
  (21 D5). The stand-in's held report must be a different message or `slot: 'standIn'`, built from `standInKey`.
