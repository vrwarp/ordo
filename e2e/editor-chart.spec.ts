import { expect, type Page, test } from '@playwright/test';
import { keyOf, type SeedApi } from './prerender-seed.ts';
import {
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  type PresentationRec,
  save,
  saveAndReload,
  slidesOf,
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
 *   row = series, first column = categories); + Row adds a row; Done closes it.
 * - The Object panel's Chart section: Bar keeps the data (type switch), Data labels on; one undo step each.
 * - The slide's picture key changes with the chart's data (the picture is made again, never stale), and Save and
 *   reload give the same chart.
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

async function deck(title: string): Promise<{ id: string }> {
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
    return page.getByRole('dialog', { name: 'Chart' });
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
  await openEditor(page, PORT, p.id);
  const a = await hubApi(PORT);
  await save(page);
  const key0 = await keyOf(a as unknown as SeedApi, p.id, 's1', { timeoutMs: 20_000 }).catch(() => '');

  // Chart → Column: inserted at the centre, selected, the gallery closed, the data grid open.
  const g = await openChartGallery(page);
  for (const name of ['Column', 'Bar', 'Line', 'Pie', 'Progress to goal'])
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
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.series[0]!.values[0]).toBe(12);
  // Paste a spreadsheet's rows at the first row's label: they fill from there, a second series added.
  await pasteText(page, '[data-cell="1:0"]', 'Jan\t5\t2\nFeb\t7\t3');
  await expect.poll(async () => (await chartNow(page))?.categories).toEqual(['Jan', 'Feb', 'Third']);
  const pasted = (await chartNow(page))!;
  expect(pasted.groups[0]!.series.map((s) => s.values)).toEqual([
    [5, 7, 5],
    [2, 3, null],
  ]);
  await grid.getByRole('button', { name: '+ Row' }).click();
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
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.dir).toBe('bar');
  const bar = (await chartNow(page))!;
  expect(bar.categories).toEqual(before!.categories);
  expect(bar.groups[0]!.series.map((s) => [s.name, s.values])).toEqual(
    before!.groups[0]!.series.map((s) => [s.name, s.values]),
  );
  await section.locator('[data-chart-element="labels"]').check();
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.labels?.show).toEqual(['value']);
  // One undo step takes the labels away again; redo puts them back.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.labels).toBeUndefined();
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.labels?.show).toEqual(['value']);

  // Saved: the slide's picture key moved with the chart (a new picture, never the old one).
  await save(page);
  const key1 = await keyOf(a as unknown as SeedApi, p.id, 's1', { timeoutMs: 20_000, not: key0 });
  expect(key1).not.toBe(key0);
  // Another edit of the data re-keys it again.
  await page.getByRole('button', { name: 'Edit data' }).click();
  await page.getByRole('dialog', { name: 'Chart data' }).locator('[data-cell="1:1"]').fill('9');
  await expect.poll(async () => (await chartNow(page))?.groups[0]!.series[0]!.values[0]).toBe(9);
  await save(page);
  const key2 = await keyOf(a as unknown as SeedApi, p.id, 's1', { timeoutMs: 20_000, not: key1 });
  expect(key2).not.toBe(key1);

  const saved = await saveAndReload(page, a, p.id);
  const stored = slidesOf(saved)[0]!.objects.find((x) => (x as ChartObj).chart) as ChartObj;
  expect(stored.chart!.groups[0]!.series[0]!.values[0]).toBe(9);
});
