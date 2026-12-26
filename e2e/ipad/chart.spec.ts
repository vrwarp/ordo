import { expect, type Page, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { auditGaps, auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Track K on a tablet (design-editor-tools §2.3, §3.6, P6): Add → Chart opens the chart gallery in the Insert panel,
 * every tile 44 px (the touch audit, e2e/touchaudit.ts, with it open); a tap on Column inserts a chart and closes the
 * panel; the data grid opens as a full sheet (audited), a value typed in it is stored, Done closes it; the docked
 * Object panel shows the Chart section (audited) and a tap on Pie switches the type keeping the data. Runs in the
 * webkit-ipad projects and as an Android tablet (chromium-tablet). Port row 'ipad-chart'.
 */

type Chart = { groups: { kind: string; series: { values: (number | null)[] }[] }[]; categories?: string[] };
type Obj = { id: string; type: string; chart?: Chart };
type Pres = { sections: { slides: { objects: Obj[] }[] }[] };

const draft = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __ordo: { editor(): { draft: Pres; objectId?: string } } }).__ordo.editor(),
  );
const chartOf = async (page: Page) =>
  (await draft(page)).draft.sections[0]!.slides[0]!.objects.find((o) => o.chart)?.chart;

test('Add → Chart inserts a column chart in one tap; the grid sheet and the Chart section are 44 px', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-chart', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox [data-stage-box]')).toBeVisible({ timeout: 20_000 });
    const except = TABLET_EXCEPTIONS.map(([s]) => s);

    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    await panel.locator('[data-insert-tile="chart"]').tap();
    await expect(panel.getByRole('gridcell', { name: 'Progress', exact: true })).toBeVisible();
    expect(await auditTargets(page, 'chart gallery', '.ins-pop', except)).toEqual([]);
    await shot(page, 'chart-gallery');
    await panel.getByRole('gridcell', { name: 'Column', exact: true }).tap();
    await expect(panel).toHaveCount(0);
    await expect.poll(async () => (await chartOf(page))?.groups[0]?.kind).toBe('bar');

    // The data grid, a full sheet on a tablet.
    const grid = page.getByRole('dialog', { name: 'Chart data' });
    await expect(grid).toBeVisible();
    expect(await auditTargets(page, 'chart data', '.chart-data-dock', except)).toEqual([]);
    // ux-8 (P6): 8 px between adjacent targets of the grid (cells, remove buttons, Add row, Add series, Done).
    expect(await auditGaps(page, 'chart data', '.chart-data-dock', except)).toEqual([]);
    await grid.locator('[data-cell="1:1"]').fill('21');
    await expect.poll(async () => (await chartOf(page))?.groups[0]?.series[0]?.values[0]).toBe(21);
    await shot(page, 'chart-data');
    await grid.getByRole('button', { name: 'Done' }).tap();
    await expect(grid).toHaveCount(0);

    // The docked Object panel at the Chart section: Pie keeps the data.
    const section = page.locator('[data-ed-section="chart"]');
    await expect(section).toBeVisible();
    expect(await auditTargets(page, 'chart section', '[data-ed-section="chart"]', except)).toEqual([]);
    expect(await auditGaps(page, 'chart section', '[data-ed-section="chart"]', except)).toEqual([]);
    const before = await chartOf(page);
    await section.locator('[data-chart-type="pie"]').tap();
    await expect.poll(async () => (await chartOf(page))?.groups[0]?.kind).toBe('pie');
    const pie = (await chartOf(page))!;
    expect(pie.categories).toEqual(before!.categories);
    expect(pie.groups[0]!.series[0]!.values).toEqual(before!.groups[0]!.series[0]!.values);
  } finally {
    hub.kill();
  }
});
