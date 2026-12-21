import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import {
  canvasPoint,
  clickObject,
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  openPanelGroup,
  type PresentationRec,
  saveAndReload,
  slidesOf,
  ED1_CLOSE_OFF,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { apiJson, liveEvent } from './pptxlive.ts';

/**
 * Track E, picture and shape effects on a laptop (design-editor-tools §3.3, §4.9): its port is e2e/ports.ts row
 * 'editor-effects'. Separate pixel probes on the editor canvas, each with nothing selected:
 * - Shadow (reflection off): the bar's `Effects ▾` → Strong (the popover closes on the click); a dark band right of and below the picture over a white
 *   backdrop, none before; the stored field is the Strong tile's value.
 * - Reflection: the panel's Reflection On; below the picture the canvas shows its bottom band mirrored (red, the
 *   picture's bottom half, not green, its top half), none before; the stored field is On's value.
 * - Shape glow: the panel's Glow Large; light around the shape on the black slide, none before.
 * - Options: the Distance slider moved by five key presses is one undo step; Undo removes it, then the glow.
 * - Save and reload keep every field; the live lock disables the rows and the bar action.
 */
const PORT = portOf('editor-effects');
const OUT = 'test-results/editor-effects';
let hub: HubProcess;

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

type Rec = Obj & {
  shadow?: { dx: number; dy: number; blur: number; color: { r: number; g: number; b: number; a: number } };
  glow?: { radius: number };
  reflection?: Record<string, number>;
  softEdge?: number;
};

const PIC = { x: 760, y: 140, w: 400, h: 300, rotation: 0 };
const SHAPE = { x: 1400, y: 700, w: 300, h: 200, rotation: 0 };

async function deck(): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  // A picture whose top half is green and bottom half red, so a mirrored copy below it starts red.
  const png = join(OUT, 'green-over-red.png');
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'color=c=0x00ff00:s=400x150,format=rgb24[t];color=c=0xff0000:s=400x150,format=rgb24[b];[t][b]vstack',
    '-frames:v',
    '1',
    png,
  ]);
  const m = await uploadMedia(a, png, 'image/png');
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Effects',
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
                // A white backdrop right of and below the picture, so its shadow shows (the slide is black).
                {
                  id: 'backdrop',
                  type: 'shape',
                  shape: 'rect',
                  box: { x: 1160, y: 140, w: 200, h: 400, rotation: 0 },
                  fill: { r: 255, g: 255, b: 255, a: 1 },
                  locked: true,
                },
                { id: 'pic', type: 'image', box: PIC, mediaId: m.id, fit: 'stretch' },
                {
                  id: 'shape',
                  type: 'shape',
                  shape: 'rect',
                  box: SHAPE,
                  fill: { r: 30, g: 60, b: 200, a: 1 },
                },
              ],
            },
          ],
        },
      ],
    },
  });
}

const objOf = async (page: Page, id: string): Promise<Rec> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.find((o) => o.id === id) as Rec;

/** Mean red, green and blue of a slide rectangle on the canvas (logical 1920 x 1080 coordinates). */
async function mean(page: Page, x: number, y: number, w: number, h: number) {
  const a = await canvasPoint(page, x, y);
  const b = await canvasPoint(page, x + w, y + h);
  const px = decodePng(
    await page.screenshot({
      clip: { x: a.x, y: a.y, width: Math.max(1, b.x - a.x), height: Math.max(1, b.y - a.y) },
    }),
  );
  let r = 0;
  let g = 0;
  let bl = 0;
  const n = px.width * px.height;
  for (let i = 0; i < n; i++) {
    r += px.data[i * 4]!;
    g += px.data[i * 4 + 1]!;
    bl += px.data[i * 4 + 2]!;
  }
  return { r: r / n, g: g / n, b: bl / n, l: (r + g + bl) / (3 * n) };
}

