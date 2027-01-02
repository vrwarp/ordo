import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { armLaunchArgs } from './chromiumargs.ts';
import {
  canvasPoint,
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  openPanelGroup,
  openSlide,
  type PresentationRec,
  slidesOf,
  ED1_CLOSE_OFF,
  ED1_OFF,
  placeDrawn,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { heavyForm } from '../packages/domain/src/heavyform.ts';
import { type Slide, SlideObject } from '../packages/domain/src/index.ts';
import { smallShapes, uploadSlideFile, wordsOf } from './slidefiles.ts';
import { apiJson, liveEvent } from './pptxlive.ts';

/**
 * Deepen round 1 of tracks I and W (design-editor-tools §2, §3.1, §4.5, §4.10) on a laptop: port row 'editor-iw'.
 * - One name per entry, in one order: the island's entries and the Ctrl/Cmd+K Insert group say the same words.
 *   Progress is one item, the chart's (`PROGRESS_CHART_ONLY_ON`, owner 2026-12-19 evening): no shape Progress entry,
 *   and the palette's "progress" finds Insert: Chart only (the shape entry's off path: insertProgress018.test.ts).
 * - The palette's gallery entries: "Insert: WordArt…" opens the Insert panel at the WordArt gallery, anchored to the
 *   island, and one tap inserts; "Insert: Shape…" the same for shapes.
 * - A slider drag is one undo step even with a rest longer than the 800 ms merge window.
 * - The live lock engaging in the middle of the Angle slider's drag: the draft stays as it was at the lock, the
 *   readout shows the stored angle again, and no preview is left.
 * - A detailed slide kept whole: the insert entries are off with a visible one-line reason.
 * - Measurements (report only, §4.10; test-results/editor-iw/timing.json): gallery open to first tiles, bend
 *   tiles drawn, slider and hover frame time on a slide with a 12 MP photo and on a 240-slide deck.
 */
const PORT = portOf('editor-iw');
const OUT = 'test-results/editor-iw';
const white = { r: 255, g: 255, b: 255, a: 1 };
let hub: HubProcess;

// Canvas 2D only, so no SwiftShader GL switch (Q202, e2e/chromiumargs.ts): with it the timing test's slider and hover
// frames pile up in the GPU process, which grew past what CI's runner has (1.6 GB here, and still growing as it closed).
test.use({ launchOptions: { args: armLaunchArgs() } });

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

type TextRec = Obj & {
  text: string;
  warp?: { preset: string; adj?: [string, number][] };
  style: { outline?: { width: number }; paint?: { stops: unknown[] } };
};

const title = (id: string, text: string, y = 40) => ({
  id,
  type: 'text',
  box: { x: 160, y, w: 1600, h: 160, rotation: 0 },
  text,
  style: { fontFamily: 'Inter', fontSizePx: 96, color: white },
  opacity: 1,
});

async function deck(name: string, slides: Record<string, unknown>[]): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: { title: name, kind: 'slides', sections: [{ id: 'sec', label: 'Main', short: 'M', slides }] },
  });
}

const objects = async (page: Page, n = 0): Promise<TextRec[]> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[n]!.objects as TextRec[];
const island = (page: Page) => page.getByRole('group', { name: 'Insert onto slide' });

/** Open the Command palette, type `q`, and run the first match. */
async function palette(page: Page, q: string): Promise<void> {
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.locator('input').fill(q);
  await page.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);
}

/** Select the object `o` on the canvas by a point inside its box. */
async function select(page: Page, o: Obj, fx = 0.5, fy = 0.5): Promise<void> {
  const p = await canvasPoint(page, o.box.x + o.box.w * fx, o.box.y + o.box.h * fy);
  await expect(async () => {
    await page.mouse.click(p.x, p.y);
    expect((await editorState(page)).objectId).toBe(o.id);
  }).toPass({ timeout: 15_000 });
}

async function openDrawer(page: Page): Promise<void> {
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  // 0.16.0 OPTIONS_PANEL_ON: the Text look is in the Look group, folded for a box made here.
  await openPanelGroup(page, 'look');
  await expect(page.locator('[data-text-look]')).toBeVisible();
}

