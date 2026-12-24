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
