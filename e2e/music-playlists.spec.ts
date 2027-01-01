import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { LiveState, MusicPlaylist } from '../packages/domain/src/index.ts';
import { json, type OutputRec } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { closeContextsAfterEach } from './contexts.ts';

closeContextsAfterEach(test);

/**
 * Music playlists (design/41), journey by journey as a volunteer has them: made in the Library, changed, put into the
 * plan, and used in a service. The sound is the real one: what plays is read off the audio output's own elements, and at
 * no point may two songs play at once.
 */
const PORT = portOf('music-playlists');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;
const OUT = 'test-results/music-playlists';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

type Item = {
  id: string;
  kind: string;
  title?: string;
  musicId?: string;
  audioMediaId?: string;
  musicCarries?: true;
  part?: string;
  defaultSlideMs?: number;
  countdownTimer?: { kind: string; timeOfDay: string };
  entries?: { id: string; mediaId?: string }[];
};

let hub: HubProcess;
const media: Record<string, string> = {};

test.beforeAll(() => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  // Four songs, told apart by their pitch; the first is over soon.
  for (const [i, [name, s]] of (
    [
      ['Silent Night', 8],
      ['Joy to the World', 90],
      ['O Holy Night', 90],
      ['Away in a Manger', 90],
    ] as const
  ).entries())
    ff('-f', 'lavfi', '-i', `sine=frequency=${220 + 110 * i}:duration=${s}`, `${OUT}/${name}.mp3`);
  ff('-f', 'lavfi', '-i', 'color=c=darkgreen:s=640x360', '-frames:v', '1', `${OUT}/Welcome.png`);
  ff('-f', 'lavfi', '-i', 'color=c=navy:s=640x360', '-frames:v', '1', `${OUT}/Thank you.png`);
  ff(
    ...[
      '-f',
      'lavfi',
      '-i',
      'color=c=maroon:s=640x360:r=25:d=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:duration=6',
    ],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', `${OUT}/Camp video.mp4`],
  );
});
test.afterAll(() => hub?.kill());

const get = <T>(page: Page, path: string) => json<T>(page.request.get(`${api}/${path}`));
const music = (page: Page) => get<MusicPlaylist[]>(page, 'settings/music');
const state = async (page: Page) => (await get<{ state: LiveState }>(page, 'live')).state;
const songNames = async (page: Page, at = 0) => {
  const names = Object.fromEntries(Object.entries(media).map(([n, id]) => [id, n]));
  return (await music(page))[at]!.songs.map((s) => names[s.mediaId]);
};

async function signIn(page: Page, hash: string): Promise<void> {
  await page.goto(`${op}/${hash}`);
  const pin = page.locator('input.pin');
  await pin.fill('246810');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(pin).toBeHidden({ timeout: 20_000 });
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
}

async function upload(page: Page, name: string, mimeType: string): Promise<void> {
  const file = { name, mimeType, buffer: readFileSync(`${OUT}/${name}`) };
  const r = await page.request.post(`${api}/media`, { multipart: { file, isBackground: 'false' } });
  expect(r.ok(), await r.text()).toBe(true);
  const m = [await r.json()].flat()[0] as { id: string };
  media[name.replace(/\.\w+$/, '')] = m.id;
}

const ready = (page: Page) =>
  expect
    .poll(
      async () => (await get<{ state: string }[]>(page, 'media')).filter((m) => m.state !== 'ready').length,
      {
        timeout: 60_000,
      },
    )
    .toBe(0);

/** SHOTS=<folder> keeps pictures. */
async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