/** 0.16.0 OPTIONS_PANEL_ON: a bend picked in the panel: its "Bend: …" button, then the tile in All bends. */
async function pickBend(page: Page, preset: string): Promise<void> {
  const all = page.locator('[data-look-view="all-bends"]');
  if ((await all.count()) === 0) await page.locator('[data-look-bend-open]').click();
  await all.locator(`[data-bend="${preset}"]`).click();
}

test('names and order, the palette galleries, one undo step per drag, and the lock mid-drag of the Angle slider', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const p = await deck('IW', [{ id: 's1', objects: [title('title', 'Welcome')] }]);
  // Wide enough for every entry on the island (none folded into More…).
  await page.setViewportSize({ width: 2100, height: 1000 });
  await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
  const isl = island(page);

  // ---- One word per entry, the same order on the island and in the palette.
  const islandWords = (await isl.locator('[data-insert-kind]').allInnerTexts()).map((t) =>
    t.replace(/^\+ /, '').trim(),
  );
  expect(islandWords).toEqual([
    'Text',
    'Image',
    'Video',
    'Shape',
    'Line',
    'Table',
    'WordArt',
    'Chart',
    'Countdown',
    'QR code',
    'Sound',
  ]);
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await pal.locator('input').fill('Insert:');
  const titles = (await pal.locator('.cmd-item').allInnerTexts())
    .map((t) =>
      t
        .split('\n')
        .map((x) => x.trim())
        .find((x) => x.startsWith('Insert: ')),
    )
    .filter((t): t is string => !!t)
    .map((t) => t.replace(/^Insert: /, '').replace(/…$/, ''));
  expect(titles).toEqual(islandWords);
  // One Progress item: the palette's "progress" finds the chart entry, and only it, in the Insert group.
  await pal.locator('input').fill('progress');
  await expect
    .poll(async () =>
      (await pal.locator('.cmd-item').allInnerTexts())
        .map((t) =>
          t
            .split('\n')
            .map((x) => x.trim())
            .find((x) => x.startsWith('Insert: ')),
        )
        .filter((t): t is string => !!t)
        .map((t) => t.replace(/…$/, '')),
    )
    .toEqual(['Insert: Chart']);
  await page.keyboard.press('Escape');

  // ---- Insert: WordArt… opens the Insert panel at the look gallery, by the island; one tap inserts and closes it.
  await palette(page, 'insert wordart');
  const panel = page.getByRole('dialog', { name: 'Insert' });
  await expect(panel.locator('[data-gallery="wordart"] [data-look]')).toHaveCount(8);
  const ib = (await isl.boundingBox())!;
  const pb = (await panel.boundingBox())!;
  expect(pb.y).toBeGreaterThanOrEqual(ib.y + ib.height - 2);
  expect(pb.x < ib.x + ib.width && pb.x + pb.width > ib.x).toBe(true);
  await panel.locator('[data-look="gold"]').click();
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const w = (await objects(page))[1]!;
  expect(w).toMatchObject({ type: 'text', text: 'Your words' });
  expect(w.style.paint?.stops.length).toBe(3);
  await page.keyboard.press('Escape');

  // ---- Insert: Shape… the same way.
  await palette(page, 'insert shape');
  await expect(panel.locator('[data-gallery="shape"]')).toBeVisible();
  await panel.locator('[data-shape-tile="rect"]').first().click();
  await placeDrawn(page);
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  expect((await objects(page))[2]).toMatchObject({ type: 'shape' });

  // ---- A slider drag with a 1 s rest in the middle is one undo step (Outline width, under Outline in Look).
  await select(page, w, 0.1, 0.15);
  await openDrawer(page);
  const width = page.getByRole('slider', { name: 'Width' });
  await width.scrollIntoViewIfNeeded();
  const before = (await objects(page))[1]!.style.outline?.width;
  const wb = (await width.boundingBox())!;
  await page.mouse.move(wb.x + wb.width * 0.2, wb.y + wb.height / 2);
  await page.mouse.down();
  await page.mouse.move(wb.x + wb.width * 0.4, wb.y + wb.height / 2, { steps: 4 });
  await page.waitForTimeout(1000);
  await page.mouse.move(wb.x + wb.width * 0.7, wb.y + wb.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await objects(page))[1]!.style.outline?.width).not.toBe(before);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page))[1]!.style.outline?.width).toBe(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();

  // ---- The lock in the middle of the Angle slider's drag.
  await pickBend(page, 'textArchUp');
  await expect.poll(async () => (await objects(page))[1]!.warp?.preset).toBe('textArchUp');
  const angle = page.getByRole('slider', { name: 'Angle' });
  await angle.scrollIntoViewIfNeeded();
  const ab = (await angle.boundingBox())!;
  await page.mouse.move(ab.x + ab.width * 0.5, ab.y + ab.height / 2);
  await page.mouse.down();
  await page.mouse.move(ab.x + ab.width * 0.3, ab.y + ab.height / 2, { steps: 4 });
  await expect.poll(async () => (await objects(page))[1]!.warp?.adj?.[0]?.[1] ?? 0).not.toBe(0);
  const a = await hubApi(PORT);
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday', items: [{ id: 'it', kind: 'presentation', presentationId: p.id }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await expect(page.locator('[data-live-banner]').first()).toBeVisible({ timeout: 15_000 });
  const atLive = (await editorState(page)).draft;
  await page.mouse.move(ab.x + ab.width * 0.05, ab.y + ab.height / 2, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const after = await editorState(page);
  // The drag goes on: the service has a copy of its own (design/39 §6).
  expect(after.draft).not.toEqual(atLive);
  expect(after.preview).toBeUndefined();
  const stored = (slidesOf(after.draft as PresentationRec)[0]!.objects[1] as TextRec).warp!.adj![0]![1];
  const readout = await page.locator('.look-slider', { has: angle }).locator('output').textContent();
  expect(readout).toBe(`${Math.round((stored / 60_000) * 10) / 10}°`);
  await expect(angle).toBeEnabled();
});

