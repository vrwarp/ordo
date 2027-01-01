import { expect, type Page, test } from '@playwright/test';
import { goLive } from '../helpers.ts';
import { portOf } from '../ports.ts';
import { json, PIN, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/** Booth run from a tablet: what its bars, panes, dialogs and lists do at the sizes of an iPad 10 and an iPad mini. */

const LAND = { width: 1180, height: 820 };
const UPRIGHT = [
  { width: 744, height: 1133 },
  { width: 820, height: 1180 },
];

const nextFrames = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test('Booth on a tablet: keyboard, bars, panes, toasts, Relaunch, the slide list and Add to playlist', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-booth', tabletSlot()));
  try {
    const song = (title: string) =>
      json<{ id: string }>(
        api.post('import/songselect', { data: { text: SONG.replace('Tablet Test Song', title) } }),
      );
    const [one, two] = [await song('First Song'), await song('Second Song')];
    await song('Late Song');
    const plan = await json<{ id: string }>(
      api.post('playlists', {
        data: {
          name: 'Sunday',
          items: [one, two].map((s, i) => ({ id: `i${i}`, kind: 'presentation', presentationId: s.id })),
        },
      }),
    );
    const { outputs } = await json<{ outputs: { id: string; kind: string; enabled: boolean }[] }>(
      api.get('settings'),
    );
    await api.put('settings/outputs', {
      data: outputs.map((o) => (o.kind === 'stage' ? { ...o, enabled: true } : o)),
    });
    await page.setViewportSize(LAND);
    await signInByTapping(page, url, PIN);

    await test.step('the keyboard takes no dialog away, nor what was typed in it', async () => {
      await page.goto(`${url}#/library`);
      await page.getByRole('button', { name: 'New song' }).first().tap();
      const words = page.locator('.dialog textarea').first();
      await words.fill('Kept Song\n\nVerse 1\nStill here');
      await words.tap();
      await page.setViewportSize({ width: 1180, height: 396 });
      await nextFrames(page);
      await expect(page.locator('html')).not.toHaveAttribute('data-layout', 'compact');
      await expect(words).toHaveValue(/Still here/);
      await shot(page, 'booth-keyboard');
      await page.setViewportSize(LAND);
      await expect(words).toHaveValue(/Still here/);
      page.once('dialog', (d) => void d.accept());
      await page.goto('about:blank');
    });

    await test.step('with nothing chosen, what is added goes to the end', async () => {
      await page.goto(`${url}#/playlists/${plan.id}`);
      await expect(page.locator('.pl-item')).toHaveCount(2);
      await page.locator('[data-add-to-playlist]').tap();
      await page
        .getByPlaceholder(/Search/)
        .last()
        .fill('Late Song');
      await page.getByTitle('Add to playlist').first().tap();
      await expect(page.locator('.pl-item')).toHaveCount(3);
      await expect(page.locator('.pl-item').last()).toContainText('Late Song');
    });

    await test.step('the pictures of the slide list stay in their column', async () => {
      for (const size of UPRIGHT) {
        await page.setViewportSize(size);
        await page.goto(`${url}#/edit/${one.id}`);
        const canvas = page.getByRole('button', { name: 'Canvas', exact: true });
        if (await canvas.isVisible()) await canvas.tap();
        const img = page.locator('.ed-slide-thumb-wrap img').first();
        await expect(img).toBeVisible({ timeout: 20_000 });
        await shot(page, `booth-editor-${size.width}`);
        const [pic, list] = [(await img.boundingBox())!, (await page.locator('.ed-slides').boundingBox())!];
        expect(pic.width).toBeGreaterThan(80);
        expect(pic.x + pic.width).toBeLessThanOrEqual(list.x + list.width);
        expect(pic.width / pic.height).toBeCloseTo(16 / 9, 1);
      }
    });

    await page.evaluate(() => localStorage.setItem('ordo.boothMode', '1'));
    await page.reload();
    const live = async (size: { width: number; height: number }) => {
      await page.setViewportSize(size);
      await page.goto(`${url}#/live`);
      await expect(page.locator('.op .layerbar-console')).toBeVisible({ timeout: 15_000 });
      await nextFrames(page);
    };
    const inside = async (name: string) => {
      const b = (await page.getByRole('button', { name }).last().boundingBox())!;
      const w = page.viewportSize()!;
      expect(b.x, name).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, name).toBeLessThanOrEqual(w.width);
      expect(b.y + b.height, name).toBeLessThanOrEqual(w.height);
    };
    const box = async (css: string) => (await page.locator(css).first().boundingBox())!;

    await test.step('upright: every button is on the screen and the slides have room', async () => {
      for (const size of UPRIGHT) {
        await live(size);
        await shot(page, `booth-live-${size.width}`);
        await inside('Clear all');
        await inside('Sign out');
        expect((await box('.slides-pane-shell')).width).toBeGreaterThan(400);
        const [tools, bar] = [await box('.op-right-rail'), await box('.layerbar-console')];
        expect(tools.y + tools.height).toBeLessThanOrEqual(bar.y + 1);
      }
    });

    await test.step('Relaunch is offered for the audience, which it opens, and not for the stage', async () => {
      await live(LAND);
      const open = (name: RegExp) => page.locator('.output-lamps').getByRole('button', { name }).tap();
      const pop = page.locator('.output-telemetry-popover');
      await open(/^Stage/);
      await expect(pop.getByRole('button', { name: 'Screen settings…' })).toBeVisible();
      await expect(pop.locator('[data-launch]')).toHaveCount(0);
      await open(/^Stage/);
      await open(/^Audience/);
      await expect(pop.locator('[data-launch]')).toHaveCount(1);
      await open(/^Audience/);
    });

    await test.step('what is said after a launch covers no button of the bar', async () => {
      await goLive(api, plan.id);
      await page.locator('.op [data-launch]').first().tap();
      const toast = page.locator('.toast', { hasText: /Media ready|media|screen/i }).first();
      await expect(toast).toBeVisible({ timeout: 40_000 });
      await shot(page, 'booth-toast');
      const [m, bar] = [(await toast.boundingBox())!, await box('.layerbar-console')];
      expect(m.y + m.height).toBeLessThanOrEqual(bar.y);
    });

    await test.step('landscape: the stage’s tools stand above the bar, and a finger moves the divider', async () => {
      await shot(page, 'booth-live-landscape');
      const cells = '.op-right-rail .split-cell';
      const tools = page.locator(cells).nth(1);
      const [t, bar] = [(await tools.boundingBox())!, await box('.layerbar-console')];
      expect(t.height).toBeGreaterThanOrEqual(200);
      expect(t.y + t.height).toBeLessThanOrEqual(bar.y + 1);
      const divider = page.locator('.op-right-rail .split-divider');
      expect(await divider.evaluate((e) => getComputedStyle(e).touchAction)).toBe('none');
      if (test.info().project.name !== 'chromium-tablet') return;
      // A real touch, which the browser would cancel for a scroll.
      const d = (await divider.boundingBox())!;
      const cdp = await page.context().newCDPSession(page);
      const at = (y: number) => [{ x: d.x + d.width / 2, y }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(d.y + 4) });
      for (let i = 1; i <= 10; i++)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(d.y + 4 - i * 10) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(async () => (await tools.boundingBox())!.height).toBeGreaterThan(t.height + 80);
    });
  } finally {
    await api.dispose();
    hub.kill();
  }
});
