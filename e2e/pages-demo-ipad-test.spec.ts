import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { portOf } from './ports.ts';
import { looksAt, PEER_ARGS, withCamera } from './venue.ts';

/**
 * The page that tries the band's own iPads (tools/ipad-test), as the demo site publishes it. This says that the page
 * measures what it claims to, in Chromium. What an iPad does is what the page is there to find out.
 */
const DIST = [resolve('site/ipad-test'), resolve('tools/ipad-test/dist')].find((d) =>
  existsSync(join(d, 'sw.js')),
);
const PORT = portOf('pages-demo-ipad-test');
const URL_ = `http://localhost:${PORT}/ordo/ipad-test/`;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

test.skip(!DIST, 'the page is not built (pnpm --filter @ordo/ipad-test build)');

let server: Server;
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url ?? '/', URL_).pathname).replace('/ordo/ipad-test/', '');
    const path = join(DIST!, rel || 'index.html');
    if (!path.startsWith(DIST!) || !existsSync(path) || !statSync(path).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** The browser as if the page had been opened from the Home Screen. */
const fromHomeScreen = (c: BrowserContext) =>
  c.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
const verdict = (p: Page, v: string) => p.locator(`.found [data-verdict="${v}"]`).first();
const fails = (p: Page) => {
  const all: string[] = [];
  p.on('pageerror', (e) => all.push(String(e)));
  return all;
};

test('the sign-in made in the browser is seen by the app, and a missing one is asked about', async ({
  context,
  page,
}) => {
  await page.goto(`${URL_}#home`);
  await page.getByRole('button', { name: 'Pretend to sign in' }).click();
  await expect(page.getByText('Done.')).toBeVisible();
  await fromHomeScreen(context);
  const app = await context.newPage();
  await app.goto(`${URL_}#home`);
  await expect(app.getByText('You are signed in here already.')).toBeVisible();
  await context.clearCookies();
  await app.reload();
  await app.getByRole('button', { name: 'Yes, I did' }).click();
  await app.goto(`${URL_}#results`);
  await expect(app.locator('[data-results]')).toContainText('Sign-in copied to the Home Screen app: NO');
});

test('a pedal is counted by its keys, also while the name of it is being typed', async ({ page }) => {
  const errors = fails(page);
  await page.goto(`${URL_}#pedal`);
  await page.getByPlaceholder('AirTurn').fill('AirTurn');
  await expect(page.locator('.lamp')).toHaveAttribute('data-presses', '0');
  for (const k of ['PageDown', 'PageDown', 'PageUp']) await page.keyboard.press(k, { delay: 120 });
  await expect(page.locator('.lamp')).toHaveAttribute('data-presses', '3');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Save this pedal' }).click();
  await expect(verdict(page, 'yes')).toContainText('AirTurn: 3 presses, PageDown, PageUp, also after sleep');
  expect(errors).toEqual([]);
});

test('without a network it opens with the set, and says so; a set that is gone is said too', async ({
  context,
  page,
}) => {
  await fromHomeScreen(context);
  await page.goto(`${URL_}#offline`);
  await page.getByRole('button', { name: 'Keep the set on this iPad' }).click();
  await expect(page.getByText(/Kept: [\d.]+ MB/)).toBeVisible({ timeout: 60_000 });
  await page.close();
  await context.setOffline(true);
  const cold = await context.newPage();
  // As from the Home Screen: the first page, and it goes to where the iPad was.
  await cold.goto(URL_);
  await expect(cold.getByRole('heading', { name: 'Opens without a network' })).toBeVisible();
  await expect(verdict(cold, 'yes')).toContainText('Opened without a network', { timeout: 15_000 });
  // The PDF reader is stored as well.
  await cold.evaluate(() => {
    location.hash = '#pdf';
  });
  await cold.getByRole('button', { name: 'Ten scanned pages' }).click();
  await expect(cold.locator('.pdf[data-page="1"] canvas')).toBeVisible({ timeout: 30_000 });
  await cold.evaluate(() => caches.delete('ipad-test-set'));
  await cold.goto(`${URL_}?again#offline`);
  await expect(verdict(cold, 'no')).toContainText('no longer has the set', { timeout: 15_000 });
});

test('a PDF turns by touch and pedal, holds one page, and an app that was ended is asked about', async ({
  page,
}) => {
  const errors = fails(page);
  await page.goto(`${URL_}#pdf`);
  await page.getByRole('button', { name: 'Ten scanned pages' }).click();
  const box = page.locator('.pdf');
  await expect(box).toHaveAttribute('data-page', '1', { timeout: 60_000 });
  // something of the page was drawn, and not a white sheet
  expect(
    await box.locator('canvas').evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) dark++;
      return dark / (d.length / 4);
    }),
  ).toBeGreaterThan(0.01);
  await page.keyboard.press('PageDown');
  await expect(box).toHaveAttribute('data-page', '2');
  await box.locator('canvas').click();
  await expect(box).toHaveAttribute('data-page', '3');
  await expect(box.locator('canvas')).toHaveCount(1);
  await page.reload();
  await page.getByRole('button', { name: 'No, it went by itself' }).click();
  await expect(verdict(page, 'no')).toContainText('The iPad ended the app after');
  expect(errors).toEqual([]);
});

