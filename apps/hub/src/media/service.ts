import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { CountdownSpec, FileRef, GeneratedSpec, Media, MediaTrim } from '@ordo/domain';
import {
  isSvgMime,
  newId,
  pngSize,
  SVG_DEFAULT_SIZE,
  SVG_HEAD_BYTES,
  svgIntrinsicSize,
  svgRasterProblem,
  svgRasterSizeFor,
} from '@ordo/domain';
import type { Logger } from 'pino';
import type { HubConfig } from '../config.ts';
import { errorMessage, gone, HttpError } from '../errors.ts';
import type { Job } from '@ordo/protocol';
import type { JobCtx, JobQueue } from '../jobs.ts';
import type { Library } from '../library.ts';
import { lightToolPace } from '../pacing.ts';
import { writeTx } from '../db.ts';
import { extensionAgrees, extOf, hashFile, readHead, type Sniffed, sniff, type Store } from '../store.ts';
import {
  canRemuxH264,
  downscaleImage,
  firstFramePng,
  gifInfo,
  measureLoudness,
  poster,
  probe,
  remuxH264,
  transcodeAudio,
  transcodeH264,
  transcodeVp9Alpha,
} from './ffmpeg.ts';

export const MAX_IMAGE_WIDTH = 3840;

/** The largest PNG accepted as an SVG's still (a 16.7 MP picture of noise is about 64 MB). */
export const MAX_SVG_RASTER_BYTES = 96 * 1024 * 1024;

/** The first `SVG_HEAD_BYTES` of a stored SVG as text: its root element's size is read from it. */
async function svgHead(path: string): Promise<string> {
  return Buffer.from(await readHead(path, SVG_HEAD_BYTES)).toString('utf8');
}

/**
 * Decode-time limits (design/25 "Files"). A file beyond them fails its media job with a clear reason and
 * is never retried automatically; the operator can still press Retry after replacing it.
 */
export const DECODE_LIMITS = {
  /** Largest accepted image, either side, in pixels. */
  imageSide: 16384,
  /** Longest accepted video or audio. */
  durationMs: 4 * 3600_000,
  /** Largest accepted video frame (8K UHD), compared as long and short side. */
  videoLong: 7680,
  videoShort: 4320,
  /** GIFs are decoded frame by frame: bound the frame count. */
  gifFrames: 20_000,
} as const;

/** Throws when a probed file exceeds DECODE_LIMITS. Pure, for tests. */
export function checkDecodeLimits(
  kind: 'video' | 'image' | 'audio',
  info: { durationMs?: number; video?: { width?: number; height?: number } },
): void {
  const L = DECODE_LIMITS;
  const w = info.video?.width ?? 0;
  const h = info.video?.height ?? 0;
  if (kind === 'image') {
    if (w > L.imageSide || h > L.imageSide)
      throw new Error(`Image is ${w}x${h}; the limit is ${L.imageSide}x${L.imageSide}`);
    return;
  }
  if (info.durationMs !== undefined && info.durationMs > L.durationMs)
    throw new Error(
      `${kind === 'video' ? 'Video' : 'Audio'} is ${Math.round(info.durationMs / 60_000)} min long; the limit is ${L.durationMs / 3600_000} h`,
    );
  if (kind === 'video' && (Math.max(w, h) > L.videoLong || Math.min(w, h) > L.videoShort))
    throw new Error(`Video is ${w}x${h}; the limit is ${L.videoLong}x${L.videoShort} (8K)`);
}

