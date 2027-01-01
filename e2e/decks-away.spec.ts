import { expect, type Frame, type Page, test, type TestInfo } from '@playwright/test';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startPretendGoogle } from '../apps/hub/test/pretend-google.ts';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/defaults.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { type Laptop, pause, png, SHOTS, Venue } from './venue.ts';

/**
 * The journeys of design/43 §1, one test for each, named after it: a speaker with Decks takes a deck to a place without
 * the internet. They press what a speaker presses, and check what §1 calls "works when".
 *
 * `ORDO_SHOTS=<folder>` makes them take pictures on the way, for a walkthrough of the real thing (`pictures.jsonl` says what
 * each one shows).
 */
test.setTimeout(240_000);
closeContextsAfterEach(test);

const MARIA = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
const TALK = 'Lake retreat: Still waters';
const PICTURE = 'Lake at dawn';
const FILM = 'Water film';

type Rgb = [number, number, number];
/** Hills over a lake, in the colours of one hour. */
const lake =
  (sky: Rgb, glow: Rgb) =>
  (x: number, y: number): Rgb => {
    const hill = 0.5 + 0.06 * Math.sin(x * 6 + 1) + 0.02 * Math.sin(x * 17);
    if (y > hill && y < 0.62) return [22, 34, 48];
    const t = y < 0.62 ? y / 0.62 : 1 - (y - 0.62) / 0.5;
    return [0, 1, 2].map((i) => Math.round(sky[i]! + (glow[i]! - sky[i]!) * t)) as Rgb;
  };
const DAWN = lake([36, 60, 104], [240, 176, 128]);
const DUSK = lake([48, 28, 84], [226, 96, 92]);

const text = (id: string, words: string, y: number, h: number, size: number) => ({
  id,
  type: 'text',
  box: { x: 160, y, w: 1600, h, rotation: 0 },
  text: words,
  style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: size },
  opacity: 1,
});
const full = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const blue = (id: string) => ({
  id,
  type: 'shape',
  shape: 'rect',
  box: full,
  fill: { r: 18, g: 52, b: 86, a: 1 },
  opacity: 1,
  radius: 0,
});

class Trip {
  v!: Venue;
  l!: Laptop;
  google!: Awaited<ReturnType<typeof startPretendGoogle>>;
  /** Maria's other computer, at home, where the hub is always there. */
  home!: Page;
  decks = '';
  readonly k: number;
  constructor(k: number) {
    this.k = k;
  }
  async begin(): Promise<this> {
    const at = (i: number) => portOf('decks-away', 3 * this.k + i);
    this.google = await startPretendGoogle(at(2));
    this.google.person = MARIA;
    this.v = new Venue(at(0), at(1));
    Object.assign(this.v.hub.env, this.google.env, { ORDO_ADMIN_EMAILS: MARIA.email });
    await this.v.open(true);
    this.decks = `http://decks.localhost:${at(0)}`;
    this.l = await this.v.laptop();
    await this.ready();
    return this;
  }
  private async ready(): Promise<void> {
    this.l.context.setDefaultTimeout(20_000);
    await this.l.context.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  }
  /** What the browser happens to remember of pages it showed: nobody can count on it, and it would hide what is missing. */
  async forgetPages(): Promise<void> {
    const c = await this.l.context.newCDPSession(this.page);
    await c.send('Network.clearBrowserCache');
    await c.detach();
  }
  async end(): Promise<void> {
    await this.v?.close();
    await this.google?.close();
  }
  get page(): Page {
    return this.l.page;
  }
  async signIn(keep = true, page = this.page, at = this.decks): Promise<void> {
    await page.goto(at);
    if (keep) await page.getByLabel(/^Keep me signed in/).check();
    await page.locator('[data-google]').click();
    await expect(search(page)).toBeVisible({ timeout: 30_000 });
  }
  /** The same account on a computer that stays at home, straight at the hub. */
  async atHome(browser: import('@playwright/test').Browser): Promise<Page> {
    const page = await (await browser.newContext()).newPage();
    await this.signIn(false, page, `http://decks.localhost:${this.v.hub.port}`);
    this.home = page;
    return page;
  }
  /** Off, and on again somewhere else: Decks is opened by its address. */
  async arrive(): Promise<void> {
    await this.l.signInKept('decks');
    await this.l.powerOff();
    await this.l.on();
    this.l.strangers.length = 0;
    await this.ready();
    await this.page.goto(this.decks);
  }
}
const test_ = (name: string, k: number, run: (t: Trip, info: TestInfo) => Promise<void>) =>
  // biome-ignore lint/correctness/noEmptyPattern: Playwright wants the fixtures first
  test(name, async ({}, info) => {
    nth = 0;
    const t = await new Trip(k).begin();
    try {
      await run(t, info);
    } catch (e) {
      await t.page
        .screenshot({ path: info.outputPath('where-it-stopped.png'), timeout: 5000 })
        .catch(() => {});
      throw e;
    } finally {
      await t.end();
    }
  });

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search decks' });
const card = (page: Page, title = TALK) => page.locator('.deck-card', { hasText: title }).first();
const tag = (page: Page, title = TALK) => card(page, title).locator('[data-kept]');
const says = (page: Page) => page.locator('[data-keep-says]');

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

