/** The decoded pictures kept for the next draw, what is known of a job's pictures, and why a file could not be had. */
import {
  type AssetJob,
  type AssetToRender,
  BitmapCache,
  DEFAULT_BITMAP_BUDGET,
  type ImageLookup,
} from '@ordo/renderer';
import type { FallbackFields } from '../picture-contract.ts';
import { OpaqueFiles } from '../opaque.ts';

// Decoded images by hash and target size (`pictureKey`): LRU bounded by bytes (256 MiB) rather than count,
// so a photo-heavy service cannot pin a gigabyte of bitmaps (review item 26). A picture a slide draws
// unrotated is kept at its displayed device size (design/27 §7.1); any other is reduced to the output size.
// What a cue's draw holds is pinned from its preload until the draw is done (pictures.ts).
export const images = new BitmapCache<ImageBitmap>(DEFAULT_BITMAP_BUDGET, 64);

/** The picture file a composite kept decoded for the next one (`letCompositeFileGo`): at most one. */
let keptCompositeFile: string | undefined;

/**
 * After a composite of picture file `hash` (drawn or cancelled): its decode is let go, unless `shared` (another
 * slide's picture names the same file): then it is kept for the next composite, and the file kept before it, if
 * another, is let go. A file not shared that was kept is let go too.
 */
export function letCompositeFileGo(hash: string, shared: boolean): void {
  if (shared) {
    if (keptCompositeFile !== undefined && keptCompositeFile !== hash) images.dropFile(keptCompositeFile);
    keptCompositeFile = hash;
    return;
  }
  images.dropFile(hash);
  if (keptCompositeFile === hash) keptCompositeFile = undefined;
}
/** Which decoded files have no transparency (opaque.ts): read from their headers when they are decoded. */
export const opaqueFiles = new OpaqueFiles();

/** A file that is not a picture this screen may decode (too large, not a PNG or WebP, another aspect). */
export class RefusedPicture extends Error {}

/** Whether a picture bitmap is opaque (its file's header says so), noted at its decode for its delivery. */
export const opaquePictures = new WeakMap<object, boolean>();

/** A stand-in draws no picture. */
export const NO_IMAGES: ImageLookup = () => undefined;
/** The contract ids of the slide jobs drawn as a picture's fallback, echoed by their 'done' (contract D1). */
export const fallbackIds = new WeakMap<AssetJob, FallbackFields>();
/**
 * B2: the slide jobs drawn as a composite picture (`PictureJob.draw`): their picture ids (the content says
 * `what: 'picture'`), where the drawn content goes (the picture queue sends it, holds it in an admit window or drops
 * it) and where a failure goes (the picture's report only: no 'error' and no 'done' to the link).
 */
export const compositeOf = new WeakMap<
  AssetJob,
  {
    gen: number;
    job: number;
    sink: (msg: AssetToRender, list: ImageBitmap[]) => void;
    fail: (err: unknown) => void;
  }
>();

/**
 * A file that could not be read: not cached yet and the hub did not serve it (outage, slow NAS). The link
 * retries it with backoff and never quarantines the cue for it (review 2026-11-04 item 3).
 */
export class UnavailableError extends Error {}
/** The hub does not have the file (HTTP 404/410): retried slowly by the link, never a flood of errors. */
export class MissingError extends UnavailableError {}
