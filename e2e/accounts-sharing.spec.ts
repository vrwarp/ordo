import { type Browser, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * The journeys of docs/prd/13-sharing.md, one after another: whoever may edit a deck shares and moves it, and its owner is
 * told and can put it back.
 */
const PORT = portOf('accounts-sharing', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const PIN = '246810';
const who = (name: string) => ({ sub: `sub-${name}`, email: `${name.toLowerCase()}@example.org`, name });
const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };

async function computer(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  // A step that waits for something that is not there says so soon.
  ctx.setDefaultTimeout(15_000);
  return ctx.newPage();
}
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
const makeDeck = (page: Page, title: string, line: string, folderId?: string) =>
  ask<{ id: string }>(page, 'POST', 'presentations', {
    title,
    kind: 'slides',
    meta: { tags: [], look: LOOK },
    ...(folderId ? { folderId } : {}),
    sections: [
      { id: 's', label: '', short: '', slides: [layoutSlide('title', LOOK, { title, subtitle: line })] },
    ],
    arrangements: [],
    archived: false,
  });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });
const place = (page: Page, name: string) =>
  page.locator(`.decks-side button[title="${name}"]:not([data-folder])`);
const inside = (page: Page, folder: string) => page.locator(`button[title="${folder}"][data-folder]`);
const card = (page: Page, id: string) => page.locator(`[data-deck="${id}"]`);
const news = (page: Page) => page.locator('[data-file-news]');
const share = (page: Page) => page.locator('[data-share]');
const press = (page: Page, name: string) =>
  page.getByRole('dialog').last().getByRole('button', { name, exact: true }).click();
async function menu(page: Page, deck: string, item: string | RegExp): Promise<void> {
  await card(page, deck).getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}
async function openShare(page: Page, deck: string): Promise<void> {
  await menu(page, deck, 'Share…');
  await expect(share(page)).toBeVisible();
}
async function close(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(share(page)).toHaveCount(0);
}

