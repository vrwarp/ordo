import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import {
  CHURCH,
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
  type SlideRec,
  saveAndReload,
  selectRange,
  slidesOf,
  openPanelGroup,
  ED1_CLOSE_OFF,
} from './editorhelpers.ts';
import { portOf } from './ports.ts';
import { hubApi } from './linkhelpers.ts';
import { decodePng } from './png.ts';
import { apiJson } from './pptxlive.ts';

/**
 * M4 item B (apps/operator/src/views/editor/M4.md; design/27 §11 item 5, §15 M4 exit "move and resize a
 * shape+text pair as one, then edit one member with Alt-click"): the church deck's rounded box and its
 * text are one PowerPoint shape, imported as a ShapeObject and a TextObject sharing `origin.group`. A click
 * selects both; a drag moves them together, the Transformer's corner and the group box's W field resize them
 * together (0.18 ES4: a whole group's text scales with it), its rotate handle turns them about the group centre and 'Turn by' turns
 * them back, arrows nudge both, Align to slide (the floating bar's Align menu and the drawer's align bar)
 * moves both as one block; Alt-click selects the text alone to edit it; Delete
 * takes the pair away and Undo brings it back. After save and reload the presentation JSON is identical.
 * Its port: e2e/ports.ts row 'editor-group'.
 */
const PORT = portOf('editor-group');
const OUT = 'test-results/editor-group';

type Box = Obj['box'];
const pairOf = (s: SlideRec) => {
  const shape = s.objects.find((o) => o.type === 'shape' && o.origin?.group !== undefined)!;
  const text = s.objects.find((o) => o.type === 'text' && o.origin?.group === shape.origin!.group)!;
  return { shape, text };
};
/** The open slide's pair as the editor holds it now. */
async function pairNow(page: Page, slide: number): Promise<{ shape: Obj; text: Obj }> {
  return pairOf(slidesOf((await editorState(page)).draft!)[slide]!);
}
const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, rotation: 0 };
};
const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * A text style with its content scaled by `k`, by groupScale.ts's rule (0.18 ES4), written out here so the
 * test does not reuse the code it checks: font size times k rounded to 1 px (never below 12 px unless it was
 * smaller), lengths times k rounded to 0.5 px and at least 0, shadow offsets rounded to 0.5 px, letter spacing
 * to 0.5 px.
 */
function scaledStyle(st: Obj['style'], k: number): Obj['style'] {
  type Len = number | undefined;
  const s = structuredClone(st) as Record<string, unknown> & {
    fontSizePx: number;
    padding?: number;
    letterSpacing?: number;
    insets?: { l: number; t: number; r: number; b: number };
    outline?: { width: number } | null;
    shadow?: { dx: number; dy: number; blur: number } | null;
    glow?: { radius: number } | null;
    fill?: { radius?: number } | null;
  };
  const half = (v: number) => Math.round(v * k * 2) / 2;
  const len = (v: Len) => Math.max(0, half(v ?? 0));
  s.fontSizePx = Math.max(Math.min(s.fontSizePx, 12), Math.round(s.fontSizePx * k));
  s.padding = len(s.padding);
  if (s.letterSpacing !== undefined) s.letterSpacing = half(s.letterSpacing);
  if (s.insets) s.insets = { l: len(s.insets.l), t: len(s.insets.t), r: len(s.insets.r), b: len(s.insets.b) };
  if (s.outline) s.outline = { ...s.outline, width: len(s.outline.width) };
  if (s.shadow)
    s.shadow = { ...s.shadow, dx: half(s.shadow.dx), dy: half(s.shadow.dy), blur: len(s.shadow.blur) };
  if (s.glow) s.glow = { ...s.glow, radius: len(s.glow.radius) };
  if (s.fill) s.fill = { ...s.fill, radius: len(s.fill.radius) };
  return s as Obj['style'];
}

/** A mouse drag between two slide points, in steps, as a volunteer's. */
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