test('a detailed slide kept whole: the insert entries are off with a visible one-line reason', async ({
  page,
}) => {
  test.setTimeout(120_000);
  // A heavy slide made into its full form by the domain's own heavyForm (e2e/slidefiles.ts), its file uploaded.
  // The full slide parsed by the schema first, so its pages are named as the hub stores them.
  const objects = [...smallShapes(1200), ...wordsOf('Detailed', 'Kept whole')].map((o) =>
    SlideObject.parse(o),
  );
  const full = { id: 'heavy', objects } as Slide;
  const r = heavyForm(full, { why: ['count'] });
  if (!r.ok) throw new Error(`no slide file: ${r.reason}`);
  const a = await hubApi(PORT);
  await uploadSlideFile(a, r.file);
  const p = await deck('Kept whole', [r.standIn as unknown as Record<string, unknown>]);
  // Wide enough for WordArt on the island (below that it is under More…).
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, p.id, { edopts: ED1_OFF });
  const isl = island(page);
  const reason = isl.locator('[data-insert-reason]');
  await expect(reason).toBeVisible();
  await expect(reason).toHaveText('This detailed slide is kept whole: add a slide to place objects.');
  for (const name of ['+ Text', '+ Image', 'Shape', 'WordArt'])
    await expect(isl.getByRole('button', { name, exact: true })).toBeDisabled();
});

// ---- §4.10 measurements (report only) --------------------------------------------------------------------------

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

/** Click `trigger` in the page and time until `ready` holds, plus one frame (the tiles painted). */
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

/** Time until every bend preview shown in `scope` (in the viewport) has drawn. */
function bendTilesTime(page: Page, trigger: string, scope: string): Promise<number> {
  return page.evaluate(
    async ([trigger, scope]) => {
      const t0 = performance.now();
      document.querySelector<HTMLElement>(trigger as string)!.click();
      let revealed = false;
      // What a volunteer can see: the tiles the browser says intersect the viewport through every clipping panel.
      const visible = new Map<Element, boolean>();
      const io = new IntersectionObserver((es) => {
        for (const e of es) visible.set(e.target, e.isIntersecting);
      });
      const watched = new Set<Element>();
      try {
        for (;;) {
          await new Promise((r) => requestAnimationFrame(r));
          // Bring the view to the top of its panel, as a volunteer sees it after the tap.
          const root = document.querySelector<HTMLElement>(scope as string);
          if (root && !revealed) {
            root.scrollIntoView({ block: 'start' });
            revealed = true;
          }
          const arts = [...document.querySelectorAll<HTMLCanvasElement>(`${scope} canvas.bend-art`)];
          for (const c of arts)
            if (!watched.has(c)) {
              watched.add(c);
              io.observe(c);
            }
          const known = arts.every((c) => visible.has(c));
          const shown = arts.filter((c) => visible.get(c));
          if (known && shown.length && shown.every((c) => c.dataset.drawn === '1')) break;
          if (performance.now() - t0 > 15_000)
            throw new Error(
              `bend tiles timeout: ${arts.length} tiles, ${shown.length} shown, ${shown.filter((c) => c.dataset.drawn === '1').length} drawn`,
            );
        }
      } finally {
        io.disconnect();
      }
      return performance.now() - t0;
    },
    [trigger, scope] as const,
  );
}

