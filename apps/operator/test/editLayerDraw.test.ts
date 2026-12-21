/**
 * close-016 ed2-rebuild (`EDIT_LAYER_ON`): the edit layer without remounts. The objects stay children of the one
 * objects layer (the React tree is the same as with the switch off); while a burst is on, the layer's drawing of its
 * children is cut into runs: the children below the burst and the objects above it are drawn once into snapshots
 * (scene and hit), and each frame copies them around the burst's children, which are drawn live with the handles.
 * A fake Konva layer: children record their draws in order. Red first (no editLayerDraw.ts before).
 */
import { describe, expect, it } from 'vitest';
import { type SplitCanvas, SplitDraw, splitRuns } from '../src/views/editor/editLayerDraw.ts';

interface FakeCanvas extends SplitCanvas {
  name: string;
}
const canvas = (name: string, w = 100, h = 50, pr = 2): FakeCanvas => ({
  name,
  width: w,
  height: h,
  pixelRatio: pr,
  _canvas: { width: w * pr, height: h * pr },
});

function setup(childNames: string[]) {
  const log: string[] = [];
  const scene = canvas('scene');
  const hit = canvas('hit', 100, 50, 1);
  const child = (name: string) => ({ name });
  const children = childNames.map(child);
  const byName = new Map(children.map((c) => [c.name, c]));
  const layer = {
    children: children as unknown[],
    getCanvas: () => scene,
    hitCanvas: hit as FakeCanvas | undefined,
    attrs: {} as Record<string, unknown>,
    _drawChildren(method: string, c: FakeCanvas, top?: unknown) {
      for (const ch of this.children as { name: string }[])
        log.push(`${method === 'drawScene' ? 's' : 'h'}:${ch.name}@${c.name}${top ? '+top' : ''}`);
    },
  };
  const orig = layer._drawChildren;
  let made = 0;
  let live = true;
  const split = new SplitDraw(layer, {
    makeCanvas: (kind, like) => canvas(`${kind}${made++}`, like.width, like.height, like.pixelRatio),
    blit: (target, snap) => log.push(`blit:${(snap as FakeCanvas).name}@${(target as FakeCanvas).name}`),
    touch: (snap) => log.push(`touch:${(snap as FakeCanvas).name}`),
    live: () => live,
  });
  const nodeOf = (id: string) => byName.get(id);
  const prebuildLog = (ids: ReadonlySet<string>) => {
    log.length = 0;
    split.prebuild(ids, OBJ_IDS, nodeOf);
    return [...log];
  };
  const draw = (method: 'drawScene' | 'drawHit' = 'drawScene', c?: FakeCanvas, top?: unknown) => {
    log.length = 0;
    layer._drawChildren(method, c ?? (method === 'drawScene' ? scene : hit), top);
    return [...log];
  };
  return {
    layer,
    orig,
    split,
    nodeOf,
    prebuildLog,
    draw,
    setLive: (v: boolean) => {
      live = v;
    },
    made: () => made,
  };
}

const OBJ_IDS = new Set(['a', 'b', 'c', 'd', 'e']);
// bg (the backdrop Rect), objects a..e, then the handles (tr, guide).
const KIDS = ['bg', 'a', 'b', 'c', 'd', 'e', 'tr', 'guide'];
const OBJ = new Set(['a', 'b', 'c', 'd', 'e']);

describe('splitRuns: the layer children cut around a burst', () => {
  const kids = KIDS.map((name) => ({ name }));
  const set = (...n: string[]) => new Set(kids.filter((k) => n.includes(k.name)));
  it('below (with the backdrop), the burst run, the objects above, then the handles', () => {
    expect(splitRuns(kids, set('c'), set(...OBJ))).toEqual({ lo: 3, hi: 3, top: 5 });
    // A selection a..c: everything between is in the run (z order kept).
    expect(splitRuns(kids, set('a', 'c'), set(...OBJ))).toEqual({ lo: 1, hi: 3, top: 5 });
    // The top object: nothing above.
    expect(splitRuns(kids, set('e'), set(...OBJ))).toEqual({ lo: 5, hi: 5, top: 5 });
  });
  it('no burst node among the children: no split', () => {
    expect(splitRuns(kids, new Set(), set(...OBJ))).toBeUndefined();
    expect(splitRuns(kids, new Set([{ name: 'gone' }]), set(...OBJ))).toBeUndefined();
  });
});

