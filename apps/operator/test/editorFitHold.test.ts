/**
 * 0.16.0 N4 (design/27 §11 "Unedited imported boxes"): the editor's every change goes through `releaseFitHolds`, so
 * an imported shrink-to-fit box loses its mark (`TextStyle.fitHold`: drawn at PowerPoint's stored scale even when it
 * overflows) once its text, size or face is edited, and the engine fits it again; a recolour or a move keeps it, and
 * undo brings it back with the text. The stored scale itself stays (the engine fits from it as before N4).
 */
import { DEFAULT_THEME, type Presentation, type TextObject } from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { change, openPresentation, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { updateObject } from '../src/views/editor/ops.ts';
import { canRefit, editText, formatRange, refitText } from '../src/views/editor/ops/text.ts';

const held: TextObject = {
  id: 't1',
  type: 'text',
  box: { x: 100, y: 100, w: 800, h: 300, rotation: 0 },
  text: 'Grace and peace to you from God our Father',
  style: {
    ...DEFAULT_THEME.textBoxDefaults,
    lineModel: 'office',
    autofit: 'shrink',
    fitScale: { font: 0.8, spacing: 0.9 },
    fitHold: true,
  },
  opacity: 1,
};
const deck = (): Presentation => ({
  id: 'p1',
  rev: 4,
  title: 'Sunday',
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 's1', objects: [held] }] }],
  arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
  archived: false,
});
const box = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as TextObject;
const edit = (fn: (o: TextObject) => TextObject) =>
  change((p) => updateObject(p, 's1', 't1', (o) => fn(o as TextObject)));

beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
  openPresentation(deck());
});

describe('the editor and an imported box nobody has edited (N4)', () => {
  it('typing drops the mark (the box is fitted again) and keeps the stored scale; undo brings it back', () => {
    expect(box().style.fitHold).toBe(true);
    edit((o) => editText(o, `${o.text} and the Lord`));
    expect(box().style.fitHold).toBeUndefined();
    expect(box().style.fitScale).toEqual({ font: 0.8, spacing: 0.9 });
    undo();
    expect(box().style.fitHold).toBe(true);
  });

  it('a larger run, a resize and Re-fit text drop it', () => {
    edit((o) => formatRange(o, 0, 5, { sizeScale: 1.5 }));
    expect(box().style.fitHold).toBeUndefined();
    openPresentation(deck());
    edit((o) => ({ ...o, box: { ...o.box, h: 200 } }));
    expect(box().style.fitHold).toBeUndefined();
    openPresentation(deck());
    edit(refitText);
    expect(box().style.fitHold).toBeUndefined();
  });

  it('a recolour or a move keeps it', () => {
    edit((o) => formatRange(o, 0, 5, { color: { r: 200, g: 0, b: 0, a: 1 } }));
    edit((o) => ({ ...o, box: { ...o.box, x: 300 } }));
    expect(box().style.fitHold).toBe(true);
  });
});

describe('\'Re-fit text\' on an imported box that stores no scale (owner answer "Keep stored scale")', () => {
  // Such a box is drawn at full size where its mark holds (its own face or a metric clone; any face while
  // FIT_HOLD_SUBSTITUTES_ON is on), overflowing or not: 'Re-fit text' is the edit that fits it again (design/27 §11:
  // it clears the stored scale and with it the mark). It is offered whatever the faces: canRefit reads the style only.
  const { fitScale: _, ...bare } = held.style;
  const unscaled: TextObject = { ...held, style: bare };

  it('is offered and drops the mark (REFIT_HELD_ON, on)', () => {
    expect(canRefit(unscaled.style)).toBe(true);
    const out = refitText(unscaled);
    expect(out.style.fitHold).toBeUndefined();
    expect(out.style.fitScale).toBeUndefined();
    expect(out.style.autofit).toBe('shrink');
    // A box neither marked nor scaled has nothing to re-fit.
    expect(canRefit(out.style)).toBe(false);
    expect(refitText(out)).toBe(out);
    // A stored scale is offered as before, marked or not.
    expect(canRefit(held.style)).toBe(true);
    expect(canRefit({ ...held.style, fitHold: undefined })).toBe(true);
  });

  it('off: as before, not offered and a no-op', () => {
    expect(canRefit(unscaled.style, false)).toBe(false);
    expect(refitText(unscaled, false)).toBe(unscaled);
    expect(canRefit(held.style, false)).toBe(true);
    expect(refitText(held, false)).toEqual({ ...held, style: bare });
  });
});
