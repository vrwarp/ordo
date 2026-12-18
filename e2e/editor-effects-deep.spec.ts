import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import {
  canvasPoint,
  clickObject,
  editorHub,
  editorState,
  frames,
  openEditor,
  type PresentationRec,
  slidesOf,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { apiJson } from './pptxlive.ts';

/**
 * Deepen round 1, track E (design-editor-tools §3.3, §4.10) on a laptop: its port is e2e/ports.ts row
 * 'editor-effects-deep'.
 * - Turned pictures and shapes: the editor casts a turned object's outer and inner shadow the way the outputs do (the renderer
 *   offsets a shadow in device px, `effects.ts` `effectLayout`, `picture.ts` `paintInnerShadow`: it falls down
 *   right on the slide whatever the turn; the slide's thumbnail, drawn by the renderer with the turn, shows it so).
 *   Probes on each side of a picture and of a shape turned 90°, over white backdrops (outer), and inside a grey
 *   picture (inner: the editor already cast it on the slide's axes; pinned).
 * - §4.10 timings (report, and the budgets asserted): on a 240-slide deck whose first slide is a 4000 x 3000 JPEG
 *   covering it, the picture's soft edge and inner shadow updates (each from the write to the frame painted after
 *   the canvas drew it, two frames included) p95 <= 100 ms; the flat Shadow Distance slider's frame busy time and
 *   the hover over the bar's Shadow tiles, p95 reported against 16 ms; the bar's Effects gallery open to tiles.
 */
const PORT = portOf('editor-effects-deep');
const OUT = 'test-results/editor-effects-deep';
let hub: HubProcess;

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

/** Mean luminance of a slide rectangle on the canvas (logical 1920 x 1080 coordinates). */
async function lum(page: Page, x: number, y: number, w: number, h: number): Promise<number> {
  const a = await canvasPoint(page, x, y);
  const b = await canvasPoint(page, x + w, y + h);
  const px = decodePng(
    await page.screenshot({
      clip: { x: a.x, y: a.y, width: Math.max(1, b.x - a.x), height: Math.max(1, b.y - a.y) },
    }),
  );
  let s = 0;
  const n = px.width * px.height;
  for (let i = 0; i < n; i++) s += px.data[i * 4]! + px.data[i * 4 + 1]! + px.data[i * 4 + 2]!;
  return s / (3 * n);
}

async function blur(page: Page): Promise<void> {
  const p = await canvasPoint(page, 60, 1040);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await editorState(page)).objectId ?? '').toBe('');
  await frames(page);
}

async function grey(name: string): Promise<string> {
  const png = join(OUT, name);
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xc8c8c8:s=400x300,format=rgb24', '-frames:v', '1', png]);
  return png;
}

// Turned 90° about its centre (960, 290): on the slide it covers x 810..1110, y 90..490.
const OUTER = { x: 760, y: 140, w: 400, h: 300, rotation: 90 };
// Turned 90° about its centre (960, 790): on the slide it covers x 810..1110, y 590..990.
const INNER = { x: 760, y: 640, w: 400, h: 300, rotation: 90 };
// A shape turned 90° about its centre (1500, 290): on the slide it covers x 1350..1650, y 90..490.
const SHAPE = { x: 1300, y: 140, w: 400, h: 300, rotation: 90 };
const STRONG = { dx: 8, dy: 8, blur: 18, color: { r: 0, g: 0, b: 0, a: 0.7 } };

