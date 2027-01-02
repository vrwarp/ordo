import { type Browser, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * People, private decks and the booth computer (design/34), through both apps and the hub's two processes. Google is the
 * pretend one of the hub's tests: its page sends the browser straight back as whoever `google.person` is.
 */
const PORT = portOf('accounts', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const API = '/api/v1/';
const PIN = '246810';
const DRAFT = 'Love your enemies';

const RUTH = { sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' };
const MARIA = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };

type Item = { id: string; title: string };
type Library = { presentations: Item[]; seq: number };

/** A browser of its own: its cookies, its copy of the library. */
async function computer(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  return ctx.newPage();
}

/** A request of the page's own app, as its code sends one; made in the page, where `*.localhost` is this computer. */
async function answer(page: Page, method: string, path: string, data?: unknown) {
  const app = new URL(page.url()).hostname.startsWith('decks.') ? 'decks' : 'booth';
  return page.evaluate(
    async ({ url, method, data, app }) => {
      const r = await fetch(url, {
        method,
        headers: {
          'x-ordo': '1',
          'x-ordo-app': app,
          ...(data === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: r.status, text: await r.text() };
    },
    { url: API + path, method, data, app },
  );
}
async function ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await answer(page, method, path, data);
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return (r.text ? JSON.parse(r.text) : undefined) as T;
}

const home = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });

test('a private deck is in Booth only while its owner shares it, and a service goes on without it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    // The first admin signs in, and invites Maria with Decks only.
    google.person = RUTH;
    const ruth = await computer(browser);
    await ruth.goto(DECKS);
    await ruth.locator('[data-google]').click();
    await expect(home(ruth)).toBeVisible();
    await ruth.goto(`${DECKS}/#/people`);
    await ruth
      .getByRole('button', { name: /^Invite/ })
      .first()
      .click();
    // Choosing how to invite does not move the window.
    const frame = await ruth.getByRole('dialog').last().boundingBox();
    for (const how of ['QR code', 'Link', 'Address']) {
      await ruth.getByRole('radio', { name: how, exact: true }).click();
      expect(await ruth.getByRole('dialog').last().boundingBox()).toEqual(frame);
    }
    await ruth.getByLabel('Address of their Google account').fill(MARIA.email);
    await ruth
      .locator('[data-access-fields]')
      .getByLabel(/^Decks/)
      .check();
    await ruth.getByRole('button', { name: 'Invite', exact: true }).last().click();
    await expect(ruth.locator('[data-invited="address"]')).toBeVisible();

    // Someone nobody invited is refused, and reads which address they used.
    google.person = { sub: 'sub-stranger', email: 'stranger@example.org', name: 'Stranger' };
    const stranger = await computer(browser);
    await stranger.goto(DECKS);
    await stranger.locator('[data-google]').click();
    await expect(stranger.getByText('stranger@example.org')).toBeVisible();
    // The edit PIN, typed at once, lets them in from the same page, and nothing goes on about the address.
    await stranger.locator('[data-use-pin]').click();
    await expect(stranger.locator('input.pin')).toBeFocused();
    await stranger.keyboard.type(PIN);
    await stranger.keyboard.press('Enter');
    await expect(home(stranger)).toBeVisible();

    // Maria comes in, and makes a deck: hers, and nobody else's.
    google.person = MARIA;
    const maria = await computer(browser);
    await maria.goto(DECKS);
    await maria.locator('[data-google]').click();
    await expect(home(maria)).toBeVisible();
    await maria.getByRole('button', { name: /^Sermon/ }).click();
    await maria.getByRole('button', { name: 'Create deck' }).click();
    const title = maria.getByLabel('Deck title');
    await title.fill(DRAFT);
    const hers = async () =>
      (await ask<Library>(maria, 'GET', 'library/snapshot')).presentations.find((p) => p.title === DRAFT);
    await expect.poll(async () => (await hers())?.id).toBeTruthy();
    const deck = (await hers())!;

    // Booth opens with its PIN on another computer, and holds no trace of it.
    const booth = await computer(browser);
    await booth.goto(BOOTH);
    await booth.locator('[data-use-pin]').click();
    await booth.locator('input.pin').fill(PIN);
    await booth.getByRole('button', { name: 'OK' }).click();
    await expect(booth.locator('nav.nav')).toBeVisible();
    await booth.goto(`${BOOTH}/#/library`);
    const everything = async (page: Page) =>
      JSON.stringify([
        await ask(page, 'GET', 'library/snapshot'),
        await ask(page, 'GET', 'presentations'),
        await ask(page, 'GET', 'jobs'),
      ]);
    for (const page of [booth, ruth]) {
      const all = await everything(page);
      expect(all).not.toContain(DRAFT);
      expect(all).not.toContain(deck.id);
    }
    await expect(booth.getByText(DRAFT)).toHaveCount(0);

    // Shared with Booth in the Share window: there at once, with her name.
    await maria
      .getByRole('button', { name: /^Share/ })
      .first()
      .click();
    const share = maria.locator('[data-share]');
    const toBooth = share.getByRole('combobox', { name: 'Booth: what they can do' });
    await toBooth.selectOption('edit');
    await expect(booth.getByText(DRAFT).first()).toBeVisible();

    // It goes into Sunday's playlist beside a deck of the church, and she takes it back.
    const own = await ask<Item>(booth, 'POST', 'presentations', {
      title: 'Welcome',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
      arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
      archived: false,
    });
    const item = (id: string, presentationId: string) => ({ id, kind: 'presentation', presentationId });
    const sunday = await ask<{ id: string }>(booth, 'POST', 'playlists', {
      name: 'Sunday',
      items: [item('i1', own.id), item('i2', deck.id)],
    });
    await toBooth.selectOption('none');
    await maria.getByRole('button', { name: 'Remove from Booth' }).click();
    await expect.poll(() => everything(booth)).not.toContain(DRAFT);
    await expect(booth.getByText(DRAFT)).toHaveCount(0);

    // The service starts without it, and says so.
    await booth.goto(`${BOOTH}/#/playlists/${sunday.id}`);
    await expect(booth.getByText('Not shared with Booth: item 2')).toBeVisible();
    await booth.getByRole('button', { name: 'Go live', exact: true }).click();
    await booth
      .locator('.backdrop')
      .getByRole('button', { name: /^Go live/ })
      .click();
    await expect
      .poll(async () => (await ask<{ mode: string }>(booth, 'GET', 'health')).mode, { timeout: 60_000 })
      .toBe('live');
    await booth.goto(`${BOOTH}/#/live`);
    await expect(booth.locator('[data-degraded]')).toContainText('not shared with Booth');
    const live = JSON.stringify(await ask(booth, 'GET', 'live'));
    expect(live).toContain('Welcome');
    expect(live).not.toContain(DRAFT);
    expect(live).not.toContain(deck.id);
  } finally {
    hub.kill();
    await google.close();
  }
});

