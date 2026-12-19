import type { SlideObject } from '@ordo/domain';

/*
 * ed1 EP-1/EP-2 (`EDIT_LAYER_ON`): the objects in an edit burst (a slider dragged, a handle dragged, the chart grid
 * typed into) are drawn on a small edit layer above the objects layer, so a frame of the burst redraws that layer
 * only; the objects layer is drawn once without them and left alone until the burst settles (`CACHE_SETTLE_MS`
 * after the last change), when they go back. The settled stage is the same picture (same objects, same order).
 */

/** Must equal SlideCanvas.tsx `CACHE_SETTLE_MS` (test/editLayer.test.ts reads that one). */
const SETTLE_MS = 250;

/**
 * Which objects go to the edit layer: those in burst (and, when one of the selection is, the whole selection), less
 * any object being dragged or transformed on the canvas (`moving`: its Konva drag must not lose its node), which
 * stays in the layer it was on (`wasEdit`: the last split's edit layer), also when its burst settles (review
 * editor-2). In z order; `base` is `objects` itself when nothing moves.
 */
export function splitEditLayer(
  objects: readonly SlideObject[],
  hot: ReadonlySet<string>,
  selectedIds: readonly string[],
  moving: ReadonlySet<string> = new Set(),
  wasEdit: ReadonlySet<string> = new Set(),
): { base: readonly SlideObject[]; edit: SlideObject[] } {
  const stay = [...moving].filter((id) => wasEdit.has(id));
  if (!hot.size && !stay.length) return { base: objects, edit: [] };
  const want = new Set([...hot].filter((id) => !moving.has(id)));
  if (selectedIds.length > 1 && selectedIds.some((id) => want.has(id)))
    for (const id of selectedIds) if (!moving.has(id)) want.add(id);
  for (const id of stay) want.add(id);
  if (!want.size) return { base: objects, edit: [] };
  const edit: SlideObject[] = [];
  const base: SlideObject[] = [];
  for (const o of objects) (want.has(o.id) ? edit : base).push(o);
  return edit.length ? { base, edit } : { base: objects, edit: [] };
}

/**
 * Which objects are in a burst: changed (a new object value) less than `SETTLE_MS` after their previous change, and
 * still within `SETTLE_MS` of their last one.
 */
export class BurstTracker {
  private last = new Map<string, { o: SlideObject; at: number; hot: boolean }>();

  update(objects: readonly SlideObject[], now: number): Set<string> {
    const out = new Set<string>();
    const seen = new Set<string>();
    for (const o of objects) {
      seen.add(o.id);
      const prev = this.last.get(o.id);
      if (!prev) {
        this.last.set(o.id, { o, at: 0, hot: false });
        continue;
      }
      if (prev.o !== o) {
        const hot = prev.at > 0 && now - prev.at < SETTLE_MS;
        this.last.set(o.id, { o, at: now, hot });
        if (hot) out.add(o.id);
      } else if (prev.hot && now - prev.at < SETTLE_MS) out.add(o.id);
      else if (prev.hot) prev.hot = false;
    }
    for (const id of [...this.last.keys()]) if (!seen.has(id)) this.last.delete(id);
    return out;
  }

  /** When the latest burst settles (ms on the tracker's clock), if one is on. */
  settleAt(): number | undefined {
    let t: number | undefined;
    for (const v of this.last.values()) if (v.hot) t = Math.max(t ?? 0, v.at + SETTLE_MS);
    return t;
  }
}
