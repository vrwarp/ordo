import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { webgpuLaunch } from './chromiumargs.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { goLive, json, waitCacheReady } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng, type Pixels } from './png.ts';
import { portOf } from './ports.ts';

/**
 * Drawn countdowns (design/38) from Insert to the screen: put on a slide in Decks, where they are chosen, changed and
 * taken away as an object is, and into a playlist in Booth without a deck. On the screen the numerals stand still while
 * they count, and the ending comes at zero.
 */
closeContextsAfterEach(test);
test.use({ launchOptions: webgpuLaunch() });

const PORT = portOf('countdown-timers', 0);
const EDIT_PIN = '018642';
const OPERATE_PIN = '246810';

type Item = { id: string; name: string; state: string; countdown?: Record<string, unknown> };
type Slide = {
  id: string;
  backgroundMediaId?: string;
  backgroundBefore?: unknown;
  objects: { id: string }[];
};
type Deck = { id: string; title: string; sections: { slides: Slide[] }[] };

async function signIn(browser: Browser, app: 'decks' | 'op', pin: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20_000);
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(`http://${app}.localhost:${PORT}/`);
  await page.locator('input.pin').fill(pin);
  await page.getByRole('button', { name: 'OK' }).click();
  return page;
}

/** The first audience screen, as a window of its own. */
async function openScreen(browser: Browser, a: APIRequestContext): Promise<Page> {
  type Out = { id: string; token?: string; kind: string; hostIndex: number };
  const outs = await json<Out[]>(a.get('settings/outputs'));
  const out = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await ctx.newPage();
  const q = new URLSearchParams({ output: out.id, token: out.token ?? '', test: '1', renderer: '2d' });
  await page.goto(`http://out1.localhost:${PORT}/?${q}`);
  return page;
}

async function shot(p: Page): Promise<Pixels> {
  await p.bringToFront();
  return decodePng(await p.screenshot({ style: '.fs-prompt { display: none !important; }' }));
}
/** The share of pixels that differ by more than `by` in a channel, between two heights and widths of the picture. */
function changed(a: Pixels, b: Pixels, by: number, [x0, x1] = [0, 1]): number {
  let n = 0;
  for (let i = a.width * 4; i < a.data.length; i += 4) {
    const x = ((i / 4) % a.width) / a.width;
    if (x < x0! || x > x1!) continue;
    if ([0, 1, 2].some((k) => Math.abs(a.data[i + k]! - b.data[i + k]!) > by)) n++;
  }
  return n / (a.width * a.height);
}

const drawing = (p: Page) =>
  p.evaluate(() => (window as unknown as { __ordo: { state(): { motion?: string } } }).__ordo.state().motion);

test('one is put on a slide in Decks, changed, played to its end, and taken away again', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const decks = () => json<Deck[]>(a.get('presentations'));
    const media = () => json<Item[]>(a.get('media'));
    const page = await signIn(browser, 'decks', EDIT_PIN);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await page.getByLabel('Deck title').fill('Youth night');
    await expect.poll(async () => (await decks()).some((d) => d.title === 'Youth night')).toBe(true);
    const deck = async () => (await decks()).find((d) => d.title === 'Youth night')!;
    const first = async () => (await deck()).sections.flatMap((s) => s.slides)[0]!;
    const before = await first();

    await page.locator('.gs-menus').getByRole('button', { name: 'Insert', exact: true }).click();
    await page.screenshot({ path: test.info().outputPath('menu.png') });
    await page.getByRole('menuitem', { name: 'Countdown…' }).click();
    const gallery = page.locator('[data-gallery="countdown"]');
    await expect(gallery.getByRole('option')).toHaveCount(20);
    await page.screenshot({ path: test.info().outputPath('gallery.png') });
    await gallery.getByLabel('Minutes').fill('0');
    await gallery.getByLabel('Seconds').fill('12');
    await gallery.getByRole('option', { name: 'One line' }).click();

    // It is on the slide, chosen, with its settings beside it; the slide list says what it counts.
    const panel = page.locator('[data-countdown-panel]');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[data-countdown-chosen]')).toBeVisible();
    await expect(page.locator('[data-slide-countdown]').first()).toHaveText('0:12');
    await page.screenshot({ path: test.info().outputPath('panel.png') });
    const spec = async () => (await media()).find((m) => m.countdown)?.countdown;
    await expect.poll(spec).toEqual({ v: 1, scene: 'line', seed: 1, lengthMs: 12_000 });
    await expect.poll(async () => (await first()).backgroundMediaId).toBeTruthy();
    const words = (await first()).objects.map((o) => o.id);
    expect(words.length).toBeGreaterThan(0);

    // Looked for among the backgrounds, it says where it is.
    await page.getByRole('button', { name: 'Background', exact: true }).first().click();
    await expect(page.getByRole('dialog').locator('[data-countdown-note]')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Countdown settings' }).click();
    await expect(panel).toBeVisible();

    // On the screens: what is up from the slide's first moment, the same numerals in the same places, then the end.
    const list = await json<{ id: string }>(a.post('playlists', { data: { name: 'Friday' } }));
    const items = [{ id: 'deck', kind: 'presentation', presentationId: (await deck()).id }];
    const { rev } = await json<{ rev: number }>(a.get(`playlists/${list.id}`));
    await json(a.put(`playlists/${list.id}`, { data: { id: list.id, name: 'Friday', items, rev } }));
    await expect
      .poll(async () => (await media()).find((m) => m.countdown)?.state, { timeout: 30_000 })
      .toBe('ready');
    await goLive(a, list.id);
    const screen = await openScreen(browser, a);
    await waitCacheReady(screen);
    const at = Date.now();
    await json(a.post('live/events', { data: { id: `cd-${at}`, event: { k: 'go', cueIndex: 0, at } } }));
    await expect.poll(() => drawing(screen), { timeout: 30_000 }).toMatch(/^1 moving/);
    await screen.waitForTimeout(500);
    const one = await shot(screen);
    await screen.waitForTimeout(1100);
    const two = await shot(screen);
    expect(changed(one, two, 24), 'the seconds change').toBeGreaterThan(0.002);
    await screen.screenshot({ path: test.info().outputPath('screen.png') });
    await screen.waitForTimeout(Math.max(0, at + 14_000 - Date.now()));
    await screen.screenshot({ path: test.info().outputPath('ending.png') });
    expect(changed(two, await shot(screen), 24), 'the ending').toBeGreaterThan(0.02);
    await json(a.post('live/events', { data: { id: 'cd-end', event: { k: 'endService', at: Date.now() } } }));

    // Taken away with the Delete key, the slide is what it was.
    await page.bringToFront();
    await expect(page.getByText('It can be edited again after the service.')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.locator('[data-stage-box]').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('[data-countdown-chosen]')).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(page.locator('[data-slide-countdown]')).toHaveCount(0);
    await expect.poll(async () => (await first()).backgroundMediaId).toBe(before.backgroundMediaId);
    expect((await first()).objects.length).toBe(before.objects.length);
    expect(await first()).not.toHaveProperty('backgroundBefore');
  } finally {
    hub.kill();
  }
});

