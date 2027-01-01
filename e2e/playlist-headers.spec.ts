import { expect, test } from '@playwright/test';
import { PLAYLIST_HEADERS_ON } from '../packages/domain/src/serviceOrder.ts';
import { json, SONG } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/**
 * 0.16.0 SO-1: header / divider items. A playlist with headers (stored through the API, which a hub of this release
 * accepts whatever the switch) goes live; Next and Next item step through the whole service and no header is
 * ever live; the slide grid shows each header as a divider with no slides; the item numbers skip headers. The
 * playlist editor offers "Add header" exactly when PLAYLIST_HEADERS_ON.
 */
const PORT = portOf('playlist-headers');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;

const SONG2 = `Second Header Song

Verse 1
Line one of song two
`;

test('header items: dividers in the grid, never live, skipped by Next and Next item', async ({ page }) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const s1 = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const s2 = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG2 } }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: {
          name: 'Header Service',
          items: [
            { id: 'h-worship', kind: 'header', title: 'Worship', color: { r: 220, g: 60, b: 60, a: 1 } },
            { id: 'it-s1', kind: 'presentation', presentationId: s1.id },
            { id: 'h-message', kind: 'header', title: 'Message' },
            { id: 'it-s2', kind: 'presentation', presentationId: s2.id },
            { id: 'h-end', kind: 'header', title: 'Response' },
          ],
        },
      }),
    );
    const live = await page.request.post(`${api}/live/events`, {
      data: { id: `hdr-golive-${Date.now()}`, event: { k: 'goLive', playlistId: pl.id } },
    });
    expect(live.ok(), await live.text()).toBe(true);
    const liveItem = async () => {
      const st = await json<{ state: { live?: number; cues: { itemId: string }[] } }>(
        page.request.get(`${api}/live`),
      );
      return st.state.live === undefined ? undefined : st.state.cues[st.state.live]?.itemId;
    };
    const cueItems = await json<{ state: { cues: { itemId: string }[] } }>(page.request.get(`${api}/live`));
    expect(cueItems.state.cues.some((c) => c.itemId.startsWith('h-'))).toBe(false);

    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      location.hash = '#/live';
    });

    // The grid: three dividers, no slides under them; songs numbered 1 and 2.
    const dividers = page.locator('[data-playlist-header]');
    await expect(dividers).toHaveCount(3, { timeout: 15_000 });
    await expect(dividers.nth(0)).toContainText('Worship');
    await expect(dividers.nth(0).locator('.thumb')).toHaveCount(0);
    await expect(page.locator('[data-playlist-item-index="1"] .playlist-item-head')).toContainText('1');
    await expect(page.locator('[data-playlist-item-index="3"] .playlist-item-head')).toContainText('2');

    // Step the whole service with Next: song 1 (6 slides incl. title?) then song 2; never a header.
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Space');
      await page.waitForTimeout(150);
      const it = await liveItem();
      if (it) seen.add(it);
    }
    expect([...seen].sort()).toEqual(['it-s1', 'it-s2']);
    // Prev item / Next item land on songs only.
    await page.keyboard.press('PageUp');
    await expect.poll(liveItem).toBe('it-s1');
    await page.keyboard.press('PageDown');
    await expect.poll(liveItem).toBe('it-s2');
    await page.keyboard.press('PageDown');
    await expect.poll(liveItem).toBe('it-s2');

    // The service ends; the playlist editor's add panel offers a header exactly when the switch is on.
    const end = await page.request.post(`${api}/live/events`, {
      data: { id: `hdr-end-${Date.now()}`, event: { k: 'endService', at: Date.now() } },
    });
    expect(end.ok(), await end.text()).toBe(true);
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, pl.id);
    // The list first (the editor has loaded the playlist), then the Add to playlist popover for headers, loops & timers.
    await expect(page.locator('.pl-item[data-kind="header"]')).toHaveCount(3, { timeout: 15_000 });
    await page.locator('[data-add-to-playlist]').click();
    await expect(page.getByRole('button', { name: 'Add header' })).toHaveCount(PLAYLIST_HEADERS_ON ? 1 : 0);
    await page.keyboard.press('Escape');
    // A stored header shows as a divider in the editor list whatever the switch.
    await expect(page.locator('.pl-item[data-kind="header"]')).toHaveCount(3);

    // A header's own pane shows what is under it as Live does, up to the next header; an item's name opens it.
    await page.locator('.pl-item[data-kind="header"]').first().click();
    const under = page.locator('[data-header-items] .playlist-item-section');
    await expect(under).toHaveCount(1);
    await expect(under).toHaveAttribute('data-playlist-item-index', '1');
    await expect(under.locator('.thumb .img').first()).toBeVisible();
    // It is edited in place: a slide skipped here is skipped in the playlist.
    await under.locator('.thumb').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /skip/i }).first().click();
    await expect(under.locator('[data-hidden-slide]')).toHaveCount(1);
    await under.locator('.item-open-btn').click();
    await expect(page.locator('[data-playlist-slide-preview] [data-hidden-slide]')).toHaveCount(1);
    await expect(under).toHaveCount(0);
    await page.locator('.pl-item[data-kind="header"]').last().click();
    await expect(page.getByText('Nothing under this header yet.')).toBeVisible();

    // Go live is whole at the list's default width and at both ends of its divider, with and without a date.
    const list = page.locator('.split-cell').filter({ has: page.getByLabel('Playlist name') });
    const pane = list.last();
    const goLive = pane.getByRole('button', { name: 'Go live', exact: true });
    const divider = page.getByRole('separator', { name: 'Resize rundown and workspace' });
    const whole = async (where: string) => {
      const [p, b] = [(await pane.boundingBox())!, (await goLive.boundingBox())!];
      expect(b.x, where).toBeGreaterThanOrEqual(p.x);
      expect(b.x + b.width, where).toBeLessThanOrEqual(p.x + p.width);
      return Math.round(p.width);
    };
    const dragTo = async (dx: number) => {
      const d = (await divider.boundingBox())!;
      await page.mouse.move(d.x + d.width / 2, d.y + 200);
      await page.mouse.down();
      await page.mouse.move(d.x + d.width / 2 + dx, d.y + 200, { steps: 4 });
      await page.mouse.up();
    };
    for (const serviceDate of [undefined, '2026-12-20']) {
      if (serviceDate) {
        const now = await json<Record<string, unknown>>(page.request.get(`${api}/playlists/${pl.id}`));
        const put = await page.request.put(`${api}/playlists/${pl.id}`, { data: { ...now, serviceDate } });
        expect(put.ok(), await put.text()).toBe(true);
        await expect(pane.getByText('No date')).toHaveCount(0);
      }
      expect(await whole(`default, ${serviceDate}`)).toBe(330);
      await dragTo(-300);
      expect(await whole(`narrowest, ${serviceDate}`)).toBe(260);
      await dragTo(400);
      expect(await whole(`widest, ${serviceDate}`)).toBe(460);
      await divider.dblclick();
    }
    expect(errors).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('with nothing chosen, what is added goes to the end, and after a chosen row when there is one', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = (text: string) =>
      json<{ id: string }>(page.request.post(`${api}/import/songselect`, { data: { text } }));
    const [one, two] = [await song(SONG), await song(SONG2)];
    await song(SONG2.replace('Second Header Song', 'Late Song'));
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: {
          name: 'Two songs',
          items: [one, two].map((s, i) => ({ id: `it-${i}`, kind: 'presentation', presentationId: s.id })),
        },
      }),
    );
    await page.goto(`${op}/#/playlists/${pl.id}`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    const rows = page.locator('.pl-item');
    await expect(rows).toHaveCount(2);
    const add = async () => {
      await page.locator('[data-add-to-playlist]').click();
      await page
        .getByPlaceholder(/Search/)
        .last()
        .fill('Late Song');
      await page.getByTitle('Add to playlist').first().click();
      await page.keyboard.press('Escape');
    };
    await add();
    await expect(rows).toHaveCount(3);
    await expect(rows.last()).toContainText('Late Song');
    await rows.first().click();
    await add();
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(1)).toContainText('Late Song');
  } finally {
    hub.kill();
  }
});

