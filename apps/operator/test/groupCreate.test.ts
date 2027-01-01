/** 0.18 ES2: making a group (`groupObjects`, `groupSelection`, GROUP_CMD_ON), stored flat in `origin.group`. */
import { Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { clampSlide } from '@ordo/renderer/clamp.ts';
import { describe, expect, it } from 'vitest';
import { groupSelection } from '../src/views/editor/actions.ts';
import { groupCommandFor, ungroupSelection } from '../src/views/editor/actions/groups.ts';
import {
  openPresentation,
  selectObjects,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { duplicateObjects, groupObjects } from '../src/views/editor/ops/group.ts';
import { lockGuard } from '../src/views/editor/ops/userLock.ts';
import { B, deckOf, objectsOf, rect, textBox } from './ed2Fixtures.test-util.ts';

const slide = (): SlideObject[] => [
  textBox('a', B(0, 0, 10, 10)),
  rect('x', B(0, 0, 10, 10)),
  textBox('b', B(0, 0, 10, 10)),
  rect('p1', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 4, role: 'shape', group: 2 } }),
  textBox('p2', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 4, role: 'text', ph: 'body', group: 2 } }),
  rect('q1', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 9, group: 7 } }),
  textBox('q2', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 9, group: 7 } }),
];
const by = (objs: SlideObject[], id: string) => objs.find((o) => o.id === id)!;

describe('groupObjects', () => {
  it('two singles become one group, src ordo, gathered at the topmost member', () => {
    const p = groupObjects(deckOf(slide()), 's1', ['a', 'b']);
    const objs = objectsOf(p);
    expect(by(objs, 'a').origin).toEqual({ src: 'ordo', group: 8 });
    expect(by(objs, 'b').origin).toEqual({ src: 'ordo', group: 8 });
    // a moved up under b, x below them; relative order a, b kept.
    expect(objs.map((o) => o.id)).toEqual(['x', 'a', 'b', 'p1', 'p2', 'q1', 'q2']);
  });
  it('a group and a single merge flat under one number; imported fields kept', () => {
    const objs = objectsOf(groupObjects(deckOf(slide()), 's1', ['a', 'p1', 'p2']));
    const g = by(objs, 'a').origin!.group;
    expect(by(objs, 'p1').origin).toEqual({ src: 'pptx', shapeId: 4, role: 'shape', group: g });
    expect(by(objs, 'p2').origin).toEqual({ src: 'pptx', shapeId: 4, role: 'text', ph: 'body', group: g });
    expect(objs.filter((o) => o.origin?.group === 2)).toEqual([]);
  });
  it('two imported groups become one number', () => {
    const objs = objectsOf(groupObjects(deckOf(slide()), 's1', ['p1', 'p2', 'q1', 'q2']));
    expect(new Set(['p1', 'p2', 'q1', 'q2'].map((id) => by(objs, id).origin?.group)).size).toBe(1);
  });
  it('one unit (a single object, or exactly one group) changes nothing', () => {
    const p = deckOf(slide());
    expect(groupObjects(p, 's1', ['a'])).toBe(p);
    expect(groupObjects(p, 's1', ['p1', 'p2'])).toBe(p);
    expect(groupObjects(p, 's1', [])).toBe(p);
  });
  it('the result parses and survives the renderer clamp', () => {
    const s = groupObjects(deckOf(slide()), 's1', ['a', 'b']).sections[0]!.slides[0]!;
    expect(SlideSchema.safeParse(s).success).toBe(true);
    const c = clampSlide(s, 'live');
    expect(c.objects.find((o) => o.id === 'a')?.origin?.group).toBe(8);
  });
  it('a duplicate of a user group gets a fresh number', () => {
    const p = groupObjects(deckOf(slide()), 's1', ['a', 'b']);
    const d = duplicateObjects(p, 's1', ['a', 'b']);
    const copies = objectsOf(d.p).filter((o) => d.ids.includes(o.id));
    expect(copies.length).toBe(2);
    expect(copies[0]!.origin?.group).toBe(copies[1]!.origin?.group);
    expect(copies[0]!.origin?.group).not.toBe(8);
    expect(copies[0]!.origin?.src).toBe('ordo');
  });
});

