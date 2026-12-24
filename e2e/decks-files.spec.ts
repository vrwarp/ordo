import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { textDeck } from './pptxdecks.ts';

/** Files of this computer in Decks: dropped on its home and on the editor, and uploaded for some of their slides. */
const PORT = portOf('decks-files', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const SHOTS = process.env.ORDO_SHOTS;

type Deck = {
  id: string;
  title: string;
  folderId?: string;
  archived?: boolean;
  sections: { slides: { id: string }[] }[];
};
type Spot = { type: string; box: { w: number; h: number }; origin?: { role?: string } };
const slidesOf = (d: Deck) => d.sections.flatMap((s) => s.slides);

async function maria(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Maria'));
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  return page;
}

/** Drags files over `selector`, and lets them go there unless `hold`. */
const drag = (
  page: Page,
  selector: string,
  files: { name: string; type: string; data: Buffer }[],
  hold = false,
) =>
  page.evaluate(
    ({ selector, files, hold }) => {
      const dt = new DataTransfer();
      for (const f of files)
        dt.items.add(
          new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }),
        );
      const el = document.querySelector(selector)!;
      const r = el.getBoundingClientRect();
      const at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
      for (const t of hold ? ['dragover'] : ['dragover', 'drop'])
        el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    },
    { selector, hold, files: files.map((f) => ({ ...f, data: f.data.toString('base64') })) },
  );
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

async function onHub(run: (a: Awaited<ReturnType<typeof hubApi>>, deck: Buffer) => Promise<void>) {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const dir = mkdtempSync(join(tmpdir(), 'ordo-decks-files-'));
  try {
    await run(await hubApi(PORT), readFileSync(await textDeck(dir)));
  } finally {
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('home: files dropped anywhere on it go into the folder that is open', async ({ browser }) => {
  test.setTimeout(90_000);
  await onHub(async (a, deck) => {
    const folder = (await (await a.post('folders', { data: { name: 'Youth' } })).json()) as { id: string };
    const all = async () => (await (await a.get('presentations')).json()) as Deck[];
    const page = await maria(browser);
    await page.getByRole('button', { name: 'Youth', exact: true }).click();
    const file = (name: string) => ({ name, type: PPTX, data: deck });
    await drag(page, '.decks-top', [file('Camp.pptx')], true);
    await expect(page.locator('.page-drop')).toHaveText('Drop to import into “Youth”');
    await shot(page, 'home-drop');
    await drag(page, '.decks-top', [
      file('Camp.pptx'),
      file('Retreat.pptx'),
      { name: 'notes.txt', type: 'text/plain', data: Buffer.from('x') },
    ]);
    await expect(page.getByText(/notes\.txt: only PowerPoint/)).toBeVisible();
    await expect(page.locator('[data-import-corner]')).toContainText('Imported 2 files', { timeout: 60_000 });
    await expect(page.locator('.deck-card')).toHaveCount(2);
    await shot(page, 'home-imported');
    expect(
      (await all())
        .filter((d) => d.folderId === folder.id)
        .map((d) => d.title)
        .sort(),
    ).toEqual(['Camp', 'Retreat']);
    await page.locator('[data-import-corner]').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('[data-import-corner]')).toHaveCount(0);
    // The Import page starts with the same folder.
    await page.getByRole('link', { name: 'Import' }).click();
    await expect(page.getByLabel('Save to folder')).toHaveValue(folder.id);
    await shot(page, 'import-page');
  });
});

test('editor: a dropped file brings its slides in, and the dialog takes some of them', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await onHub(async (a, deck) => {
    const page = await maria(browser);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await expect(page.getByLabel('Presentation title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const ids = async () =>
      slidesOf((await (await a.get(`presentations/${id}`)).json()) as Deck).map((s) => s.id);
    const before = await ids();
    const source = [{ name: 'Guest.pptx', type: PPTX, data: deck }];
    // On the second slide of the list: after it, all of them picked.
    await drag(page, '.ed-slides-list', source, true);
    await expect(page.locator('.page-drop')).toBeVisible();
    await shot(page, 'editor-drop');
    await page
      .locator('.ed-slide-card')
      .nth(1)
      .evaluate((e) => e.setAttribute('data-target', ''));
    await drag(page, '[data-target]', source);
    await expect(page.getByText(/slides? added from Guest\.pptx/)).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await ids()).length).toBeGreaterThan(before.length);
    const after = await ids();
    const added = after.length - before.length;
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(after.slice(2 + added)).toEqual(before.slice(2));
    await expect(page.locator('.ed-slide-card.picked, .ed-slide-card.sel')).toHaveCount(added);
    await shot(page, 'editor-added');
    // On the canvas a file does the same.
    await drag(page, '.canvasbox canvas', source);
    await expect.poll(async () => (await ids()).length, { timeout: 60_000 }).toBe(before.length + 2 * added);

    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'From a deck or file…' }).click();
    await page
      .getByLabel('File with slides')
      .setInputFiles({ name: 'Guest.pptx', mimeType: PPTX, buffer: deck });
    const tiles = page.locator('.finder button');
    await expect(tiles).toHaveCount(added, { timeout: 60_000 });
    await tiles.first().click();
    await shot(page, 'finder-file');
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await expect.poll(async () => (await ids()).length).toBe(before.length + 2 * added + 1);
    // The files were read as decks nobody keeps.
    await expect
      .poll(async () =>
        ((await (await a.get('presentations')).json()) as Deck[]).filter((d) => d.title === 'Guest'),
      )
      .toEqual([]);
  });
});

