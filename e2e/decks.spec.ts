import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { textDeck } from './pptxdecks.ts';
import { auditTargets } from './touchaudit.ts';

closeContextsAfterEach(test);

/** Decks (design/31): its home, its editor saving by itself, presenting, and two people in one deck. */
const PORT = portOf('decks', 0);
const DECKS = `http://decks.localhost:${PORT}`;
/** The operate PIN reversed (ORDO_DEV_PIN). */
const EDIT_PIN = '018642';

async function person(browser: Browser, name: string, options?: BrowserContextOptions): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await ctx.newPage();
  await page.addInitScript((n) => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', n);
  }, name);
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  return page;
}

type Deck = {
  id: string;
  title: string;
  sections: { slides: { id: string; hidden?: boolean; secondOf?: { by: string }; notes?: string }[] }[];
};
const slidesOf = (d: Deck) => d.sections.flatMap((s) => s.slides);

test('a speaker makes a deck, it saves by itself, and they present it with notes and a clicker', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const decks = async () => (await (await a.get('presentations')).json()) as Deck[];
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    const title = page.getByLabel('Deck title');
    await expect(title).toBeVisible();
    await title.fill('Youth night');

    // Notes on the first slide; nothing is pressed to save.
    const notes = page.locator('[data-notes-dock="expanded"] textarea');
    await notes.fill('Welcome everyone');
    await expect
      .poll(async () => (await decks()).find((d) => d.title === 'Youth night')?.sections[0]?.slides[0]?.notes)
      .toBe('Welcome everyone');
    const deck = (await decks()).find((d) => d.title === 'Youth night')!;

    // A new slide from a layout, right after this one.
    const before = slidesOf(deck).length;
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points' }).click();
    await expect
      .poll(async () => slidesOf((await decks()).find((d) => d.id === deck.id)!).length)
      .toBe(before + 1);

    // Present fills this screen in this very tab, every time; the arrow beside it has the other places, not remembered.
    const presentInWindow = async () => {
      const opened = page.context().waitForEvent('page');
      await page.getByRole('button', { name: 'Where to present' }).click();
      await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
      const show = await opened;
      expect(new URL(show.url()).searchParams.get('where')).toBe('window');
      await expect(page.locator('.presenter')).toBeVisible();
      return show;
    };
    const over = page.locator('.show-here');
    const slides = page.frameLocator('.show-here iframe');
    const filled = () => page.evaluate(() => document.fullscreenElement?.className);
    const tabs = page.context().pages().length;
    const presentHere = async () => {
      await page.getByRole('button', { name: 'Present', exact: true }).click();
      await expect.poll(filled).toBe('show-here');
      await expect(slides.locator('#out')).toBeVisible();
    };
    const backInEditor = async () => {
      await expect(over).toHaveCount(0);
      expect(await filled()).toBeUndefined();
      await expect(page.getByLabel('Deck title')).toBeVisible();
      await expect(page.locator('#root')).not.toHaveAttribute('inert');
    };
    await page.locator('.ed-slide-card').first().click();
    await presentHere();
    expect(page.context().pages()).toHaveLength(tabs);
    // The slide is drawn, not black.
    await expect
      .poll(async () => {
        const { data } = decodePng(await page.screenshot());
        return data.some((v, k) => k % 4 !== 3 && v > 100);
      })
      .toBe(true);
    // A clicker, then the bar that a moved mouse shows; the editor is left on the slide shown last.
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
    await page.keyboard.press('PageDown');
    await page.mouse.move(300, 300);
    await page.mouse.move(320, 320);
    // Not a click: headless Chromium in full screen gives the frame, a process of its own, no mouse buttons.
    await slides.getByRole('button', { name: 'End show' }).dispatchEvent('click');
    await backInEditor();
    await expect(page.locator('.ed-slide-card').nth(1)).toHaveClass(/\bsel\b/);
    // Escape ends it, and so does the browser when it leaves full screen by itself.
    await presentHere();
    await page.keyboard.press('Escape');
    await backInEditor();
    await presentHere();
    await page.evaluate(() => document.exitFullscreen());
    await backInEditor();
    // A reload in the middle of one leaves the editor, and the next one runs.
    await presentHere();
    await page.reload();
    await backInEditor();
    await presentHere();
    await page.keyboard.press('Escape');
    await backInEditor();
    await page.locator('.ed-slide-card').first().click();
    // A window for a call that is closed can be opened again: the show and the notes stay.
    const call = await presentInWindow();
    await call.close();
    await expect(page.locator('[data-window-closed]')).toBeVisible();
    await page.getByRole('button', { name: 'End show' }).click();
    // No second screen here: it says so, and starts nothing.
    await page.getByRole('button', { name: 'Where to present' }).click();
    await page.getByRole('menuitem', { name: 'Present on the other screen' }).click();
    await expect(page.getByText(/^No second screen was found/)).toBeVisible();
    await expect(page.locator('.presenter')).toHaveCount(0);
    const show = await presentInWindow();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('[data-count]')).toHaveText(new RegExp(`^1 / ${before + 1}$`));
    await expect(page.locator('.notes-text')).toHaveText('Welcome everyone');
    // A clicker on either window.
    await page.bringToFront();
    await page.keyboard.press('PageDown');
    await expect(page.locator('[data-count]')).toHaveText(/^2 \//);
    await show.bringToFront();
    await show.keyboard.press('PageDown');
    await expect(page.locator('[data-count]')).toHaveText(/^3 \//);
    await show.keyboard.press('PageUp');
    await expect(page.locator('[data-count]')).toHaveText(/^2 \//);

    // Decks reloads by accident: the show and its window go on.
    await page.bringToFront();
    await page.reload();
    await expect(page.locator('[data-count]')).toHaveText(/^2 \//);
    await page.keyboard.press('PageDown');
    await expect(page.locator('[data-count]')).toHaveText(/^3 \//);

    const closed = show.waitForEvent('close');
    await page.getByRole('button', { name: 'End show' }).click();
    await closed;
    await expect(title).toHaveValue('Youth night');

    // Home: found by a word in the notes, and used again.
    await page.getByRole('link', { name: 'Decks home' }).first().click();
    await page.getByRole('searchbox').fill('welcome');
    await expect(page.locator('.deck-card')).toHaveCount(1);
    await page.locator('.deck-card').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Make a copy' }).click();
    await expect.poll(async () => (await decks()).length).toBe(2);
    // The copy is open, named for a Sunday.
    await expect(title).toHaveValue(/^Youth night \(\w+ \d+\)$/);
  } finally {
    hub.kill();
  }
});

test('a show can repeat, for that one time (design/37)', async ({ browser }) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const slides = ['r1', 'r2'].map((id) => ({ id, objects: [], durationMs: 1500 }));
    const made = await a.post('presentations', {
      data: {
        title: 'Lobby',
        kind: 'slides',
        sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const page = await person(browser, 'Maria');
    await page.goto(`${DECKS}/#/edit/${((await made.json()) as { id: string }).id}`);
    const show = async (how: string) => {
      const opened = page.context().waitForEvent('page');
      await page.getByRole('button', { name: 'Where to present' }).click();
      await page.getByRole('menuitem', { name: how }).click();
      await opened;
      await page.bringToFront();
    };
    const count = page.locator('[data-count]');
    {
      const opened = page.context().waitForEvent('page');
      await page.getByRole('button', { name: 'Where to present' }).click();
      await page.getByRole('menuitem', { name: 'Repeat…' }).click();
      await page.getByRole('radio', { name: /A window/ }).click();
      await page.getByRole('button', { name: 'Start repeating' }).click();
      await opened;
      await page.bringToFront();
    }
    for (const n of [1, 2, 1, 2]) await expect(count).toHaveText(new RegExp(`^${n} / 2$`));
    await page.getByRole('button', { name: 'End show' }).click();
    await expect(page.getByLabel('Deck title')).toHaveValue('Lobby');
    // The next show of the same deck stops at its last slide.
    await page.locator('.ed-slide-card').first().click();
    await show('Present in a window for a video call');
    await expect(count).toHaveText(/^2 \/ 2$/);
    await page.waitForTimeout(3500);
    await expect(count).toHaveText(/^2 \/ 2$/);
    await page.getByRole('button', { name: 'End show' }).click();
  } finally {
    hub.kill();
  }
});

test('two people in one deck: one edits a slide at a time, and a clash keeps both versions', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const maria = await person(browser, 'Maria');
    const sam = await person(browser, 'Sam');
    await maria.getByRole('button', { name: /^Sermon/ }).click();
    await maria.getByRole('button', { name: 'Create deck' }).click();
    await expect(maria.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(maria.url())![1]!;
    const deck = async () => (await (await a.get(`presentations/${id}`)).json()) as Deck;
    const notes = (p: Page) => p.locator('[data-notes-dock="expanded"] textarea');
    await sam.goto(`${DECKS}/#/edit/${id}`);
    await expect(notes(sam)).toBeEditable();

    // Maria types: the slide is hers, and Sam sees both that and her words.
    await notes(maria).fill('From Maria');
    await expect(sam.locator('[data-lock-held]')).toContainText('Maria is editing this slide');
    await expect(notes(sam)).toHaveValue('From Maria');
    await expect(notes(sam)).not.toBeEditable();

    // Asked for and handed over.
    await sam.getByRole('button', { name: 'Ask for it' }).click();
    await expect(maria.locator('[data-lock-asked]')).toContainText('Sam wants to edit this slide');
    await maria.getByRole('button', { name: 'Hand over' }).click();
    await expect(notes(sam)).toBeEditable();
    await notes(sam).fill('From Sam');
    await expect(notes(maria)).toHaveValue('From Sam');

    // Maria takes it back.
    await maria.getByRole('button', { name: 'Take over' }).click();
    await expect(notes(maria)).toBeEditable();
    await expect(sam.locator('.toast')).toContainText('Maria took over');
    await notes(maria).fill('Maria again');
    await expect.poll(async () => slidesOf(await deck())[0]!.notes).toBe('Maria again');

    // Sam's network goes; the slide changes on both sides.
    await sam.getByRole('button', { name: 'Take over' }).click();
    await expect(notes(sam)).toBeEditable();
    await notes(sam).fill('Sam before');
    await expect(notes(maria)).toHaveValue('Sam before');
    await sam.context().setOffline(true);
    await notes(sam).fill('Sam offline');
    await expect(maria.locator('[data-lock-held]')).toContainText('Sam is offline', { timeout: 20_000 });
    await maria.getByRole('button', { name: 'Take over' }).click();
    await expect(notes(maria)).toBeEditable({ timeout: 20_000 });
    await notes(maria).fill('Maria online');
    await expect.poll(async () => slidesOf(await deck())[0]!.notes).toBe('Maria online');
    const n = slidesOf(await deck()).length;
    await sam.context().setOffline(false);
    await expect.poll(async () => slidesOf(await deck()).length, { timeout: 40_000 }).toBe(n + 1);
    const [first, second] = slidesOf(await deck());
    expect(first!.notes).toBe('Maria online');
    expect(second).toMatchObject({ notes: 'Sam offline', hidden: true, secondOf: { by: 'Sam' } });
  } finally {
    hub.kill();
  }
});

test('a passage comes as slides that fit, a slide from another deck joins, and the look changes them all', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    // The Bible services are not asked from a test: the hub's answers are made up here.
    const page = await person(browser, 'Maria');
    await page.route('**/api/v1/bible', (r) =>
      r.fulfill({
        json: {
          configured: { esv: true, apiBible: true },
          translations: [
            { id: 'ESV', name: 'English Standard Version', by: 'esv' },
            { id: 'NIV', name: 'New International Version', by: 'apiBible' },
          ],
        },
      }),
    );
    await page.route('**/api/v1/bible/passage?*', (r) =>
      r.fulfill({
        json: {
          translation: 'NIV',
          reference: 'Psalm 23',
          provider: 'api.bible',
          copyright: 'A copyright line',
          verses: [1, 2, 3, 4, 5, 6].map((verse) => ({
            chapter: 23,
            verse,
            text: 'Made up words of about the length of a verse, said twice, made up words again.',
          })),
        },
      }),
    );
    await page.route('**/api/v1/bible/credits', (r) =>
      r.fulfill({
        json: {
          credits: [
            { id: 'ESV', name: 'English Standard Version', by: 'esv', notice: ['An ESV notice'] },
            { id: 'NIV', name: 'New International Version', by: 'apiBible', notice: ['A NIV notice'] },
          ],
        },
      }),
    );
    // No key on this hub yet, so no link; with one, the copyright page.
    await expect(page.getByRole('button', { name: /^Lesson/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bible copyright' })).toHaveCount(0);
    await page.reload();
    await page.getByRole('link', { name: 'Bible copyright' }).click();
    await expect(page.locator('[data-bible-credit]')).toHaveCount(2);
    await expect(page.locator('[data-bible-credit="ESV"]')).toContainText('An ESV notice');
    await page.goto(`${DECKS}/#/`);
    await page.getByRole('button', { name: /^Lesson/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    // Changed, or it would not be kept.
    await page.getByLabel('Deck title').fill('Last week');
    await page.getByRole('link', { name: 'Decks home' }).first().click();
    await page.getByRole('button', { name: /^Announcements/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toHaveValue('Announcements');
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    type Full = {
      sections: {
        slides: {
          scripture?: { ref: unknown };
          objects: { type: string; text?: string; origin?: { ph?: string }; style?: { color: unknown } }[];
        }[];
      }[];
    };
    const slides = async () =>
      ((await (await a.get(`presentations/${id}`)).json()) as Full).sections.flatMap((s) => s.slides);

    const tools = page.getByRole('button', { name: 'Insert', exact: true });
    await tools.click();
    await page.getByRole('menuitem', { name: 'Bible passage…' }).click();
    await page.getByLabel('Passage', { exact: true }).fill('ps 23');
    await expect(page.locator('[data-bible-ref]')).toHaveText('Psalm 23');
    await page.getByLabel('Translation').selectOption('NIV');
    await expect(page.getByRole('link', { name: 'Bible text from API.Bible' })).toBeVisible();
    await page.getByRole('button', { name: /^Add \d slides$/ }).click();
    await expect.poll(async () => (await slides()).filter((s) => s.scripture).length).toBeGreaterThan(1);
    const texts = (await slides()).flatMap((s) => s.objects.flatMap((o) => (o.text ? [o.text] : [])));
    expect(texts.some((t) => /^Psalm 23:1–\d \(NIV\)$/.test(t))).toBe(true);

    await tools.click();
    await page.getByRole('menuitem', { name: 'Slides from a deck or file…' }).click();
    await page.getByRole('searchbox', { name: 'Text on the slide' }).fill('small groups');
    await page.locator('.slide-finder button').first().click();
    const n = (await slides()).length;
    await page.getByRole('button', { name: 'Add slide', exact: true }).click();
    await expect.poll(async () => (await slides()).length).toBe(n + 1);

    await page.getByRole('button', { name: 'Theme', exact: true }).click();
    await page.getByRole('button', { name: 'Night' }).click();
    await page.getByRole('button', { name: 'Use on every slide' }).click();
    await expect
      .poll(async () => {
        const titles = (await slides()).flatMap((s) => s.objects.filter((o) => o.origin?.ph === 'title'));
        return new Set(titles.map((o) => JSON.stringify(o.style!.color))).size;
      })
      .toBe(1);
  } finally {
    hub.kill();
  }
});

test('a deck is handed out: on paper, as PowerPoint, and as a file another ordo opens', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const decks = async () => (await (await a.get('presentations')).json()) as Deck[];
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await page.locator('[data-notes-dock="expanded"] textarea').fill('Welcome <everyone> & all');
    await page.getByLabel('Deck title').fill('Hand out');

    // PowerPoint: the unsaved words are in it. The file keeps its parts as they are, so they can be read here.
    const download = async () => {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Download' }).click();
    };
    await download();
    const got = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Download as PowerPoint' }).click();
    const pptx = await got;
    expect(pptx.suggestedFilename()).toBe('Hand out.pptx');
    const bytes = readFileSync((await pptx.path())!);
    const count = slidesOf((await decks())[0]!).length;
    expect(bytes.includes(`ppt/slides/slide${count}.xml`)).toBe(true);
    expect(bytes.includes('Welcome &lt;everyone&gt; &amp; all')).toBe(true);

    // The deck file, opened again: the same slides under new ids.
    await download();
    const got2 = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: /deck file/ }).click();
    const file = await got2;
    expect(file.suggestedFilename()).toBe('Hand out.ordo');
    await page.goto(`${DECKS}/#/import`);
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'Hand out.ordo',
        mimeType: '',
        buffer: readFileSync((await file.path())!),
      });
    await expect.poll(async () => (await decks()).length).toBe(2);
    const [one, two] = await decks();
    expect(slidesOf(two!).map((s) => s.notes)).toEqual(slidesOf(one!).map((s) => s.notes));
    expect(two!.id).not.toBe(one!.id);
    expect(slidesOf(two!)[0]!.id).not.toBe(slidesOf(one!)[0]!.id);

    // Paper: a page for every slide, then with the notes as words.
    await page.goto(`${DECKS}/#/print/${one!.id}`);
    await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('.print-page img')).toHaveCount(count);
    const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)?.length;
    expect(pages(await page.pdf({ preferCSSPageSize: true }))).toBe(count);
    await page.getByLabel('With notes').check();
    await expect(page.locator('.print-notes').first()).toContainText('Welcome <everyone> & all');
    expect(pages(await page.pdf({ preferCSSPageSize: true }))).toBe(count);
  } finally {
    hub.kill();
  }
});

