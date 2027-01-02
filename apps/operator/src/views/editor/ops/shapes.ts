import {
  type ImageObject,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  newId,
  type Rgba,
  type Shadow,
  type ShapeObject,
  type SlideObject,
  type TextObject,
  type Theme,
} from '@ordo/domain';
import { ORDO_SRC } from '@ordo/domain/objectOrigin.ts';
import { CLOSED_TOLERANCE, geomPathOpen } from '@ordo/renderer/geom/draw.ts';
import { presetGeometry } from '@ordo/renderer/geom/path.ts';
import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';
import { isCurveGeom, keepEnds } from '../lineCurve.ts';
import { contrastRatio } from '../pickDeckColour.ts';
import { insertSize, isLinePreset, nearestLegacy } from '../shapeCatalog.ts';
import { adjBounds, effectiveAdj, storeAdj } from '../shapeHandles.ts';
import type { InsertAt } from './insert.ts';
import { setFlip, setMask } from './pictures.ts';

/*
 * Track S's pure ops (design-editor-tools §3.2, §3.5, §4.1): preset shapes, lines and arrows, callouts and
 * banners with their text box, the progress bar, Change shape (`withPreset`), adjust values (`withAdj`), crop
 * to shape (`withMask`) and flips (`withFlip`). Every result writes only fields 0.14.0 validates: `shape` (the
 * nearest legacy kind, what older builds draw), `geom {preset, adj, adjWide}`, `fill`, `stroke`, `ends`,
 * `flipH/V`, `ImageObject.mask`, and text boxes; never `geom.ref`, and `geom.paths` only removed. Values are
 * bounded on the way in (untrusted callers: a palette, a pasted deck), so every result parses.
 */

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
/** A new line's width (logical px; `newShape`'s line). */
export const LINE_WIDTH = 6;
/** A new line's box (`newShape`'s line). */
const LINE_BOX = { w: 1000, h: 20 };
/** Callout and banner words (64 px on the 1920 canvas: 32 pt, P9). */
export const CALLOUT_FONT_PX = 64;
/** The progress bar's parts (§3.5). */
export const PROGRESS_TRACK = { w: 1400, h: 90 } as const;
export const PROGRESS_LABEL_H = 90;
export const PROGRESS_GAP = 16;
export const PROGRESS_FONT_PX = 64;
/** The largest goal or amount a progress bar takes, and the longest prefix. */
export const PROGRESS_MAX = 1e12;
/**
 * The numbers a new progress-to-goal starts from, one value set for its two Insert paths (P8, review finding ux-6):
 * the Progress entry's bar and the Chart gallery's Progress chart.
 */
export const PROGRESS_DEFAULTS = { goal: 100_000, raised: 40_000 } as const;
export const PREFIX_MAX = 8;

const fin = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const centredBox = (at: InsertAt, w: number, h: number) => ({
  x: Math.round(Math.min(LOGICAL_WIDTH, Math.max(0, fin(at?.cx, 960))) - w / 2),
  y: Math.round(Math.min(LOGICAL_HEIGHT, Math.max(0, fin(at?.cy, 540))) - h / 2),
  w,
  h,
  rotation: 0,
});
const okColour = (c: unknown, d: Rgba): Rgba =>
  c &&
  typeof c === 'object' &&
  ['r', 'g', 'b', 'a'].every((k) => Number.isFinite((c as Record<string, number>)[k]))
    ? {
        r: Math.min(255, Math.max(0, (c as Rgba).r)),
        g: Math.min(255, Math.max(0, (c as Rgba).g)),
        b: Math.min(255, Math.max(0, (c as Rgba).b)),
        a: Math.min(1, Math.max(0, (c as Rgba).a)),
      }
    : d;

/** White or black, whichever reads better on `c` (callout words on the shape's fill). */
export function readableOn(c: Rgba): Rgba {
  const bg = okColour(c, BLACK);
  return contrastRatio(WHITE, bg) >= contrastRatio(BLACK, bg) ? WHITE : BLACK;
}

const okShadow = (s: Shadow | undefined): { shadow?: Shadow } =>
  s &&
  typeof s === 'object' &&
  [s.dx, s.dy, s.blur].every((v) => Number.isFinite(v) && Math.abs(v) <= 500) &&
  s.blur >= 0
    ? { shadow: { dx: s.dx, dy: s.dy, blur: s.blur, color: okColour(s.color, BLACK) } }
    : {};

/**
 * A legacy line (no `geom`) at `at`: plain, with an arrow head at its end, or at both ends; with `shadow` (over
 * a picture or video, `InsertColours.shadow`) a dark shadow under it.
 */
