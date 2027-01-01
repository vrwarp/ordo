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
  selectRange,
  selectText,
  slidesOf,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import { apiJson } from './pptxlive.ts';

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
 *
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, "Item 2"), on the same church deck:
 * - Lock from the Object panel: a drag, the arrows and Delete leave the object as it was in the saved deck; its badge
 *   is shown, a click on the badge unlocks it, Ctrl+Z locks it again;
 * - Lock position only from the right-click menu: typing still edits the text, a drag does not move it;
 *   Alt+Shift+L locks and unlocks;
 * - Ctrl+A and a box select leave a locked object out; Duplicate slide keeps the lock;
 * - a drag that starts on a Lock is a box select, by mouse and by finger; a click or tap on it selects it;
 * - "Unlock background" (the empty-canvas menu) makes an imported background picture draggable, and a later Lock makes
 *   it fixed again; a plain colour is not unlocked, it is set in the Slide panel.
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
 * background that covers `covered` (the ids it must select) and no background. The drags start at the top-left
 * corner, where a fixed background has no padlock badge (it is unlocked from the menu and the Background section),
 * so a press there is empty space.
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

// ---- Item 2: Lock and Lock position only -------------------------------------------------------------------

const objectOf = async (page: Page, id: string) => (await slideObjects(page)).find((o) => o.id === id);
const centre = (o: Pick<Obj, 'box'>) => ({ x: o.box.x + o.box.w / 2, y: o.box.y + o.box.h / 2 });
/** The padlock badge's button of a user-locked object ("Unlock" or "Unlock position"). */
const badge = (page: Page, name: 'Unlock' | 'Unlock position') =>
  page.locator(`button[data-user-lock-badge][aria-label="${name}"]`);

/** Select `o` by a click on the canvas (the canvas takes clicks once it drew), which also gives it the keys. */
async function pick(page: Page, o: Pick<Obj, 'id' | 'box'>): Promise<void> {
  await expect(async () => {
    await clickObject(page, o);
    expect(await ids(page)).toEqual([o.id]);
  }).toPass({ timeout: 15_000 });
}

/** Open the Object panel (the drawer on a laptop) for the selected object. */
async function openPanel(page: Page): Promise<void> {
  await frames(page);
  const docked = await page
    .locator('[data-options-panel]')
    .isVisible()
    .catch(() => false);
  if (!docked && (await page.locator('.editor.drawer-open').count()) === 0)
    await page.getByRole('button', { name: 'More object options' }).click();
  await expect(page.locator('[data-options-panel]')).toBeVisible();
}

test('Lock from the panel: a drag, the arrows and Delete change nothing; the badge unlocks, Ctrl+Z locks again', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const s4 = slidesOf(p)[3]!;
  const photo = s4.objects.find((o) => o.type === 'image' && o.origin?.role !== 'bg')!;
  expect(photo, 'the photo slide has a picture').toBeDefined();
  await openEditor(page, PORT, p.id);
  await openSlide(page, 4);
  await pick(page, photo);
  await openPanel(page);
  // Lock is in the panel title row's Arrange menu (owner, 2026-12-25).
  await page
    .locator('[data-options-panel] .ed-object-title')
    .getByRole('button', { name: 'Arrange' })
    .click();
  await page.getByRole('menuitem', { name: 'Lock', exact: true }).click();
  await expect.poll(async () => (await objectOf(page, photo.id))?.lock).toBe('all');
  await expect(page.locator('[data-user-lock-note="all"]')).toContainText('Locked. Unlock to change it.');
  await expect(badge(page, 'Unlock')).toHaveCount(1);
  const locked = (await objectOf(page, photo.id))!;
  expect({ ...locked, lock: undefined }).toEqual({ ...photo, lock: undefined });

  // A drag from its middle, the arrows and Delete: the picture stays as it is, still selected.
  const c = centre(photo);
  await drag(page, c, { x: c.x + 240, y: c.y + 120 });
  expect(await objectOf(page, photo.id), 'a drag does not move a Lock').toEqual(locked);
  await pick(page, photo);
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowLeft']) await page.keyboard.press(key);
  await page.keyboard.press('Delete');
  await frames(page);
  await page.waitForTimeout(300);
  expect(await objectOf(page, photo.id), 'the arrows and Delete leave a Lock').toEqual(locked);
  expect(await ids(page)).toEqual([photo.id]);

  // Saved and reloaded: the picture is where it was, with its Lock.
  const saved = await saveAndReload(page, a, p.id);
  expect(slidesOf(saved)[3]!.objects.find((o) => o.id === photo.id)).toEqual(locked);

  // A click on the badge unlocks it (one undo step) and selects it; Ctrl+Z locks it again.
  await openSlide(page, 4);
  await expect(badge(page, 'Unlock')).toHaveCount(1);
  await badge(page, 'Unlock').click();
  await expect.poll(async () => (await objectOf(page, photo.id))?.lock).toBeUndefined();
  expect(await ids(page)).toEqual([photo.id]);
  await expect(badge(page, 'Unlock')).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await objectOf(page, photo.id))?.lock).toBe('all');
  await expect(badge(page, 'Unlock')).toHaveCount(1);
});

