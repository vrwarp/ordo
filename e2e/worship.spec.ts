import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { chart, first, keyOn, live, openSong, pill, say, setKey } from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/**
 * The worship team's week (docs/prd/15) as far as Booth goes by itself, and the band's page beside it, on the Pages demo
 * at the size of an iPad. Each step and each failure has its number there (`W24.2`, `W24.b`). The other worship-*.spec.ts
 * do the rest on a hub; tools/worship/journeys.test.ts holds that none is forgotten.
 *
 * Needs `pnpm build && pnpm build:pages`; skipped without site/. `ORDO_SHOTS=<folder>` takes the pictures of the
 * walkthrough (tools/worship/walkthrough).
 */
const SITE = resolve('site');
const PORT = portOf('worship');
const BASE = `http://localhost:${PORT}/ordo/`;
const SHOTS = process.env.ORDO_SHOTS;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const IPAD = { width: 1180, height: 820 };
const BOOTH = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

/** Horatio Spafford, 1873; Philip Bliss, 1876. */
const WELL = `{title: It Is Well}
{author: Horatio Spafford}
{key: D}
{time: 4/4}
{tempo: 68}

{comment: Intro}
[D] | [A/C#] | [G] | [D]

{comment: Verse 1}
When [D]peace like a [G]river at[A]tendeth my [D]way
When [Bm]sorrows like [E]sea billows [A]roll

{comment: Chorus}
It is [D]well [A]with my [D]soul
It is [G]well, it is [D]well [A]with my [D]soul
`;

let server: Server;
test.beforeAll(async () => {
  if (!existsSync(join(SITE, 'hub-sw.js'))) return;
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', BASE);
    let path = join(SITE, decodeURIComponent(url.pathname.slice('/ordo/'.length)));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!url.pathname.startsWith('/ordo/') || !path.startsWith(SITE) || !existsSync(path)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));
closeContextsAfterEach(test);

