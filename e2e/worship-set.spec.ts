import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  button,
  chart,
  dayOf,
  IPAD,
  someId,
  nowStep,
  order,
  live,
  first,
  keyOn,
  openSet,
  openSong,
  PHONE,
  pdfOf,
  pill,
  say,
  setKey,
  shot,
  step,
  toSong,
  WELL,
  wellSheet,
  reload,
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
    await reload(leah);
    await expect(chart(leah).locator('.flow')).toHaveAttribute('style', /--cols: 2/);
    await shot(leah, 'W8.e');
  });
});

test('W16 A song that goes up twice: each place names the key it is in', async ({ browser }) => {
  test.setTimeout(90_000);
  await w.plan('Goes up', ['well']);
  const ivy = await w.ipad(browser, 'Ivy', 'Bass');
  await openSet(ivy, 'Goes up');
  await openSong(ivy, 'It Is Well');
  const change = ivy.getByRole('group', { name: /^Key change from/ });
  const pick = (name: string) =>
    ivy
      .getByRole('dialog', { name: /^Order of/ })
      .getByRole('button', { name, exact: true })
      .first()
      .click();
  await test.step('the buttons of the order name the key that will be', async () => {
    await button(ivy, 'Order for everyone').click();
    await pick('V1');
    await expect(change.getByRole('button')).toHaveText(['No change (D)', '+½ (Eb)', '+1 (E)']);
    await change.getByRole('button', { name: '+1 (E)' }).click();
    await pick('C');
    await expect(change.getByRole('button')).toHaveText(['No change (E)', '+½ (F)', '+1 (F#)']);
    await pick('V2');
    await change.getByRole('button', { name: '+1 (F#)' }).click();
    // What the picked place has itself is not counted twice.
    await expect(change.getByRole('button')).toHaveText(['No change (E)', '+½ (F)', '+1 (F#)']);
    await button(ivy, 'For everyone').click();
  });
  await test.step('the chart says the same, also in numbers and after a jump', async () => {
    await mine(ivy, 'Show', 'Numbers');
    const places = ivy.locator('nav[aria-label=Order] button');
    const head = (i: number) => chart(ivy).locator(`[data-step="${i}"] .h`);
    await expect(head(1)).toContainText('Up to E');
    await expect(head(2)).toContainText('in E');
    await expect(head(3)).toContainText('Up to F#');
    await places.nth(3).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'F#');
    await expect(keyOn(ivy)).toContainText('from D');
    await places.nth(2).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'E');
    await places.nth(0).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'D');
  });
  await test.step('only me: each button names the key the chart will show, also from a key of her own', async () => {
    const places = ivy.locator('nav[aria-label=Order] button');
    const shift = ivy.getByRole('group', { name: 'Only me, until this song is closed' });
    const own = ivy.getByRole('group', { name: 'Only me: the key I read' });
    await keyOn(ivy).click();
    await own.getByRole('button', { name: 'A', exact: true }).click();
    await expect(shift.getByRole('button')).toHaveText(['As it is', '+½ Bb', '+1 B', '−½ Ab']);
    await shift.getByRole('button', { name: '+1 B' }).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'B');
    await keyOn(ivy).click();
    await shift.getByRole('button', { name: 'As it is' }).click();
    // Where the song has gone up already.
    await places.nth(2).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'B');
    await keyOn(ivy).click();
    await shift.getByRole('button', { name: '+½ C' }).click();
    await expect(keyOn(ivy)).toHaveAttribute('data-key', 'C');
  });
});

