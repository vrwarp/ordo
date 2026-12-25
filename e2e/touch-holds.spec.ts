import { type CDPSession, expect, type Page, test } from '@playwright/test';
import { canvasPoint, editorHub, editorState, frames, openEditor, slidesOf } from './editorhelpers.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/**
 * The editor's own touch holds on a busy page (Chromium touch emulation; no WebKit or iPad run is claimed), port row
 * 'touch-holds': holding one object of a group picks it alone (SlideCanvas.tsx), holding a shape tile names it without
 * inserting (ShapeTools.tsx). A hold is told by the finger's own times: a quick tap or swipe whose events reach the
 * page after the hold's time is still a tap or a swipe. The touches are sent late here with the times they were made.
 */
const PORT = portOf('touch-holds');
/** How late a quick finger's next event reaches the page: past every hold (450 and 500 ms). */
const LATE_MS = 900;
type Pt = { x: number; y: number };

/** A finger down at `a`; its next events come `waitMs` later, made `heldMs` after it came down; moved to `b`, lifted. */
async function finger(cdp: CDPSession, a: Pt, b: Pt, heldMs: number, waitMs = heldMs): Promise<void> {
  let at = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Pt) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...p, id: 1 }] : [], timestamp: at });
  await send('touchStart', a);
  await new Promise((r) => setTimeout(r, waitMs));
  at += heldMs / 1000;
  if (a.x !== b.x || a.y !== b.y)
    for (let i = 1; i <= 8; i++) {
      at += 0.016;
      await send('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 });
    }
  await send('touchEnd');
}

async function touchEditor(page: Page): Promise<CDPSession> {
  const box = { x: 500, y: 300, w: 700, h: 400, rotation: 0 };
  const shape = (id: string, group?: number) => ({
    id,
    type: 'shape',
    box: { ...box },
    shape: 'rect',
    fill: { r: 31, g: 78, b: 121, a: 1 },
    opacity: 1,
    radius: 0,
    ...(group ? { origin: { src: 'pptx', group } } : {}),
  });
  const slide = { id: 's1', objects: [shape('back', 1), shape('front', 1)] };
  const p = await apiJson<{ id: string }>(await hubApi(PORT), 'presentations', {
    post: {
      title: 'Holds',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [slide] }],
    },
  });
  await openEditor(page, PORT, p.id);
  await frames(page);
  return page.context().newCDPSession(page);
}

test('touch: a quick tap or drag on a group handled late takes the group; a hold picks one object', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const cdp = await touchEditor(page);
    const c = await canvasPoint(page, 850, 500);
    const ids = async () => (await editorState(page)).objectIds;
    const deselect = async () => {
      const empty = await canvasPoint(page, 100, 1000);
      await page.touchscreen.tap(empty.x, empty.y);
      await expect.poll(ids).toEqual([]);
      await page.waitForTimeout(450); // not a double-tap with the next press
    };

    await finger(cdp, c, c, 5, LATE_MS);
    await page.waitForTimeout(200);
    expect(await ids(), 'a quick tap handled late').toEqual(['back', 'front']);
    await expect(page.getByRole('menu')).toHaveCount(0);

    await deselect();
    const boxes = async () => slidesOf((await editorState(page)).draft!)[0]!.objects.map((o) => o.box.x);
    await finger(cdp, c, { x: c.x + 60, y: c.y }, 5, LATE_MS);
    await expect.poll(async () => (await boxes())[1]).toBeGreaterThan(560);
    const [back, front] = await boxes();
    expect(back, 'a quick drag handled late moves both').toBe(front);

    await deselect();
    const now = { x: c.x + 60, y: c.y };
    await finger(cdp, now, now, 700);
    await expect.poll(ids, { message: 'a hold' }).toEqual(['front']);
  } finally {
    await context.close();
    hub.kill();
  }
});

test('touch: a quick tap on a shape tile handled late inserts it; a hold names it', async ({ browser }) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const cdp = await touchEditor(page);
    const count = async () => slidesOf((await editorState(page)).draft!)[0]!.objects.length;
    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    await page.locator('[data-insert-tile="shape"]').tap();
    const star = page.getByRole('gridcell', { name: '5-point star' });
    await star.scrollIntoViewIfNeeded();
    await frames(page);
    const b = (await star.boundingBox())!;
    const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };

    await finger(cdp, c, c, 700);
    await expect(page.locator('[data-shape-caption]')).toHaveText('5-point star');
    await page.waitForTimeout(300);
    expect(await count(), 'a hold').toBe(2);

    await finger(cdp, c, c, 5, LATE_MS);
    await expect.poll(count, { message: 'a quick tap handled late' }).toBe(3);
  } finally {
    await context.close();
    hub.kill();
  }
});
