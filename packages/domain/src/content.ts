import type { Slide, SlideObject, SlideRule } from './schemas.ts';

/**
 * A pre-rendered slide's picture file (design/29 §1.6): a content-store file, not a media item, chosen by the
 * output's link worker from `resolved.prerenders` and `state.prerendered` (only it knows which files exist).
 */
export type SlidePicture = { hash: string; w: number; h: number };

/**
 * What a slide draws (design/27 §5 "One rule for every drawer"): one whole-slide picture, contain-fitted
 * under the objects, and the objects bottom first.
 */
export type SlideDrawing = {
  /**
   * The picture under the objects: the slide's PowerPoint reference picture while the slide is set to show
   * it, else the imported page picture of a picture slide; undefined when there is none.
   */
  pictureMediaId?: string;
  /**
   * Whether `pictureMediaId` is the reference picture (`Slide.pptx.refMediaId`), which goLive treats as
   * optional (design/27 §8 "Domain").
   */
  reference: boolean;
  /**
   * The objects drawn, bottom first: every object, only the operator's own on a reference picture, or the live
   * set over a pre-rendered slide's picture.
   */
  objects: SlideObject[];
  /**
   * A pre-rendered slide's picture (design/29 §1.6), under the live set: the reference-picture shape with a
   * file in place of a media item, so drawers keep one path. Set only when the caller passes it.
   */
  picture?: SlidePicture;
};

/** Whether an object came from a PowerPoint import (`origin`), rather than from the operator. */
export function fromImport(o: unknown): boolean {
  const origin = (o as { origin?: unknown } | null | undefined)?.origin;
  return typeof origin === 'object' && origin !== null;
}

/**
 * The reference picture a slide is set to show instead of its imported objects ('Show PowerPoint picture':
 * `pptx.show === 'picture'` with a `refMediaId`), else undefined.
 */
export function referencePicture(slide: Pick<Slide, 'pptx'>): string | undefined {
  const p = (slide as { pptx?: unknown }).pptx as { show?: unknown; refMediaId?: unknown } | undefined;
  if (!p || typeof p !== 'object' || p.show !== 'picture') return undefined;
  return typeof p.refMediaId === 'string' && p.refMediaId ? p.refMediaId : undefined;
}

/**
 * The one fallback rule every drawer follows (design/27 §5 "One rule for every drawer", §7):
 * - a slide set to show its PowerPoint picture (`pptx.show === 'picture'` and `pptx.refMediaId`) draws that
 *   picture and only the objects without `origin`, the ones the operator added in ordo;
 * - any other slide draws its imported page picture (`imported.imageMediaId`, a picture-class slide or a
 *   legacy page) when it has one, and every object. A native or hybrid slide (its art is an ordinary
 *   locked image object at its place in the z-order) has no page picture; a slide still waiting for
 *   LibreOffice (`pptx.pending`) draws what it stores.
 *
 * Outputs (asset worker, scene split, planner), thumbnails, look previews, the editor canvas, previews and
 * the media a goLive ships (`referencedMediaIds`, `slideImages`, `previewMedia`) all read slides through
 * it, so every screen shows the same thing and has every picture it draws. Pure and defensive: it reads
 * unclamped slides too, and returns the slide's own `objects` array when nothing is left out.
 *
 * A pre-rendered slide (design/29 §1.6) is drawn from its stand-in, or, when the caller (an output's link
 * worker) passes its picture file and draws the authored look, as that picture under the live set
 * (`Slide.prerender.live`). The media listers never pass one: the picture is a file, not a media item.
 */
export function slideContent(
  slide: Pick<Slide, 'objects' | 'imported' | 'pptx'> & Partial<Pick<Slide, 'prerender'>>,
  opts: { picture?: SlidePicture; look?: SlideRule['mode'] } = {},
): SlideDrawing {
  const objects: SlideObject[] = Array.isArray(slide.objects) ? slide.objects : [];
  // A pre-rendered slide over its picture (design/29 §1.6): only in the authored look (lyric-only, bands and
  // hidden draw the stand-in's text live), only when the caller has the file, and the listers never pass it.
  const live = (slide as { prerender?: { live?: unknown } }).prerender?.live;
  if (opts.picture && opts.look === 'authored' && Array.isArray(live)) {
    const ids = new Set(live);
    const shown = referencePicture(slide) ? objects.filter((o) => !fromImport(o)) : objects;
    return { picture: opts.picture, reference: false, objects: shown.filter((o) => ids.has(o?.id)) };
  }
  const ref = referencePicture(slide);
  if (ref) return { pictureMediaId: ref, reference: true, objects: objects.filter((o) => !fromImport(o)) };
  const page = (slide.imported as { imageMediaId?: unknown } | undefined)?.imageMediaId;
  return {
    pictureMediaId: typeof page === 'string' && page ? page : undefined,
    reference: false,
    objects,
  };
}

