import { type APIRequestContext, type Page, expect, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import { bitmapCounts, snap } from './armhelpers.ts';
import { presentationBody } from './bakefixtures.ts';
import { armLaunchArgs } from './chromiumargs.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { PNG } from './png.ts';
import { portOf } from './ports.ts';
import { apiJson, cacheReady, type OutputRec, roleWindow } from './pptxlive.ts';
import { type SeedApi, seedPicture } from './prerender-seed.ts';
import { TAG_3840 } from './wide.ts';

/**
 * B2 "moving slides get pictures" (ADR 0018), the one happy path (row `prerender-moving`): a heavy slide with step text
 * keeps its record's live set (the step box and the red box above it that overlaps it). With ORDO_PRERENDER_MOVING on
 * the hub keys it (the live set still fits the slide), a picture is stored under that key through the hub's own route
 * (a one-colour 1920 PNG: its pixels are the picture's, never the squares'), and a GO to the slide flips a COMPOSITE on
 * the output: the flip record is 'picture' under the composite key, a point over a square shows the picture's colour (the
 * still part comes from the picture) and a point inside the red box shows red (the live set is drawn over it). The same
 * hub restarted with ORDO_PRERENDER_MOVING=off draws the slide live: no picture flip, and the square's own colour.
 */

const PORT = portOf('prerender-moving', 0);
const Q = 'test=1&renderer=2d&res=1920x1080';
/** The picture's one colour, and the red of the live box. */
const PIC: readonly [number, number, number] = [40, 160, 90];
const RED: readonly [number, number, number] = [230, 20, 20];

/** 250 squares in the top rows (the picture's part), a step box and a red box over it (the live set). */
function movingSlide() {
  const objects: Record<string, unknown>[] = Array.from({ length: 250 }, (_, i) => ({
    id: `m-r${i}`,
    type: 'shape',
    box: { x: (i % 40) * 46, y: Math.floor(i / 40) * 46, w: 40, h: 40, rotation: 0 },
    shape: 'rect',
    fill: { r: 0, g: 0, b: 255, a: 1 },
    opacity: 1,
    radius: 0,
  }));
  objects.push({
    id: 'm-steps',
    type: 'text',
    box: { x: 100, y: 700, w: 800, h: 200, rotation: 0 },
    text: 'First step\nSecond step',
    paras: [{}, { hidden: true }],
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
  });
  objects.push({
    id: 'm-red',
    type: 'shape',
    box: { x: 850, y: 650, w: 400, h: 300, rotation: 0 },
    shape: 'rect',
    fill: { r: RED[0], g: RED[1], b: RED[2], a: 1 },
    opacity: 1,
    radius: 0,
  });
  return { id: 'm0', objects, prerender: { why: ['count'], live: ['m-steps', 'm-red'] } };
}

const plainSlide = () => ({
  id: 'p1',
  objects: [
    {
      id: 'p1-t',
      type: 'text',
      box: { x: 120, y: 340, w: 1680, h: 400, rotation: 0 },
      text: 'A plain slide',
      style: { ...DEFAULT_LYRIC_STYLE },
      opacity: 1,
    },
  ],
});

const dist = (a: { r: number; g: number; b: number }, b: readonly [number, number, number]) =>
  Math.max(Math.abs(a.r - b[0]), Math.abs(a.g - b[1]), Math.abs(a.b - b[2]));
const pixel = async (p: Page, x: number, y: number) =>
  PNG.firstPixel(await p.screenshot({ clip: { x, y, width: 1, height: 1 } }));

test.describe.configure({ mode: 'serial' });
test.use({ launchOptions: { args: armLaunchArgs() } });
test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only (the picture output path)');

let hub: HubProcess;
let api: APIRequestContext;
let deckId = '';
let file = '';

test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  hub.env.ORDO_LIBREOFFICE = 'off';
  hub.env.ORDO_PRERENDER = 'on';
  hub.env.ORDO_PRERENDER_MOVING = 'on';
  await hub.start();
  api = await hubApi(PORT);
});

test.afterAll(async () => {
  await api?.dispose();
  hub?.kill();
});

/** Go live with the deck, open the output, GO to the moving slide; returns the page and the GO's time. */
async function showMoving(context: import('@playwright/test').BrowserContext, name: string, query = Q) {
  const pl = await apiJson<{ id: string }>(api, 'playlists', {
    post: { name, items: [{ id: 'deck', kind: 'presentation', presentationId: deckId }] },
  });
  let n = 0;
  const ev = (e: Record<string, unknown>) =>
    apiJson(api, 'live/events', { post: { id: `${name}-${Date.now()}-${n++}`, event: e } });
  await ev({ k: 'goLive', playlistId: pl.id });
  const outs = await apiJson<OutputRec[]>(api, 'settings/outputs');
  const out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
  const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, query);
  await cacheReady(p);
  await p.bringToFront();
  await ev({ k: 'go', cueIndex: 1, at: Date.now() });
  await p.waitForTimeout(800);
  await ev({ k: 'go', cueIndex: 0, at: Date.now() });
  return { p, end: () => ev({ k: 'endService', at: Date.now() }) };
}

