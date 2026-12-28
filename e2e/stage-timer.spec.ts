import { expect, test } from '@playwright/test';
import { SONG, json, type OutputRec } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/*
 * The stage timer started by hand (design/16 "Stage timer"): typed and started in the Timers tab, on the stage page
 * through amber and past zero in red, its digits in one place, and on no audience screen.
 */
const PORT = portOf('stage-timer');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;

test.use({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });

test('a stage timer runs past zero on the stage alone', async ({ page, context }, info) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: { name: 'Sermon', items: [{ id: 'it-1', kind: 'presentation', presentationId: song.id }] },
      }),
    );
    for (const event of [
      { k: 'goLive', playlistId: pl.id },
      { k: 'go', cueIndex: 0, at: Date.now() },
    ]) {
      const r = await page.request.post(`${api}/live/events`, { data: { id: `st-${event.k}`, event } });
      expect(r.ok(), await r.text()).toBe(true);
    }
    const st = (await json<OutputRec[]>(page.request.get(`${api}/settings/outputs`))).find(
      (o) => o.kind === 'stage',
    )!;
    const stage = await context.newPage();
    await stage.setViewportSize({ width: 1280, height: 720 });
    await stage.goto(
      `http://stage.localhost:${PORT}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
    );

    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 20_000 });
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    const tab = page.getByRole('tab', { name: /^Timers/ });
    await tab.click();
    const card = page.locator('[data-stage-timer]');
    await card.getByLabel('Minutes').fill('0');
    await card.getByLabel('Seconds').fill('20');
    await card.getByLabel('Seconds').press('Enter');
    await card.getByRole('button', { name: 'Start' }).click();

    const digits = stage.locator('.stage-timer');
    await expect(digits).toHaveClass(/normal/, { timeout: 10_000 });
    // No full screen button over the digits.
    await expect(stage.getByRole('button', { name: 'Enter full screen' })).toBeHidden({ timeout: 10_000 });
    const place = await digits.boundingBox();
    await info.attach('stage-normal', { body: await stage.screenshot(), contentType: 'image/png' });
    await expect(digits).toHaveClass(/warn/, { timeout: 15_000 });
    await info.attach('stage-amber', { body: await stage.screenshot(), contentType: 'image/png' });
    // The switch works while it runs.
    const amber = card.getByLabel('Turn amber near the end');
    await amber.click();
    await expect(amber).not.toBeChecked();
    await expect(digits).toHaveClass(/normal/);
    await expect(digits).toHaveClass(/over/, { timeout: 15_000 });
    await expect(digits).toHaveText(/^\s*-00:0\d$/);
    expect(await digits.boundingBox()).toEqual(place);
    expect(await digits.evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
    await expect(tab).toContainText('-00:');
    await info.attach('stage-over', { body: await stage.screenshot(), contentType: 'image/png' });
    await info.attach('booth-over', { body: await page.screenshot(), contentType: 'image/png' });

    // Clear all takes the words, not the timer; Stop holds it and Resume goes on.
    await page.request.post(`${api}/live/events`, {
      data: { id: 'st-clear', event: { k: 'clear', layer: 'all', at: Date.now() } },
    });
    await card.getByRole('button', { name: 'Stop' }).click();
    await expect(card.getByRole('button', { name: 'Resume' })).toBeVisible();
    const held = await digits.textContent();
    await stage.waitForTimeout(1500);
    expect(await digits.textContent()).toBe(held);
    await card.getByRole('button', { name: 'Resume' }).click();
    await expect(digits).not.toHaveText(held!);
    await card.getByRole('button', { name: 'Reset' }).click();
    await expect(digits).toHaveText(/^\s*00:20$/);
    await card.getByRole('button', { name: 'Remove' }).click();
    await expect(digits).toHaveCount(0);

    type Live = { state: { timers: object; props: { countdownTimerId?: string } } };
    const { state } = await json<Live>(page.request.get(`${api}/live`));
    expect(state.timers).toEqual({});
    expect(state.props.countdownTimerId).toBeUndefined();
  } finally {
    await hub.kill();
  }
});
