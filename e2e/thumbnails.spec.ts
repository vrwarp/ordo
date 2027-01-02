import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import { presentationBody } from './bakefixtures.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { PIN } from './helpers.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** Thumbnails kept on the hub (design/52): one computer draws, the next downloads; Booth makes what is missing. */
const PORT = portOf('thumbnails', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const BOOTH = `http://op.localhost:${PORT}`;
const EDIT_PIN = '018642';
const SLIDES = 3;

const body = (title: string) =>
  presentationBody(
    title,
    Array.from({ length: SLIDES }, (_, i) => ({
      id: `s${i}`,
      objects: [
        {
          id: `t${i}`,
          type: 'text',
          text: `${title} ${i + 1}`,
          box: { x: 200, y: 300, w: 1520, h: 400, rotation: 0 },
          style: { ...DEFAULT_LYRIC_STYLE },
          opacity: 1,
        },
      ],
    })),
  );

/** The thumbnails the hub has of a deck. */
const kept = (hub: HubProcess, id: string) => {
  const dir = join(hub.dataDir, 'thumbs', id);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jpg')).length : 0;
};

async function decksHome(browser: Browser): Promise<{ page: Page; fonts: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const fonts: string[] = [];
  // Requests of the page's workers are the context's.
  ctx.on('response', (r) => {
    if (/\/api\/v1\/files\//.test(r.url()) && /font/.test(r.headers()['content-type'] ?? ''))
      fonts.push(r.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  return { page, fonts };
}
const cover = (page: Page, id: string) => page.locator(`[data-deck="${id}"] .deck-cover img`);

test('the first computer draws the cover and gives it; the next one shows it without drawing or a font', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const api = await hubApi(PORT);
    const deck = (await (await api.post('presentations', { data: body('Harvest') })).json()) as {
      id: string;
    };
    const one = await decksHome(browser);
    await expect(cover(one.page, deck.id)).toBeVisible();
    await expect.poll(() => kept(hub, deck.id), { timeout: 20_000 }).toBe(1);
    const size = await cover(one.page, deck.id).evaluate((i: HTMLImageElement) => [
      i.naturalWidth,
      i.naturalHeight,
    ]);
    expect(size).toEqual([640, 360]);

    const two = await decksHome(browser);
    const asked = two.page.waitForResponse((r) => r.url().includes(`/presentations/${deck.id}/thumbs/`));
    await two.page.reload();
    await expect(cover(two.page, deck.id)).toBeVisible();
    void asked.catch(() => undefined);
    expect(two.fonts).toEqual([]);

    // A changed slide has another name: it is drawn, and given once it is saved.
    await api.put(`presentations/${deck.id}`, { data: { ...body('Advent'), id: deck.id, rev: 1 } });
    await expect.poll(() => kept(hub, deck.id), { timeout: 20_000 }).toBe(2);
  } finally {
    hub.kill();
  }
});

test('Booth makes the thumbnails nobody has looked at, unless it is told not to', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_PRERENDER = 'on';
  await hub.start();
  try {
    const api = await hubApi(PORT);
    const ids: string[] = [];
    for (const title of ['Harvest', 'Advent'])
      ids.push(
        ((await (await api.post('presentations', { data: body(title) })).json()) as { id: string }).id,
      );
    const all = () => ids.reduce((n, id) => n + kept(hub, id), 0);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('ordo.op.thumbFill', 'off'));
    await page.goto(`${BOOTH}/?test=1&thumbFill=1#/settings/general`);
    await page.locator('input.pin').fill(PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const sw = page.getByLabel('Make thumbnails in the background');
    await expect(sw).not.toBeChecked();
    await page.waitForTimeout(3000);
    expect(all()).toBe(0);
    await sw.check();
    await expect.poll(all, { timeout: 60_000 }).toBe(ids.length * SLIDES);
  } finally {
    hub.kill();
  }
});
