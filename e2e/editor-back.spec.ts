import { expect, test } from '@playwright/test';
import { SONG, json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

const PORT = portOf('editor-back');

test('Back in the editor returns to the playlist item it was opened from', async ({ page }) => {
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
    await page.goto(`http://op.localhost:${PORT}/#/playlists/${pl.id}`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();

    const rows = page.locator('.pl-item');
    await rows.nth(2).click();
    await page.getByRole('link', { name: 'Edit slides…' }).click();
    const back = page.locator('.toolbar').getByRole('link', { name: 'Playlist' });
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

    // Opened from the library, it goes back to the library.
    await page.goto(`http://op.localhost:${PORT}/#/edit/${song.id}`);
    await page.locator('.toolbar').getByRole('link', { name: 'Library' }).click();
    await expect(page).toHaveURL(/#\/library$/);
  } finally {
    hub.kill();
  }
});
