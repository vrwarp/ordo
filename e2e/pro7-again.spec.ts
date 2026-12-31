import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import {
  type Pro7Doc,
  type Pro7Folder,
  type Pro7List,
  proPlaylist,
} from '../packages/importers/src/pro7-file.test-util.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { apiIn, openBooth } from './roomshelpers.ts';

closeContextsAfterEach(test);

/*
 * ProPresenter files imported again while ordo is in use, and playlists in folders: the journeys J1 to J14 of design/40
 * §3 (J11, on a phone, is phone/playlist-folders.spec.ts). What a service shows is read from the stage screen. The songs
 * are in the public domain and the playlists are made up. SHOTS=<folder> keeps the pictures of the walkthrough.
 */

const FILE = 'input[type=file][accept*=".proplaylist"]';
type Item = { id: string; kind: string; presentationId?: string; [k: string]: unknown };
type Playlist = {
  id: string;
  name: string;
  serviceDate?: string;
  folderId?: string;
  items: Item[];
  rev: number;
};
type Deck = {
  id: string;
  title: string;
  arrangements: { id: string; name: string; sectionIds: string[] }[];
  sections: { id: string; label: string; slides: { id: string }[] }[];
};

const GRACE: Pro7Doc = {
  id: 'GRACE',
  title: 'Amazing Grace',
  sections: {
    'Verse 1': ['Amazing grace! How sweet the sound\nThat saved a wretch like me!'],
    'Verse 2': ['’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;'],
    'Verse 3': ['The Lord has promised good to me,\nHis word my hope secures;'],
  },
  arrangements: { Default: ['Verse 1', 'Verse 2', 'Verse 1', 'Verse 3'] },
};
const FOUNT: Pro7Doc = {
  id: 'FOUNT',
  title: 'Come, Thou Fount',
  sections: {
    'Verse 1': ['Come, Thou Fount of every blessing,\nTune my heart to sing Thy grace;'],
    'Verse 2': ['Here I raise my Ebenezer;\nHither by Thy help I’m come;'],
  },
  arrangements: { Default: ['Verse 1', 'Verse 2'] },
};
const DOXOLOGY: Pro7Doc = {
  id: 'DOX',
  title: 'Doxology',
  sections: { 'Verse 1': ['Praise God, from whom all blessings flow;'] },
};
const SERMON: Pro7Doc = {
  id: 'SERMON',
  title: 'Sermon: Psalm 23',
  sections: { Slides: ['Psalm 23', 'The Lord is my shepard;\nI shall not want.'] },
};
const words = (d: Pro7Doc, from: string, to: string): Pro7Doc =>
  JSON.parse(JSON.stringify(d).replaceAll(from, to));
const list = (name: string, ...items: Pro7List['items']): Pro7List => ({ id: `PL-${name}`, name, items });
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let hub: HubProcess;
let api: APIRequestContext;
let port: number;
async function start(k: number): Promise<void> {
  port = portOf('pro7-again', k);
  hub = HubProcess.fresh(port);
  await hub.start();
  api = await apiIn(port);
}
test.afterEach(async () => {
  hub?.kill();
  // J12 opens none, and must not close the one of the test before it again.
  const opened = api as APIRequestContext | undefined;
  api = undefined as unknown as APIRequestContext;
  await opened?.dispose();
});

/** A computer with Booth open; pictures for people are taken at twice the size. */
async function booth(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 820 },
    deviceScaleFactor: process.env.SHOTS ? 2 : 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await openBooth(page, port);
  return page;
}
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);
async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/** An import on the Import page; what its card says. */
let files = 0;
async function bring(
  page: Page,
  root: (Pro7List | Pro7Folder)[],
  how: 'Keep both' | 'Overwrite' | undefined,
  name = `Import ${++files}`,
): Promise<string[]> {
  await go(page, '#/library/import');
  if (how) await page.locator('[data-pro7-existing]').getByText(how).first().click();
  await page.locator(FILE).setInputFiles({
    name: `${name}.proPlaylist`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(await proPlaylist(root)),
  });
  const card = page.locator('[data-import-job]', { hasText: name });
  await expect(card.locator('.tag')).toHaveText('Done', { timeout: 60_000 });
  return card.locator('[data-import-again] li').allTextContents();
}

const playlists = () => json<Playlist[]>(api.get('playlists'));
const playlist = async (name: string) => (await playlists()).find((p) => p.name === name)!;
const deck = async (title: string) =>
  (await json<Deck[]>(api.get('presentations'))).find((p) => p.title === title)!;