/**
 * The media id prefix of a pre-rendered slide's picture file in a pictured form (`picturedForm`): made by an
 * output's link worker only, never stored, never given to the media listers.
 */
export const PICTURE_MEDIA_PREFIX = 'pic:';

/**
 * B2 (ADR 0018): what an output draws for a slide with a live set over its picture: the slide with only its live
 * objects (`slideContent`'s drawn objects, z order kept, so on a reference-picture slide only the operator's own)
 * and the picture file as its page picture (`imported.imageMediaId`, contain-fitted under the objects by every
 * drawer), without the record and without the PowerPoint picture switch (so `referencePicture` is undefined),
 * the lyric box kept only when it is live. Every other field is the slide's (the background stays its own layer).
 * Pure; never mutates its input. Built by the output's link only; never stored and never listed for media.
 */
export function picturedForm(slide: Slide, live: readonly string[], pictureMediaId: string): Slide {
  const ids = new Set(live);
  const objects = slideContent(slide).objects.filter((o) => ids.has(o?.id));
  const { prerender: _p, pptx, imported: _i, lyricObjectId, ...rest } = slide;
  const out: Slide = {
    ...rest,
    objects,
    imported: { fileId: pictureMediaId, page: 0, imageMediaId: pictureMediaId },
  };
  if (pptx) {
    const { show: _s, ...keep } = pptx;
    out.pptx = keep;
  }
  if (lyricObjectId && ids.has(lyricObjectId)) out.lyricObjectId = lyricObjectId;
  return out;
}

/**
 * Every media id a slide draws as a picture, in drawing order and once each: its picture
 * (`slideContent`), then its image objects' media (a video's poster where the media is a video). What a
 * drawer must be given, and what it needs no more of.
 */
export function drawnMediaIds(slide: Pick<Slide, 'objects' | 'imported' | 'pptx'>): string[] {
  const c = slideContent(slide);
  const out = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === 'string' && id) out.add(id);
  };
  add(c.pictureMediaId);
  for (const o of c.objects) if (o?.type === 'image') add(o.mediaId);
  return [...out];
}

/**
 * Every geometry file a slide draws (`ShapeGeom.ref` of its shapes' geometries and its pictures' masks,
 * M6 round 2), in drawing order and once each: what a drawer reads before it draws the slide, as it decodes
 * the pictures of `drawnMediaIds`. Refs as stored: the hub's are SHA-256 names (`isGeomFileRef`), the
 * converter's placeholders until the hub replaces them.
 */
export function drawnGeomRefs(slide: Pick<Slide, 'objects' | 'imported' | 'pptx'>): string[] {
  const out = new Set<string>();
  for (const o of slideContent(slide).objects) {
    const g =
      o?.type === 'shape'
        ? (o as { geom?: unknown }).geom
        : o?.type === 'image'
          ? (o as { mask?: unknown }).mask
          : undefined;
    const ref = g && typeof g === 'object' ? (g as { ref?: unknown }).ref : undefined;
    if (typeof ref === 'string' && ref) out.add(ref);
  }
  return [...out];
}

/**
 * Whether `o` is a backdrop: an importer's full-slide solid or gradient background drawn as the slide's
 * bottom shape (`origin.role: 'bg'`, unlocked: a PowerPoint slide's background fill, a ProPresenter slide's
 * own colour or its presentation's background), which a background put over the slide replaces.
 */
export function isBackdrop(o: unknown): boolean {
  const x = o as { type?: unknown; locked?: unknown; origin?: { role?: unknown } } | null | undefined;
  return x?.type === 'shape' && x.locked !== true && x.origin?.role === 'bg';
}

/** `objects` without the backdrops at their bottom (`isBackdrop`); the array itself when it has none. */
export function withoutBackdropObjects<T>(objects: T[]): T[] {
  let n = 0;
  while (n < objects.length && isBackdrop(objects[n])) n++;
  return n ? objects.slice(n) : objects;
}

const withoutBackdropsMemo = new WeakMap<object, object>();

/**
 * `slide` without its backdrops (`withoutBackdropObjects`): what a slide shows over a playlist item's
 * Background override (`Cue.backgroundOverride`), so the item's picture is not hidden by the colour the
 * slide was imported on. The slide itself when it has none; memoised per slide object, so a drawer keyed
 * by the slide sees one object.
 */
export function withoutBackdrops<T extends Pick<Slide, 'objects'>>(slide: T): T {
  const objects = Array.isArray(slide?.objects) ? slide.objects : [];
  const kept = withoutBackdropObjects(objects);
  if (kept === objects) return slide;
  const hit = withoutBackdropsMemo.get(slide);
  if (hit) return hit as T;
  const out = { ...slide, objects: kept };
  withoutBackdropsMemo.set(slide, out);
  return out;
}
