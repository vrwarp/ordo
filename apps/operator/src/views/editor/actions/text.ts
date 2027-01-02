/** Text: typing, a selection's format, sizes and overflow. */
import { TEXT_OVERFLOW_KEYS, type TextObject, type TextOverflow, withTextOverflow } from '@ordo/domain';
import {
  change,
  currentSlide,
  selectObject,
  startInlineEditing,
  type TextTarget,
  useEditor,
} from '../editorStore.ts';
import { listKey } from '../autoList.ts';
import { isLocked } from '../ops/group.ts';
import { userLockOf } from '../ops/userLock.ts';
import {
  editText,
  formatRange,
  type ParaPatch,
  refitText,
  resizeRange,
  type RunPatch,
  runOverrides,
  setCellsStyle,
  setParas,
  withoutBullets,
  type TableRange,
  targetCellIndices,
  textOnSlide,
  withSlide,
} from '../ops/index.ts';
import { fitTable } from '../tableFit.ts';
import { onObject, onText, openSlide, targetKey, targetOf, type TextTargetArg } from './target.ts';

// ---- A: text ops -------------------------------------------------------------------------------------

/**
 * The textarea's edit of a text object or a table's cell (typing coalesces per object, and per cell:
 * `cell:<id>:<i>`).
 */
export function typeText(target: TextTargetArg, next: string, caret?: number): void {
  const t = targetOf(target);
  onText(
    t,
    (o) => editText(o, next, caret),
    t.cell === undefined ? targetKey('text', t) : targetKey('cell', t),
  );
}

/**
 * A format op on a text object of the open slide (locked objects left alone). On the lyric object of a
 * presentation with a theme it also marks the theme override paths `overrides` on the slide (`runs.color`,
 * `runs.sizeScale`, ...: ops/text.ts `runOverrides`), so the next theme keeps what the volunteer formatted
 * (design/27 §11 "Themes"), as the Object panel marks `style.*` for the box style.
 */
function onFormat(
  target: TextTargetArg,
  fn: (o: TextObject) => TextObject,
  overrides: string[],
  key?: string,
) {
  const t = targetOf(target);
  // A table is never the lyric box: a cell marks no theme override.
  if (t.cell !== undefined) return onText(t, fn, key);
  const slideId = openSlide();
  if (!slideId) return;
  change(
    (p) => withSlide(p, slideId, (s) => textOnSlide(s, t.objectId, fn, p.themeId ? overrides : [])),
    key,
  );
}

/** The run fields a colour square, a slider or repeated clicks change: their changes coalesce per selection. */
const COALESCED_RUN_FIELDS: readonly string[] = ['color', 'highlight', 'sizeScale'];

/**
 * Format the selection `[start, end)` of a text object or a table's cell. Writes of the same `key` (a slider's drag over
 * the selection, ed1 EO-7) coalesce into one undo step; without one, those of a field in `COALESCED_RUN_FIELDS`.
 */
export function formatSelection(
  target: TextTargetArg,
  start: number,
  end: number,
  patch: RunPatch,
  undoKey?: string,
): void {
  const fields = Object.keys(patch);
  const key =
    undoKey ??
    (fields.length === 1 && COALESCED_RUN_FIELDS.includes(fields[0]!)
      ? `${targetKey('run', targetOf(target))}:${fields[0]}:${start}-${end}`
      : undefined);
  onFormat(target, (o) => formatRange(o, start, end, patch), runOverrides(patch), key);
}

/** Size − / + on a selection of several sizes: scale them all (repeated clicks coalesce). */
export function resizeSelection(target: TextTargetArg, start: number, end: number, factor: number): void {
  onFormat(
    target,
    (o) => resizeRange(o, start, end, factor),
    runOverrides({ sizeScale: factor }),
    targetKey('size', targetOf(target)),
  );
}

/**
 * The box style of a table's cell (or selected cell range when `range` is given): `fn` of each cell view's
 * style, written to the cell's style entry. `key` coalesces repeated changes of one field into one step.
 */
