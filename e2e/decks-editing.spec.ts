import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { canvasPoint, frames as settle, placeDrawn } from './editorhelpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { readQr } from './qrread.ts';
import { verseDeck } from './versedeck.ts';

closeContextsAfterEach(test);

/** The everyday editing of Decks (design/31 W13): words, slides, layouts, pictures and links. */
const PORT = portOf('decks-editing', 0);
const SHOTS = process.env.ORDO_SHOTS;

type Obj = {
  ends?: { head?: unknown; tail?: unknown };
  stroke?: { width: number };
  id: string;
  type: string;
  text?: string;
  prompt?: string;
  fill?: { b: number };
  alt?: string;
  link?: string;
  box: { x: number; y: number; w: number; h: number; rotation?: number };
  style?: Record<string, unknown>;
  paras?: ({ bullet?: { char?: string; auto?: string }; level?: number } | null)[];
  runs?: { start: number; end: number; link?: string; underline?: boolean }[];
  adjust?: { brightness: number; contrast: number };
  origin?: { ph?: string; role?: string; group?: number };
  geom?: { preset?: string };
  flipH?: boolean;
};
type Sl = { id: string; layout?: string; hidden?: boolean; notes?: string; objects: Obj[] };
type Draft = {
  id: string;
  sections: { slides: Sl[] }[];
  meta: { layouts?: { id: string; name: string; slide: Sl }[]; guides?: { x: number[]; y: number[] } };
};

type Editor = { slideId: string; draft: Draft };
const editor = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __ordo: { editor(): unknown } }).__ordo.editor(),
  ) as Promise<Editor>;
const draft = async (page: Page) => (await editor(page)).draft;
const openSlide = async (page: Page) => {
  const { slideId, draft } = await editor(page);
  return draft.sections.flatMap((s) => s.slides).find((s) => s.id === slideId)!;
};
const slides = async (page: Page) => (await draft(page)).sections.flatMap((s) => s.slides);

async function deck(browser: Browser, starter: RegExp): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: process.env.ORDO_DARK ? 'dark' : 'light',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(`http://decks.localhost:${PORT}/`);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: starter }).click();
  if (!starter.source.includes('Blank')) await page.getByRole('button', { name: 'Create deck' }).click();
  await expect(page.getByLabel('Deck title')).toBeVisible();
  return page;
}