test('the rounded box and its text: move and resize as one, Alt-click the text to edit it, delete and undo the pair', async ({
  page,
}) => {
  test.setTimeout(240_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const deck = await churchDeck(join(OUT, 'deck'));
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await importDeck(a, deck);
    const slides = slidesOf(p);
    const PAIR = 4; // the fifth slide
    const { shape, text } = pairOf(slides[PAIR]!);
    expect(text.text).toBe(CHURCH.pair.text);
    let style = structuredClone(text.style);
    const offset = { x: text.box.x - shape.box.x, y: text.box.y - shape.box.y };

    await openEditor(page, PORT, p.id, { edopts: ED1_CLOSE_OFF });
    await openSlide(page, PAIR + 1);

    // ---- A click on the text selects the pair; the panel says so and edits the group box.
    await expect(async () => {
      await clickObject(page, text);
      const s = await editorState(page);
      expect(s.objectIds).toEqual([shape.id, text.id]);
      expect(s.objectId).toBe(text.id);
    }).toPass({ timeout: 15_000 });
    await page.getByRole('button', { name: 'More object options' }).click();
    await frames(page);
    // 0.16.0 OPTIONS_PANEL_ON: the group's box (W, H, Align to slide) is in the Arrange group.
    await openPanelGroup(page, 'arrange');
    const note = page.locator('[data-group-note]');
    // 0.18 ES2 (GROUP_CMD_ON): a whole group reads 'Group of N'.
    await expect(note).toContainText('Group of 2 (from PowerPoint)');
    const groupField = (name: string) =>
      page.locator('[data-group-box] label.field', { hasText: new RegExp(`^${name}$`) }).locator('input');
    const g0 = union(shape.box, text.box);
    await expect(groupField('W')).toHaveValue(String(Math.round(g0.w * 1000) / 1000));

    // ---- Drag the pair 200 x 100 slide px: both move by the same delta (the group box snaps as one).
    const c0 = centre(text.box);
    await drag(page, c0, { x: c0.x + 200, y: c0.y + 100 });
    await expect.poll(async () => (await pairNow(page, PAIR)).shape.box.x).not.toBe(shape.box.x);
    let now = await pairNow(page, PAIR);
    const d = { x: now.shape.box.x - shape.box.x, y: now.shape.box.y - shape.box.y };
    expect(Math.abs(d.x - 200)).toBeLessThanOrEqual(12);
    expect(Math.abs(d.y - 100)).toBeLessThanOrEqual(12);
    expect(now.text.box).toEqual({ ...text.box, x: text.box.x + d.x, y: text.box.y + d.y });
    expect(now.shape.box).toMatchObject({ w: shape.box.w, h: shape.box.h });

    // ---- Resize with the Transformer's bottom-right corner, 300 slide px in along the diagonal: a whole group
    // keeps its aspect (0.18 ES4, GROUP_SCALE_ON), both scale about the group box, and the text size scales with
    // it (to 1 px); the text keeps its place in the box.
    const g1 = union(now.shape.box, now.text.box);
    const k0 = (g1.w - 300) / g1.w;
    await drag(page, { x: g1.x + g1.w, y: g1.y + g1.h }, { x: g1.x + g1.w - 300, y: g1.y + g1.h * k0 });
    await expect.poll(async () => (await pairNow(page, PAIR)).shape.box.w).toBeLessThan(shape.box.w - 200);
    now = await pairNow(page, PAIR);
    const g2 = union(now.shape.box, now.text.box);
    const sx = g2.w / g1.w;
    const sy = g2.h / g1.h;
    expect(Math.abs(g2.w - (g1.w - 300))).toBeLessThanOrEqual(15);
    expect(Math.abs(sx - sy)).toBeLessThan(0.01);
    expect(now.text.box.w).toBeCloseTo(text.box.w * sx, 0);
    expect(now.text.box.h).toBeCloseTo(text.box.h * sy, 0);
    expect(now.text.box.x - now.shape.box.x).toBeCloseTo(offset.x * sx, 0);
    expect(now.text.box.y - now.shape.box.y).toBeCloseTo(offset.y * sy, 0);
    expect(
      Math.abs(
        (now.text.style as { fontSizePx: number }).fontSizePx -
          (style as { fontSizePx: number }).fontSizePx * sx,
      ),
    ).toBeLessThanOrEqual(1);
    // From here on the text keeps this scaled style.
    style = structuredClone(now.text.style);

    // ---- The group box's W field: the pair 1000 px wide exactly, the text scaled with it. 0.18 ES4
    // (GROUP_SCALE_ON, design/15 'Group'): a whole group's W/H scale its content by the typed side's factor,
    // W typed / the group box's W as the field shows it (selectionBoxWrite's `contentScale`), with
    // groupScale.ts's rounding (font to 1 px, lengths to 0.5 px).
    await expect(groupField('W')).toHaveValue(String(Math.round(g2.w * 1000) / 1000));
    const kW = 1000 / Number(await groupField('W').inputValue());
    await groupField('W').fill('1000');
    await groupField('W').press('Enter');
    const groupW = async () => {
      const q = await pairNow(page, PAIR);
      return union(q.shape.box, q.text.box).w;
    };
    await expect.poll(groupW).not.toBe(g2.w);
    now = await pairNow(page, PAIR);
    expect(union(now.shape.box, now.text.box).w).toBeCloseTo(1000, 2);
    expect(now.text.style).toEqual(scaledStyle(style, kW));
    // 0.18 ES4 (GROUP_SCALE_ON): a whole group's W scales its text by the typed side (bdae332), as the corner
    // resize above: the size to 1 px, the insets and padding by the same factor; nothing else of the style changes.
    {
      type Sized = { fontSizePx: number; padding?: number; insets?: Record<'l' | 't' | 'r' | 'b', number> };
      const kw = 1000 / g2.w;
      const was = style as Sized;
      const got = now.text.style as Sized;
      expect(Math.abs(got.fontSizePx - was.fontSizePx * kw)).toBeLessThanOrEqual(1);
      for (const side of ['l', 't', 'r', 'b'] as const)
        expect(got.insets![side]).toBeCloseTo(was.insets![side] * kw, 0);
      expect(got.padding!).toBeCloseTo(was.padding! * kw, 0);
      const { fontSizePx: _a, padding: _b, insets: _c, ...rest } = got;
      const { fontSizePx: _d, padding: _e, insets: _f, ...restWas } = was;
      expect(rest).toEqual(restWas);
    }
    // From here on the text keeps this scaled style.
    style = structuredClone(now.text.style);

    // ---- A quarter turn with the Transformer's rotate handle (50 screen px above the group box, snapping at
    // 90°): both turn about the group centre. 'Turn by' -90 turns them back.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const unturned = now;
    const g3 = union(now.shape.box, now.text.box);
    const zoom = (await page.locator('.canvasbox .konvajs-content').first().boundingBox())!.width / 1920;
    const gc = centre(g3);
    const handle = { x: gc.x, y: g3.y - 50 / zoom };
    await frames(page);
    await drag(page, handle, { x: gc.x + (gc.y - handle.y), y: gc.y });
    await expect.poll(async () => (await pairNow(page, PAIR)).text.box.rotation).toBe(90);
    now = await pairNow(page, PAIR);
    expect(now.shape.box.rotation).toBe(90);
    const tc0 = centre(unturned.text.box);
    const tc1 = centre(now.text.box);
    expect(tc1.x).toBeCloseTo(gc.x - (tc0.y - gc.y), 0);
    expect(tc1.y).toBeCloseTo(gc.y + (tc0.x - gc.x), 0);
    expect(centre(now.shape.box).x).toBeCloseTo(gc.x, 0);
    expect(now.text.box.w).toBeCloseTo(unturned.text.box.w, 2);
    const turnBy = page.locator('[data-group-box] label.field', { hasText: /^Turn by/ }).locator('input');
    await turnBy.fill('-90');
    await turnBy.press('Enter');
    await expect.poll(async () => (await pairNow(page, PAIR)).text.box.rotation).toBe(0);
    await expect(turnBy).toHaveValue('0');
    now = await pairNow(page, PAIR);
    for (const k of ['x', 'y', 'w', 'h'] as const) {
      expect(now.text.box[k]).toBeCloseTo(unturned.text.box[k], 1);
      expect(now.shape.box[k]).toBeCloseTo(unturned.shape.box[k], 1);
    }

    // ---- Arrow keys nudge the pair (focus off the field first).
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const before = await pairNow(page, PAIR);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await pairNow(page, PAIR)).text.box.x).toBe(before.text.box.x + 3);
    now = await pairNow(page, PAIR);
    expect(now.shape.box.x).toBe(before.shape.box.x + 3);

    // ---- Align to slide moves the pair as one block: from the floating bar's Align menu (left edge), then
    // from the drawer's align bar (bottom edge). The text keeps its place in its shape.
    const inShape = (q: { shape: Obj; text: Obj }) => ({
      x: q.text.box.x - q.shape.box.x,
      y: q.text.box.y - q.shape.box.y,
    });
    const placed = inShape(now);
    // The floating bar shows while the drawer's Object tab is closed.
    await page.getByRole('button', { name: 'Tune', pressed: true }).click();
    await page
      .locator('.ed-floating-inner')
      .getByRole('button', { name: /^Align/ })
      .click();
    await page.getByRole('menuitem', { name: 'Align left' }).click();
    await expect.poll(async () => (await pairNow(page, PAIR)).shape.box.x).toBe(0);
    now = await pairNow(page, PAIR);
    expect(inShape(now).x).toBeCloseTo(placed.x, 6);
    expect(inShape(now).y).toBeCloseTo(placed.y, 6);
    expect(now.shape.box.y).toBe(before.shape.box.y);
    await page.getByRole('button', { name: 'More object options' }).click();
    await openPanelGroup(page, 'arrange');
    await page
      .getByRole('group', { name: 'Align to slide' })
      .getByRole('button', { name: 'Align bottom' })
      .click();
    await expect
      .poll(async () => {
        const q = await pairNow(page, PAIR);
        return Math.round(union(q.shape.box, q.text.box).y + union(q.shape.box, q.text.box).h);
      })
      .toBe(1080);
    now = await pairNow(page, PAIR);
    expect(inShape(now).x).toBeCloseTo(placed.x, 6);
    expect(inShape(now).y).toBeCloseTo(placed.y, 6);
    expect(now.shape.box.x).toBe(0);

    // ---- Alt-click the text: it alone is selected; edit it ('Coffee' → 'Tea'); the box shape stays.
    await frames(page);
    await expect(async () => {
      await clickObject(page, now.text, { alt: true });
      expect((await editorState(page)).objectIds).toEqual([text.id]);
    }).toPass({ timeout: 15_000 });
    await expect(note).toContainText('Inside a group of 2');
    const shapeBefore = now.shape;
    await selectRange(page, 0, 'Coffee'.length);
    await page.keyboard.type('Tea');
    await expect.poll(async () => (await pairNow(page, PAIR)).text.text).toBe('Tea after the service');
    now = await pairNow(page, PAIR);
    expect(now.shape).toEqual(shapeBefore);
    expect(now.text.style).toEqual(style);

    // ---- Delete the pair (Escape, then a click selects it again) and undo.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // 0.18 ES3 (GROUP_INSIDE_ON): Escape goes up a level: the member alone -> its group -> nothing.
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await editorState(page)).objectIds).toEqual([shape.id, text.id]);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await editorState(page)).objectIds).toEqual([]);
    const kept = (await editorState(page)).draft!;
    await frames(page);
    await expect(async () => {
      await clickObject(page, now.text);
      expect((await editorState(page)).objectIds).toEqual([shape.id, text.id]);
    }).toPass({ timeout: 15_000 });
    await page.keyboard.press('Delete');
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft!)[PAIR]!.objects.map((o) => o.id))
      .not.toContain(text.id);
    expect(slidesOf((await editorState(page)).draft!)[PAIR]!.objects.map((o) => o.id)).not.toContain(
      shape.id,
    );
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await editorState(page)).draft).toEqual(kept);

    // ---- Save and reload: the same presentation; the pair moved, resized and edited; nothing else changed.
    const saved = await saveAndReload(page, a, p.id);
    const done = pairOf(slidesOf(saved)[PAIR]!);
    expect(done.text.text).toBe('Tea after the service');
    expect(done.text.style).toEqual(style);
    expect(done.shape.id).toBe(shape.id);
    expect(done.text.origin).toEqual(text.origin);
    for (const [i, s] of slidesOf(saved).entries()) if (i !== PAIR) expect(s).toEqual(slides[i]);
    const others = (s: SlideRec) => s.objects.filter((o) => o.id !== shape.id && o.id !== text.id);
    expect(others(slidesOf(saved)[PAIR]!)).toEqual(others(slides[PAIR]!));
  } finally {
    hub.kill();
  }
});

