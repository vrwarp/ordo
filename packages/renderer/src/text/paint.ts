import {
  type Gradient,
  hiddenParas,
  LOGICAL_HEIGHT,
  type Rgba,
  type Shadow,
  type TextObject,
  rgbaCss,
} from '@ordo/domain';

import { CLAMP, num } from '../clamp.ts';
import { type Ctx2D, roundRect, setLang, setLetterSpacing, withRotation } from '../ctx.ts';
import { gradientStyle } from '../geom/paint.ts';
import { resolveRunStyle } from './itemize.ts';
import { insetsOf } from './lines.ts';
import { notePainter } from './painterLoaders.ts';
import { castReducedGlow, glowReducedBlur } from './glowBlur.ts';
import { glowAroundOutline } from './glowOutline.ts';
import { aheadOf, drawPictured } from './pictures.ts';
import { segCaps, segText } from './segments.ts';
import { castOf, castShows, paintShows, setOutlineJoin, shadowAlone } from './stroke.ts';
import type { FontEnv, RichLayout, RunStyle } from './types.ts';

/*
 * Paint passes (design/27 §6 "Paint passes"). Owner: paint-dispatch (D).
 *
 * Under `ctx.scale(scale)` (composed with the caller's transform: thumbnails translate first), each segment
 * is drawn at its reference x with `textAlign 'left'` and its own font, direction, language and letter
 * spacing, so line breaks and positions never depend on the device size. Canvas shadows ignore the
 * transform, so shadow offsets and blur are multiplied by `scale` (as `drawText` does): `scale` is the whole
 * device px per logical px, and a caller that draws at a higher density (the editor at devicePixelRatio)
 * passes it in `scale` rather than scaling the context itself.
 *
 * The passes, in `drawText`'s order:
 * 1. the text fill box (`style.fill`, the ink grown by the insets), the line mask's straps (`style.lineMask`,
 *    one per visible line, through the painter in pass 'lineMask') and run highlights;
 * 2. shadows of every line: the run's shadow, else the box's (a run's `shadow: null` turns it off),
 *    underlines and strikes included. With `outline.cast` (ProPresenter) the outline's stroke casts them, and the
 *    fill too where the offset or the blur needs it (stroke.ts `castOf`), without themselves being seen through
 *    a face that is not opaque (`shadowAlone`);
 * 3. glow (`style.glow`): the glyphs blurred with `shadowBlur` = radius and zero offset; an outlined run also stroked
 *    there at the outline's line width (pass 'glowOutline'), so the glow surrounds the outlined letter (judge-40 B,
 *    `GLOW_AROUND_OUTLINE_ON`; off, the glow is cast from the fill alone and the outline covers it); a cast that strokes,
 *    blurred by 20 device px or more, is blurred at 1/2 or 1/4 of the device resolution and enlarged (judge-40 check
 *    gochk-2, `GLOW_REDUCED_BLUR_ON`, `reducedGlow`, text/glowBlur.ts);
 * 4. outline: `strokeText` at 2 × width with round joins (mitred for `join: 'miter'`), under the fill (ordo's
 *    `width = w/2` semantics);
 * 5. fill: solid, or the box's gradient (`style.paint`, M6) for runs without their own colour: one gradient
 *    over the box, or the text block (`paintSpan`), in logical px (geom/paint.ts; a radial one as a circle to the farthest corner);
 * 6. underline and strike: F/18 thick, underline centred F/10 below the baseline, strike F/4 above it,
 *    F being the segment's drawn size; no descender skipping, as LibreOffice;
 * 7. bullets and numbers: their fill. A bullet takes its paragraph's first run's shadow and outline (else
 *    the box's) and the glow in passes 2-4, as PowerPoint gives it the first run's character formatting, so a
 *    white number keeps its shadow on a light background.
 * Lines of hidden paragraphs (the M8 split reveal) are laid out but never painted.
 *
 * Caches: everything that does not depend on the device scale (drawn strings with case mapping, resolved
 * run styles, CSS colours, highlight and decoration rectangles, merged across segments) is built once per
 * layout in a `PaintPlan`, memoised by layout identity; layouts themselves are memoised per object and font
 * generation (rich.ts), so repainting at another scale, in a thumbnail or in the editor costs only the draw
 * calls. Context state (font, direction, language, spacing, fill) is assigned only when it changes.
 *
 * Seams (M9 plan decision 6): the passes put glyphs on the context through a glyph painter (`GlyphPainter`:
 * plain `fillText`/`strokeText`; upright graphemes of vertical text, the writing engine; warped glyphs, the
 * warp painter), and they draw on a face target (`FaceTarget`: the context itself; or a face sprite the 3-D
 * look shades, whose alpha makes the shadow and glow). Both are chosen per object from what is registered
 * (`registerGlyphPainter`, `registerFaceTarget`), independently, so a bevelled warped title gets its rim on
 * the warped glyphs. With nothing registered it is the plain painter on the direct target: the calls above,
 * exactly as before the seam (paint.hooks.test.ts).
 *
 * Device pixels (text-lines, sub-wave 1b): a caller may ask for the plain painter on whole device pixels
 * (`PaintHooks.devicePixels`, `DEVICE_PIXEL_PAINTER`): baselines on the device row, run starts on the quarter
 * of a device column, underlines and strikes on whole rows, under an axis-aligned transform only. The table
 * drawer asks for it (table text sits on the pixels LibreOffice's page uses); every other caller paints as
 * before.
 */