async function menu(page: Page, name: string, ...items: string[]): Promise<void> {
  await page.getByRole('group', { name: 'Menus' }).getByRole('button', { name, exact: true }).click();
  for (const [i, item] of items.entries()) {
    // An item's name ends with its shortcut.
    const name = new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s?(Ctrl|⌘|F\\d|Alt|Del).*)?$`);
    const it = page.getByRole('menuitem', { name }).or(page.getByRole('menuitemcheckbox', { name }));
    if (i < items.length - 1) await it.first().hover();
    else await it.first().click();
  }
}

type Box = { x: number; y: number; w: number; h: number };
const cards = (page: Page) => page.locator('.ed-slide-card');
const canvas = (page: Page) => page.locator('.canvasbox [data-stage-box]').first();
/** A place on the slide, in its 1920 × 1080. */
async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const b = (await canvas(page).boundingBox())!;
  return { x: b.x + (x / 1920) * b.width, y: b.y + (y / 1080) * b.height };
}
async function press(page: Page, x: number, y: number, n = 1): Promise<void> {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y, { clickCount: n });
}
/** How many values of two pictures differ. */
const differ = (a: Uint8Array, b: Uint8Array) => a.filter((v, i) => Math.abs(v - b[i]!) > 8).length;
/**
 * A picture of a white slide that has faded in: two in a row are one, and white is white. Two in a row alone may be the
 * same step of the fade, when the window drew nothing between them.
 */
async function fadedIn(picture: () => Promise<Uint8Array>): Promise<Uint8Array> {
  let now = await picture();
  await expect
    .poll(async () => {
      const last = now;
      now = await picture();
      return now.some((v, i) => i % 4 < 3 && v === 255) && now.every((v, i) => v === last[i]);
    })
    .toBe(true);
  return now;
}
/** Slide → Apply layout…: the layouts' pictures, from the toolbar. */
const applyLayout = async (page: Page, name: string) => {
  await menu(page, 'Slide', 'Apply layout…');
  const pop = page.getByRole('dialog', { name: 'Layout', exact: true });
  await pop.getByRole('button', { name, exact: true }).click();
  await expect(pop).toHaveCount(0);
};
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test('words: a list as it is typed, a misspelling put right, a link, and a look painted on', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    await menu(page, 'Insert', 'Text box');
    await placeDrawn(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('- Bring freinds');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('and Habakkuk');
    const box = async () => (await openSlide(page)).objects.findLast((o) => o.type === 'text')!;
    await expect.poll(async () => (await box()).text).toBe('Bring freinds\nand Habakkuk');
    const typed = await box();
    expect(typed.paras?.map((p) => p?.bullet?.char)).toEqual(['•', '•']);
    expect(typed.paras?.[1]?.level).toBe(1);
    // An empty point goes out a level, then ends the list.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    expect((await box()).paras?.[2]?.bullet).toBeUndefined();
    await page.keyboard.type('More at our site');
    await shot(page, 'words');

    // The next mistake, and the menu on it.
    await page.keyboard.press('F7');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const f = document.getElementById('ordo-text-editor') as HTMLTextAreaElement | null;
          return f?.value.slice(f.selectionStart, f.selectionEnd);
        }),
      )
      .toBe('freinds');
    const b = (await box()).box;
    const word = await at(page, b.x + 300, b.y + 60);
    await page.mouse.click(word.x, word.y, { button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'friends', exact: true })).toBeVisible();
    await shot(page, 'spelling');
    await page.getByRole('menuitem', { name: 'friends', exact: true }).click();
    await expect.poll(async () => (await box()).text).toContain('Bring friends\n');

    // A link on the last words.
    const text = (await box()).text!;
    await page.evaluate(
      ([from, to]) => {
        const f = document.getElementById('ordo-text-editor') as HTMLTextAreaElement;
        f.focus();
        f.setSelectionRange(from!, to!);
        f.dispatchEvent(new Event('select', { bubbles: true }));
      },
      [text.indexOf('our site'), text.length],
    );
    await page.keyboard.press('Control+k');
    await page.getByLabel('Web or email address').fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(page.getByText('This isn’t a valid web or email address.')).toBeVisible();
    await page.getByLabel('Web or email address').fill('ourchurch.org/kids');
    await shot(page, 'link');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    await expect
      .poll(async () => (await box()).runs?.find((r) => r.link))
      .toMatchObject({
        link: 'https://ourchurch.org/kids',
        underline: true,
        start: text.indexOf('our site'),
      });

    // Format → Text, then the look painted on another box.
    await page.keyboard.press('Escape');
    await press(page, b.x + 200, b.y + 40);
    await menu(page, 'Format', 'Text', 'Italic');
    await menu(page, 'Format', 'Align', 'Right');
    const from = await box();
    await page.getByRole('button', { name: 'Paint format' }).click();
    await cards(page).first().click();
    const first = (await slides(page))[0]!;
    const title = first.objects.find((o) => o.origin?.ph === 'title')!;
    await press(page, title.box.x + title.box.w / 2, title.box.y + title.box.h / 2);
    await expect
      .poll(async () => (await slides(page))[0]!.objects.find((o) => o.id === title.id)?.style)
      .toMatchObject({ fontSizePx: from.style!.fontSizePx, fontFamily: from.style!.fontFamily });
    // Characters, at the end of what is typed.
    await menu(page, 'Insert', 'Special characters and emoji…');
    await page.getByLabel('Search characters').fill('dove');
    await shot(page, 'characters');
    await page.getByRole('dialog').getByRole('button', { name: /dove/ }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect
      .poll(async () => (await slides(page))[0]!.objects.find((o) => o.id === title.id)?.text)
      .toBe(`${title.text}🕊️`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+/');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await shot(page, 'shortcuts');
  } finally {
    hub.kill();
  }
});

test('Tab while typing goes to the next text box, and no word lands in the speaker notes', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const field = page.locator('#ordo-text-editor');
    const part = async (ph: string) => (await openSlide(page)).objects.find((o) => o.origin?.ph === ph)!;
    const words = async () => [(await part('title')).text, (await part('subTitle')).text];
    const typeInTitle = async () => {
      const b = (await part('title')).box;
      const p = await at(page, b.x + b.w / 2, b.y + b.h / 2);
      await page.mouse.dblclick(p.x, p.y);
      await expect(page.getByTestId('ordo-inline-canvas-editor')).toBeVisible();
      await expect(field).toBeFocused();
      await page.keyboard.press('End');
    };

    // The steps of the bug: the letter after Tab was lost, Enter pressed the notes' Highlight, the rest went there.
    await typeInTitle();
    await page.keyboard.type('Placeholder title');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Placeholder line');
    await expect(field).toBeFocused();
    await expect.poll(words).toEqual(['Placeholder title', 'Placeholder line']);

    // Back with Shift+Tab, and on from the last box to the first: after the words, which stay.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type(' one');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type(' two');
    await page.keyboard.press('Tab');
    await page.keyboard.type('!');
    await expect.poll(words).toEqual(['Placeholder title one!', 'Placeholder line two']);

    // The same with the side panel open, whose own field then has the keys.
    await page.keyboard.press('Escape');
    await page.locator('.gs-tools').getByRole('button', { name: 'Format options' }).click();
    await expect(page.locator('#ordo-text-editor:not([data-backing-text])')).toBeVisible();
    await typeInTitle();
    await page.keyboard.press('Tab');
    await page.keyboard.type(' three');
    await expect(field).toBeFocused();
    await expect.poll(words).toEqual(['Placeholder title one!', 'Placeholder line two three']);
    expect((await openSlide(page)).notes ?? '').toBe('');

    // Nothing typed in, the last box selected: Tab goes on to the controls.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await expect.poll(words).toEqual(['Placeholder title one!', 'Placeholder line two three']);
  } finally {
    hub.kill();
  }
});

test('Tab on the slide goes through its boxes, Enter types in one, and after the last the keys go on', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const typing = page.getByTestId('ordo-inline-canvas-editor');
    const onPage = () => page.evaluate(() => document.activeElement === document.body);
    const words = async () =>
      (await openSlide(page)).objects.filter((o) => o.origin?.ph).map((o) => o.text ?? '');

    // A new slide, and no mouse from here on.
    await page.keyboard.press('Control+m');
    await expect(cards(page)).toHaveCount(2);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(typing).toBeVisible();
    await page.keyboard.type('Placeholder one');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    expect(await onPage()).toBe(true);
    await page.keyboard.press('Enter');
    await expect(typing).toBeVisible();
    await page.keyboard.type('Placeholder two');
    await expect.poll(words).toEqual(['Placeholder one', 'Placeholder two']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page.locator('#ordo-text-editor')).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await expect.poll(words).toEqual(['Placeholder one!', 'Placeholder two']);
    expect((await openSlide(page)).notes ?? '').toBe('');

    // Out at either end: the slide never keeps the keys.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    expect(await onPage()).toBe(true);
    await page.keyboard.press('Tab');
    expect(await onPage()).toBe(false);
  } finally {
    hub.kill();
  }
});

test('a pasted list has one bullet a line, and a new text box holds what is typed in it', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const box = async () => (await openSlide(page)).objects.findLast((o) => o.type === 'text')!;
    const paste = (plain: string, html = '') =>
      page.evaluate(
        ([t, h]) => {
          const data = new DataTransfer();
          data.setData('text/plain', t!);
          if (h) data.setData('text/html', h);
          document.activeElement!.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
          );
        },
        [plain, html],
      );
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    await page.getByRole('button', { name: '+ Text', exact: true }).click();
    await placeDrawn(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('- Placeholder');
    await expect.poll(async () => (await box()).paras?.[0]?.bullet?.char).toBe('•');
    expect((await box()).style).toMatchObject({ autofit: 'shrink' });
    for (const html of ['', '<p>• One</p><p>• Two</p>']) {
      await page.keyboard.press('Control+A');
      await page.keyboard.type('x');
      await expect.poll(async () => (await box()).text).toBe('x');
      await page.keyboard.press('Control+A');
      await paste('• One\n• Two', html);
      await expect.poll(async () => (await box()).text).toBe('One\nTwo');
      expect((await box()).paras?.map((p) => p?.bullet?.char)).toEqual(['•', '•']);
    }
  } finally {
    hub.kill();
  }
});

test('the title lets go of the keys, and words pasted on a placeholder chosen with one press go into it', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const title = page.getByLabel('Deck title');
    const focus = () => page.evaluate(() => document.activeElement?.tagName);
    const texts = async () =>
      (await openSlide(page)).objects.filter((o) => o.type === 'text').map((o) => [o.origin?.ph, o.text]);
    // Chinese is twice as wide: the field holds all of it.
    await title.fill('春天的茶文化与茶艺');
    await expect.poll(() => title.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await title.fill('Calm Focus');
    await title.press('Enter');
    await expect.poll(focus).toBe('BODY');

    // A finger's press, and one a script makes, take the focus from the title as a mouse does.
    const p = await at(page, 960, 460);
    const cdp = await page.context().newCDPSession(page);
    for (const way of ['touch', 'script'] as const) {
      await page.keyboard.press('Escape');
      await title.focus();
      if (way === 'touch') {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else
        await page.evaluate(({ x, y }) => {
          const t = document.elementFromPoint(x, y)!;
          const init = { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 };
          t.dispatchEvent(
            new PointerEvent('pointerdown', { ...init, buttons: 1, pointerId: 1, isPrimary: true }),
          );
          t.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
          t.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 1, isPrimary: true }));
          t.dispatchEvent(new MouseEvent('mouseup', init));
        }, p);
      await expect.poll(focus, { message: way }).toBe('BODY');
    }
    await expect(title).toHaveValue('Calm Focus');

    const paste = (words: string) =>
      page.evaluate((t) => {
        const data = new DataTransfer();
        data.setData('text/plain', t);
        document.activeElement!.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, words);
    const boxes = (await texts()).length;
    // A press elsewhere first: two on one place would type in the box.
    await press(page, 1850, 1050);
    await press(page, 960, 460);
    await paste('Pasted title\n');
    await expect.poll(texts).toContainEqual(['title', 'Pasted title']);
    expect(await texts()).toHaveLength(boxes);
    // It has words now and is not typed in: what is pasted is a box of its own, as before.
    await page.keyboard.press('Escape');
    await paste('Another');
    await expect.poll(texts).toContainEqual([undefined, 'Another']);

    // A list's box gives each line its bullet, once.
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points', exact: true }).click();
    await expect
      .poll(async () => (await openSlide(page)).objects.some((o) => o.origin?.ph === 'body'))
      .toBe(true);
    await press(page, 960, 650);
    await paste('• One\n• Two');
    const body = async () => (await openSlide(page)).objects.find((o) => o.origin?.ph === 'body')!;
    await expect.poll(async () => (await body()).text).toBe('One\nTwo');
    expect((await body()).paras?.map((x) => x?.bullet?.char)).toEqual(['•', '•']);

    // With the box chosen and nothing typed in, the panel's list is every paragraph's, and so is none.
    await press(page, 960, 650, 2);
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Three');
    await expect.poll(async () => (await body()).text).toBe('One\nTwo\nThree');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Format options' }).click();
    const list = page.getByRole('group', { name: 'Paragraph' }).getByLabel('List');
    if (!(await list.isVisible()))
      await page.getByText('Lists, indents, and paragraph spacing', { exact: true }).click();
    const choose = async (name: string) => {
      await list.click();
      await page.getByRole('option', { name, exact: true }).click();
    };
    await choose('Numbers 1. 2. 3.');
    await expect
      .poll(async () => (await body()).paras?.map((x) => x?.bullet?.auto))
      .toEqual(['arabicPeriod', 'arabicPeriod', 'arabicPeriod']);
    await choose('No bullets');
    // And the indent that came with them goes.
    await expect
      .poll(async () => JSON.stringify((await body()).paras))
      .not.toMatch(/bullet|indentPx|firstLinePx/);
    await page.keyboard.press('Escape');
    await menu(page, 'Edit', 'Undo');
    await expect.poll(async () => (await body()).paras?.[0]?.bullet?.auto).toBe('arabicPeriod');

    // A hidden slide is said on the deck's card.
    await menu(page, 'Slide', 'Hide slide');
    await expect.poll(async () => (await openSlide(page)).hidden).toBe(true);
    await expect(page.locator('.gs-saved')).toHaveText('Saved');
    await page.getByRole('link', { name: 'Decks home' }).click();
    await expect(page.locator('.deck-card', { hasText: 'Calm Focus' }).locator('.deck-meta')).toContainText(
      '1 slide · 1 hidden · ',
    );
  } finally {
    hub.kill();
  }
});

test('menus: a click on the name the pointer has just opened keeps it open, and passing over a name does not open it', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const name = (n: string) =>
      page.getByRole('group', { name: 'Menus' }).getByRole('button', { name: n, exact: true });
    const open = () => page.locator('.gs-menu[aria-expanded=true]').allTextContents();
    await name('File').click();
    expect(await open()).toEqual(['File']);
    // At once, before the pointer has rested there.
    await name('Edit').click();
    expect(await open()).toEqual(['Edit']);
    // After it opened by the pointer alone.
    await name('View').hover();
    await expect.poll(open).toEqual(['View']);
    await name('View').click();
    expect(await open()).toEqual(['View']);
    // Another click is meant to close it.
    await name('View').click();
    expect(await open()).toEqual([]);
    // From File to an item of it, across Edit.
    await name('File').click();
    const edit = (await name('Edit').boundingBox())!;
    await page.mouse.move(edit.x + 4, edit.y + edit.height - 2);
    await page.mouse.move(edit.x + 30, edit.y + edit.height + 40, { steps: 2 });
    await page.waitForTimeout(300);
    expect(await open()).toEqual(['File']);
  } finally {
    hub.kill();
  }
});

test('slides: several at once, side by side, and the deck’s own layouts', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const ids = async () => (await slides(page)).map((s) => s.id);
    const was = await ids();
    expect(was.length).toBeGreaterThan(4);
    await cards(page).nth(1).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(page.locator('.ed-slide.picked, .ed-slide.sel')).toHaveCount(3);
    await page.keyboard.press('Shift+ArrowUp');
    await expect(page.locator('.ed-slide.picked, .ed-slide.sel')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.ed-slide.picked, .ed-slide.sel')).toHaveCount(1);
    await cards(page).nth(1).click();
    await cards(page)
      .nth(2)
      .click({ modifiers: ['Shift'] });
    await expect(page.locator('.ed-slide.picked, .ed-slide.sel')).toHaveCount(2);
    await shot(page, 'several');
    // A hidden slide's picture is as large as the others, with a crossed-out eye over it.
    const thumb = cards(page).nth(3).locator('.ed-slide-thumb-wrap');
    const wide = (await thumb.boundingBox())!.width;
    await cards(page).nth(3).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^Hide slide/ }).click();
    await expect(thumb.locator('[data-hidden-slide] svg')).toBeVisible();
    expect((await thumb.boundingBox())!.width).toBeCloseTo(wide, 0);
    await shot(page, 'hidden');
    await cards(page).nth(3).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^(Show|Unhide) slide/ }).click();
    await expect(thumb.locator('[data-hidden-slide]')).toHaveCount(0);
    await cards(page).nth(1).click();
    await cards(page)
      .nth(2)
      .click({ modifiers: ['Shift'] });
    await page.keyboard.press('Control+d');
    await expect.poll(async () => (await ids()).length).toBe(was.length + 2);
    // The copies are the picked ones now.
    await page.keyboard.press('Delete');
    await expect.poll(ids).toEqual(was);

    await cards(page).nth(0).click();
    await cards(page)
      .nth(1)
      .click({ modifiers: ['Control'] });
    await menu(page, 'View', 'Grid of slides');
    await expect(page.locator('.canvasbox')).toBeHidden();
    await shot(page, 'grid');
    const a = (await cards(page).nth(0).boundingBox())!;
    const to = (await cards(page).nth(3).boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.move(to.x + to.width * 0.95, to.y + to.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await ids())[0]).toBe(was[2]);
    const moved = await ids();
    expect(moved.indexOf(was[1]!)).toBe(moved.indexOf(was[0]!) + 1);
    await cards(page).nth(1).dblclick();
    await expect(page.locator('.canvasbox')).toBeVisible();

    // Slide numbers, then a logo on every slide, and a title moved in its layout.
    await menu(page, 'Insert', 'Slide numbers');
    await expect.poll(async () => (await draft(page)).meta.layouts?.length).toBe(13);
    // The layouts open from the Slide menu and from both pickers of a layout.
    const panel = page.getByRole('complementary', { name: 'Layouts' });
    await menu(page, 'Slide', 'Edit layouts (slide master)');
    await expect(panel).toBeVisible();
    for (const picker of ['Layout', 'New slide']) {
      const button = page
        .getByRole('toolbar', { name: 'Tools' })
        .getByRole('button', { name: picker, exact: true });
      await expect(button).toBeDisabled();
      await page.getByRole('button', { name: 'Done' }).click();
      await button.click();
      await shot(page, `picker-${picker}`);
      await page.getByRole('button', { name: 'Edit layouts (slide master)' }).click();
      await expect(panel).toBeVisible();
    }
    await page.getByRole('button', { name: 'Every slide' }).click();
    await shot(page, 'layouts');
    await menu(page, 'Insert', 'Text box');
    await placeDrawn(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Grace Church');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Title and points' }).click();
    const layout = async () => (await draft(page)).meta.layouts!.find((l) => l.id === 'points')!;
    const title = (await layout()).slide.objects.find((o) => o.origin?.ph === 'title')!;
    const points = (await slides(page)).find((s) => s.layout === 'points')!;
    await press(page, title.box.x + 200, title.box.y + title.box.h / 2);
    await page.keyboard.press('Shift+ArrowDown');
    await expect
      .poll(
        async () =>
          (await slides(page)).find((s) => s.id === points.id)?.objects.find((o) => o.origin?.ph === 'title')
            ?.box.y,
      )
      .toBe(title.box.y + 10);
    await shot(page, 'layout-points');

    // A box of its own that asks for something, one that stays as it is, and a background for every slide.
    await page.keyboard.press('Escape');
    await panel.getByRole('button', { name: 'Add placeholder' }).click();
    await panel.getByLabel('Prompt').fill('Hymn number');
    await shot(page, 'placeholder');
    await menu(page, 'Insert', 'Text box');
    await placeDrawn(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Sing along');
    await page.keyboard.press('Escape');
    const turn = panel.getByLabel('Placeholder to fill in on each slide');
    await expect(turn).not.toBeChecked();
    await turn.click();
    await expect(panel.getByLabel('Prompt')).toHaveValue('Sing along');
    await turn.click();
    await expect(turn).not.toBeChecked();
    await page.getByRole('button', { name: 'Every slide' }).click();
    const back = async () =>
      (await slides(page)).map((s) => s.objects.find((o) => o.origin?.role === 'bg')?.fill?.b);
    const white = await back();
    await menu(page, 'Slide', 'Slide options');
    const side = page.getByRole('complementary', { name: 'Side panel' });
    const hex = side.getByLabel('Hex color');
    await hex.fill('#dbeafe');
    await hex.press('Enter');
    await expect.poll(back).toEqual(white.map(() => 254));
    await menu(page, 'Slide', 'Slide options');
    await shot(page, 'background');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(back).toEqual(white);
    await page.getByRole('button', { name: 'Redo' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(cards(page).first()).toBeVisible();
    await shot(page, 'numbered');

    // A new slide in the layout asks for the hymn, and is on the new background.
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points', exact: true }).click();
    await expect.poll(async () => (await slides(page)).length).toBe(was.length + 1);
    await expect(page.locator('.ed-prompt')).toContainText(['', '', 'Hymn number']);
    await shot(page, 'asks');
    const made = await openSlide(page);
    const asks = made.objects.find((o) => o.prompt === 'Hymn number')!;
    expect(asks).toMatchObject({ text: '' });
    expect(made.objects[0]).toMatchObject({ fill: { b: 254 } });
    await press(page, asks.box.x + 20, asks.box.y + asks.box.h - 20, 2);
    await page.keyboard.type('Hymn 88');
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await openSlide(page)).objects.find((o) => o.id === asks.id)?.text)
      .toBe('Hymn 88');
  } finally {
    hub.kill();
  }
});

test('hands: a box drawn around part of the objects picks them, and Undo is where Dvorak has its Z', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const points = (await slides(page)).findIndex((s) => s.layout === 'points');
    await cards(page).nth(points).click();
    const objects = async () => (await slides(page))[points]!.objects;
    const boxes = (await objects()).filter((o) => o.origin?.ph);
    expect(boxes.length).toBe(2);
    const [top, under] = boxes.map((o) => o.box).sort((a, b) => a.y - b.y) as [Box, Box];
    // From the slide's empty edge into both, around neither.
    const from = await at(page, 8, top.y + top.h / 2);
    const to = await at(page, top.x + 60, under.y + 60);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.press('Shift+ArrowRight');
    const xs = async () => (await objects()).filter((o) => o.origin?.ph).map((o) => o.box.x);
    await expect.poll(xs).toEqual(boxes.map((o) => o.box.x + 10));
    await page.evaluate(() =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'Slash',
          keyCode: 90,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect.poll(xs).toEqual(boxes.map((o) => o.box.x));
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // The shapes are laid out over the slide, in their own box.
    const rail = page.getByRole('button', { name: 'Shape', exact: true }).first();
    await rail.click();
    const gallery = page.locator('[data-gallery="shape"]');
    await expect(gallery).toBeInViewport({ ratio: 0.9 });
    expect((await gallery.boundingBox())!.height).toBeLessThan(700);
    expect(await gallery.evaluate((el) => getComputedStyle(el).display)).toBe('flex');
    await shot(page, 'shapes');
    await page.keyboard.press('Escape');
    // On the slide's empty edge, so nothing is selected.
    await press(page, 8, 1000);

    // The rotation is with the position and size, as a slider and a number.
    await page.keyboard.press('Escape');
    await press(page, top.x + 60, top.y + top.h / 2);
    await menu(page, 'Format', 'Format options');
    const panel = page.getByRole('complementary', { name: 'Side panel' });
    await panel.locator('.fold-head', { hasText: 'Position and size' }).click();
    const turn = panel.locator('.ed-box-grid').getByRole('slider', { name: 'Rotation' });
    await turn.focus();
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(
        async () =>
          (await objects()).find((o) => o.id === boxes.find((b) => b.box === top)!.id)?.box.rotation,
      )
      .toBeGreaterThan(0);
    await expect(panel.getByRole('slider', { name: 'Rotation' })).toHaveCount(1);
    await shot(page, 'rotation');
  } finally {
    hub.kill();
  }
});

test('a blank deck: its + and Layout, the selection on blue, and Remove', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const tile = page.locator('.layout-tile').first();
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await expect(tile).toBeInViewport({ ratio: 0.9 });
    await shot(page, 'plus');
    await page.getByRole('button', { name: 'Title and points' }).click();
    await expect(cards(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Layout', exact: true }).click();
    await expect(tile).toBeInViewport({ ratio: 0.9 });
    await page.keyboard.press('Escape');

    // A slide as blue as the selection's own line, with the drag's box over it.
    const { id } = await draft(page);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const api = await hubApi(PORT);
    const saved = await (await api.get(`presentations/${id}`)).json();
    const back = saved.sections[0].slides[1].objects.find((o: Obj) => o.origin?.role === 'bg');
    back.fill = { r: 59, g: 130, b: 246, a: 1 };
    expect((await api.put(`presentations/${id}`, { data: saved })).ok()).toBe(true);
    await page.reload();
    await expect(cards(page)).toHaveCount(2, { timeout: 30_000 });
    await cards(page).nth(1).click();
    const from = await at(page, 15, 300);
    const to = await at(page, 75, 700);
    /** How many white dots a line down the screen meets, over the box's upper edge. */
    const white = async (x: number, y: number) => {
      const { data } = decodePng(await page.screenshot({ clip: { x, y: y - 6, width: 1, height: 12 } }));
      let n = 0;
      for (let i = 0; i < data.length; i += 4)
        if (Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 190) n += 1;
      return n;
    };
    const mid = Math.round((from.x + to.x) / 2);
    await expect.poll(() => white(mid, Math.round(from.y))).toBe(0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await expect.poll(() => white(mid, Math.round(from.y))).toBeGreaterThan(0);
    await shot(page, 'marquee-blue');
    await page.mouse.up();
    const title = (await openSlide(page)).objects.find((o) => o.origin?.ph === 'title')!.box;
    await press(page, title.x + 60, title.y + title.h / 2);
    const top = await at(page, title.x + title.w / 4, title.y);
    await expect.poll(() => white(Math.round(top.x), Math.round(top.y))).toBeGreaterThan(0);
    await shot(page, 'selected-blue');
    // The colour stays inside its button.
    const pill = page.locator('.gs-tools').getByRole('button', { name: 'Text color' });
    const [out, fill] = [
      (await pill.boundingBox())!,
      (await pill.locator('.color-pill-fill').boundingBox())!,
    ];
    expect(out.height).toBeLessThanOrEqual(33);
    expect(fill.y).toBeGreaterThan(out.y + out.height / 2);
    expect(fill.y + fill.height).toBeLessThan(out.y + out.height);
    if (SHOTS) await page.locator('.gs-tools').screenshot({ path: `${SHOTS}/toolbar.png` });

    // A tablet on its side: every tool of a text box stays on the toolbar.
    const format = page.locator('.gs-tools').getByRole('button', { name: 'Format options' });
    /** How far the button reaches past the toolbar's sides; 0: not at all. */
    const past = () =>
      format.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const t = el.closest('.gs-tools')!.getBoundingClientRect();
        return Math.max(0, b.right - t.right, t.left - b.left, b.bottom - t.bottom, t.top - b.top);
      });
    for (const width of [1133, 1180]) {
      await page.setViewportSize({ width, height: 670 });
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await expect.poll(past, `${width} wide`).toBe(0);
      await shot(page, `toolbar-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Delete in the panel can be seen, and under the pointer too.
    await format.click();
    const del = page.getByRole('button', { name: 'Delete object' });
    /** The contrast of its sign with the first surface behind it. */
    const seen = () =>
      del.evaluate((el) => {
        const parts = (c: string) => c.match(/[\d.]+/g)!.map(Number);
        const light = (c: number[]) => {
          const [r, g, b] = c.slice(0, 3).map((v) => {
            const x = v / 255;
            return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        let at: Element | null = el;
        let behind = [255, 255, 255];
        for (; at; at = at.parentElement) {
          const c = parts(getComputedStyle(at).backgroundColor);
          if ((c[3] ?? 1) < 1) continue;
          behind = c;
          break;
        }
        const [a, b] = [light(parts(getComputedStyle(el).color)), light(behind)];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
    await expect.poll(seen).toBeGreaterThan(4.5);
    await del.hover();
    await expect.poll(seen).toBeGreaterThan(4.5);
    await shot(page, 'format-options');
    await format.click();
    await expect(del).toHaveCount(0);

    await menu(page, 'File', 'Remove…');
    await shot(page, 'remove');
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await expect(page.locator(`[data-deck="${id}"]`)).toHaveCount(0);
    await page.getByRole('button', { name: 'Archived', exact: true }).click();
    await shot(page, 'archived');
    await page
      .locator(`[data-deck="${id}"]`)
      .getByRole('button', { name: /^Restore/ })
      .click();
    await expect(page.getByRole('button', { name: 'Archived', exact: true })).toHaveCount(0);
    await expect(page.locator(`[data-deck="${id}"]`).getByRole('button', { name: 'Present' })).toBeVisible();
    // For good, from its card; a Cancel first changes nothing.
    const remove = async (answer: string) => {
      await page.locator(`[data-deck="${id}"]`).getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Remove…' }).click();
      await page.getByRole('dialog').getByRole('button', { name: answer }).click();
    };
    await remove('Cancel');
    expect((await api.get(`presentations/${id}`)).status()).toBe(200);
    await remove('Delete');
    await expect(page.locator(`[data-deck="${id}"]`)).toHaveCount(0);
    expect((await api.get(`presentations/${id}`)).status()).toBe(404);
  } finally {
    hub.kill();
  }
});

test('a layout applied to a slide passes over a locked box and leaves it where and as it is', async ({
  browser,
}) => {
  // Follow-up 0.17.0 (OBJECT_LOCK_ON) with the deck's layouts: the layout applies, the locked title stays.
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points' }).click();
    await expect(cards(page)).toHaveCount(2);
    await cards(page).nth(1).click();
    const was = await openSlide(page);
    const title = was.objects.find((o) => o.origin?.ph === 'title')!;
    await press(page, title.box.x + 60, title.box.y + title.box.h / 2);
    // (The click types in it: Escape leaves the words, and the box chosen.)
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+Shift+L');
    await expect
      .poll(
        async () =>
          ((await openSlide(page)).objects.find((o) => o.id === title.id) as { lock?: string })?.lock,
      )
      .toBe('all');
    const locked = (await openSlide(page)).objects.find((o) => o.id === title.id)!;
    await applyLayout(page, 'Two columns');
    await expect.poll(async () => (await openSlide(page)).layout).toBe('columns');
    await expect(page.getByText('Locked. Unlock it to change it.')).toHaveCount(0);
    const now = await openSlide(page);
    expect(now.objects.find((o) => o.id === title.id)).toEqual(locked);
    // The layout's own boxes came in around it: its second column is there.
    expect(now.objects.filter((o) => o.origin?.ph && o.id !== title.id).length).toBeGreaterThan(
      was.objects.filter((o) => o.origin?.ph && o.id !== title.id).length,
    );
  } finally {
    hub.kill();
  }
});

test('presenting: the next slide, every slide to jump by, larger notes and a line that moves', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const ids = (await slides(page)).map((s) => s.id);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    // The second slide has notes, and the third is hidden.
    const { id } = await draft(page);
    const api = await hubApi(PORT);
    const saved = await (await api.get(`presentations/${id}`)).json();
    const list = saved.sections.flatMap((s: { slides: Sl[] }) => s.slides);
    Object.assign(list[1], { notes: `[Calendar](https://example.org/c)\n${'Read it slowly.\n'.repeat(60)}` });
    Object.assign(list[2], { hidden: true });
    expect((await api.put(`presentations/${id}`, { data: saved })).ok()).toBe(true);
    await page.reload();
    await expect(cards(page).nth(2).locator('[data-hidden-slide]')).toBeVisible();
    await cards(page).nth(0).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Where to present' }).click();
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const audience = await opened;
    await page.bringToFront();
    const on = page.locator('[data-live-slide]');
    const next = page.locator('[data-next-slide]');
    await page.keyboard.press('Home');
    await expect(on).toHaveAttribute('data-live-slide', ids[0]!);
    await expect(next).toHaveAttribute('data-next-slide', ids[1]!);
    await page.getByRole('button', { name: 'Next' }).click();
    // The hidden one is left out, as Next leaves it out.
    await expect(next).toHaveAttribute('data-next-slide', ids[3]!);
    await expect(page.locator('[data-count]')).toHaveText(`2 / ${ids.length}`);

    const notes = page.locator('.notes-text');
    await expect(notes.getByRole('link', { name: 'Calendar' })).toHaveAttribute(
      'href',
      'https://example.org/c',
    );
    // Its page opens beside; the clicker's keys do not stay on the link.
    const beside = page.context().waitForEvent('page');
    await notes.getByRole('link', { name: 'Calendar' }).click();
    await (await beside).close();
    await expect(notes.getByRole('link', { name: 'Calendar' })).not.toBeFocused();
    const size = () => notes.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    const was = await size();
    await page.getByRole('button', { name: 'Larger notes' }).click();
    expect(await size()).toBeGreaterThan(was);
    // The controls stay in sight, whatever the notes' length.
    await expect(page.getByRole('button', { name: 'End show' })).toBeInViewport({ ratio: 1 });

    const line = page.getByRole('separator', { name: 'Resize slide and notes panes' });
    const wide = async () => (await page.locator('.presenter-left').boundingBox())!.width;
    const wasWide = await wide();
    const b = (await line.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x - 200, b.y + 200, { steps: 4 });
    await page.mouse.up();
    expect(await wide()).toBeLessThan(wasWide - 150);
    await shot(page, 'presenter');
    await expect(page.getByRole('button', { name: 'End show' })).toBeInViewport({ ratio: 1 });
    await expect(next).toBeInViewport({ ratio: 1 });
    // A clicker still turns the slides after the drag.
    await page.keyboard.press('PageDown');
    await expect(on).toHaveAttribute('data-live-slide', ids[3]!);
    // The number the grid and the editor have for it: what is typed to come back here.
    await expect(page.locator('[data-count]')).toHaveText(`4 / ${ids.length}`);

    // A slide's number, then Enter: the hidden one too, from either window. A number no slide has goes nowhere.
    const typed = page.locator('[data-typed]');
    await page.keyboard.type('99');
    await expect(typed).toHaveText('No slide 99');
    await page.keyboard.press('Enter');
    await expect(on).toHaveAttribute('data-live-slide', ids[3]!);
    await page.keyboard.press('Escape');
    await expect(typed).toBeEmpty();
    await page.keyboard.type('3');
    await expect(typed).toHaveText('Slide 3: press Enter');
    await shot(page, 'presenter-number');
    await page.keyboard.press('Enter');
    await expect(on).toHaveAttribute('data-live-slide', ids[2]!);
    await expect(typed).toBeEmpty();
    await audience.bringToFront();
    await audience.keyboard.type('4');
    await expect(typed).toHaveText('Slide 4: press Enter');
    await audience.keyboard.press('Enter');
    await expect(on).toHaveAttribute('data-live-slide', ids[3]!);
    await page.bringToFront();
    // Black, from either window: the same picture is there again when it goes, and a slide ends it.
    const cover = audience.locator('.cover');
    const picture = async () => decodePng(await audience.screenshot()).data;
    const before = await fadedIn(picture);
    const back = () => expect.poll(async () => differ(await picture(), before)).toBe(0);
    const lit = async () => (await picture()).filter((v, i) => i % 4 < 3 && v > 24).length;
    await page.keyboard.press('.');
    await expect(cover).toBeVisible();
    await expect.poll(lit).toBe(0);
    await expect(page.locator('.words-tag')).toHaveText('The screen is black');
    await shot(page, 'presenter-black');
    await audience.bringToFront();
    await audience.keyboard.press('b');
    await expect(cover).toHaveCount(0);
    await back();
    await page.bringToFront();
    await page.getByRole('button', { name: 'Black', exact: true }).click();
    await expect(cover).toBeVisible();
    await page.keyboard.press('PageUp');
    await expect(cover).toHaveCount(0);
    await page.keyboard.press('PageDown');
    await expect(on).toHaveAttribute('data-live-slide', ids[3]!);
    // The time since Present goes on, and a reload does not start it again.
    await expect(page.locator('[data-clock]')).toHaveText(/\d:\d\d/);
    const seconds = async () => {
      const [m, sec] = (await page.locator('[data-elapsed]').innerText()).split(':').map(Number);
      return m! * 60 + sec!;
    };
    const since = await seconds();
    expect(since).toBeGreaterThan(0);
    await expect.poll(seconds).toBeGreaterThan(since);

    await page.getByRole('button', { name: 'All slides' }).click();
    await expect(page.locator('.presenter-tile')).toHaveCount(ids.length);
    await shot(page, 'presenter-grid');
    await page.getByRole('button', { name: 'Show slide 3 (hidden)' }).click();
    await expect(on).toHaveAttribute('data-live-slide', ids[2]!);
    await expect(next).toHaveAttribute('data-next-slide', ids[3]!);
    await page.keyboard.press('End');
    await expect(page.getByText('Last slide')).toBeVisible();

    // Remembered by this browser.
    const [kept, notesKept] = [
      await wide(),
      await page.evaluate(() => localStorage.getItem('ordo.presenter')),
    ];
    expect(notesKept).toContain('"grid":true');
    await page.reload();
    await expect(page.locator('.presenter-tile').first()).toBeVisible();
    expect(await wide()).toBeCloseTo(kept, 0);
    expect(await seconds()).toBeGreaterThan(since);
  } finally {
    hub.kill();
  }
});

