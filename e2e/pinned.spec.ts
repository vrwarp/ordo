import { mkdirSync, writeFileSync } from 'node:fs';
import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
  request,
  test,
} from '@playwright/test';
import type { Look, Playlist, Presentation, TextObject } from '../packages/domain/src/index.ts';
import { body, buildDeck, para, run, sp } from '../packages/pptx-scene/src/test-util.ts';
import { closeContextsAfterEach } from './contexts.ts';
import {
  fixtures,
  json,
  type OutputRec,
  shownSlideCue,
  SONG,
  uploadMedia,
  waitCacheReady,
} from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { zipParts } from './pptxdecks.ts';
import { importPptx } from './pptxlive.ts';

/*
 * Pinned versions (design/39 §9 step 1, "Done when"): a song and a look are edited, a clip trimmed and another deleted while they
 * are in a running service. No screen changes, also after a screen, the hub and the operator computer were restarted; a PowerPoint
 * sent meanwhile can be used before the service ends; a live fix and the edit both survive End service.
 */

closeContextsAfterEach(test);

const PORT = portOf('pinned');
const op = `http://op.localhost:${PORT}`;
const OUT = 'test-results/pinned';

async function session(): Promise<APIRequestContext> {
  const ctx = await request.newContext({
    baseURL: `http://localhost:${PORT}/api/v1/`,
    extraHTTPHeaders: { 'x-ordo': '1' },
  });
  expect((await ctx.post('auth/pin', { data: { pin: '246810' } })).ok()).toBe(true);
  return ctx;
}

