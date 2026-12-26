import { mkdirSync } from 'node:fs';
import { devices, expect, type Page, test } from '@playwright/test';
import { m9Table } from '../packages/domain/src/m9.test-util.ts';
import { verticalTable } from '../packages/domain/src/vertical-table.test-util.ts';
import {
  canvasPoint,
  editorHub,
  type EditorInspect,
  editorState,
  frames,
  openEditor,
  type PresentationRec,
  SECOND_PRESS_MS,
  save,
  slidesOf,
  stored,
  tableKitReady,
} from './editorhelpers.ts';
import { hubApi } from './linkhelpers.ts';
import type { Pixels } from './png.ts';
import { auditTargets, TABLE_TOOLS, TABLET_EXCEPTIONS } from './touchaudit.ts';
import { portOf } from './ports.ts';
import {
  apiJson,
  cacheReady,
  capture,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
} from './pptxlive.ts';

/**
 * A table edited cell by cell (design/15 "Table editing"), port row 'editor-table': an order of service made as
 * an M9 table through the hub API (`m9Table()`, as bottom-third-m9.spec.ts makes one), then in the editor a
 * double-click on a cell and typing in it, Tab to the next cell (its text replaced), 'Insert row below' and 'Cell fill'
 * from the table bar, Save; the presentation goes live and the Audience screen draws the new fill and the new
 * row; Find finds the typed text in its cell; undo takes every edit back, one step each. Then the Speaker
 * Notes view over a selected cell and over a selected text box: the canvas is not shown there, so its keys
 * leave the hidden slide alone.
 */
const PORT = portOf('editor-table');
const OUT = 'test-results/editor-table';
const white = { r: 255, g: 255, b: 255, a: 1 };
const GREEN = { r: 0, g: 176, b: 80 };
const BOX = { x: 120, y: 160, w: 1320, h: 410, rotation: 0 };

/** The fixture table in the hub's bundled Inter (the output's page waits for every face it was sent). */
function interTable() {
  const t = m9Table();
  t.base = { ...t.base, fontFamily: 'Inter' };
  t.styles = t.styles?.map(({ fontFamily: _f, fallbackFonts: _fb, ...s }) => s);
  t.runStyles = t.runStyles?.map(({ fontFamily: _f, ...s }) => s);
  return t;
}

type Cell = { text?: string; fill?: number };
type Table = { rows: number[]; cells: Cell[]; fills?: { color: { r: number; g: number; b: number } }[] };
type State = EditorInspect & { cell?: number; inline?: { objectId: string; cell?: number } };

const tableOf = (p: Pick<PresentationRec, 'sections'>) =>
  (slidesOf(p)[0]!.objects[0] as unknown as { table: Table }).table;
const state = (page: Page) => editorState(page) as Promise<State>;
const draftTable = async (page: Page) => tableOf((await state(page)).draft!);

/** Pixels of `img` within `tol` of `c` in the rect (x, y, w, h) of slide coordinates (1920x1080). */
function near(img: Pixels, rect: [number, number, number, number], c: typeof GREEN, tol = 40): number {
  const k = img.width / 1920;
  let n = 0;
  for (let y = Math.round(rect[1] * k); y < Math.round((rect[1] + rect[3]) * k); y++)
    for (let x = Math.round(rect[0] * k); x < Math.round((rect[0] + rect[2]) * k); x++) {
      const i = (y * img.width + x) * 4;
      const d =
        Math.abs(img.data[i]! - c.r) + Math.abs(img.data[i + 1]! - c.g) + Math.abs(img.data[i + 2]! - c.b);
      if (d <= tol) n++;
    }
  return n;
}

/** Hold a finger still at (x, y) for `ms` (Chromium's touch emulation: touch-type pointer events), then lift it. */
async function longPress(page: Page, x: number, y: number, ms = 800): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** A finger from `a` to `b`: down, held `holdMs`, moved there in `steps`, lifted. */
async function touchDrag(
  page: Page,
  a: { x: number; y: number },
  b: { x: number; y: number },
  holdMs: number,
  steps = 8,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  // The finger's own times: a page that is slow to answer does not make a quick swipe a long press.
  let at = Date.now() / 1000;
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    touchPoints: { x: number; y: number; id: number }[],
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: at });
  await send('touchStart', [{ ...a, id: 1 }]);
  if (holdMs) await page.waitForTimeout(holdMs);
  at += holdMs / 1000;
  for (let i = 1; i <= steps; i++) {
    at += 0.016;
    await send('touchMove', [
      { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps, id: 1 },
    ]);
    await page.waitForTimeout(16);
  }
  await send('touchEnd', []);
  await cdp.detach();
}

