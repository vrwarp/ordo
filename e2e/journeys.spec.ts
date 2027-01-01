import { expect, type Page, test, type TestInfo } from '@playwright/test';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck, TALK } from './pptxdecks.ts';
import { shows } from './roomshelpers.ts';
import {
  behind,
  corner,
  cuesSeen,
  type Laptop,
  onHub,
  pause,
  picture,
  playlist,
  rewrite,
  SHOTS,
  songs,
  Venue,
  watchScreen,
  words,
} from './venue.ts';

/**
 * The journeys of design/42 §3, one test for each, named after it: a youth retreat of five sessions, run by a volunteer
 * with a laptop, in a place without the internet. They press what a volunteer presses, and check what §3 calls "works when".
 *
 * `ORDO_SHOTS=<folder>` makes them take pictures on the way, for a walkthrough of the real thing (`pictures.jsonl` says what
 * each one shows).
 */

test.setTimeout(300_000);

const GRACE = [
  'Amazing grace, how sweet the sound',
  'That saved a wretch like me',
  'I once was lost',
  'But now am found',
];
const HOLY = ['Holy, holy, holy', 'Lord God Almighty', 'Early in the morning', 'Our song shall rise to Thee'];
const FOUNT = [
  'Come, Thou Fount of every blessing',
  'Tune my heart to sing Thy grace',
  'Streams of mercy, never ceasing',
];
const WELL = ['When peace like a river attendeth my way', 'It is well', 'With my soul'];
const SESSIONS = [
  ['Session 1 · Friday evening', '2099-01-02', ['Amazing Grace', 'Come, Thou Fount']],
  ['Session 2 · Saturday morning', '2099-01-03', ['Holy, Holy, Holy', 'Amazing Grace']],
  ['Session 3 · Saturday evening', '2099-01-03', ['Come, Thou Fount', 'Holy, Holy, Holy']],
  ['Session 4 · Sunday morning', '2099-01-04', ['Amazing Grace', 'Holy, Holy, Holy']],
  ['Session 5 · Monday morning', '2099-01-05', ['Come, Thou Fount', 'Amazing Grace']],
] as const;

/** Hills at dusk, in two colours: what a church puts behind a song. */
const hills =
  (sky: readonly [number, number, number], glow: readonly [number, number, number]) =>
  (x: number, y: number): [number, number, number] => {
    const far = 0.72 + 0.05 * Math.sin(x * 7 + 1) + 0.02 * Math.sin(x * 19);
    const near = 0.84 + 0.06 * Math.sin(x * 4 + 3);
    if (y > near) return [14, 16, 24];
    if (y > far) return [26, 30, 44];
    const t = (y / far) ** 1.6;
    return [0, 1, 2].map((i) => Math.round(sky[i]! + (glow[i]! - sky[i]!) * t)) as [number, number, number];
  };

const talk = (info: TestInfo, o: Parameters<typeof speakerDeck>[2] = {}) =>
  speakerDeck(info.outputDir, probeMedia(join(info.outputDir, 'media')), o);

/** Church on Friday noon: the songs, the five sessions, and the laptop that goes along. */
async function church(k: number, ready = true) {
  const v = await new Venue(portOf('journeys', 2 * k), portOf('journeys', 2 * k + 1)).open();
  const s = await songs(v.api, {
    'Amazing Grace': GRACE,
    'Holy, Holy, Holy': HOLY,
    'Come, Thou Fount': FOUNT,
    'It Is Well': WELL,
  });
  await behind(v.api, s['Amazing Grace']!, await picture(v.api, 'Dusk', hills([38, 44, 92], [214, 122, 92])));
  await behind(
    v.api,
    s['Holy, Holy, Holy']!,
    await picture(v.api, 'Dawn', hills([24, 66, 98], [232, 186, 128])),
  );
  const ids: string[] = [];
  for (const [name, serviceDate, list] of SESSIONS) {
    const id = await playlist(
      v.api,
      name,
      list.map((t) => s[t]!),
    );
    const p = await (await v.api.get(`playlists/${id}`)).json();
    await v.api.put(`playlists/${id}`, { data: { ...p, serviceDate } });
    ids.push(id);
  }
  const l = await v.laptop();
  await l.booth();
  if (ready) await l.getReady();
  return { v, s, ids, l };
}
/** The same, and then the van leaves. */
async function retreat(k: number) {
  const c = await church(k);
  await c.v.internet.cut();
  await c.l.sees('away');
  return c;
}

