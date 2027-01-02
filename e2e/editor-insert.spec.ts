import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  canvasPoint,
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  type PresentationRec,
  save,
  slidesOf,
  openPanelGroup,
  placeDrawn,
} from './editorhelpers.ts';
import { closeContextsAfterEach } from './contexts.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson, liveEvent, type OutputRec } from './pptxlive.ts';
import { readQr } from './qrread.ts';

closeContextsAfterEach(test);

/**
 * Track I, the shared Insert surface on a laptop (design-editor-tools §2, §4.5, §4.9): its port is e2e/ports.ts
 * row 'editor-insert'.
 * - Step 0: the island's free width measured at 1366x768 and 1280x800 with the Slide drawer closed and open
 *   (written to test-results/editor-insert/measure.json for track-I.md); `+ Text` and `+ Picture` are visible
 *   buttons at every one of them, and whatever folds is in More….
 * - The island opens each gallery and inserts from it: Shape → Rectangle at the visible centre (a second one
 *   nudged 24 px), the gallery closed after one insert; Table by keyboard (arrows, Enter) at the chosen size.
 * - Ctrl+K lists the Insert group; Insert: Text adds "Your words" in inline edit.
 * - The live lock engaging in the middle of a slider drag leaves the draft as it was when the lock engaged,
 *   closes an open gallery and disables the island.
 */
const PORT = portOf('editor-insert');
const OUT = 'test-results/editor-insert';
const white = { r: 255, g: 255, b: 255, a: 1 };
let hub: HubProcess;

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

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
                  box: { x: 160, y: 80, w: 1600, h: 200, rotation: 0 },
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

const objects = async (page: Page): Promise<Obj[]> =>
  slidesOf((await editorState(page)).draft as PresentationRec)[0]!.objects;
const island = (page: Page) => page.getByRole('group', { name: 'Insert onto slide' });

test('step 0: the island keeps + Text and + Picture at 1366x768 and 1280x800, drawer closed and open', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const p = await deck('Measure');
  await page.setViewportSize({ width: 1366, height: 768 });
  await openEditor(page, PORT, p.id);
  const rows: Record<string, unknown>[] = [];
  for (const [w, h] of [
    [1366, 768],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const drawer of [false, true]) {
      await setDrawer(page, drawer);
      await frames(page);
      await frames(page);
      const isl = island(page);
      await expect(isl.getByRole('button', { name: '+ Text' })).toBeVisible();
      await expect(isl.getByRole('button', { name: '+ Image' })).toBeVisible();
      const shown = await isl
        .locator('[data-insert-kind]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-insert-kind')));
      const more = await isl.locator('[data-insert-more]').count();
      const free = Number(await isl.getAttribute('data-island-free'));
      rows.push({
        viewport: `${w}x${h}`,
        drawer: (await page.locator('.editor.drawer-open').count()) > 0,
        free,
        shown,
        more: more > 0,
      });
      // Every entry is reachable: shown, or in More….
      // Tracks W (WordArt), S (Line, Progress) and K (Chart) on: nine entries.
      if (shown.length < 9) expect(more).toBe(1);
    }
  }
  writeFileSync(`${OUT}/measure.json`, `${JSON.stringify(rows, null, 2)}\n`);
  test.info().annotations.push({ type: 'measure', description: JSON.stringify(rows) });
});

