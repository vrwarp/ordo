import type {
  Box,
  Glow,
  ImageObject,
  Reflection,
  Rgba,
  Shadow,
  ShapeObject,
  SlideObject,
} from '@ordo/domain';
import { PICTURE_FX_ON } from '@ordo/domain/pictureFx.ts';
import { PICTURE_SHADOW_ON } from '@ordo/domain/pictureShadow.ts';
import { CLAMP } from '@ordo/renderer/clamp.ts';
import type { InsertBackground } from './ops/insert.ts';

/*
 * Track E (design-editor-tools §3.3): the effects of pictures and shapes as level-1 tiles and level-2 Options.
 * One preset table per effect, shared by the panel's rows and the bar's popover, so a tile's name always writes the
 * same stored value (P8). Every write is bounded: lengths within 0..`CLAMP.maxEffectPx` (500, what the drawers clamp
 * to), offsets within ±that, shares within 0..1, colours within their channels; a value that is not a finite number
 * is dropped instead of written. A stored value outside a slider's range (an imported 120 px blur) shows at the
 * slider's end and in the readout as it is; it changes only when the slider moves. Pure; no UI.
 */

/** Every effect a tile row or an Options control writes. */
export type EffectName = 'shadow' | 'glow' | 'softEdge' | 'reflection' | 'innerShadow';

/** The effects of a shape (glow is shapes only: picture glow is not in the schema, owner question Q5). */
export const SHAPE_EFFECTS: readonly EffectName[] = ['shadow', 'glow', 'softEdge'];
/** The effects of a picture. */
export const PICTURE_EFFECTS: readonly EffectName[] = ['shadow', 'softEdge', 'reflection', 'innerShadow'];

/** The largest effect length the drawers draw (`CLAMP.maxEffectPx`). */
export const MAX_EFFECT_PX: number = CLAMP.maxEffectPx;

const black = (a: number): Rgba => ({ r: 0, g: 0, b: 0, a });

/** Shadow tiles: Subtle is PowerPoint's "Offset: Bottom Right" (`DEFAULT_SHAPE_SHADOW`, the 0.14.0 toggle's "on"). */
export const SHADOW_TILES = {
  subtle: { dx: 4.243, dy: 4.243, blur: 8, color: black(0.4) },
  strong: { dx: 8, dy: 8, blur: 18, color: black(0.7) },
} as const satisfies Record<string, Shadow>;
export type ShadowTile = keyof typeof SHADOW_TILES;

/** Glow tiles (shapes): the text glow's scale (10 / 18 / 28 px). */
export const GLOW_TILES = { small: 10, medium: 18, large: 28 } as const;
export type GlowTile = keyof typeof GLOW_TILES;
/** A new glow's alpha (the text glow's). */
export const GLOW_ALPHA = 0.8;

/** Soft edge tiles: shares of the box's shorter side. */
export const SOFT_EDGE_TILES = { small: 0.03, medium: 0.06, large: 0.12 } as const;
export type SoftEdgeTile = keyof typeof SOFT_EDGE_TILES;
/** A soft edge from a tile is at least this many px (a tiny box still shows its tile's soft edge). */
export const MIN_SOFT_EDGE_PX = 2;

/** Reflection "On" (pictures): a half-height reflection touching the picture, fading out. */
export const REFLECTION_ON: Reflection = { stA: 0.5, stPos: 0, endA: 0, endPos: 0.5, blur: 1, dist: 0 };

/** Inner shadow tiles (pictures, under Options). */
export const INNER_SHADOW_TILES = {
  soft: { dx: 4, dy: 4, blur: 10, color: black(0.45) },
  strong: { dx: 6, dy: 6, blur: 16, color: black(0.7) },
} as const satisfies Record<string, Shadow>;
export type InnerShadowTile = keyof typeof INNER_SHADOW_TILES;

/** The Options sliders' ranges (design §3.3); every one is within `MAX_EFFECT_PX`. */
export const RANGES = {
  shadowSoftness: [0, 60],
  shadowDistance: [0, 60],
  glowSize: [0, 80],
  softEdgeShare: [0, 0.25],
  reflectionSize: [0.2, 0.9],
  reflectionGap: [0, 24],
} as const satisfies Record<string, readonly [number, number]>;

