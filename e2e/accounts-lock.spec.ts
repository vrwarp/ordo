import { type Browser, expect, type Page, test } from '@playwright/test';
import { type PretendGoogle, startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * The lock of the booth computer and the ways in, by what they say and where they lead (design/34 §3 and §5): each is
 * read by a volunteer on a Sunday morning, so none may name the wrong reason or end somewhere without a way on.
 */
const PORT = portOf('accounts-lock', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const PIN = '246810';
const EDIT_PIN = '018642';
const NEW_PIN = '135791';
const RUTH = { sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' };
const BEN = { sub: 'sub-ben', email: 'ben@example.org', name: 'Ben' };

async function computer(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  return ctx.newPage();
}

async function ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const app = new URL(page.url()).hostname.startsWith('decks.') ? 'decks' : 'booth';
  const r = await page.evaluate(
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
    { url: `/api/v1/${path}`, method, data, app },
  );
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return (r.text ? JSON.parse(r.text) : undefined) as T;
}

async function withAccounts(run: (hub: HubProcess, google: PretendGoogle) => Promise<void>): Promise<void> {
  const google = await startPretendGoogle(portOf('accounts-lock', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    await run(hub, google);
  } finally {
    hub.kill();
    await google.close();
  }
}

async function signIn(page: Page, google: PretendGoogle, who: typeof RUTH, at: string): Promise<void> {
  google.person = who;
  await page.goto(at);
  await page.locator('[data-google]').click();
}

/** A WAV file of so many bytes: large enough to go in parts, and one that the hub takes. */
function silence(bytes: number): Buffer {
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0);
  b.writeUInt32LE(bytes - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(48_000, 24);
  b.writeUInt32LE(192_000, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(bytes - 44, 40);
  return b;
}

const cover = (page: Page) => page.locator('[data-locked]');
async function type(page: Page, pin: string): Promise<void> {
  await page.locator('input.pin').fill(pin);
  await page.getByRole('button', { name: 'OK', exact: true }).click();
}
/** The booth computer, open with its PIN. */
async function booth(browser: Browser, google: PretendGoogle): Promise<Page> {
  const page = await computer(browser);
  await signIn(page, google, RUTH, BOOTH);
  await expect(page.locator('nav.nav')).toBeVisible();
  await ask(page, 'POST', 'booth-computers', { name: 'Front desk' });
  await page.reload();
  await page.locator('[data-lock]').click();
  await type(page, PIN);
  await expect(cover(page)).toHaveCount(0);
  return page;
}

test('during a service the cover says what ended the sign-in, and every way in leads where it says', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  await withAccounts(async (hub, google) => {
    const page = await booth(browser, google);
    const deck = await ask<{ id: string }>(page, 'POST', 'presentations', {
      title: 'Welcome',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
      arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
      archived: false,
    });
    const sunday = await ask<{ id: string }>(page, 'POST', 'playlists', {
      name: 'Sunday',
      items: [{ id: 'i1', kind: 'presentation', presentationId: deck.id }],
    });
    await expect
      .poll(
        async () => {
          await ask(page, 'POST', 'live/events', {
            id: 'golive-1',
            event: { k: 'goLive', playlistId: sunday.id },
          });
          return (await ask<{ mode: string }>(page, 'GET', 'health')).mode;
        },
        { timeout: 60_000 },
      )
      .toBe('live');
    await page.goto(`${BOOTH}/#/live`);

    // Locked: the account's button leads to the account, with the keys as with the mouse.
    await page.locator('[data-lock]').click();
    await expect(cover(page)).toContainText('Booth is locked on this computer.');
    await page.locator('[data-use-account]').click();
    await expect(cover(page).locator('[data-second-window]')).toBeVisible();
    await expect(page.locator('input.pin')).toHaveCount(0);
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-auth="signin"]'))).toBe(true);
    await cover(page).getByRole('button', { name: 'Back', exact: true }).click();

    // The edit PIN opens it without Live, and says so.
    await type(page, EDIT_PIN);
    await expect(cover(page)).toHaveCount(0);
    await expect(page.locator('.toast')).toContainText('This is the edit PIN');
    await page.locator('[data-lock]').click();
    await type(page, PIN);
    await expect(cover(page)).toHaveCount(0);

    // An admin changes the PIN: asked first, and the booth does not call it a lock.
    const ruth = await computer(browser);
    await signIn(ruth, google, RUTH, BOOTH);
    await expect(ruth.locator('nav.nav')).toBeVisible();
    await ruth.goto(`${BOOTH}/#/settings/pins`);
    await ruth.getByPlaceholder('New PIN', { exact: true }).fill(NEW_PIN);
    await ruth.getByPlaceholder('Repeat new PIN').fill(NEW_PIN);
    await ruth.getByRole('button', { name: 'Change booth PIN' }).click();
    const sure = ruth.locator('.backdrop');
    await expect(sure).toContainText('A service is running');
    await expect(cover(page)).toHaveCount(0);
    await sure.getByRole('button', { name: 'Change PIN' }).click();
    await expect(cover(page)).toContainText('The booth PIN may have been changed', { timeout: 90_000 });
    await expect(cover(page)).not.toContainText('is locked');
    await type(page, NEW_PIN);
    await expect(cover(page)).toHaveCount(0);

    // The hub goes away and the page is loaded again: this computer runs the service, and stays the booth computer.
    await page.goto(`${BOOTH}/#/live`);
    await expect(page.locator('nav.nav')).toBeVisible();
    await page.waitForTimeout(2000);
    hub.kill();
    await page.reload();
    await expect(page.getByText('Hub not reachable').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-lock]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(page.getByText('running from this computer').first()).toBeVisible({ timeout: 30_000 });
    await page.locator('[data-lock]').click();
    await expect(page.locator('.toast', { hasText: 'it can’t be locked' })).toBeVisible();
    await expect(cover(page)).toHaveCount(0);
  });
});

test('"Lock now" asks before it stops an upload', async ({ browser }) => {
  test.setTimeout(180_000);
  await withAccounts(async (_hub, google) => {
    const page = await booth(browser, google);
    await page.goto(`${BOOTH}/#/library/media`);
    // Its second part waits until the test lets it go.
    let go!: () => void;
    const wait = new Promise<void>((r) => (go = r));
    let parts = 0;
    await page.route('**/media/uploads/*', async (route) => {
      if (route.request().method() === 'PATCH' && ++parts > 1) await wait;
      await route.continue();
    });
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'sermon.wav',
        mimeType: 'audio/wav',
        buffer: silence(26 * 1024 * 1024),
      });
    await expect.poll(() => parts).toBeGreaterThan(1);
    await page.locator('[data-lock]').click();
    const asks = page.locator('.backdrop');
    await expect(asks).toContainText('Locking stops the upload.');
    await asks.getByRole('button', { name: 'Cancel' }).click();
    await expect(cover(page)).toHaveCount(0);
    go();
    await expect(page.getByText('Uploaded', { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.locator('[data-lock]').click();
    await expect(cover(page)).toBeVisible();
  });
});

test('who was invited, or given access, gets in without going back to the admin', async ({ browser }) => {
  test.setTimeout(180_000);
  await withAccounts(async (hub, google) => {
    const ruth = await computer(browser);
    await signIn(ruth, google, RUTH, DECKS);
    await expect(ruth.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    // Refused, then invited: the same account again, also after a reload.
    const ben = await computer(browser);
    await signIn(ben, google, BEN, DECKS);
    await expect(ben.getByText('ben@example.org')).toBeVisible();
    await ben.reload();
    const link = await ask<{ person?: string; url?: string; secret?: string }>(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: BEN.email,
      decks: true,
      booth: 'none',
      admin: false,
    });
    expect(link).toBeTruthy();
    await ben.locator('[data-google-again]').click();
    await expect(ben.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    // An invitation that is over, opened by somebody who is in: on to the app, without a red word.
    await ben.goto('about:blank');
    await ben.goto(`${DECKS}/#/join/${'x'.repeat(43)}`);
    await expect(ben.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await expect(ben.locator('[data-signin-error]')).toHaveCount(0);

    // Nothing is open to him for a while: the page goes on by itself when it is again.
    const people = await ask<{ id: string; name: string }[]>(ruth, 'GET', 'people');
    const him = `people/${people.find((p) => p.name === 'Ben')!.id}`;
    await ask(ruth, 'PUT', him, { decks: false });
    await ben.reload();
    await expect(ben.locator('[data-auth="no-access"]')).toBeVisible();
    await ben.locator('[data-ask-access]').click();
    await expect(ben.getByText('Not yet.')).toBeVisible();
    await ask(ruth, 'PUT', him, { decks: true });
    await expect(ben.getByRole('searchbox', { name: 'Search decks' })).toBeVisible({ timeout: 20_000 });

    // The hub away: a sentence, not the browser's own words.
    hub.kill();
    await ruth.getByRole('button', { name: /^Your account/ }).click();
    await expect(ruth.locator('[data-account-window]')).toContainText('The hub does not answer.');
    await expect(ruth.locator('[data-account-window]')).not.toContainText('Failed to fetch');
  });
});