/** One or more items of prd/15, done and checked. */
const step = (ids: string, what: string, run: () => Promise<void>) => test.step(`${ids} ${what}`, run);
const shot = async (page: Page, id: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/worship/${id}.jpg`, type: 'jpeg', quality: 82 });
};

/** The demo as someone finds it: the sample service, in a browser of its own. */
async function demo(browser: Browser, view: 'ipad' | 'phone' | 'booth' = 'ipad'): Promise<Page> {
  const size = { ipad: IPAD, phone: PHONE, booth: BOOTH }[view];
  const ctx = await browser.newContext({
    viewport: size,
    screen: size,
    hasTouch: view !== 'booth',
    isMobile: view === 'phone',
    deviceScaleFactor: SHOTS ? 1.5 : 1,
  });
  // What an iPad's and a phone's browser has not (touchdevice.ts does it for whole projects).
  if (view !== 'booth')
    await ctx.addInitScript(() => {
      delete (Navigator.prototype as { hid?: unknown }).hid;
      delete (window as { getScreenDetails?: unknown }).getScreenDetails;
      delete (Window.prototype as { getScreenDetails?: unknown }).getScreenDetails;
    });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(`${BASE}?hub=legacy`);
  await expect(page.getByText('Amazing Grace', { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  return page;
}
const go = (page: Page, where: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, where);
/** Songs of the plan that is open, in their order. */
const songs = (page: Page) =>
  page
    .locator('.pl-list .pl-item')
    .evaluateAll((rows) =>
      rows
        .map(
          (r) => /Holy, Holy, Holy|Amazing Grace|Come Thou Fount|It Is Well/.exec(r.textContent ?? '')?.[0],
        )
        .filter(Boolean),
    );
const chords = (page: Page, section: string) =>
  page
    .locator('[data-song-chart] section')
    .filter({ has: page.getByRole('heading', { name: section, exact: true }) })
    .locator('.song-chord')
    .evaluateAll((x) => x.map((c) => c.textContent?.trim()).filter(Boolean));
async function bringIn(page: Page, text = WELL) {
  await go(page, '/library/presentations');
  await page.getByRole('button', { name: 'New song' }).click();
  await page.getByRole('textbox', { name: 'Lyrics' }).fill(text);
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Save and edit' }).click();
  await page.waitForURL(/#\/edit\//);
}
/** The song's chart: on an iPad the editor opens on the canvas, and the chart is beside the script. */
async function openChart(page: Page) {
  await page
    .getByRole('button', { name: /script/i })
    .first()
    .click();
  await page.locator('[data-song-chart-open]').click();
}
async function copyPlan(page: Page) {
  await go(page, '/playlists');
  await page.getByRole('button', { name: 'Duplicate' }).first().click();
  await expect(page.locator('.pl-title-input')).toHaveValue(/copy/);
}
async function goLive(page: Page) {
  await go(page, '/live');
  await page.getByRole('button', { name: /^Go live with/ }).click();
  await expect(page.locator('[data-hub-status]').first()).toContainText('Demo · Live', { timeout: 20_000 });
}
/** What the stage page shows, after Booth has opened it. */
async function stagePage(page: Page): Promise<Page> {
  await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
  const find = () =>
    page
      .context()
      .pages()
      .find((p) => p.url().includes('/ordo/stage/'));
  await expect.poll(() => Boolean(find()), { timeout: 20_000 }).toBe(true);
  await page.bringToFront();
  return find()!;
}

test.describe('the worship team on the demo', () => {
  test.skip(!existsSync(join(SITE, 'hub-sw.js')), 'site/ is not built (pnpm build && pnpm build:pages)');
  test.setTimeout(90_000);

  test('W1 Choose Sunday’s songs', async ({ browser }) => {
    const page = await demo(browser);
    await step('W1.1', 'last week’s plan is copied to a new date', async () => {
      await copyPlan(page);
      await expect(page.locator('.pl-editor input[type=date]')).toHaveValue(/^\d{4}-\d\d-\d\d$/);
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      expect(await songs(page)).toEqual(['Holy, Holy, Holy', 'Amazing Grace', 'Come Thou Fount']);
      // On an iPad the list is there to touch, and not squeezed away by what stands below it.
      await expect(page.locator('.pl-item', { hasText: 'Amazing Grace' })).toBeInViewport({ ratio: 1 });
      await shot(page, 'W1.1');
    });
    await step('W1.e', 'the date stands at the top of the plan', async () => {
      await expect(page.locator('.pl-editor input[type=date]')).toBeInViewport();
      await shot(page, 'W1.e');
    });
    await step('W1.2', 'a song is found by a word of its title, and added', async () => {
      await page.getByRole('button', { name: 'Add to playlist' }).first().click();
      await page.getByPlaceholder('Search title, lyrics').fill('grace');
      await expect(page.getByRole('button', { name: 'Add Amazing Grace' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add Holy, Holy, Holy' })).toHaveCount(0);
      await shot(page, 'W1.2');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    });
    await step('W1.3', 'the songs are put into order', async () => {
      await page
        .locator('.pl-item', { hasText: 'Amazing Grace' })
        .getByRole('button', { name: 'Move up' })
        .click();
      await expect.poll(() => songs(page)).toEqual(['Amazing Grace', 'Holy, Holy, Holy', 'Come Thou Fount']);
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await shot(page, 'W1.3');
    });
  });

  test('W2 Bring in a song we do not have', async ({ browser }) => {
    const page = await demo(browser);
    const preview = page.locator('[data-song-preview]');
    await step('W2.1 W2.2', 'a pasted chart shows its chords and its slides before it is saved', async () => {
      await bringIn(page);
      await expect(page.getByLabel('Title', { exact: true })).toHaveAttribute('placeholder', 'It Is Well');
      expect(
        await preview.locator('.song-chord').evaluateAll((x) => x.map((c) => c.textContent).join(' ')),
      ).toContain('A/C#');
      await expect(preview).toContainText('Arrangement: Intro · Verse 1 · Chorus');
      await shot(page, 'W2.2');
    });
    await step('W2.3', 'what was read wrong is corrected in the text, and the preview follows', async () => {
      await page.getByRole('textbox', { name: 'Lyrics' }).fill(WELL.replace('[Bm]', '[Bm7]'));
      await expect(preview.locator('.song-chord', { hasText: 'Bm7' })).toBeVisible();
      await shot(page, 'W2.3');
    });
    await step('W2.g', 'a chord that cannot be read stays in its place, and is named', async () => {
      await page.getByRole('textbox', { name: 'Lyrics' }).fill(WELL.replace('[Bm]', '[Hx7]'));
      await expect(preview).toContainText('Hx7');
      await shot(page, 'W2.g');
    });
    await step('W2.i', 'with no key given it asks, with a guess', async () => {
      await page.getByRole('textbox', { name: 'Lyrics' }).fill(WELL.replace('{key: D}\n', ''));
      await expect(preview.locator('[data-key-guess] select')).toHaveValue('D');
      await shot(page, 'W2.i');
    });
    await step('W2.c', 'words without chords are called that', async () => {
      await page.getByRole('textbox', { name: 'Lyrics' }).fill('Verse 1\nWhen peace like a river');
      await expect(page.locator('[data-words-only]')).toBeVisible();
      await shot(page, 'W2.c');
    });
    await step('W2.k', 'what is no song cannot be saved', async () => {
      await page.getByRole('textbox', { name: 'Lyrics' }).fill('');
      await expect(page.getByRole('button', { name: 'Save and edit' })).toBeDisabled();
      await shot(page, 'W2.k');
      await page.keyboard.press('Escape');
      await expect(page.getByText('It Is Well', { exact: true })).toHaveCount(0);
    });
  });

  test('W3 Get the chart right', async ({ browser }) => {
    const page = await demo(browser);
    await bringIn(page);
    await save(page);
    await openChart(page);
    const chart = page.getByRole('dialog');
    await step('W3.2', 'the intro is for the band: bars, and no words', async () => {
      expect(await chords(page, 'Intro')).toEqual(['D', 'A/C#', 'G', 'D']);
      await shot(page, 'W3.2');
    });
    await step('W3.b', 'the chart has whole lines, whatever the slides do', async () => {
      await expect(page.locator('[data-song-chart] .song-line', { hasText: 'sorrows' })).toHaveCount(1);
      await shot(page, 'W3.b');
    });
    await step('W3.4', 'she sees it as each will: capo, numbers', async () => {
      await chart.getByLabel('Capo').selectOption('2');
      expect(await chords(page, 'Intro')).toEqual(['C', 'G/B', 'F', 'C']);
      await shot(page, 'W3.4');
      await chart.getByLabel('Capo').selectOption('0');
      await chart.getByLabel('Chords as').selectOption('numbers');
      expect(await chords(page, 'Intro')).toEqual(['1', '5/7', '4', '1']);
      await shot(page, 'W3.4-numbers');
      await page.keyboard.press('Escape');
    });
    await step('W3.c', 'the intro has no slide', async () => {
      const song = await page.evaluate(async () => {
        type P = { title: string; sections: { label: string; slides: unknown[] }[] };
        const all = (await (await fetch('api/v1/presentations')).json()) as P[];
        return all.find((p) => p.title === 'It Is Well')!.sections.map((s) => [s.label, s.slides.length]);
      });
      expect(song).toEqual([
        ['Intro', 0],
        ['Verse 1', 1],
        ['Chorus', 1],
      ]);
      await shot(page, 'W3.c');
    });
  });

  test('W4 Set the key, order and notes for Sunday', async ({ browser }) => {
    const page = await demo(browser);
    await step('W4.2', 'an order for this Sunday, and the song keeps its own', async () => {
      await copyPlan(page);
      await page.locator('.pl-item', { hasText: 'Amazing Grace' }).click();
      await page.getByRole('button', { name: 'Arrange', exact: true }).click();
      await page.getByRole('button', { name: '+C', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Remove Chorus' })).toHaveCount(2);
      await page.getByRole('button', { name: '+C', exact: true }).scrollIntoViewIfNeeded();
      await shot(page, 'W4.2');
      const own = await page.evaluate(async () => {
        type P = { title: string; arrangements: { sections: unknown[] }[]; sections: unknown[] };
        const all = (await (await fetch('api/v1/presentations')).json()) as P[];
        const p = all.find((x) => x.title === 'Amazing Grace')!;
        return p.sections.length;
      });
      expect(own).toBe(4);
    });
    await step('W4.e', 'chords are spelled as the key does, and both names are offered', async () => {
      await bringIn(page);
      await save(page);
      await openChart(page);
      const key = page.getByRole('dialog').getByLabel('Key');
      await key.selectOption('Gb');
      expect(await chords(page, 'Intro')).toEqual(['Gb', 'Db/F', 'Cb', 'Gb']);
      await key.selectOption('F#');
      expect(await chords(page, 'Intro')).toEqual(['F#', 'C#/E#', 'B', 'F#']);
      await shot(page, 'W4.e');
    });
  });

  test('W8 and W11 A musician reads the song on a phone', async ({ browser }) => {
    const page = await demo(browser, 'phone');
    const id = await page.evaluate(async (text) => {
      const r = await fetch('api/v1/import/songselect', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ordo': '1' },
        body: JSON.stringify({ text }),
      });
      return ((await r.json()) as { id: string }).id;
    }, WELL);
    await page.goto(`${BASE}?hub=legacy#/view/${id}`);
    await page.reload();
    await step('W11.2', 'the song opens with its chords', async () => {
      await page.getByRole('button', { name: 'Chords' }).click();
      expect(await chords(page, 'Intro')).toEqual(['D', 'A/C#', 'G', 'D']);
      await shot(page, 'W11.2');
    });
    await step('W8.3', 'she reads C with a capo where the room hears D', async () => {
      await page.getByLabel('Capo').selectOption('2');
      expect(await chords(page, 'Intro')).toEqual(['C', 'G/B', 'F', 'C']);
      await shot(page, 'W8.3');
    });
    await step('W8.1', 'and the bass reads numbers, a singer the words', async () => {
      await page.getByLabel('Capo').selectOption('0');
      await page.getByLabel('Chords as').selectOption('numbers');
      expect(await chords(page, 'Intro')).toEqual(['1', '5/7', '4', '1']);
      await shot(page, 'W8.1');
      await page.getByRole('button', { name: 'Words' }).click();
      await expect(page.locator('[data-song-chart]')).toHaveCount(0);
      await expect(page.getByText('When peace like a river attendeth my way').first()).toBeVisible();
    });
  });

  test('W22 W24 W25 W27 W28 The service, as far as Booth and the stage page go', async ({ browser }) => {
    const page = await demo(browser, 'booth');
    await goLive(page);
    await step('W22.0', 'a song is skipped and another order set while the service runs', async () => {
      await page.getByRole('button', { name: 'Arrange', exact: true }).nth(1).click();
      await page.getByRole('button', { name: '+C', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Remove Chorus' })).toHaveCount(2);
      await page.getByRole('button', { name: 'Skip', exact: true }).nth(1).click();
      await shot(page, 'W22.0');
      await page.getByRole('button', { name: 'Arrange', exact: true }).nth(1).click();
    });
    const stage = await stagePage(page);
    const says = (words: string) => expect(stage.locator('body')).toContainText(words, { timeout: 15_000 });
    const put = (name: RegExp) => page.getByRole('button', { name }).first().dblclick();
    await step('W24.2', 'the stage has the slide, and what comes next', async () => {
      await put(/^V1 1 Amazing grace/);
      await says('Amazing grace! How sweet the sound');
      await says('I once was lost');
      await stage.bringToFront();
      await shot(stage, 'W24.2');
      await page.bringToFront();
    });
    await step('W25.1', 'the band goes back to the chorus: one press, and the stage has it', async () => {
      await put(/^V2 1 'Twas/);
      await says('Twas grace that taught my heart to fear');
      await put(/^C 1 I once was lost/);
      await says('Was blind, but now I see');
      await shot(page, 'W25.1');
    });
    await step('W27.2', 'for a prayer the words go, and the band still has what comes next', async () => {
      const blank = page.locator('[data-blank-slide]');
      await blank.click();
      await expect(blank).toHaveAttribute('data-blank-state', 'blank');
      await expect(stage.locator('body')).not.toContainText('Was blind, but now I see', { timeout: 15_000 });
      await says('Twas grace that taught my heart to fear');
      await shot(page, 'W27.2');
    });
    await step('W28.2', 'a song nobody planned is found by its words, and is on', async () => {
      await page.getByRole('button', { name: /^Find a song or verse/ }).click();
      await page.getByPlaceholder('Words of a song, or John 3:16').fill('Ebenezer');
      await expect(page.getByRole('dialog')).toContainText('Come Thou Fount');
      await shot(page, 'W28.2');
      await page.getByRole('button', { name: 'Show it now' }).click();
      await says('Come, Thou Fount of every blessing');
    });
  });

  test('The band’s page on the demo: Booth goes on, and an iPad with it', async ({ browser }) => {
    const booth = await demo(browser, 'booth');
    const ipad = async (plays: string) => {
      const page = await booth.context().newPage();
      await page.setViewportSize(IPAD);
      page.setDefaultTimeout(10_000);
      await page.goto(`${BASE}band/?hub=legacy`);
      await page.getByRole('button', { name: plays, exact: true }).click();
      await expect(page.locator('.songs li', { hasText: 'Come Thou Fount' })).toBeVisible();
      return page;
    };
    const leah = await ipad('Guitar');
    await step('W7.1', 'the set, with the keys and the chords', async () => {
      await expect(leah.locator('.songs li', { hasText: 'Amazing Grace' }).locator('.k')).toContainText('G');
      await shot(leah, 'W7.1');
      await leah.locator('.songs button', { hasText: 'Amazing Grace' }).click();
      await expect(leah.locator('.chart')).toHaveAttribute('data-song', 'Amazing Grace');
    });
    await booth.bringToFront();
    await goLive(booth);
    await booth
      .getByRole('button', { name: /^V1 1 Amazing grace/ })
      .first()
      .dblclick();
    await step('W24.1', 'the booth goes on, and the chart with it', async () => {
      await expect(leah.locator('.fo')).toContainText('With the band', { timeout: 20_000 });
      await expect(leah.locator('.chart section.now')).toContainText('Verse 1');
      await booth
        .getByRole('button', { name: /^C 1 I once was lost/ })
        .first()
        .dblclick();
      await expect(leah.locator('.chart section.now')).toContainText('Chorus');
      await shot(leah, 'W24.1');
    });
  });
});

test('W5 and W9 Two people have the plan open', async ({ browser }) => {
  test.setTimeout(90_000);
  // On a hub: the demo's lives in one browser, and tells its other tabs nothing.
  const port = portOf('worship', 1);
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await hubApi(port);
    const items = [];
    for (const title of ['Holy, Holy, Holy', 'Amazing Grace', 'Come Thou Fount']) {
      const text = WELL.replace('It Is Well', title);
      const { id } = (await (await a.post('import/songselect', { data: { text } })).json()) as { id: string };
      items.push({ id: `item${items.length}`, kind: 'presentation', presentationId: id });
    }
    const r = await a.post('playlists', { data: { name: 'Sunday', serviceDate: '2099-01-04', items } });
    expect(r.ok(), await r.text()).toBe(true);
    const plan = ((await r.json()) as { id: string }).id;
    const open = async () => {
      const page = await (
        await browser.newContext({
          viewport: IPAD,
          screen: IPAD,
          hasTouch: true,
          deviceScaleFactor: SHOTS ? 1.5 : 1,
        })
      ).newPage();
      page.setDefaultTimeout(10_000);
      await login(page, `http://localhost:${port}`);
      await page.goto(`http://localhost:${port}/#/playlists/${plan}`);
      await expect.poll(() => songs(page)).toEqual(['Holy, Holy, Holy', 'Amazing Grace', 'Come Thou Fount']);
      return page;
    };
    const grace = await open();
    const leah = await open();
    await step('W5.0 W9.2', 'what one changes is on the other’s page, without a reload', async () => {
      await grace
        .locator('.pl-item', { hasText: 'Amazing Grace' })
        .getByRole('button', { name: 'Remove' })
        .click();
      await expect.poll(() => songs(leah)).toEqual(['Holy, Holy, Holy', 'Come Thou Fount']);
      await shot(leah, 'W9.2');
    });
  } finally {
    await hub.kill();
  }
});

