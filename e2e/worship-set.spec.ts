import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  button,
  chart,
  dayOf,
  IPAD,
  keyOn,
  openSet,
  openSong,
  PHONE,
  pill,
  say,
  setKey,
  shot,
  step,
  toSong,
  WELL,
  wellSheet,
} from './bandweek.ts';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';
import { PEER_ARGS } from './venue.ts';

/** Each person's own iPad: getting the set, making it theirs, learning it, and being ready (docs/prd/15 W7 to W13, W17, W19, W20, W23, W35, W36). */
closeContextsAfterEach(test);
// Two pages of one browser find each other by their plain addresses: a container has nobody to ask for a hidden one.
test.use({ launchOptions: { args: [...CHROMIUM_ARGS, ...PEER_ARGS] } });
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-set', 0), portOf('worship-set', 1));
  await w.plan('Sunday', [
    'well',
    { song: 'grace', band: { key: 'A', note: 'Start softly' } },
    { song: 'fount', band: { key: 'D' } },
  ]);
});
test.afterAll(() => w?.stop());

const more = async (page: Page, what: string) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.checks li', { hasText: what }).getByRole('button').click();
};
const back = (page: Page) => page.getByRole('button', { name: '‹ Back' }).click();
const mine = async (page: Page, label: string, value: string | RegExp) => {
  await page.getByRole('button', { name: 'My chart' }).click();
  await page.getByRole('group', { name: label }).getByRole('button', { name: value, exact: true }).click();
  if (await page.locator('dialog.sheet').isVisible())
    await page.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
};
/** An iPad as Safari says it is, opened in Safari and not from the Home Screen. */
async function safari(browser: Browser, version = '26_1'): Promise<Page> {
  const ctx = await w.context(browser, IPAD);
  await ctx.addInitScript((v) => {
    Object.defineProperty(navigator, 'userAgent', {
      value: `Mozilla/5.0 (iPad; CPU OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v.replace('_', '.')} Mobile/15E148 Safari/604.1`,
    });
  }, version);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  return page;
}

