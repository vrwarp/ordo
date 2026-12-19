import type { SlideObject } from '@ordo/domain';
import { change } from './editorStore.ts';
import { lockedWrite } from './lockedWrite.ts';
import { updateObject } from './ops.ts';

/**
 * Track S: one object's write from a gallery, a menu or a canvas handle: one `change()` (coalesced by `key`),
 * the live lock read when it runs (`lockedWrite`, design-editor-tools §4.5).
 */
export function writeObject(
  slideId: string,
  id: string,
  fn: (x: SlideObject) => SlideObject,
  key?: string,
): void {
  lockedWrite(() => change((p) => updateObject(p, slideId, id, fn), key));
}