test('W8 W16 With a capo the keys are those on the page; what is added leaves a key change where it was', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await w.plan('Capo and bars', ['well']);
  const lena = await w.ipad(browser, 'Lena', 'Guitar');
  await openSet(lena, 'Capo and bars');
  await openSong(lena, 'It Is Well');
  const own = lena.getByRole('group', { name: 'Only me: the key I read' });
  const shut = () => lena.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  const chord = chart(lena).locator('[data-step="1"] b:not(:empty)').first();
  await test.step('the key that is pressed is the one of the chords', async () => {
    await keyOn(lena).click();
    await button(lena, 'Capo 2 (C)').click();
    await expect(own.getByRole('button', { name: 'As the band (C)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await own.getByRole('button', { name: 'G', exact: true }).click();
    await shut();
    await expect(chord).toHaveText('G');
    await expect(keyOn(lena)).toContainText('G');
    await expect(keyOn(lena)).toContainText('Capo 2 · Band: D');
    await keyOn(lena).click();
    await button(lena, '+1 A').click();
    await expect(chord).toHaveText('A');
    await keyOn(lena).click();
    await button(lena, 'As it is').click();
    await keyOn(lena).click();
    await own.getByRole('button', { name: 'As the band (C)' }).click();
    await shut();
    await expect(chord).toHaveText('C');
    await expect(keyOn(lena)).toContainText('Capo 2 · D');
  });
  await test.step('bars before a key change, added and taken out', async () => {
    const sheet = lena.getByRole('dialog', { name: /^Order of/ });
    const places = sheet.locator('.steps button');
    await button(lena, 'Order for everyone').click();
    await places.nth(3).click();
    await lena
      .getByRole('group', { name: /^Key change from/ })
      .getByRole('button', { name: /^\+1/ })
      .click();
    await places.nth(1).click();
    await button(lena, 'Instrumental, 8 bars').click();
    await expect(places).toHaveText(['I', 'V1', 'In', 'C', 'V2+2']);
    await sheet.getByRole('button', { name: /^Take “Instrumental” out/ }).click();
    await expect(places).toHaveText(['I', 'V1', 'C', 'V2+2']);
    await places.nth(1).click();
    await button(lena, 'Instrumental, 8 bars').click();
    await button(lena, 'For everyone').click();
    await expect(chart(lena).locator('[data-step="4"] .h')).toContainText('Up to');
    await expect(chart(lena).locator('[data-step="3"] .h')).not.toContainText('Up to');
  });
});

test('A key change written in the chart: the screen names the key each section is in', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const song = await w.ask<{ id: string; sections: { id: string }[] }>(w.admin, 'POST', 'import/songselect', {
    text: '{title: Turns on Screen}\n{key: D}\n\n{comment: Verse 1}\n[D]One and [G]two\n{keychange: E}\n[E]Three and [A]four\n\n{comment: Chorus}\n[E]Five and [A]six\n',
  });
  const [verse, chorus] = song.sections.map((x) => x.id);
  await w.ask(w.admin, 'POST', 'plans', {
    name: 'On screen',
    serviceDate: dayOf(),
    serviceTime: '10:00',
    items: [
      {
        id: someId(),
        kind: 'presentation',
        presentationId: song.id,
        sections: [verse, chorus, verse, chorus],
        band: { rises: [{ at: 3, by: 2 }] },
      },
    ],
  });
  const cleo = await w.ipad(browser, 'Cleo', 'Guitar');
  await openSet(cleo, 'On screen');
  await openSong(cleo, 'Turns on Screen');
  const places = cleo.locator('nav[aria-label=Order] button');
  const head = (n: number) => chart(cleo).locator(`[data-step="${n}"] .h`);
  const chord = (n: number) => chart(cleo).locator(`[data-step="${n}"] b:not(:empty)`).first();
  const at = async (n: number, key: string) => {
    await places.nth(n).click();
    await expect(keyOn(cleo)).toHaveAttribute('data-key', key);
  };
  await test.step('the box and the heading name the key of the chords', async () => {
    await at(0, 'D');
    await at(1, 'E');
    await expect(keyOn(cleo)).toContainText('from D');
    await expect(chord(1)).toHaveText('E');
    await at(2, 'D');
    await at(3, 'F#');
    await expect(head(3)).toContainText('Up to F#');
    await expect(chord(3)).toHaveText('F#');
  });
  await test.step('so do the buttons for a key of her own and for a key change', async () => {
    await places.nth(1).click();
    await keyOn(cleo).click();
    await button(cleo, '+1 F#').click();
    await expect(keyOn(cleo)).toHaveAttribute('data-key', 'F#');
    await expect(chord(1)).toHaveText('F#');
    await keyOn(cleo).click();
    await button(cleo, 'As it is').click();
    await button(cleo, 'Order for everyone').click();
    await cleo
      .getByRole('dialog', { name: /^Order of/ })
      .locator('.steps button')
      .nth(3)
      .click();
    const change = cleo.getByRole('group', { name: /^Key change from/ });
    await expect(change.getByRole('button', { name: 'No change (E)' })).toBeVisible();
    await expect(change.getByRole('button', { name: '+1 (F#)' })).toBeVisible();
    // Bars that are added now come after the song's own sections, in the key it has come to.
    await button(cleo, 'Instrumental, 8 bars').click();
    await expect(change.getByRole('button', { name: 'No change (F#)' })).toBeVisible();
    await cleo.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  });
  await test.step('with numbers each heading says it', async () => {
    await mine(cleo, 'Show', 'Numbers');
    await expect(head(0)).not.toContainText('in ');
    await expect(head(1)).toContainText('in E');
    await expect(head(2)).toContainText('in D');
    await expect(chord(1)).toHaveText('1');
  });
});

test('W23 Paper is in the key its person reads, and in the band’s for anybody else', async ({ browser }) => {
  test.setTimeout(120_000);
  const song = (title: string) =>
    w.ask<{ id: string; sections: { id: string }[] }>(w.admin, 'POST', 'import/songselect', {
      text: `{title: ${title}}\n{key: D}\n\n{comment: Verse 1}\n[D]One and [G]two\n{keychange: E}\n[E]Three and [A]four\n\n{comment: Chorus}\n[E]Five and [A]six\n`,
    });
  const rise = await song('Rise on Paper');
  const twice = await song('Twice on Paper');
  const [verse, chorus] = rise.sections.map((x) => x.id);
  await w.ask(w.admin, 'POST', 'plans', {
    name: 'On paper',
    serviceDate: dayOf(),
    serviceTime: '10:00',
    items: [
      {
        id: someId(),
        kind: 'presentation',
        presentationId: w.songs.well.id,
        band: { rises: [{ at: 2, by: 2 }] },
      },
      { id: someId(), kind: 'presentation', presentationId: rise.id, sections: [verse, chorus, verse] },
      { id: someId(), kind: 'presentation', presentationId: twice.id, band: { rises: [{ at: 1, by: 2 }] } },
    ],
  });
  const ada = await w.ipad(browser, 'Ada', 'Guitar');
  await openSet(ada, 'On paper');
  await ada.evaluate(() => {
    window.print = () => {};
  });
  const own = ada.getByRole('group', { name: 'Only me: the key I read' });
  const sheet = (i: number) => ada.locator('.paper article').nth(i);
  const key = (i: number) => sheet(i).locator('.meta b');
  const part = (i: number, n: number) => sheet(i).locator('.body section').nth(n);
  const chord = (i: number, n: number) => part(i, n).locator('b:not(:empty)').first();
  const toSet = () => ada.getByRole('button', { name: '☰ Set' }).click();
  for (const title of ['It Is Well', 'Rise on Paper', 'Twice on Paper']) {
    await openSong(ada, title);
    await keyOn(ada).click();
    await button(ada, 'Capo 2 (C)').click();
    if (title === 'It Is Well') await own.getByRole('button', { name: 'G', exact: true }).click();
    await ada.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await toSet();
  }
  await test.step('her own key with her capo, and the band’s beside it', async () => {
    await more(ada, 'Print');
    await expect(key(0)).toHaveText('A, capo 2: read G · Band: D');
    await expect(chord(0, 0)).toHaveText('G');
    await expect(key(1)).toHaveText('D, capo 2: read C');
    await expect(chord(1, 0)).toHaveText('C');
  });
  await test.step('a key change is named where it is', async () => {
    await expect(part(0, 2).locator('h3')).toContainText('Up to B: read A');
    await expect(part(0, 3).locator('h3')).not.toContainText('Up');
    await expect(chord(0, 2)).toHaveText('A');
    await expect(part(1, 0).locator('.dir')).toHaveText('Key: E: read D');
    await expect(chord(1, 1)).toHaveText('D');
    // Up from the key the song had come to, not from its first one.
    await expect(part(2, 1).locator('h3')).toContainText('Up to F#: read E');
    await expect(chord(2, 1)).toHaveText('E');
  });
  await test.step('for somebody else: the band’s key, and nothing of hers', async () => {
    await ada.getByLabel('As I read it').uncheck();
    await expect(key(0)).toHaveText('D');
    await expect(chord(0, 0)).toHaveText('D');
    await expect(part(0, 2).locator('h3')).toContainText('Up to E');
    await ada.getByLabel('As I read it').check();
    await ada.getByLabel('For').selectOption('keys');
    await expect(key(0)).toHaveText('D');
    await expect(chord(0, 0)).toHaveText('D');
    await ada.getByLabel('For').selectOption('guitar');
  });
  await test.step('another key to read makes the printed sheet old', async () => {
    await button(ada, 'Print').click();
    await back(ada);
    await openSong(ada, 'It Is Well');
    await keyOn(ada).click();
    await own.getByRole('button', { name: 'F', exact: true }).click();
    await ada.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await toSet();
    await more(ada, 'Print');
    await ada.getByLabel('Songs').selectOption({ label: 'Only what changed since the last print (1)' });
    await expect(key(0)).toHaveText('G, capo 2: read F · Band: D');
    await back(ada);
  });
  await test.step('numbers, which need no capo', async () => {
    await openSong(ada, 'It Is Well');
    await mine(ada, 'Show', 'Numbers');
    await toSet();
    await more(ada, 'Print');
    await expect(key(0)).toHaveText('G · Band: D');
    await expect(chord(0, 0)).toHaveText('1');
    await expect(part(0, 3).locator('h3')).toContainText('in A');
    await expect(part(1, 0).locator('h3')).not.toContainText('in');
    await expect(part(1, 1).locator('h3')).toContainText('in E');
    await expect(part(1, 2).locator('h3')).toContainText('in D');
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
    await reload(nia);
    await expect(nia.locator('body')).toContainText('Your access has ended');
    // Opened again, with the copy and who it was for gone, it says so still.
    await reload(nia);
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
    await reload(lent);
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
      await reload(dan);
      await expect(dan.locator('body')).toContainText('Your access has ended');
      // Opened again, with the copy and who it was for gone, it says so still.
      await reload(dan);
      await expect(dan.locator('body')).toContainText('Your access has ended');
      await expect(dan.locator('body')).not.toContainText('It Is Well');
      await w.ask(w.admin, 'PUT', `people/${id}`, { booth: 'view' });
      await reload(dan);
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
  await reload(leah);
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
    await reload(leah);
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
    await reload(grace);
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
    await reload(leah);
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
    await reload(leah);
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

test('W19.g only a key that turns the chart is a pedal that works', async ({ browser }) => {
  const page = await w.ipad(browser, 'Miriam');
  const pedal = page.locator('[data-check="Your pedal"]');
  const nothing = pedal.getByRole('button', { name: 'Nothing happens' });
  const open = page.getByRole('button', { name: /Am I ready/ });
  const held = (key: string) =>
    page.evaluate(
      (k) =>
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: k, repeat: true, bubbles: true, cancelable: true }),
        ),
      key,
    );
  await open.click();
  await expect(pedal).toContainText('Listening now');
  await test.step('what is for the browser says nothing, and goes to it', async () => {
    await page.evaluate(() => {
      const kept: string[] = [];
      Object.assign(window, { kept });
      // After the page had it; the browser of the test must not load anew.
      addEventListener('keydown', (e) => {
        if (e.defaultPrevented) kept.push(e.key);
        if (e.key === 'F5' || e.ctrlKey) e.preventDefault();
      });
    });
    for (const k of ['F5', 'Control+r', 'Control+ArrowRight', 'Alt+b', 'Shift+b', 'Shift', 'Control', 'Alt'])
      await page.keyboard.press(k);
    await expect(pedal).toContainText('Listening now');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '‹ Back' })).toBeFocused();
    await expect(pedal).toContainText('Listening now');
    expect(await page.evaluate(() => (window as unknown as { kept: string[] }).kept)).toEqual([]);
  });
  await test.step('a key held since the page before is no press', async () => {
    await held('Enter');
    await expect(pedal).toContainText('Listening now');
  });
  await test.step('Space on a button is for the button', async () => {
    await nothing.focus();
    await page.keyboard.press('Space');
    await expect(pedal).toContainText('Look at its battery');
  });
  await test.step('a key that turns nothing: the mode of the pedal, and it is still to verify', async () => {
    await page.keyboard.press('b');
    await expect(pedal).toContainText('“b” turns nothing. Change the mode of your pedal');
    await expect(pedal).toHaveAttribute('data-ok', 'ask');
  });
  await test.step('a touched button leaves Space and Enter to the pedal', async () => {
    await nothing.click();
    await expect(pedal).toContainText('Look at its battery');
    await page.keyboard.press('Space');
    await expect(pedal).toContainText('It works: Space');
  });
  await test.step('every key that turns works, and the last press counts', async () => {
    for (const k of [
      'ArrowRight',
      'ArrowDown',
      'PageDown',
      'Enter',
      'ArrowLeft',
      'ArrowUp',
      'PageUp',
      'Backspace',
    ]) {
      await page.keyboard.press(k);
      await expect(pedal).toContainText(`It works: ${k}`);
      await expect(pedal).toHaveAttribute('data-ok', 'true');
    }
    await page.keyboard.press('b');
    await expect(pedal).toHaveAttribute('data-ok', 'ask');
  });
  await test.step('the chart turns by them', async () => {
    await back(page);
    await openSong(page, 'It Is Well');
    await expect(async () => {
      await page.keyboard.press('PageDown');
      await expect(chart(page)).toHaveAttribute('data-song', 'Amazing Grace', { timeout: 500 });
    }).toPass();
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
  await test.step('inside the section, and nobody marked any: it turns all the same', async () => {
    await mine(ben, 'The pedal moves', 'Inside the section: it never leaves the band');
    await ben.keyboard.press('PageDown');
    await expect.poll(() => page(ben)).toBeGreaterThan(0.2);
    await ben.keyboard.press('PageUp');
    await expect.poll(() => page(ben)).toBe(0);
  });
  await test.step('who leads from it turns its pages first too', async () => {
    await button(grace, '☰ Set').click();
    await button(grace, 'Lead the band').click();
    await openSong(grace, 'It Is Well');
    await grace.keyboard.press('PageDown');
    await expect.poll(() => page(grace)).toBeGreaterThan(0.2);
    await expect(chart(grace)).toHaveAttribute('data-at', '0');
    await grace.keyboard.press('PageUp');
    await expect.poll(() => page(grace)).toBe(0);
    await pill(grace).click();
  });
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
  await test.step('inside the section: on to where the next one is marked, and back', async () => {
    await ben.locator('nav[aria-label=Order] button').nth(2).click();
    await expect(chart(ben)).toHaveAttribute('data-at', '2');
    const from = await page(ben);
    const press = async (key: string) => {
      for (let n = 0; n < 4; n++) {
        await ben.keyboard.press(key);
        await ben.waitForTimeout(100);
      }
    };
    await press('PageDown');
    expect(await page(ben)).toBeGreaterThan(from + 0.05);
    // The next one's mark has come in sight, at the foot.
    const [next, box] = [
      (await ben.locator('.mark', { hasText: 'Verse 2' }).boundingBox())!,
      (await ben.locator('[data-pdf]').boundingBox())!,
    ];
    expect((next.y - box.y) / box.height).toBeGreaterThan(0.7);
    expect((next.y - box.y) / box.height).toBeLessThan(1);
    await expect(chart(ben)).toHaveAttribute('data-at', '2');
    await press('PageUp');
    expect(await page(ben)).toBeCloseTo(from, 1);
    // The iPad is turned round: the same lines stay.
    const was = ben.viewportSize()!;
    await ben.setViewportSize({ width: was.height, height: was.width });
    await ben.waitForTimeout(600);
    expect(await page(ben)).toBeCloseTo(from, 1);
    await ben.setViewportSize(was);
    await ben.waitForTimeout(600);
    expect(await page(ben)).toBeCloseTo(from, 1);
    await mine(ben, 'The pedal moves', 'Page by page');
    await pill(ben).click();
    await expect(pill(ben)).toContainText('With Grace');
  });
  await test.step('turned by hand, the order says which section is in sight', async () => {
    const lit = ben.locator('nav[aria-label=Order] button.mine, nav[aria-label=Order] button.on');
    await ben.locator('nav[aria-label=Order] button').nth(1).click();
    await expect(pill(ben)).toContainText('Back to the band');
    await expect(chart(ben)).toHaveAttribute('data-at', '1');
    for (let n = 0; n < 4; n++) {
      await ben.keyboard.press('PageDown');
      await ben.waitForTimeout(150);
    }
    await expect(chart(ben)).toHaveAttribute('data-at', '3');
    await expect(lit.last()).toHaveText('V2');
    for (let n = 0; n < 4 && (await nowStep(ben)) !== '0'; n++) {
      await ben.keyboard.press('PageUp');
      await ben.waitForTimeout(150);
    }
    await expect(chart(ben)).toHaveAttribute('data-at', '0');
    await pill(ben).click();
    await expect(pill(ben)).toContainText('With Grace');
  });
  await step('W15.c', 'the key changes: the PDF says so, and the chord chart is one touch away', async () => {
    await setKey(grace, 'B');
    await expect(say(ben, 'pdfkey')).toContainText('PDF in D, we play in B');
    await shot(ben, 'W15.c');
    await test.step('OK is for this key: another one says so again, and the same one later too', async () => {
      const ok = async () => {
        await say(ben, 'pdfkey').getByRole('button', { name: 'OK' }).click();
        await expect(say(ben, 'pdfkey')).toHaveCount(0);
      };
      await ok();
      await setKey(grace, 'C');
      await expect(say(ben, 'pdfkey')).toContainText('we play in C');
      await ok();
      await button(ben, 'Light').click();
      await expect(button(ben, 'Dark')).toBeVisible();
      await expect(say(ben, 'pdfkey')).toHaveCount(0);
      await setKey(grace, 'B');
      await expect(say(ben, 'pdfkey')).toContainText('we play in B');
    });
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
    await reload(grace);
    await expect(say(grace, 'pdf')).toContainText('does not open here');
    await expect(chart(grace)).toContainText('Intro');
    await shot(grace, 'W36.g');
  });
});

test('W15.c A song that goes up on its way: a PDF says so where it does', async ({ browser }) => {
  test.setTimeout(150_000);
  const lines = (name: string) =>
    Array.from({ length: 12 }, (_, i) => `Line [D]${i + 1} of the [G]${name}`).join('\n');
  const song = await w.ask<{ id: string; sections: { id: string }[] }>(w.admin, 'POST', 'import/songselect', {
    text: `{title: Up We Go}\n{key: D}\n\n${['Verse 1', 'Chorus', 'Verse 2'].map((n) => `{comment: ${n}}\n${lines(n)}`).join('\n\n')}\n`,
  });
  await w.ask(w.admin, 'POST', 'plans', {
    name: 'Going up',
    serviceDate: dayOf(),
    serviceTime: '10:00',
    items: [
      {
        id: someId(),
        kind: 'presentation',
        presentationId: song.id,
        sections: song.sections.map((x) => x.id),
        band: { key: 'D', rises: [{ at: 2, by: 2 }] },
      },
    ],
  });
  await w.admin.goto(`${w.url}/#/edit/${song.id}`);
  await w.admin.locator('[data-song-chart-open]').click();
  await w.admin.getByRole('tab', { name: 'PDFs' }).click();
  for (const key of ['D', 'E']) {
    await w.admin.locator('[data-pdf-input]').setInputFiles({
      name: `Up We Go in ${key}.pdf`,
      mimeType: 'application/pdf',
      buffer: pdfOf(
        ['Verse 1', 'Chorus', 'Verse 2'].map((text) => [
          { text: `Key of ${key}`, y: 0.04 },
          { text, y: 0.1, size: 16 },
          { text: 'Up we go', y: 0.2 },
        ]),
      ),
    });
    await expect(w.admin.locator(`[data-pdf="Up We Go in ${key}"]`)).toContainText('3 sections found');
  }
  await w.admin.locator('[data-pdf-input]').setInputFiles({
    name: 'Up We Go on one page.pdf',
    mimeType: 'application/pdf',
    buffer: pdfOf([
      [
        { text: 'Key of D', y: 0.04 },
        { text: 'Verse 1', y: 0.1, size: 16 },
        { text: 'Chorus', y: 0.5, size: 16 },
        { text: 'Verse 2', y: 0.9, size: 16 },
      ],
    ]),
  });
  await expect(w.admin.locator('[data-pdf="Up We Go on one page"]')).toContainText('3 sections found');
  await w.admin.keyboard.press('Escape');
  await button(w.admin, 'Save').click();
  await expect
    .poll(
      async () =>
        (await w.ask<{ meta: { pdfs?: unknown[] } }>(w.admin, 'GET', `presentations/${song.id}`)).meta.pdfs
          ?.length,
      { timeout: 30_000 },
    )
    .toBe(3);

  const lou = await w.ipad(browser, 'Lou', 'Keys');
  const ned = await w.ipad(browser, 'Ned', 'Keys', { width: 820, height: 600 });
  for (const p of [lou, ned]) await openSet(p, 'Going up');
  await button(lou, 'Lead the band').click();
  for (const p of [lou, ned]) await openSong(p, 'Up We Go');
  const opensAs = (name: RegExp) => mine(ned, 'This song opens as', name);
  await opensAs(/Up We Go in D/);
  await pill(ned).click();
  await expect(pill(ned)).toContainText('With Lou');
  const to = (p: Page, i: number) => p.locator('nav[aria-label=Order] button').nth(i).click();
  const warns = (text: string) => expect(say(ned, 'pdfkey')).toContainText(text);
  const silent = () => expect(say(ned, 'pdfkey')).toHaveCount(0);
  const ok = async () => {
    await say(ned, 'pdfkey').getByRole('button', { name: 'OK' }).click();
    await silent();
  };

  await test.step('nobody marked it: it goes by where the band is', async () => {
    await expect(say(ned, 'unmarked')).toBeVisible();
    await silent();
    await expect(keyOn(ned)).not.toHaveClass(/odd/);
    await to(lou, 2);
    await warns('PDF in D, we play in E');
    await expect(keyOn(ned)).toHaveClass(/odd/);
    await expect(say(ned, 'pdfkey').getByRole('button', { name: 'Chord chart in E' })).toBeVisible();
    await ok();
    await to(lou, 0);
    await expect(chart(ned)).toHaveAttribute('data-at', '0');
    await expect(keyOn(ned)).not.toHaveClass(/odd/);
    await silent();
    await to(lou, 2);
    await warns('we play in E');
  });
  await test.step('also for who turned it by hand', async () => {
    await ned.keyboard.press('PageDown');
    await expect(pill(ned)).toContainText('Back to the band');
    await to(lou, 1);
    await silent();
    await to(lou, 2);
    await warns('we play in E');
    await pill(ned).click();
  });
  await test.step('OK for the first key is not for the one it goes up to', async () => {
    await to(lou, 0);
    await setKey(lou, 'A');
    await warns('we play in A');
    await ok();
    await to(lou, 2);
    await warns('we play in B');
    await to(lou, 0);
    await setKey(lou, 'C');
    await warns('we play in C');
    // Up into the key of the PDF.
    await to(lou, 2);
    await silent();
    await to(lou, 0);
    await setKey(lou, 'D');
    await silent();
  });
  await test.step('closed and opened again, it says so again', async () => {
    await to(lou, 2);
    await warns('we play in E');
    await ok();
    await button(ned, '☰ Set').click();
    await openSong(ned, 'Up We Go');
    await warns('we play in E');
    await to(lou, 0);
    await pill(lou).click();
    await expect(pill(ned)).toContainText('On your own');
  });
  await test.step('marked, and turned alone: by the section in sight', async () => {
    await say(ned, 'unmarked').getByRole('button', { name: 'They are right' }).click();
    await expect(ned.locator('.mark').first()).toBeVisible();
    await to(ned, 0);
    await silent();
    const turnTo = async (key: string, at: string) => {
      for (let n = 0; n < 8 && (await nowStep(ned)) !== at; n++) {
        await ned.keyboard.press(key);
        await ned.waitForTimeout(150);
      }
      await expect(chart(ned)).toHaveAttribute('data-at', at);
    };
    await turnTo('PageDown', '2');
    await warns('PDF in D, we play in E');
    await turnTo('PageUp', '1');
    await silent();
  });
  await test.step('the PDF in the other key is the right one there', async () => {
    await opensAs(/Up We Go in E/);
    await to(ned, 0);
    await warns('PDF in E, we play in D');
    await to(ned, 2);
    await silent();
    await opensAs(/Up We Go in D/);
    await warns('PDF in D, we play in E');
  });
  await test.step('the chord chart opens at the section one is at', async () => {
    await say(ned, 'pdfkey').getByRole('button', { name: 'Chord chart in E' }).click();
    const there = chart(ned).locator('[data-step="2"]');
    await expect(there.locator('b:not(:empty)').first()).toHaveText('E');
    await expect(there.locator('.h')).toBeInViewport();
  });
  await test.step('a last section low on the last page is the one in sight at its foot', async () => {
    await opensAs(/Up We Go on one page/);
    await to(ned, 0);
    await silent();
    await say(ned, 'unmarked').getByRole('button', { name: 'They are right' }).click();
    for (let n = 0; n < 4 && (await nowStep(ned)) !== '2'; n++) {
      if (!(await ned.locator('.pdf').evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop > 4)))
        break;
      await ned.keyboard.press('PageDown');
      await ned.waitForTimeout(150);
    }
    await warns('PDF in D, we play in E');
    await ned.keyboard.press('PageUp');
    await silent();
  });
  await test.step('marked, and only the song follows: by where the band is, until it is turned by hand', async () => {
    await opensAs(/Up We Go in D/);
    await mine(ned, 'Who turns my pages', 'The band, by the song');
    await button(lou, '☰ Set').click();
    await button(lou, 'Lead the band').click();
    await openSong(lou, 'Up We Go');
    await to(lou, 0);
    await to(ned, 0);
    await pill(ned).click();
    await expect(pill(ned)).toContainText('With Lou');
    await silent();
    await to(lou, 2);
    await warns('PDF in D, we play in E');
    await expect(chart(ned)).toHaveAttribute('data-at', '0');
    await to(ned, 1);
    await expect(pill(ned)).toContainText('Back to the band');
    await silent();
    await pill(ned).click();
    await warns('we play in E');
    await pill(lou).click();
    await expect(pill(ned)).toContainText('On your own');
  });
});