/** The fixture order of service on one slide, as the hub stores it. */
async function tableDeck(title: string): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title,
      kind: 'slides',
      sections: [
        {
          id: 'sec',
          label: 'Order',
          short: 'O',
          slides: [
            {
              id: 'order',
              objects: [
                {
                  id: 'table',
                  type: 'shape',
                  box: BOX,
                  shape: 'rect',
                  fill: white,
                  opacity: 1,
                  radius: 0,
                  table: interTable(),
                },
              ],
            },
          ],
        },
      ],
    },
  });
}

test('a table cell typed in, Tab, a row below and a fill, saved, live on the Audience screen, found and undone', async ({
  context,
  page,
}) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Order of service',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Order',
            short: 'O',
            slides: [
              {
                id: 'order',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box: BOX,
                    shape: 'rect',
                    fill: white,
                    opacity: 1,
                    radius: 0,
                    table: interTable(),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const original = tableOf(await stored(a, p.id));
    await openEditor(page, PORT, p.id);
    await frames(page);

    // 'Leader' (cell 2) sits in the header row's last column: x 1140-1440, y 160-230 of the slide.
    const leader = await canvasPoint(page, 1290, 195);
    // A click selects the table; a click on the table selected selects the cell under it (the canvas's table
    // kit, loaded with the first table, waited for once).
    await tableKitReady(page);
    await page.mouse.click(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.mouse.click(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).cell).toBe(2);
    expect((await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    const fbar = page.getByRole('toolbar', { name: 'Object tools' });
    await expect(fbar.getByText('Row 1, column 4')).toBeVisible();

    // 1. A double-click edits the cell on the canvas; End and typing add to its text.
    await page.mouse.dblclick(leader.x, leader.y);
    await expect(page.getByTestId('ordo-inline-canvas-editor')).toBeVisible();
    await expect.poll(async () => (await state(page)).inline).toEqual({ objectId: 'table', cell: 2 });
    await expect(page.locator('#ordo-text-editor')).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type(' (all)');
    await expect.poll(async () => (await draftTable(page)).cells[2]!.text).toBe('Leader (all)');

    // 2. Tab: the next cell ('10:00', the next row's first), its text selected, so typing replaces it.
    await page.keyboard.press('Tab');
    await expect.poll(async () => (await state(page)).inline).toEqual({ objectId: 'table', cell: 3 });
    await page.keyboard.type('9:55');
    await expect.poll(async () => (await draftTable(page)).cells[3]!.text).toBe('9:55');
    expect((await draftTable(page)).cells[2]!.text).toBe('Leader (all)');

    // 3. Row below (0.18 ET1, TABLE_MENUS_ON: the table bar's Insert menu): a row under the cell's, the table one
    // row taller.
    await expect(fbar.getByRole('button', { name: 'Table', exact: true })).toHaveCount(0);
    await fbar.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Row below' }).click();
    await expect.poll(async () => (await draftTable(page)).rows.length).toBe(original.rows.length + 1);
    expect((await state(page)).cell).toBe(3);

    // 4. Cell fill: the selected cell green.
    await fbar.getByRole('button', { name: 'Cell fill' }).click();
    const pop = page.getByRole('dialog', { name: 'Paint picker' });
    await expect(pop).toBeVisible();
    await pop.getByRole('tab', { name: 'Solid' }).click();
    await pop.getByLabel('Hex color value').fill('#00b050');
    await pop.getByLabel('Hex color value').press('Enter');
    await expect
      .poll(async () => {
        const t = await draftTable(page);
        const k = t.cells[3]!.fill;
        return k === undefined ? undefined : t.fills?.[k]?.color;
      })
      .toMatchObject(GREEN);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);

    // 5. Save: the hub has every edit.
    await save(page);
    const saved = tableOf(await stored(a, p.id));
    expect(saved.cells[2]!.text).toBe('Leader (all)');
    expect(saved.cells[3]!.text).toBe('9:55');
    expect(saved.rows).toHaveLength(original.rows.length + 1);

    // 6. Go live: the Audience screen draws the green cell and the new row (the last row, 'Benediction', moves
    // down by a row: where the slide was black under the table, the table's white is drawn).
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: {
        name: `Table ${Date.now()}`,
        items: [{ id: 'order', kind: 'presentation', presentationId: p.id }],
      },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 960, height: 540 }, 'renderer=2d');
    await cacheReady(w);
    await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
    await settledOn(w, 0);
    const shot = await capture(w, `${OUT}/audience.png`);
    // Cell 3 is in the table's first column (x 120-300) and second row (from y 230).
    expect(near(shot, [140, 240, 140, 40], GREEN), 'the green cell').toBeGreaterThan(400);
    // Below the old bottom edge (y 570), inside the table's width: white now, where the slide was black.
    expect(near(shot, [400, 590, 600, 40], { r: 255, g: 255, b: 255 }), 'the new row').toBeGreaterThan(2000);
    await liveEvent(a, { k: 'endService', at: Date.now() });
    await w.close();

    // 7. Find finds the typed text, in its cell.
    await page.bringToFront();
    await page.getByTitle('Find and replace (Ctrl+F)').first().click();
    await page.getByPlaceholder('Search the slides…').fill('(all)');
    await expect(page.locator('[data-find-count]')).toHaveText('1 match on 1 slide.');
    await expect(page.locator('[data-find-row]')).toContainText('Leader (all)');
    await page.keyboard.press('Escape');

    // 8. Undo takes the fill, the row, the replaced cell and the typing back, one step each.
    await page.getByTitle('Undo (Ctrl+Z)').first().click();
    await expect.poll(async () => (await draftTable(page)).cells[3]!.fill).toBe(original.cells[3]!.fill);
    await page.getByTitle('Undo (Ctrl+Z)').first().click();
    await expect.poll(async () => (await draftTable(page)).rows.length).toBe(original.rows.length);
    await page.getByTitle('Undo (Ctrl+Z)').first().click();
    await expect.poll(async () => (await draftTable(page)).cells[3]!.text).toBe('10:00');
    await page.getByTitle('Undo (Ctrl+Z)').first().click();
    await expect.poll(async () => (await draftTable(page)).cells[2]!.text).toBe('Leader');
    expect(await draftTable(page)).toEqual(original);
  } finally {
    hub.kill();
  }
});

