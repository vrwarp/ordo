import type { SlideObject } from '@ordo/domain';
import { geometryAt, legacyGeometry } from '@ordo/renderer/geom/built.ts';
import {
  charged,
  EFFECT_COST,
  effectArea,
  GEOM_COST,
  type LegacyPart,
  objectCost,
  type Rated,
  slidePlan,
  withoutPart,
} from '@ordo/renderer/geom/cost.ts';
import { drawnBounds } from '@ordo/renderer/geom/bounds.ts';
import { outlineOf } from '@ordo/renderer/geom/outline.ts';
import type { EmitCtx } from '../emit-ctx.ts';

/*
 * A slide's shapes within the renderer's drawing budget.
 */

/** The geometry an emitted object draws at its box (`geombudget.ts` `drawnGeometry`) and its stored points. */
function geometryOf(o: SlideObject) {
  if (o.type === 'shape')
    return (
      geometryAt(o.geom, o.box.w, o.box.h) ?? {
        built: legacyGeometry(o.shape, o.radius ?? 0, o.box.w, o.box.h),
        points: 0,
      }
    );
  if (o.type === 'image' && o.mask) return geometryAt(o.mask, o.box.w, o.box.h);
  return undefined;
}

/**
 * What an emitted shape's effects weigh (renderer `effectArea`): their layers over what it draws (`bounds.ts`
 * `drawnBounds`: its geometry's points, past its box included, grown by its outline), as every drawer makes
 * them (`shape.ts`, `effects.ts`) and sizes them (`geombudget.ts`).
 */
function effectAreaOf(o: SlideObject): number {
  if (o.type === 'image') return o.shadow || o.softEdge ? effectArea(o, undefined) : 0;
  if (o.type !== 'shape' || !(o.shadow || o.glow || o.softEdge)) return 0;
  const g = geometryOf(o);
  return effectArea(o, g ? drawnBounds(g.built, outlineOf(o)) : undefined);
}

/**
 * The slide's effect budget (renderer `geom/cost.ts` `EFFECT_COST`, design/27 §12 drawing cost): shapes keep
 * their shadow, glow and soft edge, bottom first, while the area of their layers stays within it. The
 * corpus's most effected slides use 7.7 of its 10 slide areas. Since M9 (`decor-conv`, decisions.md
 * "Slow-to-draw elements") the shapes past it keep their effects too: the slide's decoration plate holds
 * their effect layers (`platePlan`), and until it is made the renderer draws them without, as every drawer
 * does past the budget (`geombudget.ts`). Returns their ids, with a note.
 */
export function fitEffects(ctx: EmitCtx, objects: readonly SlideObject[]): string[] {
  let area = 0;
  const past: string[] = [];
  for (const o of objects) {
    if (o.type !== 'shape' && o.type !== 'image') continue;
    const a = effectAreaOf(o);
    if (!a) continue;
    if (area + a <= EFFECT_COST.slide * 0.98) {
      area += a;
      continue;
    }
    past.push(o.id);
  }
  if (past.length)
    ctx.log(
      `the effects of ${past.length} shape(s) past the slide's effect budget are pre-rendered into the slide image`,
    );
  return past;
}

/**
 * The slide's drawing budget (renderer `geom/cost.ts` `slidePlan`, design/27 §12 drawing cost) on the objects
 * as emitted, exactly as every drawer applies it (`geombudget.ts`): which objects a drawer draws past it, as
 * their legacy shapes or without their effects. Since M9 (`decor-conv`, decisions.md "Slow-to-draw
 * elements", the wave 1 re-review) they are stored whole, never flattened to their legacy copy (their
 * gradient, geometry, dash and ends kept, so the editor still edits them and a centre-white radial glow
 * stays a glow): on the outputs one whose geometry the budget holds back is drawn whole from a geometry unit
 * (renderer `units.ts`, made in slices before the slide is drawn), and every drawer without one (an older
 * build, a phone's editor, a thumbnail) draws its legacy shape (`emitShape`'s legacy values: a line for
 * line art); the slide's decoration plate (`platePlan`) is the later home of the static ones. Returns their
 * ids, with a note: one for those drawn from geometry units, one for those no unit draws (a plain shape past
 * the budget for its paint, a masked picture, a geometry past `GEOM_COST.slide` alone: drawn as their legacy
 * shapes on outputs too, until effect units), one for those only drawn without their effects.
 */
export function fitDrawing(ctx: EmitCtx, objects: readonly SlideObject[]): string[] {
  const rate = (o: SlideObject, part?: LegacyPart): Rated => {
    const x = part ? withoutPart(o, part) : o;
    const at = geometryOf(x);
    return { est: objectCost(x, at?.built), points: at?.points ?? 0 };
  };
  // Whether a geometry unit draws `o` on outputs (renderer `units.ts` `unitOf`): a shape with a stored
  // geometry and its own drawer's fields only, whose drawing without its effects is within GEOM_COST.slide.
  const unitDraws = (o: SlideObject): boolean => {
    if (o.type !== 'shape' || o.geom === undefined) return false;
    if (o.table || o.chart || o.decor || o.look3d) return false;
    return charged(rate(o, 'effects')) <= GEOM_COST.slide;
  };
  const parts = slidePlan(objects, rate, effectAreaOf);
  const past: string[] = [];
  let effectsOnly = 0;
  let whole = 0;
  parts.forEach((part, i) => {
    const o = objects[i]!;
    // A stored geometry too costly to fill at once is drawn as its legacy shape by every drawer, whatever
    // the slide's budget (`stored.ts`, past `GEOM_COST.geometry`): the plate holds it too.
    const g = o.type === 'shape' ? o.geom : o.type === 'image' ? o.mask : undefined;
    const costly = !!g?.paths?.length && g.ref === undefined && !geometryAt(g, o.box.w, o.box.h);
    if (part || costly) past.push(o.id);
    if (part === 'effects' && !costly) effectsOnly++;
    else if (part && !costly && unitDraws(o)) whole++;
  });
  // What no geometry unit draws (renderer `units.ts` `slideUnitsLeft`): a plain shape past the budget for its
  // gradient or dash, a masked picture, a geometry past `GEOM_COST.slide` alone or too costly to build.
  const legacy = past.length - effectsOnly - whole;
  if (whole)
    ctx.log(
      `${whole} object(s) past the slide's drawing budget are drawn at full detail on outputs and simplified elsewhere`,
    );
  if (legacy) ctx.log(`${legacy} object(s) past the slide's drawing budget are drawn as simplified shapes`);
  if (effectsOnly)
    ctx.log(`${effectsOnly} object(s) past the slide's drawing budget are drawn without their effects`);
  return past;
}
