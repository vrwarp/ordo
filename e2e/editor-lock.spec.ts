import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import pptxgen from 'pptxgenjs';
import {
  canvasPoint,
  churchDeck,
  clickObject,
  editorHub,
  editorState,
  frames,
  importDeck,
  type Obj,
  openEditor,
  openSlide,
  saveAndReload,
  slidesOf,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';

/**
 * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`, docs/design/followup-0.17.0.md "Item 1"): an imported background
 * (`origin.role 'bg'`) can't be moved. On the church deck's white-background slide (the fixture
 * editor-canvas-first.spec.ts uses) and on an imported 4:3 deck's alpha-on-white background (a white rect with a
 * picture over it, the fixture of editor-slides.spec.ts):
 * - a click on the background selects nothing (0.16.1 selected it), so Delete after it changes nothing;
 * - a drag from it draws a selection box that takes what it covers, never the background, and the background's box
 *   is unchanged in the saved deck;
 * - the Background controls still change it (the top bar's Background, the Presentation panel's Replace on all
 *   slides), with nothing selected.
 * Its port: e2e/ports.ts row 'editor-lock'.
 */
const PORT = portOf('editor-lock');
const OUT = 'test-results/editor-lock';
let hub: HubProcess;
let deck: string;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  deck = await churchDeck(join(OUT, 'deck'));
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

/** The open slide's objects in the editor's draft. */
async function slideObjects(page: Page): Promise<Obj[]> {
  const s = await editorState(page);
  return slidesOf(s.draft!).find((x) => x.id === s.slideId)!.objects;
}
const ids = async (page: Page) => (await editorState(page)).objectIds;

async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const at = await canvasPoint(page, x, y);
  await page.mouse.click(at.x, at.y);
  await frames(page);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await canvasPoint(page, from.x, from.y);
  const b = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + (b.x - a.x) / 4, a.y + (b.y - a.y) / 4, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  await frames(page);
}

/**
 * The background checks on the open slide: `at` a point on the background only, `from`-`to` a drag from the
 * background that covers `covered` (the ids it must select) and no background.
 */
async function backgroundIsFixed(
  page: Page,
  opts: {
    at: { x: number; y: number };
    from: { x: number; y: number };
    to: { x: number; y: number };
    covered: string[];
  },
): Promise<void> {
  const before = await slideObjects(page);
  const bgIds = before.filter((o) => o.origin?.role === 'bg').map((o) => o.id);
  expect(bgIds.length, 'the slide has an imported background').toBeGreaterThan(0);
  const other = before.find((o) => o.origin?.role !== 'bg')!;

  // A click on the background, with an object selected: the selection clears, the background is not selected.
  await expect(async () => {
    await clickObject(page, other);
    expect(await ids(page)).toEqual([other.id]);
  }).toPass({ timeout: 15_000 });
  await clickAt(page, opts.at.x, opts.at.y);
  await expect.poll(() => ids(page)).toEqual([]);
  await page.waitForTimeout(600);
  expect(await ids(page), 'a click on the background selects nothing').toEqual([]);

  // Delete after it changes nothing.
  await page.keyboard.press('Delete');
  await frames(page);
  expect(await slideObjects(page), 'Delete with nothing selected changes nothing').toEqual(before);

  // A drag from the background is a box select: what it covers, never the background, which stays put.
  await drag(page, opts.from, opts.to);
  await expect.poll(async () => [...(await ids(page))].sort()).toEqual([...opts.covered].sort());
  for (const id of bgIds) expect(await ids(page)).not.toContain(id);
  // An arrow key moves what the box took (so there is an edit to save), never the background.
  const first = before.find((o) => o.id === opts.covered[0])!;
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => (await slideObjects(page)).find((o) => o.id === first.id)!.box.x)
    .toBeGreaterThan(first.box.x);
  const after = await slideObjects(page);
  for (const id of bgIds) expect(after.find((o) => o.id === id)).toEqual(before.find((o) => o.id === id));
  await page.keyboard.press('Escape');
  await expect.poll(() => ids(page)).toEqual([]);
}

