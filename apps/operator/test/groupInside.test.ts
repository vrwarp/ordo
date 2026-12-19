/** 0.18 ES3: inside a group (`releaseSelection`, `escapeSelection`, `groupOutline`; GROUP_INSIDE_ON). */
import { describe, expect, it } from 'vitest';
import { escapeSelection, groupOutline, releaseSelection } from '../src/views/editor/ops/group.ts';
import { B, rect, textBox } from './ed2Fixtures.test-util.ts';

const s = {
  objects: [
    textBox('solo', B(0, 0, 10, 10)),
    rect('g1', B(100, 100, 100, 100), { origin: { src: 'ordo', group: 1 } }),
    textBox('g2', B(300, 200, 100, 100), { origin: { src: 'ordo', group: 1 } }),
    textBox('g3', B(150, 400, 50, 50), { origin: { src: 'ordo', group: 1 } }),
  ],
};
const whole = { ids: ['g1', 'g2', 'g3'] };
const still = { moved: false };

describe('click again', () => {
  it('narrows a selected group to the clicked member', () => {
    expect(releaseSelection(s, whole, 'g2', still)).toEqual({ ids: ['g2'], primary: 'g2' });
  });
  it('not after a drag, nor with Shift or Alt', () => {
    expect(releaseSelection(s, whole, 'g2', { moved: true })).toBeUndefined();
    expect(releaseSelection(s, whole, 'g2', { moved: false, shift: true })).toBeUndefined();
    expect(releaseSelection(s, whole, 'g2', { moved: false, alt: true })).toBeUndefined();
  });
  it('not on the first click (the group was not selected) nor for a single object', () => {
    expect(releaseSelection(s, { ids: [] }, 'g2', still)).toBeUndefined();
    expect(releaseSelection(s, { ids: ['solo', 'g1', 'g2', 'g3'] }, 'g2', still)).toBeUndefined();
    expect(releaseSelection(s, { ids: ['solo'] }, 'solo', still)).toBeUndefined();
  });
  it('another member of the same group while one is selected alone: that member', () => {
    expect(releaseSelection(s, { ids: ['g1'] }, 'g3', still)).toEqual({ ids: ['g3'], primary: 'g3' });
    expect(releaseSelection(s, { ids: ['g3'] }, 'g3', still)).toBeUndefined();
  });
});

describe('Escape up a level', () => {
  it('member alone -> the group; group or single -> nothing', () => {
    expect(escapeSelection(s, ['g2'])).toEqual({ ids: ['g1', 'g2', 'g3'], primary: 'g2' });
    expect(escapeSelection(s, ['g1', 'g2', 'g3'])).toBeUndefined();
    expect(escapeSelection(s, ['solo'])).toBeUndefined();
    expect(escapeSelection(s, [])).toBeUndefined();
  });
});

describe('dashed group outline', () => {
  it('drawn around the group of a member selected alone, only then', () => {
    expect(groupOutline(s, ['g2'])).toEqual({ x: 100, y: 100, w: 300, h: 350, rotation: 0 });
    expect(groupOutline(s, ['g1', 'g2', 'g3'])).toBeUndefined();
    expect(groupOutline(s, ['solo'])).toBeUndefined();
  });
});
