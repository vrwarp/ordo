import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type SlideObject,
  TEXT_OVERFLOW_LABEL,
  type TextObject,
  textOverflowLabel,
  textOverflowOf,
} from '@ordo/domain';
import { REFIT_HELD_ON } from '@ordo/domain/pptxWeb016.ts';
import {
  baselineOffset,
  type Ctx2D,
  clampBox,
  clampStyle,
  clampTextObject,
  currentFontEnv,
  type FontEnv,
  isRichText,
  layoutRich,
  layoutText,
  type Measurer,
  measurerFor,
} from '@ordo/renderer';
import { heldAtStoredFit } from '../../components/fitHeld.ts';

/*
 * The overflow test of the editor (M4 item C; design/27 §11 item 4): whether a text box's text does not fit
 * it, laid out exactly as the drawers lay it out, so the canvas's dashed red edge and the Object panel's
 * "Text does not fit" agree with what every screen shows:
 * - rich text (runs, paragraph styles or a rich style field: `isRichText`) through the rich engine,
 *   `layoutRich(measurer, clampTextObject(o), fontEnv).overflow`, with the measurer and font environment the
 *   editor's canvas draws with (`measurerFor`, `currentFontEnv`), so the layout is the one the canvas has
 *   already memoised for the object. A shrink-to-fit box overflows only past the engine's smallest fit;
 *   text wider than a box that does not wrap overflows too;
 * - legacy text through `layoutText` at 1 device px per logical px (as the canvas draws it): the lines are
 *   taller than the box less its padding.
 * Empty and blank text never overflows. Results are memoised by object identity and font generation (a face
 * that loads later lays the box out again).
 */

/** What the test lays text out with: defaults to the editor canvas's own (tests pass fixed-width ones). */
export type FitProbe = {
  /** The rich engine's measurer (default: `measurerFor`, the shared measuring context). */
  measurer?: Measurer;
  /** The context legacy text is measured in (default: a 1x1 canvas of the page). */
  ctx?: Ctx2D;
  /** The font environment (default: `currentFontEnv()`, the page's font resolver). */
  env?: FontEnv;
};

/** Logical px a legacy layout may exceed its box by before it counts as overflowing (rounding). */
const SLACK = 0.5;

