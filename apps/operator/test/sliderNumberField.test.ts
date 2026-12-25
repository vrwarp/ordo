/**
 * ed1 EO-1 (`SLIDER_FIELDS_ON`): SliderNumberField, a range slider with a number field, and its shared writer
 * (`views/editor/sliderWriter.ts`): one undo step per pointer drag, keys merging as keys, one write per frame, the
 * lock engaging mid-drag dropping the pending write; a stored value outside the slider's range shown exactly in the
 * field with the slider at its end, and nothing written for it. With the switch on, the panel's Rotation, Opacity,
 * Corner radius and Outline width are such controls; off, the panel is 0.15.0's (test/ObjectPanel.test.ts).
 * Red first.
 */
import { readFileSync } from 'node:fs';
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SliderNumberField } from '../src/components/fields.tsx';
import { change, openPresentation, selectSlide, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { setLiveLocked } from '../src/views/editor/lockedWrite.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';
import { createSliderWriter } from '../src/views/editor/sliderWriter.ts';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

const box = { x: 100, y: 100, w: 800, h: 400, rotation: 270 };
const OBJECTS = [
  {
    id: 'r',
    type: 'shape',
    shape: 'rect',
    box,
    radius: 500,
    fill: { r: 40, g: 90, b: 200, a: 1 },
    stroke: { width: 3, color: { r: 255, g: 255, b: 255, a: 1 } },
    opacity: 1,
  } as SlideObject,
  {
    id: 't',
    type: 'text',
    box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
    text: 'Hi',
    style: { fontFamily: 'Inter', fontSizePx: 40, color: { r: 255, g: 255, b: 255, a: 1 } } as never,
    opacity: 0.5,
  } as SlideObject,
];

function open() {
  openPresentation(
    Presentation.parse({
      id: 'sl',
      title: 'Deck',
      kind: 'slides',
      sections: [
        { id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects: OBJECTS })] },
      ],
      arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
    }),
  );
  selectSlide('s1');
}

const obj = (id = 'r') => getSlide(useEditor.getState().draft!, 's1')!.objects.find((o) => o.id === id)!;
const setOpacity = (v: number, key: string | undefined) =>
  change((p) => updateObject(p, 's1', 'r', (x) => ({ ...x, opacity: v / 100 })), key);
const setRadius = (v: number, key: string | undefined) =>
  change((p) => updateObject(p, 's1', 'r', (x) => ({ ...x, radius: v }) as SlideObject), key);
