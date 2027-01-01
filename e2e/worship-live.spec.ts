import { expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  BOOTH,
  button,
  chart,
  dayOf,
  end,
  first,
  keyOn,
  live,
  nowIn,
  openSet,
  openSong,
  order,
  pill,
  say,
  setKey,
  shot,
  step,
  strip,
  toSong,
  reload,
} from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';
import { roomsUp } from './roomshelpers.ts';

/** Playing the set, with and without the booth (docs/prd/15 W14, W24, W26 to W28, W30). */
closeContextsAfterEach(test);
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-live', 0), portOf('worship-live', 1));
});
test.afterAll(() => w?.stop());
/** What one test left running is not the next one's. */
test.afterEach(() => w.quiet());

/** Where a section stands on the screen: 0 is the top edge of the chart, 1 the bottom. */
const heightOf = (page: Page, section: string) =>
  chart(page).evaluate((c, label) => {
    const main = c.querySelector('main')!.getBoundingClientRect();
    const s = [...c.querySelectorAll('section')].find((x) =>
      x.querySelector('.h')?.textContent?.includes(label),
    );
    const r = s!.getBoundingClientRect();
    return r.left < main.right && r.right > main.left ? (r.top - main.top) / main.height : 9;
  }, section);

test('W14 Practise with nobody in the booth', async ({ browser }) => {
  test.setTimeout(240_000);
  await w.plan('Practice', ['well', { song: 'fount', band: { key: 'D' } }]);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  const ivy = await w.ipad(browser, 'Ivy', 'Bass');
  const ben = await w.ipad(browser, 'Ben', 'Keys');
  for (const p of [grace, leah, ivy, ben]) await openSet(p, 'Practice');

  await step('W14.1', 'Grace leads, and the others touch it once', async () => {
    await grace.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(grace, 'It Is Well');
    await expect(pill(grace)).toContainText('You lead');
    await expect(leah.locator('.say', { hasText: 'Grace is leading' })).toBeVisible();
    await shot(leah, 'W14.1');
    await leah.getByRole('button', { name: 'Go to Grace' }).click();
    await say(leah, 'lead').getByRole('button', { name: 'Follow Grace' }).click();
    await openSong(ivy, 'It Is Well');
    await pill(ivy).click();
    await expect(pill(ivy)).toContainText('With Grace');
  });
  await step('W14.2', 'her pedal turns everyone, each in their own key and size', async () => {
    await leah.locator('.key').click();
    await leah.getByRole('button', { name: 'Capo 2 (C)' }).click();
    await leah.getByRole('button', { name: 'Close' }).click();
    await grace.keyboard.press('PageDown');
    await expect(nowIn(leah)).toContainText('Verse 1');
    await expect(nowIn(ivy)).toContainText('Verse 1');
    await expect(nowIn(leah).locator('b:not(:empty)').first()).not.toHaveText(
      (await nowIn(ivy).locator('b:not(:empty)').first().textContent())!,
    );
    await shot(leah, 'W14.2');
  });
  await step('W14.3', '"From the chorus": she touches it, and all are there', async () => {
    await grace.locator('nav button', { hasText: 'C' }).first().click();
    await expect(nowIn(leah)).toContainText('Chorus');
    await expect(nowIn(ivy)).toContainText('Chorus');
    // A number is not a chord that nobody knows.
    await expect(chart(ivy).locator('sup').first()).toHaveText('7');
    await expect(chart(ivy).locator('b.odd')).toHaveCount(0);
    await shot(ivy, 'W14.3');
  });
  await step(
    'W14.d',
    'nobody is forced: Leah looks at something else, and is back with a touch',
    async () => {
      await leah.locator('nav button').first().click();
      await expect(pill(leah)).toContainText('Back to the band');
      await grace.keyboard.press('PageDown');
      await expect(pill(leah)).toContainText('Verse 2');
      await shot(leah, 'W14.d');
      await pill(leah).click();
      await expect(nowIn(leah)).toContainText('Verse 2');
    },
  );
  await step('W14.e', 'somebody turns alone by choice, and sees where the band is', async () => {
    await pill(ivy).click();
    await ivy
      .getByRole('group', { name: 'Who turns my pages' })
      .getByRole('button', { name: 'Me', exact: true })
      .click();
    await ivy.getByRole('button', { name: 'Close' }).click();
    await grace.locator('nav button').first().click();
    await expect(pill(ivy)).toContainText('You turn');
    await expect(pill(ivy)).toContainText('Intro');
    await expect(chart(ivy)).not.toHaveAttribute('data-at', '0');
    await shot(ivy, 'W14.e');
  });
  await step('W14.a', 'Grace answers a message: the others stay where they are, and read it', async () => {
    await expect(nowIn(leah)).toContainText('Intro');
    const cdp = await grace.context().newCDPSession(grace);
    // Nothing of the page runs, as when an iPad puts it to sleep.
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    void cdp.send('Runtime.evaluate', { expression: '1' }).catch(() => {});
    await expect(pill(leah)).toContainText('Grace is away', { timeout: 20_000 });
    await expect(nowIn(leah)).toContainText('Intro');
    await shot(leah, 'W14.a');
    await cdp.send('Debugger.resume');
    await cdp.send('Debugger.disable');
    await expect(pill(leah)).not.toContainText('is away', { timeout: 20_000 });
    await grace.keyboard.press('PageDown');
    await expect(nowIn(leah)).toContainText('Verse 1');
  });
  await step('W14.b', 'Ben takes over at one touch, and Grace can take it back', async () => {
    await openSong(ben, 'It Is Well');
    await say(ben, 'lead').getByRole('button', { name: 'Not now' }).click();
    await pill(ben).click();
    if (await ben.getByRole('dialog').isVisible())
      await ben.getByRole('button', { name: 'Lead instead of Grace' }).click();
    else {
      await pill(ben).click();
      await ben.getByRole('button', { name: 'Lead instead of Grace' }).click();
    }
    await expect(say(grace, 'notice')).toContainText('Ben leads now');
    await expect(pill(leah)).toContainText('With Ben');
    await shot(grace, 'W14.b');
    await say(grace, 'notice').getByRole('button', { name: 'Take it back' }).click();
    await expect(pill(leah)).toContainText('With Grace');
    await expect(say(ben, 'notice')).toContainText('Grace leads now');
  });
  await step('W14.c', 'Vic starts the service meanwhile: nobody is moved over without a touch', async () => {
    await live(w.admin, 'Practice');
    await button(w.admin, 'Go live with this playlist').click();
    await first(w.admin, 'Come, Thou Fount');
    await expect(say(leah, 'booth')).toContainText('The booth is running now');
    await expect(chart(leah)).toHaveAttribute('data-song', 'It Is Well');
    await shot(leah, 'W14.c');
    await say(leah, 'booth').getByRole('button', { name: 'Follow the booth' }).click();
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
    await expect(chart(grace)).toHaveAttribute('data-song', 'It Is Well');
    await say(grace, 'booth').getByRole('button', { name: 'Follow the booth' }).click();
    await expect(pill(grace)).toContainText('With the band');
    await end(w.admin);
  });
});