export function newArrow(
  kind: 'line' | 'arrow' | 'double',
  at: InsertAt,
  color: Rgba,
  shadow?: Shadow,
): ShapeObject {
  const head = { type: 'triangle', w: 'med', len: 'med' } as const;
  return {
    id: newId(),
    type: 'shape',
    box: centredBox(at, LINE_BOX.w, LINE_BOX.h),
    shape: 'line',
    stroke: { width: LINE_WIDTH, color: okColour(color, WHITE) },
    opacity: 1,
    radius: 0,
    ...okShadow(shadow),
    ...(kind === 'arrow'
      ? { ends: { tail: head } }
      : kind === 'double'
        ? { ends: { head, tail: head } }
        : {}),
  };
}

/**
 * A shape from the gallery at `at`: a preset (`{ shape: nearestLegacy, geom: { preset }, fill }`, 400 x 400 or
 * 600 x 400), or the plain legacy Rectangle and Oval (0.14.0's objects, 600 x 400). Line presets (connectors)
 * are stroked in `color`, not filled, with `lineShadow` under them (over a picture or video). Unknown names: a
 * plain rectangle.
 */
export function newPresetShape(preset: string, at: InsertAt, color: Rgba, lineShadow?: Shadow): ShapeObject {
  const c = okColour(color, { r: 40, g: 90, b: 200, a: 1 });
  if (preset === 'line') return newArrow('line', at, c, lineShadow);
  if (preset === 'arrow') return newArrow('arrow', at, c, lineShadow);
  if (preset === 'doubleArrow') return newArrow('double', at, c, lineShadow);
  const known =
    typeof preset === 'string' && preset !== 'rect' && preset !== 'ellipse' && PRESET_GEOMS.has(preset);
  const legacy = preset === 'ellipse' ? 'ellipse' : 'rect';
  const { w, h } = known ? insertSize(preset) : { w: 600, h: 400 };
  const line = known && isLinePreset(preset);
  return {
    id: newId(),
    type: 'shape',
    box: centredBox(at, w, h),
    shape: known ? nearestLegacy(preset) : legacy,
    ...(line ? { stroke: { width: LINE_WIDTH, color: c }, ...okShadow(lineShadow) } : { fill: c }),
    opacity: 1,
    radius: 0,
    ...(known ? { geom: { preset } } : {}),
  };
}

/** A preset's text rectangle at a box (`r` of the compiled preset), box-local px; the box when unknown. */
export function textRect(
  preset: string,
  w: number,
  h: number,
): { l: number; t: number; r: number; b: number } {
  const built = presetGeometry(preset, Math.abs(w), Math.abs(h));
  const t = built?.text;
  if (!t || ![t.l, t.t, t.r, t.b].every(Number.isFinite) || t.r <= t.l || t.b <= t.t)
    return { l: 0, t: 0, r: Math.abs(w), b: Math.abs(h) };
  return { l: t.l, t: t.t, r: t.r, b: t.b };
}

/** The words of a callout or banner: a text box in the text rectangle of `shape`, readable on its fill. */
export function calloutText(theme: Theme, shape: ShapeObject): TextObject {
  const preset = shape.geom?.preset ?? 'rect';
  const r = textRect(preset, shape.box.w, shape.box.h);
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
    box: {
      x: Math.round(shape.box.x + r.l),
      y: Math.round(shape.box.y + r.t),
      w: Math.max(40, Math.round(r.r - r.l)),
      h: Math.max(40, Math.round(r.b - r.t)),
      rotation: 0,
    },
    text: 'Your words',
    style: {
      ...base,
      fontSizePx: CALLOUT_FONT_PX,
      fontWeight: 700,
      align: 'center',
      valign: 'middle',
      color: readableOn(shape.fill ?? BLACK),
      autofit: 'shrink',
    },
    opacity: 1,
  };
}

/** A callout or word banner and its text box, grouped (one `change()`: the shape first, the words on top). */
export function newCalloutPair(
  theme: Theme,
  preset: string,
  at: InsertAt,
  fill: Rgba,
): [ShapeObject, TextObject] {
  const shape = newPresetShape(preset, at, fill);
  // The number it has on its slide is given as it goes in (`insertOnSlide`).
  const origin = { src: ORDO_SRC, group: 0 };
  return [
    { ...shape, origin },
    { ...calloutText(theme, shape), origin },
  ];
}

