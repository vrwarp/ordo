import {
  type BuildEffect,
  type Slide,
  type SlideObject,
  type TextObject,
  buildTimeline,
  effectParas,
  withHiddenParas,
} from '@ordo/domain';
import {
  DIR_D,
  DIR_IN,
  DIR_L,
  DIR_OUT,
  DIR_R,
  DIR_U,
  FX_BLINDS,
  FX_CIRCLE,
  FX_DISSOLVE,
  FX_SPLIT,
  FX_WIPE,
  type FxDir,
  dirCode,
  maskPath,
} from './transition-fx.ts';

/**
 * A slide whose objects come, go and turn (design/36), drawn as pictures once: what never moves and lies below
 * everything that does is the BASE, the slide's ordinary bitmap; everything above is a list of PARTS, bottom first,
 * each a picture of one object, some lines of a text, or a run of still objects that lie above a moving one. A click
 * then changes only a number and a time (`BuildAt`): no drawing, no new content.
 */

/** Most parts of a slide; what is past them is drawn complete, below. */
export const PARTS_MAX = 120;
/** Pixels of all parts of a slide together (50 MB); past it they are drawn smaller. */
export const PARTS_PX_MAX = 12_500_000;

export const FX_APPEAR = 0;
export const FX_FADE = 1;
export const FX_MASK = 2;
export const FX_FLOAT = 3;
export const FX_FLY = 4;
export const FX_ZOOM = 5;
export const FX_PEEK = 6;
export const FX_SPIN = 7;

/** Numbers of one effect in `BuildPart.fx`. */
export const PART_FX = 9;
const F_STEP = 0;
const F_FROM = 1;
const F_MS = 2;
const F_KIND = 3;
const F_MASK = 4;
const F_DIR = 5;
const F_OUT = 6;
const F_TURN = 7;
const F_WHOLE = 8;

/** Where the slide is: `n` clicks made, the last (or, at 0, the slide's own start) at hub ms `at`. */
export type BuildAt = { n: number; at: number };

/** What the worker sends for one part: its picture, its place in the frame, and what happens to it. */
export type BuildPart<B = ImageBitmap> = {
  bitmap: B;
  /** In frame pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The whole object's place, which its own effects move and turn about: x, y, w, h; then that of the part's lines. */
  box: readonly number[];
  /** `PART_FX` numbers an effect, in playing order; none: always there. */
  fx: Float64Array;
};

/** A part before it is drawn: the slide that holds only it. */
export type PartPlan = {
  slide: Slide;
  box: number[] | null;
  fx: Float64Array;
  /** The lines of a text it is: the drawer adds their place (`lineRect`) to `box`. */
  lines?: { of: TextObject; from: number; to: number };
};

/** Every part of one content, as it arrived with its bitmap. */
export type PartSet = { readonly key: string; readonly parts: BuildPart<ImageBitmap>[] };

export type BuildPlan = { base: Slide; parts: PartPlan[] };

const KINDS: Record<BuildEffect['effect'], readonly [kind: number, mask: number, dir: number]> = {
  appear: [FX_APPEAR, 0, 0],
  fade: [FX_FADE, 0, 0],
  wipe: [FX_MASK, FX_WIPE, DIR_L],
  split: [FX_MASK, FX_SPLIT, DIR_OUT],
  circle: [FX_MASK, FX_CIRCLE, DIR_OUT],
  blinds: [FX_MASK, FX_BLINDS, DIR_U],
  dissolve: [FX_MASK, FX_DISSOLVE, 0],
  float: [FX_FLOAT, 0, DIR_D],
  fly: [FX_FLY, 0, DIR_D],
  zoom: [FX_ZOOM, 0, DIR_IN],
  peek: [FX_PEEK, 0, DIR_D],
  spin: [FX_SPIN, 0, 0],
};

type Fx = { row: number[]; paras: [number, number] | undefined };

/** Axis-aligned bounds of an object's box, turned as it is drawn; null when it has none. */
function boundsOf(o: SlideObject): [number, number, number, number] | null {
  const b = o.box as { x?: number; y?: number; w?: number; h?: number } | undefined;
  const { x, y, w, h } = b ?? {};
  if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const a = (((o as { rotation?: number }).rotation ?? 0) * Math.PI) / 180;
  if (!a || !Number.isFinite(a)) return [x!, y!, w!, h!];
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const bw = w! * c + h! * s;
  const bh = w! * s + h! * c;
  return [x! + (w! - bw) / 2, y! + (h! - bh) / 2, bw, bh];
}

/** A text's own surface left out: the lines alone. */
function linesOnly(o: TextObject): TextObject {
  if (!o.style?.fill) return o;
  const { fill: _f, ...style } = o.style;
  return { ...o, style };
}

