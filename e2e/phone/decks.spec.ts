import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../../apps/hub/test/pretend-google.ts';
import { DEFAULT_LYRIC_STYLE } from '../../packages/domain/src/defaults.ts';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../../apps/operator/src/views/editor/ops/layouts.ts';
import { HubProcess } from '../hubproc.ts';
import { portOf } from '../ports.ts';
import { touchDevice } from '../touchdevice.ts';
import { behindKeyboard, EDIT_PIN, layoutChecks, phoneKeyboard, phoneSlot } from './phonehelpers.ts';

/**
 * Decks on a phone (design/28 §17.3 to §17.5): a deck's words, photos and slides are changed there, and what is changed
 * waits as a draft, on the hub for someone with an account, until Done.
 */
const SHOTS = process.env.ORDO_SHOTS;
const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };
const who = (name: string) => ({ sub: `sub-${name}`, email: `${name.toLowerCase()}@example.org`, name });
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
};

type Obj = {
  id: string;
  type: string;
  text?: string;
  mediaId?: string;
  crop?: { l: number; r: number; t: number; b: number };
  box: { w: number; h: number; rotation?: number };
  runs?: { start: number; end: number; fontWeight?: number }[];
};
type Deck = {
  id: string;
  title: string;
  sections: { slides: { id: string; hidden?: boolean; objects: Obj[] }[] }[];
};

async function ask<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const r = await page.evaluate(
    async ({ method, path, data }) => {
      const r = await fetch(`/api/v1/${path}`, {
        method,
        headers: {
          'x-ordo': '1',
          'x-ordo-app': 'decks',
          ...(data === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: r.status, text: await r.text() };
    },
    { method, path, data },
  );
  expect(r.status, `${method} ${path}: ${r.text}`).toBeLessThan(300);
  return (r.text ? JSON.parse(r.text) : undefined) as T;
}
const deckOf = (page: Page, id: string) => ask<Deck>(page, 'GET', `presentations/${id}`);
const slidesOf = async (page: Page, id: string) => (await deckOf(page, id)).sections.flatMap((s) => s.slides);
const makeDeck = (page: Page) =>
  ask<Deck>(page, 'POST', 'presentations', {
    title: 'Harvest',
    kind: 'slides',
    meta: { tags: [], look: LOOK },
    sections: [
      {
        id: 's',
        label: '',
        short: '',
        slides: [
          layoutSlide('title', LOOK, { title: 'Harvest', subtitle: 'Sunday' }),
          layoutSlide('picture', LOOK, { title: 'The field' }),
        ],
      },
    ],
    arrangements: [],
    archived: false,
  });

/** One text of six lines over the middle of the slide. */
const LINES = [1, 2, 3, 4, 5, 6].map((n) => `Placeholder line ${n}`);
const makeLines = (page: Page) =>
  ask<Deck>(page, 'POST', 'presentations', {
    title: 'Six lines',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 's',
        label: '',
        short: '',
        slides: [
          {
            id: 'one',
            objects: [
              {
                id: 'lines',
                type: 'text',
                box: { x: 160, y: 120, w: 1600, h: 840, rotation: 0 },
                text: LINES.join('\n'),
                style: DEFAULT_LYRIC_STYLE,
                opacity: 1,
              },
            ],
          },
        ],
      },
    ],
    arrangements: [],
    archived: false,
  });
/** A tap on one of them, on the slide as it is drawn: the six stand in its middle. */
async function tapLine(page: Page, n: number): Promise<void> {
  const b = (await page.locator('.ph-slide').boundingBox())!;
  const y = 540 + (n - 3.5) * DEFAULT_LYRIC_STYLE.fontSizePx * 1.2;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + (y / 1080) * b.height);
}
/** The line of the field that has the caret, and whether all of it is to be seen. */
const caretLine = (page: Page) =>
  words(page).evaluate((el: HTMLTextAreaElement) => {
    const css = getComputedStyle(el);
    const high = Number.parseFloat(css.lineHeight);
    const line = el.value.slice(0, el.selectionEnd).split('\n').length;
    const top = Number.parseFloat(css.paddingTop) + (line - 1) * high;
    return { line, seen: top >= el.scrollTop - 1 && top + high <= el.scrollTop + el.clientHeight + 1 };
  });

