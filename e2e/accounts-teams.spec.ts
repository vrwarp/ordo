import { type Browser, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** The journeys of docs/prd/12-teams.md, one after another: who makes a team, looks after it, and what Booth gets of it. */
const PORT = portOf('accounts-teams', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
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
const team = (page: Page) => page.locator('[data-team-window]');
const member = (page: Page, name: string) => page.locator(`[data-member="${name}"]`);
const press = (page: Page, name: string) =>
  page.getByRole('dialog').last().getByRole('button', { name, exact: true }).click();
async function find(page: Page, typed: string, pick?: string): Promise<void> {
  const box = page.getByLabel('Add people by name');
  await box.fill(typed);
  if (pick) await page.getByRole('dialog').last().getByRole('option', { name: pick }).click();
}
async function openTeam(page: Page, name: string): Promise<void> {
  await place(page, name).click();
  await page.locator('[data-team-people]').click();
  await expect(team(page)).toBeVisible();
}
async function more(page: Page, name: string, item: string): Promise<void> {
  await member(page, name).getByRole('button', { name: 'more' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('teams: made by anyone, looked after by their managers, and what Booth gets of them', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const google = await startPretendGoogle(portOf('accounts-teams', 1));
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
    const joins = async (name: string, booth = 'none', teams: string[] = []): Promise<Page> => {
      await ask(ruth, 'POST', 'invitations', {
        kind: 'address',
        email: who(name).email,
        decks: true,
        booth,
        admin: false,
        teams,
      });
      return come(name);
    };
    const maria = await joins('Maria');
    const ben = await joins('Ben', 'prepare');
    const omar = await joins('Omar');

    // Ben's team, with a folder and a deck.
    const people = await ask<{ people: { id: string; name: string }[] }>(ben, 'GET', 'share-targets');
    const youth = await ask<{ id: string }>(ben, 'POST', 'teams', {
      name: 'Youth',
      members: people.people.filter((p) => ['Maria', 'Ann', 'Luis'].includes(p.name)).map((p) => p.id),
    });
    const folder = await ask<{ id: string }>(ben, 'POST', 'folders', { name: 'Youth slides' });
    const toTeam = { with: { kind: 'team', id: youth.id }, can: 'edit' };
    await ask(ben, 'PUT', `folders/${folder.id}/shares`, toTeam);
    await makeDeck(ben, 'Youth night', 'Friday, 7 pm', folder.id);
    await ask(maria, 'POST', `teams/${youth.id}/seen`);
    await ben.reload();
    await maria.reload();

    // Going from one place to another does not move what is under "Start a new deck".
    const sideTop = async () => (await ben.locator('.decks-side').boundingBox())!.y;
    await place(ben, 'Shared with me').click();
    await expect(ben.getByText('New decks go to My decks.')).toBeVisible();
    const top = await sideTop();
    await place(ben, 'My decks').click();
    await expect(ben.getByText('Pick a starting point.')).toBeVisible();
    expect(await sideTop()).toBe(top);
    const old = await makeDeck(ben, 'Old deck', 'Put away');
    await ask(ben, 'PUT', `presentations/${old.id}`, { ...old, archived: true });
    await place(ben, 'Archived').click();
    await expect(ben.getByRole('heading', { name: 'Archived' })).toBeVisible();
    expect(await sideTop()).toBe(top);
    await place(ben, 'My decks').click();

    // T1: Maria starts a team, with no admin. A name that is taken says whose it is.
    await maria.getByRole('button', { name: 'New team…' }).click();
    await maria.getByLabel('Name', { exact: true }).fill('youth');
    await press(maria, 'Make the team');
    await expect(maria.getByRole('alert')).toContainText('Ben can add people to it');
    await maria.getByLabel('Name', { exact: true }).fill('Easter play');
    await expect(maria.getByRole('alert')).toHaveCount(0);
    // The names that are found lie over the window: it neither grows nor moves.
    const frame = await maria.getByRole('dialog').last().boundingBox();
    await find(maria, 'om');
    await expect(maria.getByRole('option', { name: 'Omar' })).toBeVisible();
    expect(await maria.getByRole('dialog').last().boundingBox()).toEqual(frame);
    await find(maria, 'om', 'Omar');
    await press(maria, 'Make the team');
    await expect(maria.getByRole('heading', { name: 'Easter play', exact: true })).toBeVisible();

    // T9: Omar is told, on the page that is open.
    const news = omar.locator('[data-team-news]');
    await expect(news).toContainText('Maria added you to the team Easter play');
    await news.getByRole('button', { name: 'OK' }).click();
    await expect(news).toHaveCount(0);

    // T5: he shares with a team he is not in, and sees how many and whom to ask, and no other name.
    const story = await makeDeck(omar, 'Story night', 'Bring a story');
    await omar.locator(`[data-deck="${story.id}"]`).getByRole('button', { name: 'More' }).click();
    await omar.getByRole('menuitem', { name: 'Share…' }).click();
    const share = omar.locator('[data-share]');
    await share.getByRole('combobox').first().fill('you');
    const option = omar.getByRole('option', { name: /Youth/ });
    await expect(option).toContainText(/\d people, managed by Ben/);
    await expect(option).not.toContainText('Maria');
    await option.click();
    await expect(share.getByText('Youth', { exact: true })).toBeVisible();
    await omar.keyboard.press('Escape');
    await expect(share).toHaveCount(0);

    // T4: everyone in it sees who is, and changes nothing.
    await openTeam(maria, 'Youth');
    await expect(member(maria, 'Ben')).toContainText('Manager');
    await expect(maria.getByLabel('Add people by name')).toHaveCount(0);
    await press(maria, 'Done');

    // T2: Ben adds Omar, and is told what that gives before.
    await openTeam(ben, 'Youth');
    await find(ben, 'om');
    await find(ben, 'om', 'Omar');
    await expect(ben.locator('[data-team-adding]')).toContainText('1 folder');
    await press(ben, 'Add Omar');
    await expect(member(ben, 'Omar')).toBeVisible();
    await expect(place(omar, 'Youth')).toBeVisible();
    await omar.locator('[data-team-news]').getByRole('button', { name: 'OK' }).click();

    // T3: Cleo is not in Ordo: who can invite is named, and the invitation brings the team.
    await find(ben, 'Cleo');
    await expect(team(ben)).toContainText('Ruth can invite them.');
    await ben.getByLabel('Add people by name').fill('');
    const cleo = await joins('Cleo', 'none', [youth.id]);
    await expect(place(cleo, 'Youth')).toBeVisible();

    // T10: the team's folder goes to Booth too; whoever puts a deck in it is told.
    await press(ben, 'Done');
    await ask(ben, 'PUT', `folders/${folder.id}/shares`, { with: { kind: 'booth' }, can: 'view' });
    await place(ben, 'My decks').click();
    await inside(ben, 'Youth slides').click();
    await ben.getByRole('button', { name: 'Share…', exact: true }).click();
    await expect(ben.locator('[data-booth-too]')).toContainText('what Youth can change');
    await ben.keyboard.press('Escape');
    await place(omar, 'Youth').click();
    await inside(omar, 'Youth slides').click();
    await expect(omar.getByText('and so can Booth')).toBeVisible();

    // T11: in Booth, Ben sees the deck the team has and Booth does not, and whose it is.
    await enter(ben, 'Ben', BOOTH);
    await ask(ben, 'POST', 'playlists', { name: 'Sunday 10 am', items: [] });
    await ben.goto(`${BOOTH}/#/playlists`);
    await ben.reload();
    await ben.getByText('Sunday 10 am').first().click();
    await ben.locator('[data-add-to-playlist]').click();
    const asks = ben.locator('[data-ask-owner]');
    await expect(asks).toContainText('Story night');
    await expect(asks).toContainText('Ask Omar to share it with Booth');

    // T7: the only manager cannot leave; another one is named, and then he can step down.
    await ben.goto(DECKS);
    await openTeam(ben, 'Youth');
    await press(ben, 'Leave the team…');
    await expect(ben.getByText('You are the only manager of this team.')).toBeVisible();
    await more(ben, 'Maria', 'Make a manager');
    await expect(member(ben, 'Maria')).toContainText('Manager');
    await expect(maria.locator('[data-team-news]')).toContainText('Ben made you a manager of Youth');
    await maria.locator('[data-team-news]').getByRole('button', { name: 'OK' }).click();
    await more(ben, 'Ben', 'Step down as manager');
    await expect(member(ben, 'Ben')).not.toContainText('Manager');
    await expect(ben.getByLabel('Add people by name')).toHaveCount(0);

    // T6: Maria removes Omar: the team's files go from his page at once, his own stay.
    await openTeam(maria, 'Youth');
    await more(maria, 'Omar', 'Remove from the team…');
    await expect(maria.getByRole('dialog').last()).toContainText('stay theirs');
    await press(maria, 'Remove');
    await expect(member(maria, 'Omar')).toHaveCount(0);
    await expect(place(omar, 'Youth')).toHaveCount(0);
    await place(omar, 'My decks').click();
    await expect(omar.locator(`[data-deck="${story.id}"]`)).toBeVisible();

    // T7: she is suspended, and Ruth, the admin, sees a team without a manager.
    const all = await ask<{ id: string; name: string }[]>(ruth, 'GET', 'people');
    const maria1 = all.find((p) => p.name === 'Maria')!.id;
    await ask(ruth, 'PUT', `people/${maria1}`, { state: 'suspended' });
    await ruth.goto(`${BOOTH}/#/settings/teams`);
    const none = ruth.locator('[data-no-manager]');
    // Both of the teams she managed alone.
    await expect(none).toHaveCount(2);
    await ask(ruth, 'PUT', `people/${maria1}`, { state: 'active' });

    // T8: a manager ends a team; what was shared with it stays with whoever has it.
    await enter(maria, 'Maria');
    await openTeam(maria, 'Youth');
    await press(maria, 'Delete the team…');
    await press(maria, 'Delete the team');
    await expect(place(maria, 'Youth')).toHaveCount(0);
    await ben.goto(DECKS);
    await expect(inside(ben, 'Youth slides')).toBeVisible();
  } finally {
    hub.kill();
    await google.close();
  }
});