/** A slide of the service by its words: the grid draws only the items near those it shows. */
async function slideOf(l: Laptop, item: string, words: string) {
  await l.page.locator('.pl-pane .vrow', { hasText: item }).first().click();
  const slide = l.page.locator('[data-slide-grid-pane] .thumb', { hasText: words }).first();
  await expect(slide).toBeVisible({ timeout: 15_000 });
  return slide;
}

let nth = 0;
/** One picture for the walkthrough. */
async function shot(info: TestInfo, page: Page, says: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const journey = /^J\d+/.exec(info.title)![0];
  const file = `${journey}-${String(++nth).padStart(2, '0')}.png`;
  await page.bringToFront();
  // A message that goes by itself is no part of the picture.
  await expect(page.locator('.toasts .toast'))
    .toHaveCount(0, { timeout: 14_000 })
    .catch(() => {});
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(SHOTS, file) });
  appendFileSync(join(SHOTS, 'pictures.jsonl'), `${JSON.stringify({ journey, file, says })}\n`);
}
test.beforeEach(() => {
  nth = 0;
});

test('J1 Pack: one check before leaving covers every session, and says so when something changes', async ({
  browserName: _,
}, info) => {
  const { v, s, l } = await church(0, false);
  try {
    // The screen was open once, so that it opens again without the hub.
    await (await l.launch()).waitForTimeout(3000);
    await l.openReady();
    const session = (n: number) => l.page.locator(`[data-session="${SESSIONS[n]![0]}"]`);
    await expect(l.page.locator('[data-ready-list] li')).toHaveCount(5);
    await expect(l.page.locator('[data-ready-line]')).toContainText(SESSIONS[0][0]);
    await expect(session(0)).toContainText('to download');
    await shot(info, l.page, 'Before leaving: which session still needs what.');
    await l.page.locator('[data-ready-get]').click();
    const line = l.page.locator('[data-ready-line]');
    await expect(line).toHaveText(`Ready without the hub until “${SESSIONS[4][0]}”`, { timeout: 60_000 });
    await shot(info, l.page, 'One press later: every session to come is on the laptop.');
    await l.page.keyboard.press('Escape');

    // Somebody at church changes Saturday's song at the last minute.
    await behind(
      v.api,
      s['Come, Thou Fount']!,
      await picture(v.api, 'Late', hills([60, 30, 80], [230, 120, 150])),
    );
    const item = l.page.locator('[data-ready]');
    await expect(item).toContainText('Changed since it was ready', { timeout: 20_000 });
    await item.click();
    await expect(session(2)).toHaveAttribute('data-state', 'changed');
    await expect(session(3)).toHaveAttribute('data-state', 'ready');
    await shot(
      info,
      l.page,
      'Church changed a song afterwards. The check goes stale and names the sessions.',
    );
    await l.page.locator('[data-ready-get]').click();
    await expect(item).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 });
  } finally {
    await v.close();
  }
});

test('J2 Start cold: switched on without the internet, and on screen without a sign-in', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(1);
  try {
    await l.signInKept();
    await v.internet.cut();
    await l.powerOff();

    const began = Date.now();
    await l.on();
    await l.booth('', undefined);
    await expect(l.page.locator('input.pin')).toHaveCount(0);
    const out = await l.launch();
    await l.openPlaylist(ids[0]!);
    await l.page.getByRole('button', { name: 'Go live', exact: true }).first().click();
    await expect(l.page.locator('.dialog', { hasText: 'Go live without the hub?' })).toBeVisible();
    await shot(
      info,
      l.page,
      'Friday 6:30 PM, no internet. Booth opens as it was left, and offers to run the service itself.',
    );
    await l.page.locator('.dialog [data-local-go-live]').click();
    await expect(l.endButton()).toBeEnabled({ timeout: 30_000 });
    await expect(l.page.locator('.program .pv').first()).toBeVisible({ timeout: 20_000 });
    await go(l.page);
    await shows(out, 0);
    // With its picture behind it.
    await expect.poll(async () => (await corner(out))[2]! > 40, { timeout: 15_000 }).toBe(true);
    const ms = Date.now() - began;
    expect(ms).toBeLessThan(10 * 60_000);
    console.log(`J2: switched on to first slide in ${Math.round(ms / 1000)} s`);
    await shot(info, l.page, 'The service runs from this computer. Everything else is as on a Sunday.');
    await shot(info, out, 'The audience screen.');
    // Nothing was asked of anybody outside.
    expect(l.strangers).toEqual([]);
  } finally {
    await v.close();
  }
});