test('make a music playlist, and change it', async ({ page }) => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  await signIn(page, '#/library/music');
  for (const n of ['O Holy Night', 'Away in a Manger']) await upload(page, `${n}.mp3`, 'audio/mpeg');
  await upload(page, 'Welcome.png', 'image/png');
  await upload(page, 'Thank you.png', 'image/png');
  await upload(page, 'Camp video.mp4', 'video/mp4');

  await page.getByRole('button', { name: 'New music playlist' }).click();
  const name = page.getByLabel('Music playlist name');
  await name.fill('Pre & Post Christmas');
  await name.press('Tab');

  // Files from the computer are uploaded and added in one step.
  const songs = page.getByRole('list', { name: 'Songs' }).getByRole('listitem');
  await page
    .locator('[data-music-files] input[type=file]')
    .setInputFiles([`${OUT}/Silent Night.mp3`, `${OUT}/Joy to the World.mp3`]);
  await expect(songs).toHaveCount(2, { timeout: 30_000 });
  for (const m of await get<{ id: string; name: string }[]>(page, 'media'))
    media[m.name.replace(/\.\w+$/, '')] = m.id;
  // And what is in Media already is added from the list.
  await page.getByRole('button', { name: /^Add O Holy Night/ }).click();
  await page.getByLabel('Search sound files').fill('manger');
  await page.getByRole('button', { name: /^Add Away in a Manger/ }).click();
  await expect
    .poll(() => songNames(page))
    .toEqual(['Silent Night', 'Joy to the World', 'O Holy Night', 'Away in a Manger']);
  await ready(page);
  await expect(page.locator('[data-music-lists]')).toContainText('4 songs · 04:38');

  // The order, by dragging and by the menu.
  const box = async (i: number) => (await songs.nth(i).locator('.sort-handle').boundingBox())!;
  const [from, to] = [await box(3), await box(0)];
  await page.mouse.move(from.x + 5, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + to.height, { steps: 8 });
  await page.mouse.move(to.x + 5, to.y + 2, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => songNames(page))
    .toEqual(['Away in a Manger', 'Silent Night', 'Joy to the World', 'O Holy Night']);
  await songs.nth(0).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await expect.poll(async () => (await songNames(page))[0]).toBe('Silent Night');

  // Taken out, the file stays in Media.
  await page.getByRole('button', { name: /^Take out Away in a Manger/ }).click();
  await expect.poll(() => songNames(page)).toEqual(['Silent Night', 'Joy to the World', 'O Holy Night']);
  expect((await get<{ id: string }[]>(page, 'media')).some((m) => m.id === media['Away in a Manger'])).toBe(
    true,
  );

  const shuffle = page.getByRole('checkbox', { name: 'Shuffle' });
  await shuffle.click();
  await expect.poll(async () => (await music(page))[0]!.shuffle).toBe(true);
  await shuffle.click();
  await expect.poll(async () => (await music(page))[0]!.shuffle).toBeUndefined();

  // A copy to make another from, and away again.
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(name).toHaveValue('Pre & Post Christmas (copy)');
  await expect.poll(async () => (await music(page)).length).toBe(2);
  await page.getByRole('button', { name: 'Delete…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect.poll(async () => (await music(page)).map((l) => l.name)).toEqual(['Pre & Post Christmas']);

  // An earlier version comes back.
  await page.getByRole('button', { name: 'History…' }).click();
  await expect(page.getByRole('dialog')).toContainText('Music playlists');
});

let planId = '';
const items = async (page: Page) => (await get<{ items: Item[] }>(page, `playlists/${planId}`)).items;

test('the panel of a sound or video file in Media shows all of its volume, at its own width and its least', async ({
  browser,
}) => {
  const touch = { hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 } };
  for (const size of [
    { viewport: { width: 1440, height: 900 } },
    { viewport: { width: 1280, height: 720 } },
    touch,
  ]) {
    const context = await browser.newContext(size);
    const page = await context.newPage();
    await signIn(page, '#/library/media');
    const props = page.locator('.media-props');
    const rights = (sel: string) =>
      props.locator(sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
    const fits = async () => {
      const edge = (await props.boundingBox())!;
      for (const right of await rights('.num-field > *, .prop-row button'))
        expect(right).toBeLessThan(edge.x + edge.width - 8);
      expect(
        await page
          .locator('.pl-pane-scroll:has(.media-props)')
          .evaluate((e) => e.scrollWidth - e.clientWidth),
      ).toBe(0);
    };
    for (const name of ['Silent Night', 'Camp video']) {
      await page.getByText(name, { exact: true }).first().click();
      await expect(props.getByText('dB', { exact: true })).toBeVisible();
      await fits();
    }
    const { x, y } = (await props.boundingBox())!;
    await page.mouse.move(x - 2, y + 40);
    await page.mouse.down();
    await page.mouse.move(x + 200, y + 40, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await props.boundingBox())!.width).toBeLessThan(280);
    await fits();
    await context.close();
  }
});

