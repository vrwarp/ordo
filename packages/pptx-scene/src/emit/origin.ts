import type { Element } from '../ir.ts';
import type { ObjectOrigin, SlideObject } from '@ordo/domain';

/*
 * What an object remembers of the shape it came from.
 */

/** `ObjectOrigin.src` of every object the converter writes. */
export const ORIGIN_SRC = 'pptx';

/** `ObjectOrigin.group` is at most 100,000 (the schema's bound). */
export const MAX_GROUP = 100_000;

/**
 * Where an object came from (design/27 §3.1 `ObjectOrigin`; the editor groups, locks, restyles similar
 * boxes and re-imports by it): the shape's `p:cNvPr` id, its placeholder (`title`, `body:1`, ...: the type and
 * idx, letters and digits only, since both are deck strings), its role, and the flattened group or shape and
 * text pair it belongs to. Roles: `bg` (the background), `deco` (a layout or master decoration), `title` and
 * `body` (placeholder text), `text` (other text), `picture`, `poster` (a picture that plays a video, set
 * after `emitMedia`), `shape`; the hub adds `art`.
 */
export function originOf(e: Element, o: SlideObject, group: number | undefined): ObjectOrigin {
  const out: ObjectOrigin = { src: ORIGIN_SRC, role: roleOf(e, o) };
  if (Number.isInteger(e.shapeId) && e.shapeId > 0) out.shapeId = Math.min(2_147_483_647, e.shapeId);
  const ph = phKey(e.ph);
  if (ph) out.ph = ph;
  if (group !== undefined && Number.isInteger(group) && group >= 0) out.group = Math.min(MAX_GROUP, group);
  return out;
}

function roleOf(e: Element, o: SlideObject): string {
  if (e.from !== 'slide') return 'deco';
  if (o.type === 'image') return 'picture';
  if (o.type === 'shape') return 'shape';
  if (!e.ph) return 'text';
  return e.ph.type === 'title' || e.ph.type === 'ctrTitle' ? 'title' : 'body';
}

/** A placeholder as `ObjectOrigin.ph`: its type, and `:idx` when it has one; at most 40 characters. */
function phKey(ph: Element['ph']): string | undefined {
  if (!ph) return undefined;
  const type = ph.type.replace(/[^A-Za-z]/g, '').slice(0, 24) || 'obj';
  const idx = ph.idx?.replace(/[^0-9]/g, '').slice(0, 10);
  return idx ? `${type}:${idx}` : type;
}