/** Underline and strike thickness, × the segment's drawn size (LibreOffice's F/18). */
export const DECORATION_THICKNESS = 1 / 18;
/** Underline centre below the baseline, × size. */
export const UNDERLINE_OFFSET = 0.1;
/** Strike centre above the baseline, × size (about half the x-height of common faces). */
export const STRIKE_RISE = 0.25;
/** Highlight box above and below the baseline, × size: 1.2 × size tall, so highlighted single-spaced lines meet. */
export const HIGHLIGHT_ASCENT = 0.9;
export const HIGHLIGHT_DESCENT = 0.3;

/** One segment's glyphs (or one bullet), ready to draw. */
export type PlannedGlyphs = {
  /** The layout line it is on (`RichLayout.lines` index). */
  line: number;
  /** Its segment in that line (`RichLine.segs` index); absent for a bullet. */
  seg?: number;
  text: string;
  x: number;
  /** Baseline y, the segment's shift included. */
  y: number;
  font: string;
  dir: 'ltr' | 'rtl';
  lang: string;
  spacing: number;
  /** Fill colour (pass 5). */
  fill: string;
  /** Filled with the box's gradient instead (`style.paint`, a run without its own colour). */
  grad?: true;
  /** The colour that casts the shadow: the outline's, else the fill's (as `drawText`). */
  cast: string;
  shadow: Shadow | null;
  shadowColor: string;
  /** What casts the shadow when the outline does (`outline.cast`, stroke.ts `castOf`); absent: the fill. */
  castBy?: 'outline' | 'both';
  /** With `castBy`: the casting glyphs would show through the face, so only their shadow is drawn (`castShows`). */
  castAlone?: true;
  /**
   * `glow` (judge-40 check gochk-4, with a glow): the outline's colour at the glow's alpha, the body the warp painter
   * gives the glow's cast of the outline ('glowOutline') where the outline is stroked in overlapping slices.
   */
  outline: { width: number; color: string; join?: 'round' | 'miter'; cast?: boolean; glow?: string } | null;
};

/** A highlight, underline or strike rectangle (logical px), on one layout line. */
export type PlannedRect = {
  line: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  shadow: Shadow | null;
  shadowColor: string;
};

/**
 * One strap of a line mask (`style.lineMask`): a planned rectangle on its layout line, filled in pass 1 with
 * the mask's colour (`color`) or its gradient over the object box (`LineMaskPlan.gradient`, `color` empty),
 * through the painter (`GlyphPainter.rect`, pass 'lineMask') like a highlight; never shadowed.
 */
export type LineMaskStrap = PlannedRect;
export type LineMaskPlan = {
  straps: LineMaskStrap[];
  fill?: string;
  gradient?: Gradient;
};

/** What `paintRich` draws for one layout, independent of the device scale. */
export type PaintPlan = {
  /** The text fill box (logical px), or null. */
  box: { x: number; y: number; w: number; h: number; radius: number; color: string } | null;
  highlights: PlannedRect[];
  /** Glyphs of every visible, non-blank segment, in line then visual order. */
  glyphs: PlannedGlyphs[];
  /** Underlines and strikes. */
  decorations: PlannedRect[];
  /** Bullets and numbers, with their paragraph's first run's effects. */
  bullets: PlannedGlyphs[];
  glow: { radius: number; color: string; fill: string } | null;
  /** The box's gradient text paint (`style.paint`), or null. */
  paint: Gradient | null;
  /** What `paint` spans when not the object box: the text block (`paintSpan: 'text'`), logical px. */
  paintBox: { x: number; y: number; w: number; h: number } | null;
  /** ProPresenter line-fill mask straps (`style.lineMask`), or null. */
  lineMask: LineMaskPlan | null;
};

const plans = new WeakMap<RichLayout, { o: TextObject; plan: PaintPlan }>();

/**
 * The pass a glyph run is drawn in (the header's 2 to 5 and 7). 'castOutline' is the shadow pass's stroke: the
 * outline of a run whose outline casts its shadow (`castBy`). 'glowOutline' (judge-40 B, `GLOW_AROUND_OUTLINE_ON`):
 * an outlined run stroked at its outline's line width in the glow pass, in the glow's paint, casting the glow from the
 * outlined letter; stroked as 'outline' is.
 */
export type GlyphPass = 'shadow' | 'castOutline' | 'glow' | 'glowOutline' | 'outline' | 'fill' | 'bullet';

/** Whether a pass strokes its glyphs ('outline', 'castOutline', 'glowOutline'); every other fills them. */
export function strokedPass(pass: GlyphPass): boolean {
  return pass === 'outline' || pass === 'castOutline' || pass === 'glowOutline';
}
/**
 * The pass a rectangle is drawn in: a line mask's strap or a highlight (1), a shadowed underline or strike
 * (2), a line (6).
 */
export type RectPass = 'lineMask' | 'highlight' | 'shadow' | 'decoration';

/**
 * Puts a plan's glyphs and rectangles on a context (M9 plan decision 6). The passes set the context's state
 * (font, direction, language, letter spacing, paint, shadow, outline width) before each call, under the
 * object's transform in logical px; the painter draws with it.
 */
