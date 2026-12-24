import type { ActionId, KeyMap } from '@ordo/domain';

const NAMES: Record<string, string> = {
  ArrowRight: '→',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** A key map entry as printed on a keyboard: `Shift+Digit1` is "Shift+1". */
export function keyLabel(combo: string): string {
  return combo
    .split('+')
    .map((part) => {
      if (part.startsWith('Digit')) return part.slice(5);
      if (part.startsWith('Key')) return part.slice(3);
      if (part.startsWith('Numpad')) return `Num ${part.slice(6)}`;
      return NAMES[part] ?? part;
    })
    .join('+');
}

/** The keys set for an action (Settings → Keyboard), function keys first; those with an argument are left out. */
export function keysOf(map: KeyMap, id: ActionId): string[] {
  const fn = (c: string) => (/(^|\+)F\d+$/.test(c) ? 0 : 1);
  return Object.entries(map)
    .filter(([, a]) => a.id === id && a.arg === undefined)
    .map(([c]) => c)
    .sort((x, y) => fn(x) - fn(y))
    .map(keyLabel);
}

/** The one key to print on an action's button, or undefined when it has none. */
export function keyOf(map: KeyMap, id: ActionId): string | undefined {
  return keysOf(map, id)[0];
}

/** `Clear banner (F3)`, or the bare words when the action has no key. */
export function withKey(text: string, key: string | undefined): string {
  return key ? `${text} (${key})` : text;
}
