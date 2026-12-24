import type { EditorTools018 } from './editorTools018.ts';
import type { KeyPlace } from './editorKeys.ts';

/** A selection shortcut of the canvas (0.18 ES1, ES2). */
export type SelectionShortcut = 'selectAll' | 'group' | 'ungroup';

/**
 * Which selection shortcut a key press on the editor is, if any: Ctrl/Cmd+A selects every object of the slide
 * (`selectAll`), Ctrl/Cmd+G groups the selection and Ctrl/Cmd+Shift+G ungroups it (`groupCmd`). Only on the
 * canvas (in a field Ctrl+A is the field's), not while typing on the canvas, not in a studio, and the group keys
 * not on a read-only deck.
 */
export function selectionShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  ctx: {
    tools: Pick<EditorTools018, 'selectAll' | 'groupCmd'>;
    place: KeyPlace;
    inlineEditing: boolean;
    studio: boolean;
    readOnly: boolean;
  },
): SelectionShortcut | undefined {
  const ctrl = e.ctrlKey || e.metaKey;
  if (!ctrl || e.altKey || ctx.place !== 'canvas' || ctx.inlineEditing || ctx.studio) return undefined;
  const k = e.key.toLowerCase();
  if (k === 'a' && !e.shiftKey && ctx.tools.selectAll) return 'selectAll';
  if (k === 'g' && ctx.tools.groupCmd && !ctx.readOnly) return e.shiftKey ? 'ungroup' : 'group';
  return undefined;
}