export interface GlyphPainter {
  readonly kind: 'plain' | 'upright' | 'warp';
  /**
   * The plan to paint for `o` laid out as `l` (default `paintPlan(o, l)`): a warp lays text out its way. `env` is the
   * font environment the layout was made in (C3 X2b: the warp painter's glyph outlines come from it).
   */
  plan?(o: TextObject, l: RichLayout, env?: FontEnv): PaintPlan;
  /**
   * A glyph run's text: stroked in the 'outline', 'castOutline' and 'glowOutline' passes (`strokedPass`), filled in
   * every other.
   */
  glyphs(ctx: Ctx2D, g: PlannedGlyphs, pass: GlyphPass): void;
  /** A line mask's strap, a highlight, an underline or a strike, filled. */
  rect(ctx: Ctx2D, r: PlannedRect, pass: RectPass): void;
  /**
   * Work for `o` the painter would otherwise do in its first draw, done ahead (a prepare step's turn, never the
   * synchronous draw a GO waits for): the warp painter builds the warp's geometry. Never throws.
   */
  warm?(o: TextObject): void;
  /**
   * Whether `plan`'s object is drawn through a picture of its own (text/pictures.ts `drawPictured`: made once, copied
   * 1:1 after): the warp painter's bent objects, whose draw costs many times plain text's.
   */
  pictured?(plan: PaintPlan): boolean;
  /**
   * What a picture of `plan`'s object is keyed by besides what it draws (C3 X2b): how the painter would draw it now
   * (the warp painter: which of its fonts had their glyph outlines settled), so a picture drawn one way never serves a
   * draw the other way. '' when the painter draws one way only.
   */
  variant?(plan: PaintPlan): string;
  /**
   * 0.16.0 BT2 (`WARP_BOX_ON`, the warp painter's while on): the fill box (the Boxed look) of `plan`'s object as this
   * painter draws it, measured with `ctx` (logical px, the object's space): the warp painter's is the rectangle bounding
   * the warped ink grown by the insets `l`'s flat box was grown by. Undefined: `plan.box` (the flat ink's).
   */
  box?(ctx: Ctx2D, o: TextObject, plan: PaintPlan, l: RichLayout): PaintPlan['box'] | undefined;
}

export { aheadOf, picturesAhead } from './pictures.ts';
export { glowAroundOutline, setGlowAroundOutline } from './glowOutline.ts';
export { glowReducedBlur, setGlowReducedBlur } from './glowBlur.ts';

/** Today's painter: each run at its reference position, `fillText`, `strokeText` and `fillRect`. */
export const PLAIN_PAINTER: GlyphPainter = {
  kind: 'plain',
  glyphs(ctx, g, pass) {
    if (strokedPass(pass)) ctx.strokeText(g.text, g.x, g.y);
    else ctx.fillText(g.text, g.x, g.y);
  },
  rect(ctx, r) {
    ctx.fillRect(r.x, r.y, r.w, r.h);
  },
};

/**
 * The context's transform when it is axis-aligned with positive scales (no rotation, skew or flip) and
 * finite, else null: device-pixel placement applies only then (`DEVICE_PIXEL_PAINTER`).
 */
function axisAligned(ctx: Ctx2D): DOMMatrix | null {
  const m = ctx.getTransform?.();
  return m && !m.b && !m.c && m.a > 0 && m.d > 0 && Number.isFinite(m.a + m.b + m.c + m.d + m.e + m.f)
    ? m
    : null;
}

/** A run drawn where the device-pixel painter puts it under the device transform `m` (as given: null, unplaced). */
function placedGlyphs(ctx: Ctx2D, g: PlannedGlyphs, pass: GlyphPass, m: DOMMatrix | null): void {
  const x = m ? (Math.floor((m.a * g.x + m.e) * 4 + 1e-6) / 4 - m.e) / m.a : g.x;
  const y = m ? (Math.floor(m.d * g.y + m.f + 1e-6) - m.f) / m.d : g.y;
  if (strokedPass(pass)) ctx.strokeText(g.text, x, y);
  else ctx.fillText(g.text, x, y);
}

/**
 * The plain painter on device pixels (table-cell text, `PaintHooks.devicePixels`), under an axis-aligned
 * transform; under any other it paints as the plain painter does. Where LibreOffice's page puts table text
 * (its PDF drawn by pdftoppm, the hub's and the measuring tool's rasterizer, at 144 and 288 dpi, text-lines
 * probe):
 * - a run's baseline on the device row its position falls in (floor(y × scale)), where Chromium's canvas
 *   rounds to the nearest row;
 * - a run's start on the quarter of the device column it falls in (floor(x × scale × 4) / 4), where
 *   Chromium's canvas draws it at its exact position;
 * - underlines and strikes (and their shadows) on whole rows: both edges rounded to the nearest row boundary,
 *   at least one row tall (stroke adjustment, no partial row).
 * Positions already on a pixel stay there (a tolerance of 1e-6 device px for float noise). Layout stays
 * scale-free: only the painted positions move, to the pixels of the output being drawn (1920, 3840, a
 * preview). Imported text boxes and ordo's own text paint as the plain painter does (owner question T5).
 */
export const DEVICE_PIXEL_PAINTER: GlyphPainter = {
  kind: 'plain',
  glyphs(ctx, g, pass) {
    placedGlyphs(ctx, g, pass, axisAligned(ctx));
  },
  rect(ctx, r, pass) {
    const m = (pass === 'decoration' || pass === 'shadow') && axisAligned(ctx);
    if (!m) ctx.fillRect(r.x, r.y, r.w, r.h);
    else {
      const top = Math.round(m.d * r.y + m.f);
      const bottom = Math.max(top + 1, Math.round(m.d * (r.y + r.h) + m.f));
      ctx.fillRect(r.x, (top - m.f) / m.d, r.w, (bottom - top) / m.d);
    }
  },
};

/** The passes after the fill box and highlights, for a face target to draw where it needs them. */
export interface PaintPasses {
  /** Passes 2 and 3 (shadows, glow) on `c`, which the target has set up as `ctx` (transform and alpha). */
  effects(c: Ctx2D): void;
  /** Passes 4 to 7 (outline, fill, underline and strike, bullets) on `c`. */
  face(c: Ctx2D): void;
}

