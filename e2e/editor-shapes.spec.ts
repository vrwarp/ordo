import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { curvePoints, lineEnds, pieceMiddles } from '../apps/operator/src/views/editor/lineCurve.ts';
import { lineHandles } from '../apps/operator/src/views/editor/lineHandles.ts';
import { handleSizes, shapeHandles } from '../apps/operator/src/views/editor/shapeHandles.ts';
import type { ShapeObject } from '../packages/domain/src/index.ts';
import { CHART_LOOK_ON } from '../packages/domain/src/fx016.ts';
import { layoutChart } from '../packages/renderer/src/chart/layout.ts';
import {
  canvasPoint,
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  openSlide,
  placeDrawn,
  type PresentationRec,
  saveAndReload,
  slidesOf,
  ED1_CLOSE_OFF,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { apiJson } from './pptxlive.ts';

/**
 * Track S on a laptop (design-editor-tools §3.2, §3.5, §4.9): its port is e2e/ports.ts row 'editor-shapes'.
 * - Shape → 5-point star inserts a preset at the visible centre (its nearest legacy kind beside it), selected,
 *   the gallery closed; its yellow adjust handle dragged towards the centre deepens the points (one undo step);
 *   Change shape → Heart keeps the fill; two undos give the star back as inserted; Save and reload are equal.
 * - Line → Arrow inserts a legacy line with an arrow head.
 * - A callout (Speech bubble) inserts the bubble and its words, the words selected for typing (inline edit);
 *   typing replaces "Your words" (one undo step for the pair: shapeUi.test.ts).
 * - Progress is one item, the chart's (`PROGRESS_CHART_ONLY_ON`, owner 2026-12-19 evening: "one Progress item = the
 *   chart ... shape progress bar removed from Insert"): Insert has no shape Progress entry; Chart → Progress asks
 *   Goal and Raised and inserts one progress chart, Raised at 40 % of Goal, its label "$40,000 of $100,000", one undo
 *   step. The shape bar's Insert path (track, fill, label) is the switch's off path: insertProgress018.test.ts,
 *   insertNames.test.ts and shapeUi.test.ts.
 * - Measurements (report only, §4.10; test-results/editor-shapes/timing.json): gallery open to first tiles
 *   (Shape, All shapes, Progress = Chart → Progress form, Change shape), Adjust slider, handle drag and Change shape
 *   hover frame time on a slide with a 12 MP photo and on a 240-slide deck.
 */

const PORT = portOf('editor-shapes');
const white = { r: 255, g: 255, b: 255, a: 1 };
let hub: HubProcess;

test.beforeAll(async () => {
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

type Shape = Obj & {
  shape?: string;
  fill?: unknown;
  geom?: { preset?: string; adj?: [string, number][] };
  ends?: { head?: unknown; tail?: unknown };
  text?: string;
  chart?: {
    categories?: string[];
    fmts?: string[];
    groups: { series: { name?: string; values: number[]; labels?: { show: string[]; sep?: string } }[] }[];
  };
};

async function deck(title: string): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title,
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
                  id: 'title',
                  type: 'text',
                  box: { x: 160, y: 40, w: 1600, h: 160, rotation: 0 },
                  text: 'Welcome',
                  style: { fontFamily: 'Inter', fontSizePx: 96, color: white },
                  opacity: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  });
}

const objects = async (page: Page): Promise<Shape[]> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects as Shape[];
const island = (page: Page) => page.getByRole('group', { name: 'Insert onto slide' });

/** Open an island gallery (or, folded, the Insert panel's tile for it). */
async function openGallery(page: Page, label: string, kind: string): Promise<ReturnType<Page['getByRole']>> {
  const isl = island(page);
  const btn = isl.getByRole('button', { name: label, exact: true });
  if (await btn.isVisible()) {
    await btn.click();
    return page.getByRole('dialog', { name: label });
  }
  await isl.getByRole('button', { name: 'More…' }).click();
  const panel = page.getByRole('dialog', { name: 'Insert' });
  await panel.locator(`[data-insert-tile="${kind}"]`).click();
  return panel;
}

