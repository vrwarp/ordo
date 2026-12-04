# 73 Ticket: memsample: PSS reader, required bounds, timedOut fails, bitmap counters

Advisor, read-only, at origin/claude/gallant-cray-w126y8 (2026-12-04 00:50Z-00:56Z). Nothing was run. Builds on
guidance 12 B1 (arm N cannot see a bitmap leak) and 3 A12 (optional bounds, timedOut not an input). Line numbers are
from `git show origin/claude/gallant-cray-w126y8:<path>`. No arm spec calls memBounds/sampleMemory yet (only
memsample.test.ts), so the signature change breaks nothing else.

## 1. Changes

### 1a. e2e/memsample.ts: required bounds, the Sampling as input (3 A12)

- :2-4 header: replace "a CDP or `performance` heap figure of the output page" with "summed PSS of every Chromium
  process (procPss below); never the page JS heap: bitmaps live in workers and the GPU process".
- :112-115 new signature:

  ```ts
  export function memBounds(
    sampling: Sampling,
    opts: { arm: string; warmup?: number; minSamples?: number; ceilingBytes: number; growthRatio: number },
  ): MemVerdict
  ```

  `ceilingBytes` and `growthRatio` are required. At the top, after `const reasons`:

  ```ts
  if (sampling.timedOut) reasons.push(`sampling timed out: ${sampling.reason ?? 'no reason'}`);
  else if (sampling.reason) reasons.push(`sampling stopped: ${sampling.reason}`);
  if (!(opts.ceilingBytes > 0) || !(opts.growthRatio >= 1)) reasons.push('ceilingBytes > 0 and growthRatio >= 1 are required');
  ```

  (the runtime check catches `undefined as never`, NaN and 0 from a spec). `const judged = sampling.samples.slice(...)`.
  :139 and :142 drop the `!== undefined` guards. :107-110 doc: delete "A sampling that timed out is not judged
  here"; a timed-out sampling is now `ok: false` for every caller, and reportonly `gatedWith` only decides whether
  that fails or prints.
- Keep the growth check gated on `n >= minSamples` (:142).

### 1b. e2e/memsample.ts: the PSS reader (12 B1), pure parts apart from the I/O

Playwright's `Browser` has no public pid (`process()` exists only on BrowserServer and Electron). Take the pids from
CDP instead, which also names the process types:
```ts
/** `Pss:   123 kB` of /proc/<pid>/smaps_rollup, in bytes; null when the line is missing. */
export function parsePssKb(rollup: string): number | null {
  const m = /^Pss:\s+(\d+)\s+kB$/m.exec(rollup);
  return m ? Number(m[1]) * 1024 : null;
}
export type Proc = { pid: number; type: string };
/** Sums PSS over the processes; one that exited between listing and reading (ENOENT/ESRCH) counts 0, but
 *  no readable 'renderer' or no readable 'browser' process throws: a wrong figure must not look like a small one. */
export async function sumPss(
  procs: readonly Proc[],
  readRollup: (pid: number) => Promise<string>,
): Promise<number>;
/** The arm's `read`: Chromium on Linux only. */
export function procPssReader(browser: Browser): () => Promise<number> {
  let cdp: CDPSession | undefined;
  return async () => {
    cdp ??= await browser.newBrowserCDPSession();
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    return sumPss(
      processInfo.map((p) => ({ pid: p.id, type: p.type })),
      (pid) => readFile(`/proc/${pid}/smaps_rollup`, 'utf8'),
    );
  };
}
```

- Include every type CDP lists (browser, renderer, GPU, utility): SwiftShader textures are ordinary memory in the GPU
  process; decoded bitmaps are in the renderer of the output page. PSS, not RSS: shared pages are not counted once
  per process.
