import { expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  BOOTH,
  button,
  chart,
  dayOf,
  end,
  first,
  IPAD,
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
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';
import { PEER_ARGS } from './venue.ts';

/**
 * The hub is gone, or was never there (docs/prd/15 W29, W32, and W14, W15, W28, W30 without it), and what is left after a service
 * (W31, W33, W34). The devices of the band hear each other directly as well as through the hub.
 */
closeContextsAfterEach(test);
// Two pages of one browser find each other by their plain addresses: a container has nobody to ask for a hidden one.
test.use({ launchOptions: { args: [...CHROMIUM_ARGS, ...PEER_ARGS] } });
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-away', 0), portOf('worship-away', 1));
});
test.afterAll(() => w?.stop());
const back = async () => {
  if (!(await fetch(`http://localhost:${w.hub.port}/api/v1/health`).catch(() => undefined)))
    await w.hub.start();
};
test.afterEach(async () => {
  await back();
  await w.quiet();
});
/** Linked to this many others, so that it goes on without the hub. */
const linked = (page: Page, n: number) =>
  expect
    .poll(
      () =>
        page.evaluate(() =>
          (globalThis as unknown as { ordoBand: { talk?: { linked(): number } } }).ordoBand.talk?.linked(),
        ),
      {
        timeout: 40_000,
      },
    )
    .toBeGreaterThanOrEqual(n);

