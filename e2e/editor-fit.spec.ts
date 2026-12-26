import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import {
  ANNOUNCEMENT_TEXT,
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
  type PresentationRec,
  slidesOf,
  insertRectangle,
  closePanel,
  ED1_OFF,
} from './editorhelpers.ts';
import { decodePng } from './png.ts';
import { portOf } from './ports.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';

/**
 * The canvas-first editor's own surfaces (#24) on the windows a church uses (design/15 "Canvas-first layout",
 * "Top bar", "Floating bar", "Paint picker"; four of #24's regressions):
 * - the paint picker open on None leaves the main thread idle, and a gradient pin dragged past another stop
 *   keeps moving that stop;
 * - at 1024x768 and 1280x720 every top-bar control can be clicked, for a deck and for a song in Slide Canvas
 *   mode, and reaching one by keyboard never scrolls the editor sideways;
 * - the floating bar (and the Stage lens under the stage) fits its pane with the Slide drawer open, and the
 *   bar never covers the selection's handles at Fit, 75 % and 50 %;
 * - the font select is named "Font" (or "Font (mixed)", showing Mixed, for a selection of several fonts).
 * Its port: e2e/ports.ts row 'editor-fit'.
 */
const PORT = portOf('editor-fit');
const OUT = 'test-results/editor-fit';
/** CI machines are slower: timing bounds are scaled there. */
const SLOW = process.env.CI ? 3 : 1;
let hub: HubProcess;
let deck: string;

test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  deck = await churchDeck(join(OUT, 'deck'));
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

/** Main-thread busy time (CDP TaskDuration, seconds) over `ms` of wall time. */
async function busySeconds(page: Page, ms: number): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const at = async () =>
    (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0;
  const t0 = await at();
  await page.waitForTimeout(ms);
  const t1 = await at();
  await cdp.detach();
  return Math.round((t1 - t0) * 1000) / 1000;
}

/**
 * Every visible control under `root` that a click at its centre does not reach: off the window, or covered
 * (by the slide list, the drawer, or clipped away). Each entry is "name: why".
 */
function unreachable(page: Page, root: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const scope = document.querySelector(sel);
    if (!scope) return [`${sel}: missing`];
    for (const el of scope.querySelectorAll<HTMLElement>('button, select, input, a')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 24);
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      if (cx < 0 || cx > innerWidth || cy < 0 || cy > innerHeight) {
        out.push(`${name}: off the window (${Math.round(cx)}, ${Math.round(cy)})`);
        continue;
      }
      const hit = document.elementFromPoint(cx, cy);
      if (!(hit === el || el.contains(hit)))
        out.push(`${name}: covered by ${hit?.tagName}.${(hit as HTMLElement | null)?.className ?? ''}`);
    }
    return out;
  }, root);
}

/** The editor never scrolls sideways: the slide list stays at the window's left edge. */
function sideways(page: Page): Promise<{ scrollLeft: number; slideListLeft: number }> {
  return page.evaluate(() => {
    const ed = document.querySelector('.editor') as HTMLElement;
    const list = document.querySelector('.ed-slides')?.getBoundingClientRect();
    return { scrollLeft: ed.scrollLeft, slideListLeft: Math.round(list?.left ?? 0) };
  });
}

