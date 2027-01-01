import { type Box, newId, type Presentation, type Slide, type SlideObject } from '@ordo/domain';
import { ORDO_SRC } from '@ordo/domain/objectOrigin.ts';
import type { ZOrder } from '../ops.ts';
import { fitTable } from '../tableFit.ts';
import { scaleContent, uniformScale } from './groupScale.ts';
import { withSlide } from './common.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import {
  deletableIds,
  lockPins,
  placeableIds,
  reorderableIds,
  unlockedCopy,
  userLockOf,
} from './userLock.ts';

/** The switch the selection ops read (follow-up 0.17.0 item 2, `OBJECT_LOCK_ON`), an injected default. */
type LockTools = Pick<EditorTools018, 'objectLock'>;

/*
 * Group ops (M4 item B; design/27 §11 item 5 "Groups and shape+text pairs", "Locked objects"). A flattened
 * PowerPoint group, or a shape with its text (a TextObject over a ShapeObject), is a set of objects sharing
 * `origin.group`: a click selects them together, Alt-click (long-press on touch) one member. Every op takes
 * the selected ids, acts on them as one block in one undo step, and returns `p` itself when nothing changes.
 *
 * Locked objects (`locked`: PowerPoint art, SmartArt and table grids) can be moved, resized, deleted and
 * reordered, nothing else; art keeps its aspect when resized.
 *
 * Boxes: `x, y, w, h` is the unrotated box, `rotation` (degrees, clockwise on screen) turns it about its
 * centre, as every drawer and the editor's Konva nodes draw it.
 */

/**
 * The editor's object selection: `ids` in the slide's z order (bottom first), `primary` one of them, the
 * object the Object panel edits. The store keeps it as `objectIds` and `objectId` (`editorStore.ts`).
 */
export type Selection = { ids: string[]; primary: string };

/** Whether an object is locked: move, resize, delete and z-order only (text and geometry read-only). */
export function isLocked(o: Pick<SlideObject, 'locked'>): boolean {
  return o.locked === true;
}

/**
 * Whether resizing keeps the object's aspect: a locked picture (LibreOffice's art for a chart, SmartArt or
 * WordArt, drawn stretched to its box), which a free resize would distort (design/27 §11 "Locked objects"), and a QR
 * code, which is square.
 */
export function keepsAspect(o: Pick<SlideObject, 'locked' | 'type'> & { qr?: string }): boolean {
  return (isLocked(o) && o.type === 'image') || (o.type === 'shape' && !!o.qr);
}

/** Whether any of `objects` belongs to a group ('Ungroup' applies). */
export function hasGroup(objects: readonly Pick<SlideObject, 'origin'>[]): boolean {
  return objects.some((o) => o.origin?.group !== undefined);
}

/**
 * The objects a click on `objectId` selects: every object of the slide sharing its `origin.group`, in z
 * order; just itself when it has none (or with Alt, which the canvas handles by not calling this). Empty
 * when the object is not on the slide.
 */
export function groupMembers(s: Pick<Slide, 'objects'>, objectId: string): string[] {
  const o = s.objects.find((x) => x.id === objectId);
  if (!o) return [];
  const g = o.origin?.group;
  if (g === undefined) return [objectId];
  return s.objects.filter((x) => x.origin?.group === g).map((x) => x.id);
}

/**
 * What a press on `objectId` selects (the canvas; design/27 §11 item 5), from the current selection:
 * - plain: its group (`groupMembers`), or the current selection kept when it is already in it, so a press on
 *   a selected object starts dragging the whole selection; it becomes the primary;
 * - Alt (long-press on touch): that one member;
 * - Shift: its group added to the selection, or taken out when all of it is selected; Shift+Alt the one
 *   member. `undefined` when nothing is left selected.
 * The ids come in the slide's z order.
 */
export function clickSelection(
  s: Pick<Slide, 'objects'>,
  current: { ids: readonly string[]; primary?: string },
  objectId: string,
  mods: { alt?: boolean; shift?: boolean } = {},
): Selection | undefined {
  if (!s.objects.some((o) => o.id === objectId)) return undefined;
  const ordered = (want: Set<string>) => s.objects.filter((o) => want.has(o.id)).map((o) => o.id);
  const have = new Set(current.ids.filter((id) => s.objects.some((o) => o.id === id)));
  const unit = mods.alt ? [objectId] : groupMembers(s, objectId);
  if (mods.shift) {
    if (unit.every((id) => have.has(id))) {
      for (const id of unit) have.delete(id);
      const ids = ordered(have);
      if (!ids.length) return undefined;
      const primary = current.primary && have.has(current.primary) ? current.primary : ids[ids.length - 1]!;
      return { ids, primary };
    }
    for (const id of unit) have.add(id);
    return { ids: ordered(have), primary: objectId };
  }
  if (mods.alt) return { ids: [objectId], primary: objectId };
  if (have.has(objectId)) return { ids: ordered(have), primary: objectId };
  return { ids: unit, primary: objectId };
}