test('W28 and W15 With a PIN alone everybody is "Somebody": a tablet knows its own words all the same', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const port = portOf('worship', 1);
  const url = `http://localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await hubApi(port);
    const items = [];
    for (const title of ['It Is Well', 'Amazing Grace', 'Come Thou Fount']) {
      const text = WELL.replace('It Is Well', title);
      const { id } = (await (await a.post('import/songselect', { data: { text } })).json()) as { id: string };
      if (title !== 'Come Thou Fount')
        items.push({ id: `item${items.length}`, kind: 'presentation', presentationId: id });
    }
    const r = await a.post('playlists', { data: { name: 'Sunday', serviceDate: '2099-01-04', items } });
    expect(r.ok(), await r.text()).toBe(true);
    const page = async (size: typeof IPAD, to: string) => {
      const touch = size === IPAD;
      const ctx = await browser.newContext({ viewport: size, screen: size, hasTouch: touch });
      // Else each says first that its screen goes dark.
      await ctx.addInitScript(() => {
        Object.defineProperty(navigator, 'wakeLock', {
          value: { request: async () => ({ release: async () => {}, addEventListener: () => {} }) },
        });
      });
      const p = await ctx.newPage();
      p.setDefaultTimeout(15_000);
      await login(p, url);
      if (to) await p.goto(url + to);
      return p;
    };
    const vic = await page(BOOTH, '');
    await live(vic, 'Sunday');
    await vic.getByRole('button', { name: 'Go live with this playlist', exact: true }).click();
    await first(vic, 'It Is Well');
    const ipad = async () => {
      const p = await page(IPAD, '/band/');
      await p.getByRole('button', { name: 'Guitar', exact: true }).click();
      await openSong(p, 'It Is Well');
      await expect(pill(p)).toContainText('With the band');
      return p;
    };
    const [grace, leah, jo] = [await ipad(), await ipad(), await ipad()];
    await step('W28.1', 'one sends the next song, and every other tablet says so', async () => {
      await grace.getByRole('button', { name: '☰ Set' }).click();
      await grace.getByRole('button', { name: 'Find any song' }).click();
      await grace.getByRole('searchbox').fill('Come Thou');
      await grace
        .locator('.checks li', { hasText: 'Come Thou Fount' })
        .getByRole('button', { name: 'Next, for everyone' })
        .click();
      for (const p of [leah, jo])
        await expect(say(p, 'next')).toContainText('Next: Come Thou Fount, in D. From Somebody.');
    });
    await step('W15.b', 'a new key waits for a touch on the others, and not where it was set', async () => {
      // A chart that has just been opened takes what comes at once.
      await jo.waitForTimeout(1600);
      await setKey(leah, 'A');
      await expect(keyOn(leah)).toHaveAttribute('data-key', 'A');
      await expect(say(jo, 'key')).toContainText('Now in A for everyone');
      await expect(keyOn(jo)).toHaveAttribute('data-key', 'D');
      await expect(say(leah, 'key')).toHaveCount(0);
      await say(jo, 'key').getByRole('button', { name: 'Show it' }).click();
      await expect(keyOn(jo)).toHaveAttribute('data-key', 'A');
    });
    await step(
      'W28.1',
      'whoever sent it is not told of it, also after the page is opened again',
      async () => {
        await grace.goto('about:blank');
        await grace.goto(`${url}/band/`);
        if (!(await chart(grace).isVisible())) await openSong(grace, 'It Is Well');
        await expect(pill(grace)).toContainText('With the band');
        await jo.waitForTimeout(500);
        await expect(say(grace, 'next')).toHaveCount(0);
        await expect(say(jo, 'next')).toBeVisible();
      },
    );
  } finally {
    await hub.kill();
  }
});
