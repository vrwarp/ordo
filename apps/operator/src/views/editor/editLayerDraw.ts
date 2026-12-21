/*
 * close-016 ed2-rebuild (`EDIT_LAYER_ON`): the edit layer without remounts. 0.16.0's first edit layer drew a burst's
 * objects, and every object above them, under other React layers; entering and leaving a burst re-parented those
 * nodes, which React does by unmounting and mounting them (a new Konva node and a new cache each: 40-107 ms at a
 * burst's start, 16-38 ms at its settle on a 40-object slide). Here the React tree does not change at all: every
 * object stays a child of the one objects layer, as with the switch off. Only the layer's drawing of its children is
 * cut while a burst is on, into four runs by child index:
 *
 *   [below: the backdrop and the objects under the burst] [the burst run] [above: the objects over it] [the handles]
 *
 * `below` and `above` are drawn once into two snapshot canvases of the layer canvas's size and pixel ratio (made while
 * idle, kept for the next burst); each frame of the burst the layer's scene (cleared by Konva as always) gets `below`
 * copied in, the burst run drawn live, `above` copied in, then the handles drawn live. The same children in the same
 * order: the same picture. The hit graph is drawn whole, as with the switch off (see `draw`). Leaving a burst is an
 * ordinary draw.
 *
 * Drawn as before (0.15.0): a node's own cache draw (`top`), a draw onto another canvas (an export), a Konva drag or
 * transform (`live` false: a dragged node is not redrawn from a snapshot), and no burst.
 */

import { HitCanvas, SceneCanvas } from 'konva/lib/Canvas';
import { Konva } from 'konva/lib/Global';

/** The part of a Konva canvas (SceneCanvas, HitCanvas) the split reads. */
export interface SplitCanvas {
  width: number;
  height: number;
  pixelRatio: number;
  /** The size in CSS px (Konva's; the bitmap is this times `pixelRatio`). */
  _logicalWidth?: number;
  _logicalHeight?: number;
  _canvas: { width: number; height: number };
}

type DrawMethod = 'drawScene' | 'drawHit';

/** Snapshot draws one burst may make (per method) before it is drawn as before (`SplitDraw.snapshot`). */
const MAX_SNAPSHOTS_PER_BURST = 3;

/** The part of a Konva Layer the split wraps. */
export interface SplitLayer {
  children: unknown[];
  getCanvas(): unknown;
  hitCanvas?: unknown;
  attrs: Record<string, unknown>;
  _drawChildren(method: DrawMethod, canvas: unknown, top?: unknown, ...rest: unknown[]): unknown;
}

export interface SplitDeps {
  /** A new canvas of `like`'s size and pixel ratio (`scene`: a Konva SceneCanvas, `hit`: a HitCanvas). */
  makeCanvas(kind: 'scene' | 'hit', like: SplitCanvas): SplitCanvas;
  /** Copy `snap` onto `target` 1:1 in device pixels (no transform, opacity 1, source-over). */
  blit(target: SplitCanvas, snap: SplitCanvas): void;
  /** False while the split must not be used (a Konva drag or transform is on). */
  live(): boolean;
}

/** Where the children are cut: [0, lo) below, [lo, hi] the burst run, (hi, top] above, (top, end) the handles. */
export interface SplitRuns {
  lo: number;
  hi: number;
  top: number;
}

/** The cut of `children` around the burst nodes `edit`, the objects being `objects`; undefined: no burst node. */
export function splitRuns(
  children: readonly unknown[],
  edit: ReadonlySet<unknown>,
  objects: ReadonlySet<unknown>,
): SplitRuns | undefined {
  let lo = -1;
  let hi = -1;
  let top = -1;
  children.forEach((c, i) => {
    if (edit.has(c)) {
      if (lo < 0) lo = i;
      hi = i;
    }
    if (objects.has(c)) top = i;
  });
  if (lo < 0) return undefined;
  return { lo, hi, top: Math.max(top, hi) };
}

interface Snapshot {
  below: SplitCanvas;
  above: SplitCanvas;
  /** What they were drawn from: undefined until drawn (or invalidated). */
  from?: {
    gen: number;
    lo: number;
    hi: number;
    top: number;
    kids: unknown[];
    w: number;
    h: number;
    pr: number;
  };
}

