/**
 * ed1 EP-1/EP-2 (`EDIT_LAYER_ON`): while objects are in an edit burst (changed again within CACHE_SETTLE_MS, the
 * rule of `nodeInBurst`), they are drawn on a small edit layer above the objects layer, which is then left alone
 * until the burst settles. The pure part: which objects go where (the rest keep their z order; a selection of 2+
 * with one in burst moves together; tables and charts too; an object being dragged on the canvas stays put) and the
 * burst tracker. Red first.
 */
import type { SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { BurstTracker, splitEditLayer } from '../src/views/editor/editLayer.ts';
import { CACHE_SETTLE_MS } from '../src/views/editor/SlideCanvas.tsx';

const o = (id: string, over: object = {}): SlideObject =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
    opacity: 1,
    radius: 0,
    ...over,
  }) as SlideObject;

describe('the edit layer (EP-1/EP-2)', () => {
  const objs = [o('a'), o('b'), o('c'), o('d', { chart: {} })];
  it('an object in burst goes to the edit layer; the rest keep their z order', () => {
    const s = splitEditLayer(objs, new Set(['b']), []);
    expect(s.edit.map((x) => x.id)).toEqual(['b']);
    expect(s.base.map((x) => x.id)).toEqual(['a', 'c', 'd']);
  });
  it('a selection of 2+ with one in burst moves together, in z order', () => {
    const s = splitEditLayer(objs, new Set(['c']), ['a', 'c']);
    expect(s.edit.map((x) => x.id)).toEqual(['a', 'c']);
    expect(s.base.map((x) => x.id)).toEqual(['b', 'd']);
  });
  it('a chart (grid typing) or a table in burst too; none in burst: all in the base layer', () => {
    expect(splitEditLayer(objs, new Set(['d']), []).edit.map((x) => x.id)).toEqual(['d']);
    const s = splitEditLayer(objs, new Set(), ['a']);
    expect(s.edit).toEqual([]);
    expect(s.base).toBe(objs);
  });
  it('an object dragged on the canvas stays in its layer', () => {
    expect(splitEditLayer(objs, new Set(['b']), [], new Set(['b'])).edit).toEqual([]);
  });
  it('review editor-2: an object dragged or transformed while on the edit layer stays on it when its burst settles', () => {
    // Settled (nothing hot), b being dragged, and b was on the edit layer: b is not remounted under the drag.
    const s = splitEditLayer(objs, new Set(), [], new Set(['b']), new Set(['b']));
    expect(s.edit.map((x) => x.id)).toEqual(['b']);
    expect(s.base.map((x) => x.id)).toEqual(['a', 'c', 'd']);
    // Not dragged any more: back to the objects layer.
    expect(splitEditLayer(objs, new Set(), [], new Set(), new Set(['b'])).edit).toEqual([]);
    // Dragged but never on the edit layer: stays in the base layer.
    expect(splitEditLayer(objs, new Set(['b']), [], new Set(['b']), new Set()).edit).toEqual([]);
  });
  it('the tracker: a second change within the settle time is a burst; it settles after CACHE_SETTLE_MS', () => {
    const t = new BurstTracker();
    const a1 = o('a');
    const b = o('b');
    expect(t.update([a1, b], 1000).size).toBe(0);
    // The first change after a rest is not a burst (as `nodeInBurst`): the second within the settle time is.
    const a2 = o('a', { opacity: 0.5 });
    expect([...t.update([a2, b], 1100)]).toEqual([]);
    const a3 = o('a', { opacity: 0.4 });
    expect([...t.update([a3, b], 1200)]).toEqual(['a']);
    // Unchanged objects at a later time: still in burst until it rests.
    expect([...t.update([a3, b], 1200 + CACHE_SETTLE_MS - 1)]).toEqual(['a']);
    expect(t.update([a3, b], 1200 + CACHE_SETTLE_MS).size).toBe(0);
    expect(t.settleAt()).toBeUndefined();
  });
});
