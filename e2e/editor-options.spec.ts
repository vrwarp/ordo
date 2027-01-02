import { expect, type Page, test } from '@playwright/test';
import {
  canvasPoint,
  clickObject,
  editorHub,
  editorReady,
  editorState,
  frames,
  type Obj,
  opOrigin,
  type PresentationRec,
  type SlideRec,
  slidesOf,
} from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';
import { DEFAULT_LYRIC_STYLE, DEFAULT_THEME } from '../packages/domain/src/defaults.ts';

/**
 * ed1 (0.16.0) editor options on a laptop, on the shipped build: 0.16.0 ships every ed1 switch on (EDIT_LAYER_ON since
 * its close-016 rebuild) but GRID_BATCH_ON, so no `?edopts` is given and this walks the editor as it ships. EP-1 (last)
 * walks the shipped edit layer, and its explicit off path for one window (`?edopts=-editLayer`, editorOptions.ts
 * `windowOptions`): 0.15.0's drawing. Its port is e2e/ports.ts row 'editor-options'.
 * - EO-1: the text box's Rotation slider dragged is one undo step;
 * - EO-2: the text box's Line spacing shows without opening anything; an imported picture with a shadow opens its Look
 *   group by itself and the header says "Shadow"; a shape's Glow turned on shows its sliders under the row;
 * - EO-2b Look cuts: the text box's Look folded; Style, Bend (All bends with None), the Fill swatch's popover
 *   (hex, alpha), Glow Size under the Glow row once a glow is on, and the shadow Angle field all reached by keyboard,
 *   Style and Bend by touch (44 px);
 * - EO-7: every Style tile label whole, no colour pill clipped;
 * - EO-5: three shapes Shift-clicked, Distribute horizontally: equal gaps within 1 px, one Undo puts them back;
 *   follow-up 0.17.0 item 3 (`MULTI_SELECT_ONE_ON`): the panel's Select one picks one of them alone;
 * - EO-8: "WordArt" in the palette inserts a text box with effects and opens the text bar's Effects menu; with the
 *   Object panel open it opens the box's Look group instead, and no Effects menu pops open when the panel closes;
 * - EO-8/EO-2: the bar's Effects → "More effects…" opens the panel at its Look group;
 * - EO-4: a themed lyric box's Look override: "Reset to theme" in the Look header puts the theme's shadow back and
 *   drops the override, one Undo brings both back;
 * - EO-1: on a tablet-size Chromium viewport with touch (a coarse pointer; WebKit is not run here), the panel's
 *   slider fields are 44 px touch targets (the range input's box, the thumb's touch area).
 */
const PORT = portOf('editor-options');
let hub: HubProcess;

test.beforeAll(async () => {
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

const TEXT = { x: 200, y: 100, w: 600, h: 200, rotation: 0 };
const PIC = { x: 1000, y: 100, w: 400, h: 300, rotation: 0 };
const S = (x: number) => ({ x, y: 700, w: 160, h: 160, rotation: 0 });

async function deck(): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Options',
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
                  id: 'text',
                  type: 'text',
                  box: TEXT,
                  text: 'Amazing grace',
                  style: { fontFamily: 'Inter', fontSizePx: 60, color: { r: 255, g: 255, b: 255, a: 1 } },
                },
                {
                  id: 'pic',
                  type: 'shape',
                  shape: 'rect',
                  box: PIC,
                  fill: { r: 200, g: 200, b: 200, a: 1 },
                  shadow: { dx: 3.175, dy: -7.4, blur: 6, color: { r: 0, g: 0, b: 0, a: 0.6 } },
                  // From an imported file (its stored origin): Look opens itself for its shadow (EO-2b).
                  origin: { src: 'pptx', shapeId: 4 },
                },
                { id: 'a', type: 'shape', shape: 'rect', box: S(100), fill: { r: 200, g: 40, b: 40, a: 1 } },
                { id: 'b', type: 'shape', shape: 'rect', box: S(420), fill: { r: 40, g: 200, b: 40, a: 1 } },
                { id: 'c', type: 'shape', shape: 'rect', box: S(1300), fill: { r: 40, g: 40, b: 200, a: 1 } },
              ],
            },
          ],
        },
      ],
    },
  });
}

/**
 * Sign in and open the editor on `id` as the build ships it (no `?edopts`), or with `edopts` for this window only
 * (EP-1's off path: `-editLayer`, 0.15.0's drawing).
 */
async function openWithOptions(page: Page, id: string, edopts?: string): Promise<void> {
  await login(page, opOrigin(PORT));
  const q = edopts === undefined ? '' : `?edopts=${edopts}`;
  await page.goto(`${opOrigin(PORT)}/${q}#/edit/${encodeURIComponent(id)}`);
  await editorReady(page, id);
}

const objOf = async (page: Page, id: string) =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.find((o) => o.id === id) as Obj & {
    shadow?: unknown;
    glow?: { radius: number };
    warp?: { preset: string };
    style?: {
      color?: { r: number; g: number; b: number; a: number };
      outline?: unknown;
      glow?: { radius: number };
      shadow?: { dx: number; dy: number };
    };
  };

async function select(page: Page, o: { id: string; box: Obj['box'] }): Promise<void> {
  await expect(async () => {
    await clickObject(page, o);
    expect((await editorState(page)).objectId).toBe(o.id);
  }).toPass({ timeout: 15_000 });
}