// ---- bounds --------------------------------------------------------------------------------------------------

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** `v` within `[lo, hi]`; `fallback` when `v` is not a finite number. */
export function within(v: unknown, lo: number, hi: number, fallback = lo): number {
  return fin(v) ? clamp(v, lo, hi) : fallback;
}
const len = (v: unknown) => within(v, 0, MAX_EFFECT_PX, 0);
// `|| 0`: never a negative zero in the draft.
const off = (v: unknown) => within(v, -MAX_EFFECT_PX, MAX_EFFECT_PX, 0) || 0;
const share = (v: unknown) => within(v, 0, 1, 0);

function rgba(c: unknown): Rgba {
  const x = (c ?? {}) as Partial<Rgba>;
  return {
    r: Math.round(within(x.r, 0, 255, 0)),
    g: Math.round(within(x.g, 0, 255, 0)),
    b: Math.round(within(x.b, 0, 255, 0)),
    a: within(x.a, 0, 1, 1),
  };
}

/** A shadow within the drawers' bounds (also an inner shadow). */
export function boundShadow(s: Partial<Shadow>): Shadow {
  return { dx: off(s.dx), dy: off(s.dy), blur: len(s.blur), color: rgba(s.color) };
}
export function boundGlow(g: Partial<Glow>): Glow {
  return { radius: len(g.radius), color: rgba(g.color) };
}
export function boundReflection(r: Partial<Reflection>): Reflection {
  return {
    dist: len(r.dist),
    blur: len(r.blur),
    stA: share(r.stA),
    stPos: share(r.stPos),
    endA: share(r.endA),
    endPos: share(r.endPos),
  };
}

// ---- the write -----------------------------------------------------------------------------------------------

/** Which effects `o` takes: a picture (not a video) or a plain shape (not a table, chart or decoration). */
export function effectsTarget(o: SlideObject): 'picture' | 'shape' | undefined {
  if (o.type === 'image') return o.play ? undefined : 'picture';
  if (o.type === 'shape') return o.table || o.chart || o.decor ? undefined : 'shape';
  return undefined;
}

/**
 * `o` with `effect` set to `value` (bounded), or removed with `undefined`. An effect the object does not take, or a
 * value that is not one (a soft edge that is not a finite number), leaves the object as it is (removed for a
 * malformed value). Writes only the effect's own field: legacy fields stay as they are.
 */
export function applyEffect<T extends ShapeObject | ImageObject>(
  o: T,
  effect: EffectName,
  value: unknown,
): T {
  const t = effectsTarget(o);
  if (!t || !(t === 'shape' ? SHAPE_EFFECTS : PICTURE_EFFECTS).includes(effect)) return o;
  const { [effect]: _old, ...rest } = o as Record<string, unknown>;
  if (value === undefined || value === null || (effect === 'softEdge' && !fin(value))) return rest as T;
  if (typeof value !== 'object' && effect !== 'softEdge') return rest as T;
  let v: unknown;
  switch (effect) {
    case 'shadow':
    case 'innerShadow':
      v = boundShadow(value as Partial<Shadow>);
      break;
    case 'glow':
      v = boundGlow(value as Partial<Glow>);
      break;
    case 'reflection':
      v = boundReflection(value as Partial<Reflection>);
      break;
    case 'softEdge':
      v = len(value);
      break;
  }
  return { ...rest, [effect]: v } as T;
}

// ---- tiles ---------------------------------------------------------------------------------------------------

const near = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) <= eps;
const sameColor = (a: Rgba, b: Rgba) => a.r === b.r && a.g === b.g && a.b === b.b && near(a.a, b.a);
const sameShadow = (a: Shadow, b: Shadow) =>
  near(a.dx, b.dx) && near(a.dy, b.dy) && near(a.blur, b.blur) && sameColor(a.color, b.color);

