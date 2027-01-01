import { expect, type Page, test } from '@playwright/test';
import {
  BandWeek,
  BOOTH,
  button,
  chart,
  dayOf,
  keyOn,
  openSong,
  say,
  openSet,
  type Plan,
  setKey,
  shot,
  step,
  wellSheet,
} from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';

/** What goes wrong while a set is planned and after it was played, in Booth (docs/prd/15 W1, W3 to W6, W33, W34, W36). */
closeContextsAfterEach(test);
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-booth', 0), portOf('worship-booth', 1));
});
test.afterAll(() => w?.stop());

const open = async (page: Page, plan: Plan) => {
  await page.goto(`${w.url}/#/playlists/${plan.id}`);
  await expect(page.getByLabel('Playlist name')).toHaveValue(plan.name);
};
const row = (page: Page, title: string) => page.locator('[data-playlist-item]', { hasText: title });
const saved = (page: Page) => expect(page.locator('.pl-rundown-head')).toContainText('Saved');
const forBand = async (page: Page, title: string) => {
  await row(page, title).click();
  if (!(await page.locator('[data-item-options-panel]').isVisible()))
    await page.locator('[data-item-options-toggle]').click();
  return page.locator('[data-for-band]');
};
const key = async (page: Page, k: string) => {
  const at = page.getByLabel('Key for this service', { exact: true });
  if ((await at.evaluate((e) => e.tagName)) === 'SELECT') await at.selectOption({ label: k });
  else {
    await at.click();
    await page.getByRole('option', { name: k, exact: true }).click();
  }
};
/** The plan as it was before the last change, from its history. */
const restore = async (page: Page) => {
  await page.getByRole('button', { name: 'Playlist actions' }).click();
  await page.getByRole('menuitem', { name: 'Version history…' }).click();
  const list = page.locator('[data-plan-history]');
  await list.locator('li > button').nth(1).click();
  await list.getByRole('button', { name: 'Restore this version' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(list).toHaveCount(0);
};
const line = (page: Page, title: string) => row(page, title).locator('[data-band-line]');

test('W1 A plan is made: what was not played, the wrong Sunday, no connection', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  await w.plan('Last Sunday', ['fount'], { serviceDate: dayOf(-6) });
  const plan = await w.plan('Next Sunday', ['well', 'grace'], { serviceDate: dayOf(6) });
  await open(grace, plan);
  await step('W1.c', 'planned last week and skipped: it was not played', async () => {
    await grace.locator('[data-add-to-playlist]').click();
    const add = grace.locator('[data-add-popover]');
    await expect(add.locator('.vrow', { hasText: 'Come, Thou Fount' }).first()).toBeVisible();
    await expect(add.locator('.vrow', { hasText: 'Come, Thou Fount' }).first()).not.toContainText(
      'Played last',
    );
    await shot(grace, 'W1.c');
    await grace.keyboard.press('Escape');
  });
  await step('W1.e', 'the date is on the plan, and the change is taken back', async () => {
    await expect(grace.getByLabel('Date', { exact: false }).first()).toBeVisible();
    await forBand(grace, 'It Is Well');
    await key(grace, 'B');
    await expect(line(grace, 'It Is Well')).toContainText('B (usually D)');
    await shot(grace, 'W1.e');
    await saved(grace);
    await restore(grace);
    await expect(line(grace, 'It Is Well')).toContainText(/^D/);
  });
  await step('W1.f', 'no connection: it says so, she goes on, and it is saved later', async () => {
    await grace.context().setOffline(true);
    await forBand(grace, 'Amazing Grace');
    await key(grace, 'A');
    await expect(line(grace, 'Amazing Grace')).toContainText('A (usually G)');
    await expect(grace.locator('.pl-rundown-head')).not.toContainText(/^Saved/);
    await shot(grace, 'W1.f');
    await grace.context().setOffline(false);
    await saved(grace);
    await expect
      .poll(
        async () =>
          (await w.ask<{ items: { band?: { key?: string } }[] }>(w.admin, 'GET', `playlists/${plan.id}`))
            .items[1]?.band?.key,
      )
      .toBe('A');
  });
});

test('W5 Two people want something else of one song; W32.i', async ({ browser }) => {
  test.setTimeout(150_000);
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const dan = await w.signedIn(browser, 'Dan', BOOTH, 'prepare');
  const plan = await w.plan('Both', ['well', 'grace']);
  await open(grace, plan);
  await open(dan, plan);
  await step('W5.a', 'both set the key: each reads it, and either is one press away', async () => {
    // Hers is on its way while his is saved.
    let go = () => {};
    const his = new Promise<void>((ok) => {
      go = ok;
    });
    await grace.route('**/playlists/*', async (r) => {
      if (r.request().method() === 'PUT') await his;
      await r.continue();
    });
    await forBand(grace, 'It Is Well');
    await key(grace, 'B');
    await expect(grace.locator('.pl-rundown-head')).toContainText('Saving');
    await forBand(dan, 'It Is Well');
    await key(dan, 'C');
    await saved(dan);
    go();
    const told = grace.locator('.toast', { hasText: 'you set the key' });
    await expect(told).toContainText('It Is Well: you set the key to “B”, and somebody else to “C”');
    await grace.unroute('**/playlists/*');
    await expect(line(grace, 'It Is Well')).toContainText('C (usually D)');
    await shot(grace, 'W5.a');
    await told.getByRole('button', { name: 'Take mine' }).click();
    await expect(line(grace, 'It Is Well')).toContainText('B (usually D)');
    await expect(line(dan, 'It Is Well')).toContainText('B (usually D)');
  });
  await step('W5.c', 'one planned offline: saved by itself, and what clashes is told', async () => {
    await grace.context().setOffline(true);
    await forBand(grace, 'It Is Well');
    await key(grace, 'G');
    await expect(grace.locator('.toast', { hasText: 'saved as soon as there is one' })).toBeVisible();
    await forBand(dan, 'Amazing Grace');
    await key(dan, 'A');
    await saved(dan);
    await forBand(dan, 'It Is Well');
    await key(dan, 'E');
    await saved(dan);
    await grace.context().setOffline(false);
    const told = grace.locator('.toast', { hasText: 'you set the key' });
    await expect(told).toContainText('to “G”, and somebody else to “E”', { timeout: 20_000 });
    await expect(line(grace, 'Amazing Grace')).toContainText('A (usually G)');
    await shot(grace, 'W5.c');
    await told.getByRole('button', { name: 'Take mine' }).click();
    await expect(line(dan, 'It Is Well')).toContainText('G (usually D)');
  });
  await step(
    'W32.i',
    'the booth’s own computer was away: both are side by side, and one press decides',
    async () => {
      const vic = w.admin;
      await open(vic, plan);
      await saved(vic);
      await vic.context().setOffline(true);
      await vic.waitForTimeout(3000);
      await forBand(vic, 'It Is Well');
      await key(vic, 'F');
      await expect(line(vic, 'It Is Well')).toContainText('F (usually D)');
      await vic.waitForTimeout(3000);
      await forBand(dan, 'It Is Well');
      await key(dan, 'C');
      await saved(dan);
      await vic.context().setOffline(false);
      await vic.locator('[data-changes]', { hasText: 'needs a decision' }).click({ timeout: 60_000 });
      const clash = vic.locator('[data-clash]');
      await expect(clash).toContainText('both set the key');
      await expect(clash.locator('[data-side="theirs"]')).toContainText('C');
      await expect(clash.locator('[data-side="ours"]')).toContainText('F');
      await shot(vic, 'W32.i');
      await clash.getByRole('button', { name: 'Use ours' }).click();
      await expect(clash).toHaveCount(0);
      await expect(line(dan, 'It Is Well')).toContainText('F (usually D)');
    },
  );
});

test('W3 Words are changed under the chords; W4 a song in two keys', async ({ browser }) => {
  test.setTimeout(150_000);
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const text = `{title: Two Keys}
{key: G}

{comment: Verse 1}
[G]Praise the [C]Lord of [G]heaven

{key: A}
{comment: Chorus}
[A]Holy is his [D]name
`;
  const song = await w.ask<{ id: string }>(w.admin, 'POST', 'import/songselect', { text });
  await step('W3.a', 'a word is gone: its chord stays, marked', async () => {
    const p = await w.ask<{ sections: { slides: { objects: { text?: string }[] }[] }[] }>(
      w.admin,
      'GET',
      `presentations/${song.id}`,
    );
    for (const s of p.sections)
      for (const x of s.slides)
        for (const o of x.objects)
          if (o.text?.includes('Praise the Lord of heaven')) o.text = 'Praise the king';
    await w.ask(w.admin, 'PUT', `presentations/${song.id}`, p);
    await grace.goto(`${w.url}/#/edit/${song.id}`);
    await grace.locator('[data-song-chart-open]').click();
    const look = grace.getByRole('dialog').last();
    await expect(look).toContainText('chords lost their');
    await shot(grace, 'W3.a');
    await grace.keyboard.press('Escape');
  });
  await step('W4.b', 'the chart shows both keys, and a new key moves both', async () => {
    await w
      .plan('Two keys', [], {
        items: undefined,
      })
      .catch(() => undefined);
    const plan = await w.ask<Plan>(w.admin, 'POST', 'playlists', {
      name: 'Up in the middle',
      serviceDate: dayOf(4),
      items: [{ id: 'up-1', kind: 'presentation', presentationId: song.id }],
    });
    const leah = await w.ipad(browser, 'Leah', 'Keys');
    await leah.evaluate((id) => {
      location.hash = `set=${id}`;
    }, plan.id);
    await openSong(leah, 'Two Keys');
    const chorus = chart(leah).locator('section', { hasText: 'Holy' }).first();
    await expect(chorus.locator('b:not(:empty)').first()).toHaveText('A');
    await setKey(leah, 'F');
    await expect(keyOn(leah)).toHaveAttribute('data-key', 'F');
    await expect(chorus.locator('b:not(:empty)').first()).toHaveText('G');
    await shot(leah, 'W4.b');
  });
});

test('W4 A PDF in one key only; W36 nobody marked it, another one replaces it; W6.a', async ({ browser }) => {
  test.setTimeout(150_000);
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const attach = async (name: string, k: string) => {
    await grace.goto(`${w.url}/#/edit/${w.songs.holy.id}`);
    await grace.locator('[data-song-chart-open]').click();
    await grace.getByRole('tab', { name: 'PDFs' }).click();
    await grace
      .locator('[data-pdf-input]')
      .setInputFiles({ name, mimeType: 'application/pdf', buffer: wellSheet(k) });
    await expect(grace.locator(`[data-pdf="${name.replace('.pdf', '')}"]`)).toBeVisible({ timeout: 30_000 });
  };
  await attach('Holy in D.pdf', 'D');
  await grace.keyboard.press('Escape');
  await button(grace, 'Save').click();
  const plan = await w.plan('PDF', [{ song: 'holy', band: { key: 'B' } }], { serviceDate: dayOf(1) });
  await step('W4.a', 'the plan says that there is none in B', async () => {
    await open(grace, plan);
    await expect(grace.locator('[data-band-card] [data-lacks]')).toContainText('No PDF in B');
    await shot(grace, 'W4.a');
  });
  await step('W6.a', 'a day before, and not marked ready: it is said above the plans', async () => {
    await grace.goto(`${w.url}/#/playlists`);
    await expect(grace.locator('[data-late-ready="PDF"]')).toContainText('not marked ready for the band');
    await shot(grace, 'W6.a');
  });
  await step('W36.a', 'nobody marked it: it turns by hand, and says so', async () => {
    const leah = await w.ipad(browser, 'Leah', 'Keys');
    await openSet(leah, 'PDF');
    await openSong(leah, 'Holy, Holy, Holy');
    await expect(leah.locator('[data-pdf] img').first()).toBeVisible();
    await expect(say(leah, 'unmarked')).toContainText(/turns by hand|by hand/);
    await shot(leah, 'W36.a');
  });
});

test('W33 It is offered again; W34 what counts as played', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  await w.ask(w.admin, 'POST', 'band/played', {
    song: w.songs.fount.id,
    at: Date.now() - 400 * 86_400_000,
    key: 'D',
  });
  await w.ask(w.admin, 'POST', 'band/played', {
    song: w.songs.well.id,
    at: Date.now() - 5 * 86_400_000,
    key: 'A',
  });
  const plan = await w.plan('The next one', ['well', 'fount'], { serviceDate: dayOf(7) });
  await step('W33.a', 'she never opened the list: the key is offered where the song is chosen', async () => {
    await open(grace, plan);
    const it = await forBand(grace, 'It Is Well');
    await shot(grace, 'W33.a');
    await it.getByRole('button', { name: 'Last time in A' }).click();
    await expect(line(grace, 'It Is Well')).toContainText('A (usually D)');
  });
  await step('W33.c', 'kept by mistake: undone', async () => {
    await saved(grace);
    await restore(grace);
    await expect(line(grace, 'It Is Well')).toContainText(/^D/);
    await shot(grace, 'W33.c');
  });
  await step('W34.d', 'older than a year is there as well, and it says how far back it goes', async () => {
    await grace.goto(`${w.url}/#/playlists`);
    await grace
      .getByRole('button', { name: /Past services/ })
      .first()
      .click();
    await grace.getByRole('button', { name: 'Songs played, for CCLI…' }).click();
    const played = grace.getByRole('dialog', { name: 'Songs played' });
    await expect(played.locator('[data-song="It Is Well"]')).toBeVisible();
    await expect(played.locator('[data-song="Come, Thou Fount"]')).toHaveCount(0);
    await played.getByLabel('From').fill(dayOf(-500));
    await expect(played.locator('[data-song="Come, Thou Fount"]')).toBeVisible();
    await expect(played).toContainText('The first here is of');
    await shot(grace, 'W34.d');
  });
});