test('a deck changed while it is shown: Update show, and the screen never blinks', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const ids = (await slides(page)).map((s) => s.id);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const { id } = await draft(page);
    const api = await hubApi(PORT);
    /** Somebody else's edit, saved. */
    const change = async (edit: (list: Sl[]) => void) => {
      const saved = await (await api.get(`presentations/${id}`)).json();
      for (const s of saved.sections) edit(s.slides);
      expect((await api.put(`presentations/${id}`, { data: saved })).ok()).toBe(true);
    };
    const reword = (s: Sl, text: string) => {
      const o = s.objects.find((x) => x.type === 'text') as { text: string; runs?: unknown };
      o.text = text;
      delete o.runs;
    };
    await cards(page).nth(1).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Where to present' }).click();
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const audience = await opened;
    await page.bringToFront();
    const on = page.locator('[data-live-slide]');
    const next = page.locator('[data-next-slide]');
    const update = page.getByRole('button', { name: 'Update show' });
    await expect(on).toHaveAttribute('data-live-slide', ids[1]!);
    const picture = async () => decodePng(await audience.locator('#out').screenshot()).data;
    const before = await fadedIn(picture);
    // Every frame of the audience's window from here on: the brightest part of each.
    await audience.evaluate(() => {
      const c = new OffscreenCanvas(32, 18).getContext('2d', { willReadFrequently: true })!;
      const w = window as unknown as { seen: number[] };
      w.seen = [];
      const look = () => {
        c.drawImage(document.getElementById('out') as HTMLCanvasElement, 0, 0, 32, 18);
        w.seen.push(Math.max(...c.getImageData(0, 0, 32, 18).data.filter((_, i) => i % 4 < 3)));
        requestAnimationFrame(look);
      };
      look();
    });
    await expect(update).toHaveCount(0);

    // The slide on screen and the next one are reworded, and a slide comes in before them.
    await change((list) => {
      reword(list[1]!, 'The second, reworded');
      reword(list[2]!, 'The third, reworded');
      list.unshift({ ...structuredClone(list[0]!), id: 'new-first' });
    });
    await expect(page.getByText('Deck changed')).toBeVisible();
    await shot(page, 'presenter-changed');
    await update.click();
    await expect(update).toHaveCount(0);
    await expect(page.locator('[data-count]')).toHaveText(`3 / ${ids.length + 1}`);
    await expect(on).toHaveAttribute('data-live-slide', ids[1]!);
    await expect(next).toHaveAttribute('data-next-slide', ids[2]!);
    await page.waitForTimeout(700);
    expect(differ(await picture(), before)).toBe(0);
    await shot(page, 'presenter-updated');
    await page.getByRole('button', { name: 'Show the new version now' }).click();
    await expect.poll(async () => differ(await picture(), before)).toBeGreaterThan(200);
    await expect(page.getByRole('button', { name: 'Show the new version now' })).toHaveCount(0);

    // The slide on screen is deleted: it stays, and Next goes on after it.
    await change((list) => void list.splice(2, 1));
    await update.click();
    await expect(page.getByText('This slide was deleted.')).toBeVisible();
    await expect(on).toHaveAttribute('data-live-slide', ids[1]!);
    await expect(page.locator('[data-count]')).toHaveText(`– / ${ids.length}`);
    await expect(next).toHaveAttribute('data-next-slide', ids[2]!);
    await page.keyboard.press('PageDown');
    await expect(on).toHaveAttribute('data-live-slide', ids[2]!);
    await expect(page.locator('[data-count]')).toHaveText(`3 / ${ids.length}`);
    await page.waitForTimeout(700);
    const seen = await audience.evaluate(() => (window as unknown as { seen: number[] }).seen);
    expect(seen.length).toBeGreaterThan(20);
    expect(Math.min(...seen)).toBeGreaterThan(200);
  } finally {
    hub.kill();
  }
});

