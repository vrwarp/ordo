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
  objectHit,
} from '../src/views/editor/marquee.ts';
import { B, backdrop, picture, textBox } from './ed2Fixtures.test-util.ts';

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

/**
 * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`): a fixed background is not a hit target (its node does not listen), so a
 * press on it is a press on empty space (`pressEmpty`): no drag clears, a drag box-selects what it covers.
 */
describe('a press on a fixed background', () => {
  const bgPic = picture('bgpic', B(0, 0, 1920, 1080), { origin: { src: 'pptx', role: 'bg' } });
  const slide = [backdrop(), bgPic, ...objs];
  const ON = { marquee: true, bgFixed: true, objectLock: false };
  const OFF = { marquee: true, bgFixed: false, objectLock: false };
  it('on: the background is no hit target (the press goes to empty space); other objects are', () => {
    expect(objectHit(backdrop(), ON)).toBe('empty');
    expect(objectHit(bgPic, ON)).toBe('empty');
    expect(objectHit(objs[0]!, ON)).toBe('object');
    // With OBJECT_LOCK_ON on, an unlocked background is hit as 0.16.1 hits it.
    const lockOn = { ...ON, objectLock: true };
    expect(objectHit({ ...backdrop(), lock: 'none' }, lockOn)).toBe('backdrop');
    expect(objectHit({ ...bgPic, lock: 'none' }, lockOn)).toBe('object');
    expect(objectHit(backdrop(), lockOn)).toBe('empty');
  });
  it('on: without a drag it clears the selection; with one it box-selects what it covers, never the background', () => {
    expect(backgroundPress(true, { inlineEditing: false, touches: 1 })).toBe('marquee');
    const sel = { ids: ['a'], primary: 'a' };
    expect(marqueeRelease(slide, drag(2, 2), 0.5, sel)).toBe('clear');
    expect(marqueeRelease(slide, drag(220, 100), 0.5, sel)).toEqual({
      select: { ids: ['a', 'b'], primary: 'b' },
    });
    // A drag over the whole slide: the background is in the box and still not picked.
    const whole: MarqueeDrag = {
      start: { x: 0, y: 0 },
      now: { x: 1000, y: 600 },
      touch: false,
      shift: false,
    };
    expect(marqueeRelease(slide, whole, 0.5, { ids: [] })).toEqual({
      select: { ids: ['a', 'b'], primary: 'b' },
    });
  });
  it('off (0.16.1): the backdrop shape starts a box select and selects itself without a drag; a bg picture is an object', () => {
    expect(objectHit(backdrop(), OFF)).toBe('backdrop');
    expect(objectHit(bgPic, OFF)).toBe('object');
    expect(objectHit(objs[0]!, OFF)).toBe('object');
    // MARQUEE_ON off too: the backdrop is an object a press selects.
    expect(objectHit(backdrop(), { ...OFF, marquee: false })).toBe('object');
    expect(objectHit(backdrop(), { ...ON, marquee: false })).toBe('empty');
  });
});

describe('a press on a user-locked object', () => {
  const ON = { marquee: true, bgFixed: true, objectLock: true };
  const a = objs[0]!;
  it('a Lock starts a box select; Lock position only and an unlocked object are pressed as objects', () => {
    expect(objectHit({ ...a, lock: 'all' }, ON)).toBe('locked');
    expect(objectHit({ ...a, lock: 'position' }, ON)).toBe('object');
    expect(objectHit(a, ON)).toBe('object');
    // The content mark of imported art is not a Lock.
    expect(objectHit({ ...a, locked: true }, ON)).toBe('object');
    // A fixed background stays no hit target.
    expect(objectHit({ ...backdrop(), lock: 'all' }, ON)).toBe('empty');
  });
  it('with either switch off it is an object', () => {
    expect(objectHit({ ...a, lock: 'all' }, { ...ON, objectLock: false })).toBe('object');
    expect(objectHit({ ...a, lock: 'all' }, { ...ON, marquee: false })).toBe('object');
  });
});
