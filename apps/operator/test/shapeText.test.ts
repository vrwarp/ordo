/** A shape and its words as one (views/editor/ops/shapeText.ts, store/shapeWords.ts): which are, and what an edit does. */
import type { Presentation, ShapeObject, SlideObject, TextObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { typeInShape } from '../src/views/editor/actions/shapeText.ts';
import { deleteSelection, duplicateSelection, typeText, tabSelection } from '../src/views/editor/actions.ts';
import { groupCommandFor, ungroupSelection, setPairBox } from '../src/views/editor/actions/groups.ts';
import {
  change,
  currentObjects,
  currentSlide,
  openPresentation,
  redo,
  resetEditorSessionsForTests,
  selectObject,
  selectObjects,
  stopInlineEditing,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { groupObjects, transformGroup } from '../src/views/editor/ops/group.ts';
import { addRows, motionRows, patchRow, removeRow } from '../src/views/editor/ops/motion.ts';
import { newQr } from '../src/views/editor/ops/qr.ts';
import {
  newCalloutPair,
  newPresetShape,
  withAdj,
  withFlip,
  withPreset,
} from '../src/views/editor/ops/shapes.ts';
import {
  escapeFromPair,
  followShapes,
  holdsWords,
  pairOf,
  pairSelected,
  releaseInPair,
  textAreaOf,
  wordsOf,
} from '../src/views/editor/ops/shapeText.ts';
import { updateObject, updateSlide } from '../src/views/editor/ops.ts';
import { emitSlides, parseDeck } from '../../../packages/pptx-scene/src/index.ts';
import { body, buildDeck, para, run, solid, sp } from '../../../packages/pptx-scene/src/test-util.ts';
import { B, deckOf, objectsOf, picture, rect, textBox } from './ed2Fixtures.test-util.ts';

const G = (group: number, more = {}) => ({ origin: { src: 'ordo', group, ...more } });
const preset = (id: string, name: string, box = B(200, 200, 400, 400), more: Partial<ShapeObject> = {}) =>
  rect(id, box, { geom: { preset: name }, ...more });
/** A shape with words in its area, as typing makes them. */
const pair = (shape: ShapeObject, group = 1, text = 'Hello'): [ShapeObject, TextObject] => [
  { ...shape, ...G(group) },
  textBox(`${shape.id}-t`, textAreaOf(shape), { text, ...G(group) }),
];
const near = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(a[k], k).toBeCloseTo(b[k], 1);
};

describe('where the words of a shape go', () => {
  it('a rectangle’s whole box; less in an oval, a triangle and a bubble', () => {
    const box = B(100, 100, 400, 200);
    expect(textAreaOf(rect('r', box))).toMatchObject({ x: 100, y: 100, w: 400, h: 200 });
    const k = 0.5 - Math.SQRT1_2 / 2;
    near(
      textAreaOf(rect('o', box, { shape: 'ellipse' })),
      B(100 + 400 * k, 100 + 200 * k, 400 - 800 * k, 200 - 400 * k),
    );
    near(textAreaOf(preset('t', 'triangle', box)), B(200, 200, 200, 100));
  });

  it('follows flips, a turn and the adjust handles', () => {
    const t = preset('t', 'triangle', B(100, 100, 400, 200));
    near(textAreaOf({ ...t, flipV: true }), B(200, 100, 200, 100));
    // Turned a quarter: the area is beside the centre it was under.
    const turned = textAreaOf({ ...t, box: { ...t.box, rotation: 90 } });
    expect(turned.rotation).toBe(90);
    expect([turned.x + turned.w / 2, turned.y + turned.h / 2].map(Math.round)).toEqual([250, 200]);
    const lean = withAdj(t, 'adj', 0);
    expect(textAreaOf(lean).x).toBeCloseTo(100);
  });
});

describe('which text is a shape’s', () => {
  it('the one in its text area, in its group', () => {
    const objects = pair(preset('a', 'triangle'));
    expect(pairOf(objects, 'a')?.text.id).toBe('a-t');
    expect(pairOf(objects, 'a-t')?.shape.id).toBe('a');
    expect(pairSelected(objects, ['a-t', 'a'])).toBeDefined();
    expect(pairSelected(objects, ['a'])).toBeUndefined();
  });

  it('not a label in its corner or a caption under it, though they are two in a group', () => {
    const card = { ...rect('card', B(100, 100, 600, 400)), ...G(1) };
    for (const box of [B(120, 120, 200, 60), B(100, 520, 600, 80), B(100, 100, 600, 200)])
      expect(pairOf([card, textBox('label', box, G(1))], 'card')).toBeUndefined();
  });

  it('not ungrouped, not under the shape, and not the words of a line, a picture’s place or a QR code', () => {
    const [s, t] = pair(rect('a', B(0, 0, 300, 300)));
    expect(pairOf([s, { ...t, origin: undefined }], 'a')).toBeUndefined();
    expect(pairOf([t, s], 'a')).toBeUndefined();
    const line = { ...s, shape: 'line' as const };
    const place = { ...s, origin: { src: 'ordo', role: 'picture', group: 1 } };
    for (const o of [line, place, { ...s, locked: true }, newQr('church.org'), preset('l', 'line')])
      expect(holdsWords(o)).toBe(false);
    expect(pairOf([line, t], 'a')).toBeUndefined();
  });

  it('what PowerPoint had as one shape, wherever in it the words lie', () => {
    const o = (role: string, shapeId = 4) => ({ origin: { src: 'pptx', role, shapeId, group: 9 } });
    const s = rect('s', B(100, 100, 600, 400), o('shape'));
    expect(pairOf([s, textBox('t', B(300, 380, 300, 90), o('text'))], 's')?.text.id).toBe('t');
    // Another shape's words, and its own once they were moved out of it.
    expect(pairOf([s, textBox('t', B(300, 380, 300, 90), o('text', 5))], 's')).toBeUndefined();
    expect(pairOf([s, textBox('t', B(300, 800, 300, 90), o('text'))], 's')).toBeUndefined();
  });

  it('every shape with words of an imported file, turned and flipped', () => {
    const shape = (id: number, geom: string, more = {}) =>
      sp({
        id,
        geom,
        x: 914_400,
        y: 914_400,
        cx: 3_657_600,
        cy: 1_828_800,
        fill: solid('1F4E79'),
        txBody: body(para(run('Words'))),
        ...more,
      });
    const deck = buildDeck({
      slides: [
        {
          shapes: [
            shape(2, 'rect'),
            shape(3, 'ellipse'),
            shape(4, 'triangle', { flipV: true }),
            shape(5, 'wedgeRoundRectCallout', { flipH: true }),
            shape(6, 'homePlate', { rot: 1_800_000 }),
          ].join(''),
        },
      ],
    });
    const objects = emitSlides(parseDeck(deck), {}).slides[0]!.slide.objects;
    const shapes = objects.filter((o) => o.type === 'shape' && o.origin?.role === 'shape') as ShapeObject[];
    expect(shapes).toHaveLength(5);
    for (const o of shapes) {
      const t = pairOf(objects, o.id)?.text;
      expect(t?.text, o.geom?.preset).toBe('Words');
      near(t!.box, textAreaOf(o));
    }
  });

  it('each in a larger group', () => {
    const objects = [
      ...pair(rect('a', B(0, 0, 300, 300))),
      ...pair(preset('b', 'triangle')),
      textBox('c', B(0, 900, 300, 60), G(1)),
    ];
    expect(pairOf(objects, 'a')?.text.id).toBe('a-t');
    expect(pairOf(objects, 'b')?.text.id).toBe('b-t');
    expect(pairOf(objects, 'c')).toBeUndefined();
  });

  it('words laid on a callout before they were grouped are typed in, not doubled', () => {
    const [s, t] = pair(preset('a', 'wedgeRectCallout'));
    const old = [
      { ...s, origin: undefined },
      { ...t, origin: undefined },
    ];
    expect(wordsOf(old, 'a')?.id).toBe('a-t');
    expect(pairOf(old, 'a')).toBeUndefined();
    const [shape, words] = newCalloutPair(
      { textBoxDefaults: t.style } as never,
      'cloudCallout',
      { cx: 500, cy: 500 },
      { r: 0, g: 0, b: 0, a: 1 },
    );
    expect(pairOf([shape, words], shape.id)?.text.id).toBe(words.id);
  });
});

describe('an edit of the shape', () => {
  const edit = (objects: SlideObject[], id: string, fn: (o: SlideObject) => SlideObject) => {
    const was = deckOf(objects);
    return objectsOf(followShapes(was, updateObject(was, 's1', id, fn)));
  };
  const words = (o: SlideObject[]) => o.find((x): x is TextObject => x.id === 'a-t')!;
  const shape = (o: SlideObject[]) => o.find((x): x is ShapeObject => x.id === 'a')!;

  it('a new size, geometry, adjusting, flip or turn puts the words in the new area at their size', () => {
    const objects = pair(preset('a', 'triangle'));
    const edits: ((o: ShapeObject) => ShapeObject)[] = [
      (o) => ({ ...o, box: { ...o.box, w: 900 } }),
      (o) => withPreset(o, 'ellipse'),
      (o) => withPreset(o, 'rect'),
      (o) => withAdj(o, 'adj', 10_000),
      (o) => withFlip(o, 'v'),
      (o) => ({ ...o, box: { ...o.box, rotation: 30 } }),
    ];
    for (const fn of edits) {
      const out = edit(objects, 'a', (o) => fn(o as ShapeObject));
      expect(words(out).box).toEqual(textAreaOf(shape(out)));
      expect(words(out).box).not.toEqual(objects[1].box);
      expect(words(out).style).toBe(objects[1].style);
      expect(pairOf(out, 'a')).toBeDefined();
    }
  });

  it('only moved, or changed in colour: the words are left', () => {
    const objects = pair(preset('a', 'triangle'));
    expect(words(edit(objects, 'a', (o) => ({ ...o, box: { ...o.box, x: 900 } })))).toBe(objects[1]);
    expect(words(edit(objects, 'a', (o) => ({ ...o, opacity: 0.5 })))).toBe(objects[1]);
  });

  it('upside-down and upright words keep their turn in it', () => {
    for (const turn of [180, 90]) {
      const [s, t] = pair(rect('a', B(100, 100, 400, 200)));
      const box = turn === 90 ? B(200, 0, 200, 400, 90) : B(100, 100, 400, 200, 180);
      const out = edit([s, { ...t, box }], 'a', (o) => ({ ...o, box: B(100, 100, 800, 200) }));
      expect(words(out).box).toEqual(turn === 90 ? B(400, -200, 200, 800, 90) : B(100, 100, 800, 200, 180));
    }
  });

  it('in a larger group resized as one, the words stay in their shape', () => {
    const was = deckOf([...pair(preset('a', 'triangle')), textBox('c', B(200, 700, 400, 60), G(1))]);
    const from = B(200, 200, 400, 560);
    const next = transformGroup(was, 's1', ['a', 'a-t', 'c'], from, B(200, 200, 800, 1120), {
      scaleContent: true,
    });
    const out = objectsOf(followShapes(was, next));
    near(words(out).box, textAreaOf(shape(out)));
    expect(words(out).style.fontSizePx).toBe(128);
  });
});

describe('chosen as one', () => {
  const two = {
    objects: [...pair(rect('a', B(0, 0, 300, 300))), textBox('z', B(900, 0, 90, 90))] as SlideObject[],
  };
  const big = {
    objects: [...pair(rect('a', B(0, 0, 300, 300))), textBox('c', B(0, 900, 300, 60), G(1))] as SlideObject[],
  };
  const still = { moved: false };
  it('a second click takes nothing out of a pair, and the pair out of a larger group', () => {
    expect(releaseInPair(two, { ids: ['a', 'a-t'] }, 'a-t', still)).toBeUndefined();
    expect(releaseInPair(big, { ids: ['a', 'a-t', 'c'] }, 'a-t', still)).toEqual({
      ids: ['a', 'a-t'],
      primary: 'a',
    });
    expect(releaseInPair(big, { ids: ['a', 'a-t'] }, 'a', still)).toBeUndefined();
    expect(releaseInPair(big, { ids: ['a', 'a-t'] }, 'c', still)).toEqual({ ids: ['c'], primary: 'c' });
    expect(releaseInPair(big, { ids: ['a', 'a-t', 'c'] }, 'c', still)).toEqual({ ids: ['c'], primary: 'c' });
  });
  it('Escape goes up by way of the pair', () => {
    expect(escapeFromPair(big, ['a-t'])?.ids).toEqual(['a', 'a-t']);
    expect(escapeFromPair(big, ['a', 'a-t'])?.ids).toEqual(['a', 'a-t', 'c']);
    expect(escapeFromPair(two, ['a', 'a-t'])).toBeUndefined();
    expect(escapeFromPair(two, ['z'])).toBeUndefined();
  });
});

describe('what moves on a slide', () => {
  it('the pair is one row, changed and removed as one', () => {
    const s = addRows(currentOf([...pair(rect('a', B(0, 0, 300, 300))), textBox('z', B(900, 0, 90, 90))]), [
      'a',
      'a-t',
      'z',
    ]);
    const rows = motionRows(s);
    expect(rows.map((r) => [r.object?.id, r.from, r.to])).toEqual([
      ['a', 0, 1],
      ['z', 2, 2],
    ]);
    const later = patchRow(s, rows[0]!, { effect: 'wipe', dir: 'l', start: 'after' });
    expect(later.build!.map((e) => [e.effect, e.start])).toEqual([
      ['wipe', 'after'],
      ['wipe', 'with'],
      ['fade', 'with'],
    ]);
    expect(motionRows(later)).toHaveLength(2);
    expect(removeRow(s, rows[0]!).build!.map((e) => e.target?.objectId)).toEqual(['z']);
  });
});
function currentOf(objects: SlideObject[]) {
  return deckOf(objects).sections[0]!.slides[0]!;
}

describe('typing in a shape', () => {
  const open = (objects: SlideObject[], more: Partial<Presentation> = {}) => {
    openPresentation({ ...deckOf(objects), ...more });
    useEditor.setState({ slideId: 's1' });
  };
  const stored = () => objectsOf(useEditor.getState().draft!);
  const typing = () => useEditor.getState().inlineEditingId!;
  beforeEach(() => resetEditorSessionsForTests());

  it('makes a box with the first thing typed, right over the shape; one undo takes it out', () => {
    open([preset('a', 'triangle'), picture('p', B(0, 0, 50, 50))]);
    selectObject('a');
    expect(typeInShape('a')).toBe(true);
    const id = typing();
    expect(stored().map((o) => o.id)).toEqual(['a', 'p']);
    expect(currentObjects().map((o) => o.id)).toEqual([id]);
    expect(useEditor.getState()).toMatchObject({ dirty: false, canUndo: false });
    typeText(id, 'H');
    typeText(id, 'Hi');
    expect(stored().map((o) => o.id)).toEqual(['a', id, 'p']);
    const t = stored()[1] as TextObject;
    expect(t).toMatchObject({ text: 'Hi', style: { align: 'center', valign: 'middle', autofit: 'shrink' } });
    // White reads on the dark blue.
    expect(t.style.color).toMatchObject({ r: 255, g: 255, b: 255 });
    expect(t.box).toEqual(textAreaOf(stored()[0] as ShapeObject));
    stopInlineEditing();
    expect(useEditor.getState().objectIds).toEqual(['a', id]);
    undo();
    expect(stored()).toEqual([preset('a', 'triangle'), picture('p', B(0, 0, 50, 50))]);
    redo();
    expect(stored()).toHaveLength(3);
  });

  it('leaves nothing, and nothing to undo, when nothing was typed', () => {
    open([rect('a', B(0, 0, 300, 300))]);
    const before = useEditor.getState().draft;
    selectObject('a');
    typeInShape('a');
    stopInlineEditing();
    expect(useEditor.getState()).toMatchObject({
      draft: before,
      canUndo: false,
      dirty: false,
      objectIds: ['a'],
    });
    expect(useEditor.getState().shapeWords).toBeUndefined();
    // Nor typed and taken back.
    typeInShape('a');
    typeText(typing(), 'x');
    typeText(typing(), '');
    selectObject(undefined);
    expect(stored()).toEqual([rect('a', B(0, 0, 300, 300))]);
    expect(useEditor.getState()).toMatchObject({ canUndo: false, dirty: false, objectIds: [] });
  });

  it('the words deleted: the shape alone, in no group; Undo gives them back', () => {
    open(pair(rect('a', B(0, 0, 300, 300))));
    selectObjects(['a', 'a-t'], 'a');
    expect(typeInShape('a')).toBe(true);
    expect(useEditor.getState().textRange.caret).toBe(5);
    typeText('a-t', '');
    stopInlineEditing();
    expect(stored()).toEqual([rect('a', B(0, 0, 300, 300))]);
    expect(useEditor.getState().objectIds).toEqual(['a']);
    undo();
    expect(stored()).toMatchObject([{ id: 'a' }, { id: 'a-t', text: 'Hello' }]);
  });

  it('in a larger group the words join it, and go without breaking it', () => {
    const c = textBox('c', B(0, 900, 300, 60), G(7));
    open([rect('a', B(0, 0, 300, 300), G(7)), c]);
    selectObject('a');
    typeInShape('a');
    const id = typing();
    typeText(id, 'Hi');
    expect(stored().map((o) => o.origin?.group)).toEqual([7, 7, 7]);
    expect(pairOf(stored(), 'a')?.text.id).toBe(id);
    typeText(id, '');
    stopInlineEditing();
    expect(stored()).toEqual([rect('a', B(0, 0, 300, 300), G(7)), c]);
  });

  it('Tab stops once at a shape with its words, and Enter types in them', () => {
    open([...pair(rect('a', B(0, 0, 300, 300))), textBox('c', B(0, 900, 300, 60))]);
    expect(tabSelection(false)).toBe(true);
    expect(useEditor.getState()).toMatchObject({ objectIds: ['a', 'a-t'], objectId: 'a-t' });
    expect(typeInShape(useEditor.getState().objectId!)).toBe(true);
    expect(typing()).toBe('a-t');
    stopInlineEditing();
    expect(tabSelection(false)).toBe(true);
    expect(useEditor.getState().objectIds).toEqual(['c']);
  });

  it('comes in with the shape', () => {
    const s = addRows(currentOf([rect('a', B(0, 0, 300, 300))]), ['a']);
    open([]);
    change((p) => updateSlide(p, 's1', () => s));
    typeInShape('a');
    const id = typing();
    typeText(id, 'Hi');
    expect(currentSlide()!.build).toMatchObject([
      { start: 'click', target: { objectId: 'a' } },
      { start: 'with', target: { objectId: id } },
    ]);
  });

  it('not in what is locked, or has no words', () => {
    open([
      rect('a', B(0, 0, 300, 300), { lock: 'all' }),
      rect('l', B(0, 0, 300, 20), { shape: 'line' }),
      picture('p', B(0, 0, 50, 50)),
      { ...newQr('church.org'), id: 'q' },
    ]);
    for (const id of ['a', 'l', 'p', 'q']) expect(typeInShape(id), id).toBe(false);
    useEditor.setState({ liveLocked: true });
    expect(typeInShape('a')).toBe(false);
    useEditor.setState({ liveLocked: false });
  });

  it('on a song the words in a shape never become the lyrics', () => {
    open([rect('a', B(0, 0, 300, 300)), textBox('lyrics', B(0, 500, 900, 300))], { kind: 'song' });
    typeInShape('a');
    typeText(typing(), 'Chorus');
    expect(currentSlide()!.lyricObjectId).toBe('lyrics');
  });

  it('duplicate, resize, ungroup and delete act on both', () => {
    open([...pair(rect('a', B(0, 0, 300, 300))), textBox('c', B(0, 900, 300, 60))]);
    selectObjects(['a', 'a-t'], 'a');
    duplicateSelection();
    expect(stored()).toHaveLength(5);
    const copy = pairSelected(stored(), useEditor.getState().objectIds)!;
    expect(copy.shape.origin!.group).not.toBe(1);
    setPairBox(copy.shape.id, B(500, 500, 700, 200));
    expect(pairOf(stored(), copy.shape.id)!.text.box).toEqual(B(500, 500, 700, 200));
    deleteSelection();
    expect(stored().map((o) => o.id)).toEqual(['a', 'a-t', 'c']);
    // Grouped with another thing and ungrouped again, the two are still one.
    change((p) => groupObjects(p, 's1', ['a', 'a-t', 'c']));
    selectObjects(['a', 'a-t'], 'a');
    expect(groupCommandFor(stored(), ['a', 'a-t'])).toBe('takeOut');
    selectObjects(['a', 'a-t', 'c'], 'c');
    ungroupSelection();
    expect(pairOf(stored(), 'a')).toBeDefined();
    expect(stored()[2]!.origin).toBeUndefined();
    selectObjects(['a', 'a-t'], 'a');
    ungroupSelection();
    expect(stored().every((o) => !o.origin)).toBe(true);
  });
});