/**
 * Where the face of a text object is drawn (M9 plan decision 6): on the context (`direct`), or into a face
 * sprite (`sprite`, the 3-D look: shaded, then its alpha casts the shadow and glow).
 */
export interface FaceTarget {
  readonly kind: 'direct' | 'sprite';
  /** Draws the passes onto `ctx`, which holds the object's transform (scale, rotation) and opacity. */
  draw(ctx: Ctx2D, o: TextObject, plan: PaintPlan, passes: PaintPasses, scale: number): void;
}

/** Today's target: effects, then the face, on the context itself. */
export const DIRECT_TARGET: FaceTarget = {
  kind: 'direct',
  draw(ctx, _o, _plan, passes) {
    passes.effects(ctx);
    passes.face(ctx);
  },
};

type Hooked<T> = { applies: (o: TextObject) => boolean; hook: T };
const painters = new Map<'upright' | 'warp', Hooked<GlyphPainter>>();
let spriteTarget: Hooked<FaceTarget> | undefined;
/**
 * Register the glyph painter of a kind for the objects `applies` says (the writing engine: upright; the warp
 * painter: warp). The last one registered for a kind wins; returns its unregistration.
 */
export function registerGlyphPainter(
  kind: 'upright' | 'warp',
  applies: (o: TextObject) => boolean,
  painter: GlyphPainter,
): () => void {
  const entry = { applies, hook: painter };
  painters.set(kind, entry);
  notePainter(kind, true);
  return () => {
    if (painters.get(kind) === entry) {
      painters.delete(kind);
      notePainter(kind, false);
    }
  };
}

/** Register the face sprite target (the 3-D look) for the objects `applies` says; returns its unregistration. */
export function registerFaceTarget(applies: (o: TextObject) => boolean, target: FaceTarget): () => void {
  const entry = { applies, hook: target };
  spriteTarget = entry;
  return () => {
    if (spriteTarget === entry) spriteTarget = undefined;
  };
}

/** The painter of an object: a warp's, else upright's when they apply, else the plain painter. */
export function glyphPainterFor(o: TextObject): GlyphPainter {
  for (const kind of ['warp', 'upright'] as const) {
    const p = painters.get(kind);
    if (p?.applies(o)) return p.hook;
  }
  return PLAIN_PAINTER;
}

/** The registered painter of each text object among `objects` that has work to do ahead of its draw (`warm`). */
function warmable(objects: readonly unknown[]): [GlyphPainter, TextObject][] {
  const out: [GlyphPainter, TextObject][] = [];
  if (!painters.size) return out;
  for (const o of objects) {
    if (!o || typeof o !== 'object' || (o as { type?: unknown }).type !== 'text') continue;
    try {
      const p = glyphPainterFor(o as TextObject);
      if (p.warm) out.push([p, o as TextObject]);
    } catch {
      // A damaged object is drawn (and clamped) by the draw, not here.
    }
  }
  return out;
}

/** Whether a registered painter has work to do ahead of the draw for one of `objects` (`warmGlyphPainters`). */
export function glyphPaintersWarmable(objects: readonly unknown[]): boolean {
  return warmable(objects).length > 0;
}

/**
 * Do the registered painters' work for `objects` ahead of their draw (`GlyphPainter.warm`): the prepare steps run it
 * in a turn of the job once the painters are there. Returns how many objects it warmed.
 */
export function warmGlyphPainters(objects: readonly unknown[]): number {
  const list = warmable(objects);
  for (const [p, o] of list)
    try {
      p.warm!(o);
    } catch {
      // The draw does the same work again, bounded as always.
    }
  return list.length;
}

/** The face target of an object: the sprite target when it applies, else the direct one. */
export function faceTargetFor(o: TextObject): FaceTarget {
  return spriteTarget?.applies(o) ? spriteTarget.hook : DIRECT_TARGET;
}

/**
 * A painter and target chosen by the caller instead of the registered ones. `devicePixels`: the plain
 * painter (when it is the one the object gets) paints on whole device pixels (`DEVICE_PIXEL_PAINTER`), as the
 * table drawer asks for its cells' text.
 */
export type PaintHooks = {
  painter?: GlyphPainter;
  target?: FaceTarget;
  devicePixels?: boolean;
  /** False: paint directly even where the painter asks for a picture (what bounds the picture paints). */
  pictures?: boolean;
  /** False: a box that clips its text (`style.overflow`) is painted whole (the editor, while it is edited). */
  clip?: boolean;
};

