import { copyFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SONG, fixtures, json, type OutputRec, uploadMedia } from './helpers.ts';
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
    // The Stage tile under Program has what the stage has: no message box until there is a message (on red there).
    const tile = page.locator('.pv', { hasText: st.name }).locator('.pv-screen img');
    const redBox = () =>
      tile.evaluate(async (img: HTMLImageElement) => {
        const c = new OffscreenCanvas(480, 270).getContext('2d')!;
        c.drawImage(await createImageBitmap(img), 0, 0, 480, 270);
        const d = c.getImageData(200, 240, 80, 28).data;
        let red = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i]! > 120 && d[i + 1]! < 80 && d[i + 2]! < 80) red++;
        return red;
      });
    await expect(tile).toBeVisible({ timeout: 20_000 });
    expect(await redBox()).toBe(0);
    await info.attach('booth-tile', { body: await tile.screenshot(), contentType: 'image/png' });
    const say = (event: object) =>
      page.request.post(`${api}/live/events`, { data: { id: `st-${JSON.stringify(event)}`, event } });
    await say({ k: 'message.send', id: 'm1', text: 'Placeholder message', at: Date.now() });
    await expect.poll(redBox).toBeGreaterThan(100);
    await info.attach('booth-tile-message', { body: await tile.screenshot(), contentType: 'image/png' });
    await say({ k: 'message.clear' });
    await expect.poll(redBox).toBe(0);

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