async function openPanel(page: Page): Promise<void> {
  await frames(page);
  // On a coarse pointer the Object panel is docked (already shown); on a laptop it is the drawer.
  const docked = await page
    .locator('[data-options-panel]')
    .isVisible()
    .catch(() => false);
  if (!docked && (await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await frames(page);
}

/** Open a song in the editor's slide canvas (a song may open in its Lyric Script) as the build ships it. */
async function openSongWithOptions(page: Page, id: string): Promise<void> {
  await login(page, opOrigin(PORT));
  await page.goto(`${opOrigin(PORT)}/#/edit/${encodeURIComponent(id)}`);
  await expect.poll(async () => (await editorState(page).catch(() => undefined))?.id).toBe(id);
  const canvasBtn = page.getByRole('button', { name: /Slide canvas/ }).first();
  await expect(async () => {
    if (await canvasBtn.isVisible().catch(() => false)) await canvasBtn.click();
    await expect(page.locator('.canvasbox canvas').first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

test('the options panel, slider fields and the multi-selection panel (ed1, as shipped)', async ({ page }) => {
  test.setTimeout(180_000);
  const p = await deck();
  await openWithOptions(page, p.id);
  const undo = page.getByRole('button', { name: 'Undo', exact: true }).first();

  // ---- EO-2: the text box: Line spacing visible without opening anything.
  await select(page, { id: 'text', box: TEXT });
  await openPanel(page);
  const panel = page.locator('[data-options-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-fold-group="content"] [data-field="style.lineHeight"]')).toBeVisible();

  // ---- EO-2b: the text box's Look is folded (nothing in it came from an imported file).
  const lookHead = panel.locator('[data-fold-group="look"] .fold-head');
  await expect(lookHead).toHaveAttribute('aria-expanded', 'false');
  // ---- EO-7: the Style tiles' labels are whole (two lines allowed) and a colour pill's alpha field is not cut.
  // (EO-2b: the tiles open from Look's "Style" button.)
  await lookHead.click();
  await panel.locator('[data-look-style-open]').click();
  const labels = page.locator('[data-look-style-pop] .look-label');
  await expect(labels).toHaveCount(8);
  await expect(labels.first()).toBeVisible();
  const cut = await labels.evaluateAll((els) =>
    els.filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent),
  );
  expect(cut).toEqual([]);
  const pills = await page
    .locator('.color-pill')
    .evaluateAll(
      (els) => els.filter((e) => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 0.5).length,
    );
  expect(pills).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-look-style-pop]')).toHaveCount(0);
  await lookHead.click();

  // ---- EO-1: the Rotation slider dragged (pointer) is one undo step.
  const rot = panel.locator('[data-quick-row] input[type="range"][aria-label="Rotation"]');
  await expect(rot).toBeVisible();
  await rot.scrollIntoViewIfNeeded();
  const rb = (await rot.boundingBox())!;
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(rb.x + rb.width / 2 + i * 6, rb.y + rb.height / 2);
  await page.mouse.up();
  await expect.poll(async () => (await objOf(page, 'text')).box.rotation).not.toBe(0);
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'text')).box.rotation).toBe(0);

  // ---- EO-2: an imported shadow opens Look by itself, its header naming it.
  await select(page, { id: 'pic', box: PIC });
  const look = page.locator('[data-fold-group="look"]');
  await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');
  await expect(look.locator('.fold-summary')).toContainText('Shadow');
  // EO-3: shown as Distance 8.1 px and Angle 293°, nothing written by showing it.
  await expect(look.locator('input[type="number"][aria-label="Distance"]')).toHaveValue('8.1');
  await expect(look.locator('input[type="number"][aria-label="Angle"]')).toHaveValue('293');
  expect((await objOf(page, 'pic')).shadow).toEqual({
    dx: 3.175,
    dy: -7.4,
    blur: 6,
    color: { r: 0, g: 0, b: 0, a: 0.6 },
  });

  // ---- EO-2c: Glow turned on shows its sliders under its row.
  const glowRow = look.locator('[data-fx-row="glow"]');
  await expect(glowRow.locator('[data-fx-options="glow"]')).toHaveCount(0);
  await glowRow.locator('[data-tile="small"]').click();
  await expect.poll(async () => (await objOf(page, 'pic')).glow?.radius).toBeGreaterThan(0);
  await expect(glowRow.locator('[data-fx-options="glow"]')).toBeVisible();
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'pic')).glow).toBeUndefined();

  // ---- EO-5: three shapes Shift-clicked, Distribute horizontally: equal gaps, one Undo.
  await select(page, { id: 'a', box: S(100) });
  await page.keyboard.down('Shift');
  try {
    for (const [id, x] of [
      ['b', 420],
      ['c', 1300],
    ] as const) {
      const at = await canvasPoint(page, x + 80, 780);
      await page.mouse.click(at.x, at.y);
      await expect.poll(async () => (await editorState(page)).objectIds).toContain(id);
    }
  } finally {
    await page.keyboard.up('Shift');
  }
  const multi = page.locator('[data-multi-panel]');
  await expect(multi).toBeVisible();
  await multi.getByRole('button', { name: 'Space evenly horizontally' }).click();
  await expect
    .poll(async () => {
      const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((id) => objOf(page, id)));
      const g1 = b!.box.x - (a!.box.x + a!.box.w);
      const g2 = c!.box.x - (b!.box.x + b!.box.w);
      return Math.abs(g1 - g2) <= 1;
    })
    .toBe(true);
  await undo.click();
  await expect.poll(async () => (await objOf(page, 'b')).box.x).toBe(420);

  // ---- Follow-up 0.17.0 item 3 (MULTI_SELECT_ONE_ON): "Select one" under the heading lists the three in z order;
  // picking the middle one selects it alone and the panel shows that object.
  await expect.poll(async () => (await editorState(page)).objectIds).toEqual(['a', 'b', 'c']);
  const one = multi.getByRole('combobox', { name: 'Select one' });
  await one.click();
  const list = page.getByRole('listbox', { name: 'Select one' });
  await expect(list.getByRole('option')).toHaveCount(3);
  await list.getByRole('option').nth(1).click();
  await expect.poll(async () => (await editorState(page)).objectIds).toEqual(['b']);
  await expect(multi).toHaveCount(0);
  await openPanel(page);
  await expect(page.locator('[data-options-panel]')).toBeVisible();
  expect((await editorState(page)).objectId).toBe('b');

  // ---- EO-8: "WordArt" in the palette finds Text: a text box with the Outline + shadow look, its Effects menu open.
  await page.keyboard.press('Escape');
  // The floating bar shows with the Object panel closed (with it open, the new box's Look group opens instead).
  if ((await page.locator('.editor.drawer-open').count()) > 0)
    await page.getByRole('button', { name: 'Close panel' }).click();
  const before = slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length;
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.locator('input').fill('WordArt');
  await page.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);
  await expect
    .poll(async () => slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length)
    .toBe(before + 1);
  const added = slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.at(-1) as Obj & {
    style?: { outline?: unknown; shadow?: unknown };
  };
  expect(added.type).toBe('text');
  expect(added.style?.outline).toBeTruthy();
  expect(added.style?.shadow).toBeTruthy();
  await expect(page.locator('[data-text-effects]')).toBeVisible();
});