/** Paint a layout of `o` (made by `layoutRich` for the same object) at `scale` device px per logical px. */
export function paintRich(
  ctx: Ctx2D,
  o: TextObject,
  l: RichLayout,
  scale: number,
  env: FontEnv,
  hooks?: PaintHooks,
): void {
  const chosen = hooks?.painter ?? glyphPainterFor(o);
  const painter = hooks?.devicePixels && chosen === PLAIN_PAINTER ? DEVICE_PIXEL_PAINTER : chosen;
  const target = hooks?.target ?? faceTargetFor(o);
  const plan = painter.plan?.(o, l, env) ?? paintPlan(o, l);
  const paint = (ctx: Ctx2D) => {
    ctx.save();
    ctx.globalAlpha = num(o.opacity, 0, 1, 1);
    ctx.scale(scale, scale);
    withRotation(ctx, o.box, 1, () => {
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      const state = new TextState(ctx);
      // A target's own context (a face sprite) keeps its own record of what was assigned.
      const states = new Map<Ctx2D, TextState>([[ctx, state]]);
      const stateOf = (c: Ctx2D): TextState => {
        let st = states.get(c);
        if (!st) {
          c.textBaseline = 'alphabetic';
          c.textAlign = 'left';
          st = new TextState(c);
          states.set(c, st);
        }
        return st;
      };
      if (o.style.overflow === 'clip' && hooks?.clip !== false) {
        // In the box's own turned space, before anything is painted: the shadows and the mask are cut too.
        ctx.beginPath();
        ctx.rect(o.box.x, o.box.y, o.box.w, o.box.h);
        ctx.clip();
      }
      // 1. Fill box, line masks and highlights. A painter that bends the text may place the box its way (BT2).
      const box = plan.box && painter.box ? (painter.box(ctx, o, plan, l) ?? plan.box) : plan.box;
      if (box) {
        const b = box;
        state.fill(b.color);
        roundRect(ctx, b.x, b.y, b.w, b.h, b.radius);
        ctx.fill();
      }
      if (plan.lineMask && plan.lineMask.straps.length > 0) {
        const lm = plan.lineMask;
        if (lm.gradient) {
          const b = o.box;
          const g = gradientStyle(ctx, lm.gradient, b.w, b.h, 0, { x0: b.x, y0: b.y });
          const grad = typeof g === 'object' && g !== null && 'style' in g ? g.style : g;
          state.paint(grad as CanvasGradient);
        } else if (lm.fill) {
          state.fill(lm.fill);
        }
        // Through the painter, as highlights are: an upright or warped painter places them its way.
        for (const r of lm.straps) painter.rect(ctx, r, 'lineMask');
      }
      for (const r of plan.highlights) {
        state.fill(r.color);
        painter.rect(ctx, r, 'highlight');
      }
      const cast = [...plan.glyphs, ...plan.bullets];
      target.draw(
        ctx,
        o,
        plan,
        {
          effects: (c) => paintEffects(c, stateOf(c), plan, cast, scale, painter),
          face: (c) => paintFace(c, stateOf(c), o, plan, cast, painter),
        },
        scale,
      );
    });
    ctx.restore();
  };
  // A painter that keeps pictures (the warp's) draws through them when the face is drawn directly.
  if (
    hooks?.pictures !== false &&
    hooks?.clip !== false &&
    target === DIRECT_TARGET &&
    painter.pictured?.(plan) &&
    // Judge-40 B: the glow switch injected off (tests, the fx-combos harness) joins the key, so a picture drawn one
    // way never serves a draw the other way in one realm; the reduced glow's (gochk-2) as well.
    drawPictured(
      ctx,
      o,
      plan,
      env,
      scale,
      paint,
      (painter.variant?.(plan) ?? '') + (glowAroundOutline() ? '' : '|g0') + (glowReducedBlur() ? '' : '|r0'),
    )
  )
    return;
  if (aheadOf(ctx)) return;
  paint(ctx);
}

/** Passes 2 and 3: shadows of the casting glyphs, bullets and decorations, then the glow. */
function paintEffects(
  ctx: Ctx2D,
  state: TextState,
  plan: PaintPlan,
  cast: readonly PlannedGlyphs[],
  scale: number,
  painter: GlyphPainter,
): void {
  // 2. Shadows: one shadow setting per run of equal shadows.
  if (cast.some((g) => g.shadow) || plan.decorations.some((d) => d.shadow)) {
    ctx.save();
    let cur: Shadow | null = null;
    const use = (s: Shadow, color: string) => {
      if (s === cur) return;
      cur = s;
      ctx.shadowColor = color;
      ctx.shadowBlur = s.blur * scale;
      ctx.shadowOffsetX = s.dx * scale;
      ctx.shadowOffsetY = s.dy * scale;
    };
    for (const g of cast) {
      if (!g.shadow) continue;
      use(g.shadow, g.shadowColor);
      state.text(g);
      if (g.castBy && g.outline) {
        setOutlineJoin(ctx, g.outline);
        ctx.lineWidth = g.outline.width * 2;
        ctx.strokeStyle = g.cast;
        state.fill(g.cast);
        const alone = g.castAlone || ctx.globalAlpha < 1;
        if (alone) {
          ctx.save();
          shadowAlone(ctx, scale);
        }
        painter.glyphs(ctx, g, 'castOutline');
        if (g.castBy === 'both') painter.glyphs(ctx, g, 'shadow');
        if (alone) ctx.restore();
        continue;
      }
      state.fill(g.cast);
      painter.glyphs(ctx, g, 'shadow');
    }
    for (const d of plan.decorations) {
      if (!d.shadow) continue;
      use(d.shadow, d.shadowColor);
      state.fill(d.color);
      painter.rect(ctx, d, 'shadow');
    }
    ctx.restore();
    state.reset();
  }
  // 3. Glow: the glyphs in the glow colour, blurred around themselves.
  if (plan.glow && cast.length && glowReducedBlur() && reducedGlow(ctx, state, plan, cast, scale, painter))
    return;
  if (plan.glow && cast.length) {
    ctx.save();
    ctx.shadowColor = plan.glow.color;
    ctx.shadowBlur = plan.glow.radius * scale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    state.fill(plan.glow.fill);
    // Judge-40 B: an outlined run casts its outlined letter, so the outline does not cover the glow.
    const around = glowAroundOutline() && cast.some((g) => g.outline);
    if (around) {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeStyle = plan.glow.fill;
    }
    for (const g of cast) {
      state.text(g);
      painter.glyphs(ctx, g, 'glow');
      if (around && g.outline) {
        // The outline's own corners (a ProPresenter mitred outline's too; round otherwise, as before).
        setOutlineJoin(ctx, g.outline);
        ctx.lineWidth = g.outline.width * 2;
        painter.glyphs(ctx, g, 'glowOutline');
      }
    }
    ctx.restore();
    state.reset();
  }
}