// ---- box select and select all (0.18 ES1, `MARQUEE_ON`, `SELECT_ALL_ON`) ----------------------------------

/** A rectangle in slide units, from any two corners (a drag in any direction). */
export type SlideRect = { x0: number; y0: number; x1: number; y1: number };

/** `r` with x0 <= x1 and y0 <= y1. */
export function normRect(r: SlideRect): SlideRect {
  return {
    x0: Math.min(r.x0, r.x1),
    y0: Math.min(r.y0, r.y1),
    x1: Math.max(r.x0, r.x1),
    y1: Math.max(r.y0, r.y1),
  };
}

/** Whether the box as drawn (turned about its centre) and `r` (normalised) meet, their edges included. */
function meets(b: Box, r: SlideRect): boolean {
  const o = boundsOf(b);
  if (o.x1 < r.x0 || o.x0 > r.x1 || o.y1 < r.y0 || o.y0 > r.y1) return false;
  const a = (b.rotation ?? 0) * RAD;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const m = centre(b);
  const dx = (r.x0 + r.x1) / 2 - m.x;
  const dy = (r.y0 + r.y1) / 2 - m.y;
  const hw = (r.x1 - r.x0) / 2;
  const hh = (r.y1 - r.y0) / 2;
  // The same along the box's own sides: the corner of a turned box's bounds is empty.
  return (
    Math.abs(dx * c + dy * s) <= Math.abs(b.w) / 2 + hw * Math.abs(c) + hh * Math.abs(s) &&
    Math.abs(dy * c - dx * s) <= Math.abs(b.h) / 2 + hw * Math.abs(s) + hh * Math.abs(c)
  );
}

/**
 * Whether a box select or select all may pick `o` on its own: not a locked object alone (art, SmartArt, table
 * grids: a click still selects those), not the slide's backdrop (`origin.role 'bg'`, which fills the slide and
 * would be in every box), and (follow-up 0.17.0 item 2, OBJECT_LOCK_ON) not a user-locked one, Lock or Lock position
 * only. A group member counts with its group (`marqueeSelection`).
 */
function pickable(o: Pick<SlideObject, 'locked' | 'lock' | 'origin'>, tools: LockTools): boolean {
  return !isLocked(o) && o.origin?.role !== 'bg' && userLockOf(o, tools) === undefined;
}

/**
 * The units of `objects` a box select or select all considers: an existing group (`origin.group`) as one unit of
 * all its members, in z order of its first member, every other object alone. A unit is skipped when none of its
 * members is pickable (`pickable`); a group's locked members come along with it, as a click on it selects them.
 */
function unitsOf<T extends Pick<SlideObject, 'id' | 'locked' | 'lock' | 'origin'>>(
  objects: readonly T[],
  tools: LockTools,
): T[][] {
  const groups = new Map<number, T[]>();
  const units: T[][] = [];
  for (const o of objects) {
    const g = o.origin?.group;
    if (g === undefined) {
      if (pickable(o, tools)) units.push([o]);
      continue;
    }
    let u = groups.get(g);
    if (!u) {
      u = [];
      groups.set(g, u);
      units.push(u);
    }
    u.push(o);
  }
  return units.filter((u) => u.some((o) => pickable(o, tools)));
}

/**
 * What a box select (a drag from empty space over the canvas) selects: every object whose drawn bounds
 * (`boundsOf` of `boxOf(o)`, a table's grown height) lie wholly inside `rect`; a group only when all its members
 * do, then all of them. With `touching` (Decks, as Google Slides does), every object the box meets, and a group when it
 * meets one member. Locked objects alone and the backdrop are skipped (`pickable`). With `add` (Shift) the
 * result is joined to `current` and the current primary kept. Ids in z order, primary the topmost picked;
 * `undefined` when nothing is picked (a plain box select over nothing clears the selection), and `current`
 * unchanged for a box of no area.
 */