test('shapes: insert a star, drag its handle, change it to a heart, undo, save; arrows, callouts, progress', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck('Shapes');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
  const a = await hubApi(PORT);

  // Shape → 5-point star.
  let g = await openGallery(page, 'Shape', 'shape');
  await expect(g.getByRole('gridcell', { name: 'Rectangle', exact: true })).toBeVisible();
  await expect(g.getByText('Callouts (with text)')).toBeVisible();
  await g.getByRole('gridcell', { name: '5-point star' }).click();
  await expect(g).toHaveCount(0);
  await placeDrawn(page);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const star = (await objects(page))[1]!;
  expect(star).toMatchObject({ type: 'shape', shape: 'rect', geom: { preset: 'star5' } });
  expect(star.box.x + star.box.w / 2).toBe(960);
  expect(star.box.y + star.box.h / 2).toBe(540);
  expect((await editorState(page)).objectId).toBe(star.id);
  const fill = star.fill;
  expect(fill).toBeTruthy();

  // The floating bar has one Change shape (no legacy select).
  await expect(page.locator('[data-shape-action="change-shape"]').first()).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Shape geometry' })).toHaveCount(0);

  // Drag the yellow handle towards the star's centre: deeper points, one undo step.
  const [h] = shapeHandles('star5', star.box.w, star.box.h);
  const from = await canvasPoint(page, star.box.x + h!.x, star.box.y + h!.y);
  const to = await canvasPoint(page, star.box.x + h!.x, star.box.y + star.box.h * 0.45);
  await frames(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => ((await objects(page))[1]!.geom?.adj ?? [])[0]?.[0]).toBe('adj');
  const dragged = (await objects(page))[1]!;
  const adj = dragged.geom!.adj![0]![1];
  const [moved] = shapeHandles('star5', star.box.w, star.box.h, dragged.geom!.adj);
  expect(moved!.y).toBeGreaterThan(h!.y + 10);
  expect(dragged.box).toEqual(star.box);

  // Change shape → Heart: the fill stays.
  await page.locator('[data-shape-action="change-shape"]').first().click();
  const cs = page.getByRole('dialog', { name: 'Change shape' });
  await expect(cs.getByRole('gridcell', { name: '5-point star' })).toHaveAttribute('aria-pressed', 'true');
  await cs.getByRole('gridcell', { name: 'Heart', exact: true }).click();
  await expect(cs).toHaveCount(0);
  await expect.poll(async () => (await objects(page))[1]!.geom?.preset).toBe('heart');
  expect((await objects(page))[1]!.fill).toEqual(fill);
  expect((await objects(page))[1]!.geom?.adj).toBeUndefined();

  // Two undos: the heart, then the drag (one step each).
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await objects(page))[1]!.geom)
    .toEqual({ preset: 'star5', adj: [['adj', adj]] });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page))[1]!.geom).toEqual({ preset: 'star5' });

  // Line → Arrow.
  g = await openGallery(page, 'Line', 'line');
  await g.getByRole('gridcell', { name: 'Arrow', exact: true }).click();
  await placeDrawn(page);
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  const arrow = (await objects(page))[2]!;
  expect(arrow).toMatchObject({ shape: 'line', ends: { tail: { type: 'triangle' } } });
  expect(arrow.geom).toBeUndefined();

  // A speech bubble and its words, typed into at once.
  g = await openGallery(page, 'Shape', 'shape');
  await g.getByRole('gridcell', { name: 'Speech bubble', exact: true }).click();
  await placeDrawn(page);
  await expect.poll(async () => (await objects(page)).length).toBe(5);
  const [bubble, words] = (await objects(page)).slice(3);
  expect(bubble).toMatchObject({ geom: { preset: 'wedgeRectCallout' } });
  expect(words).toMatchObject({ type: 'text', text: 'Your words' });
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(words!.id);
  await page.keyboard.type('Hello');
  await expect.poll(async () => (await objects(page))[4]!.text).toBe('Hello');
  await page.keyboard.press('Escape');
  // Undo: the typing (one step), then the bubble and its words together (one step); redo gives both back.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page))[4]?.text).toBe('Your words');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await objects(page)).length).toBe(5);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await objects(page))[4]!.text).toBe('Hello');

  // Progress, one item: the chart's (PROGRESS_CHART_ONLY_ON). No shape entry in Insert; Chart → Progress asks Goal
  // and Raised (the shape bar's defaults), Insert: one progress chart, Raised 40 % of Goal, "$40,000 of $100,000".
  await expect(island(page).getByRole('button', { name: 'Progress', exact: true })).toHaveCount(0);
  g = await openGallery(page, 'Chart', 'chart');
  await g.getByRole('gridcell', { name: 'Progress', exact: true }).click();
  const form = page.locator('[data-gallery="progress-chart"]');
  await expect(form.getByLabel('Goal')).toHaveValue('100000');
  await expect(form.getByLabel('Raised')).toHaveValue('40000');
  await expect(form.getByLabel('Before numbers')).toHaveValue('$');
  await form.getByRole('button', { name: 'Insert progress chart' }).click();
  await expect.poll(async () => (await objects(page)).length).toBe(6);
  const progress = (await objects(page))[5]!;
  expect(progress.type).toBe('shape');
  const [goalS, raisedS] = progress.chart!.groups[0]!.series;
  expect([goalS!.name, raisedS!.name]).toEqual(['Goal', 'Raised']);
  expect(raisedS!.values[0]! / goalS!.values[0]!).toBeCloseTo(0.4, 2);
  // The label: the Raised value in the label format, " of ", the goal (the one category's text).
  expect(progress.chart!.fmts?.[0]).toBe('\\$#,##0');
  expect(progress.chart!.categories).toEqual(['$100,000']);
  expect(raisedS!.labels).toMatchObject({ show: ['value', 'category'], sep: ' of ' });
  expect(
    `$${raisedS!.values[0]!.toLocaleString('en-US')}${raisedS!.labels!.sep}${progress.chart!.categories![0]}`,
  ).toBe('$40,000 of $100,000');
  // As drawn (the renderer's chart layout of the saved data at the object's box, with the shipped CHART_LOOK_ON):
  // the track and the fill at 40 % of it, the track outlined (owner 2026-12-19 evening: "outlined track"), and the
  // label's words, as the 0.15.0 shape bar's track / fill / label were checked.
  const drawn = progress.chart as unknown as Parameters<typeof layoutChart>[0];
  const marks = layoutChart(drawn, progress.box.w, progress.box.h, (t) => t.length * 20, {
    look: CHART_LOOK_ON,
  })!;
  const [trackM, fillM] = marks.filter((m) => m.k === 'rect' && m.role === 'data') as Extract<
    (typeof marks)[number],
    { k: 'rect' }
  >[];
  expect(fillM!.w / trackM!.w).toBeCloseTo(0.4, 2);
  expect(fillM!.y).toBeCloseTo(trackM!.y, 6);
  expect(trackM!.line).toBeDefined();
  expect(drawn.lines[trackM!.line!]!.width).toBeGreaterThan(0);
  expect(marks.flatMap((m) => (m.k === 'text' ? [m.text] : []))).toContain('$40,000 of $100,000');
  // One undo step takes it away.
  await page
    .locator('.canvasbox')
    .first()
    .click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page)).length).toBe(5);

  await saveAndReload(page, a, p.id);
});

