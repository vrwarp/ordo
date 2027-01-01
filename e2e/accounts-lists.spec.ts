import { type Browser, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** What the lists and the Share window show on a hub with accounts (design/34 §4), where only a browser can tell. */
const PORT = portOf('accounts-lists', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';
const LONG = `Announcements by Maria with a rather long name ${'and more of it '.repeat(7)}`.trim();

const RUTH = { sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' };
const MARIA = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };

async function computer(browser: Browser, width = 1280, height = 800): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  return ctx.newPage();
}

/** A request of the page's own app, made in the page. */
async function ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.evaluate(
    async ({ method, path, data, app }) => {
      const r = await fetch(`/api/v1/${path}`, {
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
    { method, path, data, app: page.url().startsWith(DECKS) ? 'decks' : 'booth' },
  );
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return (r.text ? JSON.parse(r.text) : undefined) as T;
}

const slides = (title: string) => ({
  title,
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
  arrangements: [],
  archived: false,
});

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });

test('a new link is in sight and ready to copy, a name is not cut beside a long title, a PIN is told whose its decks are', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts-lists', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    google.person = RUTH;
    const ruth = await computer(browser);
    await ruth.goto(BOOTH);
    await ruth.locator('[data-google]').click();
    await expect(ruth.locator('nav.nav')).toBeVisible();
    await ask(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: MARIA.email,
      decks: true,
      booth: 'none',
      admin: false,
    });

    // A laptop's window: about 650 px of page.
    google.person = MARIA;
    const maria = await computer(browser, 1366, 650);
    await maria.goto(DECKS);
    await maria.locator('[data-google]').click();
    await expect(search(maria)).toBeVisible();
    const deck = await ask<{ id: string }>(maria, 'POST', 'presentations', slides(LONG));
    await maria.locator(`[data-deck="${deck.id}"]`).getByRole('button', { name: 'More' }).click();
    await maria.getByRole('menuitem', { name: 'Share…' }).click();
    const share = maria.locator('[data-share]');
    await share.getByText('Links for people without an account').click();
    const make = share.getByRole('button', { name: 'Make a link' });
    await make.scrollIntoViewIfNeeded();
    // Pressed twice before the hub has answered: one link.
    await make.evaluate((b: HTMLElement) => {
      b.click();
      b.click();
    });
    const copy = share.locator('[data-new-link]').getByRole('button', { name: 'Copy' });
    await expect(copy).toBeFocused();
    await expect(copy).toBeInViewport({ ratio: 1 });
    // The whole card: what the window says above it has grown by then.
    await expect(share.locator('[data-new-link]')).toBeInViewport({ ratio: 0.99 });
    await expect(copy).toHaveAccessibleDescription(/not shown again/);
    await expect(share.getByText('Links for people without an account (1)')).toBeVisible();
    // A deck that a link opens is not called private: not here, and not on Home.
    await expect(share).toContainText('You can open this deck, and so can anyone with its link.');
    await expect(share).not.toContainText('Only you');
    await expect(maria.locator(`[data-deck="${deck.id}"] [data-mark]`)).toHaveAttribute('data-mark', 'link');
    expect(await ask<unknown[]>(maria, 'GET', `presentations/${deck.id}/links`)).toHaveLength(1);

    // In Booth's list the title gets shorter, and the name of its owner stays whole.
    await ask(maria, 'PUT', `presentations/${deck.id}/shares`, { with: { kind: 'booth' }, can: 'edit' });
    await ruth.goto(`${BOOTH}/#/library`);
    const tag = ruth.locator('.owner-tag').first();
    await expect(tag).toHaveText('Maria');
    for (const [width, height] of [
      [1280, 800],
      [1024, 768],
    ] as const) {
      await ruth.setViewportSize({ width, height });
      const cut = await tag.locator('span').evaluate((e) => e.scrollWidth - e.clientWidth);
      expect(cut, `the name at ${width} px`).toBeLessThanOrEqual(0);
    }

    const pin = await computer(browser);
    await pin.goto(DECKS);
    await pin.locator('[data-use-pin]').click();
    await pin.locator('input.pin').fill(EDIT_PIN);
    await pin.getByRole('button', { name: 'OK' }).click();
    await expect(pin.locator('[data-pin-line]')).toContainText(
      'Decks you make here belong to Booth: everyone can open and change them.',
    );
  } finally {
    hub.kill();
    await google.close();
  }
});

test('a playlist asks again why a deck is missing, and “Your decks” follows a deck that leaves Booth', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts-lists', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    google.person = RUTH;
    const decks = await computer(browser);
    await decks.goto(DECKS);
    await decks.locator('[data-google]').click();
    await expect(search(decks)).toBeVisible();
    const mine: string[] = [];
    for (const title of ['Prayer points', 'Notes for youth'])
      mine.push((await ask<{ id: string }>(decks, 'POST', 'presentations', slides(title))).id);
    const share = (can: 'edit' | null) =>
      ask(decks, 'PUT', `presentations/${mine[0]}/shares`, { with: { kind: 'booth' }, can });
    await share('edit');

    const booth = await computer(browser);
    await booth.goto(BOOTH);
    await booth.locator('[data-google]').click();
    await expect(booth.locator('nav.nav')).toBeVisible();
    const plan = await ask<{ id: string }>(booth, 'POST', 'playlists', {
      name: 'Sunday',
      items: [{ id: 'i1', kind: 'presentation', presentationId: mine[0] }],
    });
    // The library process is away for the first question.
    let refused = 0;
    await booth.route('**/playlists/*/check', (route) => {
      if (refused++) return route.continue();
      return route.fulfill({
        status: 503,
        json: { error: { code: 'library_unavailable', message: 'The library is starting.' } },
      });
    });
    await booth.goto(`${BOOTH}/#/playlists/${plan.id}`);
    // “Your decks” is in what “Add to playlist” opens.
    await booth.locator('[data-add-to-playlist]').click();
    const yours = booth.locator('[data-your-decks]');
    await expect(yours).toContainText('not in Booth yet · 1');
    await share(null);
    await expect(yours).toContainText('not in Booth yet · 2');
    await expect(yours).toContainText('Prayer points');
    await expect(booth.getByText('Not shared with Booth: item 1')).toBeVisible();
    expect(refused).toBeGreaterThan(1);
    await booth.keyboard.press('Escape');
    await booth.locator('[data-item-missing]').first().click();
    await expect(booth.locator('[data-missing-deck]')).toContainText('This deck is yours: “Prayer points”.');
  } finally {
    hub.kill();
    await google.close();
  }
});