export function marqueeSelection<T extends Pick<SlideObject, 'id' | 'box' | 'locked' | 'lock' | 'origin'>>(
  objects: readonly T[],
  rect: SlideRect,
  current: { ids: readonly string[]; primary?: string },
  opts: { add?: boolean; touching?: boolean; boxOf?: (o: T) => Box; tools?: LockTools } = {},
): Selection | undefined {
  const r = normRect(rect);
  const keep = (): Selection | undefined =>
    current.ids.length
      ? { ids: [...current.ids], primary: current.primary ?? current.ids.at(-1)! }
      : undefined;
  if (!(r.x1 > r.x0 && r.y1 > r.y0)) return keep();
  const boxOf = opts.boxOf ?? ((o: T) => o.box);
  const inside = (o: T) => {
    const b = boundsOf(boxOf(o));
    return b.x0 >= r.x0 && b.y0 >= r.y0 && b.x1 <= r.x1 && b.y1 <= r.y1;
  };
  const picked = new Set<string>();
  const hit = (u: T[]) => (opts.touching ? u.some((o) => meets(boxOf(o), r)) : u.every(inside));
  for (const u of unitsOf(objects, opts.tools ?? tools018Of()))
    if (hit(u)) for (const o of u) picked.add(o.id);
  const have = new Set(opts.add ? current.ids : []);
  for (const id of picked) have.add(id);
  const ids = objects.filter((o) => have.has(o.id)).map((o) => o.id);
  if (!ids.length) return undefined;
  if (opts.add && current.primary && have.has(current.primary)) return { ids, primary: current.primary };
  const top = objects.filter((o) => picked.has(o.id)).at(-1);
  return { ids, primary: top ? top.id : ids.at(-1)! };
}

/**
 * Ctrl/Cmd+A on the canvas: every unit `marqueeSelection` could pick, in z order, primary the topmost;
 * `undefined` on a slide with nothing to select.
 */
export function selectAllIds<T extends Pick<SlideObject, 'id' | 'locked' | 'lock' | 'origin'>>(
  objects: readonly T[],
  tools: LockTools = tools018Of(),
): Selection | undefined {
  const want = new Set<string>();
  for (const u of unitsOf(objects, tools)) for (const o of u) want.add(o.id);
  const ids = objects.filter((o) => want.has(o.id)).map((o) => o.id);
  return ids.length ? { ids, primary: ids.at(-1)! } : undefined;
}

// ---- inside a group (0.18 ES3, `GROUP_INSIDE_ON`) -------------------------------------------------------

/**
 * Click again: what the release of a press on `objectId` selects, from the selection `before` the press. When the
 * pointer did not move past the drag threshold, no modifier was held, and `before` was exactly the clicked
 * object's whole group (2+ members), or another member of that group selected alone, the clicked member is
 * selected alone. `undefined` otherwise (the press's own selection stands).
 */
export function releaseSelection(
  s: Pick<Slide, 'objects'>,
  before: { ids: readonly string[] },
  objectId: string,
  press: { moved: boolean; alt?: boolean; shift?: boolean },
): Selection | undefined {
  if (press.moved || press.alt || press.shift) return undefined;
  const members = groupMembers(s, objectId);
  if (members.length < 2) return undefined;
  const had = new Set(before.ids);
  const whole = had.size === members.length && members.every((id) => had.has(id));
  const sibling = had.size === 1 && !had.has(objectId) && members.some((id) => had.has(id));
  if (!whole && !sibling) return undefined;
  return { ids: [objectId], primary: objectId };
}

/**
 * Escape goes up a level: a member of a group selected alone -> its whole group; anything else -> nothing
 * (`undefined`). (Text being typed -> the member selected is the inline editor's own Escape.)
 */
export function escapeSelection(s: Pick<Slide, 'objects'>, ids: readonly string[]): Selection | undefined {
  if (ids.length !== 1) return undefined;
  const members = groupMembers(s, ids[0]!);
  return members.length > 1 ? { ids: members, primary: ids[0]! } : undefined;
}

/**
 * The dashed outline drawn around a member's group while that member is selected alone: the group box of all
 * its members; `undefined` for anything else.
 */
