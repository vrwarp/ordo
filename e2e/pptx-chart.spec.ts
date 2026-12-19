import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { hubApi } from './linkhelpers.ts';
import { CHART_DECK, chartDeck } from './pptxdecks.ts';
import type { Pixels } from './png.ts';
import { portOf } from './ports.ts';
import {
  apiJson,
  cacheReady,
  capture,
  importPptx,
  liteHub,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
  telemetryOf,
} from './pptxlive.ts';

/**
 * Track K import end to end (spec-K D5): `chartDeck` (one column chart of three red bars, cached values) through the
 * real upload route to a hub without LibreOffice. With charts on the chart is stored as one native chart shape
 * (`ShapeObject.chart`, origin role 'chart', values 3, 5, 2; nothing listed as missing), and the Audience screen draws
 * its bars: the slide's centre, inside the tallest bar, is the bars' red, and beside the bars the slide stays white.
 * Without charts (0.14.0) this hub stores the chart as missing and draws nothing there. Port row 'pptx-chart'.
 */
const OUT = 'test-results/pptx-chart';

function at(img: Pixels, x: number, y: number): [number, number, number] {
  const o = (Math.round(y * (img.height / 1080)) * img.width + Math.round(x * (img.width / 1920))) * 4;
  return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
}

test('a PowerPoint column chart is stored natively and drawn on the Audience screen (track K)', async ({
  context,
}) => {
  test.setTimeout(300_000);
  const port = portOf('pptx-chart');
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const hub = await liteHub(port, 'on');
  try {
    const a = await hubApi(port);
    const job = await importPptx(a, chartDeck(join(OUT, 'deck')));
    type Obj = {
      type: string;
      origin?: { role?: string };
      chart?: { categories?: string[]; groups: { kind: string; series: { values: (number | null)[] }[] }[] };
    };
    type Presentation = {
      id: string;
      sections: { slides: { objects: Obj[]; pptx?: { missing?: string[] } }[] }[];
    };
    const p = await apiJson<Presentation>(a, `presentations/${job.result!.presentationId}`);
    const slide = p.sections[0]!.slides[0]!;
    const chart = slide.objects.find((o) => o.chart)!;
    expect(chart).toMatchObject({ type: 'shape', origin: { role: 'chart' } });
    expect(chart.chart!.categories).toEqual(['A', 'B', 'C']);
    expect(chart.chart!.groups[0]!.series[0]!.values).toEqual([...CHART_DECK.values]);
    expect(slide.pptx?.missing ?? []).not.toContain('chart');

    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: { name: 'Chart', items: [{ id: 'deck', kind: 'presentation', presentationId: p.id }] },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, port, audience, { width: 1920, height: 1080 }, 'renderer=2d');
    try {
      await cacheReady(w);
      await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
      await settledOn(w, 0);
      const [r, g, b] = CHART_DECK.color;
      let seen = '';
      await expect
        .poll(
          async () => {
            const shot = await capture(w, join(OUT, 'audience.png'));
            const bar = at(shot, CHART_DECK.inBar.x, CHART_DECK.inBar.y);
            const beside = at(shot, CHART_DECK.beside.x, CHART_DECK.beside.y);
            seen = JSON.stringify({ bar, beside });
            const near = (c: [number, number, number]) =>
              Math.abs(c[0] - r) < 30 && Math.abs(c[1] - g) < 30 && Math.abs(c[2] - b) < 30;
            return near(bar) && beside.every((v) => v > 225);
          },
          { timeout: 60_000, message: 'the chart bars on Audience 1' },
        )
        .toBe(true)
        .catch(() => undefined);
      expect(seen).not.toBe('');
      const v = JSON.parse(seen) as { bar: number[]; beside: number[] };
      // Every channel, as the poll asks (review finding honesty-chart-e2e-blue-unchecked: blue was never asserted).
      expect(Math.abs(v.bar[0]! - r), `bar red: ${seen}`).toBeLessThan(30);
      expect(Math.abs(v.bar[1]! - g), `bar green: ${seen}`).toBeLessThan(30);
      expect(Math.abs(v.bar[2]! - b), `bar blue: ${seen}`).toBeLessThan(30);
      expect(
        v.beside.every((c) => c > 225),
        `beside: ${seen}`,
      ).toBe(true);
      expect((await telemetryOf(w)).error ?? '').toBe('');
    } finally {
      await w.close();
    }
  } finally {
    hub.kill();
  }
});