test('Lock position only from the right-click menu: typing edits the text, a drag does not move it; Alt+Shift+L locks and unlocks', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const text = slidesOf(p)[1]!.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 2);
  await pick(page, text);

  const at = await canvasPoint(page, centre(text).x, centre(text).y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Lock', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /^Lock position only/ }).click();
  await expect.poll(async () => (await objectOf(page, text.id))?.lock).toBe('position');
  await expect(badge(page, 'Unlock position')).toHaveCount(1);

  // A drag does not move it.
  const c = centre(text);
  await drag(page, c, { x: c.x + 200, y: c.y + 150 });
  expect((await objectOf(page, text.id))!.box, 'a drag does not move a position lock').toEqual(text.box);

  // Typing still edits the text.
  await selectText(page, text);
  await selectRange(page, text.text!.length, text.text!.length);
  await page.keyboard.type(' today');
  await expect.poll(async () => (await objectOf(page, text.id))?.text).toBe(`${text.text} today`);
  const typed = (await objectOf(page, text.id))!;
  expect(typed.box).toEqual(text.box);
  expect(typed.lock).toBe('position');

  // Alt+Shift+L on the canvas: a locked selection unlocks, an unlocked one locks (Lock), and again unlocks.
  await clickAt(page, 40, 1040);
  await expect.poll(() => ids(page)).toEqual([]);
  await pick(page, text);
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, text.id))?.lock).toBeUndefined();
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, text.id))?.lock).toBe('all');
  await expect(badge(page, 'Unlock')).toHaveCount(1);
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, text.id))?.lock).toBeUndefined();
  await expect(badge(page, 'Unlock')).toHaveCount(0);
  expect(await ids(page)).toEqual([text.id]);
});

test('Ctrl+A and a box select leave a locked object out; Duplicate slide keeps the lock', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const s4 = slidesOf(p)[3]!;
  const photo = s4.objects.find((o) => o.type === 'image' && o.origin?.role !== 'bg')!;
  const caption = s4.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 4);
  await pick(page, photo);
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, photo.id))?.lock).toBe('all');

  // Ctrl+A: every selectable object but the Lock (and the fixed background).
  await clickAt(page, 40, 1060);
  await expect.poll(() => ids(page)).toEqual([]);
  await page.keyboard.press('Control+a');
  await expect.poll(() => ids(page)).toEqual([caption.id]);
  await page.keyboard.press('Escape');
  await expect.poll(() => ids(page)).toEqual([]);
  // A box over the whole slide (from the top-left corner, where a fixed background has no badge): the same.
  await drag(page, { x: 10, y: 10 }, { x: 1910, y: 1070 });
  await expect.poll(() => ids(page)).toEqual([caption.id]);
  await page.keyboard.press('Escape');

  // Duplicate slide (the slide list's menu): the copy's picture keeps its Lock, in the saved deck too.
  const before = slidesOf((await editorState(page)).draft!).length;
  await page.locator('.ed-slide').nth(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate slide', exact: true }).click();
  await expect.poll(async () => slidesOf((await editorState(page)).draft!).length).toBe(before + 1);
  const copy = slidesOf((await editorState(page)).draft!)[4]!;
  expect(copy.id).not.toBe(s4.id);
  const copied = copy.objects.find((o) => o.type === 'image' && o.origin?.role !== 'bg')!;
  expect(copied.id).not.toBe(photo.id);
  expect(copied.lock, 'a slide copy keeps the Lock').toBe('all');
  expect(copied.box).toEqual(photo.box);
  const saved = await saveAndReload(page, a, p.id);
  expect(slidesOf(saved)[4]!.objects.find((o) => o.id === copied.id)!.lock).toBe('all');
  expect(slidesOf(saved)[3]!.objects.find((o) => o.id === photo.id)!.lock).toBe('all');
});

