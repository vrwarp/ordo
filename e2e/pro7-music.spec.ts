import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { LiveState, MusicPlaylist, Playlist } from '../packages/domain/src/index.ts';
import { type Pro7Doc, pro7Settings, proPlaylist } from '../packages/importers/src/pro7-file.test-util.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { apiIn, openBooth } from './roomshelpers.ts';

test.use({ viewport: { width: 1440, height: 900 } });

/*
 * Music out of ProPresenter (design/41 §6), as a church moves over: its settings with the audio bin, then a service that
 * plays the music from macros. The service is made up after a real one. SHOTS=<folder> keeps pictures of it.
 */
const PORT = portOf('pro7-music');
const OUT = 'test-results/pro7-music';
const FILE = 'input[type=file][accept*=".proplaylist"]';

const doc = (title: string, sections: Pro7Doc['sections'], macro?: string): Pro7Doc => ({
  id: title.toUpperCase(),
  title,
  sections,
  ...(macro ? { macro } : {}),
});
const SUNDAY = [
  { header: 'Before the service' },
  doc('Press once', { Slides: [''] }, 'Pre-Service'),
  doc('Winter announcements', { Slides: ['Camp in July', 'Coffee downstairs'] }),
  { header: 'Worship' },
  doc('Lights', { Slides: [''] }),
  doc('Welcome', { Slides: ['Welcome to church'] }, 'Worship Set'),
  doc('Doxology', { 'Verse 1': ['Praise God, from whom all blessings flow;'] }),
  doc('Thanks for joining', { Slides: ['See you next week'] }, 'Post-Service'),
];