test('the Speaker Notes view over a selected cell or text box: the canvas keys leave the hidden slide alone', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const textBox = { x: 120, y: 700, w: 900, h: 200, rotation: 0 };
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Order of service, with notes',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Order',
            short: 'O',
            slides: [
              {
                id: 'order',
                notes: 'Preach grace',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box: BOX,
                    shape: 'rect',
                    fill: white,
                    opacity: 1,
                    radius: 0,
                    table: interTable(),
                  },
                  {
                    id: 'words',
                    type: 'text',
                    box: textBox,
                    text: 'Welcome',
                    style: { fontFamily: 'Inter', fontSizePx: 64, color: white },
                    opacity: 1,
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    // A tall window: the Speaker Notes Dock opens by itself on a deck with notes (PR #28).
    await page.setViewportSize({ width: 1280, height: 900 });
    await openEditor(page, PORT, p.id);
    await frames(page);
    const before = slidesOf((await state(page)).draft!)[0]!.objects;
    const studio = page.locator('[data-deck-notes-studio]');
    /** The slide as the editor holds it, and the selection. */
    const held = async () => {
      const s = await state(page);
      return {
        objects: slidesOf(s.draft!)[0]!.objects,
        objectId: s.objectId,
        cell: s.cell,
        inline: s.inline,
      };
    };
    // Every key the slide canvas takes for a selection: the table's (Tab, the arrows, Enter, Escape), a nudge,
    // Delete and Backspace, duplicate and cut (design/15 "Table editing", "Keyboard").
    const KEYS = [
      'Tab',
      'Shift+Tab',
      'ArrowRight',
      'ArrowDown',
      'Shift+ArrowLeft',
      'Enter',
      'Escape',
      'Delete',
      'Backspace',
      'Control+d',
      'Control+x',
    ];
    const pressInStudio = async (want: { objectId: string; cell?: number }) => {
      for (const key of KEYS) {
        // From the page, where the window's key handler reads it: not from the button a Tab before reached (Enter
        // would press it, and the bar's last one is Full screen).
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press(key);
        await frames(page);
        const h = await held();
        expect(h.objects, `${key} in the studio: the slide unchanged`).toEqual(before);
        expect(
          { objectId: h.objectId, cell: h.cell, inline: h.inline },
          `${key}: the selection unchanged`,
        ).toEqual({
          ...want,
          inline: undefined,
        });
        await expect(studio, `${key}: the studio still shown`).toHaveCount(1);
      }
    };

    // 1. Cell 2 selected on the canvas, then the slide list's Speaker Notes: the button goes away with the canvas,
    // so the focus falls to the page, where the window's key handler reads keys as the canvas's.
    const leader = await canvasPoint(page, 1290, 195);
    await tableKitReady(page);
    await page.mouse.click(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.mouse.click(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).cell).toBe(2);
    await page.waitForTimeout(SECOND_PRESS_MS);
    await expect(page.locator('[data-notes-dock]')).toHaveAttribute('data-notes-dock', 'expanded');
    await page
      .locator('.ed-slides')
      .getByRole('button', { name: /^Speaker notes/ })
      .click();
    await expect(studio).toHaveCount(1, { timeout: 20_000 });
    await pressInStudio({ objectId: 'table', cell: 2 });

    // 2. Back on the canvas the keys are the canvas's again: Tab moves to the next cell.
    await page
      .getByRole('button', { name: /Slide canvas/ })
      .first()
      .click();
    await expect(studio).toHaveCount(0);
    await frames(page);
    await page.keyboard.press('Tab');
    await expect.poll(async () => (await state(page)).cell).toBe(3);

    // 3. The text box selected, then the slide list's Speaker Notes again: no nudge, no delete, no copy.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const words = await canvasPoint(page, textBox.x + textBox.w / 2, textBox.y + textBox.h / 2);
    await page.mouse.click(words.x, words.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('words');
    await page
      .locator('.ed-slides')
      .getByRole('button', { name: /^Speaker notes/ })
      .click();
    await expect(studio).toHaveCount(1, { timeout: 20_000 });
    await pressInStudio({ objectId: 'words' });
  } finally {
    hub.kill();
  }
});

/**
 * 0.18 ET2/ET3 (TABLE_HANDLES_ON, TABLE_TAB_ROW_ON): Tab with the last cell only selected (not typing) adds a row; the
 * row handles are numbered and the column handles lettered, and a click on the "Row 1" handle opens its menu, whose
 * Insert below adds a row.
 */
test('table handles and Tab in the last selected cell add rows', async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Order of service',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Order',
            short: 'O',
            slides: [
              {
                id: 'order',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box: BOX,
                    shape: 'rect',
                    fill: white,
                    opacity: 1,
                    radius: 0,
                    table: interTable(),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const original = tableOf(await stored(a, p.id));
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    // 'Time' (cell 0) is the header row's first cell: x 120-300, y 160-230 of the slide; from it the arrows reach
    // 'Benediction' (the last cell: the last row, columns 2-4) as drawn.
    const time = await canvasPoint(page, 210, 195);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).cell).toBe(0);
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await state(page)).cell).toBe(original.cells.length - 1);
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.keyboard.press('Tab');
    await expect.poll(async () => (await draftTable(page)).rows.length).toBe(original.rows.length + 1);
    expect((await state(page)).cell).toBe(original.cells.length);

    // The handles: lettered columns, numbered rows; Row 1's menu adds a row below it.
    await expect(page.getByRole('button', { name: 'Column A', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Row 1', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Insert below' }).click();
    await expect.poll(async () => (await draftTable(page)).rows.length).toBe(original.rows.length + 2);
  } finally {
    hub.kill();
  }
});