test('put Pre-service and Post-service into the plan', async ({ page }) => {
  const plan = await (async () => {
    await page.goto(op);
    await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } });
    const deck = await json<{ id: string }>(
      page.request.post(`${api}/presentations`, {
        data: {
          title: 'Worship',
          kind: 'slides',
          sections: [{ id: 's', label: 'S', short: 'S', slides: [{ id: 'w1', objects: [] }] }],
        },
      }),
    );
    return json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: {
          name: 'Christmas Sunday',
          serviceDate: '2030-12-22',
          serviceTime: '10:00',
          items: [
            { id: 'worship', kind: 'presentation', presentationId: deck.id },
            { id: 'sermon', kind: 'presentation', presentationId: deck.id },
          ],
        },
      }),
    );
  })();
  planId = plan.id;
  await signIn(page, `#/playlists/${planId}`);
  const row = (id: string) => page.locator(`[data-playlist-item="${id}"]`);
  await expect(row('worship')).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-add-to-playlist]').click();
  await page.getByRole('button', { name: 'Add Pre-service' }).click();
  // Ready made: first in the plan, with the only music playlist and the countdown to the service.
  const [list] = await music(page);
  await expect
    .poll(async () => (await items(page))[0])
    .toMatchObject({
      title: 'Pre-service',
      part: 'before',
      musicId: list!.id,
      countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00' },
    });
  const settings = page.locator('[data-loop-settings]');
  await expect(settings.getByLabel('Background music')).toContainText('Pre & Post Christmas · 3 songs');

  // The announcements go into it from the media.
  await page.locator('[data-add-to-playlist]').click();
  await page.getByRole('tab', { name: 'Media', exact: true }).click();
  for (const n of ['Welcome', 'Camp video', 'Thank you'])
    await page.locator('.add-items').getByText(n, { exact: false }).first().dblclick();
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => (await items(page))[0]!.entries?.map((e) => e.mediaId))
    .toEqual([media.Welcome, media['Camp video'], media['Thank you']]);

  await page.locator('[data-add-to-playlist]').click();
  await page.getByRole('button', { name: 'Add Post-service' }).click();
  await expect
    .poll(async () => (await items(page)).at(-1))
    .toMatchObject({ title: 'Post-service', part: 'after' });
  await page.locator('[data-add-to-playlist]').click();
  await page.getByRole('tab', { name: 'Media', exact: true }).click();
  await page.locator('.add-items').getByText('Thank you', { exact: false }).first().dblclick();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await items(page)).at(-1)!.entries?.length).toBe(1);

  // The music is chosen: none, one song over and over, or the playlist.
  const post = (await items(page)).at(-1)!;
  await row(post.id).click();
  const choose = async (label: RegExp) => {
    await settings.getByLabel('Background music').click();
    await page.getByRole('option', { name: label }).click();
  };
  await choose(/Only “Joy to the World/);
  await expect
    .poll(async () => (await items(page)).at(-1))
    .toMatchObject({ audioMediaId: media['Joy to the World'] });
  expect((await items(page)).at(-1)!.musicId).toBeUndefined();
  await choose(/Pre & Post Christmas/);
  await expect.poll(async () => (await items(page)).at(-1)!.musicId).toBe(list!.id);

  // It carries on through the next item only where that is chosen.
  await row((await items(page))[0]!.id).click();
  await settings.getByRole('checkbox', { name: 'The music carries on through the next item' }).click();
  await expect.poll(async () => (await items(page))[0]!.musicCarries).toBe(true);
  // Long, so that the next test changes the slides itself.
  const each = settings.getByLabel('Seconds for each slide');
  await each.fill('300');
  await each.press('Tab');
  await expect.poll(async () => (await items(page))[0]!.defaultSlideMs).toBe(300_000);
});