test('A page turns at the first touch, and stays where it was turned to', async ({ browser }) => {
  test.setTimeout(120_000);
  const tess = await w.ipad(browser, 'Tess', 'Guitar', { width: 820, height: 600 });
  const theo = await w.ipad(browser, 'Theo', 'Keys');
  await openSong(tess, 'It Is Well');
  await openSong(theo, 'It Is Well');
  await mine(tess, 'Columns', 'One');
  const flow = chart(tess).locator('.flow');
  const page = () => flow.evaluate((e) => Math.round(e.scrollLeft / e.clientWidth));
  /** It is on this page, and still is when everything that was started has run. */
  const stays = async (n: number) => {
    await expect.poll(page).toBe(n);
    await tess.waitForTimeout(300);
    expect(await page()).toBe(n);
  };
  const touch = async (side: number) => {
    const b = (await flow.boundingBox())!;
    await tess.touchscreen.tap(b.x + b.width * side, b.y + b.height / 2);
  };
  expect(await flow.evaluate((e) => e.scrollWidth / e.clientWidth)).toBeGreaterThan(1.5);
  await stays(0);
  await test.step('one touch, one page', async () => {
    await touch(0.95);
    await stays(1);
    await touch(0.05);
    await stays(0);
  });
  await test.step('one press of the pedal, one page', async () => {
    await tess.keyboard.press('PageDown');
    await stays(1);
    await tess.keyboard.press('PageUp');
    await stays(0);
    await tess.keyboard.press('PageDown');
    await stays(1);
  });
  await test.step('what is drawn anew does not turn it back', async () => {
    await button(tess, 'Light').click();
    await expect(button(tess, 'Dark')).toBeVisible();
    await stays(1);
    await chart(theo)
      .locator('section', { hasText: 'Verse 2' })
      .getByRole('button', { name: /Verse 2/ })
      .click();
    await button(theo, 'Drums out').click();
    await expect(chart(tess).locator('em.note', { hasText: 'Drums out' })).toHaveCount(1);
    await stays(1);
  });
  await test.step('another size of the window keeps the page', async () => {
    await tess.setViewportSize({ width: 810, height: 600 });
    await stays(1);
  });
});