- If `SystemInfo.getProcessInfo` omits zygote-forked renderers on the CI image, the fallback is a /proc walk: take
  the 'browser' pid from the same call and collect descendants via /proc/*/stat field 4 (ppid). Write
  `descendants(root, stats: Map<pid, ppid>)` pure so it is unit-tested either way.
- Guard: `process.platform !== 'linux'` -> the reader throws 'PSS reader is Linux only'; sampleMemory turns that
  into `reason` (:74), which 1a now fails. No silent fallback to `performance.memory`.
- A read costs a few ms per process (the kernel walks the VMAs); everyMs >= 1000 is fine.

### 1c. apps/output/src/bitmap-count.ts (new): the test-mode counters (12 B1)

```ts
export type BitmapCounts = { created: number; received: number; closed: number; transferred: number };
export type BitmapCounter = {
  counts(): BitmapCounts;
  /** A bitmap that arrived in a message. */ received<T extends object>(b: T | null | undefined): void;
  /** Bitmaps about to leave in a transfer list. */ transferred(list: readonly unknown[]): void;
};
export const noCount: BitmapCounter;   // production: every method a no-op, counts() all zero
export function installBitmapCounter(g: {
  createImageBitmap?: (...a: unknown[]) => Promise<object>;
  ImageBitmap?: { prototype: { close(): void } };
  OffscreenCanvas?: { prototype: { transferToImageBitmap(): object } };
}): BitmapCounter
```
`install` keeps a `WeakSet` of OPEN counted bitmaps and patches three globals of that worker, once:
`createImageBitmap` (on resolve: created++, add), `OffscreenCanvas.prototype.transferToImageBitmap` (created++,
add), `ImageBitmap.prototype.close` (if in the set: closed++, delete; then the real close). `received(b)`:
received++, add. `transferred(list)`: for each member in the set: transferred++, delete. A second close or a close
of a transferred bitmap does not count. Patching the prototype is what makes the count cover the closes inside
packages/renderer (engine.ts:92, :143, :147, :428-429 and stacks.ts) without touching that package.
Invariant by construction: `created + received - closed - transferred` = bitmaps this worker still holds open.

Wiring:
- apps/output/src/asset.worker.ts: module-level `let bitmaps: BitmapCounter = noCount;`. In `case 'init'` (:1741)
  `if (m.testMode) bitmaps = installBitmapCounter(self)`; add `testMode?: boolean` to ToAsset init and send it from
  host.ts next to `testPixel: this.opts.testMode` (host.ts:375). Before `port.postMessage(msg, [bitmap])` (:303)
  and `port.postMessage(msg, over ? [bitmap, over] : [bitmap])` (:1465): `bitmaps.transferred([...])`. In
  `onSvgRaster` (:403) first line: `bitmaps.received(m.bitmap)`. :259/:373-374 createImageBitmap and :1152 `take()`
  are covered by the patch; :373-374 must look the global up at call time (it does: the arrow calls the global), do
  not capture it in a const before install.
- apps/output/src/render.worker.ts: same `bitmaps`; install in `init` (:76) when `m.testPixel`, BEFORE
  `new RenderEngine`. `attachAsset` onmessage (:131-133) after the `a.t !== 'content'` return:
  `bitmaps.received(a.bitmap); bitmaps.received(a.over)`. Messages buffered in `early` before init (:188-189) are
  counted when handled, not when queued; asset content cannot arrive before `ports`, but if init comes after
  `ports`, install in the `ports` case instead: check the order in host.ts and install at the earlier of the two.
- Readout: one new control message each way, test mode only: ToRender/ToAsset `{ t: 'bitmapCounts', id }` ->
  FromRender/AssetToMain `{ t: 'bitmapCounts', id, counts, cached | held }`, where asset `cached` = number of
  bitmaps in its caches (images LRU + units + svg) and render `held` = bitmaps in the stacks + the stand-in slot
  (`cueFlips`), both counted by walking the real containers, not derived from the counters. host.ts exposes
  `bitmapCounts(): Promise<{ render: ..., asset: ... }>` on the existing test-mode window hook.
  In production the message is ignored (no install, no reply path), same as `stall`.

### 1d. e2e/memsample.ts: the assertion helper

```ts
export type WorkerCounts = { created: number; received: number; closed: number; transferred: number };
export function bitmapBalance(
  c: { render: WorkerCounts & { held: number }; asset: WorkerCounts & { cached: number } },
  opts: { arm: string; layers: number; perLayer?: number /* 6 */; minReceived: number },
): { ok: boolean; reasons: string[]; line: string };
```
Reasons (all must hold, at quiescence: no job in flight, two frames after the last flip):
1. render: `created + received - closed - transferred === held`
2. render: `held <= layers * perLayer`
3. asset: `created - closed - transferred + received === cached`
4. cross: `asset.transferred >= render.received` and the difference is 0 at quiescence (a bitmap lost in a port)
5. `render.received >= minReceived` (the arm passes its GO count: a counter that was never installed reads all
   zeros and would pass 1-4).
6. every figure a non-negative integer.
   The spec polls `bitmapCounts()` with `expect.poll` until balanced or 5 s, then asserts `bitmapBalance(...).ok` and
   prints `.line`.

## 2. Tests (red first)

e2e/memsample.test.ts (existing file; memBounds calls at :103-140 change to pass `{ samples, timedOut: false }`):
| test                                                           | setup                                                                                     | assert                                                  | red-first mutation                |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------- |
| `fails a sampling that timed out, however many samples it has` | 12 flat samples, `timedOut: true, reason: 'deadline'`                                     | ok false, reason has 'timed out' and the line says FAIL | delete the timedOut push          |
| `fails a sampling that stopped on a read error`                | 8 flat samples, `timedOut: false, reason: 'sample 8 failed'`                              | ok false                                                | delete the `else if`              |
| `needs a ceiling and a ratio`                                  | flat samples, `ceilingBytes: undefined as never`, then `growthRatio: Number.NaN as never` | ok false both times                                     | restore `!== undefined` guards    |
| `parsePssKb reads the Pss line, not Pss_Anon or SwapPss`       | a real smaps_rollup text with Rss, Pss, Pss_Dirty, Pss_Anon, SwapPss                      | 123 kB -> 125952                                        | regex without `^`/`m` or `Pss\w*` |
| `parsePssKb: no Pss line is null`                              | ''                                                                                        | null                                                    | return 0                          |
| `sumPss adds every process and skips one that exited`          | 4 procs, reader throws ENOENT for a utility                                               | sum of the other three                                  | let the throw escape              |
| `sumPss throws when the renderer cannot be read`               | reader throws EACCES for type 'renderer'                                                  | rejects                                                 | count 0 for every failure         |
| `bitmapBalance passes a balanced window`                       | render 230 received, 222 closed, held 8; asset 230 created...                             | ok                                                      | -                                 |
| `bitmapBalance fails one retained bitmap per GO`               | render received 230, closed 8, held 8                                                     | reason 1                                                | drop reason 1                     |
| `fails held above layers x 6`                                  | layers 1, held 7, counts consistent                                                       | reason 2                                                | `<` -> no check                   |
| `fails an asset bitmap neither closed, transferred nor cached` | asset created 10, closed 3, transferred 5, cached 1                                       | reason 3                                                | drop reason 3                     |
| `fails all-zero counts`                                        | zeros, minReceived 1                                                                      | reason 5                                                | drop reason 5                     |

apps/output/src/bitmap-count.test.ts (new, vitest, fake globals: class FakeBitmap { close() {} }):
| test                                                          | assert                                               | mutation                                    |
| ------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `counts a created bitmap once and its close once`             | created 1, closed 1 after two close() calls          | no WeakSet delete                           |
| `a transferred bitmap closed later is not a close`            | transferred 1, closed 0                              | no delete in transferred                    |
| `a received bitmap closed by code that never saw the counter` | call `FakeBitmap.prototype.close` directly: closed 1 | patch the instance instead of the prototype |
| `transferToImageBitmap counts as created`                     | created 1                                            | skip that patch                             |
| `a foreign bitmap's close is not counted`                     | made before install, closed: 0                       | count every close                           |
| `noCount changes nothing`                                     | globals identical after use, counts zero             | -                                           |

