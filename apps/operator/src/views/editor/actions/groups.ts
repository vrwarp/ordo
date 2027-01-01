/**
 * Ungrouping, and a shape with its words as one (ops/shapeText.ts). Not among actions.ts: what a phone loads holds none of
 * the preset shapes that the place of the words is read from.
 */
import type { Box, SlideObject } from '@ordo/domain';
import { change } from '../editorStore.ts';
import { tools018Of } from '../editorTools018.ts';
import { lockedWrite } from '../lockedWrite.ts';
import { withSlide } from '../ops/common.ts';
import { pairSelected, ungroupUnits, withPairBox } from '../ops/shapeText.ts';
import { userLockOf } from '../ops/userLock.ts';
import { type LockTools, onSelection } from './locks.ts';
import { openSlide } from './target.ts';

/**
 * What the group command offers for a selection (0.18 ES2): 'group' for two units or more that are not exactly
 * one group, 'ungroup' for exactly one whole group, 'takeOut' for one member of a group selected alone. A group
 * of one (an imported table: pptx-scene numbers every top-level table's group, the table object its only
 * member) is no group, as `groupMembers` and the group note treat it: nothing to ungroup or take out.
 */
export function groupCommandFor(
  objects: readonly Pick<SlideObject, 'id' | 'lock' | 'origin'>[],
  selected: readonly string[],
  tools: LockTools = tools018Of(),
): 'group' | 'ungroup' | 'takeOut' | undefined {
  const sel = objects.filter((o) => selected.includes(o.id));
  if (!sel.length) return undefined;
  const unitsOf = (os: readonly Pick<SlideObject, 'id' | 'origin'>[]) =>
    new Set(os.map((o) => (o.origin?.group === undefined ? `o:${o.id}` : `g:${o.origin.group}`))).size;
  // Follow-up 0.17.0 item 2: Group leaves user-locked objects out (`groupObjects`); fewer than two units left, none.
  const free = tools.objectLock ? sel.filter((o) => !userLockOf(o, tools)) : sel;
  if (unitsOf(free) >= 2) return 'group';
  if (unitsOf(sel) >= 2) return undefined;
  const g = sel[0]!.origin?.group;
  if (g === undefined) return undefined;
  const whole = objects.filter((o) => o.origin?.group === g).length;
  if (whole < 2) return undefined;
  if (sel.length === whole) return 'ungroup';
  // A shape with its words comes out of the group as one.
  return sel.length === 1 || pairSelected(objects as SlideObject[], selected) ? 'takeOut' : 'ungroup';
}

/** 'Ungroup' the selection. */
export function ungroupSelection(): void {
  onSelection(ungroupUnits);
}

/** The box of a shape with its words set to `box`: its words wrap again in the shape, at their size. */
export function setPairBox(shapeId: string, box: Box): void {
  const slideId = openSlide();
  if (slideId) lockedWrite(() => change((p) => withSlide(p, slideId, (s) => withPairBox(s, shapeId, box))));
}
