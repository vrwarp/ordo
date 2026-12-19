/** 0.18 ET5 (CHART_DOCK_ON): the chart's data docked above the speaker notes (chartGrid.tsx). */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHART_DOCK_DEFAULT,
  CHART_DOCK_MIN,
  ChartDataDockHost,
  ChartDataHost,
  clampDockHeight,
  readDockState,
  writeDockState,
} from '../src/views/editor/chartGrid.tsx';
import { openChartGrid, useEditor } from '../src/views/editor/editorStore.ts';
import { newChart } from '../src/views/editor/ops/chart.ts';
import type { SlideObject } from '@ordo/domain';
import { openForRender, resetRender } from './ed2Fixtures.test-util.ts';

const colours = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const throwing = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};

afterEach(async () => {
  await resetRender();
  Object.assign(useEditor.getInitialState(), { chartGrid: undefined });
  useEditor.setState({ chartGrid: undefined } as never);
});

describe('the chart dock', () => {
  it('clamps its height to 120 px .. 60% of the column', () => {
    expect(clampDockHeight(50, 1000)).toBe(CHART_DOCK_MIN);
    expect(clampDockHeight(900, 1000)).toBe(600);
    expect(clampDockHeight(300.4, 1000)).toBe(300);
    expect(clampDockHeight(Number.NaN, 1000)).toBe(CHART_DOCK_DEFAULT);
  });
  it('remembers height and collapsed state; blocked storage gives the defaults and throws nothing', () => {
    const s = mem();
    expect(readDockState(s)).toEqual({ height: CHART_DOCK_DEFAULT, collapsed: false });
    writeDockState({ height: 333, collapsed: true }, s);
    expect(readDockState(s)).toEqual({ height: 333, collapsed: true });
    expect(() => writeDockState({ height: 200 }, throwing)).not.toThrow();
    expect(readDockState(throwing)).toEqual({ height: CHART_DOCK_DEFAULT, collapsed: false });
  });
  it('docked: renders in place (no portal) and the floating host renders nothing', async () => {
    const chart = { ...newChart('column', colours, 'Inter'), id: 'ch' } as SlideObject;
    await openForRender([chart], ['ch']);
    openChartGrid('ch');
    expect(useEditor.getState().chartGrid).toBeDefined();
    Object.assign(useEditor.getInitialState(), { chartGrid: useEditor.getState().chartGrid });
    const docked = renderToStaticMarkup(
      createElement(ChartDataDockHost, { slideId: 's1', objects: [chart], readOnly: false }),
    );
    expect(docked).toContain('data-chart-dock');
    expect(docked).toContain('aria-expanded="true"');
    expect(
      renderToStaticMarkup(
        createElement(ChartDataHost, { slideId: 's1', objects: [chart], readOnly: false, docked: true }),
      ),
    ).toBe('');
  });
  it('nothing while no chart grid is open', () => {
    const chart = { ...newChart('column', colours, 'Inter'), id: 'ch' };
    expect(
      renderToStaticMarkup(
        createElement(ChartDataDockHost, { slideId: 's1', objects: [chart], readOnly: false }),
      ),
    ).toBe('');
  });
});
