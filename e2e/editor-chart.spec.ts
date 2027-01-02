import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { pictureSource, prerenderKey } from '../packages/domain/src/prerender.ts';
import type { Slide } from '../packages/domain/src/schemas.ts';
import {
  editorHub,
  editorReady,
  editorState,
  frames,
  type Obj,
  openEditor,
  openSlide,
  type PresentationRec,
  save,
  saveAndReload,
  slidesOf,
  stored as storedPresentation,
  ED1_OFF,
} from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/**
 * Track K on a laptop (design-editor-tools §3.6, spec-K D6): its port is e2e/ports.ts row 'editor-chart'.
 * - Chart → Column inserts a chart with sample data at the visible centre, selected, the gallery closed, and opens
 *   its data grid at once.
 * - In the grid: a typed value is stored; a table pasted from a spreadsheet at the corner replaces the grid (header
 *   row = series, first column = categories); Add row adds a row; Done closes it.
 * - The Object panel's Chart section: Bar keeps the data (type switch), Data labels on; one undo step each.
 * - The slide's picture key (domain `prerenderKey`, the hub's function, of the stored slide) changes with the chart's
 *   data and differs from a charts-off build's key (the picture is made again, never stale); Save and reload give the
 *   same chart. A plain slide drawn live has no key in the hub's listing, so the key is computed here.
 */

const PORT = portOf('editor-chart');
const white = { r: 255, g: 255, b: 255, a: 1 };
let hub: HubProcess;

test.beforeAll(async () => {
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

type Chart = {
  categories?: string[];
  groups: {
    kind: string;
    dir?: string;
    labels?: { show: string[] };
    series: { name?: string; values: (number | null)[] }[];
  }[];
};
type ChartObj = Obj & { chart?: Chart };

async function deck(title: string, more: { id: string; objects: unknown[] }[] = []): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title,
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            {
              id: 's1',
              objects: [
                {
                  id: 'title',
                  type: 'text',
                  box: { x: 160, y: 20, w: 1600, h: 140, rotation: 0 },
                  text: 'Building fund',
                  style: { fontFamily: 'Inter', fontSizePx: 80, color: white },
                  opacity: 1,
                },
              ],
            },
            ...more,
          ],
        },
      ],
    },
  });
}

const objects = async (page: Page): Promise<ChartObj[]> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects as ChartObj[];
const chartNow = async (page: Page) => (await objects(page)).find((o) => o.chart)?.chart;

async function openChartGallery(page: Page) {
  const isl = page.getByRole('group', { name: 'Insert onto slide' });
  const btn = isl.getByRole('button', { name: 'Chart', exact: true });
  if (await btn.isVisible()) {
    await btn.click();
    // Exact: the chart's data dock is a dialog too ("Chart data", CHART_DOCK_ON), open as soon as a chart inserts.
    return page.getByRole('dialog', { name: 'Chart', exact: true });
  }
  await isl.getByRole('button', { name: 'More…' }).click();
  const panel = page.getByRole('dialog', { name: 'Insert' });
  await panel.locator('[data-insert-tile="chart"]').click();
  return panel;
}

