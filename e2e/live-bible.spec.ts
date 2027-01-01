import { type APIRequestContext, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { SONG } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, launchOutputs, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { shows } from './roomshelpers.ts';

closeContextsAfterEach(test);

/**
 * A Bible passage over a running service (design/49). The hub has no Bible key and the World English Bible comes with it;
 * where another translation is needed its answers are made up, so nothing here asks a service on the internet.
 */
const PORT = portOf('live-bible');
let hub: HubProcess;
let a: APIRequestContext;

test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  a = await hubApi(PORT);
});
test.afterAll(() => hub?.kill());

type State = { mode: string; live?: number; passage?: { title: string; index: number; slides: unknown[] } };
const state = async (): Promise<State> => (await (await a.get('live')).json()).state;
const passage = async () => (await state()).passage?.title;
const part = async () => (await state()).passage?.index;
let n = 0;
const event = (e: object) => a.post('live/events', { data: { id: `bible-${++n}`, event: e } });

/** How often the NIV was asked for a passage; `down`: it does not answer. */
async function withNiv(page: Page): Promise<{ asked: number; down: boolean }> {
  const niv = { asked: 0, down: false };
  const own = await (await a.get('bible')).json();
  own.configured = { esv: false, apiBible: true };
  own.translations.unshift({ id: 'NIV', name: 'New International Version', by: 'apiBible' });
  await page.route('**/api/v1/bible', (r) => r.fulfill({ json: own }));
  await page.route(/bible\/passage\?.*translation=NIV/, (r) => {
    niv.asked++;
    if (niv.down)
      return r.fulfill({
        status: 502,
        json: { error: { code: 'bible_down', message: 'api.bible did not answer.' } },
      });
    return r.fulfill({
      json: {
        translation: 'NIV',
        reference: 'Romans 8:28-39',
        provider: 'api.bible',
        copyright: 'A copyright line',
        verses: Array.from({ length: 12 }, (_, i) => ({
          chapter: 8,
          verse: 28 + i,
          text: `Made up words of verse ${28 + i}, long enough that not all of them are on one slide together.`,
        })),
      },
    });
  });
  return niv;
}

/** Booth with a song on the screens, its second slide up. */
async function booth(context: BrowserContext, screens = false) {
  await event({ k: 'endService', at: Date.now() });
  const song = await (await a.post('import/songselect', { data: { text: SONG } })).json();
  const pl = await (
    await a.post('playlists', {
      data: { name: 'Sunday', items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }] },
    })
  ).json();
  const page = await context.newPage();
  const niv = await withNiv(page);
  await login(page, `http://op.localhost:${PORT}`);
  await event({ k: 'goLive', playlistId: pl.id });
  await event({ k: 'go', cueIndex: 1, at: Date.now() });
  const out = screens ? (await launchOutputs(page, context, 1))[0] : undefined;
  await page.bringToFront();
  await expect(page.locator('[data-bible]')).toBeEnabled();
  return { page, niv, out };
}
const title = (page: Page) => page.locator('[data-bible-title]');
const hint = (page: Page) => page.locator('[data-bible-hint]');
const middle = (page: Page) => page.locator('.bible-card.middle');
const nameOf = (page: Page) => middle(page).getAttribute('data-bible-card');

test('typed, looked at, taken in the church’s translation and shown; then the slide is back', async ({
  context,
}) => {
  const outs = (await (await a.get('settings/outputs')).json()) as { hostIndex: number; kind: string }[];
  await a.put('settings/outputs', {
    data: outs.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex === 1 })),
  });
  const { page, niv, out } = await booth(context, true);
  await shows(out!, 1);
  await page.keyboard.press('F6');
  await expect(page.locator('[data-bible-typed]')).toBeFocused();
  await page.keyboard.type('rom 8 28-39 niv');
  await expect(title(page)).toHaveText('Romans 8:28–39 (WEB-P preview)');
  await expect(hint(page)).toContainText('Click a card to go live in the NIV');
  // Typing asks nobody and shows nobody.
  expect([niv.asked, await passage()]).toEqual([0, undefined]);
  await page.keyboard.press('Tab');
  await expect(title(page)).toHaveText('Romans 8:28–39 (NIV)');
  expect([niv.asked, await passage()]).toEqual([1, undefined]);
  await page.keyboard.press('Enter');
  await expect.poll(passage).toBe('Romans 8:28–39 (NIV)');
  await expect(hint(page)).toContainText('On air');
  await shows(out!, 0);

  // Next turns its parts and stays at the last one, also from the keys while the window is open.
  const last = (await state()).passage!.slides.length - 1;
  for (let i = 0; i < last + 2; i++) {
    await page.keyboard.press('Space');
    await expect.poll(part).toBe(Math.min(i + 1, last));
  }
  await expect(page.locator('.bible-card.air.middle')).toHaveCount(1);
  expect((await state()).live).toBe(1);

  await page.locator('[data-bible="on"]').click();
  await expect.poll(passage).toBeUndefined();
  await expect(page.locator('.dialog')).toHaveCount(0);
  await shows(out!, 1);
});

