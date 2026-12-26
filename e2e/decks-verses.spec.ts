import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { verseDeck } from './versedeck.ts';

closeContextsAfterEach(test);

/**
 * Bible verses in Decks, one test for each journey of design/33 §2. The hub has no Bible key and the World English
 * Bible comes with it, so nothing here asks a service on the internet; where the ESV is needed its answers are made up.
 */
const PORT = portOf('decks-verses', 0);
const DECKS = `http://decks.localhost:${PORT}`;

/** A green picture of 40 by 32 in the WebP file format. */
const WEBP_PICTURE = Buffer.from(
  'UklGRkIAAABXRUJQVlA4IDYAAAAQAwCdASooACAAPm02l0ikIyIhJWgAgA2JZwAALKXNOAAA/uX6P73LRSK//7F/K1/K1LYAAAA=',
  'base64',
);

let hub: HubProcess;
let a: APIRequestContext;
let made = 0;

test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  a = await hubApi(PORT);
});
test.afterAll(() => hub?.kill());

type TextBox = {
  id: string;
  type: string;
  text: string;
  runs?: { start: number; end: number; fontWeight?: number }[];
  style: { fontFamily: string; fontSizePx: number };
  passage?: { translation: string };
};
type Slide = { id: string; objects: TextBox[]; scripture?: { text: string } };

