/**
 * The deck scan of a native PowerPoint import (design/27 §2 step 2), the import core's one copy: the hub's
 * pool task (`apps/hub/src/pptx/sceneTask.ts`), the client parse (`pptx-client.ts`) and the fidelity harness
 * read a deck's facts with the same functions, so a scene parsed in a browser lists what the hub's own parse
 * lists. Pure TypeScript over `@ordo/pptx-scene`'s package reader: runs in Node, browsers and Web Workers.
 *
 * - **Limits** (`PPTX_IMPORT_LIMITS`, design/27 §12): what one import may read, spill and create, on either
 *   side. The hub adds its pool's (`PPTX_LIMITS`), the client its reader's (`PPTX_CLIENT_LIMITS`).
 * - **Scan** (`scanDeck`): the picture parts the listed slides, their layouts, masters and themes relate to
 *   (their SmartArt drawings' included), the metafiles each slide may show (LibreOffice converts them),
 *   speaker notes (read once here, so no batch needs the notes parts), the show's loop flag and the clip parts
 *   of the listed slides (`clipParts`, at most `PPTX_IMPORT_LIMITS.clips` of the first `CLIP_CANDIDATES`).
 * - **Extras** (`extrasOf`): each converted slide's transition and timing (`transition.ts`), which
 *   `convertDeck` does not read.
 */
import type { ConvertResult, SlideRef } from '@ordo/pptx-scene';
import { METAFILE_ON, SVG_BLIP_ON } from '@ordo/domain/pptxWeb016.ts';
import { planLayouts } from '@ordo/pptx-scene/layouts.ts';
import { readNotes } from '@ordo/pptx-scene/notes.ts';
import { MAX_XML_PART_BYTES, type Package, relType } from '@ordo/pptx-scene/opc.ts';
import { extensionOf, METAFILE_EXTENSIONS, svgBlipId } from '@ordo/pptx-scene/picture.ts';
import { type SlideTransition, readSlideTransition, showLoops } from '@ordo/pptx-scene/transition.ts';
import type { XNode } from '@ordo/pptx-scene/xml.ts';

const MiB = 1024 * 1024;

/** design/27 §2 and §12: what one import may read, spill and create, wherever the deck is parsed. */
export const PPTX_IMPORT_LIMITS = {
  /** Zip entries (central directory). */
  entries: 200_000,
  /** One XML or relationships part in memory. */
  xmlPartBytes: MAX_XML_PART_BYTES,
  /** Every XML part in memory together. */
  xmlTotalBytes: 64 * MiB,
  /** Media and font parts spilled (the hub) or read (the client) for one import. */
  spillBytes: 1024 * MiB,
  /** Picture and clip parts extracted per deck; the rest are logged and keep posters or fallbacks. */
  pictures: 2_000,
  clips: 50,
  /** Slides read per deck. */
  slides: 2_000,
  /** Longest part name in a payload pair or a client scene. */
  partName: 512,
  /**
   * Bytes of geometry files one import stores (`ShapeGeom.ref`, design/27 §15 M6 round 2; the largest of
   * the worship decks measured needs 0.6 MB); the objects naming a file past it are left out (M9 `ladder`).
   */
  geomFileBytes: 32 * MiB,
  /**
   * Bytes of geometry files one `pptx-scene` batch (or one client parse) may return; a slide whose new files
   * would pass it keeps none of them (the objects naming them are left out).
   */
  batchGeomBytes: 32 * MiB,
  /**
   * What only layouts no slide uses add, for new slides (design/31 §4.7): their pictures and those pictures' bytes, read
   * after everything the slides need, and their outline files.
   */
  layoutPictures: 200,
  layoutPictureBytes: 64 * MiB,
  layoutGeomBytes: 2 * MiB,
} as const;

/** Metafiles listed per slide (they are converted by part; more on one slide is a hostile deck). */
export const MAX_METAFILES_PER_SLIDE = 50;

