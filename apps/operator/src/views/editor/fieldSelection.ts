import { flushSync } from 'react-dom';

/** The Object panel's text field (`ObjectPanel` TextSection, `id="ordo-text-editor"`). */
export const TEXT_FIELD_ID = 'ordo-text-editor';

/**
 * Put a range back on the text field after the editor changed its value itself (an undo, a redo, a cut or a
 * paste it handled), and return the range as set (cut to the new text), or undefined without the field.
 *
 * React's render of the new value moves the field's caret to the end, so the range is set again after that
 * render; it is set in the same task, with the render committed first (`flushSync`), never a frame later. A
 * restore scheduled for the next frame overwrote any selection made in between: the next click, Shift+End,
 * or keys typed within the frame, whose typing then went to the old place (the editor-keys e2e flake).
 */
export function restoreFieldSelection(range: {
  start: number;
  end: number;
}): { start: number; end: number } | undefined {
  flushSync(() => {});
  const f = typeof document === 'undefined' ? null : document.getElementById(TEXT_FIELD_ID);
  const area = f as HTMLTextAreaElement | null;
  if (!area || typeof area.setSelectionRange !== 'function' || typeof area.value !== 'string')
    return undefined;
  const n = area.value.length;
  const r = { start: Math.max(0, Math.min(range.start, n)), end: Math.max(0, Math.min(range.end, n)) };
  area.setSelectionRange(r.start, r.end);
  return r;
}

/** What a field lays its lines out by: the copy in `showCaret` has to break them at the same places. */
const LINES = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'line-height',
  'padding',
  'tab-size',
  'text-align',
  'word-spacing',
] as const;

/** How far to scroll a field so that a line of it is seen whole: not at all if it is, else the line to the middle. */
export function scrollForLine(
  line: { top: number; height: number },
  field: { scrollTop: number; clientHeight: number },
): number {
  const { scrollTop, clientHeight } = field;
  if (line.top >= scrollTop && line.top + line.height <= scrollTop + clientHeight) return scrollTop;
  return Math.max(0, line.top - (clientHeight - line.height) / 2);
}

/**
 * Scroll a text field to its caret. A browser does so for a key that is pressed, and not for a selection that is set.
 * It tells nobody where the caret is, so the text before it is laid out once more, out of sight.
 */
export function showCaret(field: HTMLTextAreaElement): void {
  if (field.scrollHeight <= field.clientHeight) return;
  const at = field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd;
  const css = getComputedStyle(field);
  const copy = document.createElement('div');
  for (const k of LINES) copy.style.setProperty(k, css.getPropertyValue(k));
  copy.style.cssText += `;position:fixed;top:0;left:0;visibility:hidden;box-sizing:border-box;width:${field.clientWidth}px;white-space:pre-wrap;overflow-wrap:break-word`;
  copy.dir = css.direction;
  copy.append(field.value.slice(0, at));
  const caret = document.createElement('span');
  // The rest of the word comes along: it may not fit on the line, and takes the caret to the next one.
  caret.textContent = /^\S*/.exec(field.value.slice(at))![0] || '\u200b';
  copy.append(caret);
  document.body.append(copy);
  const r = caret.getClientRects()[0];
  const top = copy.getBoundingClientRect().top;
  copy.remove();
  if (!r) return;
  const height = Math.max(Number.parseFloat(css.lineHeight) || 0, r.height);
  field.scrollTop = scrollForLine({ top: r.top - top - (height - r.height) / 2, height }, field);
}