describe('SplitDraw: the objects layer drawn in runs while a burst is on', () => {
  it('no burst: the layer draws its children as before (the off path, 0.15.0)', () => {
    const t = setup(KIDS);
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
    expect(t.draw('drawHit')).toEqual(KIDS.map((k) => `h:${k}@hit`));
  });
  it('a burst on c: below and above drawn once into snapshots; each frame blits them around c and the handles', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.draw()).toEqual([
      's:bg@scene0',
      's:a@scene0',
      's:b@scene0',
      's:d@scene1',
      's:e@scene1',
      'blit:scene0@scene',
      's:c@scene',
      'blit:scene1@scene',
      's:tr@scene',
      's:guide@scene',
    ]);
    // The next frame: no snapshot drawn again, no canvas made.
    const made = t.made();
    expect(t.draw()).toEqual([
      'blit:scene0@scene',
      's:c@scene',
      'blit:scene1@scene',
      's:tr@scene',
      's:guide@scene',
    ]);
    expect(t.made()).toBe(made);
    // The children are the layer's again after each draw.
    expect((t.layer.children as { name: string }[]).map((c) => c.name)).toEqual(KIDS);
    expect(t.layer.attrs.editSplit).toBe(true);
  });
  it('the hit graph is drawn whole during a burst, as with the switch off: no hit snapshot', () => {
    // A hit canvas is a CPU canvas whose drawing Chrome records and rasterizes only when it is read (a pointer event);
    // copying a hit snapshot onto it rasterized the snapshot's drawing in the burst's frame (8-22 ms measured).
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.draw();
    const made = t.made();
    expect(t.draw('drawHit')).toEqual(KIDS.map((k) => `h:${k}@hit`));
    expect(t.made()).toBe(made);
  });
  it('the burst ends: drawn as before again; the snapshot canvases are kept for the next burst', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.draw();
    t.split.setBurst(undefined, OBJ, t.nodeOf);
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
    expect(t.layer.attrs.editSplit).toBe(false);
    const made = t.made();
    t.split.setBurst(new Set(['b']), OBJ, t.nodeOf);
    expect(t.draw()[0]).toBe('s:bg@scene0');
    expect(t.made()).toBe(made);
  });
  it('a non-edit object drawn anew (invalidate), another burst run or a resized canvas: the snapshots again', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.draw();
    t.split.invalidate();
    expect(t.draw()).toContain('s:d@scene1');
    t.split.setBurst(new Set(['b']), OBJ, t.nodeOf);
    expect(t.draw()).toContain('s:c@scene1');
    const sc = t.layer.getCanvas();
    sc.width = 200;
    sc._canvas.width = 400;
    const resized = t.draw();
    // New snapshot canvases of the new size (scene2 below, scene3 above), c above b's run.
    expect(resized).toContain('s:a@scene2');
    expect(resized).toContain('s:c@scene3');
    expect(resized).toContain('blit:scene2@scene');
  });
  it('a child added or removed (a mount among the objects): the snapshots again', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.draw();
    const kids = t.layer.children as { name: string }[];
    t.layer.children = [...kids.slice(0, 5), { name: 'x' }, ...kids.slice(5)];
    expect(t.draw()).toContain('s:x@scene1');
  });
  it('a node cache, an export to another canvas or a Konva drag/transform: drawn as before', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.draw('drawScene', undefined, {})).toEqual(KIDS.map((k) => `s:${k}@scene+top`));
    t.draw();
    expect(t.layer.attrs.editSplit).toBe(true);
    expect(t.draw('drawScene', canvas('export'))).toEqual(KIDS.map((k) => `s:${k}@export`));
    // An export says nothing about the layer's own canvas.
    expect(t.layer.attrs.editSplit).toBe(true);
    t.setLive(false);
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
  });
  it('dispose: the layer draws as before and its method is its own again', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.split.dispose();
    expect(t.layer._drawChildren).toBe(t.orig);
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
  });
});

