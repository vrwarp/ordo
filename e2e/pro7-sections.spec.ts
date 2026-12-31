import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { Playlist, ServicePart } from '../packages/domain/src/index.ts';
import { type Pro7Doc, pro7Settings, proPlaylist } from '../packages/importers/src/pro7-file.test-util.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { apiIn, openBooth } from './roomshelpers.ts';
import { choose, live, liveRow, plugInDesk, send, shot } from './triggerhelpers.ts';

/*
 * A church moves over from ProPresenter, where its lights, timers and music hang on the slides (design/47 §8): what ordo
 * makes of that by itself, the one question it asks, and the service that comes of it, on a desk that only takes "next
 * scene". The service is made up. SHOTS=<folder> keeps pictures.
 */
const PORT = portOf('pro7-sections');
const FILE = 'input[type=file][accept*=".proplaylist"]';
test.use({ viewport: { width: 1440, height: 900 } });

const NEXT = 72;
const doc = (title: string, slides: string[], macro?: string): Pro7Doc => ({
  id: title.toUpperCase(),
  title,
  sections: { Slides: slides },
  ...(macro ? { macro } : {}),
});
/** Two Sundays as they are there: an empty slide that only moves the lights, and the macro of a set on its first song. */
const LIGHTS = doc('Lights', [''], 'Next Lighting Scene');
const SUNDAY = (first: Pro7Doc, second: Pro7Doc) => [
  { header: 'Pre-Service' },
  doc('Welcome', ['Welcome'], 'Pre-Service'),
  { header: 'Worship 9:30' },
  LIGHTS,
  first,
  { header: 'Sermon 10:00' },
  LIGHTS,
  doc('Shepherd', ['The good shepherd', 'He knows us'], 'Sermon'),
  { header: 'Response Worship' },
  LIGHTS,
  second,
];
const song = (title: string, verses: string[], macro: string): Pro7Doc => ({
  ...doc(title, [], macro),
  sections: Object.fromEntries(verses.map((v, i) => [`Verse ${i + 1}`, [v]])),
});
const PRAISE = song('Praise', ['Praise him', 'All creatures'], 'Worship Set 1');
const GRACE = song('Grace', ['Amazing grace', 'How sweet the sound'], 'Worship Set 2');

let hub: HubProcess;
let api: APIRequestContext;
test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  api = await apiIn(PORT);
});
test.afterAll(async () => {
  await api?.dispose();
  hub?.kill();
});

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
const plan = async (name: string) =>
  (await json<Playlist[]>(api.get('playlists'))).find((p) => p.name === name)!;
const rows = async (name: string) =>
  (await plan(name)).items.map((it) =>
    it.kind === 'header' ? `# ${it.title}${it.part ? ' *' : ''}` : it.kind,
  );
const notes = (booth: Page) =>
  booth.evaluate(() => (window as unknown as { __desk: string[] }).__desk.map(Number));

test('trigger slides become sections, once it is said that they should', async ({ context }) => {
  test.setTimeout(180_000);
  await plugInDesk(context);
  const page = await context.newPage();
  await openBooth(page, PORT);
  // Their desk is plugged in, and MIDI turned on.
  await json(
    api.put('settings/surfaces', {
      data: { ...(await json<object>(api.get('settings/surfaces'))), midiEnabled: true },
    }),
  );
  await bring(
    page,
    'Configuration.zip',
    await pro7Settings({
      macros: {
        'Next Lighting Scene': { note: NEXT },
        'Pre-Service': { counts: 34_200 },
        'Worship Set 1': { stopsMusic: true, minutes: 20 },
        'Worship Set 2': { stopsMusic: true, minutes: 10 },
        Sermon: { clearsBackground: true, minutes: 35 },
      },
      music: {},
    }),
  );
  const card = await bring(
    page,
    'Sundays.proPlaylist',
    await proPlaylist([
      { id: 'A', name: 'December 20', items: SUNDAY(PRAISE, GRACE) },
      { id: 'B', name: 'December 27', items: SUNDAY(PRAISE, GRACE) },
    ]),
  );

  // Until then: each trigger slide is a row, and each deck is only its slides.
  expect(await rows('December 20')).toEqual([
    '# Pre-Service',
    'presentation',
    '# Worship 9:30',
    'trigger',
    'presentation',
    '# Sermon 10:00',
    'trigger',
    'presentation',
    '# Response Worship',
    'trigger',
    'presentation',
  ]);
  const decks = await json<{ title: string }[]>(api.get('presentations'));
  expect(decks.map((d) => d.title)).not.toContain('Lights');

  // The question, once for both.
  const offer = card.locator('[data-import-sections]');
  await expect(offer).toContainText('6 trigger slides are then not needed any more.');
  const part = (name: string) => offer.getByRole('group', { name, exact: true });
  await expect(part('Worship').getByLabel('Minutes')).toHaveValue('20');
  await expect(part('Response Worship').getByLabel('Minutes')).toHaveValue('10');
  await expect(part('Sermon')).toContainText('By itself it clears the background.');
  // What is not right is put right here.
  await part('Sermon').getByLabel('Minutes').fill('30');
  await part('Sermon').getByLabel('Minutes').press('Enter');
  await choose(part('Pre-service'), page, 'Lights', 'Next Lighting Scene');
  await shot(page, 'import-sections');
  await offer.getByRole('button', { name: 'Set up these sections in 2 playlists' }).click();
  for (const name of ['December 20', 'December 27'])
    await expect
      .poll(() => rows(name), { timeout: 15_000 })
      .toEqual([
        '# Pre-Service *',
        'presentation',
        '# Worship 9:30 *',
        'presentation',
        '# Sermon 10:00 *',
        'presentation',
        '# Response Worship *',
        'presentation',
      ]);
  await expect(offer).toHaveCount(0);
  const parts = await json<ServicePart[]>(api.get('settings/serviceParts'));
  expect(parts.find((p) => p.name === 'Sermon')).toMatchObject({ kind: 'sermon', minutes: 30 });

  // The next Sunday is right by itself, though its songs came the other way round.
  const next = await bring(
    page,
    'Next Sunday.proPlaylist',
    await proPlaylist([{ id: 'C', name: 'January 3', items: SUNDAY(GRACE, PRAISE) }]),
  );
  await expect(next.locator('[data-import-sections]')).toHaveCount(0);
  expect(await rows('January 3')).toEqual(await rows('December 20'));

  // Its service: a scene for each section, and the time of the section, not of the song.
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  const { id } = await plan('January 3');
  await send(api, { k: 'goLive', playlistId: id });
  await expect(liveRow(page, 'Sermon')).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, 'import-live');
  const cues = (await live(api)).cues.length;
  expect(cues).toBe(7);
  for (let i = 0; i < cues; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await live(api)).live).toBe(cues - 1);
  await expect.poll(() => notes(page)).toEqual([NEXT, NEXT, NEXT, NEXT]);
  const s = await live(api);
  const headers = s.resolved!.playlist.items.filter((it) => it.kind === 'header');
  const minutes = headers.map((h) =>
    (h.actions ?? []).flatMap((a) => (a.do === 'stageTimer' ? a.lengthMs / 60_000 : [])),
  );
  expect(minutes).toEqual([[], [20], [30], [10]]);
});