test('J3 Rehearse, then run: what the band changed in rehearsal is there when it counts', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await retreat(2);
  try {
    // The order is changed before the rehearsal, a word and a verse in it.
    await l.openPlaylist(ids[1]!);
    await l.page.getByRole('button', { name: 'Move up' }).last().click();
    await l.launch();
    await l.openPlaylist(ids[1]!);
    await l.goLive('here');
    expect(await l.wordsOf(0)).toBe(GRACE[0]);
    await l.fixWords(1, 'That saved a soul like me');
    await l.slideMenu(2, /^Skip slide/);
    await expect(l.slide(2)).toHaveClass(/hidden-slide/);
    await shot(info, l.page, 'Rehearsal: a line is fixed and a slide is left out.');
    await l.endService();
    await expect.poll(() => l.changes()).toMatch(/wait/);
    await l.signInKept();
    // Breakfast. The laptop is switched off in between.
    await l.powerOff();
    await l.on();
    await l.booth();
    const out = await l.launch();
    await l.openPlaylist(ids[1]!);
    await l.goLive('here');
    expect(await l.wordsOf(0)).toBe(GRACE[0]);
    expect(await l.wordsOf(1)).toBe('That saved a soul like me');
    await expect(l.slide(2)).toHaveClass(/hidden-slide/);
    await go(l.page);
    await go(l.page);
    await shows(out, 1);
    await go(l.page);
    await shows(out, 3);
    await shot(
      info,
      l.page,
      'After breakfast and a restart: order, word and skipped slide are as rehearsed.',
    );
  } finally {
    await v.close();
  }
});

test('J4 A speaker’s PowerPoint from a stick: on screen, with its problems named by slide', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await retreat(3);
  try {
    const began = Date.now();
    const says = await l.importDeck(talk(info));
    expect(says).toContain('slide 3: the video could not be imported');
    expect(says).toContain('slide 4: linked video (example.com) not imported');
    expect(says).toContain('slide 6: a picture is in a format this computer cannot show');
    expect(says).toContain(TALK.font);
    await shot(info, l.page, 'The import, made by the browser itself. What needs a look is named by slide.');
    await l.addToPlaylist(ids[2]!, TALK.title, true);
    await shot(info, l.page, 'The talk is in the playlist like any other.');
    const out = await l.launch();
    await l.openPlaylist(ids[2]!);
    await l.goLive('here');
    // It comes after the item that was selected, the first song.
    const first = FOUNT.length;
    await (await slideOf(l, TALK.title, TALK.slides[0])).dblclick();
    await shows(out, first);
    expect(Date.now() - began).toBeLessThan(10 * 60_000);
    await shot(info, out, 'The speaker’s first slide on the audience screen.');
  } finally {
    await v.close();
  }
});

test('J5 The set changes: a song typed in goes live at once', async ({ browserName: _ }, info) => {
  const { v, ids, l } = await retreat(4);
  try {
    await l.newSong(
      'Be Thou My Vision\n\nVerse 1\nBe Thou my vision\nO Lord of my heart\n\nVerse 2\nNaught be all else to me\nSave that Thou art',
    );
    await l.addToPlaylist(ids[0]!, 'Be Thou My Vision', true);
    await l.addToPlaylist(ids[0]!, 'It Is Well');
    await expect.poll(() => l.changes()).toMatch(/wait/);
    await shot(
      info,
      l.page,
      'A song typed in at the retreat, and one from the library, after the first song.',
    );
    const out = await l.launch();
    await l.openPlaylist(ids[0]!);
    await l.goLive('here');
    const at = GRACE.length;
    await slideOf(l, 'Be Thou My Vision', 'Be Thou my vision');
    for (let i = 0; i <= at; i++) {
      await go(l.page);
      await shows(out, i);
    }
    await shot(info, out, 'On the audience screen a minute after it was typed.');
  } finally {
    await v.close();
  }
});