/**
 * How a slide is taken apart; null when nothing on it moves. Boxes are in slide units (the drawer scales them). A
 * playing video is drawn by the compositor inside the base, so it and what it lies on stay there: effects on it are
 * not played, and what moves below it is drawn above it.
 */
export function planBuild(slide: Slide): BuildPlan | null {
  const { effects } = buildTimeline(slide);
  if (!effects.length) return null;
  const byId = new Map(slide.objects.map((o) => [o.id, o]));
  const fxOf = new Map<string, Fx[]>();
  for (const t of effects) {
    const target = t.e.target;
    const o = target && byId.get(target.objectId);
    if (!o || (o.type === 'image' && o.play)) continue;
    const paras = effectParas(t.e, o);
    if (target.paras && !paras) continue;
    const k = KINDS[t.e.effect] ?? KINDS.fade;
    const row = [
      t.step,
      t.from,
      t.e.effect === 'appear' ? 0 : t.ms,
      k[0],
      k[1],
      dirCode(t.e.dir as FxDir | undefined, k[2]),
      t.e.out ? 1 : 0,
      t.e.effect === 'spin' ? ((t.e.turnDeg ?? 360) * Math.PI) / 180 : 0,
      paras ? 0 : 1,
    ];
    const list = fxOf.get(o.id);
    if (list) list.push({ row, paras });
    else fxOf.set(o.id, [{ row, paras }]);
  }
  if (!fxOf.size) return null;

  const lastPlaying = slide.objects.findLastIndex((o) => o.type === 'image' && !!o.play);
  const base: SlideObject[] = [];
  const parts: PartPlan[] = [];
  let run: SlideObject[] = [];
  // A part is its objects alone: no page picture, no provenance.
  const only = (objects: SlideObject[]): Slide => ({
    id: slide.id,
    objects,
    ...(slide.lyricObjectId && objects.some((o) => o.id === slide.lyricObjectId)
      ? { lyricObjectId: slide.lyricObjectId }
      : {}),
  });
  const flush = (): void => {
    if (run.length) parts.push({ slide: only(run), box: null, fx: new Float64Array(0) });
    run = [];
  };
  const still = (o: SlideObject, i: number): void => {
    if (!parts.length || i <= lastPlaying) base.push(o);
    else run.push(o);
  };
  slide.objects.forEach((o, i) => {
    const list = fxOf.get(o.id);
    if (!list || parts.length + 1 >= PARTS_MAX) {
      still(o, i);
      return;
    }
    const box = boundsOf(o);
    const byLine = o.type === 'text' && list.some((f) => f.paras);
    if (!byLine) {
      flush();
      parts.push({ slide: only([o]), box, fx: Float64Array.from(list.flatMap((f) => f.row)) });
      return;
    }
    const text = o as TextObject;
    const count = text.text.split('\n').length;
    const named = (l: number): Fx[] => list.filter((f) => f.paras && l >= f.paras[0] && l <= f.paras[1]);
    const mine: Fx[][] = Array.from({ length: count }, (_, l) => named(l));
    const whole = list.filter((f) => !f.paras);
    // The box, and the lines no effect names.
    const rest = withHiddenParas(text, (l) => mine[l]!.length > 0);
    if (whole.length) {
      flush();
      parts.push({ slide: only([rest]), box, fx: Float64Array.from(whole.flatMap((f) => f.row)) });
    } else still(rest, i);
    flush();
    for (let from = 0; from < count; ) {
      let to = from;
      const same = (a: Fx[], b: Fx[]): boolean => a.length === b.length && a.every((f, k) => f === b[k]);
      while (to + 1 < count && same(mine[to + 1]!, mine[from]!)) to++;
      if (mine[from]!.length && parts.length < PARTS_MAX) {
        const [a, b] = [from, to];
        const lines = withHiddenParas(linesOnly(text), (l) => l < a || l > b);
        // In playing order, whichever of the two kinds they are.
        const fx = list.filter((f) => !f.paras || mine[a]!.includes(f)).flatMap((f) => f.row);
        parts.push({
          slide: only([lines]),
          box,
          fx: Float64Array.from(fx),
          lines: { of: text, from: a, to: b },
        });
      }
      from = to + 1;
    }
  });
  flush();
  const { build: _b, ...rest } = slide;
  return { base: { ...rest, objects: base }, parts };
}

/** A part at one moment, `partState`'s output. */
export const PS_ALPHA = 0;
export const PS_DX = 1;
export const PS_DY = 2;
export const PS_SCALE = 3;
export const PS_TURN = 4;
/** The point it grows and turns about, frame pixels. */
export const PS_PX = 5;
export const PS_PY = 6;
/** The mask over it: kind (0 none), direction, progress, and the box it covers. */
export const PS_MASK = 7;
export const PS_MDIR = 8;
export const PS_MP = 9;
export const PS_MX = 10;
export const PS_MY = 11;
export const PS_MW = 12;
export const PS_MH = 13;
export const PS_SIZE = 14;

