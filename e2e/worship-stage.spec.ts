import { expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  IPAD,
  button,
  chart,
  end,
  first,
  keyOn,
  live,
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
} from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { shownSlideCue, waitCacheReady } from './helpers.ts';
import { outputPages } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/** The band and the booth together: rehearsal, changes while it runs, and what nobody planned (docs/prd/15 W15 to W18, W22, W25). */
closeContextsAfterEach(test);
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-stage', 0), portOf('worship-stage', 1));
});
test.afterAll(() => w?.stop());
/** What one test left running is not the next one's. */
test.afterEach(() => w.quiet());

test('W18 Practise with the slides; W15 try it lower; W16 another order', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  await w.plan('Sunday', ['well', 'grace', { song: 'fount', band: { note: 'Start softly' } }]);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  const ivy = await w.ipad(browser, 'Ivy', 'Bass');
  await openSong(leah, 'It Is Well');
  await openSong(grace, 'It Is Well');
  await openSong(ivy, 'It Is Well');
  await live(vic, 'Sunday');

  let outs: Page[] = [];
  await step('W18.0', 'a rehearsal: charts follow, and the audience sees nothing of it', async () => {
    await vic.locator('[data-rehearse]').click();
    await expect(vic.locator('[data-rehearsal]')).toContainText('the audience sees nothing');
    await button(vic, 'Launch screens').click();
    await expect.poll(() => outputPages(vic.context()).length).toBeGreaterThan(0);
    outs = outputPages(vic.context());
    for (const o of outs) await waitCacheReady(o);
    await vic.bringToFront();
    await first(vic, 'It Is Well');
    await expect(chart(leah).locator('section.now')).toContainText('Verse 1');
    await expect(pill(leah)).toContainText('Rehearsal');
    // What the band sees: its own sections too.
    await expect(order(vic)).toHaveText(['I', 'V1', 'C', 'V2']);
    await expect(order(vic).nth(1)).toHaveAttribute('aria-current', 'step');
    await expect(order(vic).first()).toBeDisabled();
    await vic.waitForTimeout(1000);
    for (const o of outs) expect(await shownSlideCue(o)).toBeNull();
    await shot(vic, 'W18.0');
  });
  await step('W18.e', 'show it to the audience, and off again', async () => {
    await vic.getByRole('button', { name: 'Show the audience' }).click();
    for (const o of outs) await expect.poll(() => shownSlideCue(o)).toBe(0);
    await shot(vic, 'W18.e');
    await vic.getByRole('button', { name: 'Hide it from the audience' }).click();
    for (const o of outs) await expect.poll(() => shownSlideCue(o)).toBeNull();
  });
  await step('W18.0', 'the notes for everyone, as the band has them', async () => {
    await chart(grace)
      .locator('section', { hasText: 'Chorus' })
      .getByRole('button', { name: /Chorus/ })
      .click();
    await button(grace, 'Drums out').click();
    await order(vic).nth(2).click();
    await expect(vic.locator('[data-band-notes]')).toContainText('Drums out');
  });

  await step('W15.1 W15.2', 'Grace sets A for everyone, and all have it within two seconds', async () => {
    await leah.locator('.key').click();
    await leah.getByRole('button', { name: 'Capo 2 (C)' }).click();
    await leah.getByRole('button', { name: 'Close' }).click();
    await expect(keyOn(leah)).toContainText('Capo 2');
    await ivy.getByRole('button', { name: 'My chart' }).click();
    await ivy
      .getByRole('group', { name: 'Show' })
      .getByRole('button', { name: /Numbers/ })
      .click();
    await ivy.keyboard.press('Escape');
    const numbers = () => chart(ivy).locator('section[data-step="1"] b').allTextContents();
    const before = await numbers();
    expect(before.length).toBeGreaterThan(3);
    await setKey(grace, 'A');
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'A', { timeout: 2000 });
    // In a practice it changes at once; in a service the song that is on waits for a touch (W15.b).
    await expect(say(leah, 'capo')).toContainText('The key is now A');
    await shot(leah, 'W15.2');
    expect(await numbers()).toEqual(before);
    await expect(strip(vic).locator('[data-said]')).toContainText('Grace: It Is Well in A');
    await shot(vic, 'W15.1');
  });
  await step('W15.d', 'where the capo would be below nothing, it says to take it off', async () => {
    await expect(say(leah, 'capo')).toContainText('Take the capo off');
    await say(leah, 'capo').getByRole('button').first().click();
    await expect(keyOn(leah)).not.toContainText('Capo');
    await shot(leah, 'W15.d');
  });
  await step('W15.3', '"Back to D", by anybody', async () => {
    await vic.locator('[data-said]').getByRole('button', { name: 'Back to D' }).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'D', { timeout: 2000 });
    await shot(ivy, 'W15.3');
    await setKey(grace, 'A');
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'A');
  });

  await step('W16.0 W16.a W16.c', 'another order while the song is on: what is up stays up', async () => {
    await grace.getByRole('button', { name: 'Order for everyone' }).click();
    const sheet = grace.getByRole('dialog', { name: /^Order of/ });
    await sheet.getByRole('button', { name: 'V2', exact: true }).click();
    await sheet.getByRole('button', { name: '+ Chorus' }).click();
    await shot(grace, 'W16.0');
    await sheet.getByRole('button', { name: 'For everyone' }).click();
    await expect(order(vic)).toHaveText(['I', 'V1', 'C', 'V2', 'C']);
    await expect(order(vic).nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(leah.locator('nav button.new')).toHaveCount(1);
    await expect(strip(vic).locator('[data-said]')).toContainText('Grace: It Is Well in a new order');
    await shot(vic, 'W16.a');
    // Taken back in the booth, and made again on the iPad.
    await strip(vic).getByRole('button', { name: 'Take it back' }).click();
    await expect(order(vic)).toHaveText(['I', 'V1', 'C', 'V2']);
  });
  await step('W16.b', 'the booth changes it too, and Grace reads who it was', async () => {
    const row = vic.locator('.playlist-item-section').first();
    if (!(await row.locator('[data-arrangement-strip]').isVisible()))
      await row.getByRole('button', { name: 'Arrange' }).click();
    await row.getByRole('button', { name: '+C', exact: true }).click();
    await expect(order(vic)).toHaveText(['I', 'V1', 'C', 'V2', 'C']);
    await expect(say(grace, 'notice')).toContainText('Vic: It Is Well in a new order');
    await shot(grace, 'W16.b');
  });
  await step('W16.d', 'a section only the band has, at once', async () => {
    await grace.getByRole('button', { name: 'Order for everyone' }).click();
    const sheet = grace.getByRole('dialog', { name: /^Order of/ });
    await sheet.getByRole('button', { name: 'Instrumental, 8 bars' }).click();
    await sheet.getByRole('button', { name: 'For everyone' }).click();
    await expect(order(vic)).toHaveText(['I', 'V1', 'C', 'V2', 'C', 'In']);
    await expect(chart(leah)).toContainText('Instrumental');
    await order(vic).nth(4).click();
    await expect(vic.locator('[data-band-notes]')).toContainText('Next, without slides: Instrumental');
    await shot(vic, 'W16.d');
  });

  await step('W18.a', 'a chart that was corrected in the library joins the service', async () => {
    const song = await w.ask<{
      rev: number;
      sections: { id: string; chart?: { chords: { c: string }[] }[] }[];
    }>(vic, 'GET', `presentations/${w.songs.grace.id}`);
    song.sections[0]!.chart![0]!.chords[0]!.c = 'Gsus4';
    await w.ask(vic, 'PUT', `presentations/${w.songs.grace.id}`, song);
    await expect(vic.locator('[data-take-newer]')).toBeVisible();
    await toSong(leah, 'Amazing Grace');
    await shot(vic, 'W18.a');
    // The chart is right at once; the slides are the booth's to change.
    await expect(chart(leah)).toContainText('Gsus4');
    await expect(say(leah, 'earlier')).toContainText('The service has the earlier version');
    await vic.locator('[data-take-newer]').click();
    await expect(say(leah, 'earlier')).toHaveCount(0);
  });

  await step('W18.d', 'the real thing from the same slide, with one press', async () => {
    await vic.getByRole('button', { name: 'Go live from this slide' }).click();
    await expect(vic.locator('[data-rehearsal]')).toHaveCount(0);
    for (const o of outs) await expect.poll(() => shownSlideCue(o)).not.toBeNull();
    await expect(pill(grace)).not.toContainText('Rehearsal');
    await shot(grace, 'W18.d');
  });
  await step('W18.c', 'it was a practice after all', async () => {
    await end(vic);
    await vic.getByRole('button', { name: 'What was different' }).click();
    const list = vic.getByRole('dialog', { name: 'What was different' });
    await expect(list.locator('[data-after] [data-left="It Is Well"]')).toContainText(
      'played in A, planned in D',
    );
    await shot(vic, 'W33.0');
    await list.getByLabel(/This was a practice/).check();
    await expect(list.locator('[data-after]')).toHaveAttribute('data-after', 'practice');
    await shot(vic, 'W18.c');
  });
  await step('W15.3 W15.e W15.f W16.e', 'kept for Sunday, or not', async () => {
    const list = vic.getByRole('dialog', { name: 'What was different' });
    await list.getByRole('button', { name: 'Close' }).first().click();
    await vic.evaluate(() => {
      location.hash = '#/playlists';
    });
    await vic.locator('[data-to-settle]').click();
    await list
      .locator('[data-after] [data-left="It Is Well"]')
      .getByRole('button', { name: 'Keep for Sunday' })
      .click();
    await expect(list.locator('[data-after] [data-left="It Is Well"]')).toHaveCount(0);
    await expect
      .poll(async () => {
        const all = await w.ask<{ name: string; items: { band?: { key?: string } }[] }[]>(
          vic,
          'GET',
          'playlists',
        );
        return all.find((p) => p.name === 'Sunday')?.items[0]?.band?.key;
      })
      .toBe('A');
    await shot(vic, 'W15.e');
  });
});

