/** 0.18 ET7 (PROGRESS_CHART_ONLY_ON): Progress is the chart's; the shape bar leaves Insert (bars on slides stay). */
import { DEFAULT_THEME } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChartGallery, ProgressForm } from '../src/views/editor/ChartTools.tsx';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import { insertEntries, paletteEntries, paletteKeywords } from '../src/views/editor/insertKinds.ts';

const ON = toolsOf({
  insert: true,
  wordart: true,
  shapes: true,
  effects: true,
  charts: true,
  progressChartOnly: true,
});
const finds = (q: string) =>
  paletteEntries(ON)
    .filter((k) => `${k.paletteTitle} Insert ${paletteKeywords(k)}`.toLowerCase().includes(q))
    .map((k) => k.id);

describe('Progress = the chart only', () => {
  it('no shape Progress entry; the chart entry is found by progress, goal and thermometer', () => {
    expect(insertEntries(ON).map((k) => k.id)).not.toContain('progress');
    expect(insertEntries(ON).map((k) => k.id)).toContain('chart');
    for (const q of ['progress', 'goal', 'thermometer', 'fundraising']) expect(finds(q)).toEqual(['chart']);
  });
  it('off: both entries (0.15.0)', () => {
    expect(insertEntries({ ...ON, progressChartOnly: false }).map((k) => k.id)).toContain('progress');
  });
  it('the progress form: Goal, Raised, Before numbers, with the shape bar defaults', () => {
    const h = renderToStaticMarkup(createElement(ProgressForm, { onInsert: () => {} }));
    expect(h).toContain('data-gallery="progress-chart"');
    expect(h).toContain('value="100000"');
    expect(h).toContain('value="40000"');
    expect(h).toContain('value="$"');
    expect(h).toContain('Insert progress');
  });
  it('the chart gallery still lists the Progress tile', () => {
    const h = renderToStaticMarkup(
      createElement(ChartGallery, { theme: DEFAULT_THEME, tools: ON, onInsert: () => {} } as never),
    );
    expect(h).toContain('data-chart="progress"');
  });
});
