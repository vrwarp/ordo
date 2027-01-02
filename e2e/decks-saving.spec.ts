import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** Decks saves by itself: whatever the page does next, and whatever the hub does, what was typed is not lost. */
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const title = (page: Page) => page.getByLabel('Deck title');
const home = (page: Page) => page.getByRole('button', { name: /^Lesson/ });
const card = (page: Page, name: string) => page.locator('.deck-card', { hasText: name });
const line = (page: Page) => page.locator('[data-hub-away]');

async function deck(browser: Browser, port: number): Promise<{ page: Page; id: string; said: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  const said: string[] = [];
  await page.exposeFunction('said', (t: string) => said.push(t));
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
    // Every toast of the page, however short.
    new MutationObserver((ms) => {
      for (const m of ms)
        for (const n of m.addedNodes)
          if (n instanceof HTMLElement)
            for (const t of n.matches('.toast') ? [n] : n.querySelectorAll('.toast'))
              (window as unknown as { said(t: string): void }).said(t.textContent ?? '');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`http://decks.localhost:${port}/`);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await home(page).click();
  await page.getByRole('button', { name: 'Create deck' }).click();
  await expect(title(page)).toBeVisible();
  const id = /#\/edit\/([^/?]+)/.exec(page.url())![1]!;
  return { page, id, said };
}
/** What the hub has of the deck; asked by another client. */
async function saved(port: number, id: string): Promise<string> {
  const a = await hubApi(port);
  const p = (await (await a.get(`presentations/${id}`)).json()) as { title: string };
  await a.dispose();
  return p.title;
}
/** As `docker stop` does it: the hub says goodbye to its pages. */
async function stop(hub: HubProcess): Promise<void> {
  const gone = new Promise((r) => hub.proc!.once('exit', r));
  hub.proc!.kill('SIGTERM');
  await gone;
  hub.kill();
}

test('a deck left at once is saved, by the logo and by Back; one left while the hub is away, when it is back', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 0);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const { page, id, said } = await deck(browser, PORT);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    await title(page).fill('Left by the logo');
    await page.getByRole('link', { name: 'Decks home' }).click();
    await expect(home(page)).toBeVisible();
    await expect.poll(() => saved(PORT, id)).toBe('Left by the logo');

    await card(page, 'Left by the logo').getByRole('link').first().click();
    await title(page).fill('Left by Back');
    await page.goBack();
    await expect(home(page)).toBeVisible();
    await expect.poll(() => saved(PORT, id)).toBe('Left by Back');
    await expect(page.locator('[data-not-saved]')).toHaveCount(0);

    await card(page, 'Left by Back').getByRole('link').first().click();
    await expect(title(page)).toHaveValue('Left by Back');
    await stop(hub);
    await expect(line(page)).toBeVisible();
    await title(page).fill('Typed without the hub');
    await expect(line(page)).toContainText('Offline · Not saved yet');
    await shot(page, 'away-editor');
    await page.goBack();
    await expect(home(page)).toBeVisible();
    await expect(line(page)).toContainText('Offline · Not saved yet');
    await expect(page.locator('[data-not-saved]')).toBeVisible();
    await shot(page, 'away-home');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'away-home-phone');
    await page.setViewportSize({ width: 1280, height: 800 });

    // Nobody opens the deck again.
    await hub.start();
    await expect(line(page)).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('Typed without the hub');
    await expect(page.locator('[data-not-saved]')).toHaveCount(0);
    expect(said.filter((t) => /fetch|shutdown|closed/i.test(t))).toEqual([]);
  } finally {
    hub.kill();
  }
});

