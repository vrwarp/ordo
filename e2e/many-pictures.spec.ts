import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { Presentation, Slide, SlideObject } from '../packages/domain/src/index.ts';
import { closeContextsAfterEach } from './contexts.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng, type Pixels } from './png.ts';
import { portOf } from './ports.ts';
import {
  apiJson,
  at,
  cacheReady,
  capture,
  liteHub,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
} from './pptxlive.ts';

/**
 * A slide with more images than a screen draws at once (16), made in the editor (design/29 §1.14): every image is on
 * the screens whether or not a computer has made the slide's picture.
 * - (A) Decks takes the 17th to 20th image by paste, the save gives the slide its pre-render record, and an effect on
 *   it is refused;
 * - (B) without its picture, on a jump to a slide that nothing has prepared: the topmost images, the ones just added,
 *   at once, and those below them a moment later;
 * - (C) with the picture that Booth makes: all at once; the line before Go live says which of the two it is;
 * - (D) the slide list and print show every image (the thumbnail worker, which draws all but the screens).
 */
const PORT = portOf('many-pictures');
const DECKS = `http://decks.localhost:${PORT}`;
const OUT = 'test-results/many-pictures';
const N = 20;
const colour = (i: number): [number, number, number] => [
  40 + ((i * 53) % 200),
  40 + ((i * 97) % 200),
  40 + ((i * 151) % 200),
];
const cell = (i: number) => ({
  x: 10 + (i % 10) * 190,
  y: 10 + Math.floor(i / 10) * 180,
  w: 180,
  h: 170,
  rotation: 0,
});
/** Which images a capture shows, by the colour in the middle of their place: '1' or '0' each. */
const shows = (img: Pixels): string =>
  Array.from({ length: N }, (_, i) => {
    const b = cell(i);
    const c = at(img, [b.x + b.w / 2, b.y + b.h / 2]);
    return colour(i).every((v, k) => Math.abs(v - c[k]!) <= 12) ? '1' : '0';
  }).join('');
const ALL = '1'.repeat(N);

const words = (id: string): Slide =>
  ({
    id,
    objects: [
      {
        id: `${id}-t`,
        type: 'text',
        box: { x: 200, y: 800, w: 1500, h: 160, rotation: 0 },
        text: id,
        style: {
          fontFamily: 'Inter',
          fontSizePx: 90,
          fontWeight: 700,
          fontStyle: 'normal',
          color: { r: 255, g: 255, b: 255, a: 1 },
          align: 'center',
          valign: 'middle',
          lineHeight: 1.1,
          letterSpacing: 0,
          padding: 0,
          transform: 'none',
        },
        opacity: 1,
      },
    ],
  }) as Slide;

let hub: HubProcess;
let a: APIRequestContext;
let deckId = '';
let audience: OutputRec;
const deck = () => apiJson<Presentation>(a, `presentations/${deckId}`);
const many = (p: Presentation) => p.sections[0]!.slides.find((s) => s.id === 'many')!;

/** A PNG of one colour, made by a page. */
const png = (page: Page, i: number) =>
  page.evaluate(async (c) => {
    const k = new OffscreenCanvas(360, 340);
    const x = k.getContext('2d')!;
    x.fillStyle = `rgb(${c})`;
    x.fillRect(0, 0, 360, 340);
    const b = new Uint8Array(await (await k.convertToBlob()).arrayBuffer());
    return btoa(String.fromCharCode(...b));
  }, colour(i));

test.describe.configure({ mode: 'serial' });
closeContextsAfterEach(test);

test.beforeAll(async ({ browser }) => {
  hub = await liteHub(PORT, 'on');
  a = await hubApi(PORT);
  const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
  audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
  await apiJson(a, 'settings/outputs', { put: outs.map((o) => ({ ...o, enabled: o.id === audience.id })) });
  const page = await browser.newPage();
  const objects: SlideObject[] = [];
  for (let i = 0; i < 16; i++) {
    const r = await a.post('media', {
      multipart: {
        file: { name: `p${i}.png`, mimeType: 'image/png', buffer: Buffer.from(await png(page, i), 'base64') },
        isBackground: 'false',
      },
    });
    const m = (await r.json()) as { id: string } | { id: string }[];
    const mediaId = (Array.isArray(m) ? m[0]! : m).id;
    await expect
      .poll(async () => (await apiJson<{ state: string }>(a, `media/${mediaId}`)).state, { timeout: 30_000 })
      .toBe('ready');
    objects.push({
      id: `i${i}`,
      type: 'image',
      mediaId,
      box: cell(i),
      fit: 'stretch',
      opacity: 1,
      radius: 0,
    });
  }
  await page.close();
  const p = await apiJson<Presentation>(a, 'presentations', {
    post: {
      title: 'Many images',
      kind: 'slides',
      meta: { tags: [] },
      archived: false,
      source: { kind: 'manual' },
      sections: [
        {
          id: 'sec',
          label: 'Slides',
          short: 'S',
          slides: [words('one'), words('two'), words('three'), { id: 'many', objects }, words('last')],
        },
      ],
      arrangements: [],
    },
  });
  deckId = p.id;
  expect(many(p).prerender).toBeUndefined();
});

test.afterAll(() => {
  hub?.kill();
});

async function openDecks(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Ann'));
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill('018642');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('searchbox', { name: 'Search decks' }).waitFor();
  await page.goto(`${DECKS}/${hash}`);
  // All five drawn: the slide is the fourth of them.
  await expect(page.locator('img[src^="blob:"]')).toHaveCount(5, { timeout: 60_000 });
}

