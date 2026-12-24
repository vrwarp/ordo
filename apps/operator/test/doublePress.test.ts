/** A double-click on the canvas is two presses on it with nothing pressed between them (doublePress.ts). */
import { describe, expect, it } from 'vitest';
import { doublePress } from '../src/views/editor/doublePress.ts';

describe('a double-click on the canvas', () => {
  it('two presses on the canvas are one', () => {
    const d = doublePress();
    d.press(true);
    d.press(true);
    expect(d.isDouble()).toBe(true);
  });
  it('a press elsewhere between them parts them (a cell, Split cell…, Undo, the cell)', () => {
    const d = doublePress();
    d.press(true);
    d.press(false);
    d.press(false);
    d.press(true);
    expect(d.isDouble()).toBe(false);
    // The next press on the canvas pairs with that one again.
    d.press(true);
    expect(d.isDouble()).toBe(true);
  });
  it('a press elsewhere before the first one does not part them', () => {
    const d = doublePress();
    d.press(false);
    d.press(true);
    d.press(true);
    expect(d.isDouble()).toBe(true);
  });
});