test('J6 The laptop dies: a spare takes over with the changes of the weekend', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(5);
  try {
    const spare = await v.laptop();
    await spare.booth();
    await spare.getReady();
    await v.internet.cut();
    for (const x of [l, spare]) await x.sees('away');
    await l.importDeck(talk(info));
    await l.addToPlaylist(ids[2]!, TALK.title);
    await l.openPlaylist(ids[2]!);
    await l.goLive('here');
    await l.fixWords(1, 'Tune my heart to sing Your grace');
    await l.endService();
    const file = await l.saveWeekend(info.outputDir);
    await l.openReady();
    await shot(info, l.page, 'At noon the weekend is saved to a file on a stick.');

    await l.powerOff();
    const died = Date.now();
    await spare.openReady();
    await spare.page.keyboard.press('Escape');
    expect(await spare.openWeekend(file)).toContain('This computer can go on with');
    const out = await spare.launch();
    await spare.openPlaylist(ids[2]!);
    await spare.goLive('here');
    await go(spare.page);
    await shows(out, 0);
    const ms = Date.now() - died;
    expect(ms).toBeLessThan(3 * 60_000);
    console.log(`J6: lyrics back after ${Math.round(ms / 1000)} s`);
    expect(await spare.wordsOf(1)).toBe('Tune my heart to sing Your grace');
    await expect(spare.page.locator('.pl-pane .vrow', { hasText: TALK.title })).toHaveCount(1);
    await shot(info, spare.page, 'The spare goes on, with the talk and the fixed line.');
  } finally {
    await v.close();
  }
});

test('J7 Late slides: they join the service while a song runs, and the screen does not flicker', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await retreat(6);
  try {
    const out = await l.launch();
    await l.openPlaylist(ids[1]!);
    await l.goLive('here');
    await go(l.page);
    await go(l.page);
    await shows(out, 1);
    await watchScreen(out);
    await l.importDeck(talk(info));
    await l.page.evaluate(() => {
      location.hash = '#/live';
    });
    await l.addNow('Holy, Holy, Holy', TALK.title);
    await shot(info, l.page, 'The talk was imported and added while the song is up.');
    // Then the speaker brings another file, with five more slides.
    await l.importDeck(talk(info, { more: 5, name: 'later' }));
    await l.page.evaluate(() => {
      location.hash = '#/live';
    });
    await l.replaceNow(TALK.title, 'later');
    await expect(l.page.locator('.pl-pane .vrow', { hasText: 'later' })).toHaveCount(1);
    expect(await cuesSeen(out)).toEqual([1]);
    await shot(info, l.page, 'The speaker’s newer file took its place. The song never moved.');
    for (const cue of [2, 3, 4]) {
      await go(l.page);
      await shows(out, cue);
    }
    await slideOf(l, 'later', 'Late slide 5');
    expect(await cuesSeen(out)).toEqual([1, 2, 3, 4]);
  } finally {
    await v.close();
  }
});

test('J8 “Let’s sing that other one”: a song or verse nobody planned is up within 20 seconds', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await retreat(7);
  try {
    const out = await l.launch();
    await l.openPlaylist(ids[0]!);
    await l.goLive('here');
    await go(l.page);
    await go(l.page);
    await shows(out, 1);
    // It is shown between this song and the next.
    const all = GRACE.length;
    let at = Date.now();
    await l.page.locator('[data-live-find]').click();
    await l.page.locator('.find-box').fill('peace like a river');
    await expect(l.page.locator('[data-find-hit="It Is Well"][aria-selected="true"]')).toBeVisible();
    await expect(l.page.locator('.find-slides .thumb').first()).toBeVisible();
    await shot(info, l.page, 'Found by a few of its words. Enter shows it.');
    await l.page.keyboard.press('Escape');
    at = Date.now();
    await l.find('peace like a river', 'It Is Well');
    await shows(out, all);
    expect(Date.now() - at).toBeLessThan(20_000);
    await shot(info, l.page, 'It is up, and the way back is one press.');
    await l.page.locator('[data-once-back]').click();
    await shows(out, 1);
    // And a verse, from the Bible that is on this computer.
    at = Date.now();
    await l.bible('john 3:16', 'John 3:16 (WEB-P)');
    // The first part of the passage, which is no cue of the service.
    await shows(out, 0);
    expect(Date.now() - at).toBeLessThan(20_000);
    await shot(info, out, 'A Bible verse, without the internet.');
    await l.page.locator('[data-bible-back]').click();
    await shows(out, 1);
  } finally {
    await v.close();
  }
});