test('W15 tried in a practice, and let go', async ({ browser }) => {
  const vic = w.admin;
  // The practice has no date, so an iPad opens at the set to come: this test's own, not one an earlier test left.
  await w.plan('Sunday to come', ['fount']);
  await w.plan('Tuesday', ['grace', 'well'], { serviceDate: undefined });
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await live(vic, 'Tuesday');
  await vic.locator('[data-rehearse]').click();
  await first(vic, 'Amazing Grace');
  // Nobody is moved over without a touch (FOLL-9).
  await say(grace, 'booth').getByRole('button').click();
  await expect(chart(grace)).toHaveAttribute('data-song', 'Amazing Grace');
  await setKey(grace, 'E');
  await expect(strip(vic).locator('[data-said]')).toContainText('Amazing Grace in E');
  await end(vic);
  const list = vic.getByRole('dialog', { name: 'What was different' });
  await step('W15.f', 'after a practice the list opens by itself, and what is let go is gone', async () => {
    await expect(list.locator('[data-after] [data-left="Amazing Grace"]')).toContainText('played in E');
    await shot(vic, 'W15.f');
    await list
      .locator('[data-after] [data-left="Amazing Grace"]')
      .getByRole('button', { name: 'Let go' })
      .click();
    await expect(list.locator('[data-after] [data-left="Amazing Grace"]')).toHaveCount(0);
    const all = await w.ask<{ name: string; items: { band?: { key?: string } }[] }[]>(
      vic,
      'GET',
      'playlists',
    );
    expect(all.find((p) => p.name === 'Tuesday')?.items[0]?.band?.key).toBeUndefined();
  });
});

