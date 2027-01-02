import { mkdirSync } from 'node:fs';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * The journeys of docs/prd/14-team-decks.md, D1 to D12, one after another: decks that belong to a team, Move, Share and the
 * trash. ORDO_WALKTHROUGH=<folder> also keeps a picture of each step, for a page that shows them.
 */
const PORT = portOf('team-decks', 0);
const BOOTH = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
const PIN = '246810';
const SHOTS = process.env.ORDO_WALKTHROUGH;
const who = (name: string) => ({ sub: `sub-${name}`, email: `${name.toLowerCase()}@example.org`, name });

async function computer(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...(SHOTS ? { deviceScaleFactor: 2 } : {}),
  });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  // A step that waits for something that is not there says so soon.
  ctx.setDefaultTimeout(15_000);
  return ctx.newPage();
}
/** A picture of a step, with what it is about outlined. */
async function shot(page: Page, name: string, about?: Locator): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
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
let made = 0;
/** `to`: a folder's id, or `place=<team>`. */
const makeDeck = (page: Page, title: string, line: string, to = '') => {
  const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS[made++ % LOOK_PRESETS.length]!.look };
  const place = to.startsWith('place=');
  return ask<{ id: string }>(page, 'POST', `presentations${place ? `?${to}` : ''}`, {
    title,
    kind: 'slides',
    meta: { tags: [], look: LOOK },
    ...(to && !place ? { folderId: to } : {}),
    sections: [
      { id: 's', label: '', short: '', slides: [layoutSlide('title', LOOK, { title, subtitle: line })] },
    ],
    arrangements: [],
    archived: false,
  });
};
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });
const place = (page: Page, name: string) =>
  page.locator(`.decks-side button[title="${name}"]:not([data-folder])`);
const inside = (page: Page, folder: string) =>
  page.locator(`.decks-side button[title="${folder}"][data-folder]`);
const card = (page: Page, id: string) => page.locator(`[data-deck="${id}"]`);
const lent = (page: Page) => page.locator('[data-lent]');
const news = (page: Page) => page.locator('[data-file-news]');
const effect = (page: Page) => page.locator('[data-move-effect]');
const dialog = (page: Page) => page.getByRole('dialog').last();
const trashed = (page: Page, name: string) => page.locator(`[data-trashed="${name}"]`);
const press = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true }).click();
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text });
/** Messages that were read, and may lie over a card. */
async function closeMessages(page: Page): Promise<void> {
  for (const t of await page.locator('.toast button[aria-label="Close message"]').all())
    await t.click({ timeout: 1000 }).catch(() => undefined);
}
async function more(page: Page, id: string): Promise<void> {
  await closeMessages(page);
  await card(page, id).getByRole('button', { name: 'More' }).click();
}
async function menu(page: Page, id: string, item: string): Promise<void> {
  await more(page, id);
  await page.getByRole('menuitem', { name: item }).click();
}

