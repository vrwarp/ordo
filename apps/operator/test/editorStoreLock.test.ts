/**
 * Follow-up 0.17.0 item 2 (docs/design/followup-0.17.0.md, "The change guard", "Selection", "Undo"): the store's
 * `change()` runs `lockGuard` right after the file-form guard and refuses a write that breaks a lock with one toast
 * and no history step; the exemptions are passed as its second argument (`{ lockExempt }`). The selection actions act
 * on the unlocked members of a mixed selection and say "N locked objects stayed" once. Every case injects
 * OBJECT_LOCK_ON; off is 0.16.1 (the build's switch is pinned in editorTools018.test.ts).
 */
import type { Presentation, ShapeObject, SlideObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import {
  cutSlideSelection,
  deleteSelection,
  dragSelection,
  findAndReplace,
  groupSelection,
  moveSelection,
  moveSelectionUnits,
  placeSelection,
  removeSlideBackground,
  reorderSelection,
  replaceBackgroundWith,
  replaceDeckBackground,
  selectAllOnSlide,
  transformSelection,
} from '../src/views/editor/actions.ts';
import {
  change,
  openPresentation,
  selectObjects,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';
import { LOCK_REFUSAL } from '../src/views/editor/ops/userLock.ts';
import { B, backdrop, rect, textBox } from './ed2Fixtures.test-util.ts';

const ON = { objectLock: true };
const OFF = { objectLock: false };
const SQUARE = { id: 'square', width: 1000, height: 1000 };

/** A deck of two slides: s1 with a background, a Lock, a Lock position only and two free objects; s2 with a Lock. */
function deck(): Presentation {
  const s1: SlideObject[] = [
    backdrop(),
    rect('a', B(100, 100, 100, 100)),
    textBox('L', B(300, 100, 100, 100), { lock: 'all', text: 'Locked words' }),
    rect('P', B(500, 100, 100, 100), { lock: 'position' }),
    textBox('b', B(700, 100, 100, 100), { text: 'Free words' }),
  ];
  return {
    id: 'p1',
    rev: 2,
    title: 'Notices',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 'sec',
        label: 'Main',
        short: 'M',
        slides: [
          { id: 's1', objects: s1 },
          { id: 's2', objects: [textBox('L2', B(0, 0, 100, 100), { lock: 'all' })] },
        ],
      },
    ],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
    archived: false,
  } as Presentation;
}

const st = () => useEditor.getState();
const objs = (slideId = 's1') => getSlide(st().draft!, slideId)?.objects ?? [];
const o = (id: string, slideId = 's1') => objs(slideId).find((x) => x.id === id) as ShapeObject | undefined;
const toasts = () => useToasts.getState().list.map((t) => t.text);
const moved =
  (id: string, dx = 10) =>
  (p: Presentation) =>
    updateObject(p, 's1', id, (x) => ({ ...x, box: { ...x.box, x: x.box.x + dx } }));

beforeEach(() => {
  openPresentation(deck());
  selectSlide('s1');
  useToasts.setState({ list: [] });
});

describe('change() and the lock guard', () => {
  it('refuses a write that breaks a lock: one toast, the draft and the history as they were', () => {
    const before = st().draft;
    for (const fn of [moved('L'), moved('P'), moved('bg')]) {
      useToasts.setState({ list: [] });
      change(fn, { tools: ON });
      expect(st().draft).toBe(before);
      expect(st().canUndo).toBe(false);
      expect(st().dirty).toBe(false);
      expect(toasts()).toEqual([LOCK_REFUSAL]);
    }
  });
  it('lets every other write through, keyed writes coalescing as before', () => {
    change(moved('a'), { key: 'nudge', tools: ON });
    change(moved('a'), { key: 'nudge', tools: ON });
    expect(o('a')?.box.x).toBe(120);
    expect(toasts()).toEqual([]);
    undo();
    expect(o('a')?.box.x).toBe(100);
    expect(st().canUndo).toBe(false);
  });
  it("passes the exemptions: 'background' for role bg objects, 'slide', 'deck'", () => {
    const recolour = (p: Presentation) =>
      updateObject(p, 's1', 'bg', (x) => ({ ...x, fill: { r: 0, g: 0, b: 0, a: 1 } }) as SlideObject);
    change(recolour, { lockExempt: 'background', tools: ON });
    expect(o('bg')?.fill).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    // 'background' passes nothing else.
    change(moved('L'), { lockExempt: 'background', tools: ON });
    expect(o('L')?.box.x).toBe(300);
    expect(toasts()).toEqual([LOCK_REFUSAL]);
    change(moved('L'), { lockExempt: 'deck', tools: ON });
    expect(o('L')?.box.x).toBe(310);
    const gone = (p: Presentation) => ({
      ...p,
      sections: p.sections.map((s) => ({ ...s, slides: s.slides.filter((x) => x.id !== 's2') })),
    });
    change(gone, { tools: ON });
    expect(getSlide(st().draft!, 's2')).toBeDefined();
    change(gone, { lockExempt: 'slide', tools: ON });
    expect(getSlide(st().draft!, 's2')).toBeUndefined();
  });
  it('Lock and Unlock are one undo step each; undo keeps the selection', () => {
    const setLock = (lock: 'all' | undefined) => (p: Presentation) =>
      updateObject(p, 's1', 'a', (x) => ({ ...x, lock }));
    selectObjects(['a'], 'a');
    change(setLock('all'), { tools: ON });
    expect(o('a')?.lock).toBe('all');
    change(moved('a'), { tools: ON });
    expect(o('a')?.box.x).toBe(100);
    change(setLock(undefined), { tools: ON });
    expect(o('a')?.lock).toBeUndefined();
    undo();
    expect(o('a')?.lock).toBe('all');
    expect(st().objectIds).toEqual(['a']);
    undo();
    expect(o('a')?.lock).toBeUndefined();
    expect(st().canUndo).toBe(false);
    expect(st().objectIds).toEqual(['a']);
  });
  it('off: nothing is refused (0.16.1)', () => {
    change(moved('L'), { tools: OFF });
    expect(o('L')?.box.x).toBe(310);
    change(moved('L'), 'k');
    expect(toasts()).toEqual([]);
  });
});

