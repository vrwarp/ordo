/** 0.18 ES1: the canvas side of box select (marquee.ts), off = a press on empty space clears. */
import { describe, expect, it } from 'vitest';
import {
  backgroundPress,
  MARQUEE_MOUSE_PX,
  MARQUEE_TOUCH_PX,
  type MarqueeDrag,
  marqueeBox,
  marqueeRectAttrs,
  marqueeRelease,
} from '../src/views/editor/marquee.ts';
import { B, textBox } from './ed2Fixtures.test-util.ts';

const drag = (dx: number, dy: number, touch = false, shift = false): MarqueeDrag => ({
  start: { x: 20, y: 20 },
  now: { x: 20 + dx, y: 20 + dy },
  touch,
  shift,
});
const objs = [textBox('a', B(100, 100, 100, 100)), textBox('b', B(300, 100, 100, 100))];

describe('box select on the canvas', () => {
  it('off, or while typing, or with a second finger: a press clears (0.15.0)', () => {
    expect(backgroundPress(false, { inlineEditing: false, touches: 1 })).toBe('clear');
    expect(backgroundPress(true, { inlineEditing: true, touches: 1 })).toBe('clear');
    expect(backgroundPress(true, { inlineEditing: false, touches: 2 })).toBe('clear');
    expect(backgroundPress(true, { inlineEditing: false, touches: 0 })).toBe('marquee');
  });
  it('starts past 4 px with a mouse, 10 px under a finger', () => {
    expect(marqueeBox(drag(MARQUEE_MOUSE_PX, 0), 1)).toBeUndefined();
    expect(marqueeBox(drag(MARQUEE_MOUSE_PX + 1, 0), 1)).toBeDefined();
    expect(marqueeBox(drag(MARQUEE_TOUCH_PX, 0, true), 1)).toBeUndefined();
    expect(marqueeBox(drag(MARQUEE_TOUCH_PX + 1, 0, true), 1)).toBeDefined();
  });
  it('maps stage px to slide units', () => {
    expect(marqueeBox(drag(200, 100), 0.5)).toEqual({ x0: 40, y0: 40, x1: 440, y1: 240 });
    expect(marqueeRectAttrs({ x0: 50, y0: 60, x1: 10, y1: 20 })).toEqual({
      x: 10,
      y: 20,
      width: 40,
      height: 40,
    });
  });
  it('a release selects what is inside; a press without a drag clears, or keeps with Shift', () => {
    const sel = { ids: ['a'], primary: 'a' };
    // Scale 0.5: the drag from (20,20) to (240,120) is slide (40,40)-(480,240).
    expect(marqueeRelease(objs, drag(220, 100), 0.5, sel)).toEqual({
      select: { ids: ['a', 'b'], primary: 'b' },
    });
    expect(marqueeRelease(objs, drag(2, 2), 0.5, sel)).toBe('clear');
    expect(marqueeRelease(objs, drag(2, 2, false, true), 0.5, sel)).toBe('keep');
  });
});
