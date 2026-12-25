import { expect, type Page, test } from '@playwright/test';
import { editorHub, opOrigin } from './editorhelpers.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/**
 * A list's drag handle under a finger on a page that is busy (components/Sortable.tsx), port row 'list-swipe'. A
 * quick swipe over the handle moves nothing and a finger held for the long press, then dragged, moves the item, by
 * the finger's own times and not by when the page came to handle them. The page is held right after the finger comes
 * down, longer than the long press, so the finger's moves wait: before, that wait counted as holding.
 */
const PORT = portOf('list-swipe');
/** How long the page is held after the press: past LONG_PRESS_MS (300) with room. */
const BUSY_MS = 700;

/** The next press holds the page's thread for `ms`, after the list has taken the press. */
async function busyAfterPress(page: Page, ms: number): Promise<void> {
  await page.evaluate((hold) => {
    window.addEventListener(
      'pointerdown',
      () => {
        const until = performance.now() + hold;
        while (performance.now() < until);
      },
      { once: true },
    );
  }, ms);
}

/**
 * A finger from `a` to `b` with exact times: held `holdMs`, moved in 8 steps of 16 ms. Nothing waits for the page.
 * `lateMs`: its moves reach the page that much later than they were made (their times stay).
 */
async function finger(
  page: Page,
  a: { x: number; y: number },
  b: { x: number; y: number },
  holdMs: number,
  lateMs = 0,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  let at = Date.now() / 1000;
  const sent: Promise<unknown>[] = [];
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) =>
    sent.push(
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: p ? [{ ...p, id: 1 }] : [],
        timestamp: at,
      }),
    );
  send('touchStart', a);
  await new Promise((r) => setTimeout(r, holdMs + lateMs));
  at += holdMs / 1000;
  for (let i = 1; i <= 8; i++) {
    at += 0.016;
    await new Promise((r) => setTimeout(r, 16));
    send('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 });
  }
  send('touchEnd');
  await Promise.all(sent);
  await cdp.detach();
}

test('touch: a quick swipe over a list handle moves nothing on a busy page; a long press and a drag still moves', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  try {
    const api = await hubApi(PORT);
    const timer = (id: string) => ({ id, kind: 'timer', timer: { kind: 'elapsed', label: id } });
    const pl = await apiJson<{ id: string }>(api, 'playlists', {
      post: { name: 'Busy swipe', items: [timer('it-a'), timer('it-b'), timer('it-c')] },
    });
    const order = async () =>
      (await apiJson<{ items: { id: string }[] }>(api, `playlists/${pl.id}`)).items.map((i) => i.id);
    await login(page, opOrigin(PORT));
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, pl.id);
    const rows = page.locator('[data-playlist-item]');
    await expect(rows).toHaveCount(3);
    const grip = async (i: number) => {
      const b = (await rows.nth(i).locator('.sort-handle').boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const last = (await rows.nth(2).boundingBox())!;
    const from = await grip(0);
    const below = { x: from.x, y: last.y + last.height - 4 };

    // The finger is down 128 ms in all; the page handles its moves 700 ms after the press.
    await busyAfterPress(page, BUSY_MS);
    await finger(page, from, below, 0);
    await page.waitForTimeout(900);
    expect(await order(), 'a swipe').toEqual(['it-a', 'it-b', 'it-c']);

    // The same swipe, its moves given to the page after the long press's timer has fired.
    await finger(page, from, below, 0, 600);
    await page.waitForTimeout(900);
    expect(await order(), 'a swipe, handled late').toEqual(['it-a', 'it-b', 'it-c']);
    await expect(page.locator('body')).not.toHaveClass(/sorting/);

    // As busy, but the finger was held 400 ms before it moved: a drag.
    await busyAfterPress(page, BUSY_MS);
    await finger(page, from, below, 400);
    await expect
      .poll(order, { timeout: 10_000, message: 'a long press and a drag' })
      .toEqual(['it-b', 'it-c', 'it-a']);
  } finally {
    await context.close();
    hub.kill();
  }
});
