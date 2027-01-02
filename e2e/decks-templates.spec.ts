import { mkdirSync, readFileSync } from 'node:fs';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import type { Presentation, Slide } from '../packages/domain/src/index.ts';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { DEFAULT_LOOK } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * The journeys of docs/prd/18-deck-templates.md, P1 to P15, one after another: a template is made, used, changed, spoiled and
 * mended, kept for some, deleted, and given to another church, which has a hub of its own here. ORDO_WALKTHROUGH=<folder> also
 * keeps a picture of each step, for a page that shows them.
 */
const PORT = portOf('decks-templates', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const BOOTH = `http://op.localhost:${PORT}`;
const OTHER = `http://decks.localhost:${portOf('decks-templates', 2)}`;
const SHOTS = process.env.ORDO_WALKTHROUGH;
const who = (name: string) => ({ sub: `sub-${name}`, email: `${name.toLowerCase()}@example.org`, name });

async function computer(browser: Browser, size = { width: 1360, height: 850 }): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: size,
    colorScheme: 'light',
    acceptDownloads: true,
    ...(SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  ctx.setDefaultTimeout(15_000);
  return ctx.newPage();
}
/** A picture of a step, with what it is about outlined. */
async function shot(page: Page, name: string, about?: Locator): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(900);
  const mark = 'outline: 3px solid #e8590c; outline-offset: 3px; border-radius: 6px;';
  const was = await about?.first().evaluate((e: HTMLElement, m) => {
    const old = e.getAttribute('style') ?? '';
    e.setAttribute('style', `${old};${m}`);
    return old;
  }, mark);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  if (was !== undefined) await about!.first().evaluate((e, old) => e.setAttribute('style', old), was);
}
async function ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.evaluate(
    async ({ method, path, data }) => {
      const r = await fetch(`/api/v1/${path}`, {
        method,
        headers: {
          'x-ordo': '1',
          'x-ordo-app': location.hostname.startsWith('decks.') ? 'decks' : 'booth',
          ...(data === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: r.status, text: await r.text() };
    },
    { method, path, data },
  );
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return (r.text ? JSON.parse(r.text) : undefined) as T;
}
const statusOf = (page: Page, path: string) =>
  page.evaluate(
    async (p) => (await fetch(`/api/v1/${p}`, { headers: { 'x-ordo': '1', 'x-ordo-app': 'decks' } })).status,
    path,
  );
const makeDeck = (page: Page, title: string, slides: Slide[], query = '') =>
  ask<Presentation>(page, 'POST', `presentations${query}`, {
    title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    archived: false,
  });
const deckNow = (page: Page, id: string) => ask<Presentation>(page, 'GET', `presentations/${id}`);
const slidesOf = (p: Presentation) => p.sections.flatMap((s) => s.slides);

const search = (page: Page) => page.locator('.decks-search');
const dialog = (page: Page) => page.getByRole('dialog').last();
const press = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true }).click();
const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text });
const bar = (page: Page) => page.locator('[data-template-bar]');
const strip = (page: Page) => page.locator('.decks-start');
const tile = (page: Page, name: string) => strip(page).locator('button.starter', { hasText: name });
const card = (page: Page, id: string) => page.locator(`[data-template="${id}"]`);
const cards = (page: Page) => page.locator('.ed-slide-card');
const title = (page: Page) => page.getByLabel(/^(Deck title|Template name)$/);
const openId = (page: Page) => decodeURIComponent(page.url().split('#/edit/')[1] ?? '');
const home = async (page: Page) => {
  await page.goto(`${new URL(page.url()).origin}/#/`);
  await search(page).fill('');
  await expect(strip(page)).toBeVisible();
};
const templates = async (page: Page) => {
  await page.goto(`${new URL(page.url()).origin}/#/templates`);
  await expect(page.locator('[data-templates]')).toBeVisible();
};
async function closeMessages(page: Page): Promise<void> {
  for (const t of await page.locator('.toast button[aria-label="Close message"]').all())
    await t.click({ timeout: 1000 }).catch(() => undefined);
}
async function menuOf(page: Page, id: string): Promise<void> {
  await closeMessages(page);
  await card(page, id)
    .getByRole('button', { name: /^More about/ })
    .click();
}
async function choose(page: Page, id: string, item: string): Promise<void> {
  await menuOf(page, id);
  await page.getByRole('menuitem', { name: item }).click();
}
async function fileMenu(page: Page, menu: string, item: string): Promise<void> {
  await page.getByRole('group', { name: 'Menus' }).getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).first().click();
}
const canvas = (page: Page) => page.locator('.canvasbox [data-stage-box]').first();
async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const b = (await canvas(page).boundingBox())!;
  return { x: b.x + (x / 1920) * b.width, y: b.y + (y / 1080) * b.height };
}
async function click(page: Page, x: number, y: number, n = 1): Promise<void> {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y, { clickCount: n });
}
/** A click on the bar at `x`: once the slide is where it stays, the page says what it is. */
const clickMaster = (page: Page, x: number) =>
  expect(async () => {
    await click(page, x, 900);
    await expect(toast(page, 'This is on every slide.')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
const saved = (page: Page) => expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();

test('deck templates: made, used, changed, kept for some, deleted, and given to another church', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const google = await startPretendGoogle(portOf('decks-templates', 1));
  const hub = HubProcess.fresh(PORT);
  const church2 = HubProcess.fresh(portOf('decks-templates', 2));
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: who('Ruth').email });
  await Promise.all([hub.start(), church2.start()]);
  const come = async (name: string, to = DECKS): Promise<Page> => {
    const page = await computer(browser);
    google.person = who(name);
    await page.goto(to);
    await page.locator('[data-google]').click();
    await expect(to === DECKS ? search(page) : page.locator('nav.nav')).toBeVisible();
    return page;
  };
  try {
    const ruth = await come('Ruth', BOOTH);
    const joins = async (name: string, booth = 'none'): Promise<Page> => {
      await ask(ruth, 'POST', 'invitations', {
        kind: 'address',
        email: who(name).email,
        decks: true,
        booth,
        admin: false,
        teams: [],
      });
      return come(name);
    };
    const nina = await joins('Nina');
    const maria = await joins('Maria');
    const omar = await joins('Omar');
    const ben = await joins('Ben', 'prepare');
    const { people } = await ask<{ people: { id: string; name: string }[] }>(ben, 'GET', 'share-targets');
    const omarId = people.find((p) => p.name === 'Omar')!.id;
    const youth = (await ask<{ id: string }>(ben, 'POST', 'teams', { name: 'Youth', members: [omarId] })).id;
    await ask(omar, 'POST', `teams/${youth}/seen`);
    await omar.reload();
    await ben.reload();

    await test.step('P15 a church that never made one has ordo’s own', async () => {
      await strip(maria).locator('[data-all-templates]').click();
      await expect(maria.locator('[data-no-templates]')).toBeVisible();
      await expect(maria.locator('[data-template-group="ordo"] .template-card')).toHaveCount(10);
      // (Ordo's own only: the page has the simple starts under them, their pictures coming in too.)
      await expect(maria.locator('[data-template-group="ordo"] .slide-pic img')).toHaveCount(10);
      await shot(maria, 'p15-a');
      await card(maria, 'evergreen')
        .getByRole('button', { name: /^Look at/ })
        .click();
      await press(maria, 'Create deck');
      await expect(title(maria)).toHaveValue(/^Evergreen \(\w{3} \d+\)$/);
      await expect(cards(maria)).toHaveCount(6);
      await expect(bar(maria)).toHaveCount(0);
      await shot(maria, 'p15-b');
      await home(maria);
    });

    let romans = '';
    await test.step('P5 Nina makes one from nothing, its bar drawn once', async () => {
      await templates(nina);
      await nina.getByRole('button', { name: 'New template' }).click();
      await expect(nina.locator('.deck-layouts')).toBeVisible();
      await expect(bar(nina)).toContainText('Changes show in decks made from now on');
      romans = openId(nina);
      expect(await statusOf(maria, `presentations/${romans}`)).toBe(404);
      await title(nina).fill('Romans');
      await nina.locator('.deck-layouts-list').getByRole('button', { name: 'Every slide' }).click();
      // The green, by the theme's own window, and then the bar on the master.
      await saved(nina);
      await shot(nina, 'p05-a', nina.locator('.deck-layouts'));
      const t = await deckNow(nina, romans);
      const green = { r: 18, g: 53, b: 36, a: 1 };
      const gold = { r: 201, g: 162, b: 39, a: 1 };
      const light = { r: 243, g: 240, b: 225, a: 1 };
      const { applyDeckLook, lookOf } = await import('../apps/operator/src/views/editor/ops/deckLook.ts');
      const L = await import('../apps/operator/src/views/editor/ops/layouts.ts');
      let q = applyDeckLook(t, { ...lookOf(t), background: green, title: light, body: light });
      q = L.updateLayout(q, 'every', (l) => ({
        ...l,
        slide: {
          ...l.slide,
          objects: [
            ...l.slide.objects,
            {
              id: 'bar',
              type: 'shape',
              shape: 'rect',
              box: { x: 0, y: 0, w: 60, h: 1080, rotation: 0 },
              fill: gold,
              opacity: 1,
              radius: 0,
            },
          ],
        },
      }));
      await nina.goto(`${DECKS}/#/templates`);
      await ask(nina, 'PUT', `presentations/${romans}`, q);
      await choose(nina, romans, 'Edit template');
      await bar(nina).getByRole('button', { name: 'Edit layouts' }).click();
      // A layout of her own, with a box that asks for what she wrote.
      await nina.locator('.deck-layouts-list').getByRole('button', { name: 'Section' }).click();
      await nina.getByRole('button', { name: 'Copy layout' }).click();
      await nina.getByLabel('Layout name').fill('One number');
      await nina.getByRole('button', { name: 'Add placeholder' }).click();
      await nina.getByLabel('Prompt').fill('What it counts');
      // Out of the way of the title.
      await click(nina, 1300, 620);
      for (let i = 0; i < 29; i++) await nina.keyboard.press('Shift+ArrowDown');
      await shot(nina, 'p05-b', nina.locator('.deck-layouts'));
      await nina.locator('.deck-layouts').getByRole('button', { name: 'Done' }).click();
      await nina.getByRole('button', { name: 'New slide' }).first().click();
      await nina.locator('.layout-tile', { hasText: 'Title and points' }).click();
      await expect(cards(nina)).toHaveCount(2);
      await saved(nina);
      await shot(nina, 'p05-c');
      // For everyone now.
      await nina.locator('.gs-share').click();
      await nina
        .locator('[data-share]')
        .getByLabel('Everyone in Decks: what they can do')
        .selectOption('edit');
      await expect(
        nina.locator('[data-share]').getByLabel('Everyone in Decks: what they can do'),
      ).toHaveValue('edit');
      await expect(nina.locator('[data-share]')).toContainText('Can use');
      await shot(nina, 'p05-d');
      await nina.keyboard.press('Escape');
      await expect(bar(nina)).toContainText('Everyone in Decks uses it');
    });

    let sermon = '';
    await test.step('P1 Maria starts Sunday’s sermon from it', async () => {
      await expect(tile(maria, 'Romans')).toBeVisible();
      await shot(maria, 'p01-a', tile(maria, 'Romans'));
      await tile(maria, 'Romans').click();
      await expect(dialog(maria).locator('.slide-pic img')).toHaveCount(2);
      await shot(maria, 'p01-look', dialog(maria));
      await press(maria, 'Create deck');
      await expect(title(maria)).toHaveValue(/^Romans \(\w{3} \d+\)$/);
      await expect(bar(maria)).toHaveCount(0);
      sermon = openId(maria);
      const p = await deckNow(maria, sermon);
      expect(p.meta.fromTemplate!.id).toBe(romans);
      expect(p.meta.template).toBeUndefined();
      await click(maria, 960, 480, 2);
      await maria.keyboard.type('No condemnation');
      await maria.keyboard.press('Escape');
      await saved(maria);
      await shot(maria, 'p01-b');
    });

    await test.step('P2 one more slide has the bar, and asks', async () => {
      await cards(maria).last().click();
      await maria.getByRole('button', { name: 'New slide' }).first().click();
      await shot(maria, 'p02-a', maria.locator('.layout-pop'));
      await maria.locator('.layout-tile', { hasText: 'One number' }).click();
      await expect(cards(maria)).toHaveCount(3);
      await expect(maria.locator('.canvasbox')).toContainText('What it counts');
      await saved(maria);
      await shot(maria, 'p02-b');
      const last = slidesOf(await deckNow(maria, sermon)).at(-1)!;
      expect(last.objects.some((o) => o.type === 'text' && o.prompt === 'What it counts')).toBe(true);
    });

    await test.step('P7 a click on the bar says where it is, and Omar mends it for everyone', async () => {
      await clickMaster(maria, 30);
      await shot(maria, 'p07-a', toast(maria, 'This is on every slide.'));
      await closeMessages(maria);
      await templates(omar);
      await choose(omar, romans, 'Edit template');
      await expect(bar(omar).getByRole('button').first()).toHaveText('Use template');
      await shot(omar, 'p07-b', bar(omar));
      await bar(omar).getByRole('button', { name: 'Edit layouts' }).click();
      await omar.locator('.deck-layouts-list').getByRole('button', { name: 'Every slide' }).click();
      await click(omar, 30, 500);
      await omar.keyboard.press('Shift+ArrowRight');
      await saved(omar);
      const barOf = (p: Presentation) =>
        p.meta
          .layouts!.find((l) => l.id === 'every')!
          .slide.objects.find((o) => o.type === 'shape' && o.box.w === 60)!.box.x;
      await expect.poll(async () => barOf(await deckNow(omar, romans))).toBe(10);
      expect(barOf(await deckNow(maria, sermon))).toBe(0);
    });

    await test.step('P8 Ben wants his own, and the first goes back as it was', async () => {
      const before = await deckNow(ben, romans);
      await templates(ben);
      await choose(ben, romans, 'Edit template');
      await ben.getByRole('button', { name: 'Theme', exact: true }).click();
      await dialog(ben).getByRole('button', { name: 'Advent' }).click();
      await press(ben, 'Use on every slide');
      await expect.poll(async () => (await deckNow(ben, romans)).rev).toBeGreaterThan(before.rev);
      await saved(ben);
      await bar(ben).getByRole('button', { name: 'Save as new template' }).click();
      await dialog(ben).getByLabel('Name').fill('Romans Youth');
      await dialog(ben).getByLabel('Who can use it').selectOption({ label: 'The team Youth' });
      await expect(dialog(ben).getByLabel('Put “Romans” back as it was when you opened it')).toBeChecked();
      await shot(ben, 'p08-a', dialog(ben));
      await press(ben, 'Save template');
      await expect(title(ben)).toHaveValue('Romans Youth');
      const now = await deckNow(ben, romans);
      expect(now.meta.look).toEqual(before.meta.look);
      expect(now.sections).toEqual(before.sections);
      expect(await statusOf(maria, `presentations/${openId(ben)}`)).toBe(404);
      await shot(ben, 'p08-b');
    });

    await test.step('P3 Omar finds one among many, and his deck is where he works', async () => {
      await home(omar);
      await omar.locator('.decks-side button[title="Youth"]').click();
      await strip(omar).locator('[data-all-templates]').click();
      await expect(omar.locator(`[data-template-group="${youth}"]`)).toContainText('Romans Youth');
      await shot(omar, 'p03-a');
      await search(omar).fill('youth');
      await expect(omar.locator(`[data-template-group="${youth}"] .template-card`)).toHaveCount(1);
      await expect(omar.locator('[data-template-group="everyone"]')).toHaveCount(0);
      await shot(omar, 'p03-b');
      const t = omar.locator(`[data-template-group="${youth}"] .template-card`);
      await t.getByRole('button', { name: /^More about/ }).click();
      await omar.getByRole('menuitem', { name: 'Look at the slides' }).click();
      await expect(dialog(omar).locator('.slide-pic img')).toHaveCount(2);
      await shot(omar, 'p03-c', dialog(omar));
      await press(omar, 'Create deck');
      await expect(title(omar)).toHaveValue(/^Romans Youth \(/);
      const { access } = await ask<{
        access: { presentations: Record<string, { owner?: { name: string } }> };
      }>(omar, 'GET', 'library/snapshot');
      expect(access.presentations[openId(omar)]!.owner!.name).toBe('Youth');
      // Among the decks there is none, and the search for decks says so.
      await home(omar);
      await expect(omar.locator(`[data-deck="${romans}"]`)).toHaveCount(0);
      await search(omar).fill('romans');
      await expect(omar.locator('[data-templates-found]')).toContainText('2 templates match');
    });

    let christmas = '';
    await test.step('P4 from a private deck, without what was private', async () => {
      const look = {
        ...DEFAULT_LOOK,
        background: { r: 92, g: 18, b: 38, a: 1 },
        title: { r: 255, g: 255, b: 255, a: 1 },
        body: { r: 247, g: 225, b: 228, a: 1 },
      };
      const deck = await makeDeck(nina, 'Christmas Eve (Dec 24)', [
        {
          ...layoutSlide('title', look, { title: 'Christmas Eve', subtitle: 'Come, let us adore' }),
          notes: 'Ask the Millers',
        },
        layoutSlide('quote', look, { body: 'Fear not', caption: 'Luke 2:10' }),
        { ...layoutSlide('section', look, { title: 'Phone numbers 555-0142' }), hidden: true },
        layoutSlide('section', look, { title: 'Silent night' }),
      ]);
      await nina.goto(`${DECKS}/#/edit/${deck.id}`);
      await expect(title(nina)).toHaveValue('Christmas Eve (Dec 24)');
      await fileMenu(nina, 'File', 'Save as template…');
      await expect(dialog(nina).getByLabel('Name')).toHaveValue('Christmas Eve');
      await expect(dialog(nina).getByLabel(/Keep the speaker notes/)).not.toBeChecked();
      await expect(dialog(nina).getByLabel('Keep the hidden slide')).not.toBeChecked();
      await expect(dialog(nina).locator('.save-template-slides .slide-pic img')).toHaveCount(3);
      await shot(nina, 'p04-a', dialog(nina));
      await press(nina, 'Save template');
      await expect(toast(nina, 'Everyone in Decks can use and edit it')).toBeVisible();
      await shot(nina, 'p04-b', toast(nina, 'is a template'));
      await home(omar);
      await expect(tile(omar, 'Christmas Eve')).toBeVisible();
      christmas = (await tile(omar, 'Christmas Eve').getAttribute('data-starter-template'))!;
      const seen = JSON.stringify([
        await deckNow(omar, christmas),
        await ask(omar, 'GET', `presentations/${christmas}/revisions/1`),
      ]);
      for (const secret of ['Millers', '555-0142']) expect(seen).not.toContain(secret);
      expect(await statusOf(omar, `presentations/${deck.id}`)).toBe(404);
    });

    await test.step('P6 the bar that was pasted goes to the master', async () => {
      const pasted = Array.from({ length: 7 }, (_, i) => {
        const s = layoutSlide(i ? 'points' : 'title', DEFAULT_LOOK, {
          title: i ? `Point ${i}` : 'Gold sidebar',
        });
        return {
          ...s,
          objects: [
            s.objects[0]!,
            {
              id: `bar${i}`,
              type: 'shape' as const,
              shape: 'rect' as const,
              box: { x: 0, y: 0, w: 90, h: 1080, rotation: 0 },
              fill: { r: 201, g: 162, b: 39, a: 1 },
              opacity: 1,
              radius: 0,
            },
            ...s.objects.slice(1),
          ],
        };
      });
      const deck = await makeDeck(nina, 'Gold sidebar', pasted);
      await nina.goto(`${DECKS}/#/edit/${deck.id}`);
      await expect(cards(nina)).toHaveCount(7);
      await closeMessages(nina);
      await fileMenu(nina, 'File', 'Save as template…');
      await expect(nina.locator('[data-pasted]')).toContainText(
        'This is on 7 of 7 slides, but new slides won’t have it',
      );
      await shot(nina, 'p06-a', nina.locator('[data-pasted]'));
      await nina.locator('[data-pasted]').getByRole('button', { name: 'Put it on every slide' }).click();
      await expect(nina.locator('[data-pasted="moved"]')).toBeVisible();
      await press(nina, 'Save template');
      await expect(toast(nina, 'is a template')).toBeVisible();
      await home(omar);
      await tile(omar, 'Gold sidebar').click();
      await press(omar, 'Create deck');
      await expect(cards(omar)).toHaveCount(7);
      await cards(omar).last().click();
      await omar.getByRole('button', { name: 'New slide' }).first().click();
      await omar.locator('.layout-tile', { hasText: 'Title and points' }).click();
      await expect(cards(omar)).toHaveCount(8);
      await clickMaster(omar, 40);
      await shot(omar, 'p06-b');
      // The deck she saved it from is as it was.
      expect(slidesOf(await deckNow(nina, deck.id))[0]!.objects).toHaveLength(4);
    });

    await test.step('P9 somebody wrote into it, and Maria brings it back', async () => {
      const good = await deckNow(maria, christmas);
      const mine = structuredClone(good);
      const t = mine.sections[0]!.slides[0]!.objects.find((o) => o.type === 'text')!;
      if (t.type === 'text') t.text = 'My trip to Kenya';
      await ask(omar, 'PUT', `presentations/${christmas}`, mine);
      await maria.goto(`${DECKS}/#/edit/${christmas}`);
      await expect(bar(maria)).toBeVisible();
      await fileMenu(maria, 'File', 'Version history');
      await expect(dialog(maria)).toContainText('Omar');
      await expect(dialog(maria)).toContainText('Nina');
      await shot(maria, 'p09-a', dialog(maria));
      await ask(maria, 'POST', `presentations/${christmas}/restore/1`);
      await maria.keyboard.press('Escape');
      const now = await deckNow(maria, christmas);
      expect(now.sections).toEqual(good.sections);
      expect(now.meta.template).toBe(true);
    });

    await test.step('P10 to use, but not to change', async () => {
      await templates(nina);
      await choose(nina, christmas, 'Share…');
      await nina
        .locator('[data-share]')
        .getByLabel('Everyone in Decks: what they can do')
        .selectOption('view');
      await shot(nina, 'p10-a', dialog(nina));
      await nina.keyboard.press('Escape');
      await templates(omar);
      await expect(card(omar, christmas)).toContainText('You can use it');
      await menuOf(omar, christmas);
      await expect(omar.getByRole('menuitem', { name: 'Edit template' })).toHaveCount(0);
      await expect(omar.getByRole('menuitem', { name: 'Save as new template…' })).toBeVisible();
      await expect(omar.getByRole('menuitem', { name: 'Delete…' })).toHaveCount(0);
      await shot(omar, 'p10-b', omar.getByRole('menu'));
      await omar.keyboard.press('Escape');
      await omar.goto(`${DECKS}/#/edit/${christmas}`);
      await expect(bar(omar)).toContainText('You can use it, but not change it');
    });

    await test.step('P12 and P13 what the church decides counts for what is new', async () => {
      const shares = await ask<{ shares: unknown }>(nina, 'GET', `presentations/${romans}/shares`);
      const admin = await come('Ruth');
      await admin.goto(`${DECKS}/#/people/sharing`);
      const section = admin.locator('[data-section="new-items"]');
      await section.getByLabel('New templates').selectOption('view');
      await expect(toast(admin, 'Saved for what is made from now on')).toBeVisible();
      await shot(admin, 'p12-a', section);
      await section.getByLabel('New decks').selectOption('edit');
      await expect
        .poll(async () => (await ask<{ newItems: unknown }>(admin, 'GET', 'settings')).newItems)
        .toEqual({
          templates: 'view',
          decks: 'edit',
        });
      expect((await ask<{ shares: unknown }>(nina, 'GET', `presentations/${romans}/shares`)).shares).toEqual(
        shares.shares,
      );
      await home(maria);
      await expect(strip(maria)).toContainText('Everyone in Decks can edit new decks');
      await shot(maria, 'p13-a', strip(maria).locator('.decks-start-note'));
      const open = await makeDeck(maria, 'Open', [layoutSlide('title', DEFAULT_LOOK, { title: 'Open' })]);
      expect(await statusOf(omar, `presentations/${open.id}`)).toBe(200);
      const { id: _i, ...rest } = open;
      const copy = await ask<Presentation>(maria, 'POST', `presentations?copyOf=${open.id}`, rest);
      expect(await statusOf(omar, `presentations/${copy.id}`)).toBe(404);
      await ask(admin, 'PUT', 'new-items', { templates: 'edit', decks: 'mine' });
    });

    await test.step('Ben starts announcements from one in Booth, and they are Booth’s', async () => {
      const booth = await come('Ben', BOOTH);
      await booth.goto(`${BOOTH}/#/library/presentations`);
      await booth.getByRole('button', { name: 'From a template…' }).click();
      await expect(dialog(booth).locator('[data-template]')).toHaveCount(3);
      await shot(booth, 'p16-a', dialog(booth));
      await dialog(booth).locator(`[data-template="${romans}"]`).click();
      await expect(booth).toHaveURL(/#\/edit\//);
      const d = await deckNow(booth, openId(booth));
      expect(d.meta.fromTemplate!.id).toBe(romans);
      await booth.goto(`${BOOTH}/#/library/presentations`);
      await expect(booth.getByText(d.title).first()).toBeVisible();
      await expect(booth.getByText('Gold sidebar')).toHaveCount(0);
    });

    await test.step('P14 another church has it from a file', async () => {
      await templates(nina);
      await menuOf(nina, romans);
      await shot(nina, 'p14-a', nina.getByRole('menu'));
      const [file] = await Promise.all([
        nina.waitForEvent('download'),
        nina.getByRole('menuitem', { name: 'Save as a file (.ordo)…' }).click(),
      ]);
      expect(file.suggestedFilename()).toBe('Romans.ordo');
      const bytes = readFileSync(await file.path());
      const paul = await computer(browser);
      await paul.goto(OTHER);
      await paul.locator('input.pin').fill('246810');
      await paul.getByRole('button', { name: 'OK' }).click();
      await expect(strip(paul)).toBeVisible();
      await paul.goto(`${OTHER}/#/import`);
      await paul
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: 'Romans.ordo', mimeType: 'application/octet-stream', buffer: bytes });
      await expect(dialog(paul)).toContainText('“Romans” is a template');
      await shot(paul, 'p14-b', dialog(paul));
      await press(paul, 'Add to templates');
      await expect(paul.locator('[data-template-group="all"]')).toContainText('Romans');
      await expect(toast(paul, 'not in the file')).toHaveCount(0);
      await shot(paul, 'p14-c');
      await paul
        .locator('[data-template-group="all"] .template-card')
        .getByRole('button', { name: /^Look at/ })
        .click();
      await press(paul, 'Create deck');
      await expect(cards(paul)).toHaveCount(2);
      const d = await deckNow(paul, openId(paul));
      expect(d.meta.layouts!.map((l) => l.name)).toContain('One number');
      expect(JSON.stringify(d)).not.toContain('Nina');
      await clickMaster(paul, 40);
    });

    await test.step('P11 it goes, and the decks made from it stay whole', async () => {
      await templates(nina);
      await choose(nina, romans, 'Delete…');
      await expect(dialog(nina)).toContainText('Nobody can start a deck from it any more');
      await shot(nina, 'p11-a', dialog(nina));
      await press(nina, 'Delete');
      await expect(card(nina, romans)).toHaveCount(0);
      await home(maria);
      await expect(tile(maria, 'Romans')).toHaveCount(0);
      await maria.goto(`${DECKS}/#/edit/${sermon}`);
      await expect(cards(maria)).toHaveCount(3);
      await clickMaster(maria, 30);
      await shot(maria, 'p11-b');
    });
  } finally {
    hub.kill();
    church2.kill();
    await google.close();
  }
});
