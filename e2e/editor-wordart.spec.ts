import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  canvasPoint,
  editorHub,
  editorState,
  frames,
  type Obj,
  editorReady,
  openEditor,
  openPanelGroup,
  opOrigin,
  type PresentationRec,
  saveAndReload,
  slidesOf,
  ED1_CLOSE_OFF,
} from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import { apiJson, liveEvent } from './pptxlive.ts';

/**
 * Track W, WordArt editing on a laptop (design-editor-tools §3.1, §4.9): its port is e2e/ports.ts row
 * 'editor-wordart'.
 * - The island's WordArt gallery inserts "Outline + shadow" in one tap: unbent, "Your words" selected for typing,
 *   the gallery closed; typing replaces the words.
 * - Bend on the bar while the box is in inline edit: Arch up ends the edit, and the canvas draws the words bent
 *   (after a blur: ink in the box's top quarter and none in its middle, where the flat words were).
 * - The Angle slider (Arch up's adjust) moved by keys is one undo step; save and reload keep the warp exactly.
 * - None makes it flat again (the field removed); the live lock disables Bend and the Text look. (0.16.0 ships
 *   OPTIONS_PANEL_ON on: the panel's Text look is in its Look group, Bend one "Bend: …" button opening All bends.)
 * The same walk on the shipped build (0.16.0 ships every ed1 switch on but GRID_BATCH_ON; no `?edopts`): WordArt
 * is "WordArt" in the palette (no island button), the bar's one Effects holds the looks and the common bends, the
 * Angle slider sits in the options panel's Look group, and the live lock disables Effects and the Text look.
 */
const PORT = portOf('editor-wordart');
const OUT = 'test-results/editor-wordart';
const white = { r: 255, g: 255, b: 255, a: 1 };
let hub: HubProcess;

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

type TextRec = Obj & { text: string; warp?: { preset: string; adj?: [string, number][] } };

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

const objects = async (page: Page): Promise<TextRec[]> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects as TextRec[];
const island = (page: Page) => page.getByRole('group', { name: 'Insert onto slide' });

/**
 * The bright ink (the white words) in two parts of the box on the canvas: its top quarter and its middle (rows
 * 40-60 %, columns 35-65 %). Flat words centred in the box ink the middle and not the top; Arch up puts them on
 * the top of the arc, so the top has ink and the middle none.
 */
async function ink(page: Page, o: Obj): Promise<{ top: number; middle: number }> {
  const a = await canvasPoint(page, o.box.x, o.box.y);
  const b = await canvasPoint(page, o.box.x + o.box.w, o.box.y + o.box.h);
  const png = await page.screenshot({ clip: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } });
  const px = decodePng(png);
  const count = (x0: number, y0: number, x1: number, y1: number) => {
    let n = 0;
    for (let y = Math.floor(y0 * px.height); y < Math.floor(y1 * px.height); y++)
      for (let x = Math.floor(x0 * px.width); x < Math.floor(x1 * px.width); x++) {
        const i = (y * px.width + x) * 4;
        if (Math.min(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) > 200) n++;
      }
    return n;
  };
  return { top: count(0, 0, 1, 0.25), middle: count(0.35, 0.4, 0.65, 0.6) };
}

/** Click an empty part of the slide (nothing selected, nothing edited). */
async function blur(page: Page): Promise<void> {
  const p = await canvasPoint(page, 60, 1040);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await editorState(page)).objectId ?? '').toBe('');
  await frames(page);
}