async function pasteText(page: Page, selector: string, text: string): Promise<void> {
  await page.locator(selector).focus();
  await page.evaluate(
    ([sel, t]) => {
      const el = document.querySelector(sel!)!;
      const dt = new DataTransfer();
      dt.setData('text/plain', t!);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    [selector, text],
  );
}

test('charts: insert a column chart, edit and paste its data, switch to bar, labels on, picture re-keyed, save', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck('Charts');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id, { edopts: ED1_OFF });
  const a = await hubApi(PORT);
  // The slide's picture key (the hub's own function, design/29 §1.2) as stored: before the chart, and later.
  const keyNow = async (charts?: boolean) => {
    const slide = slidesOf(await storedPresentation(a, p.id))[0] as unknown as Slide;
    return prerenderKey(
      pictureSource(slide, [], {
        mediaFile: () => undefined,
        fonts: [],
        ...(charts === undefined ? {} : { charts }),
      }),
    );
  };
  const key0 = await keyNow();
  // Chart → Column: inserted at the centre, selected, the gallery closed, the data grid open.
  const g = await openChartGallery(page);
  for (const name of ['Column', 'Bar', 'Line', 'Pie', 'Progress'])
    await expect(g.getByRole('gridcell', { name, exact: true })).toBeVisible();
  await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
  await expect(g).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const o = (await objects(page))[1]!;
  expect(o.chart?.groups[0]).toMatchObject({ kind: 'bar', dir: 'col' });
  expect(o.box.x + o.box.w / 2).toBe(960);
  expect(o.box.y + o.box.h / 2).toBe(540);
  expect((await editorState(page)).objectId).toBe(o.id);
  const grid = page.getByRole('dialog', { name: 'Chart data' });
  await expect(grid).toBeVisible();

  // Type a value: stored as a number.
  await grid.locator('[data-cell="1:1"]').fill('12');
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.series[0]?.values[0]).toBe(12);
  // Paste a spreadsheet's rows at the first row's label: they fill from there, a second series added.
  await pasteText(page, '[data-cell="1:0"]', 'Jan\t5\t2\nFeb\t7\t3');
  await expect.poll(async () => (await chartNow(page))?.categories).toEqual(['Jan', 'Feb', 'Third']);
  const pasted = (await chartNow(page))!;
  expect(pasted.groups[0]!.series.map((s) => s.values)).toEqual([
    [5, 7, 5],
    [2, 3, null],
  ]);
  await grid.getByRole('button', { name: 'Add row' }).click();
  await expect.poll(async () => (await chartNow(page))?.categories?.length).toBe(4);
  await grid.getByRole('button', { name: 'Done' }).click();
  await expect(grid).toHaveCount(0);

  // The Chart section: Bar keeps the data; Data labels on.
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await frames(page);
  const section = page.locator('[data-ed-section="chart"]');
  await expect(section).toBeVisible();
  const before = await chartNow(page);
  await section.locator('[data-chart-type="bar"]').click();
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.dir).toBe('bar');
  const bar = (await chartNow(page))!;
  expect(bar.categories).toEqual(before!.categories);
  expect(bar.groups[0]!.series.map((s) => [s.name, s.values])).toEqual(
    before!.groups[0]!.series.map((s) => [s.name, s.values]),
  );
  await section.locator('[data-chart-element="labels"]').check();
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.labels?.show).toEqual(['value']);
  // One undo step takes the labels away again; redo puts them back.
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.labels).toBeUndefined();
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.labels?.show).toEqual(['value']);

  // Saved: the slide's picture key moved with the chart (a new picture is made, never the old one drawn), and it is
  // not the key a build without charts gives the same slide (whose picture would be the legacy rect).
  await save(page);
  const key1 = await keyNow();
  expect(key1).not.toBe(key0);
  expect(key1).not.toBe(await keyNow(false));
  // Another edit of the data re-keys it again.
  await page.getByRole('button', { name: 'Edit data' }).click();
  await page.getByRole('dialog', { name: 'Chart data' }).locator('[data-cell="1:1"]').fill('9');
  await expect.poll(async () => (await chartNow(page))?.groups[0]?.series[0]?.values[0]).toBe(9);
  // Saved and reloaded (the editor holds what is stored), re-keyed again.
  const saved = await saveAndReload(page, a, p.id);
  const key2 = await keyNow();
  expect(key2).not.toBe(key1);
  const stored = slidesOf(saved)[0]!.objects.find((x) => (x as ChartObj).chart) as ChartObj;
  expect(stored.chart!.groups[0]!.series[0]!.values[0]).toBe(9);
});

