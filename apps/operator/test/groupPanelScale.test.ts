/**
 * 0.18 ES4 (`GROUP_SCALE_ON`) in the Object panel: the W/H fields of a whole group's box keep its aspect and scale
 * its content (font sizes, strokes, shadows), as the canvas's corner resize does (`transformSelection` with
 * `scaleContent`); a temporary multi-selection keeps 0.15.0's free resize of the boxes only. Red first.
 */
import type { TextObject } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { setSelectionBox } from '../src/views/editor/actions.ts';
import { openPresentation, selectObjects, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { selectionBoxWrite, wholeGroupSelected } from '../src/views/editor/GroupPanel.tsx';
import { groupBox } from '../src/views/editor/ops/group.ts';
import { B, deckOf, objectsOf, rect, textBox } from './ed2Fixtures.test-util.ts';

const objs = () => objectsOf(useEditor.getState().draft!);
const grouped = () => [
  textBox('t', B(100, 100, 400, 200), {
    style: { ...textBox('x', B(0, 0, 1, 1)).style, fontSizePx: 64 },
    origin: { src: 'ordo', group: 1 },
  }),
  rect('r', B(100, 400, 400, 200), {
    stroke: { width: 6, color: { r: 0, g: 0, b: 0, a: 1 } },
    origin: { src: 'ordo', group: 1 },
  }),
  rect('loose', B(900, 100, 200, 200)),
];

beforeEach(() => {
  const deck = deckOf(grouped());
  openPresentation(deck);
  selectSlide(deck.sections[0]!.slides[0]!.id);
});

describe('the panel box of a whole group (ES4)', () => {
  it('a whole group is selected only when every member and nothing else is', () => {
    const all = objs();
    const pick = (ids: string[]) => all.filter((o) => ids.includes(o.id));
    expect(wholeGroupSelected(pick(['t', 'r']), all)).toBe(true);
    expect(wholeGroupSelected(pick(['t']), all)).toBe(false);
    expect(wholeGroupSelected(pick(['t', 'r', 'loose']), all)).toBe(false);
    expect(wholeGroupSelected(pick(['r', 'loose']), all)).toBe(false);
  });
  it('W typed on a whole group keeps the aspect and scales the content; a loose selection resizes boxes only', () => {
    const from = B(100, 100, 400, 500);
    expect(selectionBoxWrite(from, { ...from, w: 200 }, true)).toEqual({
      to: { ...from, w: 200, h: 250 },
      scaleContent: true,
    });
    expect(selectionBoxWrite(from, { ...from, h: 1000 }, true).to).toEqual({ ...from, w: 800, h: 1000 });
    expect(selectionBoxWrite(from, { ...from, w: 200 }, false)).toEqual({
      to: { ...from, w: 200 },
      scaleContent: false,
    });
  });
  it('setSelectionBox with scaleContent halves the members’ font and stroke (one undo step)', () => {
    selectObjects(['t', 'r']);
    const from = groupBox(objs().filter((o) => o.id === 't' || o.id === 'r'))!;
    setSelectionBox({ ...from, w: from.w / 2, h: from.h / 2 }, { scaleContent: true });
    const t = objs().find((o) => o.id === 't') as TextObject;
    expect(t.style.fontSizePx).toBe(32);
    expect((objs().find((o) => o.id === 'r') as { stroke?: { width: number } }).stroke?.width).toBe(3);
  });
});