test('insert WordArt, type, bend it from the bar in inline edit, adjust, save and reload, None', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck('WordArt');
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
  const isl = island(page);

  // One tap on a look inserts; the gallery closes; the words are selected for typing.
  await isl.getByRole('button', { name: 'WordArt', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: 'WordArt' });
  await expect(gallery).toBeVisible();
  await expect(gallery.locator('[data-look]')).toHaveCount(8);
  await gallery.locator('[data-look="both"]').click();
  await expect(gallery).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const w = (await objects(page))[1]!;
  expect(w).toMatchObject({ type: 'text', text: 'Your words' });
  expect(w.warp).toBeUndefined();
  expect(w.box.x + w.box.w / 2).toBe(960);
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(w.id);
  await page.keyboard.type('Rejoice');
  await expect.poll(async () => (await objects(page))[1]!.text).toBe('Rejoice');

  // The flat words' ink, measured with nothing selected.
  await blur(page);
  const flat = await ink(page, w);
  expect(flat.middle).toBeGreaterThan(50);
  expect(flat.top).toBe(0);

  // Back into inline edit; Bend → Arch up ends the edit and bends the words.
  const c = await canvasPoint(page, w.box.x + w.box.w / 2, w.box.y + w.box.h / 2);
  await page.mouse.dblclick(c.x, c.y);
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(w.id);
  await page.locator('[data-bar-action="bend"]').click();
  const pop = page.getByRole('dialog', { name: 'Bend' });
  await expect(pop).toBeVisible();
  await pop.locator('[data-tile="textArchUp"]').click();
  await expect(pop).toHaveCount(0);
  await expect.poll(async () => (await objects(page))[1]!.warp?.preset).toBe('textArchUp');
  await expect.poll(async () => (await editorState(page)).inline?.objectId ?? '').toBe('');
  await blur(page);
  await expect
    .poll(
      async () => {
        const bent = await ink(page, w);
        return bent.top > 50 && bent.middle === 0;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await page.screenshot({ path: `${OUT}/arch-up.png` });

  // The Angle slider in the Text look: five key presses are one undo step.
  const mid = await canvasPoint(page, w.box.x + 40, w.box.y + 40);
  await page.mouse.click(mid.x, mid.y);
  await expect.poll(async () => (await editorState(page)).objectId).toBe(w.id);
  await page.getByRole('button', { name: 'More object options' }).click();
  // 0.16.0 OPTIONS_PANEL_ON: the Text look is in the Look group, folded for a box made here.
  await openPanelGroup(page, 'look');
  const angle = page.getByRole('slider', { name: 'Angle' });
  await angle.scrollIntoViewIfNeeded();
  await angle.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await objects(page))[1]!.warp?.adj?.[0]?.[0]).toBe('adj');
  const adjusted = (await objects(page))[1]!.warp!;
  expect(adjusted.adj![0]![1]).toBe((180 - 5) * 60_000);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page))[1]!.warp).toEqual({ preset: 'textArchUp' });
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page))[1]!.warp).toEqual(adjusted);

  // Save and reload: the stored warp is the one drawn.
  const a = await hubApi(PORT);
  const saved = await saveAndReload(page, a, p.id);
  const stored = slidesOf(saved)[0]!.objects[1] as TextRec;
  expect(stored.warp).toEqual(adjusted);

  // None: flat again, the field gone.
  const again = await canvasPoint(page, w.box.x + 40, w.box.y + 40);
  await page.mouse.click(again.x, again.y);
  await expect.poll(async () => (await editorState(page)).objectId).toBe(w.id);
  const drawerOpen = (await page.locator('.editor.drawer-open').count()) > 0;
  if (!drawerOpen) await page.getByRole('button', { name: 'More object options' }).click();
  await openPanelGroup(page, 'look');
  // 0.16.0 OPTIONS_PANEL_ON: the Bend row is one "Bend: Arch up" button opening All bends, None first.
  await expect(page.locator('[data-look-bend-open]')).toHaveText('Bend: Arch up');
  await page.locator('[data-look-bend-open]').click();
  await page.locator('[data-look-view="all-bends"] [data-bend="none"]').click();
  await expect.poll(async () => 'warp' in (await objects(page))[1]!).toBe(false);

  // The live lock: Bend and the Text look are disabled.
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday', items: [{ id: 'it', kind: 'presentation', presentationId: p.id }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await expect(page.locator('[data-locked-banner]').first()).toBeVisible({ timeout: 15_000 });
  const before = (await editorState(page)).draft;
  // The Bend and Style buttons (the only ways to the bends and the looks in the panel) are disabled.
  await expect(page.locator('[data-look-row="bend"] [data-look-bend-open]')).toBeDisabled();
  await expect(page.locator('[data-look-row="style"] [data-look-style-open]')).toBeDisabled();
  await expect(isl.getByRole('button', { name: 'WordArt', exact: true })).toBeDisabled();
  expect((await editorState(page)).draft).toEqual(before);
});

