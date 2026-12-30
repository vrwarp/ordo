import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/defaults.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** Handouts in Decks (prd/11 J12.1 to J12.3): one test for each journey. */
const PORT = portOf('decks-handout', 0);
const DECKS = `http://decks.localhost:${PORT}`;
/** The operate PIN reversed (ORDO_DEV_PIN). */
const EDIT_PIN = '018642';
const SHOTS = process.env.ORDO_SHOTS;
const LONG = 'Growing together through a long winter: what the first church did when the money ran out';

/** A talk of `count` slides, each with a private note, and one more that is skipped. */
async function talk(count: number, title: string): Promise<string> {
  const a = await hubApi(PORT);
  const slide = (n: string, more = {}) => ({
    id: `s${n}`,
    notes: `Private ${n}`,
    objects: [
      {
        id: `t${n}`,
        type: 'text',
        box: { x: 160, y: 380, w: 1600, h: 320, rotation: 0 },
        text: `Point ${n}`,
        style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 130 },
        opacity: 1,
      },
    ],
    ...more,
  });
  const slides = Array.from({ length: count }, (_, i) => slide(String(i + 1)));
  slides.splice(1, 0, slide('skipped', { hidden: true }));
  const r = await a.post('presentations', {
    data: {
      title,
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides }],
      arrangements: [],
      archived: false,
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return ((await r.json()) as { id: string }).id;
}

/** The deck's print page, reached the way a speaker does: from its File menu. */
async function printPage(browser: Browser, id: string): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: SHOTS ? 2 : 1,
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(`${DECKS}/#/edit/${id}`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download' }).click();
  await page.getByRole('menuitem', { name: 'Print or save as PDF' }).click();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled({ timeout: 30_000 });
  return page;
}
const sheet = (page: Page, n: number) => page.locator(`[data-sheet="${n}"]`);
/** The sheets a printer gives. More than the page shows means that one ran over. */
const printed = async (page: Page, format: 'Letter' | 'A4') =>
  (await page.pdf({ format })).toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)?.length;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
  await page.pdf({ path: join(SHOTS, `${name}.pdf`), format: 'Letter' });
}

async function withHub(run: () => Promise<void>) {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    await run();
  } finally {
    hub.kill();
  }
}

test('J12.1: three slides to a sheet, each with lines to write on', ({ browser }) =>
  withHub(async () => {
    const page = await printPage(browser, await talk(7, LONG));
    await page.getByLabel('Handout, 3 per page').check();
    await expect(page.locator('[data-sheet]')).toHaveCount(3);
    await expect(sheet(page, 1).locator('img')).toHaveCount(3);
    await expect(sheet(page, 2)).toContainText('Page 2 of 3');
    // The last sheet has what is left, and no empty boxes.
    await expect(sheet(page, 3).locator('.handout-slide')).toHaveCount(1);
    await expect(sheet(page, 3).getByAltText('Slide 7')).toBeVisible();
    // The lines are beside their slide.
    const slide = (await sheet(page, 1).locator('img').first().boundingBox())!;
    const lines = (await sheet(page, 1).locator('.handout-lines').first().boundingBox())!;
    expect(lines.x).toBeGreaterThan(slide.x + slide.width);
    expect(lines.width).toBeGreaterThan(slide.width / 2);
    expect(Math.abs(lines.y - slide.y)).toBeLessThan(2);
    // The long title stays on one line, clear of the page's number.
    const title = (await sheet(page, 1).locator('header b').boundingBox())!;
    expect(title.height).toBeLessThan(30);
    await shot(page, 'J12.1');
    expect(await printed(page, 'Letter')).toBe(3);
    expect(await printed(page, 'A4')).toBe(3);
  }));

test('J12.2: a talk of 30 slides is 5 sheets, read left to right', ({ browser }) =>
  withHub(async () => {
    test.setTimeout(120_000);
    const page = await printPage(browser, await talk(30, 'Youth night'));
    await page.getByLabel('Handout, 6 per page').check();
    await expect(page.locator('[data-sheet]')).toHaveCount(5);
    // Thirty and not thirty-one: the skipped slide is left out.
    await expect(page.locator('.handout-slide img')).toHaveCount(30);
    const at = async (n: number) => (await page.getByAltText(`Slide ${n}`, { exact: true }).boundingBox())!;
    const [one, two, three] = [await at(1), await at(2), await at(3)];
    expect(two.x).toBeGreaterThan(one.x + one.width);
    expect(two.y).toBe(one.y);
    expect(three.x).toBe(one.x);
    expect(three.y).toBeGreaterThan(one.y + one.height);
    await shot(page, 'J12.2');
    expect(await printed(page, 'Letter')).toBe(5);
    expect(await printed(page, 'A4')).toBe(5);
  }));

test('J12.3: the file is named after the deck and has none of the notes', ({ browser }) =>
  withHub(async () => {
    const page = await printPage(browser, await talk(4, 'Youth night'));
    await page.getByLabel('With notes').check();
    await expect(page.locator('.print')).toContainText('Private 1');
    for (const layout of ['Handout, 3 per page', 'Handout, 6 per page']) {
      await page.getByLabel(layout).check();
      await expect(sheet(page, 1)).toBeVisible();
      await expect(page.locator('.print')).not.toContainText('Private');
    }
    // A browser names the PDF after the page.
    await expect(page).toHaveTitle('Youth night');
  }));