test('Ctrl+X on a selection with a Lock cuts only the unlocked member; Ctrl+V gives it back, never a second Lock', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const s4 = slidesOf(p)[3]!;
  const photo = s4.objects.find((o) => o.type === 'image' && o.origin?.role !== 'bg')!;
  const caption = s4.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 4);
  await pick(page, photo);
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, photo.id))?.lock).toBe('all');
  const before = await slideObjects(page);

  // The Lock and the caption selected (Shift-click), then Ctrl+X: the browser's cut event follows the keydown.
  await page.keyboard.down('Shift');
  try {
    await clickObject(page, caption);
  } finally {
    await page.keyboard.up('Shift');
  }
  await expect.poll(async () => [...(await ids(page))].sort()).toEqual([photo.id, caption.id].sort());
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+x');
  await expect
    .poll(async () => (await slideObjects(page)).map((o) => o.id))
    .toEqual(before.filter((o) => o.id !== caption.id).map((o) => o.id));
  expect(await objectOf(page, photo.id), 'the Lock stays as it was').toEqual(
    before.find((o) => o.id === photo.id),
  );
  expect(await ids(page), 'the Lock stays selected').toEqual([photo.id]);
  await expect(page.getByText('1 locked object stayed')).toBeVisible();
  await expect(page.getByText('Locked. Unlock it to change it.')).toHaveCount(0);

  // Ctrl+V: one copy, the caption's, in its place; the Lock is not doubled.
  await page.keyboard.press('Escape');
  await clickAt(page, 40, 1060);
  await expect.poll(() => ids(page)).toEqual([]);
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await slideObjects(page)).length).toBe(before.length);
  const now = await slideObjects(page);
  expect(now.filter((o) => o.type === 'image' && o.origin?.role !== 'bg')).toHaveLength(1);
  const pasted = now.find((o) => !before.some((b) => b.id === o.id))!;
  expect(pasted.type).toBe('text');
  expect(pasted.text).toBe(caption.text);
  expect(pasted.box).toEqual(caption.box);
});

test('"Unlock background" makes an imported background picture draggable; a later Lock makes it fixed again', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const out = join(OUT, 'unlock-4x3');
  mkdirSync(out, { recursive: true });
  const p = await importDeck(a, await seriesDeck43(out, picture(join(out, 'unlock-4x3.png'), 1024, 768)));
  const s1 = slidesOf(p)[0]!;
  const bg = s1.objects.find((o) => o.type === 'image' && o.origin?.role === 'bg')!;
  const text = s1.objects.find((o) => o.type === 'text')!;
  await openEditor(page, PORT, p.id);
  await openSlide(page, 1);

  // Right-click on the fixed background: the empty-canvas menu, with "Unlock background".
  await expect(async () => {
    const at = await canvasPoint(page, bg.box.x + 40, 1040);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Unlock background' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('menuitem', { name: 'Unlock background' }).click();
  await expect.poll(async () => (await objectOf(page, bg.id))?.lock).toBe('none');
  await expect.poll(() => ids(page)).toEqual([bg.id]);

  // Unlocked, it is an ordinary object: a drag moves it.
  await drag(page, { x: bg.box.x + 40, y: 1000 }, { x: bg.box.x + 140, y: 1040 });
  await expect.poll(async () => (await objectOf(page, bg.id))!.box.x).toBeGreaterThan(bg.box.x + 50);
  const moved = (await objectOf(page, bg.id))!;
  expect(await ids(page)).toEqual([bg.id]);

  // Lock it again (Alt+Shift+L): fixed once more. A click on it selects nothing, a drag from it leaves it.
  await page.keyboard.press('Alt+Shift+L');
  await expect.poll(async () => (await objectOf(page, bg.id))?.lock).toBe('all');
  await pick(page, text);
  const on = { x: moved.box.x + 200, y: 1040 };
  await clickAt(page, on.x, on.y);
  await expect.poll(() => ids(page)).toEqual([]);
  await page.waitForTimeout(600);
  expect(await ids(page), 'a click on the locked background selects nothing').toEqual([]);
  await drag(page, on, { x: on.x + 300, y: on.y - 200 });
  expect(await objectOf(page, bg.id), 'a drag from the locked background leaves it').toEqual({
    ...moved,
    lock: 'all',
  });
  expect(await ids(page)).not.toContain(bg.id);
});

test('a plain background is not unlocked; its colour is set in the Slide panel', async ({ page }) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const bg = slidesOf(p)[1]!.objects[0]!;
  expect([bg.type, bg.origin?.role]).toEqual(['shape', 'bg']);
  await openEditor(page, PORT, p.id);
  await openSlide(page, 2);
  await expect(async () => {
    const at = await canvasPoint(page, 40, 1040);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open the Slide panel' })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole('menuitem', { name: 'Unlock background' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Open the Slide panel' }).click();
  await page.getByRole('button', { name: 'Background color' }).click();
  const hex = page.getByRole('dialog').getByRole('textbox').first();
  await hex.fill('#204080');
  await hex.press('Enter');
  await expect
    .poll(async () => await objectOf(page, bg.id))
    .toMatchObject({ box: bg.box, fill: { r: 32, g: 64, b: 128, a: 1 } });
  await page.screenshot({ path: join(OUT, 'background-color.png') });
});