/** The tile an effect's value shows as: a tile's id, 'custom' (a value no tile writes) or undefined (None). */
export function shadowTileOf(s: Shadow | undefined): ShadowTile | 'custom' | undefined {
  if (!s) return undefined;
  for (const [id, t] of Object.entries(SHADOW_TILES)) if (sameShadow(s, t)) return id as ShadowTile;
  return 'custom';
}
export function innerShadowTileOf(s: Shadow | undefined): InnerShadowTile | 'custom' | undefined {
  if (!s) return undefined;
  for (const [id, t] of Object.entries(INNER_SHADOW_TILES))
    if (sameShadow(s, t)) return id as InnerShadowTile;
  return 'custom';
}
/** A glow's tile by its size (its colour is the volunteer's choice). */
export function glowTileOf(g: Glow | undefined): GlowTile | 'custom' | undefined {
  if (!g) return undefined;
  for (const [id, r] of Object.entries(GLOW_TILES)) if (near(g.radius, r)) return id as GlowTile;
  return 'custom';
}
export function softEdgeTileOf(box: Box, px: number | undefined): SoftEdgeTile | 'custom' | undefined {
  if (px === undefined) return undefined;
  for (const [id, s] of Object.entries(SOFT_EDGE_TILES))
    if (near(px, softEdgePx(box, s))) return id as SoftEdgeTile;
  return 'custom';
}
export function reflectionTileOf(r: Reflection | undefined): 'on' | 'custom' | undefined {
  if (!r) return undefined;
  const o = REFLECTION_ON;
  return near(r.stA, o.stA) &&
    near(r.stPos, o.stPos) &&
    near(r.endA, o.endA) &&
    near(r.endPos, o.endPos) &&
    near(r.blur, o.blur) &&
    near(r.dist, o.dist)
    ? 'on'
    : 'custom';
}

/** The box's shorter side (≥ 0). */
export function shorterSide(box: Box): number {
  const s = Math.min(Math.abs(within(box.w, -1e9, 1e9, 0)), Math.abs(within(box.h, -1e9, 1e9, 0)));
  return s;
}

/** A soft edge of `share` of the box's shorter side, rounded, at least `MIN_SOFT_EDGE_PX`, at most the clamp. */
export function softEdgePx(box: Box, s: number): number {
  if (!fin(s) || s <= 0) return 0;
  return clamp(Math.max(MIN_SOFT_EDGE_PX, Math.round(s * shorterSide(box))), 0, MAX_EFFECT_PX);
}

/** The share of the shorter side a soft edge of `px` is, within the slider's range (0..25 %). */
export function softEdgeShareOf(box: Box, px: number | undefined): number {
  const side = shorterSide(box);
  if (!fin(px) || side <= 0) return 0;
  return clamp(px / side, ...RANGES.softEdgeShare);
}

/** A glow of `radius` in `color` (else the opposite shade of the slide's background, at `GLOW_ALPHA`). */
export function glowOf(radius: number, color: Rgba | undefined, bg: InsertBackground): Glow {
  return boundGlow({ radius, color: color ?? glowColourFor(bg) });
}

const lum = (c: Rgba) => {
  const l = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * l(c.r) + 0.7152 * l(c.g) + 0.0722 * l(c.b);
};

/**
 * A new glow's colour: the opposite shade of the slide's background (white on a dark one, black on a light one,
 * P9), at `GLOW_ALPHA`. A picture or video background (or a gradient's worst case) takes white, the media
 * fallback of the insert defaults.
 */
export function glowColourFor(bg: InsertBackground): Rgba {
  if (bg.kind === 'solid' && lum(bg.color) > 0.18) return black(GLOW_ALPHA);
  if (bg.kind === 'gradient' && bg.stops.length > 0 && bg.stops.every((c) => lum(c) > 0.18))
    return black(GLOW_ALPHA);
  return { r: 255, g: 255, b: 255, a: GLOW_ALPHA };
}

// ---- shadow Options: softness, distance, direction ------------------------------------------------------------