type Sound = { key: string; at: number; gain: number };
/** What the sound output plays now: the songs whose elements run, fading or not. */
const elements = (page: Page): Promise<Sound[]> =>
  page.evaluate(() => {
    type Host = {
      slots: { key: string; el: HTMLMediaElement }[];
      engine?: { sources: Map<number, { el: HTMLMediaElement; gain?: GainNode }> };
    };
    const host = (window as unknown as { __ordo: { host: Host } }).__ordo.host;
    return host.slots
      .filter((s) => s.key.startsWith('au|') && !s.el.paused && !s.el.ended)
      .map((s) => ({
        key: s.key,
        at: s.el.currentTime,
        gain: [...(host.engine?.sources.values() ?? [])].find((x) => x.el === s.el)?.gain?.gain.value ?? 0,
      }));
  });
/** The songs that play and do not fade: one at most, ever. */
const sounds = async (page: Page): Promise<Sound[]> => {
  const was = await elements(page);
  await page.waitForTimeout(200);
  const now = await elements(page);
  const steady = now.filter((s) => s.gain > 0 && s.gain >= (was.find((w) => w.key === s.key)?.gain ?? 0));
  expect(steady.length).toBeLessThan(2);
  return steady;
};
const openOutput = async (page: Page, ctx: BrowserContext, pick: (o: OutputRec) => boolean) => {
  const o = (await get<OutputRec[]>(page, 'settings/outputs')).find(pick)!;
  const host = o.kind === 'stage' ? 'stage' : `out${o.hostIndex}`;
  const w = await ctx.newPage();
  await w.goto(
    `http://${host}.localhost:${PORT}/?output=${encodeURIComponent(o.id)}&token=${encodeURIComponent(o.token ?? '')}&test=1&renderer=2d`,
  );
  return w;
};
const send = async (page: Page, event: { k: string } & Record<string, unknown>) => {
  const at = event.k === 'goLive' ? {} : { at: Date.now() };
  const r = await page.request.post(`${api}/live/events`, {
    data: { id: `mp-${Date.now()}-${Math.random()}`, event: { ...at, ...event } },
  });
  expect(r.ok(), await r.text()).toBe(true);
};

