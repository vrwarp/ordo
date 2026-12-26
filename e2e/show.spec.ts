import { type BrowserContext, expect, type Frame, type Page, test } from '@playwright/test';
import { fixtures, uploadMedia } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { busOf, cueOn, hubApi, launchOutputs, liveService, login } from './linkhelpers.ts';
import { PNG } from './png.ts';
import { portOf } from './ports.ts';

/**
 * A show (design/31, task A1): a speaker signed in to Decks with the edit PIN presents a deck from their own
 * computer while a service runs on the same hub. Neither touches the other, and the show outlives the hub.
 * Started through the test hooks, in a window and in the frame over Decks' own page that fills this screen.
 */
const PORT = portOf('show', 0);
const VENUE = `http://op.localhost:${PORT}`;
const DECKS = `http://decks.localhost:${PORT}`;
/** The operate PIN reversed (ORDO_DEV_PIN). */
const EDIT_PIN = '018642';

type Where = 'window' | 'here';

type Hooks = {
  ctl: { endShow(): void; dispatch(a: { id: string; arg?: number }): void };
  show(): Promise<{
    fillScreen(): void;
    present(c: unknown, id: string, slideId: string | undefined, where: Where): boolean;
    endShow(c: unknown): void;
  }>;
};

const box = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const fill = (id: string, r: number, g: number, b: number) => ({
  id,
  objects: [
    {
      id: `${id}-o`,
      type: 'shape',
      shape: 'rect',
      box,
      fill: { r, g, b, a: 1 },
      opacity: 1,
      radius: 0,
    },
  ],
});

/** The colour drawn in the middle of the slide, as one word. */
async function shown(p: Page): Promise<string> {
  const size = await p.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const px = PNG.firstPixel(
    await p.screenshot({ clip: { x: size.w / 2 - 2, y: size.h / 2 - 2, width: 4, height: 4 } }),
  );
  const { r, g, b } = px;
  if (r + g + b < 40) return 'black';
  if (r > 180 && g < 80 && b < 80) return 'red';
  if (g > 180 && r < 80 && b < 80) return 'green';
  if (b > 180 && r < 80 && g < 80) return 'blue';
  return `rgb(${r},${g},${b})`;
}

const press = (page: Page, id: string) =>
  page.evaluate((a) => (window as unknown as { __ordo: Hooks }).__ordo.ctl.dispatch({ id: a }), id);

/** Starts the show: the page its slides are seen on, and the frame they are drawn in. */
async function present(
  ctx: BrowserContext,
  page: Page,
  deck: string,
  slide: string,
  where: Where,
): Promise<{ on: Page; slides: Frame }> {
  const opened = where === 'window' ? ctx.waitForEvent('page') : undefined;
  const ok = await page.evaluate(
    async ([id, slideId, at]) => {
      const o = (window as unknown as { __ordo: Hooks }).__ordo;
      const show = await o.show();
      if (at === 'here') show.fillScreen();
      return show.present(o.ctl, id!, slideId, at as Where);
    },
    [deck, slide, where],
  );
  expect(ok).toBe(true);
  if (opened) {
    const on = await opened;
    return { on, slides: on.mainFrame() };
  }
  const frame = await (await page.waitForSelector('.show-here iframe')).contentFrame();
  return { on: page, slides: frame! };
}

