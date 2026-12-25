/**
 * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`, docs/design/followup-0.17.0.md "Item 1"): an imported background
 * (`origin.role 'bg'`) is fixed. The canvas does not hit it (`objectHit`, canvasMarquee.test.ts) and no path selects
 * it: the store's `selectObjects` (and `selectObject`, and the undo/redo selection restore, `fixSelection`) drop it,
 * so a click, Alt-click, box select or select all whose ids reach the store never yield one. Off: the backdrop is
 * selectable, as in 0.16.1 (the old expectation of e2e/editor-group.spec.ts, kept here as a switch-off case).
 */
import type { SlideObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { BG_FIXED_ON } from '../src/views/editor/editorTools018.ts';
import {
  change,
  openPresentation,
  redo,
  selectObject,
  selectObjects,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { clickSelection, marqueeSelection, selectAllIds } from '../src/views/editor/ops/group.ts';
import { B, backdrop, deckOf, picture, rect } from './ed2Fixtures.test-util.ts';

const ON = { bgFixed: true, objectLock: false };
const ON_LOCK = { bgFixed: true, objectLock: true };
const OFF = { bgFixed: false, objectLock: false };
const bg = { src: 'pptx', role: 'bg' } as const;

/** A slide with a white background rect and a picture over it (an alpha background), plus two objects of the user's. */
const SLIDE: SlideObject[] = [
  backdrop(),
  picture('bgpic', B(0, 0, 1920, 1080), { origin: bg }),
  rect('a', B(100, 100, 200, 200)),
  rect('b', B(500, 100, 200, 200)),
];

function open(objects: SlideObject[] = SLIDE) {
  openPresentation(deckOf(objects));
  selectSlide('s1');
}
const sel = () => {
  const s = useEditor.getState();
  return { ids: s.objectIds, primary: s.objectId };
};
const slideObjects = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects;

beforeEach(() => open());

describe('the selection filter (BG_FIXED_ON on)', () => {
  it('selectObjects drops every fixed background, keeps the rest, and picks a primary that is kept', () => {
    for (const tools of [ON, ON_LOCK]) {
      open();
      selectObjects(['bg', 'bgpic', 'a'], 'bg', tools);
      expect(sel()).toEqual({ ids: ['a'], primary: 'a' });
      selectObjects(['bg'], 'bg', tools);
      expect(sel()).toEqual({ ids: [], primary: undefined });
    }
  });
  it('selectObject of a fixed background selects nothing', () => {
    selectObjects(['a'], 'a', ON);
    selectObject('bg', ON);
    expect(sel()).toEqual({ ids: [], primary: undefined });
    selectObject('bgpic', ON);
    expect(sel()).toEqual({ ids: [], primary: undefined });
    selectObject('b', ON);
    expect(sel()).toEqual({ ids: ['b'], primary: 'b' });
  });
  it('a click and an Alt-click on the background, through the store, select nothing', () => {
    for (const alt of [false, true]) {
      for (const id of ['bg', 'bgpic']) {
        open();
        const c = clickSelection({ objects: slideObjects() }, sel(), id, { alt });
        expect(c?.ids).toEqual([id]); // what the pure op asks for ...
        selectObjects(c!.ids, c!.primary, ON);
        expect(sel().ids).toEqual([]); // ... the store never takes it
      }
    }
    // Shift-click on the background with something selected keeps that selection only.
    open();
    selectObjects(['a'], 'a', ON);
    const c = clickSelection({ objects: slideObjects() }, sel(), 'bg', { shift: true });
    selectObjects(c!.ids, c!.primary, ON);
    expect(sel()).toEqual({ ids: ['a'], primary: 'a' });
  });
  it('a box select and select all never yield a background, even one grouped with an object', () => {
    // A background sharing a group with an object of the slide (`origin.group`): the box select takes the group whole.
    const grouped: SlideObject[] = [
      { ...backdrop(), origin: { src: 'pptx', role: 'bg', group: 7 } },
      rect('a', B(100, 100, 200, 200), { origin: { src: 'pptx', group: 7 } }),
      rect('b', B(500, 100, 200, 200)),
    ];
    for (const objects of [SLIDE, grouped]) {
      open(objects);
      const m = marqueeSelection(objects, { x0: -10, y0: -10, x1: 1930, y1: 1090 }, sel());
      selectObjects(m!.ids, m!.primary, ON);
      expect(sel().ids).toEqual(['a', 'b']);
      const all = selectAllIds(objects);
      selectObject(undefined);
      selectObjects(all!.ids, all!.primary, ON);
      expect(sel().ids).toEqual(['a', 'b']);
    }
  });
  it('the undo and redo selection restore drop a fixed background', () => {
    // A selection that holds a background (one made with the switch off, or restored with a session): an undo or a
    // redo hands back only what may be selected.
    selectObjects(['bg', 'a'], 'bg', OFF);
    expect(sel().ids).toEqual(['bg', 'a']);
    change((p) => ({ ...p, title: 'Renamed' }));
    undo(ON);
    expect(sel()).toEqual({ ids: ['a'], primary: 'a' });
    selectObjects(['bgpic'], 'bgpic', OFF);
    redo(ON);
    expect(sel()).toEqual({ ids: [], primary: undefined });
  });
  it('with OBJECT_LOCK_ON on, an unlocked background (none) or a position-only one is selectable like any object', () => {
    for (const lock of ['none', 'position'] as const) {
      open([{ ...backdrop(), lock }, rect('a', B(100, 100, 200, 200))]);
      selectObjects(['bg'], 'bg', ON_LOCK);
      expect(sel()).toEqual({ ids: ['bg'], primary: 'bg' });
    }
    // A stored 'all' stays fixed.
    open([{ ...backdrop(), lock: 'all' }, rect('a', B(100, 100, 200, 200))]);
    selectObjects(['bg'], 'bg', ON_LOCK);
    expect(sel().ids).toEqual([]);
  });
  it('every role bg kind is dropped: solid, gradient, frame pair, white plus picture, poster, Pro7 backdrop', () => {
    const KINDS: SlideObject[] = [
      backdrop(),
      rect('grad', B(0, 0, 1920, 1080), {
        origin: bg,
        gradient: {
          kind: 'linear',
          angle: 90,
          stops: [
            { at: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
            { at: 1, color: { r: 255, g: 255, b: 255, a: 1 } },
          ],
        },
      } as Partial<SlideObject> as never),
      rect('frame1', B(-100, 0, 100, 1080), { origin: bg }),
      rect('frame2', B(1920, 0, 100, 1080), { origin: bg }),
      picture('bgpic', B(0, 0, 1920, 1080), { origin: bg, crop: { l: 0.1, t: 0, r: 0, b: 0 } }),
      picture('poster', B(0, 0, 1920, 1080), { origin: bg, play: { mediaId: 'clip' } } as never),
      rect('pro7', B(0, 0, 1920, 1080), { origin: { src: 'pro7', role: 'bg' } }),
      rect('art', B(100, 100, 200, 200), { locked: true, origin: bg }),
    ];
    open([...KINDS, rect('a', B(100, 100, 200, 200))]);
    const ids = KINDS.map((o) => o.id);
    selectObjects([...ids, 'a'], ids[0], ON);
    expect(sel()).toEqual({ ids: ['a'], primary: 'a' });
    for (const id of ids) {
      selectObject(id, ON);
      expect(sel().ids, id).toEqual([]);
    }
  });
});

describe('BG_FIXED_ON off (0.16.1)', () => {
  it('the backdrop is selectable: a click on it selects it', () => {
    const c = clickSelection({ objects: slideObjects() }, sel(), 'bg');
    selectObjects(c!.ids, c!.primary, OFF);
    expect(sel()).toEqual({ ids: ['bg'], primary: 'bg' });
    selectObject('bgpic', OFF);
    expect(sel()).toEqual({ ids: ['bgpic'], primary: 'bgpic' });
    selectObjects(['bg', 'a'], 'bg', OFF);
    change((p) => ({ ...p, title: 'Renamed' }));
    undo(OFF);
    expect(sel()).toEqual({ ids: ['bg', 'a'], primary: 'bg' });
  });
});

it('the build: BG_FIXED_ON decides whether a click on the backdrop selects it', () => {
  selectObjects(['bg'], 'bg');
  expect(sel().ids).toEqual(BG_FIXED_ON ? [] : ['bg']);
});