// ---- §4.10 measurements (report only; test-results/editor-shapes/timing.json) -------------------------------

const OUT = 'test-results/editor-shapes';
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

/** Click `trigger` and time until `count` of `ready` are in the page, plus one frame (painted). */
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

/** Start recording each frame's busy time: from its animation-frame callbacks to a task posted from them. */
async function busyStart(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __sBusy: number[]; __sOn: boolean };
    w.__sBusy = [];
    w.__sOn = true;
    const ch = new MessageChannel();
    const tick = () => {
      if (!w.__sOn) return;
      requestAnimationFrame(() => {
        const start = performance.now();
        ch.port1.onmessage = () => {
          w.__sBusy.push(performance.now() - start);
          tick();
        };
        ch.port2.postMessage(0);
      });
    };
    tick();
  });
}
const busyStop = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const w = window as unknown as { __sBusy: number[]; __sOn: boolean };
    w.__sOn = false;
    return w.__sBusy;
  });

/** A slider set once a frame for `n` frames, as a drag sets it; each frame's busy time (as busyStart). */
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

test('lines: width and arrowhead handles; a curve by its points; Double arrow back to Line', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const p = await deck('Lines');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
  const scale = async () =>
    (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!.width / 1920;
  const drag = async (o: Shape, from: { x: number; y: number }, by: { x: number; y: number }) => {
    const a = await canvasPoint(page, o.box.x + from.x, o.box.y + from.y);
    const b = await canvasPoint(page, o.box.x + from.x + by.x, o.box.y + from.y + by.y);
    await frames(page);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    await frames(page);
  };
  const last = async () => (await objects(page)).at(-1)! as Shape & ShapeObject;
  const insert = async (name: string, count: number) => {
    const g = await openGallery(page, 'Line', 'line');
    await g.getByRole('gridcell', { name, exact: true }).click();
    await placeDrawn(page);
    await expect.poll(async () => (await objects(page)).length).toBe(count);
  };

  await insert('Double arrow', 2);
  let o = await last();
  const at = async (kind: string) =>
    lineHandles(o, await scale(), handleSizes(false), curvePoints(o) ?? lineEnds(o), false).find(
      (h) => h.kind === kind,
    )!;
  const w = await at('width');
  await drag(o, w, { x: w.out.x * 10, y: w.out.y * 10 });
  await expect.poll(async () => (await last()).stroke!.width).toBeGreaterThan(20);
  o = await last();
  const t = await at('tail');
  await drag(o, t, { x: t.out.x * 90 + t.back.x * 90, y: t.out.y * 90 + t.back.y * 90 });
  await expect
    .poll(async () => (await last()).ends)
    .toMatchObject({ tail: { w: 'lg', len: 'lg' }, head: { w: 'med' } });
  expect((await last()).box).toEqual(o.box);
  for (const [tile, ends] of [
    ['Arrow', { tail: { type: 'triangle', w: 'lg', len: 'lg' } }],
    ['Line', undefined],
  ] as const) {
    await page.locator('[data-shape-action="change-shape"]').first().click();
    const cs = page.getByRole('dialog', { name: 'Change shape' });
    await cs.getByRole('gridcell', { name: tile, exact: true }).first().click();
    await expect.poll(async () => (await last()).ends).toEqual(ends);
  }

  // Its right end dragged down: the line turns, the left end stays, and no resize box is in the way.
  o = await last();
  await page.screenshot({ path: 'test-results/editor-shapes/line.png' });
  await drag(o, lineEnds(o)![1], { x: -100, y: 200 });
  const turned = await last();
  expect(turned.box.rotation).toBeGreaterThan(5);
  const r = (turned.box.rotation * Math.PI) / 180;
  const left = turned.box.x + turned.box.w / 2 - (Math.cos(r) * turned.box.w) / 2;
  expect(Math.abs(left - o.box.x)).toBeLessThan(1);

  // Drawn, as in Google Slides: a line from the press to the release, a shape between two corners, Escape for neither.
  const sweep = async (kind: 'Line' | 'Shape', name: string, a: [number, number], b: [number, number]) => {
    const g = await openGallery(page, kind, kind.toLowerCase());
    await g.getByRole('gridcell', { name, exact: true }).click();
    await page.locator('[data-draw-layer]').waitFor();
    const [p0, p1] = [await canvasPoint(page, ...a), await canvasPoint(page, ...b)];
    await page.mouse.move(p0.x, p0.y);
    await page.mouse.down();
    await page.mouse.move(p1.x, p1.y, { steps: 6 });
    if (name === 'Oval') await page.screenshot({ path: 'test-results/editor-shapes/drawing.png' });
    await page.mouse.up();
  };
  await sweep('Shape', 'Oval', [1500, 900], [1200, 700]);
  await expect.poll(async () => (await last()).shape).toBe('ellipse');
  const oval = await last();
  for (const [k, v] of Object.entries({ x: 1200, y: 700, w: 300, h: 200 }))
    expect(Math.abs(oval.box[k as 'x'] - v), k).toBeLessThan(3);
  await sweep('Line', 'Arrow', [300, 900], [700, 600]);
  await expect.poll(async () => (await objects(page)).length).toBe(4);
  expect((await last()).box.rotation).toBeCloseTo((Math.atan2(-300, 400) * 180) / Math.PI, 0);
  expect((await last()).box.w).toBeCloseTo(500, -1);
  const g = await openGallery(page, 'Shape', 'shape');
  await g.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
  await page.locator('[data-draw-layer]').waitFor();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-draw-layer]')).toHaveCount(0);
  expect((await objects(page)).length).toBe(4);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page)).length).toBe(2);

  // The curve: its middle, a control, a point added, and that point removed.
  await insert('Curved connector', 3);
  o = await last();
  await page.screenshot({ path: 'test-results/editor-shapes/curve-before.png' });
  await drag(o, curvePoints(o)![3]!, { x: 270, y: 20 });
  await expect.poll(async () => !!curvePoints(await last()) && !(await last()).geom!.preset).toBe(true);
  o = await last();
  const mid = curvePoints(o)![3]!;
  expect(o.box.x + mid.x).toBeCloseTo(960 + 270, -1);
  // An end, past its box: the box follows, the other end stays.
  await drag(o, curvePoints(o)![6]!, { x: 150, y: 200 });
  const grown = await last();
  expect(grown.box.h).toBeGreaterThan(o.box.h + 150);
  expect(grown.box.x + curvePoints(grown)![0]!.x).toBeCloseTo(o.box.x + curvePoints(o)![0]!.x, 0);
  await drag(grown, curvePoints(grown)![2]!, { x: -120, y: 60 });
  await expect.poll(async () => (await last()).geom).not.toEqual(grown.geom);
  o = await last();
  await drag(o, pieceMiddles(curvePoints(o)!)[0]!, { x: 0, y: -160 });
  await expect.poll(async () => curvePoints(await last())!.length).toBe(10);
  await page.screenshot({ path: 'test-results/editor-shapes/curve-after.png' });
  o = await last();
  const added = curvePoints(o)![3]!;
  const c = await canvasPoint(page, o.box.x + added.x, o.box.y + added.y);
  await page.mouse.dblclick(c.x, c.y);
  await expect.poll(async () => curvePoints(await last())!.length).toBe(7);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => curvePoints(await last())!.length).toBe(10);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => curvePoints(await last())!.length).toBe(7);
});

