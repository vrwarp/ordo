import { expect, test } from '@playwright/test';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';
import { portOf } from '../ports.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';

/**
 * Track I on a tablet (design-editor-tools §2.3, §2.5, §3.4): Add opens the Insert panel, whose tiles and
 * galleries are all 44 px targets (the touch audit, e2e/touchaudit.ts, with the panel and each gallery open);
 * Table, missing from the iPad's Add menu in 0.14.0, inserts a table from a tap on a size cell, the panel closes,
 * and the docked Object panel shows the new table's section with the focus in it; Back returns to the tiles.
 * Runs in the webkit-ipad projects and as an Android tablet (chromium-tablet). Port row 'ipad-insert'.
 */

type Pres = {
  sections: {
    slides: { objects: { id: string; type: string; table?: { rows: unknown[]; cols: unknown[] } }[] }[];
  }[];
};

test('Add opens the Insert panel; Table inserts and the Object panel shows it; every control is 44 px', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-insert', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox [data-stage-box]')).toBeVisible({ timeout: 20_000 });
    const before = await page.evaluate(
      () => (window as unknown as { __ordo: { editor(): { draft: Pres } } }).__ordo.editor().draft,
    );
    const count = before.sections[0]!.slides[0]!.objects.length;
    const except = TABLET_EXCEPTIONS.map(([s]) => s);

    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    await expect(panel).toBeVisible();
    const tiles = await panel
      .locator('[data-insert-tile]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-insert-tile')));
    // Track S (SHAPE_TOOLS_ON) adds Line, track K (CHART_ON) Chart, in registry order. No WordArt tile (ed1 EO-8
    // TEXT_EFFECTS_MENU_ON: WordArt is a text box with effects) and no Progress tile (0.18 ET7 PROGRESS_CHART_ONLY_ON:
    // Progress is the Chart gallery's); both owner-approved flips of this release.
    expect(tiles).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'line',
      'table',
      'chart',
      'countdown',
      'qr',
      'sound',
    ]);
    expect(await auditTargets(page, 'insert panel', '.ins-pop', except)).toEqual([]);
    await shot(page, 'insert-panel');

    // The shape gallery, audited, then Back.
    await panel.locator('[data-insert-tile="shape"]').tap();
    await expect(panel.getByRole('gridcell', { name: 'Rectangle', exact: true })).toBeVisible();
    expect(await auditTargets(page, 'shape gallery', '.ins-pop', except)).toEqual([]);
    await panel.getByRole('button', { name: 'Back' }).tap();

    // Table: audited open, a tap on 3 by 2 inserts it and the panel closes.
    await panel.locator('[data-insert-tile="table"]').tap();
    await expect(panel.getByRole('grid', { name: 'Table size' })).toBeVisible();
    expect(await auditTargets(page, 'table gallery', '.ins-pop', except)).toEqual([]);
    await shot(page, 'insert-table');
    await panel.getByRole('gridcell', { name: '3 by 2 table' }).tap();
    await expect(panel).toHaveCount(0);
    await expect
      .poll(async () => {
        const d = await page.evaluate(
          () => (window as unknown as { __ordo: { editor(): { draft: Pres } } }).__ordo.editor().draft,
        );
        return d.sections[0]!.slides[0]!.objects.length;
      })
      .toBe(count + 1);
    const after = await page.evaluate(() =>
      (window as unknown as { __ordo: { editor(): { draft: Pres; objectId?: string } } }).__ordo.editor(),
    );
    const t = after.draft.sections[0]!.slides[0]!.objects.at(-1)!;
    expect([t.table?.cols.length, t.table?.rows.length]).toEqual([3, 2]);
    expect(after.objectId).toBe(t.id);
    // The docked Object panel shows the table's section, with the focus in it.
    const section = page.locator('[data-ed-section="table"]');
    await expect(section).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-ed-section="table"]')))
      .toBe(true);
    await shot(page, 'insert-table-panel');
  } finally {
    hub.kill();
  }
});