async function upload(page: Page, name: string, type: string, bytes: Buffer): Promise<string> {
  const id = await page.evaluate(
    async ({ name, type, b64 }) => {
      const f = new FormData();
      f.append('file', new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
      const r = await fetch('/api/v1/media', {
        method: 'POST',
        headers: { 'x-ordo': '1', 'x-ordo-app': 'decks' },
        body: f,
      });
      const a = (await r.json()) as { id: string } | { id: string }[];
      return (Array.isArray(a) ? a[0]! : a).id;
    },
    { name, type, b64: bytes.toString('base64') },
  );
  await expect
    .poll(async () => (await ask<{ state: string }>(page, 'GET', `media/${id}`)).state, { timeout: 60_000 })
    .toBe('ready');
  return id;
}
const picture = (page: Page, name: string, of: typeof DAWN) =>
  upload(page, `${name}.png`, 'image/png', png(of, 1280, 720));
function film(info: TestInfo): Buffer {
  mkdirSync(info.outputDir, { recursive: true });
  const to = info.outputPath('film.mp4');
  const from =
    'gradients=s=1280x720:r=30:d=6:c0=0x0b3954:c1=0x3fb8af:c2=0xf6d365:nb_colors=3:speed=0.08:seed=7';
  ffmpeg(['-f', 'lavfi', '-i', from, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', to]);
  return readFileSync(to);
}

type Deck = { id: string; rev: number; sections: { slides: { id: string; objects: unknown[] }[] }[] };
/** The talk: words, words on a picture, a film, a last word. */
async function talk(page: Page, info: TestInfo, title = TALK): Promise<{ id: string; dawn: string }> {
  const dawn = await picture(page, PICTURE, DAWN);
  const clip = await upload(page, `${FILM}.mp4`, 'video/mp4', film(info));
  const { id } = await ask<Deck>(page, 'POST', 'presentations', {
    title,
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
            objects: [text('t1', 'Still waters', 400, 280, 150)],
            backgroundMediaId: dawn,
            notes: 'Welcome everyone. Wait until it is quiet.',
          },
          {
            id: 'two',
            objects: [blue('b2'), text('t2', 'He leads me beside still waters', 380, 320, 96)],
            notes: 'Read it slowly.',
          },
          {
            id: 'three',
            objects: [
              {
                id: 'clip',
                type: 'image',
                box: full,
                mediaId: clip,
                fit: 'cover',
                opacity: 1,
                radius: 0,
                play: { mediaId: clip, start: 'auto', loop: true, muted: true },
              },
            ],
            notes: 'The film runs by itself.',
          },
          { id: 'four', objects: [text('t4', 'Go in peace', 400, 280, 130)], notes: 'Pray.' },
        ],
      },
    ],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  await expect(card(page, title)).toBeVisible({ timeout: 20_000 });
  return { id, dawn };
}

async function openMenu(page: Page, title: string, item: string | RegExp): Promise<void> {
  await card(page, title).getByRole('button', { name: 'More' }).click();
  await page.locator('[role^="menuitem"]').filter({ hasText: item }).first().click();
}
/** "Keep on this computer…", until it says that it is ready. */
async function keep(page: Page, title = TALK): Promise<void> {
  await openMenu(page, title, /^Keep on this computer/);
  await expect(says(page)).toHaveAttribute('data-keep-says', 'ready', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(tag(page, title)).toHaveText('On this computer');
}

/** The files this computer has, by their hash. */
const files = (page: Page): Promise<string[]> =>
  page.evaluate(async () =>
    (await (await caches.open('ordo-files')).keys()).map((r) => new URL(r.url).pathname.split('/').at(-1)!),
  );

/** Present on this screen, by the button of the card. Answers the slides. */
async function presents(page: Page, title = TALK): Promise<Frame> {
  await card(page, title).getByRole('button', { name: 'Present', exact: true }).click();
  return slides(page);
}
async function slides(page: Page): Promise<Frame> {
  const el = await page.waitForSelector('.show-here iframe', { timeout: 20_000 });
  return (await el.contentFrame())!;
}
/** The colour at a place of the screen, both 0 to 1. */
async function colour(page: Page, x: number, y: number): Promise<Rgb> {
  const s = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const shot = await page.screenshot({
    clip: { x: Math.round(s.w * x), y: Math.round(s.h * y), width: 1, height: 1 },
  });
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
    const c = new OffscreenCanvas(1, 1).getContext('2d')!;
    c.drawImage(img, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)] as [number, number, number];
  }, shot.toString('base64'));
}
const far = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
/** The place looked at: beside the words, in the sky. */
const [X, Y] = [0.06, 0.3];
/** The slide with this picture is on the screen. */
const isPicture = (page: Page, of: typeof DAWN) =>
  expect.poll(async () => far(await colour(page, X, Y), of(X, Y)), { timeout: 25_000 }).toBeLessThan(26);