test('More effects… opens Look; a palette WordArt with the panel open shows its Look group, no menu later (EO-8)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const p = await deck();
  await openWithOptions(page, p.id);

  // The bar's Effects → More effects…: the panel opens at the box's Look group.
  await select(page, { id: 'text', box: TEXT });
  await expect(page.locator('.editor.drawer-open')).toHaveCount(0);
  await page.locator('[data-bar-action="effects"]').click();
  const menu = page.locator('[data-text-effects]');
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: 'More effects…' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator('.editor.drawer-open')).toHaveCount(1);
  const look = page.locator('[data-options-panel] [data-fold-group="look"]');
  await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');
  await expect(look.locator('[data-field="style.look"]')).toBeVisible();

  // With the panel open, "WordArt" in the palette: the new box's Look group opens (no hidden menu request).
  const before = slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length;
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.locator('input').fill('WordArt');
  await page.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);
  await expect
    .poll(async () => slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length)
    .toBe(before + 1);
  const added = slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.at(-1)!;
  await expect.poll(async () => (await editorState(page)).objectId).toBe(added.id);
  await expect(page.locator('.editor.drawer-open')).toHaveCount(1);
  await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');
  await expect(look.locator('[data-field="style.look"]')).toBeVisible();
  await expect(menu).toHaveCount(0);
  // The panel closed: the floating bar shows, its Effects menu stays closed.
  await page.getByRole('button', { name: 'Close panel' }).click();
  await expect(page.locator('[data-bar-action="effects"]')).toBeVisible();
  await frames(page);
  await page.waitForTimeout(300);
  await expect(menu).toHaveCount(0);
});

test('Reset to theme in the Look header of a themed lyric box: one step, undone by one Undo (EO-4)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const a = await hubApi(PORT);
  const own = { dx: 9, dy: 9, blur: 1, color: { r: 255, g: 0, b: 0, a: 1 } };
  const LYRIC = { x: 120, y: 700, w: 1680, h: 300, rotation: 0 };
  const song = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Reset hymn',
      kind: 'song',
      themeId: DEFAULT_THEME.id,
      sections: [
        {
          id: 'v1',
          label: 'Verse 1',
          short: 'V1',
          slides: [
            {
              id: 'l1',
              lyricObjectId: 'lyric',
              overrides: ['style.shadow'],
              objects: [
                {
                  id: 'lyric',
                  type: 'text',
                  box: LYRIC,
                  text: 'First line of the verse',
                  style: { ...DEFAULT_LYRIC_STYLE, shadow: own },
                  opacity: 1,
                },
              ],
            },
          ],
        },
      ],
    },
  });
  await openSongWithOptions(page, song.id);
  await select(page, { id: 'lyric', box: LYRIC });
  await openPanel(page);
  const slide = async () =>
    slidesOf((await editorState(page)).draft as PresentationRec)[0]! as SlideRec & { overrides?: string[] };
  const lyric = async () => (await slide()).objects[0] as Obj & { style: { shadow?: unknown } };
  const reset = page.locator('[data-options-panel] [data-theme-reset="look"]');
  await expect(reset).toBeVisible();
  // Only the group holding the override offers it.
  await expect(page.locator('[data-options-panel] [data-theme-reset="arrange"]')).toHaveCount(0);
  await reset.click();
  await expect.poll(async () => (await slide()).overrides ?? []).not.toContain('style.shadow');
  expect((await lyric()).style.shadow).toEqual(DEFAULT_THEME.text.shadow);
  await expect(reset).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(async () => (await slide()).overrides ?? []).toContain('style.shadow');
  expect((await lyric()).style.shadow).toEqual(own);
});

