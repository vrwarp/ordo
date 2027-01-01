import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { json, SONG } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';

/**
 * Loops of a playlist (design/37), from the empty one to the screen: made with the button, filled by dragging, by the
 * browser and by the menu, copied into another playlist, and played: a deck, a video that goes on when it ends, and
 * round again.
 */
const PORT = portOf('playlist-loops');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;
const OUT = 'test-results/playlist-loops';

type Item = { id: string; kind: string; presentationId?: string; entries?: Item[] };

test('a loop is made in the playlist, filled by drag, browser and menu, and plays round with its video', async ({
  page,
}) => {
  test.setTimeout(120_000);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const deck = (title: string) =>
      json<{ id: string }>(
        page.request.post(`${api}/presentations`, {
          data: {
            title,
            kind: 'slides',
            sections: [{ id: 's', label: 'Slides', short: 'S', slides: [{ id: `${title}-1`, objects: [] }] }],
          },
        }),
      );
    const [welcome, camp] = [await deck('Welcome'), await deck('Camp')];
    const song = await json<{ id: string }>(
      page.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const clip = `${OUT}/clip.mp4`;
    ffmpeg([
      ...['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=25:d=2'],
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip],
    ]);
    const made = await page.request.post(`${api}/media`, {
      multipart: {
        file: { name: 'Clip.mp4', mimeType: 'video/mp4', buffer: readFileSync(clip) },
        isBackground: 'false',
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const video = [await made.json()].flat()[0] as { id: string };
    await expect
      .poll(async () => (await json<{ state: string }>(page.request.get(`${api}/media/${video.id}`))).state, {
        timeout: 60_000,
      })
      .toBe('ready');
    const list = (name: string, items: object[]) =>
      json<{ id: string }>(page.request.post(`${api}/playlists`, { data: { name, items } }));
    const pl = await list('Sunday', [
      { id: 'i-song', kind: 'presentation', presentationId: song.id },
      { id: 'i-welcome', kind: 'presentation', presentationId: welcome.id },
      { id: 'i-camp', kind: 'presentation', presentationId: camp.id },
    ]);
    const next = await list('Next Sunday', []);
    const items = async (id = pl.id) =>
      (await json<{ items: Item[] }>(page.request.get(`${api}/playlists/${id}`))).items;
    const shape = async (id?: string) =>
      (await items(id)).map((it) => (it.kind === 'loop' ? it.entries!.map((e) => e.id) : it.id));

    await page.goto(`${op}/#/playlists/${pl.id}`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, pl.id);
    const row = (id: string) => page.locator(`[data-playlist-item="${id}"]`);
    await expect(row('i-camp')).toBeVisible({ timeout: 20_000 });

    // Empty, right after the item that is chosen.
    await row('i-song').click();
    await page.locator('[data-add-to-playlist]').click();
    await page.getByRole('button', { name: 'Add loop' }).click();
    const end = page.locator('[data-loop-end]');
    await expect(end).toContainText('Drag decks, videos and pictures here');
    await expect.poll(async () => (await items())[1]?.kind).toBe('loop');

    // Dragged in with the mouse.
    await dragOnto(page, 'i-welcome', end);
    await expect.poll(() => shape()).toEqual(['i-song', ['i-welcome'], 'i-camp']);
    await expect(row('i-welcome')).toHaveAttribute('data-in-loop', /.+/);

    // With the loop chosen, what it holds shows whole under its settings: the page scrolls, not a strip in it.
    await page.locator('[data-playlist-item]').nth(1).click();
    const held = page.locator('[data-playlist-inline-settings] .pl-pane-scroll .pl-pane-scroll');
    await expect(held.locator('.thumb').first()).toBeVisible();
    expect(await held.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);

    // With something of the loop chosen, what the browser adds goes into it.
    await row('i-welcome').click();
    await page.locator('[data-add-to-playlist]').click();
    await page.getByRole('tab', { name: 'Media', exact: true }).click();
    await page.getByText('Clip', { exact: false }).last().dblclick();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await items())[1]?.entries?.length).toBe(2);

    // By the menu: in, and out again; and a deck on its own as a loop, and back.
    const menu = async (id: string, ...names: string[]) => {
      await row(id).click({ button: 'right' });
      for (const n of names) await page.getByRole('menuitem', { name: n, exact: true }).click();
    };
    await menu('i-camp', 'Move into loop', 'Loop');
    await expect.poll(async () => (await items())[1]?.entries?.length).toBe(3);
    await menu('i-camp', 'Take out of the loop');
    await expect.poll(async () => (await shape()).at(-1)).toBe('i-camp');
    await row('i-camp').click();
    await page.locator('[data-item-options-toggle]').click();
    await page.getByRole('button', { name: 'Play as a loop' }).click();
    await expect.poll(async () => (await items()).at(-1)?.kind).toBe('loop');
    await menu('i-camp', 'Play by hand');
    await expect.poll(async () => (await shape()).at(-1)).toBe('i-camp');

    // Its own time and music are in its settings.
    const loopId = (await items())[1]!.id;
    await row(loopId).click();
    await page.getByLabel('Loop title').fill('Before the service');
    const each = page.getByLabel('Seconds for each slide');
    await each.fill('2');
    await each.press('Enter');
    await expect(row(loopId)).toContainText('Loop · 1 deck, 1 video · 0:04 a round');
    await expect
      .poll(async () => (await items())[1])
      .toMatchObject({ title: 'Before the service', defaultSlideMs: 2000 });

    // The chevron is at the end of the row, and the buttons of a row take nothing from its name.
    const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;
    const right = (b: { x: number; width: number }) => b.x + b.width;
    const chevron = row(loopId).locator('.loop-toggle');
    const actions = row(loopId).locator('.pl-edit-actions');
    await row(loopId).hover();
    await expect(actions).toHaveCSS('opacity', '1');
    expect(right(await box(actions))).toBeLessThanOrEqual((await box(chevron)).x);
    expect(right(await box(row(loopId))) - right(await box(chevron))).toBeLessThan(20);
    await page.screenshot({ path: `${OUT}/loop-row-hover.png` });
    await chevron.click();
    await expect(row('i-welcome')).toHaveCount(0);
    await chevron.click();
    await expect(row('i-welcome')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', '0');
    const entry = row('i-welcome');
    expect(right(await box(entry)) - right(await box(entry.locator('.col.grow')))).toBeLessThan(20);
    await page.screenshot({ path: `${OUT}/loop-row.png` });

    // A move is taken back with Ctrl+Z, also after it is saved, and done again.
    const order = await shape();
    await row('i-song').hover();
    await row('i-song').getByRole('button', { name: 'Move down' }).click();
    const moved = [order[1], order[0], ...order.slice(2)];
    await expect.poll(() => shape()).toEqual(moved);
    await page.keyboard.press('Control+z');
    await expect.poll(() => shape()).toEqual(order);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => shape()).toEqual(moved);
    await page.keyboard.press('Control+z');
    await expect.poll(() => shape()).toEqual(order);

    // The same loop for the next service.
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, next.id);
    await page.locator('[data-add-to-playlist]').click();
    await page.getByRole('button', { name: 'Copy loop…' }).click();
    await page.locator('[data-copy-loop] .loop-pick').first().click();
    await expect.poll(async () => (await items(next.id))[0]?.entries?.length).toBe(2);
    const ids = [...(await items()), ...(await items(next.id))].flatMap((it) => [
      it.id,
      ...(it.entries ?? []).map((e) => e.id),
    ]);
    expect(new Set(ids).size).toBe(ids.length);

    // Live: the deck, the video, and the deck again. No screen is open that could say that the video is over.
    const event = async (e: object) => {
      const r = await page.request.post(`${api}/live/events`, {
        data: { id: `loops-${Math.random()}`, event: e },
      });
      expect(r.ok(), await r.text()).toBe(true);
    };
    await event({ k: 'goLive', playlistId: next.id });
    await event({ k: 'go', cueIndex: 0, at: Date.now() });
    const live = async () =>
      (await json<{ state: { live?: number } }>(page.request.get(`${api}/live`))).state.live;
    await expect.poll(live, { timeout: 10_000 }).toBe(1);
    await expect.poll(live, { timeout: 10_000 }).toBe(0);
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await expect(page.locator('[data-looping-pill]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-loop-entry]')).toHaveCount(2);
    await event({ k: 'endService', at: Date.now() });
    expect(errors).toEqual([]);
  } finally {
    hub.kill();
  }
});

async function dragOnto(page: Page, id: string, to: ReturnType<Page['locator']>): Promise<void> {
  const from = (await page.locator(`[data-playlist-item="${id}"]`).boundingBox())!;
  const at = (await to.boundingBox())!;
  await page.mouse.move(from.x + 90, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + from.height / 2 - 8, { steps: 3 });
  await page.mouse.move(at.x + 90, at.y + at.height / 2, { steps: 10 });
  await page.mouse.move(at.x + 90, at.y + 2, { steps: 3 });
  await page.mouse.up();
}
