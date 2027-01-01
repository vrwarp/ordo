import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  BOOTH,
  button,
  chart,
  dayOf,
  end,
  first,
  GRACE,
  IPAD,
  keyOn,
  live,
  nowIn,
  openSet,
  openSong,
  order,
  PHONE,
  pill,
  say,
  setKey,
  shot,
  someId,
  step,
  strip,
  toSong,
  WELL,
  wellSheet,
  reload,
} from './bandweek.ts';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { roomsUp } from './roomshelpers.ts';
import { PEER_ARGS } from './venue.ts';

/**
 * What goes wrong with a musician's iPad before and during a service (docs/prd/15 W6, W7, W9, W10, W12, W13, W15, W19, W21, W22,
 * W25, W27, W29 to W32, W35, W36): an old copy, no access, two services at once, a sleeping iPad, and what the pedal does then.
 */
closeContextsAfterEach(test);
test.use({ launchOptions: { args: [...CHROMIUM_ARGS, ...PEER_ARGS] } });
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-late', 0), portOf('worship-late', 1));
});
test.afterAll(() => w?.stop());
test.afterEach(() => w.quiet());

const more = async (page: Page, what: string) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.checks li', { hasText: what }).getByRole('button').click();
};
const back = (page: Page) => page.getByRole('button', { name: '‹ Back' }).click();
const close = (page: Page) =>
  page.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
const mine = async (page: Page, label: string, value: string) => {
  await page.getByRole('button', { name: 'My chart' }).click();
  await page.getByRole('group', { name: label }).getByRole('button', { name: value, exact: true }).click();
  if (await page.locator('dialog.sheet').isVisible()) await close(page);
};
const anon = async (browser: Browser, size = IPAD) => {
  const p = await (await w.context(browser, size)).newPage();
  p.setDefaultTimeout(15_000);
  return p;
};
const goLive = async (page: Page, plan: string, title: string) => {
  await live(page, plan);
  // With several rooms it says in which.
  await page.getByRole('button', { name: /^Go live (with this playlist|in )/ }).click();
  await expect(strip(page)).toBeVisible({ timeout: 30_000 });
  await first(page, title);
};
/** Its service worker has the page, so that it opens without a network. */
const kept = async (page: Page) => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await reload(page);
  await expect(page.locator('.set')).toBeVisible();
};
/** As a pedal, or the iPad, stops a page and lets it go on. */
const asleep = async (page: Page, run: () => Promise<void>) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Debugger.enable');
  await cdp.send('Debugger.pause');
  void cdp.send('Runtime.evaluate', { expression: '1' }).catch(() => {});
  await run();
  await cdp.send('Debugger.resume');
  await cdp.send('Debugger.disable');
};