test('W29 The connection goes; W15.h, W28.a, W30.g without the hub', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  await w.plan('Sunday', ['well', 'grace']);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  /** Her network keeps devices from each other, as a guest network does. */
  const tom = await w.ipad(browser, 'Tom', 'Bass', IPAD, false);
  await live(vic, 'Sunday');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  for (const p of [grace, leah, tom]) await openSong(p, 'It Is Well');
  await linked(grace, 2);
  await linked(leah, 2);
  await order(vic).nth(2).click();
  for (const p of [grace, leah, tom]) await expect(nowIn(p)).toContainText('Chorus');

  await step('W29.1 W29.2 W29.b', 'the hub dies: the booth goes on, and linked iPads with it', async () => {
    w.hub.kill();
    await expect(async () => {
      await order(vic).nth(3).click({ timeout: 1000 });
      await expect(nowIn(leah)).toContainText('Verse 2', { timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    await expect(nowIn(grace)).toContainText('Verse 2');
    await expect(pill(leah)).toContainText('With the band');
    await shot(leah, 'W29.2');
    await shot(vic, 'W29.b');
  });
  await step('W29.3 W29.f W29.j', 'the one that hears nobody says so, and keeps its chart', async () => {
    await expect(pill(tom)).toContainText('Not following', { timeout: 20_000 });
    await expect(nowIn(tom)).toContainText('Chorus');
    await shot(tom, 'W29.3');
  });
  await step('W15.h', 'a key for everyone goes on as well, from any iPad', async () => {
    await setKey(grace, 'C');
    // The song is being played: the new key waits for a touch (W15.b).
    await say(leah, 'key').getByRole('button', { name: 'Show it' }).click();
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'C');
    await expect(vic.locator('[data-said]')).toContainText('Grace: It Is Well in C');
    await shot(grace, 'W15.h');
  });
  await step('W28.a', 'a song that is not in the plan is on each iPad', async () => {
    await leah.getByRole('button', { name: '☰ Set' }).click();
    await leah.getByRole('button', { name: 'Find any song' }).click();
    await leah.getByRole('searchbox').fill('holy');
    await leah.locator('.checks li', { hasText: 'Holy' }).getByRole('button', { name: 'Open' }).click();
    await expect(chart(leah)).toContainText('Verse 1');
    await shot(leah, 'W28.a');
    await leah.getByRole('button', { name: /☰ Set|‹ Back/ }).click();
  });
  await step(
    'W30.g W29.c',
    'an iPad that starts again has its set and its place, and lost the others',
    async () => {
      await reload(leah);
      await expect(leah.locator('.set, .chart')).toBeVisible();
      if (await leah.locator('.set').isVisible()) await openSong(leah, 'It Is Well');
      await expect(pill(leah)).toContainText('Not following', { timeout: 20_000 });
      await shot(leah, 'W30.g');
    },
  );
  await step('W32.c', 'a code each way, and it hears the band again', async () => {
    const say = (p: Page, how: string, arg?: string) =>
      p.evaluate(
        async ([how, arg]) => {
          const t = (
            globalThis as unknown as { ordoBand: { talk: Record<string, (x?: string) => Promise<unknown>> } }
          ).ordoBand.talk;
          return t[how!]!(arg);
        },
        [how, arg] as const,
      );
    await pill(leah).click();
    await leah.getByRole('button', { name: 'Show my code' }).click();
    await shot(leah, 'W32.c');
    // What the camera of the other iPad would read, and what it shows in turn.
    const code = await leah.locator('[data-qr]').getAttribute('data-qr');
    const answer = (await say(grace, 'readCode', code!)) as { show: string };
    expect(answer.show).toBeTruthy();
    expect(await say(leah, 'readCode', answer.show)).toEqual({ done: true });
    await leah.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pill(leah)).not.toContainText('Not following');
    await order(vic).nth(1).click();
    await expect(nowIn(leah)).toContainText('Verse 1');
  });
  await step('W29.4 W29.g', 'the hub is back: nobody jumps, and everyone follows again', async () => {
    await back();
    await expect(pill(tom)).toContainText('With the band', { timeout: 60_000 });
    await expect(nowIn(tom)).toContainText('Verse 1');
    await order(vic).nth(2).click();
    for (const p of [grace, leah, tom]) await expect(nowIn(p)).toContainText('Chorus');
    // What was said meanwhile is everybody's.
    await say(tom, 'key').getByRole('button', { name: 'Show it' }).click();
    await expect(keyOn(tom)).toHaveAttribute('data-key', 'C');
    await shot(tom, 'W29.4');
  });
  await step('W29.h', 'the booth’s computer goes: the charts stay, and follow again', async () => {
    const ctx = vic.context();
    await vic.goto('about:blank');
    await leah.waitForTimeout(6000);
    await expect(nowIn(leah)).toContainText('Chorus');
    await vic.goto(`${w.url}/#/live`);
    expect(ctx.pages().length).toBeGreaterThan(0);
    await expect(async () => {
      await order(vic).nth(3).click({ timeout: 1000 });
      await expect(nowIn(leah)).toContainText('Verse 2', { timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    await shot(leah, 'W29.h');
  });
});

test('A song of no set: the hub and the booth are gone, and it says so', async ({ browser }) => {
  test.setTimeout(150_000);
  const vic = w.admin;
  await w.plan('Both gone', ['well', 'grace']);
  const ida = await w.ipad(browser, 'Ida');
  const max = await w.ipad(browser, 'Max');
  await live(vic, 'Both gone');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await linked(ida, 2);
  await linked(max, 2);
  await ida.getByRole('button', { name: 'Find any song' }).click();
  await ida.locator('.checks li', { hasText: 'Holy' }).getByRole('button', { name: 'Open' }).click();
  await expect(pill(ida)).toContainText('It Is Well');
  w.hub.kill();
  await test.step('the booth goes on without the hub: there is a way back', async () => {
    await expect(async () => {
      await first(vic, 'Amazing Grace');
      await expect(pill(ida)).toContainText('Amazing Grace', { timeout: 3000 });
    }).toPass({ timeout: 40_000 });
    await expect(pill(ida)).toContainText('Back to the band');
  });
  await test.step('the booth goes too: another iPad is still there, but not the band', async () => {
    await vic.goto('about:blank');
    await expect(pill(ida)).toContainText('Not following', { timeout: 30_000 });
    await linked(ida, 1);
  });
  // Booth kept the service, and would go on with it in the next test.
  await back();
  await vic.goto(`${w.url}/#/live`);
  await end(vic);
  await expect(strip(vic)).toHaveCount(0);
});

test('W27.e The talk without the hub; W29.d Booth is loaded again; W29.i the spare goes on', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  const sermon = await w.ask<{ id: string }>(vic, 'POST', 'presentations', {
    title: 'Sermon',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides: [{ id: 'one', objects: [], notes: '' }] }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['s'] }],
    archived: false,
  });
  const p = await w.plan('With a talk', ['well', { title: 'Sermon' }, 'fount']);
  p.items[1] = { id: p.items[1]!.id, kind: 'presentation', presentationId: sermon.id };
  await w.ask(vic, 'PUT', `playlists/${p.id}`, p);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const spare = await w.signedIn(browser, 'Ruth', BOOTH, 'run');
  await live(spare, 'With a talk');
  await live(vic, 'With a talk');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await openSet(grace, 'With a talk');
  await openSong(grace, 'It Is Well');
  await expect(pill(grace)).toContainText('With the band');
  await linked(grace, 2);
  w.hub.kill();
  await step('W27.e', 'the talk, and no hub: ordo asks to be left open', async () => {
    await expect(async () => {
      await first(vic, 'Sermon');
      await expect(chart(grace)).toHaveAttribute('data-song', 'Come, Thou Fount', { timeout: 3000 });
    }).toPass({ timeout: 40_000 });
    await expect(say(grace, 'talk')).toContainText('Leave ordo open during the talk', { timeout: 30_000 });
    await shot(grace, 'W27.e');
  });
  await step(
    'W29.d',
    'Booth is loaded again without the hub: it comes back, and the iPad waits for it',
    async () => {
      await reload(vic);
      await expect(strip(vic)).toBeVisible({ timeout: 40_000 });
      await expect(pill(grace)).toContainText('Not following', { timeout: 30_000 });
      await expect(chart(grace)).toHaveAttribute('data-song', 'Come, Thou Fount');
      await shot(grace, 'W29.d');
    },
  );
  await step(
    'W29.i W32.h',
    'the booth’s computer dies too: the spare goes on, and the iPad with it',
    async () => {
      await vic.goto('about:blank');
      // It was open beside the first one, and runs the same service since the hub is gone.
      await expect(strip(spare)).toBeVisible();
      await first(spare, 'Come, Thou Fount');
      await order(spare).nth(1).click();
      await expect(pill(grace)).toContainText('With the band', { timeout: 20_000 });
      await expect(nowIn(grace)).toContainText('Here I');
      await shot(grace, 'W29.i');
    },
  );
});

test('W14.f The band alone where there is no hub; W32 a weekend without it', async ({ browser }) => {
  test.setTimeout(180_000);
  await w.plan('Friday', ['well', 'fount'], { serviceDate: dayOf(1) });
  await w.plan('Saturday', ['grace'], { serviceDate: dayOf(2) });
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const leah = await w.ipad(browser, 'Leah');
  for (const p of [grace, leah]) await openSet(p, 'Friday');
  await step('W32.1', 'before leaving: every set is on the iPad', async () => {
    await leah.getByRole('button', { name: /Am I ready/ }).click();
    await expect(leah.locator('[data-check="Charts and PDFs"]')).toHaveAttribute('data-ok', 'true');
    await leah.getByRole('button', { name: '‹ Back' }).click();
    await linked(grace, 1);
    await shot(grace, 'W32.1');
  });
  w.hub.kill();
  await step('W14.f W32.2', 'Grace leads without a hub', async () => {
    await openSong(leah, 'It Is Well');
    await grace.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(grace, 'It Is Well');
    await expect(pill(leah)).toContainText(/Grace/, { timeout: 15_000 });
    await pill(leah).click();
    if (await leah.locator('dialog.sheet').isVisible())
      await leah.locator('dialog.sheet').getByRole('button', { name: /Grace/ }).first().click();
    await expect(pill(leah)).toContainText('With Grace');
    await grace.locator('nav[aria-label=Order] button').nth(2).click();
    await expect(nowIn(leah)).toContainText('Chorus');
    await shot(leah, 'W14.f');
  });
  await step('W32.3 W32.f', 'a key and an order, for everyone who is here', async () => {
    await setKey(grace, 'G');
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'G');
    await toSong(grace, 'Come, Thou Fount');
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
    await shot(leah, 'W32.3');
  });
  await step('W32.j W32.4', 'a note typed there goes home by itself', async () => {
    await chart(leah)
      .locator('section')
      .getByRole('button', { name: /^Verse 1/ })
      .first()
      .click();
    await leah.locator('dialog.sheet').getByRole('button', { name: 'Hold', exact: true }).click();
    await expect(chart(leah).locator('.note', { hasText: 'Hold' })).toContainText('not sent yet');
    await shot(leah, 'W32.j');
    await back();
    await expect(chart(leah).locator('.note', { hasText: 'Hold' })).not.toContainText('not sent yet', {
      timeout: 70_000,
    });
    const tom = await w.ipad(browser, 'Tom', 'Bass');
    await openSet(tom, 'Friday');
    await openSong(tom, 'Come, Thou Fount');
    await expect(chart(tom).locator('.note', { hasText: 'Hold' })).toBeVisible();
  });
});