for (const where of ['window', 'here'] as const)
  test(`a speaker presents a deck (${where}) while a service runs on the same hub, and neither touches the other`, async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const hub = HubProcess.fresh(PORT);
    await hub.start();
    const venueCtx = await browser.newContext();
    const homeCtx = await browser.newContext();
    try {
      const a = await hubApi(PORT);
      // ---- The church: a service on an audience output.
      await liveService(a, 1);
      const venue = await venueCtx.newPage();
      await login(venue, VENUE);
      const [out] = await launchOutputs(venue, venueCtx, 1);
      await venue.bringToFront();
      await venue.keyboard.press('Space');
      await expect.poll(() => cueOn(out!), { timeout: 20_000 }).toBe(0);

      const picture = await uploadMedia(a, fixtures().png, 'image/png');
      const deck = {
        id: 'deck-show-1',
        rev: 1,
        title: 'Youth night',
        kind: 'slides',
        meta: { tags: [] },
        sections: [
          {
            id: 'sec',
            label: 'Slides',
            short: 'S',
            slides: [
              fill('s1', 255, 0, 0),
              fill('s2', 0, 255, 0),
              fill('s3', 0, 0, 255),
              {
                id: 's4',
                objects: [
                  { id: 'pic', type: 'image', box, mediaId: picture.id, fit: 'cover', opacity: 1, radius: 0 },
                ],
              },
            ],
          },
        ],
        arrangements: [],
        archived: false,
      };
      const made = await a.post('presentations', { data: deck });
      expect(made.ok(), await made.text()).toBe(true);
      const saved = await made.json();
      const live = async () =>
        (await (await a.get('live')).json()) as { seq: number; state: { live?: number } };
      const before = await live();

      // ---- Home: the edit PIN, at the Decks address, presenting from the second slide.
      const home = await homeCtx.newPage();
      await home.addInitScript(() => localStorage.setItem('ordo.test', '1'));
      await home.goto(`${DECKS}/`);
      await home.locator('input.pin').fill(EDIT_PIN);
      await home.getByRole('button', { name: 'OK' }).click();
      await expect
        .poll(
          () =>
            home.evaluate(
              () =>
                (window as unknown as { __ordo?: { live?(): { hubConnected: boolean } } }).__ordo?.live?.()
                  .hubConnected,
            ),
          { timeout: 20_000 },
        )
        .toBe(true);
      const { on: show, slides } = await present(homeCtx, home, saved.id, 's2', where);
      await slides.waitForURL(/[?&]show=1/);
      expect(new URL(slides.url()).origin).toBe(DECKS);
      expect(slides.url()).not.toContain('token');
      await expect.poll(() => shown(show), { timeout: 20_000 }).toBe('green');
      expect(await busOf(slides)).toBe('fallback');
      await press(home, 'next');
      await expect.poll(() => shown(show)).toBe('blue');

      // The church did not notice: same window, same slide, nothing on the hub moved.
      expect(out!.isClosed()).toBe(false);
      expect(await busOf(out!)).toBe('hub');
      expect(await cueOn(out!)).toBe(0);
      expect((await live()).seq).toBe(before.seq);

      // The church moves on; the show does not.
      await venue.bringToFront();
      await venue.keyboard.press('Space');
      await expect.poll(() => cueOn(out!)).toBe(1);
      await show.bringToFront();
      await show.waitForTimeout(1500);
      expect(await shown(show)).toBe('blue');

      // A picture needs no output token either.
      await press(home, 'next');
      await expect.poll(async () => /^(black|blue)$/.test(await shown(show))).toBe(false);
      await press(home, 'firstSlide');
      await expect.poll(() => shown(show)).toBe('red');

      // The deck is not locked, and saving it does not change the slide on screen.
      const edited = structuredClone(saved);
      edited.sections[0].slides[0] = fill('s1', 0, 0, 255);
      expect((await a.put(`presentations/${saved.id}`, { data: edited })).status()).toBe(200);
      await show.waitForTimeout(1500);
      expect(await shown(show)).toBe('red');

      // The hub goes away: the show goes on.
      hub.kill();
      await press(home, 'next');
      await expect.poll(() => shown(show)).toBe('green');
      await press(home, 'prev');
      await expect.poll(() => shown(show)).toBe('red');

      const closed = where === 'window' ? show.waitForEvent('close') : undefined;
      await home.evaluate(async () => {
        const o = (window as unknown as { __ordo: Hooks }).__ordo;
        (await o.show()).endShow(o.ctl);
      });
      await closed;
      await expect(home.locator('.show-here')).toHaveCount(0);
    } finally {
      await venueCtx.close();
      await homeCtx.close();
      hub.kill();
    }
  });