test('editor: the picture place of a layout is filled by a dropped picture, or one picked', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await onHub(async (a) => {
    const page = await maria(browser);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await expect(page.getByLabel('Presentation title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const spots = async () =>
      (
        (await (await a.get(`presentations/${id}`)).json()) as {
          sections: { slides: { objects: Spot[] }[] }[];
        }
      ).sections
        .flatMap((s) => s.slides.flatMap((x) => x.objects))
        .filter((o) => o.type === 'image' || o.origin?.role === 'picture')
        .map((o) => ({ type: o.type, w: o.box.w, h: o.box.h }));
    const add = async () => {
      await page.getByRole('button', { name: 'New slide', exact: true }).click();
      await page.getByRole('button', { name: 'Picture with caption' }).click();
      await expect(page.getByRole('button', { name: 'Add a picture' })).toBeVisible();
    };
    await add();
    await shot(page, 'picture-place');
    await expect.poll(spots).toHaveLength(1);
    const [place] = await spots();
    const png = readFileSync('apps/operator/public/icon-192.png');
    await drag(page, '.canvasbox canvas', [{ name: 'photo.png', type: 'image/png', data: png }]);
    await expect(page.getByRole('button', { name: 'Add a picture' })).toHaveCount(0);
    await expect.poll(spots).toEqual([{ ...place, type: 'image' }]);
    await shot(page, 'picture-filled');
    // Another one, with the picture picked from the deck's pictures.
    await add();
    await page.getByRole('button', { name: 'Add a picture' }).click();
    const picker = page.getByRole('dialog', { name: 'Add a picture' });
    await picker.getByRole('button', { name: /photo/ }).first().click();
    await expect.poll(spots).toEqual([
      { ...place, type: 'image' },
      { ...place, type: 'image' },
    ]);
  });
});

test('editor: slides and boxes copied in Google Slides come in, and a browser that keeps them back says so', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await onHub(async (a) => {
    const page = await maria(browser);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await expect(page.getByLabel('Presentation title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const deck = async () => (await (await a.get(`presentations/${id}`)).json()) as Deck;
    const before = slidesOf(await deck()).length;
    // Made up, in the shape Google writes it (design/31 §4.6).
    const wrap = (data: unknown) => JSON.stringify({ data: JSON.stringify(data) });
    const box = (n: string, text: string, on: string) => [
      [3, n, 108, [2, 0, 0, 0.5, 30000, 40000], [], on],
      [15, n, null, 0, text],
    ];
    const slides = wrap({
      unresolvedCommands: [
        [12, 's1', 0, 0, []],
        ...box('b1', 'Grace upon grace', 's1'),
        [12, 's2', 1, 0, []],
        ...box('b2', 'Peace be with you', 's2'),
      ],
      masterCommands: [],
      size: [365760, 205740],
      contentIds: ['s1', 's2'],
    });
    const G = 'application/x-vnd.google-docs-';
    const EMPTY = '<b id="docs-internal-guid-1"><span> </span></b>';
    const paste = (data: Record<string, string>) =>
      page.evaluate((d) => {
        const dt = new DataTransfer();
        for (const [k, v] of Object.entries(d)) dt.setData(k, v);
        document.body.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        );
      }, data);

    await paste({ 'text/html': EMPTY, 'text/plain': ' ' });
    await expect(page.getByText(/This browser does not pass on slides copied in Google/)).toBeVisible();
    await shot(page, 'google-hint');

    await paste({ 'text/html': EMPTY, 'text/plain': ' ', [`${G}drawings-page+wrapped`]: slides });
    await expect(page.getByText('2 slides added from Google Slides.')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => slidesOf(await deck()).length).toBe(before + 2);
    expect(JSON.stringify(slidesOf(await deck())[1])).toContain('Grace upon grace');
    await shot(page, 'google-slides');

    await paste({ [`${G}drawings-object+wrapped`]: wrap({ resolved: box('b3', 'One more line', 'p') }) });
    await expect(page.getByText('1 object added from Google Slides.')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => JSON.stringify(slidesOf(await deck())[1])).toContain('One more line');
    expect(slidesOf(await deck())).toHaveLength(before + 2);
    // The deck the hub read them through is gone.
    expect(((await (await a.get('presentations')).json()) as Deck[]).map((d) => d.id)).toEqual([id]);
  });
});