/** The probes, each measured with nothing selected (no selection frame or handles over the pixels). */
const probes = {
  /** Right of the picture over the white backdrop, below its top (where a down-right shadow falls). */
  shadowRight: (p: Page) => mean(p, PIC.x + PIC.w + 2, PIC.y + 60, 8, 180),
  /** Just below the picture, middle columns: the reflection's first rows. */
  belowPicture: (p: Page) => mean(p, PIC.x + 100, PIC.y + PIC.h + 4, 200, 20),
  /** Just outside the shape's left edge on the black slide. */
  beside: (p: Page) => mean(p, SHAPE.x - 10, SHAPE.y + 40, 6, 120),
};

async function blur(page: Page): Promise<void> {
  const p = await canvasPoint(page, 60, 1040);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await editorState(page)).objectId ?? '').toBe('');
  await frames(page);
}

async function select(page: Page, o: { id: string; box: Obj['box'] }): Promise<void> {
  await expect(async () => {
    await clickObject(page, o);
    expect((await editorState(page)).objectId).toBe(o.id);
  }).toPass({ timeout: 15_000 });
}

async function openPanel(page: Page): Promise<void> {
  if ((await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await frames(page);
}

test('picture shadow from the bar, reflection and shape glow from the panel, Options, undo, save, lock', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck();
  await page.setViewportSize({ width: 1600, height: 900 });
  await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
  await frames(page);

  // Baselines (nothing selected): white right of the picture, black below it and beside the shape.
  await blur(page);
  const base = {
    right: await probes.shadowRight(page),
    below: await probes.belowPicture(page),
    beside: await probes.beside(page),
  };
  expect(base.right.l).toBeGreaterThan(240);
  expect(base.below.l).toBeLessThan(20);
  expect(base.beside.l).toBeLessThan(20);

  // ---- Shadow probe (reflection off): the bar's Effects ▾ → Strong.
  await select(page, { id: 'pic', box: PIC });
  await page.locator('[data-bar-action="effects"]').click();
  const pop = page.getByRole('dialog', { name: 'Effects' });
  await expect(pop).toBeVisible();
  // Two rows only on the bar (Shadow, Soft edges) and More effects…
  await expect(pop.getByRole('group', { name: 'Shadow' })).toBeVisible();
  await expect(pop.getByRole('group', { name: 'Soft edges' })).toBeVisible();
  await expect(pop.getByRole('group', { name: 'Reflection' })).toHaveCount(0);
  await pop.getByRole('group', { name: 'Shadow' }).locator('[data-tile="strong"]').click();
  await expect
    .poll(async () => (await objOf(page, 'pic')).shadow)
    .toEqual({ dx: 8, dy: 8, blur: 18, color: { r: 0, g: 0, b: 0, a: 0.7 } });
  expect((await objOf(page, 'pic')).reflection).toBeUndefined();
  // A style popover on desktop closes on a click, as menus do (P3).
  await expect(pop).toHaveCount(0);
  await blur(page);
  await expect
    .poll(async () => (await probes.shadowRight(page)).l, { timeout: 15_000 })
    .toBeLessThan(base.right.l - 30);
  await page.screenshot({ path: `${OUT}/shadow.png` });

  // ---- Reflection probe: the panel's Reflection On, via the bar's More effects… link.
  await select(page, { id: 'pic', box: PIC });
  await page.locator('[data-bar-action="effects"]').click();
  await page.getByRole('dialog', { name: 'Effects' }).getByRole('button', { name: 'More effects…' }).click();
  const section = page.locator('[data-ed-section="picture-effects"]');
  await expect(section.locator('[data-fx-section="picture"]')).toBeVisible();
  await section.getByRole('group', { name: 'Reflection' }).locator('[data-tile="on"]').click();
  await expect
    .poll(async () => (await objOf(page, 'pic')).reflection)
    .toEqual({ stA: 0.5, stPos: 0, endA: 0, endPos: 0.5, blur: 1, dist: 0 });
  await blur(page);
  await expect
    .poll(
      async () => {
        const b = await probes.belowPicture(page);
        // Mirrored content: the picture's bottom band (red) right below it, not its top band (green).
        return b.r > 40 && b.r > 3 * b.g;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await page.screenshot({ path: `${OUT}/reflection.png` });

  // ---- Shape glow: the panel's Glow Large (white on the black slide).
  await select(page, { id: 'shape', box: SHAPE });
  await openPanel(page);
  // 0.16.0 OPTIONS_PANEL_ON: the Effects sit in the Look group (folded for a shape made here).
  await openPanelGroup(page, 'look');
  const shapeFx = page.locator('[data-ed-section="shape-effects"]');
  await shapeFx.getByRole('group', { name: 'Glow' }).locator('[data-tile="large"]').click();
  await expect
    .poll(async () => (await objOf(page, 'shape')).glow)
    .toEqual({ radius: 28, color: { r: 255, g: 255, b: 255, a: 0.8 } });
  // The 0.14.0 Shadow toggle is gone from the shape section (the Shadow row stands in).
  await expect(page.locator('[data-has-shadow]')).toHaveCount(0);
  await blur(page);
  await expect
    .poll(async () => (await probes.beside(page)).l, { timeout: 15_000 })
    .toBeGreaterThan(base.beside.l + 30);
  await page.screenshot({ path: `${OUT}/glow.png` });

  // ---- Options: five key presses on Distance are one undo step; then Undo removes the glow.
  await select(page, { id: 'shape', box: SHAPE });
  await openPanel(page);
  await openPanelGroup(page, 'look');
  // 0.16.0 OPTIONS_PANEL_ON: no Options disclosure; Shadow's sliders show under its row once it is on.
  await shapeFx.getByRole('group', { name: 'Shadow' }).locator('[data-tile="subtle"]').click();
  await expect.poll(async () => (await objOf(page, 'shape')).shadow?.blur).toBe(8);
  const distance = shapeFx.getByRole('slider', { name: 'Distance' });
  await distance.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => {
      const s = (await objOf(page, 'shape')).shadow!;
      return Math.round(Math.hypot(s.dx, s.dy));
    })
    .toBe(11);
  const undo = page.getByRole('button', { name: 'Undo', exact: true }).first();
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'shape')).shadow?.dx).toBe(4.243);
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'shape')).shadow).toBeUndefined();
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'shape')).glow).toBeUndefined();
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect.poll(async () => (await objOf(page, 'shape')).glow?.radius).toBe(28);

  // ---- Save and reload keep every field exactly.
  const a = await hubApi(PORT);
  const saved = await saveAndReload(page, a, p.id);
  const objs = slidesOf(saved)[0]!.objects as Rec[];
  expect(objs.find((o) => o.id === 'pic')).toMatchObject({
    shadow: { dx: 8, dy: 8, blur: 18 },
    reflection: { endPos: 0.5 },
  });
  expect(objs.find((o) => o.id === 'shape')).toMatchObject({ glow: { radius: 28 } });

  // ---- The live lock: the rows and the bar action are disabled; the draft does not change.
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday', items: [{ id: 'it', kind: 'presentation', presentationId: p.id }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await expect(page.locator('[data-locked-banner]').first()).toBeVisible({ timeout: 15_000 });
  await select(page, { id: 'pic', box: PIC });
  await openPanel(page);
  await openPanelGroup(page, 'look');
  const before = (await editorState(page)).draft;
  await expect(
    page.locator('[data-ed-section="picture-effects"] [data-tile="subtle"]').first(),
  ).toBeDisabled();
  // The bar's Effects ▾, where the floating bar shows under the lock, is disabled.
  await expect(page.locator('[data-bar-action="effects"]:not([disabled])')).toHaveCount(0);
  expect((await editorState(page)).draft).toEqual(before);
});
