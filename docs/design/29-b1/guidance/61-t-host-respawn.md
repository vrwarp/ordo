# 61 - Ticket: host.ts asset respawn (ports, generation, Supervisor interplay, stallAsset)

Builds on 1-race B items 6-9, 11-security A1, 23-c1-int. All line numbers are at
origin/claude/gallant-cray-w126y8. Owner: Track C1 (the only track that edits host.ts).

## What is there now (verified)

- host.ts:624-626 `case 'restartWorker': this.sup.restart(m.name, m.reason)` - no generation check.
- host.ts:383 and 400 `if (gen > 0) this.scheduleWire()`; host.ts:443-464 `wire()` makes THREE fresh channels
  (ar, lr, la) after any restart. So an asset restart also replaces link<->render: render.worker.ts:169-176
  `attachLink` closes the old link port, link-core.ts:643-655 `onPorts` closes `renderPort`. A flipCue / flipAck /
  held report in flight on that channel is lost (1-race item 6).
- Message types force both ports: packages/renderer/src/messages.ts:74 (ToRender `ports`: asset + link), :262
  (ToAsset `ports`: render + link), host-protocol.ts:102 (MainToLink `ports`: render + asset + gens).
- Supervisor (packages/client/src/isolation.ts): `restart()` 139-160 budget default 5 per 60 s, then `gaveUp`,
  teardown, no relaunch; `launch()` resets `lastBeat`; `check()` restarts after `deadAfterMs` (asset: 5000,
  host.ts:251) and skips one round when main itself stalled (gap > 4 intervals). host.ts:223-227: `gaveUp` for
  'asset' only logs. `revive(name)` exists (163-169) and is not called for asset.
- host-protocol.ts:192 `stallAsset?` declared, not wired (host.ts:1054-1063 has no entry). main.ts:66 already
  does `chaos: testMode ? host.chaos() : undefined`.
- The worker side is NOT gated: asset.worker.ts:1711-1712 `case 'stall': pictures.stall(m.ms)` runs for anyone
  who can post to it; picture-decode.ts:171-174 only clamps to STALL_MAX_MS. The asset `init`
  (messages.ts:252, host.ts:393-400) carries no testMode. 11-security A1 asks for the gate in the worker too.

## Changes (in order)

### 1. Pure wire plan (new file apps/output/src/wire-plan.ts, pattern of reload.ts `planReload`)

```ts
export type Channel = 'ar' | 'lr' | 'la'; // asset-render, link-render, link-asset
/** Which channels a restart of these workers invalidates. A channel is remade iff one of its two ends restarted. */
export function planWire(restarted: ReadonlySet<WorkerName> | 'all'): Channel[] {
  if (restarted === 'all') return ['ar', 'lr', 'la'];
  const has = (n: WorkerName) => restarted.has(n);
  return [
    ...(has('asset') || has('render') ? (['ar'] as const) : []),
    ...(has('link') || has('render') ? (['lr'] as const) : []),
    ...(has('link') || has('asset') ? (['la'] as const) : []),
  ];
}
```

### 2. Make the port fields optional

- messages.ts:74 -> `{ t: 'ports'; asset?: MessagePort; link?: MessagePort }`
- messages.ts:262 -> `{ t: 'ports'; render?: MessagePort; link?: MessagePort }`
- host-protocol.ts:102 -> `{ t: 'ports'; render?: MessagePort; asset?: MessagePort; gens: Record<WorkerName, number> }`
- render.worker.ts:249-252: `if (m.asset) attachAsset(m.asset); if (m.link) attachLink(m.link);`
- asset.worker.ts:1749-1761: close and replace `port` only when `m.render`, `linkPort` only when `m.link`
  (a fresh asset worker always gets both; the branch matters when render alone restarts: la must survive).
- link-core.ts:643 `onPorts(render: MessagePort | undefined, asset: MessagePort | undefined, gens)`: close and
  replace each port only when given. Keep `this.gens = { ...gens }` and the `assetChanged` block (657-664, 701-715)
  as is. Guard everything that today runs "because the render port is new" (resend of state to the renderer,
  awaiting `held`) behind `if (render)`; with the render port kept, the pending flipCue/flipAck simply completes.
  link.worker.ts: pass `m.render, m.asset` through unchanged.
- This removes the need for 1-race item 6's stopgap (resend flip after ports) for asset restarts. It is still
  needed for a render restart (lr is remade there) - leave that path as it is today.

### 3. host.ts wiring

- Add `private wireDirty = new Set<WorkerName>();`
- host.ts:383 (render) / :400 (asset) / the same line in startLink (about :330): `if (gen > 0) this.scheduleWire(name)`.
- host.ts:431-438: `scheduleWire(name)` adds to `wireDirty`; the microtask calls `this.wire(new Set(this.wireDirty))`
  then clears (two workers restarted in one turn -> one wire with the union).
