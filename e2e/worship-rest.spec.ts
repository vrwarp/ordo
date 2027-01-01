import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  BOOTH,
  button,
  chart,
  dayOf,
  end,
  first,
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
  wellSheet,
  reload,
} from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';
import { startPretendPush } from './pushservice.ts';

/** What is left of docs/prd/15: two languages, one chart in two hands, paper that is old, a newer PDF, a practice nobody ended. */
closeContextsAfterEach(test);
let w: BandWeek;
let service: Awaited<ReturnType<typeof startPretendPush>>;
test.beforeAll(async ({ browser }) => {
  service = await startPretendPush(portOf('worship-rest', 2));
  w = await BandWeek.start(browser, portOf('worship-rest', 0), portOf('worship-rest', 1), {
    ORDO_PUSH_TEST_URL: service.url,
  });
});
test.afterAll(async () => {
  await w?.stop();
  await service?.close();
});
test.afterEach(() => w.quiet());

const more = async (page: Page, what: string) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.checks li', { hasText: what }).getByRole('button').click();
};
const chords = async (page: Page, song: string) => {
  await page.goto(`${w.url}/#/edit/${song}`);
  await page.locator('[data-song-chart-open]').click();
  await page.getByRole('tab', { name: 'Edit chords' }).click();
  return page.locator('[data-song-band]');
};

test('W3 Two languages, and one chart in two hands', async ({ browser }) => {
  test.setTimeout(150_000);
  const two = await w.ask<{ id: string }>(w.admin, 'POST', 'import/songselect', {
    text: `{title: 奇异恩典}
{key: G}

{comment: Verse 1}
[G]奇异[C]恩典 何等[G]甘甜
Amazing grace how sweet the sound
[G]我罪已[D]得赦免
That saved a wretch like me
`,
  });
  const plan = await w.plan('Two languages', ['well']);
  await w.ask(w.admin, 'PUT', `playlists/${plan.id}`, {
    ...(await w.ask<object>(w.admin, 'GET', `playlists/${plan.id}`)),
    items: [...plan.items, { id: 'both', kind: 'presentation', presentationId: two.id }],
  });
  const leah = await w.ipad(browser, 'Leah');
  await openSet(leah, 'Two languages');
  await step(
    'W3.d',
    'chords stand over characters; who hides that line has them over the other',
    async () => {
      await openSong(leah, '奇异恩典');
      await expect(chart(leah)).toContainText('奇异');
      await expect(chart(leah)).toContainText('Amazing');
      await shot(leah, 'W3.d');
      await leah.getByRole('button', { name: 'My chart' }).click();
      await leah
        .getByRole('group', { name: 'Language' })
        .getByRole('button', { name: 'Without 中文' })
        .click();
      await leah.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
      await expect(chart(leah).locator('section').first()).not.toContainText('奇异');
      await expect(chart(leah).locator('section b', { hasText: /^C$/ })).toBeVisible();
    },
  );
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const dan = await w.signedIn(browser, 'Dan', BOOTH, 'prepare');
  await step('W3.e', 'both change one chord: whoever saves last is asked which one', async () => {
    const put = async (p: Page, chord: string) => {
      await p
        .locator('[data-song-band] [data-section="Verse 1"] [data-row="0"]')
        .getByRole('button', { name: 'Chord over ten', exact: true })
        .click();
      await p.getByLabel('Chord', { exact: true }).fill(chord);
      await p.getByLabel('Chord', { exact: true }).press('Enter');
      await p.keyboard.press('Escape');
    };
    await chords(grace, w.songs.well.id);
    await chords(dan, w.songs.well.id);
    await put(grace, 'Em');
    await grace.keyboard.press('Control+s');
    await expect
      .poll(async () => JSON.stringify(await w.ask(w.admin, 'GET', `presentations/${w.songs.well.id}`)))
      .toContain('Em');
    await put(dan, 'F#m');
    await dan.keyboard.press('Control+s');
    const ask = dan.getByRole('dialog', { name: 'Changed by someone else' });
    await expect(ask).toContainText('Section “Verse 1”: both changed its chart');
    await shot(dan, 'W3.e');
    await ask.getByRole('button', { name: 'Save mine anyway' }).click();
    await expect
      .poll(async () => JSON.stringify(await w.ask(w.admin, 'GET', `presentations/${w.songs.well.id}`)))
      .toContain('F#m');
  });
});

