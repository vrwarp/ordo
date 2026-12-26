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

const title = (page: Page) => page.getByLabel('Presentation title');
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
    await expect(page.getByText('Offline: not saved yet')).toBeVisible();
    await shot(page, 'away-editor');
    await page.goBack();
    await expect(home(page)).toBeVisible();
    await expect(line(page)).toBeVisible();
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
    await expect(page.getByText('Offline: not saved yet')).toBeVisible();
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
