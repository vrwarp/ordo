import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { type PretendGoogle, startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * Signing in and out where one page does not see all of it: other tabs of the same browser, a page in full screen, a hub
 * that does not answer, a page that is closed (design/15 "Accounts" and "Unsaved drafts", design/34 §3).
 */
const PORT = portOf('accounts-tabs', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const PIN = '246810';
const RUTH = { sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' };
const MARIA = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
const NOTE = 'Peter wants nobody to know';

type World = { hub: HubProcess; google: PretendGoogle; ruth: Page; maria: Page };

async function computer(browser: Browser, opts: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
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
async function signIn(page: Page, google: PretendGoogle, who: typeof RUTH, at: string): Promise<void> {
  google.person = who;
  if (!page.url().startsWith(at)) await page.goto(at);
  await page.locator('[data-google]').click();
}
const home = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });
const cover = (page: Page) => page.locator('[data-locked]');

/** Ruth, the admin, on one computer, and Maria with Decks on another (`opts`: hers). */
async function world(
  browser: Browser,
  run: (w: World) => Promise<void>,
  opts: BrowserContextOptions = {},
): Promise<void> {
  const google = await startPretendGoogle(portOf('accounts-tabs', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: RUTH.email });
  await hub.start();
  try {
    const ruth = await computer(browser);
    await signIn(ruth, google, RUTH, DECKS);
    await expect(home(ruth)).toBeVisible();
    await ask(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: MARIA.email,
      decks: true,
      booth: 'none',
      admin: false,
    });
    const maria = await computer(browser, opts);
    await signIn(maria, google, MARIA, DECKS);
    await expect(home(maria)).toBeVisible();
    await run({ hub, google, ruth, maria });
  } finally {
    hub.thaw();
    hub.kill();
    await google.close();
  }
}
/** An admin ends every sign-in Maria has; she may sign in again. */
async function endSignIns(ruth: Page): Promise<void> {
  const people = await ask<{ id: string; name: string }[]>(ruth, 'GET', 'people');
  const id = people.find((p) => p.name === 'Maria')!.id;
  await ask(ruth, 'PUT', `people/${id}`, { state: 'suspended' });
  await ask(ruth, 'PUT', `people/${id}`, { state: 'active' });
}
type Slide = { id: string; objects: unknown[]; notes: string };
async function makeDeck(page: Page, title: string, slides: Slide[]): Promise<string> {
  const deck = await ask<{ id: string }>(page, 'POST', 'presentations', {
    title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  return deck.id;
}
async function openDeck(page: Page, id: string): Promise<void> {
  await page.goto(`${DECKS}/#/edit/${id}`);
  await expect(page.getByLabel('Deck title')).toBeVisible();
}
const signOut = async (page: Page): Promise<void> => {
  await page.locator('[data-account]').first().click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
};

/** A slide that is one picture of this colour. */
async function picture(page: Page, colour: string): Promise<Slide> {
  const media = await page.evaluate(async (colour) => {
    const c = new OffscreenCanvas(1920, 1080);
    const g = c.getContext('2d')!;
    g.fillStyle = colour;
    g.fillRect(0, 0, c.width, c.height);
    const f = new FormData();
    f.append('file', new File([await c.convertToBlob()], `${colour}.png`, { type: 'image/png' }));
    const r = await fetch('/api/v1/media', {
      method: 'POST',
      headers: { 'x-ordo': '1', 'x-ordo-app': 'decks' },
      body: f,
    });
    return (await r.json()) as { id?: string; media?: { id: string } };
  }, colour);
  const mediaId = media.id ?? media.media!.id;
  return {
    id: colour,
    notes: '',
    objects: [
      {
        id: `${colour}-i`,
        type: 'image',
        box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
        mediaId,
        fit: 'cover',
        opacity: 1,
        radius: 0,
      },
    ],
  };
}
/** What the audience sees in the middle of its window, as `r,g,b`. `blank`: a page whose site allows a picture in a URL. */
async function colourOf(show: Page, blank: Page): Promise<string> {
  const png = (await show.screenshot()).toString('base64');
  return blank.evaluate(async (d) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob());
    const g = new OffscreenCanvas(i.width, i.height).getContext('2d')!;
    g.drawImage(i, 0, 0);
    return g
      .getImageData(Math.floor(i.width / 2), Math.floor(i.height / 2), 1, 1)
      .data.slice(0, 3)
      .join();
  }, png);
}

test('a sign-in that ends covers a deck in full screen too', async ({ browser }) => {
  await world(browser, async ({ ruth, maria }) => {
    await openDeck(
      maria,
      await makeDeck(maria, 'Hospital visits', [{ id: 'one', objects: [], notes: NOTE }]),
    );
    await expect(maria.getByText(NOTE)).toBeVisible();
    await maria.getByRole('button', { name: 'View', exact: true }).click();
    await maria.getByRole('menuitem', { name: /^Full screen/ }).click();
    const full = () => maria.evaluate(() => !!document.fullscreenElement);
    await expect.poll(full).toBe(true);
    await endSignIns(ruth);
    await expect(cover(maria)).toBeVisible();
    // The whole page is in full screen, not the editor alone, so the cover is drawn there too: it is what is in the
    // middle and the corners of the screen, and the tab says nothing of the deck.
    const drawn = () =>
      maria.evaluate(() =>
        [
          [0.5, 0.5],
          [0.01, 0.01],
          [0.99, 0.99],
        ].every(
          ([x, y]) =>
            !!document.elementFromPoint(innerWidth * x!, innerHeight * y!)?.closest('[data-locked]'),
        ),
      );
    await expect.poll(drawn).toBe(true);
    expect(await maria.title()).toBe('ordo');
  });
});

test('someone with Decks only copies a song of Booth into a deck, and finds it in no list', async ({
  browser,
}) => {
  await world(browser, async ({ ruth, maria }) => {
    const me = (await ask<{ id: string; name: string }[]>(ruth, 'GET', 'people')).find(
      (p) => p.name === 'Ruth',
    )!;
    await ask(ruth, 'PUT', `people/${me.id}`, { booth: 'run' });
    const lyrics = 'Verse 1\nmorning comes\nover the hill\n\nChorus\nwe will sing\nall day long\n';
    await expect(async () => {
      await ask(ruth, 'POST', 'import/songselect', { text: lyrics, title: 'Morning Song' });
    }).toPass({ timeout: 20_000 });
    const id = await makeDeck(maria, 'Hospital visits', [{ id: 'one', objects: [], notes: NOTE }]);
    await openDeck(maria, id);
    await maria.getByRole('button', { name: 'Song', exact: true }).click();
    await maria.getByRole('searchbox', { name: 'Search songs' }).fill('we will sing');
    await maria
      .locator('.song-list')
      .getByRole('button', { name: /^Morning Song/ })
      .first()
      .click();
    await maria.locator('[data-song-look="song"]').click();
    await expect(maria.locator('[data-song-bar]')).toContainText('Morning Song');
    await expect
      .poll(async () => JSON.stringify(await ask(maria, 'GET', `presentations/${id}`)))
      .toContain('morning comes');
    await maria.goto(`${DECKS}/#/`);
    await expect(maria.getByText('Hospital visits').first()).toBeVisible();
    await expect(maria.getByText('Morning Song')).toHaveCount(0);
  });
});

test('a show goes on while its person signs in again in a second window, and every tab knows of it', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  await world(browser, async ({ google, ruth, maria }) => {
    const blank = await computer(browser);
    const slides = [];
    for (const c of ['red', 'lime', 'blue', 'yellow', 'cyan']) slides.push(await picture(maria, c));
    await openDeck(maria, await makeDeck(maria, 'Sermon', slides));
    await maria.getByRole('button', { name: 'Where to present' }).click();
    const opened = maria.context().waitForEvent('page');
    await maria.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const show = await opened;
    await expect(maria.locator('.presenter')).toBeVisible();
    await expect.poll(() => colourOf(show, blank)).toBe('255,0,0');

    await endSignIns(ruth);
    const card = maria.locator('[data-session-expired]');
    await expect(card).toContainText('Your presentation will continue until you end it');
    // The PIN is another sign-in: it says what it would do before anybody can type one.
    await card.locator('[data-use-pin]').click();
    await expect(card).toContainText('Your show ends.');
    await expect(maria.locator('input.pin')).toHaveCount(0);
    await card.getByRole('button', { name: 'Back', exact: true }).click();

    const other = maria.context().waitForEvent('page');
    await card.locator('[data-second-window]').click();
    const second = await other;
    await expect(second.locator('[data-google]')).toBeVisible();
    await second.waitForTimeout(2_000);
    // The keys are the show's again; every picture is still there, also those nobody has seen yet.
    await maria.bringToFront();
    for (const c of ['0,255,0', '0,0,255', '255,255,0', '0,255,255']) {
      await maria.keyboard.press('PageDown');
      await expect.poll(() => colourOf(show, blank)).toBe(c);
    }
    await signIn(second, google, MARIA, DECKS);
    await expect(card).toHaveCount(0);
    await second.getByRole('button', { name: 'Use Decks here instead' }).click();
    await expect(home(second)).toBeVisible();

    // The tab without the show asks before it ends it.
    await signOut(second);
    await expect(second.getByRole('dialog')).toContainText('You are presenting. Signing out ends your show.');
    await second.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await maria.reload();
    await expect(maria.locator('[data-count]')).toHaveText(/^5 \//);
    expect(show.isClosed()).toBe(false);

    // The show ends with whoever ran it, and nothing of theirs stays.
    const closed = show.waitForEvent('close');
    await signOut(second);
    await second
      .getByRole('dialog')
      .getByRole('button', { name: /^Sign out/ })
      .click();
    await closed;
    await expect(maria.locator('[data-google]')).toBeVisible();
    await expect
      .poll(() => maria.evaluate(async () => (await caches.keys()).filter((n) => n === 'ordo-files').length))
      .toBe(0);
  });
});

/** Maria closes the tab and goes. The hub wakes up, and somebody else opens Decks: nobody is signed in. */
async function nobodyIsMaria(hub: HubProcess, maria: Page): Promise<void> {
  const next = await maria.context().newPage();
  await maria.close();
  hub.thaw();
  // Awake, the hub's supervisor finds its processes stalled and starts them again: it may refuse a page for a moment.
  await expect(() => next.goto(DECKS)).toPass({ timeout: 20_000 });
  await expect(next.locator('[data-google]')).toBeVisible({ timeout: 20_000 });
  await expect(next.getByText('Hospital visits')).toHaveCount(0);
  expect(
    await next.evaluate(async () => {
      const r = await fetch('/api/v1/auth/me', { headers: { 'x-ordo': '1', 'x-ordo-app': 'decks' } });
      return ((await r.json()) as { person?: unknown }).person ?? null;
    }),
  ).toBeNull();
}

test('"Sign out" does not wait for a hub that is silent, and nobody is Maria afterwards', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await world(browser, async ({ hub, maria }) => {
    await makeDeck(maria, 'Hospital visits', [{ id: 'one', objects: [], notes: NOTE }]);
    await expect(maria.getByText('Hospital visits').first()).toBeVisible();
    // The page after signing out comes from the service worker's store. On a first visit that may still be filling, and
    // a hub that is silent then leaves it so: the next test.
    await expect
      .poll(() => maria.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 })
      .toBe(true);
    hub.freeze();
    await signOut(maria);
    await expect(maria.getByText('Hospital visits')).toHaveCount(0, { timeout: 12_000 });
    await nobodyIsMaria(hub, maria);
  });
});