/** Ten seconds whose colour goes steadily from red to blue and on: a frame's hue is its time. */
function sweep(): string {
  const out = 'test-results/fixtures/hue.mp4';
  mkdirSync('test-results/fixtures', { recursive: true });
  const video = ['-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=10,hue=h=30*t'];
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=10'];
  const as = ['-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out];
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...video, ...sound, ...as]);
  return out;
}

test('a video plays on through Update show, and the presenter sees how long', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const ids = (await slides(page)).map((s) => s.id);
    await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
    const { id } = await draft(page);
    const api = await hubApi(PORT);
    const file = { name: 'clip.mp4', mimeType: 'video/mp4', buffer: readFileSync(sweep()) };
    const up = await api.post('media', { multipart: { file } });
    expect(up.ok(), await up.text()).toBe(true);
    const clip = (await up.json()) as { id: string };
    const get = async (path: string) => (await api.get(path)).json();
    await expect.poll(async () => (await get(`media/${clip.id}`)).state, { timeout: 60_000 }).toBe('ready');
    const { durationMs } = (await get(`media/${clip.id}`)) as { durationMs: number };
    const change = async (edit: (list: Sl[]) => void) => {
      const saved = await get(`presentations/${id}`);
      for (const s of saved.sections) edit(s.slides);
      const put = await api.put(`presentations/${id}`, { data: saved });
      expect(put.ok(), await put.text()).toBe(true);
    };
    const box = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
    const image = { type: 'image', box, mediaId: clip.id, fit: 'cover', opacity: 1, radius: 0 };
    await change((list) => {
      const play = { mediaId: clip.id, start: 'auto', onEnd: 'hold' };
      list[1]!.objects.push({ ...image, id: 'the-clip', play } as unknown as Sl['objects'][number]);
    });
    await expect
      .poll(async () => (await slides(page))[1]!.objects.some((o) => o.id === 'the-clip'))
      .toBe(true);
    await cards(page).nth(0).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Where to present' }).click();
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const audience = await opened;
    await page.bringToFront();
    const on = page.locator('[data-live-slide]');
    const left = page.locator('[data-video-left]');
    await expect(on).toHaveAttribute('data-live-slide', ids[0]!);
    await expect(left).toHaveCount(0);
    // The hue in the middle of every frame of the audience's window, once the clip is on it.
    await audience.evaluate(() => {
      const c = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
      const w = window as unknown as { hues: number[] };
      w.hues = [];
      const look = () => {
        const out = document.getElementById('out') as HTMLCanvasElement;
        c.drawImage(out, out.width / 2, out.height / 2, 1, 1, 0, 0, 1, 1);
        const [r, g, b] = c.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
        w.hues.push(d < 50 ? Number.NaN : (h * 60 + 390) % 360);
        requestAnimationFrame(look);
      };
      look();
    });
    await page.keyboard.press('PageDown');
    await expect(left).toHaveText(/^00:(10|0\d)$/);
    await expect(left).toHaveText('00:08');
    const picture = async () => decodePng(await audience.locator('#out').screenshot()).data;
    // The newer slide has no video at all: the one on screen plays on, to its end.
    await change((list) => {
      list[1]!.objects = list[1]!.objects.filter((o) => o.id !== 'the-clip');
      list.unshift({ ...structuredClone(list[0]!), id: 'new-first' });
    });
    await page.getByRole('button', { name: 'Update show' }).click();
    await expect(page.locator('[data-count]')).toHaveText(`3 / ${ids.length + 1}`);
    await expect(left).toHaveText(/^00:0[1-7]$/);
    await expect(left).toHaveCount(0, { timeout: durationMs + 5000 });
    const hues = await audience.evaluate(() => (window as unknown as { hues: number[] }).hues);
    // From the first full frame of the clip on: always the clip, never back in time, and all the way to its end.
    const seen = hues.slice(hues.findIndex((h) => !Number.isNaN(h)));
    expect(seen.filter((h) => Number.isNaN(h))).toEqual([]);
    expect(seen.filter((h, i) => i > 0 && h < seen[i - 1]! - 5)).toEqual([]);
    expect(seen.at(-1)).toBeGreaterThan(300);
    const clipOn = await picture();
    await page.getByRole('button', { name: 'Show the new version now' }).click();
    await expect
      .poll(async () => (await picture()).filter((v, i) => Math.abs(v - clipOn[i]!) > 30).length)
      .toBeGreaterThan(100_000);
  } finally {
    hub.kill();
  }
});

test('pictures: dropped on the slide, brighter, described, spaced evenly, with a guide', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const open = () => openSlide(page);
    const p = await at(page, 500, 400);
    await page.evaluate(
      async ([x, y]) => {
        const c = new OffscreenCanvas(400, 300);
        const g = c.getContext('2d')!;
        g.fillStyle = '#336699';
        g.fillRect(0, 0, 400, 300);
        const file = new File([await c.convertToBlob()], 'hall.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const el = document.querySelector('.canvasbox')!;
        for (const t of ['dragover', 'drop'])
          el.dispatchEvent(
            new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }),
          );
      },
      [p.x, p.y],
    );
    const picture = async () => (await open()).objects.find((o) => o.type === 'image');
    await expect.poll(picture, { timeout: 20_000 }).toBeTruthy();
    const box = (await picture())!.box;
    expect(Math.abs(box.x + box.w / 2 - 500)).toBeLessThan(400);

    await page.keyboard.press('Control+Alt+y');
    await page.getByRole('dialog').getByRole('textbox').fill('The new hall from the street');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await picture())?.alt).toBe('The new hall from the street');
    await menu(page, 'Format', 'Image brightness and contrast');
    const slider = page.getByRole('slider', { name: /Brightness/ });
    await slider.fill('40');
    await expect.poll(async () => (await picture())?.adjust?.brightness).toBe(0.4);
    await shot(page, 'brightness');

    // Two copies, then the same gap between the three.
    await page.keyboard.press('Escape');
    await menu(page, 'View', 'Guides', 'Add vertical guide');
    await expect.poll(async () => (await draft(page)).meta.guides?.x).toEqual([960]);
    const mid = (await picture())!.box;
    await press(page, mid.x + mid.w / 2, mid.y + mid.h / 2);
    await page.keyboard.press('Control+d');
    await page.keyboard.press('Control+d');
    await expect.poll(async () => (await open()).objects.filter((o) => o.type === 'image').length).toBe(3);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Escape');
    await menu(page, 'Edit', 'Select all objects');
    await menu(page, 'Arrange', 'Space evenly', 'Left to right');
    const xs = (await open()).objects.filter((o) => o.type === 'image').map((o) => o.box.x);
    expect(Math.abs(xs[1]! - xs[0]! - (xs[2]! - xs[1]!))).toBeLessThan(1);
    await shot(page, 'spaced');
  } finally {
    hub.kill();
  }
});

test('the picture picker sets the pictures of imported presentations aside, and a search says when they match', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    const a = await hubApi(PORT);
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } });
    const add = async (name: string, tags: string) => {
      const file = { name: `${name}.png`, mimeType: 'image/png', buffer };
      const r = await a.post('media', { multipart: { name, tags, file } });
      expect(r.ok()).toBe(true);
    };
    await add('Placeholder photo', '');
    await add('Import – image1', 'pptx');
    await add('Import – image2', 'pptx');
    await a.dispose();

    const pick = page.getByRole('dialog', { name: 'Insert image' });
    const open = () => page.getByRole('button', { name: '+ Image', exact: true }).click();
    const tile = (name: string) => pick.getByRole('button', { name: new RegExp(`^${name}`) });
    await open();
    await expect(tile('Placeholder photo')).toBeVisible();
    await expect(tile('Import')).toHaveCount(0);
    await shot(page, 'picker');
    // A search does not pass over them without a word.
    await pick.getByPlaceholder('Search').fill('image1');
    await expect(pick.getByText('1 slide image from an imported presentation also matches.')).toBeVisible();
    await expect(pick.getByText('Nothing found')).toHaveCount(0);
    await shot(page, 'picker-search');
    await pick.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(pick.getByRole('checkbox', { name: 'Slide images' })).toBeChecked();
    await tile('Import – image1').click();
    await expect.poll(async () => (await openSlide(page)).objects.some((o) => o.type === 'image')).toBe(true);

    // The one this deck shows now is there without the switch; the other is not.
    await page.keyboard.press('Escape');
    await open();
    await expect(tile('Import – image1')).toBeVisible();
    await expect(tile('Import – image2')).toHaveCount(0);
    await pick.getByRole('checkbox', { name: 'Slide images' }).check();
    await expect(tile('Import – image2')).toBeVisible();
    // A long list scrolls. Firefox squashes `auto` rows to fit the list's height, and Chromium does not, so the rule
    // itself is what can be checked here.
    await expect(tile('Import – image2').locator('..')).toHaveCSS('grid-auto-rows', 'max-content');
  } finally {
    hub.kill();
  }
});