async function open(
  browser: Browser,
  opts: { narrow?: boolean; picture?: string; esv?: 'up' | 'down' } = {},
) {
  const deck = await (
    await a.post('presentations', { data: verseDeck(`verses-${++made}`, opts.picture) })
  ).json();
  const ctx = await browser.newContext(
    opts.narrow
      ? {
          viewport: { width: 390, height: 844 },
          screen: { width: 820, height: 1180 },
          hasTouch: true,
          isMobile: true,
        }
      : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  if (opts.esv) await withEsv(page, opts.esv);
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  await page.goto(`${DECKS}/#/edit/${deck.id}`);
  await expect(page.locator('[data-slide-id]')).toHaveCount(4);
  const slides = async (): Promise<Slide[]> =>
    (await (await a.get(`presentations/${deck.id}`)).json()).sections.flatMap(
      (s: { slides: Slide[] }) => s.slides,
    );
  return { page, slides };
}

/** A hub with keys for the ESV, the NIV and the NIrV: their answers made up, the rest the hub's own. */
async function withEsv(page: Page, how: 'up' | 'down') {
  const own = await (await a.get('bible')).json();
  own.configured = { esv: true, apiBible: true };
  own.translations.unshift(
    { id: 'ESV', name: 'English Standard Version', by: 'esv' },
    { id: 'NIV', name: 'New International Version', by: 'apiBible' },
    { id: 'NIrV', name: 'New International Reader’s Version', by: 'apiBible' },
  );
  await page.route('**/api/v1/bible', (r) => r.fulfill({ json: own }));
  await page.route(/bible\/passage\?.*translation=(ESV|NIV|NIrV)/, (r) =>
    how === 'down'
      ? r.fulfill({
          status: 502,
          json: { error: { code: 'bible_down', message: 'api.esv.org did not answer.' } },
        })
      : r.fulfill({
          json: {
            translation: new URL(r.request().url()).searchParams.get('translation'),
            reference: 'John 3:16',
            provider: 'esv.org',
            copyright: 'A copyright line',
            verses: [{ chapter: 3, verse: 16, text: 'Made up words where God so loved the world.' }],
          },
        }),
  );
}

async function spot(page: Page, x: number, y: number): Promise<[number, number]> {
  const c = (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!;
  return [c.x + (x / 1920) * c.width, c.y + (y / 1080) * c.height];
}
const card = (page: Page, n: number) => page.locator('[data-slide-id]').nth(n - 1);
/** `words` typed in the empty box of slide 2. */
async function typeInBox(page: Page, words: string) {
  await card(page, 2).click();
  await expect(card(page, 2)).toHaveAttribute('aria-current', 'true');
  await page.mouse.dblclick(...(await spot(page, 250, 465)));
  await expect(page.locator('#ordo-text-editor')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(words);
}
const boxOf = (s: Slide[], id = 'v2v') => s.flatMap((x) => x.objects).find((o) => o.id === id)!;
const offer = (page: Page) => page.getByRole('group', { name: 'Bible verse', exact: true });
/** The references of the slides that name a passage of `book`. */
const refsOf = (s: Slide[], book: string) =>
  s.flatMap((x) =>
    x.objects.flatMap((o) => (o.text?.startsWith(`${book} `) ? [o.text.slice(book.length + 1)] : [])),
  );
async function luke(page: Page) {
  await card(page, 4).click();
  await page.getByRole('button', { name: 'Bible passage', exact: true }).click();
  await page.keyboard.type('luke 1 26-38');
}

test('B1: a verse beside my point, in the box’s own look, and Undo gives the typing back', async ({
  browser,
}) => {
  // A picture in the WEBP file format on the slide with a verse in the World English Bible: two things of one name.
  const sent = await a.post('media', {
    multipart: { file: { name: 'leaf.webp', mimeType: 'image/webp', buffer: WEBP_PICTURE } },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const [picture] = [await sent.json()].flat() as { id: string }[];
  const { page, slides } = await open(browser, { picture: picture!.id });
  await typeInBox(page, 'john 3 16');
  await expect(offer(page)).toContainText('Turn into John 3:16');
  await expect(page.locator('.verse-ghost')).toBeVisible();
  // The label is no wider than the box.
  const [x0] = await spot(page, 160, 430);
  const [x1] = await spot(page, 1460, 430);
  const label = (await offer(page).boundingBox())!;
  expect(label.x + label.width).toBeLessThanOrEqual(x1 + 4);
  expect(label.x).toBeGreaterThanOrEqual(x0 - 4);
  // Typing is where it was: the cursor has not moved.
  await expect(page.locator('#ordo-text-editor')).toHaveValue('john 3 16');

  await page.keyboard.press('Tab');
  await expect(page.locator('#ordo-text-editor')).toHaveValue(
    /^For God so loved the world, .* eternal life\.\n— John 3:16 \(WEB-P\)$/,
  );
  await expect.poll(async () => boxOf(await slides()).passage?.translation).toBe('web-protestant');
  expect(boxOf(await slides()).style).toMatchObject({ fontFamily: 'Calibri', fontSizePx: 60 });
  await page.reload();
  await card(page, 2).click();
  await expect(card(page, 2).locator('img')).toBeVisible();

  await typeInBox(page, 'heb 11:8,17');
  await page.keyboard.press('Tab');
  await expect(page.locator('#ordo-text-editor')).toHaveValue(
    /^8 By faith.* 17 By faith.*\n— Hebrews 11:8, 17 \(WEB-P\)$/,
  );
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#ordo-text-editor')).toHaveValue('heb 11:8,17');
});

test('B1: a mention offers nothing, Escape sends the offer away, a slide of its own, and one too long', async ({
  browser,
}) => {
  const { page, slides } = await open(browser);
  await typeInBox(page, 'see Romans 8:28');
  await page.waitForTimeout(400);
  await expect(offer(page)).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('john 3 16');
  await expect(offer(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(offer(page)).toHaveCount(0);
  // Still typing in the box; other words are offered again.
  await page.keyboard.type('-17');
  await expect(offer(page)).toContainText('John 3:16–17');
  await offer(page)
    .getByRole('button', { name: /New slide/ })
    .hover();
  await expect(page.locator('.verse-draft')).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.locator('[data-slide-id]')).toHaveCount(5);
  await expect(card(page, 3)).toHaveAttribute('aria-current', 'true');
  await expect.poll(async () => refsOf(await slides(), 'John')).toEqual(['3:16–17 (WEB-P)']);
  expect(boxOf(await slides()).text).toBe('john 3 16-17');

  await typeInBox(page, 'romans 8 28-39');
  await expect(offer(page)).toContainText(/Romans 8:28–39\(WEB-P\): Make \d slides/);
  await page.keyboard.press('Tab');
  await expect.poll(async () => refsOf(await slides(), 'Romans').length).toBeGreaterThan(2);
  // The box is done with, and one Undo gives all of it back.
  expect(boxOf(await slides())).toBeUndefined();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => refsOf(await slides(), 'Romans')).toEqual([]);
  expect(boxOf(await slides()).text).toBe('romans 8 28-39');
});

test('B2: a long reading on slides that look like the team’s own', async ({ browser }) => {
  const { page, slides } = await open(browser);
  await luke(page);
  await expect(page.locator('.verse-draft')).toHaveCount(4);
  await expect(page.getByLabel('Look')).toHaveValue('v3');
  await expect(page.locator('.verse-draft').first()).toHaveAttribute(
    'aria-label',
    'New slide 1: Luke 1:26–29 (WEB-P)',
  );
  // One more, one fewer, by paragraph; the cursor stays in the field, so Enter adds them.
  await page.getByRole('button', { name: 'More slides' }).click();
  await expect(page.locator('.verse-draft')).toHaveCount(5);
  await page.getByRole('button', { name: 'Fewer slides' }).click();
  await page.locator('.verse-draft').nth(2).click();
  await page.getByRole('button', { name: 'By paragraph' }).click();
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => refsOf(await slides(), 'Luke'))
    .toEqual(['1:26–28 (WEB-P)', '1:29–33 (WEB-P)', '1:34–37 (WEB-P)', '1:38 (WEB-P)']);
  // The one looked at is open.
  await expect(card(page, 7)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.verse-ask')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('[data-slide-id]')).toHaveCount(4);

  // Parts of a chapter are apart; Escape leaves the deck alone.
  await page.getByRole('button', { name: 'Bible passage', exact: true }).click();
  await page.keyboard.type('heb 11:8-10, 17-19');
  await page.getByRole('button', { name: 'More slides' }).click({ trial: true });
  const drafts = page.locator('.verse-draft');
  await expect(drafts.first()).toHaveAttribute('aria-label', /Hebrews 11:8/);
  while ((await drafts.count()) < 2) await page.getByRole('button', { name: 'More slides' }).click();
  await expect(drafts.nth(0)).toHaveAttribute('aria-label', 'New slide 1: Hebrews 11:8–10 (WEB-P)');
  await expect(drafts.nth(1)).toHaveAttribute('aria-label', 'New slide 2: Hebrews 11:17–19 (WEB-P)');
  await page.keyboard.press('Escape');
  await expect(drafts).toHaveCount(0);
  await expect(page.locator('[data-slide-id]')).toHaveCount(4);

  // Words from elsewhere, in the deck's own quote layout.
  await page.getByRole('button', { name: 'Bible passage', exact: true }).click();
  await page.keyboard.type('psalm 23:1');
  await page.getByRole('button', { name: 'Paste the words instead' }).click();
  await page.getByLabel('Translation').fill('KJV');
  await page.getByLabel('The words').fill('1 The LORD is my shepherd; I shall not want.');
  await page.getByLabel('Look').selectOption('plain');
  await page.getByRole('button', { name: 'Add slide', exact: true }).click();
  await expect.poll(async () => refsOf(await slides(), 'Psalm')).toEqual(['23:1 (KJV)']);
});

test('B3: one verse moves with one press, words stay bold, and a split inside a verse joins again', async ({
  browser,
}) => {
  const { page, slides } = await open(browser);
  await luke(page);
  await expect(page.locator('.verse-draft')).toHaveCount(4);
  await page.keyboard.press('Enter');
  const luke4 = ['1:26–29 (WEB-P)', '1:30–33 (WEB-P)', '1:34–35 (WEB-P)', '1:36–38 (WEB-P)'];
  await expect.poll(async () => refsOf(await slides(), 'Luke')).toEqual(luke4);
  await card(page, 7).click();
  const bar = page.getByRole('toolbar', { name: 'Where the passage splits' });
  await expect(bar.getByRole('button', { name: 'Move verse 35 to the next slide' })).toBeVisible();
  await bar.getByRole('button', { name: 'Bring verse 36 here' }).click();
  await bar.getByRole('button', { name: 'Bring verse 37 here' }).click();
  await expect
    .poll(async () => refsOf(await slides(), 'Luke'))
    .toEqual(['1:26–29 (WEB-P)', '1:30–33 (WEB-P)', '1:34–37 (WEB-P)', '1:38 (WEB-P)']);

  // Bold on a word; the whole passage spread again keeps it, over three slides.
  await page.mouse.dblclick(...(await spot(page, 1200, 540)));
  await expect(page.locator('#ordo-text-editor')).toBeFocused();
  await page.mouse.dblclick(...(await spot(page, 1200, 540)));
  await page.keyboard.press('ControlOrMeta+b');
  const bold = async () =>
    (await slides()).flatMap((s) =>
      s.objects.flatMap((o) =>
        o.passage
          ? (o.runs ?? []).filter((r) => r.fontWeight === 700).map((r) => o.text.slice(r.start, r.end))
          : [],
      ),
    );
  await expect.poll(bold).toHaveLength(1);
  const [word] = await bold();
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Fewer slides' }).click();
  await expect.poll(async () => refsOf(await slides(), 'Luke').length).toBe(3);
  expect(await bold()).toEqual([word]);
  const three = refsOf(await slides(), 'Luke');

  // Inside a verse, at the cursor; Backspace at the start of the new slide brings it back.
  await card(page, 5).click();
  await page.mouse.dblclick(...(await spot(page, 1200, 540)));
  await expect(page.locator('#ordo-text-editor')).toBeFocused();
  await expect(bar.getByRole('button', { name: /^Split before/ })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(async () => refsOf(await slides(), 'Luke').length).toBe(4);
  await expect(card(page, 6)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#ordo-text-editor')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect.poll(async () => refsOf(await slides(), 'Luke')).toEqual(three);
  // With no pause between the keys, the cursor is at the new slide's first word in time for the second.
  const words = async () => (await slides()).flatMap((s) => s.objects.map((o) => o.text));
  const before = await words();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.keyboard.press('Backspace');
  }
  await page.waitForTimeout(1500);
  expect(await words()).toEqual(before);
});

test('B4: the words are ordinary text, and a change of translation keeps bold and says what it replaced', async ({
  browser,
}) => {
  const { page, slides } = await open(browser, { esv: 'up' });
  // The ESV has a monthly limit: only the press on "ESV" below asks for it, not the typing.
  const asked: string[] = [];
  page.on('request', (r) => {
    if (/bible\/passage\?.*ESV/.test(r.url())) asked.push(r.url());
  });
  await typeInBox(page, 'john 3 16');
  await expect(offer(page)).toContainText('Turn into John 3:16');
  await page.keyboard.press('Tab');
  const field = page.locator('#ordo-text-editor');
  await expect(field).toHaveValue(/^For God/);
  await expect(offer(page)).toHaveCount(0);
  await page.mouse.dblclick(...(await spot(page, 250, 465)));
  await expect(field).toBeFocused();
  // "loved", chosen by its place in the words.
  await field.evaluate((el: HTMLTextAreaElement) => {
    const i = el.value.indexOf('loved');
    el.setSelectionRange(i, i + 5);
  });
  await page.keyboard.press('ControlOrMeta+b');
  // The end left out, as anywhere: typed over.
  await field.evaluate((el: HTMLTextAreaElement) => {
    const i = el.value.indexOf(', but have');
    el.setSelectionRange(i, el.value.indexOf('\n'));
  });
  await page.keyboard.type('…');
  await expect(field).toHaveValue(/should not perish…\n— John 3:16 \(WEB-P\)$/);
  await page.keyboard.press('Escape');
  const frame = page.getByRole('group', { name: 'John 3:16 (WEB-P)' });
  await expect(frame.getByRole('button', { name: 'WEB-P' })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(700);
  expect(asked).toEqual([]);
  await frame.getByRole('button', { name: 'ESV' }).click();
  await expect(page.getByText('Your own changes to the words were replaced')).toBeVisible();
  await expect
    .poll(async () => boxOf(await slides()).text)
    .toBe('Made up words where God so loved the world.\n— John 3:16 (ESV)');
  const box = boxOf(await slides());
  expect(asked).toHaveLength(1);
  expect(box.runs?.filter((r) => r.fontWeight === 700).map((r) => box.text.slice(r.start, r.end))).toEqual([
    'loved',
  ]);
  // A slide of its own, in place of the box.
  await page
    .getByRole('group', { name: 'John 3:16 (ESV)' })
    .getByRole('button', { name: 'Make it a slide' })
    .click();
  await expect.poll(async () => refsOf(await slides(), 'John')).toEqual(['3:16 (ESV)']);
});

test('the ESV cannot be reached: a line says so and offers the World English Bible, which is never swapped in unasked', async ({
  browser,
}) => {
  const { page } = await open(browser, { esv: 'down' });
  await typeInBox(page, 'john 3 16 esv');
  // Nothing is asked for yet: the words shown are marked as another version's, the label says what Tab would do.
  await expect(offer(page)).toContainText('Look up John 3:16in the ESV');
  await expect(page.locator('.verse-ghost')).toBeVisible();
  await expect(page.locator('.verse-tag')).toHaveText('WEB-P preview');
  await page.keyboard.press('Tab');
  await expect(page.getByText('api.esv.org did not answer.')).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Use the WEB-P' }).click();
  await expect(offer(page)).toContainText('Turn into John 3:16');
  await page.keyboard.press('Tab');
  await expect(page.locator('#ordo-text-editor')).toHaveValue(/\n— John 3:16 \(WEB-P\)$/);
});

test('Bible passage: a translation with a monthly limit is asked for once, on Enter, however slowly it is typed', async ({
  browser,
}) => {
  const { page, slides } = await open(browser, { esv: 'up' });
  const asked: string[] = [];
  page.on('request', (r) => {
    if (/bible\/passage\?.*ESV/.test(r.url())) asked.push(r.url());
  });
  await card(page, 4).click();
  await page.getByRole('button', { name: 'Bible passage', exact: true }).click();
  await expect(page.getByLabel('Translation')).toHaveValue('web-protestant');
  await page.getByLabel('Translation').selectOption('ESV');
  await page.keyboard.type('john 3:16', { delay: 600 });
  await page.waitForTimeout(700);
  expect(asked).toEqual([]);
  await expect(page.getByRole('button', { name: 'Look up in the ESV', exact: true })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.locator('.verse-draft')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect.poll(async () => refsOf(await slides(), 'John')).toEqual(['3:16 (ESV)']);
  expect(asked).toHaveLength(1);

  // The box starts from the version used last, and asks for it only on Tab, however long the words stand there.
  await typeInBox(page, 'john 3 17');
  await expect(offer(page)).toContainText('Look up John 3:17in the ESV');
  await page.waitForTimeout(900);
  expect(asked).toHaveLength(1);
  await page.keyboard.press('Tab');
  await expect.poll(async () => boxOf(await slides()).text).toMatch(/\n— John 3:16 \(ESV\)$/);
  expect(asked).toHaveLength(2);
});

test('the version is typed after the reference: a list after a space, the first that fits, and the last one used stays', async ({
  browser,
}) => {
  const { page, slides } = await open(browser, { esv: 'up' });
  const asked: string[] = [];
  page.on('request', (r) => {
    const t = /bible\/passage\?.*translation=(ESV|NIV|NIrV)/.exec(r.url());
    if (t) asked.push(t[1]!);
  });
  const list = page.getByRole('group', { name: 'Bible versions' });
  await typeInBox(page, 'john 3:16');
  await expect(offer(page)).toContainText('Turn into John 3:16(WEB-P)');
  await expect(list).toHaveCount(0);
  await page.keyboard.type(' ');
  await expect(list.getByRole('button')).toHaveText([/^ESV/, /^NIV/, /^NIrV/, /^WEB-P/]);
  await expect(list.getByRole('button', { pressed: true })).toHaveText(/^WEB-P/);
  await page.screenshot({ path: test.info().outputPath('list.png') });
  await page.keyboard.type('n');
  await expect(list.getByRole('button')).toHaveText([/^NIV/, /^NIrV/]);
  await expect(list.getByRole('button', { pressed: true })).toHaveText(/^NIV/);
  await expect(offer(page)).toContainText('Look up John 3:16in the NIV');
  await page.screenshot({ path: test.info().outputPath('n.png') });
  expect(asked).toEqual([]);
  await page.keyboard.press('Tab');
  await expect.poll(async () => boxOf(await slides()).text).toMatch(/\n— John 3:16 \(NIV\)$/);
  expect(asked).toEqual(['NIV']);

  // The next verse starts from the NIV, still after a reload; a letter goes back to the one that is free.
  await page.reload();
  await typeInBox(page, 'john 3:17');
  await expect(offer(page)).toContainText('Look up John 3:17in the NIV');
  await expect(page.locator('.verse-tag')).toHaveText('WEB-P preview');
  await page.screenshot({ path: test.info().outputPath('next.png') });
  await page.keyboard.type(' w');
  await expect(offer(page)).toContainText('Turn into John 3:17(WEB-P)');
  await page.keyboard.press('Tab');
  await expect.poll(async () => boxOf(await slides()).text).toMatch(/\n— John 3:17 \(WEB-P\)$/);
  expect(asked).toEqual(['NIV']);

  // Pressed in the list, for a hand on the mouse.
  await typeInBox(page, 'john 3:18 ');
  await list.getByRole('button', { name: /^NIrV/ }).click();
  await expect.poll(async () => boxOf(await slides()).text).toMatch(/ \(NIrV\)$/);
  expect(asked).toEqual(['NIV', 'NIrV']);
});

test('in a tablet’s narrow window the row, the new slides and the bar can be reached and used', async ({
  browser,
}) => {
  const { page, slides } = await open(browser, { narrow: true });
  await page.getByRole('button', { name: 'Deck', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Bible passage…' }).tap();
  const field = page.getByLabel('Passage', { exact: true });
  await field.fill('psalm 23');
  const add = page.getByRole('button', { name: /^Add (slide|\d slides)$/ });
  await expect(add).toBeEnabled();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(390);
  const b = (await add.boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('row.png') });
  await add.tap();
  await expect.poll(async () => refsOf(await slides(), 'Psalm').length).toBeGreaterThan(1);
  const bar = page.getByRole('toolbar', { name: 'Where the passage splits' });
  await expect(bar).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('bar.png') });
  const before = refsOf(await slides(), 'Psalm');
  await bar.getByRole('button', { name: /^Bring verse/ }).tap();
  await expect.poll(async () => refsOf(await slides(), 'Psalm')).not.toEqual(before);

  // A verse in a box: on a touch screen the words are typed in the panel's field.
  await card(page, 1).tap();
  await page.locator('[data-slide-id="v2"]').tap();
  await expect(page.locator('[data-slide-id="v2"]')).toHaveAttribute('aria-current', 'true');
  const [x, y] = await spot(page, 250, 470);
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  const words = page.locator('#ordo-text-editor');
  await words.fill('john 3 16');
  await offer(page)
    .getByRole('button', { name: /^Turn into John 3:16/ })
    .tap();
  await expect.poll(async () => boxOf(await slides()).text).toMatch(/— John 3:16 \(WEB-P\)$/);
});