test('§4.10 timings: shape galleries, Adjust slider, handle drag and Change shape hover on a 12 MP slide and a 240-slide deck', async ({
  page,
}) => {
  test.setTimeout(900_000);
  mkdirSync(OUT, { recursive: true });
  const a = await hubApi(PORT);
  const photo = join(OUT, 'photo-12mp.jpg');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=4000x3000', '-frames:v', '1', '-q:v', '3', photo]);
  const media = await uploadMedia(a, photo, 'image/jpeg');
  const picture = {
    id: 'photo',
    type: 'image',
    mediaId: media.id,
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    fit: 'cover',
    opacity: 1,
  };
  const text = (id: string, y: number, h: number, t: string, px: number) => ({
    id,
    type: 'text',
    box: { x: 160, y, w: 1600, h, rotation: 0 },
    text: t,
    style: { fontFamily: 'Inter', fontSizePx: px, color: white },
    opacity: 1,
  });
  const big = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Big shapes',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            { id: 's0', objects: [picture, text('t0', 40, 160, 'Photo', 96)] },
            ...Array.from({ length: 239 }, (_, k) => ({
              id: `s${k + 1}`,
              objects: [
                text(`t${k + 1}`, 40, 160, `Slide ${k + 1}`, 96),
                text(`b${k}`, 260, 700, `Verse ${k}\nGrace that taught my heart to fear.`, 64),
              ],
            })),
          ],
        },
      ],
    },
  });
  // Wide enough for every entry on the island (none folded into More…).
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, big.id);
  const out: Record<string, unknown> = { deckSlides: 240, photo: '4000x3000 JPEG covering slide 1' };

  // Gallery open to first tiles (20 each): Shape (island), All shapes (187), Progress. Progress is the chart's
  // (PROGRESS_CHART_ONLY_ON, no shape entry): its open is Chart (island) to the Progress tile, plus the tile to the
  // Goal / Raised / Before numbers form, both timed each round and summed.
  await expect(page.locator('[data-insert-kind="progress"]')).toHaveCount(0);
  const shapes: number[] = [];
  const all: number[] = [];
  const prog: number[] = [];
  for (let i = 0; i < 20; i++) {
    shapes.push(await openTime(page, '[data-insert-kind="shape"]', '.ins-pop [data-shape-tile]', 8));
    all.push(await openTime(page, '.ins-pop .shp-all', '.ins-pop [data-shape-tile]', 187));
    await page.keyboard.press('Escape');
    await frames(page);
    const chart = await openTime(page, '[data-insert-kind="chart"]', '.ins-pop [data-chart="progress"]', 1);
    const form = await openTime(
      page,
      '.ins-pop [data-chart="progress"]',
      '.ins-pop [data-gallery="progress-chart"] input',
      3,
    );
    prog.push(chart + form);
    await page.keyboard.press('Escape');
    await frames(page);
  }
  out.galleryOpenShapesMs = summary(shapes);
  out.allShapesOpenMs = summary(all);
  out.galleryOpenProgressMs = summary(prog);

  /** A star on the open slide, its Change shape gallery, Adjust slider, handle drag and hover frames. */
  const measure = async (n: number, tag: string) => {
    await island(page).getByRole('button', { name: 'Shape', exact: true }).click();
    await page.locator('.ins-pop [data-shape-tile="star5"]').first().click();
    await placeDrawn(page);
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft as PresentationRec)[n]!.objects.length)
      .toBe(3);
    const star = slidesOf((await editorState(page)).draft as PresentationRec)[n]!.objects[2] as Shape;
    expect(star.geom?.preset).toBe('star5');
    const change: number[] = [];
    for (let i = 0; i < 20; i++) {
      change.push(
        await openTime(page, '[data-shape-action="change-shape"]', '.ins-pop [data-shape-tile]', 8),
      );
      await page.keyboard.press('Escape');
      await frames(page);
    }
    out[`${tag}ChangeShapeOpenMs`] = summary(change);
    // Hover over the Basic row's tiles (the 80 ms preview on the canvas), three passes.
    await page.locator('[data-shape-action="change-shape"]').first().click();
    const tiles = page.locator('.ins-pop [data-shape-tile]');
    await busyStart(page);
    for (let k = 0; k < 3; k++)
      for (let i = 5; i < 23; i++) {
        await tiles.nth(i).hover();
        await page.waitForTimeout(160);
      }
    await page.mouse.move(5, 5);
    out[`${tag}HoverChangeShape`] = { busyMs: summary(await busyStop(page)) };
    await page.keyboard.press('Escape');
    await frames(page);
    // The canvas handle dragged over 60 moves.
    const [h] = shapeHandles('star5', star.box.w, star.box.h);
    const from = await canvasPoint(page, star.box.x + h!.x, star.box.y + h!.y);
    const to = await canvasPoint(page, star.box.x + h!.x, star.box.y + star.box.h * 0.45);
    await frames(page);
    await busyStart(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 60 });
    await page.mouse.up();
    out[`${tag}HandleDrag`] = { busyMs: summary(await busyStop(page)) };
    await expect
      .poll(async () => {
        const s = slidesOf((await editorState(page)).draft as PresentationRec)[n]!.objects[2] as Shape;
        return s.geom?.adj?.length ?? 0;
      })
      .toBe(1);
    // The Adjust slider (Point depth) in the Object panel.
    if ((await page.locator('.editor.drawer-open').count()) === 0)
      await page.getByRole('button', { name: 'More object options' }).click();
    await expect(page.locator('input[type=range][aria-label="Point depth"]')).toBeVisible();
    out[`${tag}AdjustSlider`] = { busyMs: summary(await sliderFrames(page, 'Point depth', 120)) };
  };
  await measure(0, 'photoSlide');
  await page.keyboard.press('Escape');
  await openSlide(page, 121);
  await measure(120, 'deck');

  writeFileSync(`${OUT}/timing.json`, `${JSON.stringify(out, null, 2)}\n`);
  test.info().annotations.push({ type: 'timing', description: JSON.stringify(out) });
});