test('team decks: they live with a team or with Booth, are moved, shared, deleted and restored', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const google = await startPretendGoogle(portOf('team-decks', 1));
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
    // ---- The church: Ruth is the admin, Ben has Booth and leads Youth, Omar and Maria have Decks.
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
    const maria = await joins('Maria');
    const omar = await joins('Omar');
    const ben = await joins('Ben', 'prepare');
    const { people } = await ask<{ people: { id: string; name: string }[] }>(ben, 'GET', 'share-targets');
    const id = (name: string) => people.find((p) => p.name === name)!.id;
    const team = async (page: Page, name: string, members: string[]) =>
      (await ask<{ id: string }>(page, 'POST', 'teams', { name, members: members.map(id) })).id;
    const youth = await team(ben, 'Youth', ['Omar']);
    const camp = await team(ben, 'Camp', ['Omar', 'Maria']);
    const play = await team(maria, 'Easter play', ['Omar']);
    await ask(maria, 'POST', `teams/${camp}/seen`);
    for (const t of [youth, camp, play]) await ask(omar, 'POST', `teams/${t}/seen`);
    const welcome = await makeDeck(ben, 'Welcome', 'Sunday, 10 am', 'place=booth');
    const lastSunday = await makeDeck(ben, 'The lost son', 'Luke 15', 'place=booth');
    const packing = await makeDeck(ben, 'Packing list', 'What to bring', `place=${youth}`);
    const quiz = await makeDeck(ben, 'Bible quiz', 'Four teams, ten questions', `place=${youth}`);
    const photos = await makeDeck(ben, 'Photos of the trip', 'Not for everyone', `place=${youth}`);
    const sermon = await makeDeck(maria, 'The Good Samaritan', 'Luke 10');
    const games = await makeDeck(omar, 'Games night', 'Friday, 7 pm');
    for (const p of [ben, omar, maria]) await p.reload();

    await test.step('D1 the deck of last Sunday is in Booth, and says so', async () => {
      await expect(ben.locator('.decks-side h3')).toHaveText('Teams');
      await place(ben, 'Booth').click();
      await expect(card(ben, lastSunday.id)).toBeVisible();
      // On Booth's own page every deck is Booth's; from a search each says where it lives.
      await expect(card(ben, lastSunday.id)).not.toContainText('From Booth');
      await shot(ben, 'd01-a', place(ben, 'Booth'));
      await search(ben).fill('lost');
      await expect(card(ben, lastSunday.id)).toContainText('From Booth');
      await shot(ben, 'd01-b', card(ben, lastSunday.id));
      await search(ben).fill('');
      // Who that is: whoever has Booth, and the PIN.
      await ben.locator('[data-team-people]').click();
      await expect(ben.locator('[data-booth-window]')).toContainText('Anyone with the booth PIN');
      await expect(ben.locator('[data-member="Ruth"]')).toContainText('Admin');
      await shot(ben, 'd01-c');
      await press(ben, 'Done');
      await expect(omar.locator('.decks-side button[title="Booth"]')).toHaveCount(0);
    });

    await test.step('D2 Maria shares her sermon with Booth, and it stays hers', async () => {
      await menu(maria, sermon.id, 'Share…');
      const share = maria.locator('[data-share]');
      await share.getByLabel('Booth: what they can do').selectOption('edit');
      await expect(share.getByLabel('Booth: what they can do')).toHaveValue('edit');
      await shot(maria, 'd02-a');
      await maria.keyboard.press('Escape');
      await expect(lent(ben)).toContainText('The Good Samaritan');
      await expect(card(ben, sermon.id)).toContainText('From Maria');
      await lent(ben).scrollIntoViewIfNeeded();
      await shot(ben, 'd02-b', lent(ben));
      await more(ben, sermon.id);
      await expect(ben.getByRole('menuitem', { name: 'Stop sharing with Booth' })).toBeVisible();
      await expect(ben.getByRole('menuitem', { name: /^(Delete|Archive|Move to Booth)/ })).toHaveCount(0);
      await shot(ben, 'd02-c', ben.getByRole('menu'));
      await ben.keyboard.press('Escape');
    });

    await test.step('D3 a deck made on the page of a team is the team’s', async () => {
      await place(omar, 'Youth').click();
      await expect(omar.getByText('New decks belong to Youth')).toBeVisible();
      await shot(omar, 'd03-a', omar.getByText('New decks belong to Youth'));
      await omar.locator('.decks-start button').first().click();
      await expect(omar).toHaveURL(/#\/edit/);
      // One left as it was made would not be kept.
      await omar.getByLabel('Deck title').fill('Draft for Youth');
      await expect(omar.getByRole('button', { name: 'Saved' })).toBeVisible();
      await omar.goto(`${DECKS}/#/`);
      await place(ben, 'Youth').click();
      await expect(ben.locator('[data-deck]')).toHaveCount(4);
      await shot(ben, 'd03-b');
      const all = await ask<{ id: string; title: string }[]>(omar, 'GET', 'presentations');
      const blank = all.find((p) => ![packing.id, quiz.id, photos.id, games.id].includes(p.id))!;
      await ask(omar, 'DELETE', `presentations/${blank.id}`);
    });

    await test.step('D4 Omar gives his draft to the team, by mistake to the wrong one first', async () => {
      await place(omar, 'My decks').click();
      await menu(omar, games.id, 'Move…');
      await omar.getByRole('radio', { name: 'Camp', exact: true }).check();
      await expect(effect(omar)).toContainText('Camp will own this.');
      await press(omar, 'Move');
      await expect(card(omar, games.id)).toHaveCount(0);
      const said = toast(omar, 'is in Camp now');
      await shot(omar, 'd04-a', said);
      await said.getByRole('button', { name: 'Undo' }).click();
      await expect(card(omar, games.id)).toBeVisible();
      await menu(omar, games.id, 'Move…');
      await omar.getByRole('radio', { name: 'Youth', exact: true }).check();
      await expect(effect(omar)).toContainText(
        'Youth will own this. You can still edit it, but not move it out again.',
      );
      await shot(omar, 'd04-b', effect(omar));
      await press(omar, 'Move');
      await place(omar, 'Youth').click();
      await expect(card(omar, games.id)).toBeVisible();
      await shot(omar, 'd04-c', card(omar, games.id));
    });

    let term = '';
    await test.step('D5 Omar sorts the team’s decks into folders', async () => {
      await omar.getByRole('button', { name: 'New folder' }).click();
      await dialog(omar).getByLabel('Name').fill('Autumn');
      await expect(dialog(omar)).toContainText('The folder will be Youth’s');
      await dialog(omar)
        .getByRole('button', { name: /Make|Create/ })
        .click();
      await expect(inside(omar, 'Autumn')).toBeVisible();
      term = (await inside(omar, 'Autumn').getAttribute('data-folder'))!;
      await place(omar, 'Youth').click();
      // Ben made this one; it is the team's, so anyone in it may sort it.
      await menu(omar, quiz.id, 'Move…');
      await omar.getByRole('radio', { name: 'Autumn' }).check();
      await expect(effect(omar)).toContainText('Nobody gains or loses access.');
      await shot(omar, 'd05-a', effect(omar));
      await press(omar, 'Move');
      await expect(card(omar, quiz.id)).toHaveCount(1);
      await inside(ben, 'Autumn').click();
      await expect(card(ben, quiz.id)).toBeVisible();
      await shot(ben, 'd05-b', inside(ben, 'Autumn'));
      await place(ben, 'Youth').click();
    });

    await test.step('D6 a member cannot move it out of the team, and makes a copy', async () => {
      await menu(omar, packing.id, 'Move…');
      await expect(omar.locator('[data-move-stays]')).toContainText('Ben can move it');
      await expect(omar.getByRole('radio', { name: 'Camp', exact: true })).toHaveCount(0);
      await shot(omar, 'd06-a', omar.locator('[data-move-stays]'));
      await press(omar, 'Cancel');
      await menu(omar, packing.id, 'Make a copy');
      await expect(omar).toHaveURL(/#\/edit/);
      const copy = /edit\/([^/?]+)/.exec(omar.url())![1]!;
      await omar.goto(`${DECKS}/#/`);
      await place(omar, 'My decks').click();
      await menu(omar, copy, 'Move…');
      await omar.getByRole('radio', { name: 'Camp', exact: true }).check();
      await press(omar, 'Move');
      await place(omar, 'Camp').click();
      await expect(card(omar, copy)).toBeVisible();
      await shot(omar, 'd06-b', card(omar, copy));
      await place(omar, 'Youth').click();
      await expect(card(omar, packing.id)).toBeVisible();
    });

    await test.step('D7 Omar deletes the wrong deck and restores it into its folder', async () => {
      await menu(omar, quiz.id, 'Delete…');
      await expect(dialog(omar)).toContainText(
        'It goes to the trash for 30 days. Anyone in Youth can restore it.',
      );
      await shot(omar, 'd07-a', dialog(omar));
      await press(omar, 'Delete');
      await expect(card(omar, quiz.id)).toHaveCount(0);
      await place(omar, 'Trash').click();
      await expect(trashed(omar, 'Bible quiz')).toContainText('Youth');
      await expect(trashed(omar, 'Bible quiz').getByRole('button', { name: /for good/ })).toHaveCount(0);
      await shot(omar, 'd07-b', trashed(omar, 'Bible quiz'));
      await trashed(omar, 'Bible quiz').getByRole('button', { name: 'Restore' }).click();
      await expect(trashed(omar, 'Bible quiz')).toHaveCount(0);
      await place(omar, 'Youth').click();
      await inside(omar, 'Autumn').click();
      await expect(card(omar, quiz.id)).toBeVisible();
      await shot(omar, 'd07-c', card(omar, quiz.id));
    });

    await test.step('D8 on the booth computer a deck of today’s playlist is deleted, and restored there', async () => {
      const show = (deck: string) => ({ id: `item-${deck}`, kind: 'presentation', presentationId: deck });
      await ask(ruth, 'POST', 'playlists', {
        name: 'Sunday 10 am',
        items: [show(welcome.id), show(lastSunday.id)],
      });
      const vic = await computer(browser);
      await vic.goto(BOOTH);
      await vic.locator('[data-use-pin]').click();
      await vic.locator('input.pin').fill(PIN);
      await vic.getByRole('button', { name: 'OK' }).click();
      await expect(vic.locator('nav.nav')).toBeVisible();
      await vic.goto(`${BOOTH}/#/library`);
      await vic.getByText('Welcome').first().click({ button: 'right' });
      await vic.getByRole('menuitem', { name: /^Delete/ }).click();
      await expect(dialog(vic)).toContainText('It is in “Sunday 10 am”.');
      await shot(vic, 'd08-a', dialog(vic));
      await press(vic, 'Delete');
      await expect(toast(vic, 'is in the trash for 30 days')).toBeVisible();
      await vic.goto(`${BOOTH}/#/playlists`);
      await vic.getByText('Sunday 10 am').first().click();
      await expect(vic.getByText('In the trash').first()).toBeVisible();
      await shot(vic, 'd08-b', vic.getByText('In the trash'));
      await vic.getByText('In the trash').first().click();
      await vic.locator('[data-restore-deck]').click();
      await expect(vic.getByText('In the trash')).toHaveCount(0);
      await expect(vic.getByText('Welcome').first()).toBeVisible();
      await shot(vic, 'd08-c');
    });

    await test.step('D9 only a manager empties the trash', async () => {
      await menu(ben, photos.id, 'Delete…');
      await press(ben, 'Delete');
      await place(omar, 'Trash').click();
      await expect(trashed(omar, 'Photos of the trip')).toBeVisible();
      await expect(trashed(omar, 'Photos of the trip').getByRole('button')).toHaveCount(1);
      await place(ben, 'Trash').click();
      const line = trashed(ben, 'Photos of the trip');
      await shot(ben, 'd09-a', line);
      await line.getByRole('button', { name: 'Delete for good…' }).click();
      await expect(dialog(ben)).toContainText('Nobody can restore it after this.');
      await shot(ben, 'd09-b', dialog(ben));
      await press(ben, 'Delete for good');
      await expect(line).toHaveCount(0);
      await place(omar, 'Youth').click();
      await place(omar, 'Trash').click();
      await expect(trashed(omar, 'Photos of the trip')).toHaveCount(0);
    });

    await test.step('D11 Ben’s folder becomes the team’s; what is Omar’s in it stays his', async () => {
      const old = await ask<{ id: string }>(ben, 'POST', 'folders', { name: 'Youth slides' });
      await ask(ben, 'PUT', `folders/${old.id}/shares`, { with: { kind: 'team', id: youth }, can: 'edit' });
      await makeDeck(ben, 'House rules', 'Be kind', old.id);
      const rally = await makeDeck(omar, 'Bike rally', 'Bring a helmet', old.id);
      await ask(ben, 'PUT', `folders/${old.id}/shares`, {
        with: { kind: 'user', id: id('Omar') },
        can: 'edit',
      });
      await place(ben, 'My decks').click();
      await inside(ben, 'Youth slides').click();
      await expect(card(ben, rally.id)).toContainText('From Omar');
      await closeMessages(ben);
      await shot(ben, 'd11-a', card(ben, rally.id));
      await ben.locator('.decks-folder-more button').first().click();
      await ben.getByRole('menuitem', { name: 'Move…' }).click();
      await ben.getByRole('radio', { name: 'Youth', exact: true }).check();
      await expect(effect(ben)).toContainText('1 item in it is somebody else’s');
      await shot(ben, 'd11-b', effect(ben));
      await press(ben, 'Move');
      await place(omar, 'My decks').click();
      await expect(card(omar, rally.id)).toBeVisible();
      await expect(news(omar)).toContainText('Bike rally');
      await shot(omar, 'd11-c', news(omar));
      await news(omar).getByRole('button', { name: 'Move it to Youth too' }).click();
      await place(omar, 'Youth').click();
      await expect(card(omar, rally.id)).toBeVisible();
    });

    await test.step('D12 Maria ends the team of the play, and Ruth brings it back', async () => {
      const script = await makeDeck(maria, 'Script of the play', 'Act one', `place=${play}`);
      await makeDeck(maria, 'Costumes', 'Who wears what', `place=${play}`);
      await place(maria, 'Easter play').click();
      await expect(card(maria, script.id)).toBeVisible();
      await maria.locator('[data-team-people]').click();
      await press(maria, 'Delete the team…');
      await expect(maria.locator('[data-team-ending]')).toContainText('Easter play has 2 decks');
      await expect(maria.getByRole('radio', { name: 'To Camp' })).toBeVisible();
      await shot(maria, 'd12-a', maria.locator('[data-team-ending]'));
      await press(maria, 'Delete the team');
      await expect(place(maria, 'Easter play')).toHaveCount(0);
      await enter(ruth, 'Ruth');
      await place(ruth, 'Trash').click();
      await expect(trashed(ruth, 'Easter play')).toContainText('Team with 2 decks');
      await shot(ruth, 'd12-b', trashed(ruth, 'Easter play'));
      await trashed(ruth, 'Easter play').getByRole('button', { name: 'Restore' }).click();
      await expect(place(maria, 'Easter play')).toBeVisible();
      await place(maria, 'Easter play').click();
      await expect(card(maria, script.id)).toBeVisible();
      await shot(maria, 'd12-c', place(maria, 'Easter play'));
    });

    await test.step('D10 Omar leaves, and what he made for the team stays', async () => {
      const own = await makeDeck(omar, 'Notes to myself', 'Only mine');
      await ruth.goto(`${DECKS}/#/people`);
      await expect(ruth.getByText('Omar').first()).toBeVisible();
      const { files } = (await ask<{ id: string; files: number }[]>(ruth, 'GET', 'people')).find(
        (p) => p.id === id('Omar'),
      )!;
      expect(files).toBe(1);
      await ask(ruth, 'POST', `people/${id('Omar')}/hand-over`, { to: id('Ben') });
      await ask(ruth, 'DELETE', `people/${id('Omar')}`);
      await place(ben, 'Youth').click();
      await expect(card(ben, games.id)).toBeVisible();
      await expect(inside(ben, 'Autumn')).toBeVisible();
      await closeMessages(ben);
      await card(ben, games.id).scrollIntoViewIfNeeded();
      await shot(ben, 'd10-a', card(ben, games.id));
      await place(ben, 'My decks').click();
      await expect(card(ben, own.id)).toBeVisible();
      expect(term).toBeTruthy();
    });
  } finally {
    hub.kill();
    await google.close();
  }
});