/**
 * Deepen 1 (ET4, TABLE_PANEL_ON): the Table section's "Split cell…" with counts. 2 x 2 on a single cell ('Time')
 * adds a row and a column, the neighbours spanning over them, in one undo step; 2 x 2 on a merged cell
 * ('Benediction', three columns wide) cuts its area into four equal cells, drawing one new column line through the
 * middle of the column its centre falls in, as PowerPoint's Split Cells does.
 */
test('Split cell 2 x 2 on a single cell and on a merged cell', async ({ page }) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Split',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Order',
            short: 'O',
            slides: [
              {
                id: 'order',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box: BOX,
                    shape: 'rect',
                    fill: white,
                    opacity: 1,
                    radius: 0,
                    table: interTable(),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const original = tableOf(await stored(a, p.id)) as Table & { cols: number[] };
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const time = await canvasPoint(page, 210, 195);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).cell).toBe(0);
    if ((await page.locator('.editor.drawer-open').count()) === 0)
      await page.getByRole('button', { name: 'More object options' }).click();
    const split = page.getByRole('group', { name: 'Split cell' });
    await expect(split).toBeVisible();
    await split.getByLabel('Rows').fill('2');
    await split.getByLabel('Columns').fill('2');
    await split.getByRole('button', { name: 'Split', exact: true }).click();
    const sized = async () => {
      const t = (await draftTable(page)) as Table & { cols: number[] };
      return [t.rows.length, t.cols.length, t.cells.length];
    };
    await expect
      .poll(sized)
      .toEqual([original.rows.length + 1, original.cols.length + 1, original.cells.length + 3]);
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await expect.poll(sized).toEqual([original.rows.length, original.cols.length, original.cells.length]);

    // The merged 'Benediction' (the last cell, three columns wide): from 'Time' the arrows reach it. The open panel
    // moved the canvas: its point again.
    await frames(page);
    const time2 = await canvasPoint(page, 210, 195);
    await page.mouse.click(time2.x, time2.y);
    await expect.poll(async () => (await state(page)).cell).toBe(0);
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await state(page)).cell).toBe(original.cells.length - 1);
    await expect(split.getByRole('button', { name: 'Split', exact: true })).toBeEnabled();
    await split.getByRole('button', { name: 'Split', exact: true }).click();
    await expect
      .poll(sized)
      .toEqual([original.rows.length + 1, original.cols.length + 1, original.cells.length + 3]);
    const t = (await draftTable(page)) as Table & { cols: number[] };
    const wide = original.cols.slice(1).reduce((x, y) => x + y, 0);
    // The four new cells: two bands of half the merged width each (the middle column cut where the half falls).
    const edges = t.cols.map((_, i) => t.cols.slice(0, i).reduce((x, y) => x + y, 0));
    expect(edges.some((e) => Math.abs(e - (original.cols[0]! + wide / 2)) < 0.01)).toBe(true);
    const last = t.cells.slice(-4);
    expect(last[0]!.text).toBe('Benediction');
    expect(last.slice(1).every((c) => !c.text)).toBe(true);
    await save(page);
    const kept = tableOf(await stored(a, p.id)) as Table & { cols: number[] };
    expect([kept.rows.length, kept.cols.length, kept.cells.length]).toEqual(await sized());
  } finally {
    hub.kill();
  }
});

