/**
 * Worker side of the `pptx-scene` pool task (design/27 §2 step 2; M3 item B): one batch of slides through
 * `convertDeck`, on the CPU pool's bounded heap and timeout. Imported by `cpu.worker.ts` only; it must not
 * import the library, the store or anything else of the main thread.
 *
 * Object and slide ids are ULIDs (batches never collide); picture ids are `pptxmedia:<n>` per batch, which
 * the job maps to parts through `result.media` before it remaps them to stored media.
 *
 * - **Scan** (`input.scan`, the import's first call, no slide converted): the deck facts of `convertDeck`
 *   (slide list, frame, sections) and what the job needs before the batches: the picture parts the listed
 *   slides, their layouts, masters and themes relate to, their SmartArt drawings' included (the job spills
 *   only those), the metafiles each slide
 *   may show (LibreOffice converts them), speaker notes (`notes.ts`, read once here so no batch needs the
 *   notes parts), the show's loop flag and the clip parts of the listed slides (`clips.ts` spills and sniffs
 *   them before the batches, which emit `ImageObject.play` and `Slide.audio` with the sniffed kinds).
 * - **Batch**: the slides of `range`, plus each one's transition and timing (`transition.ts`), which
 *   `convertDeck` does not read: only the part's tail after `p:cSld` is parsed for it.
 * - **Rescue** (`input.rescue`, M9 `ladder`): the slides of `range` as their text alone (`rescueDeck`), for
 *   slides whose conversion failed; no geometry, picture or extra is read.
 *
 * `layoutsTask` (`pptx-layouts`) reads the layouts and themes of the slides' masters, for new slides, and no slide.
 */
import { getHeapStatistics } from 'node:v8';
import { newId } from '@ordo/domain';
import { emittedShapeFiles, nameShapeFiles } from '@ordo/importers/pptx-geoms.ts';
import { wholeParse } from '@ordo/importers/pptx-core.ts';
import {
  clipParts,
  extrasOf,
  listedPictures,
  PPTX_IMPORT_LIMITS,
  scanDeck,
} from '@ordo/importers/pptx-scan.ts';
import { readLayouts } from '@ordo/importers/pptx-layouts.ts';
import { convertDeck, rescueDeck } from '@ordo/pptx-scene';
import { MAX_LISTED, MAX_SLIDES, type SlideRef, splitParts } from '@ordo/pptx-scene/deck.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { PPTX_SPLIT_ON } from '@ordo/pptx-scene/version.ts';
import { WIDE_GEOMETRY } from '@ordo/pptx-scene/raster-wide.ts';
import { libraryFaces } from './faces.ts';
import type { RasterPutBack } from '@ordo/pptx-scene';
import {
  type LayoutsTaskInput,
  type LayoutsTaskOutput,
  M9_WRITES,
  PPTX_LIMITS,
  PPTX_SHEETS,
  type SceneTaskInput,
  type SceneTaskOutput,
} from './shared.ts';

// The scan, the extras and shape-file naming are the import core's (`@ordo/importers`), which the client
// parse shares: re-exported for the hub's tests and tools.
export { CLIP_CANDIDATES, clipParts, scanDeck } from '@ordo/importers/pptx-scan.ts';

/** A put-back request as the stored provenance bounds it (`RasterOrigin`): 16 hex, 1..2,048 members, at most 32 ref runs. */
export function validPutBack(p: unknown): p is RasterPutBack {
  if (!p || typeof p !== 'object') return false;
  const r = p as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) =>
    Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if (typeof r.h !== 'string' || !/^[0-9a-f]{16}$/.test(r.h)) return false;
  if (!int(r.n, 1, 2_048)) return false;
  if (r.from !== 'slide' && r.from !== 'layout' && r.from !== 'master') return false;
  if (r.refs === undefined) return true;
  return (
    Array.isArray(r.refs) &&
    r.refs.length <= 32 &&
    r.refs.every(
      (t) =>
        Array.isArray(t) &&
        t.length === 3 &&
        int(t[0], 0, 2_147_483_647) &&
        int(t[1], 0, 100_000) &&
        int(t[2], 1, 2_048),
    )
  );
}