describe('the selection actions on a mixed selection', () => {
  const sel = (ids: string[]) => selectObjects(ids, ids[0]);
  it('moveSelection (arrow nudge) moves the unlocked members, one toast "N locked objects stayed"', () => {
    sel(['a', 'L', 'P', 'b']);
    moveSelection(10, 0, ON);
    expect([o('a')!.box.x, o('L')!.box.x, o('P')!.box.x, o('b')!.box.x]).toEqual([110, 300, 500, 710]);
    expect(toasts()).toEqual(['2 locked objects stayed']);
    // A run of nudges says it once.
    moveSelection(10, 0, ON);
    moveSelection(10, 0, ON);
    expect(toasts()).toEqual(['2 locked objects stayed']);
    expect(o('a')!.box.x).toBe(130);
  });
  it('a selection of locked objects only does not move, with the guard words', () => {
    sel(['L', 'P']);
    const before = st().draft;
    moveSelection(10, 0, ON);
    dragSelection(10, 0, ON);
    expect(st().draft).toBe(before);
    expect(toasts()).toEqual([LOCK_REFUSAL]);
  });
  it('dragSelection and transformSelection change the unlocked members only', () => {
    sel(['a', 'L']);
    dragSelection(5, 5, ON);
    expect([o('a')!.box.x, o('L')!.box.x]).toEqual([105, 300]);
    transformSelection(B(105, 105, 300, 100), B(105, 105, 600, 200), {}, ON);
    expect(o('L')!.box).toEqual(B(300, 100, 100, 100));
    expect(o('a')!.box.w).toBe(200);
  });
  it('deleteSelection deletes the unlocked members and keeps the locked ones selected', () => {
    sel(['a', 'L', 'P']);
    deleteSelection(ON);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'L', 'P', 'b']);
    expect(st().objectIds).toEqual(['L', 'P']);
    expect(toasts()).toEqual(['2 locked objects stayed']);
  });
  it('Align, Distribute and Place move the unlocked members only', () => {
    sel(['a', 'L', 'b']);
    moveSelectionUnits(
      new Map([
        ['a', { dx: 0, dy: 50 }],
        ['L', { dx: 0, dy: 50 }],
        ['b', { dx: 0, dy: 50 }],
      ]),
      ON,
    );
    expect([o('a')!.box.y, o('L')!.box.y, o('b')!.box.y]).toEqual([150, 100, 150]);
    sel(['L', 'b']);
    placeSelection((from) => ({ ...from, x: 0 }), ON);
    expect([o('L')!.box.x, o('b')!.box.x]).toEqual([300, 0]);
  });
  it('reorderSelection: Lock refuses Bring forward (Q4), Lock position only moves', () => {
    sel(['L']);
    const before = st().draft;
    reorderSelection('front', ON);
    expect(st().draft).toBe(before);
    sel(['P']);
    reorderSelection('front', ON);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'a', 'L', 'b', 'P']);
  });
  it('Select all and Group leave locked objects out', () => {
    selectAllOnSlide(ON);
    expect(st().objectIds).toEqual(['a', 'b']);
    sel(['a', 'L']);
    const before = st().draft;
    groupSelection(ON);
    expect(st().draft).toBe(before);
  });
  it('off: every member moves and goes, no toast (0.16.1)', () => {
    sel(['a', 'L', 'P']);
    moveSelection(10, 0, OFF);
    expect([o('a')!.box.x, o('L')!.box.x, o('P')!.box.x]).toEqual([110, 310, 510]);
    deleteSelection(OFF);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'b']);
    expect(toasts()).toEqual([]);
  });
});

describe('the writers that pass an exemption', () => {
  it("the Background controls pass as 'background'", () => {
    replaceBackgroundWith('s1', SQUARE, 'slide', ON);
    expect(o('bg')).toBeUndefined();
    expect(toasts()).toEqual([]);
    openPresentation(deck());
    selectSlide('s1');
    replaceDeckBackground(undefined, SQUARE, ON);
    expect(toasts()).toEqual([]);
    removeSlideBackground('s1', ON);
    expect(toasts()).toEqual([]);
  });
  it("cutting a slide with a locked object passes as 'slide'", () => {
    expect(cutSlideSelection(null, 's2', ON)).toBe(true);
    expect(getSlide(st().draft!, 's2')).toBeUndefined();
    expect(toasts()).toEqual([]);
  });
  it('Find & replace skips Lock (as it skips `locked`) and changes the rest', () => {
    expect(findAndReplace('words', 'lines', {}, ON)).toBe(1);
    expect((o('L') as unknown as { text: string }).text).toBe('Locked words');
    expect((o('b') as unknown as { text: string }).text).toBe('Free lines');
    expect(toasts()).toEqual([]);
  });
});
