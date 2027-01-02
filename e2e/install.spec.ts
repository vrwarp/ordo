import { type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { OP, PIN, PORT } from './helpers.ts';
import { shot } from './bandweek.ts';

/** Booth, Decks and Band are installed each by itself, from a page of its own (docs/design/51). */
closeContextsAfterEach(test);
const DECKS = `http://decks.localhost:${PORT}`;
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

/** An iPad as Safari says it is: a Mac with a touch screen, and no install prompt. */
async function ipad(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1180, height: 820 },
    userAgent: SAFARI,
    hasTouch: true,
  });
  await ctx.addInitScript(() => {
    delete (window as { BeforeInstallPromptEvent?: unknown }).BeforeInstallPromptEvent;
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
  });
  return ctx.newPage();
}

async function login(page: Page, at: string): Promise<void> {
  await page.goto(`${at}/`);
  const pin = page.locator('input.pin');
  await pin.fill(PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(pin).toHaveCount(0);
}

/** The browser's offer, which headless Chromium never makes. */
const offer = (page: Page) =>
  page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(e, { prompt: async () => void ((window as { asked?: boolean }).asked = true) });
    dispatchEvent(e);
    return e.defaultPrevented;
  });
const asked = (page: Page) => page.evaluate(() => (window as { asked?: boolean }).asked === true);
/** The page or window the history is at. */
const layer = (page: Page) => page.evaluate(() => history.state?.__ordoLayer?.id as number | undefined);
const guide = (page: Page) => page.locator('dialog[data-install]');

test('each app has a manifest of its own, with pictures that are there', async ({ page }) => {
  const seen = new Set<string>();
  const pictures = new Map<string, string>();
  for (const [address, name] of [
    [`${OP}/`, 'Booth'],
    [`${DECKS}/`, 'Decks'],
    [`http://localhost:${PORT}/decks/`, 'Decks'],
    [`${OP}/band/`, 'Band'],
  ] as const) {
    await page.goto(address);
    // Read by the page: only a browser finds *.localhost everywhere.
    const app = await page.evaluate(async () => {
      const at = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;
      const type = async (url: string) => (await fetch(url)).headers.get('content-type');
      const m = await (await fetch(at)).json();
      const start = new URL(m.start_url, at).href;
      return {
        type: await type(at),
        name: m.short_name as string,
        // As a browser tells apps apart: an id is read against the host, and without one it is the start.
        id: m.id ? new URL(m.id, new URL(start).origin).href : start,
        inScope: start.startsWith(new URL(m.scope, at).href),
        samePage: (await (await fetch(start)).text()) === (await (await fetch(location.pathname)).text()),
        picture: await fetch(new URL(m.icons[0].src, at))
          .then((r) => r.arrayBuffer())
          .then((b) => new Uint8Array(b).join()),
        icons: await Promise.all(m.icons.map((i: { src: string }) => type(new URL(i.src, at).href))),
      };
    });
    expect(app.type).toContain('application/manifest+json');
    expect(app).toMatchObject({ name, inScope: true, samePage: true });
    expect(app.icons).toEqual(['image/png', 'image/png', 'image/png']);
    seen.add(app.id);
    pictures.set(name, app.picture);
  }
  // Booth and Band have one host name, and each is an app all the same.
  expect(seen.size).toBe(4);
  expect(new Set(pictures.values()).size).toBe(3);
});

test('a browser that installs by itself is asked at the click, and only when it offers', async ({ page }) => {
  await login(page, OP);
  await page.goto(`${OP}/#/settings/general`);
  const button = page.locator('[data-install-app]');
  await expect(page.getByLabel('Venue name')).toBeVisible();
  await expect(button).toHaveCount(0);
  expect(await offer(page)).toBe(true);
  await expect(button).toHaveText('Install Booth on this device');
  await button.click();
  await expect.poll(() => asked(page)).toBe(true);
  await expect(button).toHaveCount(0);
  await expect(guide(page)).toHaveCount(0);

  await login(page, DECKS);
  await offer(page);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByText('Install Decks on this device').click();
  await expect.poll(() => asked(page)).toBe(true);
});

test('an iPad is shown how, for the app it is in', async ({ browser }) => {
  const page = await ipad(browser);
  const wrong: string[] = [];
  page.on('console', (m) => /Content Security|Refused/.test(m.text()) && wrong.push(m.text()));
  let loaded = 0;
  page.on('request', (r) => /pwa-install/.test(r.url()) && loaded++);

  await login(page, OP);
  await page.goto(`${OP}/#/settings/general`);
  const button = page.locator('[data-install-app]');
  await expect(button).toBeVisible();
  expect(loaded).toBe(0);
  await button.click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page).locator('.install-dialog')).toContainText('Booth');
  await expect(guide(page)).toContainText('Add to Home Screen');
  await shot(page, 'install-booth');
  await page.keyboard.press('Escape');
  await expect(guide(page)).toHaveCount(0);
  // Its entry in the history has gone too.
  await expect.poll(() => layer(page)).toBe(undefined);
  await expect(page).toHaveURL(/#\/settings\/general$/);

  await page.goto(`${OP}/band/`);
  await page.getByRole('button', { name: 'Keys', exact: true }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const band = page.locator('[data-install-app]');
  await expect(band).toBeVisible();
  const more = await layer(page);
  await band.click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page).locator('.install-dialog')).toContainText('Band');
  await expect(guide(page)).toContainText('Only from the Home Screen');
  await shot(page, 'install-band');
  await guide(page).getByTitle('close').click();
  await expect(guide(page)).toHaveCount(0);
  // More is still open below it.
  await expect.poll(() => layer(page)).toBe(more);

  await login(page, DECKS);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByText('Install Decks on this device').click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page).locator('.install-dialog')).toContainText('Decks');
  await shot(page, 'install-decks');
  await page.goBack();
  await expect(guide(page)).toHaveCount(0);
  expect(wrong).toEqual([]);
});

test('a link to one deck is not Decks as an app', async ({ browser }) => {
  const page = await ipad(browser);
  await page.goto(`${DECKS}/#/pair`);
  await expect(page.locator('#root > *').first()).toBeVisible();
  await expect(page.locator('link[rel=manifest]')).toHaveCount(0);
});