test('the Look cuts keep every removed control reachable by keyboard: Style, Bend, colour popover, Glow Size, Angle (EO-2b)', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const p = await deck();
  await openWithOptions(page, p.id);
  await select(page, { id: 'text', box: TEXT });
  await openPanel(page);
  const panel = page.locator('[data-options-panel]');
  const look = panel.locator('[data-fold-group="look"]');
  // Look folded (nothing imported); its header opens by keyboard.
  await look.locator('.fold-head').focus();
  await page.keyboard.press('Enter');
  await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');

  // Style → the eight tiles; arrow keys and Enter pick "Outline" (the second); the popover closes.
  await look.locator('[data-look-style-open]').focus();
  await page.keyboard.press('Enter');
  const pop = page.locator('[data-look-style-pop]');
  await expect(pop.locator('[data-look]')).toHaveCount(8);
  await pop.locator('[data-look="both"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(pop.locator('[data-look="outline"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => !!(await objOf(page, 'text')).style?.outline).toBe(true);
  await expect(pop).toHaveCount(0);
  // The pick closes the popover and gives the focus back to Style (not to the page).
  await expect(look.locator('[data-look-style-open]')).toBeFocused();

  // Bend: None → All bends; Arch up by keyboard; Back shows "Bend: Arch up"; None from All bends again.
  const bendBtn = look.locator('[data-look-bend-open]');
  await expect(bendBtn).toHaveText('Bend: None');
  await bendBtn.focus();
  await page.keyboard.press('Enter');
  const all = look.locator('[data-look-view="all-bends"]');
  await all.locator('[data-bend="textArchUp"]').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await objOf(page, 'text')).warp?.preset).toBe('textArchUp');
  await all.locator('.all-bends-back').focus();
  await page.keyboard.press('Enter');
  await expect(bendBtn).toHaveText('Bend: Arch up');
  await bendBtn.focus();
  await page.keyboard.press('Enter');
  await all.locator('[data-bend="none"]').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => 'warp' in (await objOf(page, 'text'))).toBe(false);
  await all.locator('.all-bends-back').click();

  // The Fill swatch: hex and alpha are in its popover; a typed hex is written.
  await expect(look.locator('[aria-label="Hex color"]')).toHaveCount(0);
  await look.locator('[aria-label="Text fill"]').focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('dialog', { name: /Paint picker|Color picker/ });
  const hex = picker.getByLabel('Hex color');
  await expect(hex).toBeVisible();
  await expect(picker.getByLabel('Opacity percentage')).toBeVisible();
  await hex.fill('#ff0000');
  await hex.press('Enter');
  await expect
    .poll(async () => (await objOf(page, 'text')).style?.color)
    .toMatchObject({ r: 255, g: 0, b: 0 });
  await page.keyboard.press('Escape');

  // Glow: no Size until a glow is on; Small by keyboard, then Size under the Glow row, arrow keys grow it.
  const glowRow = look.locator('[data-look-row="glow"]');
  await expect(look.getByRole('slider', { name: 'Size' })).toHaveCount(0);
  await glowRow.locator('[data-tile="small"]').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await objOf(page, 'text')).style?.glow?.radius ?? 0).toBeGreaterThan(0);
  const size = glowRow.getByRole('slider', { name: 'Size' });
  await expect(size).toBeVisible();
  const r0 = (await objOf(page, 'text')).style!.glow!.radius;
  await size.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await objOf(page, 'text')).style?.glow?.radius).toBe(r0 + 1);
  // Home takes Size to its least: the glow stays on (None turns it off), so the slider stays under the focus.
  await page.keyboard.press('Home');
  await expect.poll(async () => (await objOf(page, 'text')).style?.glow?.radius).toBe(1);
  await expect(size).toBeFocused();

  // Shadow: no direction chips in the panel; the Angle field writes any angle (135° here).
  await expect(look.locator('[aria-label="Shadow direction"]')).toHaveCount(0);
  const angle = look.locator('[data-shadow-angle] input[type="number"][aria-label="Angle"]');
  await angle.fill('135');
  await angle.press('Enter');
  await expect
    .poll(async () => {
      const sh = (await objOf(page, 'text')).style?.shadow;
      return sh ? Math.round((Math.atan2(sh.dy, sh.dx) * 180) / Math.PI) : undefined;
    })
    .toBe(135);
});

test.describe('on a tablet-size Chromium viewport with touch', () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  test('the slider fields are 44 px touch targets (EO-1)', async ({ page }) => {
    test.setTimeout(120_000);
    const p = await deck();
    await openWithOptions(page, p.id);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await select(page, { id: 'pic', box: PIC });
    await openPanel(page);
    const ranges = page.locator('[data-options-panel] .slider-num input[type="range"]');
    await expect(ranges.first()).toBeVisible();
    const small = await ranges.evaluateAll((els) =>
      els
        .filter((e) => e.getClientRects().length > 0)
        .map((e) => ({ name: e.getAttribute('aria-label'), h: Math.round(e.getBoundingClientRect().height) }))
        .filter((x) => x.h < 44),
    );
    expect(await ranges.count()).toBeGreaterThan(1);
    expect(small).toEqual([]);
  });

  test('the Look cuts by touch: Style and Bend open their tiles with a tap (EO-2b)', async ({ page }) => {
    test.setTimeout(120_000);
    const p = await deck();
    await openWithOptions(page, p.id);
    await select(page, { id: 'text', box: TEXT });
    await openPanel(page);
    const look = page.locator('[data-options-panel] [data-fold-group="look"]');
    await look.locator('.fold-head').tap();
    await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');
    // The swatch-only colour pills are the whole control: full touch size too.
    for (const b of ['[data-look-style-open]', '[data-look-bend-open]', '[aria-label="Text fill"]']) {
      const h = Math.round((await look.locator(b).boundingBox())!.height);
      expect(h, b).toBeGreaterThanOrEqual(44);
    }
    await look.locator('[data-look-style-open]').tap();
    await page.locator('[data-look-style-pop] [data-look="shadow"]').tap();
    await expect.poll(async () => !!(await objOf(page, 'text')).style?.shadow).toBe(true);
    await look.locator('[data-look-bend-open]').tap();
    await look.locator('[data-look-view="all-bends"] [data-bend="textArchUp"]').tap();
    await expect.poll(async () => (await objOf(page, 'text')).warp?.preset).toBe('textArchUp');
    await look.locator('[data-look-view="all-bends"] [data-bend="none"]').tap();
    await expect.poll(async () => 'warp' in (await objOf(page, 'text'))).toBe(false);
  });

  test('a text box inserted by touch: its Look group opens and the focus is on its Text look (track I §2.5)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const p = await deck();
    await openWithOptions(page, p.id);
    const count = slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length;
    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    await page.getByRole('dialog', { name: 'Insert' }).locator('[data-insert-tile="text"]').tap();
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects.length)
      .toBe(count + 1);
    const look = page.locator('[data-options-panel] [data-fold-group="look"]');
    await expect(look.locator('.fold-head')).toHaveAttribute('aria-expanded', 'true');
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-ed-section="textLook"]')))
      .toBe(true);
  });
});

