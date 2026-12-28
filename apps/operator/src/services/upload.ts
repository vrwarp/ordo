import {
  api,
  ApiFailure,
  appHeaders,
  demoWithoutHub,
  isLocalTransport,
  upload,
  whileUploading,
} from '@ordo/client';
import {
  type CountdownSpec,
  type GeneratedSpec,
  isSvgMime,
  type Media,
  SVG_HEAD_BYTES,
  SVG_MIME,
  svgIntrinsicSize,
  svgRasterSizeFor,
} from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import { currentLayout, thisIsPhone } from '../lib/layout.ts';
import { fileKind } from '../lib/mediaKinds.ts';
import { useLibrary } from '../state/library.ts';
import { hubAway } from './away.ts';

const CHUNK = 8 * 1024 * 1024;
const RESUMABLE_OVER = 24 * 1024 * 1024;
const RESUME_KEY = 'ordo.op.uploads';

/** Whether an upload should use chunked `/media/uploads`: never in the browser demo, local Guest Mode or without the hub. */
export function usesResumableUpload(
  bytes: number,
  local = demoWithoutHub() || isLocalTransport() || hubAway(),
): boolean {
  return !local && bytes > RESUMABLE_OVER;
}

/** Extensions whose containers WebCodecs + mediabunny can inspect/demux; legacy WMV/AVI/MPG go straight to the Hub. */
const WEBCODECS_VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv']);

export type UploadPhase = 'transcoding' | 'uploading';
export type VideoTranscoder = (
  file: File,
  onProgress: (frac: number) => void,
  signal?: AbortSignal,
) => Promise<File | undefined>;

/** Whether a picked file is eligible to attempt client-side WebCodecs pre-transcoding. */
export function isClientTranscodeCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  if (fileKind(file) !== 'video') return false;
  const dot = file.name.lastIndexOf('.');
  if (dot >= 0) {
    const ext = file.name.slice(dot + 1).toLowerCase();
    return WEBCODECS_VIDEO_EXT.has(ext);
  }
  return (file.type ?? '').startsWith('video/');
}

async function defaultTranscodeVideo(
  file: File,
  onProgress: (frac: number) => void,
  signal?: AbortSignal,
): Promise<File | undefined> {
  if (!isClientTranscodeCandidate(file)) return undefined;
  if (currentLayout() === 'compact' || thisIsPhone()) return undefined;
  if (useLibrary.getState().data.settings.general.clientVideoTranscode === false) return undefined;
  try {
    const mod = await import('./videoTranscode.ts');
    return await mod.maybeTranscodeVideo(file, onProgress, signal);
  } catch {
    return undefined;
  }
}

type Resume = Record<string, { id: string; size: number }>;

function resumeMap(): Resume {
  try {
    return JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Resume;
  } catch {
    return {};
  }
}
function saveResume(m: Resume): void {
  try {
    localStorage.setItem(RESUME_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
}
const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

/** Whether a picked file is an SVG: by its type, else by its name (some pickers give no type). */
export function isSvgFile(f: Pick<File, 'name' | 'type'>): boolean {
  return isSvgMime(f.type) || (!f.type && /\.svg$/i.test(f.name));
}

/** How long drawing an SVG may take before it is uploaded without its still (the outputs then draw it). */
const RASTER_TIMEOUT_MS = 10_000;

/**
 * An SVG drawn into a PNG for the screens (design/12 "Media pipeline", design/14 "Pictures"): outputs cannot
 * decode an SVG in their workers, so the uploading client draws it through an `<img>` (no script runs in an
 * image; an animation shows its first frame) into a canvas of `svgRasterSizeFor` and uploads the PNG beside
 * it, which the hub keeps as its delivery. Undefined when it cannot be drawn here (no DOM, a decode error,
 * a canvas the SVG taints, past `RASTER_TIMEOUT_MS`): the SVG is uploaded alone and outputs draw it on their
 * main thread.
 */
export async function rasterizeSvg(file: Blob): Promise<Blob | undefined> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
  const declared = svgIntrinsicSize(await file.slice(0, SVG_HEAD_BYTES).text());
  const url = URL.createObjectURL(new Blob([file], { type: SVG_MIME }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const img = new Image();
    img.src = url;
    await Promise.race([
      img.decode(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), RASTER_TIMEOUT_MS);
      }),
    ]);
    const size = svgRasterSizeFor(declared, { width: img.naturalWidth, height: img.naturalHeight });
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, size.width, size.height);
    try {
      return (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))) ?? undefined;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
}

export type VideoMeta = {
  poster?: Blob;
  width?: number;
  height?: number;
  durationMs?: number;
};

