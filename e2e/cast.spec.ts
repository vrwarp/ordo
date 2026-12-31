import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
  type Route,
  test,
} from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { fixtures, uploadMedia } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { heldPictures, oldTv } from './oldtv.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';

/**
 * A show on a TV over Google Cast (design/46). Google's two libraries are stood in for: what one page sends arrives
 * at the other, which is in a browser of its own without a sign-in, as a TV is. Everything else is the product.
 */
closeContextsAfterEach(test);

const PORT = portOf('cast', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';
const APP_ID = 'A1B2C3D4';
const MB = 1024 * 1024;

const SENDER = `
(() => {
  let session = null, listener, state;
  const on = (s) => state && state({ sessionState: s });
  const make = () => ({
    sendMessage: (ns, m) => window.toTv(JSON.stringify([ns, m])),
    addMessageListener: (ns, fn) => { listener = fn; },
    getCastDevice: () => ({ friendlyName: 'Hall TV' }),
    // As the library does it: the session is still the present one until the TV has closed its page, and while that is said.
    endSession: () => setTimeout(async () => { await window.tvOff(); on('SESSION_ENDED'); session = null; }, 1500),
  });
  window.fromTv = (ns, m) => listener && listener(ns, m);
  window.tvLost = () => { session = null; on('SESSION_ENDED'); };
  const context = {
    setOptions: (o) => { window.castOptions = o; },
    requestSession: async () => {
      if (!navigator.userActivation.isActive) throw 'not in a click';
      session = make(); await window.tvOn(); on('SESSION_STARTED');
    },
    getCurrentSession: () => session,
    addEventListener: (_t, fn) => { state = fn; },
  };
  window.chrome = window.chrome || {};
  window.chrome.cast = { AutoJoinPolicy: { TAB_AND_ORIGIN_SCOPED: 'tab_and_origin_scoped' } };
  window.cast = { framework: { CastContext: { getInstance: () => context } } };
  window.__onGCastApiAvailable(true);
})();`;
const RECEIVER = `
(() => {
  let listener, joined;
  const context = {
    addCustomMessageListener: (ns, fn) => { listener = fn; },
    addEventListener: (_t, fn) => { joined = fn; },
    sendCustomMessage: (ns, _to, m) => window.toLaptop(ns, JSON.stringify(m)),
    start: (o) => { window.castStarted = o; joined(); },
  };
  window.hear = (m) => listener({ data: m });
  window.cast = { framework: {
    CastReceiverContext: { getInstance: () => context },
    system: { EventType: { SENDER_CONNECTED: 'c' }, MessageType: { JSON: 'JSON' } },
  } };
})();`;

/** A TV that opens its page when it is chosen, and closes it when the session ends. */
async function withTv(laptop: Page, room: BrowserContext) {
  const tv: { page?: Page; heard: { t: string; slide?: string }[]; broken: string[]; mute?: boolean } = {
    heard: [],
    broken: [],
  };
  await laptop
    .context()
    .route('https://www.gstatic.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: SENDER }));
  await oldTv(room);
  await room.route('https://www.gstatic.com/**', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: RECEIVER }),
  );
  await room.exposeFunction('toLaptop', async (ns: string, m: string) => {
    if (tv.mute) return;
    tv.heard.push(JSON.parse(m));
    await laptop.evaluate(
      ([a, b]) => (window as unknown as { fromTv(a: string, b: string): void }).fromTv(a!, b!),
      [ns, m],
    );
  });
  await laptop.exposeFunction('tvOn', async () => {
    tv.page = await room.newPage();
    tv.page.on('console', (m) => m.type() === 'error' && tv.broken.push(m.text()));
    tv.page.on('pageerror', (e) => tv.broken.push(String(e)));
    await tv.page.goto(`${DECKS}/cast/`);
  });
  await laptop.exposeFunction('tvOff', () => tv.page?.close());
  await laptop.exposeFunction('toTv', async (m: string) => {
    if (tv.page && !tv.page.isClosed() && !tv.mute)
      await tv.page.evaluate(
        (x) => (window as unknown as { hear(m: unknown): void }).hear(JSON.parse(x)[1]),
        m,
      );
  });
  return tv;
}

/** The colour of a place of the TV, as shares of it. Read here: a canvas in its page would count as held by it. */
async function colour(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const { width, height, data } = decodePng(await page.screenshot());
  const i = (Math.round(height * y) * width + Math.round(width * x)) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 30);
const isColour = (page: Page, x: number, y: number, want: number[]) =>
  expect
    .poll(
      async () => {
        const c = await colour(page, x, y);
        return near(c, want) || c.join();
      },
      { timeout: 15_000 },
    )
    .toBe(true);