test('the same on the shipped build (ed1 switches on): palette WordArt, Effects bends in inline edit, Look Angle, None, lock', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck('WordArt on');
  await page.setViewportSize({ width: 1600, height: 900 });
  await login(page, opOrigin(PORT));
  await page.goto(`${opOrigin(PORT)}/#/edit/${encodeURIComponent(p.id)}`);
  await editorReady(page, p.id);
  const isl = island(page);
  // WordArt is out of Insert: the palette's "WordArt" finds Text.
  await expect(isl.getByRole('button', { name: 'WordArt', exact: true })).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.locator('input').fill('WordArt');
  await page.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const w = (await objects(page))[1]!;
  expect(w.type).toBe('text');
  expect(w.warp).toBeUndefined();
  // The bar shows (the panel is closed): its Effects menu opened by itself.
  const menu = page.locator('[data-text-effects]');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Inline edit; Effects → Arch up ends the edit and bends the words.
  await blur(page);
  const c = await canvasPoint(page, w.box.x + w.box.w / 2, w.box.y + w.box.h / 2);
  await page.mouse.dblclick(c.x, c.y);
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(w.id);
  await page.locator('[data-bar-action="effects"]').click();
  await expect(menu).toBeVisible();
  await menu.locator('[data-tile="textArchUp"]').click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await objects(page))[1]!.warp?.preset).toBe('textArchUp');
  await expect.poll(async () => (await editorState(page)).inline?.objectId ?? '').toBe('');

  // The Angle slider in the panel's Look group: five key presses are one undo step.
  const mid = await canvasPoint(page, w.box.x + 40, w.box.y + 40);
  await page.mouse.click(mid.x, mid.y);
  await expect.poll(async () => (await editorState(page)).objectId).toBe(w.id);
  await page.getByRole('button', { name: 'More object options' }).click();
  const look = page.locator('[data-options-panel] [data-fold-group="look"]');
  if ((await look.locator('.fold-head').getAttribute('aria-expanded')) !== 'true')
    await look.locator('.fold-head').click();
  // The bend's Angle (the shadow row has an Angle of its own).
  const angle = look.locator('[data-look-row="bend"]').getByRole('slider', { name: 'Angle' });
  await angle.scrollIntoViewIfNeeded();
  await angle.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await objects(page))[1]!.warp?.adj?.[0]?.[0]).toBe('adj');
  const adjusted = (await objects(page))[1]!.warp!;
  expect(adjusted.adj![0]![1]).toBe((180 - 5) * 60_000);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page))[1]!.warp).toEqual({ preset: 'textArchUp' });
  await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
  await expect.poll(async () => (await objects(page))[1]!.warp).toEqual(adjusted);

  // None from the Look group's Bend button (All bends, None first): flat again, the field gone.
  await look.locator('[data-look-bend-open]').click();
  await look.locator('[data-look-view="all-bends"] [data-bend="none"]').click();
  await expect.poll(async () => 'warp' in (await objects(page))[1]!).toBe(false);

  // The live lock: Effects and the Text look are disabled.
  const a = await hubApi(PORT);
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday on', items: [{ id: 'it', kind: 'presentation', presentationId: p.id }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await expect(page.locator('[data-locked-banner]').first()).toBeVisible({ timeout: 15_000 });
  const before = (await editorState(page)).draft;
  await expect(look.locator('[data-look-row="bend"] [data-look-bend-open]')).toBeDisabled();
  await expect(look.locator('[data-look-row="style"] [data-look-style-open]')).toBeDisabled();
  await page.getByRole('button', { name: 'Close panel' }).click();
  await expect(page.locator('[data-bar-action="effects"]')).toBeDisabled();
  expect((await editorState(page)).draft).toEqual(before);
});

test('the bend previews draw as Effects opens, in a grid, without waiting for an idle page', async ({
  page,
}) => {
  // Chrome often gives no idle period after the menu opens. Here it never does to a callback with no timeout, so a
  // preview that waits for one fails every time and not only on most opens.
  await page.addInitScript(() => {
    const ask = window.requestIdleCallback.bind(window);
    window.requestIdleCallback = (f, o) => (o?.timeout ? ask(f, o) : 0);
  });
  const p = await deck('Bend previews');
  await page.setViewportSize({ width: 1600, height: 900 });
  await login(page, opOrigin(PORT));
  await page.goto(`${opOrigin(PORT)}/#/edit/${encodeURIComponent(p.id)}`);
  await editorReady(page, p.id);
  const o = (await objects(page))[0]!;
  const c = await canvasPoint(page, o.box.x + o.box.w / 2, o.box.y + o.box.h / 2);
  await page.mouse.click(c.x, c.y);
  const menu = page.locator('[data-text-effects]');
  // The first open loads the warp painter; the second has it.
  for (let i = 0; i < 2; i++) {
    // The pointer comes to the button from elsewhere, as a person's does.
    const away = await canvasPoint(page, 60, 1040);
    await page.mouse.move(away.x, away.y);
    await page.locator('[data-bar-action="effects"]').click();
    await expect(menu).toBeVisible();
    await expect(menu.locator('canvas.bend-art[data-drawn="1"]')).toHaveCount(6, { timeout: 5_000 });
    // Four equal tiles a row, None and the six bends, under the word "Bend".
    const row = menu.getByRole('group', { name: 'Bend' });
    const tiles = await row.locator('[data-tile]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      }),
    );
    expect(tiles).toHaveLength(7);
    expect(new Set(tiles.slice(0, 4).map((t) => t.y)).size).toBe(1);
    expect(tiles.slice(4).map((t) => t.x)).toEqual(tiles.slice(0, 3).map((t) => t.x));
    for (const t of tiles) expect(Math.abs(t.w - tiles[0]!.w)).toBeLessThanOrEqual(1);
    // The looks above stand in the same columns.
    const looks = await menu
      .locator('[data-look]')
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().x)));
    for (const i of [0, 1, 2, 3]) expect(Math.abs(looks[i]! - tiles[i]!.x)).toBeLessThanOrEqual(1);
    const word = (await row.locator('.preset-label').boundingBox())!;
    expect(word.y + word.height).toBeLessThanOrEqual(tiles[0]!.y);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});