/**
 * A double-click is two clicks on the canvas with nothing pressed between them. Konva fires its dblclick for any
 * two clicks on one shape inside its 400 ms window, also with a click on the panel between (the Split cell test's
 * click on 'Time', Split cell…, Undo and a click on 'Time' again in under 400 ms on a fast CI runner: the last
 * click opened the cell's text, so its arrow keys moved the caret, not the cell).
 */
test('a click on the cell, one on the panel and one on the cell again are not a double-click', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Presses',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Order',
            short: 'O',
            slides: [
              {
                id: 'order',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box: BOX,
                    shape: 'rect',
                    fill: white,
                    opacity: 1,
                    radius: 0,
                    table: interTable(),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const time = await canvasPoint(page, 210, 195);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.mouse.click(time.x, time.y);
    await expect.poll(async () => (await state(page)).cell).toBe(0);
    if ((await page.locator('.editor.drawer-open').count()) === 0)
      await page.getByRole('button', { name: 'More object options' }).click();
    const heading = page.locator('fieldset[aria-label="Table"]').getByText('Table options', { exact: true });
    await expect(heading).toBeVisible();
    await frames(page);
    await page.waitForTimeout(SECOND_PRESS_MS);
    // The panel moved the canvas: its point again. Three presses inside one double-click window.
    const at = await canvasPoint(page, 210, 195);
    const started = Date.now();
    await page.mouse.click(at.x, at.y);
    await heading.click();
    await page.mouse.click(at.x, at.y);
    const took = Date.now() - started;
    await frames(page);
    expect((await state(page)).inline).toBeUndefined();
    await expect(page.locator('#ordo-text-editor')).not.toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await state(page)).cell).not.toBe(0);
    // The three presses fell inside Konva's window (else this test shows nothing).
    expect(took).toBeLessThan(400);
  } finally {
    hub.kill();
  }
});