test('links: a click follows them in the show, on a shared deck and in the PowerPoint file', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    const a = await hubApi(PORT);
    const [made] = (await (await a.get('presentations')).json()) as Draft[];
    const list = made!.sections.flatMap((s) => s.slides);
    const words = list[0]!.objects.find((o) => o.origin?.ph === 'title')!;
    words.text = 'Lesson title';
    const end = words.text.length;
    words.runs = [{ start: end - 5, end, link: `http://decks.localhost:${PORT}/?away` }];
    const sub = list[0]!.objects.find((o) => o.type === 'text' && o !== words)!;
    sub.text = 'Week 1';
    sub.link = `slide:${list[3]!.id}`;
    expect((await a.put(`presentations/${made!.id}`, { data: made })).ok()).toBe(true);
    await expect.poll(async () => (await slides(page))[0]!.objects.some((o) => o.link)).toBe(true);

    // PowerPoint: a clear area over the picture for each. By the keyboard: its arrows stay in the side menu.
    await page.getByRole('button', { name: 'File', exact: true }).click();
    const download = page.getByRole('menuitem', { name: 'Download', exact: true });
    await download.focus();
    await page.keyboard.press('ArrowRight');
    const side = page.getByRole('menu', { name: 'Download' }).getByRole('menuitem');
    await expect(side.first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(side.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(side.first()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(download).toBeFocused();
    await page.keyboard.press('ArrowRight');
    const pptx = page.getByRole('menuitem', { name: 'Download as PowerPoint' });
    for (let i = 0; i < 6 && !(await pptx.evaluate((b) => b === document.activeElement)); i++)
      await page.keyboard.press('ArrowDown');
    await expect(pptx).toBeFocused();
    const got = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    const file = readFileSync((await (await got).path())!);
    expect(file.includes('/?away" TargetMode="External"')).toBe(true);
    expect(file.includes('Target="slide4.xml"')).toBe(true);

    // The link's page: a real link, and one to a slide.
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Make a link' }).click();
    const url = await page.getByLabel('The link').inputValue();
    const lee = await (await browser.newContext()).newPage();
    await lee.goto(url);
    await expect(lee.getByRole('link', { name: /away/ })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(lee.getByRole('button', { name: 'Slide 4' })).toBeVisible();
    const words2 = (await lee.getByRole('link', { name: /away/ }).boundingBox())!;
    const whole = (await lee.getByAltText(/^Slide 1\./).boundingBox())!;
    const linkAt = [
      ((words2.x + words2.width / 2 - whole.x) / whole.width) * 1920,
      ((words2.y + words2.height / 2 - whole.y) / whole.height) * 1080,
    ] as const;
    if (SHOTS) await lee.screenshot({ path: `${SHOTS}/shared.png` });
    await expect(lee.getByAltText(`Slide 1. ${words.text}`)).toBeVisible();
    await page.keyboard.press('Escape');

    // The show: a click on the words opens the page, elsewhere it is Next.
    await page.getByRole('button', { name: 'Where to present' }).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const show = await opened;
    const count = page.locator('[data-count]');
    await expect(count).toHaveText(/^1 \//);
    await expect(show.locator('#out')).toBeVisible();
    const spot = async (x: number, y: number) => {
      const b = (await show.locator('#out').boundingBox())!;
      const k = Math.min(b.width / 1920, b.height / 1080);
      return [b.x + (b.width - 1920 * k) / 2 + x * k, b.y + (b.height - 1080 * k) / 2 + y * k] as const;
    };
    const over = await spot(...linkAt);
    const onLink = () => show.evaluate(() => document.body.classList.contains('on-link'));
    await expect
      .poll(async () => {
        await show.mouse.move(0, 0);
        await show.mouse.move(...over);
        return onLink();
      })
      .toBe(true);
    if (SHOTS) await show.screenshot({ path: `${SHOTS}/show.png` });
    const away = show.context().waitForEvent('page');
    await show.mouse.click(...over);
    const tab = await away;
    expect(tab.url()).toContain('?away');
    await tab.close();
    await show.bringToFront();
    await expect(count).toHaveText(/^1 \//);
    await show.mouse.click(...(await spot(sub.box.x + sub.box.w / 2, sub.box.y + sub.box.h / 2)));
    await expect(count).toHaveText(/^4 \//);
    await show.mouse.click(...(await spot(1800, 1000)));
    await expect(count).toHaveText(/^5 \//);
  } finally {
    hub.kill();
  }
});

/** Slide `n` pressed in the slide list with the page's animation frames kept back, until `frames(page)` lets them go. */
async function changeSlideWithoutAFrame(page: Page, n: number): Promise<void> {
  // By its place: Playwright's own click waits for animation frames.
  const card = page.locator('[data-slide-id]').nth(n - 1);
  const b = (await card.boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as { kept?: FrameRequestCallback[]; raf?: typeof requestAnimationFrame };
    w.raf ??= window.requestAnimationFrame.bind(window);
    w.kept = [];
    window.requestAnimationFrame = (f) => w.kept!.push(f);
  });
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(card).toHaveAttribute('aria-current', 'true');
  // The canvas is waiting for a frame to draw the slide.
  expect(await page.evaluate(() => (window as unknown as { kept: unknown[] }).kept.length)).toBeGreaterThan(
    0,
  );
}
const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { kept: FrameRequestCallback[]; raf: typeof requestAnimationFrame };
    window.requestAnimationFrame = w.raf;
    for (const f of w.kept.splice(0)) w.raf(f);
  });

for (const touch of [false, true])
  test(`a ${touch ? 'tap' : 'press'} right after a slide change, before the canvas has drawn the slide, lands on its boxes`, async ({
    browser,
  }) => {
    const hub = HubProcess.fresh(PORT);
    await hub.start();
    try {
      const api = await hubApi(PORT);
      const data = verseDeck('quick-press');
      // Slide 2's background is the look's own, which a press goes through: beside the boxes is empty space.
      Object.assign(data.sections[0]!.slides[1]!.objects[0]!, { origin: { src: 'ordo', role: 'bg' } });
      const made = await (await api.post('presentations', { data })).json();
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: touch });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        localStorage.setItem('ordo.test', '1');
        localStorage.setItem('ordo.myName', 'Maria');
      });
      await page.goto(`http://decks.localhost:${PORT}/`);
      await page.locator('input.pin').fill('018642');
      await page.getByRole('button', { name: 'OK' }).click();
      await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
      await page.goto(`http://decks.localhost:${PORT}/#/edit/${made.id}`);
      await expect(page.locator('[data-slide-id]')).toHaveCount(4);
      const chosen = () =>
        page.evaluate(
          () =>
            (window as unknown as { __ordo: { editor(): { objectIds: string[] } } }).__ordo.editor()
              .objectIds,
        );
      const inBox = await at(page, 250, 465);
      const backToFirst = async () => {
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await page.locator('[data-slide-id]').first().click();
        await expect.poll(async () => (await openSlide(page)).id).toBe('v1');
        // The first slide is drawn, so that only the change to the second is waiting.
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      };

      await backToFirst();
      await changeSlideWithoutAFrame(page, 2);
      if (touch) {
        await page.touchscreen.tap(inBox.x, inBox.y);
        await frames(page);
        await expect.poll(chosen).toEqual(['v2v']);
        return;
      }
      // A double-click opens the box for typing.
      await page.mouse.dblclick(inBox.x, inBox.y);
      await frames(page);
      await expect(page.locator('#ordo-text-editor')).toBeFocused();

      // A drag moves the box.
      await backToFirst();
      await changeSlideWithoutAFrame(page, 2);
      const to = await at(page, 350, 565);
      await page.mouse.move(inBox.x, inBox.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 5 });
      await page.mouse.up();
      await frames(page);
      await expect
        .poll(async () => (await openSlide(page)).objects.find((o) => o.id === 'v2v')!.box.x)
        .toBeGreaterThan(200);

      // A press beside every box starts a box selection: over the two lines at the top.
      await backToFirst();
      await changeSlideWithoutAFrame(page, 2);
      const from = await at(page, 60, 60);
      const end = await at(page, 900, 330);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 5 });
      await page.mouse.up();
      await frames(page);
      await expect.poll(async () => (await chosen()).sort()).toEqual(['v2p', 'v2t']);
    } finally {
      hub.kill();
    }
  });

test('words in a shape, and a QR code: on the slide, in the show and on a shared deck', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank/);
    const words = async () => {
      const s = await openSlide(page);
      const shapes = s.objects.filter((o) => o.type === 'shape' && o.origin?.role !== 'bg');
      return { shapes, texts: s.objects.filter((o) => o.type === 'text' && !o.origin?.ph) };
    };
    const group = (o: Obj | undefined) => (o?.origin as { group?: number } | undefined)?.group;
    // The layout's own boxes out of the way.
    await press(page, 1800, 1000);
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    const add = async (name: string) => {
      await menu(page, 'Insert', 'Shape');
      await page.getByRole('gridcell', { name, exact: true }).click();
      await expect(page.locator('.ins-pop')).toHaveCount(0);
      await placeDrawn(page);
    };
    await add('Triangle');
    await expect.poll(async () => (await words()).shapes.length).toBe(1);

    // Nothing typed: nothing left.
    await press(page, 960, 640, 2);
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toHaveCount(0);
    expect(await words()).toMatchObject({ shapes: [{}], texts: [] });

    // Typed by a double-click: in the lower middle of the triangle, grouped with it.
    await page.waitForTimeout(500);
    await press(page, 960, 640, 2);
    await page.keyboard.type('Kids this way');
    await expect.poll(async () => (await words()).texts[0]?.text).toBe('Kids this way');
    await page.keyboard.press('Escape');
    const one = await words();
    const [tri, t] = [one.shapes[0]!, one.texts[0]!];
    expect(group(t)).toBe(group(tri));
    expect(t.style).toMatchObject({ align: 'center', valign: 'middle', autofit: 'shrink' });
    const k = { x: t.box.x - tri.box.x, y: t.box.y - tri.box.y, w: t.box.w, h: t.box.h };
    expect(k.w).toBeCloseTo(tri.box.w / 2, 0);
    expect(k.y).toBeCloseTo(tri.box.h / 2, 0);

    // Wider by its side handle: the words have more room, at their size. Then dragged: both go.
    const pull = async (x: number, y: number, dx: number, dy: number) => {
      const [p, q] = [await at(page, x, y), await at(page, x + dx, y + dy)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 8 });
      await page.mouse.up();
    };
    await pull(tri.box.x + tri.box.w, tri.box.y + tri.box.h / 2, 240, 0);
    await expect.poll(async () => (await words()).shapes[0]!.box.w).toBeGreaterThan(tri.box.w + 200);
    const wide = await words();
    expect(wide.texts[0]!.box.w).toBeCloseTo(wide.shapes[0]!.box.w / 2, 0);
    expect(wide.texts[0]!.style).toEqual(t.style);
    await pull(960, 640, -300, 0);
    await expect.poll(async () => (await words()).shapes[0]!.box.x).toBeLessThan(wide.shapes[0]!.box.x - 200);
    const moved = await words();
    expect(moved.texts[0]!.box.x - moved.shapes[0]!.box.x).toBeCloseTo(
      wide.texts[0]!.box.x - wide.shapes[0]!.box.x,
      0,
    );

    // The bar has the shape's fill beside the words' look. Enter types too; all the words gone: the shape alone.
    const bar = page.getByRole('toolbar', { name: 'Object tools' }).or(page.locator('.ed-floating-inner'));
    await expect(bar.first().getByRole('button', { name: /fill/i }).first()).toBeVisible();
    await expect(bar.first().getByRole('button', { name: 'Bold' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toBeVisible();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await words()).texts).toEqual([]);
    expect((await words()).shapes[0]!.origin).toBeUndefined();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await words()).texts[0]?.text).toBe('Kids this way');

    // A code beside it.
    await menu(page, 'Insert', 'QR code…');
    await page.getByLabel('Link', { exact: true }).fill(`http://decks.localhost:${PORT}/?kids`);
    await page.getByRole('button', { name: 'Insert QR code' }).click();
    await expect.poll(async () => (await words()).shapes.length).toBe(2);
    await pull(960, 540, 560, 0);
    await expect.poll(async () => (await words()).shapes[1]!.box.x).toBeGreaterThan(1200);
    await shot(page, 'shape-words-qr');

    // On a shared deck a phone cannot scan itself: there the code is a link.
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Make a link' }).click();
    const url = await page.getByLabel('The link').inputValue();
    await page.keyboard.press('Escape');
    const lee = await (await browser.newContext()).newPage();
    await lee.goto(url);
    await expect(lee.getByRole('link', { name: /kids/ })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect.poll(async () => readQr(await lee.screenshot())).toContain('/?kids');

    // In the show it is read, and a click on it is Next.
    await page.getByRole('button', { name: 'Where to present' }).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const show = await opened;
    await expect
      .poll(async () => readQr(await show.screenshot()), { timeout: 20_000 })
      .toBe(`http://decks.localhost:${PORT}/?kids`);
  } finally {
    hub.kill();
  }
});