async function phone(browser: Browser, more: BrowserContextOptions = {}): Promise<Page> {
  const ctx = await browser.newContext({ ...test.info().project.use, ...more });
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  await touchDevice(page);
  return page;
}
/** The pages of a deck on a hub of its own, signed in with the PIN. */
async function opened(
  browser: Browser,
  port: number,
  make: (page: Page) => Promise<Deck>,
  first?: (page: Page) => Promise<void>,
  more?: BrowserContextOptions,
): Promise<{ p: Page; hub: HubProcess }> {
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser, more);
    await first?.(p);
    await p.goto(`http://decks.localhost:${port}`);
    await p.locator('input.pin').fill(EDIT_PIN);
    await tap(p, 'OK');
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    const deck = await make(p);
    await p.goto(`http://decks.localhost:${port}/#/edit/${deck.id}`);
    await expect(p.locator('[data-slide-position]')).toBeVisible();
    return { p, hub };
  } catch (e) {
    hub.kill();
    throw e;
  }
}
const waits = (page: Page) => page.locator('[data-draft-waits]');
const words = (page: Page) => page.getByRole('textbox', { name: 'Text' });
const tap = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).tap();
const part = (page: Page, name: string) =>
  page.getByRole('list', { name: 'On this slide' }).getByRole('button', { name });
/** A photo as a phone's camera makes it: wide, with something to see. */
const photo = (page: Page) =>
  page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 600;
    const x = c.getContext('2d')!;
    const g = x.createLinearGradient(0, 0, 1200, 600);
    g.addColorStop(0, '#fbbc04');
    g.addColorStop(1, '#146c2e');
    x.fillStyle = g;
    x.fillRect(0, 0, 1200, 600);
    x.fillStyle = '#fff';
    x.fillRect(560, 260, 80, 80);
    const b = await new Promise<Blob>((r) => c.toBlob((v) => r(v!), 'image/jpeg', 0.9));
    return btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer())));
  });

test('with an account: words wait on the hub, show on the computer, and go in with Done', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const at = phoneSlot() * 2;
  const port = portOf('phone-decks', at);
  const decks = `http://decks.localhost:${port}`;
  const google = await startPretendGoogle(portOf('phone-decks', at + 1));
  const hub = HubProcess.fresh(port);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: who('Ruth').email });
  await hub.start();
  try {
    google.person = who('Ruth');
    const p = await phone(browser);
    await p.goto(decks);
    await p.locator('[data-google]').tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    const deck = await makeDeck(p);
    await p.goto(`${decks}/#/edit/${deck.id}`);
    await expect(p.locator('[data-phone-editor]')).toBeVisible();
    await expect(p.getByText('Slide 1 of 2')).toBeVisible();
    await shot(p, 'slides');
    expect(await layoutChecks(p, 'the slides')).toEqual([]);

    // Some of the words, bold; the choice stays while a sheet is open.
    await part(p, 'Sunday').tap();
    await words(p).fill('Sunday at ten');
    await words(p).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 6));
    await expect(p.getByRole('toolbar', { name: 'Text tools' })).toBeVisible();
    await tap(p, 'Bold');
    await expect(p.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await shot(p, 'words');
    expect(await layoutChecks(p, 'the words', { focusFields: false })).toEqual([]);
    await tap(p, 'More text tools');
    await expect(p.locator('[data-scope="selection"]')).toHaveText('For “Sunday”');
    await tap(p, 'Underline');
    await shot(p, 'tools');
    expect(await layoutChecks(p, 'the tools', { root: '.ph-sheet', focusFields: false })).toEqual([]);
    await p.getByText('All text settings').tap();
    await expect(p.getByRole('toolbar', { name: 'Typography' })).toBeVisible();
    await expect(p.getByText('Bend')).toHaveCount(0);
    await shot(p, 'settings');
    await tap(p, 'Close');
    await tap(p, 'Text color');
    await shot(p, 'colour');
    await tap(p, 'Close');
    await tap(p, 'OK');

    // It waits: the deck is as it was, and the draft is on the hub.
    await expect(waits(p)).toHaveAttribute('data-draft-waits', 'hub');
    await shot(p, 'waits');
    expect((await slidesOf(p, deck.id))[0]!.objects.some((o) => o.text === 'Sunday')).toBe(true);

    // The computer opens the deck with it, and says so.
    const c = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await c.goto(decks);
    await c.locator('[data-google]').click();
    await expect(c.locator(`[data-deck="${deck.id}"]`)).toContainText('Not in the deck yet');
    await c.context().close();

    // A page that is loaded again goes on where it was.
    await p.reload();
    await expect(waits(p)).toHaveAttribute('data-draft-waits', 'hub');
    await waits(p).tap();
    await expect(p.getByRole('dialog')).toBeVisible();
    await shot(p, 'changes');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).first().tap();
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to deck' }).tap();
    await expect(waits(p)).toHaveCount(0);
    const now = (await slidesOf(p, deck.id))[0]!.objects.find((o) => o.text === 'Sunday at ten')!;
    expect(now.runs).toEqual([
      expect.objectContaining({ start: 0, end: 6, fontWeight: 700, underline: true }),
    ]);
    expect(await ask<unknown[]>(p, 'GET', 'drafts')).toEqual([]);
  } finally {
    hub.kill();
    await google.close();
  }
});

