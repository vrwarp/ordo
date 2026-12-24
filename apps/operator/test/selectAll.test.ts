/** 0.18 ES1: Ctrl/Cmd+A on the canvas (`selectAllIds`, SELECT_ALL_ON). */
import { describe, expect, it } from 'vitest';
import { selectAllIds } from '../src/views/editor/ops/group.ts';
import { B, backdrop, picture, rect, textBox } from './ed2Fixtures.test-util.ts';

describe('selectAllIds', () => {
  it('every selectable object in z order, topmost primary; backdrop and locked singles left out', () => {
    expect(
      selectAllIds([
        backdrop(),
        textBox('a', B(0, 0, 10, 10)),
        picture('art', B(0, 0, 10, 10), { locked: true }),
        rect('g1', B(0, 0, 10, 10), { origin: { src: 'pptx', group: 1 } }),
        picture('g2', B(0, 0, 10, 10), { locked: true, origin: { src: 'pptx', group: 1 } }),
      ]),
    ).toEqual({ ids: ['a', 'g1', 'g2'], primary: 'g2' });
  });
  it('nothing to select: undefined', () => {
    expect(selectAllIds([backdrop()])).toBeUndefined();
    expect(selectAllIds([])).toBeUndefined();
  });
});

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, injected): Ctrl/Cmd+A skips Lock and Lock position only, as it skips
 * `locked` singles; a group with a user-locked member is still picked by its other members. Off: 0.16.1.
 */
describe('selectAllIds with object locks', () => {
  const ON = { objectLock: true };
  const OFF = { objectLock: false };
  const objects = () => [
    textBox('a', B(0, 0, 10, 10)),
    textBox('all', B(0, 0, 10, 10), { lock: 'all' }),
    rect('pos', B(0, 0, 10, 10), { lock: 'position' }),
    rect('none', B(0, 0, 10, 10), { lock: 'none' }),
    rect('g1', B(0, 0, 10, 10), { origin: { src: 'pptx', group: 1 } }),
    picture('g2', B(0, 0, 10, 10), { lock: 'all', origin: { src: 'pptx', group: 1 } }),
    rect('h1', B(0, 0, 10, 10), { lock: 'all', origin: { src: 'pptx', group: 2 } }),
  ];
  it('on: skips both kinds alone; a group comes whole by its unlocked members', () => {
    expect(selectAllIds(objects(), ON)).toEqual({ ids: ['a', 'none', 'g1', 'g2'], primary: 'g2' });
  });
  it('on: a slide of locked objects only selects nothing', () => {
    expect(selectAllIds([textBox('all', B(0, 0, 10, 10), { lock: 'all' })], ON)).toBeUndefined();
  });
  it('off: every one, as 0.16.1', () => {
    expect(selectAllIds(objects(), OFF)).toEqual({
      ids: ['a', 'all', 'pos', 'none', 'g1', 'g2', 'h1'],
      primary: 'h1',
    });
  });
});