const isBlue = (page: Page) =>
  expect.poll(async () => far(await colour(page, X, Y), [18, 52, 86]), { timeout: 15_000 }).toBeLessThan(12);
/** The film is on the screen, and moves: some of these places have another colour a moment later. */
async function isFilm(page: Page): Promise<void> {
  const places = [0.15, 0.35, 0.5, 0.65, 0.85].flatMap((x) => [0.2, 0.5, 0.8].map((y) => [x, y] as const));
  const look = async () => {
    const all: Rgb[] = [];
    for (const [x, y] of places) all.push(await colour(page, x, y));
    return all;
  };
  await expect
    .poll(
      async () => {
        const [a, b] = [await look(), await look()];
        return a.some((c) => Math.max(...c) > 40) && a.some((c, i) => far(c, b[i]!) > 12);
      },
      { timeout: 25_000 },
    )
    .toBe(true);
}
const next = (page: Page) => page.keyboard.press('ArrowRight');
async function endsShow(page: Page): Promise<void> {
  await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
  await expect(page.locator('.show-here')).toHaveCount(0);
}
async function away(page: Page): Promise<void> {
  await expect(page.locator('[data-hub-away]')).toBeVisible({ timeout: 40_000 });
}

let nth = 0;
/** One picture for the walkthrough. */
async function shot(info: TestInfo, page: Page, says: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const journey = /^C\d+/.exec(info.title)![0];
  const file = `${journey}-${String(++nth).padStart(2, '0')}.png`;
  await expect(page.locator('.toasts .toast'))
    .toHaveCount(0, { timeout: 14_000 })
    .catch(() => {});
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(SHOTS, file) });
  appendFileSync(join(SHOTS, 'pictures.jsonl'), `${JSON.stringify({ journey, file, says })}\n`);
}

test_(
  'C1 Take it along: one press keeps the deck with its pictures and its film, and says when it is ready',
  0,
  async (t, info) => {
    const { page } = t;
    await t.signIn();
    await talk(page, info);
    await card(page).getByRole('button', { name: 'More' }).click();
    await shot(
      info,
      page,
      'The evening before, at home. “Keep on this computer” is in the menu of the deck.',
    );
    await page.getByRole('menuitemcheckbox', { name: /^Keep on this computer/ }).click();
    await expect(says(page)).toHaveAttribute('data-keep-says', 'ready', { timeout: 60_000 });
    await expect(says(page)).toHaveText('Ready without the internet');
    await shot(info, page, 'One press. It says “Ready” only when every picture and film is here.');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(tag(page)).toHaveText('On this computer');
    await shot(info, page, 'The deck now has a mark: it can be taken along.');
    // The picture, the film and the film's still, at least.
    expect((await files(page)).length).toBeGreaterThanOrEqual(3);
    // From the editor too, under File.
    await card(page).locator('.deck-cover').click();
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: /^Keep on this computer/ })).toBeVisible();
  },
);