test('a video with a long name: the stage cuts the name and keeps the time left', async ({
  context,
  playwright,
}) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const a = await playwright.request.newContext({
    baseURL: `${api}/`,
    extraHTTPHeaders: { 'x-ordo': '1' },
  });
  try {
    expect((await a.post('auth/pin', { data: { pin: '246810' } })).ok()).toBe(true);
    const { mp4 } = fixtures();
    const long = mp4.replace('clip.mp4', 'Welcome video (final) v2.mp4');
    copyFileSync(mp4, long);
    const clip = await uploadMedia(a, long, 'video/mp4');
    const pl = await json<{ id: string }>(
      a.post('playlists', {
        data: { name: 'Videos', items: [{ id: 'v', kind: 'media', mediaId: clip.id, onEnd: 'hold' }] },
      }),
    );
    for (const event of [
      { k: 'goLive', playlistId: pl.id },
      { k: 'go', cueIndex: 0, at: Date.now() },
    ])
      await json(a.post('live/events', { data: { id: `sv-${event.k}`, event } }));
    const st = (await json<OutputRec[]>(a.get('settings/outputs'))).find((o) => o.kind === 'stage')!;
    const stage = await context.newPage();
    await stage.setViewportSize({ width: 1280, height: 720 });
    await stage.goto(
      `http://stage.localhost:${PORT}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
    );
    const line = stage.locator('.media-remaining');
    await expect(line).toContainText(/Welcome video \(final\) v2.*00:0\d/, { timeout: 15_000 });
    // How far the digits reach past the right end of the box that cuts the line (0: all of them show).
    const past = await line.evaluate((box) => {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      let time: Node | undefined;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (/\d\d:\d\d/.test(n.textContent!)) time = n;
      const r = document.createRange();
      r.selectNodeContents(time!);
      return Math.max(0, r.getBoundingClientRect().right - box.getBoundingClientRect().right);
    });
    expect(past).toBeLessThan(1);
    const name = await line.locator('.timer-label').boundingBox();
    expect(name!.width).toBeGreaterThan(20);
  } finally {
    await a.dispose();
    await hub.kill();
  }
});

test('the stage timer of a playlist item, and the pre-service one apart from the audience’s countdown', async ({
  page,
  context,
}) => {
  test.setTimeout(150_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const post = <T>(path: string, data: object) => json<T>(page.request.post(`${api}/${path}`, { data }));
    const song = await post<{ id: string }>('import/songselect', { text: SONG });
    const deck = await post<{ id: string }>('presentations', {
      title: 'Sermon',
      kind: 'slides',
      sections: [
        {
          id: 's',
          label: 'S',
          short: 'S',
          slides: ['title', 'point', 'close'].map((id) => ({ id, objects: [], label: id })),
        },
      ],
    });
    // Sixteen minutes ahead, so that neither time passes in the test; on the clock of the venue, UTC here.
    const clock = (min: number) => new Date(Date.now() + min * 60_000).toISOString().slice(11, 16);
    await page.request.put(`${api}/settings/general`, {
      data: { ...(await json<object>(page.request.get(`${api}/settings/general`))), timeZone: 'UTC' },
    });
    const [service, crew] = [clock(17), clock(15)];
    const pl = await post<{ id: string }>('playlists', {
      name: 'Sunday',
      items: [
        {
          id: 'pre',
          kind: 'loop',
          defaultSlideMs: 60_000,
          entries: [{ id: 'e', kind: 'presentation', presentationId: deck.id }],
        },
        { id: 'h1', kind: 'header', title: 'Message' },
        { id: 'sermon', kind: 'presentation', presentationId: deck.id },
        { id: 'h2', kind: 'header', title: 'Response' },
        { id: 'song', kind: 'presentation', presentationId: song.id },
      ],
    });
    type Item = { id: string; stageTimer?: object; countdownTimer?: { timeOfDay?: string } };
    const item = async (id: string) =>
      (await json<{ items: Item[] }>(page.request.get(`${api}/playlists/${pl.id}`))).items.find(
        (x) => x.id === id,
      )!;

    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.locator('input.pin')).toHaveCount(0);
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, pl.id);
    const row = (id: string) => page.locator(`[data-playlist-item="${id}"]`);
    const timer = page.locator('[data-stage-timer-settings]');
    const time = timer.getByLabel('Time it counts down to');

    // The countdown for the room brings the stage's own with the same time; then each has its own.
    await row('pre').click();
    await page.getByLabel('Countdown to').fill(service);
    await expect(time).toHaveValue(service);
    await time.fill(crew);
    await expect
      .poll(async () => (await item('pre')).stageTimer)
      .toEqual({ timeOfDay: crew, pastZero: false });
    expect((await item('pre')).countdownTimer).toMatchObject({ timeOfDay: service });

    // The sermon: 35 minutes, from its first slide.
    await row('sermon').click();
    await page.getByRole('button', { name: 'Item options' }).click();
    await timer.getByLabel('For the speaker and crew').click();
    await expect
      .poll(async () => (await item('sermon')).stageTimer)
      .toEqual({ lengthMs: 35 * 60_000, warn: true });
    await expect(row('sermon').locator('[data-stage-timer-tag]')).toHaveText('35:00');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/timer-item.png` });

    const outs = await json<OutputRec[]>(page.request.get(`${api}/settings/outputs`));
    const st = outs.find((o) => o.kind === 'stage')!;
    const stage = await context.newPage();
    await stage.setViewportSize({ width: 1280, height: 720 });
    await stage.goto(
      `http://stage.localhost:${PORT}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
    );
    const send = async (event: { k: string } & Record<string, unknown>) => {
      const r = await page.request.post(`${api}/live/events`, {
        data: { id: `sti-${Math.random()}`, event },
      });
      expect(r.ok(), await r.text()).toBe(true);
    };
    const go = (cueIndex: number) => send({ k: 'go', cueIndex, at: Date.now() });
    const digits = stage.locator('.stage-timer');
    await send({ k: 'goLive', playlistId: pl.id });

    await go(0);
    await expect(digits).toHaveText(/^\s*1[45]:\d\d$/, { timeout: 15_000 });
    await expect(stage.locator('.countdown')).toHaveCount(0);
    if (process.env.SHOTS) await stage.screenshot({ path: `${process.env.SHOTS}/timer-pre.png` });

    // It starts with its first slide and goes on over the others; the next header takes it off.
    await go(3);
    await expect(digits).toHaveText(/^\s*34:5\d$/);
    await go(4);
    await expect(digits).toHaveText(/^\s*34:[45]\d$/);
    if (process.env.SHOTS) await stage.screenshot({ path: `${process.env.SHOTS}/timer-sermon.png` });
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await page.getByRole('tab', { name: /^Timers/ }).click();
    await expect(page.locator('[data-stage-timer-item]')).toContainText('Sermon');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/timer-live.png` });
    await go(6);
    await expect(digits).toHaveCount(0);
    // Back, also after the hub and the page were gone: the time is right.
    await go(5);
    const left = async () => {
      const [m, s] = (await digits.innerText()).trim().split(':').map(Number);
      return m! * 60 + s!;
    };
    await expect(digits).toBeVisible();
    const [before, at] = [await left(), Date.now()];
    await hub.kill();
    await stage.waitForTimeout(1500);
    await hub.start();
    await stage.reload();
    await expect(digits).toBeVisible({ timeout: 20_000 });
    expect(Math.abs(before - (await left()) - (Date.now() - at) / 1000)).toBeLessThan(2.5);
  } finally {
    await hub.kill();
  }
});