/** The four direction chips: which way the shadow falls (the signs of dx and dy). */
export type ShadowDirection = 'br' | 'bl' | 'tr' | 'tl';
export const DIRECTIONS: readonly {
  id: ShadowDirection;
  label: string;
  /** How far an arrow that points up is turned to show it (degrees). */
  turn: number;
  sx: 1 | -1;
  sy: 1 | -1;
}[] = [
  { id: 'br', label: 'Down right', turn: 135, sx: 1, sy: 1 },
  { id: 'bl', label: 'Down left', turn: -135, sx: -1, sy: 1 },
  { id: 'tr', label: 'Up right', turn: 45, sx: 1, sy: -1 },
  { id: 'tl', label: 'Up left', turn: -45, sx: -1, sy: -1 },
];

/** The chip a shadow shows as: from the signs of dx and dy; undefined when one is 0 (straight down, centred). */
export function shadowDirection(s: Shadow): ShadowDirection | undefined {
  if (!fin(s.dx) || !fin(s.dy) || s.dx === 0 || s.dy === 0) return undefined;
  return DIRECTIONS.find((d) => Math.sign(s.dx) === d.sx && Math.sign(s.dy) === d.sy)?.id;
}

/** How far the shadow falls (px). */
export function shadowDistance(s: Shadow): number {
  return fin(s.dx) && fin(s.dy) ? Math.hypot(s.dx, s.dy) : 0;
}

/** The shadow falling `d` px (bounded), in its own direction (down right when it had none). */
export function withShadowDistance(s: Shadow, d: number): Shadow {
  const dist = within(d, 0, MAX_EFFECT_PX, 0);
  const now = shadowDistance(s);
  const [ux, uy] = now > 0 ? [s.dx / now, s.dy / now] : [Math.SQRT1_2, Math.SQRT1_2];
  return boundShadow({ ...s, dx: round3(ux * dist), dy: round3(uy * dist) });
}

/** The shadow falling the same distance towards `dir` (a diagonal). */
export function withShadowDirection(s: Shadow, dir: ShadowDirection): Shadow {
  const d = DIRECTIONS.find((x) => x.id === dir) ?? DIRECTIONS[0]!;
  const k = round3(shadowDistance(s) * Math.SQRT1_2);
  return boundShadow({ ...s, dx: d.sx * k, dy: d.sy * k });
}

/** The shadow blurred by `b` px (bounded). */
export function withShadowSoftness(s: Shadow, b: number): Shadow {
  return boundShadow({ ...s, blur: b });
}

const round3 = (v: number) => Math.round(v * 1000) / 1000 || 0;

// ---- ed1 EO-3: the shadow as distance + angle ------------------------------------------------------------------

/**
 * A shadow's distance (px) and angle (degrees clockwise from +x in slide space, y down: PowerPoint's `dir`,
 * dx = d·cos θ, dy = d·sin θ; 0 ≤ θ < 360), derived from the stored dx/dy, never stored. No shadow (`null` on a
 * lyric override, or none) is distance 0, angle 0.
 */
export function shadowPolar(s: Shadow | null | undefined): { distance: number; angle: number } {
  if (!s || !fin(s.dx) || !fin(s.dy)) return { distance: 0, angle: 0 };
  const distance = Math.hypot(s.dx, s.dy);
  if (distance === 0) return { distance: 0, angle: 0 };
  let angle = (Math.atan2(s.dy, s.dx) * 180) / Math.PI;
  if (angle < 0) angle += 360;
  if (angle >= 360) angle -= 360;
  return { distance, angle };
}

/**
 * `s` with a new distance and/or angle (bounded, rounded as 0.15.0's writes). A value equal to the derived one
 * changes nothing (`s` itself is returned when both are); a distance-only edit keeps the stored direction
 * (`withShadowDistance`); an angle edit keeps the distance.
 */
export function withShadowPolar(s: Shadow, p: { distance?: number; angle?: number }): Shadow {
  const now = shadowPolar(s);
  const sameD = p.distance === undefined || p.distance === now.distance;
  const sameA = p.angle === undefined || p.angle === now.angle;
  if (sameD && sameA) return s;
  if (sameA) return withShadowDistance(s, p.distance!);
  const d = within(p.distance ?? now.distance, 0, MAX_EFFECT_PX, 0);
  const rad = (within(p.angle, -1e6, 1e6, 0) * Math.PI) / 180;
  return boundShadow({ ...s, dx: round3(d * Math.cos(rad)), dy: round3(d * Math.sin(rad)) });
}

