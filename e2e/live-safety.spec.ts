import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  fixtures,
  goLive,
  json,
  OP,
  openRoleWindow,
  operatorApi,
  outputs,
  shownSlideCue,
  SONG,
  uploadMedia,
  waitCacheReady,
} from './helpers.ts';
import { launchOutputs, login, outputPages } from './linkhelpers.ts';

/**
 * Service-safety fixes from the 2026-11-13 review, as a volunteer meets them at the venue (the e2e hub runs
 * in domain mode: op./outN. hosts): Escape that closes a dialog leaves the screens alone; no live key acts
 * while a dialog is open (Space presses the dialog's own button, never Next), and the focus stays in it
 * (Shift+Tab never reaches Clear all behind it); entering an item
 * past a hidden first slide clears the song's background and starts the item's countdown; after a reload
 * the operator finds its output windows again; pre-service music that is gone does not stop Go live.
 */

type LiveState = {
  mode: string;
  live?: number;
  layers: { slide: { content: unknown }; background: { content: { mediaId: string } | null } };
  props: { countdownTimerId?: string };
};
const liveState = async (api: APIRequestContext) => (await json<{ state: LiveState }>(api.get('live'))).state;

async function songPlaylist(api: APIRequestContext, name: string): Promise<string> {
  const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
  const pl = await json<{ id: string }>(
    api.post('playlists', {
      data: {
        name: `${name} ${Date.now()}`,
        items: [{ id: 'i1', kind: 'presentation', presentationId: song.id }],
      },
    }),
  );
  return pl.id;
}

async function liveView(page: Page): Promise<void> {
  await login(page, OP);
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  await expect(page.getByText('First line of verse one').first()).toBeVisible({ timeout: 20_000 });
}

/** The background an output has actually drawn (its renderer's held background key), '' for none. */
async function backgroundOn(out: Page): Promise<string> {
  await out.bringToFront();
  return out.evaluate(
    () =>
      (window as unknown as { __ordo: { state(): { held: { live: string }[] } } }).__ordo.state().held[0]
        ?.live ?? '',
  );
}

test.describe.configure({ mode: 'serial' });

test('Space after a mouse press on Clear all is still the next slide, never a second Clear all', async ({
  page,
}) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Clear then Space'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).layers.slide.content !== null).toBe(true);
  const first = (await liveState(api)).live ?? -1;

  // Pressed once with the mouse and thought better of: the button keeps the focus, Space steps on.
  const clear = page.locator('.clear-all-console');
  await clear.click();
  await expect(clear).toHaveText(/Press again/);
  await expect(clear).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(first + 1);
  expect((await liveState(api)).layers.slide.content).not.toBeNull();
  await expect(clear).toHaveText(/Clear all/, { timeout: 5000 });

  // Cleared on purpose (two presses): Space brings the next slide back.
  await clear.click();
  await clear.click();
  await expect.poll(async () => (await liveState(api)).layers.slide.content).toBeNull();
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).layers.slide.content !== null).toBe(true);
});

test('Escape closes Diagnostics and a confirmation and leaves the slide on the screens', async ({ page }) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Escape'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).layers.slide.content !== null).toBe(true);

  const dialog = page.getByRole('dialog');
  await page.getByTitle('Diagnostics', { exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'End service' }).click();
  await expect(dialog).toContainText('Clear every screen');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Long enough for a Clear slide to have reached the hub.
  await page.waitForTimeout(1000);
  const s = await liveState(api);
  expect(s.mode).toBe('live');
  expect(s.layers.slide.content).not.toBeNull();

  // Without a dialog, Escape is Clear slide on this screen, as before.
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await liveState(api)).layers.slide.content).toBeNull();
});

test('Space on a confirmation presses its button: End service ends the service and no Next reaches the hub', async ({
  page,
}) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Confirm Space'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(0);
  const before = await json<{ seq: number }>(api.get('live'));

  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'End service' }).click();
  await expect(dialog).toContainText('Clear every screen');
  // The confirmation's own button has the focus: Space presses it (it used to be Next, and the button never
  // pressed: the slide moved on behind a dialog that stayed open).
  await expect(dialog.getByRole('button', { name: 'End service' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await liveState(api)).mode).not.toBe('live');
  const after = await json<{ seq: number }>(api.get('live'));
  // One event reached the hub, the End service: no Next.
  expect(after.seq).toBe(before.seq + 1);
});

