/** The picture jobs: their decode, and the fallbacks that stand in for them (picture-decode.ts). */
import { type AssetJob, type AssetToRender, SRC_BITMAP, rasterSlide } from '@ordo/renderer';
import { pictureAspectOk, pictureDecodeSize, pictureFits, pictureScale } from '@ordo/renderer/stacks.ts';
import { LOGICAL_WIDTH, standInSlide } from '@ordo/domain';
import { Cancelled, RANK, type Steps } from '../lanes.ts';
import {
  isLiveRank,
  monoNow,
  PICTURE_MAX_WIDTH,
  type PictureJob,
  SLICE_CAP_MS,
} from '../picture-contract.ts';
import { standInContext } from '../standin-canvas.ts';
import {
  type CompositeResult,
  type DecodeResult,
  type FallbackJob,
  PictureQueue,
  type Run,
  type StandInResult,
} from '../picture-decode.ts';
import { PICTURE_MAX_BYTES, pictureHead, refusePicture } from '../picture-head.ts';
import { OPAQUE_HEAD_BYTES, opaqueImage } from '../opaque.ts';
import { readFile } from './files.ts';
import {
  MissingError,
  NO_IMAGES,
  RefusedPicture,
  UnavailableError,
  compositeOf,
  fallbackIds,
  letCompositeFileGo,
  opaquePictures,
} from './kept.ts';
import { block, decodePoolOf, lanes } from './lanes.ts';
import { postError, run } from './run.ts';
import { post, state } from './state.ts';
import { rankOf } from './waits.ts';

/**
 * The longest a picture's hub read may take before its job reports 'unavailable' and frees the picture slot (an
 * engineering value: a GO's picture is useless after its 150 ms first draw, the fallback covers it;
 * 2 s keeps a slow NAS read of a 1920 picture). OPFS reads are local and not timed.
 */
const PICTURE_READ_TIMEOUT_MS = 2000;

/**
 * Read and decode a B1 picture (ADR 0017 Decision 1): a 1920 PNG or WebP the link knows is in its cache,
 * read from OPFS (or the hub while the fill runs, aborted by a cancel or after PICTURE_READ_TIMEOUT_MS), its header
 * checked BEFORE the decode (`refusePicture`: never a decode of a file too large, animated, not a picture, or not of
 * the window's aspect), decoded in the picture pool at most at the window's size (a narrower window gets a bitmap
 * resized in the decode; on a wider one the render worker scales the 1920 copy to the window once, on receipt, by
 * `deliver`'s `scale`: O28). The queue checks the decoded size again (a header that lies).
 */
