import { type APIRequestContext, expect, test } from '@playwright/test';
import type { HeaderItem, Playlist, ServicePart } from '../packages/domain/src/index.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { apiIn, openBooth } from './roomshelpers.ts';
import {
  boothLive,
  CUE,
  choose,
  desk,
  deskGot,
  go,
  live,
  liveRow,
  openStage,
  plugInDesk,
  ran,
  STAGE_COLORS,
  send,
  setUpChurch,
  shot,
  stageColor,
  sunday,
} from './triggerhelpers.ts';

/*
 * Sections (design/47) as a church has them: set up once, put into a playlist, and run by the first slide under their
 * heading, from the booth's own buttons to the pretend lighting desk and the stage screen. SHOTS=<folder> keeps pictures.
 */
const PORT = portOf('sections');
test.use({ viewport: { width: 1440, height: 900 } });

let hub: HubProcess;
let api: APIRequestContext;
test.beforeEach(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  api = await apiIn(PORT);
});
test.afterEach(async () => {
  await api?.dispose();
  hub?.kill();
});
const parts = () => json<ServicePart[]>(api.get('settings/serviceParts'));
const playlist = (id: string) => json<Playlist>(api.get(`playlists/${id}`));

test('set up once in the settings, then a heading in a playlist does it, with its own time', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await setUpChurch(api);
  await plugInDesk(context);
  await openBooth(page, PORT);
  await page.evaluate(() => {
    location.hash = '#/settings/sections';
  });

  // The five of every church are there before anybody has set one up.
  const card = (name: string) => page.locator('[data-service-part]').and(page.getByRole('group', { name }));
  await expect(page.locator('[data-service-part]')).toHaveCount(5);
  await expect(card('Sermon')).toContainText('By itself it clears the background.');
  await choose(card('Worship'), page, 'Lights', 'Worship');
  await choose(card('Worship'), page, 'Stage layout', 'Lyrics and chords');
  await choose(card('Worship'), page, 'Stage timer', 'Counts down');
  await expect(card('Worship').getByLabel('Minutes')).toHaveValue('20');
  // One of their own, under a name of theirs.
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  await card('New section').getByLabel('Name', { exact: true }).fill('Baptism');
  await choose(card('Baptism'), page, 'Lights', 'House lights');
  await shot(page, 'settings-sections');
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect
    .poll(async () => (await parts())?.map((p) => [p.name, p.presetId, p.stageLookId, p.minutes]))
    .toEqual([
      ['Pre-service', undefined, undefined, undefined],
      ['Worship', 'worship', 'stage-worship', 20],
      ['Announcements', undefined, undefined, undefined],
      ['Sermon', undefined, undefined, undefined],
      ['Post-service', undefined, undefined, undefined],
      ['Baptism', 'house', undefined, undefined],
    ]);

  // Into a playlist from its Add menu.
  const plan = await json<Playlist>(api.post('playlists', { data: { name: 'Evening', items: [] } }));
  await page.evaluate((id) => {
    location.hash = `#/playlists/${id}`;
  }, plan.id);
  await page.getByRole('button', { name: 'Add to playlist' }).first().click();
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Worship' }).click();
  await expect
    .poll(async () => (await playlist(plan.id)).items.map((it) => it.kind === 'header' && it.part?.typeId))
    .toEqual(['part-worship']);
  const heading = page.locator('[data-playlist-item]').first();
  await expect(heading.locator('[data-section-does]')).toHaveText(
    'Lights: Worship · Stage: Lyrics and chords · 20 min',
  );

  // Shorter tonight, and without a stage layout; the lights stay as in the settings.
  await heading.click();
  const options = page.locator('.prop-section', { has: page.getByLabel('Section', { exact: true }) });
  if (!(await options.isVisible())) await page.getByRole('button', { name: 'Item options' }).click();
  await choose(options, page, 'Stage timer', 'Its own time');
  await options.getByLabel('Minutes').fill('12');
  await options.getByLabel('Minutes').press('Enter');
  await choose(options, page, 'Stage layout', 'No change');
  await expect(heading.locator('[data-section-does]')).toHaveText('Lights: Worship · 12 min');
  await shot(page, 'playlist-section');
  await expect
    .poll(async () => ((await playlist(plan.id)).items[0] as HeaderItem).part)
    .toEqual({ typeId: 'part-worship', stageLookId: null, minutes: 12 });
  expect(await desk(page)).toEqual([]);
});

