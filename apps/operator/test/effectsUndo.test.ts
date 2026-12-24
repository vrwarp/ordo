/**
 * Deepen round 1, track E (design-editor-tools §3.3 "Undo / cost", §4.4): an Options slider's drag is one undo step
 * and one change of the slide's drawing, however it is dragged.
 * - A pointer drag is one undo step however long the pointer rests mid-drag (a rest past the 800 ms merge window
 *   used to split it), and two drags of the same slider are two steps however quickly they follow each other (they
 *   used to merge into one). The drag's key carries its gesture (`gestureKey`, the same rule as the Text look's).
 * - Keys pressed on a slider still merge within 800 ms.
 * - Each Options control has its own key: Softness then Distance, or a colour pick then a slider, within 800 ms are
 *   two steps (each effect's controls shared `fx:<id>:<effect>` and merged).
 * - The release writes nothing when the last value pushed was already written (no second write of the same value,
 *   so no second new object for the canvas, the whole drawing and the thumbnail to draw again).
 * Red first.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFx } from '../src/views/editor/Effects.tsx';
import { createSliderWriter } from '../src/views/editor/sliderWriter.ts';
import { FX_CONTROLS, fxKey } from '../src/views/editor/effects.ts';
import { change, openPresentation, selectSlide, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { setLiveLocked } from '../src/views/editor/lockedWrite.ts';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';

const white = { r: 255, g: 255, b: 255, a: 0.8 };
const box = { x: 100, y: 100, w: 800, h: 400, rotation: 0 };

function open() {
  openPresentation(
    Presentation.parse({
      id: 'fxundo',
      title: 'Deck',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            SlideSchema.parse({
              id: 's1',
              objects: [
                {
                  id: 'r',
                  type: 'shape',
                  shape: 'rect',
                  box,
                  fill: { r: 40, g: 90, b: 200, a: 1 },
                  glow: { radius: 10, color: white },
                  shadow: { dx: 4.243, dy: 4.243, blur: 8, color: { r: 0, g: 0, b: 0, a: 0.4 } },
                } as SlideObject,
              ],
            }),
          ],
        },
      ],
      arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
    }),
  );
  selectSlide('s1');
}

const set = (fn: (x: SlideObject) => SlideObject, key?: string): void =>
  change((p) => updateObject(p, 's1', 'r', fn), key);
const obj = () =>
  getSlide(useEditor.getState().draft!, 's1')!.objects[0] as SlideObject & {
    glow?: { radius: number };
    shadow?: { blur: number; dx: number; dy: number };
  };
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

/** A Glow size slider's writer (the panel's wiring: the control's key, the gesture's key while dragged). */
function glowSlider(f: ReturnType<typeof manualFrames>, onWrite?: () => void) {
  return createSliderWriter(
    () => 'r',
    (v, key) => {
      onWrite?.();
      writeFx(set, 'glow', { radius: v, color: white }, key);
    },
    { schedule: f.schedule, undoKey: fxKey('r', 'glow', 'size') },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  setLiveLocked(false);
  open();
});
afterEach(() => vi.useRealTimers());

describe('an Options slider: one undo step per drag', () => {
  it('a pointer drag with rests longer than the merge window is one step', () => {
    const f = manualFrames();
    const w = glowSlider(f);
    w.begin();
    w.push(14);
    f.step();
    vi.advanceTimersByTime(900);
    w.push(22);
    f.step();
    vi.advanceTimersByTime(2000);
    w.push(31);
    w.end();
    expect(obj().glow?.radius).toBe(31);
    expect(steps()).toBe(1);
    expect(obj().glow?.radius).toBe(10);
    w.dispose();
  });
  it('two drags of the same slider in quick succession are two steps', () => {
    const f = manualFrames();
    const w = glowSlider(f);
    w.begin();
    w.push(14);
    w.end();
    vi.advanceTimersByTime(100);
    w.begin();
    w.push(30);
    w.end();
    expect(steps()).toBe(2);
    w.dispose();
  });
  it('keys pressed still merge within 800 ms, and split after', () => {
    const f = manualFrames();
    const w = glowSlider(f);
    for (const v of [11, 12, 13, 14, 15]) {
      w.push(v);
      w.flush();
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(900);
    w.push(16);
    w.flush();
    expect(steps()).toBe(2);
    w.dispose();
  });
  it('the release writes nothing more when the last value was already written', () => {
    const f = manualFrames();
    let writes = 0;
    const w = glowSlider(f, () => writes++);
    w.begin();
    w.push(14);
    f.step();
    w.push(20);
    f.step();
    const before = useEditor.getState().draft;
    w.end();
    expect(writes).toBe(2);
    expect(useEditor.getState().draft).toBe(before);
    w.dispose();
  });
  it('the lock engaging mid-drag still drops the pending value', () => {
    const f = manualFrames();
    const w = glowSlider(f);
    w.begin();
    w.push(14);
    f.step();
    w.push(40);
    setLiveLocked(true);
    w.end();
    expect(obj().glow?.radius).toBe(14);
    setLiveLocked(false);
    w.dispose();
  });
});

describe('each Options control has its own undo key', () => {
  it('keys are distinct per control and per object; the effect stays in the key', () => {
    const keys = FX_CONTROLS.map(([e, c]) => fxKey('r', e, c));
    expect(new Set(keys).size).toBe(FX_CONTROLS.length);
    for (const [e, c] of FX_CONTROLS) {
      expect(fxKey('r', e, c)).not.toBe(fxKey('q', e, c));
      expect(fxKey('r', e, c).startsWith(`${fxKey('r', e)}:`)).toBe(true);
    }
    expect(FX_CONTROLS).toEqual(
      expect.arrayContaining([
        ['shadow', 'softness'],
        ['shadow', 'distance'],
        ['shadow', 'colour'],
        ['glow', 'size'],
        ['glow', 'colour'],
        ['reflection', 'size'],
        ['reflection', 'gap'],
        ['softEdge', 'size'],
      ]),
    );
  });
  it('Softness then Distance within 800 ms are two undo steps', () => {
    const f = manualFrames();
    const soft = createSliderWriter(
      () => 'r',
      (v, key) => writeFx(set, 'shadow', { ...obj().shadow!, blur: v }, key),
      { schedule: f.schedule, undoKey: fxKey('r', 'shadow', 'softness') },
    );
    const dist = createSliderWriter(
      () => 'r',
      (v, key) => writeFx(set, 'shadow', { ...obj().shadow!, dx: v, dy: v }, key),
      { schedule: f.schedule, undoKey: fxKey('r', 'shadow', 'distance') },
    );
    soft.push(20);
    soft.flush();
    vi.advanceTimersByTime(100);
    dist.push(9);
    dist.flush();
    expect(steps()).toBe(2);
    soft.dispose();
    dist.dispose();
  });
});
