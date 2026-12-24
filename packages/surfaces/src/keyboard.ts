import type { ActionId, KeyMap } from '@ordo/domain';
import type { Dispatch } from './types.ts';

type ComboEvent = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Modifier keys pressed alone never form a combo. */
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

/** Normalize a keyboard event to a combo string like `Ctrl+Shift+L`, `Space`, `F2`, `Digit1`, `ArrowRight`. */
export function normalizeCombo(e: ComboEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  // Synthetic or exotic events can lack both fields; bound the length so a map key stays sane.
  let key = String(e.code || e.key || 'Unidentified').slice(0, 32);
  if (/^Key[A-Z]$/.test(key)) key = key.slice(3);
  else if (key === ' ' || key === 'Spacebar') key = 'Space';
  // `+` separates combo parts, so it never appears inside a key name.
  if (key.includes('+')) key = key === '+' ? 'Plus' : key.replace(/\+/g, 'Plus');
  else if (key.length === 1 && /[a-z]/.test(key)) key = key.toUpperCase();
  parts.push(key);
  return parts.join('+');
}

/** True for a bare modifier press (no combo should fire). */
export function isModifierOnly(e: Pick<KeyboardEvent, 'code' | 'key'>): boolean {
  return MODIFIER_CODES.test(String(e.code || e.key || ''));
}

/**
 * Keys that keep firing while held (stepping through slides), rate-limited to `repeatIntervalMs`. Space,
 * PageUp and PageDown fire once per press: a held GO key must not race through the service.
 */
const REPEATABLE = /^Arrow(Left|Right|Up|Down)$/;
/** About 4 steps per second while an arrow key is held. */
export const KEY_REPEAT_INTERVAL_MS = 250;

export type KeyboardOptions = {
  /** Clock for the repeat rate limit (ms). Defaults to `performance.now`. */
  now?: () => number;
  repeatIntervalMs?: number;
  /**
   * True while no key may act (the operator: a modal dialog is open, design/15 "Dialogs"). A blocked key
   * pressed inside a `[data-keys="off"]` element (the dialog) is left alone, default included, so Space or Enter
   * on a dialog's focused button presses it; one pressed elsewhere is kept from its default too when that
   * default would press or scroll a control (Space, Enter, arrows, Page Up/Down, Home, End) or the key is mapped.
   */
  blocked?: () => boolean;
  /**
   * 0.16.0 SO-3: asked for a key the keymap does not map (hot keys of the live item); its action is dispatched
   * like a mapped one. Never asked for a text input, a dialog or while blocked.
   */
  fallback?: (combo: string) => { id: ActionId; arg?: number | string } | null;
  /**
   * Whether a service is live (default: always). While one is, only a field one types in keeps its keys: a
   * checkbox, radio or slider that has the focus because it was just clicked does not, so Space after ticking
   * "Click = GO" is still GO and the arrows after the Size slider still step (the control keeps its value: the key's
   * default is prevented). With no service live those controls keep their own keys, so Settings works by keyboard.
   */
  live?: () => boolean;
};

/** Input types nothing is typed into. */
const NOT_TYPED = /^(checkbox|radio|range|button|submit|reset|image|color|file)$/;

/**
 * Whether the focused element keeps the keys to itself: a field one types in (an input of a typed kind, a
 * textarea, editable text) and a list (its arrows choose, Space opens it); with no service live, a checkbox, radio
 * or slider too. A button never does.
 */
function keepsKeys(t: HTMLElement, live: boolean): boolean {
  if (t.isContentEditable) return true;
  const tag = t.tagName ?? '';
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = String((t as HTMLInputElement).type ?? 'text').toLowerCase();
  return !NOT_TYPED.test(type) || (!live && !/^(button|submit|reset|image)$/.test(type));
}

/** Keys whose browser default presses or scrolls the focused control: kept from the page behind a modal. */
const BEHIND_MODAL = /^(Space|Enter|NumpadEnter|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End)$/;

/**
 * Keyboard driver: keydown on window, no debounce; ignores events from text inputs and lists (`keepsKeys`), and
 * while `blocked()` acts on none (a key that reached the page behind a modal is also kept from its browser default).
 */
export class KeyboardDriver {
  private handler = (e: Event) => this.onKey(e as KeyboardEvent);
  private now: () => number;
  private repeatIntervalMs: number;
  private lastRepeatAt = Number.NEGATIVE_INFINITY;
  private map: KeyMap;
  private dispatch: Dispatch;
  private blocked?: () => boolean;
  private fallback?: KeyboardOptions['fallback'];
  private live?: () => boolean;
  constructor(map: KeyMap, dispatch: Dispatch, opts: KeyboardOptions = {}) {
    this.map = map;
    this.dispatch = dispatch;
    this.blocked = opts.blocked;
    this.fallback = opts.fallback;
    this.live = opts.live;
    this.now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.repeatIntervalMs = opts.repeatIntervalMs ?? KEY_REPEAT_INTERVAL_MS;
  }
  setMap(map: KeyMap): void {
    this.map = map;
  }
  attach(target: Window = window): void {
    target.addEventListener('keydown', this.handler);
  }
  detach(target: Window = window): void {
    target.removeEventListener('keydown', this.handler);
  }
  private onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing) return;
    const t = e.target as HTMLElement | null;
    const keysOff = !!t && typeof t.closest === 'function' && !!t.closest('[data-keys="off"]');
    if (this.blocked?.()) {
      // A modal dialog is open: no live key acts. A key pressed in it is its own (its focused button takes
      // Space and Enter); one that reaches the page behind it (the focus outside the dialog) does nothing at
      // all, its browser default included: Space or Enter would press, and an arrow scroll, whatever control
      // behind the dialog has the focus (Clear all, a slide).
      if (!keysOff && (BEHIND_MODAL.test(e.code) || this.map[normalizeCombo(e)])) e.preventDefault();
      return;
    }
    if (t && (keysOff || keepsKeys(t, this.live?.() ?? true))) return;
    if (isModifierOnly(e)) return;
    const combo = normalizeCombo(e);
    const a = this.map[combo] ?? (e.repeat ? undefined : this.fallback?.(combo));
    if (!a) return;
    if (e.repeat) {
      if (!REPEATABLE.test(e.code)) {
        e.preventDefault(); // still ours: keep the page from scrolling on a held Space
        return;
      }
      const now = this.now();
      if (now - this.lastRepeatAt < this.repeatIntervalMs) {
        e.preventDefault();
        return;
      }
      this.lastRepeatAt = now;
    } else {
      this.lastRepeatAt = this.now();
    }
    e.preventDefault();
    this.dispatch(a.arg === undefined ? { id: a.id } : { id: a.id, arg: a.arg }, 'keyboard');
  }
}