/**
 * Pass 3 with the glow's blur drawn at a reduced resolution (judge-40 check gochk-2, `GLOW_REDUCED_BLUR_ON`,
 * glowBlur.ts `castReducedGlow`): the shadows of the same calls the full-resolution pass makes, reduced and enlarged,
 * then the calls themselves over them without a shadow. The device-pixel painter places each run on the reduced canvas
 * where it puts it on the device. False when the shadows could not be drawn so (the caller draws the pass as before).
 */
function reducedGlow(
  ctx: Ctx2D,
  state: TextState,
  plan: PaintPlan,
  cast: readonly PlannedGlyphs[],
  scale: number,
  painter: GlyphPainter,
): boolean {
  const glow = plan.glow!;
  // Only a cast that strokes (judge-40 B): a cast of fills blurs at about the enlargement's cost (glowBlur.ts).
  const around = glowAroundOutline() && cast.some((g) => g.outline);
  if (!around) return false;
  const device = painter === DEVICE_PIXEL_PAINTER ? axisAligned(ctx) : null;
  const castOn = (c: Ctx2D, st: TextState, p: GlyphPainter) => {
    st.fill(glow.fill);
    c.lineJoin = 'round';
    c.miterLimit = 2;
    c.strokeStyle = glow.fill;
    for (const g of cast) {
      st.text(g);
      p.glyphs(c, g, 'glow');
      if (g.outline) {
        setOutlineJoin(c, g.outline);
        c.lineWidth = g.outline.width * 2;
        p.glyphs(c, g, 'glowOutline');
      }
    }
  };
  // On the reduced canvas, the device-pixel painter places a run by the device's transform, not the reduced one.
  const placed: GlyphPainter = device
    ? { ...DEVICE_PIXEL_PAINTER, glyphs: (c, g, pass) => placedGlyphs(c, g, pass, device) }
    : painter;
  if (
    !castReducedGlow(ctx, glow.radius * scale, glow.color, plan, (c, scratch) =>
      castOn(c, new TextState(c), scratch ? placed : painter),
    )
  )
    return false;
  ctx.save();
  castOn(ctx, state, painter);
  ctx.restore();
  state.reset();
  return true;
}

/** Passes 4 to 7: outline, fill, underline and strike, bullets. */
function paintFace(
  ctx: Ctx2D,
  state: TextState,
  o: TextObject,
  plan: PaintPlan,
  cast: readonly PlannedGlyphs[],
  painter: GlyphPainter,
): void {
  // 4. Outline.
  if (cast.some((g) => g.outline)) {
    let join: 'round' | 'miter' | undefined;
    for (const g of cast) {
      if (!g.outline) continue;
      const own = g.outline.join ?? 'round';
      if (own !== join) setOutlineJoin(ctx, { join: (join = own) });
      state.text(g);
      ctx.lineWidth = g.outline.width * 2;
      ctx.strokeStyle = g.outline.color;
      painter.glyphs(ctx, g, 'outline');
    }
  }
  // 5. Fill.
  let grad: ReturnType<typeof gradientStyle> | undefined;
  for (const g of plan.glyphs) {
    state.text(g);
    if (g.grad && plan.paint) {
      const b = plan.paintBox ?? o.box;
      grad ??= gradientStyle(ctx, plan.paint, b.w, b.h, 0, { x0: b.x, y0: b.y });
      state.paint(grad as CanvasGradient);
    } else state.fill(g.fill);
    painter.glyphs(ctx, g, 'fill');
  }
  // 6. Underline and strike.
  for (const d of plan.decorations) {
    state.fill(d.color);
    painter.rect(ctx, d, 'decoration');
  }
  // 7. Bullets: in the paragraph's direction, no spacing, the bullet's own font and colour.
  for (const b of plan.bullets) {
    state.text(b);
    state.fill(b.fill);
    painter.glyphs(ctx, b, 'bullet');
  }
}

/** The scale-independent part of painting `l`, memoised by layout. */
export function paintPlan(o: TextObject, l: RichLayout): PaintPlan {
  const hit = plans.get(l);
  if (hit && hit.o === o) return hit.plan;
  const plan = buildPlan(o, l);
  plans.set(l, { o, plan });
  return plan;
}

/** What casts the shadow of a run or bullet in style `st`, filled with `color` or the gradient `paint`. */
function castBy(
  st: RunStyle,
  color: Rgba,
  paint?: PaintPlan['paint'],
): Pick<PlannedGlyphs, 'castBy' | 'castAlone'> {
  const by = st.shadow ? castOf(st.outline, st.shadow, paintShows(color, paint)) : undefined;
  if (!by || !st.outline) return {};
  return { castBy: by, ...(castShows(by, st.outline.color, color, paint) ? { castAlone: true } : {}) };
}

/**
 * The block a `paintSpan: 'text'` gradient spans: the union of the lines, each from 0.8 of its largest size above
 * the baseline to 0.2 below (measured against ProPresenter). Lines a split reveal still hides count, so the ones
 * shown keep their colours at every step. Null: the object box, also for warped and upright text, whose glyphs are
 * not where the layout puts them.
 */
