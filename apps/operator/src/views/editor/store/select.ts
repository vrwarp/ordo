import { currentSlide, EMPTY_TEXT_RANGE, firstSlideId, NO_PREVIEW, slideInEdit, useEditor } from './state.ts';
import { syncActiveToSessions } from './sessions.ts';
import type { TableRange } from '../ops/table.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { getSlide } from '../ops.ts';
import { leaveSlide } from '../../../state/slideLocks.ts';
import { closeStaleChartGrid } from './chartGrid.ts';
import { fixedBackground } from '../ops/userLock.ts';

/*
 * What is selected (part of the editor's store, editorStore.ts).
 */

/**
 * Select cell `cell` of table `objectId` (the table alone becomes the selection), or with `undefined` the
 * whole table. A new cell starts with an empty text selection; editing another target on the canvas stops.
 */
export function selectCell(objectId: string, cell: number | undefined): void {
  useEditor.setState((s) => {
    const sameCell = s.objectId === objectId && s.cell === cell && !s.cellRange;
    const editing = s.inlineEditingId === objectId && s.inlineEditingCell === cell && cell !== undefined;
    return {
      objectId,
      objectIds: [objectId],
      cell,
      cellRange: undefined,
      inlineEditingId: editing ? s.inlineEditingId : undefined,
      inlineEditingCell: editing ? s.inlineEditingCell : undefined,
      textRange: sameCell ? s.textRange : EMPTY_TEXT_RANGE,
    };
  });
  syncActiveToSessions();
}

/**
 * Select a rectangular cell range of table `objectId`, keeping `anchorCell` as the primary `cell`.
 * Stops inline editing since multi-cell operations act on the range as a whole.
 */
export function selectCellRange(objectId: string, anchorCell: number, range: TableRange): void {
  useEditor.setState({
    objectId,
    objectIds: [objectId],
    cell: anchorCell,
    cellRange: range,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
  });
  syncActiveToSessions();
}

/** The selection after the draft changed under it (undo, redo, a session restored): what is still there and selectable. */
export function fixSelection(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft) return;
  const slide = slideInEdit(s.draft, s.slideId, s.shapeWords);
  if (!slide) {
    useEditor.setState({
      slideId: firstSlideId(s.draft),
      objectId: undefined,
      objectIds: [],
      cell: undefined,
      cellRange: undefined,
      inlineEditingId: undefined,
      inlineEditingCell: undefined,
    });
    return;
  }
  // A state set with `objectId` alone (older callers) selects that one object.
  const sel = s.objectIds.length ? s.objectIds : s.objectId ? [s.objectId] : [];
  const ids = selectable(
    sel.filter((id) => slide.objects.some((o) => o.id === id)),
    tools,
  );
  const primary = s.objectId && ids.includes(s.objectId) ? s.objectId : ids[0];
  if (primary !== s.objectId || ids.length !== s.objectIds.length)
    useEditor.setState({ objectId: primary, objectIds: [...ids] });
  // A cell an undo took away (a row or column inserted, then undone) is no longer selected nor edited.
  const hasCell = (id: string | undefined, i: number | undefined) => {
    const o = id === undefined || i === undefined ? undefined : slide.objects.find((x) => x.id === id);
    return o?.type === 'shape' && !!o.table && i! < o.table.cells.length;
  };
  const st = useEditor.getState();
  if (st.cell !== undefined && !hasCell(st.objectId, st.cell))
    useEditor.setState({ cell: undefined, cellRange: undefined });
  else if (st.cellRange) {
    const o = st.objectId ? slide.objects.find((x) => x.id === st.objectId) : undefined;
    if (
      o?.type !== 'shape' ||
      !o.table ||
      st.cellRange.r1 >= o.table.rows.length ||
      st.cellRange.c1 >= o.table.cols.length
    ) {
      useEditor.setState({ cellRange: undefined });
    }
  }
  if (st.inlineEditingCell !== undefined && !hasCell(st.inlineEditingId, st.inlineEditingCell))
    useEditor.setState({ inlineEditingId: undefined, inlineEditingCell: undefined });
  // Nor is a box that is gone typed in: the keys are the slide's again.
  if (st.inlineEditingId && !slide.objects.some((o) => o.id === st.inlineEditingId))
    useEditor.setState({ inlineEditingId: undefined, inlineEditingCell: undefined });
}