test('sharing: whoever may edit a deck shares and moves it, and its owner is told and can put it back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts-sharing', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: who('Ruth').email });
  await hub.start();
  const enter = async (page: Page, name: string, at = DECKS): Promise<void> => {
    google.person = who(name);
    await page.goto(at);
    await page.locator('[data-google]').click();
    await expect(at === DECKS ? search(page) : page.locator('nav.nav')).toBeVisible();
  };
  const come = async (name: string, at?: string): Promise<Page> => {
    const page = await computer(browser);
    await enter(page, name, at);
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
    const [maria, omar, cleo] = [await joins('Maria'), await joins('Omar'), await joins('Cleo')];
    const ben = await joins('Ben', 'prepare');
    const { people } = await ask<{ people: { id: string; name: string }[] }>(ben, 'GET', 'share-targets');
    const person = (name: string) => ({ kind: 'user', id: people.find((p) => p.name === name)!.id });
    const give = (page: Page, path: string, w: object, can: string | null) =>
      ask(page, 'PUT', `${path}/shares`, { with: w, can });

    // Youth can edit Ben's folder, which Booth has; Omar can edit Camp, and Cleo look at it.
    const youth = await ask<{ id: string }>(ben, 'POST', 'teams', {
      name: 'Youth',
      members: [person('Omar').id, person('Cleo').id],
    });
    for (const p of [omar, cleo]) await ask(p, 'POST', `teams/${youth.id}/seen`);
    // Made without the page, which reads its own teams again when it makes one.
    await ben.reload();
    const TEAM = { kind: 'team', id: youth.id };
    const slides = await ask<{ id: string }>(ben, 'POST', 'folders', { name: 'Youth slides' });
    await give(ben, `folders/${slides.id}`, TEAM, 'edit');
    await give(ben, `folders/${slides.id}`, { kind: 'booth' }, 'view');
    const camp = await ask<{ id: string }>(ben, 'POST', 'folders', { name: 'Camp' });
    await give(ben, `folders/${camp.id}`, person('Omar'), 'edit');
    await give(ben, `folders/${camp.id}`, person('Cleo'), 'view');
    const packing = await makeDeck(ben, 'Packing list', 'What to bring', slides.id);
    const games = await makeDeck(omar, 'Autumn games', 'October', slides.id);
    const story = await makeDeck(omar, 'Story night', 'Bring a story');
    await give(omar, `presentations/${story.id}`, TEAM, 'edit');
    await give(omar, `presentations/${story.id}`, person('Cleo'), 'edit');
    const sermon = await makeDeck(maria, 'The Good Samaritan', 'Luke 10');
    await give(maria, `presentations/${sermon.id}`, person('Omar'), 'edit');
    const draft = await makeDeck(maria, 'Easter sermon', 'A draft');
    await give(maria, `presentations/${draft.id}`, person('Omar'), 'view');
    const show = (deck: string) => ({ id: `item-${deck}`, kind: 'presentation', presentationId: deck });
    await ask(ben, 'POST', 'playlists', { name: 'Sunday 10 am', items: [show(games.id)] });

    // S1: Omar can edit Maria's sermon, so he shares it with Cleo himself, and Maria is told on the page that is open.
    await place(omar, 'Shared with me').click();
    await openShare(omar, sermon.id);
    await expect(share(omar).locator('[data-owner-told]')).toContainText('Maria is told');
    await expect(share(omar).getByRole('button', { name: 'Give to someone else…' })).toHaveCount(0);
    const frame = await omar.getByRole('dialog').last().boundingBox();
    await share(omar).getByRole('combobox').first().fill('cle');
    await expect(omar.getByRole('option', { name: /Cleo/ })).toBeVisible();
    expect(await omar.getByRole('dialog').last().boundingBox()).toEqual(frame);
    await omar.getByRole('option', { name: /Cleo/ }).click();
    await expect(share(omar).getByText('Cleo', { exact: true })).toBeVisible();
    await close(omar);
    await expect(news(maria)).toContainText(
      'Omar shared your deck “The Good Samaritan” with Cleo: can view.',
    );

    // S4: what she only lets him look at stays hers to share.
    await openShare(omar, draft.id);
    await expect(share(omar)).toContainText('Whoever can edit this deck in Decks can share it. Ask Maria.');
    await expect(share(omar).getByRole('combobox')).toHaveCount(0);
    await close(omar);

    // S3: Ben sets who has Omar's deck right; what comes from a folder is changed on the folder.
    await place(ben, 'Youth').click();
    await openShare(ben, story.id);
    const cleos = share(ben).getByLabel('Cleo: what they can do');
    await expect(cleos).toHaveValue('edit');
    await cleos.selectOption('view');
    await expect(share(ben).getByLabel('Omar: what they can do')).toHaveCount(0);
    await close(ben);
    await expect(news(omar)).toContainText('is shared with Cleo: can view now.');
    await openShare(ben, games.id);
    await expect(share(ben)).toContainText('Through the folder “Youth slides”');
    await close(ben);

    // S5: he takes Omar's old deck out of the folder, after reading who loses it.
    await inside(ben, 'Youth slides').click();
    await card(ben, games.id).getByRole('button', { name: 'More' }).click();
    await ben.getByRole('menuitem', { name: 'Take out of “Youth slides”' }).click();
    const asked = ben.getByRole('dialog').last();
    await expect(asked).toContainText('goes back to Omar, who is told');
    await expect(asked).toContainText('Who loses access: you, Booth and Youth.');
    await expect(asked).toContainText('1 playlist uses this deck.');
    await press(ben, 'Take it out');
    await expect(card(ben, games.id)).toHaveCount(0);

    // S8: Omar reads what was done, and puts it back with one press.
    const line = news(omar).locator('.banner', { hasText: 'Autumn games' });
    await expect(line).toContainText('Ben took your deck “Autumn games” out of the folder “Youth slides”.');
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveCount(0);
    await expect(card(ben, games.id)).toBeVisible();
    await news(omar).getByRole('button', { name: 'OK' }).click();
    await expect(news(omar)).toHaveCount(0);

    // S7: Cleo can only look at Camp, so it is not offered, and the page says so.
    await place(cleo, 'Youth').click();
    await inside(cleo, 'Youth slides').click();
    await menu(cleo, games.id, 'Move…');
    await expect(cleo.locator('[data-move-closed]')).toContainText('you can only view it: “Camp”');
    await press(cleo, 'Cancel');

    // S6: Omar can edit both folders and moves Ben's deck; Ben still owns it.
    await place(omar, 'Youth').click();
    await inside(omar, 'Youth slides').click();
    await menu(omar, packing.id, 'Move…');
    await omar.getByRole('radio', { name: 'Camp' }).check();
    await expect(omar.locator('[data-move-effect]')).toContainText('Who loses access: Booth, Youth');
    await press(omar, 'Move');
    await expect(card(omar, packing.id)).toHaveCount(0);
    await expect(news(ben)).toContainText('Omar moved your deck “Packing list” to the folder “Camp”.');
    await news(ben).getByRole('button', { name: 'OK' }).click();
    await expect(news(ben)).toHaveCount(0);

    // S2: preparing Sunday, Ben shares Omar's deck with Booth himself.
    await enter(ben, 'Ben', BOOTH);
    await ben.goto(`${BOOTH}/#/playlists`);
    await ben.reload();
    await ben.getByText('Sunday 10 am').first().click();
    await ben.locator('[data-add-to-playlist]').click();
    const own = ben.locator('[data-your-decks]');
    await expect(own).toContainText('Story night from Omar');
    await expect(ben.locator('[data-ask-owner]')).toHaveCount(0);
    await own.getByRole('button', { name: 'Share “Story night” with Booth and add it' }).click();
    await expect(own).not.toContainText('Story night');
    await expect(ben.getByText('Story night').first()).toBeVisible();
    await expect(news(omar)).toContainText('Ben shared your deck “Story night” with Booth: can edit.');

    // S9: Omar went too far. Maria ends it, and lets him only look from now on.
    await give(omar, `presentations/${sermon.id}`, { kind: 'everyone' }, 'edit');
    const far = news(maria).locator('.banner', { hasText: 'everyone in Decks' });
    await expect(far).toContainText('Omar shared your deck “The Good Samaritan” with everyone in Decks');
    await far.getByRole('button', { name: 'See who has it' }).click();
    await share(maria).getByLabel('Everyone in Decks: what they can do').selectOption('none');
    await share(maria).getByLabel('Omar: what they can do').selectOption('view');
    await expect(share(maria).getByLabel('Omar: what they can do')).toHaveValue('view');
    await close(maria);
    await expect(far).toHaveCount(0);
    await place(omar, 'Shared with me').click();
    await openShare(omar, sermon.id);
    await expect(share(omar)).toContainText('Ask Maria.');
    await close(omar);

    // S10: Ruth finds each change, and who made it, and no deck's name.
    await enter(ruth, 'Ruth');
    await ruth.goto(`${DECKS}/#/people/history`);
    await expect(ruth.getByText(/Ben moved a deck of Omar: out of its folder/)).toBeVisible();
    await expect(ruth.getByText(/Omar changed who has a deck: Cleo can view/)).toBeVisible();
    await expect(ruth.getByText('Good Samaritan')).toHaveCount(0);

    // S11: a PIN changes what Booth has, and does not share it on or move it.
    const pin = await computer(browser);
    await pin.goto(BOOTH);
    await pin.locator('[data-use-pin]').click();
    await pin.locator('input.pin').fill(PIN);
    await pin.getByRole('button', { name: 'OK' }).click();
    await expect(pin.locator('nav.nav')).toBeVisible();
    await pin.goto(`${BOOTH}/#/library`);
    await expect(pin.getByText('Story night').first()).toBeVisible();
    await pin.getByText('Story night').first().click();
    const denied = await pin.evaluate(
      async ({ deck, id }) =>
        (
          await fetch(`/api/v1/presentations/${deck}/shares`, {
            method: 'PUT',
            headers: { 'x-ordo': '1', 'x-ordo-app': 'booth', 'content-type': 'application/json' },
            body: JSON.stringify({ with: { kind: 'user', id }, can: 'view' }),
          })
        ).status,
      { deck: story.id, id: person('Maria').id },
    );
    expect(denied).toBe(403);
  } finally {
    hub.kill();
    await google.close();
  }
});