export function setCellStyle(
  target: TextTarget,
  fn: (s: TextObject['style']) => TextObject['style'],
  key?: string,
  range?: TableRange,
) {
  const st = useEditor.getState();
  const activeRange = range ?? (st.objectId === target.objectId ? st.cellRange : undefined);
  if (activeRange) {
    onObject(
      target.objectId,
      (o) => {
        if (o.type !== 'shape' || !o.table) return o;
        const cells = targetCellIndices(o.table, target.cell, activeRange);
        const next = setCellsStyle(o, cells, fn);
        return next === o ? o : fitTable(o, next);
      },
      key ? `style:${target.objectId}:range:${key}` : undefined,
    );
    return;
  }
  if (target.cell === undefined) return;
  onText(
    target,
    (o) => {
      const style = fn(o.style);
      return style === o.style ? o : { ...o, style };
    },
    key ? `style:${target.objectId}:${target.cell}:${key}` : undefined,
  );
}

/**
 * The paragraph strip: style the paragraphs the selection touches. `key` coalesces a field changed step by
 * step (a number field's arrows), e.g. `spaceBeforePx`.
 */
export function setParagraphs(
  target: TextTargetArg,
  start: number,
  end: number,
  patch: ParaPatch,
  key?: string,
): void {
  const t = targetOf(target);
  onText(t, (o) => setParas(o, start, end, patch), key ? `${targetKey('paras', t)}:${key}` : undefined);
}

/** No bullets or numbers for the paragraphs text[start, end] touches (`withoutBullets`): one undo step. */
export function removeBullets(target: TextTargetArg, start: number, end: number): void {
  onText(targetOf(target), (o) => withoutBullets(o, start, end));
}

/** `fn` on several text boxes of the open slide as one undo step (locked ones left alone). */
function onTexts(objectIds: readonly string[], fn: (o: TextObject) => TextObject, overrides: string[] = []) {
  const slideId = openSlide();
  if (!slideId || useEditor.getState().liveLocked) return;
  change((p) =>
    withSlide(p, slideId, (s) =>
      objectIds.reduce((x, id) => textOnSlide(x, id, fn, p.themeId ? overrides : []), s),
    ),
  );
}

/**
 * Tab (Shift+Tab, `back`) while a text box is typed in on the canvas: the slide's next (previous) box that can be
 * typed in is, in the order of the stack as in PowerPoint and from the last one the first again. The caret is after
 * its words, so that nothing written is replaced. The only box stays the one typed in: the keys never leave the slide
 * while its caret blinks. In a list (`lists`, Decks) Tab is the list's. Whether a text box was typed in.
 */
export function tabTyping(back: boolean, lists: boolean): boolean {
  const { inlineEditingId: id, inlineEditingCell, textRange } = useEditor.getState();
  const objects = currentSlide()?.objects ?? [];
  const here = objects.find((o) => o.id === id);
  if (here?.type !== 'text' || inlineEditingCell !== undefined) return false;
  const point = lists ? listKey(here, 'Tab', back, textRange.start, textRange.end) : undefined;
  if (point) {
    if (point !== here) onText(here.id, () => point);
    return true;
  }
  const boxes = objects.filter(
    (o) => o === here || (o.type === 'text' && !isLocked(o) && userLockOf(o) !== 'all'),
  );
  const next = boxes.at((boxes.indexOf(here) + (back ? -1 : 1)) % boxes.length);
  if (next?.type !== 'text' || next === here) return true;
  const end = next.text.length;
  selectObject(next.id);
  startInlineEditing(next.id, { start: end, end });
  return true;
}

/** 'Re-fit text', on one box or on every one selected. */
export function refit(...objectIds: string[]): void {
  onTexts(objectIds, refitText);
}

/** 'Text overflow': the choice set on every box of `objectIds`, one undo step a pick, a themed lyric box's own. */
export function setTextOverflow(objectIds: readonly string[], v: TextOverflow): void {
  onTexts(
    objectIds,
    (o) => {
      const style = withTextOverflow(o.style, v);
      return style === o.style ? o : { ...o, style };
    },
    TEXT_OVERFLOW_KEYS.map((k) => `style.${k}`),
  );
}