function paintBlock(o: TextObject, lines: RichLayout['lines']): PaintPlan['paintBox'] {
  if (!o.style.paint || o.style.paintSpan !== 'text' || o.warp !== undefined || o.writing !== undefined)
    return null;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const line of lines) {
    if (!line.segs.length) continue;
    const F = Math.max(...line.segs.map((s) => s.sizePx));
    x0 = Math.min(x0, line.x);
    x1 = Math.max(x1, line.x + line.w);
    y0 = Math.min(y0, line.baseline - 0.8 * F);
    y1 = Math.max(y1, line.baseline + 0.2 * F);
  }
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function buildPlan(o: TextObject, l: RichLayout): PaintPlan {
  const style = o.style;
  const styles = new Map<number, RunStyle>();
  const styleOf = (run: number): RunStyle => {
    let s = styles.get(run);
    if (!s) {
      s = resolveRunStyle(style, run < 0 ? undefined : o.runs?.[run], o.text);
      styles.set(run, s);
    }
    return s;
  };
  const colours = new Map<Rgba, string>();
  const css = (c: Rgba): string => {
    let s = colours.get(c);
    if (s === undefined) {
      s = rgbaCss(c);
      colours.set(c, s);
    }
    return s;
  };
  // Lines far outside the clamp region are never visible (drawText culls them the same way).
  const lo = -CLAMP.boxFactor * LOGICAL_HEIGHT;
  const hi = CLAMP.boxFactor * LOGICAL_HEIGHT;
  const near = (line: RichLayout['lines'][number]) => line.top + line.height >= lo && line.top <= hi;
  const hidden = hiddenParas(o);
  // Lines with their index in the layout (painters that place lines their own way read it).
  const lines = l.lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => !hidden[line.para] && near(line));
  let lineMask: LineMaskPlan | null = null;
  const lm = o.style.lineMask;
  if (lm && (lm.fill || lm.gradient)) {
    const visibleLines = lines.filter(
      ({ line: ln }) =>
        ln.segs.some((seg) => /[^\s\u200b-\u200d\ufeff]/.test(segText(o.text, seg.start, seg.end, 'none'))) ||
        !!ln.bullet,
    );
    if (visibleLines.length > 0) {
      const maxLineW = Math.max(...visibleLines.map(({ line: ln }) => ln.w));
      const color = lm.gradient ? '' : lm.fill ? css(lm.fill) : '';
      const straps: LineMaskStrap[] = [];
      const hOff = lm.heightOffsetPx ?? 0;
      const vOff = lm.vOffsetPx ?? 0;
      const wOff = lm.widthOffsetPx ?? 0;
      const hShift = lm.hOffsetPx ?? 0;
      const maskStyle = lm.style ?? 'fullWidth';
      for (const { line: ln, index } of visibleLines) {
        const F = ln.segs.length
          ? Math.max(...ln.segs.map((s) => s.sizePx))
          : o.style.fontSizePx * l.fontScale;
        const h = Math.max(0, F * 1.2 + hOff);
        const y = ln.baseline - F * 0.9 - hOff / 2 + vOff;
        let w = 0;
        let x = 0;
        if (maskStyle === 'fullWidth') {
          w = Math.max(0, o.box.w + wOff);
          x = o.box.x - wOff / 2 + hShift;
        } else if (maskStyle === 'lineWidth') {
          w = Math.max(0, ln.w + wOff);
          x = ln.x - wOff / 2 + hShift;
        } else if (maskStyle === 'maxLineWidth') {
          w = Math.max(0, maxLineW + wOff);
          const baseX =
            o.style.align === 'left'
              ? o.box.x
              : o.style.align === 'right'
                ? o.box.x + o.box.w - maxLineW
                : o.box.x + (o.box.w - maxLineW) / 2;
          x = baseX - wOff / 2 + hShift;
        }
        straps.push({ line: index, x, y, w, h, color, shadow: null, shadowColor: '' });
      }
      lineMask = {
        straps,
        ...(lm.fill ? { fill: css(lm.fill) } : {}),
        ...(lm.gradient ? { gradient: lm.gradient } : {}),
      };
    }
  }
  const plan: PaintPlan = {
    box: null,
    highlights: [],
    glyphs: [],
    decorations: [],
    bullets: [],
    glow: null,
    paint: style.paint ?? null,
    paintBox: paintBlock(o, l.lines.filter(near)),
    lineMask,
  };
  if (style.fill && o.text.trim()) {
    const ins = insetsOf(style);
    const ink = l.ink;
    plan.box = {
      x: ink.x - ins.l,
      y: ink.y - ins.t,
      w: ink.w + ins.l + ins.r,
      h: ink.h + ins.t + ins.b,
      radius: style.fill.radius,
      color: css(style.fill.color),
    };
  }
  if (style.glow && style.glow.radius > 0 && style.glow.color.a > 0)
    plan.glow = {
      radius: style.glow.radius,
      color: css({ ...style.glow.color, a: 1 }),
      fill: css(style.glow.color),
    };
  for (const { line, index } of lines) {
    // The line's content without hanging whitespace: highlights and decorations stop at its edges.
    const left = line.x;
    const right = line.x + line.w;
    const marks = new Marks(index);
    line.segs.forEach((s, i) => {
      const st = styleOf(s.run);
      const x0 = Math.max(s.x, left);
      const x1 = Math.min(s.x + s.w, right);
      const y = line.baseline + s.shift;
      const F = s.sizePx / (s.capScale ?? 1); // a line under small capitals is as thick as under the others
      if (st.highlight && st.highlight.a > 0)
        marks.add(
          plan.highlights,
          'h',
          i,
          x0,
          x1,
          y - HIGHLIGHT_ASCENT * F,
          (HIGHLIGHT_ASCENT + HIGHLIGHT_DESCENT) * F,
          css(st.highlight),
          null,
        );
      const t = F * DECORATION_THICKNESS;
      const shadow = st.shadow;
      if (st.underline)
        marks.add(
          plan.decorations,
          'u',
          i,
          x0,
          x1,
          y + UNDERLINE_OFFSET * F - t / 2,
          t,
          css(st.color),
          shadow,
        );
      if (st.strike)
        marks.add(plan.decorations, 's', i, x0, x1, y - STRIKE_RISE * F - t / 2, t, css(st.color), shadow);
      const text = segText(o.text, s.start, s.end, segCaps(s, st.caps));
      if (!text.trim()) return;
      const grad = plan.paint !== null && (s.run < 0 || o.runs?.[s.run]?.color === undefined);
      plan.glyphs.push({
        line: index,
        seg: i,
        ...(grad ? { grad: true as const } : {}),
        text,
        x: s.x,
        y,
        font: s.font,
        dir: s.level % 2 ? 'rtl' : 'ltr',
        lang: st.lang,
        spacing: st.letterSpacing,
        fill: css(st.color),
        cast: css(st.outline?.color ?? st.color),
        shadow,
        shadowColor: shadow ? css(shadow.color) : '',
        ...castBy(st, st.color, grad ? plan.paint : null),
        outline:
          st.outline && st.outline.width > 0
            ? {
                ...st.outline,
                color: css(st.outline.color),
                ...(plan.glow && style.glow
                  ? { glow: css({ ...st.outline.color, a: style.glow.color.a }) }
                  : {}),
              }
            : null,
      });
    });
    const b = line.bullet;
    if (b?.text.trim()) {
      const st = styleOf(b.run ?? -1);
      const fill = css(b.color);
      plan.bullets.push({
        line: index,
        text: b.text,
        x: b.x,
        y: line.baseline,
        font: b.font,
        dir: b.dir ?? 'ltr',
        lang: b.lang ?? '',
        spacing: 0,
        fill,
        cast: st.outline ? css(st.outline.color) : fill,
        shadow: st.shadow,
        shadowColor: st.shadow ? css(st.shadow.color) : '',
        ...castBy(st, b.color),
        outline:
          st.outline && st.outline.width > 0
            ? {
                ...st.outline,
                color: css(st.outline.color),
                ...(plan.glow && style.glow
                  ? { glow: css({ ...st.outline.color, a: style.glow.color.a }) }
                  : {}),
              }
            : null,
      });
    }
  }
  return plan;
}