export class SplitDraw {
  private readonly orig: SplitLayer['_drawChildren'];
  private burst: ReadonlySet<string> | undefined;
  private objects: ReadonlySet<string> = new Set();
  private nodeOf: (id: string) => unknown = () => undefined;
  private gen = 0;
  private readonly snaps: Partial<Record<DrawMethod, Snapshot>> = {};
  /** The burst's ids as a key, its snapshot draws per method, and whether it gave up splitting. */
  private burstKey = '';
  private rebuilds: Record<DrawMethod, number> = { drawScene: 0, drawHit: 0 };
  private gaveUp = false;

  private readonly layer: SplitLayer;
  private readonly deps: SplitDeps;

  constructor(layer: SplitLayer, deps: SplitDeps) {
    this.layer = layer;
    this.deps = deps;
    this.orig = layer._drawChildren;
    const self = this;
    layer._drawChildren = function (this: SplitLayer, method, canvas, top, ...rest) {
      return self.draw(this, method, canvas, top, rest);
    };
    layer.attrs.editSplit = false;
    layer.attrs.editSnapshots = 0;
  }

  /** The burst's object ids (undefined: no burst), every object id, and each id's node. */
  setBurst(
    burst: ReadonlySet<string> | undefined,
    objects: ReadonlySet<string>,
    nodeOf: (id: string) => unknown,
  ) {
    this.burst = burst?.size ? burst : undefined;
    const key = this.burst ? [...this.burst].sort().join('\u0001') : '';
    if (key !== this.burstKey || !this.burst) {
      this.burstKey = key;
      this.rebuilds = { drawScene: 0, drawHit: 0 };
      this.gaveUp = false;
    }
    this.objects = objects;
    this.nodeOf = nodeOf;
  }

  /** An object outside the burst run is drawn anew (its inputs or its cache changed): the snapshots are stale. */
  invalidate() {
    this.gen++;
  }

  dispose() {
    this.layer._drawChildren = this.orig;
    this.layer.attrs.editSplit = false;
    for (const k of Object.keys(this.snaps) as DrawMethod[]) delete this.snaps[k];
  }

  private nodes(ids: ReadonlySet<string>): Set<unknown> {
    const out = new Set<unknown>();
    for (const id of ids) {
      const n = this.nodeOf(id);
      if (n) out.add(n);
    }
    return out;
  }

  private draw(layer: SplitLayer, method: DrawMethod, canvas: unknown, top: unknown, rest: unknown[]) {
    // The hit graph is drawn whole, as with the switch off: a hit canvas is a CPU canvas whose drawing Chrome records
    // and rasterizes only when it is read (a pointer event), so a frame's hit draw costs only its recording; copying
    // a hit snapshot onto it rasterized the snapshot in the burst's frame instead (8-22 ms measured).
    if (method !== 'drawScene') return this.orig.call(layer, method, canvas, top, ...rest);
    const own = layer.getCanvas();
    const runs =
      this.burst && !this.gaveUp && top === undefined && canvas === own && this.deps.live()
        ? splitRuns(layer.children, this.nodes(this.burst), this.nodes(this.objects))
        : undefined;
    if (canvas === own && top === undefined) layer.attrs.editSplit = !!runs;
    if (!runs) return this.orig.call(layer, method, canvas, top, ...rest);
    const target = canvas as SplitCanvas;
    const all = layer.children;
    const { lo, hi, top: last } = runs;
    const snap = this.snapshot(layer, method, target, all, runs, rest);
    if (!snap) {
      // Stale again and again in one burst (an object outside it changing with it): drawn as before until it ends.
      if (method === 'drawScene') layer.attrs.editSplit = false;
      return this.orig.call(layer, method, canvas, top, ...rest);
    }
    try {
      this.deps.blit(target, snap.below);
      layer.children = all.slice(lo, hi + 1);
      this.orig.call(layer, method, canvas, undefined, ...rest);
      if (last > hi) this.deps.blit(target, snap.above);
      if (last + 1 < all.length) {
        layer.children = all.slice(last + 1);
        this.orig.call(layer, method, canvas, undefined, ...rest);
      }
    } finally {
      layer.children = all;
    }
    return undefined;
  }

