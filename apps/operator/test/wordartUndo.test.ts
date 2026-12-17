/**
 * Deepen round 1 (I + W, design-editor-tools §3 "Coalescing keys", §3.1 Undo): every W control's undo steps.
 * - A slider drag is one undo step however long the pointer rests mid-drag (a pause longer than the 800 ms merge
 *   window used to split it), and two drags of the same slider are two steps however quickly they follow each
 *   other (they used to merge). The drag's key carries its gesture (`gestureKey`).
 * - Keys pressed on a slider still merge within 800 ms (the e2e's five ArrowLeft presses are one step).
 * - Each Text look control has its own key: Softness then Distance within 800 ms are two steps (they shared one).
 * Red first.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { change, openPresentation, selectSlide, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { gestureKey } from '../src/views/editor/history.ts';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';
import { LOOK_CONTROLS, lookUndoKey } from '../src/views/editor/textLooks.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const deck = Presentation.parse({
  id: 'undodeck',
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
              id: 't',
              type: 'text',
              box: { x: 100, y: 100, w: 800, h: 200, rotation: 0 },
              text: 'Rejoice',
              style: { fontFamily: 'Inter', fontSizePx: 120, color: white },
              warp: { preset: 'textArchUp' },
              opacity: 1,
            } as SlideObject,
          ],
        }),
      ],
    },
  ],
});

const angle = (deg: number, key: string) =>
  change(
    (p) =>
      updateObject(p, 's1', 't', (o) =>
        o.type === 'text'
          ? ({ ...o, warp: { preset: 'textArchUp', adj: [['adj', deg * 60_000]] } } as SlideObject)
          : o,
      ),
    key,
  );
const adjOf = () => {
  const o = getSlide(useEditor.getState().draft!, 's1')!.objects[0]!;
  return o.type === 'text' ? o.warp?.adj?.[0]?.[1] : undefined;
};
const steps = () => {
  let n = 0;
  while (useEditor.getState().canUndo) {
    undo();
    n++;
  }
  return n;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  openPresentation(deck);
  selectSlide('s1');
});
afterEach(() => vi.useRealTimers());

describe('slider drags: one undo step per gesture', () => {
  it('a drag with a rest longer than the merge window is still one step', () => {
    const k = gestureKey('warp:t:adj', 1);
    angle(170, k);
    vi.advanceTimersByTime(900);
    angle(160, k);
    vi.advanceTimersByTime(2000);
    angle(150, k);
    expect(adjOf()).toBe(150 * 60_000);
    expect(steps()).toBe(1);
    expect(adjOf()).toBeUndefined();
  });
  it('two drags in quick succession are two steps', () => {
    angle(170, gestureKey('warp:t:adj', 1));
    vi.advanceTimersByTime(100);
    angle(160, gestureKey('warp:t:adj', 2));
    expect(steps()).toBe(2);
  });
  it('keys pressed on a slider still merge within 800 ms, and split after', () => {
    for (const d of [179, 178, 177, 176, 175]) {
      angle(d, 'warp:t:adj');
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(900);
    angle(174, 'warp:t:adj');
    expect(steps()).toBe(2);
  });
});

describe('each Text look control has its own undo key', () => {
  it('keys are distinct per control and per object', () => {
    const keys = LOOK_CONTROLS.map((c) => lookUndoKey('t', c));
    expect(new Set(keys).size).toBe(LOOK_CONTROLS.length);
    expect(LOOK_CONTROLS).toEqual(
      expect.arrayContaining([
        'fill',
        'glowColour',
        'outline',
        'outlineColour',
        'shadowBlur',
        'shadowDistance',
      ]),
    );
    for (const c of LOOK_CONTROLS) expect(lookUndoKey('t', c)).not.toBe(lookUndoKey('u', c));
    expect(lookUndoKey('t', 'bendAdjust')).toBe('warp:t:adj');
  });
});