test('a service with sections: each once, with its first slide, on the desk and on the stage', async ({
  context,
}) => {
  test.setTimeout(180_000);
  await setUpChurch(api, (own) => own);
  const plan = await sunday(api);
  const booth = await boothLive(context, PORT);
  await send(api, { k: 'goLive', playlistId: plan.id });
  const stage = await openStage(context, api, PORT);
  await booth.bringToFront();
  const digits = stage.locator('.stage-timer');
  await expect(liveRow(booth, 'Sermon')).toBeVisible({ timeout: 20_000 });
  // Going live by itself moves no lights.
  await deskGot(booth, []);
  await shot(booth, 'live-before');

  const next = () => booth.keyboard.press('ArrowRight');
  await next();
  await deskGot(booth, ['before']);
  const own = await stageColor(stage);
  expect(own).not.toBe(STAGE_COLORS.worship);
  // The countdown to the service, from its time.
  await expect
    .poll(async () => (await live(api)).timers['h-before-timer']?.spec)
    .toEqual({
      kind: 'countdownTo',
      timeOfDay: '23:59',
    });
  expect((await live(api)).props.countdownTimerId).toBe('h-before-timer');

  await next();
  await deskGot(booth, ['before']);
  await next();
  await deskGot(booth, ['before', 'worship']);
  await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.worship);
  await expect(digits).toHaveText(/^\s*(20:00|19:5\d)$/);
  expect((await live(api)).props.countdownTimerId).toBeUndefined();
  const head = liveRow(booth, 'Worship');
  await expect(head.locator('[data-ran]')).toHaveText(/^Ran \d/);
  await shot(booth, 'live-worship');
  await shot(stage, 'stage-worship');

  // Its other slides, and its second song, are the same section.
  await next();
  await next();
  await next();
  expect((await live(api)).live).toBe(CUE.grace2);
  await deskGot(booth, ['before', 'worship']);
  expect(await ran(api)).toEqual({ 'h-before': 1, 'h-worship': 1 });

  // A section with no lights and no layout leaves both as they are; the timer goes with its section.
  await next();
  await deskGot(booth, ['before', 'worship']);
  await expect(digits).toHaveCount(0);
  expect(await stageColor(stage)).toBe(STAGE_COLORS.worship);

  await next();
  await deskGot(booth, ['before', 'worship', 'talk']);
  await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.talk);
  await expect(digits).toHaveText(/^\s*(35:00|34:5\d)$/);
  await shot(stage, 'stage-talk');

  // The same section again, with what the playlist says of it here.
  await next();
  await next();
  await next();
  await deskGot(booth, ['before', 'worship', 'talk', 'response']);
  await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.worship);
  await expect(digits).toHaveText(/^\s*(10:00|9:5\d)$/);
  await next();
  await deskGot(booth, ['before', 'worship', 'talk', 'response', 'house']);

  // The end gives the stage its own layout back, and sends nothing.
  await send(api, { k: 'endService' });
  await expect.poll(() => stageColor(stage)).toBe(own);
  await deskGot(booth, ['before', 'worship', 'talk', 'response', 'house']);
});