/** What a picture on the page shows, at the slide's size. */
const pictureOf = async (page: Page, nth: number): Promise<Pixels> => {
  const b64 = await page
    .locator('img[src^="blob:"]')
    .nth(nth)
    .evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 1920;
      c.height = 1080;
      c.getContext('2d')!.drawImage(img, 0, 0, 1920, 1080);
      return c.toDataURL('image/png').split(',')[1]!;
    });
  return decodePng(Buffer.from(b64, 'base64'));
};

const toLive = async (): Promise<string[]> => {
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: `Many ${Date.now()}`, items: [{ id: 'i1', kind: 'presentation', presentationId: deckId }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  const { state } = await apiJson<{ state: { resolved: { degraded?: { reason: string }[] } } }>(a, 'live');
  return (state.resolved.degraded ?? []).map((d) => d.reason);
};

test('(A) Decks takes a 17th image and more, the save gives the slide its record, and effects are refused', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  await openDecks(page, `#/edit/${deckId}`);
  await page.locator('img[src^="blob:"]').nth(3).click();
  for (let i = 16; i < N; i++) {
    await page.evaluate(
      async (b64) => {
        const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': new Blob([u], { type: 'image/png' }) }),
        ]);
      },
      await png(page, i),
    );
    await page.keyboard.press('Control+v');
    await expect.poll(async () => many(await deck()).objects.length, { timeout: 30_000 }).toBe(i + 1);
  }
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(many(await deck()).prerender).toEqual({ why: ['count'], live: [] });

  // Effects would not play on it: refused, with the reason.
  const click = async (x: number, y: number) => {
    const stage = (await page.locator('.konvajs-content').first().boundingBox())!;
    await page.mouse.click(stage.x + stage.width * x, stage.y + stage.height * y);
  };
  // Beside everything, for the slide's own commands; then the image pasted last, in the middle.
  await click(0.05, 0.95);
  await page.getByRole('button', { name: 'Motion', exact: true }).click();
  await page.waitForTimeout(500);
  await click(0.5, 0.5);
  await page.getByRole('button', { name: 'Add for what is selected' }).click();
  await expect(page.locator('.toast')).toContainText('more than 16 images');
  await ctx.close();

  // Where the pasted ones went does not matter here: in the grid, each can be told from the others.
  const p = await deck();
  const slides = p.sections[0]!.slides.map((s) =>
    s.id === 'many'
      ? { ...s, objects: s.objects.map((o, i) => ({ ...o, box: cell(i), fit: 'stretch' })) }
      : s,
  );
  await apiJson(a, `presentations/${deckId}`, {
    put: { ...p, sections: [{ ...p.sections[0]!, slides }] },
  });
});

test('(B) without its picture every image comes, the topmost at once', async ({ context }) => {
  expect(await toLive()).toEqual([expect.stringContaining('1 slide of "Many images" has no image yet')]);
  await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
  // Nothing is made ahead, and each step of the part below takes its time: the moment between is there to be seen.
  const w = await roleWindow(
    context,
    PORT,
    audience,
    { width: 1920, height: 1080 },
    'test=1&renderer=2d&warm=off&unitTurnMs=500',
  );
  await cacheReady(w);
  await settledOn(w, 0);
  await liveEvent(a, { k: 'go', cueIndex: 3, at: Date.now() + 33 });
  const seen: string[] = [];
  await expect
    .poll(
      async () => {
        const s = shows(await capture(w, `${OUT}/late.png`));
        if (s !== seen.at(-1)) seen.push(s);
        return s;
      },
      { timeout: 60_000, intervals: [50] },
    )
    .toBe(ALL);
  // Seen before that: the 16 on top, the pasted ones among them, without the four below.
  expect(seen, seen.join('\n')).toContain('0000' + '1'.repeat(16));
  await w.close();
  await liveEvent(a, { k: 'endService', at: Date.now() });
});

test('(C) with the picture Booth makes, the screen draws that', async ({ context }) => {
  test.setTimeout(240_000);
  const booth = await context.newPage();
  await booth.goto(
    `http://op.localhost:${PORT}/?test=1&bakeTimings=start:0,settle:500,gap:0,resume:0,idle:5000`,
  );
  await booth.locator('input.pin').fill('246810');
  await booth.getByRole('button', { name: 'OK' }).click();
  await expect
    .poll(
      async () =>
        (
          await apiJson<{ keys: { slideId: string; sizes: number[] }[] }>(
            a,
            `presentations/${deckId}/prerenders`,
          )
        ).keys.some((k) => k.slideId === 'many' && k.sizes.includes(1920)),
      { timeout: 180_000 },
    )
    .toBe(true);
  await booth.close();
  expect(await toLive()).toEqual([]);
  // Frames off: what a screen shows now is the slide's picture, or the 16 the live clamp keeps.
  const w = await roleWindow(
    context,
    PORT,
    audience,
    { width: 1920, height: 1080 },
    'test=1&renderer=2d&frame=off',
  );
  await cacheReady(w);
  await liveEvent(a, { k: 'go', cueIndex: 3, at: Date.now() + 33 });
  await expect.poll(async () => shows(await capture(w, `${OUT}/picture.png`)), { timeout: 30_000 }).toBe(ALL);
  await w.close();
  await liveEvent(a, { k: 'endService', at: Date.now() });
});

test('(D) the slide list and the print page show every image', async ({ page }) => {
  await openDecks(page, `#/edit/${deckId}`);
  await expect.poll(async () => shows(await pictureOf(page, 3)), { timeout: 30_000 }).toBe(ALL);
  await page.goto(`${DECKS}/#/print/${deckId}`);
  await expect(page.locator('img[src^="blob:"]')).toHaveCount(5, { timeout: 60_000 });
  await expect.poll(async () => shows(await pictureOf(page, 3)), { timeout: 30_000 }).toBe(ALL);
});
