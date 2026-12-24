import { readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/** The everyday editing of Decks (design/31 W13): words, slides, layouts, pictures and links. */
const PORT = portOf('decks-editing', 0);
const SHOTS = process.env.ORDO_SHOTS;

type Obj = {
  id: string;
  type: string;
  text?: string;
  alt?: string;
  link?: string;
  box: { x: number; y: number; w: number; h: number };
  style?: Record<string, unknown>;
  paras?: ({ bullet?: { char?: string; auto?: string }; level?: number } | null)[];
  runs?: { start: number; end: number; link?: string; underline?: boolean }[];
  adjust?: { brightness: number; contrast: number };
  origin?: { ph?: string; role?: string };
};
type Sl = { id: string; layout?: string; hidden?: boolean; objects: Obj[] };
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
  await expect(page.getByLabel('Presentation title')).toBeVisible();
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

const cards = (page: Page) => page.locator('.ed-slide-card');
const canvas = (page: Page) => page.locator('.canvasbox .konvajs-content').first();
/** A place on the slide, in its 1920 × 1080. */
async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const b = (await canvas(page).boundingBox())!;
  return { x: b.x + (x / 1920) * b.width, y: b.y + (y / 1080) * b.height };
}
async function press(page: Page, x: number, y: number, n = 1): Promise<void> {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y, { clickCount: n });
}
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
    await page.getByLabel('Web or mail address').fill('javascript:alert(1)');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(page.getByText('This is not a web or mail address.')).toBeVisible();
    await page.getByLabel('Web or mail address').fill('ourchurch.org/kids');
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

test('slides: several at once, side by side, and the deck’s own layouts', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const page = await deck(browser, /^Sermon/);
    const ids = async () => (await slides(page)).map((s) => s.id);
    const was = await ids();
    expect(was.length).toBeGreaterThan(4);
    await cards(page).nth(1).click();
    await cards(page)
      .nth(2)
      .click({ modifiers: ['Shift'] });
    await expect(page.locator('.ed-slide.picked, .ed-slide.sel')).toHaveCount(2);
    await shot(page, 'several');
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
    await expect.poll(async () => (await draft(page)).meta.layouts?.length).toBe(8);
    await menu(page, 'Slide', 'Edit layouts');
    await expect(page.getByRole('complementary', { name: 'Layouts' })).toBeVisible();
    await page.getByRole('button', { name: 'Every slide' }).click();
    await shot(page, 'layouts');
    await menu(page, 'Insert', 'Text box');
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
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(cards(page).first()).toBeVisible();
    await shot(page, 'numbered');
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
    await menu(page, 'Format', 'Picture brightness and contrast');
    const slider = page.getByRole('slider', { name: /Brightness/ });
    await slider.fill('40');
    await expect.poll(async () => (await picture())?.adjust?.brightness).toBe(0.4);
    await shot(page, 'brightness');

    // Two copies, then the same gap between the three.
    await page.keyboard.press('Escape');
    await menu(page, 'View', 'Guides', 'Add a vertical guide');
    await expect.poll(async () => (await draft(page)).meta.guides?.x).toEqual([960]);
    const mid = (await picture())!.box;
    await press(page, mid.x + mid.w / 2, mid.y + mid.h / 2);
    await page.keyboard.press('Control+d');
    await page.keyboard.press('Control+d');
    await expect.poll(async () => (await open()).objects.filter((o) => o.type === 'image').length).toBe(3);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Escape');
    await menu(page, 'Edit', 'Select all on the slide');
    await menu(page, 'Arrange', 'Space evenly', 'Left to right');
    const xs = (await open()).objects.filter((o) => o.type === 'image').map((o) => o.box.x);
    expect(Math.abs(xs[1]! - xs[0]! - (xs[2]! - xs[1]!))).toBeLessThan(1);
    await shot(page, 'spaced');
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
    const end = words.text!.length;
    words.runs = [{ start: end - 5, end, link: `http://decks.localhost:${PORT}/?away` }];
    const sub = list[0]!.objects.find((o) => o.type === 'text' && o !== words)!;
    sub.link = `slide:${list[3]!.id}`;
    expect((await a.put(`presentations/${made!.id}`, { data: made })).ok()).toBe(true);
    await expect.poll(async () => (await slides(page))[0]!.objects.some((o) => o.link)).toBe(true);

    // PowerPoint: a clear area over the picture for each.
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Download' }).click();
    const got = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Download as PowerPoint' }).click();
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
    await page.getByRole('button', { name: 'Present', exact: true }).first().click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: /A window for a video call/ }).click();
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