/** What the first `pptx-scene` call (or the client parse) reads for the whole deck (`scanDeck`). */
export type SceneScan = {
  /**
   * Picture parts (image relationships, metafiles and SVG left out, but the SVG of a blip without a raster, 0.16.0
   * N6) of the listed slides, their layouts,
   * masters and themes: what the job spills and prepares. Stored part names, at most
   * `PPTX_IMPORT_LIMITS.pictures`.
   */
  pictures: string[];
  /** Picture parts referenced past `PPTX_IMPORT_LIMITS.pictures` (logged, not extracted). */
  picturesOver: number;
  /**
   * Metafile pictures (EMF, WMF) each slide may show (its own, its layout's, its master's): [index, parts]. Ordo draws
   * those it can read whole (`pptx-metafiles.ts`).
   */
  metafiles: [number, string[]][];
  /** Speaker notes (`notes.ts`): [`SlideRef.index`, text]. */
  notes: [number, string][];
  /** `p:showPr loop`: the show loops until Esc. */
  loop: boolean;
  /**
   * Clip parts (video, sound and PowerPoint 2010 media relationships of the listed slides, those of
   * `p14:media` and the video elements first), at most `PPTX_IMPORT_LIMITS.clips`: what the job spills and
   * sniffs.
   */
  clips?: string[];
  /** Clip parts past `PPTX_IMPORT_LIMITS.clips` (logged; their posters stay). */
  clipsOver?: number;
  /**
   * Picture parts only the other layouts of the slides' masters show, at most `PPTX_IMPORT_LIMITS.layoutPictures`
   * (`convertLayouts`). Absent: none.
   */
  layoutPictures?: string[];
};

/** A slide's transition and timing (`transition.ts`). */
export type SceneSlideExtra = {
  /** `SlideRef.index`. */
  index: number;
  transition?: SlideTransition;
  /** `advTm`. */
  advanceMs?: number;
  /** What was approximated. */
  note?: string;
};

type Images = { pictures: string[]; metafiles: string[] };

/** Relationship types of clips: PowerPoint 2010's media (`p14:media`), video, then sound. */
const CLIP_TYPES: ReadonlyMap<string, number> = new Map([
  ['media', 0],
  ['video', 1],
  ['audio', 2],
]);

/** Distinct clip parts considered before the best `PPTX_IMPORT_LIMITS.clips` are chosen. */
export const CLIP_CANDIDATES = 4 * PPTX_IMPORT_LIMITS.clips + 1_000;

/**
 * The clip parts of the listed slides (their own relationships: layouts' and masters' clips are drawn as
 * posters), at most `PPTX_IMPORT_LIMITS.clips`: those a `p14:media` or video relationship names first, then
 * sounds (transition and animation sounds are sound relationships too, and are usually not imported).
 */
export function clipParts(
  pkg: Package,
  listed: readonly SlideRef[],
  max: number = PPTX_IMPORT_LIMITS.clips,
): { clips: string[]; over: number } {
  const best = new Map<string, number>();
  for (const ref of listed)
    for (const r of pkg.rels(ref.part)) {
      const rank = CLIP_TYPES.get(relType(r.type));
      if (rank === undefined || r.external || !pkg.has(r.target)) continue;
      const stored = pkg.find(r.target) ?? r.target;
      if (/\.(xml|rels)$/i.test(stored)) continue;
      const was = best.get(stored);
      // A hostile list: enough candidates to choose from, each relationship looked at once.
      if (was === undefined && best.size >= CLIP_CANDIDATES) continue;
      if (was === undefined || rank < was) best.set(stored, rank);
    }
  const ranked = [...best].sort((a, b) => a[1] - b[1]).map(([part]) => part);
  return { clips: ranked.slice(0, max), over: Math.max(0, ranked.length - max) };
}

/** The image relationships of a deck's parts by kind, read once per part (layouts and masters are shared). */
type ImageIndex = (part: string, drawings?: boolean) => Images;

/**
 * 0.16.0 N6 (`SVG_BLIP_ON`): the relationship ids of the SVG parts a part draws, those of its blips that name no raster
 * (only an `asvg:svgBlip`, as `picture.ts` `readBlipFill` reads them). Read only for a part relating an SVG.
 */