test('the music through a service', async ({ page, context }) => {
  test.setTimeout(240_000);
  await signIn(page, '#/live');
  const sound = await openOutput(page, context, (o) => !!o.audioMaster);
  const stage = await openOutput(page, context, (o) => o.kind === 'stage');
  await page.bringToFront();
  await send(page, { k: 'goLive', playlistId: planId });
  await send(page, { k: 'go', cueIndex: 0 });
  const strip = page.getByRole('region', { name: 'Music' });
  const song = strip.locator('[data-music-song]');
  const next = strip.locator('[data-music-next]');
  const playing = async () => (await sounds(sound)).length;

  // The song, its time left and what comes next.
  await expect(song).toContainText('Silent Night');
  await expect(next).toContainText('Joy to the World');
  await expect(strip.locator('[data-music-left]')).toHaveText(/^-00:0\d$/);
  await expect.poll(playing, { timeout: 20_000 }).toBe(1);
  await expect(stage.locator('body')).toContainText('Service starting soon');

  // It ends by itself and leads to the next one; another announcement does not touch it.
  await expect(song).toContainText('Joy to the World', { timeout: 15_000 });
  await expect.poll(playing).toBe(1);
  const before = (await state(page)).audio.content!;
  await send(page, { k: 'go', cueIndex: 2 });
  expect((await state(page)).audio.content).toMatchObject({
    mediaId: before.mediaId,
    startedAt: before.startedAt,
  });

  // A video with sound has the room to itself, and then the music goes on from where it was.
  await send(page, { k: 'go', cueIndex: 1 });
  await expect(strip).toContainText('waits for the video');
  await expect.poll(async () => (await sounds(sound)).length).toBe(0);
  const at = (await state(page)).audio.content!.positionMs;
  await expect(strip).not.toContainText('waits for the video', { timeout: 15_000 });
  await expect.poll(playing).toBe(1);
  expect((await sounds(sound))[0]!.at * 1000).toBeGreaterThan(at - 500);

  // Next song, faded out, and on again.
  await strip.getByRole('button', { name: 'Next song' }).click();
  await expect(song).toContainText('O Holy Night');
  await strip.getByRole('button', { name: 'Fade out music' }).click();
  await expect(song).toHaveText('Music is off');
  await expect.poll(playing, { timeout: 8000 }).toBe(0);
  await strip.getByRole('button', { name: 'Play music' }).click();
  await expect(song).toContainText('O Holy Night');
  await expect.poll(playing).toBe(1);

  // The last song leads to the first.
  for (const n of ['Silent Night', 'Joy to the World']) {
    await strip.getByRole('button', { name: 'Next song' }).click();
    await expect(song).toContainText(n);
  }

  // It carries on through the next item, and no further.
  await send(page, { k: 'nextItem' });
  await expect(song).toContainText('Joy to the World');
  await page.waitForTimeout(1000);
  expect(await playing()).toBe(1);
  await send(page, { k: 'nextItem' });
  await expect(strip).toBeHidden();
  const left = (await state(page)).music!;
  await expect.poll(playing, { timeout: 8000 }).toBe(0);

  // Going back brings the song back where it was.
  await send(page, { k: 'go', cueIndex: 0 });
  await expect(song).toContainText('Joy to the World');
  await expect.poll(playing).toBe(1);
  expect((await sounds(sound))[0]!.at * 1000).toBeGreaterThan(Object.values(left)[0]!.positionMs - 500);

  // A page that is loaded again, a screen that is, and the hub itself: one song, going on.
  await send(page, { k: 'go', cueIndex: 0 });
  const was = (await state(page)).audio.content!;
  await page.reload();
  await expect(song).toContainText('Joy to the World', { timeout: 20_000 });
  expect(await playing()).toBe(1);
  await sound.reload();
  await expect.poll(playing, { timeout: 20_000 }).toBe(1);
  hub.kill();
  await page.waitForTimeout(1500);
  expect(await playing()).toBe(1);
  await hub.start();
  await expect
    .poll(async () => (await state(page)).audio.content?.mediaId, { timeout: 20_000 })
    .toBe(was.mediaId);
  await page.waitForTimeout(3000);
  expect(await playing()).toBe(1);

  // After the service: the same songs over one slide, and nothing is about to start.
  const cues = (await state(page)).cues.length;
  await send(page, { k: 'go', cueIndex: cues - 1 });
  await expect(song).toContainText('Silent Night');
  await expect.poll(playing, { timeout: 8000 }).toBe(1);
  await expect(stage.locator('body')).not.toContainText('Service starting soon');
  await send(page, { k: 'endService' });
  await expect.poll(playing, { timeout: 8000 }).toBe(0);
  await expect(strip).toBeHidden();
});