/**
 * Review editor-4: the Distance control's write. A shadow at 0 px has no direction (dx = dy = 0); taken back above 0
 * it falls at `remembered` (the last angle the controls showed) instead of `withShadowDistance`'s down right, so a
 * drag through 0 keeps the angle. Otherwise `withShadowPolar` with the distance alone.
 */
export function shadowDistanceWrite(s: Shadow, v: number, remembered: number | undefined): Shadow {
  if (v > 0 && remembered !== undefined && shadowPolar(s).distance === 0)
    return withShadowPolar(s, { distance: v, angle: remembered });
  return withShadowPolar(s, { distance: v });
}

/** The four diagonal quick chips of the angle (shortcuts): degrees. */
export const ANGLE_CHIPS: readonly { id: ShadowDirection; angle: number; label: string }[] = [
  { id: 'br', angle: 45, label: 'Down right' },
  { id: 'bl', angle: 135, label: 'Down left' },
  { id: 'tl', angle: 225, label: 'Up left' },
  { id: 'tr', angle: 315, label: 'Up right' },
];

// ---- which rows show: the edit switch and the draw switches ---------------------------------------------------

/** The switches a row depends on: E's edit switch and the drawers' (a control appears only if both are on). */
export interface EffectSwitches {
  readonly effects: boolean;
  /** `PICTURE_SHADOW_ON`: a picture's outer shadow and soft edge are drawn. */
  readonly pictureShadow?: boolean;
  /** `PICTURE_FX_ON`: a picture's reflection and inner shadow are drawn. */
  readonly pictureFx?: boolean;
  /** ed1 EO-6 (`KIND_RULES_ON`): lines and open outlines take a shadow only. */
  readonly kindRules?: boolean;
  /** Whether a shape's outline is open (ObjectShapeFields `hasOpenOutline`). */
  readonly openOutline?: (o: Extract<SlideObject, { type: 'shape' }>) => boolean;
}

/**
 * The rows and Options controls shown for `target` (design §3.3 "Shown only when drawn"): picture shadow and soft
 * edge need `EFFECTS_EDIT_ON && PICTURE_SHADOW_ON`, reflection and inner shadow `EFFECTS_EDIT_ON && PICTURE_FX_ON`,
 * shape effects only `EFFECTS_EDIT_ON`.
 */
export function effectRows(target: 'picture' | 'shape', sw: EffectSwitches, o?: SlideObject): EffectName[] {
  if (!sw.effects) return [];
  // ed1 EO-6 (KIND_RULES_ON): a line or an open outline takes a shadow only (no glow, no soft edge).
  if (
    target === 'shape' &&
    sw.kindRules &&
    o?.type === 'shape' &&
    (o.shape === 'line' || sw.openOutline?.(o))
  )
    return ['shadow'];
  if (target === 'shape') return [...SHAPE_EFFECTS];
  const shadow = sw.pictureShadow ?? PICTURE_SHADOW_ON;
  const fx = sw.pictureFx ?? PICTURE_FX_ON;
  return PICTURE_EFFECTS.filter((e) => (e === 'shadow' || e === 'softEdge' ? shadow : fx));
}

/**
 * Effects whose edits re-prepare a picture's pixels (soft edge and inner shadow on pictures, §4.3): no hover
 * preview, and a slider writes at most once per 100 ms plus on release.
 */
export function pixelHeavy(target: 'picture' | 'shape', effect: EffectName): boolean {
  return target === 'picture' && (effect === 'softEdge' || effect === 'innerShadow');
}

/** The Options controls that write continuously (sliders and colour pills), each with its own undo key. */
export const FX_CONTROLS = [
  ['shadow', 'softness'],
  ['shadow', 'distance'],
  ['shadow', 'colour'],
  ['glow', 'size'],
  ['glow', 'colour'],
  ['reflection', 'size'],
  ['reflection', 'gap'],
  ['softEdge', 'size'],
] as const satisfies readonly (readonly [EffectName, string])[];
export type FxControl = (typeof FX_CONTROLS)[number][1];

