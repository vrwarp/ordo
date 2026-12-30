/** Files: from this computer's store, the hub or the link; and SVGs, which the window draws. */
import type { AssetToMain, PictureTarget } from '@ordo/renderer';
import { createDecoder } from '../decode.ts';
import type { Steps } from '../lanes.ts';
import { PICTURE_MAX_BYTES } from '../picture-head.ts';
import { MissingError, RefusedPicture, UnavailableError, opaqueFiles } from './kept.ts';
import { post, scope, state, store } from './state.ts';

/**
 * How long a read that missed OPFS waits for the link's answer to its `want`: inside the
 * 150 ms picture clock, so a join never turns a would-be hit into a stand-in. No answer (a link without the
 * handler, a restart): the read fetches the file itself.
 */
const JOIN_WAIT_MS = 100;
let wantSeq = 0;
export const wantsOut = new Map<number, (hash: string, stored: boolean) => void>();

/** Whether the fill's download of `hash` has just been stored (false: none in flight, failed, no answer, abort). */
function joinFill(hash: string, signal?: AbortSignal): Promise<boolean> {
  if (!state.linkPort || signal?.aborted) return Promise.resolve(false);
  const n = ++wantSeq;
  return new Promise<boolean>((resolve) => {
    const done = (stored: boolean) => {
      clearTimeout(timer);
      wantsOut.delete(n);
      signal?.removeEventListener('abort', onAbort);
      resolve(stored);
    };
    const onAbort = () => done(false);
    const timer = setTimeout(() => done(false), JOIN_WAIT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    wantsOut.set(n, (h, stored) => done(h === hash && stored));
    post({ t: 'want', hash, n });
  });
}

/**
 * A file from OPFS, else the hub. `signal` aborts the hub read (a B1 picture's cancel or read timeout); `maxBytes`
 * refuses a file the hub says is larger without reading it (cause 'invalid', never retried).
 */
export async function readFile(
  hash: string,
  o: { signal?: AbortSignal; maxBytes?: number } = {},
): Promise<{ blob: Blob; source: 'opfs' | 'network' }> {
  const b = await store.get(hash).catch(() => undefined);
  if (b && b.size > 0) return { blob: b, source: 'opfs' };
  // Not cached yet: if the link's fill is downloading it, wait for that download (one GET).
  if (await joinFill(hash, o.signal)) {
    const j = await store.get(hash).catch(() => undefined);
    if (j && j.size > 0) return { blob: j, source: 'opfs' };
  }
  if (o.signal?.aborted) throw o.signal.reason;
  // Not cached (fill still running, or not this file yet): read through the hub.
  try {
    const res = await fetch(
      `${state.apiPrefix}/files/${hash}${state.token ? `?token=${encodeURIComponent(state.token)}` : ''}`,
      {
        ...(o.signal ? { signal: o.signal } : {}),
      },
    );
    if (res.status === 404 || res.status === 410)
      throw new MissingError(`file ${hash.slice(0, 8)} missing on the hub (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers?.get?.('content-length'));
    if (o.maxBytes && len > o.maxBytes) {
      void res.body?.cancel();
      throw new RefusedPicture(`file ${hash.slice(0, 8)}: too large`);
    }
    return { blob: await res.blob(), source: 'network' };
  } catch (err) {
    if (err instanceof MissingError || err instanceof RefusedPicture) throw err;
    if (o.signal?.aborted) throw o.signal.reason;
    throw new UnavailableError(`file ${hash.slice(0, 8)} unavailable (${(err as Error).message})`);
  }
}

/**
 * The worker's picture decoder (decode.ts): a file read from OPFS or the hub and decoded at its own size
 * (colour profile kept), or a large JPEG only at the part and scale its uses show (crop-aware decode); a
 * target resampled once into an sRGB bitmap of its device size, upscaling included, which the slide copies
 * 1:1 (design/27 §7.1: resampling and colour conversion on every draw cost 4-50 ms per full-slide picture);
 * a source reduced with high quality.
 */
const decoder = createDecoder({
  // Each file's opacity is noted from its first bytes as it is read for decoding (opaque.ts).
  read: async (hash) => {
    const r = await readFile(hash);
    await opaqueFiles.note(hash, r.blob);
    return r;
  },
  createImageBitmap: (...a: unknown[]) =>
    (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
  ImageDecoder: typeof ImageDecoder === 'undefined' ? undefined : ImageDecoder,
  rasterSvg: svgFromWindow,
});

/** How long the window may take to draw an SVG for this worker before the decode fails. */
const SVG_WINDOW_MS = 15_000;
let svgSeq = 0;
const svgWaits = new Map<
  number,
  { resolve: (b: ImageBitmap) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
>();

/**
 * Ask the output's window to draw an SVG (decode.ts `rasterSvg`, design/14 "Pictures"): this worker cannot
 * decode one. The answer arrives as a `svgRaster` message on this worker's own port from the window.
 */
function svgFromWindow(hash: string, blob: Blob): Promise<ImageBitmap> {
  const id = ++svgSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      svgWaits.delete(id);
      reject(new Error('the window did not draw it in time'));
    }, SVG_WINDOW_MS);
    svgWaits.set(id, { resolve, reject, timer });
    scope.postMessage({ t: 'svgRaster', id, hash, blob } satisfies AssetToMain);
  });
}

/** The window's answer to `svgFromWindow`. */
export function onSvgRaster(m: { id: number; bitmap?: ImageBitmap; error?: string }): void {
  state.bitmaps.received(m.bitmap);
  const w = svgWaits.get(m.id);
  if (!w) {
    m.bitmap?.close();
    return;
  }
  svgWaits.delete(m.id);
  clearTimeout(w.timer);
  if (m.bitmap) w.resolve(m.bitmap);
  else w.reject(new Error(m.error ?? 'the window could not draw it'));
}

/** The decoder as a job uses it: each whole-file decode within the lanes' bound on decodes at once. */
export function jobDecoder(steps: Steps): typeof decoder {
  return {
    ...decoder,
    decode: (hash, want) => steps.decode(() => decoder.decode(hash, want)),
    // Track H (H2): a large target prepared in the prepare worker while the window gave this worker a channel to it
    // (the switch on) and it answers; the file is read here (OPFS or the hub, its opacity noted, as for a decode).
    // Sent with the job's rank: the worker runs requests in rank order, and a live job's goes only to an idle worker
    // (else it is prepared here, at its own rank in the lanes, as 0.14.0: review live-1).
    ...(state.away?.usable
      ? {
          prepareAway: (hash: string, t: PictureTarget) =>
            state.away?.usable
              ? state.away.request(
                  readFile(hash, { maxBytes: PICTURE_MAX_BYTES }).then(async (r) => {
                    await opaqueFiles.note(hash, r.blob);
                    return r.blob;
                  }),
                  t,
                  steps.rank,
                )
              : undefined,
        }
      : {}),
  };
}