test('With a mouse and a keyboard: after a click the keys and the edges still turn', async ({ browser }) => {
  test.setTimeout(120_000);
  await w.plan('At a desk', ['well', 'grace']);
  const size = { width: 820, height: 600 };
  const [dora, finn] = [
    await w.ipad(browser, 'Dora', 'Guitar', size),
    await w.ipad(browser, 'Finn', 'Guitar', size),
  ];
  for (const p of [dora, finn]) {
    await openSet(p, 'At a desk');
    await openSong(p, 'It Is Well');
  }
  await mine(dora, 'Columns', 'One');
  const flow = chart(dora).locator('main .flow');
  const page = () => flow.evaluate((e) => Math.round(e.scrollLeft / e.clientWidth));
  const places = dora.locator('nav[aria-label=Order] button');
  await test.step('Space and Enter after a click on the order and the top bar', async () => {
    for (const key of ['Space', 'Enter']) {
      await places.first().click();
      await expect.poll(page).toBe(0);
      await dora.keyboard.press(key);
      await expect.poll(page).toBe(1);
    }
    await places.first().click();
    await button(dora, 'Light').click();
    await dora.keyboard.press('Space');
    await expect.poll(page).toBe(1);
    await expect(button(dora, 'Dark')).toBeVisible();
  });
  await test.step('a button reached by key still answers to the key', async () => {
    await button(dora, 'Dark').focus();
    await dora.keyboard.press('Space');
    await expect(button(dora, 'Light')).toBeVisible();
    expect(await page()).toBe(1);
  });
  await test.step('with a sheet open the keys leave the chart alone', async () => {
    await button(dora, 'My chart').click();
    await dora.getByRole('group', { name: 'Columns' }).getByRole('button', { name: 'One' }).click();
    await dora.keyboard.press('PageUp');
    await dora.waitForTimeout(200);
    expect(await page()).toBe(1);
    await dora.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
  });
  await test.step('let go above the chart, and the edges still turn', async () => {
    const b = (await flow.boundingBox())!;
    await dora.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await dora.mouse.down();
    await dora.mouse.move(b.x + b.width / 2, 10);
    await dora.mouse.up();
    await dora.mouse.click(b.x + b.width * 0.05, b.y + b.height / 2);
    await expect.poll(page).toBe(0);
    await dora.mouse.click(b.x + b.width * 0.95, b.y + b.height / 2);
    await expect.poll(page).toBe(1);
  });
  await test.step('whoever leads takes the others along with Space after a click', async () => {
    await button(dora, '☰ Set').click();
    await button(dora, 'Lead the band').click();
    await openSong(dora, 'It Is Well');
    await pill(finn).click();
    await expect(pill(finn)).toContainText('With Dora');
    await places.nth(1).click();
    await expect(chart(finn)).toHaveAttribute('data-at', '1');
    for (let n = 0; n < 6 && (await nowStep(dora)) === '1'; n++) {
      await dora.keyboard.press('Space');
      await dora.waitForTimeout(200);
    }
    await expect(chart(finn)).toHaveAttribute('data-at', '2');
    await pill(dora).click();
  });
});