test('a turned picture casts its shadow and inner shadow down right on the slide, as the outputs do', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const a = await hubApi(PORT);
  const m = await uploadMedia(a, await grey('grey.png'), 'image/png');
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Turned effects',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            {
              id: 's1',
              objects: [
                {
                  id: 'backdrop',
                  type: 'shape',
                  shape: 'rect',
                  box: { x: 700, y: 40, w: 520, h: 520, rotation: 0 },
                  fill: { r: 255, g: 255, b: 255, a: 1 },
                  locked: true,
                },
                {
                  id: 'backdrop2',
                  type: 'shape',
                  shape: 'rect',
                  box: { x: 1240, y: 40, w: 520, h: 520, rotation: 0 },
                  fill: { r: 255, g: 255, b: 255, a: 1 },
                  locked: true,
                },
                {
                  id: 'shape',
                  type: 'shape',
                  shape: 'rect',
                  box: SHAPE,
                  fill: { r: 30, g: 60, b: 200, a: 1 },
                  shadow: STRONG,
                },
                { id: 'outer', type: 'image', box: OUTER, mediaId: m.id, fit: 'stretch', shadow: STRONG },
                {
                  id: 'inner',
                  type: 'image',
                  box: INNER,
                  mediaId: m.id,
                  fit: 'stretch',
                  innerShadow: { dx: 12, dy: 12, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.9 } },
                },
              ],
            },
          ],
        },
      ],
    },
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  await frames(page);
  await blur(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/turned.png` });

  // Outer shadow: right of the turned picture dark, left of it white (the shadow falls right, not left).
  const right = await lum(page, 1112, 200, 10, 200);
  const left = await lum(page, 798, 200, 10, 200);
  // Inner shadow: the inner band along the left edge is dark, along the right edge it is the picture's grey.
  const inLeft = await lum(page, 812, 680, 8, 200);
  const inRight = await lum(page, 1100, 680, 8, 200);
  // A turned shape's shadow likewise (the same drawers).
  const sRight = await lum(page, 1652, 200, 10, 200);
  const sLeft = await lum(page, 1338, 200, 10, 200);
  test.info().annotations.push({
    type: 'probes',
    description: JSON.stringify({ right, left, inLeft, inRight, sRight, sLeft }),
  });
  expect(left).toBeGreaterThan(235);
  expect(right).toBeLessThan(left - 30);
  expect(inRight).toBeGreaterThan(180);
  expect(inLeft).toBeLessThan(inRight - 30);
  expect(sLeft).toBeGreaterThan(235);
  expect(sRight).toBeLessThan(sLeft - 30);

  // Selecting it changes nothing of the drawing (a selected object is made whole at once, wholeDraw W6).
  await clickObject(page, { box: OUTER });
  await blur(page);
  expect(await lum(page, 1112, 200, 10, 200)).toBeLessThan(left - 30);
});

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : Number.NaN;
};
const summary = (xs: number[]) => ({
  n: xs.length,
  p50: Math.round(pct(xs, 0.5) * 10) / 10,
  p95: Math.round(pct(xs, 0.95) * 10) / 10,
  max: Math.round(Math.max(...xs) * 10) / 10,
});

/**
 * One update of a pixel-heavy slider per value: in a frame's callback the value is set as a drag sets it and the
 * pointer released (the writer writes it at once), then two frames pass (the canvas draws in the next one) and a
 * task posted after them runs after that frame's paint. The time from the write to then, idle frame waits included.
 */
function sliderUpdates(page: Page, label: string, values: number[]): Promise<number[]> {
  return page.evaluate(
    async ([label, values]) => {
      const el = document.querySelector<HTMLInputElement>(`input[type=range][aria-label="${label}"]`);
      if (!el) throw new Error(`no slider ${label}`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const raf = () => new Promise((r) => requestAnimationFrame(r));
      const ch = new MessageChannel();
      const out: number[] = [];
      for (const v of values as number[]) {
        await raf();
        const t0 = performance.now();
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        setter.call(el, String(v));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        await raf();
        await raf();
        await new Promise<void>((done) => {
          ch.port1.onmessage = () => done();
          ch.port2.postMessage(0);
        });
        out.push(performance.now() - t0);
      }
      return out;
    },
    [label, values] as const,
  );
}

/** The same for tile clicks (`selectors` in turn): the click writes, then two frames and a posted task. */
function tileUpdates(page: Page, selectors: string[]): Promise<number[]> {
  return page.evaluate(async (selectors) => {
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const ch = new MessageChannel();
    const out: number[] = [];
    for (const sel of selectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) throw new Error(`no tile ${sel}`);
      await raf();
      const t0 = performance.now();
      el.click();
      await raf();
      await raf();
      await new Promise<void>((done) => {
        ch.port1.onmessage = () => done();
        ch.port2.postMessage(0);
      });
      out.push(performance.now() - t0);
    }
    return out;
  }, selectors);
}

/** Frame busy time while a slider is dragged one value per frame (as e2e/editor-iw.spec.ts measures it). */
function sliderFrames(page: Page, label: string, n: number): Promise<number[]> {
  return page.evaluate(
    async ([label, n]) => {
      const el = document.querySelector<HTMLInputElement>(`input[type=range][aria-label="${label}"]`);
      if (!el) throw new Error(`no slider ${label}`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const min = Number(el.min);
      const max = Number(el.max);
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const busy: number[] = [];
      const ch = new MessageChannel();
      for (let i = 0; i < (n as number); i++) {
        await new Promise<void>((done) => {
          requestAnimationFrame(() => {
            const start = performance.now();
            setter.call(el, String(min + ((max - min) * ((i % 40) + 1)) / 42));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            ch.port1.onmessage = () => {
              busy.push(performance.now() - start);
              done();
            };
            ch.port2.postMessage(0);
          });
        });
      }
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      return busy;
    },
    [label, n] as const,
  );
}

/** Frame busy time while the pointer rests on each of `tiles` in turn (the 80 ms hover preview). */
async function hoverFrames(page: Page, tiles: string, passes: number): Promise<number[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __fxBusy: number[]; __fxOn: boolean };
    w.__fxBusy = [];
    w.__fxOn = true;
    const ch = new MessageChannel();
    const tick = () => {
      if (!w.__fxOn) return;
      requestAnimationFrame(() => {
        const start = performance.now();
        ch.port1.onmessage = () => {
          w.__fxBusy.push(performance.now() - start);
          tick();
        };
        ch.port2.postMessage(0);
      });
    };
    tick();
  });
  const loc = page.locator(tiles);
  const n = await loc.count();
  for (let k = 0; k < passes; k++)
    for (let i = 0; i < n; i++) {
      await loc.nth(i).hover();
      await page.waitForTimeout(160);
    }
  await page.mouse.move(5, 5);
  return page.evaluate(() => {
    const w = window as unknown as { __fxBusy: number[]; __fxOn: boolean };
    w.__fxOn = false;
    return w.__fxBusy;
  });
}

/** Click `trigger` and time until `count` of `ready` show, plus one frame (as e2e/editor-iw.spec.ts). */
function openTime(page: Page, trigger: string, ready: string, count: number): Promise<number> {
  return page.evaluate(
    async ([trigger, ready, count]) => {
      const btn = document.querySelector<HTMLElement>(trigger as string);
      if (!btn) throw new Error(`no ${trigger}`);
      const t0 = performance.now();
      btn.click();
      for (;;) {
        await new Promise((r) => requestAnimationFrame(r));
        if (document.querySelectorAll(ready as string).length >= (count as number)) break;
        if (performance.now() - t0 > 10_000) throw new Error(`timeout ${ready}`);
      }
      await new Promise((r) => requestAnimationFrame(r));
      return performance.now() - t0;
    },
    [trigger, ready, count] as const,
  );
}

test('§4.10 timings: picture soft edge and inner shadow updates, flat slider and hover frames, gallery open', async ({
  page,
}) => {
  test.setTimeout(900_000);
  const a = await hubApi(PORT);
  const photo = join(OUT, 'photo-12mp.jpg');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=4000x3000', '-frames:v', '1', '-q:v', '3', photo]);
  const media = await uploadMedia(a, photo, 'image/jpeg');
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const text = (id: string, t: string, y: number) => ({
    id,
    type: 'text',
    box: { x: 160, y, w: 1600, h: 300, rotation: 0 },
    text: t,
    style: { fontFamily: 'Inter', fontSizePx: 64, color: white },
    opacity: 1,
  });
  const PHOTO = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Big',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            {
              id: 's0',
              objects: [
                { id: 'photo', type: 'image', mediaId: media.id, box: PHOTO, fit: 'cover', opacity: 1 },
                text('t0', 'Photo', 80),
              ],
            },
            ...Array.from({ length: 239 }, (_, k) => ({
              id: `s${k + 1}`,
              objects: [
                text(`t${k + 1}`, `Slide ${k + 1}`, 80),
                text(
                  `b${k + 1}`,
                  `Verse ${k}\nGrace that taught my heart to fear, and grace my fears relieved;`,
                  400,
                ),
              ],
            })),
          ],
        },
      ],
    },
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id);
  await frames(page);
  const out: Record<string, unknown> = { deckSlides: 240, photo: '4000x3000 JPEG covering slide 1' };

  // Select the photo (a corner clear of the title) and open the bar's Effects gallery 20 times.
  const pick = await canvasPoint(page, 60, 1000);
  await expect(async () => {
    await page.mouse.click(pick.x, pick.y);
    expect((await editorState(page)).objectId).toBe('photo');
  }).toPass({ timeout: 15_000 });
  await frames(page);
  const open: number[] = [];
  for (let i = 0; i < 20; i++) {
    open.push(await openTime(page, '[data-bar-action="effects"]', '.ins-pop [data-tile]', 3));
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.galleryOpenEffectsMs = summary(open);

  // Hover over the bar's Shadow tiles (the cheap preview), 3 passes.
  await page.locator('[data-bar-action="effects"]').click();
  const hov = await hoverFrames(page, '.ins-pop [role="group"][aria-label="Shadow"] [data-tile]', 3);
  out.hoverShadowTilesBusyMs = summary(hov);
  await page.keyboard.press('Escape');
  await frames(page);

  // The panel's Options.
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  const section = page.locator('[data-ed-section="picture-effects"]');
  await section.locator('summary', { hasText: 'Options' }).click();
  await frames(page);

  // Soft edge: 25 distinct sizes (1 % .. 25 %), each one update; twice (the second pass partly from the cache).
  const sizes = Array.from({ length: 25 }, (_, i) => (i + 1) / 100);
  // The photo's left edge band, before and after (the soft edge fades it into the black slide): drawn, not skipped.
  const edge = () => lum(page, 2, 300, 10, 400);
  const sharp = await edge();
  const soft1 = await sliderUpdates(page, 'Soft edge size', sizes);
  await frames(page);
  const faded = await edge();
  out.softEdgeLeftBand = { before: Math.round(sharp), at25: Math.round(faded) };
  expect(faded).toBeLessThan(sharp - 20);
  const soft2 = await sliderUpdates(page, 'Soft edge size', [...sizes].reverse());
  out.softEdgeUpdateMs = { cold: summary(soft1), second: summary(soft2), all: summary([...soft1, ...soft2]) };
  const photoObj = async () =>
    slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.find(
      (o) => o.id === 'photo',
    ) as {
      softEdge?: number;
    };
  expect((await photoObj()).softEdge).toBeGreaterThan(0);

  // Inner shadow: Soft, Strong, None in turn, 8 cycles (with the soft edge set).
  const inner = '[data-ed-section="picture-effects"] [data-fx-options="innerShadow"] [data-tile="%"]';
  const cycle = ['soft', 'strong', 'none'].map((t) => inner.replace('%', t));
  const innerMs = await tileUpdates(page, Array.from({ length: 8 }, () => cycle).flat());
  out.innerShadowUpdateMs = summary(innerMs);

  // The flat Shadow Distance slider, one value per frame (shadow on: Subtle).
  await section.getByRole('group', { name: 'Shadow' }).locator('[data-tile="subtle"]').click();
  const flat = await sliderFrames(page, 'Distance', 120);
  out.shadowDistanceFrameBusyMs = summary(flat);

  writeFileSync(`${OUT}/timing.json`, `${JSON.stringify(out, null, 2)}\n`);
  test.info().annotations.push({ type: 'timing', description: JSON.stringify(out) });
  // The budgets of §4.10 for the pixel-heavy updates (the flat and hover frames are reported against 16 ms).
  expect(pct([...soft1, ...soft2], 0.95)).toBeLessThanOrEqual(100);
  expect(pct(innerMs, 0.95)).toBeLessThanOrEqual(100);
});
