import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/defaults.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, hubLive } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { auditTargets } from './touchaudit.ts';

closeContextsAfterEach(test);

/** Practice in Decks (prd/11 J10.1 to J10.6): one test for each journey. */
const PORT = portOf('decks-practice', 0);
const DECKS = `http://decks.localhost:${PORT}`;
/** The operate PIN reversed (ORDO_DEV_PIN). */
const EDIT_PIN = '018642';
const SHOTS = process.env.ORDO_SHOTS;
const MIN = 60_000;

const words = (id: string, text: string) => ({
  id: `t-${id}`,
  type: 'text',
  box: { x: 160, y: 380, w: 1600, h: 320, rotation: 0 },
  text,
  style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 130 },
  opacity: 1,
});
type Deck = {
  id: string;
  rev: number;
  sections: { slides: { id: string; durationMs?: number }[] }[];
};
async function talk(a: APIRequestContext): Promise<Deck> {
  const slide = (id: string, text: string, more = {}) => ({ id, objects: [words(id, text)], ...more });
  const r = await a.post('presentations', {
    data: {
      title: 'Youth night',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: 's',
          label: '',
          short: '',
          slides: [
            // It would move on after two seconds in a show.
            slide('one', 'Welcome', { notes: 'Wait until it is quiet.', durationMs: 2000 }),
            slide('two', 'The story', { notes: 'Read it slowly.' }),
            slide('spare', 'Only if there is time', { hidden: true }),
            slide('three', 'Go in peace'),
          ],
        },
      ],
      arrangements: [],
      archived: false,
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as Deck;
}

/** Decks on a tablet's screen, with a clock the test turns: a talk takes no longer than its clicks. */
async function speaker(browser: Browser, viewport = { width: 1180, height: 820 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  await page.clock.install();
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(card(page)).toBeVisible();
  return page;
}
const card = (page: Page) => page.locator('.deck-card', { hasText: 'Youth night' }).first();
const total = (page: Page) => page.locator('[data-practice-total]');
const up = (page: Page, id: string) =>
  expect(page.locator(`:is(.presenter-slide, .mp-slide-lg)[data-live-slide="${id}"]`)).toBeVisible();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const pass = (page: Page, ms: number) => page.clock.fastForward(ms);
const row = (page: Page, n: number) => page.locator(`[data-practice-row="${n}"]`);

async function opens(page: Page): Promise<void> {
  await card(page).getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Practice/ })).toBeVisible();
}
async function starts(page: Page, minutes?: string): Promise<void> {
  if (minutes !== undefined) await page.getByLabel(/^How long do you have/).fill(minutes);
  await button(page, 'Start').click();
  await up(page, 'one');
}
/** Every slide, for so long each. */
async function speaks(page: Page, one: number, two: number, three: number): Promise<void> {
  await pass(page, one);
  await page.keyboard.press('PageDown');
  await up(page, 'two');
  await pass(page, two);
  await page.keyboard.press('PageDown');
  await up(page, 'three');
  await pass(page, three);
}
async function ends(page: Page): Promise<void> {
  await button(page, 'End practice').click();
  await expect(page.locator('[data-practice-result]')).toBeVisible();
}
/** "03:05" or "1:03:05" in seconds: the test's own work takes a few. */
const seconds = async (l: ReturnType<Page['locator']>) => {
  const m = /(?:(\d+):)?(\d+):(\d\d)/.exec((await l.textContent()) ?? '');
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number.NaN;
};
async function about(l: ReturnType<Page['locator']>, s: number, off = 12): Promise<void> {
  await expect.poll(async () => Math.abs((await seconds(l)) - s)).toBeLessThanOrEqual(off);
}
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

let hub: HubProcess;
let a: APIRequestContext;
let deck: Deck;
test.beforeEach(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  a = await hubApi(PORT);
  deck = await talk(a);
});
test.afterEach(async () => {
  await hub.kill();
});
const saved = async () => {
  const all = (await (await a.get('presentations')).json()) as Deck[];
  return all.find((d) => d.id === deck.id)!;
};