/**
 * Deepen 1 (ET1, TABLE_MENUS_ON) on touch (Chromium with touch emulation: touch-type pointer events; not WebKit): a
 * tap selects the table, a second tap its cell ('Leader'), and a long press on that selected cell opens the table's
 * menu (Insert / Delete for that cell) where the finger is; lifting the finger neither closes it nor starts typing
 * in the cell, and the cell stays selected. Insert → Row below from it adds a row. With the cell selected, the
 * table's handles and its Table section are 44 px touch targets (e2e/touchaudit.ts, as the iPad audit measures them):
 * a row shorter than 44 px on screen still has a 44 px handle.
 */
test('touch: a long press on a selected cell opens the table menu', async ({ browser }) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  // Chromium's touch emulation: touch-type pointer events and a coarse pointer, as a tablet.
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const p = await tableDeck('Long press');
    const original = tableOf(await stored(await hubApi(PORT), p.id));
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const leader = await canvasPoint(page, 1290, 195);
    await page.touchscreen.tap(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.touchscreen.tap(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).cell).toBe(2);
    // The handles (TABLE_HANDLES_ON) and the revised Table section (TABLE_PANEL_ON) under a finger: 44 px targets.
    await expect(page.getByRole('button', { name: 'Column A', exact: true })).toBeVisible();
    const misses = await auditTargets(
      page,
      'table cell selected (touch)',
      `.tbl-canvas-overlay, ${TABLE_TOOLS}`,
      [...TABLET_EXCEPTIONS.map(([sel]) => sel)],
    );
    expect(misses, 'table controls under 44 px (not a named exception)').toEqual([]);
    await page.waitForTimeout(SECOND_PRESS_MS);
    const at = await canvasPoint(page, 1290, 195);
    await longPress(page, at.x, at.y);
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Insert', exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible();
    // Where the finger was, the cell still selected and not being typed in.
    const m = (await menu.boundingBox())!;
    expect(Math.abs(m.x - at.x)).toBeLessThan(400);
    const st = await state(page);
    expect([st.cell, st.inline]).toEqual([2, undefined]);
    await page.waitForTimeout(500);
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Insert', exact: true }).click();
    await page.getByRole('menuitem', { name: /Row below/ }).click();
    await expect.poll(async () => (await draftTable(page)).rows.length).toBe(original.rows.length + 1);
  } finally {
    await context.close();
    hub.kill();
  }
});

/**
 * Deepen 1 (ET2, TABLE_HANDLES_ON) on touch (Chromium touch emulation; not WebKit): a finger held on a row's handle
 * for the long press and then dragged onto another row's handle moves the row there (as a list's drag handle); a
 * quick swipe over the handles does nothing (no move, no menu); a tap still opens the handle's menu.
 */
test('touch: a long press then a drag on a row handle moves the row; a swipe does nothing', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const p = await tableDeck('Touch reorder');
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const time = await canvasPoint(page, 210, 195);
    await page.touchscreen.tap(time.x, time.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    const row = (n: number) => page.getByRole('button', { name: `Row ${n}`, exact: true });
    await expect(row(5)).toBeVisible();
    const centre = async (n: number) => {
      const b = (await row(n).boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const order = async () =>
      (await draftTable(page)).cells.map((c) => c.text).filter((x) => /^\d\d:\d\d$/.test(x ?? ''));
    const before = await order();
    expect(before.slice(-2)).toEqual(['10:40', '11:20']);
    // A quick swipe from Row 5 onto Row 4: nothing moves, no menu.
    await touchDrag(page, await centre(5), await centre(4), 0);
    await page.waitForTimeout(400);
    expect(await order()).toEqual(before);
    await expect(page.getByRole('menu')).toHaveCount(0);
    // Held, then dragged onto Row 4: the last row moves up one.
    await touchDrag(page, await centre(5), await centre(4), 450);
    await expect.poll(order).toEqual([...before.slice(0, -2), '11:20', '10:40']);
    await expect(page.getByRole('menu')).toHaveCount(0);
    // A tap opens the handle's menu.
    await page.touchscreen.tap((await centre(2)).x, (await centre(2)).y);
    await expect(page.getByRole('menuitem', { name: 'Insert below' })).toBeVisible();
  } finally {
    await context.close();
    hub.kill();
  }
});

/**
 * A quick tap whose lift reaches the page after the long press's timer (a page busy right after the press: the first
 * table of a cold start) is still a tap by its own times: it opens no menu, and the next tap selects the cell. The
 * menu it opened took that tap ("a table's cell tools are 44 px touch targets", one CI run in 30).
 */
test('touch: a quick tap on a table handled late opens no menu; the next tap selects the cell', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1194, height: 834 } });
  const page = await context.newPage();
  try {
    const p = await tableDeck('Late lift');
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const leader = await canvasPoint(page, 1290, 195);
    const cdp = await context.newCDPSession(page);
    const at = Date.now() / 1000;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ ...leader, id: 1 }],
      timestamp: at,
    });
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(800); // past LONG_PRESS_MENU_MS (500)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: at + 0.004 });
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.touchscreen.tap(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).cell).toBe(2);
    await expect(page.locator(TABLE_TOOLS).getByLabel('Cell text')).toBeVisible();
  } finally {
    await context.close();
    hub.kill();
  }
});