let measureCtx: Ctx2D | null | undefined;
/** A 2D context to measure legacy text in, or null where the platform has none (node). */
function pageCtx(): Ctx2D | null {
  if (measureCtx !== undefined) return measureCtx;
  measureCtx = null;
  try {
    if (typeof OffscreenCanvas !== 'undefined') measureCtx = new OffscreenCanvas(1, 1).getContext('2d');
    else if (typeof document !== 'undefined') measureCtx = document.createElement('canvas').getContext('2d');
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

const memo = new WeakMap<TextObject, { env: FontEnv; generation: number; overflow: boolean }>();

/** Whether the text of `o` does not fit its box, laid out as the drawers lay it out (see the top). */
export function textOverflows(o: TextObject, probe: FitProbe = {}): boolean {
  if (!o.text.trim()) return false;
  const env = probe.env ?? currentFontEnv();
  const shared = !probe.measurer && !probe.ctx;
  if (shared) {
    const hit = memo.get(o);
    if (hit && hit.env === env && hit.generation === env.generation) return hit.overflow;
  }
  const overflow = isRichText(o) ? richOverflow(o, env, probe) : legacyOverflow(o, probe);
  if (overflow === undefined) return false;
  if (shared) memo.set(o, { env, generation: env.generation, overflow });
  return overflow;
}

function richOverflow(o: TextObject, env: FontEnv, probe: FitProbe): boolean | undefined {
  let m = probe.measurer;
  if (!m) {
    const ctx = probe.ctx ?? pageCtx();
    if (!ctx) return undefined;
    m = measurerFor(ctx);
  }
  return layoutRich(m, clampTextObject(o), env).overflow;
}

function legacyOverflow(o: TextObject, probe: FitProbe): boolean | undefined {
  const ctx = probe.ctx ?? pageCtx();
  if (!ctx) return undefined;
  const style = clampStyle(o.style);
  const box = clampBox(o.box);
  const l = layoutText(ctx, o.text, style, box, 1);
  const innerH = Math.max(1, box.h - 2 * style.padding);
  return l.lines.length * l.lineHeightPx > innerH + SLACK;
}

/** The letters of one piece of a line: logical px, before the box is turned. */
type Letters = { x0: number; x1: number; top: number; bottom: number };

/** Capitals reach this far above the baseline; what hangs below it (g, a comma) is not looked at. */
const CAPS = 0.7;
/** Of the text size: side bearings and rounding, which may lie outside the slide without a letter being cut. */
const EDGE_SLACK = 0.08;
/** Of the text size: a space, to leave the ones at the end of a line out of its width. */
const SPACE = 0.25;

function lettersOf(o: TextObject, env: FontEnv, probe: FitProbe): Letters[] | undefined {
  const ctx = probe.ctx ?? pageCtx();
  const out: Letters[] = [];
  const add = (x0: number, x1: number, baseline: number, size: number) => {
    const slack = EDGE_SLACK * size;
    if (x1 - x0 > 2 * slack)
      out.push({
        x0: x0 + slack,
        x1: x1 - slack,
        top: baseline - CAPS * size + slack,
        bottom: baseline - slack,
      });
  };
  if (isRichText(o)) {
    const m = probe.measurer ?? (ctx ? measurerFor(ctx) : undefined);
    if (!m) return undefined;
    const c = clampTextObject(o);
    for (const line of layoutRich(m, c, env).lines)
      for (const s of line.segs) {
        const t = c.text.slice(s.start, s.end);
        if (!t.trim()) continue;
        const spaces = (t.length - t.trimEnd().length) * SPACE * s.sizePx;
        const rtl = s.level % 2 === 1;
        add(s.x + (rtl ? spaces : 0), s.x + s.w - (rtl ? 0 : spaces), line.baseline + s.shift, s.sizePx);
      }
    return out;
  }
  if (!ctx) return undefined;
  const l = layoutText(ctx, o.text, clampStyle(o.style), clampBox(o.box), 1);
  const down = baselineOffset(l, 1);
  for (const line of l.lines)
    if (line.text.trim()) add(line.x, line.x + line.width, line.y + down, l.fontSize);
  return out;
}

const offMemo = new WeakMap<TextObject, { env: FontEnv; generation: number; off: boolean }>();

/**
 * Whether the slide's edge cuts the text of `o`: part of it is on the slide and part is not, whatever its box (an
 * imported line that does not wrap grows out of its box, and out of the slide). Text wholly beside the slide was put
 * there on purpose; text cut at its box, bent text (WordArt) and unseen text are not looked at.
 */
export function textRunsOffSlide(o: TextObject, probe: FitProbe = {}): boolean {
  if (!o.text.trim() || o.opacity === 0 || o.warp || textOverflowOf(o.style) === 'clip') return false;
  const env = probe.env ?? currentFontEnv();
  const shared = !probe.measurer && !probe.ctx;
  if (shared) {
    const hit = offMemo.get(o);
    if (hit && hit.env === env && hit.generation === env.generation) return hit.off;
  }
  const letters = lettersOf(o, env, probe);
  if (!letters) return false;
  const turn = ((o.box.rotation ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const cx = o.box.x + o.box.w / 2;
  const cy = o.box.y + o.box.h / 2;
  let seen = false;
  let cut = false;
  for (const r of letters) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const x of [r.x0, r.x1])
      for (const y of [r.top, r.bottom]) {
        xs.push(cx + (x - cx) * cos - (y - cy) * sin);
        ys.push(cy + (x - cx) * sin + (y - cy) * cos);
      }
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    if (right > 0 && left < LOGICAL_WIDTH && bottom > 0 && top < LOGICAL_HEIGHT) seen = true;
    if (left < 0 || right > LOGICAL_WIDTH || top < 0 || bottom > LOGICAL_HEIGHT) cut = true;
  }
  const off = seen && cut;
  if (shared) offMemo.set(o, { env, generation: env.generation, off });
  return off;
}

/** Whether the slide's edge cuts any of its text (`textRunsOffSlide`). */
export function slideTextRunsOff(objects: readonly SlideObject[], probe?: FitProbe): boolean {
  return objects.some((o) => o.type === 'text' && textRunsOffSlide(o, probe));
}

/** The text objects of `objects` whose text does not fit their box, in order; not those set to clip it. */
export function overflowingText(objects: readonly SlideObject[], probe?: FitProbe): TextObject[] {
  const out: TextObject[] = [];
  for (const o of objects)
    if (o.type === 'text' && textOverflowOf(o.style) !== 'clip' && textOverflows(o, probe)) out.push(o);
  return out;
}

/**
 * The Object panel's note for a text box whose text does not fit (design/27 §11 item 4), or undefined
 * when it fits or the box is set to clip. A shrink-to-fit box that still overflows has shrunk as far as the
 * engine shrinks, but an unedited imported box drawn at the size PowerPoint stored (`heldAtStoredFit`) was not
 * shrunk by ordo: with `REFIT_HELD_ON` the note offers 'Re-fit text' for it (`canRefit`). A marked box the engine
 * fitted again (its face a stand-in while `FIT_HOLD_SUBSTITUTES_ON` is off) has the shrunk box's note. Lines that do
 * not wrap (an imported scrolling line) may need the third way out: shrinking goes by height only.
 */
export function fitMessage(o: TextObject, probe?: FitProbe, refitHeld = REFIT_HELD_ON): string | undefined {
  const choice = textOverflowOf(o.style);
  if (choice === 'clip' || !textOverflows(o, probe)) return undefined;
  if (refitHeld && heldAtStoredFit(o.style, probe?.env ?? currentFontEnv()))
    return 'Text does not fit at the size PowerPoint stored: Re-fit text, enlarge the box or shorten the text.';
  const wrap = o.style.wrap === false ? ', turn on Wrap lines' : '';
  return choice === 'shrink'
    ? `Text does not fit, even shrunk: enlarge the box${wrap} or shorten the text.`
    : `Text does not fit: set ${TEXT_OVERFLOW_LABEL} to ${textOverflowLabel('shrink')}${wrap} or enlarge the box.`;
}
