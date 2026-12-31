import { expect, test } from '@playwright/test';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { checkBackFidelity, unwindWithBack } from './backFidelity.ts';
import { SONG, json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

const PORT = portOf('back-fidelity');
const op = `http://op.localhost:${PORT}`;
const decks = `http://decks.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;
const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };

test('Desktop Booth: native Back closes modal dialogs and Command Palette before leaving routes', async ({
  page,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: {
          name: 'Sunday Evening',
          items: [{ id: 'it-1', kind: 'presentation', presentationId: song.id }],
        },
      }),
    );

    await page.goto(`${op}/#/playlists`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByText('Sunday Evening')).toBeVisible();

    // Open playlist -> open Command Palette -> native Back closes Command Palette
    await page.getByText('Sunday Evening').click();
    await expect(page).toHaveURL(new RegExp(`#/playlists/${pl.id}`));

    await checkBackFidelity(
      page,
      'open Command Palette',
      async () => {
        await page.keyboard.press('Control+k');
      },
      async () => {
        await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
      },
    );

    // Unwind Command Palette -> Playlist -> Playlists
    await unwindWithBack(page, [
      { label: 'close Command Palette', expected: { commandPalette: false, hash: `#/playlists/${pl.id}` } },
      { label: 'leave Playlist -> Playlists', expected: { commandPalette: false, hash: '#/playlists' } },
    ]);

    // In-app Back button on PlaylistEditor pops history instead of pushing a duplicate #/playlists
    await page.getByText('Sunday Evening').click();
    await expect(page).toHaveURL(new RegExp(`#/playlists/${pl.id}`));
    await page.getByRole('button', { name: 'Back to Playlists' }).click();
    await expect(page).toHaveURL(/#\/playlists$/);
  } finally {
    hub.kill();
  }
});

test('Desktop Decks: native Back closes dialogs and Print/Practice Back links follow user path', async ({
  page,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    await page.addInitScript(() => localStorage.setItem('ordo.test', '1'));
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const deck = await json<{ id: string }>(
      page.request.post(`${api}/presentations`, {
        data: {
          title: 'Grace Slides',
          kind: 'slides',
          meta: { tags: [], look: LOOK },
          sections: [
            {
              id: 's',
              label: '',
              short: '',
              slides: [layoutSlide('title', LOOK, { title: 'Grace', subtitle: 'Sunday' })],
            },
          ],
          arrangements: [],
          archived: false,
        },
      }),
    );

    await page.goto(decks);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    // Open Print directly from Decks Home -> in-app Back returns to Decks Home (not Editor!)
    await page.evaluate((id) => {
      location.hash = `#/print/${id}`;
    }, deck.id);
    await expect(page.getByRole('link', { name: /Back to deck/ })).toBeVisible();
    await page.getByRole('link', { name: /Back to deck/ }).click();
    await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    // Open Editor -> dismiss first-time name prompt with native Back (stays in Editor!) -> open Version history
    await page.locator(`a[href="#/edit/${deck.id}"]`).first().click();
    await expect(page.getByRole('button', { name: 'History' })).toBeVisible();
    const nameDialog = page.getByRole('dialog', { name: 'What should others call you?' });
    if (await nameDialog.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await page.goBack();
      await expect(nameDialog).toBeHidden();
      await expect(page).toHaveURL(new RegExp(`#/edit/${deck.id}$`));
    }

    await checkBackFidelity(
      page,
      'open Version history dialog in desktop Editor',
      async () => {
        await page.getByRole('button', { name: 'History' }).click();
      },
      async () => {
        await expect(page.getByRole('dialog')).toBeVisible();
      },
    );

    // Unwind: Version history dialog -> Editor -> Decks Home
    await unwindWithBack(page, [
      { label: 'close Version history dialog', expected: { dialogs: [], hash: `#/edit/${deck.id}` } },
      { label: 'leave Editor -> Decks Home', expected: { dialogs: [] } },
    ]);
    await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  } finally {
    hub.kill();
  }
});