/** A network that lets requests through to the hub and no WebSocket. Answers its port and its end. */
async function noSockets(port: number): Promise<{ port: number; close(): void }> {
  const s = createServer((q, r) => {
    const up = request(
      { host: '127.0.0.1', port, method: q.method, path: q.url, headers: q.headers },
      (a) => {
        r.writeHead(a.statusCode ?? 502, a.headers);
        a.pipe(r);
      },
    );
    up.on('error', () => r.destroy());
    q.pipe(up);
  });
  s.on('upgrade', (_q, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return {
    port: (s.address() as AddressInfo).port,
    close: () => {
      s.closeAllConnections();
      s.close();
    },
  };
}

test('a network that blocks WebSockets: it says so and not "Offline", saves, and brings what others change', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 0);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const net = await noSockets(PORT);
  try {
    const { page, id } = await deck(browser, net.port);
    await expect(line(page)).toContainText('Saved · Updates paused');
    await title(page).fill('Saved all the same');
    await expect.poll(() => saved(PORT, id)).toBe('Saved all the same');
    await expect(line(page)).toContainText('Saved · Updates paused');

    const a = await hubApi(PORT);
    const now = (await (await a.get(`presentations/${id}`)).json()) as { title: string };
    expect((await a.put(`presentations/${id}`, { data: { ...now, title: 'From Tom' } })).ok()).toBe(true);
    await a.dispose();
    await expect(title(page)).toHaveValue('From Tom', { timeout: 25_000 });

    const what = line(page).getByRole('button', { name: 'Updates paused: what this means' });
    await what.click();
    const why = page.getByRole('dialog', { name: 'Live updates are paused' });
    await expect(why).toContainText('Everything you did is saved');
    await expect(why.getByRole('button', { name: 'Try again now' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(why).toHaveCount(0);
    await expect(what).toBeFocused();

    // Now the hub goes too: the save that fails says so before the next question does.
    await stop(hub);
    await title(page).fill('Typed without the hub');
    await expect(line(page)).toContainText('Offline · Not saved yet', { timeout: 25_000 });
    await hub.start();
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('Typed without the hub');
    await expect(line(page)).toContainText('Saved · Updates paused', { timeout: 10_000 });
  } finally {
    net.close();
    hub.kill();
  }
});

test('the history of a deck somebody else has open: an older version can come back, and the question names them', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 0);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const { page, id } = await deck(browser, PORT);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    await title(page).fill('The second version');
    await expect.poll(() => saved(PORT, id)).toBe('The second version');
    // Tom opens the slide Maria is on: hers to change, his to look at.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const tom = await ctx.newPage();
    tom.setDefaultTimeout(15_000);
    await tom.addInitScript(() => localStorage.setItem('ordo.myName', 'Tom'));
    await tom.goto(`http://decks.localhost:${PORT}/#/edit/${id}`);
    await tom.locator('input.pin').fill('018642');
    await tom.getByRole('button', { name: 'OK' }).click();
    await expect(title(tom)).toHaveValue('The second version');
    await page.locator('[data-notes-dock="expanded"] textarea').fill('From Maria');
    await expect(tom.locator('[data-lock-held]')).toContainText('Maria is editing this slide');
    await tom.getByRole('button', { name: 'History' }).click();
    await tom.getByRole('button', { name: 'Version 1', exact: true }).click();
    await tom.getByRole('button', { name: 'Restore version 1' }).click();
    const ask = tom.getByRole('dialog').last();
    await expect(ask).toContainText('Maria has this deck open.');
    await shot(tom, 'restore-version');
    await ask.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect.poll(() => saved(PORT, id)).not.toBe('The second version');
  } finally {
    hub.kill();
  }
});

test('a reload of the editor with unsaved work while the hub is away: it is offered, and "Restore" saves it', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 1);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const { page, id } = await deck(browser, PORT);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    // The page itself comes from the browser's own store while the hub is away.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect(title(page)).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 })
      .toBe(true);
    await stop(hub);
    await expect(line(page)).toBeVisible();
    await title(page).fill('An hour of work');
    await expect(line(page)).toContainText('Offline · Not saved yet');
    await page.waitForTimeout(1500);
    page.on('dialog', (d) => void d.accept());
    await page.reload();

    const ask = page.getByRole('dialog');
    await expect(ask).toContainText('An hour of work', { timeout: 30_000 });
    // Nobody answered, and the page is loaded again: the deck that opened behind the question took nothing away.
    await page.waitForTimeout(1500);
    await page.reload();
    await expect(ask).toContainText('An hour of work', { timeout: 30_000 });
    await shot(page, 'restore');
    await ask.getByRole('button', { name: /^Restore/ }).click();
    await expect(title(page)).toHaveValue('An hour of work');
    await hub.start();
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('An hour of work');
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
  } finally {
    hub.kill();
  }
});

/**
 * From here on the saves of this page load get nowhere, as on a line that broke; the rest of the hub answers. In the page, as
 * `page.route` lets the one through that a page sends while it is left. Answers how many were tried.
 */
const breakSaves = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { tries: number; mend(): void };
    const { fetch } = window;
    w.tries = 0;
    w.mend = () => {
      window.fetch = fetch;
    };
    window.fetch = (at, init) => {
      if (init?.method !== 'PUT') return fetch(at, init);
      w.tries++;
      return Promise.reject(new TypeError('Failed to fetch'));
    };
  });