test('J9 The internet drops in the middle of a session: the slide stays, and GO works again within 10 seconds', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(8);
  try {
    const out = await l.launch();
    await l.openPlaylist(ids[0]!);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await watchScreen(out);
    await v.internet.cut();
    const at = Date.now();
    await go(l.page);
    await shows(out, 1, 10_000);
    console.log(`J9: GO worked ${Date.now() - at} ms after the cut`);
    await go(l.page);
    await shows(out, 2);
    expect(await cuesSeen(out)).toEqual([0, 1, 2]);
    await shot(info, l.page, 'The hub is gone in the middle of a song. This computer goes on.');
    await v.internet.restore();
    await l.sees('connected');
    await expect.poll(async () => (await onHub(v.api)).live).toBe(2);
    expect(await cuesSeen(out)).toEqual([0, 1, 2]);
  } finally {
    await v.close();
  }
});

test('J10 It comes and goes all day: the screens never change by themselves', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(9);
  try {
    const out = await l.launch();
    await l.openPlaylist(ids[3]!);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await watchScreen(out);
    for (const [i, [up, down]] of (
      [
        [400, 6500],
        [2500, 800],
        [5000, 6500],
        [900, 1200],
        [300, 7000],
      ] as const
    ).entries()) {
      await v.internet.flap(1, up, down);
      // Nobody pressed anything meanwhile.
      expect((await cuesSeen(out)).at(-1)).toBe(i);
      await go(l.page);
      await shows(out, i + 1, 15_000);
    }
    expect(await cuesSeen(out)).toEqual([0, 1, 2, 3, 4, 5]);
    await shot(
      info,
      l.page,
      'Five drops and five returns later: every slide was shown once, when somebody pressed GO.',
    );
  } finally {
    await v.close();
  }
});

test('J11 It returns on Monday in the middle of a session: nothing changes, and what ended on Sunday stays ended', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(10);
  try {
    // Sunday morning began with the internet, and ended without it.
    const out = await l.launch();
    await l.openPlaylist(ids[3]!);
    await l.goLive('hub');
    await go(l.page);
    await shows(out, 0);
    await v.internet.cut();
    await l.sees('away');
    await go(l.page);
    await shows(out, 1, 15_000);
    await l.endService();
    expect((await onHub(v.api)).mode).toBe('live');

    await l.openPlaylist(ids[4]!);
    await l.goLive('here');
    await go(l.page);
    await go(l.page);
    await shows(out, 1);
    await watchScreen(out);
    await v.internet.restore();
    await l.sees('back');
    await pause(3000);
    await shot(info, l.page, 'Monday: the hub is back in the middle of the session, and Booth only says so.');
    await go(l.page);
    await shows(out, 2);
    expect(await cuesSeen(out)).toEqual([1, 2]);
    await l.endService();
    await shows(out, null);
    await expect.poll(async () => (await onHub(v.api)).mode, { timeout: 20_000 }).toBe('idle');
    await pause(2000);
    // Sunday's session did not come back on the screen, and nobody was asked about it.
    expect(await cuesSeen(out)).toEqual([1, 2, null]);
    await expect(l.page.locator('.backdrop')).toHaveCount(0);
  } finally {
    await v.close();
  }
});