test('charts: with the data dock open the canvas keeps its shortcuts, and Escape closes the dock', async ({
  page,
}) => {
  // Review finding ux-1: the dock is a non-modal tool card (as Find & replace): undo, save and delete reach the canvas.
  test.setTimeout(180_000);
  const p = await deck('Chart keys');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  const grid = page.getByRole('dialog', { name: 'Chart data' });
  const insertColumn = async () => {
    const g = await openChartGallery(page);
    await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
    await expect.poll(async () => (await objects(page)).length).toBe(2);
    await expect(grid).toBeVisible();
  };
  const editData = async () => {
    if ((await page.locator('.editor.drawer-open').count()) === 0)
      await page.getByRole('button', { name: 'More object options' }).click();
    await page.locator('[data-ed-section="chart"]').getByRole('button', { name: 'Edit data' }).click();
    await expect(grid).toBeVisible();
  };
  // The canvas takes no focus when clicked: the focus is on the page itself.
  const focusCanvas = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Ctrl+Z from the canvas takes the inserted chart back (the dock closes with its chart).
  await insertColumn();
  await focusCanvas();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page)).length).toBe(1);
  await expect(grid).toHaveCount(0);

  // Escape in a grid cell closes the dock; the chart stays.
  await insertColumn();
  await grid.locator('[data-cell="1:1"]').focus();
  await page.keyboard.press('Escape');
  await expect(grid).toHaveCount(0);
  expect((await objects(page)).length).toBe(2);

  // Escape with the focus on the canvas closes the dock first (one Escape, one thing); Delete then deletes the chart.
  await editData();
  await focusCanvas();
  await page.keyboard.press('Escape');
  await expect(grid).toHaveCount(0);
  expect((await editorState(page)).objectId).toBeTruthy();
  await editData();
  await focusCanvas();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await objects(page)).length).toBe(1);
});

test('charts: the data dock is per editor session: never reopened by a return to the slide, a redo or re-entering', async ({
  page,
}) => {
  // Review finding ux-5: the dock's open state was a module-level store; it came back on returning to the slide,
  // after an undo/redo of the insert and on re-entering the editor.
  test.setTimeout(180_000);
  const p = await deck('Chart session', [{ id: 's2', objects: [] }]);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  const grid = page.getByRole('dialog', { name: 'Chart data' });
  const insertColumn = async () => {
    const g = await openChartGallery(page);
    await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
    await expect(grid).toBeVisible();
  };
  // Another slide closes it; going back does not reopen it.
  await insertColumn();
  await openSlide(page, 2);
  await expect(grid).toHaveCount(0);
  await openSlide(page, 1);
  await frames(page);
  await expect(grid).toHaveCount(0);
  // Undo of the insert closes it; redo brings the chart back, not the dock.
  await insertColumn();
  const n = (await objects(page)).length;
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page)).length).toBe(n - 1);
  await expect(grid).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page)).length).toBe(n);
  await frames(page);
  await expect(grid).toHaveCount(0);
  // Left open, then the editor is left and entered again: closed.
  await insertColumn();
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  await expect(page.locator('.editor')).toHaveCount(0);
  await page.evaluate((pid) => {
    location.hash = `#/edit/${encodeURIComponent(pid)}`;
  }, p.id);
  await expect(page.locator('.canvasbox canvas').first()).toBeVisible({ timeout: 20_000 });
  await frames(page);
  await expect(grid).toHaveCount(0);
});

// ---- §4.10 measurements for track K (report only; test-results/editor-chart/timing.json) -------------------------

const OUT = 'test-results/editor-chart';
const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : Number.NaN;
};
const summary = (xs: number[]) => ({
  n: xs.length,
  p50: Math.round(pct(xs, 0.5) * 10) / 10,
  p95: Math.round(pct(xs, 0.95) * 10) / 10,
  max: Math.round(Math.max(...xs) * 10) / 10,
});

/** Click `trigger` and time until `count` matches of `ready` exist, plus one frame (as editor-iw's `openTime`). */
function openTime(page: Page, trigger: string, ready: string, count: number): Promise<number> {
  return page.evaluate(
    async ([trigger, ready, count]) => {
      const btn = document.querySelector<HTMLElement>(trigger as string);
      if (!btn) throw new Error(`no ${trigger}`);
      const t0 = performance.now();
      btn.click();
      for (;;) {
        await new Promise((r) => requestAnimationFrame(r));
        if (document.querySelectorAll(ready as string).length >= (count as number)) break;
        if (performance.now() - t0 > 10_000) throw new Error(`timeout ${ready}`);
      }
      await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    },
    [trigger, ready, count] as const,
  );
}

