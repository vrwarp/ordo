/**
 * Track K's editor surfaces (spec-K D6), server-rendered: the Chart insert entry (last in the registry, so the island,
 * the coarse Insert panel and the Ctrl/Cmd+K palette all list it) only with `CHART_ON` (injected both ways), the chart
 * gallery's five tiles, the Object panel's Chart section in place of the shape fields for a chart shape (and the
 * 0.14.0 shape section with charts off), the data grid's markup (series header, category column, Add row, Add series,
 * removal, everything disabled under the lock) and the post-insert focus section. Red first.
 */
import { DEFAULT_THEME, Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ChartDataGrid, ChartGallery } from '../src/views/editor/ChartTools.tsx';
import { openPresentation, selectObject, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { insertEntries, insertFocusSection, paletteEntries } from '../src/views/editor/insertKinds.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { newChart } from '../src/views/editor/ops/chart.ts';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';

const ALL = { insert: true, wordart: true, shapes: true, effects: true };
const ON = toolsOf({ ...ALL, charts: true });
const OFF = toolsOf({ ...ALL, charts: false });
const colours = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
const chart = { ...newChart('column', colours, 'Inter'), id: 'chart' };
const html = (el: ReactElement) => renderToStaticMarkup(el);
const withTools = (tools: typeof ON, el: ReactElement) =>
  createElement(EditorToolsContext.Provider, { value: tools }, el);

function seedDeck(objects: SlideObject[]) {
  const deck = Presentation.parse({
    id: 'chartdeck',
    title: 'Deck',
    kind: 'slides',
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects })] }],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  });
  openPresentation(deck);
  useEditor.setState({ slideId: 's1' });
  return deck;
}
afterEach(() => {
  useEditor.setState({
    id: undefined,
    draft: undefined,
    base: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
  });
});

// The editor-tools galleries, sections and bar actions load on first use (editorParts.tsx, deepen 2 BND); a server
// render shows a part once its module has loaded, as the editor does a moment after the first render.
beforeAll(() => preloadEditorParts());

describe('the Chart insert entry (track K)', () => {
  it('is listed after the objects, before Countdown, with charts on, and nowhere with them off', () => {
    expect(
      insertEntries(ON)
        .map((k) => k.id)
        .slice(-4),
    ).toEqual(['chart', 'countdown', 'qr', 'sound']);
    expect(paletteEntries(ON).find((k) => k.id === 'chart')?.paletteTitle).toBe('Insert: Chart…');
    expect(insertEntries(OFF).map((k) => k.id)).not.toContain('chart');
    expect(insertEntries(OFF).map((k) => k.id)).toEqual(
      insertEntries(ON)
        .map((k) => k.id)
        .filter((id) => id !== 'chart'),
    );
  });

  it('the gallery offers Column, Bar, Line, Pie and Progress as 44 px-capable tiles in a grid', () => {
    const m = html(
      createElement(ChartGallery, {
        theme: DEFAULT_THEME,
        tools: ON,
        colours: { ...colours, line: colours.ink },
        onInsert: () => {},
      }),
    );
    expect([...m.matchAll(/data-chart="([a-z]+)"/g)].map((x) => x[1])).toEqual([
      'column',
      'bar',
      'line',
      'pie',
      'progress',
    ]);
    expect(m).toContain('aria-label="Progress"');
    expect(m).toContain('role="grid"');
    expect(m).toContain('class="ins-shape-tile"');
  });

  it('the editor passes an injected chart switch to its island (on: a Chart entry; off: none)', async () => {
    const deck = seedDeck([]);
    const state = { id: deck.id, draft: deck, base: deck, slideId: 's1', objectId: undefined, objectIds: [] };
    Object.assign(useEditor.getInitialState(), state);
    useEditor.setState(state);
    const { EditorView } = await import('../src/views/editor/EditorView.tsx');
    const kinds = (tools: typeof ON) =>
      [
        ...html(createElement(EditorView, { id: 'chartdeck', tools })).matchAll(
          /data-insert-kind="([a-z]+)"/g,
        ),
      ].map((x) => x[1]);
    expect(kinds(ON)).toContain('chart');
    expect(kinds(OFF)).not.toContain('chart');
  });

  it('after an insert the focus goes to the Chart section (coarse)', () => {
    expect(insertFocusSection(chart)).toBe('chart');
  });
});