test('W7 Get it on my iPad, once', async ({ browser }) => {
  test.setTimeout(150_000);
  await w.ask(w.admin, 'POST', 'invitations', {
    kind: 'address',
    email: 'leah@example.org',
    decks: false,
    booth: 'view',
    admin: false,
  });
  w.invited.add('Leah');
  const leah = await safari(browser);
  await step('W7.1', 'Leah signs in', async () => {
    await leah.goto(`${w.url}/band/`);
    await expect(leah.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await shot(leah, 'W7.1');
    await leah.getByRole('link', { name: 'Sign in' }).click();
    w.google.person = { sub: 'sub-Leah', email: 'leah@example.org', name: 'Leah' };
    await leah.locator('[data-google]').click();
    await expect(leah.getByRole('heading', { name: 'Hello Leah' })).toBeVisible();
  });
  await step('W7.3', 'and picks what she plays', async () => {
    await shot(leah, 'W7.3');
    await button(leah, 'Guitar').click();
  });
  await step('W7.4', 'the next set is fetched by itself', async () => {
    await expect(leah.locator('.set')).toHaveAttribute('data-set', 'Sunday');
    await expect(leah.locator('[data-ready=yes]')).toBeVisible();
    await expect(leah.locator('.songs li')).toHaveCount(3);
    await shot(leah, 'W7.4');
  });
  await step('W7.2 W7.a', 'how to keep it on the Home Screen, and why', async () => {
    const hint = leah.locator('details', { hasText: 'can be deleted by the iPad' });
    await hint.locator('summary').click();
    await expect(hint).toContainText('Add to Home Screen');
    await expect(hint).toContainText('More');
    await shot(leah, 'W7.2');
  });
  await step('W7.f', 'an iPad that is too old says what will not work', async () => {
    const old = await safari(browser, '17_7');
    await old.goto(`${w.url}/band/`);
    await old.getByRole('link', { name: 'Sign in' }).click();
    await old.locator('[data-google]').click();
    await old.getByRole('button', { name: /Am I ready/ }).click();
    await expect(old.locator('[data-check="The screen stays on"]')).toContainText('Only from iPadOS 18.4 on');
    await shot(old, 'W7.f');
  });
  await step('W7.e', 'the wrong Google account', async () => {
    const other = await safari(browser);
    await other.goto(`${w.url}/band/`);
    await other.getByRole('link', { name: 'Sign in' }).click();
    w.google.person = { sub: 'sub-Other', email: 'other@example.org', name: 'Other' };
    await other.locator('[data-google]').click();
    await expect(other.locator('body')).toContainText('other@example.org');
    await shot(other, 'W7.e');
  });
  await step('W7.g', 'an iPad of the church: no person, and it asks what one plays', async () => {
    await more(leah, 'An iPad of the church');
    const code = (await leah.locator('[data-code]').textContent())!;
    const church = await safari(browser);
    await church.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
    await button(church, 'Bass').click();
    await expect(church.locator('.set')).toHaveAttribute('data-set', 'Sunday');
    await shot(church, 'W7.g');
  });
});

test('W8 Make the chart mine', async ({ browser }) => {
  test.setTimeout(200_000);
  const leah = await w.ipad(browser, 'Leah');
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await openSong(leah, 'Amazing Grace');
  await openSong(grace, 'Amazing Grace');
  await step('W8.1', 'where each instrument starts', async () => {
    await leah.getByRole('button', { name: 'My chart' }).click();
    const plays = leah
      .getByRole('group', { name: 'I play' })
      .or(leah.getByRole('group', { name: 'What do you play?' }));
    await shot(leah, 'W8.1');
    await plays.first().getByRole('button', { name: 'Bass' }).click();
    await expect(
      leah.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Numbers' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await plays.first().getByRole('button', { name: 'Vocals' }).click();
    await expect(
      leah.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Words only' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await plays.first().getByRole('button', { name: 'Drums' }).click();
    await expect(
      leah.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Order and notes' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await plays.first().getByRole('button', { name: 'Guitar' }).click();
    await leah.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  });
  await step('W8.2', 'size, columns, pages or scrolling, light', async () => {
    await mine(leah, 'Columns', 'Two');
    await mine(leah, 'Size', 'Larger');
    await mine(leah, 'Pages or scrolling', 'Scrolling');
    await expect(chart(leah).locator('.flow')).toHaveClass(/scroll/);
    // A chord stands over its words, wherever a column ends.
    const torn = () =>
      chart(leah).evaluate(
        (c) => [...c.querySelectorAll('.ln')].filter((l) => l.getClientRects().length > 1).length,
      );
    expect(await torn()).toBe(0);
    await shot(leah, 'W8.2');
    await mine(leah, 'Pages or scrolling', 'Pages');
    expect(await torn()).toBe(0);
    await mine(leah, 'Columns', 'One');
  });
  await step(
    'W8.3 W8.c',
    'capo 2: she reads G where the room hears A, and it says so in large letters',
    async () => {
      await keyOn(leah).click();
      await expect(leah.locator('dialog.sheet')).toContainText('Capo 2 (G)');
      await shot(leah, 'W8.3');
      await leah.getByRole('button', { name: 'Capo 2 (G)' }).click();
      await leah.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
      await expect(keyOn(leah)).toContainText('Capo 2');
      await expect(chart(leah).locator('section b:not(:empty)').first()).toHaveText('G');
      await expect(chart(grace).locator('section b:not(:empty)').first()).toHaveText('A');
      await shot(leah, 'W8.c');
      await keyOn(leah).click();
      await leah.getByRole('button', { name: 'No capo' }).click();
      await expect(keyOn(leah)).not.toContainText('Capo');
      await leah.getByRole('button', { name: 'Capo 2 (G)' }).click();
      await leah.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    },
  );
  await step(
    'W8.a',
    'the key for everyone, when she meant only hers: one touch back, for anyone',
    async () => {
      await setKey(leah, 'B');
      await expect(keyOn(grace)).toHaveAttribute('data-key', 'B');
      await shot(leah, 'W8.a');
      await say(leah, 'notice').getByRole('button', { name: 'Back to A' }).click();
      await expect(keyOn(grace)).toHaveAttribute('data-key', 'A');
    },
  );
  await step(
    'W8.b',
    'the key changes after she chose a capo: the chords stay right, and a better one is offered',
    async () => {
      await setKey(grace, 'D');
      await expect(keyOn(leah)).toHaveAttribute('data-key', 'D');
      await expect(say(leah, 'capo')).toContainText('The key is now D');
      await expect(chart(leah).locator('section b:not(:empty)').first()).toHaveText('C');
      await shot(leah, 'W8.b');
      await setKey(grace, 'A');
      await expect(keyOn(leah)).toHaveAttribute('data-key', 'A');
    },
  );
  await step('W8.d', 'two fingers make the letters larger, and nothing slides off the edge', async () => {
    const size = () => chart(leah).evaluate((c) => Number(getComputedStyle(c).getPropertyValue('--size')));
    const was = await size();
    await chart(leah)
      .locator('main')
      .evaluate((m) => {
        const t = (id: number, x: number) =>
          new Touch({ identifier: id, target: m, clientX: x, clientY: 400 });
        const go = (type: string, touches: Touch[]) =>
          m.dispatchEvent(new TouchEvent(type, { touches, bubbles: true, cancelable: true }));
        go('touchstart', [t(1, 400), t(2, 500)]);
        go('touchmove', [t(1, 370), t(2, 530)]);
        go('touchend', []);
      });
    await expect.poll(size).toBeGreaterThan(was);
    expect(
      await chart(leah)
        .locator('.ln')
        .evaluateAll((ls) => ls.every((l) => l.scrollWidth <= l.clientWidth + 2)),
    ).toBe(true);
    await shot(leah, 'W8.d');
  });
  await step('W8.e W8.f', 'her settings are with her account: another iPad has them', async () => {
    const second = await w.ipad(browser, 'Leah');
    await openSong(second, 'Amazing Grace');
    await expect(keyOn(second)).toContainText('Capo 2');
    await mine(second, 'Columns', 'Two');
    await leah.reload();
    await expect(chart(leah).locator('.flow')).toHaveAttribute('style', /--cols: 2/);
    await shot(leah, 'W8.e');
  });
});

test('W10 Somebody stands in; W23 an iPad is flat; W35 somebody leaves', async ({ browser }) => {
  test.setTimeout(200_000);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const anon = async () => {
    const p = await (await w.context(browser, IPAD)).newPage();
    p.setDefaultTimeout(15_000);
    return p;
  };
  let code = '';
  await step('W10.1 W10.a W10.c', 'Grace shows a code, with the Wi-Fi that reaches ordo', async () => {
    await more(grace, 'Give this set to a guest');
    await grace.getByRole('button', { name: 'Write it here once' }).click();
    await grace.getByLabel('Name of the Wi-Fi').fill('Band');
    await grace.getByLabel('Its code').fill('hosanna');
    await grace.getByRole('button', { name: 'Save' }).click();
    await expect(grace.locator('.page')).toContainText('Band · hosanna');
    code = (await grace.locator('[data-code]').textContent())!;
    await shot(grace, 'W10.1');
  });
  const nia = await anon();
  await step('W10.2 W10.3', 'Nia has this set and nothing else, with what to know', async () => {
    await nia.goto(`${w.url}/band/#code=${encodeURIComponent(code)}`);
    await button(nia, 'Bass').click();
    await expect(nia.locator('.set')).toContainText('You are a guest here');
    await expect(nia.locator('.songs li')).toHaveCount(3);
    await expect(nia.getByRole('button', { name: 'Find any song' })).toHaveCount(0);
    await expect(nia.getByRole('button', { name: 'Lead the band' })).toHaveCount(0);
    await expect(nia.locator('.songs li').nth(1)).toContainText('Start softly');
    await shot(nia, 'W10.2');
  });
  await step('W10.d', 'Grace sees how many use it, and ends it', async () => {
    await back(grace);
    await more(grace, 'Give this set to a guest');
    const row = grace.locator('.checks li', { hasText: '1 device' });
    await expect(row).toBeVisible();
    await shot(grace, 'W10.d');
    await row.getByRole('button', { name: 'End it' }).click();
    await expect(row).toHaveCount(0);
    await nia.reload();
    await expect(nia.locator('body')).toContainText('Your access has ended');
    await shot(nia, 'W35.0-guest');
  });
  await step('W10.g', 'nobody stands in: anyone reads what the bass would play', async () => {
    await back(grace);
    await openSong(grace, 'It Is Well');
    await mine(grace, 'Show', 'Numbers');
    await expect(chart(grace).locator('section b:not(:empty)').first()).toHaveText('1');
    await mine(grace, 'Show', 'Chords');
    await grace.getByRole('button', { name: '☰ Set' }).click();
    await shot(grace, 'W10.g');
  });
  await step('W23.0 W23.a W23.b', 'Sam reads the set from a borrowed iPad, and gives it back', async () => {
    await more(grace, 'My set on another iPad');
    const spare = (await grace.locator('[data-code]').textContent())!;
    await shot(grace, 'W23.0');
    const lent = await anon();
    await lent.goto(`${w.url}/band/`);
    await lent.getByRole('button', { name: 'I have a code' }).click();
    await lent.getByLabel('The code').fill(spare);
    await lent.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(lent.locator('.set')).toHaveAttribute('data-set', 'Sunday');
    await shot(lent, 'W23.b');
    await more(lent, 'Give it back');
    await expect(lent.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(lent.locator('body')).not.toContainText('It Is Well');
    // It is gone from the iPad as well, and the code's sign-in with it.
    await lent.reload();
    await expect(lent.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(lent.locator('.set')).toHaveCount(0);
  });
  await step('W23.c W23.e', 'paper, for any instrument, in its key', async () => {
    await back(grace);
    await more(grace, 'Print');
    await grace.getByLabel('For').selectOption('bass');
    await expect(grace.locator('.paper article')).toHaveCount(3);
    await expect(grace.locator('.paper article').nth(1)).toContainText('A');
    await expect(grace.locator('.paper article').nth(1)).toContainText('Printed');
    await shot(grace, 'W23.c');
    const pdf = await grace.pdf();
    expect(pdf.length).toBeGreaterThan(10_000);
    await back(grace);
  });
  await step('W23.d', 'one iPad for two: large letters, words and chords, and no capo', async () => {
    await openSong(grace, 'It Is Well');
    await grace.getByRole('button', { name: 'My chart' }).click();
    await grace.locator('dialog.sheet').getByRole('button', { name: 'Two at one iPad' }).click();
    await grace.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(chart(grace).locator('.flow')).toHaveAttribute('style', /--cols: 1/);
    await shot(grace, 'W23.d');
    await grace.getByRole('button', { name: 'My chart' }).click();
    await grace.locator('dialog.sheet').getByRole('button', { name: 'Keys', exact: true }).click();
  });
  await step(
    'W35.0 W35.c',
    'Ruth ends one person’s access, and gives it back: the settings are still there',
    async () => {
      const dan = await w.ipad(browser, 'Dan', 'Drums');
      const people = await w.ask<
        { people?: { id: string; name: string }[] } | { id: string; name: string }[]
      >(w.admin, 'GET', 'people');
      const list = Array.isArray(people) ? people : (people.people ?? []);
      const id = list.find((p) => p.name === 'Dan')!.id;
      await w.ask(w.admin, 'PUT', `people/${id}`, { booth: 'none' });
      await dan.reload();
      await expect(dan.locator('body')).toContainText('Your access has ended');
      await expect(dan.locator('body')).not.toContainText('It Is Well');
      await w.ask(w.admin, 'PUT', `people/${id}`, { booth: 'view' });
      await dan.reload();
      await expect(dan.locator('.set')).toHaveAttribute('data-set', 'Sunday');
      await expect(dan.getByRole('heading', { name: 'Hello Dan' })).toHaveCount(0);
      await shot(dan, 'W35.0');
    },
  );
});

test('W11 Learn the songs; W12 the hard part', async ({ browser }) => {
  test.setTimeout(200_000);
  const song = await w.ask<{ rev: number; meta: Record<string, unknown> }>(
    w.admin,
    'GET',
    `presentations/${w.songs.grace.id}`,
  );
  song.meta.links = [
    {
      id: 'l1',
      name: 'The choir',
      url: 'https://example.org/grace',
      key: 'G',
      otherOrder: true,
      seconds: 200,
    },
  ];
  await w.ask(w.admin, 'PUT', `presentations/${w.songs.grace.id}`, song);
  const sam = await w.ipad(browser, 'Sam', 'Keys');
  await step('W11.1 W12.e', 'what is new to him first', async () => {
    await sam.getByRole('button', { name: 'What is new to me first' }).click();
    await expect(sam.locator('.songs li').first()).toContainText('New to us');
    await shot(sam, 'W11.1');
    await sam.getByRole('button', { name: 'What is new to me first' }).click();
  });
  await step('W11.2', 'the chart as it is played on Sunday, and the recording', async () => {
    await openSong(sam, 'Amazing Grace');
    await expect(keyOn(sam)).toHaveAttribute('data-key', 'A');
    await sam.getByRole('button', { name: 'My chart' }).click();
    const link = sam.locator('dialog.sheet .link', { hasText: 'The choir' });
    await expect(link.getByRole('link')).toHaveAttribute('href', 'https://example.org/grace');
    await expect(link).toContainText('in G · not our order');
    await shot(sam, 'W11.2');
  });
  await step('W11.c', 'the link is dead: Grace reads it', async () => {
    await sam.locator('dialog.sheet').getByRole('button', { name: 'It does not open' }).click();
    await expect(say(sam, 'notice')).toContainText('Whoever prepares the songs sees it');
    await shot(sam, 'W11.c');
    await say(sam, 'notice').getByRole('button', { name: 'Take it back' }).click();
  });
  await step('W11.a W11.e', 'he reads in the recording’s key, and it ends with the song', async () => {
    await keyOn(sam).click();
    await sam.getByRole('button', { name: 'The choir: G' }).click();
    await expect(keyOn(sam)).toContainText('Recording');
    await expect(keyOn(sam)).toHaveAttribute('data-key', 'G');
    await expect(keyOn(sam)).toHaveClass(/odd/);
    await shot(sam, 'W11.a');
    await toSong(sam, 'It Is Well');
    await toSong(sam, 'Amazing Grace');
    await expect(keyOn(sam)).toHaveAttribute('data-key', 'A');
  });
  await step('W11.b', 'in the song’s own order', async () => {
    await mine(sam, 'Order', 'The song’s own, until I close it');
    await expect(sam.locator('nav[aria-label=Order] button')).toHaveCount(4);
    await mine(sam, 'Order', 'As we play it');
    await shot(sam, 'W11.b');
  });
  await step('W12.c', 'words are hidden, a few more each time', async () => {
    await sam.getByRole('button', { name: '☰ Set' }).click();
    await openSong(sam, 'It Is Well');
    await mine(sam, 'By heart: hide words', 'Half');
    await expect(chart(sam)).toHaveClass(/hide2/);
    await shot(sam, 'W12.c');
    await mine(sam, 'By heart: hide words', 'None');
  });
  await step('W12.d', 'from one song into the next', async () => {
    await mine(sam, 'Into the next song', 'Show how the next one begins');
    await expect(sam.locator('[data-into="Amazing Grace"]')).toContainText('Verse 1');
    await sam.locator('nav[aria-label=Order] button').nth(3).click();
    await shot(sam, 'W12.d');
    await mine(sam, 'Into the next song', 'Only this one');
  });
  await step('W12.b W12.a W12.j W11.3', 'it scrolls by itself, slower, and a touch holds it', async () => {
    await sam.clock.install();
    await mine(sam, 'At the tempo', '80%');
    await sam.locator('nav[aria-label=Order] button').first().click();
    await mine(sam, 'Practise', 'Scroll by itself');
    await expect(chart(sam)).toHaveAttribute('data-at', '0');
    for (let i = 0; i < 40; i++) await sam.clock.runFor(1000);
    await expect(chart(sam)).not.toHaveAttribute('data-at', '0');
    await shot(sam, 'W12.b');
    const at = await chart(sam).getAttribute('data-at');
    await chart(sam).locator('main').dispatchEvent('pointerdown', { clientX: 500, clientY: 400 });
    for (let i = 0; i < 60; i++) await sam.clock.runFor(1000);
    await expect(chart(sam)).toHaveAttribute('data-at', at!);
  });
  await step('W12.k', 'no tempo is known: four taps', async () => {
    const holy = await w.plan('Hymns', ['holy'], { serviceDate: dayOf(3) });
    expect(holy.id).toBeTruthy();
    const dan = await w.ipad(browser, 'Dan', 'Drums');
    await dan.getByRole('button', { name: 'Find any song' }).click();
    await dan.getByRole('searchbox').fill('holy');
    await dan.locator('.checks li', { hasText: 'Holy' }).getByRole('button', { name: 'Open' }).click();
    await dan.getByRole('button', { name: 'Tempo? Tap to set' }).click();
    const pad = dan.locator('dialog.sheet .tempo-pad');
    for (let i = 0; i < 4; i++) {
      await pad.click();
      if (i < 3) await dan.waitForTimeout(500);
    }
    await dan.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dan.locator('.bpm')).toContainText('Only you');
    await shot(dan, 'W12.k');
  });
});

test('W13 Practise where there is no internet; W17 write down what we decided', async ({ browser }) => {
  test.setTimeout(200_000);
  const leah = await w.ipad(browser, 'Leah');
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  await leah.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await leah.reload();
  await expect(leah.locator('.set')).toBeVisible();
  const note = async (
    page: Page,
    section: string,
    run: (sheet: ReturnType<Page['locator']>) => Promise<void>,
  ) => {
    await chart(page)
      .locator('section')
      .getByRole('button', { name: new RegExp(`^${section}`) })
      .first()
      .click();
    await run(page.locator('dialog.sheet'));
  };
  await step('W13.0', 'on the train: the set opens, with her capo, and takes a note', async () => {
    await leah.context().setOffline(true);
    await leah.reload();
    await expect(leah.locator('.set .songs li')).toHaveCount(3);
    await expect(leah.locator('.net')).toContainText('no network');
    await shot(leah, 'W13.0');
    await openSong(leah, 'It Is Well');
    await expect(chart(leah)).toContainText('Intro');
    await note(leah, 'Chorus', async (s) => {
      await s.getByRole('button', { name: 'Only me' }).click();
      await s.getByRole('button', { name: 'Build' }).click();
    });
  });
  await step('W17.f', 'it says that the note is not sent yet', async () => {
    await expect(chart(leah).locator('.note', { hasText: 'Build' })).toContainText('not sent yet');
    await leah.locator('nav[aria-label=Order] button').nth(2).click();
    await shot(leah, 'W17.f');
  });
  await step('W13.0 W13.f', 'at home both go to the hub, with what was written meanwhile', async () => {
    await openSong(grace, 'It Is Well');
    await note(grace, 'Chorus', async (s) => {
      await s.getByRole('button', { name: 'Drums out' }).click();
    });
    await leah.context().setOffline(false);
    await expect(chart(leah).locator('.note', { hasText: 'Build' })).not.toContainText('not sent yet', {
      timeout: 70_000,
    });
    await expect(chart(leah).locator('.note', { hasText: 'Drums out' })).toContainText('Grace');
    await leah.locator('nav[aria-label=Order] button').nth(2).click();
    await shot(leah, 'W13.f');
  });
  await step('W17.0', 'one touch for a usual word, or type; for everyone or for oneself', async () => {
    await note(grace, 'Verse 1', async (s) => {
      await shot(grace, 'W17.0');
      await s.getByRole('button', { name: 'Type …' }).click();
      // W17.d: why there may be no keyboard.
      await expect(s).toContainText('A pedal counts as one');
      await s.getByLabel('Your own words').fill('Cello alone');
      await s.getByRole('button', { name: 'Save' }).click();
    });
    await expect(chart(leah).locator('.note', { hasText: 'Cello alone' })).toBeVisible();
    await expect(chart(grace)).not.toContainText('Build');
    await shot(leah, 'W17.b-before');
  });
  await step('W17.b', 'sent to all by mistake: taken back everywhere', async () => {
    await note(grace, 'Verse 1', async (s) => {
      await s
        .locator('.had', { hasText: 'Cello alone' })
        .getByRole('button', { name: 'Take it back' })
        .click();
      await s.getByRole('button', { name: 'Close', exact: true }).click();
    });
    await expect(chart(leah)).not.toContainText('Cello alone');
    await shot(leah, 'W17.b');
  });
  await step('W17.c', 'notes never cover a chord, and fold away', async () => {
    // By its boxes, not by what lies around them: a line may go on in the next column.
    const over = () =>
      chart(leah).evaluate((c) => {
        const hit = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const boxes = (sel: string) => [...c.querySelectorAll(sel)].flatMap((n) => [...n.getClientRects()]);
        const notes = boxes('.note');
        return boxes('.ln').filter((l) => notes.some((n) => hit(l, n))).length;
      });
    await expect.poll(over).toBe(0);
    await mine(leah, 'Notes', 'Folded away');
    await expect(chart(leah).locator('.note')).toHaveCount(0);
    await expect(chart(leah).locator('.dot').first()).toBeVisible();
    await mine(leah, 'Notes', 'Shown');
    await leah.locator('nav[aria-label=Order] button').nth(2).click();
    await shot(leah, 'W17.c');
  });
  await step('W17.e', 'kept for the song, it holds in the next plan too', async () => {
    await note(grace, 'Chorus', async (s) => {
      await s
        .locator('.had', { hasText: 'Drums out' })
        .getByRole('button', { name: 'Keep for the song' })
        .click();
      await s.getByRole('button', { name: 'Close', exact: true }).click();
    });
    await w.plan('Next week', ['well'], { serviceDate: dayOf(7) });
    await grace.getByRole('button', { name: '☰ Set' }).click();
    await grace.reload();
    await openSet(grace, 'Next week');
    await openSong(grace, 'It Is Well');
    await expect(chart(grace).locator('.note', { hasText: 'Drums out' })).toBeVisible();
    await shot(grace, 'W17.e');
  });
  await step('W13.c', 'the iPad has thrown the copy away, and says so', async () => {
    await leah.getByRole('button', { name: '☰ Set' }).click();
    await leah.evaluate(
      () =>
        new Promise<void>((ok) => {
          const r = indexedDB.open('ordo-band');
          r.onsuccess = () => {
            const names = [...r.result.objectStoreNames];
            const t = r.result.transaction(names, 'readwrite');
            for (const n of names) t.objectStore(n).clear();
            t.oncomplete = () => {
              r.result.close();
              ok();
            };
          };
        }),
    );
    await leah.context().clearCookies();
    await leah.reload();
    await expect(leah.locator('body')).toContainText('The iPad has deleted the copy of');
    await shot(leah, 'W13.c');
  });
});

test('W19 Am I ready? W20 Is the band ready?', async ({ browser }) => {
  test.setTimeout(150_000);
  const leah = await w.ipad(browser, 'Leah');
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const check = (name: string) => leah.locator(`[data-check="${name}"]`);
  await step('W19.0 W19.a W19.b W19.c W19.d', 'one answer at the top, and the parts behind it', async () => {
    await leah.getByRole('button', { name: /Am I ready/ }).click();
    await expect(check('Charts and PDFs')).toContainText('3 songs are on this iPad');
    await expect(check('Newest version')).toHaveAttribute('data-ok', 'true');
    await expect(check('Signed in')).toHaveAttribute('data-ok', 'true');
    await expect(check('Goes on without the hub')).toContainText(/Linked to \d device/, { timeout: 30_000 });
    await expect(check('The screen stays on')).toHaveAttribute('data-ok', 'true');
    await expect(leah.locator('.checks')).toContainText('Do Not Disturb');
    await shot(leah, 'W19.0');
  });
  await step('W19.g W19.m', 'the pedal: it arrives, or what to look at', async () => {
    await check('Your pedal').getByRole('button', { name: 'Nothing happens' }).click();
    await expect(check('Your pedal')).toContainText('it has to act as a keyboard');
    await shot(leah, 'W19.m');
    await leah.keyboard.press('PageDown');
    await expect(check('Your pedal')).toContainText('It works: PageDown');
    // What only a person can see is ticked by hand.
    await expect(leah.locator('header .ans')).toContainText('3 to verify');
    for (const box of await leah.locator('.checks input[type=checkbox]').all()) await box.check();
    await expect(leah.locator('header .ans')).toContainText('Ready');
    await shot(leah, 'W19.g');
    await back(leah);
  });
  await step('W20.0 W20.a W20.b W20.c', 'who has it, and nothing about when anybody practised', async () => {
    await more(grace, 'Who has it');
    const row = grace.locator('.checks li', { hasText: 'Leah' }).first();
    await expect(row).toContainText('Has it all');
    await expect(row).toContainText('Online');
    await expect(grace.locator('.page')).toContainText('Devices that opened this set');
    await shot(grace, 'W20.0');
    await back(grace);
  });
  await step('W19.n', 'the set was changed since: one line, one touch', async () => {
    await openSong(grace, 'It Is Well');
    await setKey(grace, 'C');
    await expect(leah.locator('.news', { hasText: 'New since you looked' })).toContainText('It Is Well');
    await expect(leah.locator('.songs li', { hasText: 'It Is Well' })).toContainText('Changed');
    await shot(leah, 'W19.n');
    await setKey(grace, 'D');
  });
  await step('W19.j', 'connected to a Wi-Fi, and ordo does not answer on it', async () => {
    await leah.route('**/api/**', (r) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Log in to the Wi-Fi</h1>' }),
    );
    await leah.reload();
    await expect(leah.locator('.net')).toContainText('ordo does not answer on it');
    await expect(leah.locator('.songs li')).toHaveCount(3);
    await shot(leah, 'W19.j');
    await leah.unroute('**/api/**');
  });
});

/** These messages can be read and touched: nothing lies over their words or buttons, and they are on the screen. */
const inReach = (page: Page, ...ids: string[]) =>
  page.evaluate(
    (ids) =>
      ids.every((id) => {
        const all = [...document.querySelectorAll(`.say[data-say="${id}"] :is(p, button)`)];
        return (
          all.length > 1 &&
          all.every((e) => {
            const r = e.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return r.top >= 0 && r.bottom <= innerHeight && !!top && e.contains(top);
          })
        );
      }),
    ids,
  );
/** How far the last of the chart ends above the topmost message, once it is scrolled there by hand. */
const clearOf = (page: Page, last: string) =>
  page.evaluate(async (last) => {
    const e = [...document.querySelectorAll<HTMLElement>(last)].at(-1)!;
    for (let b: HTMLElement | null = e; b; b = b.parentElement)
      if (/auto|scroll/.test(getComputedStyle(b).overflowY)) b.scrollTop = b.scrollHeight;
    await new Promise((ok) => setTimeout(ok, 100));
    const top = Math.min(...[...document.querySelectorAll('.say')].map((m) => m.getBoundingClientRect().top));
    return top - [...e.getClientRects()].at(-1)!.bottom;
  }, last);
/** A song of its own, in a set of its own after the others: what the other tests do is not in its way. */
const ownSong = async (set: string, title: string, text = WELL) => {
  const made = await w.ask<{ id: string }>(w.admin, 'POST', 'import/songselect', {
    text: text.replace('It Is Well', title),
  });
  const { holy } = w.songs;
  w.songs.holy = made as never;
  await w.plan(set, ['holy', 'grace'], { serviceDate: dayOf(14) });
  w.songs.holy = holy;
  return made.id;
};
const MINI = { width: 744, height: 1133 };
const AIR = { width: 820, height: 1180 };
const ON_ITS_SIDE = { width: 844, height: 390 };

test('W15.c W8.b No message lies over another, or over the last of the chart', async ({ browser }) => {
  test.setTimeout(240_000);
  const id = await ownSong('Messages', 'Well With Me');
  await w.admin.goto(`${w.url}/#/edit/${id}`);
  await w.admin.locator('[data-song-chart-open]').click();
  await w.admin.getByRole('tab', { name: 'PDFs' }).click();
  await w.admin
    .locator('[data-pdf-input]')
    .setInputFiles({ name: 'Well in D.pdf', mimeType: 'application/pdf', buffer: wellSheet('D') });
  await expect(w.admin.locator('[data-pdf="Well in D"]')).toContainText('4 sections found');
  await w.admin.keyboard.press('Escape');
  await button(w.admin, 'Save').click();
  const una = await w.ipad(browser, 'Una', 'Guitar');
  const theo = await w.ipad(browser, 'Theo', 'Keys');
  for (const p of [una, theo]) await openSet(p, 'Messages');

  await test.step('a capo and a key for everyone, by one person on a phone', async () => {
    await una.setViewportSize(PHONE);
    await openSong(una, 'Amazing Grace');
    await keyOn(una).click();
    await una.getByRole('button', { name: 'Capo 3 (E)' }).click();
    await una
      .getByRole('group', { name: /^Everyone/ })
      .getByRole('button', { name: 'A', exact: true })
      .click();
    await expect(say(una, 'notice')).toContainText('in A');
    await expect(say(una, 'capo')).toContainText('The key is now A');
    await expect.poll(() => inReach(una, 'capo', 'notice')).toBe(true);
    await shot(una, 'W8.say-one');
    await say(una, 'notice').getByRole('button', { name: 'Undo' }).click();
    await expect(keyOn(una)).toHaveAttribute('data-key', 'G');
    await una.setViewportSize(IPAD);
  });

  await toSong(una, 'Well With Me');
  await openSong(theo, 'Well With Me');
  await mine(una, 'This song opens as', /Well in D/);
  await expect(una.locator('[data-pdf] img').first()).toBeVisible();
  await test.step('the messages of a PDF and the one about its key', async () => {
    await setKey(theo, 'B');
    // Each change says so for a while, and that one comes first.
    await expect(say(una, 'pdfkey')).toContainText('we play in B', { timeout: 30_000 });
    await expect(say(una, 'unmarked')).toBeVisible();
    for (const size of [IPAD, MINI, AIR, PHONE, ON_ITS_SIDE]) {
      await una.setViewportSize(size);
      await expect.poll(() => inReach(una, 'pdfkey', 'unmarked'), `${size.width} wide`).toBe(true);
      await shot(una, `W36.say-${size.width}`);
      await expect.poll(() => clearOf(una, '.pg'), `${size.width} wide`).toBeGreaterThan(0);
    }
    await una.setViewportSize(IPAD);
  });
  await test.step('a message that goes is no hand that scrolls: it goes on with the band', async () => {
    await theo.getByRole('button', { name: '☰ Set' }).click();
    await theo.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(theo, 'Well With Me');
    // At the end already it could not be scrolled there.
    await una.locator('[data-pdf]').evaluate((e) => e.scrollTo({ top: 0 }));
    await una.waitForTimeout(600);
    await pill(una).click();
    await expect(pill(una)).toContainText('With Theo');
    await clearOf(una, '.pg');
    // That was a hand.
    await expect(pill(una)).toContainText('Back to the band');
    await pill(una).click();
    await expect(pill(una)).toContainText('With Theo');
    await una.waitForTimeout(600);
    await say(una, 'pdfkey').getByRole('button', { name: 'OK' }).click();
    await say(una, 'unmarked').getByRole('button', { name: 'Not now' }).click();
    await expect(una.locator('.say')).toHaveCount(0);
    await una.waitForTimeout(600);
    await expect(pill(una)).toContainText('With Theo');
    await pill(theo).click();
  });
  await test.step('a capo and a new order, in pages and scrolling', async () => {
    await mine(una, 'This song opens as', /Chord chart/);
    await keyOn(una).click();
    await una.getByRole('button', { name: /^Capo 2/ }).click();
    await una.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await setKey(theo, 'D');
    await expect(say(una, 'capo')).toContainText('The key is now D');
    for (const [size, layout] of [
      [IPAD, 'Pages'],
      [MINI, 'Pages'],
      [AIR, 'Scrolling'],
      [PHONE, 'Pages'],
      [ON_ITS_SIDE, 'Scrolling'],
    ] as const) {
      await una.setViewportSize(size);
      await mine(una, 'Pages or scrolling', layout);
      await una.getByRole('button', { name: 'Order for everyone' }).click();
      const sheet = una.getByRole('dialog', { name: /^Order of/ });
      await sheet.getByRole('button', { name: 'V2', exact: true }).first().click();
      await sheet.getByRole('button', { name: '+ Chorus' }).click();
      await sheet.getByRole('button', { name: 'For everyone' }).click();
      await expect(say(una, 'notice')).toContainText('in a new order');
      await expect.poll(() => inReach(una, 'capo', 'notice'), `${size.width} wide`).toBe(true);
      await shot(una, `W8.say-${size.width}`);
      await say(una, 'notice')
        .getByRole('button', { name: size === IPAD ? 'Undo' : 'OK' })
        .click();
      await expect(say(una, 'notice')).toHaveCount(0);
      await expect(say(una, 'capo')).toBeVisible();
      // In pages the last of each column is under it, and comes up by hand.
      await expect.poll(() => clearOf(una, '.ln'), `${size.width} wide`).toBeGreaterThan(0);
    }
  });
  await test.step('a touch at the edge turns the page above a message, and not on it', async () => {
    await una.setViewportSize({ width: 820, height: 600 });
    await mine(una, 'Columns', 'One');
    await mine(una, 'Pages or scrolling', 'Pages');
    const flow = chart(una).locator('.flow');
    const left = () => flow.evaluate((e) => Math.round(e.scrollLeft / e.clientWidth));
    const top = () =>
      flow.evaluate((e) => e.getBoundingClientRect().top - e.closest('main')!.getBoundingClientRect().top);
    await pill(una).click();
    await una.getByRole('button', { name: 'Lead the band' }).click();
    await expect(pill(una)).toContainText('You lead');
    await chart(una).locator('nav button').first().click();
    const m = (await say(una, 'capo').boundingBox())!;
    await una.touchscreen.tap(m.x + m.width - 5, m.y + 5);
    await una.waitForTimeout(300);
    await expect(chart(una)).toHaveAttribute('data-at', '0');
    // Pulled up by a finger to read its last lines, the next page begins at its top again.
    const cdp = await una.context().newCDPSession(una);
    const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 400, y }] });
    await finger('touchStart', 400);
    for (let y = 390; y >= 200; y -= 10) await finger('touchMove', y);
    await finger('touchEnd');
    await expect.poll(top).toBeLessThan(-60);
    await expect(chart(una)).toHaveAttribute('data-at', '0');
    for (let i = 1; (await left()) === 0; i++) {
      await una.touchscreen.tap(780, m.y - 30);
      await expect(chart(una)).toHaveAttribute('data-at', String(i));
    }
    await expect.poll(top).toBe(0);
    await pill(una).click();
  });
});

test('W8 The title can be read beside the band’s button', async ({ browser }) => {
  test.setTimeout(120_000);
  await ownSong('Titles', 'Pleasant Streets of Salem');
  const una = await w.ipad(browser, 'Una', 'Guitar');
  const theo = await w.ipad(browser, 'Theo', 'Keys');
  for (const p of [una, theo]) await openSet(p, 'Titles');
  await openSong(una, 'Pleasant Streets of Salem');
  await keyOn(una).click();
  await una.getByRole('button', { name: /^Capo 2/ }).click();
  await una.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  const fits = async (what: string) => {
    for (const size of [MINI, { width: 768, height: 1024 }, AIR, ON_ITS_SIDE, IPAD, PHONE]) {
      await una.setViewportSize(size);
      const at = `${what}, ${size.width} wide`;
      const got = await chart(una)
        .locator('header')
        .evaluate((h) => {
          const all = [...h.children].map((e) => e.getBoundingClientRect());
          const title = h.querySelector('h1')!;
          return {
            title: title.clientWidth,
            cutTitle: title.scrollHeight > title.clientHeight + 2,
            cut: [...h.querySelectorAll('button, button small')]
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.textContent),
            off: all.some((r) => r.left < 0 || r.right > innerWidth),
            over: all.some((a, i) =>
              all.some(
                (z, n) =>
                  n > i &&
                  a.left < z.right - 1 &&
                  z.left < a.right - 1 &&
                  a.top < z.bottom - 1 &&
                  z.top < a.bottom - 1,
              ),
            ),
          };
        });
      expect(got, at).toMatchObject({ cut: [], off: false, over: false });
      expect(got.title, at).toBeGreaterThanOrEqual(150);
      // A phone has one line for it.
      if (size !== PHONE) expect(got.cutTitle, at).toBe(false);
      await shot(una, `W8.title-${what.replaceAll(' ', '-')}-${size.width}`);
    }
    await una.setViewportSize(IPAD);
  };
  await test.step('on her own', () => fits('alone'));
  await test.step('with the band, and away from it', async () => {
    await theo.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(theo, 'Pleasant Streets of Salem');
    await pill(una).click();
    await expect(pill(una)).toContainText('With Theo');
    await fits('with Theo');
    await chart(una).locator('nav button').nth(1).click();
    await expect(pill(una)).toContainText('Back to the band');
    await fits('away');
    await pill(theo).click();
  });
});

