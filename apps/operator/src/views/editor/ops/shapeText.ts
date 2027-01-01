import {
  type Box,
  isPictureFrame,
  newId,
  type Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type Theme,
} from '@ordo/domain';
import { ORDO_SRC } from '@ordo/domain/objectOrigin.ts';
import { presetGeometry } from '@ordo/renderer/geom/path.ts';
import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';
import { updateLayoutSlide } from '../ops.ts';
import { effectiveAdj } from '../shapeHandles.ts';
import { inkOn, insertBackground } from '../shapeInsert.ts';
import { withEverySlide, withSlide } from './common.ts';
import {
  escapeSelection,
  freshGroup,
  groupMembers,
  outOfGroup,
  releaseSelection,
  type Selection,
  transformMember,
  ungroup,
} from './group.ts';
import { isLineObject, readableOn } from './shapes.ts';

/*
 * The words in a shape: a text box over it in the same group (`origin.group`), as a PowerPoint import stores them
 * (design/27 §6 "Shapes with text"). The two are one thing to whoever edits them.
 *
 * The rule (`shapeTextPairs`): a text box and a shape below it in one group belong together when
 * - the box is the shape's text area (`textAreaOf`: the part of a triangle, a bubble or an oval that holds words), or
 * - PowerPoint had them as one shape (the same `origin.shapeId`) and the box still lies in the shape.
 * Any other text that happens to be grouped with a shape, such as a label in a card's corner or a caption under it, is not
 * the shape's. In a larger group the same rule finds each shape's words among the members.
 */

export type ShapeText = { shape: ShapeObject; text: TextObject };

/** Whether a double-click on `o` types in it: a plain shape. Not a line, a table, a chart, a picture's place or a QR code. */
export function holdsWords(o: SlideObject | undefined): o is ShapeObject {
  return (
    o?.type === 'shape' &&
    !o.locked &&
    !o.table &&
    !o.chart &&
    !o.decor &&
    !o.qr &&
    o.origin?.role !== 'bg' &&
    !isPictureFrame(o) &&
    !isLineObject(o)
  );
}