const save = <T>(path: string, data: unknown) => json<T>(api.put(path, { data }));
const make = (name: string, items: object[], more: object = {}) =>
  json<Playlist>(
    api.post('playlists', { data: { name, items: items.map((x, i) => ({ id: `i${i}`, ...x })), ...more } }),
  );

/** The stage screen, which shows the words that are on now. */
async function stage(browser: Browser): Promise<Page> {
  const outs = await json<{ id: string; kind: string; token?: string }[]>(api.get('settings/outputs'));
  const st = outs.find((o) => o.kind === 'stage')!;
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: process.env.SHOTS ? 2 : 1,
  });
  const page = await context.newPage();
  await page.goto(
    `http://stage.localhost:${port}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
  );
  return page;
}
const next = () => json(api.post('actions', { data: { id: 'next' } }));
const event = (e: object) =>
  json(api.post('live/events', { data: { id: `e-${Date.now()}-${Math.random()}`, event: e } }));
const begin = async (name: string) => event({ k: 'goLive', playlistId: (await playlist(name)).id });
const end = () => event({ k: 'endService', at: Date.now() });
async function sees(on: Page, lines: readonly string[]): Promise<void> {
  for (const l of lines) {
    await next();
    await expect(on.locator('.current')).toContainText(l);
  }
}
/** A service of this playlist shows these slides, in this order. */
async function sings(on: Page, name: string, lines: readonly string[]): Promise<void> {
  await begin(name);
  await sees(on, lines);
  await end();
}

test('J1, J13: an import, before or during a service, does not change what is on the screen', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  await start(0);
  const page = await booth(browser);
  await bring(page, [list('January', GRACE)], undefined);
  const song = await deck('Amazing Grace');
  const [v1, , v3] = song.sections.map((s) => s.id);
  await save(`presentations/${song.id}`, {
    ...song,
    arrangements: [...song.arrangements, { id: 'short', name: 'Short', sectionIds: [v1, v3, v3] }],
  });
  await make('Sunday morning', [{ kind: 'presentation', presentationId: song.id, arrangementId: 'short' }], {
    serviceDate: day(1),
  });
  const short = ['How sweet the sound', 'His word my hope', 'His word my hope'];
  const on = await stage(browser);

  const changed = words(GRACE, 'secures', 'SECURES');
  await go(page, '#/library/import');
  await expect(page.getByRole('radio', { name: /Keep both/ })).toBeChecked();
  await shot(page, 'j01-choice');
  expect(await bring(page, [list('February', changed)], 'Keep both', 'February')).toEqual([
    '1 song got the imported version as a new arrangement: Amazing Grace',
  ]);
  await shot(page, 'j01-card');
  await sings(on, 'Sunday morning', short);
  await sings(on, 'February', ['sweet the sound', 'taught my heart', 'sweet the sound', 'SECURES']);

  // The song is on when it is overwritten: the service goes on as it began, and the next one has the new words.
  await begin('Sunday morning');
  await sees(on, short.slice(0, 2));
  await bring(page, [list('March', changed)], 'Overwrite');
  await shot(page, 'j13-live');
  await shot(on, 'j13-stage');
  await expect(on.locator('.current')).toContainText('hope secures');
  await sees(on, [short[2]!]);
  await expect(on.locator('.current')).toContainText('hope secures');
  await end();
  await sings(on, 'Sunday morning', ['How sweet the sound', 'SECURES', 'SECURES']);
});

test('J2: a song added in ProPresenter comes in, and Friday’s work in ordo stays', async ({ browser }) => {
  test.setTimeout(120_000);
  await start(1);
  const page = await booth(browser);
  await bring(page, [list('Sunday', GRACE, SERMON)], undefined);
  const was = await playlist('Sunday');
  const sermon = await deck('Sermon: Psalm 23');
  await save(`playlists/${was.id}`, {
    ...was,
    serviceDate: day(2),
    items: [
      { id: 'clock', kind: 'timer', timer: { kind: 'countdownTo', timeOfDay: '10:00' } },
      was.items[0]!,
      { ...was.items[1]!, hiddenSlides: [sermon.sections[0]!.slides[0]!.id] },
    ],
  });
  await go(page, `#/playlists/${was.id}`);
  await expect(page.locator('.page')).toContainText('Sermon: Psalm 23');
  await shot(page, 'j02-friday');
  await bring(page, [list('Sunday', GRACE, FOUNT, SERMON)], undefined);
  await go(page, `#/playlists/${was.id}`);
  await expect(page.locator('.page')).toContainText('Come, Thou Fount');
  await shot(page, 'j02-saturday');
  const now = await playlist('Sunday');
  expect(now.serviceDate).toBe(day(2));
  expect(now.items.map((i) => i.kind)).toEqual(['timer', ...Array(3).fill('presentation')]);
  expect(now.items[3]!.hiddenSlides).toHaveLength(1);
});