test('the booth computer locks, and its PIN opens it while the library is away and nowhere else', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    google.person = RUTH;
    const page = await computer(browser);
    await page.goto(BOOTH);
    await page.locator('[data-google]').click();
    await expect(page.locator('nav.nav')).toBeVisible();
    await page.goto(`${BOOTH}/#/settings/booths`);
    await page.getByRole('button', { name: 'This is the booth computer' }).click();
    await page.getByRole('button', { name: 'Set it up' }).click();
    await expect(page.locator('[data-this-booth]')).toContainText('Booth computer');
    // From now on the booth PIN counts only here.
    await ask(page, 'PUT', 'booth-pin', { anywhere: false, churchNetwork: false });

    await page.locator('[data-this-booth]').getByRole('button', { name: 'Lock now' }).click();
    const lock = page.locator('[data-locked]');
    await expect(lock).toBeVisible();
    await expect(page.locator('input.pin')).toBeVisible();
    const pid = hub.stopChild('library');
    expect(pid).toBeGreaterThan(0);
    await page.locator('input.pin').fill(PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(lock).toHaveCount(0);
    await expect(page.locator('nav.nav')).toBeVisible();

    // The same PIN on another computer is a wrong PIN.
    const other = await computer(browser);
    await other.goto(BOOTH);
    await expect(other.locator('[data-google]')).toBeVisible();
    const r = await answer(other, 'POST', 'auth/pin', { pin: PIN });
    expect(r.status).toBe(401);
    expect(JSON.parse(r.text).error.code).toBe('wrong_pin');
  } finally {
    hub.kill();
    await google.close();
  }
});

test('on a hub with only the bare domain, signing in with Google stays there, for both apps', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const BARE = `http://localhost:${PORT}`;
  const google = await startPretendGoogle(portOf('accounts', 1));
  google.returnAddresses = [`${BARE}/api/v1/auth/google/callback`];
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    google.person = RUTH;
    const ruth = await computer(browser);
    const hosts = new Set<string>();
    ruth.on('request', (r) => {
      if (/^http/.test(r.url())) hosts.add(new URL(r.url()).hostname);
    });
    await ruth.goto(`${BARE}/decks/`);
    await ruth.locator('[data-google]').click();
    await expect(home(ruth)).toBeVisible();
    expect(ruth.url()).toMatch(new RegExp(`^${BARE}/decks/`));
    // The same session opens Booth.
    await ruth.goto(BARE);
    await expect(ruth.locator('nav.nav')).toBeVisible();
    expect([...hosts].filter((h) => h.endsWith('.localhost'))).toEqual([]);
    // Booth's own button, in another browser.
    const other = await computer(browser);
    await other.goto(BARE);
    await other.locator('[data-google]').click();
    await expect(other.locator('nav.nav')).toBeVisible();
    expect(new URL(other.url()).origin + new URL(other.url()).pathname).toBe(`${BARE}/`);
  } finally {
    hub.kill();
    await google.close();
  }
});