/** A song whose sections take more than one page of letters this large. */
const LONG = `{title: Long Road}\n{key: G}\n{time: 4/4}\n{tempo: 90}\n\n${[
  ['Verse 1', 14],
  ['Chorus', 4],
  ['Verse 2', 14],
]
  .map(
    ([name, n]) =>
      `{comment: ${name}}\n${Array.from({ length: Number(n) }, (_, i) => `Line [G]${i + 1} of the [C]${name}, and [D]on it [G]goes`).join('\n')}`,
  )
  .join('\n\n')}\n`;

test('Page by page through a long song: alone, with the booth, and for whoever leads', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const long = await w.ask<{ id: string; sections: { id: string; label: string }[] }>(
    w.admin,
    'POST',
    'import/songselect',
    { text: LONG },
  );
  const id = (label: string) => long.sections.find((s) => s.label === label)!.id;
  const [v1, c, v2] = ['Verse 1', 'Chorus', 'Verse 2'].map(id);
  await w.ask(w.admin, 'POST', 'plans', {
    name: 'Long road ahead',
    serviceDate: dayOf(),
    serviceTime: '10:00',
    items: [
      { id: someId(), kind: 'presentation', presentationId: long.id, sections: [v1, c, v2, c] },
      { id: someId(), kind: 'presentation', presentationId: w.songs.grace.id },
    ],
  });
  const tess = await w.ipad(browser, 'Tara', 'Guitar', { width: 820, height: 600 });
  const theo = await w.ipad(browser, 'Theo', 'Keys');
  for (const p of [tess, theo]) {
    await openSet(p, 'Long road ahead');
    await openSong(p, 'Long Road');
  }
  await mine(tess, 'Columns', 'One');
  const flow = chart(tess).locator('.flow');
  const where = () =>
    flow.evaluate((e) => {
      const down = e.classList.contains('scroll');
      const [at, size, all] = down
        ? [e.scrollTop, e.clientHeight, 0]
        : [e.scrollLeft, e.clientWidth, e.scrollWidth];
      // Scrolling, the song ends with its last section: below it is room to bring that one to the top.
      const last = [...e.querySelectorAll('section')].at(-1)!.getBoundingClientRect().bottom;
      const left = down ? last - e.getBoundingClientRect().bottom : all - size - at;
      return { page: at / (down ? size * 0.82 : size), left };
    });
  const settled = async () => {
    await tess.waitForTimeout(350);
    return where();
  };
  const at = async (n: number) => expect((await settled()).page).toBeCloseTo(n, 1);
  const press = (key = 'PageDown') => tess.keyboard.press(key);
  const title = (name: string) => expect(chart(tess)).toHaveAttribute('data-song', name);

  for (const layout of ['Pages', 'Scrolling'])
    await test.step(`${layout}: each press is one page, to the last, and then the next song`, async () => {
      await mine(tess, 'Pages or scrolling', layout);
      await tess.locator('nav[aria-label=Order] button').first().click();
      await at(0);
      let n = 0;
      for (let was = await where(); was.left > 4; n++) {
        expect(n).toBeLessThan(20);
        await press();
        const is = await settled();
        expect(is.page - was.page > 0.98 || is.left <= 4, `press ${n + 1}: ${was.page} to ${is.page}`).toBe(
          true,
        );
        await title('Long Road');
        was = is;
      }
      expect((await where()).left, 'the last line at the foot, and no empty space').toBeGreaterThan(-4);
      expect(n).toBeGreaterThan(3);
      await press();
      await title('Amazing Grace');
      await button(tess, '☰ Set').click();
      await openSong(tess, 'Long Road');
    });
  await mine(tess, 'Pages or scrolling', 'Pages');

  await test.step('whoever leads reads all of a section before the band goes on', async () => {
    await button(tess, '☰ Set').click();
    await button(tess, 'Lead the band').click();
    await openSong(tess, 'Long Road');
    await expect(pill(tess)).toContainText('You lead');
    await pill(theo).click();
    await expect(pill(theo)).toContainText('With Tara');
    const band = (i: number) => expect(chart(theo)).toHaveAttribute('data-at', String(i));
    await tess.locator('nav[aria-label=Order] button').first().click();
    await at(0);
    await band(0);
    await press();
    await at(1);
    await band(0);
    await press('PageUp');
    await at(0);
    await press();
    let n = 1;
    while ((await nowStep(tess)) === '0') {
      expect(++n).toBeLessThan(8);
      await press();
      await settled();
    }
    await band(1);
    // All of it was seen: the verse ended on the last page before this one.
    expect(
      await flow.evaluate((e) => {
        const last = [...e.querySelector('[data-step="0"]')!.getClientRects()].at(-1)!;
        const box = e.getBoundingClientRect();
        return Math.round((box.left - last.right) / e.clientWidth);
      }),
    ).toBeLessThanOrEqual(0);
    await pill(tess).click();
    await expect(pill(tess)).not.toContainText('You lead');
  });

  await test.step('inside the section: to its end and back, and never out of it', async () => {
    await mine(tess, 'The pedal moves', 'Inside the section: it never leaves the band');
    await tess.locator('nav[aria-label=Order] button').first().click();
    await at(0);
    for (let n = 0; n < 6; n++) {
      await press();
      await tess.waitForTimeout(100);
    }
    const end = (await settled()).page;
    expect(end).toBeGreaterThan(0.9);
    await title('Long Road');
    await expect(chart(tess)).toHaveAttribute('data-at', '0');
    const inSight = () =>
      flow.evaluate((e) => {
        const box = e.getBoundingClientRect();
        const last = [...e.querySelector('[data-step="0"]')!.getClientRects()].at(-1)!;
        return last.left >= box.left - 2 && last.right <= box.right + 2;
      });
    expect(await inSight()).toBe(true);
    for (let n = 0; n < 6; n++) {
      await press('PageUp');
      await tess.waitForTimeout(100);
    }
    await at(0);
    await mine(tess, 'The pedal moves', 'Page by page');
  });

  await test.step('with the booth: one press shows the next page', async () => {
    const vic = w.admin;
    await live(vic, 'Long road ahead');
    await button(vic, 'Go live with this plan').click();
    await first(vic, 'Long Road');
    await expect(pill(tess)).toContainText('With the band');
    await at(0);
    await press();
    await at(1);
    await expect(pill(tess)).toContainText('Back to the band');
    await pill(tess).click();
    await expect(pill(tess)).toContainText('With the band');
  });

  await test.step('who turns alone keeps the page, whatever the booth and the band do', async () => {
    const vic = w.admin;
    await pill(tess).click();
    await tess.getByRole('group', { name: 'Who turns my pages' }).getByRole('button', { name: 'Me' }).click();
    await tess.locator('dialog.sheet').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(pill(tess)).toContainText('You turn');
    await tess.locator('nav[aria-label=Order] button').first().click();
    await press();
    await at(1);
    await order(vic).nth(1).click();
    await expect(pill(tess)).toContainText('Chorus');
    await at(1);
    await button(theo, '☰ Set').click();
    await openSong(theo, 'Amazing Grace');
    await setKey(theo, 'E');
    await expect(say(tess, 'notice')).toContainText('Amazing Grace in E');
    await at(1);
    await button(tess, 'Light').click();
    await expect(button(tess, 'Dark')).toBeVisible();
    await at(1);
  });
  await w.quiet();
});