/**
 * Frame time while typing in the data grid: one keystroke's value per frame for `n` frames, into the grid's value
 * cells in turn (the native input event React listens to, as a key press sets it). Busy = from the frame's start to a
 * task posted from it (after style, layout and paint): the cell write, the history step, the canvas redraw.
 */
function typingFrames(page: Page, n: number): Promise<{ busy: number[]; gaps: number[] }> {
  return page.evaluate(async (n) => {
    const cells = [...document.querySelectorAll<HTMLInputElement>('.chart-data-dock input.num')];
    if (!cells.length) throw new Error('no grid cells');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const busy: number[] = [];
    const gaps: number[] = [];
    const ch = new MessageChannel();
    let last = 0;
    for (let i = 0; i < n; i++) {
      const el = cells[Math.floor(i / 4) % cells.length]!;
      if (i % 4 === 0) el.focus();
      await new Promise<void>((done) => {
        requestAnimationFrame((t) => {
          if (last) gaps.push(t - last);
          last = t;
          const start = performance.now();
          setter.call(el, String(100 + (i % 4) * 7 + Math.floor(i / 4)));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          ch.port1.onmessage = () => {
            busy.push(performance.now() - start);
            done();
          };
          ch.port2.postMessage(0);
        });
      });
    }
    return { busy, gaps };
  }, n);
}

/** Click the Chart section's type `kind` and time until it is the chart's type, plus two frames (the canvas drew). */
function switchTime(page: Page, kind: string): Promise<number> {
  return page.evaluate(async (kind) => {
    const btn = document.querySelector<HTMLElement>(`[data-ed-section="chart"] [data-chart-type="${kind}"]`);
    if (!btn) throw new Error(`no type ${kind}`);
    const t0 = performance.now();
    btn.click();
    for (;;) {
      await new Promise((r) => requestAnimationFrame(r));
      if (btn.getAttribute('aria-pressed') === 'true') break;
      if (performance.now() - t0 > 10_000) throw new Error(`timeout ${kind}`);
    }
    await new Promise((r) => requestAnimationFrame(r));
    return performance.now() - t0;
  }, kind);
}

test('§4.10 timings (K): chart gallery open, typing in a 24 x 8 grid, type switch', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  const p = await deck('Chart timing');
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, p.id);
  const out: Record<string, unknown> = { viewport: '1920x1000', grid: '24 categories x 8 series' };
  const chartBtn = '[data-insert-kind="chart"]';
  await expect(page.locator(chartBtn)).toBeVisible();

  // Gallery open to first tiles (all five), 20 times.
  const open: number[] = [];
  for (let i = 0; i < 20; i++) {
    open.push(await openTime(page, chartBtn, '.ins-pop [data-chart]', 5));
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.galleryOpenMs = summary(open);

  // A column chart filled to the grid's bounds by one paste at the first row's label (24 rows x 8 values).
  await page.locator(chartBtn).click();
  await page.locator('.ins-pop [data-chart="column"]').click();
  const grid = page.getByRole('dialog', { name: 'Chart data' });
  await expect(grid).toBeVisible();
  const rows = Array.from({ length: 24 }, (_, i) =>
    [`C${i + 1}`, ...Array.from({ length: 8 }, (_, j) => String(10 + i + j))].join('\t'),
  ).join('\n');
  await pasteText(page, '[data-cell="1:0"]', rows);
  await expect.poll(async () => (await chartNow(page))?.categories?.length).toBe(24);
  expect((await chartNow(page))!.groups[0]!.series.length).toBe(8);
  await frames(page);
  const typing = await typingFrames(page, 120);
  out.gridTyping = { busyMs: summary(typing.busy), frameGapMs: summary(typing.gaps) };
  await grid.getByRole('button', { name: 'Done' }).click();
  await expect(grid).toHaveCount(0);

  // Type switch in the Chart section (keeps the 24 x 8 data), 20 switches.
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await expect(page.locator('[data-ed-section="chart"]')).toBeVisible();
  const kinds = ['bar', 'line', 'pie', 'column'];
  const sw: number[] = [];
  for (let i = 0; i < 20; i++) sw.push(await switchTime(page, kinds[i % kinds.length]!));
  out.typeSwitchMs = summary(sw);
  expect((await chartNow(page))!.categories?.length).toBe(24);

  writeFileSync(`${OUT}/timing.json`, `${JSON.stringify(out, null, 2)}\n`);
  test.info().annotations.push({ type: 'timing', description: JSON.stringify(out) });
});

