import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, liveService, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { textDeck } from './pptxdecks.ts';
import { pretendDrive, SLIDES } from './pretenddrive.ts';

closeContextsAfterEach(test);

/** Files from Google Drive (design/48), in Decks and in Booth, against a pretend Google under the hub's own policy. */
const PORT = portOf('decks-drive', 0);
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const CLIENT = '123456789012-pretend.apps.googleusercontent.com';
const KEY = 'AIzaSyPretendKeyPretendKeyPretendKey000';
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
type Deck = { id: string; title: string; folderId?: string; sections: { slides: unknown[] }[] };

async function onHub(
  set: boolean,
  run: (a: Awaited<ReturnType<typeof hubApi>>, deck: Buffer) => Promise<void>,
) {
  const hub = HubProcess.fresh(PORT);
  if (set) Object.assign(hub.env, { ORDO_GOOGLE_CLIENT_ID: CLIENT, ORDO_GOOGLE_PICKER_KEY: KEY });
  await hub.start();
  const dir = mkdtempSync(join(tmpdir(), 'ordo-decks-drive-'));
  try {
    await run(await hubApi(PORT), readFileSync(await textDeck(dir)));
  } finally {
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
async function newPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.setDefaultTimeout(10_000);
  return page;
}
async function openDecks(page: Page) {
  await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Maria'));
  await page.goto(`http://decks.localhost:${PORT}/`);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
}
const drive = (page: Page) => page.getByRole('button', { name: 'Choose from Google Drive…' });
const pretend = (page: Page, key: string) =>
  page.evaluate((k) => (window as unknown as Record<string, unknown>)[k], key);
const decksOf = async (a: Awaited<ReturnType<typeof hubApi>>) =>
  (await (await a.get('presentations')).json()) as Deck[];

test('Decks: files chosen in Google’s picker are imported into the chosen folder', async ({ browser }) => {
  test.setTimeout(120_000);
  await onHub(true, async (a, data) => {
    const folder = (await (await a.post('folders', { data: { name: 'Youth' } })).json()) as { id: string };
    const page = await newPage(browser);
    const g = await pretendDrive(page, [
      { id: 'slides1', name: 'Winter camp', mimeType: SLIDES, data },
      { id: 'pptx1', name: 'Retreat.pptx', mimeType: PPTX, data },
      { id: 'photos', name: 'Photo night', mimeType: SLIDES, large: true },
      { id: 'big', name: 'Big deck', mimeType: SLIDES, large: true },
    ]);
    // The hub cannot ask the pretend Google: it answers for one deck as it would, and for the other as when Google refuses.
    const byHub: unknown[] = [];
    await page.route('**/api/v1/drive/slides', async (r) => {
      const body = r.request().postDataJSON() as { id: string };
      byHub.push(body);
      if (body.id === 'big') await r.fulfill({ status: 200, contentType: PPTX, body: data });
      else await r.continue();
    });
    await openDecks(page);
    await page.getByRole('link', { name: 'Import' }).click();
    await page.getByLabel('Save to folder').selectOption(folder.id);
    await expect(page.getByText(/from Google Drive, below/)).toBeVisible();
    await shot(page, 'drive-import-page');

    // Closed without a choice, twice in different ways: nothing happens.
    await drive(page).click();
    await g.picker.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('.pretend-picker')).toHaveCount(0);
    await page.evaluate(() => Object.assign(window, { pretendSignIn: 'closed' }));
    await drive(page).click();
    await page.evaluate(() => Object.assign(window, { pretendSignIn: 'no' }));
    await drive(page).click();
    await expect(page.getByText(/if you allow it in Google’s window/)).toBeVisible();
    await page.evaluate(() => Object.assign(window, { pretendSignIn: 'yes' }));

    await drive(page).click();
    await expect(g.picker.getByLabel('Winter camp')).toBeVisible();
    await shot(page, 'drive-picker');
    expect(await pretend(page, 'pretendAsked')).toEqual({
      client: CLIENT,
      scope: 'https://www.googleapis.com/auth/drive.file',
      prompt: 'select_account',
      click: true,
    });
    expect(await pretend(page, 'pretendPicker')).toMatchObject({
      key: KEY,
      app: '123456789012',
      token: 'pretend-token',
      origin: `http://decks.localhost:${PORT}`,
      features: ['drives', 'several'],
    });
    const { views } = (await pretend(page, 'pretendPicker')) as { views: Record<string, unknown[]>[] };
    // Every tab lists only what can be imported; the first has no folders in the way.
    expect(new Set(views.map((v) => String(v.setMimeTypes)))).toEqual(
      new Set([expect.stringContaining(SLIDES)]),
    );
    expect(views.map(({ setMimeTypes: _, setMode: _mode, ...v }) => v)).toEqual([
      { setLabel: ['Recent'] },
      { setLabel: ['My Drive'], setIncludeFolders: [true], setParent: ['root'] },
      { setLabel: ['Shared with me'], setIncludeFolders: [true], setOwnedByMe: [false] },
      { setLabel: ['Starred'], setIncludeFolders: [true], setStarred: [true] },
      { setLabel: ['Shared drives'], setIncludeFolders: [true], setEnableDrives: [true] },
    ]);
    await g.choose('Winter camp', 'Retreat.pptx', 'Photo night', 'Big deck');

    // Three come; the one that Google hands to nobody else says how to have it.
    await expect(page.locator('[data-deck-import="done"]')).toHaveCount(3, { timeout: 60_000 });
    const missed = page.locator('[data-drive-missed]');
    await expect(missed).toHaveText(/^Photo night: Google converts only up to 10 MB/);
    await expect(missed.getByRole('link', { name: 'Download it from Google' })).toHaveAttribute(
      'href',
      'https://docs.google.com/presentation/d/photos/export/pptx',
    );
    await shot(page, 'drive-imported');
    const made = (await decksOf(a)).filter((d) => d.folderId === folder.id);
    expect(made.map((d) => d.title).sort()).toEqual(['Big deck', 'Retreat', 'Winter camp']);
    expect(byHub).toEqual([
      { id: 'photos', token: 'pretend-token' },
      { id: 'big', token: 'pretend-token' },
    ]);
    expect(g.asked.every((x) => x.token === 'Bearer pretend-token')).toBe(true);
    // Google is told which site this is, never which page; and the hub's policy let in all of it.
    expect(new Set(g.referrers)).toEqual(new Set([`http://decks.localhost:${PORT}/`]));
    expect(g.refusals).toEqual([]);
  });
});