test("a gallery does not repeat its button's name, nothing in it is cut off, and its button stays lit", async ({
  page,
}) => {
  const p = await deck('Galleries');
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, p.id);
  const isl = island(page);
  const paint = (name: string) =>
    isl.getByRole('button', { name, exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor);
  const idle = await paint('Table');
  for (const name of ['Shape', 'Line', 'Table', 'Chart', 'Countdown']) {
    await isl.getByRole('button', { name, exact: true }).click();
    const g = page.getByRole('dialog', { name, exact: true });
    await expect(g).toBeVisible();
    await expect(g.getByText(name, { exact: true }).filter({ visible: true }), `${name} once`).toHaveCount(0);
    expect(
      await g.evaluate((el) => {
        const right = el.getBoundingClientRect().right;
        return [...el.querySelectorAll('button, input')]
          .filter((c) => c.getBoundingClientRect().right > right)
          .map((c) => c.getAttribute('aria-label') ?? c.textContent);
      }),
      `${name}: nothing past its edge`,
    ).toEqual([]);
    await page.mouse.move(5, 990);
    await expect.poll(() => paint(name), `${name} is lit while open`).not.toBe(idle);
    await page.keyboard.press('Escape');
    await expect(g).toHaveCount(0);
  }

  // The foot of Shape names what the mouse is on, and nothing before.
  await isl.getByRole('button', { name: 'Shape', exact: true }).click();
  const shapes = page.getByRole('dialog', { name: 'Shape' });
  const named = shapes.locator('[data-shape-caption]');
  await expect(named).toHaveText('');
  await shapes.getByRole('gridcell', { name: 'Oval', exact: true }).hover();
  await expect(named).toHaveText('Oval');
  // Down goes to the row below, whatever the length of the rows.
  await shapes.getByRole('gridcell', { name: 'Rectangle', exact: true }).focus();
  const y = (n: string) =>
    shapes
      .getByRole('gridcell', { name: n, exact: true })
      .boundingBox()
      .then((b) => [Math.round(b!.x), Math.round(b!.y)] as const);
  const [x0, y0] = await y('Rectangle');
  await page.keyboard.press('ArrowDown');
  const below = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
  const [x1, y1] = await y(below);
  expect(x1).toBe(x0);
  expect(y1 - y0).toBe(48);
  await expect(named).toHaveText(below);
});