/** EP-1's slide: three overlapping 600 x 400 shapes, the middle one half transparent (low, mid, top). */
async function layersDeck(): Promise<{ id: string; R: (x: number, y: number) => Obj['box'] }> {
  const a = await hubApi(PORT);
  const R = (x: number, y: number) => ({ x, y, w: 600, h: 400, rotation: 0 });
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Layers',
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
                  id: 'low',
                  type: 'shape',
                  shape: 'rect',
                  box: R(300, 200),
                  fill: { r: 30, g: 60, b: 220, a: 1 },
                },
                {
                  id: 'mid',
                  type: 'shape',
                  shape: 'ellipse',
                  box: R(600, 350),
                  fill: { r: 230, g: 40, b: 40, a: 1 },
                  opacity: 0.6,
                  stroke: { width: 6, color: { r: 255, g: 255, b: 255, a: 1 } },
                },
                {
                  id: 'top',
                  type: 'shape',
                  shape: 'rect',
                  box: R(900, 500),
                  fill: { r: 40, g: 200, b: 90, a: 0.5 },
                  radius: 40,
                },
              ],
            },
          ],
        },
      ],
    },
  });
  return { id: p.id, R };
}

/**
 * EP-1 (`EDIT_LAYER_ON`): the edit layer changes no pixel. Three overlapping shapes, the middle one half
 * transparent; its Opacity is stepped down and up again by keys (a burst that ends where it began), and the stage's
 * layers are composited in the page while the objects layer is drawn split around the middle shape (the low shape
 * and the top one from snapshots, close-016 ed2-rebuild), and again with that layer drawn whole at the same moment:
 * the two pictures are the same, pixel for pixel. Settled, the stage is the picture before the burst.
 * (Before the rebuild this compared the burst with the settled stage: the remount onto the edit layer had cached the
 * middle shape again, which a burst draws live with the switch off.)
 */