  /** The snapshots for `method`, drawn again when what they show may have changed. */
  private snapshot(
    layer: SplitLayer,
    method: DrawMethod,
    target: SplitCanvas,
    all: unknown[],
    runs: SplitRuns,
    rest: unknown[],
  ): Snapshot | undefined {
    const s = this.canvases(method, target);
    const w = target._canvas.width;
    const h = target._canvas.height;
    const pr = target.pixelRatio;
    const f = s.from;
    const same =
      f &&
      f.gen === this.gen &&
      f.lo === runs.lo &&
      f.hi === runs.hi &&
      f.top === runs.top &&
      f.w === w &&
      f.h === h &&
      f.pr === pr &&
      f.kids.length === all.length &&
      f.kids.every((k, i) => k === all[i]);
    if (same) return s;
    if (this.rebuilds[method] >= MAX_SNAPSHOTS_PER_BURST) {
      this.gaveUp = true;
      return undefined;
    }
    this.rebuilds[method]++;
    layer.attrs.editSnapshots =
      ((layer.attrs.editSnapshots as number) ?? 0) + (method === 'drawScene' ? 1 : 0);
    try {
      this.clear(s.below);
      layer.children = all.slice(0, runs.lo);
      this.orig.call(layer, method, s.below, undefined, ...rest);
      this.clear(s.above);
      layer.children = all.slice(runs.hi + 1, runs.top + 1);
      if (layer.children.length) this.orig.call(layer, method, s.above, undefined, ...rest);
    } finally {
      layer.children = all;
    }
    s.from = { gen: this.gen, lo: runs.lo, hi: runs.hi, top: runs.top, kids: [...all], w, h, pr };
    return s;
  }

  /** The snapshot canvases for `method`, made (again) when there are none of `target`'s size and ratio. */
  private canvases(method: DrawMethod, target: SplitCanvas): Snapshot {
    const kind = method === 'drawScene' ? 'scene' : 'hit';
    let s = this.snaps[method];
    const c = target._canvas;
    if (
      !s ||
      s.below._canvas.width !== c.width ||
      s.below._canvas.height !== c.height ||
      s.below.pixelRatio !== target.pixelRatio
    ) {
      s = { below: this.deps.makeCanvas(kind, target), above: this.deps.makeCanvas(kind, target) };
      this.snaps[method] = s;
    }
    return s;
  }

  /**
   * Make the snapshot canvases before a burst needs them, and copy each (empty: no pixel changes) onto the layer
   * canvas once, so a burst's first frame does not pay for making them. Idempotent; a canvas of another size is made
   * again.
   */
  prepare() {
    const target = this.layer.getCanvas() as SplitCanvas | undefined;
    if (!target?._canvas?.width || !target._canvas.height) return;
    const had = this.snaps.drawScene;
    const s = this.canvases('drawScene', target);
    if (s === had) return;
    this.deps.blit(target, s.below);
    this.deps.blit(target, s.above);
  }

  private clear(c: SplitCanvas) {
    (c as unknown as { getContext?: () => { clear?: () => void } }).getContext?.()?.clear?.();
  }
}

/** The Konva side: snapshot canvases like the layer's, a 1:1 device-pixel copy, no split under a drag or transform. */
export function splitDeps(transformer: () => { isTransforming(): boolean } | null): SplitDeps {
  return {
    makeCanvas(kind, like) {
      const config = {
        width: like._logicalWidth ?? like.width / like.pixelRatio,
        height: like._logicalHeight ?? like.height / like.pixelRatio,
        pixelRatio: like.pixelRatio,
      };
      return (kind === 'scene' ? new SceneCanvas(config) : new HitCanvas(config)) as unknown as SplitCanvas;
    },
    blit(target, snap) {
      const t = target as unknown as { getContext(): { _context: CanvasRenderingContext2D } };
      const ctx = t.getContext()._context;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(snap._canvas as unknown as CanvasImageSource, 0, 0);
      ctx.restore();
    },
    live: () => !Konva.isDragging() && !transformer()?.isTransforming(),
  };
}