const easeOut = (p: number): number => {
  /* @hot */
  const q = 1 - p;
  return 1 - q * q * q;
};

/**
 * Where a part is at `now`, into `o`: whether it still moves. A click made ends whatever the click before it had
 * running, as PowerPoint does. `W`, `H`: the frame.
 */
export function partState(
  part: Pick<BuildPart<unknown>, 'x' | 'y' | 'w' | 'h' | 'box' | 'fx'>,
  at: BuildAt,
  now: number,
  W: number,
  H: number,
  o: Float64Array,
): boolean {
  /* @hot */
  const fx = part.fx;
  o[PS_ALPHA] = 1;
  o[PS_DX] = 0;
  o[PS_DY] = 0;
  o[PS_SCALE] = 1;
  o[PS_TURN] = 0;
  o[PS_MASK] = 0;
  o[PS_PX] = part.x + part.w / 2;
  o[PS_PY] = part.y + part.h / 2;
  let moving = false;
  let decided = false;
  for (let i = 0; i < fx.length; i += PART_FX) {
    const kind = fx[i + F_KIND]!;
    const step = fx[i + F_STEP]!;
    const out = fx[i + F_OUT] === 1;
    const from = at.at + fx[i + F_FROM]!;
    const started = step < at.n || (step === at.n && now >= from);
    if (kind !== FX_SPIN && !decided) {
      // Before its first effect: what comes in is not there yet.
      decided = true;
      o[PS_ALPHA] = out ? 1 : 0;
    }
    if (!started) {
      if (step === at.n) moving = true;
      continue;
    }
    const ms = fx[i + F_MS]!;
    const p = step < at.n || ms <= 0 ? 1 : Math.min(1, (now - from) / ms);
    if (p < 1) moving = true;
    const whole = fx[i + F_WHOLE] === 1;
    const b = !whole && part.box.length > 4 ? 4 : 0;
    const bx = part.box[b]!;
    const by = part.box[b + 1]!;
    const bw = part.box[b + 2]!;
    const bh = part.box[b + 3]!;
    if (kind === FX_SPIN) {
      const e = p * p * (3 - 2 * p);
      o[PS_TURN] = o[PS_TURN]! + fx[i + F_TURN]! * (p >= 1 ? 1 : e);
      o[PS_PX] = bx + bw / 2;
      o[PS_PY] = by + bh / 2;
      continue;
    }
    // One coming or going at a time: the last one started has it.
    o[PS_DX] = 0;
    o[PS_DY] = 0;
    o[PS_SCALE] = 1;
    o[PS_MASK] = 0;
    if (p >= 1) {
      o[PS_ALPHA] = out ? 0 : 1;
      continue;
    }
    o[PS_ALPHA] = 1;
    const dir = fx[i + F_DIR]!;
    // How much of it is there, 0 to 1, quick to arrive and slow to leave.
    const there = out ? 1 - p : p;
    const e = out ? 1 - p * p * p : easeOut(p);
    const sx = dir === DIR_L ? -1 : dir === DIR_R ? 1 : 0;
    const sy = dir === DIR_U ? -1 : dir === DIR_D ? 1 : 0;
    if (kind === FX_FADE) o[PS_ALPHA] = there;
    else if (kind === FX_FLOAT) {
      o[PS_ALPHA] = there;
      o[PS_DX] = sx * (1 - e) * W * 0.08;
      o[PS_DY] = sy * (1 - e) * H * 0.1;
    } else if (kind === FX_FLY) {
      o[PS_DX] = (1 - e) * (sx < 0 ? -(bx + bw) : sx > 0 ? W - bx : 0);
      o[PS_DY] = (1 - e) * (sy < 0 ? -(by + bh) : sy > 0 ? H - by : 0);
    } else if (kind === FX_ZOOM) {
      o[PS_ALPHA] = Math.min(1, there * 2);
      o[PS_SCALE] = dir === DIR_OUT ? 1 + (1 - e) * 1.5 : e;
      o[PS_PX] = bx + bw / 2;
      o[PS_PY] = by + bh / 2;
    } else if (kind === FX_PEEK || kind === FX_MASK) {
      if (kind === FX_PEEK) {
        o[PS_DX] = sx * (1 - e) * bw;
        o[PS_DY] = sy * (1 - e) * bh;
        o[PS_MASK] = -1;
      } else {
        o[PS_MASK] = fx[i + F_MASK]!;
        o[PS_MDIR] = dir;
        o[PS_MP] = there;
      }
      // Room past the box: glyphs and shadows reach a little out of it.
      const g = b === 4 ? H * 0.004 : H * 0.015;
      o[PS_MX] = bx - g;
      o[PS_MY] = by - g;
      o[PS_MW] = bw + 2 * g;
      o[PS_MH] = bh + 2 * g;
    }
  }
  return moving;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Draw a part as `partState` left it. */
export function drawPart(ctx: Ctx2D, part: BuildPart<CanvasImageSource>, s: Float64Array): void {
  /* @hot */
  const alpha = s[PS_ALPHA]!;
  if (!(alpha > 0) || !(s[PS_SCALE]! > 0.001)) return;
  ctx.save();
  if (s[PS_MASK] !== 0) {
    ctx.beginPath();
    let hole = false;
    const x = s[PS_MX]!;
    const y = s[PS_MY]!;
    const w = s[PS_MW]!;
    const h = s[PS_MH]!;
    if (s[PS_MASK] === -1) ctx.rect(x, y, w, h);
    else hole = maskPath(ctx, s[PS_MASK]!, s[PS_MDIR]!, s[PS_MP]!, x, y, w, h);
    ctx.clip(hole ? 'evenodd' : 'nonzero');
  }
  ctx.globalAlpha *= alpha;
  if (s[PS_TURN] !== 0 || s[PS_SCALE] !== 1) {
    ctx.translate(s[PS_PX]! + s[PS_DX]!, s[PS_PY]! + s[PS_DY]!);
    if (s[PS_TURN] !== 0) ctx.rotate(s[PS_TURN]!);
    ctx.scale(s[PS_SCALE]!, s[PS_SCALE]!);
    ctx.drawImage(part.bitmap, part.x - s[PS_PX]!, part.y - s[PS_PY]!, part.w, part.h);
  } else ctx.drawImage(part.bitmap, part.x + s[PS_DX]!, part.y + s[PS_DY]!, part.w, part.h);
  ctx.restore();
}

/** Draw every part at `now`; whether any still moves. `scratch`: `PS_SIZE` numbers. */
export function drawParts(
  ctx: Ctx2D,
  parts: readonly BuildPart<CanvasImageSource>[],
  at: BuildAt,
  now: number,
  W: number,
  H: number,
  scratch: Float64Array,
): boolean {
  /* @hot */
  let moving = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (partState(p, at, now, W, H, scratch)) moving = true;
    drawPart(ctx, p, scratch);
  }
  return moving;
}

