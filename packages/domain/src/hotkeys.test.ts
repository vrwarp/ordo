import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYMAP } from './defaults.ts';
import { EDITOR_SHORTCUT_COMBOS, pro7KeyCombo, RESERVED_OPERATOR_KEYS, usableHotKey } from './hotkeys.ts';
import { HotKey } from './schemas.ts';

describe('usableHotKey (0.16.0 SO-3)', () => {
  it('rejects every default keymap combo, every reserved key and every editor shortcut', () => {
    for (const k of Object.keys(DEFAULT_KEYMAP)) expect(usableHotKey(k, DEFAULT_KEYMAP), k).toBe(false);
    for (const k of RESERVED_OPERATOR_KEYS) expect(usableHotKey(k, {}), k).toBe(false);
    for (const k of EDITOR_SHORTCUT_COMBOS) expect(usableHotKey(k, {}), k).toBe(false);
  });
  it('the editor’s Find (Ctrl+F), plain paste (Ctrl+Shift+V) and notes dock (Alt+N) are editor shortcuts: no hot key takes them', () => {
    for (const k of ['Ctrl+F', 'Ctrl+Shift+V', 'Alt+N']) {
      expect(EDITOR_SHORTCUT_COMBOS, k).toContain(k);
      expect(usableHotKey(k, {}), k).toBe(false);
    }
  });
  it('accepts A-Z not in the keymap; a user binding V makes V unusable', () => {
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') expect(usableHotKey(c, DEFAULT_KEYMAP), c).toBe(true);
    expect(usableHotKey('V', { ...DEFAULT_KEYMAP, V: { id: 'logo' } })).toBe(false);
    expect(usableHotKey(undefined, {})).toBe(false);
  });
  it('usable ∩ keymap = ∅ over random keymaps', () => {
    const combo = fc.constantFrom('A', 'B', 'V', 'Q', 'Digit0', 'F13', 'Ctrl+Q', 'Shift+K', 'Numpad4');
    fc.assert(
      fc.property(fc.uniqueArray(combo), fc.array(combo), (bound, probes) => {
        const map = Object.fromEntries(bound.map((b) => [b, { id: 'logo' as const }]));
        for (const p of probes) if (usableHotKey(p, map)) expect(Object.hasOwn(map, p)).toBe(false);
      }),
    );
  });
});

describe('pro7KeyCombo', () => {
  it('maps ANSI letters, digits, keypad digits and F-keys; others are unsupported', () => {
    expect(pro7KeyCombo('KEY_CODE_ANSI_A')).toBe('A');
    expect(pro7KeyCombo('KEY_CODE_ANSI_7')).toBe('Digit7');
    expect(pro7KeyCombo('KEY_CODE_ANSI_KEYPAD_2')).toBe('Numpad2');
    expect(pro7KeyCombo('KEY_CODE_F12')).toBe('F12');
    expect(pro7KeyCombo('KEY_CODE_SPACE')).toBeUndefined();
    expect(pro7KeyCombo('KEY_CODE_UNKNOWN')).toBeUndefined();
    expect(pro7KeyCombo(3)).toBeUndefined();
  });
  it('every mapped combo is a valid stored HotKey', () => {
    for (const c of ['A', 'Digit7', 'Numpad2', 'F12', 'F20']) expect(HotKey.parse(c)).toBe(c);
  });
});