/**
 * 0.18 ET5/ET7 (CHART_DOCK_ON, PROGRESS_CHART_ONLY_ON): the chart data docks under the canvas (the slide refits above
 * it, no overlap) and collapses to one line; Insert has no shape Progress entry, and the chart gallery's Progress tile
 * asks Goal / Raised / Before numbers, the label reading "€90,000 of €250,000".
 */
test('charts: the data dock sits under the canvas and collapses; Progress asks its numbers', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const p = await deck('Progress');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  const g = await openChartGallery(page);
  await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
  const grid = page.getByRole('dialog', { name: 'Chart data' });
  await expect(grid).toBeVisible();
  const dock = page.locator('[data-chart-dock]');
  await expect(dock).toBeVisible();
  await frames(page);
  const stage = page.locator('.canvasbox [data-stage-box]').first();
  await expect
    .poll(async () => {
      const s = (await stage.boundingBox())!;
      const d = (await dock.boundingBox())!;
      return s.y + s.height <= d.y + 1;
    })
    .toBe(true);
  const tall = (await stage.boundingBox())!.height;
  await dock.getByRole('button', { name: 'Hide chart data' }).click();
  await expect(grid).toHaveCount(0);
  await expect.poll(async () => (await stage.boundingBox())!.height).toBeGreaterThan(tall);
  await dock.getByRole('button', { name: 'Show chart data' }).click();
  await expect(grid).toBeVisible();
  await grid.getByRole('button', { name: 'Done' }).click();

  // Progress: no shape entry in Insert; the chart's Progress tile asks its numbers.
  await expect(
    page
      .getByRole('group', { name: 'Insert onto slide' })
      .getByRole('button', { name: 'Progress', exact: true }),
  ).toHaveCount(0);
  const g2 = await openChartGallery(page);
  await g2.getByRole('gridcell', { name: 'Progress', exact: true }).click();
  const form = page.locator('[data-gallery="progress-chart"]');
  await expect(form).toBeVisible();
  await form.getByLabel('Title').fill('Roof');
  await form.getByLabel('Goal').fill('250000');
  await form.getByLabel('Raised').fill('90000');
  await form.getByLabel('Before numbers').fill('€');
  await form.getByRole('button', { name: 'Insert progress chart' }).click();
  await expect
    .poll(async () => {
      const c = (await objects(page)).filter((o) => o.chart).at(-1)?.chart as
        | { categories?: string[]; fmts?: string[]; groups: { series: { values: number[] }[] }[] }
        | undefined;
      return c && [c.categories?.[0], c.fmts?.[0], c.groups[0]!.series[1]!.values[0]];
    })
    .toEqual(['€250,000', '\\€#,##0', 90000]);
  const made = (await objects(page)).filter((o) => o.chart).at(-1)!.chart as Chart & {
    title?: { text: string };
  };
  expect(made.title?.text).toBe('Roof');
  // The label is the amount, then the goal: beside the bar, as it is less than half of the track.
  expect(made.groups[0]!.series[1]).toMatchObject({
    labels: { show: ['value', 'category'], sep: ' of ', pos: 'outEnd' },
  });
});