test('The link, an old copy, and what was never fetched', async ({ browser }) => {
  test.setTimeout(200_000);
  const plan = await w.plan('Sunday', ['well', { song: 'grace', band: { key: 'A' } }]);
  await step('W6.c W7.b', 'the link opens before she signed in: it asks, once', async () => {
    const p = await anon(browser);
    await p.goto(`${w.url}/band/#set=${plan.id}`);
    await expect(p.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(p.locator('body')).not.toContainText('It Is Well');
    await shot(p, 'W6.c');
  });
  await step(
    'W6.e',
    'the link reaches somebody without access: nothing of the set, and who to ask',
    async () => {
      const p = await w.signedIn(browser, 'Zoe', IPAD, 'view', '/band/');
      const people = await w.ask<
        { people?: { id: string; name: string }[] } | { id: string; name: string }[]
      >(w.admin, 'GET', 'people');
      const zoe = (Array.isArray(people) ? people : (people.people ?? [])).find((x) => x.name === 'Zoe')!;
      await w.ask(w.admin, 'PUT', `people/${zoe.id}`, { booth: 'none' });
      await p.goto(`${w.url}/band/#set=${plan.id}`);
      await expect(p.locator('body')).toContainText('Ask whoever looks after ordo in your church');
      await expect(p.locator('body')).not.toContainText('It Is Well');
      await shot(p, 'W6.e');
    },
  );
  await step('W7.d', 'an invitation that has run out says so', async () => {
    const p = await anon(browser);
    await p.goto(`${w.url}/#/invite/0123456789abcdefghijkl`);
    await p.goto(`${w.url}/band/#code=AAAA-BBBBB-CCCCC`);
    await expect(p.locator('[role=alert]')).toContainText(/code/i);
    await shot(p, 'W7.d');
  });
  const leah = await w.ipad(browser, 'Leah');
  await step('W7.c', 'another browser is empty at first, and fetches by itself', async () => {
    const again = await w.ipad(browser, 'Leah');
    await expect(again.locator('.songs li')).toHaveCount(2);
    await shot(again, 'W7.c');
  });
  await kept(leah);
  await leah.context().setOffline(true);
  await w.plan('Added later', ['fount', 'well'], { serviceDate: dayOf(1) });
  await step('W9.b W32.e', 'she is offline: the copy opens, and there may be changes', async () => {
    await reload(leah);
    await expect(leah.locator('.net')).toContainText('there may be changes');
    await expect(leah.locator('.songs li')).toHaveCount(2);
    await shot(leah, 'W9.b');
  });
  await step('W13.a W32.b', 'what was never fetched is not there, and she knows it', async () => {
    await leah.getByRole('button', { name: 'Other sets' }).click();
    await expect(leah.locator('.page')).not.toContainText('Added later');
    await expect(leah.locator('.page')).toContainText('Sunday');
    await shot(leah, 'W13.a');
    await back(leah);
  });
  await step('W9.a W13.d', 'it looks again by itself once there is a connection', async () => {
    await leah.context().setOffline(false);
    await expect(leah.locator('.net')).toHaveCount(0, { timeout: 70_000 });
    await leah.getByRole('button', { name: 'Other sets' }).click();
    await expect(leah.locator('.page')).toContainText('Added later');
    await back(leah);
    await shot(leah, 'W9.a');
  });
  await step('W13.e', 'her sign-in has ended: the set stays open', async () => {
    await leah.context().clearCookies();
    await reload(leah);
    await expect(leah.locator('.net')).toContainText(
      'Your sign-in has ended. What is here opens all the same',
    );
    await openSong(leah, 'It Is Well');
    await expect(chart(leah)).toContainText('Verse 1');
    await shot(leah, 'W13.e');
  });
});

test('A PIN sign-in ends while ordo stays open: it says so, and one button leads back', async ({
  browser,
}) => {
  test.setTimeout(200_000);
  const hub = HubProcess.fresh(portOf('worship-late', 2));
  await hub.start();
  try {
    const url = `http://op.localhost:${hub.port}`;
    const p = await anon(browser);
    const pin = async () => {
      await p.locator('input.pin').fill('246810');
      await p.getByRole('button', { name: 'OK' }).click();
    };
    /** Nobody waits twelve hours here. */
    const over = () => {
      const db = new DatabaseSync(join(hub.dataDir, 'ordo.db'));
      db.exec('PRAGMA busy_timeout = 5000; UPDATE sessions SET expires_at = 1');
      db.close();
    };
    await p.goto(`${url}/band/`);
    await p.getByRole('link', { name: 'Sign in' }).click();
    await pin();
    await button(p, 'Guitar').click();
    const songs: string[] = [];
    for (const text of [WELL, GRACE])
      songs.push((await w.ask<{ id: string }>(p, 'POST', 'import/songselect', { text })).id);
    for (const [name, days] of [
      ['Sunday', 0],
      ['Next week', 7],
    ] as const)
      await w.ask(p, 'POST', 'playlists', {
        name,
        serviceDate: dayOf(days),
        items: songs.map((id) => ({ id: someId(), kind: 'presentation', presentationId: id })),
      });
    await expect(p.locator('.set')).toContainText('Amazing Grace', { timeout: 20_000 });
    const signedIn = p.locator('[data-check="Signed in"]');
    await step('W19.0', '"Am I ready?" knows when a PIN ends', async () => {
      await p.locator('[data-ready]').click();
      await expect(signedIn).toContainText(/Until .*\d:\d\d/);
      await expect(signedIn).toHaveAttribute('data-ok', 'true');
      await back(p);
    });
    await openSet(p, 'Next week');
    const ended = 'Your sign-in has ended. What is here opens all the same';
    await step('W13.e', 'it ends under the open set, and she comes back to that set', async () => {
      over();
      await expect(p.locator('.net')).toContainText(ended, { timeout: 20_000 });
      await shot(p, 'W13.e-pin');
      await p.locator('[data-ready]').click();
      await expect(signedIn).toHaveAttribute('data-ok', 'false');
      await expect(signedIn).toContainText('has ended');
      await signedIn.getByRole('button', { name: 'Sign in' }).click();
      await pin();
      await expect(signedIn).toHaveAttribute('data-ok', 'true', { timeout: 30_000 });
      await back(p);
      await expect(p.locator('.set')).toHaveAttribute('data-set', 'Next week');
      await expect(p.locator('.net')).toHaveCount(0);
      over();
      await p.locator('.net').getByRole('button', { name: 'Sign in' }).click({ timeout: 20_000 });
      await pin();
      await expect(p.locator('.set')).toHaveAttribute('data-set', 'Next week', { timeout: 30_000 });
      await expect(p.locator('.net')).toHaveCount(0);
    });
    await step('W13.e', 'it ends under an open chart, and she comes back to her place in it', async () => {
      await openSong(p, 'Amazing Grace');
      await p.locator('nav[aria-label=Order] button').nth(1).click();
      await expect(chart(p)).toHaveAttribute('data-at', '1');
      over();
      await expect(say(p, 'signin')).toContainText('Your sign-in has ended', { timeout: 20_000 });
      await expect(chart(p)).toContainText('Verse 1');
      await shot(p, 'W13.e-chart');
      // Once she has said so, the next song does not ask again.
      await say(p, 'signin').getByRole('button', { name: 'Not now' }).click();
      await expect(say(p, 'signin')).toHaveCount(0);
      await toSong(p, 'It Is Well');
      await expect(chart(p)).toContainText('Verse 1');
      await expect(say(p, 'signin')).toHaveCount(0);
      await toSong(p, 'Amazing Grace');
      await p.locator('nav[aria-label=Order] button').nth(1).click();
      await expect(chart(p)).toHaveAttribute('data-at', '1');
      await reload(p);
      await expect(say(p, 'signin')).toBeVisible({ timeout: 20_000 });
      // It was opened when the sign-in was new.
      await p.evaluate(() => {
        const at = JSON.parse(localStorage.getItem('ordo.band.place')!);
        localStorage.setItem('ordo.band.place', JSON.stringify({ ...at, t: at.t - 12 * 3600_000 }));
      });
      await say(p, 'signin').getByRole('button', { name: 'Sign in' }).click();
      await pin();
      await expect(chart(p)).toHaveAttribute('data-song', 'Amazing Grace', { timeout: 30_000 });
      await expect(chart(p)).toHaveAttribute('data-at', '1');
      await expect(say(p, 'signin')).toHaveCount(0);
      await p.getByRole('button', { name: '☰ Set' }).click();
      await expect(p.locator('.set')).toHaveAttribute('data-set', 'Next week');
    });
    await step('W13.e', 'and to her place in a song of no set', async () => {
      await button(p, 'Find any song').click();
      await p.getByRole('searchbox').fill('wretch like me');
      await p
        .locator('.checks li', { hasText: 'Amazing Grace' })
        .getByRole('button', { name: 'Open', exact: true })
        .click();
      await p.locator('nav[aria-label=Order] button').nth(1).click();
      await expect(chart(p)).toHaveAttribute('data-at', '1');
      over();
      await say(p, 'signin').getByRole('button', { name: 'Sign in' }).click({ timeout: 20_000 });
      await pin();
      await expect(chart(p)).toHaveAttribute('data-song', 'Amazing Grace', { timeout: 30_000 });
      await expect(chart(p)).toHaveAttribute('data-at', '1');
    });
  } finally {
    hub.kill();
  }
});

test('A PDF: missing pages, not for guests, marks, another order', async ({ browser }) => {
  test.setTimeout(240_000);
  const song = `presentations/${w.songs.well.id}`;
  const attach = async (name: string) => {
    await w.admin.goto(`${w.url}/#/edit/${w.songs.well.id}`);
    await w.admin.locator('[data-song-chart-open]').click();
    await w.admin.getByRole('tab', { name: 'PDFs' }).click();
    await w.admin
      .locator('[data-pdf-input]')
      .setInputFiles({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: wellSheet('D') });
    await expect(w.admin.locator(`[data-pdf="${name}"]`)).toContainText('sections found', {
      timeout: 30_000,
    });
    await w.admin.keyboard.press('Escape');
    await button(w.admin, 'Save').click();
  };
  await attach('It Is Well in D');
  await expect
    .poll(async () => (await w.ask<{ meta: { pdfs?: unknown[] } }>(w.admin, 'GET', song)).meta.pdfs?.length, {
      timeout: 30_000,
    })
    .toBe(1);
  await w.plan('With a PDF', ['well', 'grace']);
  await step('W13.b W19.i', 'a page that is missing: the song says it, and "Am I ready?" is no', async () => {
    const tom = await w.signedIn(browser, 'Tom', IPAD, 'view', '/band/');
    await tom.route('**/band/files/**', (r) => r.abort());
    await reload(tom);
    await button(tom, 'Bass').click();
    await openSet(tom, 'With a PDF');
    await expect(tom.locator('.set')).toContainText(/0 of \d+ pages here/);
    await expect(tom.locator('[data-ready]')).toHaveAttribute('data-ready', 'no');
    await tom.locator('[data-ready]').click();
    await expect(tom.locator('[data-check="Charts and PDFs"]')).toHaveAttribute('data-ok', 'false');
    await shot(tom, 'W19.i');
    await tom.unroute('**/band/files/**');
    await tom.getByRole('button', { name: 'Fetch them' }).click();
    await expect(tom.locator('[data-check="Charts and PDFs"]')).toHaveAttribute('data-ok', 'true', {
      timeout: 30_000,
    });
  });
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await openSet(grace, 'With a PDF');
  await step('W10.e W10.b W35.b', 'the PDF is not for guests, unless Grace says so', async () => {
    await more(grace, 'Give this set to a guest');
    const code = (await grace.locator('[data-code]').textContent())!;
    const nia = await anon(browser, PHONE);
    await nia.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
    await button(nia, 'Bass').click();
    await expect(nia.locator('.songs li').first()).toContainText('PDF not for guests');
    // On her phone the title has its room, whatever there is to say about the song.
    const title = nia.locator('.songs li').first().locator('strong');
    expect((await title.boundingBox())!.height).toBeLessThan(40);
    await shot(nia, 'W10.e');
    // W10.b: she reads it on her phone, by the chord chart.
    await openSong(nia, 'It Is Well');
    await expect(chart(nia)).toContainText('Verse 1');
    await expect(nia.locator('[data-pdf]')).toHaveCount(0);
    await shot(nia, 'W10.b');
    await back(grace);
  });
  await openSong(grace, 'It Is Well');
  await mine(grace, 'This song opens as', 'PDF: It Is Well in D').catch(async () => {
    await grace
      .getByRole('group', { name: 'This song opens as' })
      .getByRole('button', { name: /It Is Well in D/ })
      .click();
    await close(grace);
  });
  await say(grace, 'unmarked').getByRole('button', { name: 'They are right' }).click();
  await step('W36.e', 'the band plays another order than the page: the page jumps', async () => {
    const at = () => grace.locator('[data-pdf]').evaluate((e) => e.scrollTop);
    const nav = grace.locator('nav[aria-label=Order] button');
    await nav.nth(3).click();
    await expect.poll(at).toBeGreaterThan(100);
    const there = await at();
    await nav.nth(1).click();
    await expect.poll(at).toBeLessThan(there - 100);
    await shot(grace, 'W36.e');
  });
  await step('W36.f', 'half a page at a time, for whoever wants it', async () => {
    await mine(grace, 'A PDF turns', 'Half a page');
    await grace.locator('nav[aria-label=Order] button').first().click();
    const at = () => grace.locator('[data-pdf]').evaluate((e) => e.scrollTop);
    const was = await at();
    const tall = await grace
      .locator('[data-page]')
      .first()
      .evaluate((e) => (e as HTMLElement).offsetHeight);
    await grace.keyboard.press('PageDown');
    await expect.poll(at).toBeGreaterThan(was);
    expect((await at()) - was).toBeLessThan(tall);
    await shot(grace, 'W36.f');
  });
});

test('Two services run at once: each iPad goes with one', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  await w.plan('English', ['well', 'grace']);
  await w.plan('Chinese', ['fount', 'grace']);
  await w.ask(vic, 'POST', 'rooms', { name: 'Chinese hall', first: 'Church' });
  await roomsUp(w.hub.port, ['chinese-hall']);
  const ruth = await w.signedIn(browser, 'Ruth', BOOTH, 'run');
  const which = (p: Page) => p.getByRole('dialog', { name: 'Which room is this computer for?' });
  await which(ruth).locator('[data-room]', { hasText: 'Chinese hall' }).click();
  await reload(vic);
  await which(vic).or(vic.locator('[data-this-room]')).first().waitFor();
  await vic.waitForTimeout(1500);
  if (await which(vic).isVisible()) await which(vic).locator('[data-room]', { hasText: 'Church' }).click();
  await expect(vic.locator('[data-this-room]')).toHaveText('Church');
  const leah = await w.ipad(browser, 'Leah');
  const dan = await w.ipad(browser, 'Dan', 'Drums');
  await goLive(vic, 'English', 'It Is Well');
  await expect(say(leah, 'booth')).toBeVisible({ timeout: 20_000 });
  await goLive(ruth, 'Chinese', 'Come, Thou Fount');
  await step('W31.b', 'both run: it asks which one, and one touch says it', async () => {
    await expect(say(leah, 'rooms')).toContainText('Two services run now', { timeout: 20_000 });
    await expect(say(leah, 'rooms')).toContainText('Chinese hall: Chinese');
    await shot(leah, 'W31.b');
    await say(leah, 'rooms').getByRole('button', { name: 'Chinese hall' }).click();
    await expect(say(leah, 'rooms')).toHaveCount(0);
    await say(leah, 'booth').getByRole('button').click();
    await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount', { timeout: 20_000 });
    await expect(pill(leah)).toContainText('Chinese hall');
  });
  await step(
    'W21.c',
    'an iPad in the other room: its pill says which, and one touch changes it',
    async () => {
      await say(dan, 'rooms').getByRole('button', { name: 'Church' }).click();
      await say(dan, 'booth').getByRole('button').click();
      await expect(pill(dan)).toContainText('Church');
      // Nothing of one is heard in the other.
      await order(vic).nth(2).click();
      await expect(nowIn(dan)).toContainText('Chorus');
      await expect(chart(leah)).toHaveAttribute('data-song', 'Come, Thou Fount');
      await pill(leah).click();
      await shot(leah, 'W21.c');
      await leah
        .getByRole('group', { name: 'Room' })
        .getByRole('button', { name: /^Church/ })
        .click();
      await close(leah);
      await expect(say(leah, 'other')).toContainText('The booth runs English', { timeout: 20_000 });
      await say(leah, 'other').getByRole('button', { name: 'Go there' }).click();
      // For the day: the choice is there after a restart.
      await reload(leah);
      await openSet(leah, 'English');
      await openSong(leah, 'It Is Well');
      await expect(pill(leah)).toContainText('Church', { timeout: 20_000 });
      await expect(say(leah, 'rooms')).toHaveCount(0);
    },
  );
  await end(ruth);
  await end(vic);
  await w.ask(vic, 'DELETE', 'rooms/chinese-hall');
  // Booth loads again once its rooms are others.
  await vic.goto(w.url);
  await expect(vic.locator('nav.nav')).toBeVisible();
  await vic.waitForTimeout(3000);
});

