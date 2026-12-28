import { type APIRequestContext, expect, type TestInfo, test } from '@playwright/test';
import { json } from './helpers.ts';
import { cueOn, go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { probeMedia, speakerDeck, TALK } from './pptxdecks.ts';
import { apiIn, roomsUp, shows } from './roomshelpers.ts';
import {
  atChurch,
  cuesSeen,
  type Laptop,
  onHub,
  pause,
  playlist,
  rewrite,
  songs,
  Venue,
  watchScreen,
  words,
} from './venue.ts';

/**
 * A whole youth retreat, Friday to Monday, with one profile (design/40 §6): once without the internet all the way, and once
 * with it until it goes in the middle of Sunday's session and comes back in the middle of Monday's. At the end everything
 * that was made is compared with what the hub has, one to one.
 */

test.setTimeout(15 * 60_000);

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
const HOLY_IN = 'Holy, Holy, Holy';
const GRACE_IN = 'Amazing Grace';
const FOUNT_IN = 'Come, Thou Fount';
const WELL_IN = 'It Is Well';
const LIST = {
  friday: ['Friday evening', '2099-01-02', [WELL_IN]],
  s1: ['Session 1', '2099-01-03', [HOLY_IN, GRACE_IN]],
  s2: ['Session 2', '2099-01-03', [FOUNT_IN, HOLY_IN]],
  s3: ['Session 3', '2099-01-04', [GRACE_IN, HOLY_IN]],
  s4: ['Session 4', '2099-01-04', [WELL_IN, GRACE_IN]],
  s5: ['Session 5', '2099-01-05', [FOUNT_IN, GRACE_IN]],
} as const;
type Session = keyof typeof LIST;

/** Booth on a laptop that is asked, the first time, which room it is for. */
async function forYouth(l: Laptop): Promise<void> {
  const ask = l.page.getByRole('dialog', { name: 'Which room is this computer for?' });
  await expect(ask.or(l.page.locator('[data-this-room]')).first()).toBeVisible({ timeout: 30_000 });
  if (await ask.isVisible()) await ask.locator('[data-room]', { hasText: 'Youth' }).first().click();
  await expect(l.page.locator('[data-this-room]')).toHaveText('Youth', { timeout: 30_000 });
}

async function onAgain(l: Laptop) {
  await l.on();
  await l.booth();
  return l.launch();
}

/** GO, and the slide that comes is this one. */
async function next(l: Laptop, out: Parameters<typeof shows>[0], cue: number): Promise<void> {
  await go(l.page);
  await shows(out, cue, 15_000);
}

const live = (l: Laptop) =>
  l.page.evaluate(() => {
    location.hash = '#/live';
  });

async function weekend(info: TestInfo, k: number, online: boolean): Promise<void> {
  const [network, hub] = [portOf('retreat-weekend', 2 * k), portOf('retreat-weekend', 2 * k + 1)];
  const v = await new Venue(network, hub).open();
  const from = online ? 'hub' : 'here';
  const talk = (o: Parameters<typeof speakerDeck>[2] = {}) =>
    speakerDeck(info.outputDir, probeMedia(info.outputPath('media')), o);
  try {
    const a = v.api;
    const deck = await songs(a, {
      [GRACE_IN]: GRACE,
      [HOLY_IN]: HOLY,
      [FOUNT_IN]: FOUNT,
      [WELL_IN]: WELL,
    });
    const id = {} as Record<Session, string>;
    for (const [key, [name, serviceDate, list]] of Object.entries(LIST)) {
      const made = await playlist(
        a,
        name,
        list.map((t) => deck[t]!),
      );
      const p = await json<object>(a.get(`playlists/${made}`));
      await json(a.put(`playlists/${made}`, { data: { ...p, serviceDate } }));
      id[key as Session] = made;
    }
    const sunday = await playlist(a, 'English Sunday', [deck[GRACE_IN]!]);
    await json(a.post('rooms', { data: { name: 'English', first: 'Youth' } }));
    await roomsUp(hub, ['english']);
    const english = await apiIn(hub, 'english');

    const l = await v.laptop();
    const spare = await v.laptop();
    let out!: Awaited<ReturnType<Laptop['launch']>>;

    await test.step('Friday 3:30, church: get ready', async () => {
      for (const x of [l, spare]) {
        await x.booth();
        await forYouth(x);
        await x.getReady();
        await x.signInKept();
      }
      if (!online) await v.internet.cut();
      await l.powerOff();
      await spare.powerOff();
    });

    await test.step('Friday 6:30: switched on, and the welcome', async () => {
      out = await onAgain(l);
      await l.openPlaylist(id.friday);
      await l.goLive(from);
      await next(l, out, 0);
      await next(l, out, 1);
      await l.endService();
    });

    await test.step('Saturday 9:15: the speaker’s file', async () => {
      const says = await l.importDeck(talk());
      // On the hub the old film is made playable; here it is named by its slide.
      if (!online) expect(says).toContain('slide 3: the video could not be imported');
      await l.addToPlaylist(id.s1, TALK.title);
    });

    await test.step('Saturday 9:30: rehearse, then run', async () => {
      await l.openPlaylist(id.s1);
      await l.goLive(from);
      await l.slideMenu(2, /^Skip slide/);
      await expect(l.slide(2)).toHaveClass(/hidden-slide/);
      await l.fixWords(1, 'Lord God of might');
      await l.endService();
      await l.openPlaylist(id.s1);
      await l.goLive(from);
      expect(await l.wordsOf(1)).toBe('Lord God of might');
      await expect(l.slide(2)).toHaveClass(/hidden-slide/);
    });

    await test.step('Saturday 10:20: five more slides during a song', async () => {
      await next(l, out, 0);
      await next(l, out, 1);
      await watchScreen(out);
      await l.importDeck(talk({ more: 5, name: 'later' }));
      await live(l);
      await l.replaceNow(TALK.title, 'later');
      expect(await cuesSeen(out)).toEqual([1]);
      await next(l, out, 3);
      expect(await cuesSeen(out)).toEqual([1, 3]);
      await l.endService();
    });

    await test.step('Saturday noon: a copy on a stick, and the spare opens it', async () => {
      const file = await l.saveWeekend(info.outputDir);
      await spare.on();
      await spare.booth();
      expect(await spare.openWeekend(file)).toContain('This computer can go on with');
      await spare.powerOff();
    });

    await test.step('Saturday 7:40 PM: the power goes in a song', async () => {
      await l.openPlaylist(id.s2);
      await l.goLive(from);
      await next(l, out, 0);
      await next(l, out, 1);
      await pause(1500);
      await l.powerOff();
      out = await onAgain(l);
      await shows(out, 1, 30_000);
      await next(l, out, 2);
      await live(l);
      await l.endService();
    });

    await test.step('Sunday 10:25: the internet goes in the middle of Session 3', async () => {
      await l.openPlaylist(id.s3);
      await l.goLive(from);
      await l.fixWords(1, 'That saved a soul like me');
      await next(l, out, 0);
      await watchScreen(out);
      if (online) await v.internet.cut();
      await l.sees('away');
      await next(l, out, 1);
      await l.fixWords(3, 'But now I am found');
      await next(l, out, 2);
      // The first line once more: it is off the screen now.
      await l.fixWords(1, 'That saved a sinner like me');
      await next(l, out, 3);
      expect(await cuesSeen(out)).toEqual([0, 1, 2, 3]);
    });

    await test.step('Sunday 10:30, church: English runs its service, and somebody works on a song', async () => {
      await atChurch(english, { k: 'goLive', playlistId: sunday });
      await atChurch(english, { k: 'next', at: Date.now() });
      await rewrite(a, deck[GRACE_IN]!, 0, 'Amazing grace! How sweet the sound');
      expect(await onHub(english)).toMatchObject({ mode: 'live', live: 0 });
      await pause(2000);
      expect(await cuesSeen(out)).toEqual([0, 1, 2, 3]);
      expect((await onHub(a)).mode).toBe(online ? 'live' : 'idle');
    });

    await test.step('Sunday noon: End, and the laptop is switched off', async () => {
      await l.endService();
      await shows(out, null);
      await pause(1500);
      await l.powerOff();
    });

    await test.step('Sunday 7:00 PM: Session 4, and five short connections', async () => {
      out = await onAgain(l);
      expect(await cueOn(out)).toBeNull();
      await l.openPlaylist(id.s4);
      await l.goLive('here');
      await next(l, out, 0);
      await watchScreen(out);
      for (const [i, up] of [400, 2500, 5000, 900, 1500].entries()) {
        await v.internet.flap(1, up, 1500);
        expect((await cuesSeen(out)).at(-1)).toBe(i);
        await next(l, out, i + 1);
      }
      expect(await cuesSeen(out)).toEqual([0, 1, 2, 3, 4, 5]);
      await l.endService();
    });

    await test.step('Monday 10:40: it returns in the middle of Session 5, and the sign-in has ended', async () => {
      await l.openPlaylist(id.s5);
      await l.goLive('here');
      await next(l, out, 0);
      await watchScreen(out);
      await l.context.clearCookies();
      await v.internet.restore();
      const pin = l.page.locator('input.pin');
      await expect(pin).toBeVisible({ timeout: 60_000 });
      expect(await cuesSeen(out)).toEqual([0]);
      // The question is a card in the corner: GO works before it is answered.
      await l.page.locator('.program .pv').first().click();
      await next(l, out, 1);
      await pin.fill('246810');
      await l.page.getByRole('button', { name: 'OK', exact: true }).click();
      await expect(pin).toHaveCount(0);
      await next(l, out, 2);
    });

    await test.step('Monday noon: End, and everything goes home', async () => {
      await l.endService();
      await shows(out, null);
      await expect.poll(() => l.changes(), { timeout: 120_000 }).toBeNull();
      expect(await cuesSeen(out)).toEqual([0, 1, 2, null]);
      await expect.poll(async () => (await onHub(a)).mode, { timeout: 20_000 }).toBe('idle');
      expect(await onHub(english)).toMatchObject({ mode: 'live', live: 0 });
      await compare(a, deck, id);
      // The spare has a copy of the same changes, and sends them as well.
      await hubIsDone(a);
      const before = await everything(a);
      await spare.on();
      await spare.booth();
      await spare.sees('connected');
      await expect.poll(() => spare.changes(), { timeout: 120_000 }).toBeNull();
      await pause(3000);
      expect(await everything(a)).toEqual(before);
      expect((await onHub(a)).mode).toBe('idle');
    });
  } finally {
    await v.close();
  }
}

type Named = { id: string; title?: string; name?: string; rev: number };
/** The hub has prepared the videos that came: their versions count its work as well. */
const hubIsDone = (a: APIRequestContext) =>
  expect
    .poll(
      async () =>
        (await json<{ state: string }[]>(a.get('jobs'))).filter((j) => !/^(done|failed)$/.test(j.state))
          .length,
      { timeout: 120_000 },
    )
    .toBe(0);

/** What the hub has of everything, by name and version. */
async function everything(a: APIRequestContext) {
  const of = async (what: string) =>
    (await json<Named[]>(a.get(what))).map((x) => `${x.title ?? x.name} ${x.id} ${x.rev}`).sort();
  return {
    decks: await of('presentations'),
    playlists: await of('playlists'),
    media: await of('media'),
    services: JSON.stringify(await json(a.get('services'))).length,
  };
}

/** Everything the weekend made is there once, and what church did meanwhile as well. */
async function compare(
  a: APIRequestContext,
  deck: Record<string, string>,
  id: Record<Session, string>,
): Promise<void> {
  const decks = await json<Named[]>(a.get('presentations'));
  expect(decks.map((d) => d.title).sort()).toEqual([...Object.keys(deck), TALK.title, 'later'].sort());
  expect(await words(a, deck[HOLY_IN]!)).toEqual([HOLY[0], 'Lord God of might', HOLY[2], HOLY[3]]);
  expect(await words(a, deck[GRACE_IN]!)).toEqual([
    'Amazing grace! How sweet the sound',
    'That saved a sinner like me',
    GRACE[2],
    'But now I am found',
  ]);
  expect(await words(a, deck[FOUNT_IN]!)).toEqual(FOUNT);
  expect(await words(a, deck[WELL_IN]!)).toEqual(WELL);

  const playlists = await json<Named[]>(a.get('playlists'));
  expect(playlists.map((p) => p.name).sort()).toEqual(
    [...Object.values(LIST).map(([name]) => name), 'English Sunday'].sort(),
  );
  const titles = async (list: string) => {
    const p = await json<{ items: { presentationId: string; hiddenSlides?: string[] }[] }>(
      a.get(`playlists/${list}`),
    );
    return p.items.map((i) => decks.find((d) => d.id === i.presentationId)?.title);
  };
  for (const [key, [, , list]] of Object.entries(LIST))
    if (key !== 's1') expect(await titles(id[key as Session])).toEqual(list);
  expect((await titles(id.s1)).filter((t) => t === HOLY_IN || t === GRACE_IN)).toEqual(LIST.s1[2]);
  expect(await titles(id.s1)).toHaveLength(3);

  // The videos of the speaker's two files, each once.
  const media = await json<{ hash?: string; name: string }[]>(a.get('media'));
  expect(new Set(media.map((m) => m.name)).size).toBe(media.length);
}

test('a retreat that never sees the internet @nightly', async ({ browserName: _ }, info) => {
  await weekend(info, 0, false);
});
test('a retreat with the internet until Sunday, and again on Monday @nightly', async ({
  browserName: _,
}, info) => {
  await weekend(info, 1, true);
});