export function groupOutline(
  s: Pick<Slide, 'objects'>,
  ids: readonly string[],
  boxOf: (o: SlideObject) => Box = (o) => o.box,
): Box | undefined {
  if (ids.length !== 1) return undefined;
  const members = groupMembers(s, ids[0]!);
  if (members.length < 2) return undefined;
  const want = new Set(members);
  return groupBox(s.objects.filter((o) => want.has(o.id)).map((o) => ({ box: boxOf(o) })));
}

// ---- geometry --------------------------------------------------------------------------------------------

type Pt = { x: number; y: number };
const RAD = Math.PI / 180;

function turn(p: Pt, deg: number): Pt {
  if (!deg) return p;
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The axis-aligned bounds of a box as drawn (turned about its centre). */
export function boundsOf(b: Box): { x0: number; y0: number; x1: number; y1: number } {
  const r = b.rotation ?? 0;
  if (!(r % 360)) return { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
  const c = Math.abs(Math.cos(r * RAD));
  const s = Math.abs(Math.sin(r * RAD));
  const hw = (Math.abs(b.w) * c + Math.abs(b.h) * s) / 2;
  const hh = (Math.abs(b.w) * s + Math.abs(b.h) * c) / 2;
  const m = centre(b);
  return { x0: m.x - hw, y0: m.y - hh, x1: m.x + hw, y1: m.y + hh };
}

/**
 * The group box of a selection: the unrotated bounding box of its members as drawn, which the Konva
 * Transformer spans and the Object panel's box editor edits. `undefined` for no objects.
 */
export function groupBox(objects: readonly Pick<SlideObject, 'box'>[]): Box | undefined {
  if (!objects.length) return undefined;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const o of objects) {
    const b = boundsOf(o.box);
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  return { x: tidy(x0), y: tidy(y0), w: tidy(x1 - x0), h: tidy(y1 - y0), rotation: 0 };
}

/**
 * A rectangle as Konva's Transformer reports it (`x, y` its top-left corner as drawn, turned by `rotation`
 * about that corner, in stage px) as a slide Box (turned about its centre), at `scale` stage px per slide
 * px.
 */
export function boxFromCorner(
  r: { x: number; y: number; width: number; height: number; rotation: number },
  scale: number,
): Box {
  const w = r.width / scale;
  const h = r.height / scale;
  const half = turn({ x: w / 2, y: h / 2 }, r.rotation);
  const cx = r.x / scale + half.x;
  const cy = r.y / scale + half.y;
  return { x: tidy(cx - w / 2), y: tidy(cy - h / 2), w: tidy(w), h: tidy(h), rotation: tidy(r.rotation) };
}

/** Float noise from the transform maths off a coordinate (1/1000 px), so stored boxes stay readable. */
function tidy(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** A rotation in (-180, 180], to 1/10 degree. */
function normRotation(deg: number): number {
  let r = Math.round(deg * 10) / 10;
  r %= 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return r === 0 ? 0 : r;
}

const sameBox = (a: Box, b: Box) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && (a.rotation ?? 0) === (b.rotation ?? 0);

/**
 * One member's box under the group transform from `from` to `to`: its centre mapped by the group's affine
 * (scaled about the group box, turned about the group centre), its size scaled along its own axes (a
 * rotated member scales by the group's scale seen along its axes), its rotation turned with the group.
 * Font sizes, insets and stroke widths are not boxes: they do not scale. A locked object keeps its rotation
 * (its centre still follows the group), and a locked picture and a QR code their aspect.
 */
export function transformMember(
  o: Parameters<typeof keepsAspect>[0] & Pick<SlideObject, 'box'>,
  from: Box,
  to: Box,
): Box {
  const b = o.box;
  const fr = from.rotation ?? 0;
  const tr = to.rotation ?? 0;
  const sx = from.w ? Math.abs(to.w / from.w) : 1;
  const sy = from.h ? Math.abs(to.h / from.h) : 1;
  const dr = tr - fr;
  if (sx === 1 && sy === 1 && !(dr % 360)) {
    // A move: every member by the same delta, exactly.
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    return { ...b, x: b.x + dx, y: b.y + dy };
  }
  const fc = centre(from);
  const tc = centre(to);
  const local = turn({ x: centre(b).x - fc.x, y: centre(b).y - fc.y }, -fr);
  const mapped = turn({ x: local.x * sx, y: local.y * sy }, tr);
  const c = { x: tc.x + mapped.x, y: tc.y + mapped.y };
  // The member's own axes in the group's frame, and the group's scale along each of them.
  const a = ((b.rotation ?? 0) - fr) * RAD;
  let kx = Math.hypot(sx * Math.cos(a), sy * Math.sin(a));
  let ky = Math.hypot(sx * Math.sin(a), sy * Math.cos(a));
  if (keepsAspect(o)) kx = ky = Math.min(kx, ky);
  const w = Math.max(1, tidy(b.w * kx));
  const h = Math.max(1, tidy(b.h * ky));
  const rotation = isLocked(o) || !(dr % 360) ? (b.rotation ?? 0) : normRotation((b.rotation ?? 0) + dr);
  return { x: tidy(c.x - w / 2), y: tidy(c.y - h / 2), w, h, rotation };
}

// ---- the ops ---------------------------------------------------------------------------------------------

/** `s` with `fn` applied to each object of `ids` (an object `fn` returns unchanged stays the same object). */
function mapMembers(s: Slide, ids: readonly string[], fn: (o: SlideObject) => SlideObject): Slide {
  const want = new Set(ids);
  let changed = false;
  const objects = s.objects.map((o) => {
    if (!want.has(o.id)) return o;
    const next = fn(o);
    if (next !== o) changed = true;
    return next;
  });
  return changed ? { ...s, objects } : s;
}

/**
 * Move `ids` by (dx, dy) in slide units (a drag of the selection, arrow-key nudges). Locked objects move too; a
 * user-locked one does not, nor a group with one (follow-up 0.17.0 item 2, `placeableIds`): the rest of a mixed
 * selection moves.
 */
export function moveObjects(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  dx: number,
  dy: number,
  tools: LockTools = tools018Of(),
): Presentation {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return p;
  return withSlide(p, slideId, (s) =>
    mapMembers(s, placeableIds(s.objects, ids, tools), (o) => ({
      ...o,
      box: { ...o.box, x: o.box.x + dx, y: o.box.y + dy },
    })),
  );
}

/**
 * The Transformer over a multi-object selection: its box went from `from` (the members' bounding box,
 * unrotated) to `to` (moved, scaled, turned about its centre). Every member's box is scaled about the group
 * box and turned about the group centre; font sizes, insets and stroke widths do not scale. A locked art
 * picture keeps its aspect. A single object goes through the editor's own box update, not this. The user-locked
 * members of a mixed selection, and a group with one, keep their boxes (`placeableIds`, follow-up 0.17.0 item 2).
 */
export function transformGroup(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  from: Box,
  to: Box,
  opts: { scaleContent?: boolean; contentScale?: number } = {},
  tools: LockTools = tools018Of(),
): Presentation {
  const finite = [
    from.x,
    from.y,
    from.w,
    from.h,
    to.x,
    to.y,
    to.w,
    to.h,
    from.rotation ?? 0,
    to.rotation ?? 0,
  ];
  if (!finite.every(Number.isFinite) || sameBox(from, to)) return p;
  // 0.18 ES4: a uniform corner scale of a whole group scales its members' content too (groupScale.ts). The panel
  // passes its typed side's factor (`contentScale`): its other side is rounded to a whole pixel.
  const k = opts.scaleContent
    ? opts.contentScale !== undefined && opts.contentScale > 0 && Number.isFinite(opts.contentScale)
      ? opts.contentScale
      : uniformScale(from, to)
    : undefined;
  return withSlide(p, slideId, (s) =>
    mapMembers(s, placeableIds(s.objects, ids, tools), (o) => {
      const box = transformMember(o, from, to);
      if (k !== undefined && k !== 1) {
        const scaled = { ...scaleContent(o, k), box } as SlideObject;
        return fitTable(o, scaled);
      }
      // A fixed-row table grows the rows the change left its text short of by more than before (narrower
      // columns, a shorter box; tableFit.ts).
      return sameBox(box, o.box) ? o : fitTable(o, { ...o, box });
    }),
  );
}

/**
 * Delete `ids` (locked ones too, not the user-locked ones of follow-up 0.17.0 item 2: `deletableIds`, Q5); the slide's
 * `lyricObjectId` is cleared when its lyric object goes.
 */
export function deleteObjects(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): Presentation {
  return withSlide(p, slideId, (s) => {
    const gone = new Set(deletableIds(s.objects, ids, tools));
    if (!s.objects.some((o) => gone.has(o.id))) return s;
    const next: Slide = { ...s, objects: s.objects.filter((o) => !gone.has(o.id)) };
    if (s.lyricObjectId && gone.has(s.lyricObjectId)) next.lyricObjectId = undefined;
    return next;
  });
}

/** `ObjectOrigin.group` is at most 100,000 (the schema's bound). */
const MAX_GROUP = 100_000;

/** A group number no object of `s` uses (`taken` holds the ones given out already). */
export function freshGroup(taken: Set<number>): number {
  let top = -1;
  for (const g of taken) top = Math.max(top, g);
  if (top < MAX_GROUP) return top + 1;
  for (let g = 0; g <= MAX_GROUP; g++) if (!taken.has(g)) return g;
  return MAX_GROUP;
}

/** The schema's bound on a slide's objects (`Slide.objects`). */
export const MAX_OBJECTS = 1000;

/**
 * Duplicate `ids` as one block placed right above the topmost of them, offset by 20 px, with fresh ids; the
 * copies of a group share a new `origin.group` number, so the copy is a group of its own. `ids`: the copies,
 * in the order of `ids` (the editor selects them).
 *
 * A copy keeps everything else of its original (style, runs, crop, `play`, `locked`, the rest of `origin`); it
 * is never the slide's lyric object. Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON, Q1): the copy drops the user lock
 * (`unlockedCopy`).
 */
export function duplicateObjects(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): { p: Presentation; ids: string[] } {
  const copyOf = new Map<string, string>();
  const next = withSlide(p, slideId, (s) => {
    const want = new Set(ids);
    const originals = s.objects.filter((o) => want.has(o.id));
    if (!originals.length) return s;
    // A slide holds at most `MAX_OBJECTS` objects (the schema's bound): a copy past it is refused, as the
    // hub would refuse the save.
    if (s.objects.length + originals.length > MAX_OBJECTS) return s;
    const top = s.objects.indexOf(originals[originals.length - 1]!);
    const taken = new Set<number>();
    for (const o of s.objects) if (o.origin?.group !== undefined) taken.add(o.origin.group);
    const groups = new Map<number, number>();
    const copies = originals.map((o) => {
      const c = structuredClone(unlockedCopy(o, tools)) as SlideObject;
      c.id = newId();
      c.box = { ...c.box, x: c.box.x + 20, y: c.box.y + 20 };
      const g = c.origin?.group;
      if (c.origin && g !== undefined) {
        let fresh = groups.get(g);
        if (fresh === undefined) {
          fresh = freshGroup(taken);
          taken.add(fresh);
          groups.set(g, fresh);
        }
        c.origin = { ...c.origin, group: fresh };
      }
      copyOf.set(o.id, c.id);
      return c;
    });
    const objects = [...s.objects.slice(0, top + 1), ...copies, ...s.objects.slice(top + 1)];
    return { ...s, objects };
  });
  if (next === p) return { p, ids: [] };
  const out: string[] = [];
  for (const id of ids) {
    const c = copyOf.get(id);
    if (c && !out.includes(c)) out.push(c);
  }
  return { p: next, ids: out };
}

/**
 * `objects` rebuilt stretch by stretch (`lockPins`): `fn` of each run of objects between two Locks, the Locks kept
 * where they are. One run of all of them when nothing is pinned.
 */
function byStretch(
  objects: readonly SlideObject[],
  pins: readonly boolean[],
  fn: (run: SlideObject[]) => SlideObject[],
): SlideObject[] {
  if (!pins.some(Boolean)) return fn([...objects]);
  const out: SlideObject[] = [];
  let run: SlideObject[] = [];
  objects.forEach((o, i) => {
    if (!pins[i]) {
      run.push(o);
      return;
    }
    if (run.length) out.push(...fn(run));
    out.push(o);
    run = [];
  });
  if (run.length) out.push(...fn(run));
  return out;
}

/**
 * Bring `ids` to the front or back, or one step forward or backward, as one block that stays contiguous and
 * keeps its own order. Forward gathers the block at its topmost member and moves it above the next object
 * over it; backward gathers it at its bottom member and moves it under the next object below it.
 *
 * Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON): a Lock (`'all'`) is left out of the block and keeps its place in the
 * stack (Q4; Lock position only moves), so the block moves within each stretch between Locks and never across one
 * (`lockPins`): Send to back on an imported slide stops just above its locked background.
 */
export function reorderObjects(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  z: ZOrder,
  tools: LockTools = tools018Of(),
): Presentation {
  return withSlide(p, slideId, (s) => {
    const want = new Set(reorderableIds(s.objects, ids, tools));
    if (!s.objects.some((o) => want.has(o.id))) return s;
    const objects = byStretch(s.objects, lockPins(s.objects, tools), (run) => reorderRun(run, want, z));
    return objects.every((o, i) => o === s.objects[i]) ? s : { ...s, objects };
  });
}

/** `reorderObjects` on one stretch of the stack. */
function reorderRun(objects: SlideObject[], want: ReadonlySet<string>, z: ZOrder): SlideObject[] {
  const block = objects.filter((o) => want.has(o.id));
  if (!block.length) return objects;
  const rest = objects.filter((o) => !want.has(o.id));
  const first = objects.indexOf(block[0]!);
  const last = objects.indexOf(block[block.length - 1]!);
  // How many of the other objects lie below the block's bottom and below its top member.
  const below = (at: number) => objects.slice(0, at).filter((o) => !want.has(o.id)).length;
  const k =
    z === 'front'
      ? rest.length
      : z === 'back'
        ? 0
        : z === 'forward'
          ? Math.min(rest.length, below(last) + 1)
          : Math.max(0, below(first) - 1);
  return [...rest.slice(0, k), ...block, ...rest.slice(k)];
}

/**
 * 'Group' (0.18 ES2, `GROUP_CMD_ON`): the selected objects become one group, stored flat as today's groups are:
 * one fresh `origin.group` number on every member (members of existing groups merged in, their old numbers gone).
 * An object without an origin gets `{ src: 'ordo', group }` (`ORDO_SRC`: still the volunteer's own object to a re-import,
 * the import digest and the translation select, `importedObject`); one with an origin keeps the rest of it (a re-import
 * still knows it). The members are gathered into one contiguous block at the topmost member's place, in their own
 * order, so later forward/back moves keep the block. Needs two units or more (a unit is an existing group or a
 * single object; locked members are allowed); `p` itself otherwise, for a selection that is exactly one group
 * already, and when the slide has no number left (never in practice).
 *
 * Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON): user-locked objects (Lock and Lock position only) are left out, and the
 * members are gathered within each stretch between Locks (`lockPins`), never carried across one.
 */
export function groupObjects(
  p: Presentation,
  slideId: string,
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): Presentation {
  return withSlide(p, slideId, (s) => {
    const want = new Set(ids);
    if (tools.objectLock) for (const o of s.objects) if (userLockOf(o, tools)) want.delete(o.id);
    const members = s.objects.filter((o) => want.has(o.id));
    const units = new Set<string>();
    for (const o of members) units.add(o.origin?.group === undefined ? `o:${o.id}` : `g:${o.origin.group}`);
    if (units.size < 2) return s;
    const taken = new Set<number>();
    for (const o of s.objects) if (o.origin?.group !== undefined) taken.add(o.origin.group);
    const g = freshGroup(taken);
    if (taken.has(g)) return s;
    const grouped = new Map<string, SlideObject>();
    for (const o of members)
      grouped.set(o.id, { ...o, origin: o.origin ? { ...o.origin, group: g } : { src: ORDO_SRC, group: g } });
    const objects = byStretch(s.objects, lockPins(s.objects, tools), (run) => {
      const inRun = run.filter((o) => want.has(o.id));
      if (!inRun.length) return run;
      const top = run.indexOf(inRun[inRun.length - 1]!);
      const below = run.slice(0, top + 1).filter((o) => !want.has(o.id));
      const above = run.slice(top + 1);
      return [...below, ...inRun.map((o) => grouped.get(o.id)!), ...above];
    });
    return { ...s, objects };
  });
}

/** `o` in no group; an origin Group made only for the group (`{ src: 'ordo' }` left) goes with it (review editor-1). */
export function outOfGroup(o: SlideObject): SlideObject {
  if (!o.origin || o.origin.group === undefined) return o;
  const { group: _group, ...origin } = o.origin;
  if (origin.src === ORDO_SRC && Object.keys(origin).length === 1) {
    const { origin: _o, ...rest } = o;
    return rest as SlideObject;
  }
  return { ...o, origin };
}

/**
 * 'Ungroup': `origin.group` cleared on every member, so a click selects each alone. The rest of `origin`
 * stays (a re-import still knows them).
 */
export function ungroup(p: Presentation, slideId: string, ids: readonly string[]): Presentation {
  return withSlide(p, slideId, (s) => mapMembers(s, ids, outOfGroup));
}