- host.ts:257 startup call: `this.wire('all')`.
- host.ts:443-464 `wire(which)`: `const ch = planWire(which)`; create only those channels; build each `ports`
  message from the ports that exist, transfer list likewise. ALWAYS post `ports` to the link with
  `gens: { ...this.gens }` (every restart remakes at least one link channel: asset -> la, render -> lr,
  link -> both), so the link learns the generation in the same message as the port. If a worker is missing (`!link || !render || !asset`, e.g. asset gaveUp) keep `wireDirty` and return;
  the next start re-runs it (today the early return silently drops the wire; with a set it must not be cleared).
- Order of posts for an asset restart: asset first (`ports` with ar.port1 + la.port2), render (`ports` asset only),
  link last. The link then sends `watch` first on the new la port, and re-issues the live fallback only after it
  (1-race item 8; link-side, C1).

### 4. restartWorker carries the generation (two restart sources, 1-race item 9)

- host-protocol.ts:180 -> `{ t: 'restartWorker'; name: WorkerName; reason: string; gen?: number }`
- host.ts:624:
```ts
case 'restartWorker':
  if (m.gen !== undefined && m.gen !== this.gens[m.name]) {
    this.log(`restart of ${m.name} generation ${m.gen} skipped: generation ${this.gens[m.name]} already runs`);
    return;
  }
  this.sup.restart(m.name, m.reason);
  return;
```

- The link's watchdog sends `gen: this.gens.asset` (the value from the last `ports`, never a private counter).
  The render request at link-core.ts:2712 may stay without `gen` (behaviour unchanged) or pass `this.gens.render`.
- Scenario fixed: stall 10 s with the watchdog late (busy main): Supervisor restarts at about 5.0-5.25 s (gen n+1),
  then the queued watchdog request for gen n arrives -> today it kills the 0.1 s old worker and spends a second
  budget slot; with the check it is dropped.
- The link must also stop judging generation n the moment it posts the request (state `restartRequested = gen`),
  and re-arm only at the first beat of a different generation (item 8). No second request for the same gen.

### 5. Supervisor budget and give-up for 'asset'

- Keep the default 5 per 60 s as the hard stop (a worker that dies 5 times a minute is a real defect). Do not
  raise it to hide false positives; the link's back-off (1-race item 7) keeps honest watchdog kills below it:
  minimum gap between watchdog requests 2 s, 4 s, 8 s ... capped 30 s, reset after 60 s clean.
- host.ts:223-227 `gaveUp`: for `name === 'asset'` add: (a) `this.assetGaveUpAt = Date.now()` reported in
  `health()` (host.ts about :1040-1050, new field `assetGaveUp: true` and reason; add to the health type in
  host-protocol.ts) and a Diagnostics line "Pictures and prepared slides are off: the asset worker kept failing";
  (b) `setTimeout(() => this.sup.revive('asset'), 60_000)` - one automatic revive per minute, logged. `revive`
  calls `launch` -> `startAsset(gen>0)` -> `scheduleWire('asset')`, so the ports come back by the path above.
  (c) tell the link: post `ports` is impossible without a worker, so add MainToLink `{ t: 'workerDown'; name }`
  only if the link needs to stop waiting; simpler: the link's give-up path (stand-in / previous frame at the
  hold limit) already covers it - state that in the code comment and test it (test T7).
- e2e consequence: every `stallAsset` scenario that ends in a kill spends one slot. 23-c1-int S2, S3, S4 and the
  m11 run in one page would be at 3-4 of 5; keep each scenario on a fresh output page, and assert
  `stats().find(asset).gaveUp === false` at the end of each.

### 6. stallAsset: wired in test mode only, gated in the worker

- messages.ts:252 asset `init`: add `testMode?: boolean`. host.ts:393-400: `...(this.opts.testMode ? { testMode: true } : {})`.
- asset.worker.ts: keep `let testMode = false`, set in init; :1711 `case 'stall': if (testMode) pictures.stall(m.ms); return;`
  Also accept `stall` ONLY on the main-thread channel (scope.onmessage), not on the link port: move the case out
  of `onJobMessage` (1704-1713) into the scope handler, so the link (which parses hub data) can never trigger it.
- host.ts:1054 `chaos()`: add
```ts
stallAsset: (ms) => {
  if (!this.opts.testMode) return;
  this.log(`chaos: stalling the asset worker for ${ms} ms`);
  this.sup.worker<Worker>('asset')?.postMessage({ t: 'stall', ms } satisfies ToAsset);
},
```