/**
 * After a long press on the canvas the next tap, however soon, is its own press: its click is not taken for the long
 * press's. Before, a tap within 400 ms of the menu's opening closed the menu and did nothing (e2e/ipad/group.spec.ts,
 * 'Select the group' right after a long press, failed 13 of 70 tries in CI).
 */
test('touch: a tap on a panel button right after a long press on the canvas presses it', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1194, height: 834 } });
  const page = await context.newPage();
  try {
    const p = await tableDeck('Tap after a hold');
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const leader = await canvasPoint(page, 1290, 195);
    await page.touchscreen.tap(leader.x, leader.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    const slideTab = page.getByRole('button', { name: 'Slide', exact: true });
    const b = (await slideTab.boundingBox())!;
    await page.waitForTimeout(SECOND_PRESS_MS);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...leader, id: 1 }] });
    await expect(page.getByRole('menu')).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(slideTab).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('menu')).toHaveCount(0);
  } finally {
    await context.close();
    hub.kill();
  }
});

/**
 * Deepen 2: the chromium-project stand-in for e2e/ipad/table-targets.spec.ts (whose projects, WebKit iPad and
 * chromium-tablet, are not run here; no WebKit or iPad run is claimed). The same steps and assertions in Chromium's
 * touch emulation (the chromium-tablet project's Galaxy Tab S4 device: touch, coarse pointer, mobile viewport) at
 * that project's 800 x 1280 and at the iPad Pro 11's two viewport sizes: a table tapped, then its 'Leader' cell; the
 * Table section shows the cell's text, Insert, Delete, Add a row at the end and Split cell…, the canvas the
 * Column A / Row 1 handles and Add row; every visible control of the editor is a 44 px target (e2e/touchaudit.ts,
 * the iPad audit's named exceptions).
 */
