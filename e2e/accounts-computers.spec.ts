import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { type PretendGoogle, startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * A computer that several people use (design/34 §3.3, §5): what one of them had open in Decks is not there for the next,
 * however their sign-in ended, and nobody reaches what is behind a lock. Google is the pretend one of the hub's tests.
 */
const PIN = '246810';
const RUTH = { sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' };
const MARIA = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
const BEN = { sub: 'sub-ben', email: 'ben@example.org', name: 'Ben' };
/** Maria's, in the title and the notes of a deck nobody else may see. */
const TITLE = 'Hospital visits';
const NOTE = 'Peter wants nobody to know';

type Place = { hub: HubProcess; google: PretendGoogle; decks: string; booth: string };
async function withAccounts(port: number, run: (p: Place) => Promise<void>): Promise<void> {
  const google = await startPretendGoogle(portOf('accounts-computers', 1));
  const hub = HubProcess.fresh(port);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    await run({
      hub,
      google,
      decks: `http://decks.localhost:${port}`,
      booth: `http://op.localhost:${port}`,
    });
  } finally {
    hub.kill();
    await google.close();
  }
}

async function computer(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  return ctx;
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

const home = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });
const signInPage = (page: Page) => page.locator('[data-auth="signin"]');
const cover = (page: Page) => page.locator('[data-locked]');
async function signIn(page: Page, { google, decks }: Place, who: typeof RUTH, keep = false): Promise<void> {
  google.person = who;
  if (!page.url().startsWith(decks)) await page.goto(decks);
  if (keep) await page.getByLabel(/^Keep me signed in/).check();
  await page.locator('[data-google]').click();
  await expect(home(page)).toBeVisible();
}
/** Ruth, on a computer of her own, with Maria and Ben invited. */
async function admin(browser: Browser, p: Place): Promise<Page> {
  const ruth = await (await computer(browser)).newPage();
  await signIn(ruth, p, RUTH);
  for (const who of [MARIA, BEN])
    await ask(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: who.email,
      decks: true,
      booth: 'none',
      admin: false,
    });
  return ruth;
}
async function suspend(ruth: Page, name: string): Promise<void> {
  const people = await ask<{ id: string; name: string }[]>(ruth, 'GET', 'people');
  const id = people.find((x) => x.name === name)!.id;
  await ask(ruth, 'PUT', `people/${id}`, { state: 'suspended' });
}
async function makeDeck(page: Page, title = TITLE): Promise<string> {
  const slide = (id: string, notes: string) => ({ id, objects: [], notes });
  const d = await ask<{ id: string }>(page, 'POST', 'presentations', {
    title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides: [slide('one', NOTE), slide('two', '')] }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  await expect(page.getByText(title).first()).toBeVisible();
  return d.id;
}

async function presentIt(page: Page): Promise<Page> {
  await page.getByRole('button', { name: 'Where to present' }).click();
  const opened = page.waitForEvent('popup');
  await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
  const audience = await opened;
  await expect(page.locator('.presenter')).toBeVisible();
  return audience;
}

/** Everything a page of this app can find on this computer, as text. */
function stored(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const out: unknown[] = [Object.entries(localStorage), Object.entries(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = indexedDB.open(name!);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      for (const s of db.objectStoreNames) {
        const rows = await new Promise<unknown[]>((ok, no) => {
          const st = db.transaction(s).objectStore(s);
          const keys = st.getAllKeys();
          const all = st.getAll();
          all.onsuccess = () => ok(keys.result.map((k, i) => [k, all.result[i]]));
          all.onerror = () => no(all.error);
        });
        out.push([name, rows]);
      }
      db.close();
    }
    for (const name of await caches.keys())
      if (!name.startsWith('ordo-shell-'))
        out.push([name, (await (await caches.open(name)).keys()).map((r) => r.url)]);
    return JSON.stringify(out);
  });
}
/** What the page has in it, seen or not. */
const words = (page: Page) => page.evaluate(() => document.body.textContent ?? '');

