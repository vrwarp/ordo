/** What an action works on: a box, or a cell of a table. */
import {
  cellBodyOf,
  cellTextObject,
  type ImageObject,
  type SlideObject,
  setCell,
  type TextObject,
} from '@ordo/domain';
import { change, currentSlide, inlineTarget, type TextTarget, useEditor } from '../editorStore.ts';
import { withObject } from '../ops/index.ts';
import { fitTable } from '../tableFit.ts';

/*
 * The M4 ops wired into the editor store (M4.md): each action applies one op to the open presentation through
 * `change()`, so it is one undo step (200 deep; coalesced with the next one of the same key within 800 ms
 * where a key is given), it marks the draft unsaved and saves with the presentation (`save()`: a PUT with
 * the base rev, 409 and 423 handled there), and it records nothing when the op changes nothing (the ops
 * return their input then). Actions read the open slide and the selection from the store. Like `change()`,
 * they do not check the read-only lock: the panels disable their controls when the presentation is locked.
 *
 * Each item owns its block; add actions to your own block only.
 */

/** The open slide's id, or undefined when nothing is open. */
export function openSlide(): string | undefined {
  const s = useEditor.getState();
  return s.draft ? s.slideId : undefined;
}

/**
 * Apply an object-level op to one object of the open slide. A locked object (PowerPoint art, SmartArt, table
 * grids) is left alone: its text, geometry and picture are read-only (design/27 §11 "Locked objects").
 */
export function onObject(objectId: string, fn: (o: SlideObject) => SlideObject, key?: string): void {
  const slideId = openSlide();
  if (!slideId) return;
  change((p) => withObject(p, slideId, objectId, (o) => (o.locked ? o : fn(o))), key);
}

/** A text op's target: a text object's id, or a `TextTarget` (with `cell`, that cell of a table). */
export type TextTargetArg = string | TextTarget;

/** The target named by `t`. */
export const targetOf = (t: TextTargetArg): TextTarget => (typeof t === 'string' ? { objectId: t } : t);

/**
 * `fn` applied to cell `cell` of table `o` as the cell's text object view (`cellTextObject`) and written back
 * through `setCell` (design/15 "Table editing"): so every text op (typing, a format, paragraph styles, a paste)
 * edits a cell as it edits a text box. A table whose rows are fixed (imported) grows the cell's row by what
 * the edit made its text need more (`tableFit.ts` `fitTable`). `o` itself when it is no table, `fn` changes
 * nothing, or the cell's or the table's bounds refuse the result (`setCell`).
 */
export function editCell(o: SlideObject, cell: number, fn: (t: TextObject) => TextObject): SlideObject {
  if (o.type !== 'shape' || !o.table) return o;
  const view = cellTextObject(o, cell);
  if (!view) return o;
  const next = fn(view);
  return next === view ? o : fitTable(o, setCell(o, cell, cellBodyOf(next)));
}

/** `fn` on the text of `target`: a text object of the open slide, or a table's cell (locked objects left alone). */
export function onText(target: TextTargetArg, fn: (o: TextObject) => TextObject, key?: string): void {
  const { objectId, cell } = targetOf(target);
  if (cell === undefined) onObject(objectId, (o) => (o.type === 'text' ? fn(o) : o), key);
  else onObject(objectId, (o) => editCell(o, cell, fn), key);
}

/** The undo key of an edit of `kind` on a target: per object, and per cell for a table (`cell:<id>:<i>`). */
export function targetKey(kind: string, t: TextTarget): string {
  return t.cell === undefined ? `${kind}:${t.objectId}` : `${kind}:${t.objectId}:${t.cell}`;
}
export const onImage = (objectId: string, fn: (o: ImageObject) => ImageObject, key?: string) =>
  onObject(objectId, (o) => (o.type === 'image' ? fn(o) : o), key);

/**
 * What the canvas edits inline, as the text object the clipboard actions read (a text box, or a table cell's
 * view, `cellTextObject`) with its target; undefined when nothing is edited.
 */
export function inlineText(): { view: TextObject; target: TextTarget } | undefined {
  const t = inlineTarget();
  if (!t) return undefined;
  const o = currentSlide()?.objects.find((x) => x.id === t.objectId);
  if (!o) return undefined;
  if (t.cell === undefined) return o.type === 'text' ? { view: o, target: t } : undefined;
  const view = o.type === 'shape' ? cellTextObject(o, t.cell) : undefined;
  return view ? { view, target: t } : undefined;
}
