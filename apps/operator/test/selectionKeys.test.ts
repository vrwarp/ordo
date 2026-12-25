/** 0.18 ES1/ES2 shortcuts (selectionKeys.ts) and Ctrl/Cmd+A on the store (`selectAllOnSlide`). */
import { describe, expect, it } from 'vitest';
import { selectAllOnSlide } from '../src/views/editor/actions.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { TOOLS_018_OFF, tools018Of } from '../src/views/editor/editorTools018.ts';
import { lockShortcut, selectionShortcut } from '../src/views/editor/selectionKeys.ts';
import { B, backdrop, deckOf, picture, textBox } from './ed2Fixtures.test-util.ts';

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ key: k, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...mods }) as KeyboardEvent;
const ctx = {
  tools: tools018Of({ selectAll: true, groupCmd: true }),
  place: 'canvas' as const,
  inlineEditing: false,
  studio: false,
  readOnly: false,
};

describe('selection shortcuts', () => {
  it('Ctrl/Cmd+A, Ctrl/Cmd+G, Ctrl/Cmd+Shift+G on the canvas', () => {
    expect(selectionShortcut(key('a'), ctx)).toBe('selectAll');
    expect(selectionShortcut(key('A', { ctrlKey: false, metaKey: true }), ctx)).toBe('selectAll');
    expect(selectionShortcut(key('g'), ctx)).toBe('group');
    expect(selectionShortcut(key('G', { shiftKey: true }), ctx)).toBe('ungroup');
  });
  it('not in a field, while typing, in a studio, without Ctrl; group keys not read-only', () => {
    expect(selectionShortcut(key('a'), { ...ctx, place: 'field' })).toBeUndefined();
    expect(selectionShortcut(key('a'), { ...ctx, inlineEditing: true })).toBeUndefined();
    expect(selectionShortcut(key('a'), { ...ctx, studio: true })).toBeUndefined();
    expect(selectionShortcut(key('a', { ctrlKey: false }), ctx)).toBeUndefined();
    expect(selectionShortcut(key('a'), { ...ctx, readOnly: true })).toBe('selectAll');
    expect(selectionShortcut(key('g'), { ...ctx, readOnly: true })).toBeUndefined();
  });
  it('off: nothing (0.15.0)', () => {
    const off = { ...ctx, tools: TOOLS_018_OFF };
    for (const k of [key('a'), key('g'), key('g', { shiftKey: true })])
      expect(selectionShortcut(k, off)).toBeUndefined();
  });
});

describe('selectAllOnSlide', () => {
  it('selects every selectable object, topmost primary', () => {
    openPresentation(
      deckOf([
        backdrop(),
        textBox('a', B(0, 0, 10, 10)),
        picture('art', B(0, 0, 9, 9), { locked: true }),
        textBox('b', B(5, 5, 10, 10)),
      ]),
    );
    selectSlide('s1');
    selectObjects(['a'], 'a');
    selectAllOnSlide();
    expect(useEditor.getState().objectIds).toEqual(['a', 'b']);
    expect(useEditor.getState().objectId).toBe('b');
  });
});

describe('selection shortcuts are in the editor shortcut list (hot key collisions, d/imp hotkeys.ts)', () => {
  it('every combo selectionShortcut answers, Ctrl or Cmd, is in EDITOR_SHORTCUT_COMBOS', async () => {
    const { EDITOR_SHORTCUT_COMBOS } = await import('../src/views/editor/editorKeys.ts');
    let answered = 0;
    for (const letter of 'abcdefghijklmnopqrstuvwxyz')
      for (const shiftKey of [false, true])
        for (const meta of [false, true]) {
          const e = key(shiftKey ? letter.toUpperCase() : letter, {
            shiftKey,
            ctrlKey: !meta,
            metaKey: meta,
          });
          if (!selectionShortcut(e, ctx)) continue;
          answered++;
          // Cmd is the Mac's Ctrl: the list names both as Ctrl.
          const combo = `Ctrl+${shiftKey ? 'Shift+' : ''}${letter.toUpperCase()}`;
          expect(EDITOR_SHORTCUT_COMBOS, combo).toContain(combo);
        }
    expect(answered).toBe(6);
  });
});

describe('Alt+Shift+L toggles Lock (lockShortcut, follow-up 0.17.0 item 2)', () => {
  const alt = (mods: Partial<KeyboardEvent> = {}) =>
    ({
      code: 'KeyL',
      key: 'L',
      ctrlKey: false,
      metaKey: false,
      shiftKey: true,
      altKey: true,
      ...mods,
    }) as KeyboardEvent;
  const on = { ...ctx, tools: { objectLock: true } };
  it('on the canvas, by its code: the Mac ⌥⇧L event ("Ò") too', () => {
    expect(lockShortcut(alt(), on)).toBe(true);
    expect(lockShortcut(alt({ key: 'Ò' }), on)).toBe(true);
  });
  it('none in a field, a dialog or on a button, while typing, in a studio, on a read-only deck', () => {
    expect(lockShortcut(alt(), { ...on, place: 'field' })).toBe(false);
    expect(lockShortcut(alt(), { ...on, place: 'dialog' })).toBe(false);
    expect(lockShortcut(alt(), { ...on, place: 'control' })).toBe(false);
    expect(lockShortcut(alt(), { ...on, inlineEditing: true })).toBe(false);
    expect(lockShortcut(alt(), { ...on, studio: true })).toBe(false);
    expect(lockShortcut(alt(), { ...on, readOnly: true })).toBe(false);
  });
  it('none with Ctrl or Meta, without Alt or Shift, or another key', () => {
    expect(lockShortcut(alt({ ctrlKey: true }), on)).toBe(false);
    expect(lockShortcut(alt({ metaKey: true }), on)).toBe(false);
    expect(lockShortcut(alt({ altKey: false }), on)).toBe(false);
    expect(lockShortcut(alt({ shiftKey: false }), on)).toBe(false);
    expect(lockShortcut(alt({ code: 'KeyK', key: 'K' }), on)).toBe(false);
  });
  it('off: nothing', () => {
    expect(lockShortcut(alt(), { ...on, tools: { objectLock: false } })).toBe(false);
  });
});
