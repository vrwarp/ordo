import { expect, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { json, PIN, SONG, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

test.describe('iPad presentation support for Booth and Decks', () => {
  test.describe.configure({ mode: 'serial' });

  test('Booth opt-in, single-screen primary audience launch, trimmed settings, and standalone PWA guard', async ({
    browser,
    page,
  }) => {
    const port = portOf('ipad-present', tabletSlot());
    const { hub, api, url } = await startHub(port);
    try {
      // Seed a song, a playlist containing it, and ensure both an audience output and a stage monitor are enabled.
      const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
      const playlist = await json<{ id: string }>(
        api.post('playlists', {
          data: {
            name: 'Sunday Morning',
            items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }],
          },
        }),
      );
      const settings = await json<{
        outputs: { id: string; name: string; kind: string; enabled: boolean }[];
      }>(api.get('settings'));
      const stage = settings.outputs.find((o) => o.kind === 'stage');
      if (stage && !stage.enabled) {
        await api.put('settings/outputs', {
          data: settings.outputs.map((o) => (o.id === stage.id ? { ...o, enabled: true } : o)),
        });
      }

      // 1. Sign in as operator on iPad WebKit: starts in edit profile (no Live nav link).
      await signInByTapping(page, url, PIN);
      await expect(page.getByRole('link', { name: 'Live' })).toHaveCount(0);

      // 2. Open the playlist: verify "Go live from the booth computer" + "Use this device as a booth" button.
      await page.goto(`${url}#/playlists/${playlist.id}`);
      await expect(page.locator('[data-go-live-note]')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-opt-in-booth]')).toBeVisible();
      await shot(page, 'booth-playlist-optin');

      // 3. Go to Settings -> General: verify "This device" section and toggle "Use this device as a booth" ON.
      await page.goto(`${url}#/settings/general`);
      const boothSection = page.locator('[data-section="booth-device"]');
      await expect(boothSection).toBeVisible({ timeout: 15_000 });
      await boothSection.scrollIntoViewIfNeeded();
      await shot(page, 'booth-settings-optin');

      await boothSection.getByLabel('Use this device as a booth').click();
      await expect(page.getByRole('link', { name: 'Live' })).toBeVisible({ timeout: 15_000 });

      // 4. Verify trimmed hardware settings: Stream Deck hidden (no WebHID); on WebKit/Safari, MIDI & audio sink pickers also hidden; Screens simplified.
      await expect(page.getByRole('link', { name: 'Stream Deck' })).toHaveCount(0);
      if (test.info().project.name.startsWith('webkit-')) {
        await expect(page.getByRole('link', { name: 'MIDI' })).toHaveCount(0);

        await page.goto(`${url}#/settings/audio`);
        await expect(page.locator('[data-audio-system-only]')).toBeVisible({ timeout: 10_000 });
        await expect(page.getByRole('button', { name: 'Show device names…' })).toHaveCount(0);
      }

      await page.goto(`${url}#/settings/outputs`);
      await expect(page.locator('[data-single-screen-note]')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('button', { name: 'Detect displays' })).toHaveCount(0);
      await shot(page, 'booth-settings-screens');

      // 5. Go to Live, launch screens: verify ONLY 1 audience tab opens (no stage monitor), banner appears,
      //    and audience tab shows the tailored external-display fullscreen prompt.
      await page.goto(`${url}#/live`);
      await expect(page.locator('.op')).toBeVisible({ timeout: 15_000 });

      const popups: import('@playwright/test').Page[] = [];
      page.context().on('page', (p) => popups.push(p));

      const launchBtn = page.getByRole('button', { name: /Launch/i }).first();
      await expect(launchBtn).toBeVisible({ timeout: 15_000 });
      await launchBtn.click();

      await expect(page.locator('[data-manual-display-banner]')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => popups.length, { timeout: 10_000 }).toBe(1);
      // Give a short beat to confirm no second (stage) window opens.
      await page.waitForTimeout(500);
      expect(popups.length).toBe(1);

      const audiencePage = popups[0]!;
      await audiencePage.waitForLoadState('domcontentloaded');
      expect(audiencePage.url()).toContain('/output/');
      expect(audiencePage.url()).not.toContain('/stage/');
      await expect(audiencePage.locator('.fs-prompt')).toContainText(
        'Move this window to your external display, then tap here for full screen',
        { timeout: 15_000 },
      );

      await shot(page, 'booth-live-launched');
      await shot(audiencePage, 'booth-audience-tab');

      // Dismiss the setup banner.
      await page.locator('[data-manual-display-banner]').getByRole('button', { name: 'Got it' }).click();
      await expect(page.locator('[data-manual-display-banner]')).toHaveCount(0);

      // Relaunch under Stage opens the stage, and the audience tab stays as it is.
      await page.bringToFront();
      await page.getByRole('button', { name: /^Stage screens:/ }).click();
      await page.getByRole('dialog', { name: 'Stage screens' }).getByText('Relaunch').click();
      await expect.poll(() => popups.length, { timeout: 10_000 }).toBe(2);
      await expect.poll(() => popups[1]!.url(), { timeout: 10_000 }).toContain('/stage/');
      expect(audiencePage.isClosed()).toBe(false);
      await expect(page.locator('[data-manual-display-banner]')).toHaveCount(0);
      await popups[1]!.close();
      await audiencePage.close();

      // 6. Standalone Home Screen PWA guard: opt-in toggle stays visible, cannot enable Booth mode, directs to Safari.
      const pwaCtx = await browser.newContext({
        viewport: page.viewportSize() ?? { width: 1194, height: 834 },
        hasTouch: true,
      });
      try {
        const pwaPage = await pwaCtx.newPage();
        await pwaPage.addInitScript(() => {
          Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
        });
        await signInByTapping(pwaPage, url, PIN);
        await pwaPage.goto(`${url}#/settings/general`);
        const pwaBoothSection = pwaPage.locator('[data-section="booth-device"]');
        await expect(pwaBoothSection).toBeVisible({ timeout: 15_000 });
        await pwaBoothSection.scrollIntoViewIfNeeded();
        await expect(pwaBoothSection.locator('[data-standalone-booth-notice]')).toBeVisible();
        const checkbox = pwaBoothSection.getByLabel('Use this device as a booth');
        await expect(checkbox).not.toBeChecked();
        await checkbox.click();
        await expect(checkbox).not.toBeChecked();
        await expect(pwaPage.getByRole('link', { name: 'Live' })).toHaveCount(0);
        await shot(pwaPage, 'booth-standalone-guard');
      } finally {
        await pwaCtx.close();
      }
    } finally {
      await api.dispose();
      hub.kill();
    }
  });

  test('Decks external-display presentation opens audience tab, shows guidance, and syncs via BroadcastChannel when detached', async ({
    page,
  }) => {
    const port = portOf('ipad-present', tabletSlot());
    const { hub, api, url } = await startHub(port);
    try {
      const makeSlide = (id: string, bg: { r: number; g: number; b: number }, text: string) => ({
        id,
        objects: [
          {
            id: `${id}-bg`,
            type: 'shape',
            shape: 'rect',
            box: { x: 0, y: 0, w: 1920, h: 1080 },
            fill: { ...bg, a: 1 },
          },
          {
            id: `${id}-t`,
            type: 'text',
            box: { x: 160, y: 380, w: 1600, h: 320 },
            text,
            style: {
              fontFamily: 'sans-serif',
              fontSizePx: 88,
              fontWeight: 700,
              color: { r: 255, g: 255, b: 255, a: 1 },
              align: 'center',
              valign: 'middle',
            },
          },
        ],
      });
      const deck = await json<{ id: string }>(
        api.post('presentations', {
          data: {
            title: 'Sunday Welcome',
            kind: 'slides',
            meta: { tags: [] },
            sections: [
              {
                id: 'sec',
                label: 'Slides',
                short: 'S',
                slides: [
                  makeSlide('d1', { r: 30, g: 58, b: 95 }, 'Welcome to Sunday Service'),
                  makeSlide('d2', { r: 45, g: 74, b: 62 }, 'Community Announcements'),
                  makeSlide('d3', { r: 74, g: 44, b: 64 }, 'See You Next Week'),
                ],
              },
            ],
            arrangements: [],
            archived: false,
          },
        }),
      );

      // Sign in first on Booth so the session cookie is set, then open Decks.
      await signInByTapping(page, url, PIN);
      await page.goto(`${url}decks.html#/edit/${deck.id}`);
      const menuBtn = page
        .getByRole('button', { name: 'Where to present' })
        .or(page.getByRole('button', { name: 'More', exact: true }));
      await expect(menuBtn.first()).toBeVisible({ timeout: 20_000 });
      const closeName = page.getByRole('dialog').getByRole('button', { name: 'Close' });
      try {
        await closeName.waitFor({ state: 'visible', timeout: 4_000 });
        await closeName.click();
      } catch {
        /* already named */
      }
      await menuBtn.first().click();

      const otherItem = page.getByRole('menuitem', { name: 'Present on the other screen' });
      await expect(otherItem).toBeVisible({ timeout: 10_000 });
      // On coarse-pointer iPad, "Present in a window for a video call" is hidden.
      await expect(page.getByRole('menuitem', { name: 'Present in a window for a video call' })).toHaveCount(
        0,
      );
      await shot(page, 'decks-present-menu');

      const popupPromise = page.context().waitForEvent('page');
      await otherItem.click();
      const audiencePage = await popupPromise;
      await expect.poll(() => audiencePage.url(), { timeout: 15_000 }).toContain('/output/');
      await audiencePage.waitForLoadState('load');

      // Presenter view loads with the manual-display setup banner (no "No second screen was found" failure).
      await expect(page.locator('.presenter')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-manual-display-banner]')).toBeVisible();
      await expect(page.locator('[data-window-closed]')).toHaveCount(0);

      // Audience tab displays the tailored fullscreen prompt.
      await expect(audiencePage.locator('.fs-prompt')).toContainText(
        'Move this window to your external display, then tap here for full screen',
        { timeout: 15_000 },
      );

      await shot(page, 'decks-presenter-banner');
      await shot(audiencePage, 'decks-audience-tab');

      // Simulate detaching the tab into a separate Safari window by severing `window.opener` in the audience page,
      // then verify advancing slides from PresenterView and sending a key from the audience tab still work via BroadcastChannel.
      await audiencePage.evaluate(() => {
        Object.defineProperty(window, 'opener', { value: null, configurable: true });
      });
      await page.getByRole('button', { name: /Next/i }).first().click();
      await expect(page.locator('[data-window-closed]')).toHaveCount(0);

      // Send a keyboard ArrowRight from the detached audience tab; PresenterView should advance to slide 3 via BroadcastChannel.
      await audiencePage.keyboard.press('ArrowRight');
      await expect(page.locator('.presenter')).toContainText('3 / 3', { timeout: 10_000 });
      await expect(page.locator('[data-window-closed]')).toHaveCount(0);

      // Dismiss the setup banner and end the show.
      await page.locator('[data-manual-display-banner]').getByRole('button', { name: 'Got it' }).click();
      await expect(page.locator('[data-manual-display-banner]')).toHaveCount(0);
      await page.getByRole('button', { name: 'End show' }).click();
      await expect(page.locator('.presenter')).toHaveCount(0, { timeout: 10_000 });
    } finally {
      await api.dispose();
      hub.kill();
    }
  });
});