export function sceneTask(input: SceneTaskInput): SceneTaskOutput {
  const t0 = performance.now();
  // M9 `ladder`: the text rescue of slides that could not be converted (text bodies only).
  if (input.rescue) {
    const result = rescueDeck(input.parts, { range: input.range, newId });
    return {
      result,
      ms: performance.now() - t0,
      heapMb: getHeapStatistics().used_heap_size / (1024 * 1024),
    };
  }
  const sizes = new Map(input.pictureSizes);
  const kinds = new Map(input.mediaKinds ?? []);
  const drawn = new Map(input.drawnMetafiles ?? []);
  // The library's faces, and this computer's for a script the library has none for (rule H, `faces.ts`).
  const used = new Set<string>();
  const system = input.systemScriptFaces ?? [];
  const result = convertDeck(input.parts, {
    range: input.range,
    pictureSize: (part) => sizes.get(part),
    mediaKind: (part) => kinds.get(part),
    metafile: (part) => drawn.get(part),
    ...(input.fonts?.length || system.length
      ? { fontFace: libraryFaces(input.fonts ?? [], system, used) }
      : {}),
    ...(input.libreoffice === false ? { libreoffice: false } : {}),
    // Q24.b: heavy, eligible slides kept whole, parsed as a browser parses them for the same hub (`wholeParse`, with
    // B2's moving gate as the job decided it).
    ...(input.wholeSlides === true ? wholeParse(input.wholeAnchored === true) : {}),
    // Q53: the pictures of many-point shapes are planned here and their recipes come back in `result.rasters`; the hub's job draws
    // them (`rasterStore.ts`). 'detect' counts the shapes and changes nothing.
    ...(input.rasters ? { rasters: input.rasters, rasterMaker: input.rasterMaker ?? 'page' } : {}),
    ...(input.rasters === 'plan' ? { rasterGeometry: WIDE_GEOMETRY } : {}),
    // B5 Part A: one stored picture of shapes written as its shapes, its provenance checked again here.
    ...(input.rasters === 'plan' && validPutBack(input.rasterPutBack)
      ? { rasterPutBack: input.rasterPutBack }
      : {}),
    extendBackgrounds: input.options.extendBackgrounds ?? true,
    transitionSounds: input.options.transitionSounds ?? false,
    m9Writes: M9_WRITES,
    sheets: PPTX_SHEETS,
    // 0.16.0 HD-4: list past 2,000 slides so the job imports the deck in parts (every call reads its range).
    ...(PPTX_SPLIT_ON ? { listMax: MAX_LISTED } : {}),
    newId,
  });
  const out: SceneTaskOutput = { result, ms: 0, heapMb: 0, ...(used.size ? { systemFaces: [...used] } : {}) };
  nameGeomFiles(out, input.geomBytes ?? PPTX_LIMITS.batchGeomBytes);
  if (input.scan) Object.assign(out, scanOf(input, result.listed));
  else if (result.slides.length) out.extras = extrasOf(openPackage(input.parts), result);
  out.ms = performance.now() - t0;
  out.heapMb = getHeapStatistics().used_heap_size / (1024 * 1024);
  return out;
}

/** Worker side of the `pptx-layouts` pool task. */
export function layoutsTask(input: LayoutsTaskInput): LayoutsTaskOutput {
  const t0 = performance.now();
  const sizes = new Map(input.pictureSizes);
  const drawn = new Map(input.drawnMetafiles ?? []);
  const got = readLayouts(input.parts, {
    range: input.range,
    numbered: input.numbered,
    pictureSize: (part) => sizes.get(part),
    metafile: (part) => drawn.get(part),
    extendBackgrounds: input.options.extendBackgrounds ?? true,
    m9Writes: M9_WRITES,
    ...(PPTX_SPLIT_ON ? { listMax: MAX_LISTED } : {}),
    newId,
  });
  return {
    ...(got ? { layouts: got.layouts, geomFiles: got.files } : {}),
    ms: performance.now() - t0,
    heapMb: getHeapStatistics().used_heap_size / (1024 * 1024),
  };
}

/**
 * The first call's scan: the whole listing, or (0.16.0 HD-4, a deck over 2,000 slides with the split) only the
 * window this run imports, so each part reads the pictures its own slides use. Such a part takes what the parts
 * before it left of the import's picture and clip counts (`partShare`, review imp-d1-split-share): each earlier part
 * is read for the pictures and clips it takes (`listedPictures`, `clipParts`, within what was left for it), which
 * `partMedia` also hands the job for its share of the spill bytes. The parts together never take more than one import.
 */
function scanOf(
  input: SceneTaskInput,
  listed: readonly SlideRef[],
): Pick<SceneTaskOutput, 'scan' | 'partMedia'> {
  const w = input.scanWindow;
  const pkg = openPackage(input.parts);
  if (!PPTX_SPLIT_ON || !w || listed.length <= MAX_SLIDES) return { scan: scanDeck(pkg, listed) };
  const within = (p: { from: number; to: number }) =>
    listed.filter((r) => r.index >= p.from && r.index < p.to);
  let pictures: number = PPTX_IMPORT_LIMITS.pictures;
  let clips: number = PPTX_IMPORT_LIMITS.clips;
  const partMedia: string[][] = [];
  for (const p of splitParts(listed.length, '')) {
    if (p.to > w.from) break;
    const refs = within(p);
    const pics = listedPictures(pkg, refs, pictures).pictures;
    const cl = clipParts(pkg, refs, clips).clips;
    pictures -= pics.length;
    clips -= cl.length;
    partMedia.push([...pics, ...cl]);
  }
  return { scan: scanDeck(pkg, within(w), { pictures, clips }), ...(partMedia.length ? { partMedia } : {}) };
}

/**
 * The batch's shape files (geometry files and M9 decoration files, `emittedShapeFiles`) named here, in the
 * worker (the import core's `nameShapeFiles`: re-tokenised, checked, serialised and hashed), slide by slide: a
 * slide whose new files would take the batch past `maxBytes` keeps none and is listed in `geomOver` (the job
 * leaves out the objects that name them). `result.geoms` and `result.decors` are emptied: the job reads only
 * the named files, whose bytes are all it holds.
 */
export function nameGeomFiles(out: SceneTaskOutput, maxBytes: number): void {
  const files = emittedShapeFiles(out.result);
  if (!files.length) return;
  const named = nameShapeFiles(out.result.slides, files, maxBytes);
  out.result.geoms = [];
  out.result.decors = [];
  out.geomFiles = named.files;
  if (named.over.length) out.geomOver = named.over;
}
