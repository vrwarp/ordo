/**
 * The worship team's week (docs/prd/15), planning: W1 choosing songs, W4 key, order and notes, W5 two who plan, W6 "Ready",
 * W9 a change on Thursday. A leader at a computer, the band on iPads, on one hub.
 */
import { expect, type Page, test } from '@playwright/test';
import { BandWeek, BOOTH, dayOf, HOLY, openSong, type Plan, shot, step } from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-plan', 0), portOf('worship-plan', 1));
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
/** Chooses in one of Booth's own selects. */
const choose = async (page: Page, name: string, option: string) => {
  const at = page.getByLabel(name, { exact: true });
  if ((await at.evaluate((e) => e.tagName)) === 'SELECT') await at.selectOption({ label: option });
  else {
    await at.click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
};

test('W1 Choose Sunday’s songs: facts, versions, "Maybe", and what was played last', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  // Last Sunday: one was on the screens, another was planned and skipped.
  await w.ask(w.admin, 'POST', 'band/played', {
    song: w.songs.well.id,
    at: Date.now() - 5 * 86_400_000,
    key: 'B',
  });
  const other = await w.ask<{ id: string }>(w.admin, 'POST', 'import/songselect', {
    text: HOLY.replace('Holy, Holy, Holy', 'Holy, Holy, Holy (short)').replace(
      'Holy, holy, holy! Lord',
      '[D]Holy, holy, holy! Lord',
    ),
  });
  const plan = await w.plan('Next Sunday', ['grace'], { serviceDate: dayOf(6) });
  await open(grace, plan);
  await grace.locator('[data-add-to-playlist]').click();
  const add = grace.locator('[data-add-popover]');
  const song = (title: string) => add.locator('.vrow', { hasText: title }).first();

  await step('W1.2 W1.b', 'key, tempo, time and when it was last played', async () => {
    await expect(add.locator('[data-song-facts]').filter({ hasText: 'Played last' })).toHaveText(
      /^D · 68 · 4\/4 · Played last \w+ in B$/,
    );
    await shot(grace, 'W1.2');
    await choose(grace, 'Only songs in this key', 'E');
    await expect(song('Come, Thou Fount')).toBeVisible();
    await expect(song('It Is Well')).toHaveCount(0);
    await choose(grace, 'Only songs in this key', 'Any key');
  });
  await step('W1.d', 'no chart is said in the search', async () => {
    await expect(add.locator('[data-song-facts]').filter({ hasText: 'No chart' }).first()).toBeVisible();
    await shot(grace, 'W1.d');
  });
  await step('W1.a', 'versions stand together and open side by side', async () => {
    await add.getByRole('button', { name: '2 versions' }).click();
    const two = grace.locator('[data-compare]');
    await expect(two.locator(':scope > section')).toHaveCount(2);
    await shot(grace, 'W1.a');
    await grace.keyboard.press('Escape');
  });
  await step('W1.4', '"Maybe" is not in the set', async () => {
    if (!(await add.isVisible())) await grace.locator('[data-add-to-playlist]').click();
    await add.getByPlaceholder(/Search title/).fill('Fount');
    await song('Come, Thou Fount').hover();
    await add.getByRole('button', { name: 'Maybe' }).first().click();
    await add.getByRole('button', { name: 'Add Come, Thou Fount' }).count();
    await grace.keyboard.press('Escape');
    await expect(grace.locator('[data-maybe]')).toContainText('Come, Thou Fount · E');
    await saved(grace);
    await shot(grace, 'W1.4');
  });
  const leah = await w.ipad(browser, 'Leah');
  await test.step('… and the band does not see it', async () => {
    await leah.evaluate((id) => {
      location.hash = `set=${id}`;
    }, plan.id);
    await expect(leah.locator('.songs')).toContainText('Amazing Grace');
    await expect(leah.locator('.songs')).not.toContainText('Fount');
    await grace.getByRole('button', { name: 'Into the set' }).click();
    await expect(leah.locator('.songs')).toContainText('Come, Thou Fount');
  });
  await step('W1.3', 'key, tempo and time side by side', async () => {
    await expect(row(grace, 'Come, Thou Fount').locator('[data-band-line]')).toHaveText('E · 84 · 3/4');
    await shot(grace, 'W1.3');
  });
  expect(other.id).toBeTruthy();
});

