import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  clickObject,
  editorHub,
  editorReady,
  editorState,
  frames,
  type Obj,
  opOrigin,
} from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';
import { m9Table } from '../packages/domain/src/m9.test-util.ts';

/**
 * ed1 EP-3: the editor tools' CSS (views/editor/editorTools.css) loads right after styles.css; loading it later (with
 * the editor chunk, after the entry's stylesheets ipad.css, pro-ui.css, compact.css: the `EDITOR_CSS_LAZY_ON` switch,
 * removed in 0.16.0 for no measured gain) stays possible only if no rule of it ties with a later sheet's rule on the
 * same element and property (equal specificity: the later one wins, so the order would change the look). Its port is
 * e2e/ports.ts row 'editor-css-parity'.
 *
 * The check, on the shipped build (the CSS in the entry): with the editor's tools on screen (the
 * options panel with every group open, the bar's Effects menu, the Insert island's shape gallery, a table, and the
 * same on a touch viewport; deepen 2 adds the Text look's All bends view, the table's Borders popover and a chart's
 * data grid, which the laptop run must reach), every element's computed style is taken; then editorTools.css is added once more at the
 * end of the document's styles (exactly where an editor chunk's CSS would land: each of its rules now comes after every
 * entry sheet), and every element's computed style must be the same. A difference names the element, the property
 * and both values: a tie to make order-free.
 */
const PORT = portOf('editor-css-parity');
const TOOLS_CSS = readFileSync(
  new URL('../apps/operator/src/views/editor/editorTools.css', import.meta.url),
  'utf8',
);
let hub: HubProcess;

test.beforeAll(async () => {
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

const white = { r: 255, g: 255, b: 255, a: 1 };
const TEXT = { x: 200, y: 100, w: 700, h: 220, rotation: 0 };
const SHAPE = { x: 1100, y: 120, w: 400, h: 300, rotation: 0 };
const TABLE = { x: 200, y: 560, w: 900, h: 400, rotation: 0 };

async function deck(): Promise<{ id: string }> {
  const a = await hubApi(PORT);
  return apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'CSS parity',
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
                  style: {
                    fontFamily: 'Inter',
                    fontSizePx: 60,
                    color: white,
                    shadow: { dx: 2, dy: 4, blur: 8, color: { r: 0, g: 0, b: 0, a: 0.6 } },
                  },
                },
                {
                  id: 'shape',
                  type: 'shape',
                  shape: 'rect',
                  box: SHAPE,
                  fill: { r: 40, g: 90, b: 200, a: 1 },
                  stroke: { width: 3, color: white },
                  glow: { radius: 12, color: { r: 255, g: 200, b: 0, a: 1 } },
                },
                {
                  id: 'table',
                  type: 'shape',
                  shape: 'rect',
                  box: TABLE,
                  opacity: 1,
                  radius: 0,
                  table: m9Table(),
                },
              ],
            },
          ],
        },
      ],
    },
  });
}

async function open(page: Page, id: string): Promise<void> {
  await login(page, opOrigin(PORT));
  // The shipped editor (every ed1 switch on but the chart grid's batched writes since close-016 ed2-rebuild, which
  // draw nothing of their own): no `?edopts`.
  await page.goto(`${opOrigin(PORT)}/#/edit/${encodeURIComponent(id)}`);
  await editorReady(page, id);
}

async function select(page: Page, o: { id: string; box: Obj['box'] }): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(async () => {
    await clickObject(page, o);
    expect((await editorState(page)).objectId).toBe(o.id);
  }).toPass({ timeout: 15_000 });
  await frames(page);
}

async function openPanelAllGroups(page: Page): Promise<void> {
  await frames(page);
  // On a coarse pointer the Object panel is docked (already shown); on a laptop it is the drawer.
  const docked = await page
    .locator('[data-options-panel]')
    .isVisible()
    .catch(() => false);
  if (!docked && (await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await expect(page.locator('[data-options-panel]')).toBeVisible();
  for (let i = 0; i < 6; i++) {
    const closed = page.locator('[data-options-panel] .fold-head[aria-expanded="false"]');
    if ((await closed.count()) === 0) break;
    await closed.first().click();
  }
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('[data-options-panel] details'))
      (d as HTMLDetailsElement).open = true;
  });
  await frames(page);
}

async function closePanel(page: Page): Promise<void> {
  const btn = page.getByRole('button', { name: 'Close panel' });
  if (await btn.isVisible().catch(() => false)) await btn.click();
  await frames(page);
}

type Diff = { el: string; prop: string; entry: string; late: string };

/**
 * Every element's computed style now, then again with editorTools.css added at the end of the styles: the
 * differences (the added sheet is removed again before returning).
 */
