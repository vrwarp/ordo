import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from '../contexts.ts';
import { HubProcess } from '../hubproc.ts';
import { portOf } from '../ports.ts';
import { touchDevice } from '../touchdevice.ts';
import { EDIT_PIN, phoneSlot } from './phonehelpers.ts';

/**
 * Presenting decks from a phone:
 * 1. To another computer via a 6-digit pairing code (from Decks home and from PhoneEditor), on both iOS and Android.
 * 2. To a Chromecast / TV over Google Cast (on Android Chrome, where Cast is supported).
 */
closeContextsAfterEach(test);

const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };
const APP_ID = 'A1B2C3D4';

const SENDER = `
(() => {
  let session = null, listener, state;
  const on = (s) => state && state({ sessionState: s });
  const make = () => ({
    sendMessage: (ns, m) => window.toTv(JSON.stringify([ns, m])),
    addMessageListener: (ns, fn) => { listener = fn; },
    getCastDevice: () => ({ friendlyName: 'Hall TV' }),
    endSession: () => setTimeout(async () => { await window.tvOff(); on('SESSION_ENDED'); session = null; }, 200),
  });
  window.fromTv = (ns, m) => listener && listener(ns, m);
  const context = {
    setOptions: (o) => { window.castOptions = o; },
    requestSession: async () => {
      if (!navigator.userActivation.isActive) throw 'not in a click';
      session = make(); await window.tvOn(); on('SESSION_STARTED');
    },
    getCurrentSession: () => session,
    addEventListener: (_t, fn) => { state = fn; },
  };
  window.chrome = window.chrome || {};
  window.chrome.cast = { AutoJoinPolicy: { TAB_AND_ORIGIN_SCOPED: 'tab_and_origin_scoped' } };
  window.cast = { framework: { CastContext: { getInstance: () => context } } };
  window.__onGCastApiAvailable(true);
})();`;

const RECEIVER = `
(() => {
  let listener, joined;
  const context = {
    addCustomMessageListener: (ns, fn) => { listener = fn; },
    addEventListener: (_t, fn) => { joined = fn; },
    sendCustomMessage: (ns, _to, m) => window.toPhone(ns, JSON.stringify(m)),
    start: (o) => { window.castStarted = o; joined(); },
  };
  window.hear = (m) => listener({ data: m });
  window.cast = { framework: {
    CastReceiverContext: { getInstance: () => context },
    system: { EventType: { SENDER_CONNECTED: 'c' }, MessageType: { JSON: 'JSON' } },
  } };
})();`;

async function phone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext(test.info().project.use);
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  await touchDevice(page);
  return page;
}

async function makeDeck(page: Page, title: string): Promise<{ id: string }> {
  const r = await page.evaluate(
    async ({ title, look, slides }) => {
      const res = await fetch('/api/v1/presentations', {
        method: 'POST',
        headers: { 'x-ordo': '1', 'x-ordo-app': 'decks', 'content-type': 'application/json' },
        body: JSON.stringify({
          title,
          kind: 'slides',
          meta: { tags: [], look },
          sections: [{ id: 's', label: '', short: '', slides }],
          arrangements: [],
          archived: false,
        }),
      });
      return { status: res.status, text: await res.text() };
    },
    {
      title,
      look: LOOK,
      slides: [
        {
          ...layoutSlide('title', LOOK, { title: 'Welcome', subtitle: 'Slide one' }),
          notes: 'Opening speaker notes for slide one.',
        },
        layoutSlide('title', LOOK, { title: 'Message', subtitle: 'Slide two' }),
        layoutSlide('title', LOOK, { title: 'Closing', subtitle: 'Slide three' }),
      ],
    },
  );
  expect(r.status, r.text).toBeLessThan(300);
  return JSON.parse(r.text) as { id: string };
}