const steps = () => {
  let n = 0;
  while (useEditor.getState().canUndo) {
    undo();
    n++;
  }
  return n;
};
function manualFrames() {
  const queue: (() => void)[] = [];
  return {
    schedule(fn: () => void) {
      queue.push(fn);
      return () => {
        const i = queue.indexOf(fn);
        if (i >= 0) queue.splice(i, 1);
      };
    },
    step() {
      for (const fn of queue.splice(0)) fn();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  setLiveLocked(false);
  open();
});
afterEach(() => {
  setLiveLocked(false);
  vi.useRealTimers();
});

describe('the slider writer (EO-1)', () => {
  it('one pointer drag of 30 moves is one undo step, at most one write per frame', () => {
    const f = manualFrames();
    let writes = 0;
    const w = createSliderWriter(
      () => 'r',
      (v, k) => {
        writes++;
        setOpacity(v, k);
      },
      {
        schedule: f.schedule,
        undoKey: 'opacity:r',
      },
    );
    w.begin();
    for (let i = 1; i <= 30; i++) {
      w.push(100 - i);
      if (i % 3 === 0) {
        f.step();
        vi.advanceTimersByTime(1000);
      }
    }
    w.end();
    expect(writes).toBe(10);
    expect(obj().opacity).toBeCloseTo(0.7);
    expect(steps()).toBe(1);
    w.dispose();
  });

  it('a value pushed for one object is never written to another (the selection changed within the frame)', () => {
    const f = manualFrames();
    let current = 'r';
    const written: string[] = [];
    const w = createSliderWriter(
      () => current,
      () => written.push(current),
      { schedule: f.schedule, undoKey: 'look:r' },
    );
    w.begin();
    w.push(5);
    current = 't';
    f.step();
    w.end();
    expect(written).toEqual([]);
    w.dispose();
  });

  it('the Text look sliders are on the shared writer, with no frame writer of their own', () => {
    const src = readFileSync(new URL('../src/views/editor/TextLook.tsx', import.meta.url), 'utf8');
    const shared = readFileSync(new URL('../src/views/editor/LookSlider.tsx', import.meta.url), 'utf8');
    expect(shared).toContain('useSliderWriter(id, slideId, undoKey,');
    expect(src).not.toMatch(/createFrameWriter|useFrameWriter/);
    // Every Text look slider names the object it writes.
    const sliders = src.match(/<LookSlider\b[^>]*?>/gs) ?? [];
    expect(sliders.length).toBeGreaterThan(5);
    for (const tag of sliders) expect(tag).toContain('id={o.id}');
  });

  it('keys within 800 ms are one step; two controls are two steps', () => {
    const f = manualFrames();
    const a = createSliderWriter(() => 'r', setOpacity, { schedule: f.schedule, undoKey: 'opacity:r' });
    const b = createSliderWriter(() => 'r', setRadius, { schedule: f.schedule, undoKey: 'shape:r:radius' });
    a.push(90);
    a.flush();
    vi.advanceTimersByTime(300);
    a.push(80);
    a.flush();
    vi.advanceTimersByTime(300);
    b.push(20);
    b.flush();
    expect(steps()).toBe(2);
    a.dispose();
    b.dispose();
  });

  it('the lock engaging mid-drag drops the pending write and writes nothing more', () => {
    const f = manualFrames();
    let writes = 0;
    const w = createSliderWriter(
      () => 'r',
      (v, k) => {
        writes++;
        setOpacity(v, k);
      },
      { schedule: f.schedule, undoKey: 'opacity:r' },
    );
    w.begin();
    w.push(50);
    setLiveLocked(true);
    f.step();
    w.push(40);
    w.end();
    expect(writes).toBe(0);
    expect(obj().opacity).toBe(1);
    w.dispose();
  });
});

describe('SliderNumberField (EO-1)', () => {
  it('a stored value outside the slider shows exactly in the field and the slider at its end', () => {
    const h = renderToStaticMarkup(
      createElement(SliderNumberField, {
        label: 'Rotation',
        value: 270,
        sliderMin: -180,
        sliderMax: 180,
        suffix: '°',
        onValue: () => {},
        onCommit: () => {},
      }),
    );
    expect(h).toMatch(/type="range"[^>]*aria-label="Rotation"/);
    expect(h).toMatch(/type="range"[^>]*value="180"/);
    expect(h).toMatch(/type="number"[^>]*value="270"/);
  });
});

describe('the panel with SLIDER_FIELDS_ON (EO-1)', () => {
  const panel = (o: SlideObject, sliders: boolean) =>
    renderToStaticMarkup(
      createElement(
        EditorToolsContext.Provider,
        {
          value: toolsOf({
            insert: false,
            wordart: false,
            shapes: false,
            effects: false,
            // ed1: EO-1 alone on the 0.15.0 panel (the build ships OPTIONS_PANEL_ON on).
            options: { ...ALL_OPTIONS_OFF, sliders },
          }),
        },
        createElement(ObjectPanel, { o, readOnly: false }),
      ),
    );
  const hasSlider = (h: string, name: string) =>
    new RegExp(`type="range"[^>]*aria-label="${name}"`).test(h) &&
    new RegExp(`type="number"[^>]*aria-label="${name}"`).test(h);

  it('Rotation, Opacity, Corner radius and Outline width are slider + number', () => {
    const h = panel(obj('r'), true);
    for (const n of ['Rotation', 'Opacity', 'Corner radius', 'Outline width'])
      expect(hasSlider(h, n), n).toBe(true);
    // The imported rotation 270 and radius 500: shown exactly, no write.
    expect(h).toMatch(
      /type="number"[^>]*aria-label="Rotation"[^>]*value="270"|value="270"[^>]*aria-label="Rotation"/,
    );
    expect(useEditor.getState().canUndo).toBe(false);
    const t = panel(obj('t'), true);
    for (const n of ['Rotation', 'Opacity']) expect(hasSlider(t, n), n).toBe(true);
  });

  it('off, no slider for them', () => {
    const h = panel(obj('r'), false);
    for (const n of ['Rotation', 'Opacity', 'Outline width']) expect(hasSlider(h, n), n).toBe(false);
  });
});