test('with Diagnostics open, Space and PageDown change nothing; closed, they are live keys again', async ({
  page,
}) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Diagnostics keys'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(0);
  const before = await json<{ seq: number }>(api.get('live'));

  const dialog = page.getByRole('dialog');
  await page.getByTitle('Diagnostics', { exact: true }).click();
  await expect(dialog).toBeVisible();
  for (const key of ['Space', 'PageDown', 'Space']) await page.keyboard.press(key);
  // Long enough for a Next to have reached the hub.
  await page.waitForTimeout(1000);
  await expect(dialog).toBeVisible();
  const during = await json<{ seq: number; state: LiveState }>(api.get('live'));
  expect(during.seq).toBe(before.seq);
  expect(during.state.live).toBe(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(1);
});

/** Where the operator's focus is: in the open dialog, or (its text) on the page behind it. */
async function focusIn(page: Page): Promise<string> {
  return page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a?.closest('.dialog')) return 'dialog';
    return `behind: ${(a?.textContent ?? a?.tagName ?? 'none').trim().slice(0, 40)}`;
  });
}

test('with Diagnostics open, Shift+Tab keeps the focus in it: two Spaces press nothing behind it', async ({
  page,
}) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Diagnostics focus'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(0);
  const before = await json<{ seq: number }>(api.get('live'));

  const dialog = page.getByRole('dialog');
  await page.getByTitle('Diagnostics', { exact: true }).click();
  await expect(dialog).toBeVisible();
  // Shift+Tab from the dialog's box: its last control, never Clear all on the page behind it (review r2a:
  // there, two Spaces blacked every Audience screen while the dialog stayed open).
  await page.keyboard.press('Shift+Tab');
  expect(await focusIn(page)).toBe('dialog');
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  // Long enough for a Clear all to have reached the hub.
  await page.waitForTimeout(1000);
  expect(await focusIn(page)).toBe('dialog');
  const during = await json<{ seq: number; state: LiveState & { black?: boolean } }>(api.get('live'));
  expect(during.seq).toBe(before.seq);
  expect(during.state.live).toBe(0);
  expect(during.state.black ?? false).toBe(false);
  expect(during.state.layers.slide.content).not.toBeNull();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('the End service confirmation holds the focus: Shift+Tab past Cancel wraps to its own button', async ({
  page,
}) => {
  const api = await operatorApi();
  await goLive(api, await songPlaylist(api, 'Confirm focus'));
  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await liveState(api)).live).toBe(0);
  const before = await json<{ seq: number }>(api.get('live'));

  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'End service' }).click();
  await expect(dialog).toContainText('Clear every screen');
  const ok = dialog.getByRole('button', { name: 'End service' });
  await expect(ok).toBeFocused();
  // OK, Cancel, Close, then out of the dialog without a trap (onto Clear all); with it, back to OK.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await focusIn(page), `Shift+Tab ${i + 1}`).toBe('dialog');
  }
  await expect(ok).toBeFocused();
  // Nothing behind it moved meanwhile.
  expect((await json<{ seq: number }>(api.get('live'))).seq).toBe(before.seq);
  // Space presses the dialog's own button: the service ends, one event, and nothing else reached the hub.
  await page.keyboard.press('Space');
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await liveState(api)).mode).not.toBe('live');
  expect((await json<{ seq: number }>(api.get('live'))).seq).toBe(before.seq + 1);
});