async function operator(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${op}/?test=1`);
  const pin = page.locator('input.pin');
  await expect(pin.or(page.locator('nav')).first()).toBeVisible({ timeout: 30_000 });
  if (await pin.isVisible()) {
    await pin.fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
  }
  await expect(page.getByRole('button', { name: 'End service' })).toBeVisible({ timeout: 30_000 });
  return page;
}

const words = (p: Presentation, i: number) =>
  p.sections[i]!.slides[0]!.objects.find((o) => o.type === 'text') as TextObject;

test('what a running service shows is edited, trimmed and deleted, and no screen changes', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const [booth, screens] = [await browser.newContext(), await browser.newContext()];
  try {
    const a = await session();
    const { png, mp4 } = fixtures();
    const [clip, picture] = [await uploadMedia(a, mp4, 'video/mp4'), await uploadMedia(a, png, 'image/png')];
    const song = await json<Presentation>(a.post('import/songselect', { data: { text: SONG } }));
    const pl = await json<Playlist>(
      a.post('playlists', {
        data: {
          name: 'English',
          items: [
            { id: 'song', kind: 'presentation', presentationId: song.id },
            { id: 'clip', kind: 'media', mediaId: clip.id },
            { id: 'picture', kind: 'media', mediaId: picture.id },
          ],
        },
      }),
    );
    const event = async (e: object) => {
      const r = await a.post('live/events', { data: { id: `p-${Math.random()}`, event: e } });
      expect(r.ok(), await r.text()).toBe(true);
    };
    const cues = async () =>
      (await json<{ state: { cues: { index: number; itemId: string }[] } }>(a.get('live'))).state.cues;
    const go = async (cueIndex: number) => event({ k: 'go', cueIndex, at: Date.now() });
    await event({ k: 'goLive', playlistId: pl.id });
    const pictureCue = (await cues()).find((c) => c.itemId === 'picture')!.index;

    const o = (await json<OutputRec[]>(a.get('settings/outputs'))).find((x) => x.kind !== 'stage')!;
    const at = (out: string) => out.replace(/localhost:\d+/, `localhost:${PORT}`);
    const open = async () => {
      const page = await screens.newPage();
      await page.setViewportSize({ width: 960, height: 540 });
      await page.goto(
        at(
          `http://out${o.hostIndex}.localhost:0/?output=${encodeURIComponent(o.id)}&token=${encodeURIComponent(o.token!)}&test=1&renderer=2d`,
        ),
      );
      await waitCacheReady(page);
      return page;
    };
    let screen = await open();
    const shows = async (cue: number, name: string) => {
      await go(cue);
      await expect.poll(() => shownSlideCue(screen), { timeout: 20_000 }).toBe(cue);
      await screen.waitForTimeout(1200);
      return screen.screenshot({ path: `${OUT}/${name}.png` });
    };
    const before = await shows(0, 'before');
    const after = await shows(1, 'before-2');
    expect(before.equals(after), 'the two slides differ on the screen').toBe(false);
    let page = await operator(booth);

    // Everything the service shows is changed or deleted.
    const now = await json<Presentation>(a.get(`presentations/${song.id}`));
    words(now, 0).text = 'For next Sunday';
    await json(a.put(`presentations/${song.id}`, { data: now }));
    const looks = await json<Look[]>(a.get('settings/looks'));
    const red = { r: 255, g: 0, b: 0, a: 1 };
    const changed = looks.map((l) => ({
      ...l,
      clearColor: red,
      layers: { ...l.layers, background: { ...l.layers.background, visible: false } },
    }));
    const put = await a.put('settings/looks', { data: changed });
    expect(put.ok(), await put.text()).toBe(true);
    expect((await a.put(`media/${clip.id}/trim`, { data: { trim: { startMs: 0, endMs: 500 } } })).ok()).toBe(
      true,
    );
    expect((await a.delete(`media/${picture.id}?force=1`)).status()).toBe(204);
    expect((await a.delete(`playlists/${pl.id}`)).status()).toBe(204);
    expect((await shows(0, 'edited')).equals(before)).toBe(true);

    // A PowerPoint sent meanwhile is ready before the service ends.
    const file = `${OUT}/Arrived.pptx`;
    const box = { x: 914_400, y: 914_400, cx: 6_000_000, cy: 900_000 };
    const shapes = sp({ id: 2, ...box, txBody: body(para(run('Arrived during the service'))) });
    writeFileSync(file, zipParts(buildDeck({ slides: [{ shapes }] })));
    const arrived = await importPptx(a, file);
    expect((await json<{ mode: string }>(a.get('live/summary'))).mode).toBe('live');
    expect(
      (await json<Presentation>(a.get(`presentations/${arrived.result!.presentationId}`))).sections.length,
    ).toBe(1);

    // A word fixed live, in a slide the edit did not touch.
    const slide = now.sections[1]!.slides[0]!;
    await event({
      k: 'slide.editText',
      presentationId: song.id,
      slideId: slide.id,
      objectId: words(now, 1).id,
      text: 'Fixed while live',
    });

    // The screen, the hub and the operator's page start again: still the versions of the Go live.
    await screen.close();
    hub.kill();
    await hub.start();
    screen = await open();
    await page.close();
    page = await operator(booth);
    expect((await shows(0, 'restarted')).equals(before)).toBe(true);
    await go(pictureCue);
    await expect
      .poll(async () => (await json<{ state: { live?: number } }>(a.get('live'))).state.live)
      .toBe(pictureCue);

    // The looks page says so, and gives them to the service when asked.
    await page.evaluate(() => {
      location.hash = '#/settings/looks';
    });
    await expect(page.locator('[data-live-looks]')).toContainText('is live with the looks it began with');
    await page.getByRole('button', { name: 'Show the saved looks now' }).click();
    await expect(page.locator('[data-live-looks]')).toContainText('It keeps its looks');
    await go(0);
    await expect
      .poll(async () => (await screen.screenshot({ path: `${OUT}/looks.png` })).equals(before), {
        timeout: 20_000,
      })
      .toBe(false);

    await event({ k: 'endService', at: Date.now() });
    const texts = async () => {
      const p = await json<Presentation>(a.get(`presentations/${song.id}`));
      return [words(p, 0).text, words(p, 1).text];
    };
    await expect.poll(texts, { timeout: 15_000 }).toEqual(['For next Sunday', 'Fixed while live']);
  } finally {
    hub.kill();
  }
});
