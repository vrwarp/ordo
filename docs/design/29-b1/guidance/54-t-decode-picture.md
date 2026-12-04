# 54 - TICKET: asset.worker.ts decodePicture / deliver (scale, resize, opaque, header check, abort, gen)

Read at origin/claude/gallant-cray-w126y8. Builds on guidance 2 (1.2 scale/resize, 1.7 read timeout and abort,
1.9 old-generation content), 11 A3 (check before decode), 12 (memory). Not verified by running anything.

## What the branch does today (facts)

- `apps/output/src/asset.worker.ts:231-279` `decodePicture`: `readFile(job.hash)` (255), `steps.check()` (256),
  `steps.decode(() => createImageBitmap(blob))` (257-260). No size, type or header check; no resize; no signal.
- `:293-304` `deliver`: posts `{t:'content', layer, key, kind: SRC_BITMAP, bitmap, cueIndex}`. It sets NO `scale`,
  NO `opaque`, NO `gen`, although `AssetToRender.scale` and `.opaque` exist (packages/renderer/src/messages.ts:90-96).
  So at a 3840 window a 1920 picture covers a quarter of the frame, and it is blended, not drawn opaque.
- `:341-357` `readFile`: `fetch` with no `signal`, `await res.blob()` with no length check. A cancelled picture job
  (`lanes.cancel`, lanes.ts:212-243) only throws `Cancelled` at the next `check()`/`decode`, i.e. after the whole
  read: the one picture slot (PICTURE_DECODES = 1, :191) stays busy behind a slow hub read during a GO.
- `picture-decode.ts:318-322` checks the real bitmap size only after the decode; `:129-135` checks the claimed `w/h`.
- `AssetToRender` (messages.ts:79-) has no `gen`. `PictureJob.gen` exists (picture-contract.ts:88).

## Changes, in order

### C1. New pure module `apps/output/src/picture-head.ts` (no dependencies; do first)

```ts
export const PICTURE_MAX_BYTES = 32 * 1024 * 1024; // the hub PUT cap (guidance 11 A3); import the hub's constant if one is shared
export const PICTURE_HEAD_BYTES = 64; // enough for PNG IHDR and the WebP VP8/VP8L/VP8X header
export type PictureHead = {
  type: 'png' | 'webp';
  width: number;
  height: number;
  alpha: boolean;
  animated: boolean;
};
/** Null: neither a PNG nor a WebP, or a header too short to read. */
export function pictureHead(b: Uint8Array): PictureHead | null;
```

- PNG: bytes 0-7 = 89 50 4E 47 0D 0A 1A 0A, bytes 12-15 = "IHDR"; width = BE u32 at 16, height = BE u32 at 20,
  colour type at 25; alpha = type 4 or 6 (type 3/0/2 with tRNS: report alpha true only if `opaqueImage` from
  opaque.ts says not opaque; simplest: `alpha: !opaqueImage(head)` using the 64 KiB head already read there).
- WebP: "RIFF" at 0, "WEBP" at 8; chunk tag at 12:
  - "VP8 ": start code 9D 01 2A at 23-25; width = LE u16 at 26 & 0x3fff, height = LE u16 at 28 & 0x3fff; alpha false.
  - "VP8L": byte 20 = 0x2F; bits = LE u32 at 21; width = (bits & 0x3fff) + 1; height = ((bits >> 14) & 0x3fff) + 1;
    alpha = (bits >> 28) & 1.
  - "VP8X": flags at 20 (0x10 alpha, 0x02 animation); width = LE u24 at 24 + 1; height = LE u24 at 27 + 1.
- `export function refusePicture(size: number, head: PictureHead | null): string | null` returns the reason:
  size 0 or > PICTURE_MAX_BYTES -> 'too large'; head null -> 'not a PNG or WebP'; animated -> 'animated';
  width > PICTURE_MAX_WIDTH or height > PICTURE_MAX_HEIGHT -> 'larger than 1920x1080'; else null.

### C2. `readFile` takes a signal and a byte cap (asset.worker.ts:341-357)