test('on: the hub keys the moving slide and the output flips the composite (picture under, live set over)', async ({
  context,
}) => {
  test.setTimeout(240_000);
  const caps = await apiJson<{ prerender: { state: string; moving?: string } }>(api, 'capabilities');
  expect(caps.prerender, 'the hub says pictures and moving pictures are on').toMatchObject({
    state: 'on',
    moving: 'on',
  });
  const deck = await apiJson<{ id: string }>(api, 'presentations', {
    post: presentationBody('B2 moving', [movingSlide(), plainSlide()]),
  });
  deckId = deck.id;
  // The hub lists a key for the live-set slide only while its live set still fits it: the seed finds it.
  const r = await seedPicture(api as unknown as SeedApi, deckId, { size: 1920, slideId: 'm0', rgb: PIC });
  if (!r.ok) throw new Error(`seeding the moving slide: ${r.status} ${r.message}`);
  file = r.file;
  const { p, end } = await showMoving(context, 'b2-on');
  try {
    await expect
      .poll(
        async () =>
          (await snap(p, 'B2 on')).trace.records.some(
            (x) => x.kind === 'flip' && x.what === 'picture' && x.key.startsWith(`pic|${file}|1920|`),
          ),
        { message: 'the composite of the moving slide flips', timeout: 30_000 },
      )
      .toBe(true);
    await p.waitForTimeout(500);
    const s = await snap(p, 'B2 on');
    const last = s.trace.records.filter((x) => x.kind === 'flip').at(-1)!;
    console.log(`B2 on: last flip ${last.what} ${last.key.slice(0, 40)}`);
    expect(last.what, 'the screen ends on the composite').toBe('picture');
    const square = await pixel(p, 20, 20);
    expect(
      dist(square, PIC),
      `a square's pixel ${JSON.stringify(square)} is the picture's`,
    ).toBeLessThanOrEqual(12);
    const red = await pixel(p, 1150, 900);
    expect(dist(red, RED), `the live box's pixel ${JSON.stringify(red)} is red`).toBeLessThanOrEqual(12);
  } finally {
    await p.close();
    await end();
  }
});

/*
 * Track H (H2, the happy path): the same composite on a 3840 output with the prepare worker forced on (`?prepare=away`,
 * test mode; PREPARE_AWAY_ON is off in Draft): the composite's 3840 x 2160 picture target is prepared in the prepare
 * worker, so the asset worker runs no 'picture-first' or band slice for it, and the screen shows the picture under
 * the live set as at 1920.
 */
test('a composite at 3840 prepares its picture away from the asset worker', { tag: TAG_3840 }, async ({
  context,
}) => {
  test.setTimeout(240_000);
  expect(deckId, 'the first test seeded the deck').not.toBe('');
  const { p, end } = await showMoving(context, 'b2-away', 'test=1&renderer=2d&res=3840x2160&prepare=away');
  try {
    await expect
      .poll(
        async () =>
          (await snap(p, 'H2 away')).trace.records.some(
            (x) => x.kind === 'flip' && x.what === 'picture' && x.key.startsWith(`pic|${file}|`),
          ),
        { message: 'the composite of the moving slide flips at 3840', timeout: 30_000 },
      )
      .toBe(true);
    await p.waitForTimeout(500);
    const s = await snap(p, 'H2 away');
    expect(s.res, 'a 3840 output').toEqual({ width: 3840, height: 2160 });
    const last = s.trace.records.filter((x) => x.kind === 'flip').at(-1)!;
    expect(last.what, 'the screen ends on the composite').toBe('picture');
    const counts = await bitmapCounts(p);
    const asset = counts.asset as typeof counts.asset & {
      away?: { sent: number; done: number; fallback: number; late: number; timeouts: number };
      pictureSlices?: { first: number; band: number };
    };
    console.log(
      `H2 away: ${JSON.stringify(asset.away)}, asset picture slices ${JSON.stringify(asset.pictureSlices)}`,
    );
    expect(asset.away?.done ?? 0, 'the composite picture was prepared away').toBeGreaterThanOrEqual(1);
    expect(asset.away?.fallback, 'no fallback').toBe(0);
    expect(asset.pictureSlices, 'no picture slice on the asset thread').toEqual({ first: 0, band: 0 });
    const square = await pixel(p, 20, 20);
    expect(
      dist(square, PIC),
      `a square's pixel ${JSON.stringify(square)} is the picture's`,
    ).toBeLessThanOrEqual(12);
    const red = await pixel(p, 1150, 900);
    expect(dist(red, RED), `the live box's pixel ${JSON.stringify(red)} is red`).toBeLessThanOrEqual(12);
  } finally {
    await p.close();
    await end();
  }
});

test('off: the same hub restarted with ORDO_PRERENDER_MOVING=off draws the slide live', async ({
  context,
}) => {
  test.setTimeout(240_000);
  expect(deckId, 'the first test seeded the deck').not.toBe('');
  await api.dispose();
  hub.kill();
  hub.env.ORDO_PRERENDER_MOVING = 'off';
  await hub.start();
  api = await hubApi(PORT);
  const caps = await apiJson<{ prerender: { state: string; moving?: string } }>(api, 'capabilities');
  expect(caps.prerender).toMatchObject({ state: 'on', moving: 'off' });
  const { p, end } = await showMoving(context, 'b2-off');
  try {
    await expect
      .poll(
        async () =>
          (await snap(p, 'B2 off')).trace.records.filter((x) => x.kind === 'go' && x.cue === 0).length,
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);
    await p.waitForTimeout(1500);
    const s = await snap(p, 'B2 off');
    const pictured = s.trace.records.filter(
      (x) => (x.kind === 'send' && x.jobKind === 'picture') || (x.kind === 'flip' && x.what === 'picture'),
    );
    expect(
      pictured.map((x) => [x.kind, x.key.slice(0, 30)]),
      'no picture job or picture flip',
    ).toEqual([]);
    const square = await pixel(p, 20, 20);
    expect(
      dist(square, [0, 0, 255]),
      `a square's pixel ${JSON.stringify(square)} is its own blue`,
    ).toBeLessThanOrEqual(12);
    expect(file, 'the picture is still stored (off keeps data)').not.toBe('');
  } finally {
    await p.close();
    await end();
  }
});