function svgOnlyIds(pkg: Package, part: string): Set<string> {
  const out = new Set<string>();
  let root: XNode | undefined;
  try {
    root = pkg.xml(part);
  } catch {
    return out; // the parse says what is wrong with the part
  }
  const stack: XNode[] = root ? [root] : [];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.name === 'a:blip') {
      if (n.attrs['r:embed'] === undefined && n.attrs['r:link'] === undefined) {
        const id = svgBlipId(n);
        if (id) out.add(id);
      }
      continue;
    }
    for (const c of n.children) stack.push(c);
  }
  return out;
}

function imageIndex(pkg: Package, svgBlip: boolean = SVG_BLIP_ON): ImageIndex {
  const images = new Map<string, Images>();
  /**
   * The image relationships of one part, by kind (cached: layouts and masters are shared), with those of the
   * SmartArt drawings it relates to (M6: their shapes are drawn natively, `smartart.ts`).
   */
  const imagesOf = (part: string, drawings = true): Images => {
    let v = images.get(part);
    if (v) return v;
    v = { pictures: [], metafiles: [] };
    let svgOnly: Set<string> | undefined;
    for (const r of pkg.rels(part)) {
      if (drawings && !r.external && relType(r.type) === 'diagramDrawing' && pkg.has(r.target)) {
        const d = imagesOf(pkg.find(r.target) ?? r.target, false);
        v.pictures.push(...d.pictures);
        v.metafiles.push(...d.metafiles);
        continue;
      }
      // The previews of embedded objects a legacy drawing holds (`@ordo/pptx-scene` `ole.ts`).
      if (METAFILE_ON && drawings && !r.external && relType(r.type) === 'vmlDrawing' && pkg.has(r.target)) {
        const d = imagesOf(pkg.find(r.target) ?? r.target, false);
        v.pictures.push(...d.pictures);
        v.metafiles.push(...d.metafiles);
        continue;
      }
      if (r.external || relType(r.type) !== 'image' || !pkg.has(r.target)) continue;
      const stored = pkg.find(r.target) ?? r.target;
      const ext = extensionOf(stored);
      if (METAFILE_EXTENSIONS.has(ext)) v.metafiles.push(stored);
      // Raw SVG is used only by a blip without a raster (0.16.0 N6): else the blip's PNG fallback is its own
      // relationship (design/27 §4).
      else if (ext !== 'svg') v.pictures.push(stored);
      else if (svgBlip && (svgOnly ??= svgOnlyIds(pkg, part)).has(r.id)) v.pictures.push(stored);
    }
    images.set(part, v);
    return v;
  };
  return imagesOf;
}

/** A listed slide's part with its layout, master and theme (each undefined when the deck names none). */
function slideChain(
  pkg: Package,
  ref: SlideRef,
): [string, string | undefined, string | undefined, string | undefined] {
  const layout = pkg.relOfType(ref.part, 'slideLayout')?.target;
  const master = layout === undefined ? undefined : pkg.relOfType(layout, 'slideMaster')?.target;
  const theme = master === undefined ? undefined : pkg.relOfType(master, 'theme')?.target;
  return [ref.part, layout, master, theme];
}

/**
 * The picture parts (`SceneScan.pictures`) of the listed slides, their layouts, masters and themes, in the order the
 * slides first use them: at most `max` (never above `PPTX_IMPORT_LIMITS.pictures`), the rest counted in `over`. It is
 * what `scanDeck` extracts; 0.16.0 HD-4 also reads it for the parts of a split deck before the one a run imports, to
 * know what of the import's budget they take.
 */
