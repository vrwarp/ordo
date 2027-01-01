import { expect, type Locator, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { editorHub, opOrigin } from './editorhelpers.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/** The Live page on a tablet (design/30 §5.1): everything pressed in a service is on the screen and big enough. */
const PORT = portOf('live-touch');
closeContextsAfterEach(test);

const words = (title: string) =>
  `${title}\n\nVerse 1\n[G]Placeholder line one\nPlaceholder line two\n\nChorus\n[G]Placeholder line three\n`;

const box = async (l: Locator) => (await l.boundingBox())!;

async function inside(page: Page, l: Locator, what: string): Promise<void> {
  const b = await box(l);
  const { width, height } = page.viewportSize()!;
  expect(b.x, `${what}: left`).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width, `${what}: right`).toBeLessThanOrEqual(width);
  expect(b.y + b.height, `${what}: bottom`).toBeLessThanOrEqual(height);
}

test('touch: the Live page fits a tablet both ways up and in half a screen, and a finger drags its divider', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  try {
    const api = await hubApi(PORT);
    const items = [];
    for (const title of ['Placeholder Song Alpha', 'Placeholder Song Bravo']) {
      const s = await apiJson<{ id: string }>(api, 'import/songselect', { post: { text: words(title) } });
      items.push({ id: `i${items.length}`, kind: 'presentation', presentationId: s.id });
    }
    await apiJson(api, 'playlists', { post: { name: 'Placeholder', items } });
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1180, height: 746 } });
    const page = await context.newPage();
    await login(page, opOrigin(PORT));
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    const name = page.locator('.pl-pane .pl-item').getByText('Placeholder Song Alpha');
    await expect(name).toBeVisible();
    const column = await box(page.locator('.pl-pane'));
    const rehearse = await box(page.locator('[data-rehearse]'));
    expect(rehearse.x + rehearse.width).toBeLessThanOrEqual(column.x + column.width);
    expect(
      await name.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1),
      'the whole name of a song',
    ).toBe(true);

    await page.getByRole('button', { name: 'Go live with this playlist' }).tap();
    await expect(page.locator('[data-band-strip]')).toBeVisible();
    await page.locator('.op .thumb').first().dblclick();
    await expect(page.locator('.band-order button').first()).toBeVisible();
    const slides = page.locator('.op-main-split > div:nth-child(2) > .split-cell');
    const dock = page.locator('.stage-dock-body');
    const bar = page.locator('.layerbar-console');
    for (const [width, height] of [
      [744, 1037],
      [820, 1106],
      [590, 746],
      [1180, 746],
      [1133, 670],
      [1280, 712],
    ] as const) {
      await page.setViewportSize({ width, height });
      const at = `${width}x${height}`;
      await expect.poll(async () => (await box(bar)).width, { message: at }).toBe(width);
      await inside(page, page.locator('.clear-all'), `${at} Clear all`);
      await inside(page, page.locator('[data-blank-slide]'), `${at} Blank slide`);
      await inside(page, page.getByRole('button', { name: 'Mute' }), `${at} Mute`);
      await inside(page, page.getByRole('button', { name: 'Sign out' }), `${at} Sign out`);
      await inside(page, page.getByRole('button', { name: 'End service' }), `${at} End service`);
      expect((await box(slides)).width, `${at} slides`).toBeGreaterThan(400);
      const d = await box(dock);
      expect(d.height, `${at} the stage's tools`).toBeGreaterThan(120);
      expect(d.y + d.height, `${at} the tools end over the bottom bar`).toBeLessThanOrEqual(
        (await box(bar)).y + 1,
      );
      const strip = await box(page.locator('.band-strip'));
      for (const b of [page.locator('.band-order button').first(), page.locator('.band-crew')]) {
        const r = await box(b);
        expect(r.y, `${at} the band's row`).toBeGreaterThanOrEqual(strip.y);
        expect(r.y + r.height, `${at} the band's row`).toBeLessThanOrEqual(strip.y + strip.height);
      }
    }

    await page.setViewportSize({ width: 1180, height: 746 });
    const divider = page.getByRole('separator', { name: 'Resize monitors and stage-tools' });
    const from = await box(divider);
    const cdp = await context.newCDPSession(page);
    const x = from.x + 90;
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] });
    await send('touchStart', from.y + 1);
    for (let i = 1; i <= 10; i++) await send('touchMove', from.y + 1 - i * 10);
    await send('touchEnd');
    expect(from.y - (await box(divider)).y, 'the divider went with the finger').toBeGreaterThan(90);
  } finally {
    hub.kill();
  }
});