export type IngestOpts = {
  /** The id it has already: it was made while the hub was away (design/40 §5). */
  id?: string;
  /** Called in the transaction that makes the item. */
  inserted?: (m: Media) => void;
  /** The item's name as the user wrote it; without one it is the file's, less its extension. */
  title?: string;
  isBackground?: boolean;
  tags?: string[];
  loop?: boolean;
  /** The picture is the still of a generated background (design/32): its recipe, kept on an image only. */
  generated?: GeneratedSpec;
  /**
   * The picture is the still of a drawn countdown (design/38): its recipe, kept on an image only. `raster` is then the
   * same picture without numerals, which the screens lay under the moving one: it always comes with it.
   */
  countdown?: CountdownSpec;
  checkExtension?: boolean;
  /**
   * Keep only [startMs, endMs] of a video or audio source (PowerPoint's p14:trim, design/27 §8 "Hub"). It is
   * baked into the delivery, so loops, onEnd, the stage's remaining time and media.ended need no trim logic,
   * and recorded as Media.trim. Normalised by normTrim; images ignore it.
   */
  trim?: MediaTrim;
  /**
   * An SVG's still, drawn by the uploading client (design/12 "Media pipeline"): a PNG within `SVG_RASTER`'s caps
   * of the shape the SVG declares. Kept as the item's delivery, the file outputs draw (they cannot decode an
   * SVG). Refused with 400 for anything that is not an SVG (or a countdown), or a raster that is not such a PNG.
   */
  raster?: { path: string; hash?: string; bytes?: number };
  /**
   * false: the item is stored ('uploaded') but its processing job is not queued; the caller queues it with
   * `queue` (the PowerPoint import queues its clips after its LibreOffice follow-up, design/27 §5). Default
   * true.
   */
  queue?: boolean;
};

/**
 * A trim in whole milliseconds within the decode limit, or undefined when it keeps nothing (end at or before
 * start, or not a number): such a trim is ignored and the whole source is kept.
 */
export function normTrim(t: MediaTrim | undefined): MediaTrim | undefined {
  if (!t) return undefined;
  const startMs = Math.max(0, Math.round(t.startMs));
  const endMs = Math.min(DECODE_LIMITS.durationMs, Math.round(t.endMs));
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    ? { startMs, endMs }
    : undefined;
}

/** Same kept part: both untrimmed, or the same start and end. */
export function sameTrim(a: MediaTrim | undefined, b: MediaTrim | undefined): boolean {
  return a === undefined || b === undefined ? a === b : a.startMs === b.startMs && a.endMs === b.endMs;
}

/** How long the kept part of a source lasts. */
export function keptMs(durationMs: number | undefined, t: MediaTrim | undefined): number | undefined {
  if (!t || durationMs === undefined) return durationMs;
  return Math.max(0, Math.min(durationMs, t.endMs) - t.startMs);
}

/**
 * PowerPoint's media volume (`p:cMediaNode vol`, 100000 = 100 %) as a gain: 20·log10(vol/100000) dB,
 * clamped to −100 (silent) .. 0, to 0.01 dB (design/27 §8 "Hub"). A missing or non-numeric volume is 100 %.
 */