test_(
  'C2 Switch on there: the laptop was off, there is no internet, and the talk goes on the screen',
  1,
  async (t, info) => {
    await t.signIn();
    await talk(t.page, info);
    await keep(t.page);
    await t.v.internet.cut();
    await t.arrive();
    const { page } = t;
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(tag(page)).toHaveText('On this computer');
    await away(page);
    await page.locator('[data-hub-away]').getByRole('button', { name: 'what this means' }).click();
    const why = page.getByRole('dialog', { name: 'You’re offline' });
    await expect(why).toContainText('Decks marked “On this computer” can be presented');
    await why.getByRole('button', { name: 'OK' }).click();
    await expect(card(page).locator('.deck-cover img')).toBeVisible({ timeout: 20_000 });
    await shot(
      info,
      page,
      'At the lake. The laptop was off and there is no internet: Decks opens, without a sign-in.',
    );
    await presents(page);
    await isPicture(page, DAWN);
    await shot(info, page, 'Present. The first slide, with its picture.');
    await next(page);
    await isBlue(page);
    await shot(info, page, 'The next slide.');
    await next(page);
    await isFilm(page);
    await shot(info, page, 'The film plays from this computer.');
    await next(page);
    await endsShow(page);
    // The speaker's own view, with the slides in a window for the projector.
    const opened = page.waitForEvent('popup');
    await openMenu(page, TALK, 'Present in a window for a video call');
    const wall = await opened;
    await expect(page.locator('.presenter')).toBeVisible();
    await isPicture(wall, DAWN);
    await page.bringToFront();
    await expect(page.locator('.presenter img').first()).toBeVisible({ timeout: 20_000 });
    await shot(info, page, 'The speaker’s view works as well: notes, the clock, and what comes next.');
    await page.getByRole('button', { name: 'End show' }).click();
    await expect.poll(() => wall.isClosed()).toBe(true);
    // And over and over by itself, as in a lobby.
    await page.goto(`${t.decks}/#/`);
    await openMenu(page, TALK, 'Repeat…');
    await page.getByRole('button', { name: 'Start repeating' }).click();
    await slides(page);
    await isPicture(page, DAWN);
    expect(t.l.strangers).toEqual([]);
  },
);

test_('C3 Wi-Fi that leads nowhere: Decks opens all the same, and presents', 2, async (t, info) => {
  await t.signIn();
  await talk(t.page, info);
  await keep(t.page);
  t.v.internet.nowhere();
  await t.arrive();
  const { page } = t;
  const from = Date.now();
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  await expect(tag(page)).toHaveText('On this computer');
  console.log(`C3: the decks were there after ${Date.now() - from} ms`);
  await away(page);
  await shot(info, page, 'The camp’s Wi-Fi is connected and leads nowhere. Decks opens all the same.');
  await presents(page);
  await isPicture(page, DAWN);
  await next(page);
  await isBlue(page);
});

test_(
  'C4 It drops out in the middle of the talk: the slide stays, and the next one comes',
  3,
  async (t, info) => {
    const { page } = t;
    await t.signIn();
    await talk(page, info);
    await keep(page);
    await presents(page);
    await isPicture(page, DAWN);
    await t.v.internet.cut();
    await pause(6000);
    await isPicture(page, DAWN);
    await next(page);
    await isBlue(page);
    await next(page);
    await isFilm(page);
    await shot(info, page, 'The internet went away two slides ago. Nobody noticed.');
    // Back again: nothing changes on the screen by itself.
    await t.v.internet.restore();
    await pause(6000);
    await isFilm(page);
    await page.keyboard.press('ArrowLeft');
    await isBlue(page);
  },
);

test('C5 The deck changes after it was kept: it follows by itself, and what is no longer used goes', async ({
  browser,
}, info) => {
  nth = 0;
  const t = await new Trip(4).begin();
  try {
    const { page } = t;
    await t.signIn();
    const { id } = await talk(page, info);
    await keep(page);
    const before = await files(page);
    const home = await t.atHome(browser);
    const change = async () => {
      const dusk = await picture(home, 'Lake at dusk', DUSK);
      const d = await ask<Deck & { sections: { slides: { backgroundMediaId?: string }[] }[] }>(
        home,
        'GET',
        `presentations/${id}`,
      );
      d.sections[0]!.slides[0]!.backgroundMediaId = dusk;
      await ask(home, 'PUT', `presentations/${id}`, d);
    };
    await change();
    // The new picture is here, and the old one is not.
    await expect
      .poll(
        async () => {
          const now = await files(page);
          return now.some((h) => !before.includes(h)) && before.some((h) => !now.includes(h));
        },
        { timeout: 40_000 },
      )
      .toBe(true);
    await expect(tag(page)).toHaveText('On this computer');
    await t.v.internet.cut();
    await t.arrive();
    await expect(tag(t.page)).toHaveText('On this computer', { timeout: 20_000 });
    await presents(t.page);
    await isPicture(t.page, DUSK);
    await shot(
      info,
      t.page,
      'The picture was changed from another computer. The laptop had it before it left.',
    );
  } finally {
    await t.end();
  }
});