test('charts: every name under the columns is kept, smaller as they grow, and larger on a wider chart', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const p = await deck('Names');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  const g = await openChartGallery(page);
  await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Chart data' })).toBeVisible();
  const axis = async () => {
    const c = (await chartNow(page)) as
      | { axes?: { skip?: number; text?: number }[]; texts: { fontSizePx: number }[] }
      | undefined;
    const a = c?.axes?.[0];
    return { skip: a?.skip, size: c?.texts[a?.text ?? 0]?.fontSizePx ?? 0 };
  };
  await expect.poll(axis).toEqual({ skip: 1, size: 64 });
  const names = ['Control Si', 'Perovskite Single', 'Tandem Sample A', 'Tandem Sample B'];
  await pasteText(page, '[data-cell="1:0"]', names.map((n, i) => `${n}\t${i + 3}`).join('\n'));
  await expect.poll(async () => (await chartNow(page))?.categories).toEqual(names);
  const four = await axis();
  expect(four.skip).toBe(1);
  expect(four.size).toBeLessThan(64);
  expect(four.size).toBeGreaterThanOrEqual(36);
  await page.keyboard.press('Escape');
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  const width = page.getByRole('spinbutton', { name: 'W', exact: true });
  if (!(await width.isVisible()))
    await page
      .getByRole('button', { name: /^Arrange/ })
      .last()
      .click();
  await width.fill('1800');
  await width.press('Enter');
  await expect.poll(async () => (await axis()).size).toBeGreaterThan(four.size);
});

/**
 * Deepen 1 (ET5, CHART_DOCK_ON): in a phone-size window (Chromium, 390 x 844; not WebKit) the chart data is a bottom
 * sheet, and the canvas pane is padded by the part of it the sheet covers: the pane and the chart sit above the
 * sheet, never under it, at its first height, after a drag of its top edge and collapsed to its header bar. Its height
 * and the collapsed state are remembered across a reload (per viewer).
 */
test('charts: on a phone-size window the data sheet pads the canvas, keeps its height and collapses', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const p = await deck('Phone sheet');
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page, PORT, p.id);
  const dock = page.locator('[data-chart-dock]');
  const pane = page.locator('.canvasbox').first();
  const stage = page.locator('.canvasbox [data-stage-box]').first();
  const insertColumn = async () => {
    const g = await openChartGallery(page);
    await g.getByRole('gridcell', { name: 'Column', exact: true }).click();
    await expect(dock).toBeVisible();
    await frames(page);
  };
  /** The canvas pane and the drawn stage both end at or above the sheet's top edge. */
  const clear = async () => {
    await expect
      .poll(async () => {
        const d = (await dock.boundingBox())!;
        const c = (await pane.boundingBox())!;
        const s = (await stage.boundingBox())!;
        return [c.y + c.height <= d.y + 1, s.y + s.height <= d.y + 1, s.height > 0];
      })
      .toEqual([true, true, true]);
  };
  await insertColumn();
  await expect(dock).toHaveClass(/\bsheet\b/);
  await clear();
  const first = (await dock.boundingBox())!.height;

  // Drag the top edge up by 100 px: a taller sheet, the canvas still clear of it.
  const edge = dock.getByRole('separator', { name: 'Resize chart data' });
  const e = (await edge.boundingBox())!;
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
  await page.mouse.down();
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2 - 50, { steps: 4 });
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2 - 100, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await dock.boundingBox())!.height)).toBe(Math.round(first + 100));
  await clear();
  const tall = (await dock.boundingBox())!.height;

  // Collapsed to its header bar: the pane grows back down to the bar, still clear of it.
  const paneOpen = (await pane.boundingBox())!.height;
  await dock.getByRole('button', { name: 'Hide chart data' }).click();
  await expect(page.getByRole('dialog', { name: 'Chart data' })).toHaveCount(0);
  await expect.poll(async () => (await dock.boundingBox())!.height).toBeLessThanOrEqual(44);
  await expect.poll(async () => (await pane.boundingBox())!.height).toBeGreaterThan(paneOpen + 100);
  await clear();

  // A reload (after a save, so no unsaved-changes prompt) remembers it collapsed; shown again, the height dragged to.
  await save(page);
  await page.reload();
  await editorReady(page, p.id);
  await insertColumn();
  await expect(dock).toHaveClass(/\bcollapsed\b/);
  await clear();
  await dock.getByRole('button', { name: 'Show chart data' }).click();
  await expect(page.getByRole('dialog', { name: 'Chart data' })).toBeVisible();
  await expect.poll(async () => Math.round((await dock.boundingBox())!.height)).toBe(Math.round(tall));
  await clear();
});