test('signing out in one tab takes the other tabs along, and the next person finds nothing', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  await withAccounts(portOf('accounts-computers', 0), async (p) => {
    const ruth = await admin(browser, p);
    const office = await computer(browser);
    const list = await office.newPage();
    await signIn(list, p, MARIA, true);
    const id = await makeDeck(list);
    const editor = await office.newPage();
    await editor.goto(`${p.decks}/#/edit/${id}`);
    await expect(editor.getByLabel('Presentation title')).toHaveValue(TITLE);
    await expect.poll(() => stored(editor)).toContain(NOTE);

    await list.locator('[data-account]').first().click();
    await list.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(signInPage(list)).toBeVisible();
    await expect(signInPage(editor)).toBeVisible({ timeout: 4000 });
    for (const page of [list, editor]) {
      await expect.poll(() => words(page)).not.toContain(TITLE);
      await expect.poll(() => stored(page)).not.toContain(TITLE);
      expect(await stored(page)).not.toContain(NOTE);
      // The tick is the next person's own.
      await expect(page.getByLabel(/^Keep me signed in/)).not.toBeChecked();
    }

    // The next person: both tabs are his, and hold what is his.
    await signIn(list, p, BEN);
    await expect(home(editor)).toBeVisible();
    await makeDeck(list, 'Youth evening');
    await expect(editor.getByText('Youth evening').first()).toBeVisible();
    for (const page of [list, editor]) expect(await words(page)).not.toContain(TITLE);
    expect(await stored(list)).not.toContain('Maria');

    // A page of his does not become somebody else's: his sign-in is replaced behind its back, as by another tab that
    // was asleep. It leaves at once, and nothing of hers is written under his name.
    const his = (await ask<{ person: { id: string } }>(list, 'GET', 'auth/me')).person.id;
    p.google.person = MARIA;
    await list.evaluate(() => void (location.href = '/api/v1/auth/google/start?app=decks'));
    await expect(home(list)).toBeVisible();
    await expect(editor.getByText(TITLE).first()).toBeVisible();
    await expect(editor.getByText('Youth evening')).toHaveCount(0);
    const all = await stored(editor);
    expect(all).not.toContain('Youth evening');
    expect(all).not.toContain(`ordo-drafts:${his}`);
    await ruth.context().close();
  });
});

test('a page whose sign-in was ended is covered, and gives nothing away; a show goes on until it ends', async ({
  browser,
}, info) => {
  test.setTimeout(240_000);
  await withAccounts(portOf('accounts-computers', 0), async (p) => {
    const ruth = await admin(browser, p);
    const office = await computer(browser);
    const page = await office.newPage();
    await signIn(page, p, MARIA, true);
    const id = await makeDeck(page);
    await page.goto(`${p.decks}/#/edit/${id}`);
    const title = page.getByLabel('Presentation title');
    await expect(title).toHaveValue(TITLE);

    const audience = await presentIt(page);

    await suspend(ruth, 'Maria');
    const ended = page.locator('[data-session-expired]');
    await expect(ended).toBeVisible({ timeout: 45_000 });
    await expect(cover(page)).toHaveCount(0);
    await expect(ended).toContainText('Your show goes on until you end it.');
    expect(audience.isClosed()).toBe(false);
    await page.getByRole('button', { name: 'End show' }).click();

    // The show is over: now everything is behind the sign-in.
    await expect(cover(page)).toBeVisible();
    await expect.poll(() => audience.isClosed()).toBe(true);
    await expect(ended).not.toContainText('show');
    await page.screenshot({ path: info.outputPath('covered.png') });
    for (const [x, y] of [
      [200, 120],
      [640, 60],
      [1200, 700],
    ])
      expect(
        await page.evaluate(
          ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('[data-locked]'),
          [x, y],
        ),
      ).toBe(true);
    // Nothing behind takes the focus or a key.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-locked]'))).toBe(true);
    const print = await page.context().newCDPSession(page);
    await print.send('Emulation.setEmulatedMedia', { media: 'print' });
    expect(await page.locator('.app > .page').isVisible()).toBe(false);
    await print.send('Emulation.setEmulatedMedia', { media: '' });
    await expect.poll(() => stored(page)).not.toContain(NOTE);

    // Loaded again and without the hub, nothing of hers opens.
    await page.reload();
    await expect(signInPage(page)).toBeVisible();
    await expect(page.getByLabel(/^Keep me signed in/)).not.toBeChecked();
    p.hub.kill();
    await page.reload();
    await expect(page.getByText(/hub is unreachable/)).toBeVisible();
    expect(await words(page)).not.toContain(TITLE);
  });
});

test('signing out while presenting closes the window of the show', async ({ browser }) => {
  test.setTimeout(240_000);
  await withAccounts(portOf('accounts-computers', 0), async (p) => {
    await admin(browser, p);
    const page = await (await computer(browser)).newPage();
    await signIn(page, p, MARIA);
    const id = await makeDeck(page);
    await page.goto(`${p.decks}/#/edit/${id}`);
    const audience = await presentIt(page);
    await expect.poll(() => stored(page)).toContain(NOTE);
    await page.goto(`${p.decks}/#/`);
    await page.locator('[data-account]').first().click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const sure = page.getByRole('dialog', { name: 'Sign out' });
    await expect(sure).toContainText('Signing out ends your show.');
    await sure.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(signInPage(page)).toBeVisible();
    await expect.poll(() => audience.isClosed()).toBe(true);
    await expect.poll(() => stored(page)).not.toContain(NOTE);
    const files = await page.evaluate(async () => {
      const names: string[] = [];
      const root = (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> };
      for await (const n of root.keys()) names.push(n);
      return [...names, ...(await caches.keys()).filter((n) => n === 'ordo-files')];
    });
    expect(files).toEqual([]);
  });
});

