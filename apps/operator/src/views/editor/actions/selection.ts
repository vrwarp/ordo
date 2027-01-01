/** The selected objects together: move, order, group, lock, align. */
import { type Box, type Slide, type SlideObject, slideContent } from '@ordo/domain';
import { change, currentObjects, currentSlide, selectObjects, useEditor } from '../editorStore.ts';
import {
  deleteObjects,
  duplicateObjects,
  groupBox,
  MAX_OBJECTS,
  moveObjects,
  reorderObjects,
  transformGroup,
  ungroup,
} from '../ops/index.ts';
import { groupObjects, isLocked, selectAllIds } from '../ops/group.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import {
  deletableIds,
  fixedBackground,
  type LockAction,
  lockedBackgroundIds,
  lockToggleOf,
  placeableIds,
  reorderableIds,
  userLockOf,
  withLock,
} from '../ops/userLock.ts';
import type { SlideRect } from '../deckArea.ts';
import { getSlide, markOverride, updateSlide, type ZOrder } from '../ops.ts';
import { type AlignTo, alignedBox, movedBy, placeObjects, placementArea } from '../placement.ts';
import { lockedWrite } from '../lockedWrite.ts';
import { toast } from '../../../state/toasts.ts';
import { refused } from './insert.ts';
import { onSelection, sayLocked, sayLockedOf, type LockTools } from './locks.ts';
import { openSlide } from './target.ts';

/**
 * Move the selection (a drag, or nudges, which coalesce). Follow-up 0.17.0 item 2: the user-locked members (and a
 * group with one) stay, with one toast (`sayLocked`).
 */
export function moveSelection(dx: number, dy: number, tools: LockTools = tools018Of()): void {
  const ids = useEditor.getState().objectIds;
  sayLockedOf(placeableIds, 'move', tools);
  onSelection(
    (p, slideId, sel) => moveObjects(p, slideId, sel, dx, dy, tools),
    `nudge:${ids.join(',')}`,
    tools,
  );
}

/** A drag of the selection on the canvas: one undo step per drag (nudges coalesce, drags do not). */
export function dragSelection(dx: number, dy: number, tools: LockTools = tools018Of()): void {
  sayLockedOf(placeableIds, 'move', tools);
  onSelection((p, slideId, ids) => moveObjects(p, slideId, ids, dx, dy, tools), undefined, tools);
}

/** The Transformer over the selection: its box went from `from` to `to`. */
export function transformSelection(
  from: Box,
  to: Box,
  opts: { scaleContent?: boolean; contentScale?: number } = {},
  tools: LockTools = tools018Of(),
): void {
  sayLockedOf(placeableIds, 'resize', tools);
  onSelection((p, slideId, ids) => transformGroup(p, slideId, ids, from, to, opts, tools), undefined, tools);
}

/**
 * The Object panel's box editor on a multi-object selection: the group box (`groupBox`) set to `to`, every
 * member scaled and moved with it (a `to.rotation` turns them about its centre). `scaleContent` (0.18 ES4, a whole
 * group's W/H under GROUP_SCALE_ON): the members' content scales too, as the canvas's corner resize does;
 * `contentScale` gives its factor when the caller rounded one side (the panel's W/H, `selectionBoxWrite`).
 */
export function setSelectionBox(to: Box, opts: { scaleContent?: boolean; contentScale?: number } = {}): void {
  const from = groupBox(currentObjects());
  if (from) transformSelection(from, to, opts);
}

/** Delete the selection (follow-up 0.17.0 item 2: not its user-locked members, which stay selected). */
export function deleteSelection(tools: LockTools = tools018Of()): void {
  sayLockedOf(deletableIds, 'delete', tools);
  onSelection((p, slideId, ids) => deleteObjects(p, slideId, ids, tools), undefined, tools);
  const s = useEditor.getState();
  if (s.draft) selectObjects(s.objectIds);
}

/** Duplicate the selection; the copies become the selection (the primary's copy the primary). */
export function duplicateSelection(): void {
  const { objectIds, objectId } = useEditor.getState();
  if (refused(currentObjects())) return;
  let copies: string[] = [];
  let tried = false;
  onSelection((p, slideId, ids) => {
    tried = true;
    const r = duplicateObjects(p, slideId, ids);
    copies = r.ids;
    return r.p;
  });
  if (copies.length) selectObjects(copies, objectId ? copies[objectIds.indexOf(objectId)] : undefined);
  else if (tried && currentObjects().length)
    toast(`A slide can hold at most ${MAX_OBJECTS} objects, so nothing was duplicated.`, 'warn');
}

/** Z-order the selection as one block (follow-up 0.17.0 item 2: a Lock keeps its place, Q4). */
export function reorderSelection(z: ZOrder, tools: LockTools = tools018Of()): void {
  sayLockedOf(reorderableIds, 'arrange', tools);
  onSelection((p, slideId, ids) => reorderObjects(p, slideId, ids, z, tools), undefined, tools);
}