function decodePicture(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  let told = false;
  const tell = (r: DecodeResult<ImageBitmap>) => {
    if (told) {
      if (r.ok) r.bitmap.close();
      return;
    }
    told = true;
    settled(r);
  };
  const abort = new AbortController();
  let go = false;
  const w = state.width;
  const h = state.height;
  lanes.push({
    key: job.key,
    chain: 'picture',
    rank: isLiveRank(job.rank) ? RANK.live : RANK.armed,
    decodePool: decodePoolOf(job),
    // Q151: cancelled, its read or decode runs on, but holds neither the picture chain nor the pool's permit.
    letGo: true,
    started: () => {
      go = run.started();
    },
    onCancel: () => abort.abort(new Cancelled()),
    // Always settled, also when the lanes dropped it unstarted (cancelled while it queued): the queue's entry ends
    // then, so it holds no slot and no live count for ever (GateFix13). A run that ran has told already (a no-op).
    settled: () => tell({ ok: false, cancelled: true }),
    run: async (steps) => {
      if (!go) return;
      let decodeStartAt: number | undefined;
      const timer = setTimeout(
        () => abort.abort(new UnavailableError('image read timed out')),
        PICTURE_READ_TIMEOUT_MS,
      );
      try {
        const { blob } = await readFile(job.hash, { signal: abort.signal, maxBytes: PICTURE_MAX_BYTES });
        clearTimeout(timer);
        pictures.progress(job.key); // a read settle is a work event
        steps.check();
        const head = new Uint8Array(await blob.slice(0, OPAQUE_HEAD_BYTES).arrayBuffer());
        const ph = pictureHead(head);
        const why =
          refusePicture(blob.size, ph) ??
          (ph && !pictureAspectOk(ph.width, ph.height, w, h) ? 'not the window aspect' : null);
        if (why) throw new RefusedPicture(`image ${job.hash.slice(0, 8)}: ${why}`);
        steps.check();
        // Never above the window: a narrower window decodes at exactly its own size (the aspect check allows one
        // pixel, so the bitmap fits and covers the frame the render worker checks); never upscaled here.
        const ds = pictureDecodeSize(ph!.width, ph!.height, w, h);
        const opts: ImageBitmapOptions | undefined = ds
          ? { resizeWidth: ds.w, resizeHeight: ds.h, resizeQuality: 'high' }
          : undefined;
        const bitmap = await steps.decode(() => {
          decodeStartAt = monoNow();
          return createImageBitmap(blob, opts);
        });
        opaquePictures.set(bitmap, opaqueImage(head));
        tell({ ok: true, bitmap, decodeStartAt: decodeStartAt!, decodeEndAt: monoNow(), bytes: blob.size });
      } catch (err) {
        const reason = abort.signal.aborted ? abort.signal.reason : undefined;
        if (err instanceof Cancelled || reason instanceof Cancelled) tell({ ok: false, cancelled: true });
        else {
          const e = reason instanceof UnavailableError ? reason : err;
          tell({
            ok: false,
            error: (e as Error).message ?? String(e),
            cause:
              e instanceof MissingError
                ? 'missing'
                : e instanceof UnavailableError
                  ? 'unavailable'
                  : 'invalid',
            ...(e instanceof RefusedPicture ? { refused: true as const } : {}),
            ...(decodeStartAt !== undefined ? { decodeStartAt, decodeEndAt: monoNow() } : {}),
          });
        }
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

/** A stand-in's own canvas (Q129 a): never the shared `canvas`, which a fallback's draw may hold. */
let standInCanvas: OffscreenCanvas | null = null;

/**
 * Draw a B1 stand-in (Q129 a): the slide with text and colours only (`standInSlide`: no photo, no unit,
 * no WordArt bend), at most 1920 wide (on a wider window the render worker scales it once, on receipt, by `scale`:
 * O28), on its OWN canvas in ONE slice (no await inside), so a fallback's half-drawn frame on the shared canvas is
 * never touched. A slide that shows no text draws nothing ('empty', Q131 a). The slide's text never reaches a span, a report or an error.
 */
async function runStandIn(
  job: Extract<AssetJob, { kind: 'slide' }>,
  steps: Steps,
): Promise<StandInResult<ImageBitmap>> {
  const w = Math.min(state.width, PICTURE_MAX_WIDTH);
  const f = w / state.width;
  const h = Math.max(1, Math.round(state.height * f));
  const scale = w / LOGICAL_WIDTH;
  return steps.slice(() => {
    const drawStartAt = monoNow();
    const { slide, empty } = standInSlide(job.slide);
    if (empty) return { ok: true as const, empty: true as const, drawStartAt, drawEndAt: monoNow() };
    if (!standInCanvas) standInCanvas = new OffscreenCanvas(w, h);
    if (standInCanvas.width !== w || standInCanvas.height !== h) {
      standInCanvas.width = w;
      standInCanvas.height = h;
    }
    // d/svc item 3 (`STANDIN_CPU_CANVAS_ON`, `?standin=gpu` off): CPU-backed, as the shared surface.
    const c = standInContext(standInCanvas, state.drawing);
    if (!c) throw new Error('2D context unavailable');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    rasterSlide(c, slide, job.look, scale, NO_IMAGES, {
      isSong: job.isSong,
      presentationKind: job.presentationKind,
    });
    const bitmap = standInCanvas.transferToImageBitmap();
    return { ok: true as const, bitmap, drawStartAt, drawEndAt: monoNow() };
  }, 'standin');
}

/** A picture decode with the chaos hooks applied (none outside test mode): a delay before it, or a failure. */
function chaosDecode(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  const d = state.chaos.pictureDelay;
  if (d && d.stage === 'decode' && d.ms > 0) {
    const ms = d.ms;
    // A cancel during the delay reaches no lane job yet (the decode is not pushed): it ends here, never started,
    // as the lanes drop a queued job. The delay models a slow job, not one that outlives its cancel.
    setTimeout(
      () => (run.cancelled ? settled({ ok: false, cancelled: true }) : decodeOrFail(job, run, settled)),
      ms,
    );
    return;
  }
  if (d && d.stage === 'run' && d.ms > 0) {
    // Started, then held: a decode that runs and makes no progress (O15: the watchdog counts only started jobs).
    // Not started (overtaken): the decode takes its own path at once.
    if (!run.started()) decodeOrFail(job, run, settled);
    else setTimeout(() => decodeOrFail(job, run, settled), d.ms);
    return;
  }
  decodeOrFail(job, run, settled);
}

function decodeOrFail(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  const f = state.chaos.pictureFail;
  if (!f || (f.key !== '*' && f.key !== job.key)) {
    decodePicture(job, run, settled);
    return;
  }
  const t0 = monoNow();
  const atMs = f.atMs;
  decodePicture(job, run, (r) => {
    if (!r.ok) return settled(r);
    r.bitmap.close();
    setTimeout(
      () =>
        settled({
          ok: false,
          error: 'chaos: image failed',
          cause: 'invalid',
          decodeStartAt: r.decodeStartAt,
          decodeEndAt: monoNow(),
        }),
      Math.max(0, t0 + atMs - monoNow()),
    );
  });
}

/** Post a content message to the renderer (closing the bitmap when no render port is there any more). */
function toRender(msg: AssetToRender, bitmap: ImageBitmap): void {
  if (!state.port) {
    bitmap.close();
    return;
  }
  state.bitmaps.transferred([bitmap]);
  state.port.postMessage(msg, [bitmap]);
}

/**
 * The B1 picture path (picture-decode.ts): picture jobs and the fallbacks that stand in for them, by rank, with the
 * heartbeat and spans to the link once it sends `watch`.
 */
export const pictures = new PictureQueue<ImageBitmap>({
  now: monoNow,
  every: (ms, fn) => {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
  after: (ms, fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
  post: (m) => post(m),
  decode: chaosDecode,
  deliver: (job, bitmap, role) => {
    if (!state.port) throw new UnavailableError('render port not connected');
    // A 1920 picture on a wider window is scaled to it once by the render worker (window width / 1920, O28); a
    // narrower window got a bitmap decoded at its own size (scale 1). Opaque only when its file says so and it covers
    // the frame.
    // The scale keeps the drawn rect inside the frame (pictureFits, the render worker's check).
    const s = pictureScale(bitmap.width, bitmap.height, state.width, state.height);
    const opaque =
      opaquePictures.get(bitmap) === true &&
      pictureFits(bitmap.width, bitmap.height, 0, 0, s, true, state.width, state.height);
    const msg: AssetToRender = {
      t: 'content',
      layer: job.layer,
      key: job.key,
      kind: SRC_BITMAP,
      bitmap,
      cueIndex: job.cue,
      what: 'picture',
      job: job.job,
      gen: job.gen,
      ...(role ? { role } : {}),
      ...(s !== 1 ? { scale: s } : {}),
      ...(opaque ? { opaque: true } : {}),
    };
    // Test mode's 'deliver' delay holds the finished picture before the renderer gets it (no cancel reaches it).
    const d = state.chaos.pictureDelay;
    if (d && d.stage === 'deliver' && d.ms > 0) setTimeout(() => toRender(msg, bitmap), d.ms);
    else {
      state.bitmaps.transferred([bitmap]);
      state.port.postMessage(msg, [bitmap]);
    }
  },
  fallback: (job, role, ids, r, settled) => {
    // A live slide job in its layer's chain, as main draws a jump: it answers 'done' (with its generation and job).
    fallbackIds.set(job, ids);
    let go = false;
    // Test mode's fallback delay models a SLOW slide draw, not a hung one: a work event each slice (SLICE_CAP_MS,
    // as the lanes' slice ends) while it is held, so the watchdog's HUNG (no progress for 400 ms) does not judge
    // it. A cancel during it ends the job unstarted (as the lanes drop a queued one).
    const push = (x: Parameters<typeof lanes.push>[0]) => {
      const ms = state.chaos.fallbackDelay;
      if (!ms) return lanes.push(x);
      const slices = setInterval(() => pictures.progress(job.key), SLICE_CAP_MS);
      setTimeout(() => {
        clearInterval(slices);
        if (r.cancelled) settled();
        else lanes.push(x);
      }, ms);
    };
    push({
      key: job.key,
      chain: `layer ${job.layer}`,
      rank: rankOf(job, role),
      gate: state.fonts$,
      started: () => {
        go = r.started();
      },
      // Always settled, also when the lanes dropped it before it started (cancelled at its fonts gate or behind its
      // layer's running job): else the queue's entry keeps the one fallback slot and no later fallback ever starts
      // (gate epoch 13, arm J: a GO's fallback cancelled by its picture's flip while its lane waited). A job that
      // gave its slot back (`started()` false) is already waiting again: the queue ignores this settle (GateFix13).
      settled: () => settled(),
      // Test mode's fallback failure (S7d): the draw fails as a failed slide draw does, reported to the link (O12).
      run: (steps) => {
        if (!go) return Promise.resolve();
        if (!state.chaos.fallbackFail) return run(job, steps, role);
        postError(job, new Error('chaos: fallback failed'));
        return Promise.resolve();
      },
    });
  },
  standIn: (job, meta, r, settled) => {
    // Its own chain (never behind the layer's fallback) and, when live, ahead of every live chain: it runs at the
    // fallback's next slice boundary. It waits for the fonts sent before it, as every text draw.
    let go = false;
    let told = false;
    const tell = (x: StandInResult<ImageBitmap>) => {
      if (told) {
        if (x.ok && 'bitmap' in x) x.bitmap.close();
        return;
      }
      told = true;
      settled(x);
    };
    lanes.push({
      key: meta.key,
      chain: `standin ${meta.layer}`,
      rank: meta.role === 'live' ? RANK.props : RANK.armed,
      gate: state.fonts$,
      started: () => {
        go = r.started();
      },
      // Always settled, also when the lanes dropped it unstarted: else it keeps the stand-in slot (GateFix13).
      settled: () => tell({ ok: false, cancelled: true }),
      run: async (steps) => {
        if (!go) return;
        try {
          tell(await runStandIn(job, steps));
        } catch (err) {
          if (err instanceof Cancelled) tell({ ok: false, cancelled: true });
          else tell({ ok: false, error: (err as Error).name || 'Error' });
        }
      },
    });
  },
  composite: (job, r, settled) => {
    // B2 (ADR 0018): the live set over the picture file, drawn by the slide path in the picture chain (beside a
    // fallback, never behind it), its content sent or dropped by the queue (`compositeOf`), never by `deliver`.
    // B3 (plan §4.2 fix 5): the draw job's `fontScope` (link-core `pictureFor`) rides along, so the slide path's draw
    // turn runs the composite inside `withFontScope`, as it runs the slide's fallback.
    const slideJob: FallbackJob = { ...job.draw!, key: job.key, layer: job.layer, cueIndex: job.cue };
    let go = false;
    let told = false;
    let startAt = 0;
    const tell = (x: CompositeResult) => {
      if (told) {
        if (x.ok) x.drop();
        return;
      }
      told = true;
      settled(x);
    };
    compositeOf.set(slideJob, {
      gen: job.gen,
      job: job.job,
      sink: (msg, list) =>
        tell({
          ok: true,
          drawStartAt: startAt,
          drawEndAt: monoNow(),
          send: (role) => {
            if (!state.port) throw new UnavailableError('render port not connected');
            msg.role = role;
            state.bitmaps.transferred(list);
            state.port.postMessage(msg, list);
          },
          drop: () => {
            for (const b of list) b.close();
          },
        }),
      fail: (err) =>
        tell({
          ok: false,
          // The name of the failure only: never the slide's text.
          error: (err as Error)?.name || 'Error',
          cause:
            err instanceof MissingError
              ? 'missing'
              : err instanceof UnavailableError
                ? 'unavailable'
                : 'invalid',
        }),
    });
    const push = () =>
      lanes.push({
        key: job.key,
        chain: 'picture',
        rank: isLiveRank(job.rank) ? RANK.live : RANK.armed,
        gate: state.fonts$,
        started: () => {
          go = r.started();
          if (go) startAt = monoNow();
        },
        // Always settled, also when the lanes dropped it unstarted (GateFix13): it holds no slot for ever.
        settled: () => tell({ ok: false, cancelled: true }),
        run: async (steps) => {
          if (!go) return;
          try {
            await run(slideJob, steps, job.role === 'live' ? 'live' : 'armed');
          } finally {
            // The picture file is drawn into the composite (the content the screen holds): its decoded bitmap, at the
            // window's size (33 MB at 3840), is let go rather than kept in the cache beside it (arm N at 3840 held
            // eight). A composite made again (a late clip slot, a new generation) decodes it again. A file another
            // slide's picture shares (`pictureShared`: a reveal's steps, a song over one still) is kept for the next
            // composite instead, one such file at most: N steps decode it once (perf-2).
            letCompositeFileGo(job.hash, slideJob.pictureShared === true);
          }
          // Not drawn (cancelled at a slice boundary): nothing to send.
          tell({ ok: false, cancelled: true });
        },
      });
    // Test mode's 'decode' delay (the arms' forced window, a slow picture): a composite is pushed that much later, as a
    // B1 picture's decode is (`chaosDecode`); a cancel meanwhile ends it unstarted. None outside test mode.
    const d = state.chaos.pictureDelay;
    if (d && d.stage === 'decode' && d.ms > 0)
      setTimeout(() => (r.cancelled ? tell({ ok: false, cancelled: true }) : push()), d.ms);
    else push();
  },
  deliverStandIn: (_job, meta, bitmap) => {
    if (!state.port) throw new UnavailableError('render port not connected');
    const s = pictureScale(bitmap.width, bitmap.height, state.width, state.height);
    const msg: AssetToRender = {
      t: 'content',
      layer: meta.layer,
      key: meta.key,
      kind: SRC_BITMAP,
      bitmap,
      cueIndex: meta.cue,
      standIn: { cue: meta.cue },
      what: 'standin',
      job: meta.job,
      gen: meta.gen,
      ...(s !== 1 ? { scale: s } : {}),
    };
    state.bitmaps.transferred([bitmap]);
    state.port.postMessage(msg, [bitmap]);
  },
  block,
});
