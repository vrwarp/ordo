import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { heavyForm } from '../../packages/domain/src/heavyform.ts';
import { type Slide, SlideObject } from '../../packages/domain/src/index.ts';
import { portOf } from '../ports.ts';
import { smallShapes, uploadSlideFile, wordsOf } from '../slidefiles.ts';
import { json, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * The editor's toolbar where it is wider than the screen (design/15 "Touch"): it goes sideways under a finger, the
 * edge with more behind it fades, and every button can be reached. A landscape tablet has room for all of it.
 * Port row 'ipad-toolbar'.
 */
const SONG = 'Placeholder Song\n\nVerse 1\nPlaceholder line one\nPlaceholder line two\n';

const open = async (page: Page, id: string) => {
  await page.evaluate((pid) => {
    location.hash = `#/edit/${encodeURIComponent(pid)}`;
  }, id);
  await expect(page.locator('.canvasbox [data-stage-box]').first()).toBeVisible({ timeout: 20_000 });
};

/** A swipe along the toolbar: a real finger in Chromium; WebKit's driver has none, so there the row is scrolled. */
async function swipe(page: Page, by: number): Promise<void> {
  const bar = page.locator('.editor > .toolbar');
  if (page.context().browser()!.browserType().name() !== 'chromium') {
    await bar.evaluate((e, dx) => e.scrollBy(-dx, 0), by);
    return;
  }
  const b = (await bar.boundingBox())!;
  const y = b.y + b.height / 2;
  const from = by < 0 ? b.width - 60 : 60;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await send('touchStart', from);
  for (let i = 1; i <= 10; i++) await send('touchMove', from + (by * i) / 10);
  await send('touchEnd');
  await cdp.detach();
}

/** A slide kept whole as a file, whose toolbar says under itself why Add is off. */
async function keptWhole(api: APIRequestContext): Promise<string> {
  const objects = [...smallShapes(1200), ...wordsOf('Detailed', 'Kept whole')].map((o) =>
    SlideObject.parse(o),
  );
  const r = heavyForm({ id: 'heavy', objects } as Slide, { why: ['count'] });
  if (!r.ok) throw new Error(`no slide file: ${r.reason}`);
  await uploadSlideFile(api, r.file);
  const sections = [{ id: 'sec', label: 'Slides', short: 'S', slides: [r.standIn] }];
  const data = { title: 'Kept whole', kind: 'slides', sections };
  return (await json<{ id: string }>(api.post('presentations', { data }))).id;
}

test('the editor toolbar goes sideways under a finger where it does not fit, and nothing is out of reach', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startHub(portOf('ipad-toolbar', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    const whole = await keptWhole(api);
    await signInByTapping(page, url);
    await open(page, song.id);
    const bar = page.locator('.editor > .toolbar');
    const library = bar.getByRole('link', { name: 'Library' });
    const version = bar.getByRole('button', { name: /^Version 1/ });
    const edit = bar.getByRole('button', { name: 'Edit', exact: true });
    const list = page.getByRole('menu', { name: 'Edit' });

    for (const width of [744, 834, 590]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(bar, `${width}: more at the right`).toHaveAttribute('data-more', 'right');
      await expect(version).not.toBeInViewport({ ratio: 1 });
      await shot(page, `toolbar-${width}`);
      await swipe(page, -400);
      await expect(version, `${width}: the last button`).toBeInViewport({ ratio: 1 });
      await expect(bar, `${width}: more at the left`).toHaveAttribute('data-more', 'left');
      expect((await bar.boundingBox())!.height, 'one row').toBeLessThan(64);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'the page stays').toBe(width);

      // A menu opens under its button wherever the row stands, and a tap outside closes it.
      await edit.tap();
      await expect(list).toBeInViewport({ ratio: 1 });
      const at = (await edit.boundingBox())!;
      const menu = (await list.boundingBox())!;
      expect(menu.y).toBeGreaterThanOrEqual(at.y + at.height);
      expect(menu.x).toBeLessThan(at.x + at.width);
      expect(menu.x + menu.width).toBeGreaterThan(at.x);
      await page.locator('.canvasbox').tap({ position: { x: 5, y: 5 } });
      await expect(list).toHaveCount(0);

      await swipe(page, 400);
      await expect(library).toBeInViewport({ ratio: 1 });
      await expect(bar).toHaveAttribute('data-more', 'right');
    }

    // The keys: from the button before it, a half hidden one comes wholly into view.
    await bar.getByRole('button', { name: 'Chords' }).focus();
    const add = bar.getByRole('button', { name: 'Add', exact: true });
    await expect(add).not.toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Tab');
    await expect(add).toBeFocused();
    await expect(add).toBeInViewport({ ratio: 1 });

    // The last button works from there.
    await swipe(page, -400);
    await expect(version).toBeInViewport({ ratio: 1 });
    await version.tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    // On its side there is room for all of it: no fade, nothing to scroll.
    await page.setViewportSize({ width: 1180, height: 746 });
    await expect(bar).not.toHaveAttribute('data-more');
    expect(await bar.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);

    // The line under the toolbar is not cut off with the row.
    await page.setViewportSize({ width: 744, height: 1000 });
    await open(page, whole);
    const reason = bar.locator('[data-insert-reason]');
    await expect(reason).toBeInViewport({ ratio: 1 });
    const under = (await bar.boundingBox())!;
    expect((await reason.boundingBox())!.y).toBeGreaterThanOrEqual(under.y + under.height);
    await shot(page, 'toolbar-reason');
  } finally {
    await api.dispose();
    hub.kill();
  }
});