test('"Sign out" with a hub that is silent and no service worker yet: nothing of Maria\'s stays on the screen', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await world(
    browser,
    async ({ hub, maria }) => {
      await makeDeck(maria, 'Hospital visits', [{ id: 'one', objects: [], notes: NOTE }]);
      await expect(maria.getByText('Hospital visits').first()).toBeVisible();
      // The menu's code comes from the hub too.
      await maria.locator('[data-account]').first().click();
      const button = maria.getByRole('button', { name: 'Sign out', exact: true });
      await expect(button).toBeVisible();
      // The next page can only come from the hub, so the browser keeps the old document until it answers, hidden
      // (state/session.ts `leavePage`). Nothing can be asked of a page in that state, so its pixels are looked at.
      const cdp = await maria.context().newCDPSession(maria);
      const blank = async () => {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const px = decodePng(Buffer.from(data, 'base64')).data;
        return px.every((v, i) => v === px[i % 4]);
      };
      expect(await blank()).toBe(false);
      hub.freeze();
      await button.click();
      await expect.poll(blank, { timeout: 12_000 }).toBe(true);
      await nobodyIsMaria(hub, maria);
    },
    { serviceWorkers: 'block' },
  );
});

test('the booth computer: Lock reaches the other tab at once, and signed out it still opens without the hub', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  await world(browser, async ({ hub, google }) => {
    const one = await computer(browser);
    await signIn(one, google, RUTH, BOOTH);
    await expect(one.locator('nav.nav')).toBeVisible();
    await ask(one, 'POST', 'booth-computers', { name: 'Front desk' });
    await one.reload();
    const two = await one.context().newPage();
    await two.goto(BOOTH);
    await expect(two.locator('nav.nav')).toBeVisible();
    await one.bringToFront();
    await one.locator('[data-lock]').click();
    await expect(cover(one)).toBeVisible();
    await expect(cover(two)).toBeVisible({ timeout: 3_000 });
    await one.locator('input.pin').fill(PIN);
    await one.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(cover(one)).toHaveCount(0);
    await expect(cover(two)).toHaveCount(0);
    await two.close();

    // Ruth used it with her account and signed out properly on Saturday. On Sunday the hub is dead.
    await signIn(await relock(one), google, RUTH, BOOTH);
    await expect(one.locator('[data-account]').first()).toBeVisible();
    await signOut(one);
    await expect(one.locator('input.pin')).toBeVisible();
    hub.kill();
    await one.reload();
    await one.getByRole('button', { name: 'Open without the PIN' }).click({ timeout: 40_000 });
    await expect(one.locator('nav.nav')).toBeVisible();
    await expect(one.getByRole('link', { name: 'Live', exact: true })).toBeVisible();
  });
});
/** Back to the way in with an account. */
async function relock(page: Page): Promise<Page> {
  await page.locator('[data-lock]').click();
  await page.locator('[data-use-account]').click();
  return page;
}

test('the last words before a reload are saved by the next page, unasked, as nobody else changed the deck', async ({
  browser,
}) => {
  await world(browser, async ({ hub, maria }) => {
    await openDeck(maria, await makeDeck(maria, 'Sermon', [{ id: 'one', objects: [], notes: '' }]));
    // Without the hub the page comes from this browser, once it is kept there.
    await expect
      .poll(() => maria.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 })
      .toBe(true);
    hub.kill();
    maria.on('dialog', (d) => void d.accept());
    await maria.getByLabel('Deck title').focus();
    await maria.keyboard.press('End');
    await maria.keyboard.type(' about the last word');
    await maria.reload();
    await hub.start();
    await expect
      .poll(
        async () => {
          const r = await ask<{ presentations: { title: string }[] }>(maria, 'GET', 'library/snapshot').catch(
            () => undefined,
          );
          return r?.presentations?.map((p) => p.title);
        },
        { timeout: 60_000 },
      )
      .toContain('Sermon about the last word');
    await expect(
      maria.getByText('Saved changes you made earlier to “Sermon about the last word”.'),
    ).toBeVisible();
    await expect(maria.getByRole('dialog')).toHaveCount(0);
  });
});