test('W5 Who may do what; W9 a mistake that nobody saw', async ({ browser }) => {
  const plan = await w.plan('Sunday', ['well', 'grace'], { serviceDate: dayOf(3) });
  await step(
    'W5.d',
    'somebody who may only look: he sees the plan, and has more as soon as he is given it',
    async () => {
      const dan = await w.signedIn(browser, 'Viewer', BOOTH, 'view', '/band/');
      await expect(dan.locator('body')).toContainText('What do you play?');
      await dan.goto(`${w.url}/#/playlists/${plan.id}`);
      await expect(dan.locator('body')).toContainText('It Is Well');
      await expect(button(dan, 'Add to playlist')).toHaveCount(0);
      await shot(dan, 'W5.d');
      const all = await w.ask<{ people?: { id: string; name: string }[] } | { id: string; name: string }[]>(
        w.admin,
        'GET',
        'people',
      );
      const he = (Array.isArray(all) ? all : (all.people ?? [])).find((x) => x.name === 'Viewer')!;
      await w.ask(w.admin, 'PUT', `people/${he.id}`, { booth: 'prepare' });
      await expect(dan.getByRole('button', { name: /Add to playlist/ })).toBeVisible({ timeout: 20_000 });
    },
  );
  await step(
    'W9.e',
    'a wrong key, taken back before anybody fetched it: the band never hears of it',
    async () => {
      const leah = await w.ipad(browser, 'Leah');
      await openSet(leah, 'Sunday');
      await leah.context().setOffline(true);
      const now = async () => w.ask<{ items: { id: string }[] }>(w.admin, 'GET', `playlists/${plan.id}`);
      const item = (await now()).items[1]!.id;
      for (const key of ['B', null])
        await w.ask(w.admin, 'POST', 'band/plan', { plan: plan.id, changes: [{ item, key }] });
      await leah.context().setOffline(false);
      await reload(leah);
      await openSet(leah, 'Sunday');
      const row = leah.locator('.songs li', { hasText: 'Amazing Grace' });
      await expect(row.locator('.k')).toContainText('G');
      await expect(row).not.toContainText('Changed');
      await expect(leah.locator('.set')).not.toContainText('Amazing Grace: ');
      await shot(leah, 'W9.e');
    },
  );
});

test('W18 A practice nobody ended; W34 it does not count', async ({ browser }) => {
  test.setTimeout(150_000);
  const vic = w.admin;
  await w.plan('Friday', ['fount']);
  await live(vic, 'Friday');
  await vic.locator('[data-rehearse]').click();
  await first(vic, 'Come, Thou Fount');
  const leah = await w.ipad(browser, 'Leah');
  await openSet(leah, 'Friday');
  await openSong(leah, 'Come, Thou Fount');
  await setKey(leah, 'F');
  await step(
    'W18.b',
    'Booth is opened on Sunday: it says what is still on, and one press ends it',
    async () => {
      await vic.goto('about:blank');
      await vic.goto(`${w.url}/#/live`);
      await expect(vic.locator('[data-rehearsal]')).toBeVisible();
      await expect(vic.locator('.pl-golive')).toContainText('This playlist is being rehearsed');
      await shot(vic, 'W18.b');
      await end(vic);
      await expect(
        vic
          .getByRole('dialog', { name: 'What was different' })
          .locator('[data-after] [data-left="Come, Thou Fount"]'),
      ).toContainText('played in F');
    },
  );
  await step(
    'W34.b',
    'a practice is left out of what was played, until somebody says that it was none',
    async () => {
      const played = async () =>
        (await w.ask<{ title: string }[]>(vic, 'GET', `band/played?from=${dayOf(-1)}&to=${dayOf(1)}`)).filter(
          (x) => x.title === 'Come, Thou Fount',
        ).length;
      expect(await played()).toBe(0);
      const list = vic.getByRole('dialog', { name: 'What was different' });
      await shot(vic, 'W34.b');
      await list.getByLabel(/This was a practice/).uncheck();
      await expect.poll(played).toBe(1);
    },
  );
});