let hub: HubProcess;
let api: APIRequestContext;
const tone = (name: string, hz: number) => {
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${hz}:duration=60`,
    `${OUT}/${name}`,
  ]);
  return readFileSync(`${OUT}/${name}`);
};
test.beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  hub = HubProcess.fresh(PORT);
  await hub.start();
  api = await apiIn(PORT);
});
test.afterAll(async () => {
  hub?.kill();
  await api?.dispose();
});

async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
async function bring(page: Page, name: string, bytes: Uint8Array) {
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  await page
    .locator(FILE)
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  const card = page.locator('[data-import-job]', { hasText: name });
  await expect(card.locator('.tag').first()).toHaveText('Done', { timeout: 60_000 });
  return card;
}
const music = () => json<MusicPlaylist[]>(api.get('settings/music'));
const plan = async () =>
  (await json<Playlist[]>(api.get('playlists'))).find((p) => p.name === 'December 20')!;
const live = async () => (await json<{ state: LiveState }>(api.get('live'))).state;
const event = (e: object) =>
  json(api.post('live/events', { data: { id: `e-${Date.now()}-${Math.random()}`, event: e } }));

test('the music and the loops of a ProPresenter service', async ({ page }) => {
  test.setTimeout(180_000);
  await openBooth(page, PORT);

  // The settings, with one of the two songs.
  const settings = await bring(
    page,
    'Settings.zip',
    await pro7Settings({
      macros: {
        'Pre-Service': { plays: 'Christmas', counts: 34_200 },
        'Worship Set': { stopsMusic: true },
        'Post-Service': { plays: 'Christmas' },
      },
      music: { Christmas: ['Silent Night.mp3', 'Joy to the World.mp3'] },
      files: { 'Silent Night.mp3': tone('Silent Night.mp3', 220) },
    }),
  );
  await expect(settings.locator('[data-import-music]')).toContainText('Christmas');
  const waiting = settings.locator('[data-song-files]');
  await expect(waiting).toContainText('1 song waits for its sound file');
  await expect(waiting.getByRole('listitem')).toHaveText(['Joy to the World.mp3']);
  await shot(page, '1-music-imported');

  // The Library says it too.
  await page.evaluate(() => {
    location.hash = '#/library/music';
  });
  const songs = page.getByRole('list', { name: 'Songs' }).getByRole('listitem');
  await expect(songs).toHaveCount(2);
  await expect(songs.nth(1)).toContainText('waits for its file');
  await shot(page, '2-song-waits');

  // The file is known by its name, and takes the song's place in the order.
  tone('Joy to the World.mp3', 330);
  await page.locator('[data-song-files] input[type=file]').setInputFiles(`${OUT}/Joy to the World.mp3`);
  await expect(page.locator('[data-song-files]')).toBeHidden({ timeout: 30_000 });
  await expect(songs).toHaveCount(2);
  const media = await json<{ id: string; name: string; state: string }[]>(api.get('media'));
  const names = new Map(media.map((m) => [m.id, m.name]));
  await expect
    .poll(async () => (await music())[0]!.songs.map((s) => names.get(s.mediaId)))
    .toEqual(['Silent Night', 'Joy to the World']);

  // The service: its two loops are offered, and nothing is changed before somebody says so.
  const card = await bring(
    page,
    'December.proPlaylist',
    await proPlaylist([{ id: 'PL', name: 'December 20', items: SUNDAY }]),
  );
  const offer = card.locator('[data-import-loops]');
  await expect(offer.locator('[data-loop-offer=before]')).toContainText(
    'Pre-service: “Winter announcements”, a countdown to 09:30, and the music “Christmas”. The music goes on through the next item. “Press once” is not needed any more.',
  );
  await expect(offer.locator('[data-loop-offer=after]')).toContainText('Post-service: “Thanks for joining”');
  expect((await plan()).items.some((it) => it.kind === 'loop')).toBe(false);
  // Without them the slides do what they did there.
  const acts = async (title: string) => {
    const all = await json<{ id: string; title: string }[]>(api.get('presentations'));
    const p = await json<{ sections: { slides: { onShow?: { music?: object } }[] }[] }>(
      api.get(`presentations/${all.find((x) => x.title === title)!.id}`),
    );
    return p.sections[0]!.slides[0]!.onShow?.music;
  };
  expect(await acts('Press once')).toEqual({ play: (await music())[0]!.id });
  expect(await acts('Welcome')).toEqual({ fade: true });
  await shot(page, '3-loops-offered');
  await offer.getByRole('button', { name: 'Make these 2 loops' }).click();
  await expect
    .poll(async () => (await plan()).items.map((it) => (it.kind === 'loop' ? it.title : it.kind)))
    .toEqual([
      'header',
      'Pre-service',
      'header',
      'presentation',
      'presentation',
      'presentation',
      'Post-service',
    ]);
  const [list] = await music();
  expect((await plan()).items[1]).toMatchObject({
    part: 'before',
    musicId: list!.id,
    musicCarries: true,
    countdownTimer: { kind: 'countdownTo', timeOfDay: '09:30' },
  });
  await shot(page, '4-the-playlist');

  // Imported again, they stay, and are not offered a second time.
  const again = await bring(
    page,
    'December again.proPlaylist',
    await proPlaylist([{ id: 'PL', name: 'December 20', items: SUNDAY }]),
  );
  await expect(again.locator('[data-import-loops]')).toHaveCount(0);
  expect((await plan()).items).toHaveLength(7);

  // The service: the music plays in the loop and over the lights, and is gone with the first words.
  await expect
    .poll(async () => (await json<{ state: string }[]>(api.get('media'))).every((m) => m.state === 'ready'), {
      timeout: 60_000,
    })
    .toBe(true);
  await event({ k: 'goLive', playlistId: (await plan()).id });
  await event({ k: 'go', cueIndex: 0, at: Date.now() });
  const playing = async () => names.get((await live()).audio.content?.mediaId ?? '');
  await expect.poll(playing).toBe('Silent Night');
  const next = () => json(api.post('actions', { data: { id: 'next' } }));
  await next();
  expect(await playing()).toBe('Silent Night');
  await next();
  await expect.poll(playing).toBeUndefined();
});
