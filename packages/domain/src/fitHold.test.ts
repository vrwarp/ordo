/**
 * 0.16.0 N4: the import mark `TextStyle.fitHold` (an imported shrink-to-fit box drawn at PowerPoint's stored scale)
 * lasts until the box is edited. `releaseFitHolds` (the editor's every change) drops it from a box whose text, run
 * faces or sizes, paragraphs, width, height or line-moving box style changed, keeps it through a move, a turn, a
 * recolour or a re-anchor, and never gives it to a box that did not have it. Off (`on` false) it changes nothing.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { releaseFitHold, releaseFitHolds, withoutFitHold } from './fitHold.ts';
import { editText } from './textEdit.ts';
import type { Presentation, Slide, SlideObject, TextObject } from './schemas.ts';

const held: TextObject = {
  id: 't',
  type: 'text',
  box: { x: 100, y: 100, w: 600, h: 200, rotation: 0 },
  text: 'Grace and peace to you',
  runs: [{ start: 0, end: 5, fontWeight: 700 }],
  style: { ...DEFAULT_LYRIC_STYLE, autofit: 'shrink', fitScale: { font: 0.8, spacing: 0.9 }, fitHold: true },
  opacity: 1,
};
const other: SlideObject = {
  id: 'r',
  type: 'shape',
  box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
  shape: 'rect',
  opacity: 1,
  radius: 0,
} as unknown as SlideObject;

const pres = (objects: SlideObject[], more: Slide[] = []): Presentation =>
  ({
    id: 'p',
    title: 'p',
    sections: [{ id: 'sec', slides: [{ id: 's1', objects }, ...more] }],
  }) as unknown as Presentation;
const objOf = (p: Presentation, slide = 0, i = 0) => p.sections[0]!.slides[slide]!.objects[i] as TextObject;
const after = (fn: (o: TextObject) => TextObject) => {
  const prev = pres([other, held]);
  const next = pres([other, fn(held)]);
  return objOf(releaseFitHolds(prev, next), 0, 1);
};

describe('releaseFitHolds: an edit that can move lines drops the mark', () => {
  it.each([
    ['typing', (o: TextObject) => editText(o, `${o.text}!`)],
    ['a run size', (o: TextObject) => ({ ...o, runs: [{ start: 0, end: 5, sizeScale: 1.2 }] })],
    ['a run face', (o: TextObject) => ({ ...o, runs: [{ ...o.runs![0]!, fontFamily: 'Georgia' }] })],
    ['the box size', (o: TextObject) => ({ ...o, box: { ...o.box, w: 500 } })],
    ['the box height', (o: TextObject) => ({ ...o, box: { ...o.box, h: 150 } })],
    ['the box face', (o: TextObject) => ({ ...o, style: { ...o.style, fontFamily: 'Georgia' } })],
    ['the box font size', (o: TextObject) => ({ ...o, style: { ...o.style, fontSizePx: 40 } })],
    ['paragraph styles', (o: TextObject) => ({ ...o, paras: [{ lineSpacing: 1.5 }] })],
    [
      "'Re-fit text' (the stored scale cleared)",
      (o: TextObject) => {
        const { fitScale: _, ...style } = o.style;
        return { ...o, style };
      },
    ],
  ])('%s', (_name, fn) => {
    const o = after(fn);
    expect(o.style.fitHold).toBeUndefined();
    // Only the mark goes: the stored scale stays (the engine fits from it as before N4).
    if (_name !== "'Re-fit text' (the stored scale cleared)")
      expect(o.style.fitScale).toEqual(held.style.fitScale);
  });
});

describe('releaseFitHolds: an edit that moves no line keeps it', () => {
  it.each([
    ['a move', (o: TextObject) => ({ ...o, box: { ...o.box, x: 300, y: 10 } })],
    ['a turn', (o: TextObject) => ({ ...o, box: { ...o.box, rotation: 15 } })],
    ['the colour', (o: TextObject) => ({ ...o, style: { ...o.style, color: { r: 1, g: 2, b: 3, a: 1 } } })],
    [
      'the anchor and alignment',
      (o: TextObject) => ({ ...o, style: { ...o.style, valign: 'top', align: 'left' } }),
    ],
    [
      'a run colour',
      (o: TextObject) => ({ ...o, runs: [{ ...o.runs![0]!, color: { r: 9, g: 9, b: 9, a: 1 } }] }),
    ],
    ['the opacity', (o: TextObject) => ({ ...o, opacity: 0.5 })],
    ['a lock (0.17.0)', (o: TextObject) => ({ ...o, lock: 'all' }) as TextObject],
    ['a position lock (0.17.0)', (o: TextObject) => ({ ...o, lock: 'position' }) as TextObject],
  ] as const)('%s', (_name, fn) => {
    expect(after(fn as (o: TextObject) => TextObject).style.fitHold).toBe(true);
  });

  it('an untouched presentation, slide or object is returned as it is', () => {
    const p = pres([other, held]);
    expect(releaseFitHolds(p, p)).toBe(p);
    const moved = pres([{ ...other, box: { ...other.box, x: 5 } } as SlideObject, held]);
    expect(releaseFitHolds(p, moved)).toBe(moved);
  });
});

describe('releaseFitHolds never gives the mark', () => {
  it('a new box (pasted, duplicated) or one taking another box style leaves without it', () => {
    const prev = pres([other]);
    const next = releaseFitHolds(prev, pres([other, held]));
    expect(objOf(next, 0, 1).style.fitHold).toBeUndefined();
    const unmarked = { ...held, style: { ...held.style, fitHold: undefined } };
    expect(releaseFitHold(unmarked, held).style.fitHold).toBeUndefined();
  });

  it('a new box with a mark no unedited box in the state before carries leaves without it', () => {
    const prev = pres([other, held]);
    const inserted = { ...held, id: 'u', text: 'Something else' };
    expect(objOf(releaseFitHolds(prev, pres([other, held, inserted])), 0, 2).style.fitHold).toBeUndefined();
  });
});

describe('a copy of an unedited box keeps the mark (PowerPoint keeps the stored scale on a duplicate)', () => {
  it('a duplicated slide (new slide and box ids, nothing edited) keeps it', () => {
    const prev = pres([other, held]);
    const copy = {
      id: 's1-copy',
      objects: [
        { ...other, id: 'r2' },
        { ...held, id: 't2' },
      ],
    } as unknown as Slide;
    const next = releaseFitHolds(prev, pres([other, held], [copy]));
    expect(objOf(next, 1, 1).style.fitHold).toBe(true);
    expect(objOf(next, 0, 1).style.fitHold).toBe(true);
  });

  it('a box pasted on the same slide keeps it; one moved as it is pasted too', () => {
    const prev = pres([other, held]);
    const pasted = { ...held, id: 't2', box: { ...held.box, x: 400 } };
    expect(objOf(releaseFitHolds(prev, pres([other, held, pasted])), 0, 2).style.fitHold).toBe(true);
  });

  it('a copy edited in the same change (its lines can move) leaves without it', () => {
    const prev = pres([other, held]);
    const copy = { id: 's1-copy', objects: [editText({ ...held, id: 't2' }, 'changed')] } as unknown as Slide;
    expect(objOf(releaseFitHolds(prev, pres([other, held], [copy])), 1, 0).style.fitHold).toBeUndefined();
  });
});

describe('releaseFitHolds matching', () => {
  it('matches objects by id within their slide, slides by id across sections', () => {
    const prev = pres([held], [{ id: 's2', objects: [] } as unknown as Slide]);
    // the slides swapped places: the box is still the same one on the same slide
    const swapped = {
      ...prev,
      sections: [
        { ...prev.sections[0]!, slides: [prev.sections[0]!.slides[1]!, prev.sections[0]!.slides[0]!] },
      ],
    } as Presentation;
    expect(objOf(releaseFitHolds(prev, swapped), 1, 0).style.fitHold).toBe(true);
  });
});

describe('the switch off and withoutFitHold', () => {
  it('off, nothing is dropped', () => {
    const prev = pres([held]);
    const next = pres([editText(held, 'changed')]);
    expect(releaseFitHolds(prev, next, false)).toBe(next);
  });

  it('withoutFitHold drops only the mark, and returns a box without one as it is', () => {
    const o = withoutFitHold(held);
    expect(o.style.fitHold).toBeUndefined();
    expect(o.style.fitScale).toEqual(held.style.fitScale);
    expect(withoutFitHold(o)).toBe(o);
    expect(withoutFitHold(other)).toBe(other);
  });
});
