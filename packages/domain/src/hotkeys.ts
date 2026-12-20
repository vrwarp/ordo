/**
 * 0.16.0 SO-3: ProPresenter hot keys during a service (`HOTKEYS_ON`). A hot key kept on a slide or section acts
 * only when the operator's keymap does not bind it, it is not a reserved operator key and not an editor shortcut;
 * an unusable one stays in the data (round trip) and the import says once that it does nothing.
 */
import type { KeyMap } from './schemas.ts';

/** Operator keys a hot key may never take, bound or not (navigation, clears, function keys, slide digits). */
export const RESERVED_OPERATOR_KEYS: ReadonlySet<string> = new Set([
  'Space',
  'Enter',
  'NumpadEnter',
  'Escape',
  'Tab',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Delete',
  'Backspace',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `Digit${i + 1}`),
]);

/**
 * The editor's shortcut combos (apps/operator `views/editor/editorKeys.ts` re-exports this list; d-ed1/d-ed2 add
 * theirs here at integration): a hot key never shadows one, even though the keyboard driver is off in the editor.
 */
export const EDITOR_SHORTCUT_COMBOS: readonly string[] = [
  'Ctrl+Z',
  'Ctrl+Shift+Z',
  'Ctrl+Y',
  'Ctrl+C',
  'Ctrl+V',
  'Ctrl+X',
  'Ctrl+A',
  'Ctrl+D',
  'Ctrl+G',
  'Ctrl+Shift+G',
  'Ctrl+B',
  'Ctrl+I',
  'Ctrl+U',
  'Ctrl+S',
  // Find & replace, paste as plain text (the text field and the canvas), the speaker notes dock.
  'Ctrl+F',
  'Ctrl+Shift+V',
  'Alt+N',
  'Delete',
  'Backspace',
  'Tab',
  'Shift+Tab',
];

/** Whether a hot key may act during a service with this keymap. */
export function usableHotKey(
  combo: string | undefined,
  keymap: KeyMap,
  editor: readonly string[] = EDITOR_SHORTCUT_COMBOS,
): boolean {
  if (!combo) return false;
  if (Object.hasOwn(keymap, combo)) return false;
  if (RESERVED_OPERATOR_KEYS.has(combo)) return false;
  return !editor.includes(combo);
}

/** A ProPresenter `HotKey.KeyCode` name as an operator combo (letters, digits, F-keys), or undefined (unsupported). */
export function pro7KeyCombo(code: unknown): string | undefined {
  if (typeof code !== 'string') return undefined;
  let m = /^KEY_CODE_ANSI_([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^KEY_CODE_ANSI_([0-9])$/.exec(code);
  if (m) return `Digit${m[1]}`;
  m = /^KEY_CODE_ANSI_KEYPAD_([0-9])$/.exec(code);
  if (m) return `Numpad${m[1]}`;
  m = /^KEY_CODE_F([0-9]{1,2})$/.exec(code);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 20) return `F${m[1]}`;
  return undefined;
}
