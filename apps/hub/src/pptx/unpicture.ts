/**
 * B5 Part A, "Make shapes editable" (Q62, Q91): a stored picture of shapes (an image of origin role 'raster' with its
 * provenance, `ObjectOrigin.raster`) turned back into the shapes it was drawn from, in its slide, every other object
 * and edit of the slide kept. The hub converts the one deck slide again in put-back mode (`EmitOptions.rasterPutBack`,
 * no picture drawn, `reimport.ts`), and `spliceUnpicture` puts the run's objects in the picture's place. Pure.
 *
 * Owner OQ5 (orchestrator defaults pending owner review): a picture that was moved takes its shapes with it; after a
 * resize or a turn (a flip or a crop counts as one) they come back where and at the size they were imported (scaling
 * text boxes would change their line breaks), and the result says so; and the run stays a picture when the spliced slide would pass 200 objects
 * (`PICTURE_COUNTS.objects`, the screens' clamp) or 65,536 stored path points (`GEOM_COST.slidePoints`). Q91: all or
 * nothing per run: a run holding a shape over the converter limits stays a picture (the converter says so).
 */
import { newId, parsePathData, pathDataPoints, RASTER_EDIT_ON, Slide, type SlideObject } from '@ordo/domain';
import { type EasyOptions, PICTURE_COUNTS, planRecord } from '@ordo/domain/prerender.ts';
import type { PptxReimportReq, PptxUnpictured } from '@ordo/protocol';
import type { PutBackResult } from '@ordo/pptx-scene';
import { GEOM_COST } from '@ordo/renderer/geom/cost.ts';
import { digestMatches, importDigest } from './digest.ts';

/** Why a picture stays a picture (`PptxReimportResult.unpictured`). */
export type UnpictureRefusal = Extract<PptxUnpictured, { refused: string }>['refused'];

/** The picture to turn back into shapes, and its deck slide (`origin.raster.slide`, else the slide's `pptx.index`). */
export type UnpictureTarget = { index: number; at: number } | { refused: 'gone' | 'whole' };

/**
 * The picture `objectId` of `slide` as a put-back can use it: an image of origin role 'raster' with its provenance,
 * drawn from the deck `deck` (`origin.raster.file`, when written, is the presentation's deck: a picture pasted from
 * another deck is refused), its deck slide known. Else `gone`; `whole` for a slide stored as its picture file.
 */
export function unpictureTarget(slide: Slide, objectId: string, deck: string): UnpictureTarget {
  // A slide stored as its picture file (B1, `withFullSlide`): the stored objects are its stand-in, and the file holds
  // the slide with the picture, which a splice of the stand-in would leave as it is (the key and the editor read it).
  if (slide.prerender?.file) return { refused: 'whole' };
  const at = slide.objects.findIndex((o) => o.id === objectId);
  const o = slide.objects[at];
  const raster = o?.type === 'image' && o.origin?.role === 'raster' ? o.origin.raster : undefined;
  if (!raster) return { refused: 'gone' };
  if (raster.file !== undefined && raster.file !== deck) return { refused: 'gone' };
  if (slide.pptx && slide.pptx.fileId !== deck) return { refused: 'gone' };
  const index = raster.slide ?? slide.pptx?.index;
  if (index === undefined) return { refused: 'gone' };
  return { index, at };
}

export type SpliceOptions = {
  /** The presentation's deck (`Presentation.source.fileId`). */
  deck: string;
  /** The pre-render record's options when the hub keeps heavy slides whole (`planRecord`, as `rebuild`). */
  record?: EasyOptions;
  /**
   * The stored points of a geometry file (`ShapeGeom.ref`), read bounded by `GEOM_FILE_MAX_BYTES`; undefined when it
   * cannot be read (missing, too large, not a geometry), and the paths stored beside the ref are counted instead, as
   * the screens then draw them (`renderer/geom/stored.ts` `resolvedGeom`).
   */
  geomPoints?: (ref: string) => number | undefined;
  /** A new object id (`newId` by default). */
  newId?: () => string;
};

export type Spliced = {
  slide: Slide;
  shapes: number;
  /** Where the shapes went: as imported in the picture's place, moved with it, or as imported (resized or turned). */
  placed: 'same' | 'moved' | 'imported';
};

/** How many new ids a colliding object may be offered before the splice gives up (`newId` collides next to never). */
const ID_TRIES = 8;

/** A picture flipped, or cropped on any side: what it shows is not its shapes as they come back. */
function reshaped(o: SlideObject): boolean {
  if (o.type !== 'image') return false;
  const c = o.crop;
  return !!o.flipH || !!o.flipV || (!!c && (c.l !== 0 || c.t !== 0 || c.r !== 0 || c.b !== 0));
}

/** Within a logical px. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/**
 * The stored path points of an object: its geometry file's by `geomPoints` when that file is read, else its inline
 * paths (what the screens draw while the file is unread or invalid).
 */
function pointsOf(o: SlideObject, geomPoints: (ref: string) => number | undefined): number {
  const geom = o.type === 'shape' ? o.geom : o.type === 'image' ? o.mask : undefined;
  if (!geom) return 0;
  const inFile = geom.ref ? geomPoints(geom.ref) : undefined;
  if (inFile !== undefined) return inFile;
  let n = 0;
  for (const p of geom.paths ?? []) n += pathDataPoints(parsePathData(p.d));
  return n;
}