test('Scrolling: a press never goes into the empty space below the song', async ({ browser }) => {
  test.setTimeout(120_000);
  await w.plan('Short ones', ['grace', 'fount']);
  const uma = await w.ipad(browser, 'Uma', 'Guitar', { width: 1000, height: 600 });
  await openSet(uma, 'Short ones');
  await openSong(uma, 'Amazing Grace');
  await mine(uma, 'Pages or scrolling', 'Scrolling');
  await mine(uma, 'Columns', 'Two');
  const flow = chart(uma).locator('.flow');
  const places = uma.locator('nav[aria-label=Order] button');
  const title = (name: string) => expect(chart(uma)).toHaveAttribute('data-song', name);
  const top = () => flow.evaluate((e) => e.scrollTop);
  /** How far the song's last section ends below the foot of the page. */
  const below = () =>
    flow.evaluate(
      (e) =>
        [...e.querySelectorAll('section')].at(-1)!.getBoundingClientRect().bottom -
        e.getBoundingClientRect().bottom,
    );
  const again = async () => {
    await title('Come, Thou Fount');
    await button(uma, '☰ Set').click();
    await openSong(uma, 'Amazing Grace');
    await places.first().click();
  };
  await test.step('all of it is in sight: one press opens the next song', async () => {
    await places.first().click();
    expect(await below()).toBeLessThan(0);
    await uma.keyboard.press('PageDown');
    await again();
  });
  await test.step('at the last section, brought to the top: back, and on', async () => {
    await places.nth(2).click();
    await expect.poll(top).toBeGreaterThan(50);
    await uma.keyboard.press('PageUp');
    await expect.poll(top).toBe(0);
    await title('Amazing Grace');
    await places.nth(2).click();
    await expect.poll(top).toBeGreaterThan(50);
    await uma.keyboard.press('PageDown');
    await again();
  });
  await test.step('a last section longer than the page is read to its last line, whoever turns', async () => {
    await mine(uma, 'Columns', 'One');
    await uma.setViewportSize({ width: 1000, height: 330 });
    const toTheEnd = async () => {
      await places.nth(2).click();
      await expect.poll(top).toBeGreaterThan(50);
      expect(await below()).toBeGreaterThan(4);
      for (let n = 0; n < 6 && (await below()) > 4; n++) {
        await uma.keyboard.press('PageDown');
        await uma.waitForTimeout(100);
      }
      expect(Math.abs(await below())).toBeLessThanOrEqual(4);
      await title('Amazing Grace');
    };
    await toTheEnd();
    await uma.keyboard.press('PageDown');
    await again();
    await mine(uma, 'The pedal moves', 'Inside the section: it never leaves the band');
    await toTheEnd();
    await uma.keyboard.press('PageDown');
    await uma.waitForTimeout(200);
    expect(Math.abs(await below())).toBeLessThanOrEqual(4);
    await title('Amazing Grace');
    await mine(uma, 'The pedal moves', 'Page by page');
    await button(uma, '☰ Set').click();
    await button(uma, 'Lead the band').click();
    await openSong(uma, 'Amazing Grace');
    await toTheEnd();
    await uma.keyboard.press('PageDown');
    await title('Come, Thou Fount');
    await pill(uma).click();
  });
});
