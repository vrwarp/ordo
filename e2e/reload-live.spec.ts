import { expect, type Page, test } from '@playwright/test';
import { HubProcess } from './hubproc.ts';
import { busOf, cueOn, go, hubApi, hubLive, launchOutputs, liveService, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/*
 * The operator tab reloaded in the middle of a service (stress test of 0.15.0 and 0.16.0):
 * - with the hub down and this PC running the service, the first key after the reload reaches the screens again:
 *   the gesture re-acquires the output windows this browser session launched, though no hub reports them
 *   connected, and the top bar warns until it has (bug 3);
 * - with drafts unsaved, "Restore unsaved drafts?" does not open over the running service; it opens once the
 *   service has ended (bug 4).
 * And the tab closed in the middle of a service: the browser asks first, with nothing unsaved too (design/15 "Leaving
 * during a service").
 * Its ports: e2e/ports.ts row 'reload-live'.
 */

/**
 * The operator re-acquires windows on a gesture only in a browser a person drives (`reacquireOnGesture` returns
 * at once under `navigator.webdriver`, so the suite's other specs open no blank windows). This spec is about
 * that gesture, so its operator page reads as an ordinary browser.
 */
async function asAPersonsBrowser(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
  });
}

test('reloaded with the hub down, the operator drives the screens again from its first key', async ({
  context,
  page,
}) => {
  test.setTimeout(180_000);
  const port = portOf('reload-live', 0);
  const op = `http://op.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await hubApi(port);
    await liveService(a, 1);
    await asAPersonsBrowser(page);
    await login(page, op);
    const [out] = await launchOutputs(page, context, 1);
    await go(page);
    await expect.poll(() => cueOn(out!), { timeout: 20_000 }).toBe(0);
    // the app shell is in the service worker's cache: the tab can be reloaded without the hub
    await expect
      .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), {
        timeout: 20_000,
      })
      .toBe(true);

    // ---- the hub goes; this PC takes the service over and still drives the screen
    hub.kill();
    await expect.poll(() => busOf(out!), { timeout: 30_000 }).toBe('fallback');
    await go(page);
    await expect.poll(() => cueOn(out!), { timeout: 20_000 }).toBe(1);

    // ---- the operator tab is reloaded: it holds no window handle, and no hub says a window is connected
    await page.bringToFront();
    page.once('dialog', (d) => void d.accept());
    await page.reload();
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('[data-fallback-link]')).toHaveText('1 screen not reachable: reconnect', {
      timeout: 20_000,
    });

    // the first key re-acquires the window (the gesture), and the keys move the screen again
    await go(page);
    await expect(page.locator('[data-fallback-link]')).toHaveCount(0, { timeout: 15_000 });
    await go(page);
    await expect.poll(() => cueOn(out!), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    expect(await busOf(out!)).toBe('fallback');
  } finally {
    hub.kill();
  }
});

test('reloaded during a service with a draft unsaved, the restore prompt waits for the service to end', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const port = portOf('reload-live', 1);
  const op = `http://op.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await hubApi(port);
    await liveService(a, 1);
    // a song that is not in the live playlist (its editor is the plain case): its edit stays a draft
    const other = await (
      await a.post('import/songselect', { data: { text: 'Draft Song\n\nVerse 1\nA line to keep\n' } })
    ).json();
    await login(page, op);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, other.id);
    const title = page.getByLabel('Presentation title');
    await expect(title).toHaveValue('Draft Song');
    await title.fill('Draft Song (edited)');
    await expect(page.locator('[data-unsaved-pill]')).toContainText('1 unsaved');
    // the draft journal writes after its debounce
    await page.waitForTimeout(800);

    // ---- back on the live view, the tab is reloaded in the middle of the service
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await go(page);
    await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(0);
    page.once('dialog', (d) => void d.accept());
    await page.reload();
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 30_000 });
    const thumbs = page.locator('[data-playlist-item-index="0"] .thumb');
    await expect(thumbs.nth(0)).toHaveClass(/live/, { timeout: 15_000 });
    // the library and the live state have both arrived: give a prompt that wanted to open every chance to
    await page.waitForTimeout(3000);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // the live keys are the service's: Right steps, Escape clears the slide
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(1);
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await (await a.get('live')).json()).state.layers.slide.content, { timeout: 15_000 })
      .toBeNull();

    // ---- the service ends: now the drafts are offered
    await page.getByRole('button', { name: 'End service' }).click();
    await page.locator('.backdrop button', { hasText: 'End service' }).click();
    const prompt = page.getByRole('dialog');
    await expect(prompt).toContainText('Restore unsaved drafts?', { timeout: 20_000 });
    await expect(prompt).toContainText('Draft Song (edited)');
    await prompt.getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('[data-unsaved-pill]')).toContainText('1 unsaved');
  } finally {
    hub.kill();
  }
});

test('the tab is not closed in the middle of a service without a question, and after End service it just closes', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const port = portOf('reload-live', 2);
  const op = `http://op.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await hubApi(port);
    await liveService(a, 1);
    await login(page, op);
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 30_000 });
    // a key of the service: the browser asks only on a page somebody has used
    await go(page);
    await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(0);
    // nothing is unsaved: the service is the only reason to ask
    await expect(page.locator('[data-unsaved-pill]')).toHaveCount(0);

    // ---- somebody closes the tab, and answers the browser's question with "stay"
    const asked: string[] = [];
    page.on('dialog', (d) => {
      asked.push(d.type());
      void d.dismiss();
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked, { timeout: 15_000 }).toEqual(['beforeunload']);
    // the page is still there, and its keys still run the service
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => hubLive(a), { timeout: 15_000 }).toBe(1);
    expect(page.isClosed()).toBe(false);

    // ---- "Sign out" asks as well, and Cancel leaves the service running from here
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const question = page.getByRole('dialog', { name: 'Sign out during the service?' });
    await expect(question).toContainText('is live');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled();

    // ---- the service ends: the tab closes without a question
    await page.getByRole('button', { name: 'End service' }).click();
    await page.locator('.backdrop button', { hasText: 'End service' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeDisabled({ timeout: 15_000 });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => page.isClosed(), { timeout: 15_000 }).toBe(true);
    expect(asked).toEqual(['beforeunload']);
  } finally {
    hub.kill();
  }
});
