import { expect, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import {
  apiIn,
  box,
  choosePlaylist,
  computer,
  endService,
  goLive,
  launch,
  onAir,
  oneScreen,
  playlist,
  roomsUp,
  shot,
  shows,
  song,
  words,
} from './roomshelpers.ts';

/*
 * Rooms (design/39 §2): the Sunday of a church with an English and a Chinese congregation in one sanctuary, a practice next door
 * and a retreat, on real pages, windows and hub processes. Each computer account is a browser context of its own.
 */

closeContextsAfterEach(test);

const event = (e: object) => ({ data: { id: `r-${Math.random()}`, event: e } });

test('a Sunday: a second room is set up; two services and a practice run side by side, and nothing of one reaches the other', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const port = portOf('rooms', 0);
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await apiIn(port);
    await oneScreen(a);
    const shared = await song(a, 'Amazing Grace', ['Amazing grace how sweet the sound', 'I once was lost']);
    const own = await song(a, 'Qi Yi En Dian', ['Qi yi en dian he deng gan tian', 'Zui ren meng en']);
    const enList = await playlist(a, 'English 9:30', [shared]);
    const zhList = await playlist(a, 'Chinese 11:15', [shared, own]);

    // ---- One room: nothing in the booth speaks of rooms. Settings has the page, which offers a second.
    const en = await computer(browser, port);
    await expect(en.page.locator('[data-this-room]')).toHaveCount(0);
    await expect(en.page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible();
    await en.page.evaluate(() => {
      location.hash = '#/settings/general';
    });
    await en.page.locator('.side').getByText('Rooms', { exact: true }).click();
    await expect(en.page.locator('[data-one-room]')).toBeVisible();
    await expect(en.page.locator('[data-room-card]')).toHaveCount(0);
    await shot(en.page, 'one-room');
    await en.page.getByRole('button', { name: 'Add a room…' }).click();
    const add = en.page.getByRole('dialog', { name: 'Add a room' });
    await add.getByLabel('Name of what you have now').fill('English');
    await add.getByLabel('Name of the new room').fill('Chinese');
    await add.getByLabel('English').check();
    await shot(en.page, 'add-room');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(en.page.locator('[data-room-card="chinese"]')).toBeVisible({ timeout: 30_000 });
    await expect(en.page.locator('[data-this-room]')).toHaveText('English');
    await roomsUp(port, ['chinese']);
    await json(a.post('rooms', { data: { name: 'Chinese practice' } }));
    await roomsUp(port, ['chinese', 'chinese-practice']);
    await expect(en.page.locator('[data-room-card]')).toHaveCount(3);
    await shot(en.page, 'rooms-page');

    // ---- S1: English runs its service.
    const zhApi = await apiIn(port, 'chinese');
    await goLive(en.page, enList);
    await onAir(en.page);
    const enScreen = await launch(en);
    await expect(en.page.locator('[data-live-room]').first()).toContainText('English');
    await go(en.page);
    await shows(enScreen, 0);
    await shot(en.page, 'english-live');

    // ---- S2: the Chinese team practises next door, with the Chinese playlist.
    const prac = await computer(browser, port, 'Chinese practice');
    await shot(prac.page, 'practice-room');
    await goLive(prac.page, zhList);
    await onAir(prac.page);
    const pracScreen = await launch(prac);
    await go(prac.page);
    await shows(pracScreen, 0);
    await go(prac.page);
    await shows(pracScreen, 1);
    await shows(enScreen, 0);
    // Muted there, and only there.
    const pracApi = await apiIn(port, 'chinese-practice');
    const muted = async (x: typeof a) =>
      (await json<{ masterDb: number }>(x.get('settings/audio'))).masterDb < -50;
    await prac.page.getByRole('button', { name: /^Mute/ }).click();
    await expect.poll(() => muted(pracApi)).toBe(true);
    expect(await muted(a)).toBe(false);
    // Words changed live in practice, in a song only the Chinese playlist has.
    const fix = await box(pracApi, own, 'Zui ren');
    expect(
      (
        await pracApi.post(
          'live/events',
          event({ k: 'slide.editText', presentationId: own, ...fix, text: 'Zui ren meng en, fixed' }),
        )
      ).ok(),
    ).toBe(true);
    // ---- S5: the shared song: a typo fixed live in English, another verse changed in the library.
    const typo = await box(a, shared, 'Amazing grace');
    expect(
      (
        await a.post(
          'live/events',
          event({ k: 'slide.editText', presentationId: shared, ...typo, text: 'Amazing Grace, how sweet' }),
        )
      ).ok(),
    ).toBe(true);
    const lib = await json<{ sections: { slides: { objects: { text?: string }[] }[] }[] }>(
      a.get(`presentations/${shared}`),
    );
    for (const s of lib.sections)
      for (const x of s.slides)
        for (const o of x.objects)
          if (o.text?.includes('I once was lost')) o.text = 'I once was lost but now';
    await json(a.put(`presentations/${shared}`, { data: lib }));
    await shows(enScreen, 0);
    await shows(pracScreen, 1);

    // Every room is listed, and what runs in it.
    await en.page.locator('[data-this-room]').click();
    const list = en.page.getByRole('dialog', { name: 'Rooms' });
    await expect(list.locator('[data-room="chinese-practice"]')).toContainText('Live: Chinese 11:15');
    await expect(list.locator('[data-room="chinese"]')).toContainText('Not live');
    await shot(en.page, 'live-now');
    await list.getByRole('button', { name: 'Close' }).last().click();

    // ---- S4: the other account of the sanctuary's computer. English is still live, and shares the equipment.
    const zh = await computer(browser, port, 'Chinese');
    await goLive(zh.page, zhList);
    const still = zh.page.getByRole('dialog', { name: 'English is still live' });
    await expect(still).toContainText('uses the same equipment as Chinese');
    await shot(zh.page, 'still-live');
    await still.getByRole('button', { name: 'End English' }).click();
    await onAir(zh.page);
    await shows(enScreen, null);
    await expect(en.page.locator('[data-live-status="idle"]').first()).toBeVisible({ timeout: 20_000 });
    // Both changes of the shared song are kept (S5).
    await expect.poll(() => words(a, shared), { timeout: 20_000 }).toContain('Amazing Grace, how sweet');
    expect(await words(a, shared)).toContain('I once was lost but now');
    // The practice was left running, and what it changed live is in the service all the same (S2).
    const zhScreen = await launch(zh);
    const live = await json<{ state: { resolved: { presentations: Record<string, unknown> } } }>(
      zhApi.get('live'),
    );
    expect(JSON.stringify(live.state.resolved.presentations[own])).toContain('Zui ren meng en, fixed');
    await go(zh.page);
    await shows(zhScreen, 0);
    await shows(pracScreen, 1);
    await shot(zh.page, 'chinese-live');

    // ---- The hub starts again in the middle: both go on where they were.
    hub.kill();
    await hub.start();
    await roomsUp(port, ['chinese', 'chinese-practice']);
    await go(zh.page);
    await shows(zhScreen, 1, 40_000);
    await shows(pracScreen, 1);

    // ---- End names the room, and ends only its service.
    await zh.page.locator('.nav-end-btn').click();
    await expect(zh.page.getByRole('dialog')).toContainText('Clear every screen of Chinese');
    await shot(zh.page, 'end-chinese');
    await zh.page.getByRole('dialog').getByRole('button', { name: 'End service' }).click();
    await shows(zhScreen, null);
    await shows(pracScreen, 1);
    await choosePlaylist(prac.page, zhList);
    await prac.page.evaluate(() => {
      location.hash = '#/live';
    });
    await endService(prac.page);
  } finally {
    hub.kill();
  }
});