async function songOf(a: APIRequestContext): Promise<PresentationRec> {
  const r = await a.post('import/songselect', {
    data: {
      text: 'Morning Hymn\n\nVerse 1\nWake the dawn and sing the light\nPraise the One who made the day\n',
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as PresentationRec;
}

function announcement(p: PresentationRec): Obj {
  return slidesOf(p)[1]!.objects.find((o) => o.type === 'text' && o.text === ANNOUNCEMENT_TEXT)!;
}

/** Select [start, end) of the selected box's text from the keyboard, in its text field (the canvas's own). */
async function selectByKeys(page: Page, start: number, end: number): Promise<void> {
  await page.locator('#ordo-text-editor').focus();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < start; i++) await page.keyboard.press('ArrowRight');
  for (let i = start; i < end; i++) await page.keyboard.press('Shift+ArrowRight');
}

async function selectObject(page: Page, o: Obj): Promise<void> {
  await expect(async () => {
    await clickObject(page, o);
    expect((await editorState(page)).objectId).toBe(o.id);
  }).toPass({ timeout: 15_000 });
}

test('the paint picker on None leaves the main thread idle; a dragged gradient pin keeps its stop', async ({
  page,
}) => {
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  await openEditor(page, PORT, p.id, { edopts: ED1_OFF });
  await openSlide(page, 2);
  await insertRectangle(page);
  const fbar = page.getByRole('toolbar', { name: 'Object tools' });
  await fbar.getByRole('button', { name: 'Shape fill' }).click();
  const pop = page.getByRole('dialog', { name: 'Paint picker' });
  await expect(pop).toBeVisible();
  await page.waitForTimeout(300);
  const solid = await busySeconds(page, 2000);
  await pop.getByRole('tab', { name: 'None' }).click();
  await expect(pop.getByText('No color')).toBeVisible();
  await page.waitForTimeout(300);
  const none = await busySeconds(page, 2000);
  test.info().annotations.push({ type: 'busy s per 2 s', description: `solid ${solid}, none ${none}` });
  expect(solid, 'Solid is idle').toBeLessThan(0.4 * SLOW);
  expect(none, 'None is as idle as Solid (no render loop)').toBeLessThan(0.4 * SLOW);

  // A linear gradient with a third stop in the middle; the first stop dragged past it to 80 %.
  await pop.getByRole('tab', { name: 'Linear' }).click();
  const ramp = pop.locator('.grad-ramp-bar');
  const rb = (await ramp.boundingBox())!;
  await page.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
  const shapeGradient = async () => {
    const s = await editorState(page);
    const slide = slidesOf(s.draft!).find((x) => x.id === s.slideId)!;
    const o = slide.objects[slide.objects.length - 1] as Obj & {
      gradient?: { stops: { at: number; color: { r: number; g: number; b: number } }[] };
    };
    return o.gradient!.stops;
  };
  await expect.poll(async () => (await shapeGradient()).map((s) => s.at)).toEqual([0, 0.5, 1]);
  const first = (await shapeGradient())[0]!.color;
  const pins = pop.locator('.grad-ramp-pins');
  const pb = (await pins.boundingBox())!;
  const pin = (await pop.getByRole('button', { name: 'Select gradient color 1' }).boundingBox())!;
  await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
  await page.mouse.down();
  await page.mouse.move(pb.x + pb.width * 0.8, pin.y + pin.height / 2, { steps: 12 });
  await page.mouse.up();
  const after = await shapeGradient();
  expect(after.map((s) => s.at)).toEqual([0.5, 0.8, 1]);
  expect(after[1]!.color, 'the dragged stop is the one at 80 %').toEqual(first);
  expect(after[0]!.at).toBe(0.5);
  // The sliders and the hex field stay on the dragged stop.
  await expect(pop.getByText('Color 2')).toBeVisible();
  const hex = `#${[first.r, first.g, first.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  await expect(pop.getByLabel('Gradient color', { exact: true })).toHaveValue(new RegExp(hex, 'i'));
});

test('every top-bar control can be clicked at 1024x768 and 1280x720, for a deck and a song', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const song = await songOf(a);
  const report: Record<string, unknown> = {};
  for (const [w, h] of [
    [1024, 768],
    [1280, 720],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await openEditor(page, PORT, p.id);
    await openSlide(page, 3);
    const deckBad = await unreachable(page, '.editor > .toolbar');
    await page.screenshot({ path: join(OUT, `topbar-deck-${w}.png`) });

    // Reaching each control by keyboard never scrolls the editor sideways.
    const shifts: string[] = [];
    const n = await page
      .locator('.editor > .toolbar')
      .locator('button:visible, select:visible, input:visible')
      .count();
    for (let i = 0; i < n; i++) {
      await page
        .locator('.editor > .toolbar')
        .locator('button:visible, select:visible, input:visible')
        .nth(i)
        .focus();
      const s = await sideways(page);
      if (s.scrollLeft !== 0 || s.slideListLeft < 0) shifts.push(`${i}: ${JSON.stringify(s)}`);
    }
    await page.locator('.editor > .toolbar input').first().blur();

    // The Slide and Presentation panels open from the top bar with nothing selected.
    const panels = page.getByRole('button', { name: 'Panels' });
    if (w < 1250) {
      await expect(panels, 'the Panels menu replaces Object, Slide and Presentation').toBeVisible({
        timeout: 5_000,
      });
      const at = await panels.boundingBox();
      await panels.click();
      await page.getByRole('menuitem', { name: 'Slide' }).click();
      await expect(page.getByLabel('Side panel')).toBeVisible();
      // Open, the menu is still there and where it was, and the drawer shows the tabs itself.
      expect(await panels.boundingBox(), 'the Panels menu moved when the drawer opened').toEqual(at);
      await page.getByLabel('Side panel').getByRole('button', { name: 'Presentation', exact: true }).click();
      await panels.click();
      await page.getByRole('menuitem', { name: 'Close panel' }).click();
      await expect(page.getByLabel('Side panel')).toHaveCount(0);
      await panels.click();
      await page.getByRole('menuitem', { name: 'Presentation' }).click();
      await expect(page.getByLabel('Side panel')).toBeVisible();
      await closePanel(page);
    } else {
      await expect(panels).toBeHidden();
      // The same three tabs open or closed, where they were; the open panel's tab is pressed and closes it.
      const tabs = page.getByRole('group', { name: 'Panels' });
      const at = await tabs.boundingBox();
      const slideTab = tabs.getByRole('button', { name: 'Slide', exact: true });
      await slideTab.click();
      await expect(page.getByLabel('Side panel')).toBeVisible();
      await expect(slideTab).toHaveAttribute('aria-pressed', 'true');
      expect(await tabs.boundingBox(), 'the tabs moved when the drawer opened').toEqual(at);
      await slideTab.click();
    }
    await expect(page.getByLabel('Side panel')).toHaveCount(0);

    // A song in Slide Canvas mode: its mode switch is on the bar too; zoom and Find stay reachable.
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await page.getByRole('button', { name: 'Slide canvas' }).click();
    await expect(page.locator('.canvasbox canvas').first()).toBeVisible();
    await frames(page);
    const songBad = await unreachable(page, '.editor > .toolbar');
    await expect(page.getByLabel('Canvas zoom')).toBeVisible();
    await page.screenshot({ path: join(OUT, `topbar-song-${w}.png`) });
    report[`${w}x${h}`] = { deckBad, songBad, shifts };
    expect.soft(deckBad, `deck at ${w}x${h}: every control reachable`).toEqual([]);
    expect.soft(songBad, `song (Slide Canvas) at ${w}x${h}: every control reachable`).toEqual([]);
    expect.soft(shifts, `focusing a control at ${w}x${h} scrolls nothing`).toEqual([]);
  }
  test.info().annotations.push({ type: 'top bar', description: JSON.stringify(report) });
});

/** The screen rectangles of the selection's Transformer handles (resize anchors and the rotate handle). */
function handleRects(page: Page): Promise<{ name: string; x: number; y: number; w: number; h: number }[]> {
  return page.evaluate(() => {
    type KNode = {
      visible(): boolean;
      name(): string;
      getClientRect(): { x: number; y: number; width: number; height: number };
      find(sel: string): KNode[];
      findOne(sel: string): KNode | undefined;
      container(): HTMLElement;
    };
    const K = (window as unknown as { Konva: { stages: KNode[] } }).Konva;
    const stage = K.stages.find((s) => s.container().closest('.canvasbox'));
    if (!stage) return [];
    const at = stage.container().getBoundingClientRect();
    const tr = stage.findOne('Transformer');
    if (!tr) return [];
    return tr
      .find('._anchor')
      .filter((n) => n.visible())
      .map((n) => {
        const r = n.getClientRect();
        return { name: n.name().split(' ')[0]!, x: at.x + r.x, y: at.y + r.y, w: r.width, h: r.height };
      });
  });
}

const overlaps = (
  a: DOMRect | { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; w: number; h: number },
) => a.x < b.x + b.w && b.x < a.x + a.width && a.y < b.y + b.h && b.y < a.y + a.height;

test('the floating bar fits its pane with the drawer open, and never covers the handles', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const note = announcement(p);
  const report: Record<string, unknown> = {};
  for (const [w, h] of [
    [1280, 720],
    [1024, 768],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await openEditor(page, PORT, p.id);
    await openSlide(page, 2);
    await selectObject(page, note);
    await page.waitForTimeout(400);
    // A word selected inline (the bar's 'Selected characters' scope), then the Slide panel opened for the notes.
    const at = await canvasPoint(page, note.box.x + 60, note.box.y + 40);
    await page.mouse.dblclick(at.x, at.y);
    await page.waitForTimeout(300);
    await page.keyboard.press('Shift+End');
    if (w < 1250) {
      await page.getByRole('button', { name: 'Panels' }).click({ timeout: 5_000 });
      await page.getByRole('menuitem', { name: 'Slide' }).click();
    } else await page.getByRole('button', { name: 'Slide', exact: true }).click();
    await expect(page.getByLabel('Side panel')).toBeVisible();
    const bar = page.getByRole('toolbar', { name: 'Object tools' });
    await expect(bar).toBeVisible();
    await expect(bar.getByText('Selected characters', { exact: true })).toBeAttached();
    await frames(page);
    const bad = [
      ...(await unreachable(page, '.ed-floating-bar')),
      ...(await unreachable(page, '.ed-lens-dock')),
    ];
    const sizes = await page.evaluate(() => {
      const box = document.querySelector('.canvasbox')!.getBoundingClientRect();
      const b = document.querySelector('.ed-floating-bar')!.getBoundingClientRect();
      return {
        pane: [Math.round(box.left), Math.round(box.right)],
        bar: [Math.round(b.left), Math.round(b.right)],
      };
    });
    await page.screenshot({ path: join(OUT, `bar-drawer-${w}.png`) });
    report[`${w}x${h}`] = { bad, sizes };
    expect
      .soft(bad, `every floating-bar and Stage lens control reachable at ${w}x${h} with the drawer open`)
      .toEqual([]);
    expect.soft(sizes.bar[0]!, 'the bar starts inside the pane').toBeGreaterThanOrEqual(sizes.pane[0]!);
    expect.soft(sizes.bar[1]!, 'the bar ends inside the pane').toBeLessThanOrEqual(sizes.pane[1]!);
  }

  // With no panel open the bar is one row, down to 1024 px.
  await closePanel(page);
  for (const [w, h] of [
    [1024, 768],
    [1280, 720],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await frames(page);
    const row = await page.locator('.ed-floating-inner').boundingBox();
    expect.soft(row!.height, `the text bar is one row at ${w}x${h}`).toBeLessThan(45);
  }
  await page.getByRole('button', { name: 'Slide', exact: true }).click();
  await expect(page.getByLabel('Side panel')).toBeVisible();

  // At Fit, 75 % and 50 % (drawer open and closed) the bar never covers a handle of the selection.
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const drawer of [true, false]) {
    if (!drawer) await closePanel(page);
    for (const zoom of ['fit', '0.75', '0.5']) {
      await page.getByLabel('Canvas zoom').selectOption(zoom);
      await frames(page);
      await page.waitForTimeout(200);
      const handles = await handleRects(page);
      expect(handles.length, 'the selection shows its handles').toBeGreaterThan(0);
      const rects = await page
        .locator('.ed-floating-bar .ed-floating-inner, .ed-floating-bar .ed-floating-overflow')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
      const covered = handles.filter((hd) => rects.some((r) => overlaps(r, hd))).map((hd) => hd.name);
      report[`handles ${drawer ? 'drawer' : 'no drawer'} ${zoom}`] = { covered, n: handles.length };
      expect.soft(covered, `handles covered at ${zoom} (drawer ${drawer ? 'open' : 'closed'})`).toEqual([]);
    }
  }
  test.info().annotations.push({ type: 'floating bar', description: JSON.stringify(report) });
});

test('every handle of a box at, or past, the slide edges is whole in the pane and works', async ({
  page,
}) => {
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const note = announcement(p);
  const boxNow = async () =>
    slidesOf((await editorState(page)).draft!)[1]!.objects.find((o) => o.id === note.id)!.box;
  for (const [name, box] of [
    ['near the full height', { x: 200, y: 40, w: 890, h: 1000, rotation: 0 }],
    ['the whole slide', { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }],
    ['larger than the slide', { x: -200, y: -200, w: 2320, h: 1480, rotation: 0 }],
  ] as const) {
    const full = (await (await a.get(`presentations/${p.id}`)).json()) as PresentationRec;
    const stored = slidesOf(full)[1]!.objects.find((o) => o.id === note.id)!;
    stored.box = { ...box };
    expect((await a.put(`presentations/${p.id}`, { data: full })).ok()).toBe(true);
    await openEditor(page, PORT, p.id);
    await openSlide(page, 2);
    await selectObject(page, stored);
    await frames(page);
    await page.screenshot({ path: join(OUT, `handles-${name.replaceAll(' ', '-')}.png`) });
    const slide = (await page.locator('.canvasbox [data-stage-box]').first().boundingBox())!;
    const pane = (await page.locator('.canvasbox').boundingBox())!;
    const handles = await handleRects(page);
    expect(handles.map((h) => h.name)).toContain('rotater');
    expect(handles).toHaveLength(9);
    const off = handles.filter(
      (h) =>
        h.x < pane.x - 1.5 ||
        h.y < pane.y - 1.5 ||
        h.x + h.w > pane.x + pane.width + 1.5 ||
        h.y + h.h > pane.y + pane.height + 1.5,
    );
    expect(off, `handles off the pane (${name})`).toEqual([]);
    const bar = (await page.locator('.ed-floating-bar .ed-floating-inner').boundingBox())!;
    expect(
      handles.filter((h) => overlaps(bar, h)).map((h) => h.name),
      `handles under the bar (${name})`,
    ).toEqual([]);

    // The bottom right handle, held where it is drawn: the box grows or shrinks by the drag alone, no jump.
    const zoom = slide.width / 1920;
    const br = handles.find((h) => h.name === 'bottom-right')!;
    const from = { x: br.x + br.w / 2, y: br.y + br.h / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 60, from.y - 40, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Math.abs((await boxNow()).w - (box.w - 60 / zoom))).toBeLessThan(4);
    expect(Math.abs((await boxNow()).h - (box.h - 40 / zoom))).toBeLessThan(4);

    // The rotate handle, a quarter turn about the box's centre.
    await frames(page);
    const now = await boxNow();
    const c = await canvasPoint(page, now.x + now.w / 2, now.y + now.h / 2);
    const rot = (await handleRects(page)).find((h) => h.name === 'rotater')!;
    const r = { x: rot.x + rot.w / 2, y: rot.y + rot.h / 2 };
    await page.mouse.move(r.x, r.y);
    await page.mouse.down();
    await page.mouse.move(c.x - (r.y - c.y), c.y + (r.x - c.x), { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await boxNow()).rotation).toBe(90);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await editorState(page)).dirty).toBe(false);
  }
});

test('an object off the slide is seen faded in the work area, selected there and dragged back', async ({
  page,
}) => {
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const note = announcement(p);
  const full = (await (await a.get(`presentations/${p.id}`)).json()) as PresentationRec;
  const slide = slidesOf(full)[1]!;
  const stored = slide.objects.find((o) => o.id === note.id)!;
  // Wholly left of the slide; a filled box so its pixels can be read.
  stored.box = { x: -420, y: 400, w: 400, h: 240, rotation: 0 };
  (stored as unknown as { boxFill: unknown }).boxFill = '#ff0000';
  expect((await a.put(`presentations/${p.id}`, { data: full })).ok()).toBe(true);
  await openEditor(page, PORT, p.id);
  await openSlide(page, 2);
  await page.getByLabel('Canvas zoom').selectOption('0.5');
  await frames(page);
  await page.screenshot({ path: join(OUT, 'off-slide.png') });
  const pane = (await page.locator('.canvasbox').boundingBox())!;
  expect(
    (await handleRects(page)).filter((h) => h.x + h.w > pane.x && h.y + h.h > pane.y),
    'no handle shows with nothing selected',
  ).toEqual([]);

  // On a light page a shadow instead: nothing by the words is lighter than the page.
  const setPane = (v: string) =>
    page.evaluate((c) => {
      document.querySelector<HTMLElement>('.canvasbox')!.style.background = c;
      const K = (window as unknown as { Konva: { stages: { draw(): void }[] } }).Konva;
      K.stages[0]!.draw();
    }, v);
  await setPane('rgb(190, 190, 190)');
  await frames(page);
  const lit = decodePng(await page.screenshot());
  const [la, lb] = [await canvasPoint(page, -440, 380), await canvasPoint(page, -20, 640)];
  let lighter = 0;
  let shaded = 0;
  for (let y = Math.round(la.y); y < lb.y; y++)
    for (let x = Math.round(la.x); x < lb.x; x++) {
      const i = (y * lit.width + x) * 4;
      if (Math.min(lit.data[i]!, lit.data[i + 1]!, lit.data[i + 2]!) > 194) lighter++;
      else if (lit.data[i]! < 180) shaded++;
    }
  expect(lighter, 'no glow on a light page').toBe(0);
  expect(shaded, 'the shadow around the words').toBeGreaterThan(100);
  await setPane('');
  await frames(page);

  // Its dark words have a light glow on the dark page: pixels lighter than the page or the faded words (both under 25).
  const img = decodePng(await page.screenshot());
  const [tl, br] = [await canvasPoint(page, -420, 400), await canvasPoint(page, -20, 640)];
  let light = 0;
  for (let y = Math.round(tl.y); y < br.y; y++)
    for (let x = Math.round(tl.x); x < br.x; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.min(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!) > 45) light++;
    }
  expect(light, 'the glow around the words').toBeGreaterThan(100);

  // A press on empty work area clears; a box select from there takes the object.
  await selectObject(page, stored);
  await page.screenshot({ path: join(OUT, 'off-slide-selected.png') });
  const from = await canvasPoint(page, -460, 340);
  await page.mouse.click(from.x, from.y);
  await expect.poll(async () => (await editorState(page)).objectIds).toEqual([]);
  const to = await canvasPoint(page, -5, 700);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await editorState(page)).objectIds).toEqual([note.id]);

  // Dragged back on to the slide.
  const at = await canvasPoint(page, -220, 520);
  const back = await canvasPoint(page, 700, 520);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(back.x, back.y, { steps: 10 });
  await page.mouse.up();
  const boxNow = async () =>
    slidesOf((await editorState(page)).draft!)[1]!.objects.find((o) => o.id === note.id)!.box;
  await expect.poll(async () => Math.abs((await boxNow()).x - 500)).toBeLessThan(15);
});

/** Choose a family in a font list. */
async function pickFont(font: Locator, family: string): Promise<void> {
  await font.click();
  await font.page().getByRole('listbox').getByRole('option', { name: family, exact: true }).click();
}

test('the font select is named Font, and Font (mixed) showing Mixed for a mixed selection', async ({
  page,
}) => {
  const a = await hubApi(PORT);
  const p = await importDeck(a, deck);
  const note = announcement(p);
  await openEditor(page, PORT, p.id);
  await openSlide(page, 2);
  await selectObject(page, note);
  const fbar = page.getByRole('toolbar', { name: 'Object tools' });
  const font = fbar.getByRole('combobox', { name: 'Font', exact: true });
  await expect(font).toBeVisible();
  const boxFont = ((await font.textContent()) ?? '').trim();

  // "Potluck" in Georgia, then a selection over "Potluck lunch": two fonts.
  await selectByKeys(page, 0, 7);
  await expect(fbar.getByText('Selected characters', { exact: true })).toBeAttached();
  await pickFont(font, 'Georgia');
  await expect
    .poll(async () => {
      const s = await editorState(page);
      const o = slidesOf(s.draft!)[1]!.objects.find((x) => x.id === note.id) as Obj & {
        runs?: { start: number; end: number; fontFamily?: string }[];
      };
      return (o.runs ?? []).some((r) => r.start === 0 && r.end >= 7 && r.fontFamily === 'Georgia');
    })
    .toBe(true);
  await selectByKeys(page, 0, 13);
  const mixed = fbar.getByRole('combobox', { name: 'Font (mixed)' });
  await expect(mixed).toBeVisible();
  await expect(mixed, 'a mixed selection shows Mixed, not the box font').toHaveText('Mixed');

  // The drawer's Typography card names it the same way.
  await fbar.getByRole('button', { name: 'More object options' }).click();
  const typo = page.getByRole('toolbar', { name: 'Typography' });
  await expect(typo.getByRole('combobox', { name: /^Font( \(mixed\))?$/ })).toBeVisible();

  // Picking a font applies it to the whole selection: one font again.
  await page.getByRole('button', { name: 'Close panel' }).click();
  await selectByKeys(page, 0, 13);
  await pickFont(fbar.getByRole('combobox', { name: 'Font (mixed)' }), boxFont);
  await selectByKeys(page, 0, 13);
  await expect(fbar.getByRole('combobox', { name: 'Font', exact: true })).toHaveText(boxFont);
});