test('without accounts: photos, the order of the slides, and leaving puts nothing in the deck', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const port = portOf('phone-decks', 4 + phoneSlot() * 2);
  const decks = `http://decks.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    await p.goto(decks);
    await p.locator('input.pin').fill(EDIT_PIN);
    await tap(p, 'OK');
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    const deck = await makeDeck(p);
    const [first, second] = deck.sections[0]!.slides.map((s) => s.id);
    await p.goto(`${decks}/#/edit/${deck.id}`);
    await tap(p, 'Next slide');
    await part(p, 'Add a photo here').tap();
    const file = { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await photo(p), 'base64') };
    await p.locator('input[type="file"]').setInputFiles(file);
    const frame = p.locator('[data-photo-frame]');
    await expect(frame).toBeVisible();
    await shot(p, 'photo');
    expect(await layoutChecks(p, 'a photo', { focusFields: false })).toEqual([]);
    await tap(p, 'Larger');
    const b = (await frame.boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 30, y, { steps: 4 });
    await p.mouse.up();
    await tap(p, 'Turn right');
    await shot(p, 'photo-turned');
    await tap(p, 'OK');

    await tap(p, 'Earlier');
    await tap(p, 'Hide');
    await expect(p.getByText('Slide 1 of 2')).toContainText('Hidden');
    await tap(p, 'Duplicate');
    await expect(p.locator('[data-slide-position]')).toContainText('of 3');
    await waits(p).tap();
    await expect(p.getByRole('dialog')).toContainText('Kept on this phone only.');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).first().tap();

    // To the list and back, and a page loaded again: nothing is in the deck until Done, and nothing is lost.
    await p.getByRole('link', { name: 'Back to decks' }).tap();
    await p
      .getByRole('dialog', { name: 'Save before leaving?' })
      .getByRole('button', { name: 'Keep draft' })
      .tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await p.reload();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await expect(p.getByRole('dialog')).toHaveCount(0);
    expect((await slidesOf(p, deck.id)).map((s) => s.id)).toEqual([first, second]);
    await p.goto(`${decks}/#/edit/${deck.id}`);
    await expect(waits(p)).toBeVisible();
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to deck' }).tap();
    await expect(waits(p)).toHaveCount(0);
    const now = await slidesOf(p, deck.id);
    expect(now).toHaveLength(3);
    expect([now[0]!.id, now[2]!.id]).toEqual([second, first]);
    expect(now[0]!.hidden).toBe(true);
    const pic = now[0]!.objects.find((o) => o.type === 'image')!;
    expect(pic.mediaId).toBeTruthy();
    expect(pic.box.rotation).toBe(90);
    expect(pic.crop).toBeTruthy();

    // What is discarded is gone.
    await tap(p, 'Show');
    await expect(waits(p)).toBeVisible();
    await waits(p).tap();
    await p.getByRole('dialog').getByRole('button', { name: 'Discard' }).tap();
    await p.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).tap();
    await expect(waits(p)).toHaveCount(0);
    await expect(p.locator('[data-slide-position]')).toContainText('Hidden');
  } finally {
    hub.kill();
  }
});