/** Whether each paragraph is hidden (the M8 split reveal): one rule, the domain's (`@ordo/domain` reveal.ts). */
export { hiddenParas };

/**
 * Highlight and decoration rectangles of one line. A mark continues its kind's previous one when that came
 * from the segment just before in visual order, with the same colour, position, thickness and shadow, so an
 * underline or highlight runs unbroken across word gaps and justification.
 */
class Marks {
  readonly #last = new Map<string, { rect: PlannedRect; seg: number }>();
  readonly line: number;
  constructor(line: number) {
    this.line = line;
  }

  add(
    out: PlannedRect[],
    kind: string,
    seg: number,
    x0: number,
    x1: number,
    y: number,
    h: number,
    color: string,
    shadow: Shadow | null,
  ): void {
    const last = this.#last.get(kind);
    const r = last?.rect;
    if (
      last &&
      r &&
      last.seg === seg - 1 &&
      r.color === color &&
      r.shadow === shadow &&
      r.y === y &&
      r.h === h
    ) {
      if (x1 > r.x + r.w) r.w = x1 - r.x;
      last.seg = seg;
      return;
    }
    if (x1 <= x0) return;
    const rect: PlannedRect = {
      line: this.line,
      x: x0,
      y,
      w: x1 - x0,
      h,
      color,
      shadow,
      shadowColor: shadow ? rgbaCss(shadow.color) : '',
    };
    out.push(rect);
    this.#last.set(kind, { rect, seg });
  }
}

/** The text state last assigned to the context, so unchanged values are not assigned (and parsed) again. */
class TextState {
  #font = '';
  #dir = '';
  #lang: string | null = null;
  #spacing = Number.NaN;
  #fill = '';
  readonly ctx: Ctx2D;
  constructor(ctx: Ctx2D) {
    this.ctx = ctx;
  }

  /** Forget what was assigned (after a `restore`). */
  reset(): void {
    this.#font = '';
    this.#dir = '';
    this.#lang = null;
    this.#spacing = Number.NaN;
    this.#fill = '';
  }

  text(g: { font: string; dir: 'ltr' | 'rtl'; lang: string; spacing: number }): void {
    const { ctx } = this;
    if (g.font !== this.#font) {
      ctx.font = g.font;
      this.#font = g.font;
    }
    if (g.dir !== this.#dir) {
      ctx.direction = g.dir;
      this.#dir = g.dir;
    }
    if (g.lang !== this.#lang) {
      setLang(ctx, g.lang);
      this.#lang = g.lang;
    }
    if (g.spacing !== this.#spacing) {
      setLetterSpacing(ctx, g.spacing);
      this.#spacing = g.spacing;
    }
  }

  fill(color: string): void {
    if (color !== this.#fill) {
      this.ctx.fillStyle = color;
      this.#fill = color;
    }
  }

  /** A gradient fill; the next `fill` assigns its colour again. */
  paint(style: CanvasGradient): void {
    this.ctx.fillStyle = style;
    this.#fill = '';
  }
}