/**
 * Frame time while a slider is dragged: one value per frame for `n` frames, set as a drag sets it (the native
 * input event React listens to). Each frame's busy time is from the start of its animation-frame callbacks to a
 * task posted from them (which runs after the frame's style, layout and paint): what the update costs per frame.
 */
function sliderFrames(page: Page, label: string, n: number): Promise<{ busy: number[]; gaps: number[] }> {
  return page.evaluate(
    async ([label, n]) => {
      const el = document.querySelector<HTMLInputElement>(`input[type=range][aria-label="${label}"]`);
      if (!el) throw new Error(`no slider ${label}`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const min = Number(el.min);
      const max = Number(el.max);
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const busy: number[] = [];
      const gaps: number[] = [];
      const ch = new MessageChannel();
      let last = 0;
      for (let i = 0; i < (n as number); i++) {
        await new Promise<void>((done) => {
          requestAnimationFrame((t) => {
            if (last) gaps.push(t - last);
            last = t;
            const start = performance.now();
            const v = min + ((max - min) * ((i % 40) + 1)) / 42;
            setter.call(el, String(v));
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
      return { busy, gaps };
    },
    [label, n] as const,
  );
}

/** Frame busy time while the pointer rests on each Style tile in turn (the 80 ms hover preview). */
async function hoverFrames(page: Page, passes: number): Promise<number[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __iwBusy: number[]; __iwOn: boolean };
    w.__iwBusy = [];
    w.__iwOn = true;
    const ch = new MessageChannel();
    const tick = () => {
      if (!w.__iwOn) return;
      requestAnimationFrame(() => {
        const start = performance.now();
        ch.port1.onmessage = () => {
          w.__iwBusy.push(performance.now() - start);
          tick();
        };
        ch.port2.postMessage(0);
      });
    };
    tick();
  });
  // 0.16.0 OPTIONS_PANEL_ON: the Style tiles open from the Look group's "Style" button.
  await page.locator('[data-look-style-open]').click();
  const tiles = page.locator('[data-look-style-pop] [data-look]');
  await expect(tiles).toHaveCount(8);
  const n = await tiles.count();
  for (let k = 0; k < passes; k++)
    for (let i = 0; i < n; i++) {
      await tiles.nth(i).hover();
      await page.waitForTimeout(160);
    }
  await page.mouse.move(5, 5);
  await page.keyboard.press('Escape');
  return page.evaluate(() => {
    const w = window as unknown as { __iwBusy: number[]; __iwOn: boolean };
    w.__iwOn = false;
    return w.__iwBusy;
  });
}

test('§4.10 timings: galleries, bend tiles, slider and hover frames on a 12 MP slide and a 240-slide deck', async ({
  page,
}) => {
  test.setTimeout(900_000);
  const a = await hubApi(PORT);
  const photo = join(OUT, 'photo-12mp.jpg');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=4000x3000', '-frames:v', '1', '-q:v', '3', photo]);
  const media = await uploadMedia(a, photo, 'image/jpeg');
  const picture = {
    id: 'photo',
    type: 'image',
    mediaId: media.id,
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    fit: 'cover',
    opacity: 1,
  };
  const body = (k: number) => ({
    id: `b${k}`,
    type: 'text',
    box: { x: 160, y: 260, w: 1600, h: 700, rotation: 0 },
    text: `Verse ${k}\nGrace that taught my heart to fear, and grace my fears relieved;\nHow precious did that grace appear the hour I first believed.`,
    style: { fontFamily: 'Inter', fontSizePx: 64, color: white },
    opacity: 1,
  });
  const big = await deck('Big', [
    { id: 's0', objects: [picture, title('t0', 'Photo')] },
    ...Array.from({ length: 239 }, (_, k) => ({
      id: `s${k + 1}`,
      objects: [title(`t${k + 1}`, `Slide ${k + 1}`), body(k)],
    })),
  ]);
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, big.id, { edopts: ED1_CLOSE_OFF });
  const out: Record<string, unknown> = { deckSlides: 240, photo: '4000x3000 JPEG covering slide 1' };

  // Gallery open to first tiles: WordArt looks, shapes (island), 20 each.
  const looks: number[] = [];
  const shapes: number[] = [];
  for (let i = 0; i < 20; i++) {
    looks.push(await openTime(page, '[data-insert-kind="wordart"]', '.ins-pop [data-look]', 8));
    await page.keyboard.press('Escape');
    await frames(page);
    shapes.push(await openTime(page, '[data-insert-kind="shape"]', '.ins-pop [data-shape-tile]', 8));
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.galleryOpenLooksMs = summary(looks);
  out.galleryOpenShapesMs = summary(shapes);

  // A WordArt on the photo slide, then the effects gallery of the photo (bar).
  await island(page).getByRole('button', { name: 'WordArt', exact: true }).click();
  await page.locator('.ins-pop [data-look="both"]').click();
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  await page.keyboard.press('Escape');
  const w = (await objects(page))[2]!;
  const photoObj = (await objects(page))[0]!;
  await select(page, photoObj, 0.05, 0.95);
  const fx: number[] = [];
  for (let i = 0; i < 20; i++) {
    fx.push(await openTime(page, '[data-bar-action="effects"]', '.ins-pop [data-tile]', 3));
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.galleryOpenEffectsMs = summary(fx);

  // Bend tiles (the bar's six), after the painter is cached: the first open loads it and is reported apart.
  await select(page, w, 0.1, 0.15);
  const bar: number[] = [];
  for (let i = 0; i < 21; i++) {
    try {
      bar.push(await bendTilesTime(page, '[data-bar-action="bend"]', '.bend-pop'));
    } catch (e) {
      await page.screenshot({ path: `${OUT}/bend-bar-fail-${i}.png` });
      throw e;
    }
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.bendBarFirstMs = Math.round(bar[0]! * 10) / 10;
  out.bendBarCachedMs = summary(bar.slice(1));

  // All bends (panel): the tiles in view drawn, 10 times.
  await openDrawer(page);
  const all: number[] = [];
  for (let i = 0; i < 10; i++) {
    all.push(await bendTilesTime(page, '[data-look-bend-open]', '.all-bends'));
    await page.locator('.all-bends-back').click();
    await frames(page);
  }
  out.allBendsInViewMs = summary(all);

  // Slider frames on the 12 MP slide: a flat effect (Outline width) and the bend (Angle, Arch up).
  const flat = await sliderFrames(page, 'Width', 120);
  out.photoSlideOutlineSlider = { busyMs: summary(flat.busy), frameGapMs: summary(flat.gaps) };
  await pickBend(page, 'textArchUp');
  await expect.poll(async () => (await objects(page))[2]!.warp?.preset).toBe('textArchUp');
  const bent = await sliderFrames(page, 'Angle', 120);
  out.photoSlideAngleSlider = { busyMs: summary(bent.busy), frameGapMs: summary(bent.gaps) };
  const hov = await hoverFrames(page, 3);
  out.photoSlideHoverStyle = { busyMs: summary(hov) };

  // The same on a text slide of the 240-slide deck (every change runs over the whole presentation).
  await page.keyboard.press('Escape');
  await openSlide(page, 121);
  const t = slidesOf((await editorState(page)).draft as PresentationRec)[120]!.objects[1]!;
  await select(page, t, 0.1, 0.1);
  await openDrawer(page);
  const deckFlat = await sliderFrames(page, 'Width', 120);
  out.deckOutlineSlider = { busyMs: summary(deckFlat.busy), frameGapMs: summary(deckFlat.gaps) };
  const deckHov = await hoverFrames(page, 3);
  out.deckHoverStyle = { busyMs: summary(deckHov) };

  writeFileSync(`${OUT}/timing.json`, `${JSON.stringify(out, null, 2)}\n`);
  test.info().annotations.push({ type: 'timing', description: JSON.stringify(out) });
});