test('Next item past a hidden first slide starts the countdown, and the song background runs on', async ({
  context,
  page,
}) => {
  const api = await operatorApi();
  const bg = await uploadMedia(api, fixtures().png, 'image/png', true);
  const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
  const full = await json<Record<string, unknown>>(api.get(`presentations/${song.id}`));
  await json(api.put(`presentations/${song.id}`, { data: { ...full, backgroundMediaId: bg.id } }));
  // A welcome deck whose title slide is hidden (as PowerPoint decks often are), with the service countdown.
  const welcome = await json<{ id: string }>(
    api.post('presentations', {
      data: {
        title: 'Welcome',
        kind: 'slides',
        sections: [
          {
            id: 'main',
            label: 'Main',
            short: 'M',
            slides: [
              { id: 'title', objects: [], hidden: true },
              { id: 'w1', objects: [] },
              { id: 'w2', objects: [] },
            ],
          },
        ],
      },
    }),
  );
  const pl = await json<{ id: string }>(
    api.post('playlists', {
      data: {
        name: `Entry ${Date.now()}`,
        items: [
          { id: 'i-song', kind: 'presentation', presentationId: song.id },
          {
            id: 'i-welcome',
            kind: 'presentation',
            presentationId: welcome.id,
            countdownTimer: { kind: 'countdownTo', timeOfDay: '23:59', label: 'Service starts in' },
          },
        ],
      },
    }),
  );
  await goLive(api, pl.id);
  const a1 = (await outputs(api)).find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
  const out = await openRoleWindow(context, a1);
  await waitCacheReady(out);

  await liveView(page);
  await page.keyboard.press('Space');
  await expect.poll(() => backgroundOn(out), { timeout: 20_000 }).toContain(bg.id);

  await page.bringToFront();
  await page.keyboard.press('PageDown');
  // The song has three slides (cues 0-2), the welcome deck's hidden title is cue 3.
  await expect.poll(async () => (await liveState(api)).live).toBe(4);
  const s = await liveState(api);
  // The welcome deck has no background: the song's stays behind it (ADR 0042).
  expect(s.layers.background.content).toMatchObject({ mediaId: bg.id });
  expect(s.props.countdownTimerId).toBe('i-welcome-timer');
  // The screen has left the song's slide (the welcome slide is empty, so it holds none) and still shows its background.
  await out.bringToFront();
  await expect.poll(() => shownSlideCue(out), { timeout: 20_000 }).toBeNull();
  expect(await backgroundOn(out)).toContain(bg.id);
  await out.close();
});

test('after a reload at the venue the operator finds its output windows again', async ({ context, page }) => {
  const api = await operatorApi();
  const before = await outputs(api);
  try {
    // Two Audience outputs, as at the venue (each on its own outN. origin).
    await json(
      api.put('settings/outputs', {
        data: before.map((o) => ({ ...o, enabled: o.kind !== 'stage' && o.hostIndex <= 2 })),
      }),
    );
    await goLive(api, await songPlaylist(api, 'Reload'));
    await liveView(page);
    const outs = await launchOutputs(page, context, 2);
    const link = page.locator('[data-fallback-link]');

    // The top bar's reconnect tag.
    await page.bringToFront();
    await page.reload();
    await liveView(page);
    await expect(link).toHaveText('2 screens not reachable: reconnect', { timeout: 15_000 });
    await link.click();
    await expect(link).toHaveCount(0);
    await expect(page.getByText('Reconnected 2 screens.')).toBeVisible();
    // The same windows: none was closed, none opened.
    expect(outs.every((p) => !p.isClosed())).toBe(true);
    expect(outputPages(context)).toHaveLength(2);

    // Diagnostics' Reconnect screens.
    await page.reload();
    await liveView(page);
    await expect(link).toHaveText('2 screens not reachable: reconnect', { timeout: 15_000 });
    await page.getByTitle('Diagnostics', { exact: true }).click();
    await page.getByRole('button', { name: 'Reconnect screens' }).click();
    await expect(page.getByText('Reconnected 2 screens.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(link).toHaveCount(0);
    expect(outputPages(context)).toHaveLength(2);
    for (const p of outs) await p.close();
  } finally {
    await json(api.put('settings/outputs', { data: before }));
  }
});

test('Go live goes ahead without pre-service music that was deleted, and says so', async ({ page }) => {
  const api = await operatorApi();
  const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
  const pl = await json<{ id: string }>(
    api.post('playlists', {
      data: {
        name: `Music ${Date.now()}`,
        items: [
          // The music was deleted from the library since the playlist was made.
          { id: 'i1', kind: 'presentation', presentationId: song.id, audioMediaId: 'deleted-music' },
        ],
      },
    }),
  );
  const live = await liveState(api);
  if (live.mode === 'live')
    await json(
      api.post('live/events', {
        data: { id: `end-${Date.now()}`, event: { k: 'endService', at: Date.now() } },
      }),
    );
  await login(page, OP);
  await page.evaluate((id) => {
    location.hash = `#/playlists/${id}`;
  }, pl.id);
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(page.getByRole('button', { name: 'End service' })).toBeEnabled({ timeout: 15_000 });
  expect((await liveState(api)).mode).toBe('live');
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  await expect(page.locator('[data-degraded]')).toContainText(
    'Live with a warning: The music of "Amazing Test Song" is missing; the item plays without music',
    { timeout: 15_000 },
  );
});