/**
 * The stored slide `cur` with its picture `objectId` replaced by the put-back objects `put.ids` of the fresh slide
 * `fresh` (one deck slide converted again with `EmitOptions.rasterPutBack`), at the picture's z position: every other
 * object of `cur`, and the slide's own settings, as they are. Ids the slide already uses are made new, and the run's
 * group numbers are moved past the slide's own. Then the slide is parsed, its import digest written again (only for a
 * slide unedited since its import: an edited one keeps its old digest and stays edited), and its pre-render record
 * planned (`opts.record`), as a re-import's `rebuild` does. Refused, nothing changed: `gone` (no
 * such picture), `whole` (stored as its picture file), `limit` (Q91), `changed` (no run of the fresh conversion is the
 * picture's, or an object is missing), `objects` or `points` (OQ5).
 */
export function spliceUnpicture(
  cur: Slide,
  fresh: Slide,
  put: PutBackResult | undefined,
  objectId: string,
  opts: SpliceOptions,
): Spliced | { refused: UnpictureRefusal } {
  const target = unpictureTarget(cur, objectId, opts.deck);
  if ('refused' in target) return target;
  if (!put) return { refused: 'changed' };
  if ('refused' in put) return { refused: put.refused };
  const byId = new Map(fresh.objects.map((o) => [o.id, o] as const));
  const run: SlideObject[] = [];
  for (const id of put.ids) {
    const o = byId.get(id);
    if (!o) return { refused: 'changed' };
    run.push(structuredClone(o));
  }
  if (!run.length) return { refused: 'changed' };
  const pic = cur.objects[target.at]!;
  const others = cur.objects.filter((_, i) => i !== target.at);
  if (others.length + run.length > PICTURE_COUNTS.objects) return { refused: 'objects' };
  const geomPoints = opts.geomPoints ?? (() => undefined);
  // Counted until the budget is passed: no file is read past it (one at the bound holds about 150,000 points and
  // takes about 26 ms to read and count; a slide of 200 such refs would block the job for seconds).
  let points = 0;
  for (const o of [...others, ...run]) {
    points += pointsOf(o, geomPoints);
    if (points > GEOM_COST.slidePoints) return { refused: 'points' };
  }

  // Placement (OQ5): where the picture is now against where the fresh run is. A flipped or cropped picture shows its
  // shapes otherwise than they come back, so it counts as turned or resized: as imported, and the result says so.
  const b = pic.box;
  const r = put.rect;
  let placed: Spliced['placed'] = 'imported';
  if (!b.rotation && !reshaped(pic) && near(b.w, r.w) && near(b.h, r.h))
    placed = near(b.x, r.x) && near(b.y, r.y) ? 'same' : 'moved';
  if (placed === 'moved') {
    const dx = b.x - r.x;
    const dy = b.y - r.y;
    for (const o of run) o.box = { ...o.box, x: o.box.x + dx, y: o.box.y + dy };
  }
  // Ids: new where the slide (or the picture itself) already uses one, never one in use or still to come in the run
  // (`Slide` does not check that ids are unique). Groups: the run's numbers moved past every number the slide uses.
  const make = opts.newId ?? newId;
  const used = new Set([pic.id, ...others.map((o) => o.id)]);
  const ahead = new Map<string, number>();
  for (const o of run) ahead.set(o.id, (ahead.get(o.id) ?? 0) + 1);
  let top = 0;
  for (const o of others) if (o.origin?.group !== undefined) top = Math.max(top, o.origin.group);
  const groups = new Map<number, number>();
  for (const o of run) {
    const own = o.id;
    ahead.set(own, ahead.get(own)! - 1);
    if (used.has(own)) {
      let id: string | undefined;
      for (let i = 0; i < ID_TRIES && id === undefined; i++) {
        const c = make();
        if (!used.has(c) && !ahead.get(c)) id = c;
      }
      if (id === undefined) return { refused: 'changed' };
      o.id = id;
    }
    used.add(o.id);
    const g = o.origin?.group;
    if (o.origin && g !== undefined) {
      let n = groups.get(g);
      if (n === undefined) groups.set(g, (n = ++top));
      o.origin = { ...o.origin, group: n };
    }
  }
  const next: Slide = {
    ...cur,
    objects: [...others.slice(0, target.at), ...run, ...others.slice(target.at)],
  };
  const parsed = Slide.safeParse(next);
  if (!parsed.success) return { refused: 'changed' };
  const out = opts.record ? planRecord(parsed.data, opts.record) : parsed.data;
  // A slide unedited since its import stays so (its digest is the spliced objects'). An edited one keeps its old
  // digest, which matches nothing once the picture is gone: it stays edited, so a later Re-import keeps it and the
  // operator's edits instead of regenerating it from the deck.
  if (out.pptx && digestMatches(cur.objects, cur.pptx?.digest))
    out.pptx = { ...out.pptx, digest: importDigest(out.objects) };
  return { slide: out, shapes: put.shapes, placed };
}

/**
 * Why a re-import request with `unpicture` is refused (the route answers 400 with this code), or undefined: 'off' while
 * the feature's switch is off (`on`, default `RASTER_EDIT_ON`), 'bad_request' unless it names exactly one slide and asks
 * for nothing else (no `reset`, `keep` or `rasters`). A request without `unpicture` is never refused here.
 */
export function unpictureRefusal(
  body: PptxReimportReq,
  on: boolean = RASTER_EDIT_ON,
): { code: 'off' | 'bad_request'; message: string } | undefined {
  if (body.unpicture === undefined) return undefined;
  if (!on) return { code: 'off', message: 'Make shapes editable is off on this hub' };
  if (body.slideIds?.length !== 1 || body.reset || body.keep || body.rasters)
    return { code: 'bad_request', message: 'unpicture takes exactly one slide id and nothing else' };
  return undefined;
}
