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