const box = (id: string, x: number, y: number, w: number, h: number, c: [number, number, number]) => ({
  id,
  type: 'shape',
  shape: 'rect',
  box: { x, y, w, h, rotation: 0 },
  opacity: 1,
  fill: { r: c[0], g: c[1], b: c[2], a: 1 },
});
const RED: [number, number, number] = [220, 0, 0];
const GREEN: [number, number, number] = [0, 200, 0];
/** Of the slide after the video, and of the photo: the slide before has it nowhere, so neither is seen too early. */
const YELLOW: [number, number, number] = [220, 220, 0];
const BLUE: [number, number, number] = [0, 0, 220];
/** Of a generated background. */
const RECIPE = {
  v: 3,
  field: 'limb',
  colors: ['#05070f', '#1b2a4a', '#8aa4d6'],
  energy: 0.15,
  sun: 0.22,
  x: 0,
};

test('a deck with a video on a TV, from the list of TVs to End show', async ({ browser }) => {
  test.setTimeout(150_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const api = await hubApi(PORT);
    const { id: clip } = await uploadMedia(api, fixtures().mp4, 'video/mp4');
    const made = await api.post('presentations', {
      data: {
        title: 'Sermon',
        kind: 'slides',
        meta: { tags: [] },
        arrangements: [],
        archived: false,
        sections: [
          {
            id: 'x',
            label: 'S',
            short: 'S',
            slides: [
              { id: 'one', objects: [box('r', 0, 0, 1920, 1080, RED)] },
              {
                id: 'two',
                objects: [
                  box('b', 0, 0, 1920, 1080, BLUE),
                  {
                    id: 'v',
                    type: 'image',
                    mediaId: clip,
                    box: { x: 480, y: 270, w: 960, h: 540, rotation: 0 },
                    fit: 'cover',
                    opacity: 1,
                    play: { mediaId: clip, start: 'auto', loop: false, onEnd: 'advance' },
                  },
                  // Over the middle of the video.
                  box('g', 860, 440, 200, 200, GREEN),
                ],
              },
              { id: 'three', objects: [box('g3', 0, 0, 1920, 1080, YELLOW)] },
            ],
          },
        ],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);

    const mine = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await mine.newPage();
    // The headless browser lacks what the Chrome of a person has.
    await page.addInitScript(() => {
      (window as unknown as { chrome?: object }).chrome ??= {};
    });
    const refused: string[] = [];
    page.on('console', (m) => /Content Security/.test(m.text()) && refused.push(m.text()));
    const room = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const tv = await withTv(page, room);
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { castOptions?: { receiverApplicationId: string } }).castOptions
              ?.receiverApplicationId,
        ),
      )
      .toBe(APP_ID);

    const card = page.locator('.deck-card').first();
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect(page.locator('.presenter')).toBeVisible();
    await expect.poll(() => tv.page?.url()).toBe(`${DECKS}/cast/`);
    const screen = tv.page!;
    await isColour(screen, 0.5, 0.5, RED);
    expect(await room.cookies(`${DECKS}/api/v1/presentations`)).toEqual([]);

    // The next slide is there before it is asked for.
    await expect.poll(() => tv.heard.some((m) => m.t === 'shown')).toBe(true);
    const played: string[] = [];
    await screen.exposeFunction('played', (s: string) => void played.push(s));
    await screen.evaluate(() => {
      const v = document.querySelector('video')!;
      for (const e of ['playing', 'ended'])
        v.addEventListener(e, () => (window as unknown as { played(s: string): void }).played(e));
      // The clip is short, and what is looked at while it plays takes a busy machine longer.
      v.defaultPlaybackRate = 0.1;
    });
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => played, { timeout: 15_000 }).toContain('playing');
    // The slide around it, what lies on it, and its own picture between them.
    await isColour(screen, 0.05, 0.05, BLUE);
    await isColour(screen, 0.5, 0.5, GREEN);
    const at = await screen.locator('#clip').boundingBox();
    expect(at).toMatchObject({ x: 320, y: 180, width: 640, height: 360 });
    await screen.evaluate(() => {
      document.querySelector('video')!.playbackRate = 1;
    });
    // Its end is the TV's to say, and the show goes on by it.
    await expect.poll(() => tv.heard.some((m) => m.t === 'ended'), { timeout: 20_000 }).toBe(true);
    await isColour(screen, 0.05, 0.05, YELLOW);
    await expect(screen.locator('#clip')).toBeHidden();

    await page.keyboard.press('b');
    await isColour(screen, 0.5, 0.5, [0, 0, 0]);
    await page.keyboard.press('b');
    await isColour(screen, 0.5, 0.5, YELLOW);

    // The hub starts again and knows no passes: the laptop makes it all anew, and the TV shows the slide.
    hub.kill();
    await hub.start();
    await page.keyboard.press('Home');
    await isColour(screen, 0.5, 0.5, RED);

    // The TV goes: it is said, and it can be had again.
    await screen.close();
    await page.evaluate(() => (window as unknown as { tvLost(): void }).tvLost());
    await expect(page.getByText('The TV is not connected.')).toBeVisible();
    await page.getByRole('button', { name: 'Connect to a TV' }).click();
    await expect(page.getByText('The TV is not connected.')).toBeHidden();
    const second = tv.page!;
    await isColour(second, 0.5, 0.5, RED);

    await page.getByRole('button', { name: 'End show' }).click();
    const sure = page.getByRole('dialog').getByRole('button', { name: /End/ });
    if (await sure.isVisible().catch(() => false)) await sure.click();
    // Another show at once, while the TV is still closing the last one: it is asked for a TV again, and gets it.
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect.poll(() => tv.page !== second && tv.page?.url()).toBe(`${DECKS}/cast/`);
    expect(second.isClosed()).toBe(true);
    const third = tv.page!;
    await isColour(third, 0.5, 0.5, RED);
    await expect(page.getByText('The TV is not connected.')).toBeHidden();
    await page.getByRole('button', { name: 'End show' }).click();
    if (await sure.isVisible().catch(() => false)) await sure.click();
    await expect.poll(() => third.isClosed()).toBe(true);

    // Without the hub there is nothing for a TV: it is said, and no TV is asked for.
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await expect(card).toBeVisible();
    hub.kill();
    await expect(page.locator('[data-hub-away]')).toBeVisible({ timeout: 30_000 });
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect(page.getByText('a TV over Google Cast needs it')).toBeVisible();
    expect(third.isClosed()).toBe(true);
    expect(tv.page).toBe(third);
    expect(refused).toEqual([]);
    expect(tv.broken.filter((x) => /Content Security|TypeError|ReferenceError/.test(x))).toEqual([]);
  } finally {
    hub.kill();
  }
});

