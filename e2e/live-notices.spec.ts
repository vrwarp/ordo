import { expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { editorHub, opOrigin } from './editorhelpers.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { apiJson } from './pptxlive.ts';

/** A notice on the Live page covers nothing that is pressed in a service (design/30 §5.1). */
const PORT = portOf('live-notices');
closeContextsAfterEach(test);

const WORDS = 'Placeholder Song\n\nVerse 1\nPlaceholder line one\n\nChorus\nPlaceholder line two\n';

/** What can be pressed under the notice; a small monitor, which only makes itself the large one, aside. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector('.toast')!;
    const a = t.getBoundingClientRect();
    return [...document.querySelectorAll('button, input, select, a, .thumb')]
      .filter((e) => !t.contains(e) && !e.matches('.pv') && e.checkVisibility())
      .filter((e) => {
        const b = e.getBoundingClientRect();
        return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
      })
      .map((e) => e.getAttribute('aria-label') ?? e.textContent);
  });

test('a notice on the Live page covers no button, slide or field, with a mouse and under a finger', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = await editorHub(PORT);
  try {
    const api = await hubApi(PORT);
    const song = await apiJson<{ id: string }>(api, 'import/songselect', { post: { text: WORDS } });
    const items = [{ id: 'i1', kind: 'presentation', presentationId: song.id }];
    await apiJson(api, 'playlists', { post: { name: 'Placeholder', items } });
    let first = true;
    for (const [hasTouch, width, height] of [
      [false, 1440, 900],
      [false, 1280, 720],
      [true, 1180, 746],
    ] as const) {
      const at = `${width}x${height}`;
      const context = await browser.newContext({ hasTouch, viewport: { width, height } });
      const page = await context.newPage();
      await login(page, opOrigin(PORT));
      await page.evaluate(() => {
        location.hash = '#/live';
      });
      if (first) {
        await page.getByRole('button', { name: 'Go live with this playlist' }).click();
        await expect(page.getByText('This playlist is live')).toBeVisible();
        await page.locator('.op .thumb').first().dblclick();
        await expect(page.locator('.op .thumb.live')).toHaveCount(1);
      }
      first = false;
      // A section that is on the screens can't be taken out: a notice says so.
      await page.getByRole('button', { name: 'Arrange', exact: true }).first().click();
      await page
        .getByRole('button', { name: /^Remove/ })
        .first()
        .click();
      const notice = page.locator('.toast');
      await expect(notice, at).toHaveCount(1);
      expect(await covered(page), at).toEqual([]);
      const b = (await notice.boundingBox())!;
      expect(b.x + b.width, at).toBeLessThanOrEqual(width);
      await notice.getByRole('button', { name: 'Close message' }).click();
      await expect(notice, at).toHaveCount(0);
      await context.close();
    }
  } finally {
    hub.kill();
  }
});
