import { expect, test } from '@playwright/test';
import { SONG, json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

const PORT = portOf('editor-back');
const op = `http://op.localhost:${PORT}`;

test('Back in the editor returns to the page it was opened from', async ({ page }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const api = `http://localhost:${PORT}/api/v1`;
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: {
          name: 'Sunday',
          items: [
            { id: 'it-1', kind: 'header', title: 'Welcome' },
            { id: 'it-2', kind: 'presentation', presentationId: song.id },
            { id: 'it-3', kind: 'presentation', presentationId: song.id },
          ],
        },
      }),
    );
    await page.goto(`${op}/#/playlists/${pl.id}`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();

    const rows = page.locator('.pl-item');
    await rows.nth(2).click();
    await page.getByRole('link', { name: 'Edit slides…' }).click();
    const toolbar = page.locator('.toolbar');
    const back = toolbar.getByRole('link', { name: 'Playlist' });
    await back.click();
    await expect(page).toHaveURL(new RegExp(`#/playlists/${pl.id}/it-3$`));
    await expect(rows.nth(2)).toHaveClass(/\bsel\b/);

    // With unsaved changes it asks first, and still goes back there.
    await page.getByRole('link', { name: 'Edit slides…' }).click();
    await page.getByLabel('Presentation title').fill('Another title');
    await back.click();
    await expect(page.getByRole('dialog')).toContainText('before returning to the playlist?');
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(rows.nth(2)).toHaveClass(/\bsel\b/);

    // From the Live page, the previews and Import.
    await page.goto(`${op}/#/live`);
    await page.getByRole('button', { name: 'Launch screens', exact: true }).waitFor({ timeout: 20_000 });
    await page.locator('[data-item-settings-toggle]').first().waitFor();
    await page.locator(`a[href="#/edit/${song.id}/live"]`).first().click();
    await toolbar.getByRole('link', { name: 'Live' }).click();
    await expect(page).toHaveURL(/#\/live$/);
    await page.goto(`${op}/#/previews/${song.id}`);
    await page.locator('.preview-strip-slide').nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/previews/${song.id}/.`));
    const preview = page.url();
    await page.getByRole('button', { name: 'Open in editor' }).click();
    await toolbar.getByRole('link', { name: 'Previews' }).click();
    await expect(page).toHaveURL(preview);
    await page.goto(`${op}/#/edit/${song.id}/library%2Fimport`);
    await toolbar.getByRole('link', { name: 'Import' }).click();
    await expect(page).toHaveURL(/#\/library\/import$/);

    // The library's list is as it was left.
    await page.goto(`${op}/#/library`);
    const search = page.getByPlaceholder(/^Search/);
    await search.fill('Another');
    await page.locator(`a[href="#/edit/${song.id}"]`).first().click();
    await toolbar.getByRole('link', { name: 'Library' }).click();
    await expect(search).toHaveValue('Another');

    // Opened by its address, it goes back to the library.
    await page.goto(`${op}/#/edit/${song.id}`);
    await toolbar.getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/#\/library$/);
  } finally {
    hub.kill();
  }
});