test('J3, J4: a correction made in ordo stays, and one made in ProPresenter gets in', async ({ browser }) => {
  test.setTimeout(180_000);
  await start(2);
  const page = await booth(browser);
  const typo = words(GRACE, 'Amazing grace!', 'Amazing grase!');
  await bring(page, [list('January', typo, SERMON)], undefined);
  // J3: the pastor's correction, made here.
  const sermon = await deck('Sermon: Psalm 23');
  await save(
    `presentations/${sermon.id}`,
    JSON.parse(JSON.stringify(sermon).replaceAll('shepard', 'shepherd')),
  );
  expect(await bring(page, [list('January', typo, SERMON)], 'Overwrite')).toEqual([
    '2 presentations were here already: left as they are.',
  ]);
  const on = await stage(browser);
  const verses = ['taught my heart', 'sweet the sound', 'my hope secures', 'Psalm 23'];
  await sings(on, 'January', ['Amazing grase!', ...verses, 'my shepherd']);

  // J4: the typo is fixed in ProPresenter. Both are kept, and once more with Overwrite puts it right everywhere.
  const fixed = [list('February', GRACE)];
  await bring(page, fixed, 'Keep both');
  await sings(on, 'January', ['Amazing grase!']);
  await sings(on, 'February', ['Amazing grace!']);
  await go(page, `#/playlists/${(await playlist('February')).id}`);
  await expect(page.locator('.page')).toContainText('Amazing Grace');
  await shot(page, 'j04-keep');
  expect(await bring(page, fixed, 'Overwrite')).toEqual([
    '1 presentation was overwritten. The version before is in its history.',
  ]);
  await shot(page, 'j04-overwrite');
  for (const p of ['January', 'February']) await sings(on, p, ['Amazing grace!']);
});

test('J5: a song deleted and imported again is still there to restore, as it was', async ({ browser }) => {
  test.setTimeout(120_000);
  await start(3);
  const page = await booth(browser);
  await bring(page, [list('Sunday', GRACE)], undefined);
  const was = await deck('Amazing Grace');
  await save(
    `presentations/${was.id}`,
    JSON.parse(JSON.stringify(was).replaceAll('Amazing grace!', '奇異恩典！')),
  );
  expect((await api.delete(`presentations/${was.id}`)).ok()).toBe(true);
  await bring(page, [list('Sunday', GRACE)], undefined);
  await go(page, '#/library/trash');
  const row = page.locator('.trash-list li', { hasText: 'Amazing Grace' });
  await expect(row).toBeVisible();
  await shot(page, 'j05-trash');
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(row).toHaveCount(0);
  await go(page, '#/library');
  await expect(page.locator('.page').getByText('Amazing Grace', { exact: true }).nth(1)).toBeVisible();
  await page.locator('.page').getByText('Amazing Grace', { exact: true }).nth(1).click();
  await shot(page, 'j05-both');
  const all = await json<{ id: string }[]>(api.get('presentations'));
  expect(all).toHaveLength(2);
  expect(JSON.stringify(await json(api.get(`presentations/${was.id}`)))).toContain('奇異恩典');
});

/** Two years of services in folders, as they are in ProPresenter. */
const YEARS: Pro7Folder[] = [
  {
    id: 'Y24',
    name: '2024',
    in: [
      {
        id: 'EASTER',
        name: 'Easter',
        in: [list('20240329 Good Friday', GRACE), list('20240331 Easter', FOUNT)],
      },
      list('20240107', GRACE),
      list('20240114', FOUNT),
    ],
  },
  { id: 'Y25', name: '2025', in: [list('20250105', GRACE), list('20250112', DOXOLOGY)] },
];
const side = (page: Page) => page.locator('[data-playlists-browser]');
const folder = (page: Page, name: string) => page.locator(`[data-playlist-folder="${name}"]`);