test('a link shows one deck to someone without a PIN, who comments; ending it closes the door', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await page.getByLabel('Deck title').fill('For Pastor Lee');
    await page.locator('[data-notes-dock="expanded"] textarea').fill('Only for me');
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Make a link' }).click();
    const url = await page.getByLabel('The link').inputValue();
    expect(url).toMatch(/#\/shared\/[\w-]+\.[\w-]+$/);

    const lee = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    const asked: string[] = [];
    lee.on('request', (r) => asked.push(r.url()));
    await lee.goto(url);
    await expect(lee.getByRole('heading', { name: 'For Pastor Lee' })).toBeVisible();
    await expect(lee.getByAltText('Slide 1')).toBeVisible();
    await expect(lee.locator('body')).not.toContainText('Only for me');
    // Nothing of the hub but the link's own routes, and the secret in none of them.
    const secret = url.split('.').pop()!;
    const calls = asked.filter((u) => u.includes('/api/'));
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.filter((u) => !u.includes('/api/v1/shared/'))).toEqual([]);
    expect(asked.filter((u) => u.includes(secret))).toEqual([]);

    const box = lee.getByLabel('Comment on slide 2');
    const second = lee.locator('section').nth(1);
    const send = second.getByRole('button', { name: 'Send' });
    // Her name is asked from the start: writing does not move the button.
    const under = async () => (await send.boundingBox())!.y - (await box.boundingBox())!.y;
    const before = await under();
    await box.fill('Is this the right passage?');
    expect(await under()).toBe(before);
    await second.getByLabel('Your name').fill('Lee');
    await send.click();
    await expect(lee.locator('.comment')).toContainText('Is this the right passage?');

    // Maria hears of it, answers and resolves; what she changes reaches the link's page.
    await page.getByRole('button', { name: 'Close' }).first().click();
    await page.getByLabel('Deck title').fill('For Pastor Lee, again');
    await expect(lee.getByRole('heading', { name: 'For Pastor Lee, again' })).toBeVisible({
      timeout: 25_000,
    });
    await page.getByRole('button', { name: 'Comments (1)' }).click({ timeout: 20_000 });
    const panel = page.locator('[data-comments]');
    // A half-written comment waits on its slide while another one is open, and while the panel is closed.
    const mine = panel.getByLabel('Comment on this slide');
    const card = (n: number) => page.locator('[data-slide-id]').nth(n - 1);
    await card(1).click();
    await mine.fill('Not sent yet');
    await card(3).click();
    await expect(mine).toHaveValue('');
    await card(1).click();
    await expect(mine).toHaveValue('Not sent yet');
    await page.getByRole('button', { name: 'Close comments' }).click();
    await page.getByRole('button', { name: 'Comments (1)' }).click();
    await expect(mine).toHaveValue('Not sent yet');
    await mine.fill('');
    await panel.getByRole('button', { name: 'All slides' }).click();
    await expect(panel).toContainText('Slide 2');
    await expect(panel.locator('.comment')).toContainText('Lee');
    await panel.getByRole('button', { name: 'Reply' }).click();
    await panel.getByLabel('Reply', { exact: true }).fill('Yes, it is');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect(panel).toContainText('Yes, it is');
    await panel.getByRole('button', { name: 'Resolve' }).click();
    await expect(page.getByRole('button', { name: 'Comments', exact: true })).toBeVisible();
    await expect(lee.locator('.comment')).toContainText('Resolved by Maria', { timeout: 25_000 });

    await page.getByRole('button', { name: 'Share', exact: true }).click();
    // Ending it with its comments asks first, and says what goes: Lee's comment, and Maria's answer to it.
    await page.getByRole('button', { name: 'End it and delete its 1 comment…' }).click();
    const sure = page.getByRole('dialog', { name: 'End the link and delete 1 comment and 1 answer?' });
    await sure.getByRole('button', { name: 'Cancel' }).click();
    await expect(sure).toHaveCount(0);
    await expect(lee.locator('.comment')).toContainText('Is this the right passage?');
    await page.getByRole('button', { name: 'End it', exact: true }).click();
    await expect(page.locator('[data-links]')).toHaveCount(0);
    await lee.reload();
    await expect(lee.locator('[data-link-problem]')).toContainText('This link has ended');
  } finally {
    hub.kill();
  }
});