/** Whether anything moves at `now`, without drawing. */
export function partsMoving(parts: readonly BuildPart<unknown>[], at: BuildAt, now: number): boolean {
  /* @hot */
  for (let i = 0; i < parts.length; i++) {
    const fx = parts[i]!.fx;
    for (let k = 0; k < fx.length; k += PART_FX)
      if (fx[k + F_STEP] === at.n && now < at.at + fx[k + F_FROM]! + fx[k + F_MS]!) return true;
  }
  return false;
}

const NOTHING_YET: BuildAt = { n: 0, at: Number.POSITIVE_INFINITY };
/** Cues whose clicks are remembered: the live one and what is still fading, with room. */
const STEPS_KEPT = 32;

/**
 * The parts the render thread holds, by content key, and where each cue is among its clicks. The engine owns it; a
 * compositor reads it for every stack it draws.
 */
export class MovingParts {
  private readonly sets = new Map<string, PartSet>();
  private readonly steps = new Map<number, BuildAt>();
  /** Bumped by every change that must be drawn. */
  version = 0;
  private readonly close: (s: PartSet) => void;

  constructor(close: (s: PartSet) => void) {
    this.close = close;
  }

  get size(): number {
    return this.sets.size;
  }

  put(key: string, parts: BuildPart<ImageBitmap>[]): void {
    const old = this.sets.get(key);
    if (old) this.close(old);
    this.sets.set(key, { key, parts });
    this.version++;
  }

  /** The parts of the content with this key; null when nothing on it moves. */
  get(key: string): PartSet | null {
    /* @hot */
    return this.sets.size === 0 ? null : (this.sets.get(key) ?? null);
  }

  /** Until a cue is told where it is, nothing on it has started. */
  at(cue: number): BuildAt {
    /* @hot */
    return this.steps.get(cue) ?? NOTHING_YET;
  }

  step(cue: number, n: number, at: number): void {
    const old = this.steps.get(cue);
    if (old && old.n === n && old.at === at) return;
    this.steps.delete(cue);
    this.steps.set(cue, { n, at });
    if (this.steps.size > STEPS_KEPT) this.steps.delete(this.steps.keys().next().value!);
    this.version++;
  }

  /** Drop the parts of contents the slide layer no longer holds. */
  sweep(layer: { holdsKey(key: string): boolean }): void {
    for (const [k, s] of this.sets)
      if (!layer.holdsKey(k)) {
        this.sets.delete(k);
        this.close(s);
      }
  }

  bitmaps(into: Set<ImageBitmap>): void {
    for (const s of this.sets.values()) for (const p of s.parts) into.add(p.bitmap);
  }
}