test('a retreat on its own computer runs without the hub, and the others see it', async ({ browser }) => {
  test.setTimeout(300_000);
  const port = portOf('rooms', 1);
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await apiIn(port);
    await oneScreen(a);
    const id = await song(a, 'Camp Song', ['Around the fire we sing', 'Until the morning comes']);
    const camp = await playlist(a, 'Retreat evening', [id]);
    await json(a.post('rooms', { data: { name: 'Retreat', first: 'Sanctuary', usual: 'computer' } }));
    await roomsUp(port, ['retreat']);

    const home = await computer(browser, port, 'Sanctuary');
    const away = await computer(browser, port, 'Retreat');
    // This room usually runs on its own computer: Go live says what that means, and offers the other way.
    await goLive(away.page, camp);
    const ask = away.page.getByRole('dialog', { name: 'Go live on this computer only?' });
    await expect(ask).toContainText('A spare computer cannot take over');
    await expect(ask.locator('[data-offline-ready]')).toBeVisible({ timeout: 30_000 });
    await shot(away.page, 'this-computer-only');
    await ask.getByRole('button', { name: 'This computer only' }).click();
    await onAir(away.page);
    const out = await launch(away);
    await go(away.page);
    await shows(out, 0);
    await expect(away.page.locator('[data-hub-status]').first()).toContainText(
      'Running on this computer only',
    );
    await shot(away.page, 'retreat-live');
    // The hub runs nothing for it; the other computers know of it.
    const retreat = await apiIn(port, 'retreat');
    expect((await json<{ state: { mode: string } }>(retreat.get('live'))).state.mode).toBe('idle');
    await home.page.locator('[data-this-room]').click();
    await expect(home.page.locator('[data-room="retreat"]')).toContainText(
      'Live: Retreat evening (on its own computer)',
      { timeout: 20_000 },
    );
    await home.page.keyboard.press('Escape');

    // The internet goes, and the service does not notice, not when its page is loaded again either.
    hub.kill();
    await go(away.page);
    await shows(out, 1);
    await away.page.reload();
    await onAir(away.page);
    await shows(out, 1);
    // (A browser under test does not take its windows back by itself at the next click.)
    await away.page
      .getByRole('button', { name: /reconnect/i })
      .first()
      .click();
    await hub.start();
    await roomsUp(port, ['retreat']);
    await expect(away.page.locator('[data-hub-status]').first()).toContainText(
      'Running on this computer only',
      {
        timeout: 40_000,
      },
    );
    await expect(home.page.locator('[data-others-live]')).toBeVisible({ timeout: 60_000 });
    await endService(away.page);
    await shows(out, null);
    await expect(home.page.locator('[data-others-live]')).toHaveCount(0, { timeout: 20_000 });
    await expect(away.page.locator('[data-hub-status]').first()).not.toContainText('this computer only', {
      timeout: 20_000,
    });
    // Without the choice it is the hub's service again.
    await choosePlaylist(away.page, camp);
    await away.page.getByRole('button', { name: 'Go live', exact: true }).click();
    await ask.getByRole('button', { name: 'Go live shared instead' }).click();
    await onAir(away.page);
    await expect
      .poll(async () => (await json<{ state: { mode: string } }>(retreat.get('live'))).state.mode)
      .toBe('live');
  } finally {
    hub.kill();
  }
});