test('a new deck gets slides, another layout and moved boxes, and goes back to an older version', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const port = portOf('phone-decks', 5 + phoneSlot() * 2);
  const decks = `http://decks.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    const keyboard = await phoneKeyboard(p);
    await p.goto(decks);
    await p.locator('input.pin').fill(EDIT_PIN);
    await tap(p, 'OK');
    await shot(p, 'home');
    expect(await layoutChecks(p, 'the decks')).toEqual([]);
    await tap(p, 'Sermon');
    await expect(p.getByRole('dialog').locator('.slide-pic img').first()).toBeVisible();
    expect(await layoutChecks(p, 'a template to look at')).toEqual([]);
    await shot(p, 'template-look');
    await tap(p, 'Create deck');
    await expect(p.locator('[data-slide-position]')).toContainText('of 6');
    const id = decodeURIComponent(new URL(p.url()).hash.split('/').pop()!);
    // The strip of slides is longer than the screen, and scrolls.
    const strip = /button "(Slide \d+|New slide)" outside the viewport|ph-strip scrollLeft/;
    const checks = async (...a: Parameters<typeof layoutChecks>) =>
      (await layoutChecks(...a)).filter((x) => !strip.test(x));
    expect(await checks(p, 'a new deck')).toEqual([]);

    await tap(p, 'Deck settings');
    await p.getByRole('textbox', { name: 'Name' }).fill('Harvest sermon');
    // The sheet stands on the keyboard.
    await keyboard.up(true);
    await expect.poll(() => behindKeyboard(p.getByRole('dialog'))).toBe(0);
    await keyboard.up(false);
    await shot(p, 'deck-sheet');
    await tap(p, 'Close');
    await tap(p, 'New slide');
    await shot(p, 'new-slide');
    expect(await checks(p, 'the layouts', { root: '.ph-sheet', focusFields: false })).toEqual([]);
    await tap(p, 'Two columns');
    await expect(p.locator('[data-slide-position]')).toContainText('Slide 2 of 7');
    await tap(p, 'Deck settings');
    await tap(p, 'Delete slide 2');
    await expect(p.locator('[data-slide-position]')).toContainText('Slide 2 of 6');

    // An empty box says what it asks for; another layout keeps the words.
    await tap(p, 'Slide 3');
    await part(p, 'Empty: First point').tap();
    await expect(words(p)).toHaveValue('');
    await words(p).fill('First point');
    await tap(p, 'OK');
    await tap(p, 'Layout');
    await tap(p, 'Two columns');
    await expect(part(p, 'First point')).toBeVisible();

    // A box: chosen, dragged, made larger, and the same with buttons.
    await tap(p, 'Boxes');
    const names = p.getByRole('group', { name: 'Boxes on this slide' });
    await names.getByRole('button', { name: 'First point' }).tap();
    const chosen = p.locator('[data-chosen-box]');
    const at = async () => (await chosen.getAttribute('data-chosen-box'))!.split(',').map(Number);
    const [x0, y0, w0, h0] = await at();
    await shot(p, 'boxes');
    expect(await checks(p, 'the boxes', { focusFields: false })).toEqual([]);
    const drag = async (el: typeof chosen, dx: number, dy: number) => {
      const b = (await el.boundingBox())!;
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + dx, y + dy, { steps: 5 });
      await p.mouse.up();
    };
    await drag(p.locator('[data-box-handle]'), -90, 0);
    const [x1, , w1, h1] = await at();
    expect([x1, h1]).toEqual([x0, h0]);
    expect(w1).toBeLessThan(w0! - 200);
    await drag(chosen, 40, 30);
    const [x2, y2, w2] = await at();
    expect(w2).toBe(w1);
    expect(x2).toBeGreaterThan(x0! + 100);
    expect(y2).toBeGreaterThan(y0! + 80);
    await tap(p, 'Left');
    expect((await at())[0]).toBe(x2! - 20);
    await shot(p, 'boxes-moved');
    await tap(p, 'Undo');
    expect((await at())[0]).toBe(x2);
    // A tap beside every box chooses none.
    const stage = (await p.locator('[data-boxes]').boundingBox())!;
    await p.touchscreen.tap(stage.x + stage.width - 3, stage.y + 3);
    await expect(chosen).toHaveCount(0);
    await tap(p, 'Add text');
    await expect(words(p)).toHaveValue('Your words');
    await words(p).fill('Harvest home');
    await tap(p, 'OK');
    await expect(names.getByRole('button', { name: 'Harvest home' })).toBeVisible();
    await tap(p, 'OK');
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to deck' }).tap();
    await expect(waits(p)).toHaveCount(0);
    const now = await slidesOf(p, id);
    expect(now).toHaveLength(6);
    expect(now[2]!.objects.find((o) => o.text === 'First point')!.box).toMatchObject({ w: w1, h: h0 });
    expect((await deckOf(p, id)).title).toBe('Harvest sermon');

    // Back to the version before all of it; its own changes wait first.
    await tap(p, 'Hide');
    await tap(p, 'Deck settings');
    await tap(p, 'Version history…');
    const history = p.getByRole('dialog', { name: 'Version history' });
    await history.getByRole('listitem').nth(1).getByRole('button').tap();
    await expect(history.getByRole('button', { name: 'Restore this version' })).toBeDisabled();
    await history.getByRole('button', { name: 'Close' }).tap();
    await waits(p).tap();
    await p.getByRole('dialog').getByRole('button', { name: 'Discard' }).tap();
    await p.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).tap();
    await tap(p, 'Deck settings');
    await tap(p, 'Version history…');
    await history.getByRole('listitem').nth(1).getByRole('button').tap();
    await expect(history.locator('[data-version] img').first()).toBeVisible();
    await shot(p, 'history');
    expect(await checks(p, 'the history', { root: '.sheet', focusFields: false })).toEqual([]);
    await tap(p, 'Restore this version');
    await p.getByRole('dialog', { name: 'Restore version' }).getByRole('button', { name: 'Restore' }).tap();
    await expect(p.locator('.ph-title')).toHaveText('Sermon');
    expect((await deckOf(p, id)).title).toBe('Sermon');
  } finally {
    hub.kill();
  }
});

test('a narrow phone: everything in the header and in the questions of Done and Back is on the screen', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { p, hub } = await opened(browser, portOf('phone-decks', 8 + phoneSlot()), makeDeck);
  /** What of a dialog, or of its buttons, is past the sides of the screen. */
  const past = (name: string) =>
    p.getByRole('dialog', { name }).evaluate((el) =>
      [el, ...el.querySelectorAll('button')]
        .map((x) => ({ what: x.textContent?.slice(0, 20), r: x.getBoundingClientRect() }))
        .filter(({ r }) => r.left < -0.5 || r.right > window.innerWidth + 0.5)
        .map(({ what, r }) => `${what}: ${Math.round(r.left)}..${Math.round(r.right)}`),
    );
  const aside = () => p.locator('.ph-ed').evaluate((el) => el.scrollLeft);
  try {
    await tap(p, 'Hide');
    await expect(waits(p)).toBeVisible();
    for (const [width, height] of [
      [375, 667],
      [360, 740],
      [320, 568],
    ] as const) {
      await p.setViewportSize({ width, height });
      const at = `${width} wide`;
      // The page takes the new height once the browser has told it (viewport.ts).
      await expect.poll(() => layoutChecks(p, at)).toEqual([]);
      await shot(p, `narrow-${width}`);
      await tap(p, 'Done');
      await expect(p.getByRole('dialog', { name: 'Save to deck?' })).toBeVisible();
      expect(await past('Save to deck?'), at).toEqual([]);
      await shot(p, `narrow-${width}-save`);
      await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).tap();
      expect(await aside(), `${at}: nothing moved aside`).toBe(0);
      await p.getByRole('link', { name: 'Back to decks' }).tap();
      await expect(p.getByRole('dialog', { name: 'Save before leaving?' })).toBeVisible();
      expect(await past('Save before leaving?'), at).toEqual([]);
      await p.getByRole('dialog').getByRole('button', { name: 'Close' }).first().tap();
      await expect(p.getByRole('dialog')).toHaveCount(0);
      expect(await aside(), `${at}: nothing moved aside`).toBe(0);
    }
    // On the narrowest, what has no room in a row is a tap deeper: Present, and Italic.
    await expect(p.getByRole('button', { name: 'Present', exact: true })).toHaveCount(0);
    await tap(p, 'Deck settings');
    await tap(p, 'Present…');
    await expect(p.getByRole('dialog', { name: 'Present' })).toBeVisible();
    await tap(p, 'Close');
    await part(p, 'Sunday').tap();
    await expect(p.getByRole('toolbar', { name: 'Text tools' })).toBeVisible();
    expect(await layoutChecks(p, 'the words, 320 wide', { focusFields: false })).toEqual([]);
    await expect(p.getByRole('button', { name: 'Italic', exact: true })).toHaveCount(0);
    await tap(p, 'More text tools');
    await tap(p, 'Italic');
    await expect(p.getByRole('button', { name: 'Italic', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  } finally {
    hub.kill();
  }
});

test("the hub is away: every page of the editor says so, in a phone's words, with nothing over it", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { p, hub } = await opened(browser, portOf('phone-decks', 10 + phoneSlot()), makeDeck);
  const line = p.locator('[data-hub-away]');
  /** Whether a finger on the middle of it meets it, and nothing that lies over it. */
  const seen = async (what: typeof line) => {
    await expect(what).toBeInViewport({ ratio: 0.99 });
    return what.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && el.contains(top);
    });
  };
  try {
    await expect(line).toHaveCount(0);
    hub.kill();
    await expect(line).toBeVisible({ timeout: 40_000 });
    await expect(line).toContainText('on this phone');
    await expect(line).not.toContainText('computer');
    expect(await seen(line)).toBe(true);
    expect(await seen(p.getByRole('link', { name: 'Back to decks' }))).toBe(true);
    expect(await layoutChecks(p, 'the slides, hub away')).toEqual([]);
    await shot(p, 'hub-away');

    await part(p, 'Sunday').tap();
    await words(p).fill('Placeholder line 1');
    expect(await seen(line)).toBe(true);
    expect(await seen(p.getByRole('button', { name: 'OK', exact: true }))).toBe(true);
    expect(await seen(words(p))).toBe(true);
    await shot(p, 'hub-away-words');
    await tap(p, 'OK');
    await expect(waits(p)).toBeVisible();

    await hub.start();
    await expect(line).toHaveCount(0, { timeout: 40_000 });
    await expect(waits(p)).toBeVisible();
  } finally {
    hub.kill();
  }
});

test('text tools that cannot be loaded leave the page and its words alone', async ({ browser }) => {
  test.setTimeout(120_000);
  const { p, hub } = await opened(
    browser,
    portOf('phone-decks', 10 + phoneSlot()),
    makeDeck,
    async (page) => {
      await page.route(/\/assets\/PhoneTextTools-/, (r) => r.abort());
    },
    // It would answer with the file all the same.
    { serviceWorkers: 'block' },
  );
  try {
    await part(p, 'Sunday').tap();
    await words(p).fill('Kept through it all');
    await tap(p, 'More text tools');
    const sheet = p.getByRole('dialog', { name: 'Text' });
    await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(p, 'no-text-tools');
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(words(p)).toHaveValue('Kept through it all');
    await tap(p, 'OK');
    await expect(waits(p)).toBeVisible();
  } finally {
    hub.kill();
  }
});

test('a line that is tapped on the slide is the one that the field shows', async ({ browser }) => {
  test.setTimeout(120_000);
  const { p, hub } = await opened(browser, portOf('phone-decks', 12 + phoneSlot()), makeLines);
  try {
    await tapLine(p, 5);
    await expect(words(p)).toBeFocused();
    await expect.poll(() => caretLine(p)).toEqual({ line: 5, seen: true });
    await shot(p, 'line-5');
    await tapLine(p, 1);
    await expect.poll(() => caretLine(p)).toEqual({ line: 1, seen: true });
    await tapLine(p, 6);
    await expect.poll(() => caretLine(p)).toEqual({ line: 6, seen: true });
    // From the list the caret stands after the last word.
    await tap(p, 'OK');
    await part(p, LINES[0]!).tap();
    await expect.poll(() => caretLine(p)).toEqual({ line: 6, seen: true });
  } finally {
    hub.kill();
  }
});

test('on its side with the keyboard up, the field, its tools and OK are all to be seen', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  let keyboard!: Awaited<ReturnType<typeof phoneKeyboard>>;
  const { p, hub } = await opened(
    browser,
    portOf('phone-decks', 14 + phoneSlot()),
    makeLines,
    async (page) => {
      keyboard = await phoneKeyboard(page, 210);
    },
  );
  const slide = p.locator('.ph-words-stage');
  /** What of the page cannot be seen or tapped in what the keyboard leaves. */
  const hidden = () =>
    p.evaluate(() => {
      const out: string[] = [];
      const ed = document.querySelector('.ph-ed')!;
      if (ed.scrollTop || ed.scrollLeft) out.push(`the page is scrolled by ${ed.scrollTop}`);
      const seen = window.visualViewport!.height;
      for (const el of ed.querySelectorAll<HTMLElement>(
        '.ph-top button, .ph-words textarea, .ph-bar button',
      )) {
        const r = el.getBoundingClientRect();
        const name = el.getAttribute('aria-label') ?? el.textContent;
        const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (r.top < -0.5 || r.bottom > seen + 0.5) out.push(`${name}: ${r.top}..${r.bottom} of ${seen}`);
        else if (r.height < 43.5) out.push(`${name}: ${r.height} high`);
        else if (!on || !el.contains(on)) out.push(`${name}: under something`);
      }
      return out;
    });
  const lines = () =>
    words(p).evaluate((el) => el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight));
  try {
    await p.setViewportSize({ width: 839, height: 412 });
    await tapLine(p, 5);
    await expect(words(p)).toBeFocused();
    await expect(slide).toBeVisible();
    expect(await hidden()).toEqual([]);

    // As on an iPhone: the keyboard lies over the page.
    await keyboard.up(true);
    await expect(slide).toBeHidden();
    await expect.poll(hidden).toEqual([]);
    expect(await lines()).toBeGreaterThan(3);
    await p.keyboard.type('x');
    await expect(words(p)).toHaveValue(/x/);
    expect(await hidden()).toEqual([]);
    await expect.poll(() => caretLine(p)).toEqual({ line: 5, seen: true });
    await shot(p, 'sideways-over');
    // A small one leaves less.
    await p.setViewportSize({ width: 667, height: 350 });
    await expect.poll(hidden).toEqual([]);

    // Upright with little left, the slide is smaller and nothing else is pushed out.
    await p.setViewportSize({ width: 375, height: 500 });
    await expect(slide).toBeVisible();
    await expect.poll(hidden).toEqual([]);
    const b = (await slide.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual((await words(p).boundingBox())!.y);
    expect(Math.abs(b.width / b.height - 16 / 9)).toBeLessThan(0.05);
    await keyboard.up(false);

    // As in Chrome on Android: the page itself gets shorter.
    await p.setViewportSize({ width: 839, height: 202 });
    await expect(slide).toBeHidden();
    await expect.poll(hidden).toEqual([]);
    await p.keyboard.type('y');
    expect(await hidden()).toEqual([]);
    await shot(p, 'sideways-shorter');
    await p.setViewportSize({ width: 839, height: 412 });
    await expect(slide).toBeVisible();
    await tap(p, 'OK');
    await expect(waits(p)).toBeVisible();
  } finally {
    hub.kill();
  }
});

test('a template on a phone: it starts a deck, and one slide of it joins another deck', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { p, hub } = await opened(browser, portOf('phone-decks', 12 + phoneSlot()), async (page) => {
    await ask(page, 'POST', 'presentations', {
      title: 'Picnic',
      kind: 'slides',
      meta: { tags: [], template: true },
      sections: [
        {
          id: 's',
          label: '',
          short: '',
          slides: [
            layoutSlide('title', LOOK, { title: 'Church picnic' }),
            layoutSlide('section', LOOK, { title: 'Bring a friend' }),
          ],
        },
      ],
      arrangements: [],
      archived: false,
    });
    return makeDeck(page);
  });
  try {
    await p.getByRole('button', { name: 'New slide' }).last().tap();
    await p.locator('[data-phone-templates]').getByRole('button', { name: 'Picnic' }).tap();
    await shot(p, 'template-slides');
    await tap(p, 'Slide 2 of Picnic');
    await expect(p.locator('[data-slide-position]')).toContainText('of 3');
    await expect(part(p, 'Bring a friend')).toBeVisible();
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to deck' }).tap();
    await expect(waits(p)).toHaveCount(0);

    const home = new URL(p.url()).origin;
    await p.goto(`${home}/#/`);
    await expect(p.locator('button.starter', { hasText: 'Picnic' })).toBeVisible();
    expect(await layoutChecks(p, 'Home with a template')).toEqual([]);
    await shot(p, 'home-template');
    await p.goto(`${home}/#/templates`);
    // The church's one, ordo's ten, and the six simple starts.
    await expect(p.locator('.template-card')).toHaveCount(17);
    expect(await layoutChecks(p, 'the templates')).toEqual([]);
    await shot(p, 'templates');
    await p.getByRole('button', { name: 'Look at Picnic' }).tap();
    await tap(p, 'Create deck');
    await expect(p.locator('[data-slide-position]')).toContainText('of 2');
  } finally {
    hub.kill();
  }
});