async function lateSheetDiffs(page: Page, where: string): Promise<Diff[]> {
  await frames(page);
  const count = await page.evaluate(() => {
    const els = [...document.querySelectorAll('body *')];
    const snap = (e: Element) => {
      const cs = getComputedStyle(e);
      const out: Record<string, string> = {};
      for (let i = 0; i < cs.length; i++) out[cs[i]!] = cs.getPropertyValue(cs[i]!);
      return out;
    };
    (window as unknown as { __parity: unknown }).__parity = { els, before: els.map(snap) };
    return els.length;
  });
  expect(count, where).toBeGreaterThan(200);
  await page.evaluate((css) => {
    const s = document.createElement('style');
    s.id = 'parity-late-tools-css';
    s.textContent = css;
    document.head.appendChild(s);
  }, TOOLS_CSS);
  await frames(page);
  const diffs = await page.evaluate((w) => {
    const { els, before } = (
      window as unknown as { __parity: { els: Element[]; before: Record<string, string>[] } }
    ).__parity;
    const name = (e: Element) =>
      `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${[...e.classList].map((c) => `.${c}`).join('')}${
        e.getAttribute('aria-label') ? `[${e.getAttribute('aria-label')}]` : ''
      }`;
    const out: { el: string; prop: string; entry: string; late: string }[] = [];
    els.forEach((e, i) => {
      // A running animation or transition moves its values between the two reads, whatever the order.
      if (!e.isConnected || e.getAnimations().length > 0) return;
      const cs = getComputedStyle(e);
      const b = before[i]!;
      for (const p of Object.keys(b)) {
        const v = cs.getPropertyValue(p);
        if (v !== b[p]) out.push({ el: `${w}: ${name(e)}`, prop: p, entry: b[p]!, late: v });
      }
    });
    document.getElementById('parity-late-tools-css')?.remove();
    return out;
  }, where);
  return diffs;
}

/**
 * Each state's differences, as one list (empty: the order of the editor tools' CSS changes nothing), and the
 * states walked.
 */
async function walk(page: Page, label: string): Promise<{ diffs: Diff[]; walked: string[] }> {
  const all: Diff[] = [];
  const walked: string[] = [];
  const check = async (state: string) => {
    walked.push(state);
    all.push(...(await lateSheetDiffs(page, `${label} ${state}`)));
  };
  // The text box: the options panel with every group open (typography, spacing, Text look rows, Arrange).
  await select(page, { id: 'text', box: TEXT });
  await openPanelAllGroups(page);
  all.push(...(await lateSheetDiffs(page, `${label} text panel`)));
  // Deepen 2: the Text look's All bends view (its tiles draw as they come: wait for the first).
  // (0.16.0 Look cuts: the Bend row is one "Bend: …" button opening All bends.)
  const allBends = page.locator('[data-options-panel] [data-look-bend-open]');
  if (await allBends.isVisible().catch(() => false)) {
    await allBends.click();
    await expect(allBends).toHaveCount(0);
    await frames(page);
    await check('All bends');
  }
  // The shape: its panel (fill, stroke, effects rows), then its bar's Effects menu.
  await select(page, { id: 'shape', box: SHAPE });
  await openPanelAllGroups(page);
  all.push(...(await lateSheetDiffs(page, `${label} shape panel`)));
  // The table: its panel (Table section, Arrange).
  await select(page, { id: 'table', box: TABLE });
  await openPanelAllGroups(page);
  all.push(...(await lateSheetDiffs(page, `${label} table panel`)));
  // Deepen 2: the table's Borders popover (whole table selected).
  const borders = page.getByRole('button', { name: 'Borders' }).first();
  if (await borders.isVisible().catch(() => false)) {
    await borders.click();
    await expect(borders).toHaveAttribute('aria-expanded', 'true');
    await frames(page);
    await check('table Borders popover');
    await page.keyboard.press('Escape');
  }
  await closePanel(page);
  // The text bar's Effects menu (looks, bends) on a fine pointer, where the floating bar shows.
  await select(page, { id: 'text', box: TEXT });
  const fx = page.locator('[data-bar-action="effects"]');
  if (await fx.isVisible().catch(() => false)) {
    await fx.click();
    await expect(page.locator('[data-text-effects]')).toBeVisible();
    all.push(...(await lateSheetDiffs(page, `${label} text Effects menu`)));
    await page.keyboard.press('Escape');
  }
  // The Insert island's shape gallery.
  await page.keyboard.press('Escape');
  const island = page.getByRole('group', { name: 'Insert onto slide' });
  const shapes = island.getByRole('button', { name: 'Shape', exact: true });
  if (await shapes.isVisible().catch(() => false)) {
    await shapes.click();
    await frames(page);
    all.push(...(await lateSheetDiffs(page, `${label} Insert shapes`)));
    await page.keyboard.press('Escape');
  }
  // Deepen 2: a new column chart's data grid (last: it adds an object).
  const chart = page.locator('[data-insert-kind="chart"]');
  if (await chart.isVisible().catch(() => false)) {
    await chart.click();
    await page.locator('.ins-pop [data-chart="column"]').click();
    await expect(page.getByRole('dialog', { name: 'Chart data' })).toBeVisible();
    await frames(page);
    await check('chart data grid');
  }
  return { diffs: all, walked };
}

test('the editor tools CSS changes nothing when it loads after the entry sheets (laptop)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // Wide enough for Chart on the island (below that it is under More…).
  await page.setViewportSize({ width: 1920, height: 1000 });
  const p = await deck();
  await open(page, p.id);
  const { diffs, walked } = await walk(page, 'laptop');
  expect(walked).toEqual(['All bends', 'table Borders popover', 'chart data grid']);
  test.info().annotations.push({ type: 'diffs', description: JSON.stringify(diffs.slice(0, 60)) });
  expect(diffs).toEqual([]);
});

test.describe('on a tablet-size Chromium viewport with touch', () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  test('the editor tools CSS changes nothing when it loads after the entry sheets (touch)', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const p = await deck();
    await open(page, p.id);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const { diffs, walked } = await walk(page, 'touch');
    test.info().annotations.push({ type: 'walked', description: walked.join(', ') });
    test.info().annotations.push({ type: 'diffs', description: JSON.stringify(diffs.slice(0, 60)) });
    expect(diffs).toEqual([]);
  });
});