test('W31 The second service; W33 keep what we learned; W34 report the songs', async ({ browser }) => {
  test.setTimeout(200_000);
  const vic = w.admin;
  await w.plan('Early service', ['well', 'fount'], { serviceTime: '09:00' });
  const late = await w.plan('Late service', ['well', 'grace'], { serviceTime: '11:00' });
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await live(vic, 'Early service');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await expect(pill(grace))
    .toBeAttached({ timeout: 1000 })
    .catch(() => {});
  if (await grace.locator('.set').isVisible()) {
    if ((await grace.locator('.set').getAttribute('data-set')) !== 'Early service')
      await say(grace, 'booth').getByRole('button').click();
    else await openSong(grace, 'It Is Well');
  }
  await expect(chart(grace)).toHaveAttribute('data-song', 'It Is Well');
  await setKey(grace, 'A');
  await expect(vic.locator('[data-said]')).toContainText('It Is Well in A');
  await chart(grace)
    .locator('section')
    .getByRole('button', { name: /^Chorus/ })
    .first()
    .click();
  await grace.locator('dialog.sheet').getByRole('button', { name: 'Drums out' }).click();
  await chart(grace)
    .locator('section')
    .getByRole('button', { name: /^Verse 1/ })
    .first()
    .click();
  await grace.locator('dialog.sheet').getByText('Something is wrong here').click();
  await grace.locator('dialog.sheet .wrongs button').first().click();
  await end(vic);

  await step('W31.a W31.0', 'the next service is another plan: take over what was changed', async () => {
    await live(vic, 'Late service');
    const over = vic.locator('[data-take-over]');
    await expect(over).toContainText('Take over today’s changes?');
    await expect(over).toContainText('It Is Well');
    await expect(over).toContainText('in A');
    await shot(vic, 'W31.a');
    await over.getByRole('button', { name: 'Take it', exact: true }).click();
    await expect(over).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await w.ask<{ items: { band?: { key?: string } }[] }>(vic, 'GET', `playlists/${late.id}`)).items[0]
            ?.band?.key,
      )
      .toBe('A');
  });
  await step('W31.d W31.c', 'the iPad opens the next set by itself or with one touch', async () => {
    await grace.getByRole('button', { name: '☰ Set' }).click();
    if ((await grace.locator('.set').getAttribute('data-set')) !== 'Late service') {
      await grace.getByRole('button', { name: 'Other sets' }).click();
      await grace
        .locator('.checks li', { hasText: 'Late service' })
        .getByRole('button', { name: 'Open' })
        .click();
    }
    await expect(grace.locator('.set')).toHaveAttribute('data-set', 'Late service');
    await expect(grace.locator('.songs li').first()).toContainText('A');
    await shot(grace, 'W31.0');
  });
  const list = vic.getByRole('dialog', { name: 'What was different' });
  await step('W33.0 W24.i', 'one short list: what is probably for good stands first', async () => {
    await vic.evaluate(() => {
      location.hash = '#/playlists';
    });
    await vic.locator('[data-to-settle]').click();
    await expect(list.locator('.after h3').first()).toHaveText('Marked as wrong');
    await expect(list).toContainText('played in A, planned in D');
    await expect(list.locator('[data-left="It Is Well"]', { hasText: 'Drums out' })).toBeVisible();
    await shot(vic, 'W33.0');
    await list.getByRole('button', { name: 'It is right now' }).first().click();
    await expect(list.locator('h3', { hasText: 'Marked as wrong' })).toHaveCount(0);
    await list
      .locator('[data-left="It Is Well"]', { hasText: 'Drums out' })
      .getByRole('button', { name: 'Keep for the song' })
      .click();
    await expect(list.locator('[data-left="It Is Well"]', { hasText: 'Drums out' })).toHaveCount(0);
  });
  await step('W33.b', 'what worked for Jo is a version with a name, not the rule', async () => {
    await list.getByRole('button', { name: 'A for somebody…' }).click();
    const ask = vic.getByRole('dialog', { name: 'It Is Well in A' });
    await ask.getByLabel('For whom?').fill('Jo');
    await shot(vic, 'W33.b');
    await ask.getByRole('button', { name: 'Keep' }).click();
    await expect(list.locator('[data-after] [data-left="It Is Well"]')).toHaveCount(0);
    const song = await w.ask<{ meta: { key?: string; variants?: { name: string; key: string }[] } }>(
      vic,
      'GET',
      `presentations/${w.songs.well.id}`,
    );
    expect(song.meta.key).toBe('D');
    expect(song.meta.variants).toEqual([{ name: 'Jo', key: 'A' }]);
    await list.getByRole('button', { name: 'Close' }).first().click();
  });
  await step('W34.0 W34.a W34.c', 'the songs of a time, those without a number first', async () => {
    await vic
      .getByRole('button', { name: /Past services/ })
      .first()
      .click();
    await vic.getByRole('button', { name: 'Songs played, for CCLI…' }).click();
    const played = vic.getByRole('dialog', { name: 'Songs played' });
    const row = played.locator('[data-song="It Is Well"]');
    await expect(row).toBeVisible();
    // Only what was on the screens: "Come, Thou Fount" was planned (W34.c).
    await expect(played.locator('[data-song="Come, Thou Fount"]')).toHaveCount(0);
    await shot(vic, 'W34.0');
    const before = Number(await row.locator('td').nth(3).textContent());
    await row.getByRole('button', { name: 'It Is Well' }).click();
    await played.getByRole('button', { name: 'Take out' }).first().click();
    if (before > 1) await expect(row.locator('td').nth(3)).toHaveText(String(before - 1));
    else await expect(row).toHaveCount(0);
    await played.getByLabel('Add a song that was played').selectOption({ label: 'Come, Thou Fount' });
    await expect(played.locator('[data-song="Come, Thou Fount"]')).toBeVisible();
    await shot(vic, 'W34.c');
    const [file] = await Promise.all([
      vic.waitForEvent('download'),
      played.getByRole('button', { name: 'Save as a table' }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(/^songs .*\.csv$/);
  });
});