export function listedPictures(
  pkg: Package,
  listed: readonly SlideRef[],
  max: number = PPTX_IMPORT_LIMITS.pictures,
  imagesOf: ImageIndex = imageIndex(pkg),
): { pictures: string[]; over: number } {
  const cap = Math.max(0, Math.min(max, PPTX_IMPORT_LIMITS.pictures));
  const pictures = new Set<string>();
  let picturesOver = 0;
  const over = new Set<string>();
  for (const ref of listed)
    for (const part of slideChain(pkg, ref)) {
      if (part === undefined) continue;
      for (const p of imagesOf(part).pictures) {
        if (pictures.has(p) || over.has(p)) continue;
        if (pictures.size < cap) pictures.add(p);
        else if (over.size < PPTX_IMPORT_LIMITS.pictures) {
          over.add(p);
          picturesOver++;
        } else picturesOver++;
      }
    }
  return { pictures: [...pictures], over: picturesOver };
}

/** `SceneScan.layoutPictures`: what the layouts new slides can take show, but for `have`. */
function layoutPictures(
  pkg: Package,
  listed: readonly SlideRef[],
  have: readonly string[],
  imagesOf: ImageIndex,
): string[] {
  const seen = new Set(have);
  const out: string[] = [];
  for (const { layout } of planLayouts(pkg, listed).plans)
    for (const p of imagesOf(layout).pictures) {
      if (seen.has(p) || out.length >= PPTX_IMPORT_LIMITS.layoutPictures) continue;
      seen.add(p);
      out.push(p);
    }
  return out;
}

/**
 * What the import needs of the whole deck before its batches (see the module comment). `limits` (0.16.0 HD-4, one part
 * of a split deck): what the parts before it left of the import's picture and clip counts; never above them.
 */
export function scanDeck(
  pkg: Package,
  listed: readonly SlideRef[],
  limits: { pictures?: number; clips?: number } = {},
  opts: { svgBlip?: boolean } = {},
): SceneScan {
  const imagesOf = imageIndex(pkg, opts.svgBlip ?? SVG_BLIP_ON);
  const pics = listedPictures(pkg, listed, limits.pictures ?? PPTX_IMPORT_LIMITS.pictures, imagesOf);
  const metafiles: [number, string[]][] = [];
  const notes: [number, string][] = [];
  for (const ref of listed) {
    const chain = slideChain(pkg, ref);
    const theme = chain[3];
    const shown = new Set<string>();
    for (const part of chain) {
      if (part === undefined) continue;
      // Theme parts hold no drawn shape: their metafiles are fills the parser does not draw either.
      if (part !== theme)
        for (const m of imagesOf(part).metafiles) if (shown.size < MAX_METAFILES_PER_SLIDE) shown.add(m);
    }
    if (shown.size) metafiles.push([ref.index, [...shown]]);
    const text = readNotes(pkg, ref.part);
    if (text) notes.push([ref.index, text]);
  }
  const clips = clipParts(
    pkg,
    listed,
    Math.max(0, Math.min(limits.clips ?? PPTX_IMPORT_LIMITS.clips, PPTX_IMPORT_LIMITS.clips)),
  );
  // Past the slides' own cap nothing is added; a layout that cannot be read fails later, alone.
  let extra: string[] = [];
  try {
    if (!pics.over) extra = layoutPictures(pkg, listed, pics.pictures, imagesOf);
  } catch {
    extra = [];
  }
  return {
    pictures: pics.pictures,
    picturesOver: pics.over,
    metafiles,
    notes,
    loop: showLoops(pkg),
    ...(clips.clips.length ? { clips: clips.clips } : {}),
    ...(clips.over ? { clipsOver: clips.over } : {}),
    ...(extra.length ? { layoutPictures: extra } : {}),
  };
}

/** Each converted slide's transition and timing, read from its part's tail (`readSlideTransition`). */
export function extrasOf(pkg: Package, result: Pick<ConvertResult, 'slides' | 'listed'>): SceneSlideExtra[] {
  const out: SceneSlideExtra[] = [];
  for (const s of result.slides) {
    const part = result.listed[s.index]?.part;
    if (part === undefined) continue;
    const t = readSlideTransition(pkg, part);
    if (t.transition || t.advanceMs !== undefined) out.push({ index: s.index, ...t });
  }
  return out;
}