/** A slide with a large Lock ('big') under two text boxes ('a', 'b'). */
async function deckOnLock(): Promise<string> {
  const text = (id: string, x: number, y: number, w: number, h: number, words: string) => ({
    id,
    type: 'text',
    box: { x, y, w, h, rotation: 0 },
    text: words,
    style: { fontFamily: 'Inter', fontSizePx: 64, color: { r: 255, g: 255, b: 255, a: 1 } },
    opacity: 1,
  });
  const p = await apiJson<{ id: string }>(await hubApi(PORT), 'presentations', {
    post: {
      title: 'On a Lock',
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
                { ...text('big', 200, 150, 1500, 800, 'Under'), lock: 'all' },
                text('a', 500, 400, 300, 140, 'One'),
                text('b', 1000, 400, 300, 140, 'Two'),
              ],
            },
          ],
        },
      ],
    },
  });
  return p.id;
}
const sortedIds = async (page: Page) => [...(await ids(page))].sort();

test('a drag from a Lock box-selects what is over it; a click on it still selects it', async ({ page }) => {
  await openEditor(page, PORT, await deckOnLock());
  await frames(page);
  const big = (await objectOf(page, 'big'))!;
  expect(big.lock).toBe('all');
  const from = { x: 400, y: 320 };
  const overA = { x: 850, y: 650 };
  const overBoth = { x: 1400, y: 650 };

  // A click selects the Lock (so it can be unlocked); a drag from it, selected or not, takes only what is over it.
  await expect(async () => {
    await clickAt(page, from.x, from.y);
    expect(await ids(page)).toEqual(['big']);
  }).toPass({ timeout: 15_000 });
  await drag(page, from, overBoth);
  await expect.poll(() => sortedIds(page)).toEqual(['a', 'b']);
  await drag(page, from, overA);
  await expect.poll(() => ids(page)).toEqual(['a']);
  // Shift adds to what was selected, without the Lock pressed.
  await page.keyboard.down('Shift');
  await drag(page, { x: 900, y: 320 }, overBoth);
  await page.keyboard.up('Shift');
  await expect.poll(() => sortedIds(page)).toEqual(['a', 'b']);
  // Shift-click still adds the Lock itself.
  await page.keyboard.down('Shift');
  await clickAt(page, from.x, from.y);
  await page.keyboard.up('Shift');
  await expect.poll(() => sortedIds(page)).toEqual(['a', 'b', 'big']);
  // A drag over nothing clears; Lock and the boxes are where they were.
  await drag(page, { x: 300, y: 700 }, { x: 700, y: 900 });
  await expect.poll(() => ids(page)).toEqual([]);
  expect(await objectOf(page, 'big')).toEqual(big);
  expect((await objectOf(page, 'a'))!.box).toMatchObject({ x: 500, y: 400 });
});

test('touch: a one-finger drag from a Lock, ending on it, box-selects; a tap selects the Lock', async ({
  browser,
}) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    await openEditor(page, PORT, await deckOnLock());
    await frames(page);
    const from = await canvasPoint(page, 400, 320);
    const to = await canvasPoint(page, 1400, 650);
    await expect(async () => {
      await page.touchscreen.tap(from.x, from.y);
      await frames(page);
      expect(await ids(page)).toEqual(['big']);
    }).toPass({ timeout: 15_000 });
    const cdp = await context.newCDPSession(page);
    const at = (k: number) => [{ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let i = 1; i <= 12; i++)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / 12) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await frames(page);
    await expect.poll(() => sortedIds(page)).toEqual(['a', 'b']);
    await page.waitForTimeout(600);
    expect(await sortedIds(page), 'no late tap or long press takes the Lock').toEqual(['a', 'b']);
  } finally {
    await context.close();
  }
});
