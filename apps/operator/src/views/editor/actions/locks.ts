/** Changes to the selection, and what a lock kept out of one. */
import type { Presentation, SlideObject } from '@ordo/domain';
import { change, currentSlide, useEditor } from '../editorStore.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { LOCK_REFUSAL, lockedStayed } from '../ops/userLock.ts';
import { useToasts } from '../../../state/toasts.ts';
import { toast } from '../../../state/toasts.ts';
import { openSlide } from './target.ts';

// ---- B: group ops (on the store's selection, `objectIds`) -------------------------------------------

/** The switch the selection actions read (follow-up 0.17.0 item 2, `OBJECT_LOCK_ON`), an injected default. */
export type LockTools = Pick<EditorTools018, 'objectLock'>;

export function onSelection(
  fn: (p: Presentation, slideId: string, ids: string[]) => Presentation,
  key?: string,
  tools: LockTools = tools018Of(),
): void {
  const s = useEditor.getState();
  const slideId = openSlide();
  if (!slideId || !s.objectIds.length) return;
  const ids = [...s.objectIds];
  change((p) => fn(p, slideId, ids), { key, tools });
}

/** The toast last said by `sayLocked`, and what it was said for (so a run of nudges says it once). */
export let lockedSaid: { id: number; what: string } | undefined;

/**
 * Follow-up 0.17.0 item 2, mixed selections: when `kept` (what of the selection `ids` the action may change) leaves
 * some out, one toast: "N locked objects stayed", or the guard's words when nothing is left. `what` names the action
 * and its selection: the same toast while it is still shown is not said again (a run of nudges). Nothing with
 * OBJECT_LOCK_ON off (`kept` is `ids` then).
 */
export function sayLocked(ids: readonly string[], kept: readonly string[], what: string): void {
  const n = ids.length - kept.length;
  if (n <= 0) return;
  const text = kept.length ? lockedStayed(n) : LOCK_REFUSAL;
  const key = `${what}\u0000${ids.join(',')}\u0000${text}`;
  if (lockedSaid?.what === key && useToasts.getState().list.some((t) => t.id === lockedSaid?.id)) return;
  lockedSaid = { id: toast(text, 'warn'), what: key };
}

/** `sayLocked` for the store's selection on the open slide, by `pick` (`placeableIds`, `deletableIds`, ...). */
export function sayLockedOf(
  pick: (objects: readonly SlideObject[], ids: readonly string[], tools: LockTools) => string[],
  what: string,
  tools: LockTools,
): void {
  if (!tools.objectLock) return;
  const slide = currentSlide();
  const ids = useEditor.getState().objectIds;
  if (!slide || !ids.length) return;
  const on = ids.filter((id) => slide.objects.some((o) => o.id === id));
  sayLocked(on, pick(slide.objects, on, tools), what);
}