test('W4 The key, order and note of a song for Sunday', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const plan = await w.plan('Keys', ['well', 'fount']);
  await open(grace, plan);
  const leah = await w.ipad(browser, 'Leah');
  const set = () =>
    leah.evaluate((id) => {
      location.hash = `set=${id}`;
    }, plan.id);
  await set();
  const well = await forBand(grace, 'It Is Well');

  await step('W4.1 W4.4', 'the key for this Sunday, tempo, who leads: the row says it all', async () => {
    await choose(grace, 'Key for this service', 'B');
    await well.getByLabel('Who leads the song').fill('Jo');
    await well.getByLabel('Who leads the song').press('Enter');
    await expect(row(grace, 'It Is Well').locator('[data-band-line]')).toHaveText(
      'B (usually D) · 68 · 4/4 · Jo leads',
    );
    await expect(leah.locator('.songs')).toContainText('B');
    // The song itself stays in D.
    const songs = await w.ask<{ id: string; meta: { key: string } }[]>(w.admin, 'GET', 'presentations');
    expect(songs.find((s) => s.id === w.songs.well.id)?.meta.key).toBe('D');
    await shot(leah, 'W4.1');
  });
  await step('W4.2 W4.f', 'the order drives slides and charts, and the last chorus goes up', async () => {
    const order = well.getByLabel('Order for this service');
    await order.fill('v1 c x');
    await expect(well.getByRole('alert')).toContainText('Not in this song: x');
    await order.fill('v1 c c+2');
    await order.press('Enter');
    await expect(order).toHaveValue('V1 C C+2');
    await expect(grace.locator('.pl-override-strip')).toContainText('Custom order');
    await shot(grace, 'W4.f');
    await openSong(leah, 'It Is Well');
    await expect(leah.locator('.chart section[data-step]')).toHaveCount(3);
    await expect(leah.locator('.chart section[data-step="2"]')).toContainText('Db');
    await shot(leah, 'W4.2');
  });
  await step('W4.c', 'what the order leaves out is said', async () => {
    await expect(well.locator('.band-lacks')).toContainText('Not in the order: Intro, Verse 2');
    await shot(grace, 'W4.c');
  });
  await step('W4.3', 'a note for the band', async () => {
    await well.locator('textarea').last().fill('Soft pad under the prayer');
    await well.locator('textarea').last().blur();
    await expect(leah.locator('.chart')).toContainText('Soft pad under the prayer');
    await shot(grace, 'W4.3');
  });
  await step('W4.d', 'a copied plan says which keys it brought along', async () => {
    await grace.getByRole('button', { name: 'Playlist actions' }).click();
    await grace.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(grace.getByLabel('Playlist name')).not.toHaveValue('Keys');
    await expect(row(grace, 'It Is Well').locator('[data-band-line]')).toContainText('Copied: B (usually D)');
    const copy = await forBand(grace, 'It Is Well');
    await expect(copy.locator('[data-copied]')).toContainText(
      'Copied from Keys: B (usually D), note “Soft pad',
    );
    await shot(grace, 'W4.d');
    await copy.getByRole('button', { name: 'Use the song’s own key' }).click();
    await expect(row(grace, 'It Is Well').locator('[data-band-line]')).toHaveText('D · 68 · 4/4 · Jo leads');
  });
});