test_(
  'C6 Fix a word there: the show has it, and it is saved when the internet is back',
  5,
  async (t, info) => {
    await t.signIn();
    const { id } = await talk(t.page, info);
    await keep(t.page);
    await t.v.internet.cut();
    await t.arrive();
    const { page } = t;
    await card(page).locator('.deck-cover').click();
    await expect(page.locator('.canvasbox')).toBeVisible({ timeout: 30_000 });
    await away(page);
    // A slide of its own, so that it is seen by its colour: the last-minute change of a speaker who has a minute.
    await page.locator('.canvasbox').dblclick();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Quiet waters');
    await page.keyboard.press('Escape');
    await shot(info, page, 'A word changed at the last minute, without the internet.');
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    await slides(page);
    await isPicture(page, DAWN);
    const shownWords = () =>
      page.evaluate(() => {
        const o = (window as unknown as { __ordo: { state(): { resolved?: unknown } } }).__ordo;
        return JSON.stringify(o.state().resolved ?? null);
      });
    await expect.poll(shownWords).toContain('Quiet waters');
    await shot(info, page, 'The show has the new word.');
    await t.v.internet.restore();
    await expect
      .poll(async () => JSON.stringify(await ask(page, 'GET', `presentations/${id}`).catch(() => '')), {
        timeout: 60_000,
      })
      .toContain('Quiet waters');
    // What was saved is what the show has: there is nothing to update.
    await pause(2000);
    await expect(page.getByText('Deck changed')).toHaveCount(0);
    await endsShow(page);
    await expect(page.locator('[data-hub-away]')).toHaveCount(0, { timeout: 40_000 });
  },
);

test_(
  'C7 A deck I did not take along: it says what is missing before anything is on the screen',
  6,
  async (t, info) => {
    await t.signIn();
    await talk(t.page, info);
    await ask(t.page, 'POST', 'presentations', {
      title: 'Welcome',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: 's',
          label: '',
          short: '',
          slides: [{ id: 'w', objects: [blue('b')] }],
        },
      ],
      arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
      archived: false,
    });
    // Nothing was kept and nothing was ever presented: this computer has no page for the slides.
    await t.v.internet.cut();
    await away(t.page);
    await card(t.page).getByRole('button', { name: 'Present', exact: true }).click();
    const never = t.page.getByRole('dialog', {
      name: 'This computer can’t show slides without the internet yet',
    });
    await expect(never).toBeVisible();
    await expect(t.page.locator('.show-here')).toHaveCount(0);
    await never.getByRole('button', { name: 'OK' }).click();

    await t.v.internet.restore();
    await expect(t.page.locator('[data-hub-away]')).toHaveCount(0, { timeout: 40_000 });
    await keep(t.page, 'Welcome');
    await t.forgetPages();
    await t.v.internet.cut();
    await t.arrive();
    const { page } = t;
    await expect(tag(page, 'Welcome')).toHaveText('On this computer', { timeout: 20_000 });
    await expect(tag(page)).toHaveCount(0);
    await away(page);
    await card(page).getByRole('button', { name: 'Present', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Not everything is on this computer' });
    await expect(dialog).toContainText(PICTURE);
    await expect(dialog).toContainText(FILM);
    await shot(
      info,
      page,
      'A deck that was not taken along. It says what is missing before anything is on the screen.',
    );
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('.show-here')).toHaveCount(0);
    await card(page).getByRole('button', { name: 'Present', exact: true }).click();
    await dialog.getByRole('button', { name: 'Present anyway' }).click();
    const shown = await slides(page);
    await expect.poll(() => shown.evaluate(() => '__ordo' in window)).toBe(true);
    await pause(1500);
    await next(page);
    await isBlue(page);
  },
);

