/** Media made from the files of a visitor. */
import {
  type Font,
  type CountdownSpec,
  type GeneratedSpec,
  isSvgMime,
  type Media,
  newId,
  pngSize,
  SVG_DEFAULT_SIZE,
  SVG_HEAD_BYTES,
  svgIntrinsicSize,
  svgRasterProblem,
  svgRasterSizeFor,
} from '@ordo/domain';
import { videoHasSound } from './videoSound.ts';
import { nowIso, putFile, sha256, type Lib } from './env.ts';

const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

export function mimeOf(name: string, given: string): string {
  if (given && given !== 'application/octet-stream') return given;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      bmp: 'image/bmp',
      svg: 'image/svg+xml',
      mp4: 'video/mp4',
      m4v: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
      mkv: 'video/x-matroska',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      m4a: 'audio/mp4',
      aac: 'audio/aac',
      ogg: 'audio/ogg',
      flac: 'audio/flac',
    }[ext] ?? 'application/octet-stream'
  );
}

/** A media item from a file the visitor added: stored as-is (browsers play these formats directly). */
export async function mediaFromBlob(
  blob: Blob,
  name: string,
  opts: {
    isBackground?: boolean;
    tags?: string[];
    generated?: GeneratedSpec;
    countdown?: CountdownSpec;
    kind?: Media['kind'];
  } = {},
): Promise<Media> {
  const mime = mimeOf(name, blob.type);
  const kind =
    opts.kind ??
    (mime.startsWith('video/') || VIDEO.test(name)
      ? 'video'
      : mime.startsWith('audio/') || AUDIO.test(name)
        ? 'audio'
        : 'image');
  if (kind === 'image' && !IMAGE.test(name) && !mime.startsWith('image/'))
    throw new Error(`"${name}" is not a picture, video or audio file`);
  const hash = await sha256(blob);
  await putFile(hash, blob);
  const ref = { hash, bytes: blob.size, mime, path: `files/${hash}` };
  const base = name.replace(/\.[^.]+$/, '').slice(0, 200) || 'Media';
  const m: Media = {
    id: newId(),
    rev: 1,
    name: base,
    tags: opts.tags ?? [],
    kind,
    original: ref,
    state: 'ready',
    loop: false,
    isBackground: !!opts.isBackground,
    ...(kind === 'image' && opts.generated ? { generated: opts.generated } : {}),
    ...(kind === 'image' && opts.countdown ? { countdown: opts.countdown } : {}),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  if (kind !== 'image') m.delivery = ref;
  if (kind === 'video' && (await videoHasSound(blob))) m.audio = { gainDb: 0 };
  if (isSvgMime(mime)) {
    // The size outputs draw it at (design/26): a service worker cannot decode an SVG.
    const size = svgRasterSizeFor(
      svgIntrinsicSize(await blob.slice(0, SVG_HEAD_BYTES).text()),
      SVG_DEFAULT_SIZE,
    );
    m.width = size.width;
    m.height = size.height;
    m.hasAlpha = true;
  } else if (kind === 'image') {
    try {
      const bmp = await createImageBitmap(blob);
      m.width = bmp.width;
      m.height = bmp.height;
      bmp.close();
    } catch {
      /* dimensions unknown: drawn as decoded */
    }
  }
  return m;
}

/** The type of a library file by its hash (media originals, deliveries and posters, fonts). */
export function mimeOfHash(l: Lib, hash: string): string | undefined {
  for (const m of l.media)
    for (const f of [m.original, m.delivery, m.poster]) if (f?.hash === hash) return f.mime;
  for (const f of l.fonts as Font[]) if (f.file.hash === hash) return f.file.mime;
  return undefined;
}

/**
 * An SVG's still from the operator's upload (field "raster", design/12 "Media pipeline"), checked as the hub
 * checks it, kept as the item's delivery: outputs draw it instead of the SVG. Throws for a raster with
 * anything but one SVG, or one that is not a PNG of its shape within the caps.
 */
export async function withRaster(m: Media, svg: Blob, raster: Blob): Promise<Media> {
  if (!isSvgMime(m.original.mime) && !m.countdown)
    throw new Error('a still picture can only come with an SVG');
  const png = pngSize(new Uint8Array(await raster.slice(0, 64).arrayBuffer()));
  if (!png) throw new Error('the still picture is not a PNG');
  const problem = m.countdown
    ? png.width === m.width && png.height === m.height
      ? undefined
      : 'the two pictures of a countdown have the same size'
    : svgRasterProblem(svgIntrinsicSize(await svg.slice(0, SVG_HEAD_BYTES).text()), png);
  if (problem) throw new Error(problem);
  const hash = await sha256(raster);
  await putFile(hash, new Blob([raster], { type: 'image/png' }));
  return {
    ...m,
    delivery: { hash, bytes: raster.size, mime: 'image/png', path: `files/${hash}` },
    width: png.width,
    height: png.height,
  };
}