/** A deck of these slides, on the hub. */
async function deckOf(api: APIRequestContext, slides: object[], more: object = {}): Promise<string> {
  const made = await api.post('presentations', {
    data: {
      title: 'Sermon',
      kind: 'slides',
      meta: { tags: [] },
      arrangements: [],
      archived: false,
      sections: [{ id: 'x', label: 'S', short: 'S', slides }],
      ...more,
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

test('the TV draws the slides itself: ahead, moving, step by step, and within its memory', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const api = await hubApi(PORT);
    // Twelve megapixels: 48 MB if the TV were given the file.
    mkdirSync('test-results/fixtures', { recursive: true });
    const big = 'test-results/fixtures/cast-photo.jpg';
    const of = ['-f', 'lavfi', '-i', 'color=c=0xdcdc00:s=4000x3000', '-frames:v', '1', big];
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...of]);
    const photo = await uploadMedia(api, big, 'image/jpeg');
    const words = (id: string, text: string, extra: object = {}) => ({
      id,
      type: 'text',
      text,
      box: { x: 160, y: 700, w: 1600, h: 240, rotation: 0 },
      opacity: 1,
      style: { ...DEFAULT_LYRIC_STYLE, ...extra },
    });
    const deckId = await deckOf(api, [
      {
        id: 'one',
        objects: [box('r', 0, 0, 1920, 1080, RED), words('w1', 'Amazing grace', { letterSpacing: 12 })],
      },
      {
        id: 'two',
        transition: { kind: 'crossfade', ms: 2500, style: { name: 'push', dir: 'r' } },
        objects: [box('b', 0, 0, 1920, 1080, BLUE), box('g', 860, 440, 200, 200, GREEN)],
        build: [{ start: 'click', ms: 1500, effect: 'fly', dir: 'd', target: { objectId: 'g' } }],
      },
      {
        id: 'three',
        transition: { kind: 'crossfade', ms: 400 },
        objects: [
          box('b3', 0, 0, 1920, 1080, BLUE),
          {
            id: 'p',
            type: 'image',
            mediaId: photo.id,
            box: { x: 480, y: 270, w: 960, h: 540, rotation: 0 },
            fit: 'cover',
            opacity: 1,
          },
        ],
      },
      // Letters of a script that runs right to left, set apart: what a browser as old as the TV's cannot draw.
      {
        id: 'four',
        notes: 'for the speaker alone',
        objects: [box('r4', 0, 0, 1920, 1080, RED), words('w4', 'Far apart שלום', { letterSpacing: 12 })],
      },
      {
        id: 'five',
        objects: [box('g5', 0, 0, 1920, 1080, GREEN), words('w5', '🥳 Birthdays!!! 1️⃣ 12')],
      },
    ]);

    const mine = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await mine.newPage();
    await page.addInitScript(() => {
      (window as unknown as { chrome?: object }).chrome ??= {};
    });
    const room = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const asked: string[] = [];
    room.on('request', (r) => asked.push(new URL(r.url()).pathname));
    const given = new Set<string>();
    const missed: string[] = [];
    await room.route(/\/cast\/[^/]+\/pictures\//, async (r) => {
      // Ahead, and again when it is asked for.
      if (missed.length < 2) {
        missed.push(r.request().url());
        await r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'gone' } } });
        return;
      }
      given.add(r.request().url());
      await r.continue();
    });
    const read: string[] = [];
    // From the page itself: the browser does not always keep an answer for the test to read later.
    await room.exposeFunction('slideWasRead', (text: string) => void read.push(text));
    await room.addInitScript(() => {
      const w = window as unknown as { slideWasRead(text: string): Promise<void> };
      const real = window.fetch.bind(window);
      window.fetch = async (...a) => {
        const r = await real(...a);
        if (/\/cast\/.*\/slides\//.test(r.url)) await w.slideWasRead(await r.clone().text());
        return r;
      };
    });
    const tv = await withTv(page, room);
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const card = page.locator('.deck-card').first();
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect.poll(() => tv.page?.url()).toBe(`${DECKS}/cast/`);
    const screen = tv.page!;
    const look = async (name: string) => {
      const dir = process.env.ORDO_E2E_SHOTS;
      if (dir) await screen.screenshot({ path: `${dir}/cast-${name}.png` });
    };
    await isColour(screen, 0.1, 0.1, RED);
    await look('1-words');
    // Its browser cannot set letters apart; the page does: twelve gaps of 12 between thirteen letters.
    const wider = await screen.evaluate((font) => {
      const c = document.getElementById('under') as HTMLCanvasElement;
      const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let [from, to] = [c.width, 0];
      for (let i = 0; i < px.length; i += 4)
        if (px[i + 1]! > 200) {
          const x = (i / 4) % c.width;
          from = Math.min(from, x);
          to = Math.max(to, x);
        }
      const g = document.createElement('canvas').getContext('2d')!;
      g.font = font;
      return to - from - g.measureText('Amazing grace').width;
    }, `${DEFAULT_LYRIC_STYLE.fontWeight} ${DEFAULT_LYRIC_STYLE.fontSizePx}px ${DEFAULT_LYRIC_STYLE.fontFamily}`);
    expect(Math.abs(wider - 144)).toBeLessThan(12);

    // The next slide is read and drawn before it is asked for, and no picture of a slide has come.
    await expect.poll(() => asked.some((p) => p.endsWith('/slides/two'))).toBe(true);
    await expect.poll(async () => (await heldPictures(screen)).bitmaps).toBeGreaterThan(1);
    expect(asked.filter((p) => p.includes('/pictures/'))).toEqual([]);

    // On the way the new slide pushes the old one out: both are there, side by side.
    await screen.evaluate(() => {
      const w = window as unknown as { frames: number[][][] };
      const c = document.getElementById('under') as HTMLCanvasElement;
      const g = c.getContext('2d')!;
      w.frames = [];
      const look = () => {
        const at = (x: number, y: number) => [
          ...g.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data.slice(0, 3),
        ];
        if (c.width) w.frames.push([at(0.02, 0.1), at(0.95, 0.1), [c.width], at(0.5, 0.85)]);
        requestAnimationFrame(look);
      };
      look();
    });
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(1300);
    await look('2-push');
    // Its build has not begun; then what is built comes, over the same slide.
    await isColour(screen, 0.02, 0.1, BLUE);
    await isColour(screen, 0.5, 0.5, BLUE);
    const frames = await screen.evaluate(() => (window as unknown as { frames: number[][][] }).frames);
    const both = frames.filter(([l, r]) => near(l!, RED) && near(r!, BLUE));
    expect(both.length).toBeGreaterThan(0);
    // Smaller while it moves.
    expect(both.every((f) => f[2]![0] === 1280)).toBe(true);
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.5, 0.5, GREEN);
    // It flew in from below: some frame had it on its way.
    const flown = await screen.evaluate(() => (window as unknown as { frames: number[][][] }).frames);
    const under = flown.filter((f) => near(f[3]!, GREEN));
    expect(under.length).toBeGreaterThan(0);
    expect(under.every((f) => f[2]![0] === 1280)).toBe(true);
    await look('3-built');
    // It is green before it has come to rest; then the slide is whole again.
    await expect
      .poll(() => screen.locator('#under').evaluate((c) => (c as HTMLCanvasElement).width))
      .toBe(1920);

    // The laptop's copy of the photo is not at the hub at first: the TV waits for another and never takes the photo itself.
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.5, 0.5, YELLOW);
    await isColour(screen, 0.1, 0.1, BLUE);
    await look('4-photo');
    expect(tv.heard.some((m) => m.t === 'failed')).toBe(true);
    // As large as it is on the slide: 960 wide, of 4000.
    expect((await heldPictures(screen)).decoded[0]).toBe(960 * 720 * 4);

    // What it cannot draw the laptop draws, before it is asked for.
    await expect.poll(() => tv.heard.some((m) => m.t === 'cannot')).toBe(true);
    expect(tv.heard.filter((m) => m.t === 'cannot' && m.slide !== 'four')).toEqual([]);
    // The photo and that slide: two pictures.
    await expect.poll(() => given.size).toBe(2);
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.1, 0.1, RED);
    await look('5-by-the-laptop');
    expect(read.join()).toContain('Far apart');
    expect(read.join()).not.toContain('for the speaker alone');

    // The deck is changed while it is shown: the TV has the new version when the show has.
    const saved = await (await api.get(`presentations/${deckId}`)).json();
    saved.sections[0].slides[4].objects[0].fill = { r: 0, g: 0, b: 220, a: 1 };
    expect((await api.put(`presentations/${deckId}`, { data: saved })).ok()).toBe(true);
    await page.getByRole('button', { name: 'Update show' }).click();
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.5, 0.5, BLUE);
    // The TV has no emoji: this one is the hub's, by a yellow of its own.
    await look('6-emoji');
    expect(asked.filter((p) => p.endsWith('/emoji'))).toHaveLength(1);
    const yellow = await screen.evaluate(() => {
      const c = document.getElementById('under') as HTMLCanvasElement;
      const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] === 255 && px[i + 1] === 204 && px[i + 2] === 77) n++;
      return n;
    });
    expect(yellow).toBeGreaterThan(200);

    // Over and over, it holds no more than at first, and never more than it may.
    const shown = () => tv.heard.filter((m) => m.t === 'shown').length;
    for (let i = 0; i < 12; i++) {
      const before = shown();
      await page.keyboard.press(i % 2 ? 'End' : 'Home');
      await expect.poll(shown, { timeout: 15_000 }).toBeGreaterThan(before);
    }
    await expect.poll(async () => (await heldPictures(screen)).now).toBeLessThan(20 * MB);
    const { most, bitmaps, decoded } = await heldPictures(screen);
    // Nothing it takes apart is larger than the screen.
    expect(Math.max(...decoded)).toBeLessThanOrEqual(1920 * 1080 * 4);
    expect(most).toBeLessThan(96 * MB);
    expect(bitmaps).toBeLessThan(4);

    // A slide the TV takes more than three seconds for is the laptop's too: here by a clock that jumps with each picture.
    const cannot = (slide: string) => tv.heard.some((x) => x.t === 'cannot' && x.slide === slide);
    expect(cannot('one')).toBe(false);
    await screen.evaluate(() => {
      const take = OffscreenCanvas.prototype.transferToImageBitmap;
      const now = performance.now.bind(performance);
      let late = 0;
      performance.now = () => now() + late;
      OffscreenCanvas.prototype.transferToImageBitmap = function () {
        late += 4000;
        return take.call(this);
      };
    });
    await page.keyboard.press('Home');
    await expect.poll(() => cannot('one')).toBe(true);
    await isColour(screen, 0.1, 0.1, RED);
    await page.keyboard.press('End');
    await isColour(screen, 0.1, 0.1, BLUE);

    // A TV that says nothing any more may have frozen: it is said, and gone when it is heard again.
    await expect(page.locator('[data-tv-silent]')).toHaveCount(0);
    tv.mute = true;
    await expect(page.locator('[data-tv-silent]')).toBeVisible({ timeout: 25_000 });
    if (process.env.ORDO_E2E_SHOTS)
      await page.screenshot({ path: `${process.env.ORDO_E2E_SHOTS}/cast-silent.png` });
    // Meanwhile the show goes on; the TV takes it up where it is.
    await page.keyboard.press('Home');
    tv.mute = false;
    await expect(page.locator('[data-tv-silent]')).toHaveCount(0, { timeout: 15_000 });
    await isColour(screen, 0.1, 0.1, RED);
    // Of the hub's files only fonts: no photo as it was uploaded.
    const originals = (await (await api.get('media')).json()) as { original: { hash: string } }[];
    for (const m of originals) expect(asked.filter((p) => p.includes(m.original.hash))).toEqual([]);
    expect(tv.broken.filter((x) => !/404/.test(x))).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('a moving background goes on from slide to slide, and nothing under it is drawn again', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const api = await hubApi(PORT);
    const { id: clip } = await uploadMedia(api, fixtures().mp4, 'video/mp4');
    const colours = [RED, GREEN, BLUE, YELLOW];
    await deckOf(
      api,
      colours.map((c, i) => ({
        id: `s${i}`,
        backgroundMediaId: clip,
        transition: { kind: 'crossfade', ms: 600 },
        objects: [box(`b${i}`, 860, 440, 200, 200, c)],
      })),
    );
    const mine = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await mine.newPage();
    await page.addInitScript(() => {
      (window as unknown as { chrome?: object }).chrome ??= {};
    });
    const room = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const tv = await withTv(page, room);
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const card = page.locator('.deck-card').first();
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect.poll(() => tv.page?.url()).toBe(`${DECKS}/cast/`);
    const screen = tv.page!;
    await isColour(screen, 0.5, 0.5, RED);
    // It is out of sight until the player says that a picture is there, and then it is all there.
    await expect(screen.locator('#clip')).toHaveCSS('opacity', '1');
    await expect.poll(() => screen.evaluate(() => document.querySelector('video')!.readyState)).toBe(4);
    await expect
      .poll(() => screen.locator('#under').evaluate((c) => (c as HTMLCanvasElement).width))
      .toBe(1920);
    // Not near its end: beginning again is a jump too.
    await screen.waitForFunction(() => document.querySelector('video')!.currentTime < 1);
    // A TV on which the video is behind, as it is after any jump on a Chromecast; and what is done to it is noted.
    await screen.evaluate(() => {
      const w = window as unknown as { did: string[] };
      w.did = [];
      const v = document.querySelector('video')!;
      v.playbackRate = 0.0625;
      v.addEventListener('seeking', () => w.did.push(`jump to ${v.currentTime}`));
      v.addEventListener('emptied', () => w.did.push('loaded anew'));
      new MutationObserver(() => w.did.push('drawn below')).observe(document.getElementById('under')!, {
        attributes: true,
        attributeFilter: ['width'],
      });
    });
    for (const c of [GREEN, BLUE, YELLOW]) {
      await page.waitForTimeout(700);
      await page.keyboard.press('ArrowRight');
      await isColour(screen, 0.5, 0.5, c);
    }
    expect(await screen.evaluate(() => (window as unknown as { did: string[] }).did)).toEqual([]);
    expect(await screen.evaluate(() => document.querySelector('video')!.paused)).toBe(false);
    // One that was paused elsewhere is no reason to leave it so: the next slide has it going.
    await screen.evaluate(() => document.querySelector('video')!.pause());
    await page.keyboard.press('ArrowLeft');
    await isColour(screen, 0.5, 0.5, BLUE);
    await expect.poll(() => screen.evaluate(() => document.querySelector('video')!.paused)).toBe(false);
  } finally {
    hub.kill();
  }
});