test('a deck to look at only says so while the connection is away, and nothing of changes', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const google = await startPretendGoogle(portOf('accounts-sharing', 1));
  const hub = HubProcess.fresh(PORT);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: who('Ruth').email });
  await hub.start();
  try {
    const enter = async (name: string): Promise<Page> => {
      const page = await computer(browser);
      google.person = who(name);
      await page.goto(DECKS);
      await page.locator('[data-google]').click();
      await expect(search(page)).toBeVisible();
      return page;
    };
    const ruth = await enter('Ruth');
    await ask(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: who('Cleo').email,
      decks: true,
      booth: 'none',
      admin: false,
      teams: [],
    });
    const cleo = await enter('Cleo');
    const deck = await makeDeck(ruth, 'The Good Samaritan', 'Luke 10');
    const { people } = await ask<{ people: { id: string; name: string }[] }>(ruth, 'GET', 'share-targets');
    await ask(ruth, 'PUT', `presentations/${deck.id}/shares`, {
      with: { kind: 'user', id: people.find((p) => p.name === 'Cleo')!.id },
      can: 'view',
    });
    await cleo.goto(`${DECKS}/#/edit/${deck.id}`);
    const line = cleo.locator('.hub-said').first();
    await expect(line).toHaveText('View only');

    const gone = new Promise((r) => hub.proc!.once('exit', r));
    hub.proc!.kill('SIGTERM');
    await gone;
    hub.kill();
    await expect(line).toContainText('View only · Offline', { timeout: 25_000 });
    await line.getByRole('button', { name: 'Offline: what this means' }).click();
    const why = cleo.getByRole('dialog', { name: 'You’re offline' });
    await expect(why).toContainText('You see it as it was when you were last connected.');
    await expect(why).not.toContainText(/your (latest )?changes|saved|keep editing/i);
    if (process.env.ORDO_SHOTS)
      await cleo.screenshot({ path: `${process.env.ORDO_SHOTS}/view-only-offline.png` });
    await cleo.keyboard.press('Escape');
    await hub.start();
    await expect(line).toHaveText('View only', { timeout: 40_000 });
  } finally {
    hub.kill();
    await google.close();
  }
});
