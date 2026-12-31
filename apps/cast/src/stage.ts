import type { Transition } from '@ordo/domain';
import { type BuildAt, drawParts, FxPainter, fxCode, PS_SIZE, partsMoving } from '@ordo/renderer';
import { CAST_PLAIN_MS } from '@ordo/protocol/cast.ts';
import { type Budget, bytesOf, type Hold, type Share } from './budget.ts';
import { FULL, letGo, type Made, plain } from './draw.ts';

/** While something moves the screen is this large, which a Chromecast keeps up with (design/46 §5). */
const MOVING = { w: 1280, h: 720 } as const;

type Ctx = CanvasRenderingContext2D;

/** How one slide gives way to the next on the TV (design/46 §6). */
export function moveFor(was: Made | undefined, now: Made): { ms: number; code: number } {
  const t: Transition = now.shot.move;
  // Nothing was up, or it is the same slide: a step of it, or a change made to it.
  if (!was || (was.shot.slide === now.shot.slide && !!was.shot.bare === !!now.shot.bare))
    return { ms: 0, code: 0 };
  if (t.kind === 'cut' || !(t.ms > 0)) return { ms: 0, code: 0 };
  // Even a short fade stutters beside a video.
  if (was.shot.clip?.box || now.shot.clip?.box) return { ms: 0, code: 0 };
  if (plain(was.shot) || plain(now.shot)) return { ms: Math.min(CAST_PLAIN_MS, t.ms), code: 0 };
  return { ms: t.ms, code: fxCode(t) };
}

/** One of the two canvases, below the video and above it: a picture, or one giving way to another. */
class Plane {
  readonly ctx: Ctx;
  private canvas: HTMLCanvasElement;
  private share: Share;
  private budget: Budget;
  private hold?: Hold;
  private from?: { canvas: HTMLCanvasElement; hold: Hold };
  private clear: boolean;

  /** `clear`: it lies over something, so it has no ground of its own. */
  constructor(canvas: HTMLCanvasElement, share: Share, budget: Budget, clear: boolean) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: clear })!;
    this.share = share;
    this.budget = budget;
    this.clear = clear;
  }

  get w(): number {
    return this.canvas.width;
  }
  get h(): number {
    return this.canvas.height;
  }

  /** Empty after this. No canvas at all where there is nothing to show. */
  size(to: { w: number; h: number } | undefined): void {
    this.hold?.close();
    this.hold = to && this.budget.ask(this.share, bytesOf(to.w, to.h));
    const { w, h } = this.hold ? to! : { w: 0, h: 0 };
    this.canvas.width = w;
    this.canvas.height = h;
  }

  /** Puts a copy of what it shows aside, to go from. False: there is nothing, or no room. */
  aside(share: Share): boolean {
    this.drop();
    if (!this.w) return false;
    const hold = this.budget.ask(share, bytesOf(MOVING.w, MOVING.h));
    if (!hold) return false;
    const canvas = document.createElement('canvas');
    canvas.width = MOVING.w;
    canvas.height = MOVING.h;
    canvas.getContext('2d')!.drawImage(this.canvas, 0, 0, MOVING.w, MOVING.h);
    this.from = { canvas, hold };
    return true;
  }

  drop(): void {
    if (!this.from) return;
    this.from.canvas.width = this.from.canvas.height = 0;
    this.from.hold.close();
    this.from = undefined;
  }

  /** `p` of the way from what was put aside to what `draw` draws; 1: only that. */
  fade(p: number, draw: (c: Ctx) => void): void {
    const { ctx, from, w, h } = this;
    if (!w) return;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    if (from && p < 1) {
      ctx.globalAlpha = this.clear ? 1 - p : 1;
      ctx.drawImage(from.canvas, 0, 0, w, h);
      // On nothing the two have to add up to one; on the old slide the new one only has to cover it.
      if (this.clear) ctx.globalCompositeOperation = 'lighter';
    }
    ctx.globalAlpha = p;
    draw(ctx);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  old(ctx: Ctx, w: number, h: number): void {
    if (this.from) ctx.drawImage(this.from.canvas, 0, 0, w, h);
  }
}

type Move = { from: number; ms: number; code: number; scratch?: { ctx: Ctx; hold: Hold }; done: () => void };

/**
 * The TV's screen (design/46 §5, §6): a canvas with the slide, and over a video a second one with what lies on it. Drawn
 * once and left alone while nothing moves; while something does, smaller and with every picture the TV shows.
 */
export class Stage {
  private under: Plane;
  private over: Plane;
  private budget: Budget;
  private painter = new FxPainter();
  private state = new Float64Array(PS_SIZE);
  private up?: Made;
  private at: BuildAt = { n: 0, at: 0 };
  private move?: Move;
  private frame = 0;
  /** The lower canvas has what it needs from the slide before (`Made.ground`), and is not touched. */
  private kept = false;
  private idle: (() => void)[] = [];

  constructor(under: HTMLCanvasElement, over: HTMLCanvasElement, budget: Budget) {
    this.budget = budget;
    this.under = new Plane(under, 'slides', budget, false);
    this.over = new Plane(over, 'pieces', budget, true);
  }

  get shown(): Made | undefined {
    return this.up;
  }
  get moving(): boolean {
    return !!this.move || this.building(performance.now());
  }
  /** When nothing moves any more. */
  still(): Promise<void> {
    return this.moving ? new Promise((r) => this.idle.push(r)) : Promise.resolve();
  }

  private building(now: number): boolean {
    return !!this.up && partsMoving(this.up.parts.list, this.at, now);
  }