const RAD = Math.PI / 180;
const tidy = (v: number) => Math.round(v * 1000) / 1000;
/** A turn in (-180, 180]. */
const turnOf = (deg: number) => {
  const r = ((deg % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
};

/** Where the words of `o` go: its geometry's text rectangle, mirrored and turned with it; its whole box for a rectangle. */
export function textAreaOf(o: ShapeObject): Box {
  const w = Math.abs(o.box.w);
  const h = Math.abs(o.box.h);
  const named = o.geom?.preset;
  const preset = named && PRESET_GEOMS.has(named) ? named : !o.geom && o.shape === 'ellipse' ? 'ellipse' : '';
  const t = preset ? presetGeometry(preset, w, h, effectiveAdj(o.geom))?.text : undefined;
  let [l, top, r, b] = [0, 0, w, h];
  if (t && [t.l, t.t, t.r, t.b].every(Number.isFinite) && t.r > t.l && t.b > t.t)
    [l, top, r, b] = [t.l, t.t, t.r, t.b];
  if (o.flipH) [l, r] = [w - r, w - l];
  if (o.flipV) [top, b] = [h - b, h - top];
  const deg = o.box.rotation ?? 0;
  const dx = (l + r) / 2 - w / 2;
  const dy = (top + b) / 2 - h / 2;
  const cx = o.box.x + o.box.w / 2 + dx * Math.cos(deg * RAD) - dy * Math.sin(deg * RAD);
  const cy = o.box.y + o.box.h / 2 + dx * Math.sin(deg * RAD) + dy * Math.cos(deg * RAD);
  const aw = Math.max(1, r - l);
  const ah = Math.max(1, b - top);
  return { x: tidy(cx - aw / 2), y: tidy(cy - ah / 2), w: tidy(aw), h: tidy(ah), rotation: deg };
}

/** How far a stored box may be from the area and still be it (px): an import and a resize round. */
const NEAR = 2;

/** The turn of a text box in the area of its shape (0, 180, or 90 either way for upright text), when it is there. */
function turnedIn(shape: ShapeObject, text: TextObject): number | undefined {
  const a = textAreaOf(shape);
  const b = text.box;
  const turn = turnOf((b.rotation ?? 0) - (a.rotation ?? 0));
  const side = Math.abs(Math.abs(turn) - 90) < 0.2;
  if (!side && Math.abs(turn) > 0.2 && Math.abs(turn) < 179.8) return undefined;
  const [w, h] = side ? [b.h, b.w] : [b.w, b.h];
  const near = (x: number, y: number) => Math.abs(x - y) <= NEAR;
  return near(b.x + b.w / 2, a.x + a.w / 2) &&
    near(b.y + b.h / 2, a.y + a.h / 2) &&
    near(w, a.w) &&
    near(h, a.h)
    ? turn
    : undefined;
}

const inArea = (shape: ShapeObject, text: TextObject) => turnedIn(shape, text) !== undefined;

/** Whether PowerPoint had the two as one shape, and the words still lie in it. */
function oneImported(shape: ShapeObject, text: TextObject): boolean {
  const a = shape.origin;
  const b = text.origin;
  if (a?.src !== 'pptx' || b?.src !== 'pptx' || a.shapeId === undefined || a.shapeId !== b.shapeId)
    return false;
  const deg = -(shape.box.rotation ?? 0) * RAD;
  const dx = text.box.x + text.box.w / 2 - shape.box.x - shape.box.w / 2;
  const dy = text.box.y + text.box.h / 2 - shape.box.y - shape.box.h / 2;
  return (
    Math.abs(dx * Math.cos(deg) - dy * Math.sin(deg)) <= Math.abs(shape.box.w) / 2 &&
    Math.abs(dx * Math.sin(deg) + dy * Math.cos(deg)) <= Math.abs(shape.box.h) / 2
  );
}

const found = new WeakMap<readonly SlideObject[], ReadonlyMap<string, ShapeText>>();

/** Each shape with its words of a slide's `objects`, by the id of either (the rule above). */
export function shapeTextPairs(objects: readonly SlideObject[]): ReadonlyMap<string, ShapeText> {
  const was = found.get(objects);
  if (was) return was;
  const out = new Map<string, ShapeText>();
  objects.forEach((text, i) => {
    const g = text.origin?.group;
    if (text.type !== 'text' || text.locked || g === undefined) return;
    for (const same of [inArea, oneImported])
      for (let k = i - 1; k >= 0; k--) {
        const shape = objects[k]!;
        if (shape.origin?.group !== g || out.has(shape.id) || !holdsWords(shape) || !same(shape, text))
          continue;
        const pair = { shape, text };
        out.set(shape.id, pair).set(text.id, pair);
        return;
      }
  });
  found.set(objects, out);
  return out;
}

export const pairOf = (objects: readonly SlideObject[], id: string | undefined): ShapeText | undefined =>
  id === undefined ? undefined : shapeTextPairs(objects).get(id);

/** The pair `ids` are exactly, or nothing. */
export function pairSelected(objects: readonly SlideObject[], ids: readonly string[]): ShapeText | undefined {
  const pair = ids.length === 2 ? pairOf(objects, ids[0]) : undefined;
  return pair && ids.includes(pair.shape.id) && ids.includes(pair.text.id) ? pair : undefined;
}

/**
 * The words of shape `id`, or of the pair it is in: a text box of its own lying in its area counts too (the callouts of
 * an older deck, which were not grouped).
 */
export function wordsOf(objects: readonly SlideObject[], id: string): TextObject | undefined {
  const pair = pairOf(objects, id);
  if (pair) return pair.text;
  const at = objects.findIndex((o) => o.id === id);
  const shape = objects[at];
  if (!holdsWords(shape)) return undefined;
  return objects
    .slice(at + 1)
    .find((o): o is TextObject => o.type === 'text' && !o.locked && !o.origin?.group && inArea(shape, o));
}

// ---- new words ------------------------------------------------------------------------------------------

/** White or black, whichever reads on the shape: on its fill, or on what is behind one that is clear. */
function inkIn(p: Presentation, s: Slide, o: ShapeObject): Rgba {
  const fills = o.gradient?.stops.map((x) => x.color) ?? (o.fill ? [o.fill] : []);
  const behind = insertBackground(p, { ...s, objects: s.objects.filter((x) => x.id !== o.id) });
  if (!fills.length || fills.every((f) => f.a * o.opacity < 0.5)) return inkOn(behind);
  const mean = (k: 'r' | 'g' | 'b') => fills.reduce((n, f) => n + f[k], 0) / fills.length;
  return readableOn({ r: mean('r'), g: mean('g'), b: mean('b'), a: 1 });
}

/** An empty text box for the words of `o`, centred both ways and shrunk to fit its area. */
export function newWords(p: Presentation, s: Slide, theme: Theme, o: ShapeObject): TextObject {
  const {
    outline: _o,
    shadow: _s,
    fill: _f,
    glow: _g,
    paint: _p,
    lineMask: _m,
    ...base
  } = theme.textBoxDefaults;
  return {
    id: newId(),
    type: 'text',
    box: textAreaOf(o),
    text: '',
    style: { ...base, align: 'center', valign: 'middle', autofit: 'shrink', color: inkIn(p, s, o) },
    opacity: 1,
  };
}

/** `s` without the empty words `textId`; their shape is then in no group, unless it is in a larger one. */
export function withoutWords(s: Slide, textId: string): Slide {
  const pair = pairOf(s.objects, textId);
  if (!pair || pair.text.text.trim() || pair.text.origin?.ph || s.lyricObjectId === textId) return s;
  const g = pair.shape.origin!.group;
  const alone = s.objects.filter((o) => o.origin?.group === g).length === 2;
  const next: Slide = {
    ...s,
    objects: s.objects.flatMap((o) =>
      o.id === textId ? [] : [o === pair.shape && alone ? outOfGroup(pair.shape) : o],
    ),
  };
  if (s.build) {
    const build = s.build.filter((e) => e.target?.objectId !== textId);
    if (build.length) next.build = build;
    else delete next.build;
  }
  return next;
}

// ---- kept together --------------------------------------------------------------------------------------

/** `text` in the area of `shape`, turned in it as it was. */
function put(shape: ShapeObject, text: TextObject, turn: number): TextObject {
  const a = textAreaOf(shape);
  const side = Math.abs(Math.abs(turn) - 90) < 0.2;
  const [w, h] = side ? [a.h, a.w] : [a.w, a.h];
  const box = {
    x: tidy(a.x + (a.w - w) / 2),
    y: tidy(a.y + (a.h - h) / 2),
    w,
    h,
    rotation: turnOf((a.rotation ?? 0) + turn),
  };
  const b = text.box;
  return b.x === box.x && b.y === box.y && b.w === w && b.h === h && (b.rotation ?? 0) === box.rotation
    ? text
    : { ...text, box };
}

/** Whether the shape itself changed, more than where it is: its size, turn, flips, geometry or adjusting. */
const reshaped = (a: ShapeObject, b: ShapeObject) =>
  a.box.w !== b.box.w ||
  a.box.h !== b.box.h ||
  (a.box.rotation ?? 0) !== (b.box.rotation ?? 0) ||
  a.geom !== b.geom ||
  a.shape !== b.shape ||
  !a.flipH !== !b.flipH ||
  !a.flipV !== !b.flipV;

/**
 * `next` with the words of every shape an edit reshaped in its new text area, where they were in its old one: a resize
 * wraps them again at their size, whatever did it. A member moved alone (Alt-click) is left where it was put.
 */
export function followShapes(was: Presentation, next: Presentation): Presentation {
  if (was.sections === next.sections && was.meta.layouts === next.meta.layouts) return next;
  const before = new Map(
    [...was.sections.flatMap((sec) => sec.slides), ...(was.meta.layouts ?? []).map((l) => l.slide)].map(
      (s) => [s.id, s],
    ),
  );
  const follow = (s: Slide): Slide => {
    const old = before.get(s.id);
    if (!old || old === s || old.objects === s.objects) return s;
    const moved = new Map<string, TextObject>();
    for (const [id, { shape, text }] of shapeTextPairs(old.objects)) {
      if (id !== shape.id) continue;
      const now = s.objects.find((o) => o.id === shape.id);
      if (!holdsWords(now) || now === shape || !reshaped(shape, now)) continue;
      const turn = turnedIn(shape, text);
      const words = s.objects.find((o) => o.id === text.id);
      if (turn === undefined || words?.type !== 'text') continue;
      const to = put(now, words, turn);
      if (to !== words) moved.set(to.id, to);
    }
    return moved.size ? { ...s, objects: s.objects.map((o) => moved.get(o.id) ?? o) } : s;
  };
  const layouts = next.meta.layouts ?? [];
  return layouts.reduce((p, l) => updateLayoutSlide(p, l.slide.id, follow), withEverySlide(next, follow));
}

/** The pair of shape `shapeId` with the shape's box at `box`, its words with it. */
export function withPairBox(s: Slide, shapeId: string, box: Box): Slide {
  const pair = pairOf(s.objects, shapeId);
  if (!pair) return s;
  const { shape, text } = pair;
  const to = { ...shape, box };
  const words = pairWords(pair, box);
  return { ...s, objects: s.objects.map((o) => (o === shape ? to : o === text ? words : o)) };
}

/** The words of a pair as they are with its shape at `box`. */
export function pairWords({ shape, text }: ShapeText, box: Box): TextObject {
  const turn = turnedIn(shape, text);
  if (turn !== undefined) return put({ ...shape, box }, text, turn);
  // Words PowerPoint had elsewhere in the shape keep their part of it.
  return { ...text, box: transformMember(text, shape.box, box) };
}

// ---- chosen as one --------------------------------------------------------------------------------------

const ids = ({ shape, text }: ShapeText): string[] => [shape.id, text.id];
const chosen = (pair: ShapeText): Selection => ({ ids: ids(pair), primary: pair.shape.id });
type Objects = { objects: SlideObject[] };

/**
 * `releaseSelection` with a shape and its words as one member of a larger group: a second click takes the two. One that is
 * the whole group has nothing inside it to take (Alt-click still takes the one under the pointer).
 */
export function releaseInPair(
  s: Objects,
  before: { ids: readonly string[] },
  objectId: string,
  press: { moved: boolean; alt?: boolean; shift?: boolean },
): Selection | undefined {
  const pair = pairOf(s.objects, objectId);
  const had = pairSelected(s.objects, before.ids);
  // A pair in hand beside the one clicked counts as one member taken alone.
  const from = had && had !== pair ? { ids: [had.shape.id] } : before;
  if (!pair) return releaseSelection(s, from, objectId, press);
  if (had === pair || ids(pair).some((id) => before.ids.length === 1 && before.ids[0] === id))
    return undefined;
  if (groupMembers(s, objectId).length === 2) return undefined;
  return releaseSelection(s, from, objectId, press) && chosen(pair);
}

/** `escapeSelection` by way of the pair: a member alone, its shape with the words, their larger group. */
export function escapeFromPair(s: Objects, selected: readonly string[]): Selection | undefined {
  const pair = pairOf(s.objects, selected[0]);
  if (!pair) return escapeSelection(s, selected);
  if (selected.length === 1) return chosen(pair);
  const all = groupMembers(s, pair.shape.id);
  return pairSelected(s.objects, selected) && all.length > 2
    ? { ids: all, primary: pair.shape.id }
    : undefined;
}

/**
 * Ungroup, with each shape and its words still together, as a group of their own, when they come out of a larger one. The
 * pair alone comes apart.
 */
export function ungroupUnits(p: Presentation, slideId: string, selected: readonly string[]): Presentation {
  const want = new Set(selected);
  const kept = withSlide(p, slideId, (s) => {
    const taken = new Set(s.objects.flatMap((o) => o.origin?.group ?? []));
    const own = new Map<string, number>();
    for (const [id, pair] of shapeTextPairs(s.objects)) {
      if (id !== pair.shape.id || !ids(pair).every((x) => want.has(x)) || groupMembers(s, id).length === 2)
        continue;
      const g = freshGroup(taken);
      taken.add(g);
      for (const x of ids(pair)) own.set(x, g);
    }
    for (const id of own.keys()) want.delete(id);
    return own.size
      ? {
          ...s,
          objects: s.objects.map((o) =>
            own.has(o.id) ? { ...o, origin: { ...o.origin!, group: own.get(o.id)! } } : o,
          ),
        }
      : s;
  });
  return ungroup(kept, slideId, [...want]);
}
