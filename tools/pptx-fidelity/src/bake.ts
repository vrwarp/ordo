/**
 * Baked pictures in the native column (design/27 §4 "Pictures", M6): what the hub's pool task `pptx-bake`
 * makes of a recoloured picture or a tiled fill, made here so the harness draws the slides as the hub stores
 * them. The source is decoded by ffmpeg (its demuxer forced by the sniffed format, files only, as the hub
 * runs it) to RGBA at the size the bake needs, `@ordo/pptx-scene` `applyBake` does the pixels, and the result
 * is written as a PNG.
 */
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import {
  applyBake,
  applySheet,
  BAKE_LIMITS,
  cellSourceSize,
  type PictureBake,
  type SheetBake,
  tileSourceSize,
} from '@ordo/pptx-scene/bake.ts';
import { rasterPng } from './png.ts';

const run = promisify(execFile);

const DEMUXER: Readonly<Record<string, string>> = {
  png: 'png_pipe',
  jpeg: 'jpeg_pipe',
  gif: 'gif',
  webp: 'webp_pipe',
  bmp: 'bmp_pipe',
};

/** A size within the bake limits, scaled down with its aspect kept. */
export function bounded(
  w: number,
  h: number,
  widest: number = BAKE_LIMITS.side,
): { width: number; height: number } {
  const k = Math.min(1, widest / Math.max(w, h), Math.sqrt(BAKE_LIMITS.pixels / (w * h)));
  return { width: Math.max(1, Math.floor(w * k)), height: Math.max(1, Math.floor(h * k)) };
}

/** A share of the source cut from each side (`ImageObject.crop`), only cuts (no padding). */
type Cut = { l: number; t: number; r: number; b: number };

/** `src` (of sniffed `type`) decoded to RGBA at exactly `width` x `height`, `crop` cut first. */
async function decode(src: string, type: string, width: number, height: number, scratch: string, crop?: Cut) {
  const demuxer = DEMUXER[type];
  if (!demuxer) throw new Error(`no decoder for ${type}`);
  const cut = crop
    ? `crop=iw*${1 - crop.l - crop.r}:ih*${1 - crop.t - crop.b}:iw*${crop.l}:ih*${crop.t},`
    : '';
  const out = `${scratch}.rgba`;
  try {
    await run(
      'ffmpeg',
      [
        ...['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe'],
        ...['-f', demuxer, '-i', src, '-frames:v', '1'],
        ...[
          '-vf',
          `${cut}scale=${width}:${height}:flags=lanczos,format=rgba`,
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgba',
          out,
        ],
      ],
      { timeout: 60_000, maxBuffer: 1024 * 1024 },
    );
    const data = new Uint8Array(await readFile(out));
    if (data.length !== width * height * 4) throw new Error('ffmpeg gave the wrong number of pixels');
    return { width, height, data };
  } finally {
    await rm(out, { force: true });
  }
}

/**
 * The baked picture of `src` (`size` its pixel size): recoloured at its own size (within the limits), or a
 * tiled fill over `box` px (the widest box the slides draw it in, at 3840 px density). Writes `dest`.
 */
export async function bakePicture(
  src: string,
  type: string,
  size: { w: number; h: number },
  bake: PictureBake,
  box: { w: number; h: number } | undefined,
  dest: string,
): Promise<void> {
  if (bake.tile) {
    const w = Math.max(16, Math.round((box?.w ?? 960) * 2));
    const out = bounded(w, Math.max(1, Math.round(w * bake.tile.aspect)));
    const at = tileSourceSize(bake.tile, out);
    const raster = await decode(src, type, at.width, at.height, dest);
    await writeFile(dest, rasterPng(applyBake(raster, bake, out, type)));
    return;
  }
  const at = bounded(size.w, size.h, 4096);
  const raster = await decode(src, type, at.width, at.height, dest);
  await writeFile(dest, rasterPng(applyBake(raster, bake, undefined, type)));
}

/**
 * 0.16.0 HD-3 (`--sheets`): a picture sheet (`EmitResult.sheets`, a composite or an atlas) made as the hub would make
 * it: each cell's source decoded at `cellSourceSize` with its crop cut (a padding crop is refused), then
 * `@ordo/pptx-scene` `applySheet`. Writes `dest` (PNG). Throws when a cell's source cannot be read.
 */
export async function bakeSheet(
  bake: SheetBake,
  source: (part: string) => Promise<{ file: string; type: string } | undefined>,
  dest: string,
): Promise<void> {
  const cells = [];
  for (const cell of bake.cells) {
    const s = await source(cell.part);
    if (!s) throw new Error("a sheet cell's source is missing or not a picture");
    const c = cell.crop;
    if (c && (c.l < 0 || c.t < 0 || c.r < 0 || c.b < 0)) throw new Error('a sheet cell pads its source');
    const at = cellSourceSize(cell);
    const raster = await decode(s.file, s.type, at.width, at.height, dest, c);
    cells.push({ cell, raster, format: s.type });
  }
  await writeFile(dest, rasterPng(applySheet(bake, cells)));
}
