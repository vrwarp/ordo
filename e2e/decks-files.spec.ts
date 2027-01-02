import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { layoutsDeck, textDeck } from './pptxdecks.ts';

closeContextsAfterEach(test);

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
type Spot = { type: string; box: { x: number; y: number; w: number; h: number }; origin?: { role?: string } };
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
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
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
    const tiles = page.locator('.slide-finder button');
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

test('editor: File → Import a deck asks where the slides go, over the open deck', async ({ browser }) => {
  test.setTimeout(120_000);
  await onHub(async (a, deck) => {
    const page = await maria(browser);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const url = page.url();
    const id = /#\/edit\/([^?]+)/.exec(url)![1]!;
    const ids = async () =>
      slidesOf((await (await a.get(`presentations/${id}`)).json()) as Deck).map((s) => s.id);
    const before = await ids();
    const file = { name: 'Guest.pptx', mimeType: PPTX, buffer: deck };
    const dialog = page.getByRole('dialog', { name: 'Import a deck' });
    const open = async () => {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Import a deck…' }).click();
      await expect(dialog).toBeVisible();
    };
    const choose = (...files: (typeof file)[]) => dialog.locator('input[type="file"]').setInputFiles(files);

    // All of its slides, after the open one; the page stays.
    await open();
    await expect(dialog.getByRole('radio', { name: /^Add to this deck/ })).toBeChecked();
    await shot(page, 'editor-import');
    await choose({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') });
    await expect(dialog.getByRole('alert')).toContainText('notes.txt');
    await choose(file);
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await ids()).length, { timeout: 60_000 }).toBeGreaterThan(before.length);
    const after = await ids();
    const added = after.length - before.length;
    expect([after[0], ...after.slice(1 + added)]).toEqual(before);

    // Some of them.
    await open();
    await dialog.getByRole('radio', { name: /^Choose slides/ }).check();
    await choose(file, file);
    await expect(dialog.getByRole('alert')).toContainText('one file at a time');
    await choose(file);
    const tiles = page.locator('.slide-finder button');
    await expect(tiles).toHaveCount(added, { timeout: 60_000 });
    await tiles.first().click();
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await expect.poll(async () => (await ids()).length).toBe(after.length + 1);

    // A deck of its own: this one stays open and as it is.
    await open();
    await dialog.getByRole('radio', { name: /^Make a new deck/ }).check();
    await choose(file);
    await expect(page.locator('[data-import-corner]')).toContainText('Imported 1 file', { timeout: 60_000 });
    expect(page.url().split('?')[0]).toBe(url.split('?')[0]);
    expect((await ids()).length).toBe(after.length + 1);
    const decks = (await (await a.get('presentations')).json()) as Deck[];
    expect(decks.filter((d) => d.title === 'Guest')).toHaveLength(1);
  });
});

test('editor: the picture place of a layout is filled by a dropped picture, or one picked', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await onHub(async (a) => {
    const page = await maria(browser);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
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
      await page.getByRole('button', { name: 'Image with caption' }).click();
      await expect(page.getByRole('button', { name: 'Add an image' })).toBeVisible();
    };
    await add();
    await shot(page, 'picture-place');
    await expect.poll(spots).toHaveLength(1);
    const [place] = await spots();
    const png = readFileSync('apps/operator/public/icon-192.png');
    await drag(page, '.canvasbox canvas', [{ name: 'photo.png', type: 'image/png', data: png }]);
    await expect(page.getByRole('button', { name: 'Add an image' })).toHaveCount(0);
    await expect.poll(spots).toEqual([{ ...place, type: 'image' }]);
    await shot(page, 'picture-filled');
    // Another one, with the picture picked from the deck's pictures.
    await add();
    await page.getByRole('button', { name: 'Add an image' }).click();
    const picker = page.getByRole('dialog', { name: 'Add an image' });
    await picker.getByRole('button', { name: /photo/ }).first().click();
    await expect.poll(spots).toEqual([
      { ...place, type: 'image' },
      { ...place, type: 'image' },
    ]);
  });
});