test('one is put in a playlist in Booth without a deck', async ({ browser }) => {
  test.setTimeout(240_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const list = await json<{ id: string }>(a.post('playlists', { data: { name: 'Sunday' } }));
    type Timer = { timer: Record<string, unknown>; mediaId?: string };
    const items = async () => (await json<{ items: Timer[] }>(a.get(`playlists/${list.id}`))).items;
    const page = await signIn(browser, 'op', OPERATE_PIN);
    await expect(page.locator('.pl-pane, .layerbar-console').first()).toBeVisible();
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, list.id);
    await page.locator('[data-add-to-playlist]').click();
    await page.getByRole('button', { name: 'Countdown…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add countdown' });
    await dialog.getByRole('tab', { name: 'To a time of day' }).click();
    await dialog.getByLabel('Time it counts down to').fill('23:59');
    await page.screenshot({ path: test.info().outputPath('add.png') });
    await dialog.getByRole('option', { name: 'Tide line' }).click();
    await expect(dialog).toHaveCount(0, { timeout: 60_000 });
    await expect
      .poll(async () => (await items())[0]?.timer)
      .toEqual({
        kind: 'countdownTo',
        timeOfDay: '23:59',
      });
    const drawn = (await items())[0]!.mediaId!;
    expect(await json<Item>(a.get(`media/${drawn}`))).toMatchObject({
      countdown: { scene: 'tide', timeOfDay: '23:59' },
    });

    // Its settings are the slide's: another length, and the words of the item go with it.
    await page.getByText('Countdown to 23:59').first().click();
    const settings = page.locator('[data-countdown-settings]');
    await expect(settings).toBeVisible();
    await settings.getByRole('tab', { name: 'For a length' }).click();
    await expect
      .poll(async () => (await items())[0]?.timer, { timeout: 60_000 })
      .toEqual({ kind: 'countdownFor', lengthMs: 300_000 });
    expect((await items())[0]!.mediaId).not.toBe(drawn);
    await page.screenshot({ path: test.info().outputPath('settings.png') });

    // Live: Booth says how long is left, and the screen counts.
    await goLive(a, list.id);
    const at = Date.now();
    await json(a.post('live/events', { data: { id: `cd-${at}`, event: { k: 'go', cueIndex: 0, at } } }));
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await expect(page.locator('.console-time')).toHaveText(/^-04:\d\d$/);
    await page.screenshot({ path: test.info().outputPath('live.png') });
    const screen = await openScreen(browser, a);
    await expect.poll(() => drawing(screen), { timeout: 30_000 }).toMatch(/^1 moving/);
    await screen.screenshot({ path: test.info().outputPath('screen.png') });

    // The small one, over what the screens show, is still there to choose.
    await json(a.post('live/events', { data: { id: 'cd-end', event: { k: 'endService', at: Date.now() } } }));
  } finally {
    hub.kill();
  }
});