test('the edit layer changes no pixel: a burst composited equals the settled stage (EP-1)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { id, R } = await layersDeck();
  const p = { id };
  await openWithOptions(page, p.id);
  await select(page, { id: 'mid', box: R(600, 350) });
  await openPanel(page);
  const opacity = page.locator('[data-quick-row] input[type="range"][aria-label="Opacity"]');
  await expect(opacity).toBeVisible();
  /**
   * The stage's layer canvases composited in DOM order (what the browser stacks), kept in the page as `name`, once
   * the middle shape's opacity reads `opacity` and two frames have drawn it; how many layer canvases there were.
   * With `cached`, also once the three shapes' nodes are drawn from their caches again: a node changed twice within
   * `CACHE_SETTLE_MS` (here: the page's fonts loading as the panel opens, `useImageTick`) is drawn live until it
   * has rested, and a live draw's anti-aliased edges are not the cached copy's (0.15.0 d2-UX, with the edit layer
   * off as well). The stage itself does not move (its box and position were the same in the failing runs).
   */
  const composite = (name: string, cached = true) =>
    page.evaluate(
      async ({ name, want, cached }) => {
        type W = {
          __ordo: {
            editor(): {
              draft: { sections: { slides: { objects: { id: string; opacity?: number }[] }[] }[] };
            };
          };
          __shots?: Record<string, Uint8ClampedArray>;
        };
        const w = window as unknown as W;
        const midOpacity = () =>
          w.__ordo.editor().draft.sections[0]!.slides[0]!.objects.find((o) => o.id === 'mid')?.opacity;
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        for (let i = 0; i < 60 && midOpacity() !== want; i++) await frame();
        // The three 600 x 400 shapes' Konva nodes (Konva puts itself on the window).
        const shapes = () =>
          (
            window as unknown as {
              Konva: {
                stages: { find(s: string): { width(): number; height(): number; isCached(): boolean }[] }[];
              };
            }
          ).Konva.stages[0]!.find('Shape').filter((n) => n.width() === 600 && n.height() === 400);
        const allCached = () => {
          const s = shapes();
          return s.length === 3 && s.every((n) => n.isCached());
        };
        if (cached) for (let i = 0; i < 120 && !allCached(); i++) await frame();
        await frame();
        await frame();
        const all = [...document.querySelectorAll<HTMLCanvasElement>('.canvasbox .konvajs-content canvas')];
        const out = document.createElement('canvas');
        out.width = all[0]!.width;
        out.height = all[0]!.height;
        const c = out.getContext('2d')!;
        for (const cv of all) c.drawImage(cv, 0, 0);
        w.__shots = { ...w.__shots, [name]: c.getImageData(0, 0, out.width, out.height).data };
        // The same moment with the objects layer drawn whole (Konva's `toCanvas`, a draw onto another canvas, which
        // the split leaves alone: editLayerDraw.ts) in place of its canvas: `${name}-whole`. Whether the objects
        // layer's last draw was split around a burst (`editSplit`).
        type L = {
          attrs: { editSplit?: boolean };
          getCanvas(): { _canvas: HTMLCanvasElement; getPixelRatio(): number };
          toCanvas(c: object): HTMLCanvasElement;
        };
        const stage = (
          window as unknown as {
            Konva: { stages: { getLayers(): L[]; width(): number; height(): number }[] };
          }
        ).Konva.stages[0]!;
        const layers = stage.getLayers();
        c.clearRect(0, 0, out.width, out.height);
        for (const cv of all) {
          const l = layers.find((x) => x.getCanvas()._canvas === cv);
          const whole =
            l && 'editSplit' in l.attrs
              ? l.toCanvas({
                  x: 0,
                  y: 0,
                  width: stage.width(),
                  height: stage.height(),
                  pixelRatio: l.getCanvas().getPixelRatio(),
                })
              : cv;
          c.drawImage(whole, 0, 0);
        }
        w.__shots = { ...w.__shots, [`${name}-whole`]: c.getImageData(0, 0, out.width, out.height).data };
        const split = layers.some((l) => l.attrs.editSplit === true);
        // Only the middle shape is drawn live: a font that loads just then has all three drawn so for a moment.
        const alone = shapes().filter((n) => !n.isCached()).length === 1;
        return { layers: all.length, opacity: midOpacity(), cached: allCached(), split, alone };
      },
      { name, want: 0.6, cached },
    );
  /** Pixels (RGBA bytes) where two composites differ. */
  const differ = (x: string, y: string) =>
    page.evaluate(
      ({ x, y }) => {
        const s = (window as unknown as { __shots: Record<string, Uint8ClampedArray> }).__shots;
        const a = s[x]!;
        const b = s[y]!;
        if (a.length !== b.length) return -1;
        let n = 0;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
        return n;
      },
      { x, y },
    );
  const before = await composite('before');
  expect(before.cached).toBe(true);
  // The burst: down and up again, each change within 250 ms of the last, ending where it began.
  await opacity.focus();
  const press = async () => {
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowRight');
    }
    return composite('burst', false);
  };
  let burst = await press();
  // Not the moment to compare (see `alone`): once all rest, the burst again.
  for (let i = 0; i < 5 && !(burst.alone && burst.split); i++) {
    await expect.poll(async () => (await composite('before')).cached).toBe(true);
    burst = await press();
  }
  expect(burst.alone).toBe(true);
  // The read during the burst saw the objects layer drawn split around the middle shape (snapshots below and above
  // it, close-016 ed2-rebuild): not a settled read. The edit layer adds no layer canvas (no object changes layer).
  expect(burst.opacity).toBe(0.6);
  expect(burst.split).toBe(true);
  expect(burst.layers).toBe(before.layers);
  expect(before.split).toBe(false);
  await expect
    .poll(
      async () => {
        const c = await composite('settled');
        return c.cached && !c.split && c.layers;
      },
      { timeout: 5_000 },
    )
    .toBe(before.layers);
  // The split draw is the whole draw of the same moment, pixel for pixel (the middle shape is drawn live in its burst,
  // as with the switch off: 0.15.0 d2-UX); the whole draw read the same way equals the layer once settled.
  expect(await differ('burst', 'burst-whole')).toBe(0);
  expect(await differ('settled', 'settled-whole')).toBe(0);
  expect(await differ('before', 'settled')).toBe(0);
});

/**
 * EP-1 rebuild (close-016 ed2-rebuild): entering and leaving the edit layer remounts no object. The 0.16.0 trace found
 * that a burst's start and its settle each moved the edited object and every object above it to another layer, which
 * React does by unmounting and mounting them again (a new Konva node and a new cache for each: 40-107 ms at the start,
 * 16-38 ms at the settle on a 40-object slide). Here the three shapes' Konva nodes (their `_id`s, which a mount
 * renews) are read before a burst on the middle one, during it and once it has settled, twice over: the same nodes
 * throughout.
 */