test('editor: an imported file’s own layouts, colours and themes are there for new slides', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  type Obj = Spot & {
    text?: string;
    fill?: { r: number; g: number; b: number };
    origin?: { ph?: string; role?: string };
  };
  type Sl = { id: string; layout?: string; theme?: string; objects: Obj[] };
  type Full = {
    sections: { slides: Sl[] }[];
    meta: { themes: { id: string; name: string }[]; layouts: { id: string; name: string }[] };
  };
  await onHub(async (a) => {
    const dir = mkdtempSync(join(tmpdir(), 'ordo-decks-layouts-'));
    try {
      const page = await maria(browser);
      const file = { name: 'Youth.pptx', type: PPTX, data: readFileSync(layoutsDeck(dir)) };
      // The page says it takes the file before it is let go.
      await expect(async () => {
        await drag(page, '.decks-top', [file], true);
        await expect(page.locator('.page-drop')).toBeVisible({ timeout: 300 });
      }).toPass();
      await drag(page, '.decks-top', [file]);
      await expect(page.locator('[data-deck-import="done"]')).toBeVisible({ timeout: 60_000 });
      const [{ id }] = (await (await a.get('presentations')).json()) as [Deck];
      const saved = async () => (await (await a.get(`presentations/${id}`)).json()) as Full;
      const list = async () => (await saved()).sections.flatMap((s) => s.slides);
      const first = await saved();
      const before = await list();
      expect(first.meta.themes).toHaveLength(2);
      // A slide of the file has its layout's art already.
      expect(before.map((s) => s.layout)).toEqual([undefined, undefined, undefined]);
      await page.getByRole('link', { name: 'Open deck' }).click();
      // Its deck is open: the card goes by itself, and lies over nothing of it.
      await expect(page.locator('[data-import-corner]')).toHaveCount(0);
      const cards = page.locator('.ed-slide-card');
      await expect(cards).toHaveCount(3);
      const plus = page.getByRole('button', { name: 'New slide', exact: true });
      const theme = page.locator('.layout-theme select');
      const names = page.locator('.layout-tile');
      const picked = () => theme.evaluate((e: HTMLSelectElement) => e.selectedOptions[0]!.text);

      // Each slide is offered the layouts of its own theme; the other's are a choice away.
      await cards.nth(2).click();
      await plus.click();
      expect(await picked()).toBe('Theme 2');
      await expect(names).toHaveText(['Title and content']);
      await theme.selectOption({ label: 'Warm & Calm' });
      await expect(names).toHaveText(['Opening', 'Photo', 'Extra picture']);
      await page.keyboard.press('Escape');
      await cards.nth(0).click();
      await plus.click();
      expect(await picked()).toBe('Warm & Calm');
      await shot(page, 'layouts-menu');

      // A title slide: its boxes are empty and its picture is drawn, not copied.
      await page.getByRole('button', { name: 'Opening' }).click();
      await expect.poll(async () => (await list()).length).toBe(4);
      const opening = (await list())[1]!;
      const layout = (name: string) => first.meta.layouts.find((l) => l.name === name)!.id;
      expect(opening).toMatchObject({ layout: layout('Opening'), theme: first.meta.themes[0]!.id });
      expect(opening.objects.map((o) => o.origin?.ph ?? o.origin?.role)).toEqual([
        'bg',
        'ctrTitle',
        'subTitle:1',
      ]);
      const canvas = page.locator('.canvasbox [data-stage-box]').first();
      const middle = async (o: { box: { x: number; y: number; w: number; h: number } }) => {
        const b = (await canvas.boundingBox())!;
        return [
          b.x + ((o.box.x + o.box.w / 2) / 1920) * b.width,
          b.y + ((o.box.y + o.box.h / 2) / 1080) * b.height,
        ] as const;
      };
      await page.mouse.dblclick(...(await middle(opening.objects[1]!)));
      await page.keyboard.type('Hope');
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await list())[1]!.objects[1]!.text).toBe('Hope');
      // The theme's colours, for the box that is still picked.
      await page.locator('.gs-tools').getByRole('button', { name: 'Text color' }).click();
      await expect(page.getByRole('button', { name: /^Theme accent 1/ })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');

      // A picture layout, its place filled by a dropped picture.
      await plus.click();
      await page.getByRole('button', { name: 'Photo' }).click();
      await expect(page.getByRole('button', { name: 'Add an image' })).toBeVisible();
      await expect.poll(async () => (await list()).length).toBe(5);
      const place = (await list())[2]!.objects.find((o) => o.origin?.role === 'picture')!;
      const at = await middle(place);
      const png = readFileSync('apps/operator/public/icon-192.png').toString('base64');
      await page.evaluate(
        ({ png, at: [clientX, clientY] }) => {
          const dt = new DataTransfer();
          dt.items.add(
            new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'photo.png', {
              type: 'image/png',
            }),
          );
          const o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY };
          const el = document.elementFromPoint(clientX, clientY)!;
          for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, o));
        },
        { png, at },
      );
      await expect(page.getByRole('button', { name: 'Add an image' })).toHaveCount(0);
      await expect.poll(async () => (await list())[2]!.objects.some((o) => o.type === 'image')).toBe(true);
      await shot(page, 'layouts-filled');

      // An imported slide in another layout keeps its words, in that layout's box.
      await cards.nth(3).click();
      await page.getByRole('button', { name: 'Layout', exact: true }).click();
      await page.getByRole('button', { name: 'Opening' }).click();
      await expect
        .poll(async () => {
          const s = (await list())[3]!;
          return [s.layout, s.objects.find((o) => o.origin?.ph === 'ctrTitle')?.text];
        })
        .toEqual([layout('Opening'), 'Pictures']);

      // The file's themes, one of them for every slide.
      await cards.nth(0).click();
      await page.getByRole('button', { name: 'Theme', exact: true }).click();
      const own = page.getByRole('region', { name: 'In this deck' }).getByRole('button');
      await expect(own).toHaveCount(2);
      await expect(own.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await own.nth(1).click();
      await shot(page, 'layouts-theme');
      await page.getByRole('button', { name: 'Use on every slide' }).click();
      await expect
        .poll(async () => (await list()).map((s) => s.objects[0]!.fill?.r))
        .toEqual([16, 16, 16, 16, 16]);

      // All of it is still there after a reload.
      await page.reload();
      await expect(cards).toHaveCount(5);
      await cards.nth(1).click();
      await plus.click();
      expect(await picked()).toBe('Warm & Calm');
      await expect(names).toHaveText(['Opening', 'Photo', 'Extra picture']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('a deck gives back the file it was imported from, and a deck made here offers none', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await onHub(async (a, deck) => {
    const page = await maria(browser);
    // The search box is there before the home page that takes the file.
    await expect(page.getByRole('button', { name: /^Sermon/ })).toBeVisible();
    await drag(page, '.decks-top', [{ name: 'Camp.pptx', type: PPTX, data: deck }]);
    await page.getByRole('link', { name: 'Open deck' }).click({ timeout: 60_000 });
    await expect(page.getByLabel('Deck title')).toHaveValue('Camp');
    const camp = async () =>
      ((await (await a.get('presentations')).json()) as Deck[]).find((d) => d.title.startsWith('Camp'))!;
    const downloads = async () => {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Download' }).click();
      await expect(page.getByRole('menuitem', { name: 'Download as PowerPoint' })).toBeVisible();
    };
    const original = page.getByRole('menuitem', { name: 'Download the original file' });

    // Renamed and with a slide less, it is still the whole file, under the deck's name.
    const d = await camp();
    const less = { ...d, title: 'Camp 2027' };
    less.sections = [{ ...d.sections[0]!, slides: d.sections[0]!.slides.slice(1) }, ...d.sections.slice(1)];
    expect((await a.put(`presentations/${d.id}`, { data: less })).ok()).toBe(true);
    await expect(page.getByLabel('Deck title')).toHaveValue('Camp 2027');
    await downloads();
    await shot(page, 'original-menu');
    const got = page.waitForEvent('download');
    await original.click();
    const file = await got;
    expect(file.suggestedFilename()).toBe('Camp 2027.pptx');
    expect(readFileSync((await file.path())!).equals(deck)).toBe(true);
    await expect(page.getByText(/Changes made in ordo aren’t in it/)).toBeVisible();

    // The hub does not answer: it says so, and nothing is downloaded.
    // On the context: the page's service worker is who asks.
    await page.context().route('**/api/v1/files/**', (r) => r.abort());
    await downloads();
    await original.click();
    await expect(page.getByText(/Downloading the original did not work: .*hub doesn’t answer/)).toBeVisible();

    await page.goto(`${DECKS}/#/`);
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).not.toHaveValue('Camp 2027');
    await downloads();
    await expect(original).toHaveCount(0);
  });
});