test('a layout drawn for what is said: a big number, steps and a timeline, and a picture place for a QR code', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Next steps/);
    await expect(cards(page)).toHaveCount(6);
    await shot(page, 'starter-next-steps');

    // The place for the code is filled from the slide, and no code came with the deck.
    expect(JSON.stringify(await slides(page))).not.toContain('"qr":"http');
    await cards(page).nth(4).click();
    await page.getByRole('button', { name: 'Add a QR code' }).click();
    await page.getByLabel('Link', { exact: true }).fill('church.example/groups');
    await page.getByRole('button', { name: 'Add QR code' }).click();
    await expect
      .poll(async () => (await openSlide(page)).objects.at(-1))
      .not.toMatchObject({ origin: { role: 'picture' } });
    const code = (await openSlide(page)).objects.find((o) => 'qr' in o)!;
    expect(code.box).toMatchObject({ x: 1080, y: 190, w: 700, h: 700 });
    await expect.poll(async () => readQr(await page.screenshot())).toBe('https://church.example/groups');
    await page.keyboard.press('Escape');

    // A list becomes steps, and a list again.
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points' }).click();
    await expect(cards(page)).toHaveCount(7);

    const spot = page.locator('.ed-canvas canvas, canvas').first();
    const b = (await spot.boundingBox())!;

    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height * 0.6);
    await page.keyboard.type('Come');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Stay');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Serve');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await applyLayout(page, 'Steps');
    const steps = async () =>
      (await openSlide(page)).objects.filter((o) => /^body:step/.test(o.origin?.ph ?? '')).map((o) => o.text);
    await expect.poll(steps).toEqual(['Come', 'Stay', 'Serve']);
    await shot(page, 'layout-steps');
    await page.keyboard.press('Control+m');
    await expect.poll(async () => (await openSlide(page)).layout).toBe('steps');
    await expect.poll(steps).toEqual(['', '', '']);
    await cards(page).nth(5).click();
    await applyLayout(page, 'Title and points');
    await expect
      .poll(async () => (await openSlide(page)).objects.find((o) => o.origin?.ph === 'body')?.text)
      .toBe('Come\nStay\nServe');
  } finally {
    hub.kill();
  }
});

test('a color under Background keeps the words readable, and Undo brings both back', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const color = async (ph: string) =>
      (await openSlide(page)).objects.find((o) => o.origin?.ph === ph)!.style!.color as { r: number };
    const before = await color('title');
    await page.getByRole('button', { name: 'Background', exact: true }).click();
    const row = page.getByRole('group', { name: 'Background color' });
    await shot(page, 'background-colors');
    // The theme's title color: the title would be gone on it.
    await row.getByRole('button', { name: 'Theme title' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(async () => (await color('title')).r).toBe(250);
    await expect.poll(async () => (await color('subTitle')).r).toBe(250);
    await shot(page, 'background-readable');
    await page.getByRole('button', { name: 'Undo' }).first().click();
    await expect.poll(() => color('title')).toEqual(before);

    // Every slide at once.
    await page.getByRole('button', { name: 'Background', exact: true }).click();
    await row.getByRole('radio', { name: 'All 6 slides without an image' }).click();
    await row.getByRole('button', { name: 'Theme title' }).click();
    await expect
      .poll(async () =>
        (await slides(page)).every((s) =>
          s.objects.every((o) => o.type !== 'text' || (o.style!.color as { r: number }).r === 250),
        ),
      )
      .toBe(true);

    // A dark picture behind dark words is said, and helped with.
    await menu(page, 'Edit', 'Undo');
    await menu(page, 'Insert', 'Countdown…');
    await page.getByText('Count the stars').click();
    await page.getByRole('button', { name: 'Make it readable' }).click({ timeout: 20_000 });
    await expect.poll(async () => (await color('title')).r).toBe(250);
    await page.getByRole('button', { name: 'Remove countdown' }).click();
    await expect.poll(() => color('title')).toEqual(before);
  } finally {
    hub.kill();
  }
});

test('what has the colors of the theme goes along to another one, and back', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    await menu(page, 'Insert', 'Text box');
    await placeDrawn(page);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Welcome');
    await page.keyboard.press('Escape');
    type Color = { r: number; g: number; b: number; theme?: string };
    const words = async () =>
      (await openSlide(page)).objects.find((o) => o.type === 'text')!.style!.color as Color;
    await expect.poll(async () => (await words()).theme).toBe('body');
    const paper = await words();

    /** A theme for every slide, from the menu. */
    const theme = async (name: string) => {
      await menu(page, 'Slide', 'Change theme…');
      await page.getByRole('button', { name }).click();
      await page.getByRole('button', { name: 'Use on every slide' }).click();
    };
    await theme('Night');
    await expect.poll(words).toMatchObject({ r: 214, g: 221, b: 232, theme: 'body' });
    await shot(page, 'theme-links');
    await theme('Paper');
    await expect.poll(words).toEqual(paper);

    // A color from the theme's row goes along; any other one is the person's own.
    const pick = async (name: string) => {
      await page.getByRole('button', { name: 'Text color' }).first().click();
      await page.getByRole('button', { name, exact: true }).first().click();
      await page.keyboard.press('Escape');
    };
    await pick('Theme accent 2');
    await expect.poll(words).toMatchObject({ r: 194, g: 65, b: 12, theme: 'accent2' });
    await theme('Night');
    await expect.poll(words).toMatchObject({ r: 251, g: 191, b: 36, theme: 'accent2' });
  } finally {
    hub.kill();
  }
});

test('the colors of a chart: one for a slice, back to automatic, and kept when the theme changes', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Blank deck/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    await menu(page, 'Insert', 'Chart');
    await page.locator('[data-chart="pie"]').click();
    await page.getByRole('button', { name: 'Done' }).click();
    type Chart = {
      fills: { color: { r: number; g: number; b: number }; was?: number }[];
      texts: { color: { r: number } }[];
    };
    const chart = async () =>
      (await openSlide(page)).objects.map((o) => (o as unknown as { chart?: Chart }).chart).find(Boolean)!;
    const colors = page.getByRole('group', { name: 'Chart colors' });
    if (!(await colors.isVisible())) await page.getByRole('button', { name: 'Format options' }).click();
    await colors.getByRole('button', { name: 'Color of Second' }).click();
    await page.getByRole('button', { name: 'Theme accent 4' }).first().click();
    await page.keyboard.press('Escape');
    const chosen = async () => (await chart()).fills.filter((f) => f.was !== undefined);
    await expect.poll(async () => (await chosen()).length).toBe(1);
    const [mine] = await chosen();
    await shot(page, 'chart-colors');

    const was = await chart();
    await menu(page, 'Slide', 'Change theme…');
    await page.getByRole('button', { name: 'Night' }).click();
    await page.getByRole('button', { name: 'Use on every slide' }).click();
    await expect.poll(async () => (await chart()).texts[0]!.color.r).toBe(255);
    expect((await chart()).fills[0]).not.toEqual(was.fills[0]);
    expect(await chosen()).toEqual([mine]);
    await shot(page, 'chart-theme');
    await page.keyboard.press('Control+z');
    await expect.poll(chart).toEqual(was);

    await colors.getByRole('button', { name: 'Automatic color for Second' }).click();
    await expect.poll(async () => (await chosen()).length).toBe(0);

    // More names than can be read from far away: it says so, and holds nothing up.
    const few = page.locator('[data-chart-names]');
    await expect(few).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit data' }).first().click();
    await page.getByLabel('Row 1 label').focus();
    await page.locator('[data-chart-data]').evaluate((el) => {
      const data = new DataTransfer();
      const rows = Array.from({ length: 20 }, (_, i) => `Neighborhood group ${i + 1}\t${i + 1}`);
      data.setData('text/plain', rows.join('\n'));
      el.querySelector('[data-cell="1:0"]')!.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    });
    await page.getByRole('button', { name: 'Done' }).click();
    await page.locator('[data-chart-type="column"]').click();
    await expect(few).toHaveText('Too many names to read from far away. Try a bar chart.');
    await shot(page, 'chart-names');
    await page.locator('[data-chart-type="bar"]').click();
    await expect(few).toHaveText('Too many names to read from far away. Try fewer rows.');
  } finally {
    hub.kill();
  }
});

test('the toolbar draws: select, text box, shape from its menu, line', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    // The Slide menu adds one at once, or shows the layouts' pictures to pick from.
    const count = () =>
      page.evaluate(
        () =>
          (
            window as unknown as { __ordo: { editor(): { draft: { sections: { slides: unknown[] }[] } } } }
          ).__ordo
            .editor()
            .draft.sections.flatMap((x) => x.slides).length,
      );
    const had = await count();
    await menu(page, 'Slide', 'New slide');
    await expect.poll(count).toBe(had + 1);
    await menu(page, 'Slide', 'New slide with layout…');
    const pop = page.getByRole('dialog', { name: 'New slide', exact: true });
    await expect(pop).toBeVisible();
    await page.screenshot({ path: 'test-results/decks-new-slide.png' });
    await pop.getByRole('button', { name: 'Blank', exact: true }).click();
    await expect.poll(count).toBe(had + 2);
    // Format options is there with nothing selected (the slide's) as with something.
    const options = page.getByRole('button', { name: 'Format options', exact: true });
    await options.click();
    await expect(options).toHaveAttribute('aria-expanded', 'true');
    await page.screenshot({ path: 'test-results/decks-options.png' });
    await options.click();
    await expect(options).toHaveAttribute('aria-expanded', 'false');
    // The Insert menu's table grid is beside it.
    const own = (await objects()).length;
    await menu(page, 'Insert', 'Table');
    const grid = page.locator('[data-ctx-flyout]');
    await grid.getByRole('gridcell', { name: '3 by 2 table' }).hover();
    await page.screenshot({ path: 'test-results/decks-insert-menu.png' });
    await grid.getByRole('gridcell', { name: '3 by 2 table' }).click();
    await expect(grid).toHaveCount(0);
    await expect.poll(async () => (await objects()).length).toBe(own + 1);
    await page.keyboard.press('Delete');
    await expect.poll(async () => (await objects()).length).toBe(own);
    const bar = page.getByRole('group', { name: 'Insert onto slide' });
    const select = bar.getByRole('button', { name: 'Select', exact: true });
    const sweep = async (a: [number, number], b: [number, number]) => {
      await page.locator('[data-draw-layer]').waitFor();
      const [p, q] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 5 });
      await page.mouse.up();
      await expect(page.locator('[data-draw-layer]')).toHaveCount(0);
      await expect(select).toHaveAttribute('aria-pressed', 'true');
    };
    const near = (box: { x: number; y: number; w: number; h: number }, want: number[]) => {
      for (const [i, v] of [box.x, box.y, box.w, box.h].entries())
        expect(Math.abs(v - want[i]!)).toBeLessThan(4);
    };
    const before = (await objects()).length;
    const text = bar.getByRole('button', { name: '+ Text', exact: true });
    await text.click();
    await expect(text).toHaveAttribute('aria-pressed', 'true');
    await expect(select).toHaveAttribute('aria-pressed', 'false');
    await page.screenshot({ path: 'test-results/decks-toolbar.png' });
    await sweep([200, 200], [900, 400]);
    await expect.poll(async () => (await objects()).length).toBe(before + 1);
    near((await objects()).at(-1)!.box, [200, 200, 700, 200]);
    await page.keyboard.type('Drawn');
    await expect.poll(async () => (await objects()).at(-1)!.text).toBe('Drawn');
    await page.keyboard.press('Escape');

    await bar.getByRole('button', { name: 'Shape', exact: true }).click();
    await page.getByRole('gridcell', { name: 'Oval', exact: true }).click();
    await sweep([1000, 500], [1400, 900]);
    await expect.poll(async () => (await objects()).length).toBe(before + 2);
    near((await objects()).at(-1)!.box, [1000, 500, 400, 400]);

    // Line draws at once; its arrow has the other kinds, and the one picked is the next one drawn.
    const line = bar.getByRole('button', { name: 'Line', exact: true });
    await line.click();
    await sweep([300, 800], [800, 800]);
    await expect.poll(async () => (await objects()).length).toBe(before + 3);
    expect((await objects()).at(-1)!.ends).toBeUndefined();
    await bar.getByRole('button', { name: 'Line types' }).click();
    await page.getByRole('gridcell', { name: 'Arrow', exact: true }).click();
    await sweep([300, 900], [800, 900]);
    await expect(line).toHaveAttribute('data-line-tile', 'arrow');
    await line.click();
    await sweep([300, 1000], [800, 1000]);
    await expect.poll(async () => (await objects()).length).toBe(before + 5);
    for (const o of (await objects()).slice(-2)) expect(o.ends?.tail).toBeTruthy();

    // An end near a shape takes hold of it: the oval's left side.
    await line.click();
    await sweep([700, 560], [1007, 693]);
    await expect.poll(async () => (await objects()).length).toBe(before + 6);
    const end = async () => {
      const b = (await objects()).at(-1)!.box;
      const r = ((b.rotation ?? 0) * Math.PI) / 180;
      return [b.x + b.w / 2 + (Math.cos(r) * b.w) / 2, b.y + b.h / 2 + (Math.sin(r) * b.w) / 2];
    };
    const side = (await objects()).find((o) => Math.abs(o.box.x - 1000) < 4 && o.type === 'shape')!.box;
    const close = async () => {
      const [x, y] = await end();
      return Math.hypot(x! - side.x, y! - (side.y + side.h / 2));
    };
    expect(await close()).toBeLessThan(1);
    // Dragged off it and back near.
    const grab = async (b: [number, number]) => {
      const [x, y] = await end();
      const [p, q] = [await canvasPoint(page, x!, y!), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 6 });
      await page.mouse.up();
    };
    await grab([880, 640]);
    await expect.poll(close).toBeGreaterThan(50);
    await grab([994, 706]);
    await expect.poll(close).toBeLessThan(1);
    await page.keyboard.press('Delete');
    await expect.poll(async () => (await objects()).length).toBe(before + 5);
    await page.mouse.click((await canvasPoint(page, 550, 1000)).x, (await canvasPoint(page, 550, 1000)).y);
    // Its weight and its ends are in the bar; the panel opens at them.
    const pick = async (name: string, item: string) => {
      await page.locator('.gs-tools').getByRole('button', { name, exact: true }).click();
      await page
        .getByRole('menuitemcheckbox', { name: item, exact: true })
        .or(page.getByRole('menuitemradio', { name: item, exact: true }))
        .or(page.getByRole('menuitem', { name: item, exact: true }))
        .first()
        .click();
    };
    await pick('Line weight', '12 px');
    await pick('Line start', 'Oval');
    await pick('Line end', 'None');
    await expect
      .poll(async () => {
        const o = (await objects()).at(-1)!;
        return [o.stroke?.width, o.ends?.head, o.ends?.tail];
      })
      .toEqual([12, { type: 'oval' }, undefined]);
    await options.click();
    await expect(page.getByLabel('Outline width').first()).toBeVisible();
    await expect(page.locator('.prop-line-label', { hasText: /^Line$/ })).toBeVisible();
    // Its place is its two ends and its length, not a box's width, height and turn.
    const place = page.locator('[data-line-place]');
    if (!(await place.isVisible())) await page.getByRole('button', { name: 'Position and size' }).click();
    await expect(page.getByLabel('Rotation', { exact: true })).toHaveCount(0);
    await place.getByLabel('Length', { exact: true }).fill('400');
    await place.getByLabel('Length', { exact: true }).press('Enter');
    await expect.poll(async () => Math.round((await objects()).at(-1)!.box.w)).toBe(400);
    await page.screenshot({ path: 'test-results/decks-line.png' });
    await options.click();
    // A look picked in the toolbar, then a key: the slide's, without a click on it first.
    await pick('Dash', 'Dotted');
    const x = (await objects()).at(-1)!.box.x;
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => (await objects()).at(-1)!.box.x).toBe(x + 10);
    await page.keyboard.press('Control+A');
    await page.locator('.gs-tools').getByRole('button', { name: 'Group', exact: true }).click();
    await expect(
      page.locator('.gs-tools').getByRole('button', { name: 'Ungroup', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');

    await line.click();
    await select.click();
    await expect(page.locator('[data-draw-layer]')).toHaveCount(0);
  } finally {
    hub.kill();
  }
});

