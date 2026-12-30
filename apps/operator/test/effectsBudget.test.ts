/**
 * Deepen round 1, track E (design-editor-tools §3.3 "Undo / cost": "Effects raise EFFECT_COST; the heavy slide note
 * covers it"): the slide's drawing budget (`slideBudget`, geom/cost.ts `effectArea`) and the editor's whole drawing
 * (wholeDraw.ts) with the effects E's tiles write. Characterisation (measured, not red first): what a volunteer gets
 * from the strongest tiles.
 * - A picture with every effect at its strongest tile weighs about 3.2 slide areas on a full-slide picture (its soft
 *   edge is prepared by the outputs and weighs 1), under `WHOLE_BOUND.effects` (10): the selected picture is always
 *   drawn whole in the editor, whatever the rest of the slide holds.
 * - Four such full-slide pictures pass the slide's budget (10): the last is drawn as its copy without effects (the
 *   screens draw it whole from units in time they have), and the editor draws it whole when selected (W6). Red first:
 *   the canvas could not cache a picture with an inner shadow or a reflection (`nodeCacheRect` undefined: the
 *   renderer's `objectReach` does not know the two B5 fields), so it kept the copy, with the note, even selected;
 *   and drew such a picture live at every redraw of the layer. Now the node's rect covers them (the inner shadow
 *   lies inside the box, the reflection below it as `effectArea` sizes its layer).
 * - A full-slide shape with Shadow Strong, Glow Large and Soft edges Large weighs about 11 (a shape's soft edge is
 *   made at full resolution: 8 a slide area), past `WHOLE_BOUND.effects`: the editor keeps its copy (no effects) and
 *   the Object panel shows the one-line note "Too detailed to draw here while you edit; the screens draw it whole."
 *   (WholeNote). Half the slide (about 5.7) is drawn whole. Left as designed (the note), recorded in deepen1-E.md.
 */
import type { SlideObject } from '@ordo/domain';
import { drawnEffectArea, slideBudget } from '@ordo/renderer';
import { EFFECT_COST } from '@ordo/renderer/geom/cost.ts';
import { recordingCtx } from '@ordo/renderer/text/test-util.ts';
import { describe, expect, it } from 'vitest';
import {
  GLOW_TILES,
  INNER_SHADOW_TILES,
  REFLECTION_ON,
  SHADOW_TILES,
  SOFT_EDGE_TILES,
  softEdgePx,
} from '../src/views/editor/effects.ts';
import { nodeCacheRect } from '../src/views/editor/canvas/ObjectNode.tsx';
import { planWhole, WHOLE_BOUND, WholeState, type WholeEnv } from '../src/views/editor/wholeDraw.ts';
import { resetWholeStatus } from '../src/views/editor/wholeState.ts';

const ctx = recordingCtx();
const env: WholeEnv = {
  coarse: false,
  live: false,
  light: false,
  slide: 's1',
  density: 1,
  cacheRect: (o, density) => nodeCacheRect(o, undefined, density, ctx, o.box.h),
};
const FULL = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const HALF = { x: 0, y: 0, w: 960, h: 1080, rotation: 0 };
const glow = { radius: GLOW_TILES.large, color: { r: 255, g: 255, b: 255, a: 0.8 } };

const strongPicture = (id: string, box = FULL) =>
  ({
    id,
    type: 'image',
    box,
    mediaId: 'm',
    fit: 'cover',
    shadow: SHADOW_TILES.strong,
    softEdge: softEdgePx(box, SOFT_EDGE_TILES.large),
    innerShadow: INNER_SHADOW_TILES.strong,
    reflection: REFLECTION_ON,
  }) as SlideObject;
const strongShape = (id: string, box = FULL) =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box,
    fill: { r: 30, g: 60, b: 200, a: 1 },
    shadow: SHADOW_TILES.strong,
    glow,
    softEdge: softEdgePx(box, SOFT_EDGE_TILES.large),
  }) as SlideObject;

