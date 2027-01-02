import { expect, type Page, test } from '@playwright/test';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';
import { portOf } from '../ports.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';

/**
 * Track S on a tablet (design-editor-tools §2.3, §3.2, §3.5, P6): Add → Shape, Line and Progress open
 * their galleries in the Insert panel, every control 44 px (the touch audit, e2e/touchaudit.ts, with each one
 * open); a tap on a tile inserts and the panel closes; the docked Object panel opens at the Shape section with
 * Change shape and the named Adjust slider ("Point depth"), audited, and Change shape's gallery stays open after
 * a tap (a style gallery on touch). A long press names a tile in the caption without inserting. Runs in
 * the webkit-ipad projects and as an Android tablet (chromium-tablet). Port row 'ipad-shapes'.
 */

type Pres = {
  sections: {
    slides: { objects: { id: string; type: string; geom?: { preset?: string } }[] }[];
  }[];
};

const draft = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __ordo: { editor(): { draft: Pres; objectId?: string } } }).__ordo.editor(),
  );
const count = async (page: Page) => (await draft(page)).draft.sections[0]!.slides[0]!.objects.length;

test('Add → Shape, Line and Progress are 44 px galleries; a star inserts; the panel adjusts it', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-shapes', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox [data-stage-box]')).toBeVisible({ timeout: 20_000 });
    const n0 = await count(page);
    const except = TABLET_EXCEPTIONS.map(([s]) => s);

    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    const tiles = await panel
      .locator('[data-insert-tile]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-insert-tile')));
    // Chart comes last (registry order). No WordArt tile (ed1 EO-8 TEXT_EFFECTS_MENU_ON) and no Progress tile (0.18
    // ET7 PROGRESS_CHART_ONLY_ON: Progress is the Chart gallery's form); both owner-approved flips of this release.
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

    // Line and Progress (Chart → Progress, its Goal / Raised form), audited open, then Back.
    await panel.locator('[data-insert-tile="line"]').tap();
    await expect(panel.getByRole('gridcell', { name: 'Arrow', exact: true })).toBeVisible();
    expect(await auditTargets(page, 'line gallery', '.ins-pop', except)).toEqual([]);
    await panel.getByRole('button', { name: 'Back' }).first().tap();
    await panel.locator('[data-insert-tile="chart"]').tap();
    await panel.getByRole('gridcell', { name: 'Progress', exact: true }).tap();
    await expect(
      panel.locator('[data-gallery="progress-chart"]').getByRole('button', { name: 'Insert progress chart' }),
    ).toBeVisible();
    expect(await auditTargets(page, 'progress gallery', '.ins-pop', except)).toEqual([]);
    await panel.getByRole('button', { name: 'Back' }).first().tap();

    // The shape gallery: no field takes the focus (the keyboard would cover it), audited, a long press names.
    await panel.locator('[data-insert-tile="shape"]').tap();
    const star = panel.getByRole('gridcell', { name: '5-point star' });
    await expect(star).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT');
    expect(await auditTargets(page, 'shape gallery', '.ins-pop', except)).toEqual([]);
    await shot(page, 'shape-gallery');
    // A long press names the tile and inserts nothing (the press is held 600 ms before the click).
    await star.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
    await page.waitForTimeout(600);
    await star.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true });
    await star.dispatchEvent('click');
    await expect(panel.locator('[data-shape-caption]')).toHaveText('5-point star');
    expect(await count(page)).toBe(n0);
    await expect(panel).toBeVisible();
    await star.tap();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => count(page)).toBe(n0 + 1);
    const after = await draft(page);
    const o = after.draft.sections[0]!.slides[0]!.objects.at(-1)!;
    expect(o.geom?.preset).toBe('star5');
    expect(after.objectId).toBe(o.id);

    // The docked Object panel at the Shape section: Change shape and Point depth, 44 px. 0.16.0 OPTIONS_PANEL_ON
    // (owner-approved): the shape's geometry is section shapeContent in the Content group the insert opens, and the
    // flips are in the Arrange group, opened here.
    const section = page.locator('[data-ed-section="shapeContent"]');
    await expect(section.locator('[data-shape-action="change-shape"]')).toBeVisible();
    await expect(section.getByRole('slider', { name: 'Point depth' })).toBeVisible();
    expect(await auditTargets(page, 'shape section', '[data-ed-section="shapeContent"]', except)).toEqual([]);
    const arrangeHead = page.locator('[data-options-panel] [data-fold-group="arrange"] > .fold-head');
    if ((await arrangeHead.getAttribute('aria-expanded')) !== 'true') await arrangeHead.tap();
    await expect(page.locator('[data-arrange-flip]')).toBeVisible();
    expect(await auditTargets(page, 'arrange flips', '[data-arrange-flip]', except)).toEqual([]);

    // Change shape on touch: a tap applies and the gallery stays open for another try.
    await section.locator('[data-shape-action="change-shape"]').tap();
    const cs = page.getByRole('dialog', { name: 'Change shape' });
    await expect(cs).toBeVisible();
    expect(await auditTargets(page, 'change shape gallery', '.ins-pop', except)).toEqual([]);
    await cs.getByRole('gridcell', { name: 'Heart', exact: true }).tap();
    await expect
      .poll(async () => (await draft(page)).draft.sections[0]!.slides[0]!.objects.at(-1)!.geom?.preset)
      .toBe('heart');
    await expect(cs).toBeVisible();
    await shot(page, 'change-shape');
  } finally {
    hub.kill();
  }
});

test('a double tap on a shape types in it, in the panel; left empty, nothing is left', async ({ page }) => {
  const { hub, api, url } = await startHub(portOf('ipad-shapes', tabletSlot()));
  try {
    const oval = {
      id: 'oval',
      type: 'shape',
      shape: 'ellipse',
      box: { x: 300, y: 300, w: 600, h: 400, rotation: 0 },
      fill: { r: 250, g: 220, b: 80, a: 1 },
      opacity: 1,
      radius: 0,
    };
    const p = await json<{ id: string }>(
      api.post('presentations', {
        data: {
          title: 'Words in a shape',
          kind: 'slides',
          sections: [{ id: 's', label: 'Main', short: 'M', slides: [{ id: 's1', objects: [oval] }] }],
        },
      }),
    );
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, p.id);
    const stage = page.locator('.canvasbox [data-stage-box]');
    await expect(stage).toBeVisible({ timeout: 20_000 });
    const tap = async (x: number, y: number) => {
      const b = (await stage.boundingBox())!;
      await page.touchscreen.tap(b.x + (x / 1920) * b.width, b.y + (y / 1080) * b.height);
    };
    const texts = async () =>
      (await draft(page)).draft.sections[0]!.slides[0]!.objects.filter((o) => o.type === 'text');
    const field = page.locator('#ordo-text-editor');
    await expect(async () => {
      await tap(600, 500);
      await tap(600, 500);
      await expect(field).toBeFocused({ timeout: 1500 });
    }).toPass();
    expect(await texts()).toEqual([]);
    await page.keyboard.type('Welcome');
    await expect.poll(texts).toMatchObject([{ text: 'Welcome' }]);
    await field.fill('');
    await tap(1500, 900);
    await expect.poll(texts).toEqual([]);
    // Selected, its tools have the same.
    await tap(600, 500);
    await page.getByRole('button', { name: 'Add text' }).tap();
    await expect(field).toBeFocused();
    await page.keyboard.type('Hello');
    await expect.poll(texts).toMatchObject([{ text: 'Hello' }]);
  } finally {
    hub.kill();
  }
});