const cleanPrefix = (s: unknown) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are removed on purpose
  (typeof s === 'string' ? s : '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, PREFIX_MAX);

/** An amount as the label shows it: grouped digits, at most two decimals. */
export function formatAmount(v: number, locale?: string): string {
  const n = Math.min(PROGRESS_MAX, Math.max(0, fin(v, 0)));
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
  } catch {
    return String(Math.round(n * 100) / 100);
  }
}

/** The share of the goal raised, 0..1 (a goal of 0 or less: 0). */
export function progressShare(goal: number, raised: number): number {
  const g = Math.min(PROGRESS_MAX, fin(goal, 0));
  const r = Math.min(PROGRESS_MAX, Math.max(0, fin(raised, 0)));
  return g > 0 ? Math.min(1, r / g) : 0;
}

/**
 * The progress bar (§3.5): three plain objects in one `change()`: the track (a rounded rectangle outlined in
 * `ink`, no fill, 1400 x 90), the fill (a rounded rectangle in `fill`, as wide as the share raised, 0-100 %;
 * at least 1 px so it can be selected and dragged wider) and the label ("$40,000 of $100,000", 64 px bold, in
 * `ink`, above the track, one line shrunk to fit). Over a picture or video (`shadow`, `InsertColours.shadow`) all
 * three cast a dark shadow so the white parts read on any picture. No new field: to update, edit the label and
 * drag the fill's right edge.
 */
export function newProgressBar(
  theme: Theme,
  goal: number,
  raised: number,
  prefix: string,
  at: InsertAt,
  fill: Rgba,
  ink: Rgba = WHITE,
  locale?: string,
  shadow?: Shadow,
): [ShapeObject, ShapeObject, TextObject] {
  const shade = okShadow(shadow);
  const share = progressShare(goal, raised);
  const pre = cleanPrefix(prefix);
  const track: ShapeObject = {
    id: newId(),
    type: 'shape',
    box: centredBox(at, PROGRESS_TRACK.w, PROGRESS_TRACK.h),
    shape: 'rect',
    geom: { preset: 'roundRect', adj: [['adj', 50000]] },
    stroke: { width: 6, color: okColour(ink, WHITE) },
    opacity: 1,
    radius: 0,
    ...shade,
  };
  const bar: ShapeObject = {
    id: newId(),
    type: 'shape',
    box: { ...track.box, w: Math.max(1, Math.round(PROGRESS_TRACK.w * share)) },
    shape: 'rect',
    geom: { preset: 'roundRect', adj: [['adj', 50000]] },
    fill: okColour(fill, { r: 40, g: 90, b: 200, a: 1 }),
    opacity: 1,
    radius: 0,
    ...shade,
  };
  const {
    outline: _o,
    shadow: _s,
    fill: _f,
    glow: _g,
    paint: _p,
    lineMask: _m,
    ...base
  } = theme.textBoxDefaults;
  const label: TextObject = {
    id: newId(),
    type: 'text',
    box: {
      x: track.box.x,
      y: track.box.y - PROGRESS_GAP - PROGRESS_LABEL_H,
      w: PROGRESS_TRACK.w,
      h: PROGRESS_LABEL_H,
      rotation: 0,
    },
    text: `${pre}${formatAmount(raised, locale)} of ${pre}${formatAmount(goal, locale)}`,
    style: {
      ...base,
      fontSizePx: PROGRESS_FONT_PX,
      fontWeight: 700,
      align: 'center',
      valign: 'middle',
      color: okColour(ink, WHITE),
      // Shrunk to its box (one line at 64 px fits its 90 px; two do not): the largest amounts shrink to one
      // line instead of wrapping down onto the track.
      autofit: 'shrink',
      ...shade,
    },
    opacity: 1,
  };
  return [track, bar, label];
}

/** Whether a preset (or legacy line tile) draws an open outline only (lines and connectors). */
const openTarget = (preset: string) =>
  preset === 'line' || preset === 'arrow' || preset === 'doubleArrow' || isLinePreset(preset);

/**
 * The shapes that are an open line and nothing else, with room for arrowheads. Others have an open line in them too (the
 * rim of a can, the fold of a corner), but a body round it, which has a fill and no heads.
 */
const DRAWN_OPEN = /^(arc|(left|right)(Bracket|Brace)|bracketPair|bracePair)$/;

const isHeadTile = (preset: string): preset is 'line' | 'arrow' | 'doubleArrow' =>
  preset === 'line' || preset === 'arrow' || preset === 'doubleArrow';