- host-protocol.ts:188-192: make it non-optional, drop "Absent until Track C1 wires it".
- Interplay to document next to it: a 10 000 ms stall (WATCHDOG_E2E_STALL_MS) is longer than deadAfterMs 5000,
  so with the watchdog disabled the Supervisor restarts at 5.0-5.5 s (m11's red is "about 5-6 s", 23-c1-int).
  `terminate()` does stop a spinning worker, so the kill is immediate either way.

## Tests

T1 `apps/output/src/wire-plan.test.ts` "an asset restart remakes only the two asset channels":
`planWire(new Set(['asset']))` equals `['ar','la']`; render -> `['ar','lr']`; link -> `['lr','la']`;
asset+link -> all three; 'all' -> all three. Red-first: make planWire return all three always -> first case red.

T2 `apps/output/src/link-core.test.ts` "ports without a render port keep the render channel": harness with fake
ports; start (gens 0/0/0); post a flipCue so an ack is awaited; `onPorts(undefined, newAsset, {..., asset: 1})`;
then deliver the flipAck on the ORIGINAL render port -> the flip is recorded once, `renderPort.close` not called,
old asset port closed, `assetChanged` path ran (diag line "asset worker generation 1"). Red-first: close and
replace renderPort unconditionally (today's code with `render!`) -> ack never arrives / close called.

T3 `link-core.test.ts` "the watchdog's restart request names gens.asset": drive a stall -> exactly one post
`{ t: 'restartWorker', name: 'asset', gen: 0 }`; then `onPorts(undefined, a2, { asset: 3 })` (Supervisor restarted
twice meanwhile) and a second stall -> `gen: 3`. Red-first: private counter `++this.myAssetGen` -> second is 1.

T4 new `apps/output/src/host-restart.test.ts` - extract the guard as a pure function in wire-plan.ts:
`shouldRestart(reqGen: number | undefined, current: number): boolean`. Cases: (undefined, 4) true; (4, 4) true;
(3, 4) false. Red-first: return true always.

T5 `packages/client/src/isolation.test.ts` (exists? add beside the Supervisor tests) "a stale restart does not spend
budget" at the host level: fake clock, Supervisor with a fake worker 'asset' deadAfterMs 5000; no heartbeats;
advance 5300 ms -> generation 1, restarts 1; then apply the host guard with reqGen 0 -> `restart` not called,
`stats().restarts === 1`. Without the guard (mutation) -> restarts 2, generation 2.

T6 same file "six restarts in a minute give up, a revive brings the worker back with a wire": 6x `restart('asset')`
within 60 s -> 5 true, 6th false, `gaveUp` emitted once, `worker('asset')` undefined; `revive('asset')` -> start
called with gen 6 (>0). Host part (browser or fake): after revive, `wire` ran with {'asset'}. Red-first: drop the
`setTimeout(revive)` -> worker stays undefined at +61 s.

T7 `link-core.test.ts` "asset worker gone: the live cue still flips to the stand-in or keeps the frame at the hold
limit": no asset port answers at all after a GO -> flip/give-up record <= HOLD limit, no further restartWorker
posts after the back-off cap. Red-first: remove the give-up timer.

T8 `apps/output/src/asset.worker.test.ts` "stall is ignored outside test mode and from the link port": init without
testMode, post `{t:'stall',ms:200}` on scope -> `host.block` spy not called; init with testMode, post on the link
port -> not called; on scope -> called with 200. Red-first: remove `if (testMode)` -> first case red; leave the
case in onJobMessage -> second red.

T9 e2e (`e2e/prerender-int.spec.ts`, 23-c1-int S2/S4) additions: (a) in a non-test-mode page
`window.ordoOutput?.chaos` is undefined (main.ts:66); (b) after `stallAsset(10000)`: asset generation +1 exactly
(not +2: proves item 4), render generation unchanged, link trace shows no `ports` render re-attach, the held
report count from the renderer unchanged (render.worker.ts:177-181 posts telemetry+held only on attachLink, so
"no extra `held` after the respawn" is a cheap observable for "lr was kept"); (c) Supervisor stats restarts == 1,
gaveUp false. Red-first for (b): wire('all') on every restart -> extra `held` seen.

## Order and dependencies

1. wire-plan.ts + T1, T4 (no dependency; pure).
2. Type changes (messages.ts, host-protocol.ts) + worker `ports` branches (render, asset, link-core onPorts) + T2.
   Must land in one commit with step 3, else typecheck is red (`satisfies` at host.ts:452-461).
3. host.ts wire/scheduleWire + restartWorker guard + T5.
4. stallAsset: init.testMode, worker gate, chaos entry + T8. Independent of 2-3; can go first if the e2e needs it.
5. gaveUp health + revive + T6, T7.
6. Link side (C1, link-core): `gen` in the request, back-off, clock from first beat (1-race 7, 8) + T3.
7. e2e T9 last, under the heavy lock.

Contract touch: messages.ts and host-protocol.ts are frozen-contract files (21-contract-freeze); the three
optional-field changes and `gen?`, `testMode?` are additive - record them in the freeze list before arms start.

## Not verified (deadline)

- Whether the `stall` case at asset.worker.ts:1711 sits in `onJobMessage` only or is also reachable from scope.onmessage.
- Exact line of `scheduleWire` in startLink, and where health() lists worker stats.
- Whether link-core does extra work on a new render port that must be guarded (step 2 bullet 4): read 665-720.
