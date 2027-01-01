import { expect, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { json, PIN, shot, SONG, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Phones P0, the code split, on a tablet (design/28 decision 3, principle 1): an iPad (both orientations) and an
 * Android tablet keep the regular layout, with no compact attribute on the document, and the editor's first
 * open shows no "Loading…" (its chunk is preloaded at startup). A tablet is not a phone (its shorter screen side
 * is at least 600 px), so it signs in as before, `{ pin, remember }` with no cap, and keeps an uncapped session
 * from a hub that grants caps (composed plan §2 A). Row 'ipad-split': 0 webkit-ipad, 1 webkit-ipad-portrait,
 * 2 chromium-tablet.
 */
test('a tablet keeps the regular layout and opens the editor with no Loading…', async ({ page }) => {
  const { hub, api, url } = await startHub(portOf('ipad-split', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await page.addInitScript(() => {
      const w = window as unknown as { __loading?: number };
      w.__loading = 0;
      new MutationObserver(() => {
        if (document.querySelector('[data-page-loading]')) w.__loading = (w.__loading ?? 0) + 1;
      }).observe(document, { childList: true, subtree: true });
    });
    const pins: unknown[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/auth/pin')) pins.push(r.postDataJSON());
    });
    await signInByTapping(page, url);
    expect(pins).toEqual([{ pin: PIN, remember: true }]);
    const me = await page.evaluate(() => fetch('/api/v1/auth/me').then((r) => r.json()));
    expect(me).toMatchObject({ role: 'operate', caps: ['full', 'light', 'view'] });
    expect(me).not.toHaveProperty('cap');
    expect((await page.context().cookies()).some((c) => c.name === 'ordo_device')).toBe(true);
    expect(
      await page.evaluate(() => (window as unknown as { __ordo: { layout?: string } }).__ordo.layout),
    ).toBe('regular');
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-layout'))).toBe(false);
    // Upright too, the text settings of a theme are whole, and Save with them.
    await page.evaluate(() => {
      location.hash = '#/library/themes';
    });
    const wide = page.viewportSize()!.width;
    for (const part of [
      page.getByRole('button', { name: 'All caps' }).first(),
      page.getByRole('button', { name: 'Saved', exact: true }),
    ]) {
      await expect(part).toBeInViewport({ ratio: 1, timeout: 20_000 });
      const at = (await part.boundingBox())!;
      expect(at.x + at.width).toBeLessThanOrEqual(wide);
    }
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox [data-stage-box]').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (window as unknown as { __loading?: number }).__loading)).toBe(0);
    // A tablet precaches every file, as before (design/28 §3.1: the set is chosen by device class).
    const script = await page.evaluate(
      async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? '',
    );
    expect(script).toMatch(/\/sw\.js$/);
  } finally {
    await api.dispose();
    hub.kill();
  }
});

test('typed words stay when the keyboard or a narrower window makes the page small', async ({ page }) => {
  const { hub, api, url } = await startHub(portOf('ipad-split', tabletSlot()));
  const layout = () =>
    page.evaluate(() => (window as unknown as { __ordo: { layout?: string } }).__ordo.layout);
  // No headless browser has an on-screen keyboard: the page gets the height Android Chrome leaves it.
  const open = { width: 1180, height: 746 };
  const keyboard = { width: 1180, height: 396 };
  const narrow = { width: 590, height: 746 };
  try {
    const plan = await json<{ id: string }>(
      api.post('playlists', { data: { name: 'Placeholder plan', items: [] } }),
    );
    await page.setViewportSize(open);
    await signInByTapping(page, url);
    const words = 'Verse 1\nPlaceholder line one\nPlaceholder line two';
    const dialog = page.getByRole('dialog', { name: 'New song from lyrics' });
    const lyrics = dialog.getByRole('textbox', { name: 'Lyrics' });
    for (const small of [keyboard, narrow]) {
      await page.goto(`${url}#/library`);
      await page.getByRole('button', { name: 'New song' }).tap();
      await lyrics.fill(words);
      await page.setViewportSize(small);
      // Longer than the page waits after the last touch.
      await page.waitForTimeout(1500);
      await expect(lyrics).toHaveValue(words);
      await shot(page, `new-song-${small.width}x${small.height}`);
      if (small === narrow) {
        // Nothing open and nothing typed in: the narrow page gets its own layout.
        await dialog.getByRole('button', { name: 'Cancel' }).tap();
        await expect.poll(layout).toBe('compact');
      }
      await page.setViewportSize(open);
      await expect.poll(layout).toBe('regular');
      if (small === keyboard) {
        await expect(lyrics).toHaveValue(words);
        await dialog.getByRole('button', { name: 'Cancel' }).tap();
      }
    }

    const search = page.locator('[data-add-popover] input');
    for (const small of [keyboard, narrow]) {
      await page.goto(`${url}#/playlists/${plan.id}`);
      await page.getByRole('button', { name: 'Add to playlist' }).first().tap();
      await search.fill('Placeholder');
      await page.setViewportSize(small);
      await page.waitForTimeout(1500);
      await expect(search).toHaveValue('Placeholder');
      await shot(page, `add-${small.width}x${small.height}`);
      await page.setViewportSize(open);
      await expect(search).toHaveValue('Placeholder');
      await page.keyboard.press('Escape');
    }

    // A search field with no window around it: the keyboard goes a moment after the field is left.
    await page.goto(`${url}#/library`);
    await page
      .getByRole('searchbox')
      .or(page.getByPlaceholder(/^Search/))
      .first()
      .tap();
    await page.setViewportSize(keyboard);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.waitForTimeout(300);
    expect(await layout()).toBe('regular');
    await page.setViewportSize(open);
  } finally {
    await api.dispose();
    hub.kill();
  }
});