```ts
async function readFile(hash: string, o: { signal?: AbortSignal; maxBytes?: number } = {}) {
  const b = await store.get(hash).catch(() => undefined);
  if (b && b.size > 0) return { blob: b, source: 'opfs' as const };
  try {
    const res = await fetch(url, { signal: o.signal });
    ...404/410 -> MissingError as now...
    const len = Number(res.headers.get('content-length'));
    if (o.maxBytes && len > o.maxBytes) { void res.body?.cancel(); throw new TooLargeError(...); }
    return { blob: await res.blob(), source: 'network' };
  } catch (err) {
    if (err instanceof MissingError || err instanceof TooLargeError) throw err;
    if (o.signal?.aborted) throw o.signal.reason instanceof Cancelled ? o.signal.reason : new UnavailableError('read timed out');
    throw new UnavailableError(...as now...);
  }
}
```
`class TooLargeError extends Error {}` (NOT an UnavailableError: cause must be 'invalid', never retried).
All other callers (156, 369, 622) pass nothing and are unchanged. `store.get` (OPFS) cannot be aborted; it is local
and fast; `steps.check()` after it stays.

### C3. Lanes: a cancel hook (apps/output/src/lanes.ts, LaneJob :84-102, cancel :212-243)

Add `LaneJob.onCancel?: () => void`, called once in `Lanes.cancel` where a queued entry is marked (:221) and where a
running one is marked (:228-229), in a try/catch. Nothing else changes. (Alternative without touching lanes: poll
`run.cancelled` on a timer; rejected, a timer on the hot path.)

### C4. `decodePicture` (asset.worker.ts:231-279), full replacement of the `run` body

```ts
const PICTURE_READ_TIMEOUT_MS = 2000; // owner/engineering value: confirm with guidance 2 item 1.7 / 6-timing
const abort = new AbortController();
lanes.push({ ..., onCancel: () => abort.abort(new Cancelled()),
  run: async (steps) => {
    let decodeStartAt: number | undefined;
    const timer = setTimeout(() => abort.abort(new UnavailableError('picture read timed out')), PICTURE_READ_TIMEOUT_MS);
    try {
      const { blob } = await readFile(job.hash, { signal: abort.signal, maxBytes: PICTURE_MAX_BYTES });
      clearTimeout(timer);
      steps.check();
      const headBytes = new Uint8Array(await blob.slice(0, PICTURE_HEAD_BYTES).arrayBuffer());
      const head = pictureHead(headBytes);
      const why = refusePicture(blob.size, head);
      if (why) throw new InvalidPicture(`picture ${job.hash.slice(0, 8)}: ${why}`);   // cause 'invalid'
      await opaqueFiles.note(job.hash, blob);                                          // header only, opaque.ts:49
      steps.check();
      // Resize below 1920 in the decode itself; never upscale here (the render worker does, `scale`).
      const k = Math.min(1, width / LOGICAL_WIDTH);
      const opts: ImageBitmapOptions | undefined = k < 1
        ? { resizeWidth: Math.max(1, Math.round(head!.width * k)), resizeHeight: Math.max(1, Math.round(head!.height * k)), resizeQuality: 'high' }
        : undefined;
      const bitmap = await steps.decode(() => { decodeStartAt = monoNow(); return createImageBitmap(blob, opts); });
      tell({ ok: true, bitmap, decodeStartAt: decodeStartAt!, decodeEndAt: monoNow(), bytes: blob.size });
    } catch (err) { ...as now; add: err is Cancelled OR abort.signal.reason instanceof Cancelled -> cancelled... }
    finally { clearTimeout(timer); }
  } });
```
Notes: the timeout covers the READ only (a decode cannot be aborted; its bound is the header check: at most
1920x1080 pixels). A too-large size reported 'refused' rather than 'error' is a contract choice: keep
`outcome:'error', cause:'invalid'` unless guidance 7/21 (contract freeze) says 'refused' for a real size above the cap;
if 'refused', add `refused?: true` to `DecodeResult` failure and map it in `settlePicture` (picture-decode.ts:303-313).
The post-decode check at picture-decode.ts:318-322 STAYS (defence in depth: a header that lies).

### C5. `deliver` (asset.worker.ts:293-304): scale, opaque, gen

```ts
deliver: (job, bitmap) => {
  if (!port) throw new UnavailableError('render port not connected');
  const scale = width / LOGICAL_WIDTH >= 1 ? width / LOGICAL_WIDTH : width / bitmap.width; // 1 after a resize, bar rounding
  const s = Math.abs(scale - 1) < 1e-6 ? 1 : scale;
  const msg: AssetToRender = {
    t: 'content',
    layer: job.layer,
    key: job.key,
    kind: SRC_BITMAP,
    bitmap,
    cueIndex: job.cue,
    gen: job.gen,
    ...(s !== 1 ? { scale: s } : {}),
    ...(opaqueFiles.opaque(job.hash) && bitmap.width * s >= width - 1e-6 && bitmap.height * s >= height - 1e-6
      ? { opaque: true }
      : {}),
  };
  port.postMessage(msg, [bitmap]);
};
```

