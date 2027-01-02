import { mkdirSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import type { Presentation } from '../packages/domain/src/index.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { hubApi } from './linkhelpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** "Start a new deck" on Home (design/50 §4.1): look first, more below, the last used first, and nothing left behind. */
const PORT = portOf('decks-starting', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const SHOTS = process.env.ORDO_WALKTHROUGH;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
async function signedIn(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1360, height: 850 },
    colorScheme: 'dark',
    ...(SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  ctx.setDefaultTimeout(15_000);
  const page = await ctx.newPage();
  await page.goto(DECKS);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(cards(page).first()).toBeVisible();
  return page;
}
const cards = (page: Page) => page.locator('.decks-start .starter');
const names = (page: Page) => cards(page).evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')));
const start = (page: Page, name: string) =>
  cards(page)
    .and(page.getByLabel(name, { exact: true }))
    .click();
const create = (page: Page) => page.getByRole('button', { name: 'Create deck' }).click();
const title = (page: Page) => page.getByLabel('Deck title');
const home = (page: Page) => page.getByRole('link', { name: 'Decks home' }).first().click();
const openId = (page: Page) => decodeURIComponent(page.url().split('#/edit/')[1] ?? '');
const gone = (page: Page) => page.locator('.toast', { hasText: 'You changed nothing in' });

test('a template is looked at first, the row opens downward, and what is not changed is not kept', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const decks = async () =>
      ((await (await a.get('presentations')).json()) as Presentation[]).map((p) => p.title);
    const page = await signedIn(browser);

    await test.step('one row, and more on asking', async () => {
      await expect(cards(page)).toHaveCount(7);
      await shot(page, 'start-a');
      await page.locator('[data-more-templates]').click();
      await expect(cards(page)).toHaveCount(17);
      await expect(page.locator('.decks-start .slide-pic img')).toHaveCount(16);
      await shot(page, 'start-b');
      await page.locator('[data-more-templates]').click();
      await expect(cards(page)).toHaveCount(7);
    });

    await test.step('a click shows the slides and makes nothing', async () => {
      await start(page, 'Sermon');
      const look = page.getByRole('dialog', { name: 'Sermon' });
      await expect(look.locator('.slide-pic img')).toHaveCount(6);
      await shot(page, 'start-c');
      await look.getByRole('button', { name: 'Cancel' }).click();
      await expect(look).toHaveCount(0);
      expect(await decks()).toEqual([]);
    });

    await test.step('left as it was, it goes to the trash, and comes back from the message', async () => {
      await start(page, 'Sermon');
      await create(page);
      await expect(title(page)).toHaveValue('Sermon');
      await home(page);
      await expect(gone(page)).toBeVisible();
      await shot(page, 'start-d');
      expect(await decks()).toEqual([]);
      await gone(page).getByRole('button', { name: 'Keep it' }).click();
      await expect(page.locator('.deck-card', { hasText: 'Sermon' })).toBeVisible();
      // Kept is kept: opened and left again, it stays.
      await page.locator('.deck-card .deck-cover').first().click();
      await expect(title(page)).toHaveValue('Sermon');
      await home(page);
      await expect(cards(page).first()).toBeVisible();
      await page.waitForTimeout(1500);
      expect(await decks()).toEqual(['Sermon']);
    });

    await test.step('one that was changed stays, also when it is left at once', async () => {
      await start(page, 'Lesson');
      await create(page);
      await title(page).fill('Week 1');
      await home(page);
      await expect(page.locator('.deck-card', { hasText: 'Week 1' })).toBeVisible();
      await expect(gone(page)).toHaveCount(0);
      await expect.poll(decks).toContain('Week 1');
    });

    await test.step('the last used comes first', async () => {
      expect((await names(page)).slice(0, 4)).toEqual(['Blank deck', 'Lesson', 'Sermon', 'Announcements']);
    });

    await test.step('a reload keeps it while it is open, and a practice keeps it for good', async () => {
      await start(page, 'Blank deck');
      await expect(title(page)).toHaveValue('Untitled deck');
      const id = openId(page);
      await page.reload();
      await expect(title(page)).toHaveValue('Untitled deck');
      await page.waitForTimeout(1500);
      expect(await decks()).toContain('Untitled deck');
      await page.goto(`${DECKS}/#/practice/${id}`);
      await expect(page).toHaveURL(/practice/);
      await page.goto(`${DECKS}/#/`);
      await expect(page.locator('.deck-card', { hasText: 'Untitled deck' })).toBeVisible();
      await page.waitForTimeout(1500);
      expect(await decks()).toContain('Untitled deck');
    });

    await test.step('one whose tab was closed goes the next time, not while another tab has it', async () => {
      await start(page, 'Group night');
      await create(page);
      await expect(title(page)).toHaveValue('Group night');
      // As if it had been started an hour ago.
      await page.evaluate(() => {
        const k = 'ordo.decks.started';
        const n = JSON.parse(localStorage.getItem(k)!) as Record<string, number>;
        for (const id of Object.keys(n)) n[id]! -= 3_600_000;
        localStorage.setItem(k, JSON.stringify(n));
      });
      const second = await page.context().newPage();
      await second.goto(DECKS);
      await expect(second.locator('.deck-card', { hasText: 'Group night' })).toBeVisible();
      await second.waitForTimeout(4000);
      expect(await decks()).toContain('Group night');
      await page.close();
      await second.reload();
      await expect.poll(decks).not.toContain('Group night');
      expect(await decks()).toContain('Week 1');
    });
  } finally {
    hub.kill();
  }
});