test('a trigger starts the music, and the item after the video fades it out', async ({ page, context }) => {
  test.setTimeout(180_000);
  const post = (path: string, data: object) =>
    json<{ id: string }>(page.request.post(`${api}/${path}`, { data }));
  await signIn(page, '#/library/music');
  const [list] = await music(page);
  const deck = await post('presentations', {
    title: 'Communion',
    kind: 'slides',
    sections: [
      {
        id: 's',
        label: 'S',
        short: 'S',
        slides: ['one'].map((id) => ({ id, objects: [], backgroundMediaId: media.Welcome })),
      },
    ],
  });
  const plan = await post('playlists', {
    name: 'Communion Sunday',
    items: [
      { id: 'deck', kind: 'presentation', presentationId: deck.id },
      { id: 'play', kind: 'trigger', title: 'Communion music', actions: [] },
      { id: 'video', kind: 'media', mediaId: media['Camp video'], onEnd: 'hold' },
      { id: 'after', kind: 'media', mediaId: media.Welcome },
      { id: 'fade', kind: 'trigger', title: '', actions: [{ do: 'music' }] },
      { id: 'end', kind: 'media', mediaId: media['Thank you'] },
    ],
  });

  // Chosen in the plan: the trigger row starts it.
  await page.evaluate((id) => {
    location.hash = `#/playlists/${id}`;
  }, plan.id);
  const trigger = page.locator('[data-playlist-item="play"]');
  await trigger.click({ timeout: 20_000 });
  const settings = page.locator('[data-trigger-settings]');
  if (!(await settings.isVisible())) await page.getByRole('button', { name: 'Item options' }).click();
  await settings.getByLabel('Add an action').click();
  await page.getByRole('option', { name: 'Play music' }).click();
  await expect(trigger).toContainText('Music: Pre & Post Christmas');
  await shot(page, 'trigger');
  type Row = { id: string; actions?: object[]; trigger?: object[] };
  const items = async () => (await get<{ items: Row[] }>(page, `playlists/${plan.id}`)).items;
  await expect
    .poll(async () => (await items()).find((x) => x.id === 'play')?.actions)
    .toEqual([{ do: 'music', play: list!.id }]);

  // And the last item fades it out as it starts, without a stop of its own.
  const row = page.locator('[data-playlist-item="end"]');
  await page.locator('[data-playlist-item="fade"]').click();
  await settings.getByRole('button', { name: 'Do it as the next item starts' }).click();
  await expect(row).toContainText('Fades out the music');
  await expect
    .poll(async () => (await items()).map((x) => [x.id, x.trigger]))
    .toEqual([
      ['deck', undefined],
      ['play', undefined],
      ['video', undefined],
      ['after', undefined],
      ['end', [{ do: 'music' }]],
    ]);
  await shot(page, 'item');
  await page.waitForTimeout(800);

  const sound = await openOutput(page, context, (o) => !!o.audioMaster);
  await page.bringToFront();
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  await send(page, { k: 'goLive', playlistId: plan.id });
  const strip = page.getByRole('region', { name: 'Music' });
  const playing = async () => (await sounds(sound)).length;
  await send(page, { k: 'go', cueIndex: 0 });
  await expect(strip).toBeHidden();
  await send(page, { k: 'go', cueIndex: 1 });
  await expect(strip).toContainText('Pre & Post Christmas');
  await expect(strip.locator('[data-music-song]')).toContainText('Silent Night');
  await expect.poll(playing, { timeout: 20_000 }).toBe(1);
  await shot(page, 'live');
  await strip.getByRole('button', { name: 'Next song' }).click();
  await expect.poll(playing).toBe(1);
  // Under a video with sound it waits, and then goes on.
  await send(page, { k: 'go', cueIndex: 2 });
  await expect(strip).toContainText('waits for the video');
  await expect.poll(playing).toBe(0);
  await send(page, { k: 'go', cueIndex: 3 });
  await expect(strip.locator('[data-music-song]')).toContainText('Joy to the World');
  await expect.poll(playing).toBe(1);
  await send(page, { k: 'go', cueIndex: 4 });
  await expect(strip).toBeHidden();
  await expect.poll(playing, { timeout: 8000 }).toBe(0);
  await send(page, { k: 'endService' });
});

test('a song that is gone is left out, and a music playlist that is gone leaves silence', async ({
  page,
}) => {
  await signIn(page, '#/library/media');
  // Deleting it says which music playlist it is in.
  await page.getByText('Silent Night', { exact: false }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Pre & Post Christmas');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect
    .poll(async () =>
      (await get<{ id: string }[]>(page, 'media')).some((m) => m.id === media['Silent Night']),
    )
    .toBe(false);
  await page.evaluate(() => {
    location.hash = '#/library/music';
  });
  await expect(page.getByRole('list', { name: 'Songs' })).toContainText('missing');
  await page.evaluate((id) => {
    location.hash = `#/playlists/${id}`;
  }, planId);
  await expect(page.locator('[data-readiness]')).toContainText('1 song of the music can’t play');

  await send(page, { k: 'goLive', playlistId: planId });
  await send(page, { k: 'go', cueIndex: 0 });
  expect((await state(page)).audio.content!.mediaId).toBe(media['Joy to the World']);
  await send(page, { k: 'endService' });

  await page.evaluate(() => {
    location.hash = '#/library/music';
  });
  await page.getByRole('button', { name: 'Delete…' }).click();
  await expect(dialog).toContainText('Christmas Sunday');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(async () => (await music(page)).length).toBe(0);
  await send(page, { k: 'goLive', playlistId: planId });
  await send(page, { k: 'go', cueIndex: 0 });
  expect((await state(page)).audio.content).toBeNull();
  await send(page, { k: 'endService' });
});
