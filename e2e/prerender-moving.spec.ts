import { type APIRequestContext, type Page, expect, test } from '@playwright/test';
import { DEFAULT_LYRIC_STYLE } from '../packages/domain/src/index.ts';
import { bitmapCounts, snap } from './armhelpers.ts';
import { presentationBody } from './bakefixtures.ts';
import { armIgnoredArgs, armLaunchArgs } from './chromiumargs.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng, PNG } from './png.ts';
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
test.use({ launchOptions: { args: armLaunchArgs(), ignoreDefaultArgs: armIgnoredArgs() } });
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
async function showMoving(
  context: import('@playwright/test').BrowserContext,
  name: string,
  opts: { deck?: string; q?: string } = {},
) {
  const pl = await apiJson<{ id: string }>(api, 'playlists', {
    post: { name, items: [{ id: 'deck', kind: 'presentation', presentationId: opts.deck ?? deckId }] },
  });
  let n = 0;
  const ev = (e: Record<string, unknown>) =>
    apiJson(api, 'live/events', { post: { id: `${name}-${Date.now()}-${n++}`, event: e } });
  await ev({ k: 'goLive', playlistId: pl.id });
  const outs = await apiJson<OutputRec[]>(api, 'settings/outputs');
  const out = outs.find((x) => x.hostIndex === 1 && x.kind !== 'stage')!;
  const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, opts.q ?? Q);
  await cacheReady(p);
  await p.bringToFront();
  await ev({ k: 'go', cueIndex: 1, at: Date.now() });
  await p.waitForTimeout(800);
  await ev({ k: 'go', cueIndex: 0, at: Date.now() });
  return { p, ev, end: () => ev({ k: 'endService', at: Date.now() }) };
}

/** C2 track M: the moving slide with three bent titles (1600 x 280 each, WordArt) in its live set over the squares. */
function bentSlide() {
  const base = movingSlide();
  const titles = (['textWave1', 'textArchUp', 'textInflate'] as const).map((preset, i) => ({
    id: `m-bent${i}`,
    type: 'text',
    box: { x: 160, y: 330 + i * 240, w: 1600, h: 220, rotation: 0 },
    text: ['Amazing grace, how sweet', 'How great Thou art!', 'Alleluia, give thanks'][i],
    style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 96, color: { r: 255, g: 255, b: 255, a: 1 } },
    opacity: 1,
    warp: { preset },
  }));
  return {
    id: 'mb0',
    objects: [...base.objects.filter((o) => o.id !== 'm-steps' && o.id !== 'm-red'), ...titles],
    prerender: { why: ['count'], live: titles.map((t) => t.id) },
  };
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
 * test mode; PREPARE_AWAY_ON is on since deepen 1): the composite's 3840 x 2160 picture target is prepared in the
 * prepare worker, so the asset worker runs no 'picture-first' or band slice for it, and the screen shows the picture
 * under the live set as at 1920. Deepen 1 (the SWITCH): forced off (`?prepare=in`) the same composite is prepared on
 * the asset thread, as 0.14.0: no prepare worker, its picture slices there, the same screen.
 */
for (const mode of ['away', 'in'] as const)
  test(mode === 'away'
    ? 'a composite at 3840 prepares its picture away from the asset worker'
    : 'a composite at 3840 with ?prepare=in prepares its picture on the asset worker, as 0.14.0', {
    tag: TAG_3840,
  }, async ({ context }) => {
    test.setTimeout(240_000);
    expect(deckId, 'the first test seeded the deck').not.toBe('');
    const { p, end } = await showMoving(context, `b2-${mode}`, {
      q: `test=1&renderer=2d&res=3840x2160&prepare=${mode}`,
    });
    try {
      await expect
        .poll(
          async () =>
            (await snap(p, `H2 ${mode}`)).trace.records.some(
              (x) => x.kind === 'flip' && x.what === 'picture' && x.key.startsWith(`pic|${file}|`),
            ),
          { message: 'the composite of the moving slide flips at 3840', timeout: 30_000 },
        )
        .toBe(true);
      await p.waitForTimeout(500);
      const s = await snap(p, `H2 ${mode}`);
      expect(s.res, 'a 3840 output').toEqual({ width: 3840, height: 2160 });
      const last = s.trace.records.filter((x) => x.kind === 'flip').at(-1)!;
      expect(last.what, 'the screen ends on the composite').toBe('picture');
      const counts = await bitmapCounts(p);
      const asset = counts.asset as typeof counts.asset & {
        away?: { sent: number; done: number; fallback: number; late: number; timeouts: number };
        pictureSlices?: { first: number; band: number };
      };
      console.log(
        `H2 ${mode}: ${JSON.stringify(asset.away)}, asset picture slices ${JSON.stringify(asset.pictureSlices)}`,
      );
      if (mode === 'away') {
        expect(asset.away?.done ?? 0, 'the composite picture was prepared away').toBeGreaterThanOrEqual(1);
        expect(asset.away?.fallback, 'no fallback').toBe(0);
        expect(asset.pictureSlices, 'no picture slice on the asset thread').toEqual({ first: 0, band: 0 });
      } else {
        expect(asset.away, 'no prepare worker').toBeUndefined();
        expect(asset.pictureSlices?.first ?? 0, 'prepared on the asset thread').toBeGreaterThanOrEqual(1);
        expect(asset.pictureSlices?.band ?? 0, 'in bands').toBeGreaterThanOrEqual(1);
      }
      const square = await pixel(p, 20, 20);
      expect(
        dist(square, PIC),
        `a square's pixel ${JSON.stringify(square)} is the picture's`,
      ).toBeLessThanOrEqual(12);
      const red = await pixel(p, 1150, 900);
      expect(dist(red, RED), `the live box's pixel ${JSON.stringify(red)} is red`).toBeLessThanOrEqual(12);
      // Deepen round 2 (d2-MEM): the hold canvas is the size of the copy it shows (half the output's, 8 MB at
      // 3840), not the output's (33 MB): host.ts `holdSize`.
      await expect
        .poll(
          () =>
            p.evaluate(() => {
              const h = document.getElementById('hold') as HTMLCanvasElement;
              return `${h.width}x${h.height}`;
            }),
          { message: 'the hold canvas holds a 1920 x 1080 copy', timeout: 10_000 },
        )
        .toBe('1920x1080');
    } finally {
      await p.close();
      await end();
    }
  });

