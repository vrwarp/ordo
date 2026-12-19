import { expect, type Page, test } from '@playwright/test';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';
import { portOf } from '../ports.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';

/**
 * Track S on a tablet (design-editor-tools §2.3, §3.2, §3.5, P6): Add → Shape, Line/Arrow and Progress open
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

test('Add → Shape, Line/Arrow and Progress are 44 px galleries; a star inserts; the panel adjusts it', async ({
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
    await expect(page.locator('.canvasbox .konvajs-content')).toBeVisible({ timeout: 20_000 });
    const n0 = await count(page);
    const except = TABLET_EXCEPTIONS.map(([s]) => s);

    await page.getByRole('button', { name: /^Add/ }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    const tiles = await panel
      .locator('[data-insert-tile]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-insert-tile')));
    // With track W on, WordArt sits between Table and Progress, and with track K Chart comes last (registry order).
    expect(tiles).toEqual([
      'text',
      'image',
      'video',
      'shape',
      'line',
      'table',
      'wordart',
      'progress',
      'chart',
    ]);

    // Line/Arrow and Progress, audited open, then Back.
    await panel.locator('[data-insert-tile="line"]').tap();
    await expect(panel.getByRole('gridcell', { name: 'Arrow', exact: true })).toBeVisible();
    expect(await auditTargets(page, 'line gallery', '.ins-pop', except)).toEqual([]);
    await panel.getByRole('button', { name: 'Back' }).first().tap();
    await panel.locator('[data-insert-tile="progress"]').tap();
    await expect(panel.getByRole('button', { name: 'Insert progress bar' })).toBeVisible();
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

    // The docked Object panel at the Shape section: Change shape and Point depth, 44 px.
    const section = page.locator('[data-ed-section="shape"]');
    await expect(section.locator('[data-shape-action="change-shape"]')).toBeVisible();
    await expect(section.getByRole('slider', { name: 'Point depth' })).toBeVisible();
    expect(await auditTargets(page, 'shape section', '[data-ed-section="shape"]', except)).toEqual([]);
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