test('W18.c The notice of a service that ended works after Live is left', async () => {
  const vic = w.admin;
  const notice = vic.locator('.toast', { hasText: 'The service has ended.' });
  const list = vic.getByRole('dialog', { name: 'What was different' });
  await w.plan('Left at once', ['grace']);
  await live(vic, 'Left at once');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'Amazing Grace');
  await end(vic);
  // Left at once: what was played is not written down yet.
  await vic.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(notice).toBeVisible();
  await vic.evaluate(() => {
    location.hash = '#/playlists';
  });
  await notice.getByRole('button', { name: 'Was it a practice?' }).click();
  await list.getByLabel(/This was a practice/).check();
  await expect(list.locator('[data-after]')).toHaveAttribute('data-after', 'practice');
});

test('W18 What a rehearsal skipped is offered, to be there on Sunday or not', async () => {
  const vic = w.admin;
  const plan = await w.plan('With skips', ['grace', 'fount', 'holy']);
  const now = () =>
    w
      .ask<{ items: { skipped?: boolean; hiddenSlides?: string[] }[] }>(vic, 'GET', `playlists/${plan.id}`)
      .then((p) => p.items.map((it) => [!!it.skipped, it.hiddenSlides?.length ?? 0]));
  const row = (title: string) => vic.locator('.playlist-item-section', { hasText: title });
  await live(vic, 'With skips');
  await vic.locator('[data-rehearse]').click();
  await first(vic, 'Amazing Grace');
  await vic.locator(`[data-skip-item="${plan.items[2]!.id}"]`).click({ force: true });
  await row('Come, Thou Fount').locator('.slide-grid .thumb').nth(1).click({ button: 'right' });
  await vic.getByRole('menuitem', { name: 'Skip slide' }).click();
  await row('Amazing Grace').locator('.slide-grid .thumb').last().click({ button: 'right' });
  await vic.getByRole('menuitem', { name: 'Skip slide' }).click();
  await end(vic);
  const list = vic.getByRole('dialog', { name: 'What was different' });
  const left = (title: string) => list.locator(`[data-after="practice"] [data-left="${title}"]`);
  await expect(left('Holy, Holy, Holy')).toContainText('skipped');
  await expect(left('Come, Thou Fount')).toContainText('1 slide skipped (Verse 1)');
  await expect(left('Amazing Grace')).toContainText('1 slide skipped (Verse 3)');
  expect(await now()).toEqual([
    [false, 0],
    [false, 0],
    [false, 0],
  ]);
  for (const title of ['Holy, Holy, Holy', 'Come, Thou Fount']) {
    await left(title).getByRole('button', { name: 'Keep for With skips' }).click();
    await expect(left(title)).toHaveCount(0);
  }
  await left('Amazing Grace').getByRole('button', { name: 'Let go' }).click();
  await expect(left('Amazing Grace')).toHaveCount(0);
  expect(await now()).toEqual([
    [false, 0],
    [false, 1],
    [true, 0],
  ]);
});