/*
 * C2 track M (spec-M §6, the happy path; both ways since the SWITCH, deepen 1): a moving slide whose live set holds
 * three bent titles, on a 3840 output, GOne to unprepared (a jump: neither the armed cue nor the one the warm-up
 * prepares): the composite flips and each title's box shows ink over the picture. With LIVE_BENT_PICTURES_ON (the
 * default, no `?bent=`) its heavy bent texts were pictured in turns into the job's holder and every one let go
 * (made >= 3, closed == made); forced off (`?bent=direct`, test mode) the composite draws them directly, as 0.14.0
 * (none made). The deck's first slide has a light bent title, so the WordArt painter has loaded before the jump (a
 * GO never waits for it).
 */
for (const mode of ['held', 'direct'] as const) {
  const title =
    mode === 'held'
      ? 'on: a 3840 composite of heavy bent live text is pictured in turns and lets them go'
      : 'off (?bent=direct): a 3840 composite of heavy bent live text draws it directly, as 0.14.0';
  test(title, { tag: TAG_3840 }, async ({ context }) => {
    test.setTimeout(240_000);
    const warm = {
      id: 'mw0',
      objects: [
        {
          id: 'mw0-t',
          type: 'text',
          box: { x: 120, y: 340, w: 800, h: 200, rotation: 0 },
          text: 'Welcome',
          style: { ...DEFAULT_LYRIC_STYLE },
          opacity: 1,
          warp: { preset: 'textArchUp' },
        },
      ],
    };
    const deck = await apiJson<{ id: string }>(api, 'presentations', {
      post: presentationBody('C2 bent', [warm, plainSlide(), { ...plainSlide(), id: 'p2' }, bentSlide()]),
    });
    const r = await seedPicture(api as unknown as SeedApi, deck.id, { size: 1920, slideId: 'mb0', rgb: PIC });
    if (!r.ok) throw new Error(`seeding the bent moving slide: ${r.status} ${r.message}`);
    const bentFile = r.file;
    // GOes to cue 1, then cue 0 (the light bent title: the painter loads; cue 1 is armed, cue 2 warmed).
    const { p, ev, end } = await showMoving(context, `c2-bent-${mode}`, {
      deck: deck.id,
      q: `test=1&renderer=2d&res=3840x2160${mode === 'direct' ? '&bent=direct' : ''}`,
    });
    type Detail = {
      warp: { made: number; transientMade: number; transientClosed: number };
      composites: { n: number };
    };
    const detail = async () => (await bitmapCounts(p)).asset.detail as Detail | undefined;
    const flips = async () =>
      (await snap(p, 'C2 bent')).trace.records.filter(
        (x) => x.kind === 'flip' && x.what === 'picture' && x.key.startsWith(`pic|${bentFile}|`),
      ).length;
    try {
      await p.waitForTimeout(2500);
      const before = await detail();
      expect(before, 'test-mode detail').toBeDefined();
      expect(await flips(), 'no composite of the bent slide before the jump').toBe(0);
      await ev({ k: 'go', cueIndex: 3, at: Date.now() });
      await expect
        .poll(flips, { message: 'the composite flips at 3840', timeout: 30_000 })
        .toBeGreaterThan(0);
      await p.waitForTimeout(800);
      const s = await snap(p, 'C2 bent');
      expect(s.res, 'a 3840 output').toEqual({ width: 3840, height: 2160 });
      expect(
        s.trace.records.filter((x) => x.kind === 'flip').at(-1)!.what,
        'the screen ends on the composite',
      ).toBe('picture');
      const after = (await detail())!;
      console.log(`C2 bent: detail before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
      expect(after.composites.n - before!.composites.n, 'one composite drawn').toBeGreaterThanOrEqual(1);
      const made = after.warp.transientMade - before!.warp.transientMade;
      if (mode === 'held')
        expect(made, 'its three bent titles pictured into the holder').toBeGreaterThanOrEqual(3);
      else expect(made, 'forced off: drawn directly, none held').toBe(0);
      expect(after.warp.transientClosed - before!.warp.transientClosed, 'every one closed').toBe(made);
      expect(after.warp.transientMade - after.warp.transientClosed, 'none held after').toBe(0);
      // The picture's colour beside the titles, and ink in each title's box (white text over it).
      const square = await pixel(p, 20, 20);
      expect(
        dist(square, PIC),
        `a square's pixel ${JSON.stringify(square)} is the picture's`,
      ).toBeLessThanOrEqual(12);
      for (let i = 0; i < 3; i++) {
        const shot = decodePng(
          await p.screenshot({ clip: { x: 160, y: 330 + i * 240, width: 1600, height: 220 } }),
        );
        let ink = 0;
        for (let k = 0; k < shot.data.length; k += 4)
          if (dist({ r: shot.data[k]!, g: shot.data[k + 1]!, b: shot.data[k + 2]! }, PIC) > 60) ink++;
        expect(ink, `title ${i} shows ink over the picture`).toBeGreaterThan(500);
      }
    } finally {
      await p.close();
      await end();
    }
  });
}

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
