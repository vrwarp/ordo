/**
 * Review finding ux-5: the chart data grid's open state belongs to one editor session and one slide. It closes on a
 * slide change, when its chart leaves the slide (an undo of the insert, a delete) and stays closed when a redo brings
 * the chart back, and it closes when the editor is left (`parkActivePresentation`, the editor's unmount) or another
 * presentation is opened, so going back to the slide, redoing or re-entering the editor never reopens it.
 * Red first: with the module-level `useChartGrid` store all of these kept `openFor` and the dock came back.
 */
import { Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  change,
  chartGridOpen,
  closeChartGrid,
  enterPresentation,
  openChartGrid,
  openPresentation,
  parkActivePresentation,
  redo,
  resetEditorSessionsForTests,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { updateObject } from '../src/views/editor/ops.ts';
import { deleteObjects } from '../src/views/editor/ops/group.ts';
import { newChart } from '../src/views/editor/ops/chart.ts';

const colours = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
const chart = (id: string): SlideObject => ({ ...newChart('column', colours, 'Inter'), id });

function deck(id = 'gd'): Presentation {
  return Presentation.parse({
    id,
    title: 'Deck',
    kind: 'slides',
    sections: [
      {
        id: 'sec',
        label: 'Main',
        short: 'M',
        slides: [
          SlideSchema.parse({ id: 's1', objects: [chart('c1')] }),
          SlideSchema.parse({ id: 's2', objects: [] }),
        ],
      },
    ],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  });
}
const insertChart = (id: string) =>
  change((p) => ({
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => (s.id === 's1' ? { ...s, objects: [...s.objects, chart(id)] } : s)),
    })),
  }));

beforeEach(() => resetEditorSessionsForTests());
afterEach(() => resetEditorSessionsForTests());

describe('the chart data grid is per editor session (ux-5)', () => {
  it('opens for a chart on the slide shown, and closes on Done', () => {
    openPresentation(deck());
    expect(chartGridOpen()).toBeUndefined();
    openChartGrid('c1');
    expect(chartGridOpen()).toBe('c1');
    closeChartGrid();
    expect(chartGridOpen()).toBeUndefined();
    // Not for an object that is not a chart on the open slide.
    openChartGrid('nothing');
    expect(chartGridOpen()).toBeUndefined();
  });

  it('closes on a slide change and stays closed on returning to the slide', () => {
    openPresentation(deck());
    openChartGrid('c1');
    selectSlide('s2');
    expect(chartGridOpen()).toBeUndefined();
    selectSlide('s1');
    expect(chartGridOpen()).toBeUndefined();
  });

  it('closes when an undo takes its chart away, and a redo does not reopen it', () => {
    openPresentation(deck());
    insertChart('c2');
    openChartGrid('c2');
    undo();
    expect(chartGridOpen()).toBeUndefined();
    redo();
    expect(useEditor.getState().draft!.sections[0]!.slides[0]!.objects.map((o) => o.id)).toContain('c2');
    expect(chartGridOpen()).toBeUndefined();
  });

  it('stays open across an undo of its own data edit (the chart is still there)', () => {
    openPresentation(deck());
    openChartGrid('c1');
    change((p) => updateObject(p, 's1', 'c1', (o) => ({ ...o, opacity: 0.5 })));
    undo();
    expect(chartGridOpen()).toBe('c1');
  });

  it('closes when its chart is deleted, and a later undo of the delete does not reopen it', () => {
    openPresentation(deck());
    openChartGrid('c1');
    change((p) => deleteObjects(p, 's1', ['c1']));
    expect(chartGridOpen()).toBeUndefined();
    undo();
    expect(chartGridOpen()).toBeUndefined();
  });

  it('closes when the editor is left, so re-entering (clean or with a parked draft) shows it closed', async () => {
    openPresentation(deck());
    openChartGrid('c1');
    parkActivePresentation();
    expect(chartGridOpen()).toBeUndefined();
    // A dirty session parked and entered again.
    insertChart('c3');
    openChartGrid('c3');
    parkActivePresentation();
    await enterPresentation('gd');
    expect(useEditor.getState().dirty).toBe(true);
    expect(chartGridOpen()).toBeUndefined();
  });

  it('closes when another presentation is opened', () => {
    openPresentation(deck());
    openChartGrid('c1');
    openPresentation(deck('other'));
    expect(chartGridOpen()).toBeUndefined();
  });
});

describe('ed1 EP-2 (EDIT_LAYER_ON): grid typing batched to one store write per frame', () => {
  it('N keystrokes in one frame: one write, the last value wins, two cells both land', async () => {
    const { createGridBatch } = await import('../src/views/editor/gridBatch.ts');
    const queue: (() => void)[] = [];
    const schedule = (fn: () => void) => {
      queue.push(fn);
      return () => {
        const i = queue.indexOf(fn);
        if (i >= 0) queue.splice(i, 1);
      };
    };
    const writes: {
      g: { categories: string[]; series: { name: string; values: number[] }[] };
      key?: string;
    }[] = [];
    const b = createGridBatch((g, key) => writes.push({ g: g as never, key }), { schedule });
    const stored = { categories: ['a'], series: [{ name: 's', values: [1] }] };
    for (const v of [2, 23, 234]) {
      const g = b.base(stored as never) as typeof stored;
      b.push({ ...g, series: [{ ...g.series[0]!, values: [v] }] } as never, 'chart:c:cell:1:1');
    }
    const g2 = b.base(stored as never) as typeof stored;
    b.push({ ...g2, categories: ['x'] } as never, 'chart:c:cell:1:0');
    expect(writes).toHaveLength(0);
    for (const fn of queue.splice(0)) fn();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.g.series[0]!.values).toEqual([234]);
    expect(writes[0]!.g.categories).toEqual(['x']);
    b.dispose();
  });
  it('review editor-8: a grid write the live lock dropped is not written later under another cell', async () => {
    const { createGridBatch } = await import('../src/views/editor/gridBatch.ts');
    const { setLiveLocked } = await import('../src/views/editor/lockedWrite.ts');
    const queue: (() => void)[] = [];
    const schedule = (fn: () => void) => {
      queue.push(fn);
      return () => {
        const i = queue.indexOf(fn);
        if (i >= 0) queue.splice(i, 1);
      };
    };
    const writes: { g: { categories: string[]; series: { name: string; values: number[] }[] } }[] = [];
    const b = createGridBatch((g) => writes.push({ g: g as never }), { schedule });
    const stored = { categories: ['a'], series: [{ name: 's', values: [1] }] };
    // Typed '5' in a cell; the lock engages in the same frame: the write is dropped.
    const g = b.base(stored as never) as typeof stored;
    b.push({ ...g, series: [{ ...g.series[0]!, values: [5] }] } as never, 'chart:c:cell:1:1');
    setLiveLocked(true);
    for (const fn of queue.splice(0)) fn();
    setLiveLocked(false);
    expect(writes).toHaveLength(0);
    // Later, another cell: built on the stored grid, not on the dropped one.
    const g2 = b.base(stored as never) as typeof stored;
    b.push({ ...g2, categories: ['x'] } as never, 'chart:c:cell:1:0');
    for (const fn of queue.splice(0)) fn();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.g.series[0]!.values).toEqual([1]);
    expect(writes[0]!.g.categories).toEqual(['x']);
    b.dispose();
  });
});