/**
 * Ctrl/Cmd+A on the canvas (0.18 ES1, `SELECT_ALL_ON`): every object the canvas draws and a box select could
 * pick (`selectAllIds`: not the backdrop, not a locked object alone), the topmost the primary. Nothing selectable:
 * the selection is left as it is.
 */
export function selectAllOnSlide(tools: LockTools = tools018Of()): void {
  const slide = currentSlide();
  if (!slide) return;
  const sel = selectAllIds(slideContent(slide).objects, tools);
  if (sel) selectObjects(sel.ids, sel.primary);
}

/**
 * Tab (Shift+Tab, `back`) with the keys on the slide and nothing typed in (Decks): selects the next (previous) thing on
 * the slide, a group as one, in the order of the stack as `tabTyping` goes; with nothing selected the first (last). Every
 * thing a click can select is one, locked ones too; the fixed background is not. A group's first text box that can be
 * typed in is its primary, so that Enter types in it. False past the last (before the first): Tab then goes on to the
 * controls as anywhere else, so the slide never keeps the keys.
 */
export function tabSelection(
  back: boolean,
  tools: Pick<EditorTools018, 'objectLock' | 'bgFixed'> = tools018Of(),
): boolean {
  const slide = currentSlide();
  if (!slide) return false;
  const byKey = new Map<string | number, SlideObject[]>();
  for (const o of slideContent(slide).objects) {
    if (fixedBackground(o, tools)) continue;
    const key = o.origin?.group ?? o.id;
    byKey.set(key, [...(byKey.get(key) ?? []), o]);
  }
  const units = [...byKey.values()];
  const { objectId } = useEditor.getState();
  const here = units.findIndex((u) => u.some((o) => o.id === objectId));
  const next = units[here < 0 ? (back ? units.length - 1 : 0) : here + (back ? -1 : 1)];
  if (!next) return false;
  const words = next.find((o) => o.type === 'text' && !isLocked(o) && userLockOf(o, tools) !== 'all');
  selectObjects(
    next.map((o) => o.id),
    (words ?? next.at(-1)!).id,
  );
  return true;
}

/**
 * 'Group' (0.18 ES2, `GROUP_CMD_ON`): the selection becomes one group (`groupObjects`), one undo step, and stays
 * selected with its primary. Nothing happens for fewer than two units or a selection that is one group already.
 */
export function groupSelection(tools: LockTools = tools018Of()): void {
  const before = useEditor.getState();
  const primary = before.objectId;
  onSelection((p, slideId, ids) => groupObjects(p, slideId, ids, tools), undefined, tools);
  const st = useEditor.getState();
  if (st.draft === before.draft) return;
  const slide = currentSlide();
  if (!slide) return;
  const want = new Set(before.objectIds);
  const ids = slide.objects.filter((o) => want.has(o.id)).map((o) => o.id);
  selectObjects(ids, primary && want.has(primary) ? primary : ids.at(-1));
}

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
  return sel.length === 1 ? 'takeOut' : 'ungroup';
}

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): Lock, Lock position only or Unlock on `ids` of the open slide (default:
 * the selection), `'toggle'` as Alt+Shift+L and the panel's Lock button do (`lockToggleOf`: Unlock when every one is
 * locked, else Lock the unlocked ones). One `change()` with no coalescing key, so one undo step; it changes only
 * `lock`, which the guard passes. The selection is kept (a locked imported background, which is fixed, leaves it).
 * Nothing under the live lock, or with the switch off.
 */
export function lockSelection(
  action: LockAction | 'toggle',
  ids?: readonly string[],
  tools: LockTools = tools018Of(),
): void {
  if (!tools.objectLock) return;
  const slideId = openSlide();
  const slide = currentSlide();
  const st = useEditor.getState();
  const want = ids ?? st.objectIds;
  if (!slideId || !slide || !want.length) return;
  const act = action === 'toggle' ? lockToggleOf(slide.objects, want, tools) : action;
  if (!act) return;
  const before = st.draft;
  lockedWrite(() =>
    change(
      (p) => updateSlide(p, slideId, (s) => ({ ...s, objects: [...withLock(s.objects, want, act, tools)] })),
      { tools },
    ),
  );
  const after = useEditor.getState();
  if (after.draft !== before) selectObjects(after.objectIds, after.objectId, { ...tools018Of(), ...tools });
}

/** The padlock badge (item 2): unlock `id` (one undo step) and select it. */
export function unlockObject(id: string, tools: LockTools = tools018Of()): void {
  const before = useEditor.getState().draft;
  lockSelection('unlock', [id], tools);
  if (useEditor.getState().draft !== before) selectObjects([id], id, { ...tools018Of(), ...tools });
}

/**
 * "Unlock background" (item 1, with OBJECT_LOCK_ON): every locked imported background picture of the slide is stored
 * `lock: 'none'` in one undo step, and the bottom one is selected. Nothing when the slide has none.
 */