test('J12 Back home: everything goes to the hub, once, and what clashes is shown', async ({
  browserName: _,
}, info) => {
  const { v, s, ids, l } = await retreat(11);
  try {
    await l.importDeck(talk(info));
    await l.addToPlaylist(ids[2]!, TALK.title);
    await l.newSong('Be Thou My Vision\n\nVerse 1\nBe Thou my vision\n\nVerse 2\nNaught be all else to me');
    await l.addToPlaylist(ids[2]!, 'Be Thou My Vision');
    await l.editLyrics(s['It Is Well']!, 'It is well', 'It is well, it is well');
    await l.openPlaylist(ids[2]!);
    await l.goLive('here');
    await go(l.page);
    const order = (await l.page.locator('.pl-pane .vrow').allTextContents()).map(
      (row) =>
        [...SESSIONS[2][2], TALK.title, 'Be Thou My Vision'].find((title) => row.includes(title)) ?? row,
    );
    expect(order).toHaveLength(4);
    await l.fixWords(1, 'Tune my heart to sing Your grace');
    await l.endService();
    await expect.poll(() => l.changes()).toMatch(/changes wait for the hub/);
    await l.page.locator('[data-changes]').click();
    await shot(info, l.page, 'Sunday night: what waits for the hub.');
    await l.page.keyboard.press('Escape');
    // At church somebody worked on the same line, and on another song.
    await rewrite(v.api, s['It Is Well']!, 1, 'It is so well');
    await rewrite(v.api, s['Amazing Grace']!, 0, 'Amazing grace! How sweet the sound');

    await v.internet.restore();
    await expect.poll(() => l.changes(), { timeout: 90_000 }).toBe('1 change needs a decision');
    await l.page.locator('[data-changes]').click();
    const clash = l.page.locator('[data-clash]');
    await expect(clash.locator('[data-side="theirs"]')).toContainText('It is so well');
    await expect(clash.locator('[data-side="ours"]')).toContainText('It is well, it is well');
    await shot(
      info,
      l.page,
      'Home: all but one change went by itself. Two people changed one line, so it asks.',
    );
    await clash.getByRole('button', { name: 'Use ours' }).click();
    await expect(clash).toHaveCount(0);
    await expect
      .poll(() => words(v.api, s['It Is Well']!), { timeout: 30_000 })
      .toEqual([WELL[0], 'It is well, it is well', WELL[2]]);
    await expect(l.page.locator('[data-home-summary]')).toBeVisible();
    await shot(info, l.page, 'What went home, and that this computer can be cleared.');

    // One of everything, and church's own work is still there.
    const all = (await (await v.api.get('presentations')).json()) as { id: string; title: string }[];
    expect(all.map((d) => d.title).sort()).toEqual(
      [
        'Amazing Grace',
        'Be Thou My Vision',
        'Come, Thou Fount',
        'Holy, Holy, Holy',
        'It Is Well',
        TALK.title,
      ].sort(),
    );
    expect((await words(v.api, s['Amazing Grace']!))[0]).toBe('Amazing grace! How sweet the sound');
    expect((await words(v.api, s['Come, Thou Fount']!))[1]).toBe('Tune my heart to sing Your grace');
    const items = (await (await v.api.get(`playlists/${ids[2]}`)).json()).items as {
      presentationId: string;
    }[];
    // In the order they had here.
    expect(items.map((i) => all.find((d) => d.id === i.presentationId)?.title)).toEqual(order);
    const past = (await (await v.api.get('services')).json()) as unknown;
    expect(JSON.stringify(past)).toContain(SESSIONS[2][0]);
  } finally {
    await v.close();
  }
});

test('J13 The band follows on an iPad: it keeps up, or says that it does not', async ({
  browserName: _,
}, info) => {
  const { v, ids, l } = await church(12);
  try {
    const ipad = await v.ipad();
    await ipad.stored();
    await l.openReady();
    await expect(l.page.locator('[data-let-follow]')).toBeVisible({ timeout: 20_000 });
    await shot(info, l.page, 'At church: an iPad with the stage page is let in, once.');
    await l.page.keyboard.press('Escape');
    await l.letIpadsFollow();
    await v.internet.cut();
    await l.sees('away');
    const out = await l.launch();
    await l.openPlaylist(ids[0]!);
    await l.goLive('here');
    for (const [i, line] of GRACE.slice(0, 3).entries()) {
      await go(l.page);
      await shows(out, i);
      await ipad.shows(line, 3000);
    }
    await shot(info, ipad.page, 'At the retreat: the iPad follows the laptop directly. No hub, no internet.');

    // The stage page keeps what it shows twice a second at most: nobody is as quick as that.
    await ipad.page.waitForTimeout(2000);
    await ipad.page.reload();
    await expect(ipad.lost()).toBeVisible({ timeout: 10_000 });
    await ipad.shows(GRACE[2]!);
    await shot(info, ipad.page, 'Reloaded, it keeps the last words and says that it is out of date.');
    await l.openReady();
    await l.page.locator('[data-ipad-connect]').click();
    await shot(info, l.page, 'Two ways to connect it again, and what each needs.');
    await l.page.locator('[data-ipad-code]').click();
    await expect(l.page.locator('[data-qr]')).toBeVisible({ timeout: 20_000 });
    await l.page.locator('[data-qr]').scrollIntoViewIfNeeded();
    await shot(info, l.page, 'A code each way introduces the two again.');
    await l.page.keyboard.press('Escape');
    await l.introduce(ipad);
    await l.page.evaluate(() => {
      location.hash = '#/live';
    });
    await go(l.page);
    await shows(out, 3);
    await ipad.shows(GRACE[3]!, 3000);
  } finally {
    await v.close();
  }
});