test('J10.1 Fit my talk into the time I have', async ({ browser }) => {
  const page = await speaker(browser);
  const pages = page.context().pages().length;
  await opens(page);
  await page.getByLabel(/^How long do you have/).fill('soon');
  await expect(page.getByRole('alert')).toBeVisible();
  // The clock does not run while the speaker gets ready.
  await pass(page, 5 * MIN);
  await shot(page, 'J10.1-1');
  await starts(page, '5');
  await about(total(page), 0);
  await expect(page.locator('[data-practice]')).toContainText('Only you can see this');
  await expect(page.locator('.presenter-notes')).toContainText('Wait until it is quiet.');
  expect(page.context().pages()).toHaveLength(pages);
  await expect(page.locator('.show-here')).toHaveCount(0);

  // A slide with a time of its own waits for the speaker.
  await pass(page, MIN);
  await up(page, 'one');
  await about(page.locator('[data-practice-left]'), 4 * 60);
  await shot(page, 'J10.1-2');
  await speaks(page, MIN, 3 * MIN, MIN);
  await expect(page.locator('[data-practice-left]')).toContainText('over');
  await about(page.locator('[data-practice-left]'), 60);
  await shot(page, 'J10.1-3');
  await ends(page);
  await about(page.locator('[data-practice-result]'), 6 * 60);
  await expect(page.locator('[data-practice-off]')).toContainText('over your 5 minutes');
  // The next one begins with the same answer.
  await button(page, 'Practice again').click();
  await expect(page.getByLabel(/^How long do you have/)).toHaveValue('5');
});

test('J10.2 Find where the time goes', async ({ browser }) => {
  const page = await speaker(browser);
  await opens(page);
  await starts(page);
  await expect(page.locator('[data-practice-left]')).toHaveCount(0);
  await speaks(page, 30_000, 2 * MIN, 30_000);
  // Back to the story for another minute.
  await page.keyboard.press('PageUp');
  await up(page, 'two');
  await pass(page, MIN);
  await ends(page);
  await expect(page.locator('[data-practice-row]')).toHaveCount(3);
  await about(row(page, 1).locator('.time'), 30);
  await about(row(page, 2).locator('.time'), 3 * 60);
  // The number the editor gives it: the hidden one counts.
  await about(row(page, 4).locator('.time'), 30);
  await expect(page.locator('.practice-rows .longest')).toHaveAttribute('data-practice-row', '2');
  await expect(page.locator('[data-practice-missed]')).toHaveCount(0);
  await shot(page, 'J10.2-1');
  await page.getByRole('button', { name: 'Edit slide 2' }).click();
  await expect(page.getByLabel('Deck title')).toBeVisible();
  await expect(page.locator('.ed-slide-card').nth(1)).toHaveAttribute('aria-current', 'true');
});

test('J10.3 Get interrupted and carry on', async ({ browser }) => {
  const page = await speaker(browser);
  await opens(page);
  await starts(page, '25');
  await pass(page, MIN);
  await button(page, 'Pause').click();
  await expect(page.locator('.practice-clock .paused')).toBeVisible();
  // Looking through the slides costs nothing.
  await pass(page, 10 * MIN);
  await button(page, 'Next').click();
  await up(page, 'two');
  await pass(page, 10 * MIN);
  await about(total(page), 60);
  await shot(page, 'J10.3-1');
  await button(page, 'Resume').click();
  await pass(page, MIN);
  await about(total(page), 120);

  // The page is loaded again: the same slide, the time so far, paused.
  await page.reload();
  await up(page, 'two');
  await expect(button(page, 'Resume')).toBeVisible();
  await pass(page, 10 * MIN);
  await about(total(page), 120);
  await expect(page.locator('[data-practice-left]')).toContainText('left');

  // Another page of Decks, and back: it still runs.
  await button(page, 'Resume').click();
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await pass(page, MIN);
  await page.locator('[data-show-chip]').click();
  await up(page, 'two');
  await about(total(page), 180, 20);

  await button(page, 'Start over').click();
  await up(page, 'one');
  await about(total(page), 0);
  await pass(page, MIN);
  await ends(page);
  await expect(page.locator('[data-practice-row]')).toHaveCount(1);
  await expect(page.locator('[data-practice-missed]')).toHaveText('2 slides were not shown.');
});