const TABLET_SIZES = [
  { name: 'chromium-tablet portrait 800 x 1280', width: 800, height: 1280 },
  { name: 'iPad Pro 11 landscape size 1194 x 834', width: 1194, height: 834 },
  { name: 'iPad Pro 11 portrait size 834 x 1194', width: 834, height: 1194 },
];
for (const size of TABLET_SIZES)
  test(`touch (${size.name}): a table's cell tools are 44 px touch targets`, async ({ browser }) => {
    test.setTimeout(180_000);
    const hub = await editorHub(PORT);
    const { defaultBrowserType: _b, ...tablet } = devices['Galaxy Tab S4'];
    const context = await browser.newContext({
      ...tablet,
      viewport: { width: size.width, height: size.height },
      screen: { width: size.width, height: size.height },
    });
    const page = await context.newPage();
    try {
      const p = await tableDeck('Order of service');
      await openEditor(page, PORT, p.id);
      await frames(page);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const tools = page.locator(TABLE_TOOLS);
      await tableKitReady(page);
      const leader = await canvasPoint(page, 1290, 195);
      await page.touchscreen.tap(leader.x, leader.y);
      await expect.poll(async () => (await state(page)).objectId).toBe('table');
      await page.waitForTimeout(SECOND_PRESS_MS);
      await page.touchscreen.tap(leader.x, leader.y);
      await expect(tools.getByLabel('Cell text')).toBeVisible();
      expect((await state(page)).cell).toBe(2);
      // The 0.16.0 surfaces (TABLE_MENUS_ON, TABLE_PANEL_ON, TABLE_HANDLES_ON are on in this build).
      await expect(page.locator('[data-table-counts]')).toHaveCount(1);
      await expect(tools.getByRole('button', { name: /^Insert/ })).toBeVisible();
      await expect(tools.getByRole('button', { name: /^Delete/ })).toBeVisible();
      await expect(tools.getByRole('button', { name: 'Add a row at the end' })).toBeVisible();
      await expect(tools.getByRole('button', { name: 'Split', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Column A', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Row 1', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add row', exact: true })).toBeVisible();
      await tools.scrollIntoViewIfNeeded();
      const misses = await auditTargets(
        page,
        `table cell selected (${size.name})`,
        '.editor',
        TABLET_EXCEPTIONS.map(([sel]) => sel),
      );
      test.info().annotations.push({ type: 'under 44 px', description: JSON.stringify(misses) });
      expect(misses, 'controls under 44 px (not a named exception)').toEqual([]);
    } finally {
      await context.close();
      hub.kill();
    }
  });

/**
 * Deepen 2: the chromium-project stand-in for the iPad spec's East Asian vertical cell (Chromium touch emulation,
 * the chromium-tablet project's size): a tap selects the table, a tap on it selected selects the narrow eaVert cell
 * ('1년차', centred over four rows of a 70 px column), typing in the panel's Cell text edits it; saved, the cell keeps
 * its vert.
 */
test('touch (chromium-tablet portrait 800 x 1280): a tap and typing edit the narrow eaVert cell', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  const { defaultBrowserType: _b, ...tablet } = devices['Galaxy Tab S4'];
  const context = await browser.newContext({
    ...tablet,
    viewport: { width: 800, height: 1280 },
    screen: { width: 800, height: 1280 },
  });
  const page = await context.newPage();
  try {
    const box = { x: 200, y: 150, w: 520, h: 320, rotation: 0 };
    const a = await hubApi(PORT);
    const p = await apiJson<{ id: string }>(a, 'presentations', {
      post: {
        title: 'Two years',
        kind: 'slides',
        sections: [
          {
            id: 'sec',
            label: 'Years',
            short: 'Y',
            slides: [
              {
                id: 'years',
                objects: [
                  {
                    id: 'table',
                    type: 'shape',
                    box,
                    shape: 'rect',
                    opacity: 1,
                    radius: 0,
                    table: verticalTable(),
                    origin: { src: 'pptx', role: 'table' },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    await openEditor(page, PORT, p.id);
    await frames(page);
    await tableKitReady(page);
    const narrow = await canvasPoint(page, box.x + 35, box.y + 80);
    await page.touchscreen.tap(narrow.x, narrow.y);
    await expect.poll(async () => (await state(page)).objectId).toBe('table');
    await page.waitForTimeout(SECOND_PRESS_MS);
    await page.touchscreen.tap(narrow.x, narrow.y);
    const field = page.locator(TABLE_TOOLS).getByLabel('Cell text');
    await expect(field).toBeVisible();
    expect((await state(page)).cell).toBe(0);
    await expect(field).toHaveValue('1년차');
    await field.tap();
    await page.keyboard.press('End');
    await page.keyboard.type(' 첫해');
    await expect(field).toHaveValue('1년차 첫해');
    await page.getByRole('button', { name: 'Save', exact: true }).tap();
    type Stored = {
      sections: {
        slides: {
          objects: { table?: { cells: { text?: string; style?: number }[]; styles?: { vert?: string }[] } }[];
        }[];
      }[];
    };
    await expect
      .poll(
        async () => {
          const t = ((await stored(a, p.id)) as unknown as Stored).sections[0]!.slides[0]!.objects[0]!.table!;
          const c = t.cells[0]!;
          return [c.text, c.style === undefined ? undefined : t.styles?.[c.style]?.vert];
        },
        { timeout: 20_000, message: 'saved: the typed text, the cell still eaVert' },
      )
      .toEqual(['1년차 첫해', 'eaVert']);
  } finally {
    await context.close();
    hub.kill();
  }
});