describe('SplitDraw: a burst whose snapshots keep going stale', () => {
  it('after 3 snapshot draws in one burst it draws as before until the burst ends (never much over the off path)', () => {
    const t = setup(KIDS);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    for (let i = 0; i < 3; i++) {
      t.split.invalidate();
      expect(t.draw()).toContain('blit:scene0@scene');
    }
    t.split.invalidate();
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
    expect(t.layer.attrs.editSnapshots).toBe(3);
    // The same burst again (a new frame): still as before; a new burst splits again.
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.draw()).toEqual(KIDS.map((k) => `s:${k}@scene`));
    t.split.setBurst(undefined, OBJ, t.nodeOf);
    t.draw();
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.draw()).toContain('blit:scene0@scene');
  });
});

describe('SplitDraw.prepare: the snapshot canvases made before a burst', () => {
  it('makes and warms the scene snapshots like the layer canvas; the first burst frame then makes none', () => {
    const t = setup(KIDS);
    const log: string[] = [];
    t.split.prepare();
    expect(t.made()).toBe(2);
    // Warmed: each copied once onto its layer canvas while empty (no pixel changes), nothing drawn.
    log.push(...t.draw().filter((l) => l.startsWith('blit')));
    expect(log).toEqual([]);
    t.split.prepare();
    expect(t.made()).toBe(2);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    t.draw();
    t.draw('drawHit');
    expect(t.made()).toBe(2);
  });
});

describe('SplitDraw.prebuild: the snapshots of the selection drawn while idle, before its first burst', () => {
  it('draws the selection’s below and above once (and rasterizes them: touch), the layer untouched', () => {
    const t = setup(KIDS);
    t.draw();
    const log = t.prebuildLog(new Set(['c']));
    expect(log).toEqual([
      's:bg@scene0',
      's:a@scene0',
      's:b@scene0',
      's:d@scene1',
      's:e@scene1',
      'touch:scene0',
      'touch:scene1',
    ]);
    expect(t.layer.attrs.editSnapshots).toBe(1);
    expect(t.layer.attrs.editSplit).toBe(false);
  });
  it('a burst on the selection then draws from them: no snapshot drawn in its first frame', () => {
    const t = setup(KIDS);
    t.prebuildLog(new Set(['c']));
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.draw()).toEqual([
      'blit:scene0@scene',
      's:c@scene',
      'blit:scene1@scene',
      's:tr@scene',
      's:guide@scene',
    ]);
    expect(t.layer.attrs.editSnapshots).toBe(1);
  });
  it('a burst on another object, or an object outside drawn anew since: drawn again in the burst', () => {
    const t = setup(KIDS);
    t.prebuildLog(new Set(['c']));
    t.split.setBurst(new Set(['b']), OBJ, t.nodeOf);
    expect(t.draw()).toContain('s:c@scene1');
    const u = setup(KIDS);
    u.prebuildLog(new Set(['c']));
    u.split.invalidate();
    u.split.setBurst(new Set(['c']), OBJ, u.nodeOf);
    expect(u.draw()).toContain('s:d@scene1');
  });
  it('nothing selected, or a burst on: no prebuild', () => {
    const t = setup(KIDS);
    expect(t.prebuildLog(new Set())).toEqual([]);
    t.split.setBurst(new Set(['c']), OBJ, t.nodeOf);
    expect(t.prebuildLog(new Set(['b']))).toEqual([]);
  });
});