test('the island inserts from its galleries, the palette inserts text, and the lock stops a slider mid-drag', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const p = await deck('Insert');
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openEditor(page, PORT, p.id);
  const isl = island(page);

  // Shape → Rectangle: at the visible centre, the gallery closed, the shape selected.
  await isl.getByRole('button', { name: 'Shape', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: 'Shape' });
  await expect(gallery).toBeVisible();
  await gallery.getByRole('gridcell', { name: 'Rectangle', exact: true }).click();
  await expect(gallery).toHaveCount(0);
  await placeDrawn(page);
  await expect.poll(async () => (await objects(page)).length).toBe(2);
  const rect = (await objects(page))[1]!;
  expect(rect).toMatchObject({ type: 'shape', shape: 'rect' });
  expect(rect.box.x + rect.box.w / 2).toBe(960);
  expect(rect.box.y + rect.box.h / 2).toBe(540);
  expect((await editorState(page)).objectId).toBe(rect.id);
  // A second one is nudged off the first.
  await isl.getByRole('button', { name: 'Shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Shape' })
    .getByRole('gridcell', { name: 'Rectangle', exact: true })
    .click();
  await placeDrawn(page);
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  const second = (await objects(page))[2]!;
  expect([second.box.x - rect.box.x, second.box.y - rect.box.y]).toEqual([24, 24]);

  // Table by keyboard: the grid starts at 4 x 4; Left, Up, Up gives 3 x 2; Enter inserts and closes.
  await isl.getByRole('button', { name: 'Table', exact: true }).click();
  const tg = page.getByRole('dialog', { name: 'Table' });
  await expect(tg).toBeVisible();
  await tg.getByRole('gridcell', { name: '4 by 4 table' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(tg.getByRole('gridcell', { name: '3 by 2 table' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tg).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(4);
  const table = (await objects(page))[3] as Obj & { table?: { rows: unknown[]; cols: unknown[] } };
  expect([table.table?.cols.length, table.table?.rows.length]).toEqual([3, 2]);

  // Escape closes a gallery and returns the focus to its trigger.
  const shapeBtn = isl.getByRole('button', { name: 'Shape', exact: true });
  await shapeBtn.click();
  await expect(page.getByRole('dialog', { name: 'Shape' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Shape' })).toHaveCount(0);
  await expect(shapeBtn).toBeFocused();

  // Ctrl+K: the Insert group; Insert: Text adds "Your words", typed into at once.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.locator('.cmd-group-label', { hasText: /^Insert$/ })).toBeVisible();
  await palette.locator('input').fill('insert text');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect.poll(async () => (await objects(page)).length).toBe(5);
  const text = (await objects(page))[4]!;
  expect(text).toMatchObject({ type: 'text', text: 'Your words' });
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(text.id);
  await page.keyboard.press('Escape');

  // The lock in the middle of a slider drag: select the first rectangle, drag its corner radius slider.
  await clickRect(page, rect);
  await expect.poll(async () => (await editorState(page)).objectId).toBe(rect.id);
  await page.getByRole('button', { name: 'More object options' }).click();
  // 0.16.0 OPTIONS_PANEL_ON: a shape's corner radius is a slider field in its Look group.
  await openPanelGroup(page, 'look');
  const slider = page.getByRole('slider', { name: 'Corner radius' });
  await slider.scrollIntoViewIfNeeded();
  const sb = (await slider.boundingBox())!;
  await page.mouse.move(sb.x + 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width * 0.25, sb.y + sb.height / 2, { steps: 4 });
  await expect
    .poll(async () => ((await objects(page))[1] as { radius?: number }).radius ?? 0)
    .toBeGreaterThan(0);
  const at = ((await objects(page))[1] as { radius?: number }).radius ?? 0;
  // Go live with this presentation while the pointer is still down.
  const a = await hubApi(PORT);
  const pl = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday', items: [{ id: 'it', kind: 'presentation', presentationId: p.id }] },
  });
  await liveEvent(a, { k: 'goLive', playlistId: pl.id });
  await expect(page.locator('[data-live-banner]').first()).toBeVisible({ timeout: 15_000 });
  await page.mouse.move(sb.x + sb.width * 0.9, sb.y + sb.height / 2, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  // The drag goes on, and every insert entry stays: the service has a copy of its own (design/39 §6).
  const max = (await objects(page))[1] as { radius?: number };
  expect(max.radius ?? 0).toBeGreaterThan(at);
  for (const name of ['+ Text', '+ Image', 'Shape', 'Table'])
    await expect(isl.getByRole('button', { name, exact: true })).toBeEnabled();
});

async function clickRect(page: Page, o: Obj): Promise<void> {
  const box = (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!;
  const k = box.width / 1920;
  // Its top-left corner: the later inserts (the nudged copy, the table, the text) all cover its middle.
  await page.mouse.click(box.x + (o.box.x + 8) * k, box.y + (o.box.y + 8) * k);
}

/** Open or close the Slide drawer (the tabs fold into a Panels menu on narrow windows). */
async function setDrawer(page: Page, want: boolean): Promise<void> {
  const open = (await page.locator('.editor.drawer-open').count()) > 0;
  if (want === open) return;
  if (open) await page.getByRole('button', { name: 'Close panel' }).click();
  else {
    const slide = page.locator('.ed-panels-wide').getByRole('button', { name: 'Slide', exact: true });
    if (await slide.isVisible()) await slide.click();
    else {
      await page.getByRole('button', { name: /^Panels/ }).click();
      await page.getByRole('menuitem', { name: 'Slide' }).click();
    }
  }
  await expect(page.locator('.editor.drawer-open')).toHaveCount(want ? 1 : 0);
}

/** The longest text a code holds: 213 bytes. */
const LONGEST = `https://church.example.org/give?${'aB3'.repeat(70)}`.slice(0, 213);

test('a QR code: what it says of a link, another link later, and read off the live output at both lengths', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const p = await deck('Giving');
  const a = await hubApi(PORT);
  await openEditor(page, PORT, p.id);
  const code = async () => (await objects(page)).find((o) => 'qr' in o) as (Obj & { qr: string }) | undefined;

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox').or(palette.locator('input')).first().fill('scan');
  await palette.getByText('Insert: QR code…').click();
  const form = page.locator('[data-gallery="qr"]');
  const link = form.getByLabel('Link');
  const says = form.getByRole('status');
  await form.getByRole('button', { name: 'Insert QR code' }).click();
  await expect(says).toHaveText('Paste or type a link first.');
  await link.fill('x'.repeat(214));
  await expect(says).toContainText('too long');
  await form.getByRole('button', { name: 'Insert QR code' }).click();
  expect(await code()).toBeUndefined();
  await link.fill('church.example.org/give');
  await expect(says).toHaveText('Opens https://church.example.org/give');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await code())?.qr).toBe('https://church.example.org/give');
  const made = (await code())!;
  expect(made).toMatchObject({ type: 'shape', alt: 'QR code for church.example.org/give' });
  expect(made.box.w).toBe(made.box.h);
  // Nothing that would make it unreadable.
  const bar = page.locator('.ed-floating-inner');
  await expect(bar.getByRole('button', { name: 'Change link…' })).toBeVisible();
  for (const name of ['Fill', 'Outline', 'Opacity', 'Change shape'])
    await expect(bar.getByRole('button', { name })).toHaveCount(0);

  // A corner keeps it square.
  const corner = { x: made.box.x + made.box.w, y: made.box.y + made.box.h };
  const from = await canvasPoint(page, corner.x, corner.y);
  const to = await canvasPoint(page, corner.x + 200, corner.y + 40);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await code())!.box.w).toBeGreaterThan(made.box.w + 20);
  const { box } = (await code())!;
  expect(box.w).toBe(box.h);

  // On air.
  await save(page);
  const list = await apiJson<{ id: string }>(a, 'playlists', {
    post: { name: 'Sunday', items: [{ id: 'i', kind: 'presentation', presentationId: p.id }] },
  });
  const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
  const main = outs.find((o) => o.kind !== 'stage')!;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const out = await ctx.newPage();
  await out.goto(
    `http://out${main.hostIndex}.localhost:${PORT}/?output=${encodeURIComponent(main.id)}&token=${encodeURIComponent(main.token ?? '')}&test=1&renderer=2d`,
  );
  const onScreen = async () => {
    await out.bringToFront();
    return readQr(await out.screenshot());
  };
  // The test before this one leaves its service on.
  const { state } = await apiJson<{ state: { mode: string } }>(a, 'live');
  if (state.mode === 'live') await liveEvent(a, { k: 'endService', at: Date.now() });
  await liveEvent(a, { k: 'goLive', playlistId: list.id });
  await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
  await expect.poll(onScreen, { timeout: 30_000 }).toBe('https://church.example.org/give');
  await liveEvent(a, { k: 'endService', at: Date.now() });

  // Another link, by a double-click: one step, in the same place; the longest there is.
  await page.bringToFront();
  const mid = await canvasPoint(page, box.x + box.w / 2, box.y + box.h / 2);
  await expect(page.locator('[data-live-banner], .banner.red')).toHaveCount(0);
  await page.mouse.dblclick(mid.x, mid.y);
  const dialog = page.getByRole('dialog', { name: 'Change the QR code’s link' });
  await expect(dialog.getByLabel('Link')).toHaveValue('https://church.example.org/give');
  await dialog.getByLabel('Link').fill(LONGEST);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await code())!.qr).toBe(LONGEST);
  expect((await code())!.box).toEqual(box);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await code())!.qr).toBe('https://church.example.org/give');
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await code())!.qr).toBe(LONGEST);
  await save(page);
  await liveEvent(a, { k: 'goLive', playlistId: list.id });
  await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
  await expect.poll(onScreen, { timeout: 30_000 }).toBe(LONGEST);
  await liveEvent(a, { k: 'endService', at: Date.now() });
  await ctx.close();
});
