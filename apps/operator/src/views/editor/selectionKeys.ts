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

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): whether a key press is Alt+Shift+L (⌥⇧L on a Mac, Canva's Lock), which
 * toggles Lock on the selection (`lockToggleOf`). Read by `code`, as Alt+N is: on a Mac ⌥⇧L types "Ò", so `key` says
 * nothing. Only on the canvas, not while typing on it, not in a studio, not on a read-only deck, and not with Ctrl or
 * Cmd held.
 */
export function lockShortcut(
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  ctx: {
    tools: Pick<EditorTools018, 'objectLock'>;
    place: KeyPlace;
    inlineEditing: boolean;
    studio: boolean;
    readOnly: boolean;
  },
): boolean {
  if (!ctx.tools.objectLock || e.code !== 'KeyL' || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey)
    return false;
  return ctx.place === 'canvas' && !ctx.inlineEditing && !ctx.studio && !ctx.readOnly;
}