test('going back and jumping: the scene of where you are, and the timer goes on', async ({ context }) => {
  test.setTimeout(150_000);
  await setUpChurch(api, (own) => own);
  const plan = await sunday(api);
  const booth = await boothLive(context, PORT);
  const stage = await openStage(context, api, PORT);
  await booth.bringToFront();
  await send(api, { k: 'goLive', playlistId: plan.id });
  await expect(liveRow(booth, 'Sermon')).toBeVisible({ timeout: 20_000 });

  // Straight to the middle of the sermon: its section begins there, and nothing of what was jumped over.
  await go(api, CUE.talk2);
  await deskGot(booth, ['talk']);
  await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.talk);
  const started = (await live(api)).ran!.by['h-talk']!.at;

  // One slide back within it is nothing; back into the worship is its scene and layout.
  await booth.keyboard.press('ArrowLeft');
  await deskGot(booth, ['talk']);
  await go(api, CUE.grace);
  await deskGot(booth, ['talk', 'worship']);
  await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.worship);

  // And on again: the scene is sent again, and the timer has gone on from when it began.
  await go(api, CUE.talk);
  await deskGot(booth, ['talk', 'worship', 'talk']);
  expect((await live(api)).ran!.by['h-talk']!.at).toBe(started);
  expect(await ran(api)).toEqual({ 'h-talk': 2, 'h-worship': 1 });

  // By hand, from the heading: the lights are sent again, and the timer begins anew.
  const grid = booth.locator('[data-section-ran]').filter({ hasText: /^Ran/ });
  await expect(grid.first()).toBeVisible();
  await liveRow(booth, 'Sermon').click({ button: 'right' });
  await booth.getByRole('menuitem', { name: 'Run again' }).click();
  await deskGot(booth, ['talk', 'worship', 'talk', 'talk']);
  expect((await live(api)).ran!.by['h-talk']!.at).toBeGreaterThan(started);

  // One that has not run yet, before its time.
  await liveRow(booth, 'Post-service').click({ button: 'right' });
  await booth.getByRole('menuitem', { name: 'Run now' }).click();
  await deskGot(booth, ['talk', 'worship', 'talk', 'talk', 'house']);
  expect((await live(api)).live).toBe(CUE.talk);
});

test('changed while the service runs: this service goes on as it began, the next one is new', async ({
  context,
}) => {
  test.setTimeout(120_000);
  await setUpChurch(api, (own) => own);
  const plan = await sunday(api);
  const booth = await boothLive(context, PORT);
  await send(api, { k: 'goLive', playlistId: plan.id });
  await expect(liveRow(booth, 'Sermon')).toBeVisible({ timeout: 20_000 });
  await go(api, CUE.welcome);
  await deskGot(booth, ['before']);
  await json(
    api.put('settings/serviceParts', {
      data: (await parts()).map((p) => (p.id === 'part-worship' ? { ...p, presetId: 'house' } : p)),
    }),
  );
  await go(api, CUE.praise);
  await deskGot(booth, ['before', 'worship']);
  await send(api, { k: 'endService' });
  await send(api, { k: 'goLive', playlistId: plan.id });
  await go(api, CUE.praise);
  await deskGot(booth, ['before', 'worship', 'house']);
});

test('a stage screen that keeps its own layout', async ({ page, context }) => {
  test.setTimeout(120_000);
  await setUpChurch(api, (own) => own);
  const plan = await sunday(api);
  await openBooth(page, PORT);
  await page.evaluate(() => {
    location.hash = '#/settings/outputs';
  });
  await page.getByRole('button', { name: /^Stage Stage/ }).click();
  await page
    .getByRole('checkbox', { name: 'Keeps this look when a section has a stage layout' })
    .first()
    .check();
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect
    .poll(async () =>
      (await json<{ kind: string; ownLayout?: true }[]>(api.get('settings/outputs')))
        .filter((o) => o.kind === 'stage')
        .map((o) => o.ownLayout),
    )
    .toEqual([true]);
  const stage = await openStage(context, api, PORT);
  const own = await stageColor(stage);
  await send(api, { k: 'goLive', playlistId: plan.id });
  await go(api, CUE.praise);
  // It has the section's timer all the same.
  await expect(stage.locator('.stage-timer')).toHaveText(/^\s*(20:00|19:5\d)$/, { timeout: 15_000 });
  expect(await stageColor(stage)).toBe(own);
});