test('W22 A change before the doors open; W25 the band leaves the plan', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  // The second verse is planned out: it is what Grace goes to.
  const well = w.songs.well.sections.map((s) => s.id);
  await w
    .plan('Service', [{ song: 'well', band: { key: 'G' } }, 'grace', { song: 'fount', band: {} }])
    .then(async (p) => {
      p.items[0]!.sections = well.filter(
        (id) => id !== w.songs.well.sections.find((s) => s.label === 'Verse 2')!.id,
      );
      await w.ask(vic, 'PUT', `playlists/${p.id}`, p);
    });
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  const sam = await w.ipad(browser, 'Sam', 'Keys', IPAD, false);
  for (const p of [grace, leah, sam]) await openSet(p, 'Service');
  await live(vic, 'Service');
  await button(vic, 'Go live with this playlist').click();
  await expect(strip(vic)).toBeVisible();
  await openSong(grace, 'Come, Thou Fount');
  await openSong(leah, 'It Is Well');

  await step(
    'W22.0',
    'Grace changes the key of the last song and leaves one out, before it begins',
    async () => {
      await setKey(grace, 'D');
      await toSong(grace, 'Amazing Grace');
      await grace.getByRole('button', { name: 'Order for everyone' }).click();
      await grace.getByRole('button', { name: 'Leave the song out' }).click();
      await expect(strip(vic).locator('[data-said]')).toContainText('Grace: Amazing Grace is left out');
      await expect(vic.locator('.pl-pane .pl-item', { hasText: 'Amazing Grace' })).toContainText(
        /Don’t skip/,
      );
      await expect(sam.locator('.songs li', { hasText: 'Come, Thou Fount' })).toContainText('D');
      await expect(sam.locator('.songs li', { hasText: 'Amazing Grace' })).toContainText('Left out');
      await shot(sam, 'W22.0');
    },
  );
  await step('W22.d', 'Grace and Vic change different things: both are done', async () => {
    const row = vic.locator('.pl-pane .pl-item', { hasText: 'Amazing Grace' });
    await row.getByRole('button', { name: 'Don’t skip' }).click();
    await expect(sam.locator('.songs li', { hasText: 'Amazing Grace' })).not.toContainText('Left out');
    await expect(sam.locator('.songs li', { hasText: 'Come, Thou Fount' }).locator('.k')).toContainText('D');
    await shot(sam, 'W22.d');
  });
  await step('W22.e', 'it was wrong: undone on the iPad', async () => {
    await toSong(grace, 'Come, Thou Fount');
    await setKey(grace, 'F');
    await expect(sam.locator('.songs li', { hasText: 'Come, Thou Fount' }).locator('.k')).toContainText('F');
    await say(grace, 'notice').getByRole('button', { name: 'Back to D' }).click();
    await expect(sam.locator('.songs li', { hasText: 'Come, Thou Fount' }).locator('.k')).toContainText('D');
    await shot(sam, 'W22.e');
  });
  await step(
    'W22.b W15.a',
    'an iPad that is offline: the booth sees who lacks it, and its owner sets it by hand',
    async () => {
      await openSong(sam, 'It Is Well');
      await expect(strip(vic).locator('[data-crew]')).toHaveAttribute('data-crew', '3');
      await sam.context().setOffline(true);
      await expect(pill(sam)).toContainText('Not following', { timeout: 20_000 });
      await shot(sam, 'W22.b');
      await sam.locator('.key').click();
      await sam
        .getByRole('group', { name: /Everyone is in/ })
        .getByRole('button', { name: /^A( |$)/ })
        .click();
      await expect(keyOn(sam)).toHaveAttribute('data-key', 'A');
      await shot(sam, 'W15.a');
      await sam.context().setOffline(false);
    },
  );
  await step('W15.b', 'the song that is on: a new key waits for a touch', async () => {
    await first(vic, 'It Is Well');
    await expect(chart(leah).locator('section.now')).toContainText('Verse 1');
    await toSong(grace, 'It Is Well');
    await setKey(grace, 'A');
    await expect(say(leah, 'key')).toContainText('Now in A for everyone (Grace)', { timeout: 2000 });
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'G');
    await shot(leah, 'W15.b');
    await say(leah, 'key').getByRole('button', { name: 'Show it' }).click();
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'A');
  });
  await step('W25.1 W25.2 W25.b', 'the chorus again: every chart goes back to it, and says so', async () => {
    const chips = await order(vic).allTextContents();
    const c = chips.indexOf('C');
    // Half a second, from the press to the chart (FOLL-4).
    await order(vic).nth(c).click();
    await expect(chart(leah).locator('section.now')).toContainText('Chorus', { timeout: 700 });
    await order(vic)
      .nth(c - 1)
      .click();
    await expect(chart(leah).locator('section.now')).toContainText('Verse 1');
    await order(vic).nth(c).click();
    await expect(chart(leah).locator('section.now')).toContainText('Chorus');
    await shot(leah, 'W25.1');
  });
  await step(
    'W25.3',
    'a verse that is not in the order is one press for Vic, and in every chart',
    async () => {
      await expect(vic.locator('[data-unplanned]')).toContainText('Verse 2');
      await shot(vic, 'W25.3');
      await vic.locator('[data-unplanned]').getByRole('button', { name: 'Verse 2' }).click();
      await expect(chart(leah).locator('section.now')).toContainText('Verse 2');
      await expect(order(vic).locator('xpath=self::*[@aria-current="step"]')).toHaveText('V2');
      await expect(vic.locator('[data-unplanned]')).toHaveCount(0);
    },
  );
  await step('W25.d', 'she goes up in the middle: each touches +1, only for themselves', async () => {
    await leah.locator('.key').click();
    await leah.getByRole('button', { name: /^\+1 B/ }).click();
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'B');
    await expect(keyOn(grace)).toHaveAttribute('data-key', 'A');
    await shot(leah, 'W25.d');
  });
  await step(
    'W25.f',
    'whoever turned by hand sees where the band is, and is back with one touch',
    async () => {
      await leah.locator('nav button').first().click();
      await expect(pill(leah)).toContainText('Back to the band');
      await expect(pill(leah)).toContainText('Verse 2');
      await shot(leah, 'W25.f');
      await pill(leah).click();
      await expect(pill(leah)).toContainText('With the band');
    },
  );
  await step('W25.e', 'she ends early: the next song comes with the next press', async () => {
    await vic.keyboard.press('PageDown');
    await first(vic, 'Come, Thou Fount');
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
    // The lift was only for that song.
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'D');
    await shot(leah, 'W25.e');
  });
  await end(vic);
});