test('present on another computer (code) from Decks home and PhoneEditor', async ({ browser }) => {
  test.setTimeout(180_000);
  const port = portOf('phone-present', phoneSlot());
  const decks = `http://decks.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    await p.goto(decks);
    await p.locator('input.pin').fill(EDIT_PIN);
    await p.getByRole('button', { name: 'OK', exact: true }).tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    const deck = await makeDeck(p, 'Sunday Message');
    await p.reload();
    const card = p.locator(`[data-deck="${deck.id}"]`);
    await expect(card).toBeVisible();

    // 1. Present from Decks home card -> room pairing dialog
    await card.getByRole('button', { name: 'Present', exact: true }).tap();
    await p.getByRole('menuitem', { name: 'Present on another computer (code)…' }).tap();
    await expect(p.locator('[data-pair-dialog]')).toBeVisible();
    await p.locator('[data-pair-mint]').tap();
    const code1 = (await p.locator('[data-pair-code-display] strong').textContent())!.trim();
    expect(code1).toMatch(/^\d{6}$/);

    // Room computer claims the code and displays live output
    const roomCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const roomPage = await roomCtx.newPage();
    await roomPage.goto(`${decks}/#/pair`);
    await roomPage.locator('[data-pair-code-input]').fill(code1);
    await roomPage.locator('[data-pair-submit]').click();
    await expect(roomPage.locator('[data-pair-presenting]')).toBeVisible();
    await expect(roomPage.locator('canvas#out')).toBeVisible();

    // Phone automatically enters MobilePresenterView at slide 1 / 3 (with notes)
    await expect(p.locator('[data-mobile-presenter="slides"]')).toBeVisible();
    await expect(p.locator('[data-count]')).toHaveText('1 / 3');

    // Verify lifted asymmetric dock (Next wider than Back, and dock sits above Slides/Notes/Grid tab bar)
    const backBtn = p.getByRole('button', { name: 'Back', exact: true });
    const nextBtn = p.getByRole('button', { name: 'Next', exact: true });
    const tabList = p.getByRole('tablist', { name: 'Presenter view mode' });
    const backBox1 = (await backBtn.boundingBox())!;
    const nextBox1 = (await nextBtn.boundingBox())!;
    const tabsBox1 = (await tabList.boundingBox())!;
    expect(nextBox1.width).toBeGreaterThan(backBox1.width * 1.8);
    expect(nextBox1.y + nextBox1.height).toBeLessThanOrEqual(tabsBox1.y);

    // Advance to slide 2 (no notes) -> Next button & tab bar must NOT shift vertically
    await nextBtn.tap();
    await expect(p.locator('[data-count]')).toHaveText('2 / 3');
    const nextBox2 = (await nextBtn.boundingBox())!;
    const tabsBox2 = (await tabList.boundingBox())!;
    expect(Math.abs(nextBox2.y - nextBox1.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(tabsBox2.y - tabsBox1.y)).toBeLessThanOrEqual(1);

    // Switch to Notes view -> Next preview wider than On screen, dock stays locked in place
    await p.getByRole('tab', { name: 'Notes', exact: true }).tap();
    await expect(p.locator('[data-mobile-presenter="notes"]')).toBeVisible();
    const nowBox = (await p.locator('.mp-pair-now .slide-pic').boundingBox())!;
    const nextPreviewBox = (await p.locator('.mp-pair-next .slide-pic').boundingBox())!;
    expect(nextPreviewBox.width).toBeGreaterThan(nowBox.width);
    expect(Math.abs((await nextBtn.boundingBox())!.y - nextBox1.y)).toBeLessThanOrEqual(1);

    // Switch to Grid view -> jump to slide 3, dock still stays locked in place
    await p.getByRole('tab', { name: 'Grid', exact: true }).tap();
    await expect(p.locator('[data-mobile-presenter="grid"]')).toBeVisible();
    expect(Math.abs((await nextBtn.boundingBox())!.y - nextBox1.y)).toBeLessThanOrEqual(1);
    await p.getByRole('button', { name: 'Show slide 3' }).tap();
    await expect(p.locator('[data-count]')).toHaveText('3 / 3');

    // Top-right Screen options menu toggles Black screen without shifting dock
    await p.getByRole('button', { name: 'Screen options', exact: true }).tap();
    await p.getByRole('menuitemcheckbox', { name: 'Black screen' }).tap();
    await p.getByRole('tab', { name: 'Slides', exact: true }).tap();
    await expect(p.locator('.mp-state-tag')).toHaveText('BLACK');
    expect(Math.abs((await nextBtn.boundingBox())!.y - nextBox1.y)).toBeLessThanOrEqual(1);

    // End show -> returns to PhoneEditor and disconnects room computer
    await p.getByRole('button', { name: 'End show', exact: true }).tap();
    await expect(p.locator('[data-phone-editor]')).toBeVisible();
    await expect(roomPage.locator('[data-pair-entry]')).toBeVisible({ timeout: 10_000 });

    // 2. Present from PhoneEditor starting on Slide 2
    await p.getByRole('button', { name: 'Slide 2', exact: true }).tap();
    await expect(p.locator('[data-slide-position]')).toContainText('Slide 2 of 3');
    await p.getByRole('button', { name: 'Present', exact: true }).tap();
    const sheet = p.getByRole('dialog', { name: 'Present' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Present on another computer (code)…' }).tap();
    await expect(p.locator('[data-pair-dialog]')).toBeVisible();
    await p.locator('[data-pair-mint]').tap();
    const code2 = (await p.locator('[data-pair-code-display] strong').textContent())!.trim();

    await roomPage.locator('[data-pair-code-input]').fill(code2);
    await roomPage.locator('[data-pair-submit]').click();
    await expect(roomPage.locator('[data-pair-presenting]')).toBeVisible();
    await expect(p.locator('[data-count]')).toHaveText('2 / 3');

    // 3. The room follows again after the phone stood still, lost the network, or loaded the page again
    /** The slide the room's computer is on, counted from 0. */
    const inRoom = () =>
      roomPage.evaluate(
        () => (window as unknown as { __ordo: { state(): { live?: number } } }).__ordo.state().live ?? -1,
      );
    await expect.poll(inRoom).toBe(1);
    // A phone that is locked, or shows another app, runs nothing of the page.
    await p.evaluate(() => {
      const until = Date.now() + 7000;
      while (Date.now() < until);
    });
    await p.getByRole('button', { name: 'Next', exact: true }).tap();
    await expect.poll(inRoom, { timeout: 10_000 }).toBe(2);

    await p.context().setOffline(true);
    await p.getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(p.locator('[data-count]')).toHaveText('2 / 3');
    await expect(p.locator('[data-pair-away]')).toBeVisible({ timeout: 15_000 });
    expect(await inRoom()).toBe(2);
    await p.context().setOffline(false);
    await expect.poll(inRoom, { timeout: 15_000 }).toBe(1);
    await expect(p.locator('[data-pair-away]')).toHaveCount(0);

    await p.reload();
    await expect(p.locator('[data-count]')).toHaveText('2 / 3');
    await expect(p.locator('[data-window-closed]')).toHaveCount(0);
    await p.getByRole('button', { name: 'Next', exact: true }).tap();
    await expect.poll(inRoom, { timeout: 10_000 }).toBe(2);

    await p.getByRole('button', { name: 'End show', exact: true }).tap();
    await expect(p.locator('[data-phone-editor]')).toBeVisible();
    await expect(roomPage.locator('[data-pair-entry]')).toBeVisible({ timeout: 10_000 });
  } finally {
    hub.kill();
  }
});

test('present on a TV (Google Cast) from a phone', async ({ browser }) => {
  // Google Cast web sender is only supported on Chrome/Android, not Safari/iOS WebKit.
  test.skip(test.info().project.name !== 'chromium-android', 'Google Cast sender is Chrome/Android only');
  test.setTimeout(120_000);
  const port = portOf('phone-present', 2 + phoneSlot());
  const decks = `http://decks.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  hub.env.ORDO_CAST_APP_ID = APP_ID;
  await hub.start();
  try {
    const p = await phone(browser);
    // The headless browser lacks what Chrome on Android has.
    await p.addInitScript(() => {
      (window as unknown as { chrome?: object }).chrome ??= {};
    });
    const tvCtx: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const tv: { page?: Page; heard: { t: string; slide?: string }[] } = { heard: [] };

    await p
      .context()
      .route('https://www.gstatic.com/**', (r) =>
        r.fulfill({ contentType: 'text/javascript', body: SENDER }),
      );
    await tvCtx.route('https://www.gstatic.com/**', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: RECEIVER }),
    );
    await tvCtx.exposeFunction('toPhone', async (ns: string, m: string) => {
      tv.heard.push(JSON.parse(m));
      await p.evaluate(
        ([a, b]) => (window as unknown as { fromTv(a: string, b: string): void }).fromTv(a!, b!),
        [ns, m],
      );
    });
    await p.exposeFunction('tvOn', async () => {
      tv.page = await tvCtx.newPage();
      await tv.page.goto(`${decks}/cast/`);
    });
    await p.exposeFunction('tvOff', async () => {
      await tv.page?.close();
      tv.page = undefined;
    });
    await p.exposeFunction('toTv', async (raw: string) => {
      const [, m] = JSON.parse(raw) as [string, unknown];
      if (!tv.page || tv.page.isClosed()) return;
      await tv.page.evaluate((msg) => (window as unknown as { hear(x: unknown): void }).hear(msg), m);
    });

    await p.goto(decks);
    await p.locator('input.pin').fill(EDIT_PIN);
    await p.getByRole('button', { name: 'OK', exact: true }).tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    const deck = await makeDeck(p, 'Cast From Phone');
    await p.goto(`${decks}/#/edit/${deck.id}`);
    await expect(p.locator('[data-phone-editor]')).toBeVisible();

    // Open Present sheet and cast to TV
    await p.getByRole('button', { name: 'Present', exact: true }).tap();
    const sheet = p.getByRole('dialog', { name: 'Present' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Present on a TV (Google Cast)…' }).tap();

    // Phone enters PresenterView and TV renders slide 1
    await expect(p.locator('[data-count]')).toHaveText('1 / 3');
    await expect.poll(() => tv.heard.filter((m) => m.t === 'shown').length).toBeGreaterThanOrEqual(1);

    // Advance to slide 2 -> TV renders slide 2
    const shownBefore = tv.heard.filter((m) => m.t === 'shown').length;
    await p.getByRole('button', { name: 'Next', exact: true }).tap();
    await expect(p.locator('[data-count]')).toHaveText('2 / 3');
    await expect.poll(() => tv.heard.filter((m) => m.t === 'shown').length).toBeGreaterThan(shownBefore);

    // End show -> TV closes and phone returns to PhoneEditor
    await p.getByRole('button', { name: 'End show', exact: true }).tap();
    await expect(p.locator('[data-phone-editor]')).toBeVisible();
    await expect.poll(() => tv.page).toBeUndefined();
  } finally {
    hub.kill();
  }
});

test('present on this screen in full-screen landscape from a phone', async ({ browser }) => {
  test.setTimeout(120_000);
  const port = portOf('phone-present', 4 + phoneSlot());
  const decks = `http://decks.localhost:${port}`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    await p.goto(decks);
    await p.locator('input.pin').fill(EDIT_PIN);
    await p.getByRole('button', { name: 'OK', exact: true }).tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    const deck = await makeDeck(p, 'Phone Slideshow');
    await p.goto(`${decks}/#/edit/${deck.id}`);
    await expect(p.locator('[data-phone-editor]')).toBeVisible();

    // Open Present sheet and start full-screen landscape slideshow on this phone
    await p.getByRole('button', { name: 'Present', exact: true }).tap();
    const sheet = p.getByRole('dialog', { name: 'Present' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Present on this screen', exact: true }).tap();

    // Full-screen overlay with phone landscape class and rotated landscape iframe in portrait viewport
    const overlay = p.locator('.show-here.show-here-phone');
    await expect(overlay).toBeVisible();
    const frameEl = overlay.locator('iframe');
    await expect(frameEl).toBeVisible();
    const dims = await frameEl.evaluate((el: HTMLIFrameElement) => ({
      w: el.clientWidth,
      h: el.clientHeight,
    }));
    expect(dims.w).toBeGreaterThan(dims.h);

    const box = (await frameEl.boundingBox())!;
    expect(Math.round(box.width)).toBe(p.viewportSize()!.width);
    expect(Math.round(box.height)).toBe(p.viewportSize()!.height);

    // Output iframe renders canvas; tapping advances to slide 2 and reveals touch controls
    const frame = p.frameLocator('.show-here iframe');
    await expect(frame.locator('canvas#out')).toBeVisible();
    await frame.locator('canvas#out').tap();
    const endBtn = frame.getByRole('button', { name: 'End show' });
    await expect(endBtn).toBeVisible();
    // Playwright's hit-test compares unrotated iframe coordinates against the portrait viewport; dispatch click directly.
    // A browser that gives the page no storage (WebKit here) has the slides' page load again up to three times as it starts
    // (apps/output/src/reload.ts): a click that meets one of those is made again.
    await expect(async () => {
      if (await overlay.count())
        await endBtn.evaluate((b: HTMLButtonElement) => b.click(), { timeout: 2000 });
      await expect(overlay).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    // Returns to PhoneEditor on slide 2 (the slide shown last)
    await expect(p.locator('[data-phone-editor]')).toBeVisible();
    await expect(p.locator('[data-slide-position]')).toContainText('Slide 2 of 3');
  } finally {
    hub.kill();
  }
});
