import { type EditorState, type TextTarget, useEditor } from './state.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { userLockOf } from '../ops/userLock.ts';

/*
 * Typing on the canvas (part of the editor's store, editorStore.ts).
 */

export function setTextRange(range: { start: number; end: number; caret?: number; panel?: boolean }): void {
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.max(start, Math.max(range.start, range.end));
  const caret = range.caret !== undefined ? Math.max(start, Math.min(end, range.caret)) : end;
  const cur = useEditor.getState().textRange;
  const panel = !!range.panel;
  if (cur.start === start && cur.end === end && cur.caret === caret && !!cur.panel === panel) return;
  useEditor.setState({ textRange: { start, end, caret, ...(panel ? { panel } : {}) } });
}

/**
 * The words whose paragraphs a control changes: the selected ones, or those at the caret; all of them when the box itself
 * is selected (the panel says "Whole box"), whatever caret the last typing left.
 */
export function paragraphRange(
  s: Pick<EditorState, 'textRange' | 'inlineEditingId'>,
  text: string,
): { start: number; end: number } {
  const { start, end, panel } = s.textRange;
  if (start === end && !s.inlineEditingId && !panel) return { start: 0, end: text.length };
  return { start: Math.min(start, text.length), end: Math.min(end, text.length) };
}

/**
 * Start editing on the canvas: a text object, or with `cell` that cell of a table (which becomes the selected
 * cell), with the selection `range` (else the one kept).
 */
export function startInlineEditing(
  objectId: string,
  range?: { start: number; end: number; caret?: number },
  cell?: number,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): void {
  // Follow-up 0.17.0 item 2: a Lock is not typed in (Enter, a double-click or a cell's edit start nothing).
  if (tools.objectLock) {
    const cur = useEditor.getState();
    const slide = cur.draft?.sections.flatMap((sec) => sec.slides).find((x) => x.id === cur.slideId);
    const o = slide?.objects.find((x) => x.id === objectId);
    if (o && userLockOf(o, tools) === 'all') return;
  }
  const at =
    cell === undefined
      ? { inlineEditingCell: undefined, cellRange: undefined }
      : { inlineEditingCell: cell, cell, cellRange: undefined };
  if (range) {
    const start = Math.max(0, Math.min(range.start, range.end));
    const end = Math.max(start, Math.max(range.start, range.end));
    const caret = range.caret !== undefined ? Math.max(start, Math.min(end, range.caret)) : end;
    useEditor.setState({ inlineEditingId: objectId, ...at, textRange: { start, end, caret } });
  } else {
    useEditor.setState({ inlineEditingId: objectId, ...at });
  }
}

export function stopInlineEditing(): void {
  useEditor.setState({ inlineEditingId: undefined, inlineEditingCell: undefined });
}

/** What the canvas edits inline: a text object, or a table's cell; undefined when nothing is edited. */
export function inlineTarget(s: EditorState = useEditor.getState()): TextTarget | undefined {
  if (!s.inlineEditingId) return undefined;
  return s.inlineEditingCell === undefined
    ? { objectId: s.inlineEditingId }
    : { objectId: s.inlineEditingId, cell: s.inlineEditingCell };
}