test('W22 The paper is printed already; W36 a newer PDF; W11 a recording', async ({ browser }) => {
  test.setTimeout(200_000);
  const song = `presentations/${w.songs.well.id}`;
  await w.plan('Printed', ['well', 'grace']);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await openSet(grace, 'Printed');
  await step('W22.c', 'each sheet says when it was printed; later only what changed', async () => {
    await grace.evaluate(() => {
      window.print = () => {};
    });
    await more(grace, 'Print');
    await expect(grace.locator('.paper article')).toHaveCount(2);
    await expect(grace.locator('.paper article').first()).toContainText('Printed ');
    await button(grace, 'Print').click();
    await grace.getByRole('button', { name: '‹ Back' }).click();
    await openSong(grace, 'Amazing Grace');
    await setKey(grace, 'A');
    await grace.getByRole('button', { name: '☰ Set' }).click();
    await more(grace, 'Print');
    await grace.getByLabel('Songs').selectOption({ label: 'Only what changed since the last print (1)' });
    await expect(grace.locator('.paper article')).toHaveCount(1);
    await expect(grace.locator('.paper article')).toContainText('Amazing Grace');
    await shot(grace, 'W22.c');
    await grace.getByRole('button', { name: '‹ Back' }).click();
  });
  const pdfs = async () => {
    await w.admin.goto(`${w.url}/#/edit/${w.songs.well.id}`);
    await w.admin.locator('[data-song-chart-open]').click();
    await w.admin.getByRole('tab', { name: 'PDFs' }).click();
  };
  const file = (name: string) => ({
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer: wellSheet('D'),
  });
  const keep = async () => {
    await w.admin.keyboard.press('Escape');
    await button(w.admin, 'Save').click();
  };
  const said = async () =>
    (await w.ask<{ meta: { pdfs?: { unsure?: boolean }[] } }>(w.admin, 'GET', song)).meta.pdfs;
  await pdfs();
  await w.admin.locator('[data-pdf-input]').setInputFiles(file('It Is Well in D'));
  await expect(w.admin.locator('[data-pdf="It Is Well in D"]')).toContainText('sections found');
  await keep();
  await expect.poll(async () => (await said())?.length, { timeout: 30_000 }).toBe(1);
  // The band has a bridge that the page has not.
  const full = await w.ask<{ sections: { id: string }[] }>(w.admin, 'GET', song);
  await w.plan('With a bridge', ['well']).then(async (p) => {
    p.items[0]!.band = { extra: [{ id: 'band-9', label: 'Bridge', short: 'B', chart: [] }] };
    p.items[0]!.sections = [...full.sections.map((s) => s.id), 'band-9'];
    await w.ask(w.admin, 'PUT', `playlists/${p.id}`, p);
  });
  await openSet(grace, 'With a bridge');
  await openSong(grace, 'It Is Well');
  await grace.getByRole('button', { name: 'My chart' }).click();
  await grace
    .getByRole('group', { name: 'This song opens as' })
    .getByRole('button', { name: /It Is Well in D/ })
    .click();
  await grace.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await say(grace, 'unmarked').getByRole('button', { name: 'They are right' }).click();
  await step(
    'W36.c',
    'a section that is not on the page: the page stays, or goes where they say',
    async () => {
      await grace.locator('nav[aria-label=Order]').getByRole('button', { name: 'Bridge' }).click();
      await expect(say(grace, 'notonpage')).toContainText('Not on the page: Bridge');
      await shot(grace, 'W36.c');
      await say(grace, 'notonpage').getByRole('button', { name: 'Leave the page' }).click();
      await expect(say(grace, 'notonpage')).toHaveCount(0);
    },
  );
  await step('W36.d', 'a newer PDF has the marks of the old one, until somebody looks', async () => {
    await pdfs();
    const [choose] = await Promise.all([
      w.admin.waitForEvent('filechooser'),
      w.admin
        .locator('[data-pdf="It Is Well in D"]')
        .getByRole('button', { name: 'Put a newer one here' })
        .click(),
    ]);
    await choose.setFiles(file('Newer'));
    await expect.poll(async () => w.admin.locator('[data-pdf]').textContent()).toContain('sections');
    await w.admin.waitForTimeout(3000);
    await keep();
    await expect.poll(async () => (await said())?.[0]?.unsure, { timeout: 30_000 }).toBe(true);
    await expect(say(grace, 'unsure')).toContainText(
      'A newer PDF. Its marks are from the old one: check them.',
      {
        timeout: 30_000,
      },
    );
    await shot(grace, 'W36.d');
    await say(grace, 'unsure').getByRole('button', { name: 'They are right' }).click();
    await expect(say(grace, 'unsure')).toHaveCount(0);
  });
  await step('W11.d', 'the recording opens beside ordo, and he is back at the same place', async () => {
    const now = await w.ask<{ meta: object }>(w.admin, 'GET', song);
    await w.ask(w.admin, 'PUT', song, {
      ...now,
      meta: { ...now.meta, links: [{ id: 'l', name: 'The recording', url: 'https://example.org/well' }] },
    });
    await grace.context().route('https://example.org/**', (r) => r.fulfill({ body: 'music' }));
    await grace.locator('nav[aria-label=Order] button').nth(2).click();
    const at = await chart(grace).getAttribute('data-at');
    await grace.getByRole('button', { name: 'My chart' }).click();
    const [music] = await Promise.all([
      grace.context().waitForEvent('page'),
      grace.locator('a', { hasText: 'The recording' }).first().click(),
    ]);
    await shot(grace, 'W11.d');
    await music.close();
    await expect(chart(grace)).toHaveAttribute('data-at', at!);
  });
});