test('the menus reach what the toolbar does: right-click Insert and Change shape, Group, Rotate, Flip', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    const own = (await objects()).length;
    const at = (x: number, y: number) => canvasPoint(page, x, y);
    const rightClick = async (x: number, y: number, ...items: string[]) => {
      const p = await at(x, y);
      await page.mouse.click(p.x, p.y, { button: 'right' });
      for (const [i, name] of items.entries()) {
        const it = page.getByRole('menuitem', { name, exact: true }).last();
        if (i < items.length - 1) await it.hover();
        else await it.click();
      }
    };
    const sweep = async (a: [number, number], b: [number, number]) => {
      await page.locator('[data-draw-layer]').waitFor();
      const [p, q] = [await at(...a), await at(...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 5 });
      await page.mouse.up();
    };
    // A shape from the right-click menu is drawn, as from the toolbar.
    await rightClick(1600, 900, 'Insert', 'Shape');
    await page.locator('[data-ctx-flyout]').getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
    await sweep([300, 300], [700, 500]);
    await expect.poll(async () => (await objects()).length).toBe(own + 1);
    // The slide list's own menu reaches the layouts' pictures and the slide's options.
    await cards(page).nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Apply layout…', exact: true }).click();
    const layouts = page.getByRole('dialog', { name: 'Layout', exact: true });
    await expect(layouts).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(layouts).toHaveCount(0);
    // Another shape, from its own right-click menu.
    await rightClick(500, 400, 'Change shape');
    await page.screenshot({ path: 'test-results/decks-context.png' });
    await page
      .locator('[data-ctx-flyout]')
      .getByRole('gridcell', { name: 'Right arrow', exact: true })
      .first()
      .click();
    await expect.poll(async () => (await objects()).at(-1)!.geom?.preset).toBe('rightArrow');
    await expect(page.locator('.ctx-menu')).toHaveCount(0);
    // Shift once it is being dragged: straight across.
    const was = (await objects()).at(-1)!.box;
    const [p, q] = [await at(500, 400), await at(640, 440)];
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 12, p.y + 4, { steps: 3 });
    await page.keyboard.down('Shift');
    await page.mouse.move(q.x, q.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect.poll(async () => (await objects()).at(-1)!.box.x).toBeGreaterThan(was.x + 100);
    expect((await objects()).at(-1)!.box.y).toBe(was.y);
    await menu(page, 'Arrange', 'Rotate', 'Clockwise 90°');
    await expect.poll(async () => (await objects()).at(-1)!.box.rotation).toBe(90);
    await menu(page, 'Arrange', 'Rotate', 'Flip horizontal');
    await expect.poll(async () => (await objects()).at(-1)!.flipH).toBe(true);
    // Two objects: Group, then Ungroup.
    await page.keyboard.press('Control+D');
    await expect.poll(async () => (await objects()).length).toBe(own + 2);
    await menu(page, 'Edit', 'Select all objects');
    await menu(page, 'Arrange', 'Group');
    const groups = async () => (await objects()).slice(own).map((o) => o.origin?.group);
    await expect
      .poll(async () => new Set(await groups()).size === 1 && (await groups())[0] !== undefined)
      .toBe(true);
    await menu(page, 'Arrange', 'Ungroup');
    await expect.poll(groups).toEqual([undefined, undefined]);
    await page.getByRole('group', { name: 'Menus' }).getByRole('button', { name: 'Arrange' }).click();
    await page.getByRole('menuitem', { name: 'Align to slide' }).hover();
    await page.screenshot({ path: 'test-results/decks-arrange.png' });
  } finally {
    hub.kill();
  }
});

test('zoom: in past Fit, the pane scrolls, what is under the pointer stays, and drawing lands where it is pressed', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const box = page.locator('.canvasbox').first();
    const width = async () =>
      (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!.width;
    const fit = await width();
    // The wheel with Ctrl: a step, the place under the pointer kept.
    const spot = await canvasPoint(page, 1500, 800);
    await page.mouse.move(spot.x, spot.y);
    await page.keyboard.down('Control');
    for (const w of [1.25, 1.5, 2]) {
      await page.mouse.wheel(0, -100);
      await expect.poll(width).toBeCloseTo(fit * w, -1);
      const now = await canvasPoint(page, 1500, 800);
      expect(Math.hypot(now.x - spot.x, now.y - spot.y)).toBeLessThan(4);
    }
    await page.keyboard.up('Control');
    await expect(page.getByLabel('Canvas zoom')).toHaveValue('2');
    // Every corner can be scrolled to.
    for (const [x, y] of [
      [0, 0],
      [1920, 1080],
    ] as const) {
      await box.evaluate((el, end) => el.scrollTo(end ? 1e5 : 0, end ? 1e5 : 0), x > 0);
      const c = await canvasPoint(page, x, y);
      const b = (await box.boundingBox())!;
      expect(c.x).toBeGreaterThan(b.x);
      expect(c.x).toBeLessThan(b.x + b.width);
      expect(c.y).toBeGreaterThan(b.y);
      expect(c.y).toBeLessThan(b.y + b.height);
    }
    // A shape drawn here, then moved: both in the slide's own units.
    const objects = async () => (await openSlide(page)).objects;
    const own = (await objects()).length;
    await page
      .getByRole('group', { name: 'Insert onto slide' })
      .getByRole('button', { name: 'Shape', exact: true })
      .click();
    await page.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
    await page.locator('[data-draw-layer]').waitFor();
    const drag = async (a: [number, number], b: [number, number]) => {
      const [p, q] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 6 });
      await page.mouse.up();
    };
    await drag([1300, 700], [1500, 850]);
    await expect.poll(async () => (await objects()).length).toBe(own + 1);
    const drawn = (await objects()).at(-1)!.box;
    for (const [got, want] of [
      [drawn.x, 1300],
      [drawn.y, 700],
      [drawn.w, 200],
      [drawn.h, 150],
    ] as const)
      expect(Math.abs(got - want)).toBeLessThan(4);
    await page.screenshot({ path: 'test-results/decks-zoom.png' });
    await drag([1400, 775], [1440, 735]);
    await expect.poll(async () => Math.abs((await objects()).at(-1)!.box.x - 1340)).toBeLessThan(12);
    await menu(page, 'View', 'Zoom', 'Fit');
    await expect.poll(width).toBeCloseTo(fit, 0);
    await page.keyboard.press('Control+Alt+Equal');
    await expect.poll(width).toBeCloseTo(fit * 1.25, -1);
  } finally {
    hub.kill();
  }
});

test('one click types in an empty box; the toolbar keeps to one row on a laptop, its line tool with it', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points', exact: true }).click();
    const title = async () => (await openSlide(page)).objects.find((o) => o.origin?.ph === 'title')!;
    const b = (await title()).box;
    // A drag moves it, as before.
    const p = await canvasPoint(page, b.x + b.w / 2, b.y + b.h / 2);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 30, p.y + 20, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await title()).box.x).toBeGreaterThan(b.x);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await title()).box.x).toBe(b.x);
    await page.keyboard.press('Escape');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.type('One click');
    await expect.poll(async () => (await title()).text).toBe('One click');
    // With words in it a click chooses the whole box, as it did.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.press('Control+b');
    expect((await title()).text).toBe('One click');

    for (const width of [1440, 1280, 1180]) {
      await page.setViewportSize({ width, height: 760 });
      await settle(page);
      const bar = (await page.locator('.gs-tools').boundingBox())!;
      const end = (await page.getByRole('button', { name: 'Format options', exact: true }).boundingBox())!;
      expect(bar.height, `${width}`).toBeLessThan(50);
      expect(end.y).toBeLessThan(bar.y + bar.height);
      await page.screenshot({ path: `test-results/decks-bar-${width}.png` });
      await expect(
        page
          .getByRole('group', { name: 'Insert onto slide' })
          .getByRole('button', { name: 'Line', exact: true }),
      ).toBeVisible();
    }
    // A table's cell, with the longest bar, does not push the slide down.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Escape');
    await menu(page, 'Insert', 'Table');
    await page.locator('[data-ctx-flyout]').getByRole('gridcell', { name: '3 by 2 table' }).click();
    const table = async () => (await openSlide(page)).objects.at(-1)!.box;
    await expect.poll(async () => (await openSlide(page)).objects.at(-1)!.type).toBe('shape');
    const t = await table();
    const cell = await canvasPoint(page, t.x + 40, t.y + 40);
    await page.mouse.click(cell.x, cell.y);
    await expect(page.locator('.gs-tools').getByRole('button', { name: 'Borders' }).first()).toBeVisible();
    expect((await page.locator('.gs-tools').boundingBox())!.height).toBeLessThan(50);
    await page.screenshot({ path: 'test-results/decks-cell.png' });
  } finally {
    hub.kill();
  }
});