/** `o` with the heads of a Line, Arrow or Double arrow tile, each as it was where it had one. */
function withHeads(o: ShapeObject, tile: 'line' | 'arrow' | 'doubleArrow'): ShapeObject {
  const { ends, ...rest } = o;
  if (tile === 'line') return rest;
  const fresh = { type: 'triangle', w: 'med', len: 'med' } as const;
  const tail = ends?.tail ?? ends?.head ?? fresh;
  return { ...rest, ends: tile === 'arrow' ? { tail } : { head: ends?.head ?? tail, tail } };
}

/**
 * Change shape (§3.2): `o` with geometry `preset`, keeping its box, fill, gradient, stroke, dash and effects.
 * A preset: `geom = { preset }` (its adjust values, wide values, paths and file dropped), `shape` the nearest
 * legacy kind, `radius` cleared (it rounds only a legacy rect), arrow heads dropped when the new shape has a
 * body. A line becoming another kind of line keeps its two ends where they are. Line has no heads, Arrow one at its end and Double arrow two, whatever the line had before (a head it
 * had keeps its look); a connector keeps the ones it has. Rectangle, Oval and Line write the plain legacy object (no `geom`); Arrow and Double arrow a legacy
 * line with heads. A line target without a stroke gets one in the fill's colour. Locked objects, tables,
 * charts and decorations, and unknown presets: unchanged.
 */
export function withPreset(o: ShapeObject, preset: string): ShapeObject {
  if (o.locked || o.table || o.chart || o.decor || typeof preset !== 'string') return o;
  // The shape it already is: nothing changes (no undo step; a preset keeps its adjust values).
  if (tileOf(o) === preset) return o;
  // A line that is PowerPoint's `line` (it may run corner to corner) stays as it lies: only its heads change.
  if (o.geom?.preset === 'line' && isHeadTile(preset)) return withHeads(o, preset);
  const legacy =
    preset === 'rect' ||
    preset === 'ellipse' ||
    preset === 'line' ||
    preset === 'arrow' ||
    preset === 'doubleArrow';
  if (!legacy && !PRESET_GEOMS.has(preset)) return o;
  const { geom: _geom, ends, ...rest } = o;
  let out: ShapeObject = {
    ...rest,
    radius: 0,
    shape: legacy
      ? preset === 'ellipse'
        ? 'ellipse'
        : preset === 'rect'
          ? 'rect'
          : 'line'
      : nearestLegacy(preset),
    ...(legacy ? {} : { geom: { preset } }),
  };
  const open = openTarget(preset) || DRAWN_OPEN.test(preset);
  if (isHeadTile(preset)) out = withHeads({ ...out, ...(ends ? { ends } : {}) }, preset);
  else if (open && ends && (ends.head || ends.tail)) out = { ...out, ends };
  if (openTarget(preset) && !out.stroke)
    out = { ...out, stroke: { width: LINE_WIDTH, color: o.fill ?? WHITE } };
  // A line becoming a shape: a line's box is a thin strip (1000 x 20), so the shape gets its insert size about
  // the line's centre (rotation kept), and a closed shape the line's colour as fill (a line has none).
  if (isLineObject(o) && !openTarget(preset)) {
    const b = o.box;
    if (!(Math.min(Math.abs(b.w), Math.abs(b.h)) >= MIN_SHAPE_SIDE)) {
      const size = legacy ? { w: 600, h: 400 } : insertSize(preset);
      const cx = fin(b.x, 0) + fin(b.w, 0) / 2;
      const cy = fin(b.y, 0) + fin(b.h, 0) / 2;
      out = {
        ...out,
        box: { ...b, x: Math.round(cx - size.w / 2), y: Math.round(cy - size.h / 2), w: size.w, h: size.h },
      };
    }
    if (!out.fill && !out.gradient && o.stroke?.color && !open) out = { ...out, fill: o.stroke.color };
  }
  return isLineObject(o) && openTarget(preset) ? keepEnds(o, out) : out;
}

/** A shape side below which a line's box is too thin to show a shape changed from it. */
const MIN_SHAPE_SIDE = 40;

/** Whether `o` is a line: a legacy line, or a line preset (connectors). */
export function isLineObject(o: ShapeObject): boolean {
  const p = o.geom?.preset;
  return p !== undefined
    ? PRESET_GEOMS.has(p) && isLinePreset(p)
    : (!o.geom?.paths?.length || isCurveGeom(o.geom)) && o.shape === 'line';
}