test('the hub goes in the middle: only the computer with the screens takes over; a room that is removed is let go', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const port = portOf('rooms', 2);
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const a = await apiIn(port);
    await oneScreen(a);
    const id = await song(a, 'Song One', ['First line of it', 'Second line of it']);
    const list = await playlist(a, 'Morning', [id]);
    await json(a.post('rooms', { data: { name: 'Hall', first: 'Sanctuary' } }));
    await roomsUp(port, ['hall']);
    const booth = await computer(browser, port, 'Sanctuary');
    const office = await computer(browser, port, 'Sanctuary');
    const hall = await computer(browser, port, 'Hall');
    await goLive(booth.page, list);
    await onAir(booth.page);
    const out = await launch(booth);
    await go(booth.page);
    await shows(out, 0);
    await office.page.evaluate(() => {
      location.hash = '#/live';
    });
    await onAir(office.page);

    hub.kill();
    const status = (p: typeof booth.page) => p.locator('[data-hub-status]').first();
    await expect(status(booth.page)).toContainText('running from this computer', {
      timeout: 40_000,
      ignoreCase: true,
    });
    await expect(status(office.page)).toContainText('the computer with the screens runs the service', {
      timeout: 40_000,
    });
    await shot(office.page, 'office-waits');
    await go(booth.page);
    await shows(out, 1);
    await hub.start();
    await roomsUp(port, ['hall']);
    await expect(status(office.page)).not.toContainText('the computer with the screens', { timeout: 60_000 });
    // The hub has the service again, where the booth had taken it.
    await expect
      .poll(async () => (await json<{ state: { mode: string; live?: number } }>(a.get('live'))).state.live, {
        timeout: 60_000,
      })
      .toBe(1);
    await expect(hall.page.locator('[data-others-live]')).toBeVisible({ timeout: 40_000 });
    await endService(booth.page);

    // The hall is no longer a room: its computer is asked nothing and is where everybody is, with no word of rooms.
    await json(a.delete('rooms/hall'));
    await expect(hall.page.locator('[data-this-room]')).toHaveCount(0, { timeout: 60_000 });
    await expect(hall.page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await expect(booth.page.locator('[data-this-room]')).toHaveCount(0, { timeout: 60_000 });
  } finally {
    hub.kill();
  }
});