test_(
  'C8 The download breaks off, or there is too little space: it says so, and goes on by itself',
  7,
  async (t, info) => {
    const { page } = t;
    await t.signIn();
    await talk(page, info);
    const quota = await t.l.context.newCDPSession(page);
    await quota.send('Storage.overrideQuotaForOrigin', { origin: t.decks, quotaSize: 1_000_000 });
    await openMenu(page, TALK, /^Keep on this computer/);
    await expect(says(page)).toContainText('There is not enough space on this computer', {
      timeout: 40_000,
    });
    await shot(info, page, 'Too little space is said at once.');
    await quota.send('Storage.overrideQuotaForOrigin', { origin: t.decks });
    await expect(says(page)).toHaveAttribute('data-keep-says', 'ready', { timeout: 40_000 });
    await page.getByRole('button', { name: 'Stop keeping it' }).click();
    await expect.poll(async () => (await files(page)).length).toBe(0);

    await t.forgetPages();
    t.v.internet.nowhere();
    await openMenu(page, TALK, /^Keep on this computer/);
    await expect(says(page)).toHaveAttribute('data-keep-says', 'busy');
    await t.v.internet.cut();
    await expect(says(page)).toContainText('when you are connected again', { timeout: 40_000 });
    await expect(says(page)).toHaveAttribute('data-keep-says', 'not');
    await shot(info, page, 'The connection broke off. It is not called ready, and says what is missing.');
    await t.v.internet.restore();
    await expect(says(page)).toHaveAttribute('data-keep-says', 'ready', { timeout: 60_000 });
    await shot(info, page, 'Connected again, it went on by itself.');
  },
);

test_(
  'C9 A computer I share: nothing is kept without “Keep me signed in”, and nothing is left after signing out',
  8,
  async (t, info) => {
    const { page } = t;
    const signOut = async () => {
      await page.locator('[data-account]').first().click();
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(page.locator('[data-auth="signin"]')).toBeVisible();
    };
    await t.signIn(false);
    await talk(page, info);
    await openMenu(page, TALK, /^Keep on this computer/);
    await expect(says(page)).toHaveAttribute('data-keep-says', 'signin');
    await shot(
      info,
      page,
      'On a computer that does not keep you signed in, nothing of yours is kept. It says why.',
    );
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(tag(page)).toHaveCount(0);
    await signOut();
    await t.signIn(true);
    await keep(page);
    await signOut();
    await expect.poll(async () => (await files(page)).length).toBe(0);
    const left = () =>
      page.evaluate(async () => {
        const out: string[] = [];
        for (const { name } of await indexedDB.databases()) {
          const db = await new Promise<IDBDatabase>((ok, no) => {
            const r = indexedDB.open(name!);
            r.onsuccess = () => ok(r.result);
            r.onerror = () => no(r.error);
          });
          for (const s of db.objectStoreNames) {
            const all = db.transaction(s).objectStore(s).getAll();
            await new Promise((r) => {
              all.onsuccess = r;
            });
            out.push(JSON.stringify(all.result));
          }
          db.close();
        }
        return out.join('\n');
      });
    await expect.poll(left).not.toContain(TALK);
    // Signed in again it is not kept until somebody asks for it.
    await t.signIn(true);
    await expect(card(page)).toBeVisible();
    await expect(tag(page)).toHaveCount(0);
  },
);

test_('C10 I am done with it: one press, and the space is free again', 9, async (t, info) => {
  const { page } = t;
  await t.signIn();
  await talk(page, info);
  await talk(page, info, 'Evening prayer');
  await keep(page);
  const one = (await files(page)).length;
  await keep(page, 'Evening prayer');
  await openMenu(page, TALK, /^Keep on this computer/);
  await shot(info, page, 'Back home: “Stop keeping it”.');
  await page.getByRole('button', { name: 'Stop keeping it' }).click();
  await expect(tag(page)).toHaveCount(0);
  // What the other deck needs stays, though it is the same film and picture.
  await expect.poll(async () => (await files(page)).length).toBe(one);
  await expect(tag(page, 'Evening prayer')).toHaveText('On this computer');
  await openMenu(page, 'Evening prayer', /^Keep on this computer/);
  await page.getByRole('button', { name: 'Stop keeping it' }).click();
  await expect.poll(async () => (await files(page)).length).toBe(0);
});
