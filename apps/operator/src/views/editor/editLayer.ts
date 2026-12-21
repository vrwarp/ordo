import type { SlideObject } from '@ordo/domain';

/*
 * ed1 EP-1 (`EDIT_LAYER_ON`): which objects are in an edit burst (a slider dragged, a handle dragged, the chart grid
 * typed into) and which run of the z order is drawn live around them. Since close-016 ed2-rebuild no object moves to
 * another layer: SlideCanvas reads only `splitEditLayer(...).edit` (the burst run) and the objects layer draws the
 * objects under and over that run from snapshots (editLayerDraw.ts) until the burst settles (`CACHE_SETTLE_MS` after
 * the last change). `base`/`above` and the `moving`/`was` arguments are the first edit layer's (0.16.0 ed1), kept for
 * its tests; the product passes neither.
 */

/** Must equal SlideCanvas.tsx `CACHE_SETTLE_MS` (test/editLayer.test.ts reads that one). */
const SETTLE_MS = 250;

/** The layer an object was drawn on by the last split (`base` when absent). */
export type EditLayerOf = ReadonlyMap<string, 'edit' | 'above'>;

/**
 * Which objects go to the edit layer: those in burst (and, when one of the selection is, the whole selection), and
 * every object between the lowest and the highest of them in z order; the objects above them go to a layer of their
 * own over the edit layer (`above`), so the drawn order stays the z order (EP-1; review editor-3). An object being
 * dragged or transformed on the canvas (`moving`: its Konva drag must not lose its node) stays in the layer it was on
 * (`was`: the last split), also when its burst settles (review editor-2). `base` is `objects` itself when nothing
 * moves.
 */
export function splitEditLayer(
  objects: readonly SlideObject[],
  hot: ReadonlySet<string>,
  selectedIds: readonly string[],
  moving: ReadonlySet<string> = new Set(),
  was: EditLayerOf = new Map(),
): { base: readonly SlideObject[]; edit: SlideObject[]; above: SlideObject[] } {
  const none = { base: objects, edit: [] as SlideObject[], above: [] as SlideObject[] };
  const stays = [...moving].some((id) => was.has(id));
  if (!hot.size && !stays) return none;
  const want = new Set([...hot].filter((id) => !moving.has(id)));
  if (selectedIds.length > 1 && selectedIds.some((id) => want.has(id)))
    for (const id of selectedIds) if (!moving.has(id)) want.add(id);
  for (const id of moving) if (was.get(id) === 'edit') want.add(id);
  let lo = -1;
  let hi = -1;
  objects.forEach((o, i) => {
    if (!want.has(o.id)) return;
    if (lo < 0) lo = i;
    hi = i;
  });
  const base: SlideObject[] = [];
  const edit: SlideObject[] = [];
  const above: SlideObject[] = [];
  objects.forEach((o, i) => {
    if (moving.has(o.id)) {
      const w = was.get(o.id);
      (w === 'edit' ? edit : w === 'above' ? above : base).push(o);
    } else if (lo >= 0 && i >= lo && i <= hi) edit.push(o);
    else if (lo >= 0 && i > hi) above.push(o);
    else base.push(o);
  });
  return edit.length || above.length ? { base, edit, above } : none;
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