test('J6, J7, J8: what comes next is on top, and years of playlists are in folders', async ({ browser }) => {
  test.setTimeout(180_000);
  await start(4);
  const page = await booth(browser);
  await bring(page, YEARS, undefined);
  const songs = [await deck('Amazing Grace'), await deck('Doxology')].map((d) => ({
    kind: 'presentation',
    presentationId: d.id,
  }));
  for (const name of ['English 9:30', 'Chinese 11:00', 'Youth night'])
    await make(name, songs, { serviceDate: day(3) });

  // J6: the services to come, then two closed folders and nothing else.
  await go(page, '#/playlists');
  await expect(folder(page, '2024')).toHaveAttribute('aria-expanded', 'false');
  await expect(side(page).locator('[data-playlist-card]')).toHaveCount(3);
  await expect(page.getByText('20240107', { exact: true })).toHaveCount(0);
  await shot(page, 'j06-morning');

  // Tall enough for every card and folder: a click or drag right after a scroll closes its menu, or takes another card.
  await page.setViewportSize({ width: 1360, height: 2600 });

  // J8: each ministry has a folder, and the card on top says which.
  // Tall enough for every card and folder at once: a card is moved by its menu, which closes as the page scrolls, and by a
  // drag onto a folder.
  await page.setViewportSize({ width: 1360, height: 2400 });
  await page.getByRole('button', { name: 'New folder…' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Youth');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(folder(page, 'Youth')).toBeVisible();
  await side(page).locator('[data-playlist-card]', { hasText: 'Youth night' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to folder…' }).click();
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label: 'Youth' });
  await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click();
  await expect(
    side(page).locator('[data-playlist-card]', { hasText: 'Youth night' }).locator('.pl-where'),
  ).toHaveText('Youth');
  await expect(
    side(page).locator('[data-playlist-card]', { hasText: 'English 9:30' }).locator('.pl-where'),
  ).toHaveCount(0);
  await shot(page, 'j08-ministries');

  // Dragged into a folder, and out of it again.
  await side(page).locator('[data-playlist-card]', { hasText: 'Chinese 11:00' }).dragTo(folder(page, '2025'));
  await expect(
    side(page).locator('[data-playlist-card]', { hasText: 'Chinese 11:00' }).locator('.pl-where'),
  ).toHaveText('2025');
  await side(page)
    .locator('[data-playlist-card]', { hasText: 'Chinese 11:00' })
    .dragTo(page.locator('.pl-folders .pl-browser-group-head'));
  await expect(
    side(page).locator('[data-playlist-card]', { hasText: 'Chinese 11:00' }).locator('.pl-where'),
  ).toHaveCount(0);

  // J7: Easter again: two clicks to it, and its duplicate is for another year.
  await folder(page, '2024').click();
  await folder(page, 'Easter').click();
  await folder(page, '2025').click();
  await shot(page, 'j07-easter');
  await side(page).locator('[data-playlist-card]', { hasText: '20240331 Easter' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect.poll(async () => (await playlists()).length).toBe(10);
  const copy = (await playlists()).find((p) => !p.id.startsWith('pro7-') && p.items.length > 0)!;
  expect(copy.folderId).toBeUndefined();
  // It opens by itself: not after the list below has been opened.
  await expect(page.getByLabel('Playlist name')).toHaveValue('20240331 Easter copy');

  // What was opened is open after a reload.
  await go(page, '#/playlists');
  await page.reload();
  await expect(folder(page, 'Easter')).toHaveAttribute('aria-expanded', 'true');

  // Found by its folder's name in the search.
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.cmd-input').fill('2024 easter');
  await expect(page.getByText('2024 / Easter', { exact: false }).first()).toBeVisible();
  await shot(page, 'j07-search');
  await page.keyboard.press('Escape');

  // A folder deleted: what is in it moves up, and nothing is lost.
  await folder(page, '2024').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await expect(page.getByRole('dialog')).toContainText('stay, and move up one level');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(folder(page, '2024')).toHaveCount(0);
  await expect(folder(page, 'Easter')).toBeVisible();
  await expect(side(page).locator('[data-playlist-card]', { hasText: '20240107' })).toBeVisible();
  expect((await playlists()).length).toBe(10);
});

test('J9, J10: one year after the other, and a song that two teams sing in two ways', async ({ browser }) => {
  test.setTimeout(180_000);
  await start(5);
  const page = await booth(browser);
  await bring(page, [YEARS[1]!], undefined, '2025');
  const [y24] = JSON.parse(JSON.stringify([YEARS[0]]).replaceAll('secures', 'assures')) as [Pro7Folder];
  expect(await bring(page, [y24], 'Keep both', '2024')).toEqual([
    '1 song got the imported version as a new arrangement: Amazing Grace',
  ]);
  await shot(page, 'j09-years');
  const on = await stage(browser);
  await sings(on, '20250105', ['sweet the sound', 'taught my heart', 'sweet the sound', 'hope secures']);
  await sings(on, '20240107', ['sweet the sound', 'taught my heart', 'sweet the sound', 'hope assures']);
  expect((await deck('Amazing Grace')).arrangements).toHaveLength(2);

  // J10: the youth team's own ProPresenter has the song shorter.
  const youth: Pro7Doc = { ...GRACE, arrangements: { Youth: ['Verse 3', 'Verse 1'] } };
  await bring(page, [list('Youth night', youth)], 'Keep both');
  // Everyone imports once more: nothing is added, and each keeps its own.
  for (const again of [[YEARS[1]!], [y24], [list('Youth night', youth)]])
    expect((await bring(page, again, 'Keep both')).join()).toMatch(
      /^\d presentations? w(as|ere) here already/,
    );
  await sings(on, 'Youth night', ['hope secures', 'sweet the sound']);
  await sings(on, '20250105', ['sweet the sound', 'taught my heart']);
  const song = await deck('Amazing Grace');
  expect(song.arrangements).toHaveLength(3);
  await go(page, `#/playlists/${(await playlist('Youth night')).id}`);
  await expect(page.locator('.page')).toContainText('Amazing Grace');
  await shot(page, 'j10-youth');
});

test('J14: a church without folders sees the list it always had', async ({ browser }) => {
  test.setTimeout(90_000);
  await start(6);
  const page = await booth(browser);
  await bring(page, [list('20240107', GRACE)], undefined);
  await make('Next Sunday', [], { serviceDate: day(3) });
  await go(page, '#/playlists');
  await expect(side(page).locator('[data-playlist-card]')).toHaveCount(2);
  await expect(page.locator('.pl-folders, [data-playlist-folder], .pl-where')).toHaveCount(0);
  await shot(page, 'j14-none');
});

test('J12: a speaker in Decks is sent nothing of the folders', async ({ browser }) => {
  test.setTimeout(120_000);
  const google = await startPretendGoogle(portOf('pro7-again', 8));
  port = portOf('pro7-again', 7);
  hub = HubProcess.fresh(port);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: 'ruth@example.org' });
  try {
    await hub.start();
    const open = async (person: { sub: string; email: string; name: string }, app: 'op' | 'decks') => {
      google.person = person;
      const context = await browser.newContext({
        viewport: { width: 1280, height: 780 },
        deviceScaleFactor: process.env.SHOTS ? 2 : 1,
      });
      const page = await context.newPage();
      await page.goto(`http://${app}.localhost:${port}`);
      await page.locator('[data-google]').click();
      return page;
    };
    const as = (page: Page, app: 'booth' | 'decks', method: string, path: string, data?: object) =>
      page.evaluate(
        async ([app, method, path, body]) => {
          const headers = { 'x-ordo': '1', 'x-ordo-app': app!, 'content-type': 'application/json' };
          const r = await fetch(`/api/v1/${path}`, { method, headers, ...(body ? { body } : {}) });
          return { status: r.status, text: await r.text() };
        },
        [app, method, path, data ? JSON.stringify(data) : ''],
      );
    const ruth = await open({ sub: 'sub-ruth', email: 'ruth@example.org', name: 'Ruth' }, 'op');
    await expect(ruth.locator('nav.nav')).toBeVisible();
    const maria = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
    const invited = { kind: 'address', email: maria.email, decks: true, booth: 'none', admin: false };
    expect((await as(ruth, 'booth', 'POST', 'invitations', invited)).status).toBeLessThan(300);
    const decks = await open(maria, 'decks');
    await expect(decks.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    const made = await as(ruth, 'booth', 'POST', 'playlist-folders', { name: 'Budget meetings' });
    expect(made.status).toBe(201);
    expect((await as(ruth, 'booth', 'GET', 'library/snapshot')).text).toContain('Budget meetings');
    const sent = await as(decks, 'decks', 'GET', 'library/snapshot');
    expect(sent.status).toBe(200);
    expect(sent.text).not.toContain('Budget meetings');
    expect(sent.text).not.toContain('playlistFolders');
    expect((await as(decks, 'decks', 'GET', 'playlist-folders')).status).toBe(403);
    await decks.reload();
    await expect(decks.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await expect(decks.getByText('Budget meetings')).toHaveCount(0);
    await shot(decks, 'j12-decks');
  } finally {
    await google.close();
  }
});