/** Nobody waits until midnight here: the code's hour is over. */
const over = () => {
  const db = new DatabaseSync(join(w.hub.dataDir, 'ordo.db'));
  db.exec('PRAGMA busy_timeout = 5000; UPDATE band_codes SET expires_at = 1');
  db.close();
};
test('W10 A late service; W35 somebody leaves the band', async ({ browser }) => {
  test.setTimeout(150_000);
  const vic = w.admin;
  const plan = await w.plan('Evening', ['well', 'fount']);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await openSet(grace, 'Evening');
  const leah = await w.ipad(browser, 'Leah');
  await leah.waitForTimeout(1500);
  await leah.context().close();
  await more(grace, 'Give this set to a guest');
  const code = (await grace.locator('[data-code]').textContent())!;
  const nia = await (await w.context(browser)).newPage();
  await nia.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
  await button(nia, 'Bass').click();
  await live(vic, 'Evening');
  await button(vic, 'Go live with this playlist').click();
  await first(vic, 'It Is Well');
  await step('W10.f', 'midnight has passed and the service goes on: the guest stays', async () => {
    over();
    await reload(nia);
    await openSong(nia, 'It Is Well');
    await expect(pill(nia)).toContainText('With the band', { timeout: 20_000 });
    await order(vic).nth(2).click();
    await expect(nowIn(nia)).toContainText('Chorus');
    await shot(nia, 'W10.f');
    await end(vic);
    await reload(nia);
    await expect(nia.locator('.songs li')).toHaveCount(0, { timeout: 20_000 });
  });
  await step(
    'W35.a W6.b',
    'an iPad that is not seen any more: since when, and nothing of who read what',
    async () => {
      const db = new DatabaseSync(join(w.hub.dataDir, 'ordo.db'));
      db.exec(`PRAGMA busy_timeout = 5000; UPDATE band_devices SET last = ${Date.now() - 9 * 86_400_000} WHERE person IS NOT NULL
      AND person IN (SELECT id FROM users WHERE name = 'Leah')`);
      db.close();
      await grace.getByRole('button', { name: '‹ Back' }).click();
      if (!(await grace.locator('.set').isVisible()))
        await grace.getByRole('button', { name: '‹ Back' }).click();
      await more(grace, 'Who has it');
      const lost = grace.locator('.checks li', { hasText: 'Leah' });
      // Ten seconds after its last word it is not here any more.
      await expect(lost.filter({ hasText: 'Online' })).toHaveCount(0, { timeout: 25_000 });
      await expect(lost).toHaveCount(1);
      // Whoever never opened the set is not on the list.
      await expect(grace.locator('.checks li', { hasText: 'Grace' }).first()).toContainText('Online');
      await expect(grace.locator('.checks li', { hasText: 'Ruth' })).toHaveCount(0);
      await shot(grace, 'W6.b');
    },
  );
  await step('W35.d', 'she leaves: her plans stay with the church', async () => {
    const ruth = await w.signedIn(browser, 'Leaver', BOOTH, 'prepare');
    const hers = await w.ask<{ id: string }>(ruth, 'POST', 'playlists', {
      name: 'By Leaver',
      serviceDate: dayOf(9),
      items: plan.items,
    });
    const all = await w.ask<{ people?: { id: string; name: string }[] } | { id: string; name: string }[]>(
      vic,
      'GET',
      'people',
    );
    const she = (Array.isArray(all) ? all : (all.people ?? [])).find((x) => x.name === 'Leaver')!;
    await w.ask(vic, 'DELETE', `people/${she.id}`);
    await grace.getByRole('button', { name: '‹ Back' }).click();
    if (!(await grace.locator('.set').isVisible()))
      await grace.getByRole('button', { name: '‹ Back' }).click();
    await openSet(grace, 'By Leaver');
    await expect(grace.locator('.songs li')).toHaveCount(2);
    await shot(grace, 'W35.d');
    expect(hers.id).toBeTruthy();
  });
});

