import { expect, test, type Page } from '@playwright/test';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { SONG, shownSlideCue, waitCacheReady } from './helpers.ts';

const PORT = portOf('operator');
const op = `http://op.localhost:${PORT}`;

test('a volunteer builds a service in the UI, goes live, launches outputs and runs it from the keyboard', async ({
  context,
  page,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(op + '/');
    // The venue PC's sign-in is today's (design/28 §2.2: only a phone loses Remember): ticked by default.
    const remember = page.getByRole('checkbox', { name: 'Remember this device (12 hours)' });
    await expect(remember).toBeVisible({ timeout: 20_000 });
    await expect(remember).toBeChecked();
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible({
      timeout: 20_000,
    });

    // Library: new song from pasted lyrics.
    await page.getByRole('link', { name: 'Library' }).click();
    await page.getByRole('button', { name: 'New song' }).click();
    await page.locator('textarea').fill(SONG);
    await expect(page.getByText('3 sections, 3 slides')).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Amazing Test Song').first()).toBeVisible();

    // The Media tab is a registry page (B2 Q99.a): the venue PC preloaded it before its Shell, so it opens at
    // once, with no "Loading…".
    await page.locator('.lib-subbar a', { hasText: 'Media' }).click();
    await expect(page.getByPlaceholder('Search media…')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload media' })).toBeVisible();
    await expect(page.locator('[data-page-loading]')).toHaveCount(0);

    // Playlist: create, add the song, go live.
    await page.getByRole('link', { name: 'Playlists' }).click();
    await page.getByPlaceholder('New playlist name').fill('Sunday');
    await page.getByPlaceholder('New playlist name').press('Enter');
    // Add the song by its own row: search runs in the core worker, so the song's row can render after the
    // action rows, and "the first Add button" would then add an action.
    const songRow = page.locator('.add-items .vrow', { hasText: 'Amazing Test Song' }).first();
    await expect(songRow).toBeVisible({ timeout: 15_000 });
    await songRow.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Go live' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 15_000 });

    // Live view shows the song; launch the screens.
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await expect(page.getByText('First line of verse one').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
    const outs = () => context.pages().filter((p) => !p.isClosed() && /\/\/out1\.localhost/.test(p.url()));
    await expect.poll(() => outs().length, { timeout: 20_000 }).toBe(1);
    const out1 = outs()[0]!;
    await waitCacheReady(out1);

    const cueOn = async (p: Page) => {
      await p.bringToFront();
      return shownSlideCue(p);
    };
    await page.bringToFront();
    await page.keyboard.press('Space');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(0);
    await page.bringToFront();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(1);
    await page.bringToFront();
    await expect(page.locator('[data-blank-slide]')).toContainText('Blank slide');
    await page.keyboard.press('F1');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(null);

    // Second F1 escalates from one-shot blank to sticky Hold blank (shows warning banner & button says Show slide).
    await page.bringToFront();
    await expect(page.locator('[data-blank-slide]')).toContainText('Hold blank');
    await page.keyboard.press('F1');
    await expect(page.locator('[data-hold-blank-banner]')).toBeVisible();
    await expect(page.locator('[data-blank-slide]')).toContainText('Show slide');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(null);

    // Advancing while held keeps audience blank until released.
    await page.bringToFront();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(null);

    // Third F1 (or clicking Show slide) exits Hold blank and reveals the newly advanced cue (2).
    await page.bringToFront();
    await page.locator('[data-blank-slide]').click();
    await expect(page.locator('[data-hold-blank-banner]')).toBeHidden();
    await expect(page.locator('[data-blank-slide]')).toContainText('Blank slide');
    await expect.poll(() => cueOn(out1), { timeout: 15_000 }).toBe(2);

    // Health reaches the operator: the Audience 1 dot appears without errors.
    await page.bringToFront();
    await expect(page.getByText('Audience 1').first()).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    hub.kill();
  }
});