test('the church deck: a click on the white background selects nothing, a drag from it box-selects, Background still changes it', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const s2 = slidesOf(p)[1]!;
  expect(s2.objects[0]!.origin?.role, 'the imported white background is a bottom bg shape').toBe('bg');
  const bgBox = s2.objects[0]!.box;
  const text = s2.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 2);

  await backgroundIsFixed(page, {
    at: { x: 40, y: 1040 },
    from: { x: 20, y: 20 },
    to: { x: 1900, y: 1060 },
    covered: [text.id],
  });

  // Saved and reloaded: the background is where it was, as imported; the text moved.
  const saved = await saveAndReload(page, a, p.id);
  expect(slidesOf(saved)[1]!.objects[0]!.box).toEqual(bgBox);
  expect(slidesOf(saved)[1]!.objects[0]).toEqual(s2.objects[0]);
  expect(slidesOf(saved)[1]!.objects.find((o) => o.id === text.id)!.box.x).toBeGreaterThan(text.box.x);

  // The top bar's Background changes it with nothing selected.
  const red = join(OUT, 'red-lock-art.png');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=red:s=1920x1080', '-frames:v', '1', '-pix_fmt', 'rgb24', red]);
  const media = await uploadMedia(a, red, 'image/png', true);
  await openSlide(page, 2);
  expect(await ids(page)).toEqual([]);
  await page.getByRole('button', { name: 'Background', exact: true }).click();
  await page.getByRole('dialog').locator('.thumb', { hasText: 'red-lock-art' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(async () => {
      const s = slidesOf((await editorState(page)).draft!)[1]!;
      return { bg: s.objects.some((o) => o.origin?.role === 'bg'), media: s.backgroundMediaId };
    })
    .toEqual({ bg: false, media: media.id });
});

/** A PNG of `w`x`h` without alpha. */
function picture(file: string, w: number, h: number): string {
  ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=${w}x${h}`, '-frames:v', '1', '-pix_fmt', 'rgb24', file]);
  return file;
}

/** A 4:3 sermon-series deck: titled slides on one background picture (laid on white in a 16:9 frame). */
async function seriesDeck43(dir: string, bg: string): Promise<string> {
  const p = new pptxgen();
  p.layout = 'LAYOUT_4x3';
  for (const title of ['Week 1: Hope', 'Week 2: Peace']) {
    const s = p.addSlide();
    s.background = { data: `image/png;base64,${readFileSync(bg).toString('base64')}` };
    s.addText(title, {
      x: 0.5,
      y: 2.5,
      w: 9,
      h: 1.5,
      fontFace: 'Calibri',
      fontSize: 48,
      color: 'FFFFFF',
      align: 'center',
    });
  }
  const file = join(dir, 'Series lock 4x3.pptx');
  writeFileSync(file, (await p.write({ outputType: 'nodebuffer' })) as Buffer);
  return file;
}

test("an imported 4:3 deck's alpha-on-white background behaves the same; Replace on all slides still replaces it", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const out = join(OUT, 'background-4x3');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const a = await hubApi(PORT);
  const p = await importDeck(
    a,
    await seriesDeck43(out, picture(join(out, 'series-lock-4x3.png'), 1024, 768)),
  );
  const s1 = slidesOf(p)[0]!;
  const pic = s1.objects.find((o) => o.type === 'image' && o.origin?.role === 'bg')!;
  expect(pic, 'a bottom picture over the slide area (role bg)').toBeDefined();
  const title = s1.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 1);

  await backgroundIsFixed(page, {
    at: { x: pic.box.x + 60, y: 1040 },
    from: { x: pic.box.x + 20, y: 20 },
    to: { x: pic.box.x + pic.box.w - 20, y: 1060 },
    covered: [title.id],
  });
  const saved = await saveAndReload(page, a, p.id);
  for (const o of s1.objects.filter((x) => x.origin?.role === 'bg'))
    expect(slidesOf(saved)[0]!.objects.find((x) => x.id === o.id)).toEqual(o);

  // The Presentation panel's Replace on all slides replaces the background picture, nothing selected.
  const wide = await uploadMedia(a, picture(join(out, 'new-lock-16x9.png'), 1920, 1080), 'image/png', true);
  await page.getByRole('button', { name: 'Presentation', exact: true }).click();
  const all = page.locator('[data-replace-all-backgrounds]');
  await all.getByRole('button', { name: 'Replace on all slides…' }).click();
  await page.getByRole('dialog').locator('.thumb', { hasText: 'new-lock-16x9' }).click();
  await expect
    .poll(async () => {
      const d = (await editorState(page)).draft!;
      return slidesOf(d).map(
        (s) => s.objects.find((o) => o.type === 'image' && o.origin?.role === 'bg')?.mediaId,
      );
    })
    .toEqual([wide.id, wide.id]);
});
