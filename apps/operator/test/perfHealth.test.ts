import type { OutputHealthEntry } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

/**
 * The diagnostics view's performance and fonts table (design/27 §13, M7): figures against the budgets of each
 * output's size, an alarm shown in amber, and every issue in plain words with its figures beside it.
 */

const entry = (p: Partial<OutputHealthEntry>): OutputHealthEntry => ({
  outputId: 'o1',
  connected: true,
  lastSeen: Date.now(),
  presented: 1,
  missed: 0,
  longTasks: 0,
  lateFlips: 0,
  cache: { ready: 1, total: 1 },
  gpuLost: 0,
  videoDropped: 0,
  ...p,
});

describe('performance and fonts in the diagnostics view', () => {
  it('shows each output against its budgets, with the issues in words', async () => {
    const { useLibrary } = await import('../src/state/library.ts');
    const { useLive } = await import('../src/state/live.ts');
    const { PerformanceTable } = await import('../src/views/live/DiagnosticsPanel.tsx');
    const data = useLibrary.getState().data;
    const outputs = [
      { ...data.settings.outputs[0], id: 'o1', name: 'Audience 4K', enabled: true },
      { ...data.settings.outputs[0], id: 'o2', name: 'Lobby', enabled: true },
      { ...data.settings.outputs[0], id: 'o3', name: 'Stage', enabled: true },
    ] as typeof data.settings.outputs;
    const lib = { data: { ...data, settings: { ...data.settings, outputs } } };
    Object.assign(useLibrary.getInitialState(), lib);
    useLibrary.setState(lib);
    const health = {
      o1: entry({
        compositor: 'webgpu',
        gpuMB: 412.4,
        uploadMs: 2.5,
        rasterMs: { n: 40, p50: 12, p95: 18, max: 30 },
        budgets: { rasterP95Ms: 30, uploadMs: 4, gpuMB: 400 },
        alarms: ['upload'],
        wholeUploads: { count: 3, maxMs: 8.8 },
        fontCoverage: { chars: '☧', count: 1, scripts: ['Zyyy'] },
      }),
      o2: entry({
        outputId: 'o2',
        compositor: '2d',
        budgets: { rasterP95Ms: 10, uploadMs: 4, gpuMB: 100 },
        alarms: ['raster'],
        rasterMs: { n: 40, p50: 6, p95: 12, max: 20 },
      }),
      o3: entry({ outputId: 'o3', compositor: '2d', budgets: { rasterP95Ms: 10, uploadMs: 4, gpuMB: 100 } }),
    };
    Object.assign(useLive.getInitialState(), { health });
    useLive.setState({ health });
    const html = renderToStaticMarkup(createElement(PerformanceTable));
    const row = (id: string) => html.split(`data-performance-output="${id}"`)[1]!.split('</tr>')[0]!;
    const a = row('o1');
    expect(a).toContain('12 / 18 ms');
    expect(a).toContain('(p95 ≤ 30 ms)');
    expect(a).toMatch(/color:var\(--amber\)">2.5 ms/);
    expect(a).toContain('whole: 3×, up to 8.8 ms');
    // GPU memory is shown against its budget, never in amber (no alarm: a fixed allocation).
    expect(a).toContain('<td>412.4 MB');
    expect(a).toContain('(≤ 400 MB)');
    expect(a).toContain('1 character(s) without a font');
    // Q105.d: a 4K screen's alarm is a note here (the figure cell stays amber), never a top-bar alarm
    expect(a).toContain('data-issue="upload" data-level="note"');
    expect(a).toContain('<span>This computer is slow to send new slides');
    expect(a).not.toContain('<b>This computer');
    expect(a).toContain('runs above 1080');
    expect(a).toContain('data-issue="fontCoverage" data-level="note"');
    // a 1080 screen's alarm stays a warning
    const b = row('o2');
    expect(b).toContain('none (2D)');
    expect(b).toContain('data-issue="raster" data-level="warn"');
    expect(b).toContain('<b>This computer is slow to prepare slides');
    const c = row('o3');
    expect(c).toContain('>ok<');
    expect(c).not.toContain('data-issue');
  });

  it('d/svc deepen1 (W46, FRAMES_OVER_NOTICE_ON): says which live slide was too slow to draw, with its figures', async () => {
    const { useLibrary } = await import('../src/state/library.ts');
    const { useLive } = await import('../src/state/live.ts');
    const { PerformanceTable } = await import('../src/views/live/DiagnosticsPanel.tsx');
    const data = useLibrary.getState().data;
    const outputs = [
      { ...data.settings.outputs[0], id: 'o1', name: 'Main', enabled: true },
    ] as typeof data.settings.outputs;
    // renderToStaticMarkup reads each store's initial state (the server snapshot): set both, as the test above does.
    const lib = { data: { ...data, settings: { ...data.settings, outputs } } };
    Object.assign(useLibrary.getInitialState(), lib);
    useLibrary.setState(lib);
    const live = useLive.getState().state;
    const state = {
      ...live,
      mode: 'live',
      live: 1,
      cues: [
        { index: 0, itemIndex: 0, kind: 'slide' },
        { index: 1, itemIndex: 0, kind: 'slide' },
      ],
      resolved: {
        playlist: { items: [{ id: 'a', kind: 'presentation', presentationId: 'p0' }] },
        presentations: { p0: { title: 'Easter' } },
      },
    } as unknown as typeof live;
    const health = { o1: entry({ compositor: '2d', framesOver: 2, framesOverCue: 1 }) };
    Object.assign(useLive.getInitialState(), { health, state });
    useLive.setState({ health, state });
    const html = renderToStaticMarkup(createElement(PerformanceTable));
    expect(html).toContain('data-issue="framesOver" data-level="warn"');
    expect(html).toContain(
      '<b>Slide 2 of &#x27;Easter&#x27; was too slow to draw, so a simpler version of it is shown.</b>',
    );
    expect(html).toContain('2 frame(s) past their time budget dropped on this screen');
    // Another cue live: the line is gone (the count stays in the health).
    Object.assign(useLive.getInitialState(), { state: { ...state, live: 0 } });
    expect(renderToStaticMarkup(createElement(PerformanceTable))).not.toContain('data-issue="framesOver"');
  });
});
