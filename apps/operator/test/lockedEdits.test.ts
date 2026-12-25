/**
 * Follow-up 0.17.0 item 2 (docs/design/followup-0.17.0.md, "The change guard": "the UI disables what the guard would
 * refuse") for main's Decks object edits: Link…, Description…, picture brightness, Paste formatting and the painter,
 * the Format menu's text commands, and the top bar's Cut, Delete and Arrange menu. What a selection's locks refuse is
 * one pure answer (`lockRefusals`) the menus are disabled by, and the commands that act on a selection skip its Lock
 * members (as they skip `locked`) instead of tripping the guard. Every case injects OBJECT_LOCK_ON; off is main.
 */
import type { Presentation, ShapeObject, SlideObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import { deckKey } from '../src/views/editor/deckKeys.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { getSlide } from '../src/views/editor/ops.ts';
import { lockRefusals } from '../src/views/editor/ops/userLock.ts';
import {
  chosenWords,
  linkPlace,
  painted,
  pasteLook,
  spreadable,
  spreadSelection,
  toggleWords,
  usePaint,
} from '../src/views/editor/textCommands.ts';
import { B, rect, textBox } from './ed2Fixtures.test-util.ts';

const ON = { objectLock: true };
const OFF = { objectLock: false };

const L = textBox('L', B(100, 100, 200, 100), { lock: 'all', text: 'Held' });
const P = textBox('P', B(400, 100, 200, 100), { lock: 'position', text: 'Placed' });
const F = textBox('F', B(700, 100, 200, 100), { text: 'Free' });

describe('lockRefusals: what a selection’s locks refuse (the menus are disabled by it)', () => {
  const none = { content: false, move: false, delete: false, reorder: false };
  it('no lock refuses nothing', () => {
    expect(lockRefusals([F], ON)).toEqual(none);
    expect(lockRefusals([], ON)).toEqual(none);
  });
  it('Lock: no edits, no move, no delete, no z-order', () => {
    expect(lockRefusals([L], ON)).toEqual({ content: true, move: true, delete: true, reorder: true });
  });
  it('Lock position only: content and z-order allowed, move and delete refused', () => {
    expect(lockRefusals([P], ON)).toEqual({ content: false, move: true, delete: true, reorder: false });
    expect(lockRefusals([L, P], ON)).toEqual({ content: false, move: true, delete: true, reorder: false });
  });
  it('a mixed selection acts on its unlocked members, so nothing is disabled', () => {
    expect(lockRefusals([L, F], ON)).toEqual(none);
  });
  it('off: nothing is read', () => {
    expect(lockRefusals([L], OFF)).toEqual(none);
  });
});

describe('painted: a Lock takes no look', () => {
  const from = rect('src', B(0, 0, 10, 10), { fill: { r: 1, g: 2, b: 3, a: 1 } });
  const held = rect('h', B(0, 0, 10, 10), { lock: 'all' });
  it('on: a Lock is left as it is; Lock position only takes it (content)', () => {
    expect(painted(held, { from }, ON)).toBe(held);
    const pos = { ...held, lock: 'position' } as ShapeObject;
    expect((painted(pos, { from }, ON) as ShapeObject).fill).toEqual(from.fill);
  });
  it('off: main', () => {
    expect((painted(held, { from }, OFF) as ShapeObject).fill).toEqual(from.fill);
  });
});

function deck(objects: SlideObject[]): Presentation {
  return {
    id: 'p1',
    rev: 2,
    title: 'Notices',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 's1', objects }] }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
    archived: false,
  } as Presentation;
}

const st = () => useEditor.getState();
const obj = (id: string) => getSlide(st().draft!, 's1')!.objects.find((o) => o.id === id)!;
const toasts = () => useToasts.getState().list.map((t) => t.text);
const key = (k: string, more: Partial<KeyboardEvent> = {}) =>
  ({
    key: k,
    code: `Key${k.toUpperCase()}`,
    keyCode: k.toUpperCase().charCodeAt(0),
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...more,
  }) as KeyboardEvent;

describe('the selection’s commands skip its Lock members', () => {
  beforeEach(() => {
    openPresentation(deck([L, P, F, rect('r1', B(1000, 500, 50, 50)), rect('r2', B(1500, 500, 50, 50))]));
    selectSlide('s1');
    useToasts.setState({ list: [] });
    usePaint.setState({ paint: undefined, copied: undefined, keep: undefined });
  });
  it('text commands: the words of a Lock are not chosen; Lock position only and free boxes are', () => {
    selectObjects(['L', 'P', 'F'], 'F');
    expect(chosenWords(ON).map((w) => w.o.id)).toEqual(['P', 'F']);
    expect(chosenWords(OFF).map((w) => w.o.id)).toEqual(['L', 'P', 'F']);
    toggleWords('bold');
    expect(toasts()).toEqual([]);
    expect(obj('L')).toEqual(L);
    expect(obj('F')).not.toEqual(F);
    expect(obj('P')).not.toEqual(P);
  });
  it('Paste formatting: the free members take the look, a Lock does not and nothing is refused', () => {
    usePaint.setState({ copied: { from: rect('src', B(0, 0, 1, 1), { fill: { r: 9, g: 9, b: 9, a: 1 } }) } });
    const held = rect('h', B(1000, 900, 50, 50), { lock: 'all' });
    openPresentation(deck([held, rect('r1', B(1000, 500, 50, 50))]));
    selectSlide('s1');
    selectObjects(['h', 'r1'], 'r1');
    pasteLook();
    expect(toasts()).toEqual([]);
    expect(obj('h')).toEqual(held);
    expect((obj('r1') as ShapeObject).fill).toEqual({ r: 9, g: 9, b: 9, a: 1 });
  });
  it('Link…: a Lock has no place for a link, and Ctrl+K and Alt+Y open nothing on it', () => {
    selectObjects(['L'], 'L');
    expect(linkPlace(ON)).toBeUndefined();
    expect(linkPlace(OFF)).toBeDefined();
    expect(deckKey(key('k'), false, false)).toBeUndefined();
    expect(deckKey(key('y', { altKey: true }), false, false)).toBeUndefined();
    selectObjects(['P'], 'P');
    expect(linkPlace(ON)).toBeDefined();
    expect(deckKey(key('k'), false, false)).toBe('link');
    expect(deckKey(key('y', { altKey: true }), false, false)).toBe('alt');
  });
  it('Space evenly: the locked members stay, the free ones are spaced, nothing is refused', () => {
    selectObjects(['L', 'F', 'r1', 'r2'], 'r2');
    const objects = getSlide(st().draft!, 's1')!.objects;
    const picked = objects.filter((o) => ['L', 'F', 'r1', 'r2'].includes(o.id));
    expect(spreadable(objects, picked, ON)).toBe(true);
    expect(spreadable(objects, picked.slice(0, 3), ON)).toBe(false);
    expect(spreadable(objects, picked.slice(0, 3), OFF)).toBe(true);
    spreadSelection('x', ON);
    expect(toasts()).toEqual([]);
    expect(obj('L')).toEqual(L);
    const [f, r1, r2] = ['F', 'r1', 'r2'].map(obj);
    expect(r1!.box.x - (f!.box.x + f!.box.w)).toBeCloseTo(r2!.box.x - (r1!.box.x + r1!.box.w), 1);
  });
});