describe('the Chart section', () => {
  it('stands in for the shape fields of a chart shape with charts on', () => {
    seedDeck([chart]);
    selectObject('chart');
    const m = html(withTools(ON, createElement(ObjectPanel, { o: chart, readOnly: false })));
    expect(m).toContain('data-ed-section="chart"');
    expect(m).not.toContain('data-ed-section="shape"');
    expect(m).toContain('Edit data');
    expect([...m.matchAll(/data-chart-type="([a-z]+)"/g)].map((x) => x[1])).toEqual([
      'column',
      'bar',
      'line',
      'pie',
      'progress',
    ]);
    expect(m).toMatch(
      /data-chart-type="column"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-chart-type="column"/,
    );
    for (const k of ['title', 'legend', 'labels']) expect(m).toContain(`data-chart-element="${k}"`);
  });

  it('with charts off a chart shape shows the shape section of 0.14.0', () => {
    seedDeck([chart]);
    const m = html(withTools(OFF, createElement(ObjectPanel, { o: chart, readOnly: false })));
    expect(m).not.toContain('data-ed-section="chart"');
    expect(m).toContain('data-ed-section="shape"');
    expect(m).not.toContain('Edit data');
  });

  it('every field is disabled under the live lock', () => {
    seedDeck([chart]);
    const m = html(withTools(ON, createElement(ObjectPanel, { o: chart, readOnly: true })));
    expect(m).toMatch(/<fieldset class="chart-section"[^>]*disabled/);
  });
});

describe('the data grid', () => {
  it('shows the series as its header row, the categories as its first column, and the bounds buttons', () => {
    const m = html(
      createElement(ChartDataGrid, { slideId: 's1', o: chart, readOnly: false, onClose: () => {} }),
    );
    expect(m).toContain('aria-label="Chart data"');
    expect(m).toContain('value="Series 1"');
    for (const c of ['First', 'Second', 'Third']) expect(m).toContain(`value="${c}"`);
    expect(m).toContain('value="7"');
    expect(m).toContain('Add row');
    expect(m).toContain('Add series');
    expect(m).toContain('Remove row 1');
    expect(m).toContain('data-cell="1:1"');
    expect(m).toContain('inputMode="decimal"');
    // A non-modal tool card (review finding ux-1): the canvas keeps its shortcuts while it is open (editorKeys.ts).
    expect(m).toMatch(/<div[^>]*role="dialog"[^>]*data-nonmodal=""/);
  });

  it('a progress chart in the look: its row label (the goal text) is not typed, its numbers are', () => {
    const look = {
      ...newChart('progress', colours, 'Inter', { goal: 100_000, raised: 40_000, prefix: '$' }),
      id: 'look',
    };
    const m = html(
      createElement(ChartDataGrid, { slideId: 's1', o: look, readOnly: false, onClose: () => {} }),
    );
    const cell = (rc: string) => m.match(new RegExp(`<input[^>]*data-cell="${rc}"[^>]*>`))![0];
    expect(cell('1:0')).toContain('disabled');
    expect(cell('1:0')).toContain('value=""');
    expect(cell('1:1')).not.toContain('disabled');
    expect(cell('0:1')).not.toContain('disabled');
    // A column chart's row labels stay typed.
    const plain = html(
      createElement(ChartDataGrid, { slideId: 's1', o: chart, readOnly: false, onClose: () => {} }),
    );
    expect(plain.match(/<input[^>]*data-cell="1:0"[^>]*>/)![0]).not.toContain('disabled');
  });

  it('is read-only under the lock (every input and button but Done disabled)', () => {
    const m = html(
      createElement(ChartDataGrid, { slideId: 's1', o: chart, readOnly: true, onClose: () => {} }),
    );
    const inputs = [...m.matchAll(/<input[^>]*>/g)].map((x) => x[0]);
    expect(inputs.length).toBeGreaterThan(4);
    for (const i of inputs) expect(i).toContain('disabled');
    expect(m).toMatch(/<button[^>]*disabled[^>]*>(<svg.*?<\/svg>)? ?Add row/);
  });
});
