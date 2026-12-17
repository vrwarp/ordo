import { expect, type Page, test } from '@playwright/test';
import { shapeHandles } from '../apps/operator/src/views/editor/shapeHandles.ts';
import {
  canvasPoint,
  editorHub,
  editorState,
  frames,
  type Obj,
  openEditor,
  type PresentationRec,
  saveAndReload,
  slidesOf,
} from './editorhelpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/**
 * Track S on a laptop (design-editor-tools §3.2, §3.5, §4.9): its port is e2e/ports.ts row 'editor-shapes'.
 * - Shape → 5-point star inserts a preset at the visible centre (its nearest legacy kind beside it), selected,
 *   the gallery closed; its yellow adjust handle dragged towards the centre deepens the points (one undo step);
 *   Change shape → Heart keeps the fill; two undos give the star back as inserted; Save and reload are equal.
 * - Line/Arrow → Arrow inserts a legacy line with an arrow head.
 * - A callout (Speech bubble) inserts the bubble and its words, the words selected for typing (inline edit);
 *   typing replaces "Your words" (one undo step for the pair: shapeUi.test.ts).
 * - Progress → Insert adds a track, a fill at 40 % and the label, one undo step.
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
    return page.getByRole('dialog', { name: label === 'Line/Arrow' ? 'Line/Arrow' : label });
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
  await openEditor(page, PORT, p.id);
  const a = await hubApi(PORT);

  // Shape → 5-point star.
  let g = await openGallery(page, 'Shape', 'shape');
  await expect(g.getByRole('gridcell', { name: 'Rectangle', exact: true })).toBeVisible();
  await expect(g.getByText('Callouts (with text)')).toBeVisible();
  await g.getByRole('gridcell', { name: '5-point star' }).click();
  await expect(g).toHaveCount(0);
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

  // Line/Arrow → Arrow.
  g = await openGallery(page, 'Line/Arrow', 'line');
  await g.getByRole('gridcell', { name: 'Arrow', exact: true }).click();
  await expect.poll(async () => (await objects(page)).length).toBe(3);
  const arrow = (await objects(page))[2]!;
  expect(arrow).toMatchObject({ shape: 'line', ends: { tail: { type: 'triangle' } } });
  expect(arrow.geom).toBeUndefined();

  // A speech bubble and its words, typed into at once.
  g = await openGallery(page, 'Shape', 'shape');
  await g.getByRole('gridcell', { name: 'Speech bubble', exact: true }).click();
  await expect.poll(async () => (await objects(page)).length).toBe(5);
  const [bubble, words] = (await objects(page)).slice(3);
  expect(bubble).toMatchObject({ geom: { preset: 'wedgeRectCallout' } });
  expect(words).toMatchObject({ type: 'text', text: 'Your words' });
  await expect.poll(async () => (await editorState(page)).inline?.objectId).toBe(words!.id);
  await page.keyboard.type('Hello');
  await expect.poll(async () => (await objects(page))[4]!.text).toBe('Hello');
  await page.keyboard.press('Escape');

  // Progress: Goal and Raised, Insert: track, fill (40 %) and the label.
  g = await openGallery(page, 'Progress', 'progress');
  await g.getByRole('button', { name: 'Insert progress bar' }).click();
  await expect.poll(async () => (await objects(page)).length).toBe(8);
  const [track, bar, label] = (await objects(page)).slice(5);
  expect(bar!.box.w / track!.box.w).toBeCloseTo(0.4, 2);
  expect(label!.text).toMatch(/^\$40,000 of \$100,000$/);
  // One undo step takes all three away.
  await page
    .locator('.canvasbox')
    .first()
    .click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objects(page)).length).toBe(5);

  await saveAndReload(page, a, p.id);
});