export function volumeGainDb(vol: number | undefined): number {
  if (vol === undefined || Number.isNaN(vol)) return 0;
  if (vol <= 0) return -100;
  const db = Math.round(2000 * Math.log10(vol / 100_000)) / 100;
  return Math.min(0, Math.max(-100, db)) || 0;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(3).replace(/\.?0+$/, '')} s`;
}

export function baseName(name: string): string {
  const b = name.split(/[\\/]/).pop() ?? name;
  return b.replace(/\.[A-Za-z0-9]{1,8}$/, '') || b;
}

/** Media ingest (upload → content store → `media` job) and the processing job itself. */
export class MediaService {
  private lib: Library;
  private store: Store;
  private jobs: JobQueue;
  private cfg: HubConfig;
  private log: Logger;
  constructor(lib: Library, store: Store, jobs: JobQueue, cfg: HubConfig, log: Logger) {
    this.lib = lib;
    this.store = store;
    this.jobs = jobs;
    this.cfg = cfg;
    this.log = log;
    jobs.register<{ mediaId: string }>(
      'media',
      (ctx) => this.process(ctx),
      // Abandoned after repeated crashes: mark the item failed so nothing waits on it.
      ({ mediaId }, error) => {
        const cur = this.lib.media.get(mediaId);
        if (cur && cur.state !== 'ready') this.save({ ...cur, state: 'failed', error: error.slice(0, 500) });
      },
      {
        // Stopped for a service (design/28 §5.3): the item waits as uploaded, not as processing.
        onPause: ({ mediaId }) => {
          const cur = this.lib.media.get(mediaId);
          if (cur?.state === 'processing') this.save({ ...cur, state: 'uploaded', error: undefined });
        },
      },
    );
  }

  /** Identify a received file and check that its name agrees with its content. */
  async identify(path: string, name: string, checkExtension = true): Promise<Sniffed> {
    const s = sniff(await readHead(path));
    if (!s || !['video', 'image', 'audio'].includes(s.kind))
      throw new HttpError(415, 'unsupported_media', `${name}: not a supported video, image, or audio file.`);
    if (checkExtension && extOf(name) && !extensionAgrees(name, s))
      throw new HttpError(
        415,
        'extension_mismatch',
        `${name}: the file extension does not match its content`,
      );
    return s;
  }

  /** Register an uploaded file (already hashed in uploads/) as a new media item and queue processing. */
  async ingest(
    file: { path: string; hash?: string; bytes?: number },
    name: string,
    opts: IngestOpts = {},
  ): Promise<Media> {
    let s: Sniffed;
    try {
      s = await this.identify(file.path, name, opts.checkExtension !== false);
      if (opts.countdown) await this.checkCountdown(file.path, opts.raster, name);
      else if (opts.raster) await this.checkRaster(file.path, s, opts.raster, name);
    } catch (e) {
      await Promise.all([
        rm(file.path, { force: true }),
        opts.raster && rm(opts.raster.path, { force: true }),
      ]);
      throw e;
    }
    const original = await this.store.put(file.path, {
      ext: s.ext,
      mime: s.mime,
      hash: file.hash,
      bytes: file.bytes,
    });
    let delivery: FileRef | undefined;
    if (opts.raster)
      delivery = await this.store.put(opts.raster.path, {
        ext: 'png',
        mime: 'image/png',
        hash: opts.raster.hash,
        bytes: opts.raster.bytes,
      });
    const kind = s.kind as Media['kind'];
    const trim = kind === 'image' ? undefined : normTrim(opts.trim);
    const item: Media = {
      id: opts.id ?? newId(),
      rev: 1,
      name: opts.title || baseName(name),
      tags: opts.tags ?? [],
      kind,
      original,
      ...(delivery ? { delivery } : {}),
      state: 'uploaded',
      loop: opts.loop ?? false,
      isBackground: opts.isBackground ?? false,
      ...(kind === 'audio' ? { audio: { gainDb: 0 } } : {}),
      ...(trim ? { trim } : {}),
      ...(kind === 'image' && opts.generated ? { generated: opts.generated } : {}),
      ...(kind === 'image' && opts.countdown ? { countdown: opts.countdown } : {}),
    };
    const media = writeTx(this.lib.db, () => {
      const m = this.lib.media.insert(item);
      opts.inserted?.(m);
      return m;
    });
    this.lib.emit([{ kind: 'media', id: media.id, rev: media.rev, entity: media }]);
    if (opts.queue !== false) this.queue(media.id);
    return media;
  }

  /**
   * An SVG's still sent after the SVG itself (`PUT /media/:id/still`, design/12 "Media pipeline"): an SVG over
   * the one-request limit is uploaded in chunks, then the uploading client draws its still and sends it. It is
   * checked like a still that came with the upload (`checkRaster`) and stored as the delivery only for an SVG
   * that has none (409 `has_still` otherwise), never while the item's job runs (409 `busy`: send it again).
   * The item is then processed again, which decodes the still and takes its size; the media delta follows.
   * The raster file is consumed either way.
   */
  async attachStill(id: string, raster: { path: string; hash?: string; bytes?: number }): Promise<Media> {
    let delivery: FileRef;
    try {
      const m = this.lib.media.must(id);
      if (!isSvgMime(m.original.mime))
        throw new HttpError(400, 'bad_raster', `${m.name}: a still image can only come with an SVG.`);
      if (m.delivery)
        throw new HttpError(409, 'has_still', `${m.name}: the SVG already has its still image.`);
      if (m.state === 'processing')
        throw new HttpError(
          409,
          'busy',
          `${m.name}: the SVG is being processed; send its still image again shortly.`,
        );
      await this.checkRaster(this.store.abs(m.original.path), m.original, raster, m.name);
      delivery = await this.store.put(raster.path, {
        ext: 'png',
        mime: 'image/png',
        hash: raster.hash,
        bytes: raster.bytes,
      });
    } catch (e) {
      await rm(raster.path, { force: true });
      throw e;
    }
    // Read again: the item may have changed while the still was checked and stored.
    const cur = this.lib.media.get(id);
    if (!cur || cur.delivery || cur.state === 'processing') {
      await this.store.release(delivery.hash);
      if (!cur) throw gone('media item');
      throw new HttpError(409, cur.delivery ? 'has_still' : 'busy', `${cur.name}: try again`);
    }
    const saved = this.save({ ...cur, delivery, state: 'uploaded', error: undefined });
    this.queue(id);
    return saved;
  }

  /**
   * Check an SVG's still (`IngestOpts.raster`) before anything is stored: the original must be an SVG and the
   * raster a PNG within the caps, of the shape the SVG declares (`svgRasterProblem`). Header reads only: the
   * media job decodes it (ffprobe) before the item is ready.
   */
  private async checkRaster(
    svgPath: string,
    s: Pick<Sniffed, 'mime'>,
    raster: { path: string; bytes?: number },
    name: string,
  ): Promise<void> {
    if (!isSvgMime(s.mime))
      throw new HttpError(400, 'bad_raster', `${name}: a still image can only come with an SVG.`);
    const bytes = raster.bytes ?? (await stat(raster.path)).size;
    if (bytes > MAX_SVG_RASTER_BYTES)
      throw new HttpError(413, 'too_large', `${name}: the still image is larger than 96 MB.`);
    const png = pngSize(await readHead(raster.path, 64));
    if (!png) throw new HttpError(400, 'bad_raster', `${name}: the still image is not a PNG.`);
    const problem = svgRasterProblem(svgIntrinsicSize(await svgHead(svgPath)), png);
    if (problem) throw new HttpError(400, 'bad_raster', `${name}: ${problem}`);
  }

  /** Check a countdown's two pictures: both PNGs of one size, the second within the caps. */
  private async checkCountdown(
    path: string,
    base: { path: string; bytes?: number } | undefined,
    name: string,
  ): Promise<void> {
    if (!base)
      throw new HttpError(400, 'bad_raster', `${name}: a countdown needs its picture without numbers too.`);
    if ((base.bytes ?? (await stat(base.path)).size) > MAX_SVG_RASTER_BYTES)
      throw new HttpError(413, 'too_large', `${name}: the picture is larger than 96 MB.`);
    const [a, b] = await Promise.all([path, base.path].map(async (p) => pngSize(await readHead(p, 64))));
    if (!a || !b || a.width !== b.width || a.height !== b.height)
      throw new HttpError(
        400,
        'bad_raster',
        `${name}: a countdown's two pictures are PNGs of the same size.`,
      );
  }

  /**
   * Queue the processing job of an item stored without one (`IngestOpts.queue` false), placed after
   * `after` in its class (`JobQueue.enqueue`). Nothing when the item is gone, already processed or failed,
   * or its job is already queued or running. Synchronous, so it can run inside a library transaction.
   */
  queue(mediaId: string, opts: { after?: Job } = {}): Job | undefined {
    const m = this.lib.media.get(mediaId);
    if (m?.state !== 'uploaded') return undefined;
    if (this.jobs.active('media', 'mediaId', mediaId)) return undefined;
    const heavy = m.kind === 'video' || m.original.mime === 'image/gif';
    return this.jobs.enqueue('media', { mediaId, name: m.name }, heavy ? 'heavy' : 'light', opts);
  }

  async ingestBytes(buf: Uint8Array, name: string, opts: IngestOpts = {}): Promise<Media> {
    const tmp = this.store.tmpPath(extOf(name));
    await writeFile(tmp, buf);
    return this.ingest({ path: tmp }, name, opts);
  }

  /**
   * The media item made from these original bytes with this trim (none: the untrimmed one), if any. Imports
   * deduplicate on both, so one file used whole and trimmed gives two clips (design/27 §8 "Hub"). An image
   * (GIFs included) ignores trims, so it matches whatever the trim. With accounts, only one that whoever imports may
   * use again (`AccessStore.mayReuse`).
   */
  findClip(hash: string, trim?: MediaTrim): Media | undefined {
    const t = normTrim(trim);
    return this.lib.media
      .list()
      .find(
        (m) =>
          m.original.hash === hash &&
          (m.original.mime.startsWith('image/') || sameTrim(normTrim(m.trim), t)) &&
          this.lib.access.mayReuse(m.id),
      );
  }

  /**
   * `ingest`, unless the same bytes with the same trim are already a media item (in any state, as imports
   * reuse them): that item is returned and the file removed. A re-queued import therefore reuses its clips.
   */
  async ingestOnce(
    file: { path: string; hash?: string; bytes?: number },
    name: string,
    opts: IngestOpts = {},
  ): Promise<{ media: Media; reused: boolean }> {
    const { hash, bytes } =
      file.hash && file.bytes !== undefined
        ? { hash: file.hash, bytes: file.bytes }
        : await hashFile(file.path);
    const existing = this.findClip(hash, opts.trim);
    if (existing) {
      await rm(file.path, { force: true });
      return { media: existing, reused: true };
    }
    return { media: await this.ingest({ path: file.path, hash, bytes }, name, opts), reused: false };
  }

  /** A ready image media item from a file we produced ourselves (document pages). */
  async addReadyImage(
    path: string,
    name: string,
    opts: { width: number; height: number; tags?: string[] },
  ): Promise<Media> {
    const original = await this.store.put(path, { ext: 'png', mime: 'image/png' });
    const media = this.lib.media.insert({
      id: newId(),
      rev: 1,
      name,
      tags: opts.tags ?? [],
      kind: 'image',
      original,
      state: 'ready',
      width: opts.width,
      height: opts.height,
      hasAlpha: false,
      loop: false,
      isBackground: false,
    });
    this.lib.emit([{ kind: 'media', id: media.id, rev: media.rev, entity: media }]);
    return media;
  }

  /** Re-queue a failed item. */
  retry(id: string): Media {
    const m = this.lib.media.must(id);
    const next = this.save({ ...m, state: 'uploaded', error: undefined });
    this.jobs.enqueue(
      'media',
      { mediaId: id, name: m.name },
      m.kind === 'video' || m.original.mime === 'image/gif' ? 'heavy' : 'light',
    );
    return next;
  }

  /**
   * Non-destructively set, adjust, or clear a video/audio item's trim and re-process `delivery`,
   * `poster`, `durationMs` and `loudnessLufs` from `original` (ADR 0016).
   */
  retrim(id: string, trim: MediaTrim | null): Media {
    const m = this.lib.media.must(id);
    if ((m.kind !== 'video' && m.kind !== 'audio') || m.original.mime === 'image/gif')
      throw new HttpError(400, 'bad_trim', `${m.name}: only video and audio items can be trimmed`);
    if (m.state === 'processing' || this.jobs.active('media', 'mediaId', id))
      throw new HttpError(409, 'busy', `${m.name}: wait for processing to finish before trimming`);
    let nextTrim: MediaTrim | undefined;
    if (trim !== null) {
      nextTrim = normTrim(trim);
      if (!nextTrim) throw new HttpError(400, 'bad_trim', 'Trim end must be after start.');
      if (m.sourceDurationMs !== undefined && nextTrim.startMs >= m.sourceDurationMs)
        throw new HttpError(
          400,
          'bad_trim',
          `Trim starts at ${seconds(nextTrim.startMs)}, after the source ends (${seconds(m.sourceDurationMs)})`,
        );
    }
    if (sameTrim(normTrim(m.trim), nextTrim) && m.state === 'ready') return m;
    const base: Media = { ...m, state: 'uploaded', error: undefined };
    if (nextTrim) base.trim = nextTrim;
    else delete base.trim;
    const next = this.save(base);
    this.jobs.enqueue('media', { mediaId: id, name: m.name }, m.kind === 'video' ? 'heavy' : 'light');
    return next;
  }

  private save(m: Media): Media {
    const saved = this.lib.media.update(m.id, m);
    this.lib.emit([{ kind: 'media', id: saved.id, rev: saved.rev, entity: saved }]);
    return saved;
  }

  async process(ctx: JobCtx<{ mediaId: string }>): Promise<{ mediaId: string; state: string }> {
    const m0 = this.lib.media.get(ctx.payload.mediaId);
    if (!m0) {
      ctx.log('media item was deleted');
      return { mediaId: ctx.payload.mediaId, state: 'deleted' };
    }
    const prevDelivery = m0.delivery?.hash;
    const prevPoster = m0.poster?.hash;
    let m = this.save({ ...m0, state: 'processing', error: undefined });
    ctx.log(`processing ${m.name} (${m.original.mime}, ${(m.original.bytes / 1e6).toFixed(1)} MB)`);
    try {
      m = await this.transform(m, ctx);
      // The item may have been edited (renamed, tagged) while we worked: merge onto the latest row.
      const latest = this.lib.media.get(m.id);
      if (!latest) return { mediaId: m.id, state: 'deleted' };
      m = this.save({
        ...m,
        name: latest.name,
        tags: latest.tags,
        isBackground: latest.isBackground,
        loop: m.kind === 'video' && m.original.mime === 'image/gif' ? true : latest.loop,
        audio: m.audio
          ? { ...m.audio, gainDb: latest.audio?.gainDb ?? m.audio.gainDb, pairId: latest.audio?.pairId }
          : undefined,
        state: 'ready',
        error: undefined,
      });
      if (prevDelivery && prevDelivery !== m.delivery?.hash && prevDelivery !== m.original.hash)
        await this.store.release(prevDelivery);
      if (prevPoster && prevPoster !== m.poster?.hash && prevPoster !== m.original.hash)
        await this.store.release(prevPoster);
      ctx.log(`ready${m.delivery ? ` (${m.delivery.mime}, ${(m.delivery.bytes / 1e6).toFixed(1)} MB)` : ''}`);
      return { mediaId: m.id, state: 'ready' };
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      const cur = this.lib.media.get(m.id);
      if (cur) this.save({ ...cur, state: 'failed', error: errorMessage(e).slice(0, 500) });
      throw e;
    }
  }

  private async transform(m: Media, ctx: JobCtx<unknown>): Promise<Media> {
    if (isSvgMime(m.original.mime)) return this.svg(m, ctx);
    const t = this.cfg.timeouts;
    const input = this.store.abs(m.original.path);
    const info = await probe(input, t.probe);
    checkDecodeLimits(m.kind, info);
    const trim = m.kind === 'image' ? undefined : normTrim(m.trim);
    if (trim) {
      if (info.durationMs !== undefined && trim.startMs >= info.durationMs)
        throw new Error(
          `The clip is trimmed to start at ${seconds(trim.startMs)}, after its end (${seconds(info.durationMs)})`,
        );
      ctx.log(`keeping ${seconds(trim.startMs)} to ${seconds(trim.endMs)} of the source`);
    }
    const opts = {
      signal: ctx.signal,
      durationMs: keptMs(info.durationMs, trim),
      onProgress: (f: number) => ctx.progress(f * 0.9),
      trim,
    };
    // A light job's tools (stills, images, audio) run niced on one thread while a service is live, when Phones
    // is on or a phone queued the job (design/28 §5.3); heavy ones (video, animated GIF) are held then instead.
    const pace = lightToolPace(this.jobs.pacing, this.jobs.paced(ctx.id));

    if (m.original.mime === 'image/gif') {
      const gi = gifInfo(await readFile(input));
      if (gi.width > DECODE_LIMITS.imageSide || gi.height > DECODE_LIMITS.imageSide)
        throw new Error(
          `GIF is ${gi.width}x${gi.height}; the limit is ${DECODE_LIMITS.imageSide}x${DECODE_LIMITS.imageSide}`,
        );
      if (gi.frames > DECODE_LIMITS.gifFrames)
        throw new Error(`GIF has ${gi.frames} frames; the limit is ${DECODE_LIMITS.gifFrames}`);
      ctx.log(`GIF ${gi.width}x${gi.height}, ${gi.frames} frame(s)${gi.transparent ? ', transparent' : ''}`);
      if (gi.frames > 1) {
        const ginfo = { ...info, audio: undefined };
        return this.video({ ...m, kind: 'video', loop: true }, input, ginfo, gi.transparent, ctx, opts);
      }
      const out = this.store.tmpPath('png');
      await firstFramePng(input, out, { timeoutMs: t.light, signal: ctx.signal, ...pace });
      const delivery = await this.store.put(out, { ext: 'png', mime: 'image/png' });
      return { ...m, kind: 'image', delivery, width: gi.width, height: gi.height, hasAlpha: gi.transparent };
    }

    if (m.kind === 'image') {
      const v = info.video;
      if (!v?.width || !v.height) throw new Error('Could not read image dimensions');
      const hasAlpha = v.hasAlpha || (v.pix_fmt === 'pal8' && m.original.mime === 'image/png');
      if (v.width > MAX_IMAGE_WIDTH) {
        const ext = hasAlpha ? 'png' : 'jpg';
        const out = this.store.tmpPath(ext);
        ctx.log(`downscaling ${v.width}x${v.height} to ${MAX_IMAGE_WIDTH} wide`);
        await downscaleImage(input, out, MAX_IMAGE_WIDTH, {
          timeoutMs: t.light,
          signal: ctx.signal,
          ...pace,
        });
        const delivery = await this.store.put(out, { ext, mime: ext === 'png' ? 'image/png' : 'image/jpeg' });
        const h = Math.round((v.height * MAX_IMAGE_WIDTH) / v.width / 2) * 2;
        return { ...m, delivery, width: MAX_IMAGE_WIDTH, height: h, hasAlpha };
      }
      // A countdown's is its picture without numerals, which came with it.
      return {
        ...m,
        delivery: m.countdown ? m.delivery : undefined,
        width: v.width,
        height: v.height,
        hasAlpha,
      };
    }

    if (m.kind === 'video' && info.video) return this.video(m, input, info, info.video.hasAlpha, ctx, opts);

    if (info.audio) {
      ctx.log('measuring loudness');
      const lufs = await measureLoudness(input, {
        timeoutMs: t.light * 4,
        signal: ctx.signal,
        trim,
        ...pace,
      });
      ctx.progress(0.3);
      const out = this.store.tmpPath('m4a');
      await transcodeAudio(input, out, {
        ...pace,
        timeoutMs: t.transcode,
        signal: ctx.signal,
        durationMs: opts.durationMs,
        onProgress: (f) => ctx.progress(0.3 + f * 0.65),
        trim,
      });
      const delivery = await this.store.put(out, { ext: 'm4a', mime: 'audio/mp4' });
      ctx.log(`loudness ${lufs ?? '?'} LUFS`);
      return {
        ...m,
        kind: 'audio',
        delivery,
        durationMs: opts.durationMs,
        sourceDurationMs: info.durationMs ?? m.sourceDurationMs,
        width: undefined,
        height: undefined,
        audio: { gainDb: m.audio?.gainDb ?? 0, pairId: m.audio?.pairId, loudnessLufs: lufs },
      };
    }
    throw new Error('No playable video or audio stream');
  }

  /**
   * An SVG (design/12 "Media pipeline"): kept as uploaded, never decoded here. Its still, when the uploading
   * client sent one, is checked by decoding its header with ffprobe; one that does not decode as the PNG it
   * claimed is dropped (outputs then draw the SVG on their main thread, design/14 "Pictures"). The item's size
   * is its still's, else the size an output draws it at (`svgRasterSizeFor`).
   */
  private async svg(m: Media, ctx: JobCtx<unknown>): Promise<Media> {
    const declared = svgIntrinsicSize(await svgHead(this.store.abs(m.original.path)));
    let delivery = m.delivery;
    let size: { width: number; height: number } | undefined;
    if (delivery) {
      try {
        const v = (await probe(this.store.abs(delivery.path), this.cfg.timeouts.probe)).video;
        const head = pngSize(await readHead(this.store.abs(delivery.path), 64));
        if (!v?.width || !v.height || !head || v.width !== head.width || v.height !== head.height)
          throw new Error('it does not decode as a PNG of its header size');
        size = { width: v.width, height: v.height };
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        ctx.log(`still image dropped (${errorMessage(e)}): outputs draw the SVG itself`);
        delivery = undefined;
      }
    }
    size ??= svgRasterSizeFor(declared, SVG_DEFAULT_SIZE);
    ctx.log(
      `SVG ${size.width}×${size.height}${delivery ? ', still image from the upload' : ', no still image'}`,
    );
    if (m.delivery && !delivery) {
      const saved = this.save({ ...m, delivery: undefined });
      await this.store.release(m.delivery.hash);
      return { ...saved, delivery: undefined, width: size.width, height: size.height, hasAlpha: true };
    }
    return { ...m, delivery, width: size.width, height: size.height, hasAlpha: true };
  }

  private async video(
    m: Media,
    input: string,
    info: Awaited<ReturnType<typeof probe>>,
    alpha: boolean,
    ctx: JobCtx<unknown>,
    opts: { signal: AbortSignal; durationMs?: number; onProgress: (f: number) => void; trim?: MediaTrim },
  ): Promise<Media> {
    const t = this.cfg.timeouts;
    const v = info.video!;
    // Anamorphic sources are delivered at their display size with square pixels (ffmpeg.ts SQUARE_PIXELS).
    const sar = v.sample_aspect_ratio;
    const anamorphic = sar && sar !== '1:1' && sar !== '0:1' ? ` (SAR ${sar})` : '';
    ctx.log(
      `video ${v.codec_name} ${v.width}x${v.height}${anamorphic} @ ${v.fps?.toFixed(2) ?? '?'} fps${alpha ? ' with alpha' : ''}${info.audio ? ', audio' : ''}`,
    );
    const ext = alpha ? 'webm' : 'mp4';
    const out = this.store.tmpPath(ext);
    try {
      if (alpha) {
        await transcodeVp9Alpha(input, out, info, { ...opts, timeoutMs: t.transcode });
      } else if (canRemuxH264(info, { trim: opts.trim })) {
        ctx.log('remuxing compliant H.264 stream (no re-encode)');
        try {
          await remuxH264(input, out, info, { ...opts, timeoutMs: t.light });
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          await rm(out, { force: true });
          ctx.log(`remux failed (${errorMessage(e)}); falling back to H.264 transcode`);
          await transcodeH264(input, out, info, { ...opts, timeoutMs: t.transcode });
        }
      } else {
        await transcodeH264(input, out, info, { ...opts, timeoutMs: t.transcode });
      }
    } catch (e) {
      await rm(out, { force: true });
      throw e;
    }
    const outInfo = await probe(out, t.probe);
    const delivery = await this.store.put(out, { ext, mime: alpha ? 'video/webm' : 'video/mp4' });
    ctx.progress(0.92);
    const posterOut = this.store.tmpPath('jpg');
    let posterRef: Media['poster'];
    try {
      await poster(this.store.abs(delivery.path), posterOut, outInfo, {
        timeoutMs: t.light,
        signal: ctx.signal,
      });
      posterRef = await this.store.put(posterOut, { ext: 'jpg', mime: 'image/jpeg' });
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      ctx.log(`poster failed: ${errorMessage(e)}`);
    }
    // The soundtrack is measured like an audio file, so the engine normalises it to the same level
    // (design/18 "Gain staging"). Without a measurement it plays unnormalised, as before.
    let audio = m.audio;
    if (info.audio) {
      ctx.log('measuring loudness');
      let lufs: number | undefined;
      try {
        lufs = await measureLoudness(input, { timeoutMs: t.light * 4, signal: ctx.signal, trim: opts.trim });
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        ctx.log(`loudness not measured: ${errorMessage(e)}`);
      }
      ctx.log(`loudness ${lufs ?? '?'} LUFS`);
      audio = { gainDb: m.audio?.gainDb ?? 0, pairId: m.audio?.pairId, loudnessLufs: lufs };
    }
    ctx.progress(0.98);
    return {
      ...m,
      kind: 'video',
      delivery,
      poster: posterRef,
      durationMs: outInfo.durationMs ?? opts.durationMs,
      sourceDurationMs: info.durationMs ?? m.sourceDurationMs,
      width: outInfo.video?.width,
      height: outInfo.video?.height,
      hasAlpha: alpha,
      audio,
    };
  }
}