test('no key and no menu reaches what is behind the lock of the booth computer', async ({ browser }) => {
  test.setTimeout(240_000);
  await withAccounts(portOf('accounts-computers', 0), async (p) => {
    const office = await computer(browser);
    const page = await office.newPage();
    p.google.person = RUTH;
    await page.goto(p.booth);
    await page.locator('[data-google]').click();
    await expect(page.locator('nav.nav')).toBeVisible();
    await ask(page, 'POST', 'booth-computers', { name: 'Front desk' });
    const deck = await ask<{ id: string }>(page, 'POST', 'presentations', {
      title: 'Welcome',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
      arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
      archived: false,
    });
    await page.goto(`${p.booth}/#/edit/${deck.id}`);
    await page.reload();
    const title = page.getByLabel('Presentation title');
    await title.fill('Church lunch at 12');
    await title.press('Enter');
    const undo = page.getByRole('button', { name: /^Undo/ }).first();
    await expect(undo).toBeEnabled();

    // A right-click menu is open when the computer locks from another tab.
    const other = await office.newPage();
    await other.goto(`${p.booth}/#/live`);
    await expect(other.locator('[data-lock]')).toBeVisible();
    await page.bringToFront();
    await page.locator('.ed-slide-thumb, [data-slide-id]').first().click({ button: 'right' });
    await expect(page.locator('.ctx-menu')).toBeVisible();
    await other.evaluate(() => document.querySelector<HTMLElement>('[data-lock]')!.click());
    await expect(cover(page)).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('.ctx-menu')).toHaveCount(0);

    // The page without a PIN field, and the focus on nothing.
    await page.locator('[data-use-account]').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const key of ['Delete', 'Control+z', 'Control+z', 'Escape', 'Control+a', 'Backspace'])
      await page.keyboard.press(key);
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-locked]'))).toBe(true);
    await cover(page).getByRole('button', { name: 'Back', exact: true }).click();
    await page.locator('input.pin').fill(PIN);
    await page.keyboard.press('Enter');
    await expect(cover(page)).toHaveCount(0);
    await expect(title).toHaveValue('Church lunch at 12');
    await expect(undo).toBeEnabled();
    await expect(page.getByRole('button', { name: /^Redo/ }).first()).toBeDisabled();
  });
});

test('who runs a service without "Keep me signed in" still has the screens after a reload without the hub', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  await withAccounts(portOf('accounts-computers', 2), async (p) => {
    const page = await (await computer(browser)).newPage();
    p.google.person = RUTH;
    await page.goto(p.booth);
    await page.locator('[data-google]').click();
    await expect(page.locator('nav.nav')).toBeVisible();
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
    const library = () =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((ok) => {
          const r = indexedDB.open('ordo-operator');
          r.onsuccess = () => ok(r.result);
        });
        const v = await new Promise<unknown>((ok) => {
          const r = db.transaction('kv').objectStore('kv').get('library');
          r.onsuccess = () => ok(r.result);
        });
        db.close();
        return !!v;
      });
    await page.waitForTimeout(2000);
    expect(await library()).toBe(false);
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
    await page.goto(`${p.booth}/#/live`);
    await expect.poll(library).toBe(true);

    p.hub.kill();
    await expect(page.locator('.toast')).toContainText('running from this PC', { timeout: 30_000 });
    // Signed out now, nothing could open the page again.
    await page.locator('[data-account]').first().click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(
      page.locator('.toast').filter({ hasText: 'Sign out when the service has ended' }),
    ).toBeVisible();
    await expect(page.locator('nav.nav')).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-out-dot], .nav-mode-lbl').first()).toBeVisible();
    await expect(page.getByText('No screens yet.')).toHaveCount(0);

    // The hub is back, and the service ends: the copy goes with it.
    await p.hub.start();
    await expect(page.getByText(/The hub is back/)).toBeVisible({ timeout: 45_000 });
    await ask(page, 'POST', 'live/events', { id: 'end-1', event: { k: 'endService', at: Date.now() } });
    await expect.poll(library, { timeout: 30_000 }).toBe(false);
  });
});