/**
 * 0.18 ES1-ES3 (MARQUEE_ON, SELECT_ALL_ON, GROUP_CMD_ON, GROUP_INSIDE_ON): on the photo slide (a picture and its
 * caption, two objects), a drag from an empty corner selects both, Ctrl+G groups them (stored as `origin.group`
 * with src 'ordo' after a save and reload), a click selects the group, a click again the member alone, Escape
 * goes back up, Ctrl+Shift+G takes the member out of the group; Ctrl+A selects all and Escape
 * clears.
 */
test('box select, select all, Group, click again, Escape up, take out of group', async ({ page }) => {
  test.setTimeout(240_000);
  const out = `${OUT}-select`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const deck = await churchDeck(join(out, 'deck'));
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const p = await importDeck(a, deck);
    const PHOTO = 3;
    const objs = slidesOf(p)[PHOTO]!.objects.filter((o) => o.origin?.role !== 'bg');
    const pic = objs.find((o) => o.type === 'image')!;
    const cap = objs.find((o) => o.type === 'text')!;
    expect(pic.origin?.group).toBeUndefined();
    await openEditor(page, PORT, p.id);
    await openSlide(page, PHOTO + 1);
    const ids = async () => (await editorState(page)).objectIds;
    const objNow = async (id: string) =>
      slidesOf((await editorState(page)).draft!)[PHOTO]!.objects.find((o) => o.id === id)!;

    // ---- Box select from the empty top-right corner over both (the top-left corner holds the imported
    // background's padlock badge, "Unlock background", with OBJECT_LOCK_ON: a button a press there goes to).
    await expect(async () => {
      await drag(page, { x: 1900, y: 20 }, { x: 20, y: 1060 });
      expect([...(await ids())].sort()).toEqual([pic.id, cap.id].sort());
    }).toPass({ timeout: 15_000 });
    await expect(page.locator('[data-group-note]').or(page.locator('.ed-floating-inner'))).toBeVisible();

    // ---- Escape clears. The slide's backdrop is an imported background (role 'bg'): follow-up 0.17.0 item 1
    // (BG_FIXED_ON) fixes it, so a click on it selects nothing (0.16.1 selected it; that case is kept, switch off, in
    // apps/operator/test/bgFixed.test.ts). Ctrl+A selects all again.
    await page.keyboard.press('Escape');
    await expect.poll(ids).toEqual([]);
    const backdrop = slidesOf(p)[PHOTO]!.objects.find((o) => o.origin?.role === 'bg')!;
    expect(backdrop, 'the photo slide has an imported background').toBeDefined();
    const corner = await canvasPoint(page, 1900, 20);
    await page.mouse.click(corner.x, corner.y);
    await frames(page);
    await page.waitForTimeout(600);
    expect(await ids(), 'a click on the backdrop selects nothing').toEqual([]);
    await page.keyboard.press('Control+a');
    await expect.poll(async () => [...(await ids())].sort()).toEqual([pic.id, cap.id].sort());

    // ---- Ctrl+G groups them: one fresh number, src 'ordo'.
    await page.keyboard.press('Control+g');
    await expect.poll(async () => (await objNow(pic.id)).origin?.group).not.toBeUndefined();
    const g = (await objNow(pic.id)).origin!.group;
    expect((await objNow(cap.id)).origin).toEqual({
      ...(cap.origin ?? {}),
      src: cap.origin?.src ?? 'ordo',
      group: g,
    });

    // ---- Clear, click the caption: the group; click again: the caption alone; Escape: the group again.
    await page.keyboard.press('Escape');
    await expect.poll(ids).toEqual([]);
    await frames(page);
    await clickObject(page, cap);
    await expect.poll(async () => [...(await ids())].sort()).toEqual([pic.id, cap.id].sort());
    await page.waitForTimeout(600);
    await clickObject(page, cap);
    await expect.poll(ids).toEqual([cap.id]);
    await page.keyboard.press('Escape');
    await expect.poll(async () => [...(await ids())].sort()).toEqual([pic.id, cap.id].sort());

    // ---- Stored: a save and reload keeps the group.
    const saved = await saveAndReload(page, a, p.id);
    const sPic = slidesOf(saved)[PHOTO]!.objects.find((o) => o.id === pic.id)!;
    expect(sPic.origin?.group).toBe(g);
    await openSlide(page, PHOTO + 1);

    // ---- Take the caption out of the group (Ctrl+Shift+G with it selected alone); a click selects it alone.
    await expect(async () => {
      await clickObject(page, cap);
      expect([...(await ids())].sort()).toEqual([pic.id, cap.id].sort());
    }).toPass({ timeout: 15_000 });
    await page.waitForTimeout(600);
    await clickObject(page, cap);
    await expect.poll(ids).toEqual([cap.id]);
    await page.keyboard.press('Control+Shift+G');
    await expect.poll(async () => (await objNow(cap.id)).origin?.group).toBeUndefined();
    await page.keyboard.press('Escape');
    await expect.poll(ids).toEqual([]);
    await frames(page);
    await clickObject(page, cap);
    await expect.poll(ids).toEqual([cap.id]);
  } finally {
    hub.kill();
  }
});