apps/output/src/asset.worker.test.ts: `init without testMode leaves createImageBitmap unpatched` (identity check)
and `with testMode: one picture job -> created 1, transferred 1` using the file's existing fake scope.

e2e (in arm N's spec when it exists, and in one BLOCKING arm, 12 B1): after the window,
`expect(bitmapBalance(await bitmapCounts(page), { arm, layers, minReceived: gos }).ok).toBe(true)`. Red-first for
the whole chain: in a scratch build comment out the `b.close()` of engine.ts:92's release -> reason 1 fails within
10 GOs while PSS stays inside any sane ratio; record that in the PR as the proof the counters see what bytes do not.

## 3. Order and dependencies

1. 1a + its tests (pure, no dependency). Land first; arm N's spec must be written against the new signature.
2. 1b parse/sum pure + tests; then procPssReader. Smoke it once by hand in a spec (`> 100 MB`, and it rises by
   about w*h*4 per held 4K bitmap) before the arm trusts it.
3. 1c bitmap-count.ts + unit tests -> worker wiring -> host readout. Depends on the contract freeze (guidance 21)
   only for the two message shapes; add them to picture-contract.ts if messages are listed there (:104 lists
   'stall').
4. 1d + tests; then the arm calls. The stand-in slot (12 B2) must report into `held`, so whoever builds the slot
   adds it to the render `held` walk.
   Arm numbers: ceiling and ratio are the arm's to name and justify (memsample.ts:6-9); per 12 B1 loop a small cue set
   so the 256 MiB LRU saturates inside `warmup`, and sample the watchdog-respawn case apart (+0.3 GB transient).

## 4. Checked after the first draft (supersedes the hedges above)

- Order in apps/output/src/host.ts: render `init` is posted at :371 and asset `init` at :394, both before `ports`
  (:452, :456). render.worker.ts `init` is async but its first statement runs synchronously in the message turn, so
  `if (m.testPixel) bitmaps = installBitmapCounter(self)` as the FIRST statement of `init` (:76) is in place before
  any asset content can arrive. No need to install in `ports`.
- Asset init (host.ts:394-) has no test flag today; add `testMode: this.opts.testMode` there (the link init already
  carries one at :311) and `testMode?: boolean` on ToAsset's init.
- The readout hook is `window.__ordo` (apps/output/src/main.ts:53 type, :62 object; e2e/helpers.ts:175 reads
  `__ordo.telemetry()`). Add `bitmapCounts()` there, present only under `opts.testMode` (host.ts:958 is the existing
  test-mode block), and an e2e/helpers.ts reader beside :175.
- host.ts:390 drops every asset message except 'svgRaster': the `bitmapCounts` reply must be let through there
  (`d.t === 'bitmapCounts'` -> resolve the waiter by id), or the promise never settles. Give the host call a 2 s
  timeout that rejects, so a dead worker is an error and not a hang.
- picture-contract.ts:96-105 is the list of TRACE kinds ('stall' there is a trace record), not messages: the two
  `bitmapCounts` messages go on the ToRender/FromRender and ToAsset/AssetToMain unions, not there.
- The svg path: the asset worker posts a blob to the window (:399) and gets a bitmap back (:403); the window's own
  createImageBitmap is outside both counters. That is why asset reason 3 includes `+ received`.
