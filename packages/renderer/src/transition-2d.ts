import {
  FX_BLACK,
  FX_COVER,
  FX_PUSH,
  FX_UNCOVER,
  fxDir,
  fxKind,
  fxProgress,
  isMask,
  maskPath,
  moveOffsets,
  turnPoint,
  turnSheet,
} from './transition-fx.ts';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Upright strips a turning slide is drawn in. */
const SHEET_STRIPS = 160;

/** Draws the old or the new slide over the whole frame at `alpha`; `moved`: the context is clipped or shifted. */
export type FxSide<C extends Ctx2D> = (ctx: C, isNew: boolean, alpha: number, moved: boolean) => void;

/** A transition style (transition-fx.ts) on a 2D canvas: the outputs' Canvas 2D compositor and the editor's preview. */
export class FxPainter {
  private readonly offsets = new Float64Array(4);
  private readonly sheet = new Float64Array(5);
  private readonly point = new Float64Array(4);

  /** `scratch`: a frame of its own the turning styles draw each slide on first. */
  draw<C extends Ctx2D>(
    ctx: C,
    scratch: C,
    code: number,
    linear: number,
    W: number,
    H: number,
    outOn: boolean,
    liveOn: boolean,
    side: FxSide<C>,
  ): void {
    /* @hot */
    const kind = fxKind(code);
    const dir = fxDir(code);
    const p = fxProgress(code, linear);
    if (kind === FX_BLACK) {
      if (p < 0.5 ? outOn : liveOn) side(ctx, p >= 0.5, Math.abs(1 - 2 * p), false);
      return;
    }
    if (isMask(kind)) {
      if (outOn) {
        ctx.save();
        ctx.beginPath();
        maskPath(ctx, kind, dir, p, 0, 0, W, H);
        // The rest of the frame: one more frame in an even-odd path turns it inside out.
        ctx.rect(0, 0, W, H);
        ctx.clip('evenodd');
        side(ctx, false, 1, true);
        ctx.restore();
      }
      if (liveOn && p > 0) {
        ctx.save();
        ctx.beginPath();
        const hole = maskPath(ctx, kind, dir, p, 0, 0, W, H);
        ctx.clip(hole ? 'evenodd' : 'nonzero');
        side(ctx, true, 1, true);
        ctx.restore();
      }
      return;
    }
    if (kind <= FX_UNCOVER) {
      const o = this.offsets;
      moveOffsets(kind, dir, p, o);
      const ax = Math.round(o[0]! * W);
      const ay = Math.round(o[1]! * H);
      const bx = Math.round(o[2]! * W);
      const by = Math.round(o[3]! * H);
      if (outOn) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        if (kind === FX_COVER) ctx.rect(bx, by, W, H);
        ctx.clip('evenodd');
        ctx.translate(ax, ay);
        side(ctx, false, 1, true);
        ctx.restore();
      }
      if (liveOn) {
        ctx.save();
        ctx.beginPath();
        if (kind === FX_PUSH || kind === FX_COVER) ctx.rect(bx, by, W, H);
        else {
          ctx.rect(0, 0, W, H);
          ctx.rect(ax, ay, W, H);
        }
        ctx.clip('evenodd');
        ctx.translate(bx, by);
        side(ctx, true, 1, true);
        ctx.restore();
      }
      return;
    }
    // Two sheets turning: the one further off first.
    if (outOn) this.turn(ctx, scratch, kind, dir, p, W, H, false, side);
    if (liveOn) this.turn(ctx, scratch, kind, dir, p, W, H, true, side);
  }

  /** A slide as a sheet in space, in upright strips of its own picture, each at its own place and height. */
  private turn<C extends Ctx2D>(
    ctx: C,
    s: C,
    kind: number,
    dir: number,
    p: number,
    W: number,
    H: number,
    isNew: boolean,
    side: FxSide<C>,
  ): void {
    /* @hot */
    const sheet = this.sheet;
    turnSheet(kind, dir, p, isNew, sheet);
    const shade = sheet[4]!;
    if (!(shade > 0)) return;
    s.globalCompositeOperation = 'source-over';
    s.globalAlpha = 1;
    s.clearRect(0, 0, W, H);
    side(s, isNew, 1, false);
    if (shade < 1) {
      s.globalCompositeOperation = 'source-atop';
      s.globalAlpha = 1 - shade;
      s.fillStyle = '#000';
      s.fillRect(0, 0, W, H);
      s.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
    const pt = this.point;
    turnPoint(sheet, 0, pt);
    let x0 = (pt[0]! + 0.5) * W;
    let n0 = pt[1]!;
    for (let i = 1; i <= SHEET_STRIPS; i++) {
      turnPoint(sheet, i / SHEET_STRIPS, pt);
      const x1 = (pt[0]! + 0.5) * W;
      const n1 = pt[1]!;
      if (x1 > x0 && x1 > 0 && x0 < W) {
        const h = ((n0 + n1) / 2) * H;
        // Half a pixel into the next strip, so no line shows between them.
        const lap = i < SHEET_STRIPS ? 0.5 : 0;
        ctx.drawImage(
          s.canvas,
          ((i - 1) * W) / SHEET_STRIPS,
          0,
          W / SHEET_STRIPS,
          H,
          x0,
          (H - h) / 2,
          x1 - x0 + lap,
          h,
        );
      }
      x0 = x1;
      n0 = n1;
    }
  }
}