test('J10.3 in a narrow window too: paused is seen, a reload loses nothing, and all of it fits', async ({
  browser,
}) => {
  const page = await speaker(browser, { width: 744, height: 992 });
  await opens(page);
  await starts(page, '5');
  await expect(page.locator('[data-mobile-presenter]')).toBeVisible();
  const paused = page.locator('.m-presenter .paused');
  const left = page.locator('[data-practice-left]');
  const dock = async () => (await button(page, 'Next').boundingBox())!.y;
  const y = await dock();
  await expect(paused).toHaveCount(0);
  await pass(page, MIN);
  await about(total(page), 60);
  await about(left, 4 * 60);

  // The page is loaded again: the same slide and the time so far. It says that it is paused, and the clock stands.
  await page.reload();
  await up(page, 'one');
  await expect(paused).toHaveText('Paused');
  expect(await dock()).toBe(y);
  await pass(page, 10 * MIN);
  await about(total(page), 60);
  await shot(page, 'J10.3-narrow');

  await button(page, 'Resume').click();
  await expect(paused).toHaveCount(0);
  await pass(page, MIN);
  await button(page, 'Next').click();
  await up(page, 'two');
  await pass(page, 65 * MIN);
  await about(page.locator('[data-practice-slide]'), 65 * 60);
  await expect(left).toContainText('over');

  // Long times on the smallest phones, running and paused.
  for (const name of ['Pause', 'Resume']) {
    for (const width of [320, 360, 744]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(button(page, name)).toBeInViewport({ ratio: 0.99 });
      await expect(button(page, 'Start over')).toBeInViewport({ ratio: 0.99 });
      await expect(button(page, 'Next')).toBeInViewport({ ratio: 0.99 });
      expect(await auditTargets(page, `practice at ${width}`, '.mp-practice', [])).toEqual([]);
      const cut = await page
        .locator('.mp-top, .mp-clock, .mp-practice, .mp-practice-times')
        .evaluateAll((all) =>
          all
            .filter((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)
            .map((e) => e.className),
        );
      expect(cut, `cut off at ${width}`).toEqual([]);
    }
    await button(page, name).click();
  }

  await page.setViewportSize({ width: 744, height: 992 });
  const clock = await seconds(total(page));
  await ends(page);
  await about(page.locator('[data-practice-result]'), clock);
  await expect(page.locator('[data-practice-row]')).toHaveCount(2);
  await about(row(page, 1).locator('.time'), 2 * 60);
  await about(row(page, 2).locator('.time'), 65 * 60, 20);
  await expect(page.locator('[data-practice-missed]')).toHaveText('1 slide was not shown.');
});

test('J10.4 Do better than last time', async ({ browser }) => {
  const page = await speaker(browser);
  await opens(page);
  await expect(page.locator('[data-last-practice]')).toHaveCount(0);
  await starts(page);
  await speaks(page, MIN, 3 * MIN, MIN);
  await ends(page);
  await expect(page.locator('[data-practice-than]')).toHaveCount(0);

  // A run that stops early is not what the next one is compared with.
  await button(page, 'Practice again').click();
  await about(page.locator('[data-last-practice]'), 5 * 60);
  await starts(page);
  await pass(page, 20_000);
  await ends(page);
  await expect(page.locator('[data-practice-than]')).toHaveCount(0);

  await button(page, 'Practice again').click();
  await about(page.locator('[data-last-practice]'), 5 * 60);
  await shot(page, 'J10.4-1');
  await starts(page);
  await speaks(page, MIN, MIN, MIN);
  await ends(page);
  await expect(page.locator('[data-practice-than]')).toContainText('shorter than last time');
  await about(page.locator('[data-practice-than]'), 120, 20);
  await shot(page, 'J10.4-2');
});

test('J10.5 Make the deck run at my pace', async ({ browser }) => {
  const page = await speaker(browser);
  await opens(page);
  await starts(page);
  await pass(page, 30_000);
  await page.keyboard.press('PageDown');
  await up(page, 'two');
  await pass(page, 45_000);
  await ends(page);
  const times = async () => (await saved()).sections.flatMap((s) => s.slides.map((x) => x.durationMs));
  const use = page.getByRole('button', { name: /^Use these times/ }).first();
  // Asked first: a no changes nothing.
  await use.click();
  await expect(page.getByRole('dialog')).toContainText('move on by themselves');
  await shot(page, 'J10.5-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(await times()).toEqual([2000, undefined, undefined, undefined]);
  await use.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use these times' }).click();
  await expect.poll(async () => (await saved()).rev).toBe(deck.rev + 1);
  const [one, two, spare, three] = await times();
  expect(Math.abs(one! - 30_000)).toBeLessThanOrEqual(12_000);
  expect(Math.abs(two! - 45_000)).toBeLessThanOrEqual(12_000);
  expect([spare, three]).toEqual([undefined, undefined]);
});

test('J10.6 Practice while church is going on, and without the internet', async ({ browser }) => {
  // The same deck is on at the venue, on its first slide.
  const list = await a.post('playlists', {
    data: { name: 'Sunday', items: [{ id: 'i1', kind: 'presentation', presentationId: deck.id }] },
  });
  const { id: playlistId } = (await list.json()) as { id: string };
  const live = async (event: object) => {
    const r = await a.post('live/events', { data: { id: JSON.stringify(event), event } });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await live({ k: 'goLive', playlistId });
  await live({ k: 'go', cueIndex: 0, at: Date.now() });
  const state = async () => JSON.stringify(await (await a.get('live')).json());
  await expect.poll(() => hubLive(a)).toBe(0);
  const before = await state();
  const page = await speaker(browser);
  await opens(page);
  await starts(page, '5');
  await speaks(page, MIN, MIN, MIN);
  await ends(page);
  expect(await state()).toBe(before);
  expect((await saved()).rev).toBe(deck.rev);

  // The hub goes away: the deck is still here, and so is practice.
  await button(page, 'Practice again').click();
  await hub.kill();
  await starts(page);
  await speaks(page, MIN, MIN, MIN);
  await ends(page);
  await about(page.locator('[data-practice-result]'), 180);
});

test('a look at Practice keeps Undo and the open text box, until somebody else changes the deck', async ({
  browser,
}) => {
  const page = await speaker(browser, { width: 1440, height: 900 });
  await page.goto(`${DECKS}/#/edit/${deck.id}`);
  const canvas = page.locator('.canvasbox [data-stage-box]').first();
  await expect(canvas).toBeVisible();
  const typing = page.getByTestId('ordo-inline-canvas-editor');
  const field = page.locator('#ordo-text-editor');
  const undo = button(page, 'Undo');
  // The slide is there before it may be changed: the deck is asked for first.
  await expect(async () => {
    const b = (await canvas.boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
    await expect(typing).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await expect(field).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' again');
  await expect(field).toHaveValue('Welcome again');
  await expect.poll(async () => (await saved()).rev).toBe(deck.rev + 1);
  await expect(button(page, 'Saved')).toBeVisible();

  // To Practice, and back with its button until the hub's answer about the deck has arrived.
  const visit = async () => {
    await button(page, 'Where to present').click();
    await page.getByRole('menuitem', { name: 'Practice', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^Practice/ })).toBeVisible();
  };
  const back = async () => {
    const answer = page.waitForResponse(
      (r) =>
        r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(`/presentations/${deck.id}`),
    );
    await page.getByRole('link', { name: 'Back to the deck' }).click();
    await (await answer).finished();
    await expect(canvas).toBeVisible();
  };
  await visit();
  await back();
  await expect(undo).toBeEnabled();
  await expect(typing).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.insertText('!');
  await expect(field).toHaveValue('Welcome again!');
  await undo.click();
  await undo.click();
  await expect(field).toHaveValue('Welcome');
  await expect.poll(async () => JSON.stringify(await saved())).toContain('"Welcome"');
  await expect(button(page, 'Saved')).toBeVisible();

  // Somebody else saves it meanwhile: theirs is what the speaker comes back to.
  await visit();
  const now = await (await a.get(`presentations/${deck.id}`)).json();
  now.sections[0].slides[0].objects[0].text = 'Placeholder title';
  const put = await a.put(`presentations/${deck.id}`, { data: now });
  expect(put.ok(), await put.text()).toBe(true);
  await back();
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.stringify((window as unknown as { __ordo: { editor(): unknown } }).__ordo.editor()),
      ),
    )
    .toContain('Placeholder title');
});

test('on a tablet every control can be hit, upright and sideways', async ({ browser }) => {
  const page = await speaker(browser, { width: 820, height: 1180 });
  await opens(page);
  await starts(page, '5');
  for (const [width, height] of [
    [820, 1180],
    [1180, 820],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(button(page, 'Pause')).toBeInViewport();
    await expect(button(page, 'Next')).toBeInViewport();
    expect(await auditTargets(page, 'practice', '.practice-clock', [])).toEqual([]);
  }
});

test('the next slide is whole and no larger than the one that is on, upright and sideways', async ({
  browser,
}) => {
  const page = await speaker(browser, { width: 820, height: 992 });
  await opens(page);
  await starts(page);
  const now = page.locator('.presenter-slide[data-live-slide="one"]');
  const next = page.locator('.presenter-coming [data-next-slide="two"]');
  const picture = next.getByRole('img', { name: 'The next slide' });
  await expect(picture).toBeVisible();
  for (const [width, height] of [
    [820, 992],
    [820, 1180],
    [1180, 820],
    [1133, 670],
  ] as const) {
    await page.setViewportSize({ width, height });
    const at = `${width}x${height}`;
    // What is cut off is cut by the row, so the picture is measured against it.
    const row = (await page.locator('.presenter-coming > div').boundingBox())!;
    const on = (await now.boundingBox())!;
    for (const [what, box] of [
      ['the next slide', (await next.boundingBox())!],
      ['its picture', (await picture.boundingBox())!],
    ] as const) {
      expect(box.width, `${at}: ${what} can be read`).toBeGreaterThan(150);
      expect(box.x, `${at}: ${what}, left`).toBeGreaterThanOrEqual(row.x - 1);
      expect(box.x + box.width, `${at}: ${what}, right`).toBeLessThanOrEqual(row.x + row.width + 1);
      expect(box.y + box.height, `${at}: ${what}, bottom`).toBeLessThanOrEqual(row.y + row.height + 1);
      expect(box.width, `${at}: ${what} beside the one that is on`).toBeLessThanOrEqual(on.width + 1);
      expect(Math.abs(box.width / box.height - 16 / 9), `${at}: the shape of ${what}`).toBeLessThan(0.03);
    }
  }
  await shot(page, 'next-slide');
});