test('W21 Before the doors open: does every iPad follow?', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  await w.plan('This week', ['well', 'fount']);
  await w.plan('Last week', ['grace'], { serviceDate: dayOf(-7) });
  const leah = await w.ipad(browser, 'Leah');
  const tom = await w.ipad(browser, 'Tom', 'Bass', IPAD, false);
  for (const p of [leah, tom]) {
    await openSet(p, 'This week');
    await openSong(p, 'It Is Well');
  }
  await step('W21.d', 'Vic is live with last week’s plan: every iPad says it, and stays', async () => {
    await goLive(vic, 'Last week', 'Amazing Grace');
    await expect(say(leah, 'other')).toContainText('The booth runs Last week');
    await expect(chart(leah)).toHaveAttribute('data-song', 'It Is Well');
    await shot(leah, 'W21.d');
    await end(vic);
  });
  await goLive(vic, 'This week', 'It Is Well');
  await step('W21.0', 'one song through: all charts move with it', async () => {
    for (const p of [leah, tom]) await expect(pill(p)).toContainText('With the band', { timeout: 20_000 });
    for (const [n, name] of [
      [2, 'Chorus'],
      [3, 'Verse 2'],
    ] as const) {
      await order(vic).nth(n).click();
      for (const p of [leah, tom]) await expect(nowIn(p)).toContainText(name);
    }
    await shot(leah, 'W21.0');
  });
  await step('W21.f W32.a', 'one that hears the hub only is named, and says it itself', async () => {
    await strip(vic).locator('[data-crew]').click();
    const list = vic.getByRole('dialog', { name: 'The band’s iPads' });
    await expect(list.locator('[data-person="Tom"]', { hasText: 'follows' })).toContainText(
      'through the hub only',
    );
    await expect(list.locator('[data-person="Leah"]', { hasText: 'follows' })).toContainText('Guitar', {
      ignoreCase: true,
    });
    await expect(list.getByRole('button', { name: 'An iPad hears nobody…' })).toBeVisible();
    await shot(vic, 'W21.f');
  });
  await step('W21.g', 'which one is this? Its line lights up', async () => {
    await tom.getByRole('button', { name: '☰ Set' }).click();
    await more(tom, 'Who has it');
    await tom.getByRole('button', { name: 'Which one is this?' }).click();
    await expect(vic.locator('[data-person="Tom"][data-lit]')).toBeVisible();
    await expect(vic.locator('[data-person="Leah"][data-lit]')).toHaveCount(0);
    await shot(vic, 'W21.g');
    await vic.keyboard.press('Escape');
    await back(tom);
    await openSong(tom, 'It Is Well');
  });
  await step('W21.a', 'an iPad that does not follow says why', async () => {
    await tom.context().setOffline(true);
    await expect(pill(tom)).toContainText('Not following', { timeout: 20_000 });
    await expect(pill(tom)).toContainText('No network');
    await shot(tom, 'W21.a');
    await tom.context().setOffline(false);
    await expect(pill(tom)).toContainText('With the band', { timeout: 60_000 });
  });
  await step('W21.h', 'the pedal turned the page: where the band is, and one touch back', async () => {
    await order(vic).nth(1).click();
    await expect(nowIn(leah)).toContainText('Verse 1');
    await leah.keyboard.press('PageDown');
    await leah.keyboard.press('PageDown');
    await expect(pill(leah)).toContainText('Back to the band');
    await shot(leah, 'W21.h');
    await pill(leah).click();
    await expect(nowIn(leah)).toContainText('Verse 1');
  });
  await step(
    'W21.b W22.a W27.d',
    'an iPad slept through changes: awake, it is where the band is',
    async () => {
      await asleep(leah, async () => {
        await order(vic).nth(3).click();
        await setKey(tom, 'A');
        await leah.waitForTimeout(6000);
      });
      await expect(nowIn(leah)).toContainText('Verse 2', { timeout: 20_000 });
      await expect(pill(leah)).toContainText('With the band');
      await say(leah, 'key').getByRole('button', { name: 'Show it' }).click();
      await expect(keyOn(leah)).toHaveAttribute('data-key', 'A');
      await shot(leah, 'W22.a');
    },
  );
  await step(
    'W21.e W25.a',
    'by the section, not by the page; and any section is one touch away',
    async () => {
      const chorus = leah.locator('nav[aria-label=Order] button').nth(2);
      const box = (await chorus.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43);
      await chorus.click();
      await expect(chart(leah)).toHaveAttribute('data-at', '2');
      await shot(leah, 'W25.a');
      await pill(leah).click();
    },
  );
  await end(vic);
});