test('the note on a song shown once stays low, however long the names are', async ({ page }) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = (title: string) =>
      json<{ id: string }>(
        page.request.post(`${api}/import/songselect`, {
          data: { text: `${title}\n\nVerse 1\nPlaceholder line one\n` },
        }),
      );
    const on = await song('Placeholder Song One With a Name');
    await song('Another placeholder song with a rather long name of its own');
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: { name: 'Once', items: [{ id: 'it-1', kind: 'presentation', presentationId: on.id }] },
      }),
    );
    for (const event of [
      { k: 'goLive', playlistId: pl.id },
      { k: 'go', cueIndex: 0, at: Date.now() },
    ])
      await json(page.request.post(`${api}/live/events`, { data: { id: `once-${event.k}`, event } }));
    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await page.locator('[data-live-find]').click();
    await page.locator('.find-box').fill('rather long');
    await expect(page.locator('.find-slides .thumb').first()).toBeVisible();
    await page.keyboard.press('Enter');
    const note = page.locator('[data-shown-once]');
    await expect(note).toBeVisible();
    // Two lines and the button; it was one word per line, and ten of them.
    expect((await note.boundingBox())!.height).toBeLessThan(110);
    await expect(note.locator('[data-once-back]')).toBeInViewport({ ratio: 1 });
  } finally {
    hub.kill();
  }
});