test('hands and keys: a copy is dragged out, Ctrl and the arrows are the order, a letter types in what is selected', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    // Enter with a slide picked in the list: another after it, and the next after that.
    const had = (await slides(page)).map((x) => x.id);
    await cards(page).nth(1).click();
    await page.keyboard.press('Enter');
    await expect(cards(page)).toHaveCount(had.length + 1);
    await page.keyboard.press('Enter');
    await expect(cards(page)).toHaveCount(had.length + 2);
    const ids = (await slides(page)).map((x) => x.id);
    expect([...ids.slice(0, 2), ...ids.slice(4)]).toEqual(had);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect(cards(page)).toHaveCount(had.length);
    await cards(page).nth(1).click();
    const bar = page.getByRole('group', { name: 'Insert onto slide' });
    const go = async (a: [number, number], b: [number, number], key?: string) => {
      const [p, q] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      if (key) await page.keyboard.down(key);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 6 });
      await page.mouse.up();
      if (key) await page.keyboard.up(key);
    };
    const n = (await objects()).length;
    await bar.getByRole('button', { name: 'Shape', exact: true }).click();
    await page.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
    await go([300, 200], [600, 400]);
    await expect.poll(async () => (await objects()).length).toBe(n + 1);
    const first = (await objects()).at(-1)!;
    // A letter with the shape selected goes in it, the first one too.
    await page.keyboard.type('Hello');
    await expect.poll(async () => (await objects()).at(-1)!.text).toBe('Hello');
    await expect.poll(async () => (await objects()).length).toBe(n + 2);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Dragged with Alt, then with Ctrl: the shape and its words both go, the first ones stay, one Undo each.
    for (const [i, key] of (['Alt', 'Control'] as const).entries()) {
      await go([330, 230], [330 + 500 * (i + 1), 530], key);
      await expect.poll(async () => (await objects()).length, key).toBe(n + 4 + 2 * i);
      const now = await objects();
      expect(now.find((o) => o.id === first.id)!.box).toMatchObject({ x: first.box.x, y: first.box.y });
      const copies = now.filter((o) => Math.abs(o.box.x - first.box.x - 500 * (i + 1)) < 12);
      expect(copies.map((o) => o.type).sort(), key).toEqual(['shape', 'text']);
      for (const c of copies) expect(Math.abs(c.box.y - first.box.y - 300)).toBeLessThan(12);
    }
    await page.screenshot({ path: 'test-results/decks-copies.png' });
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await objects()).length).toBe(n + 4);

    // The order of the first shape and its words, which are under the copy.
    const start = await canvasPoint(page, 330, 230);
    await page.mouse.click(start.x, start.y);
    const place = async () => (await objects()).findIndex((o) => o.id === first.id);
    const under = await place();
    await page.keyboard.press('Control+Shift+ArrowUp');
    await expect.poll(place).toBe(n + 2);
    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect.poll(place).toBeLessThanOrEqual(under);
    const box = (await objects()).find((o) => o.id === first.id)!.box;
    expect(box).toMatchObject({ x: first.box.x, y: first.box.y });

    // In a table's selected cell too.
    await page.keyboard.press('Escape');
    await menu(page, 'Insert', 'Table');
    await page.locator('[data-ctx-flyout]').getByRole('gridcell', { name: '3 by 2 table' }).click();
    await expect.poll(async () => (await objects()).length).toBe(n + 5);
    const t = (await objects()).at(-1)!.box;
    const cell = await canvasPoint(page, t.x + 40, t.y + 40);
    await page.mouse.click(cell.x, cell.y);
    await page.keyboard.type('Cell');
    await expect.poll(async () => JSON.stringify((await objects()).at(-1))).toContain('"Cell"');
  } finally {
    hub.kill();
  }
});

test('a line goes with the boxes it joins: while one is dragged, resized, moved by keys, and back with Undo', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    const bar = page.getByRole('group', { name: 'Insert onto slide' });
    const point = (x: number, y: number) => canvasPoint(page, x, y);
    const go = async (a: [number, number], b: [number, number], hold?: () => Promise<void>) => {
      const [p, q] = [await point(...a), await point(...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 8 });
      await hold?.();
      await page.mouse.up();
    };
    const n = (await objects()).length;
    for (const [i, x] of [200, 1100].entries()) {
      await bar.getByRole('button', { name: 'Shape', exact: true }).click();
      await page.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
      await go([x, 300], [x + 300, 500]);
      await expect.poll(async () => (await objects()).length).toBe(n + 1 + i);
    }
    const [a, b] = (await objects()).slice(n);
    await bar.getByRole('button', { name: 'Line types' }).click();
    await page.getByRole('gridcell', { name: 'Arrow', exact: true }).click();
    await go([a!.box.x + a!.box.w, a!.box.y + a!.box.h / 2], [b!.box.x, b!.box.y + b!.box.h / 2]);
    await expect.poll(async () => (await objects()).length).toBe(n + 3);
    const line = (await objects()).at(-1)!;
    const off = async () => {
      const now = await objects();
      const at = (id: string) => now.find((o) => o.id === id)!.box;
      const [l, p, q] = [at(line.id), at(a!.id), at(b!.id)];
      const r = ((l.rotation ?? 0) * Math.PI) / 180;
      const [cx, cy, dx, dy] = [
        l.x + l.w / 2,
        l.y + l.h / 2,
        (Math.cos(r) * l.w) / 2,
        (Math.sin(r) * l.w) / 2,
      ];
      return Math.max(
        Math.hypot(cx - dx - p.x - p.w, cy - dy - p.y - p.h / 2),
        Math.hypot(cx + dx - q.x, cy + dy - q.y - q.h / 2),
      );
    };
    await expect.poll(off).toBeLessThan(1);
    const was = (await objects()).find((o) => o.id === b!.id)!.box;
    const over = page.locator('[data-line-follow]');
    await expect(over).toBeHidden();
    await page.keyboard.press('Escape');
    await go([1250, 400], [1350, 800], async () => {
      // It goes along under the hand, before the release.
      await expect(over).toBeVisible();
      await page.screenshot({ path: 'test-results/decks-line-follows.png' });
    });
    await expect(over).toBeHidden();
    await expect
      .poll(async () => (await objects()).find((o) => o.id === b!.id)!.box.y)
      .toBeGreaterThan(was.y + 300);
    expect(await off()).toBeLessThan(1);
    await page.screenshot({ path: 'test-results/decks-line-followed.png' });
    for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowLeft');
    await expect
      .poll(async () => (await objects()).find((o) => o.id === b!.id)!.box.x)
      .toBeLessThan(was.x + 20);
    expect(await off()).toBeLessThan(1);
    // Resized by its lower corner.
    const now = (await objects()).find((o) => o.id === b!.id)!.box;
    await go([now.x + now.w, now.y + now.h], [now.x + now.w + 100, now.y + now.h + 90], async () => {
      await expect(over).toBeVisible();
    });
    await expect
      .poll(async () => (await objects()).find((o) => o.id === b!.id)!.box.h)
      .toBeGreaterThan(now.h + 50);
    expect(await off()).toBeLessThan(1);
    // Each was one undo step, line and box together.
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
    await expect.poll(async () => (await objects()).find((o) => o.id === b!.id)!.box).toEqual(was);
    expect((await objects()).find((o) => o.id === line.id)!.box).toEqual(line.box);
  } finally {
    hub.kill();
  }
});

test('the toolbar is one row whatever is selected and however narrow; what does not fit is behind a button', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    const insert = page.getByRole('group', { name: 'Insert onto slide' });
    const go = async (a: [number, number], b: [number, number]) => {
      const [p, q] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 5 });
      await page.mouse.up();
    };
    const click = async (x: number, y: number, shift = false) => {
      const p = await canvasPoint(page, x, y);
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.click(p.x, p.y);
      if (shift) await page.keyboard.up('Shift');
    };
    const shape = async (name: string, a: [number, number], b: [number, number]) => {
      await insert.getByRole('button', { name: 'Shape', exact: true }).click();
      await page.getByRole('gridcell', { name, exact: true }).click();
      await go(a, b);
    };
    const n = (await objects()).length;
    await shape('Rectangle', [100, 100], [500, 300]);
    await shape('Oval', [700, 100], [1000, 300]);
    await page.keyboard.type('Words');
    await expect.poll(async () => (await objects()).length).toBe(n + 3);
    await page.keyboard.press('Escape');
    await insert.getByRole('button', { name: '+ Text', exact: true }).click();
    await go([1200, 100], [1700, 250]);
    await page.keyboard.type('A box');
    await page.keyboard.press('Escape');
    await insert.getByRole('button', { name: 'Line', exact: true }).click();
    await go([150, 420], [900, 420]);
    await menu(page, 'Insert', 'Table');
    await page.locator('[data-ctx-flyout]').getByRole('gridcell', { name: '3 by 2 table' }).click();
    await expect.poll(async () => (await objects()).length).toBe(n + 6);
    const t = (await objects()).at(-1)!.box;
    const picks: [string, () => Promise<void>][] = [
      ['nothing', async () => {}],
      ['a shape', () => click(200, 150)],
      ['words in a shape', () => click(740, 200)],
      ['a text box', () => click(1230, 170)],
      ['a line', () => click(300, 420)],
      ['several', () => click(200, 150).then(() => click(1230, 170, true))],
      ['a table', () => click(t.x + 40, t.y + 40)],
      ['a cell', () => click(t.x + 40, t.y + 40).then(() => click(t.x + 40, t.y + 40))],
    ];
    const tools = page.locator('.gs-tools');
    const more = tools.getByRole('button', { name: 'More tools' });
    const all: string[] = [];
    for (const width of [1440, 1280, 1100, 960]) {
      await page.setViewportSize({ width, height: 800 });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await settle(page);
      const rest = (await page.locator('[data-stage-box]').boundingBox())!;
      for (const [name, pick] of picks) {
        for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
        await pick();
        await page.waitForTimeout(80);
        const why = `${name} at ${width}`;
        // The slide is where it was: a press on it and the release are on the same thing.
        expect(await page.locator('[data-stage-box]').boundingBox(), why).toEqual(rest);
        const bar = (await tools.boundingBox())!;
        expect(bar.height, why).toBeLessThan(50);
        const end = (await tools.getByRole('button', { name: 'Format options' }).boundingBox())!;
        expect(end.x + end.width, why).toBeLessThanOrEqual(bar.x + bar.width);
        if (await more.isVisible()) all.push(why);
        if (name === 'words in a shape')
          await page.screenshot({ path: `test-results/decks-row-${width}.png` });
      }
    }
    // What is behind the button opens over the slide, works there, and goes with a click elsewhere.
    expect(all).toContain('words in a shape at 1100');
    await page.setViewportSize({ width: 1100, height: 800 });
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    await click(740, 200);
    const rest = await page.locator('[data-stage-box]').boundingBox();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.screenshot({ path: 'test-results/decks-row-open.png' });
    expect(await page.locator('[data-stage-box]').boundingBox()).toEqual(rest);
    await tools.getByRole('button', { name: 'Underline' }).click();
    await expect.poll(async () => JSON.stringify(await objects())).toContain('"underline":true');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await click(1230, 800);
    await expect(more).toHaveCount(0);
  } finally {
    hub.kill();
  }
});

test('what is drawn, resized or moved goes in line with what is there, and as far apart', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Lesson/);
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Blank', exact: true }).click();
    const objects = async () => (await openSlide(page)).objects;
    const insert = page.getByRole('group', { name: 'Insert onto slide' });
    const go = async (a: [number, number], b: [number, number], hold?: () => Promise<void>) => {
      const [p, q] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(q.x, q.y, { steps: 8 });
      await hold?.();
      await page.mouse.up();
    };
    const n = (await objects()).length;
    const draw = async (a: [number, number], b: [number, number]) => {
      const had = (await objects()).length;
      await insert.getByRole('button', { name: 'Shape', exact: true }).click();
      await page.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
      await go(a, b);
      await expect.poll(async () => (await objects()).length).toBe(had + 1);
      return (await objects()).at(-1)!.box;
    };
    const a = await draw([203, 233], [503, 413]);
    // Drawn a little off the first: its top and its bottom are the first's.
    const b = await draw([703, a.y + 5], [953, a.y + a.h - 6]);
    expect([b.y, b.y + b.h]).toEqual([a.y, a.y + a.h]);
    // A third moved near where it is as far from the second as that is from the first.
    const c = await draw([1303, 700], [1453, 850]);
    const gap = b.x - a.x - a.w;
    const to = b.x + b.w + gap + c.w / 2;
    await go([c.x + c.w / 2, c.y + c.h / 2], [to + 6, a.y + a.h / 2 + 11], async () => {
      await page.screenshot({ path: 'test-results/decks-equal.png' });
    });
    await expect.poll(async () => (await objects()).at(-1)!.box.x).toBe(b.x + b.w + gap);
    // Its lower corner dragged near the line the first two stand on.
    const now = (await objects()).at(-1)!.box;
    await go([now.x + now.w, now.y + now.h], [now.x + now.w + 60, a.y + a.h + 6], async () => {
      await page.screenshot({ path: 'test-results/decks-resize-line.png' });
    });
    await expect
      .poll(async () => {
        const k = (await objects()).at(-1)!.box;
        return Math.abs(k.y + k.h - a.y - a.h);
      })
      .toBeLessThanOrEqual(1);
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'test-results/decks-line-gone.png' });
    expect((await objects()).length).toBe(n + 3);
  } finally {
    hub.kill();
  }
});