test('W6 and W9 The set is ready, and changes on Thursday', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const plan = await w.plan('Easter', ['well', 'holy', 'grace'], { serviceDate: dayOf(2) });
  const leah = await w.ipad(browser, 'Leah');
  await leah.evaluate((id) => {
    location.hash = `set=${id}`;
  }, plan.id);
  await open(grace, plan);
  const card = grace.locator('[data-band-card]');

  await step('W6.1', 'what is missing is listed first', async () => {
    await expect(card).toContainText('Being planned');
    await expect(card.locator('[data-lacks]')).toContainText('Holy, Holy, Holy: No chart');
    await expect(leah.locator('.set')).toContainText('Being planned');
    await shot(grace, 'W6.1');
  });
  const message = grace.locator('[data-chat-message] textarea');
  await step('W6.2 W6.3', 'ready, and a message for the chat', async () => {
    await card.getByRole('button', { name: 'Ready for the band' }).click();
    await expect(message).toHaveValue(
      /Easter, .+ is ready\n1\. It Is Well \(D\)\n2\. Holy, Holy, Holy\n3\. /,
    );
    await expect(message).toHaveValue(new RegExp(`/band/#set=${plan.id}$`));
    await shot(grace, 'W6.3');
    await grace.getByRole('button', { name: 'Done' }).click();
    await expect(leah.locator('.set')).toContainText('Ready');
    await expect(leah.locator('.set')).not.toContainText('Being planned');
    await shot(leah, 'W6.2');
  });
  await step('W9.d W9.1', 'changes nobody was told of; one press tells them all', async () => {
    await forBand(grace, 'Amazing Grace');
    await choose(grace, 'Key for this service', 'A');
    await row(grace, 'It Is Well').hover();
    await row(grace, 'It Is Well').getByRole('button', { name: 'Remove' }).click();
    await expect(card.locator('[data-untold]')).toContainText('2 changes the band has not been told about');
    await shot(grace, 'W9.d');
    await card.getByRole('button', { name: 'Tell the band' }).click();
    await expect(message).toHaveValue(/Amazing Grace: now in A \(was G\)/);
    await expect(message).toHaveValue(/It Is Well: taken out/);
    await shot(grace, 'W9.1');
    await grace.getByRole('button', { name: 'Done' }).click();
    await expect(card.locator('[data-untold]')).toHaveCount(0);
  });
  await step(
    'W9.2 W9.c',
    'Leah sees what is new since she looked, and the song taken out still opens',
    async () => {
      await expect(leah.locator('.set')).toContainText('now in A (was G)');
      await expect(leah.locator('.set')).toContainText('Taken out');
      await shot(leah, 'W9.2');
      await leah
        .getByRole('button', { name: /It Is Well/ })
        .last()
        .click();
      await expect(leah.locator('.chart')).toHaveAttribute('data-song', 'It Is Well');
    },
  );
  await step('W6.f', 'it was ready too early', async () => {
    await card.getByRole('button', { name: 'Not ready yet' }).click();
    await expect(card).toContainText('Being changed');
    await shot(grace, 'W6.f');
  });
});

test('W5 Two people plan one set', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const dan = await w.signedIn(browser, 'Dan', BOOTH, 'prepare');
  const plan = await w.plan('Together', ['well', 'grace']);
  await open(grace, plan);
  await open(dan, plan);
  await step('W5.0', 'each sees the other’s change', async () => {
    await forBand(dan, 'Amazing Grace');
    await choose(dan, 'Key for this service', 'A');
    await expect(row(grace, 'Amazing Grace').locator('[data-band-line]')).toContainText('A (usually G)');
  });
  await step('W5.b', 'one reorders while the other takes a song out', async () => {
    await row(grace, 'It Is Well').hover();
    await Promise.all([
      row(grace, 'It Is Well').getByRole('button', { name: 'Move down' }).click(),
      row(dan, 'Amazing Grace').getByRole('button', { name: 'Remove' }).click({ force: true }),
    ]);
    for (const p of [grace, dan]) {
      await expect(row(p, 'It Is Well')).toHaveCount(1);
      await expect(row(p, 'Amazing Grace')).toHaveCount(0);
    }
    await shot(dan, 'W5.b');
  });
});