describe('the slide budget and the whole drawing with the strongest tiles', () => {
  it('a picture with every effect at its strongest stays within the whole bound', () => {
    const a = drawnEffectArea(strongPicture('p'));
    expect(a).toBeGreaterThan(3);
    expect(a).toBeLessThan(3.5);
    expect(a).toBeLessThan(WHOLE_BOUND.effects);
    expect(WHOLE_BOUND.effects).toBe(EFFECT_COST.slide);
  });
  it('four such pictures: the budget draws the last as its copy; selected, the editor draws it whole', () => {
    const objects = ['p0', 'p1', 'p2', 'p3'].map((id) => strongPicture(id));
    const budget = slideBudget(objects);
    expect([...budget.keys()].map((o) => o.id)).toEqual(['p3']);
    resetWholeStatus();
    const plan = planWhole(objects, budget, { primary: 'p3' }, new WholeState(), env);
    expect(plan.status.drawn).toBe(1);
    expect(plan.simple).toEqual([]);
  });
  it('a full-slide shape with Shadow Strong, Glow Large and Soft edges Large is past the bound: the copy and the note', () => {
    const s = strongShape('s');
    expect(drawnEffectArea(s)).toBeGreaterThan(WHOLE_BOUND.effects);
    const objects = [s];
    const budget = slideBudget(objects);
    expect(budget.has(s)).toBe(true);
    resetWholeStatus();
    const plan = planWhole(objects, budget, { primary: 's' }, new WholeState(), env);
    expect(plan.status.skipped.bound).toBe(1);
    // `simple`: kept as the copy for a lasting reason, what the canvas publishes for the panel's note (WholeNote).
    expect(plan.simple).toEqual(['s']);
  });
  it('the same shape on half the slide is drawn whole when selected', () => {
    const s = strongShape('s', HALF);
    expect(drawnEffectArea(s)).toBeLessThan(WHOLE_BOUND.effects);
    const objects = [s];
    resetWholeStatus();
    const plan = planWhole(objects, slideBudget(objects), { primary: 's' }, new WholeState(), env);
    expect(plan.simple).toEqual([]);
  });
});

describe('nodeCacheRect: a picture with an inner shadow or a reflection is cached (E on)', () => {
  const pic = (over: object) =>
    ({
      id: 'p',
      type: 'image',
      box: { x: 100, y: 100, w: 400, h: 300, rotation: 0 },
      mediaId: 'm',
      fit: 'cover',
      ...over,
    }) as SlideObject;
  it('an inner shadow: the box (it lies inside it)', () => {
    const plain = nodeCacheRect(pic({}), undefined, 1, ctx)!;
    expect(nodeCacheRect(pic({ innerShadow: INNER_SHADOW_TILES.strong }), undefined, 1, ctx)).toEqual(plain);
  });
  it('a reflection: the box and the mirrored band below it (above it when flipped upside down)', () => {
    const r = nodeCacheRect(pic({ reflection: { ...REFLECTION_ON, dist: 10 } }), undefined, 1, ctx)!;
    expect(r.y).toBeLessThanOrEqual(-2);
    // 300 + 10 + 0.5 x 300, and the blur's reach.
    expect(r.y + r.height).toBeGreaterThanOrEqual(460);
    expect(r.y + r.height).toBeLessThan(480);
    const up = nodeCacheRect(
      pic({ reflection: { ...REFLECTION_ON, dist: 10 }, flipV: true }),
      undefined,
      1,
      ctx,
    )!;
    expect(up.y).toBeLessThanOrEqual(-160);
  });
  it('with E off, as 0.14.0: not cached', () => {
    expect(nodeCacheRect(pic({ reflection: REFLECTION_ON }), undefined, 1, ctx, 300, false)).toBeUndefined();
    expect(
      nodeCacheRect(pic({ innerShadow: INNER_SHADOW_TILES.soft }), undefined, 1, ctx, 300, false),
    ).toBeUndefined();
  });
});