export function unlockBackground(slideId?: string, tools: LockTools = tools018Of()): void {
  if (!tools.objectLock) return;
  const s = useEditor.getState();
  const id = slideId ?? openSlide();
  const slide = s.draft && id ? getSlide(s.draft, id) : undefined;
  if (!id || !slide) return;
  const bgs = lockedBackgroundIds(slide.objects, tools);
  if (!bgs.length) return;
  const before = s.draft;
  lockedWrite(() =>
    change(
      (p) => updateSlide(p, id, (x) => ({ ...x, objects: [...withLock(x.objects, bgs, 'unlock', tools)] })),
      { tools },
    ),
  );
  if (useEditor.getState().draft !== before && id === useEditor.getState().slideId)
    selectObjects([bgs[0]!], bgs[0], { ...tools018Of(), ...tools });
}

/** Whether the open slide has a locked imported background ("Unlock background" applies). */
export function hasLockedBackground(slide: Slide | undefined, tools: LockTools = tools018Of()): boolean {
  return !!slide && lockedBackgroundIds(slide.objects, tools).length > 0;
}

/** 'Ungroup' the selection. */
export function ungroupSelection(): void {
  onSelection((p, slideId, ids) => ungroup(p, slideId, ids));
}

/**
 * 'Align to slide' and 'Screen placement' on the selection as one block (placement.ts `placeObjects`: its
 * bounds as drawn, inside the deck's area, turns kept, one undo step): the Object panel's align bar and
 * cards, and the floating bar's Align menu for a selection of several objects. A themed song's lyric box
 * marks its `box` override.
 */
export function placeSelection(
  target: (from: Box, area: SlideRect) => Box,
  tools: LockTools = tools018Of(),
): void {
  const { draft } = useEditor.getState();
  const slideId = openSlide();
  const all = currentObjects();
  // Follow-up 0.17.0 item 2: the user-locked members (and a group with one) stay; the rest is placed as the block.
  const allIds = all.map((o) => o.id);
  const keep = placeableIds(currentSlide()?.objects ?? [], allIds, tools);
  sayLocked(allIds, keep, 'place');
  const objects = keep.length === all.length ? all : all.filter((o) => keep.includes(o.id));
  if (!draft || !slideId || !objects.length) return;
  const slide = getSlide(draft, slideId);
  const lyricId =
    draft.kind === 'song'
      ? (slide?.lyricObjectId ?? slide?.objects.find((x) => x.type === 'text')?.id)
      : undefined;
  const area = placementArea(draft);
  change((p) => placeObjects(p, slideId, objects, (from) => target(from, area), lyricId), { tools });
}

/** The selection aligned to an edge or the centre of the slide (the deck's area). */
export function alignSelection(to: AlignTo): void {
  placeSelection((from, area) => alignedBox(from, area, to));
}

/**
 * ed1 EO-5: the selection's units moved by `moves` (alignToSelection, distribute: placement.ts), one change (one
 * undo step). A themed lyric box that moves marks its `box` override, as the box fields do.
 */
export function moveSelectionUnits(
  all: ReadonlyMap<string, { dx: number; dy: number }>,
  tools: LockTools = tools018Of(),
): void {
  const { draft } = useEditor.getState();
  const slideId = openSlide();
  // Follow-up 0.17.0 item 2: the user-locked members (and a group with one) do not move.
  const ids = [...all.keys()];
  const keep = placeableIds(currentSlide()?.objects ?? [], ids, tools);
  sayLocked(ids, keep, 'align');
  const moves = keep.length === ids.length ? all : new Map(keep.map((id) => [id, all.get(id)!]));
  if (!draft || !slideId || !moves.size) return;
  const slide = getSlide(draft, slideId);
  const lyricId =
    draft.kind === 'song'
      ? (slide?.lyricObjectId ?? slide?.objects.find((x) => x.type === 'text')?.id)
      : undefined;
  lockedWrite(() =>
    change(
      (p) => {
        let q = updateSlide(p, slideId, (s) => ({
          ...s,
          objects: s.objects.map((o) => {
            const m = moves.get(o.id);
            return m ? movedBy(o, m.dx, m.dy) : o;
          }),
        }));
        if (p.themeId && lyricId && moves.has(lyricId))
          q = updateSlide(q, slideId, (s) => markOverride(s, 'box'));
        return q;
      },
      { tools },
    ),
  );
}

/**
 * ed1 EO-5: every selected object's opacity (0..1), one undo step per key (a drag: its gesture key). A locked object
 * keeps its own (move, resize, delete and z-order only, as its own panel; review editor-7).
 */
export function setSelectionOpacity(
  ids: readonly string[],
  opacity: number,
  key?: string,
  tools: LockTools = tools018Of(),
): void {
  const slideId = openSlide();
  if (!slideId) return;
  const v = Math.max(0, Math.min(1, opacity));
  // Follow-up 0.17.0 item 2: a Lock keeps its own too (Lock position only is content, so it changes).
  const free = (o: SlideObject) => o.locked !== true && userLockOf(o, tools) !== 'all';
  lockedWrite(() =>
    change(
      (p) =>
        updateSlide(p, slideId, (s) => ({
          ...s,
          objects: s.objects.map((o) =>
            ids.includes(o.id) && free(o) ? ({ ...o, opacity: v } as SlideObject) : o,
          ),
        })),
      { key, tools },
    ),
  );
}
