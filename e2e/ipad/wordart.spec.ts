import { expect, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Track W on a tablet (design-editor-tools §2.3, §2.5, §3.1, P3, P6): Add → WordArt opens the look gallery in the
 * Insert panel; every tile is a 44 px target (the touch audit, e2e/touchaudit.ts, with the gallery open); one tap
 * inserts an unbent WordArt and closes the panel; the docked Object panel shows the Text look with the focus on
 * its tiles, audited; All bends opens in the Bend row (audited) and, a style gallery, stays open after a tap on a
 * bend. Runs in the webkit-ipad projects and as an Android tablet (chromium-tablet). Port row 'ipad-wordart'.
 */

type Obj = { id: string; type: string; text?: string; warp?: { preset: string } };
type Pres = { sections: { slides: { objects: Obj[]; lyricObjectId?: string }[] }[] };

test('Add → WordArt inserts in one tap; the Text look and All bends are 44 px; All bends stays open', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-wordart', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox .konvajs-content')).toBeVisible({ timeout: 20_000 });
    const draft = () =>
      page.evaluate(
        () => (window as unknown as { __ordo: { editor(): { draft: Pres } } }).__ordo.editor().draft,
      );
    const before = (await draft()).sections[0]!.slides[0]!;
    const lyric = before.objects.find((o) => o.type === 'text')!.id;
    const count = before.objects.length;
    const except = TABLET_EXCEPTIONS.map(([s]) => s);

    await page.getByRole('button', { name: /^Add/ }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    await expect(panel).toBeVisible();
    await panel.locator('[data-insert-tile="wordart"]').tap();
    await expect(panel.locator('[data-look]')).toHaveCount(8);
    expect(await auditTargets(page, 'wordart gallery', '.ins-pop', except)).toEqual([]);
    await shot(page, 'wordart-gallery');
    await panel.locator('[data-look="both"]').tap();
    await expect(panel).toHaveCount(0);
    await expect.poll(async () => (await draft()).sections[0]!.slides[0]!.objects.length).toBe(count + 1);
    const slide = (await draft()).sections[0]!.slides[0]!;
    const w = slide.objects.at(-1)!;
    expect(w).toMatchObject({ type: 'text', text: 'Your words' });
    expect(w.warp).toBeUndefined();
    // The song's lyric box stays the lyric box (pinned before the insert, design §4.5).
    expect(slide.lyricObjectId).toBe(lyric);

    // The docked Object panel: the Text look, focus on its tiles, every control 44 px.
    const look = page.locator('[data-text-look]');
    await expect(look).toBeVisible();
    await expect
      // 0.16.0 OPTIONS_PANEL_ON: the Text look is section textLook, in the Look group the insert opens.
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-ed-section="textLook"]')))
      .toBe(true);
    expect(await auditTargets(page, 'text look', '[data-text-look]', except)).toEqual([]);
    await shot(page, 'wordart-text-look');

    // All bends: its own view, audited; a tap bends and the view stays open (a style gallery on touch).
    // 0.16.0 OPTIONS_PANEL_ON: the Bend row is one "Bend: None ▾" button opening All bends (None first).
    await look.locator('[data-look-bend-open]').tap();
    const all = page.locator('[data-look-view="all-bends"]');
    await expect(all.locator('[data-bend]:not([data-bend="none"])')).toHaveCount(40);
    await expect(all.locator('[data-bend="none"]')).toBeVisible();
    expect(await auditTargets(page, 'all bends', '[data-look-view="all-bends"]', except)).toEqual([]);
    await all.locator('[data-bend="textWave1"]').tap();
    await expect
      .poll(async () => (await draft()).sections[0]!.slides[0]!.objects.at(-1)!.warp?.preset)
      .toBe('textWave1');
    await expect(all).toBeVisible();
    await shot(page, 'wordart-all-bends');
    await all.getByRole('button', { name: '← Back' }).tap();
    await expect(all).toHaveCount(0);
  } finally {
    hub.kill();
  }
});