test('entering and leaving the edit layer remounts no object (EP-1 rebuild)', async ({ page }) => {
  test.setTimeout(120_000);
  const { id, R } = await layersDeck();
  await openWithOptions(page, id);
  await select(page, { id: 'mid', box: R(600, 350) });
  await openPanel(page);
  const opacity = page.locator('[data-quick-row] input[type="range"][aria-label="Opacity"]');
  await expect(opacity).toBeVisible();
  /** The three 600 x 400 shapes' Konva node ids, in z order, and whether all three are drawn from their caches. */
  const ids = () =>
    page.evaluate(() => {
      const k = (
        window as unknown as {
          Konva: {
            stages: {
              find(s: string): { _id: number; width(): number; height(): number; isCached(): boolean }[];
            }[];
          };
        }
      ).Konva;
      const s = k.stages[0]!.find('Shape').filter((n) => n.width() === 600 && n.height() === 400);
      const layers = (
        k.stages[0] as unknown as {
          getLayers(): { attrs: { editSplit?: boolean; editSnapshots?: number } }[];
        }
      ).getLayers();
      return {
        ids: s.map((n) => n._id).sort((x, y) => x - y),
        cached: s.length === 3 && s.every((n) => n.isCached()),
        split: layers.some((l) => l.attrs.editSplit === true),
        snapshots: layers.reduce((a, l) => a + (l.attrs.editSnapshots ?? 0), 0),
      };
    });
  await expect.poll(async () => (await ids()).cached, { timeout: 10_000 }).toBe(true);
  const before = (await ids()).ids;
  // Snapshots drawn so far: the selection's, drawn while idle (again when the panel or the fonts drew objects anew).
  let drawnBefore = (await ids()).snapshots;
  expect(before).toHaveLength(3);
  await opacity.focus();
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowRight');
    }
    await frames(page);
    const during = await ids();
    expect(during.ids).toEqual(before);
    // Drawn split around the burst, from snapshots drawn at most once for it (not once a frame of its 8 changes):
    // none when the idle ones were still fresh.
    expect(during.split).toBe(true);
    expect(during.snapshots).toBeGreaterThanOrEqual(1);
    expect(during.snapshots - drawnBefore).toBeLessThanOrEqual(1);
    drawnBefore = during.snapshots;
    // Settled: every node cached again (the burst's node after CACHE_SETTLE_MS), still the same nodes.
    await expect.poll(async () => (await ids()).cached, { timeout: 5_000 }).toBe(true);
    const after = await ids();
    expect(after.ids).toEqual(before);
    expect(after.split).toBe(false);
  }
});

/**
 * EP-1's explicit off path (`?edopts=-editLayer`, the window's 0.15.0 drawing): no split draw is installed on the objects
 * layer, a burst draws the whole layer every frame (never split, no snapshot), and no object changes node either.
 */
test('the edit layer off for a window: a burst draws the whole objects layer, as 0.15.0 (EP-1 off path)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { id, R } = await layersDeck();
  await openWithOptions(page, id, '-editLayer');
  await select(page, { id: 'mid', box: R(600, 350) });
  await openPanel(page);
  const opacity = page.locator('[data-quick-row] input[type="range"][aria-label="Opacity"]');
  await expect(opacity).toBeVisible();
  const read = () =>
    page.evaluate(() => {
      const stage = (
        window as unknown as {
          Konva: {
            stages: {
              find(s: string): { _id: number; width(): number; height(): number }[];
              getLayers(): { attrs: { editSplit?: boolean; editSnapshots?: number } }[];
            }[];
          };
        }
      ).Konva.stages[0]!;
      const layers = stage.getLayers();
      return {
        ids: stage
          .find('Shape')
          .filter((n) => n.width() === 600 && n.height() === 400)
          .map((n) => n._id)
          .sort((x, y) => x - y),
        installed: layers.some((l) => 'editSplit' in l.attrs || 'editSnapshots' in l.attrs),
        canvases: document.querySelectorAll('.canvasbox .konvajs-content canvas').length,
      };
    });
  await frames(page);
  const before = await read();
  expect(before.ids).toHaveLength(3);
  expect(before.installed).toBe(false);
  await opacity.focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
  }
  await frames(page);
  expect(await read()).toEqual(before);
});

/**
 * EP-1 rebuild (close-016 ed2-check): no remount and no stale snapshot beyond a single selected object. Six
 * overlapping translucent shapes with shadows (the fourth turned; the second and fourth a group); bursts of nudges on:
 * one object, two objects far apart in z order (Shift-click), the group, one object with Undo and Redo inside the
 * burst, one in burst while an Undo moves an object outside its run, and one brought to the front, then sent to the
 * back, between bursts. Throughout, the six Konva nodes stay the
 * same (no unmount or mount), every burst is drawn split and within a few levels of the whole draw of that moment
 * (no stale snapshot), and once each settles the objects layer equals its whole draw, pixel for pixel.
 */