test('W12 Practice stays practice; W15.g a guest; W19 what the iPad says of itself', async ({ browser }) => {
  test.setTimeout(200_000);
  await w.plan('Tempo', ['well', 'grace']);
  const jo = await w.ipad(browser, 'Jo', 'Guitar');
  await openSet(jo, 'Tempo');
  await step(
    'W19.e W19.f W19.h W19.l',
    'the Home Screen, the screen that stays on, and three to tick',
    async () => {
      await jo.getByRole('button', { name: /Am I ready/ }).click();
      await expect(jo.locator('[data-check="From the Home Screen"]')).toBeVisible();
      await expect(jo.locator('[data-check="The screen stays on"]')).toHaveAttribute('data-ok', 'true');
      for (const t of ['Battery', 'Do Not Disturb', 'Orientation lock'])
        await jo.locator('.checks li', { hasText: t }).getByRole('checkbox').check();
      await shot(jo, 'W19.h');
      await back(jo);
    },
  );
  await openSong(jo, 'It Is Well');
  await step(
    'W12.l W12.m',
    'the beat is a picture: it makes no sound, and starts again on a touch',
    async () => {
      await jo.evaluate(() => {
        const w = window as unknown as { sounds: number };
        w.sounds = 0;
        const Was = window.AudioContext;
        window.AudioContext = class extends Was {
          constructor() {
            super();
            w.sounds++;
          }
        };
        HTMLMediaElement.prototype.play = async () => {
          w.sounds++;
        };
      });
      const beat = jo.locator('.bpm');
      const flash = async (name: string) => {
        await beat.click();
        const sheet = jo.locator('dialog.sheet');
        await sheet.getByRole('button', { name }).click();
        await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      };
      await flash('Flash the beat');
      await expect(beat).toHaveClass(/beat/);
      await shot(jo, 'W12.l');
      await flash('Stop flashing');
      await expect(beat).not.toHaveClass(/beat/);
      await flash('Flash the beat');
      expect(await jo.evaluate(() => (window as unknown as { sounds: number }).sounds)).toBe(0);
      await flash('Stop flashing');
    },
  );
  await step('W12.n W12.f', 'hidden words and a slower beat are over once the service runs', async () => {
    await mine(jo, 'By heart: hide words', 'Half');
    await mine(jo, 'At the tempo', '80%');
    await expect(chart(jo)).toHaveClass(/hide2/);
    await goLive(w.admin, 'Tempo', 'It Is Well');
    await expect(pill(jo)).toContainText('With the band', { timeout: 20_000 });
    await expect(chart(jo)).not.toHaveClass(/hide2/);
    await shot(jo, 'W12.n');
    await end(w.admin);
  });
  await step('W15.g', 'a guest changes the key they read in, and nothing for the others', async () => {
    await jo.getByRole('button', { name: '☰ Set' }).click();
    await more(jo, 'Give this set to a guest');
    const code = (await jo.locator('[data-code]').textContent())!;
    const nia = await anon(browser);
    await nia.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
    await button(nia, 'Guitar').click();
    await openSong(nia, 'It Is Well');
    await keyOn(nia).click();
    await expect(nia.getByRole('group', { name: /^Everyone/ })).toHaveCount(0);
    await nia.getByRole('button', { name: /^\+1 / }).click();
    await shot(nia, 'W15.g');
    await expect(keyOn(nia)).toHaveAttribute('data-key', 'E');
  });
});

