import { expect, test } from '@playwright/test';
import { SONG, json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/*
 * The Live page after its own controls were used (stress test of 0.15.0 and 0.16.0):
 * - Space is still GO after "Follow live" was ticked, the arrows still step after the Size slider, and after a stage
 *   message sent with Enter (bug 5);
 * - the Service Countdown cannot be started without a time, and the page stays up (bug 6);
 * - "Fix words" on the slide on air waits until the slide has left the screen, then is made (bug 2c).
 */

const PORT = portOf('live-keys');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;

test('the Live page keeps its keys after its controls are used, and its countdown needs a time', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: { name: 'Keys', items: [{ id: 'it-1', kind: 'presentation', presentationId: song.id }] },
      }),
    );
    const went = await page.request.post(`${api}/live/events`, {
      data: { id: `keys-golive-${Date.now()}`, event: { k: 'goLive', playlistId: pl.id } },
    });
    expect(went.ok(), await went.text()).toBe(true);

    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 20_000 });
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    const thumbs = page.locator('[data-playlist-item-index="0"] .thumb');
    await expect(thumbs.nth(0)).toHaveClass(/armed/, { timeout: 15_000 });
    const liveCue = async () =>
      (await json<{ state: { live?: number } }>(page.request.get(`${api}/live`))).state.live;

    // "Follow live" unticked and ticked again with the mouse: the box has the focus, and Space is GO, not the box's
    const follow = page.getByLabel('Follow live');
    const was = await follow.isChecked();
    await follow.click();
    await follow.click();
    await page.keyboard.press('Space');
    await expect(thumbs.nth(0)).toHaveClass(/live/, { timeout: 10_000 });
    expect(await follow.isChecked()).toBe(was);

    // the Size slider used with the mouse: Right steps the slides, and the size stays where the click put it
    const size = page.getByLabel('Thumbnail size');
    await size.click();
    const sized = await size.inputValue();
    await page.keyboard.press('ArrowRight');
    await expect(thumbs.nth(1)).toHaveClass(/live/, { timeout: 10_000 });
    expect(await size.inputValue()).toBe(sized);

    // "Fix words" on the slide on air: it waits, the words on air stay, and the next GO makes the fix
    await thumbs.nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Fix words \(once it leaves the screen/ }).click();
    const card = page.locator('[data-hotfix-card]');
    await expect(card.locator('[data-hotfix-onair]')).toBeVisible();
    await card.locator('textarea').fill('Fixed words for the chorus');
    await card.getByRole('button', { name: /Save/ }).click();
    type Live = {
      state: {
        live?: number;
        pendingTextEdits?: { text: string }[];
        cues: { label: string }[];
      };
    };
    const state = async () => (await json<Live>(page.request.get(`${api}/live`))).state;
    await expect
      .poll(async () => (await state()).pendingTextEdits?.[0]?.text)
      .toBe('Fixed words for the chorus');
    expect((await state()).cues[1]!.label).not.toContain('Fixed words');

    // a stage message sent with Enter: the field gives the focus up, so Space is GO again
    const message = page.getByPlaceholder('Message to the stage…');
    await message.fill('Two minutes');
    await message.press('Enter');
    await expect(message).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(thumbs.nth(2)).toHaveClass(/live/, { timeout: 10_000 });
    expect(await liveCue()).toBe(2);

    // ... and the fix is made now that its slide has left the screen
    const after = await state();
    expect(after.pendingTextEdits).toBeUndefined();
    expect(after.cues[1]!.label).toContain('Fixed words');

    // the Service Countdown without a time: Start waits for one, nothing is sent and the page stays up
    await page.getByRole('tab', { name: 'Timers' }).click();
    const time = page.locator('.stage-dock input[type="time"]');
    const start = page.locator('[data-countdown-start]');
    await expect(start).toBeEnabled();
    await time.fill('');
    await expect(start).toBeDisabled();
    await expect(page.getByText('The live page could not be shown')).toHaveCount(0);
    await expect(page.locator('.tag', { hasText: 'pending' })).toHaveCount(0);
    await time.fill('23:59');
    await start.click();
    await expect
      .poll(async () => {
        const s = await json<{ state: { timers: Record<string, { running: boolean }> } }>(
          page.request.get(`${api}/live`),
        );
        return s.state.timers['service-countdown']?.running;
      })
      .toBe(true);
    await expect(page.locator('.tag', { hasText: 'pending' })).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    hub.kill();
  }
});