/**
 * The undo key of an effect's Options control (§3): `fx:<id>:<effect>`, then the control, so two controls of one
 * effect never merge into one step (deepen E). A pointer drag adds its gesture (`history.ts` `gestureKey`): one
 * undo step however long the pointer rests, and the next drag its own step.
 */
export const fxKey = (id: string, effect: EffectName, control?: FxControl): string =>
  control ? `fx:${id}:${effect}:${control}` : `fx:${id}:${effect}`;

/** Plain-word labels, the same in the bar, the panel, the palette and the tests (P8). */
export const EFFECT_LABEL: Record<EffectName, string> = {
  shadow: 'Shadow',
  glow: 'Glow',
  softEdge: 'Soft edges',
  reflection: 'Reflection',
  innerShadow: 'Inner shadow',
};

// ---- the editor canvas: a turned object's shadows in its node's frame ------------------------------------------

const framed = new WeakMap<object, unknown>();

/** `s` turned by `-deg` (degrees clockwise, y down), rounded to 1/1000 px. */
function unturn(s: Shadow, deg: number): Shadow {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const n = Math.sin(t);
  return { ...s, dx: round3(s.dx * c + s.dy * n), dy: round3(-s.dx * n + s.dy * c) };
}

/**
 * What the editor canvas draws in a turned object's node (deepen E). The node draws the object unturned at the
 * origin and the canvas turns the drawing (Konva `rotation`), while the drawers offset an outer shadow in device px,
 * after the turn (`effects.ts` `effectLayout`): on the screens a shadow falls down right on the slide whatever the
 * turn, and in the editor it turned with the object (a picture turned 90° cast it down left). So the node draws the
 * shadow and a picture's inner shadow (also cast in device px, `picture.ts` `paintInnerShadow`) turned back by the
 * box's rotation, and the canvas's turn puts them where the screens do. Only for a node drawn into its cache
 * (SlideCanvas `turnedContext`): a node drawn live (no cache rect) is drawn on a turned context, where the drawers
 * already cast them on the slide's axes. Unchanged: the reflection and the soft edge (in the box's own frame on
 * both) and the glow (round). The same object (by identity) for an unturned object
 * or one with no shadow, and memoised per object, so a node's cache is not made again for an equal drawing.
 */
export function inNodeFrame<T extends SlideObject>(o: T): T {
  const deg = o.box?.rotation;
  if (!fin(deg) || deg % 360 === 0) return o;
  if (o.type !== 'shape' && o.type !== 'image') return o;
  const offset = (s: Shadow | undefined): s is Shadow =>
    !!s && fin(s.dx) && fin(s.dy) && !(s.dx === 0 && s.dy === 0);
  const sh = (o as { shadow?: Shadow }).shadow;
  const inner = o.type === 'image' ? o.innerShadow : undefined;
  if (!offset(sh) && !offset(inner)) return o;
  const hit = framed.get(o);
  if (hit) return hit as T;
  const out = {
    ...o,
    ...(offset(sh) ? { shadow: unturn(sh, deg) } : {}),
    ...(offset(inner) ? { innerShadow: unturn(inner, deg) } : {}),
  } as T;
  framed.set(o, out);
  return out;
}

/** ed1 EO-2: the effects an object has, in words, for the Look group's header ("Shadow", "Glow 18 px"). */
export function effectsSummary(o: SlideObject): string[] {
  const x = o as {
    shadow?: unknown;
    glow?: { radius: number };
    softEdge?: number;
    reflection?: unknown;
    innerShadow?: unknown;
  };
  const out: string[] = [];
  if (x.shadow) out.push('Shadow');
  if (x.glow) out.push(`Glow ${Math.round(x.glow.radius)} px`);
  if (x.softEdge && x.softEdge > 0) out.push('Soft edges');
  if (x.reflection) out.push('Reflection');
  if (x.innerShadow) out.push('Inner shadow');
  return out;
}