/** 640x360 fit (even dimensions, no upscaling) matching the Hub's FFmpeg poster scale. */
export function posterSizeFor(w: number, h: number): { width: number; height: number } {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { width: 640, height: 360 };
  const scale = Math.min(1, 640 / w, 360 / h);
  return {
    width: Math.max(2, Math.round((w * scale) / 2) * 2),
    height: Math.max(2, Math.round((h * scale) / 2) * 2),
  };
}

function waitVideoEvent(video: HTMLVideoElement, event: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      video.removeEventListener(event, onOk);
      video.removeEventListener('error', onErr);
      if (ok) resolve();
      else reject(new Error(`video ${event} failed`));
    };
    const onOk = () => done(true);
    const onErr = () => done(false);
    const timer = setTimeout(() => done(false), timeoutMs);
    video.addEventListener(event, onOk, { once: true });
    video.addEventListener('error', onErr, { once: true });
  });
}

/**
 * Extract a JPEG poster frame (at min(1 s, duration/2), matching the Hub's FFmpeg poster) and basic
 * metadata (width, height, durationMs) from a browser-playable video. Used in the browser demo where
 * there is no server-side FFmpeg/ffprobe.
 */
export async function probeVideoPoster(file: Blob): Promise<VideoMeta | undefined> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return undefined;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const metaReady = waitVideoEvent(video, 'loadedmetadata', RASTER_TIMEOUT_MS);
    video.src = url;
    await metaReady;
    const width = video.videoWidth > 0 ? video.videoWidth : undefined;
    const height = video.videoHeight > 0 ? video.videoHeight : undefined;
    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
    const durationMs = durationSec !== undefined ? Math.round(durationSec * 1000) : undefined;
    const target = durationSec !== undefined ? Math.min(1, durationSec / 2) : 0;
    try {
      if (target > 0) {
        const seeked = waitVideoEvent(video, 'seeked', RASTER_TIMEOUT_MS);
        video.currentTime = target;
        await seeked;
      } else if (video.readyState < 2) {
        await waitVideoEvent(video, 'loadeddata', RASTER_TIMEOUT_MS);
      }
    } catch {
      /* draw whatever frame is ready, or return metadata alone */
    }
    let poster: Blob | undefined;
    if (width && height && video.readyState >= 2) {
      const size = posterSizeFor(width, height);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      try {
        if (ctx) {
          ctx.drawImage(video, 0, 0, size.width, size.height);
          poster =
            (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85))) ?? undefined;
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return poster || width || height || durationMs ? { poster, width, height, durationMs } : undefined;
  } catch {
    return undefined;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** The form of a one-request upload: the file, its still beside it (field "raster") and the fields. */
export function mediaForm(
  file: File,
  opts: {
    name?: string;
    isBackground?: boolean;
    tags?: string[];
    generated?: GeneratedSpec;
    countdown?: CountdownSpec;
  },
  raster?: Blob,
  video?: VideoMeta,
): FormData {
  const fd = new FormData();
  const base = file.name.replace(/\.[^.]*$/, '') || 'still';
  fd.append('file', file, file.name);
  if (raster) fd.append('raster', raster, `${base}.png`);
  if (video?.poster) fd.append('poster', video.poster, `${base}.jpg`);
  if (video?.width) fd.append('width', String(video.width));
  if (video?.height) fd.append('height', String(video.height));
  if (video?.durationMs) fd.append('durationMs', String(video.durationMs));
  if (opts.name) fd.append('name', opts.name);
  if (opts.isBackground) fd.append('isBackground', 'true');
  if (opts.tags?.length) fd.append('tags', opts.tags.join(','));
  if (opts.generated) fd.append('generated', JSON.stringify(opts.generated));
  if (opts.countdown) fd.append('countdown', JSON.stringify(opts.countdown));
  return fd;
}

/** How often, and how far apart, a still is sent again while the hub is still processing its SVG (409 busy). */
const STILL_TRIES = 10;
const STILL_RETRY_MS = 1000;

/**
 * Send an SVG's still after the SVG (`PUT /media/:id/still`, design/12 "Media pipeline"): the resumable upload
 * carries the SVG alone. Sent again while the hub is processing the SVG (409 `busy`). The updated item, or
 * undefined when the hub refused the still (the SVG then stays without one, and the screens draw it themselves
 * within their cap).
 */
export async function sendStill(
  mediaId: string,
  name: string,
  raster: Blob,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Media | undefined> {
  for (let i = 0; i < STILL_TRIES; i++) {
    const fd = new FormData();
    fd.append('raster', raster, `${name.replace(/\.[^.]*$/, '') || 'still'}.png`);
    try {
      return await api<Media>(`/media/${encodeURIComponent(mediaId)}/still`, { method: 'PUT', body: fd });
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.status !== 409 || e.code !== 'busy') return undefined;
      await wait(STILL_RETRY_MS);
    }
  }
  return undefined;
}

/**
 * Upload one media file with progress. Eligible modern videos are optionally pre-transcoded in a WebCodecs
 * worker to a compliant 1080p H.264 + AAC `.mp4` (ADR 0016), falling back transparently to the raw file.
 * Large files use the hub's resumable upload (create, then PATCH chunks with Upload-Offset), so an
 * interrupted upload from home continues where it stopped. An SVG goes in one request with the still the
 * screens draw (`rasterizeSvg`); one too large for that goes alone, and its still follows once the hub has
 * it (`sendStill`).
 */
export function uploadMedia(...of: Parameters<typeof sendMedia>): Promise<Media> {
  return whileUploading(() => sendMedia(...of));
}
async function sendMedia(
  rawFile: File,
  opts: {
    isBackground?: boolean;
    tags?: string[];
    /** The item's name, when it is not the file's (a one-request upload only). */
    name?: string;
    /** The file is the still of this generated background (design/32): sent whole, its recipe with it. */
    generated?: GeneratedSpec;
    /** The file is the still of this drawn countdown (design/38), sent whole with its picture without numerals. */
    countdown?: { spec: CountdownSpec; base: Blob };
    onPhase?: (phase: UploadPhase, frac: number) => void;
    transcodeVideo?: VideoTranscoder;
  },
  onProgress: (frac: number) => void,
  signal?: AbortSignal,
  rasterize: (f: File) => Promise<Blob | undefined> = rasterizeSvg,
): Promise<Media> {
  const report = (phase: UploadPhase, frac: number) => {
    opts.onPhase?.(phase, frac);
    onProgress(frac);
  };
  let file = rawFile;
  if (isClientTranscodeCandidate(rawFile)) {
    const transcoder = opts.transcodeVideo ?? defaultTranscodeVideo;
    const prepared = await transcoder(rawFile, (f) => report('transcoding', f), signal).catch(
      () => undefined,
    );
    if (signal?.aborted) throw new ApiFailure(0, 'aborted', 'Upload canceled');
    if (prepared) file = prepared;
  }
  const kind = fileKind(file);
  if (file === rawFile && !demoWithoutHub() && hubAway() && (kind === 'video' || kind === 'audio'))
    file = await (await import('./clipHere.ts')).clipHere(file, kind);
  report('uploading', 0);
  if (opts.generated || opts.countdown || !usesResumableUpload(file.size)) {
    const raster = opts.countdown?.base ?? (isSvgFile(file) ? await rasterize(file) : undefined);
    const video =
      (demoWithoutHub() || isLocalTransport() || hubAway()) &&
      fileKind(file) === 'video' &&
      file.type !== 'image/gif'
        ? await probeVideoPoster(file)
        : undefined;
    const r = await upload<Media | Media[]>(
      '/media',
      mediaForm(file, { ...opts, countdown: opts.countdown?.spec }, raster, video),
      (f) => report('uploading', f),
    );
    return Array.isArray(r) ? r[0]! : r;
  }
  const key = fileKey(file);
  const map = resumeMap();
  let session = map[key];
  let offset = 0;
  if (session) {
    try {
      const st = await api<{ id: string; offset: number; size: number }>(`/media/uploads/${session.id}`);
      offset = st.offset;
    } catch {
      session = undefined;
    }
  }
  if (!session) {
    const created = await api<{ id: string; offset: number; size: number }>('/media/uploads', {
      method: 'POST',
      json: { name: file.name, size: file.size, isBackground: !!opts.isBackground, tags: opts.tags ?? [] },
    });
    session = { id: created.id, size: file.size };
    map[key] = session;
    saveResume(map);
  }
  for (;;) {
    if (signal?.aborted) throw new ApiFailure(0, 'aborted', 'Upload canceled');
    report('uploading', offset / file.size);
    const end = Math.min(file.size, offset + CHUNK);
    const res = await fetch(`${API_PREFIX}/media/uploads/${session.id}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: {
        'upload-offset': String(offset),
        'content-type': 'application/offset+octet-stream',
        ...appHeaders(),
      },
      body: file.slice(offset, end),
      signal,
    });
    const next = Number(res.headers.get('upload-offset'));
    if (res.status === 201) {
      const m = (await res.json()) as Media;
      delete map[key];
      saveResume(map);
      onProgress(1);
      if (!isSvgFile(file)) return m;
      const raster = await rasterize(file);
      return (raster && (await sendStill(m.id, file.name, raster))) || m;
    }
    if (res.status === 204) {
      offset = Number.isFinite(next) && next > offset ? next : end;
      continue;
    }
    if (res.status === 409 && Number.isFinite(next)) {
      offset = next;
      continue;
    }
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { error: { message: string } }).error.message;
    } catch {
      /* not json */
    }
    throw new ApiFailure(res.status, 'upload_failed', msg);
  }
}