- `scale` = window width / 1920 (owner rule): 3840 -> 2, 2560 -> 1.3333, 1920 -> absent, 1280 -> absent (the bitmap
  was resized to 1280x720). Use the worker's `width` (init, :127), the same variable `coversFrame` reads.
- `coversFrame(scale, w, h)` is the existing helper used at :1323; check its argument meaning there before reuse
  (there `scale` is device px per logical px). If it does not fit, inline: `bitmap.width * s >= width && bitmap.height * s >= height`.
  A non-16:9 window (e.g. 1920x1200): 1080 * 1 < 1200 -> NOT opaque, and the layer under shows in the bars; correct.
- `opaque` must be false when the header was never noted (OpaqueFiles LRU of 4096 evicted): `opaque()` returns false
  then; safe side.

### C6. `gen` on content (packages/renderer/src/messages.ts:79-96, render side)

Add `/** B1 picture: the link generation of its job; content of an older generation is closed, not stacked. */ gen?: number;`
to `AssetToRender`. Render worker: where it takes `content` from the asset port, `if (m.gen !== undefined && m.gen < currentGen) { m.bitmap.close(); return; }`
(currentGen = the generation the link last sent the render worker; if the render worker has none today, this ticket
only ADDS the field and the drop lands with guidance 2 item 1.9's render change; say so in the PR). Slide jobs keep
answering `gen` in `done` (:1487), unchanged.

## Tests (red first)

### Unit: new `apps/output/src/picture-head.test.ts`

1. `reads width, height and alpha from a PNG IHDR` - bytes built by hand (RGB 1920x1080 -> alpha false; RGBA -> true).
   Mutation: read width at offset 20 -> red.
2. `reads VP8, VP8L and VP8X WebP headers` - three hand-built heads, incl. 1920x1080 VP8L with alpha bit and VP8X with
   animation flag. Mutation: drop the `+ 1` -> red (1919).
3. `refuses: empty, 33 MiB, a JPEG, an MP4, an animated WebP, 1921x1080, 1920x1081; accepts 1920x1080 and 1280x720`
   (`it.each`). Mutation: `>` to `>=` on width -> the 1920 row turns red.
4. `a header cut short is null, never a throw` - every prefix length 0..63 of a valid head. Mutation: remove the length guard.

### Unit: `apps/output/src/asset.worker.test.ts` (harness :253-272 already stubs self, fetch, OffscreenCanvas)

New `describe('asset worker: B1 picture jobs (decodePicture, deliver)')`; stub `createImageBitmap` with a spy that
records `(blob, opts)` and returns `{width: opts?.resizeWidth ?? 1920, height: opts?.resizeHeight ?? 1080, close: vi.fn()}`;
send `init` with the width under test, then a `PictureJob` on the link port.
5. `it.each` sender table (guidance 2 test 2): window 3840x2160 -> content.scale 2, no resize opts; 2560x1440 ->
scale 4/3; 1920x1080 -> scale absent, opts undefined; 1280x720 -> opts {resizeWidth 1280, resizeHeight 720}, scale
absent; 1366x768 -> resize 1366x768, scale absent. Mutation: delete `scale` from deliver -> rows 1-2 red; delete
opts -> rows 4-5 red.
6. `an opaque PNG covering the frame is marked opaque; one with alpha, or a 1920x1200 window, is not`. Mutation:
always `opaque: true` -> red.
7. `a file that is not a PNG or WebP is never handed to createImageBitmap` - OPFS/fetch returns JPEG bytes; expect
spy not called, report `{t:'picture', outcome:'error', cause:'invalid'}`. Same for a PNG whose IHDR says 4000x3000
and for content-length 100 MiB (expect `res.blob` not called). Mutation: move the check after the decode -> red.
8. `a cancelled picture job aborts its hub read` - fetch stub returns a promise that rejects with AbortError when
`init.signal` aborts and otherwise never settles; send the job, then `cancel` its key; expect signal.aborted, no
`picture` report, no content, and a SECOND picture job sent after starts its read (the slot is free). Mutation:
drop `signal` from fetch -> the second job never starts -> red.
9. `a hub read longer than the timeout reports unavailable and frees the slot` - `vi.useFakeTimers()`, same hanging
fetch, advance PICTURE_READ_TIMEOUT_MS; expect `outcome:'error', cause:'unavailable'` once. Mutation: remove setTimeout.
10. `content carries the job's generation` - job.gen 7 -> content.gen 7. Mutation: drop the field.
11. `lanes.test.ts`: `cancel calls onCancel once for a queued and for a running job, and a throwing hook does not stop the cancel`.

### Browser: `apps/output/src/asset.lanes.browser.test.ts` (+ page util asset.lanes.page.test-util.ts)

12. `a B1 picture at 3840 arrives 1920 wide with scale 2 and opaque; at 1280 it arrives 1280x720` - real worker,
    a generated opaque 1920x1080 PNG in OPFS (canvas.convertToBlob), a fake render port collecting `content`;
    assert bitmap.width/height, scale, opaque; draw the 1280 one to a canvas and compare a centre and four corner
    pixels with the source colour (resize kept the whole picture, no crop). Mutation: `resizeHeight` from job width -> red.
13. `a 4000x3000 PNG named by a picture job is refused undecoded` - assert the `picture` report is an error and that
    it comes back in under ~50 ms of worker time (no decode span: `decodeStartAt` absent). Mutation: remove C4 check
    -> `decodeStartAt` present -> red.

## Order and dependencies

1. C1 + tests 1-4 (no dependencies; can go in parallel with anything).
2. C3 + test 11 (lanes only).
3. C2 + C4 + tests 7-9, 13 (needs C1, C3).
4. C5 + tests 5, 6, 12 (needs C4's resize; render worker must already honour `scale`/`opaque` for SRC_BITMAP: guidance 2 1.3, 13).
5. C6 + test 10 (messages.ts is a frozen contract: guidance 21; the field is optional, so additive).
   Open points for the orchestrator: the timeout value (2000 ms proposed), 'refused' vs 'error/invalid' for a real
   size above the cap, and where the render worker learns the current generation.

## Checked after the first draft (corrections)

- `coversFrame(scale, width, height)` (packages/renderer/src/sprite.ts:642) assumes a 1920x1080 LOGICAL frame at
  device-px-per-logical-px `scale`; it does not take the bitmap's size. Do NOT reuse it in `deliver`: a picture row
  smaller than 1920x1080 (the cap is a maximum, not an exact size, in the worker) would be called opaque while it
  covers part of the frame. Use the inline bitmap test in the C5 snippet (`height` is the worker's, :128).
- `width` is set from `init` at asset.worker.ts:1743; a window resize that re-inits changes it. A picture decoded
  before the resize was sent with the old scale: the link must re-ask (guidance 2 item 1.2/1.12); add row to test 5:
  `init` 1920 -> job A; `init` 3840 -> job B: A has no scale, B has scale 2.
- Cancel arrives at :1692-1694: `pictures.cancel(keys)` then `lanes.cancel(keys)`. So the `onCancel` hook (C3) fires
  from the second call for a RUNNING read. Without touching lanes.ts the same abort can be wired in
  `PictureQueue.cancel` (picture-decode.ts:150) via a new optional `Run.onCancel`/`host.abort(key)`; the lanes hook
  is smaller (one field, two call sites) and is my recommendation.
- render.worker.ts uses `gen` only for `vframe` (:212): it has NO content generation today. C6 in this ticket is the
  field plus the sender; the drop-and-close of older content needs the render worker to be told the generation
  (a `gen` on `flip`/`content` from the link, or `watch` mirrored to render). Until then test 10 is the only C6 test;
  the render-side test (`content of generation n-1 arriving after generation n is closed and not stacked`, in
  render-side.contract.test.ts, mutation: remove the comparison) belongs to that follow-up.
- `OpaqueFiles.note` reads 64 KiB of the blob (opaque.ts:49-52); C4 reads 64 bytes first. Read the 64 KiB head once
  and pass it to both (`pictureHead(head)`, and add `OpaqueFiles.noteHead(hash, head)`), one slice on the GO path.
- `InvalidPicture`: a plain `class InvalidPicture extends Error {}` next to `UnavailableError` (:337); the existing
  catch (:262-275) already maps anything that is not Missing/Unavailable to cause 'invalid'. `TooLargeError` can be
  the same class.