/**
 * The gallery tile a shape is (Change shape's pressed tile): its preset; Rectangle, Rounded rectangle (a
 * legacy rectangle with a corner radius, drawn as one), Oval; Line, Arrow or Double arrow for a legacy line by
 * its heads (a head at the start only is none of them); none for stored paths or a geometry file.
 */
export function tileOf(o: ShapeObject): string | undefined {
  if (o.geom?.preset && o.geom.preset !== 'line') return o.geom.preset;
  if (o.geom?.paths?.length || o.geom?.ref) return undefined;
  if (o.shape === 'line' || o.geom?.preset === 'line') {
    if (o.ends?.head && o.ends.tail) return 'doubleArrow';
    if (o.ends?.tail) return 'arrow';
    return o.ends?.head ? undefined : 'line';
  }
  if (o.shape === 'rect' && (o.radius ?? 0) > 0) return 'roundRect';
  return o.shape;
}

/**
 * `o` with adjust value `name` set to `value`, clamped to the bounds the preset's handle gives it now (else
 * ±1e7), past ±1e7 written to `adjWide` with the clamped value in `adj`. Not a preset shape, or not one of
 * its adjust values: unchanged.
 */
export function withAdj(o: ShapeObject, name: string, value: number): ShapeObject {
  const preset = o.geom?.preset;
  const compiled = preset !== undefined ? PRESET_GEOMS.get(preset) : undefined;
  if (
    o.locked ||
    !compiled ||
    typeof name !== 'string' ||
    !compiled.a.includes(name) ||
    !Number.isFinite(value)
  )
    return o;
  const pairs = effectiveAdj(o.geom);
  const [lo, hi] = adjBounds(preset!, o.box.w, o.box.h, pairs, name);
  const v = Math.round(Math.min(hi, Math.max(lo, value)));
  const next = pairs.some((p) => p[0] === name)
    ? pairs.map((p): [string, number] => (p[0] === name ? [name, v] : p))
    : [...pairs, [name, v] as [string, number]];
  return withAdjPairs(o, next);
}

/** `o` with every adjust pair replaced by `pairs` (a handle drag's result), stored by the schema's rules. */
export function withAdjPairs(o: ShapeObject, pairs: readonly (readonly [string, number])[]): ShapeObject {
  if (o.locked || !o.geom?.preset) return o;
  const { adj: _a, adjWide: _w, ...g } = o.geom;
  return { ...o, geom: { ...g, ...storeAdj(pairs) } };
}

/** Whether a preset can cut a picture: a filled outline with no open stroked part (no lines, connectors, arcs or brackets). */
export function canMaskWith(preset: string): boolean {
  if (typeof preset !== 'string' || isLinePreset(preset)) return false;
  const built = presetGeometry(preset, 400, 400);
  if (!built?.paths.some((p) => p.fill !== 'none')) return false;
  const tol = CLOSED_TOLERANCE * 400;
  return !built.paths.some((p) => p.stroke && geomPathOpen(p, tol));
}

/** Crop to shape: the picture cut to a preset (`mask: { preset }`), or with `undefined` uncut. */
export function withMask(o: ImageObject, preset: string | undefined): ImageObject {
  if (o.locked) return o;
  if (preset === undefined) return setMask(o, undefined);
  if (!canMaskWith(preset)) return o;
  if (o.mask?.preset === preset && !o.mask.paths && !o.mask.ref) return o;
  return { ...o, mask: { preset } };
}

/** Flip a shape or a picture about its box's centre (Arrange, §3.2): `axis` toggled. */
/**
 * Whether flips draw on `o` (review finding ux-3): a picture or a shape, but not a table or a chart, whose drawers
 * ignore `flipH`/`flipV` (a flip there would be an invisible write, an unsaved draft and an undo step that seems to
 * do nothing). Nor a QR code: a mirrored one is not read.
 */
export function canFlip(o: SlideObject): boolean {
  return o.type === 'image' || (o.type === 'shape' && !o.table && !o.chart && !o.qr);
}

/** Whether Change shape changes `o`: a shape that is not a table, a chart or a decoration (`withPreset` keeps those). */
export function canChangeShape(o: SlideObject): boolean {
  return o.type === 'shape' && !o.table && !o.chart && !o.decor;
}

export function withFlip<T extends SlideObject>(o: T, axis: 'h' | 'v'): T {
  if (o.locked || !canFlip(o)) return o;
  const k = axis === 'h' ? 'flipH' : 'flipV';
  if (o.type === 'image') return setFlip(o, { [k]: !o[k] }) as T;
  const { [k]: on, ...rest } = o as ShapeObject;
  return (on ? rest : { ...rest, [k]: true }) as T;
}