/** One finger from `a` to `b` (page px) in `steps` with no hold (Chromium touch emulation); `mid` runs before the lift. */
async function fingerDrag(
  page: Page,
  a: { x: number; y: number },
  b: { x: number; y: number },
  mid?: () => Promise<void>,
  steps = 10,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...a, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps, id: 1 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
    await page.waitForTimeout(16);
  }
  if (mid) await mid();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * Deepen 1 (ES1, MARQUEE_ON) on touch (Chromium touch emulation: touch-type pointer events, a coarse pointer; not
 * WebKit or a real iPad): one finger dragged from empty space draws the dashed selection box (its blue edge is on
 * the canvas mid-drag) and selects the two text boxes wholly inside it, and nothing scrolls (page, canvas pane and
 * the stage stay where they were); one finger dragged from an object moves that object and draws no box.
 */
test('touch: a one-finger drag from empty space box-selects without scrolling; from an object it moves it', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const text = (id: string, x: number, y: number, words: string) => ({
      id,
      type: 'text',
      box: { x, y, w: 360, h: 140, rotation: 0 },
      text: words,
      style: { fontFamily: 'Inter', fontSizePx: 64, color: white },
      opacity: 1,
    });
    const p = await apiJson<{ id: string }>(await hubApi(PORT), 'presentations', {
      post: {
        title: 'Touch select',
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
                  text('a', 400, 300, 'One'),
                  text('b', 900, 300, 'Two'),
                  text('c', 1400, 760, 'Three'),
                ],
              },
            ],
          },
        ],
      },
    });
    await openEditor(page, PORT, p.id);
    await frames(page);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const ids = async () => [...(await editorState(page)).objectIds].sort();
    const objNow = async (id: string) =>
      slidesOf((await editorState(page)).draft!)[0]!.objects.find((o) => o.id === id)!;
    const stage = page.locator('.canvasbox .konvajs-content').first();
    const where = async () => ({
      stage: await stage.boundingBox(),
      scroll: await page.evaluate(() => {
        const box = document.querySelector('.canvasbox') as HTMLElement;
        const wrap = document.querySelector('.stagewrap') as HTMLElement;
        return [
          window.scrollX,
          window.scrollY,
          box.scrollLeft,
          box.scrollTop,
          wrap.scrollLeft,
          wrap.scrollTop,
        ];
      }),
    });
    const before = await where();

    // From the empty top-left over 'One' and 'Two' (not 'Three'): the box is drawn mid-drag, then both selected.
    const from = await canvasPoint(page, 300, 200);
    const to = await canvasPoint(page, 1320, 500);
    let blue = 0;
    await fingerDrag(page, from, to, async () => {
      await frames(page);
      const img = decodePng(await page.screenshot());
      const near = (x: number, y: number) => {
        const i = (Math.round(y) * img.width + Math.round(x)) * 4;
        return (
          Math.abs(img.data[i]! - 59) + Math.abs(img.data[i + 1]! - 130) + Math.abs(img.data[i + 2]! - 246) <
          90
        );
      };
      // Along the box's top edge (a dashed line: about half its pixels).
      for (let x = from.x + 4; x < to.x - 4; x++)
        if (near(x, from.y) || near(x, from.y + 1) || near(x, from.y - 1)) blue++;
    });
    expect(blue, 'the dashed box edge drawn mid-drag').toBeGreaterThan((to.x - from.x) * 0.2);
    await expect.poll(ids).toEqual(['a', 'b']);
    expect(await where(), 'nothing scrolled').toEqual(before);

    // From 'Three' itself: it moves by the drag (slide px), nothing else is selected, no box.
    const c0 = (await objNow('c')).box;
    const start = await canvasPoint(page, c0.x + c0.w / 2, c0.y + c0.h / 2);
    const end = await canvasPoint(page, c0.x + c0.w / 2 - 300, c0.y + c0.h / 2 - 200);
    await fingerDrag(page, start, end);
    await expect
      .poll(async () => {
        const b = (await objNow('c')).box;
        return [Math.round((c0.x - b.x) / 10), Math.round((c0.y - b.y) / 10)];
      })
      .toEqual([30, 20]);
    expect(await ids()).toEqual(['c']);
    expect(await where(), 'nothing scrolled').toEqual(before);
  } finally {
    await context.close();
    hub.kill();
  }
});