export function selectSlide(slideId: string | undefined): void {
  leaveSlide(slideId);
  const was = useEditor.getState();
  const stays =
    !!was.songEdit && !!was.draft && getSlide(was.draft, slideId)?.song?.part === was.songEdit.part;
  useEditor.setState({
    ...NO_PREVIEW(was),
    ...(stays ? {} : { songEdit: undefined }),
    slideId,
    objectId: undefined,
    objectIds: [],
    cell: undefined,
    cellRange: undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: EMPTY_TEXT_RANGE,
  });
  closeStaleChartGrid();
  syncActiveToSessions();
}

/** The switches the selection filter reads (follow-up 0.17.0 item 1): BG_FIXED_ON, and OBJECT_LOCK_ON for an unlocked one. */
export type SelectTools = Pick<EditorTools018, 'bgFixed' | 'objectLock'>;

/**
 * The selection filter (follow-up 0.17.0 item 1, `BG_FIXED_ON`): `ids` without the fixed backgrounds of the open slide
 * (`fixedBackground`), which no path selects: a click, Alt-click, box select or select all, a restore. The one place
 * every selection of the store goes through (`selectObjects`, `selectObject`, `fixSelection`). Off: `ids` itself.
 */
function selectable(ids: readonly string[], tools: SelectTools): readonly string[] {
  if (!tools.bgFixed || !ids.length) return ids;
  const slide = currentSlide();
  if (!slide) return ids;
  const fixed = new Set(slide.objects.filter((o) => fixedBackground(o, tools)).map((o) => o.id));
  return fixed.size ? ids.filter((id) => !fixed.has(id)) : ids;
}

/**
 * Select one object (or none): it is the whole selection. The object already selected keeps its cell. A fixed
 * background selects nothing (`selectable`).
 */
export function selectObject(objectId: string | undefined, tools: SelectTools = tools018Of()): void {
  if (objectId !== undefined && !selectable([objectId], tools).length) objectId = undefined;
  useEditor.setState((s) => {
    const sameObj = !!objectId && objectId === s.objectId;
    const editing = !!objectId && objectId === s.inlineEditingId;
    return {
      ...NO_PREVIEW(s),
      objectId,
      objectIds: objectId ? [objectId] : [],
      cell: sameObj ? s.cell : undefined,
      cellRange: sameObj ? s.cellRange : undefined,
      inlineEditingId: editing ? s.inlineEditingId : undefined,
      inlineEditingCell: editing ? s.inlineEditingCell : undefined,
      textRange: sameObj ? s.textRange : EMPTY_TEXT_RANGE,
    };
  });
  syncActiveToSessions();
}

/**
 * Select several objects (a group, design/27 §11 item 5): `ids` kept in the open slide's z order, `primary`
 * (default: the first of `ids`) the one the Object panel edits. Ids not on the open slide are left out, and so are
 * its fixed backgrounds (`selectable`, follow-up 0.17.0 item 1).
 */
export function selectObjects(
  ids: readonly string[],
  primary?: string,
  tools: SelectTools = tools018Of(),
): void {
  ids = selectable(ids, tools);
  const slide = currentSlide();
  const want = new Set(ids);
  const ordered = slide ? slide.objects.filter((o) => want.has(o.id)).map((o) => o.id) : [];
  const first = primary && ordered.includes(primary) ? primary : ids.find((id) => ordered.includes(id));
  useEditor.setState((s) => ({
    ...NO_PREVIEW(s),
    objectId: first,
    objectIds: ordered,
    cell: ordered.length === 1 && first === s.objectId ? s.cell : undefined,
    cellRange: ordered.length === 1 && first === s.objectId ? s.cellRange : undefined,
    inlineEditingId: undefined,
    inlineEditingCell: undefined,
    textRange: first && first === s.objectId ? s.textRange : EMPTY_TEXT_RANGE,
  }));
  syncActiveToSessions();
}