  /** The slide is at this step of its build since `at`, by this page's clock. */
  step(n: number, at: number): void {
    if (!this.up || this.at.n === n) return;
    this.at = { n, at };
    this.go();
  }

  /**
   * Puts `made` up in place of what is there. `begins`: when the step it is at began; by itself: once the slide has come
   * in. Resolves when the slide has. `unseen`: something covers the screen, so nothing moves.
   */
  async put(made: Made, n: number, begins: number | undefined, unseen = false): Promise<void> {
    this.finish();
    const was = this.up;
    const { ms, code } = unseen ? { ms: 0, code: 0 } : moveFor(was, made);
    const now = performance.now();
    const same = was?.shot.slide === made.shot.slide && this.at.n === n;
    this.at = same ? this.at : { n, at: begins ?? now + ms };
    this.kept = made.ground !== undefined && was?.ground === made.ground && this.under.w === FULL.w;
    made.keep();
    this.up = made;
    if (!ms) {
      was?.close();
      this.rest();
      this.go();
      return;
    }
    const inDepth = code > 0 || made.parts.list.length > 0;
    // The old slide is what the screen shows, so its pictures go before there is anything new.
    if (!this.kept) this.under.aside('work');
    this.over.aside('pieces');
    was?.close();
    if (!this.kept) this.under.size(MOVING);
    this.over.size(this.over.w || made.over ? MOVING : undefined);
    let scratch: Move['scratch'];
    const hold = inDepth ? this.budget.ask('work', bytesOf(MOVING.w, MOVING.h)) : undefined;
    if (hold) {
      const c = document.createElement('canvas');
      c.width = MOVING.w;
      c.height = MOVING.h;
      scratch = { ctx: c.getContext('2d')!, hold };
    }
    await new Promise<void>((done) => {
      // The clock starts with the first frame: what it took to get here is no part of the movement.
      this.move = { from: Number.NaN, ms, code, ...(scratch ? { scratch } : {}), done };
      this.draw(now);
      this.go();
    });
  }

  /** The end of a movement, now. */
  private finish(): void {
    const m = this.move;
    if (!m) return;
    this.move = undefined;
    this.under.drop();
    this.over.drop();
    if (m.scratch) {
      m.scratch.ctx.canvas.width = m.scratch.ctx.canvas.height = 0;
      m.scratch.hold.close();
    }
    m.done();
  }

  private go(): void {
    if (this.frame) return;
    const tick = () => {
      this.frame = 0;
      const now = performance.now();
      const m = this.move;
      if (m && now - m.from >= m.ms) this.finish();
      if (this.move || this.building(now)) {
        if (!this.kept && this.under.w !== MOVING.w) this.under.size(MOVING);
        this.draw(now);
        this.frame = requestAnimationFrame(tick);
        return;
      }
      this.rest();
      for (const f of this.idle.splice(0)) f();
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** At its full size, as it stays; what is not needed again is let go of. */
  private rest(): void {
    const up = this.up;
    // Its picture is on the screen already.
    if (!up?.under) return;
    if (!this.kept) this.full(this.under, (c) => this.slide(c, performance.now(), 1));
    const { over } = up;
    if (over) this.full(this.over, (c) => c.drawImage(over.bitmap, 0, 0, this.over.w, this.over.h));
    else this.over.size(undefined);
    if (up.parts.list.length) return;
    letGo(up.under);
    letGo(up.over);
    up.under = up.over = undefined;
  }

  private full(plane: Plane, draw: (c: Ctx) => void): void {
    plane.size(FULL);
    if (!plane.w) plane.size(MOVING);
    plane.fade(1, draw);
  }

  private draw(now: number): void {
    const m = this.move;
    const { w, h } = this.under;
    if (!m) {
      this.under.fade(1, (c) => this.slide(c, now, 1));
      return;
    }
    if (Number.isNaN(m.from)) {
      m.from = now;
      // By itself a build begins once the slide is there.
      if (this.at.at > now) this.at = { n: this.at.n, at: now + m.ms };
    }
    const p = Math.min(1, Math.max(0, (now - m.from) / m.ms));
    if (m.code && m.scratch) {
      const c = this.under.ctx;
      c.globalAlpha = 1;
      c.fillStyle = '#000';
      c.fillRect(0, 0, w, h);
      this.painter.draw(c, m.scratch.ctx, m.code, p, w, h, true, true, (ctx, isNew, alpha) => {
        ctx.globalAlpha = alpha;
        if (isNew) this.slide(ctx, now, alpha);
        else this.under.old(ctx, w, h);
        ctx.globalAlpha = 1;
      });
      return;
    }
    if (!this.kept)
      this.under.fade(p, (c) => {
        const s = m.scratch?.ctx;
        if (!s) return this.slide(c, now, p);
        // The pieces lie on the slide: they fade as one picture with it.
        s.clearRect(0, 0, w, h);
        this.slide(s, now, 1);
        c.drawImage(s.canvas, 0, 0);
      });
    const over = this.up?.over;
    this.over.fade(p, (c) => {
      if (over) c.drawImage(over.bitmap, 0, 0, this.over.w, this.over.h);
    });
  }

  /** The slide that is up with its pieces where they are at `now`. */
  private slide(c: Ctx, now: number, alpha: number): void {
    const up = this.up;
    if (!up?.under) return;
    const { width: w, height: h } = c.canvas;
    c.globalAlpha = alpha;
    c.drawImage(up.under.bitmap, 0, 0, w, h);
    if (!up.parts.list.length) return;
    c.save();
    c.scale(w / FULL.w, h / FULL.h);
    drawParts(c, up.parts.list, this.at, now, FULL.w, FULL.h, this.state);
    c.restore();
  }
}
