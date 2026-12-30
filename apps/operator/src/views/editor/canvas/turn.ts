import type { Box, TextObject } from '@ordo/domain';

/** A rich object as its raster draws it: unrotated (Konva rotates the node), memoised per stored object. */
const unrotated = new WeakMap<TextObject, TextObject>();
export function unrotatedFor(o: TextObject): TextObject {
  if (!o.box.rotation) return o;
  let localObj = unrotated.get(o);
  if (!localObj) {
    localObj = { ...o, box: { ...o.box, rotation: 0 } };
    unrotated.set(o, localObj);
  }
  return localObj;
}

export function local(box: Box): Box {
  return { x: 0, y: 0, w: box.w, h: box.h, rotation: 0 };
}

/**
 * Whether `ctx` draws turned by `deg` (a node drawn live on the layer) rather than unturned (into its cache), read
 * from its transform's angle; false where it cannot tell (no `getTransform`).
 */
export function turnedContext(ctx: { getTransform?: () => DOMMatrix }, deg: number): boolean {
  if (!(Math.abs(deg % 360) > 0.01) || typeof ctx.getTransform !== 'function') return false;
  const m = ctx.getTransform();
  const at = (Math.atan2(m.b, m.a) * 180) / Math.PI;
  const off = ((((at - deg) % 360) + 540) % 360) - 180;
  return Math.abs(off) < 1;
}