test('looking through the parts never changes the screens: buttons, arrows, a drag; a click does', async ({
  context,
}) => {
  const { page } = await booth(context);
  await page.locator('[data-bible]').click();
  await page.keyboard.type('rom 8 28-39 web');
  await expect(title(page)).toHaveText('Romans 8:28–39 (WEB-P)');
  await page.keyboard.press('Enter');
  await expect.poll(part).toBe(0);
  const first = await nameOf(page);

  await page.getByRole('button', { name: 'Look at the next part' }).click();
  await expect.poll(() => nameOf(page)).not.toBe(first);
  const second = await nameOf(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => nameOf(page)).not.toBe(second);
  const third = await nameOf(page);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => nameOf(page)).toBe(second);

  const box = (await middle(page).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 5 });
  await page.mouse.move(x - 240, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => nameOf(page)).toBe(third);
  // It has come to rest there.
  await expect
    .poll(async () => {
      const t = (await page.locator('[data-bible-track]').boundingBox())!;
      const c = (await middle(page).boundingBox())!;
      return Math.abs(c.x + c.width / 2 - (t.x + t.width / 2));
    })
    .toBeLessThan(3);
  expect(await part()).toBe(0);
  await expect(page.locator('.bible-card.air')).toHaveAttribute('data-bible-card', first!);

  await middle(page).click();
  await expect.poll(part).toBe(2);
});

test('the last one is there again in the same service, its words chosen to be written over', async ({
  context,
}) => {
  const { page } = await booth(context);
  await page.locator('[data-bible]').click();
  await page.keyboard.type('rom 8 28-39 web');
  await expect(title(page)).toHaveText('Romans 8:28–39 (WEB-P)');
  await page.keyboard.press('Enter');
  await expect.poll(part).toBe(0);
  await page.keyboard.press('Space');
  await expect.poll(part).toBe(1);
  const was = await nameOf(page);
  await page.keyboard.press('Escape');
  await expect.poll(passage).toBeUndefined();

  // Also when the page was loaded again.
  // A window that closed takes its step out of the browser's history a moment later, which would stop a reload.
  await expect(() => page.reload()).toPass();
  await expect(page.locator('[data-bible]')).toBeEnabled({ timeout: 20_000 });
  await page.locator('[data-bible]').click();
  await expect(title(page)).toHaveText('Romans 8:28–39 (WEB-P)');
  await expect.poll(() => nameOf(page)).toBe(was);
  expect(await passage()).toBeUndefined();
  await page.keyboard.type('john 3:16');
  await expect(page.locator('[data-bible-typed]')).toHaveValue('john 3:16');
  await expect(title(page)).toContainText('John 3:16');
  await page.keyboard.press('Escape');

  await event({ k: 'endService', at: Date.now() });
  await booth(context);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('ordo.bible.last'))).toBeNull();
});

test('a translation that does not answer leaves the screens alone and offers the WEB-P', async ({
  context,
}) => {
  const { page, niv } = await booth(context);
  niv.down = true;
  await page.locator('[data-bible]').click();
  await page.keyboard.type('rom 8 28-39 niv');
  await expect(title(page)).toHaveText('Romans 8:28–39 (WEB-P preview)');
  await page.keyboard.press('Enter');
  await expect(hint(page)).toContainText('api.bible did not answer.');
  expect(await passage()).toBeUndefined();
  await page.locator('[data-bible-web]').click();
  await expect.poll(passage).toBe('Romans 8:28–39 (WEB-P)');

  // In another translation while it is up: at the same verse.
  await page.keyboard.press('Space');
  await expect.poll(part).toBe(1);
  const air = page.locator('.bible-card.air');
  const verses = async () => (await air.getAttribute('data-bible-card'))!.split('–').map(Number);
  await expect.poll(async () => (await verses())[0]).toBeGreaterThan(28);
  const [verse] = await verses();
  niv.down = false;
  await page.locator('[data-bible-translation]').selectOption('NIV');
  await expect.poll(passage).toBe('Romans 8:28–39 (NIV)');
  await expect(title(page)).toHaveText('Romans 8:28–39 (NIV)');
  const [from, to] = await verses();
  expect(from).toBeLessThanOrEqual(verse!);
  expect(to ?? from).toBeGreaterThanOrEqual(verse!);
});

test('going to a slide takes it off, and Blank slide leaves no words', async ({ context }) => {
  const { page } = await booth(context);
  const put = async () => {
    await page.locator('[data-bible]').click();
    await page.locator('[data-bible-typed]').fill('john 3:16 web');
    await expect(title(page)).toHaveText('John 3:16 (WEB-P)');
    await page.keyboard.press('Enter');
    await expect.poll(passage).toBe('John 3:16 (WEB-P)');
  };
  await put();
  await event({ k: 'go', cueIndex: 0, at: Date.now() });
  await expect(page.locator('[data-bible="off"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await put();
  await page.locator('[data-blank-slide]').click();
  await expect.poll(passage).toBeUndefined();
  await expect(page.locator('[data-blank-state="blank"]')).toBeVisible();
});