test('the edit layer across multi-select, a group, undo and z order: no remount, no stale picture (EP-1 rebuild)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const a = await hubApi(PORT);
  const W = [500, 510, 520, 530, 540, 550];
  const box = (i: number) => ({
    x: 200 + i * 180,
    y: 150 + i * 90,
    w: W[i]!,
    h: 380,
    rotation: i === 3 ? 12 : 0,
  });
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Layers 6',
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [
            {
              id: 's1',
              objects: W.map((_, i) => ({
                id: `o${i}`,
                type: 'shape',
                shape: i % 2 ? 'ellipse' : 'rect',
                box: box(i),
                fill: { r: (i * 70) % 255, g: (i * 110 + 40) % 255, b: (i * 50 + 100) % 255, a: 0.7 },
                opacity: 0.8,
                stroke: { width: 6, color: { r: 255, g: 255, b: 255, a: 1 } },
                shadow: { dx: 8, dy: 8, blur: 14, color: { r: 0, g: 0, b: 0, a: 0.5 } },
                ...(i === 1 || i === 3 ? { origin: { src: 'ordo', group: 1 } } : {}),
              })),
            },
          ],
        },
      ],
    },
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await openWithOptions(page, p.id);
  /** Node ids by width, the z order (widths), whether split, and the objects layer vs its whole draw now (bytes). */
  const probe = () =>
    page.evaluate((W) => {
      type N = { _id: number; width(): number };
      type L = {
        attrs: { editSplit?: boolean };
        children: N[];
        getCanvas(): { _canvas: HTMLCanvasElement; getPixelRatio(): number };
        toCanvas(c: object): HTMLCanvasElement;
      };
      const stage = (
        window as unknown as { Konva: { stages: { getLayers(): L[]; width(): number; height(): number }[] } }
      ).Konva.stages[0]!;
      const l = stage.getLayers().find((x) => 'editSplit' in x.attrs)!;
      const ids: Record<string, number> = {};
      const order: number[] = [];
      for (const n of l.children)
        if (W.includes(n.width())) {
          ids[String(n.width())] = n._id;
          order.push(n.width());
        }
      // Read through a copy: the layer canvas itself is never read back.
      const cv = l.getCanvas()._canvas;
      const copy = document.createElement('canvas');
      copy.width = cv.width;
      copy.height = cv.height;
      copy.getContext('2d')!.drawImage(cv, 0, 0);
      const s = copy.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
      const whole = l
        .toCanvas({
          x: 0,
          y: 0,
          width: stage.width(),
          height: stage.height(),
          pixelRatio: l.getCanvas().getPixelRatio(),
        })
        .getContext('2d')!
        .getImageData(0, 0, cv.width, cv.height).data;
      let diff = 0;
      let most = 0;
      for (let i = 0; i < s.length; i++)
        if (s[i] !== whole[i]) {
          diff++;
          // As it is seen: a colour counts by its alpha (a nearly clear pixel's stored colour is only rounding).
          const seen = (d: Uint8ClampedArray) => (i % 4 === 3 ? d[i]! : (d[i]! * d[i | 3]!) / 255);
          most = Math.max(most, Math.abs(seen(s) - seen(whole)));
        }
      return { ids, order: order.join(), split: !!l.attrs.editSplit, diff, most };
    }, W);
  const pick = async (i: number, shift = false) => {
    const b = box(i);
    const at = await canvasPoint(page, b.x + 30, b.y + b.h / 2);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(at.x, at.y);
    if (shift) await page.keyboard.up('Shift');
  };
  const sel = async () => (await editorState(page)).objectIds.join();
  const nudge = async (n: number, key = 'ArrowRight') => {
    for (let i = 0; i < n; i++) await page.keyboard.press(key);
    await frames(page);
  };
  const arrange = async (i: number, item: string) => {
    const b = box(i);
    const at = await canvasPoint(page, b.x + 30, b.y + b.h / 2);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Arrange' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await expect.poll(async () => Object.keys((await probe()).ids).length, { timeout: 10_000 }).toBe(6);
  // The first draw with every node cached lands a frame after the nodes are there.
  await expect.poll(async () => (await probe()).diff, { timeout: 5_000 }).toBe(0);
  const base = await probe();
  const during = async (label: string) => {
    const d = await probe();
    expect(d.ids, label).toEqual(base.ids);
    expect(d.split, label).toBe(true);
    // During the burst the objects under and over the run come from the snapshots: a stale one (an object where it
    // no longer is, or a reorder missed) differs from the whole draw by whole colours. The translucent, shadowed and
    // turned objects drawn into a snapshot and copied in differ from drawing them straight onto the layer by at most
    // 10 levels on their edges (measured, SwiftShader; 0 on the EP-1 slide above).
    expect(d.most, label).toBeLessThanOrEqual(16);
  };
  const settled = async (label: string) => {
    // Not split and the whole draw's very picture, in one reading: read one after the other, the first could be from
    // before the keys just pressed began their burst, and the second from inside it. What stays stale fails.
    let d = await probe();
    await expect
      .poll(
        async () => {
          d = await probe();
          return [d.split, d.diff];
        },
        { timeout: 5_000, message: label },
      )
      .toEqual([false, 0]);
    expect(d.ids, label).toEqual(base.ids);
    return d;
  };
  // The first selection brings its bar, whose letters may bring a font: every object is drawn again for it, once.
  await pick(2);
  await expect.poll(sel).toBe('o2');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await settled('the first selection');
  // One object.
  await pick(2);
  await expect.poll(sel).toBe('o2');
  await nudge(6);
  await during('one');
  await settled('one');
  // Two objects far apart in z order.
  await pick(0);
  await expect.poll(sel).toBe('o0');
  await pick(5, true);
  await expect.poll(sel).toBe('o0,o5');
  await nudge(6, 'ArrowDown');
  await during('two');
  await settled('two');
  // The group: a click on a member selects both.
  await pick(1);
  await expect.poll(sel).toBe('o1,o3');
  await nudge(6, 'ArrowLeft');
  await during('group');
  await settled('group');
  // Undo and Redo inside a burst.
  await pick(2);
  await expect.poll(sel).toBe('o2');
  await nudge(4);
  await page.keyboard.press('Control+z');
  await nudge(3, 'ArrowUp');
  await during('undo');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await settled('undo');
  // Undo reaching outside the burst run inside a burst: the fifth object nudged once (its own undo step), then a
  // burst on the third, then two Undos at once: the third moves back (still in burst) and the fifth, outside its run,
  // moves back too while the run is drawn split (its snapshot must be drawn again).
  await pick(4);
  await expect.poll(sel).toBe('o4');
  await nudge(30, 'ArrowDown');
  await page.waitForTimeout(800);
  await pick(2);
  await expect.poll(sel).toBe('o2');
  await nudge(4);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await frames(page);
  await during('undo outside');
  await settled('undo outside');
  // z order between bursts: to the front, a burst, to the back, a burst.
  await arrange(2, 'Bring to front');
  await expect.poll(async () => (await probe()).order).toBe('500,510,530,540,550,520');
  await nudge(4, 'ArrowDown');
  await during('front');
  await settled('front');
  await arrange(2, 'Send to back');
  await expect.poll(async () => (await probe()).order).toBe('520,500,510,530,540,550');
  await nudge(4, 'ArrowDown');
  await during('back');
  await settled('back');
});