test('a generated background moves on the TV once the laptop has made a video of it', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const api = await hubApi(PORT);
    await api.put('settings/motion', { data: { enabled: true, moving: true } });
    const backgrounds: string[] = [];
    for (const seed of [1, 2]) {
      const made = await api.post('media', {
        multipart: {
          file: { name: `${seed}.png`, mimeType: 'image/png', buffer: readFileSync(fixtures().png) },
          isBackground: 'true',
          generated: JSON.stringify({ ...RECIPE, seed }),
        },
      });
      expect(made.ok(), await made.text()).toBe(true);
      const { id } = (await made.json()) as { id: string };
      await expect
        .poll(async () => ((await (await api.get(`media/${id}`)).json()) as { state: string }).state)
        .toBe('ready');
      backgrounds.push(id);
    }
    await deckOf(
      api,
      [RED, GREEN, BLUE].map((c, i) => ({
        id: `s${i}`,
        backgroundMediaId: backgrounds[i === 2 ? 1 : 0],
        objects: [box(`b${i}`, 860, 440, 200, 200, c)],
      })),
    );
    const mine = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await mine.newPage();
    // This browser has no H.264: the videos come from here, when they are let go. The worker is tried by hand.
    await page.addInitScript((mp4) => {
      const w = window as unknown as {
        chrome?: object;
        asked: number[];
        letGo: (() => void)[];
        Worker: typeof Worker;
      };
      w.chrome ??= {};
      w.asked = [];
      w.letGo = [];
      const Real = Worker;
      const Loop = class extends EventTarget {
        postMessage(m: { spec: { seed: number } }) {
          w.asked.push(m.spec.seed);
          w.letGo.push(() => {
            const data = { t: 'done', mp4: Uint8Array.from(atob(mp4), (c) => c.charCodeAt(0)).buffer };
            this.dispatchEvent(new MessageEvent('message', { data }));
          });
        }
        terminate() {}
      };
      // biome-ignore lint/complexity/useArrowFunction: it is called with `new`, which an arrow function refuses
      w.Worker = function (url: string | URL, o?: WorkerOptions) {
        return o?.name === 'ordo-loop' ? new Loop() : new Real(url, o);
      } as unknown as typeof Worker;
    }, readFileSync(fixtures().mp4).toString('base64'));
    const asked = () => page.evaluate(() => (window as unknown as { asked: number[] }).asked);
    const letGo = () =>
      page.evaluate(() => (window as unknown as { letGo: (() => void)[] }).letGo.shift()!());
    const room = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const tv = await withTv(page, room);
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const present = async () => {
      const card = page.locator('.deck-card').first();
      await card.hover();
      await card.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
      await expect.poll(() => !tv.page?.isClosed() && tv.page?.url()).toBe(`${DECKS}/cast/`);
      return tv.page!;
    };
    const playing = (screen: Page) =>
      screen.evaluate(() => {
        const v = document.querySelector('video');
        const seen = Number(v?.parentElement?.style.opacity) > 0.5;
        return v?.getAttribute('src') && seen && !v.paused && v.readyState >= 2 ? v.src : '';
      });

    let screen = await present();
    await isColour(screen, 0.5, 0.5, RED);
    // The still, until there is a video.
    await expect.poll(asked).toEqual([1]);
    expect(await playing(screen)).toBe('');
    const says = page.locator('[data-tv-loops]');
    await expect(says).toContainText('2 moving backgrounds');
    await letGo();
    await expect.poll(() => playing(screen)).toMatch(/\/loops\/[0-9a-f]{64}$/);
    const first = await playing(screen);
    await isColour(screen, 0.5, 0.5, RED);
    // It goes on under the next slide; the next background is made meanwhile, and does not hold up the show.
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.5, 0.5, GREEN);
    expect(await playing(screen)).toBe(first);
    await expect.poll(asked).toEqual([1, 2]);
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.5, 0.5, BLUE);
    expect(await playing(screen)).toBe('');
    await letGo();
    await expect.poll(() => playing(screen)).toMatch(/\/loops\//);
    expect(await playing(screen)).not.toBe(first);
    await expect(says).toHaveCount(0);

    expect(tv.broken).toEqual([]);
    // The hub starts again and has none of them: it gets those of this show from the laptop, which makes none again.
    hub.kill();
    await hub.start();
    await page.keyboard.press('ArrowLeft');
    await isColour(screen, 0.5, 0.5, GREEN);
    await expect.poll(() => playing(screen), { timeout: 20_000 }).toContain(first.split('/').pop());
    expect(await asked()).toEqual([1, 2]);

    // Nothing but the hub that did not know the TV any more.
    for (const b of tv.broken.splice(0)) expect(b).toContain('404');

    // One that the TV fails on: seen to at the hub, played once more, and then the still stays.
    await screen.evaluate(() => {
      const w = window as unknown as { anew: number };
      w.anew = 0;
      document.querySelector('video')!.addEventListener('loadstart', () => w.anew++);
    });
    const fail = () =>
      screen.evaluate(() => document.querySelector('video')!.dispatchEvent(new Event('error')));
    await fail();
    await expect.poll(() => screen.evaluate(() => (window as unknown as { anew: number }).anew)).toBe(1);
    await expect.poll(() => playing(screen)).toMatch(/\/loops\//);
    await fail();
    await page.waitForTimeout(1500);
    expect(await playing(screen)).toBe('');
    await isColour(screen, 0.5, 0.5, GREEN);

    // Another show the same day has them at once.
    await page.getByRole('button', { name: /^End show/ }).click();
    await expect.poll(() => tv.page!.isClosed(), { timeout: 15_000 }).toBe(true);
    await page.evaluate(() => {
      location.hash = '#/';
    });
    screen = await present();
    await expect.poll(() => playing(screen), { timeout: 15_000 }).toMatch(/\/loops\//);
    expect(await asked()).toEqual([1, 2]);
    expect(tv.broken).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('a drawn countdown counts on the TV, under the words, and leaves nothing behind', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const hub = HubProcess.fresh(PORT);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const api = await hubApi(PORT);
    // Its stills, as Decks leaves them: one with the time it starts at, one without numerals.
    mkdirSync('test-results/fixtures', { recursive: true });
    const still = (name: string, c: string) => {
      const to = `test-results/fixtures/cast-${name}.png`;
      execFileSync('ffmpeg', [
        ...['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${c}:s=1920x1080`, '-frames:v', '1'],
        to,
      ]);
      return { name: `${name}.png`, mimeType: 'image/png', buffer: readFileSync(to) };
    };
    const count = async (scene: string, lengthMs: number) => {
      const r = await api.post('media', {
        multipart: {
          countdown: JSON.stringify({ v: 1, scene, seed: 1, lengthMs }),
          raster: still('blank', '0x0000dc'),
          file: still('still', '0xdc0000'),
        },
      });
      expect(r.ok(), await r.text()).toBe(true);
      const m = [await r.json()].flat()[0] as { id: string; countdown?: object; delivery?: object };
      expect(m).toMatchObject({ countdown: { scene }, delivery: {} });
      return m.id;
    };
    // The plainest, and the one that takes the most memory.
    const [plain, heavy] = [await count('tide', 300_000), await count('bloom', 5_000)];
    await deckOf(api, [
      { id: 's0', backgroundMediaId: plain, objects: [box('g', 60, 60, 200, 200, GREEN)] },
      { id: 's1', backgroundMediaId: plain, objects: [box('b', 60, 60, 200, 200, RED)] },
      { id: 's2', backgroundMediaId: heavy, objects: [] },
      { id: 's3', objects: [box('y', 0, 0, 1920, 1080, YELLOW)] },
    ]);
    const mine = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await mine.newPage();
    await page.addInitScript(() => {
      (window as unknown as { chrome?: object }).chrome ??= {};
    });
    const room = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    // The TV has no WebGL 2.
    await room.addInitScript(() => {
      for (const C of [HTMLCanvasElement, OffscreenCanvas]) {
        const own = C.prototype.getContext as (...a: unknown[]) => unknown;
        (C.prototype as { getContext: unknown }).getContext = function (this: unknown, ...a: unknown[]) {
          return a[0] === 'webgl2' ? null : own.apply(this, a);
        };
      }
    });
    const tv = await withTv(page, room);
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const card = page.locator('.deck-card').first();
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Present on a TV (Google Cast)…' }).click();
    await expect.poll(() => tv.page?.url()).toBe(`${DECKS}/cast/`);
    const screen = tv.page!;
    const timer = screen.locator('#timer');
    await isColour(screen, 0.08, 0.14, GREEN);
    await expect(timer).toBeVisible();
    const shoot = async (name: string) => {
      const dir = process.env.ORDO_E2E_SHOTS;
      if (dir) await screen.screenshot({ path: `${dir}/cast-count-${name}.png` });
    };
    /** Where the numerals are. */
    const numerals = async () =>
      (await screen.screenshot({ clip: { x: 100, y: 180, width: 1080, height: 360 } })).toString('base64');
    const said = () => tv.heard.filter((m) => m.t === 'shown').length;
    const [first, before] = [await numerals(), said()];
    await shoot('1');
    await screen.waitForTimeout(2200);
    // By itself: nobody told it.
    expect(await numerals()).not.toBe(first);
    expect(said()).toBe(before);
    // The same countdown on the next slide goes on as it is.
    await timer.evaluate((c) => {
      const w = window as unknown as { again: number };
      w.again = 0;
      new MutationObserver(() => w.again++).observe(c, { attributes: true, attributeFilter: ['width'] });
    });
    await page.keyboard.press('ArrowRight');
    await isColour(screen, 0.08, 0.14, RED);
    expect(await screen.evaluate(() => (window as unknown as { again: number }).again)).toBe(0);
    await shoot('2');
    // On a TV whose graphics cannot keep up it is drawn once a second, at full size and never empty in between.
    await screen.evaluate(() => {
      const w = window as unknown as { empty: number };
      w.empty = 0;
      const c = document.getElementById('timer') as HTMLCanvasElement;
      const P = CanvasRenderingContext2D.prototype;
      const own = P.getImageData;
      new MutationObserver(() => {
        if (own.call(c.getContext('2d')!, 9, 9, 1, 1).data[3] !== 255) w.empty++;
      }).observe(c, { attributes: true, attributeFilter: ['width'] });
      P.getImageData = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof own>) {
        if (c.width === 1280) for (const until = performance.now() + 1500; performance.now() < until; );
        return own.apply(this, a);
      } as typeof own;
    });
    await expect
      .poll(() => timer.evaluate((c) => (c as HTMLCanvasElement).width), { timeout: 40_000 })
      .toBe(1920);
    const then = await numerals();
    await screen.waitForTimeout(1500);
    expect(await numerals()).not.toBe(then);
    expect(await screen.evaluate(() => (window as unknown as { empty: number }).empty)).toBe(0);
    await shoot('slow');
    // Another, through its end.
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () => (await heldPictures(screen)).now, { timeout: 15_000 })
      .toBeGreaterThan(40 * MB);
    await screen.waitForTimeout(7000);
    await shoot('3');
    await expect(timer).toBeVisible();
    // The next slide cannot be had: the countdown is there again.
    const veil = screen.locator('#veil');
    const none = (r: Route) => r.abort();
    await screen.route('**/slides/s3?**', none);
    await page.keyboard.press('ArrowRight');
    await expect(veil).toHaveCSS('opacity', '1');
    await expect(veil).toBeHidden({ timeout: 20_000 });
    await expect(timer).toBeVisible();
    await screen.unroute('**/slides/s3?**', none);
    const back = said();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(said).toBeGreaterThan(back);
    tv.heard.length = tv.broken.length = 0;
    // A slide without one. Its colours are there before the hub has even answered for it; then the slide is.
    let answer = () => {};
    const held = new Promise<void>((r) => {
      answer = r;
    });
    await screen.route('**/slides/s3?**', async (r) => {
      await held;
      await r.continue();
    });
    const sofar = said();
    await page.keyboard.press('ArrowRight');
    await expect(veil).toHaveCSS('opacity', '1');
    expect(
      await veil.evaluate((c) => [
        ...(c as HTMLCanvasElement).getContext('2d')!.getImageData(16, 9, 1, 1).data,
      ]),
    ).toEqual([...YELLOW, 255]);
    await shoot('veil');
    expect(said()).toBe(sofar);
    answer();
    await isColour(screen, 0.5, 0.5, YELLOW);
    await expect(veil).toBeHidden();
    // All it had is given back.
    await expect(timer).toBeHidden();
    await expect.poll(async () => (await heldPictures(screen)).now).toBeLessThan(20 * MB);
    expect((await heldPictures(screen)).most).toBeLessThan(96 * MB);
    expect(tv.heard.filter((m) => m.t === 'failed' || m.t === 'cannot')).toEqual([]);
    expect(tv.broken.filter((x) => !/404/.test(x))).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('without a Cast application there is no TV and nothing of Google', async ({ browser }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const api = await hubApi(PORT);
    await api.post('presentations', {
      data: {
        title: 'Sermon',
        kind: 'slides',
        meta: { tags: [] },
        arrangements: [],
        archived: false,
        sections: [{ id: 'x', label: 'S', short: 'S', slides: [{ id: 'one', objects: [] }] }],
      },
    });
    const page = await (await browser.newContext()).newPage();
    const asked: string[] = [];
    page.on('request', (r) => /gstatic|google/.test(r.url()) && asked.push(r.url()));
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    const card = page.locator('.deck-card').first();
    await card.hover();
    await card.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('menuitem', { name: /Present/ }).first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /TV/ })).toHaveCount(0);
    expect(asked).toEqual([]);
  } finally {
    hub.kill();
  }
});