test('W24 Play the set; W26 look ahead; W27 prayer and the talk', async ({ browser }) => {
  test.setTimeout(300_000);
  const vic = w.admin;
  const p = await w.plan('Morning', [
    { song: 'well', band: { extra: [{ id: 'band-1', label: 'Instrumental', short: 'In', chart: [] }] } },
    'grace',
    { title: 'Sermon' },
    { song: 'fount', band: { key: 'D' } },
  ]);
  const s = Object.fromEntries(w.songs.well.sections.map((x) => [x.label, x.id]));
  p.items[0]!.sections = [s.Intro, s['Verse 1'], s.Chorus, 'band-1', s['Verse 2']];
  // The sermon is a deck of its own, and no song.
  const sermon = await w.ask<{ id: string }>(vic, 'POST', 'presentations', {
    title: 'Sermon',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  p.items[2] = { id: p.items[2]!.id, kind: 'presentation', presentationId: sermon.id };
  await w.ask(vic, 'PUT', `playlists/${p.id}`, p);
  const leah = await w.ipad(browser, 'Leah');
  const jo = await w.ipad(browser, 'Jo', 'Vocals');
  const dan = await w.ipad(browser, 'Dan', 'Drums');
  for (const x of [leah, jo, dan]) {
    await openSet(x, 'Morning');
    await openSong(x, 'It Is Well');
  }
  await live(vic, 'Morning');
  await button(vic, 'Go live with this playlist').click();

  await step('W24.1', 'the first chart is up and follows', async () => {
    await expect(pill(leah)).toContainText('With the band');
    await shot(leah, 'W24.1');
  });
  await step('W24.2', 'each chart brings the section, and the next one is in view', async () => {
    await first(vic, 'It Is Well');
    for (const x of [leah, jo, dan]) await expect(nowIn(x)).toContainText('Verse 1');
    await expect.poll(() => heightOf(leah, 'Verse 1')).toBeLessThan(0.5);
    await expect.poll(() => heightOf(leah, 'Chorus')).toBeLessThan(1);
    // A singer has the words alone.
    await expect(nowIn(jo).locator('b')).toHaveCount(0);
    await shot(leah, 'W24.2');
    await shot(jo, 'W24.2b');
  });
  await step('W24.b', 'the wrong slide: the next press puts it right, and "Stay here" holds it', async () => {
    await order(vic).nth(4).click();
    await expect(nowIn(leah)).toContainText('Verse 2');
    await order(vic).nth(1).click();
    await expect(nowIn(leah)).toContainText('Verse 1');
    await pill(leah).click();
    await leah.getByRole('button', { name: 'Stay here for this song' }).click();
    await order(vic).nth(2).click();
    await expect(nowIn(jo)).toContainText('Chorus');
    await expect(chart(leah)).toHaveAttribute('data-at', '1');
    await expect(pill(leah)).toContainText('Back to the band');
    await shot(leah, 'W24.b');
    await pill(leah).click();
    await expect(nowIn(leah)).toContainText('Chorus');
    await expect(chart(leah)).toHaveAttribute('data-at', '2');
  });
  await step('W24.4', 'the tempo flashes and makes no sound', async () => {
    await dan.getByRole('button', { name: /^Tempo 68/ }).click();
    await dan.locator('dialog.sheet').getByRole('button', { name: 'Flash the beat' }).click();
    await dan.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dan.locator('.bpm')).toHaveClass(/beat/);
    expect(await dan.locator('audio, video').count()).toBe(0);
    await shot(dan, 'W24.4');
  });
  await step(
    'W24.d W24.a W24.c',
    'a palm does nothing; a tap at the edge turns, and one touch is back',
    async () => {
      const box = (await jo.locator('.chart main').boundingBox())!;
      const at = { clientX: box.x + box.width * 0.95, clientY: box.y + box.height / 2, bubbles: true };
      const tap = (width: number) =>
        jo.locator('.chart main').evaluate(
          (m, e) => {
            m.dispatchEvent(new PointerEvent('pointerdown', e));
            m.dispatchEvent(new PointerEvent('pointerup', e));
          },
          { ...at, width, height: width, pointerId: 5 },
        );
      await tap(90);
      await expect(pill(jo)).toContainText('With the band');
      await tap(12);
      await expect(pill(jo)).toContainText('Back to the band');
      await shot(jo, 'W24.a');
      await pill(jo).click();
      await expect(pill(jo)).toContainText('With the band');
    },
  );
  await step('W24.h', 'light and dark, in one touch', async () => {
    await jo.getByRole('button', { name: 'Light' }).click();
    await expect(chart(jo)).toHaveClass(/light/);
    await shot(jo, 'W24.h');
    await jo.getByRole('button', { name: 'Dark', exact: true }).click();
  });
  await step('W24.g', 'the screen may go dark: it says so, and a touch keeps it on', async () => {
    await dan.evaluate(() => localStorage.setItem('ordo.dark', '1'));
    await toSong(dan, 'It Is Well');
    await expect(say(dan, 'dark')).toContainText('lets the screen go dark');
    await shot(dan, 'W24.g');
    await dan.evaluate(() => localStorage.removeItem('ordo.dark'));
    await say(dan, 'dark').getByRole('button', { name: 'Keep it on' }).click();
    await expect(say(dan, 'dark')).toHaveCount(0);
  });
  await step('W24.i', 'a wrong chord is marked with two touches', async () => {
    await nowIn(leah)
      .getByRole('button', { name: /Chorus/ })
      .click();
    await leah.getByText('Something is wrong here').click();
    await leah.locator('.wrongs button').first().click();
    await expect(say(leah, 'notice')).toContainText('Marked for after the service');
    await expect(nowIn(leah)).toContainText('Wrong here');
    await shot(leah, 'W24.i');
    await say(leah, 'notice').getByRole('button', { name: 'OK' }).click();
  });
  await step('W24.e', 'the app is opened again: the same song and section, within two seconds', async () => {
    await jo.goto('about:blank');
    await jo.goto(`${w.url}/band/`);
    const t = Date.now();
    await expect(chart(jo)).toHaveAttribute('data-song', 'It Is Well');
    await expect(nowIn(jo)).toContainText('Chorus');
    expect(Date.now() - t).toBeLessThan(2000);
    await shot(jo, 'W24.e');
  });
  await step('W27.a', 'the instrumental is in view below the chorus while the words stay', async () => {
    await expect.poll(() => heightOf(leah, 'Instrumental')).toBeLessThan(1);
    await shot(leah, 'W27.a');
  });
  await step('W27.1 W27.b', 'the words go, and the charts go to the instrumental', async () => {
    await vic.locator('[data-blank-slide]').click();
    await expect(nowIn(leah)).toContainText('Instrumental');
    // It is in sight, and so is what comes after it.
    await expect.poll(() => heightOf(leah, 'Instrumental')).toBeLessThan(1);
    await expect.poll(() => heightOf(leah, 'Verse 2')).toBeLessThan(1);
    await shot(leah, 'W27.1');
    await order(vic).nth(4).click();
    await expect(nowIn(leah)).toContainText('Verse 2');
  });
  await step('W27.2', 'prayer: the words are gone, and the chart stays', async () => {
    await vic.locator('[data-blank-slide]').click();
    await vic.waitForTimeout(800);
    await expect(nowIn(leah)).toContainText('Verse 2');
    await shot(leah, 'W27.2');
  });
  await step('W24.3', 'the next song comes with its key and tempo in large letters', async () => {
    await first(vic, 'Amazing Grace');
    for (const x of [leah, jo, dan]) await expect(chart(x)).toHaveAttribute('data-song', 'Amazing Grace');
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'G');
    await expect(leah.locator('.bpm')).toContainText('72');
    await shot(leah, 'W24.3');
  });
  await step('W26.0', 'Leah looks at the next song, and the way back stays', async () => {
    await toSong(leah, 'Come, Thou Fount');
    await expect(pill(leah)).toContainText('Back to the band');
    await expect(pill(leah)).toContainText('Amazing Grace');
    await shot(leah, 'W26.0');
    await order(vic).nth(1).click();
    await leah.waitForTimeout(500);
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
  });
  await step('W26.b', '"Set" is always in the same corner', async () => {
    const at = () => leah.getByRole('button', { name: '☰ Set' }).boundingBox();
    const was = await at();
    await toSong(leah, 'It Is Well');
    expect(await at()).toEqual(was);
    await shot(leah, 'W26.b');
  });
  await step('W27.3', 'the talk: the next song is there, and says when', async () => {
    await first(vic, 'Sermon');
    await expect(chart(dan)).toHaveAttribute('data-song', 'Come, Thou Fount');
    await expect(chart(dan)).toContainText('After: Sermon');
    await shot(dan, 'W27.3');
  });
  await step('W26.a', 'the band goes on, and it asks more loudly without moving anybody', async () => {
    await expect(chart(leah)).toHaveAttribute('data-song', 'It Is Well');
    await first(vic, 'Come, Thou Fount');
    await expect(say(leah, 'nextsong')).toContainText('The band is at Come, Thou Fount');
    await expect(chart(leah)).toHaveAttribute('data-song', 'It Is Well');
    await shot(leah, 'W26.a');
    await say(leah, 'nextsong').getByRole('button', { name: 'Go there' }).click();
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
  });
  await step('W27.4 W27.c', 'an iPad that slept through a change is right as it wakes', async () => {
    const hide = (v: string) =>
      jo.evaluate((x) => {
        Object.defineProperty(document, 'visibilityState', { value: x, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, v);
    await hide('hidden');
    await jo.context().setOffline(true);
    await setKey(leah, 'E');
    await order(vic).nth(1).click();
    await expect(nowIn(leah)).toContainText('Verse 2');
    await jo.context().setOffline(false);
    await hide('visible');
    await expect(nowIn(jo)).toContainText('Verse 2', { timeout: 4000 });
    await expect(keyOn(jo)).toHaveAttribute('data-key', 'E');
    await expect(say(jo, 'notice')).toContainText('Come, Thou Fount in E');
    await shot(jo, 'W27.c');
  });
  await end(vic);
});

test('The booth is on something that is no song: to follow it opens the song to come', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const vic = w.admin;
  const p = await w.plan('Around the songs', [{ title: 'Before' }, 'well', 'grace', { title: 'After' }]);
  for (const [i, title] of [
    [0, 'Before'],
    [3, 'After'],
  ] as const) {
    const deck = await w.ask<{ id: string }>(vic, 'POST', 'presentations', {
      title,
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
      arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
      archived: false,
    });
    p.items[i] = { id: p.items[i]!.id, kind: 'presentation', presentationId: deck.id };
  }
  await w.ask(vic, 'PUT', `playlists/${p.id}`, p);
  const [ada, bo] = [await w.ipad(browser, 'Ada'), await w.ipad(browser, 'Bo')];
  for (const x of [ada, bo]) await openSet(x, 'Around the songs');
  await live(vic, 'Around the songs');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'Before');
  await test.step('before the first song', async () => {
    await expect(ada.locator('.songs .other.hi')).toContainText('Before');
    await say(ada, 'booth').getByRole('button', { name: 'Follow the booth' }).click();
    await expect(chart(ada)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(ada)).toContainText('With the band');
    await first(vic, 'Amazing Grace');
    await expect(chart(ada)).toHaveAttribute('data-song', 'Amazing Grace');
  });
  await test.step('after the last one', async () => {
    await first(vic, 'After');
    await expect(bo.locator('.songs .other.hi')).toContainText('After');
    await say(bo, 'booth').getByRole('button', { name: 'Follow the booth' }).click();
    await expect(chart(bo)).toHaveAttribute('data-song', 'Amazing Grace');
    await expect(pill(bo)).toContainText('With the band');
    await first(vic, 'It Is Well');
    await expect(chart(bo)).toHaveAttribute('data-song', 'It Is Well');
  });
  await end(vic);
});

/** A song of the library, set or no set. */
const findSong = async (page: Page, title: string) => {
  await expect(page.locator('.chart')).toHaveCount(0);
  if (await page.locator('.set').isVisible())
    await page.getByRole('button', { name: 'Find any song' }).click();
  await page
    .locator('.checks li', { hasText: title })
    .getByRole('button', { name: 'Open', exact: true })
    .click();
  await expect(chart(page)).toHaveAttribute('data-song', title);
};
const toSet = (page: Page) => page.getByRole('button', { name: /^(☰ Set|‹ Back)$/ }).click();
const NOBODY = 'No one is leading yet';

test('A song of no set while the booth is live: the way back to the band', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  const p = await w.plan('Way back', ['well', 'grace', { title: 'Notices' }, 'fount']);
  const deck = await w.ask<{ id: string }>(vic, 'POST', 'presentations', {
    title: 'Notices',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  p.items[2] = { id: p.items[2]!.id, kind: 'presentation', presentationId: deck.id };
  await w.ask(vic, 'PUT', `playlists/${p.id}`, p);
  await w.plan('Of long ago', ['fount', 'well'], { serviceDate: dayOf(-90) });
  const cleo = await w.ipad(browser, 'Cleo');
  await openSet(cleo, 'Way back');

  await test.step('nobody is live: it is a song for practice', async () => {
    await findSong(cleo, 'Holy, Holy, Holy');
    await expect(pill(cleo)).toContainText('On your own');
    await pill(cleo).click();
    await expect(cleo.getByRole('dialog')).toContainText(NOBODY);
    await cleo.getByRole('button', { name: 'Close', exact: true }).click();
  });
  await live(vic, 'Way back');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await test.step('the booth begins: it says so, and nobody is moved', async () => {
    await expect(pill(cleo)).toContainText('Back to the band');
    await expect(pill(cleo)).toContainText('It Is Well');
    await expect(say(cleo, 'nextsong')).toContainText('The band is at It Is Well');
    await expect(chart(cleo)).toHaveAttribute('data-song', 'Holy, Holy, Holy');
    await pill(cleo).click();
    await expect(chart(cleo)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(cleo)).toContainText('With the band');
  });
  await test.step('with the band, "Who turns" does not say that no one is leading', async () => {
    await pill(cleo).click();
    await expect(cleo.getByRole('dialog')).toContainText('Connected to hub');
    await expect(cleo.getByRole('dialog')).not.toContainText(NOBODY);
    await cleo.getByRole('button', { name: 'Close', exact: true }).click();
  });
  await test.step('opened meanwhile: the booth goes on, and it stays until a touch', async () => {
    await toSet(cleo);
    await findSong(cleo, 'Holy, Holy, Holy');
    await expect(pill(cleo)).toContainText('It Is Well');
    await expect(say(cleo, 'nextsong')).toHaveCount(0);
    await expect(chart(cleo)).not.toContainText('After:');
    await cleo.keyboard.press('PageDown');
    await first(vic, 'Amazing Grace');
    await expect(pill(cleo)).toContainText('Amazing Grace');
    await expect(say(cleo, 'nextsong')).toContainText('The band is at Amazing Grace');
    await cleo.waitForTimeout(500);
    await expect(chart(cleo)).toHaveAttribute('data-song', 'Holy, Holy, Holy');
    await say(cleo, 'nextsong').getByRole('button', { name: 'Go there' }).click();
    await expect(chart(cleo)).toHaveAttribute('data-song', 'Amazing Grace');
    await expect(pill(cleo)).toContainText('With the band');
    await first(vic, 'It Is Well');
    await expect(chart(cleo)).toHaveAttribute('data-song', 'It Is Well');
  });
  await test.step('a pedal held down is the way back too', async () => {
    await toSet(cleo);
    await findSong(cleo, 'Holy, Holy, Holy');
    await expect(pill(cleo)).toContainText('Back to the band');
    await cleo.keyboard.down('PageDown');
    await expect(chart(cleo)).toHaveAttribute('data-song', 'Holy, Holy, Holy');
    await cleo.keyboard.down('PageDown');
    await cleo.keyboard.up('PageDown');
    await expect(chart(cleo)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(cleo)).toContainText('With the band');
  });
  await test.step('the booth is on something that is no song: back is the song to come', async () => {
    await first(vic, 'Notices');
    await toSet(cleo);
    await findSong(cleo, 'Holy, Holy, Holy');
    await expect(chart(cleo)).not.toContainText('After:');
    await pill(cleo).click();
    await expect(chart(cleo)).toHaveAttribute('data-song', 'Come, Thou Fount');
    await expect(pill(cleo)).toContainText('With the band');
  });
  await test.step('who turns alone has the way back as well, and goes on turning alone', async () => {
    await pill(cleo).click();
    await cleo
      .getByRole('group', { name: 'Who turns my pages' })
      .getByRole('button', { name: 'Me', exact: true })
      .click();
    await cleo.getByRole('button', { name: 'Close', exact: true }).click();
    await first(vic, 'It Is Well');
    await toSet(cleo);
    await findSong(cleo, 'Holy, Holy, Holy');
    await pill(cleo).click();
    await expect(chart(cleo)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(cleo)).toContainText('You turn');
  });
  await test.step('a guest, who goes with the band', async () => {
    await toSet(cleo);
    await cleo.getByRole('button', { name: 'More', exact: true }).click();
    await cleo.locator('.checks li', { hasText: 'Give this set to a guest' }).getByRole('button').click();
    const code = (await cleo.locator('[data-code]').textContent())!;
    const nia = await (await w.context(browser)).newPage();
    nia.setDefaultTimeout(15_000);
    await nia.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
    await button(nia, 'Bass').click();
    await openSong(nia, 'It Is Well');
    await pill(nia).filter({ hasText: 'With the band' }).click();
    await expect(nia.getByRole('dialog')).toContainText('Connected to hub');
    await expect(nia.getByRole('dialog')).not.toContainText(NOBODY);
  });
  await end(vic);
  await test.step('the booth runs a set that is not on this iPad', async () => {
    const abe = await w.ipad(browser, 'Abe');
    await findSong(abe, 'Holy, Holy, Holy');
    await live(vic, 'Of long ago');
    await button(vic, 'Go live with this playlist').click();
    await first(vic, 'It Is Well');
    await expect(pill(abe)).toContainText('It Is Well');
    await pill(abe).click();
    await expect(chart(abe)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(abe)).toContainText('With the band');
    await first(vic, 'Come, Thou Fount');
    await expect(chart(abe)).toHaveAttribute('data-song', 'Come, Thou Fount');
    await end(vic);
  });
});

test('A song of no set while somebody of the band leads', async ({ browser }) => {
  test.setTimeout(150_000);
  await w.plan('Led', ['well', 'grace']);
  await w.plan('Not led', ['fount']);
  const [eve, gus] = [await w.ipad(browser, 'Eve', 'Keys'), await w.ipad(browser, 'Gus')];
  for (const x of [eve, gus]) await openSet(x, 'Led');
  await eve.getByRole('button', { name: 'Lead the band' }).click();
  await openSong(eve, 'It Is Well');
  await eve.locator('nav button', { hasText: 'C' }).first().click();
  await test.step('to follow them is one touch from there', async () => {
    await findSong(gus, 'Holy, Holy, Holy');
    await expect(pill(gus)).toContainText('Follow Eve');
    await pill(gus).click();
    await expect(chart(gus)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(gus)).toContainText('With Eve');
    await expect(nowIn(gus)).toContainText('Chorus');
  });
  await test.step('who follows them finds the way back', async () => {
    await toSet(gus);
    await findSong(gus, 'Holy, Holy, Holy');
    await pill(gus).filter({ hasText: 'Back to the band' }).click();
    await expect(pill(gus)).toContainText('With Eve');
    await expect(nowIn(gus)).toContainText('Chorus');
  });
  const fromOther = async () => {
    await toSet(gus);
    await openSet(gus, 'Not led');
    await findSong(gus, 'Holy, Holy, Holy');
    await pill(gus).filter({ hasText: 'Back to the band' }).click();
    await expect(pill(gus)).toContainText('With Eve');
  };
  await test.step('another set was looked at before: from the song it is back to the set it is of', async () => {
    await fromOther();
    await toSet(gus);
    await expect(gus.locator('.set')).toHaveAttribute('data-set', 'Led');
    await openSong(gus, 'It Is Well');
    await fromOther();
  });
  await test.step('whoever leads looks at one: the others stay, also when they are back', async () => {
    await toSet(eve);
    await findSong(eve, 'Holy, Holy, Holy');
    await eve.keyboard.press('PageDown');
    await expect(pill(eve)).toContainText('It Is Well');
    await pill(eve).filter({ hasText: 'Back to the band' }).click();
    await expect(chart(eve)).toHaveAttribute('data-song', 'It Is Well');
    await expect(pill(eve)).toContainText('You lead');
    await eve.waitForTimeout(500);
    await expect(nowIn(eve)).toContainText('Chorus');
    await expect(nowIn(gus)).toContainText('Chorus');
    await pill(eve).click();
  });
  await test.step('they stop: it is still the set of the song that is open', async () => {
    await expect(pill(gus)).toContainText('On your own');
    await toSet(gus);
    await expect(gus.locator('.set')).toHaveAttribute('data-set', 'Led');
  });
});

test('A song of no set while two rooms run: which one is ours is asked first', async ({ browser }) => {
  test.setTimeout(200_000);
  const vic = w.admin;
  await w.plan('Hall one', ['well', 'grace']);
  await w.plan('Hall two', ['fount', 'grace']);
  await w.ask(vic, 'POST', 'rooms', { name: 'Small hall', first: 'Church' });
  await roomsUp(w.hub.port, ['small-hall']);
  const ruth = await w.signedIn(browser, 'Ruth', BOOTH, 'run');
  const which = (p: Page) => p.getByRole('dialog', { name: 'Which room is this computer for?' });
  await which(ruth).locator('[data-room]', { hasText: 'Small hall' }).click();
  await reload(vic);
  await which(vic).or(vic.locator('[data-this-room]')).first().waitFor();
  await vic.waitForTimeout(1500);
  if (await which(vic).isVisible()) await which(vic).locator('[data-room]', { hasText: 'Church' }).click();
  await expect(vic.locator('[data-this-room]')).toHaveText('Church');
  const hal = await w.ipad(browser, 'Hal');
  await findSong(hal, 'Holy, Holy, Holy');
  for (const [x, name, song] of [
    [vic, 'Hall one', 'It Is Well'],
    [ruth, 'Hall two', 'Come, Thou Fount'],
  ] as const) {
    await live(x, name);
    // With several rooms it says in which.
    await x.getByRole('button', { name: /^Go live (with this playlist|in )/ }).click();
    await expect(strip(x)).toBeVisible({ timeout: 30_000 });
    await first(x, song);
  }
  await expect(say(hal, 'rooms')).toContainText('Two services run now', { timeout: 20_000 });
  await expect(pill(hal)).not.toContainText('Back to the band');
  await say(hal, 'rooms').getByRole('button', { name: 'Small hall' }).click();
  await expect(pill(hal)).toContainText('Come, Thou Fount', { timeout: 20_000 });
  await pill(hal).click();
  await expect(chart(hal)).toHaveAttribute('data-song', 'Come, Thou Fount');
  await expect(pill(hal)).toContainText('Small hall');
  await end(ruth);
  await end(vic);
  await w.ask(vic, 'DELETE', 'rooms/small-hall');
  // Booth loads again once its rooms are others.
  await vic.goto(w.url);
  await expect(vic.locator('nav.nav')).toBeVisible();
  await vic.waitForTimeout(3000);
});

test('W28 A song nobody planned', async ({ browser }) => {
  test.setTimeout(200_000);
  const vic = w.admin;
  await w.plan('Evening', ['well', 'fount']);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  const jo = await w.ipad(browser, 'Jo', 'Vocals');
  for (const x of [grace, leah, jo]) {
    await openSet(x, 'Evening');
    if (x !== grace) await openSong(x, 'It Is Well');
  }
  await live(vic, 'Evening');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  const send = async (words: string, title: string) => {
    await grace.getByRole('searchbox').fill(words);
    await grace
      .locator('.checks li', { hasText: title })
      .getByRole('button', { name: 'Next, for everyone' })
      .click();
  };
  await grace.getByRole('button', { name: 'Find any song' }).click();
  await step('W28.e', 'the wrong one is sent, and replaced while the current one is played', async () => {
    await send('early in the morning', 'Holy, Holy, Holy');
    await expect(say(leah, 'next')).toContainText('Holy, Holy, Holy');
    await send('wretch like me', 'Amazing Grace');
    await expect(say(leah, 'next')).toContainText('Next: Amazing Grace, in G. From Grace.');
    await expect(chart(leah)).toHaveAttribute('data-song', 'It Is Well');
    await shot(grace, 'W28.1-send');
    await shot(leah, 'W28.e');
  });
  await step('W28.1', 'everyone has it as the next one, and may look at it', async () => {
    await say(leah, 'next').getByRole('button', { name: 'Have a look' }).click();
    await expect(chart(leah)).toHaveAttribute('data-song', 'Amazing Grace');
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'G');
    await shot(leah, 'W28.1');
  });
  await step('W28.d W28.2', 'Vic sees which one Grace has, and takes it with one press', async () => {
    await expect(vic.locator('[data-next-song]')).toContainText('Grace: next is Amazing Grace, in G');
    await shot(vic, 'W28.d');
    await vic
      .locator('[data-next-song]')
      .getByRole('button', { name: /Put it next/ })
      .click();
    await expect(vic.locator('.pl-pane .pl-item').nth(1)).toContainText('Amazing Grace');
    await first(vic, 'Amazing Grace');
    await expect(chart(jo)).toHaveAttribute('data-song', 'Amazing Grace');
    await expect(nowIn(jo)).toContainText('Verse 1');
  });
  await step('W28.c', 'it has words and no chart', async () => {
    await send('early in the morning', 'Holy, Holy, Holy');
    await say(jo, 'next').getByRole('button', { name: 'Have a look' }).click();
    await expect(chart(jo)).toContainText('Words only');
    await expect(chart(jo)).toContainText('Early in the morning');
    await shot(jo, 'W28.c');
  });
  await step('W28.b', 'it is not in the library', async () => {
    await grace.getByRole('searchbox').fill('a song that nobody has');
    await expect(grace.locator('.list')).toContainText('Not here');
    await shot(grace, 'W28.b');
  });
  await step('W28.3', 'it is part of what was played', async () => {
    await vic.waitForTimeout(1500);
    await end(vic);
    await expect
      .poll(async () => {
        const all = await w.ask<{ name: string; played: { title: string }[] }[]>(vic, 'GET', 'band/records');
        return all.find((r) => r.name === 'Evening')?.played.map((x) => x.title);
      })
      .toEqual(['It Is Well', 'Amazing Grace']);
    await shot(vic, 'W28.3');
  });
});

test('W30 My iPad fails in the middle of a song', async ({ browser }) => {
  test.setTimeout(200_000);
  const vic = w.admin;
  await w.plan('Night', ['well', 'grace']);
  const jo = await w.ipad(browser, 'Jo', 'Vocals');
  await openSet(jo, 'Night');
  await openSong(jo, 'It Is Well');
  await live(vic, 'Night');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await order(vic).nth(2).click();
  await expect(nowIn(jo)).toContainText('Chorus');
  const ctx = jo.context();
  /** The iPad ends the app without a word: nothing of the page runs any more. */
  const killed = async (page: Page) => {
    await page.goto('chrome://crash').catch(() => {});
    await page.close();
    const p = await ctx.newPage();
    p.setDefaultTimeout(15_000);
    await p.goto(`${w.url}/band/`);
    return p;
  };
  let now = jo;
  await step('W30.0 W30.f', 'the icon, and she has her place, with no question', async () => {
    // It had been open for a while: this is no failure.
    await now.evaluate(() => localStorage.removeItem('ordo.band.starts'));
    now = await killed(now);
    await expect(chart(now)).toHaveAttribute('data-song', 'It Is Well');
    await expect(nowIn(now)).toContainText('Chorus', { timeout: 3000 });
    await shot(now, 'W30.0');
  });
  await step('W30.a W30.c', 'after two starts that did not last it starts plainly', async () => {
    now = await killed(now);
    now = await killed(now);
    await expect(say(now, 'plain')).toContainText('it does not follow the band');
    await expect(chart(now)).toContainText('It is well with my soul');
    await expect(pill(now)).toContainText('You turn');
    await shot(now, 'W30.a');
    await say(now, 'plain').getByRole('button', { name: 'Everything again' }).click();
    await expect(pill(now)).toContainText('With the band');
  });
  await step('W30.h', 'the pedal dies: following needs none', async () => {
    await order(vic).nth(1).click();
    await expect(nowIn(now)).toContainText('Verse 1');
    await order(vic).nth(2).click();
    await expect(nowIn(now)).toContainText('Chorus');
    await shot(now, 'W30.h');
  });
  await step(
    'W30.b',
    'one song makes it fail: it opens as plain text, and the others are not touched',
    async () => {
      await now.evaluate(
        (id) =>
          new Promise<void>((ok, no) => {
            const r = indexedDB.open('ordo-band');
            r.onerror = () => no(r.error);
            r.onsuccess = () => {
              const s = r.result.transaction('songs', 'readwrite').objectStore('songs');
              const g = s.get(id);
              g.onsuccess = () => {
                const song = g.result;
                song.sections[0].lines[0].chords = [{ at: 0, c: null }];
                s.put(song, id).onsuccess = () => {
                  r.result.close();
                  ok();
                };
              };
            };
          }),
        w.songs.grace.id,
      );
      await reload(now);
      await first(vic, 'Amazing Grace');
      await expect(now.locator('[data-plain="Amazing Grace"]')).toContainText(
        'Amazing grace, how sweet the sound',
      );
      await shot(now, 'W30.b');
      await now.getByRole('button', { name: '☰ Set' }).click();
      await openSong(now, 'It Is Well');
      await expect(chart(now)).toContainText('It is well with my soul');
    },
  );
  await end(vic);
});
