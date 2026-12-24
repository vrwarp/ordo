/**
 * Deepen round 1 (I, design-editor-tools §2.1, P8 "one word, one place"): the desktop island, the coarse Insert
 * panel and the Ctrl/Cmd+K Insert group name every entry with the same word, in the same order. The island shows
 * `+ Text` for an action and `Shape ▾` for a gallery; the panel's tile is the same word; the palette says
 * "Insert: <the word>", with an ellipsis when something opens first (a gallery, a file picker). The draft's
 * palette said "Insert: Line or arrow…" and "Insert: Progress bar…" beside the island's Line/Arrow and Progress.
 * The rendered island and panel (server markup, every switch on) list them in the registry's order. Red first.
 */
import { DEFAULT_THEME } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import { InsertIsland } from '../src/views/editor/InsertIsland.tsx';
import { InsertPanel } from '../src/views/editor/InsertPanel.tsx';
import {
  insertEntries,
  paletteEntries,
  paletteKeywords,
  panelEntries,
} from '../src/views/editor/insertKinds.ts';
import { CHART_KIND_LABELS, newChart } from '../src/views/editor/ops/chart.ts';
import { PROGRESS_DEFAULTS } from '../src/views/editor/ops/shapes.ts';

const ON = toolsOf({ insert: true, wordart: true, shapes: true, effects: true });
const word = (label: string) => label.replace(/^\+ /, '');
const noop = () => {};

describe('one name per entry on every surface', () => {
  it('island label, panel tile and palette title say the same word', () => {
    for (const k of insertEntries(ON)) {
      expect(word(k.label)).toBe(k.tile);
      expect(k.label).toBe(k.act === 'action' ? `+ ${k.tile}` : k.tile);
      expect(k.paletteTitle).toBe(`Insert: ${k.tile}${k.id === 'text' ? '' : '…'}`);
    }
  });
  it('the palette and the panel list the island order', () => {
    const ids = insertEntries(ON).map((k) => k.id);
    expect(paletteEntries(ON).map((k) => k.id)).toEqual(ids);
    expect(panelEntries(ON).map((k) => k.id)).toEqual(ids);
  });
  it('the rendered island and panel show the same words in the same order', () => {
    const island = renderToStaticMarkup(
      createElement(InsertIsland, {
        tools: ON,
        theme: DEFAULT_THEME,
        blocked: undefined,
        initialFold: { shown: 99, more: false },
        onAction: noop,
        onInsert: noop,
        onBackground: noop,
      }),
    );
    const islandWords = [...island.matchAll(/data-insert-kind="([a-z]+)"[^>]*>([^<]+)</g)].map((m) => [
      m[1],
      word(m[2]!),
    ]);
    const panel = renderToStaticMarkup(
      createElement(InsertPanel, { tools: ON, theme: DEFAULT_THEME, onAction: noop, onInsert: noop }),
    );
    const panelWords = [...panel.matchAll(/data-insert-tile="([a-z]+)".*?<span>([^<]+)<\/span>/g)].map(
      (m) => [m[1], m[2]],
    );
    const want = paletteEntries(ON).map((k) => [
      k.id,
      k.paletteTitle.replace(/^Insert: /, '').replace(/…$/, ''),
    ]);
    expect(islandWords).toEqual(want);
    expect(panelWords).toEqual(want);
  });
});

/**
 * Review finding ux-6 (P8, one word, one place, one value set per concept): "progress to goal" had two Insert paths
 * with two names, the Progress entry (a bar, its fill and a label) and the Chart gallery's "Progress to goal" tile.
 * One word now, "Progress", on both (the entry's tile and the chart kind's tile and type button), one value set
 * (Goal 100,000 and Raised 40,000 in both), and the Ctrl/Cmd+K palette finds both paths by "goal" and by "progress".
 */
describe('progress to goal is one concept (ux-6)', () => {
  // 0.15.0's two paths (0.18 ET7 off; its on path: insertProgress018.test.ts).
  const ALL = toolsOf({
    insert: true,
    wordart: true,
    shapes: true,
    effects: true,
    charts: true,
    progressChartOnly: false,
  });
  const finds = (q: string) =>
    paletteEntries(ALL)
      .filter((k) => {
        const hay = `${k.paletteTitle} Insert ${paletteKeywords(k)}`.toLowerCase();
        return q
          .toLowerCase()
          .split(/\s+/)
          .every((t) => hay.includes(t));
      })
      .map((k) => k.id);
  it('has one name: the Progress entry and the chart kind say the same word', () => {
    const entry = insertEntries(ALL).find((k) => k.id === 'progress')!;
    expect(CHART_KIND_LABELS.progress).toBe(entry.tile);
  });
  it('the palette finds both paths by "goal" and by "progress"', () => {
    for (const q of ['goal', 'progress', 'Progress']) expect(finds(q)).toEqual(['progress', 'chart']);
  });
  it('both start from the same numbers', () => {
    const c = newChart(
      'progress',
      { fill: { r: 0, g: 0, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } },
      'Inter',
    );
    const s = c.chart!.groups.flatMap((g) => g.series.map((x) => [x.name, x.values[0]]));
    expect(s).toEqual(
      expect.arrayContaining([
        ['Goal', PROGRESS_DEFAULTS.goal],
        ['Raised', PROGRESS_DEFAULTS.raised],
      ]),
    );
  });
});