test('Decks: slides of a file in Google Drive go into the open deck', async ({ browser }) => {
  test.setTimeout(120_000);
  await onHub(true, async (a, data) => {
    const page = await newPage(browser);
    const g = await pretendDrive(page, [{ id: 'slides1', name: 'Winter camp', mimeType: SLIDES, data }]);
    await openDecks(page);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const count = async () =>
      ((await (await a.get(`presentations/${id}`)).json()) as Deck).sections.flatMap((s) => s.slides).length;
    const before = await count();
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'From a deck or file…' }).click();
    await drive(page).click();
    // The dialog below does not take the keyboard back from Google's page.
    await g.picker.getByLabel('Search in Drive').click();
    await page.keyboard.type('camp');
    await expect(g.picker.getByLabel('Search in Drive')).toHaveValue('camp');
    await g.choose('Winter camp');
    const tiles = page.locator('.slide-finder button');
    await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.slide-finder-file')).toContainText('Winter camp.pptx');
    await shot(page, 'drive-finder');
    await tiles.first().click();
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await expect.poll(count).toBe(before + 1);
    expect(g.refusals).toEqual([]);
  });
});

test('Decks: Import a deck in the editor takes files from Google Drive', async ({ browser }) => {
  test.setTimeout(120_000);
  await onHub(true, async (a, data) => {
    const page = await newPage(browser);
    if (process.env.ORDO_DARK) await page.emulateMedia({ colorScheme: 'dark' });
    const g = await pretendDrive(page, [
      { id: 'slides1', name: 'Winter camp', mimeType: SLIDES, data },
      { id: 'gone', name: 'Old deck', mimeType: SLIDES },
    ]);
    await openDecks(page);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const count = async () =>
      ((await (await a.get(`presentations/${id}`)).json()) as Deck).sections.flatMap((s) => s.slides).length;
    const before = await count();
    const dialog = page.getByRole('dialog', { name: 'Import a deck' });
    const open = async () => {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Import a deck…' }).click();
    };
    await open();
    await shot(page, `drive-editor-import${process.env.ORDO_DARK ? '-dark' : ''}`);
    await drive(page).click();
    await g.choose('Winter camp', 'Old deck');
    // The dialog is gone by then: what did not come is told all the same.
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/^Old deck: /)).toBeVisible();
    await expect.poll(count, { timeout: 60_000 }).toBeGreaterThan(before);
    expect(g.refusals).toEqual([]);
  });
});

test('Booth: the Import tab takes files from Google Drive, but not during a service', async ({ browser }) => {
  test.setTimeout(120_000);
  await onHub(true, async (a, data) => {
    const page = await newPage(browser);
    const g = await pretendDrive(page, [{ id: 'slides1', name: 'Winter camp', mimeType: SLIDES, data }]);
    await login(page, `http://op.localhost:${PORT}`);
    await page.evaluate(() => void (location.hash = '#/library/import'));
    await drive(page).click();
    await g.choose('Winter camp');
    await expect(
      page
        .locator('[data-pptx-import]')
        .first()
        .getByText(/^Done$/),
    ).toBeVisible({
      timeout: 60_000,
    });
    await drive(page).scrollIntoViewIfNeeded();
    await shot(page, 'drive-booth');
    expect((await decksOf(a)).map((d) => d.title)).toContain('Winter camp');
    expect(g.refusals).toEqual([]);

    await liveService(a, 1);
    await expect(drive(page)).toBeDisabled();
    await expect(page.getByText('After the service that is running.')).toBeVisible();
  });
});

test('a hub without it offers no Google Drive, and asks Google for nothing', async ({ browser }) => {
  test.setTimeout(60_000);
  await onHub(false, async () => {
    const page = await newPage(browser);
    const google: string[] = [];
    page.on('request', (r) => {
      if (/google/.test(new URL(r.url()).hostname)) google.push(r.url());
    });
    await openDecks(page);
    await page.getByRole('link', { name: 'Import' }).click();
    await expect(page.getByText(/choose File → Download/)).toBeVisible();
    await expect(drive(page)).toHaveCount(0);
    expect(google).toEqual([]);
  });
});