describe('group command on the store', () => {
  it('groupCommandFor: group, ungroup, take out', () => {
    const objs = slide();
    expect(groupCommandFor(objs, ['a', 'b'])).toBe('group');
    expect(groupCommandFor(objs, ['a', 'p1', 'p2'])).toBe('group');
    expect(groupCommandFor(objs, ['p1', 'p2'])).toBe('ungroup');
    expect(groupCommandFor(objs, ['p2'])).toBe('takeOut');
    expect(groupCommandFor(objs, ['a'])).toBeUndefined();
    expect(groupCommandFor(objs, [])).toBeUndefined();
  });
  it('a group of one (an imported table, its own group): nothing to group, ungroup or take out', () => {
    // pptx-scene walk.ts gives every top-level table its own group number; the table object is its only member.
    const objs = [
      ...slide(),
      rect('t', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 11, role: 'table', group: 9 } }),
    ];
    expect(groupCommandFor(objs, ['t'])).toBeUndefined();
    expect(groupCommandFor(objs, ['t', 'a'])).toBe('group');
  });
  it('groupSelection: one undo step, the members stay selected; undo restores the old numbers', () => {
    openPresentation(deckOf(slide()));
    selectSlide('s1');
    selectObjects(['a', 'p1', 'p2'], 'a');
    groupSelection();
    let st = useEditor.getState();
    const objs = objectsOf(st.draft!);
    expect(by(objs, 'a').origin?.group).toBe(8);
    expect(st.objectIds).toEqual(['a', 'p1', 'p2']);
    expect(st.objectId).toBe('a');
    undo();
    st = useEditor.getState();
    expect(by(objectsOf(st.draft!), 'p1').origin?.group).toBe(2);
    expect(by(objectsOf(st.draft!), 'a').origin).toBeUndefined();
  });
  it('take out of group: a member selected alone leaves its group', () => {
    openPresentation(deckOf(slide()));
    selectSlide('s1');
    selectObjects(['q2'], 'q2');
    ungroupSelection();
    const objs = objectsOf(useEditor.getState().draft!);
    expect(by(objs, 'q2').origin).toEqual({ src: 'pptx', shapeId: 9 });
    expect(by(objs, 'q1').origin?.group).toBe(7);
  });
});

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, injected): Group leaves Lock and Lock position only out; with fewer than
 * two units left, Group is not offered and does nothing. A group is gathered within the stretch between 'all'-locked
 * objects (a Lock keeps its place in the stack: lockGuard). Off: 0.16.1.
 */
describe('Group with object locks', () => {
  const ON = { objectLock: true };
  const OFF = { objectLock: false };
  const locked = (): SlideObject[] => [
    textBox('a', B(0, 0, 10, 10)),
    rect('L', B(0, 0, 10, 10), { lock: 'all' }),
    textBox('b', B(0, 0, 10, 10)),
    rect('P', B(0, 0, 10, 10), { lock: 'position' }),
    textBox('c', B(0, 0, 10, 10)),
  ];
  it('groupObjects leaves the locked objects out of the group', () => {
    const objs = objectsOf(groupObjects(deckOf(locked()), 's1', ['a', 'L', 'b', 'P', 'c'], ON));
    const g = by(objs, 'b').origin?.group;
    expect(g).toBeDefined();
    expect(by(objs, 'c').origin?.group).toBe(g);
    expect(by(objs, 'L').origin).toBeUndefined();
    expect(by(objs, 'P').origin).toBeUndefined();
  });
  it('groupObjects does not carry a member across a Lock in the stack', () => {
    const p = deckOf(locked());
    const q = groupObjects(p, 's1', ['a', 'b', 'c'], ON);
    expect(objectsOf(q).map((o) => o.id)).toEqual(['a', 'L', 'P', 'b', 'c']);
    expect(lockGuard(p, q, undefined, { objectLock: true })).toBeUndefined();
  });
  it('fewer than two units left: no change, and groupCommandFor offers no Group', () => {
    const p = deckOf(locked());
    expect(groupObjects(p, 's1', ['a', 'L'], ON)).toBe(p);
    expect(groupObjects(p, 's1', ['L', 'P'], ON)).toBe(p);
    expect(groupCommandFor(locked(), ['a', 'L'], ON)).toBeUndefined();
    expect(groupCommandFor(locked(), ['L', 'P'], ON)).toBeUndefined();
    expect(groupCommandFor(locked(), ['a', 'L', 'b'], ON)).toBe('group');
  });
  it('off: the locked ones are grouped too, as 0.16.1', () => {
    const objs = objectsOf(groupObjects(deckOf(locked()), 's1', ['a', 'L'], OFF));
    expect(by(objs, 'L').origin?.group).toBe(by(objs, 'a').origin?.group);
    expect(groupCommandFor(locked(), ['a', 'L'], OFF)).toBe('group');
  });
  it('groupSelection on the store takes the switches as an injected default', () => {
    openPresentation(deckOf(locked()));
    selectSlide('s1');
    selectObjects(['a', 'L'], 'a');
    const before = useEditor.getState().draft;
    groupSelection(ON);
    expect(useEditor.getState().draft).toBe(before);
    groupSelection(OFF);
    expect(useEditor.getState().draft).not.toBe(before);
  });
});