test('W6 A notification for whoever wants one', async ({ browser }) => {
  test.setTimeout(120_000);
  const plan = await w.plan('Sunday', ['well', 'grace'], { serviceDate: dayOf(4) });
  // She was here before: invited, and with her instrument.
  await (await w.ipad(browser, 'Leah')).context().close();
  const ctx = await w.context(browser);
  // This browser has no service of its own to ask: it answers as Safari would after "Allow".
  await ctx.addInitScript((sub) => {
    let now: object | null = null;
    Object.defineProperty(Notification, 'permission', { get: () => (now ? 'granted' : 'default') });
    Notification.requestPermission = async () => 'granted';
    const made = { toJSON: () => sub, unsubscribe: async () => ((now = null), true) };
    PushManager.prototype.getSubscription = async () => now as never;
    PushManager.prototype.subscribe = async () => (now = made) as never;
  }, service.sub);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  w.google.person = { sub: 'sub-Leah', email: 'leah@example.org', name: 'Leah' };
  await page.goto(`${w.url}/band/`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.locator('[data-google]').click();
  await expect(page.locator('.set')).toBeVisible({ timeout: 30_000 });
  const vic = w.admin;
  await step('W6.4', 'she allows it, and hears that the set is ready', async () => {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Allow notifications' }).click();
    await expect(page.locator('[data-notify]')).toHaveAttribute('data-notify', 'on');
    await shot(page, 'W6.4');
    await vic.goto(`${w.url}/#/playlists/${plan.id}`);
    await button(vic, 'Ready for the band').click();
    await expect.poll(() => service.got.map((m) => m.title)).toEqual(['Sunday is ready']);
    expect(service.got[0]).toMatchObject({ body: '2 songs', url: `#set=${plan.id}` });
  });
  await step('W6.d', 'without them the message for the chat is the same as ever', async () => {
    await expect(vic.locator('[data-chat-message]')).toContainText('ordo sends nothing by itself');
    await shot(vic, 'W6.d');
    await page.getByRole('button', { name: 'No notifications' }).click();
    await expect(page.locator('[data-notify]')).toHaveAttribute('data-notify', 'off');
  });
});

test('W7.h No room; W17.d no keyboard; W19.k a new version; W24.f a message', async ({ browser }) => {
  test.setTimeout(150_000);
  await w.plan('Today', ['well', 'grace']);
  const leah = await w.ipad(browser, 'Leah');
  await openSet(leah, 'Today');
  await step('W24.f', 'a web app cannot prevent it: "Do Not Disturb" is on the morning’s list', async () => {
    await leah.getByRole('button', { name: /Am I ready/ }).click();
    await leah.getByLabel('Do Not Disturb').check();
    await shot(leah, 'W24.f');
    await leah.getByRole('button', { name: '‹ Back' }).click();
  });
  await step('W17.d', 'a pedal hides the keyboard: the usual words need none, and it says so', async () => {
    await openSong(leah, 'It Is Well');
    await chart(leah)
      .locator('section')
      .getByRole('button', { name: /^Verse 1/ })
      .first()
      .click();
    const sheet = leah.locator('dialog.sheet');
    await sheet.getByRole('button', { name: 'Type …' }).click();
    await expect(sheet).toContainText('A pedal counts as one, and the iPad hides its own');
    await shot(leah, 'W17.d');
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await leah.getByRole('button', { name: '☰ Set' }).click();
  });
  await step('W19.k', 'a new version overnight waits until she wants it', async () => {
    await leah.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await reload(leah);
    await expect(leah.locator('.set')).toBeVisible();
    // Another address is another worker to the browser, as one with other contents is.
    await leah.evaluate(() =>
      navigator.serviceWorker.register('./sw.js?newer', { scope: './' }).then(() => undefined),
    );
    await leah.getByRole('button', { name: /Am I ready/ }).click();
    await expect(leah.locator('.checks')).toContainText('A new version of');
    await expect(leah.locator('.checks')).toContainText('It waits until you want it');
    await shot(leah, 'W19.k');
    await Promise.all([leah.waitForEvent('load'), leah.getByRole('button', { name: 'Load it' }).click()]);
    await expect(leah.locator('.set')).toBeVisible();
  });
  await step('W7.h', 'no room on the iPad: it says so, and what is open goes on', async () => {
    await leah.addInitScript(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await reload(leah);
    await w.plan('One more', ['fount'], { serviceDate: dayOf(1) });
    await expect(leah.locator('body')).toContainText('This iPad has no room for the charts', {
      timeout: 20_000,
    });
    await openSet(leah, 'One more');
    await openSong(leah, 'Come, Thou Fount');
    await expect(chart(leah)).toContainText('Verse 1');
    await shot(leah, 'W7.h');
  });
});
