import { expect, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';
import { json, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Track W on a tablet (design-editor-tools §2.3, §2.5, §3.1, P3, P6; 0.16.0 TEXT_EFFECTS_MENU_ON and
 * OPTIONS_PANEL_ON): Add → Text inserts an unbent box in one tap and closes the panel; the docked Object panel shows
 * the Text look with the focus in it, audited; its Style opens the eight looks, every tile a 44 px target (the
 * touch audit, e2e/touchaudit.ts, with the tiles open), and a tap gives the box the look; All bends opens in the Bend row (audited) and, a style gallery, stays open after a tap on a
 * bend. Runs in the webkit-ipad projects and as an Android tablet (chromium-tablet). Port row 'ipad-wordart'.
 */

type Obj = {
  id: string;
  type: string;
  text?: string;
  warp?: { preset: string };
  style?: { outline?: unknown; shadow?: unknown };
};
type Pres = { sections: { slides: { objects: Obj[]; lyricObjectId?: string }[] }[] };

test('Add → Text inserts in one tap; the Text look, its Style looks and All bends are 44 px; All bends stays open', async ({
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

    // ed1 EO-8 (TEXT_EFFECTS_MENU_ON, an owner-approved flip of this release): WordArt is a text box with effects,
    // so Insert has no WordArt tile; on a tablet Add → Text inserts one tap's box and the Look group's Style
    // holds the same eight looks (OPTIONS_PANEL_ON cut 4: the Style row is one button opening the tiles).
    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-insert-tile="wordart"]')).toHaveCount(0);
    await panel.locator('[data-insert-tile="text"]').tap();
    await expect(panel).toHaveCount(0);
    await expect.poll(async () => (await draft()).sections[0]!.slides[0]!.objects.length).toBe(count + 1);
    const slide = (await draft()).sections[0]!.slides[0]!;
    const w = slide.objects.at(-1)!;
    expect(w).toMatchObject({ type: 'text', text: 'Your words' });
    expect(w.warp).toBeUndefined();
    // The song's lyric box stays the lyric box (pinned before the insert, design §4.5).
    expect(slide.lyricObjectId).toBe(lyric);

    // The docked Object panel: the Text look, the focus in it, every control 44 px.
    const look = page.locator('[data-text-look]');
    await expect(look).toBeVisible();
    await expect
      // 0.16.0 OPTIONS_PANEL_ON: the Text look is section textLook, in the Look group the insert opens.
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-ed-section="textLook"]')))
      .toBe(true);
    expect(await auditTargets(page, 'text look', '[data-text-look]', except)).toEqual([]);
    await shot(page, 'wordart-text-look');

    // Style: the eight looks, every tile 44 px; a tap gives the box the look and closes the tiles.
    await look.locator('[data-look-style-open]').tap();
    const styles = page.getByRole('dialog', { name: 'Style' });
    await expect(styles.locator('[data-look]')).toHaveCount(8);
    expect(await auditTargets(page, 'wordart gallery', '.ins-pop', except)).toEqual([]);
    await shot(page, 'wordart-gallery');
    await styles.locator('[data-look="both"]').tap();
    await expect(styles).toHaveCount(0);
    // Outline + shadow: both fields on the box.
    await expect
      .poll(async () => {
        const st = ((await draft()).sections[0]!.slides[0]!.objects.at(-1) as Obj).style;
        return !!st?.outline && !!st?.shadow;
      })
      .toBe(true);

    // All bends: its own view, audited; a tap bends and the view stays open (a style gallery on touch).
    // 0.16.0 OPTIONS_PANEL_ON: the Bend row is one "Bend: None" button opening All bends (None first).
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
    await all.getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(all).toHaveCount(0);
  } finally {
    hub.kill();
  }
});
