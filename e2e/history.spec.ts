import { expect, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import {
  apiIn,
  computer,
  deck,
  endService,
  goLive,
  launch,
  onAir,
  oneScreen,
  playlist,
  shot,
  song,
  words,
} from './roomshelpers.ts';

/* What is kept (design/39 step 3): a service that is over is read and used again as it was, and the trash gives back. */

closeContextsAfterEach(test);

test('last week’s service is opened as it was after its song changed and its playlist was deleted, and the trash gives the playlist back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const port = portOf('history');
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await apiIn(port);
    await oneScreen(a);
    const grace = await song(a, 'Amazing Grace', ['Amazing grace how sweet the sound', 'I once was lost']);
    const list = await playlist(a, 'English 9:30', [grace]);
    const { page, context } = await computer(browser, port);
    page.setDefaultTimeout(15_000);
    await goLive(page, list);
    await onAir(page);
    await launch({ page, context });
    await endService(page);

    // A week later the song is another one.
    const was = await deck(a, grace);
    await json(
      a.put(`presentations/${grace}`, {
        data: JSON.parse(JSON.stringify(was).replaceAll('how sweet the sound', 'in new words')),
      }),
    );

    // Deleted by mistake, and restored from where it was said, and from the trash.
    const del = async () => {
      await page.evaluate(() => {
        location.hash = '#/playlists';
      });
      await page
        .locator('[data-playlist-card]', { hasText: 'English 9:30' })
        .first()
        .click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Delete…' }).click();
      const ask = page.getByRole('dialog', { name: 'Delete playlist' });
      await expect(ask).toContainText('stays in the trash for 30 days');
      await ask.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.locator('[data-playlist-card]', { hasText: 'English 9:30' })).toHaveCount(0);
    };
    await del();
    await page.locator('.toast-act', { hasText: 'Restore' }).click();
    await expect(page.locator('[data-playlist-card]', { hasText: 'English 9:30' })).toHaveCount(1);
    await del();
    await page.evaluate(() => {
      location.hash = '#/library/trash';
    });
    const row = page.locator('.trash-list li', { hasText: 'English 9:30' });
    await expect(row).toContainText('Playlist');
    await shot(page, 'trash');

    // The service is there all the same, with the words it was sung with.
    await page.evaluate(() => {
      location.hash = '#/playlists';
    });
    await page.getByRole('button', { name: 'Past services…' }).click();
    await page.locator('[data-past-service="English 9:30"]').click();
    const past = page.getByRole('dialog', { name: /English 9:30/ });
    await expect(past.locator('[data-past-item="Amazing Grace"] .thumb')).toHaveCount(2);
    await shot(page, 'past-service');
    await past.getByRole('button', { name: 'New playlist with these slides' }).click();
    await expect(past).toHaveCount(0);
    await expect(page).toHaveURL(/#\/playlists\/[^/]+$/);
    const made = await json<{ items: { presentationId: string }[] }>(
      a.get(`playlists/${page.url().split('/').pop()}`),
    );
    expect(made.items).toHaveLength(1);
    expect(made.items[0]!.presentationId).not.toBe(grace);
    expect(await words(a, made.items[0]!.presentationId)).toContain('how sweet the sound');
    expect(await words(a, grace)).toContain('in new words');

    // And the playlist itself, from the trash.
    await page.evaluate(() => {
      location.hash = '#/library/trash';
    });
    await row.getByRole('button', { name: 'Restore' }).click();
    await expect(row).toHaveCount(0);
    expect((await a.get(`playlists/${list}`)).ok()).toBe(true);
  } finally {
    hub.kill();
  }
});