test('the screen test runs for 90 minutes, and says when the iPad slept', async ({ page }) => {
  await page.clock.install();
  await page.goto(`${URL_}#awake`);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(91 * 60_000);
  await expect(verdict(page, 'yes')).toContainText('On for 90 min');
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(60_000);
  await page.clock.fastForward(10 * 60_000);
  await expect(verdict(page, 'no')).toContainText('then the iPad slept');
});

test('an iPad whose page was closed in its sleep comes back to its place, and the time counts', async ({
  page,
}) => {
  await page.goto(`${URL_}#sleep`);
  await page.getByRole('combobox').selectOption({ label: 'Verse 3' });
  await page.evaluate(() =>
    localStorage.setItem('ipad-test-sleep', JSON.stringify({ from: Date.now() - 30 * 60_000, section: 4 })),
  );
  await page.goto(`${URL_}?again`);
  await expect(page.locator('.chart h3')).toHaveText('Verse 3');
  await expect(verdict(page, 'yes')).toContainText('Slept 30 min. The page had been closed');
});

test('two iPads follow one that leads, by a code each way; one that is lost says so', async ({
  playwright,
}) => {
  const browser = await playwright.chromium.launch({ args: [...CHROMIUM_ARGS, ...PEER_ARGS] });
  try {
    const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext()));
    for (const c of contexts) await withCamera(c);
    const [lead, a, b] = (await Promise.all(contexts.map((c) => c.newPage()))) as [Page, Page, Page];
    for (const [p, name] of [
      [lead, 'Booth'],
      [a, 'Keys'],
      [b, 'Bass'],
    ] as const) {
      await p.goto(URL_);
      await p.getByPlaceholder('Keys, church').fill(name);
      await p.evaluate(() => {
        location.hash = '#follow';
      });
    }
    await lead.getByRole('button', { name: 'This one leads' }).click();
    for (const p of [a, b]) {
      await p.getByRole('button', { name: 'This one follows' }).click();
      await looksAt(p, lead);
      await looksAt(lead, p);
      await expect(p.locator('[data-follows="true"]')).toBeVisible({ timeout: 20_000 });
    }
    await expect(lead.locator('[data-follower="on"]')).toHaveCount(2);
    await expect(lead.locator('tbody')).toContainText('Keys');
    await lead.getByRole('button', { name: 'Verse 2' }).click();
    for (const p of [a, b]) await expect(p.locator('.chart h3')).toHaveText('Verse 2');
    await expect(lead.locator('tbody tr').first()).toContainText('ms');
    await lead.getByRole('button', { name: 'Save this result' }).click();
    await expect(verdict(lead, 'yes')).toContainText('This one led 2: 2 still follow, 0 changes missed');
    await b.close();
    await expect(lead.locator('[data-follower="off"]')).toHaveCount(1, { timeout: 40_000 });
    await lead.close();
    await expect(a.locator('[data-follows="false"]')).toHaveText('Not following', { timeout: 15_000 });
    await expect(a.locator('.chart h3')).toHaveText('Verse 2');
  } finally {
    await browser.close();
  }
});
