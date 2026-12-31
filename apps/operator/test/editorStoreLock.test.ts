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
  cutSelection,
  cutSlideSelection,
  deleteSelection,
  dragSelection,
  findAndReplace,
  groupSelection,
  lockSelection,
  moveSelection,
  moveSelectionUnits,
  pasteCopiedObjects,
  placeSelection,
  colorSlideBackground,
  removeSlideBackground,
  reorderSelection,
  replaceBackgroundWith,
  replaceDeckBackground,
  selectAllOnSlide,
  setSelectionOpacity,
  transformSelection,
  unlockBackground,
  unlockObject,
} from '../src/views/editor/actions.ts';
import {
  change,
  openPresentation,
  selectObjects,
  redo,
  selectSlide,
  startInlineEditing,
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
    change(moved('L'), { key: 'k', tools: OFF });
    expect(o('L')?.box.x).toBe(320);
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
  it('Cut takes the unlocked members only: a Paste never doubles a locked object', () => {
    sel(['a', 'L', 'P']);
    expect(cutSelection(null, ON)).toBe(true);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'L', 'P', 'b']);
    expect(st().objectIds).toEqual(['L', 'P']);
    expect(toasts()).toEqual(['2 locked objects stayed']);
    const pasted = pasteCopiedObjects();
    expect(pasted).toHaveLength(1);
    // The one copy is the cut 'a', back where it was; the locked ones were never on the clipboard.
    expect(
      objs()
        .filter((x) => pasted.includes(x.id))
        .map((x) => x.box),
    ).toEqual([B(100, 100, 100, 100)]);
    expect(objs()).toHaveLength(5);
  });
  it("Ctrl+X then the browser's cut event: the second call cuts nothing, keeps the clip and says nothing more", () => {
    sel(['a', 'L']);
    expect(cutSelection(null, ON)).toBe(true);
    // The cut event that follows the keydown finds the locked member still selected.
    expect(cutSelection(null, ON)).toBe(false);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'L', 'P', 'b']);
    expect(toasts()).toEqual(['1 locked object stayed']);
    const pasted = pasteCopiedObjects();
    expect(
      objs()
        .filter((x) => pasted.includes(x.id))
        .map((x) => x.box),
    ).toEqual([B(100, 100, 100, 100)]);
  });
  it("Cut of locked objects only: no copy, no delete, the guard's words; the clip is the one before", () => {
    sel(['b']);
    expect(cutSelection(null, ON)).toBe(true);
    useToasts.setState({ list: [] });
    sel(['L', 'P']);
    const before = st().draft;
    expect(cutSelection(null, ON)).toBe(false);
    expect(st().draft).toBe(before);
    expect(toasts()).toEqual([LOCK_REFUSAL]);
    const pasted = pasteCopiedObjects();
    expect(
      objs()
        .filter((x) => pasted.includes(x.id))
        .map((x) => x.box),
    ).toEqual([B(700, 100, 100, 100)]);
  });
  it('off: Cut takes and deletes every member, no toast (0.16.1)', () => {
    sel(['a', 'L']);
    expect(cutSelection(null, OFF)).toBe(true);
    expect(objs().map((x) => x.id)).toEqual(['bg', 'P', 'b']);
    expect(toasts()).toEqual([]);
    expect(pasteCopiedObjects()).toHaveLength(2);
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

describe('the lock actions (item 2 UI)', () => {
  const ON2 = { objectLock: true, bgFixed: true };
  it('lockSelection: Lock and Unlock are one undo step each, and the selection is kept', () => {
    selectObjects(['a', 'b'], 'b');
    lockSelection('all', undefined, ON);
    expect([o('a')?.lock, o('b')?.lock]).toEqual(['all', 'all']);
    expect(st().objectIds).toEqual(['a', 'b']);
    lockSelection('unlock', undefined, ON);
    expect(['a', 'b'].map((id) => 'lock' in o(id)!)).toEqual([false, false]);
    undo(ON2);
    expect([o('a')?.lock, o('b')?.lock]).toEqual(['all', 'all']);
    expect(st().objectIds).toEqual(['a', 'b']);
    undo(ON2);
    expect([o('a')?.lock, o('b')?.lock]).toEqual([undefined, undefined]);
    expect(st().canUndo).toBe(false);
    redo(ON2);
    expect(o('a')?.lock).toBe('all');
    expect(toasts()).toEqual([]);
  });
  it("'toggle' (Alt+Shift+L): a mixed selection locks its unlocked members; all locked, it unlocks", () => {
    selectObjects(['a', 'P'], 'a');
    lockSelection('toggle', undefined, ON);
    expect([o('a')?.lock, o('P')?.lock]).toEqual(['all', 'position']);
    lockSelection('toggle', undefined, ON);
    expect([o('a')?.lock, o('P')?.lock]).toEqual([undefined, undefined]);
  });
  it('Lock position only, then the guard: content still changes, the box does not', () => {
    selectObjects(['b'], 'b');
    lockSelection('position', undefined, ON);
    moveSelection(10, 0, ON);
    expect(o('b')?.box.x).toBe(700);
    change((p) => updateObject(p, 's1', 'b', (x) => ({ ...x, text: 'New words' }) as SlideObject), {
      tools: ON,
    });
    expect((o('b') as unknown as { text: string }).text).toBe('New words');
  });
  it('unlockObject (the badge): unlocks and selects it, one undo step', () => {
    selectObjects(['a'], 'a');
    unlockObject('L', ON);
    expect('lock' in o('L')!).toBe(false);
    expect(st().objectIds).toEqual(['L']);
    undo(ON2);
    expect(o('L')?.lock).toBe('all');
  });
  it('a plain colour is not unlocked: it is set in the Background section, a drag in the picker one undo step', () => {
    const before = st().draft;
    unlockBackground('s1', ON);
    expect(st().draft).toBe(before);
    colorSlideBackground('s1', { r: 9, g: 0, b: 0, a: 1 }, 'slide', ON);
    colorSlideBackground('s1', { r: 10, g: 20, b: 30, a: 1 }, 'slide', ON);
    expect(o('bg')?.fill).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(toasts()).toEqual([]);
    undo(ON2);
    expect(st().draft).toBe(before);
  });
  it("unlockBackground: a locked imported background picture is stored 'none', one step, and selected", () => {
    const p = deck();
    p.sections[0]!.slides[0]!.objects[0] = {
      id: 'bg',
      type: 'image',
      box: B(0, 0, 1920, 1080),
      mediaId: 'm',
      fit: 'stretch',
      opacity: 1,
      radius: 0,
      origin: { src: 'pptx', role: 'bg' },
    };
    openPresentation(p);
    selectSlide('s1');
    unlockBackground('s1', ON);
    expect(o('bg')?.lock).toBe('none');
    expect(st().objectIds).toEqual(['bg']);
    // Now an ordinary object: it moves.
    moveSelection(10, 0, ON);
    expect(o('bg')?.box.x).toBe(10);
    undo(ON2);
    undo(ON2);
    expect(o('bg')?.lock).toBeUndefined();
    // Locked again, it leaves the selection (a fixed background is never selected).
    selectObjects(['a'], 'a');
    unlockBackground('s1', ON);
    expect(st().objectIds).toEqual(['bg']);
    lockSelection('all', ['bg'], ON);
    expect(o('bg')?.lock).toBe('all');
    expect(st().objectIds).toEqual([]);
    // Nothing to unlock on a slide without one.
    const before = st().draft;
    unlockBackground('s2', ON);
    expect(st().draft).toBe(before);
  });
  it('a Lock is not typed in; Lock position only is', () => {
    startInlineEditing('L', undefined, undefined, ON);
    expect(st().inlineEditingId).toBeUndefined();
    startInlineEditing('b', undefined, undefined, ON);
    expect(st().inlineEditingId).toBe('b');
    // Off: as 0.16.1.
    startInlineEditing('L', undefined, undefined, OFF);
    expect(st().inlineEditingId).toBe('L');
  });
  it("the multi-selection's opacity leaves a Lock as it is", () => {
    selectObjects(['a', 'L', 'P'], 'a');
    setSelectionOpacity(['a', 'L', 'P'], 0.5, undefined, ON);
    expect([o('a')?.opacity, o('L')?.opacity, o('P')?.opacity]).toEqual([0.5, 1, 0.5]);
    expect(toasts()).toEqual([]);
  });
  it('off: no lock is written', () => {
    selectObjects(['a'], 'a');
    const before = st().draft;
    lockSelection('all', undefined, OFF);
    unlockObject('L', OFF);
    unlockBackground('s1', OFF);
    expect(st().draft).toBe(before);
  });
});