const tries = (page: Page) => page.evaluate(() => (window as unknown as { tries: number }).tries);
const revisions = async (port: number, id: string) => {
  const a = await hubApi(port);
  const list = (await (await a.get(`presentations/${id}/revisions`)).json()) as { rev: number }[];
  await a.dispose();
  return list.map((r) => r.rev);
};
const revOf = async (port: number, id: string) => {
  const a = await hubApi(port);
  const p = (await (await a.get(`presentations/${id}`)).json()) as { rev: number };
  await a.dispose();
  return p.rev;
};

test('a page left before its save got through: the next one saves it unasked and says so, unless somebody changed the deck', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 1);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const { page, id, said } = await deck(browser, PORT);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const ask = page.getByRole('dialog');
    page.on('dialog', (d) => void d.accept());
    const leave = async (words: string) => {
      await breakSaves(page);
      await title(page).fill(words);
      await expect.poll(() => tries(page)).toBeGreaterThan(0);
      // By the address, as a page that is loaded anew.
      await page.goto('about:blank');
    };
    const home = `http://decks.localhost:${PORT}/`;

    await leave('Typed on a broken line');
    const before = await revOf(PORT, id);
    await page.goto(home);
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('Typed on a broken line');
    await expect.poll(() => said).toContain('Saved changes you made earlier to “Typed on a broken line”.');
    await expect(ask).toHaveCount(0);
    await expect(page.locator('[data-not-saved]')).toHaveCount(0);
    // The version before it is in the history still.
    expect(await revisions(PORT, id)).toEqual(expect.arrayContaining([before, before + 1]));
    await page.reload();
    await expect(card(page, 'Typed on a broken line')).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(ask).toHaveCount(0);

    // Somebody else saves it before the page is back: asked, and nothing is written until it is answered.
    await card(page, 'Typed on a broken line').getByRole('link').first().click();
    await expect(title(page)).toHaveValue('Typed on a broken line');
    await leave('Typed again');
    const a = await hubApi(PORT);
    const now = (await (await a.get(`presentations/${id}`)).json()) as {
      sections: { slides: { notes?: string }[] }[];
    };
    const notes = async () => {
      const p = (await (await a.get(`presentations/${id}`)).json()) as typeof now;
      return p.sections[0]!.slides[0]!.notes;
    };
    now.sections[0]!.slides[0]!.notes = 'From Tom';
    expect((await a.put(`presentations/${id}`, { data: now })).ok()).toBe(true);
    await page.goto(home);
    await expect(ask).toContainText('Typed again', { timeout: 30_000 });
    await page.waitForTimeout(3000);
    expect(await saved(PORT, id)).toBe('Typed on a broken line');
    await shot(page, 'changed-by-another');
    await ask.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('Typed again');
    expect(await notes()).toBe('From Tom');
    await a.dispose();
  } finally {
    hub.kill();
  }
});

test('words unsaved in one tab are not taken by another; without Web Locks, where it cannot tell, it asks', async ({
  browser,
}) => {
  const PORT = portOf('decks-saving', 1);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const { page, id } = await deck(browser, PORT);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const was = await saved(PORT, id);
    await breakSaves(page);
    await title(page).fill('Still being typed');
    await expect.poll(() => tries(page)).toBeGreaterThan(0);

    const other = await page.context().newPage();
    await other.goto(`http://decks.localhost:${PORT}/`);
    await expect(other.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await other.waitForTimeout(4000);
    await expect(other.getByRole('dialog')).toHaveCount(0);
    expect(await saved(PORT, id)).toBe(was);
    await other.close();

    // As on a hub without https.
    const plain = await page.context().newPage();
    await plain.addInitScript(() =>
      Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined, configurable: true }),
    );
    await plain.goto(`http://decks.localhost:${PORT}/`);
    await expect(plain.getByRole('dialog')).toContainText('Still being typed', { timeout: 30_000 });
    await plain.waitForTimeout(3000);
    expect(await saved(PORT, id)).toBe(was);
    await plain.close();

    // The tab it is typed in saves it.
    await page.evaluate(() => (window as unknown as { mend(): void }).mend());
    await expect.poll(() => saved(PORT, id), { timeout: 30_000 }).toBe('Still being typed');
  } finally {
    hub.kill();
  }
});