test('W17.a the place of a note is gone; W32.g no chords; W29.e no Wi-Fi', async ({ browser }) => {
  test.setTimeout(240_000);
  const vic = w.admin;
  const plan = await w.plan('Tonight', ['well', 'holy']);
  const leah = await w.ipad(browser, 'Leah');
  /** Her network keeps devices from each other. */
  const ben = await w.ipad(browser, 'Ben', 'Bass', IPAD, false);
  for (const p of [leah, ben]) await openSet(p, 'Tonight');
  await step('W32.g', 'a song without chords is "Words only", and says it', async () => {
    await expect(leah.locator('.songs li', { hasText: 'Holy' })).toContainText('Words only');
    await openSong(leah, 'Holy, Holy, Holy');
    await expect(chart(leah).locator('header')).toContainText('Words only');
    await shot(leah, 'W32.g');
    await toSong(leah, 'It Is Well');
  });
  await step('W17.a', 'the section of a note is gone: the note is kept, and said', async () => {
    await chart(leah)
      .locator('section')
      .getByRole('button', { name: /^Intro/ })
      .first()
      .click();
    await leah.locator('dialog.sheet').getByRole('button', { name: 'Hold', exact: true }).click();
    await expect(chart(leah).locator('.note', { hasText: 'Hold' })).toBeVisible();
    const p = await w.ask<{
      sections: { id: string; label: string }[];
      arrangements: { sectionIds?: string[] }[];
    }>(vic, 'GET', `presentations/${w.songs.well.id}`);
    const intro = p.sections.find((s) => s.label === 'Intro')!;
    const without = JSON.parse(
      JSON.stringify({ ...p, sections: p.sections.filter((s) => s.id !== intro.id) }, (_k, v) =>
        Array.isArray(v) ? v.filter((x) => x !== intro.id) : v,
      ),
    );
    await w.ask(vic, 'PUT', `presentations/${w.songs.well.id}`, without);
    await expect(chart(leah).locator('section', { hasText: 'Intro' })).toHaveCount(0, { timeout: 20_000 });
    await expect(chart(leah)).toContainText('Hold');
    await shot(leah, 'W17.a');
  });
  expect(plan.id).toBeTruthy();
  await goLive(vic, 'Tonight', 'It Is Well');
  await expect(pill(leah)).toContainText('With the band', { timeout: 20_000 });
  await openSong(ben, 'It Is Well');
  await expect(pill(ben)).toContainText('With the band', { timeout: 20_000 });
  w.hub.kill();
  await step('W29.e W30.d', 'no Wi-Fi, or no hub: it stops where it is, and turns by hand', async () => {
    await ben.context().setOffline(true);
    await expect(pill(ben)).toContainText('Not following', { timeout: 20_000 });
    await ben.locator('nav[aria-label=Order]').getByRole('button', { name: 'Verse 2' }).click();
    await expect(nowIn(ben)).toContainText('Verse 2');
    await shot(ben, 'W29.e');
    await ben.context().setOffline(false);
  });
  await w.hub.start();
  await expect(pill(ben)).toContainText(/With the band|Back to the band|Follow/, { timeout: 70_000 });
});