test('PowerPoint files come in together, into the folder chosen for them', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const dir = mkdtempSync(join(tmpdir(), 'ordo-decks-'));
  try {
    const a = await hubApi(PORT);
    const folder = (await (await a.post('folders', { data: { name: 'Youth' } })).json()) as { id: string };
    const file = readFileSync(await textDeck(dir));
    const page = await person(browser, 'Maria');
    await page.goto(`${DECKS}/#/import`);
    await page.getByLabel('Save to folder').selectOption(folder.id);
    const pptx = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles([
        { name: 'First.pptx', mimeType: pptx, buffer: file },
        { name: 'Second.pptx', mimeType: pptx, buffer: file },
        { name: 'Broken.pptx', mimeType: pptx, buffer: Buffer.from('not a deck') },
      ]);
    await expect(page.locator('[data-import-summary]')).toContainText('2 of', { timeout: 60_000 });
    await expect
      .poll(async () =>
        ((await (await a.get('presentations')).json()) as (Deck & { folderId?: string })[])
          .filter((d) => d.folderId === folder.id)
          .map((d) => d.title)
          .sort(),
      )
      .toEqual(['First', 'Second']);
    await page.goto(`${DECKS}/#/`);
    await page.getByRole('button', { name: 'Youth', exact: true }).click();
    await expect(page.locator('.deck-card')).toHaveCount(2);
  } finally {
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The iPad's own project needs WebKit; this holds the sizes and that nothing needs a mouse, in any browser. */
for (const [name, viewport] of [
  ['landscape', { width: 1194, height: 834 }],
  ['portrait', { width: 834, height: 1194 }],
] as const)
  test(`on a touch screen (${name}) every control of Decks’ pages can be reached with a finger`, async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const hub = HubProcess.fresh(PORT);
    await hub.start();
    try {
      const ctx = await browser.newContext({
        viewport,
        hasTouch: true,
        isMobile: true,
      });
      const page = await ctx.newPage();
      await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Maria'));
      await page.goto(`${DECKS}/`);
      await page.locator('input.pin').fill(EDIT_PIN);
      await page.getByRole('button', { name: 'OK' }).tap();
      const misses = await auditTargets(page, 'new deck', '.app.decks', []);
      await page.getByRole('button', { name: /^Sermon/ }).tap();
      await page.getByRole('button', { name: 'Create deck' }).tap();
      await expect(page.getByLabel('Deck title')).toBeVisible();
      await page.getByRole('button', { name: 'Comments', exact: true }).tap();
      await page.getByLabel('Comment on this slide').fill('Hello');
      await page.locator('[data-comments]').getByRole('button', { name: 'Send' }).tap();
      await expect(page.locator('.comment')).toHaveCount(1);
      misses.push(...(await auditTargets(page, 'editor and comments', '.app.decks', [])));
      // A show on this screen can be ended with a finger: the bar is there at the start and comes back with a tap.
      await page.getByRole('button', { name: 'Present', exact: true }).tap();
      const slides = page.frameLocator('.show-here iframe');
      const shown = slides.locator('body.show-controls .show-bar');
      await expect(shown).toBeVisible();
      await expect(slides.locator('body.show-controls')).toHaveCount(0);
      // Not real taps: headless Chromium in full screen gives none to the frame, a process of its own.
      await slides.locator('#out').dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
      await expect(shown).toBeVisible();
      await slides.getByRole('button', { name: 'End show' }).dispatchEvent('click');
      await expect(page.locator('.show-here')).toHaveCount(0);
      // The top bar fits: its last control is inside the screen.
      const bar = await page.getByRole('button', { name: 'Present', exact: true }).boundingBox();
      expect(bar!.x + bar!.width).toBeLessThanOrEqual(viewport.width);
      // The comments cover neither the top bar nor the slide.
      const panel = (await page.locator('.comments-panel').boundingBox())!;
      const sheet = (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!;
      expect(bar!.y + bar!.height).toBeLessThanOrEqual(panel.y);
      expect(sheet.x + sheet.width <= panel.x + 1 || sheet.y + sheet.height <= panel.y + 1).toBe(true);
      await page.getByRole('button', { name: 'Close comments' }).tap();
      await page.getByRole('button', { name: 'More', exact: true }).tap();
      await page.getByRole('menuitem', { name: 'Share a link…' }).tap();
      await page.getByRole('button', { name: 'Make a link' }).tap();
      await expect(page.getByLabel('The link')).toBeVisible();
      misses.push(...(await auditTargets(page, 'share', '[role=dialog]', [])));
      const url = await page.getByLabel('The link').inputValue();
      await page.goto(url);
      await expect(page.getByAltText('Slide 1')).toBeVisible();
      misses.push(...(await auditTargets(page, 'link page', '.shared', [])));
      await page.goto(`${DECKS}/#/`);
      await expect(page.locator('.deck-card')).toHaveCount(1);
      misses.push(...(await auditTargets(page, 'home', '.app.decks', [])));
      await page.getByRole('link', { name: 'Import' }).tap();
      await expect(page.getByRole('heading', { name: 'Import decks' })).toBeVisible();
      misses.push(...(await auditTargets(page, 'import', '.app.decks', [])));
      expect(misses).toEqual([]);
    } finally {
      hub.kill();
    }
  });

test('the editor could not be downloaded: Try again opens the deck; while a show is on no page is reloaded for it', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const made = await a.post('presentations', {
      data: {
        title: 'Placeholder deck',
        kind: 'slides',
        sections: [{ id: 's', label: 'Slides', short: 'S', slides: [{ id: 'p1', objects: [] }] }],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    // No worker, as on a first visit: it would have the file from its own store.
    const page = await person(browser, 'Maria', { serviceWorkers: 'block' });
    // Until mended, not once: the build asks for a file ahead of importing it (split-full.spec.ts (g)).
    const lose = async (name: string) => {
      const file = new RegExp(`/assets/${name}-[^/]+\\.js$`);
      let lost = 0;
      await page.route(file, (route) => {
        lost++;
        return route.abort('connectionreset');
      });
      return { lost: () => lost, mend: () => page.unroute(file) };
    };
    let loads = 0;
    page.on('load', () => {
      loads++;
    });
    const again = page.getByRole('button', { name: 'Try again' });
    const title = page.getByLabel('Deck title');
    const failed = (name: string) => page.locator(`[data-page-error="${name}"]`);
    const card = page.locator('.deck-card', { hasText: 'Placeholder deck' }).getByRole('link').first();

    const editor = await lose('EditorView');
    await card.click();
    await expect(failed('edit')).toBeVisible();
    expect(editor.lost()).toBeGreaterThan(0);
    // Its way out is the home page: there is no menu.
    await expect(failed('edit')).not.toContainText('menu');
    await page.getByRole('link', { name: 'Back to decks' }).click();
    await card.click();
    await expect(failed('edit')).toBeVisible();
    await editor.mend();
    await again.click();
    // Before: the same box again, for this deck and every other, until the page was reloaded by hand.
    await expect(title).toHaveValue('Placeholder deck', { timeout: 30_000 });

    // A page that fails during a show: this page drives it, so it is not reloaded.
    const importPage = await lose('ImportPage');
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Where to present' }).click();
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const show = await opened;
    await expect(page.locator('.presenter')).toBeVisible();
    await page.evaluate(() => {
      location.hash = '#/import';
    });
    await expect(failed('import')).toBeVisible();
    const before = loads;
    await again.click();
    await expect(page.locator('[data-page-held]')).toContainText('While you’re presenting');
    expect(loads).toBe(before);
    expect(show.isClosed()).toBe(false);
    await importPage.mend();
    await page.locator('[data-show-chip]').click();
    const closed = show.waitForEvent('close');
    await page.getByRole('button', { name: 'End show' }).click();
    await closed;
    // The show is over: now it may.
    await page.evaluate(() => {
      location.hash = '#/import';
    });
    await again.click();
    await expect(failed('import')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Import decks' })).toBeVisible();
  } finally {
    hub.kill();
  }
});