test('W14 The place in a long order is in sight', async ({ browser }) => {
  test.setTimeout(120_000);
  const verses = Array.from(
    { length: 16 },
    (_, i) => `{comment: Verse ${i + 1}}\n${'It is [D]well with my [A]soul\n'.repeat(8)}`,
  );
  await ownSong('Long', 'Well Without End', `{title: It Is Well}\n{key: D}\n\n${verses.join('\n')}`);
  const una = await w.ipad(browser, 'Una', 'Guitar', MINI);
  const theo = await w.ipad(browser, 'Theo', 'Keys', MINI);
  for (const p of [una, theo]) await openSet(p, 'Long');
  await openSong(una, 'Well Without End');
  const nav = (p: Page) => p.locator('nav[aria-label=Order]');
  const inSight = (p: Page, i: number) =>
    nav(p).evaluate((n, i) => {
      const [s, r] = [n.getBoundingClientRect(), n.children[i]!.getBoundingClientRect()];
      return r.left >= s.left && r.right <= s.right;
    }, i);
  const still = () =>
    una.evaluate(() => [document.scrollingElement!.scrollTop, document.scrollingElement!.scrollLeft]);
  await test.step('by a touch, and by a hand that looks ahead in it', async () => {
    expect(await inSight(una, 0)).toBe(true);
    // It has no tempo, and its button says so in full.
    const ask = una.locator('.bpm small');
    await expect(ask).toHaveText('Tap tempo');
    expect(await ask.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await nav(una).getByRole('button').nth(15).click();
    await expect.poll(() => inSight(una, 15)).toBe(true);
    await nav(una).evaluate((n) => n.scrollTo(0, 0));
    await setKey(una, 'E');
    await expect(keyOn(una)).toHaveAttribute('data-key', 'E');
    await una.waitForTimeout(300);
    expect(await nav(una).evaluate((n) => n.scrollLeft)).toBe(0);
    await nav(una).getByRole('button').nth(1).click();
    await expect.poll(() => inSight(una, 1)).toBe(true);
  });
  await test.step('with whoever leads, by the pedal and by a touch', async () => {
    await theo.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(theo, 'Well Without End');
    await pill(una).click();
    await expect(pill(una)).toContainText('With Theo');
    // The pedal of whoever leads goes from place to place, in both strips.
    for (let i = 1; i < 14; i++) {
      await theo.keyboard.press('PageDown');
      await expect(nav(una).getByRole('button').nth(i)).toHaveAttribute('aria-current', 'true');
      for (const p of [una, theo]) await expect.poll(() => inSight(p, i), `at ${i}`).toBe(true);
    }
    for (const i of [15, 3, 9]) {
      await nav(theo).getByRole('button').nth(i).click();
      await expect(nav(una).getByRole('button').nth(i)).toHaveAttribute('aria-current', 'true');
      await expect.poll(() => inSight(una, i), `at ${i}`).toBe(true);
    }
    expect(await still()).toEqual([0, 0]);
    await shot(una, 'W14.order');
    await pill(theo).click();
  });
});

test('W36 Make a PDF follow the band; W15.c a PDF in another key', async ({ browser }) => {
  test.setTimeout(200_000);
  const song = `presentations/${w.songs.well.id}`;
  await w.admin.goto(`${w.url}/#/edit/${w.songs.well.id}`);
  await w.admin.locator('[data-song-chart-open]').click();
  await w.admin.getByRole('tab', { name: 'PDFs' }).click();
  await w.admin
    .locator('[data-pdf-input]')
    .setInputFiles({ name: 'It Is Well in D.pdf', mimeType: 'application/pdf', buffer: wellSheet('D') });
  await expect(w.admin.locator('[data-pdf="It Is Well in D"]')).toContainText('4 sections found');
  await w.admin.keyboard.press('Escape');
  await button(w.admin, 'Save').click();
  await expect
    .poll(async () => (await w.ask<{ meta: { pdfs?: unknown[] } }>(w.admin, 'GET', song)).meta.pdfs?.length, {
      timeout: 30_000,
    })
    .toBe(1);
  const grace = await w.ipad(browser, 'Grace', 'Keys');
  const ben = await w.ipad(browser, 'Ben', 'Keys');
  for (const p of [grace, ben]) {
    await openSong(p, 'It Is Well');
    await p.getByRole('button', { name: 'My chart' }).click();
    await p
      .getByRole('group', { name: 'This song opens as' })
      .getByRole('button', { name: /It Is Well in D/ })
      .click();
    await p.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(p.locator('[data-pdf] img').first()).toBeVisible();
  }
  const page = (p: Page) =>
    p
      .locator('[data-pdf]')
      .evaluate((e) => e.scrollTop / (e.querySelector('[data-page]') as HTMLElement).offsetHeight);
  await step('W36.1', 'ordo has found the headings, and they look them over', async () => {
    await expect(say(grace, 'unmarked')).toContainText('ordo found Intro, Verse 1, Chorus, Verse 2');
    await say(grace, 'unmarked').getByRole('button', { name: 'They are right' }).click();
    await expect(grace.locator('.mark')).toHaveText(['Intro', 'Verse 1', 'Chorus', 'Verse 2']);
    await shot(grace, 'W36.1');
  });
  await step('W36.b', 'a mark is moved, for everyone', async () => {
    await grace.locator('.mark', { hasText: 'Chorus' }).click();
    await expect(say(grace, 'marking')).toContainText('Touch where “Chorus” begins');
    const first = grace.locator('[data-page="0"]');
    const box = (await first.boundingBox())!;
    await grace.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
    await expect
      .poll(() =>
        ben
          .locator('.mark', { hasText: 'Chorus' })
          .evaluate((m) => Number.parseFloat((m as HTMLElement).style.top)),
      )
      .toBeLessThan(62);
    if (await say(grace, 'marking').isVisible())
      await say(grace, 'marking').getByRole('button', { name: 'Done' }).click();
    await shot(grace, 'W36.b');
  });
  await step('W36.3 W36.2', 'the page turns to the marked place, and back again', async () => {
    await grace.getByRole('button', { name: '☰ Set' }).click();
    await grace.getByRole('button', { name: 'Lead the band' }).click();
    await openSong(grace, 'It Is Well');
    await pill(ben).click();
    await expect(pill(ben)).toContainText('With Grace');
    await grace.locator('nav[aria-label=Order] button').nth(3).click();
    await expect.poll(() => page(ben)).toBeGreaterThan(0.9);
    await shot(ben, 'W36.3');
    await grace.locator('nav[aria-label=Order] button').nth(1).click();
    await expect.poll(() => page(ben)).toBeLessThan(0.5);
  });
  await step('W15.c', 'the key changes: the PDF says so, and the chord chart is one touch away', async () => {
    await setKey(grace, 'B');
    await expect(say(ben, 'pdfkey')).toContainText('PDF in D, we play in B');
    await shot(ben, 'W15.c');
    await say(ben, 'pdfkey').getByRole('button', { name: 'Chord chart in B' }).click();
    await expect(chart(ben).locator('section b:not(:empty)').first()).toHaveText('B');
  });
  await step('W36.g', 'a PDF that does not open: the chord chart is there', async () => {
    await grace.route('**/band/files/**', (r) =>
      r.fulfill({ status: 200, contentType: 'image/webp', body: 'broken' }),
    );
    await grace.evaluate(
      () =>
        new Promise((ok) => {
          const r = indexedDB.open('ordo-band');
          r.onsuccess = () => {
            const t = r.result.transaction('files', 'readwrite');
            t.objectStore('files').clear();
            t.oncomplete = () => {
              r.result.close();
              ok(undefined);
            };
          };
        }),
    );
    await grace.reload();
    await expect(say(grace, 'pdf')).toContainText('does not open here');
    await expect(chart(grace)).toContainText('Intro');
    await shot(grace, 'W36.g');
  });
});
