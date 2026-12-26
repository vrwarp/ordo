import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { webgpuLaunch } from './chromiumargs.ts';
import {
  goLive,
  json,
  makeService,
  OP,
  openRoleWindow,
  operatorApi,
  outputs,
  shownSlideCue,
  waitCacheReady,
} from './helpers.ts';
import { login } from './linkhelpers.ts';
import { decodePng, type Pixels } from './png.ts';

/**
 * Generated backgrounds (design/32, ADR 0023) from the operator's click to the screen: off on a new hub, switched on
 * in Settings, one scene chosen for a song in the editor, moving on an Audience screen while the words stand still,
 * and one switch that turns it into its still during the service. The screens need `motion=force` here: on a machine
 * without a graphics card a background stays a still.
 */

test.use({ launchOptions: webgpuLaunch() });

type Motion = { enabled: boolean; moving: boolean };
type Item = { id: string; state: string; generated?: { preset?: string } };
let api: APIRequestContext;
test.beforeAll(async () => {
  api = await operatorApi();
});
// The hub is the suite's: other specs run with the switch as a new hub has it.
test.afterAll(async () => {
  await api.put('settings/motion', { data: { enabled: false, moving: true } satisfies Motion });
});

const movement = (p: Page) =>
  p.evaluate(() => (window as unknown as { __ordo: { state(): { motion?: string } } }).__ordo.state().motion);

const go = (cueIndex: number) =>
  json(
    api.post('live/events', {
      data: { id: `gen-go-${Date.now()}`, event: { k: 'go', cueIndex, at: Date.now() } },
    }),
  );

const song = (id: string) => json<{ backgroundMediaId?: string }>(api.get(`presentations/${id}`));

/** The window without its "Enter full screen" prompt, which comes and goes by itself (see pptxlive.ts). */
async function shot(p: Page): Promise<Pixels> {
  await p.bringToFront();
  await p.waitForTimeout(150);
  return decodePng(await p.screenshot({ style: '.fs-prompt { display: none !important; }' }));
}

/** The share of pixels whose colour differs by more than `by` in a channel; the test pixel's corner left out. */
function changed(a: Pixels, b: Pixels, by: number): number {
  let n = 0;
  for (let i = a.width * 4; i < a.data.length; i += 4)
    if ([0, 1, 2].some((k) => Math.abs(a.data[i + k]! - b.data[i + k]!) > by)) n++;
  return n / (a.width * a.height);
}

/** Where the picture is near white: the words. */
const words = (a: Pixels) => {
  const out: number[] = [];
  for (let i = 0; i < a.data.length; i += 4)
    if (a.data[i]! > 235 && a.data[i + 1]! > 235 && a.data[i + 2]! > 235) out.push(i);
  return out;
};

/** The picker of the song's background. Its button stands in the field's label, so its name is the whole field's. */
async function openPicker(page: Page): Promise<void> {
  await page
    .locator('button', { hasText: /^(Choose|Replace)…$/ })
    .first()
    .click({ timeout: 15_000 });
}

async function chooseScene(page: Page, scene: string): Promise<void> {
  await openPicker(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Generated', exact: true }).click();
  await expect(dialog.getByRole('button', { name: scene, exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('picker.png') });
  await dialog.getByPlaceholder('Search').fill(scene);
  await dialog.getByRole('button', { name: scene, exact: true }).click();
  await previewShown(page);
  await useIt(page);
}

/** The mixer's picture is the recipe's: drawn, with nothing more to wait for. */
const previewShown = (page: Page) =>
  expect(page.locator('.mixer-preview')).toHaveAttribute('data-state', 'shown', { timeout: 60_000 });

async function useIt(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Use this background' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 });
}

const mixer = (page: Page) => page.getByRole('dialog').last();
/** Opens a layer of the mixer by its name; the button says what it has now too. */
const layer = (page: Page, name: string) =>
  mixer(page).getByRole('group', { name: 'What it is made of' }).getByRole('button', { name }).click();

test('a scene chosen for a song moves on the screen, and one switch makes it a still', async ({
  context,
  page,
}) => {
  const { songId, playlistId } = await makeService(api);
  expect(await json<Motion>(api.get('settings/motion'))).toEqual({ enabled: false, moving: true });

  // Off: the picker offers none.
  await login(page, OP);
  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, songId);
  await openPicker(page);
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Pictures', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    location.hash = '#/settings/general';
  });
  await page.getByLabel('Use generated backgrounds').check();
  await expect.poll(() => json<Motion>(api.get('settings/motion'))).toEqual({ enabled: true, moving: true });
  await page.screenshot({ path: test.info().outputPath('settings.png') });

  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, songId);
  await chooseScene(page, 'Over the Waters');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // It is an ordinary picture of the library with its recipe; the song has it.
  await expect.poll(async () => (await song(songId)).backgroundMediaId).toBeTruthy();
  const id = (await song(songId)).backgroundMediaId!;
  const item = () => json<Item>(api.get(`media/${id}`));
  await expect.poll(async () => (await item()).state, { timeout: 30_000 }).toBe('ready');
  expect(await item()).toMatchObject({
    kind: 'image',
    isBackground: true,
    width: 1920,
    height: 1080,
    generated: { v: 3, preset: 'Over the Waters' },
  });

  // Live on an Audience screen: it moves, and the words over it do not.
  await goLive(api, playlistId);
  const out = (await outputs(api)).find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
  const screen = await openRoleWindow(context, out, 'test=1&renderer=2d&motion=force');
  await waitCacheReady(screen);
  await go(0);
  await expect.poll(() => shownSlideCue(screen), { timeout: 20_000 }).toBe(0);
  await expect.poll(() => movement(screen), { timeout: 30_000 }).toMatch(/^1 moving/);
  const a = await shot(screen);
  await screen.waitForTimeout(3000);
  const b = await shot(screen);
  const text = words(a);
  expect(text.length, 'the words are on the screen').toBeGreaterThan(2000);
  expect(changed(a, b, 2), 'the background moved').toBeGreaterThan(0.02);
  const wordsMoved = text.filter((i) => [0, 1, 2].some((k) => Math.abs(a.data[i + k]! - b.data[i + k]!) > 2));
  expect(wordsMoved.length / text.length, 'the words did not').toBeLessThan(0.01);

  // The next slide of the song: the same background goes on, it does not start again.
  await go(1);
  await expect.poll(() => shownSlideCue(screen), { timeout: 10_000 }).toBe(1);
  await expect.poll(() => movement(screen)).toMatch(/^1 moving/);

  // The still switch, during the service.
  await page.bringToFront();
  await page.evaluate(() => {
    location.hash = '#/settings/general';
  });
  await page.getByLabel('Move them on the screens').uncheck();
  await expect.poll(() => json<Motion>(api.get('settings/motion'))).toEqual({ enabled: true, moving: false });
  await screen.bringToFront();
  await expect.poll(() => movement(screen)).toBeUndefined();
  await screen.waitForTimeout(500);
  const c = await shot(screen);
  await screen.waitForTimeout(1500);
  expect(changed(c, await shot(screen), 0), 'a still').toBe(0);
  expect(words(c).length, 'the words stay').toBeGreaterThan(2000);
  const mean = c.data.reduce((x, v, k) => (k % 4 === 3 ? x : x + v), 0) / (c.width * c.height * 3);
  expect(mean, 'the background stays under them').toBeGreaterThan(8);

  // Chosen again for another song, it is the same item of the library, not another upload.
  await page.bringToFront();
  await page.getByLabel('Move them on the screens').check();
  const other = await makeService(api);
  const before = (await json<unknown[]>(api.get('media'))).length;
  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, other.songId);
  await chooseScene(page, 'Over the Waters');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await song(other.songId)).backgroundMediaId).toBe(id);
  expect((await json<unknown[]>(api.get('media'))).length).toBe(before);
});

test('a scene is adjusted, and a mix made from nothing', async ({ page }) => {
  await api.put('settings/motion', { data: { enabled: true, moving: true } });
  const { songId } = await makeService(api);
  await login(page, OP);
  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, songId);
  type Kept = { id: string; name: string; generated?: Record<string, unknown> };
  const list = () => json<Kept[]>(api.get('media'));
  const saved = async () => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // In between it says "Saving…": the hub may still have the song as it was.
    await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
    const id = (await song(songId)).backgroundMediaId;
    return (await list()).find((m) => m.id === id)!;
  };
  await chooseScene(page, 'The Hill');
  const scene = await saved();
  expect(scene.generated).toMatchObject({ preset: 'The Hill' });

  // Adjusted from the song's page: a new background, and the scene in the library is as it was.
  await page.locator('button', { hasText: /^Adjust$/ }).click();
  await previewShown(page);
  await layer(page, 'Shadow');
  await mixer(page).getByPlaceholder('Search shadow').fill('gothic');
  await mixer(page).getByRole('button', { name: 'Gothic window' }).click();
  await mixer(page).getByLabel('It moves').selectOption('On and on to the right');
  await page.screenshot({ path: test.info().outputPath('shadow.png') });
  await layer(page, 'Colours');
  await mixer(page).getByRole('button', { name: 'Iris', exact: true }).click();
  await previewShown(page);
  await page.screenshot({ path: test.info().outputPath('mixer.png') });
  await expect(mixer(page).getByLabel('Name')).toHaveValue('The Hill, my version');
  await mixer(page).getByLabel('Name').fill('Evening prayer');
  await useIt(page);
  const mine = await saved();
  expect(mine.name).toBe('Evening prayer');
  expect(mine.generated).toMatchObject({ shade: 'gothic', pan: 'right', symbol: scene.generated!.symbol });
  expect(mine.generated).not.toHaveProperty('preset');
  expect((await list()).find((m) => m.id === scene.id)).toMatchObject({ generated: scene.generated });

  // It is the first of the list from now on. A mix that would be lost is asked about.
  await openPicker(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Your own' }).getByRole('button', { name: 'Evening prayer' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Make your own', exact: true }).click();
  await previewShown(page);
  await layer(page, 'Particles');
  await mixer(page).getByRole('button', { name: 'No particles' }).click();
  // The X, Cancel and Escape all ask, in a dialog on top of the mixer that takes the clicks.
  const own = page.getByRole('dialog', { name: 'Make your own background' });
  const question = page.getByRole('dialog', { name: 'Leave without keeping this mix?' });
  await own.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(question).toBeVisible();
  await expect(question.getByRole('button', { name: 'Keep mixing' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('leave.png') });
  await question.getByRole('button', { name: 'Keep mixing' }).click();
  await expect(question).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(mixer(page).getByRole('button', { name: /^Particles/ })).toBeVisible();
  await own.getByRole('button', { name: 'Cancel' }).click();
  await question.getByRole('button', { name: 'Leave without keeping' }).click();
  await expect(own).toHaveCount(0);
  await page.getByRole('button', { name: 'Make your own', exact: true }).click();
  await previewShown(page);
  // As it was opened there is nothing to lose: the X closes it at once.
  await own.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(own).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await page.getByRole('button', { name: 'Make your own', exact: true }).click();
  await previewShown(page);
  await layer(page, 'Particles');
  await mixer(page).getByRole('button', { name: 'No particles' }).click();
  await layer(page, 'Pattern');
  await mixer(page).getByRole('button', { name: 'Rings on water', exact: true }).click();
  await mixer(page).getByLabel('How it blends').selectOption({ label: 'Screen' });
  await layer(page, 'Colours');
  await mixer(page).getByLabel('Surface tone').selectOption('light');
  await expect(mixer(page).locator('.mixer-words')).toHaveClass(/\blight\b/);
  await layer(page, 'Movement and place');
  await mixer(page).getByLabel('Follow song sections (Swell)').check();
  await mixer(page)
    .getByRole('group', { name: 'Preview song section swell' })
    .getByRole('button', { name: 'Bridge' })
    .click();
  await mixer(page).getByLabel('Where the words stand').selectOption('bottom');
  await expect(mixer(page).locator('.mixer-words')).toHaveClass(/\bbottom\b/);
  await previewShown(page);
  await useIt(page);
  const made = await saved();
  expect(made.generated).toMatchObject({
    field: 'haze',
    shape: 'rings',
    shapeBlend: 'screen',
    tone: 'light',
    swell: true,
    words: 'bottom',
  });
  expect(made.generated).not.toHaveProperty('dust');
  expect(made.name).toMatch(/, Lapis \(light\)$/);
});

test('a background is found by liking some and skipping others', async ({ page }) => {
  await api.put('settings/motion', { data: { enabled: true, moving: true } });
  const { songId } = await makeService(api);
  await login(page, OP);
  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, songId);
  const finder = page.getByRole('dialog', { name: 'Find a background' });
  const drawn = () =>
    expect(finder.locator('.mixer-preview')).toHaveAttribute('data-state', 'shown', { timeout: 60_000 });
  const set = finder.getByRole('group', { name: 'These five' }).getByRole('button');
  const liked = finder.getByRole('group', { name: 'The ones you like' }).getByRole('button');
  const says = finder.getByRole('status');
  const back = finder.getByRole('button', { name: 'Back', exact: true });
  const answer = async (name: 'Like' | 'Skip') => {
    await finder.getByRole('button', { name, exact: true }).click();
    await drawn();
  };

  const openFinder = async () => {
    await page.getByRole('button', { name: 'Help me find one' }).click();
    await drawn();
  };
  const startOver = finder.getByRole('button', { name: 'Start over' });
  /** Four answers were given, two of them "Like", and the fifth picture is shown. */
  const isLeft = async () => {
    await expect(says).toContainText('You are back where you left off.');
    await expect(startOver).toBeVisible();
    await expect(finder.locator('.said')).toHaveCount(4);
    await expect(set.nth(4)).toHaveAttribute('aria-current', 'true');
    await expect(liked).toHaveCount(2);
  };

  await openPicker(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
  await openFinder();
  await expect(set).toHaveCount(5);
  await expect(says).toHaveText(/\S\. \S.*\.$/);
  await expect(back).toHaveCount(0);

  // A double click is one answer.
  await finder.getByRole('button', { name: 'Skip', exact: true }).dblclick({ delay: 100 });
  await drawn();
  await expect(finder.locator('.said')).toHaveCount(1);
  await back.click();
  await drawn();
  // Four answers with the buttons and the fifth with the arrow key; each brings the next picture.
  for (const [i, name] of (['Like', 'Skip', 'Like', 'Skip'] as const).entries()) {
    await expect(set.nth(i)).toHaveAttribute('aria-current', 'true');
    await answer(name);
  }
  const fifth = (await set.nth(4).getAttribute('aria-label'))!;
  await expect(liked).toHaveCount(2);
  await page.keyboard.press('ArrowRight');
  await drawn();
  // The next five, closer to what was liked.
  await expect(says).toHaveText(/you liked/);
  await expect(liked).toHaveCount(3);
  await expect(finder.locator('.said')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('finder.png') });
  // Back takes the fifth answer back.
  await back.click();
  await drawn();
  await expect(set.nth(4)).toHaveAttribute('aria-current', 'true');
  await expect(set.nth(4)).toHaveAccessibleName(fifth);
  await expect(liked).toHaveCount(2);

  // The mixer over the finder over the picker: the X and Escape close the one on top, and only that.
  const dialogs = page.getByRole('dialog');
  const closeTwo = async (close: () => Promise<void>) => {
    await finder.getByRole('button', { name: 'Adjust' }).click();
    await expect(dialogs).toHaveCount(3);
    await close();
    await expect(dialogs).toHaveCount(2);
    await close();
    await expect(finder).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Choose a background' })).toBeVisible();
    // Opened again it goes on where it was left.
    await openFinder();
    await isLeft();
  };
  await closeTwo(() => mixer(page).getByRole('button', { name: 'Close', exact: true }).click());
  await closeTwo(() => page.keyboard.press('Escape'));

  // So it does after the page was loaded again, with the way back. Start over is a step like any other.
  await page.reload();
  await openPicker(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
  await openFinder();
  await isLeft();
  await expect(set.nth(4)).toHaveAccessibleName(fifth);
  await page.screenshot({ path: test.info().outputPath('finder-again.png') });
  await back.click();
  await drawn();
  await expect(finder.locator('.said')).toHaveCount(3);
  await expect(startOver).toHaveCount(0);
  await answer('Skip');
  await finder.getByRole('button', { name: 'Close', exact: true }).click();
  await openFinder();
  await startOver.click();
  await drawn();
  await expect(startOver).toHaveCount(0);
  await expect(finder.locator('.said')).toHaveCount(0);
  await back.click();
  await drawn();
  await expect(finder.locator('.said')).toHaveCount(4);
  await finder.getByRole('button', { name: 'Close', exact: true }).click();
  await openFinder();

  // In a narrow window everything is in sight.
  const was = page.viewportSize()!;
  await page.setViewportSize({ width: 500, height: 800 });
  for (const name of [
    'Skip',
    'Like',
    'More like this',
    'Show five others',
    'Start over',
    'Use this background',
  ])
    await expect(finder.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  expect(
    await finder.evaluate((d) =>
      [d, ...d.querySelectorAll('.body, .finder, footer')].filter((e) => e.scrollWidth > e.clientWidth),
    ),
  ).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('finder-narrow.png') });
  await page.setViewportSize(was);

  await startOver.click();
  await drawn();
  await answer('Like');

  // In words of one's own: what is meant, not only what is written. The first time the model is fetched.
  const box = finder.getByRole('searchbox', { name: 'Describe what you want' });
  const ask = async (words: string) => {
    await box.fill(words);
    await box.press('Enter');
    await expect(finder.getByRole('button', { name: 'Search', exact: true })).toBeEnabled({
      timeout: 20_000,
    });
    await drawn();
  };
  await ask('ships need this to find the harbour');
  await expect(says).toContainText('Fits “ships need this to find the harbour”.');
  await page.screenshot({ path: test.info().outputPath('finder-search.png') });
  // It is kept from now on, for a day without a network.
  const kept = () =>
    page.evaluate(async () => {
      const all = await Promise.all(
        (await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => r.url)),
      );
      return all.flat().filter((url) => /tern_engine|ideaVectors|meaning\.worker/.test(url)).length;
    });
  await expect.poll(kept, { timeout: 20_000 }).toBe(3);
  await ask('income tax form');
  await expect(says).toContainText('Nothing is close to “income tax form”.');
  await back.click();
  await drawn();
  await expect(box).toHaveValue('ships need this to find the harbour');
  await back.click();
  await drawn();

  // One of an earlier search is shown again, chosen among all the liked ones, and used.
  const all = page.getByRole('dialog', { name: 'The ones you like' });
  const seeAll = finder.getByRole('button', { name: 'See all 3' });
  const earlier = all.getByRole('region', { name: 'Earlier' }).getByRole('button');
  await seeAll.click();
  await expect(all.getByRole('heading', { name: 'This search' })).toBeVisible();
  await expect(all.getByRole('region', { name: 'This search' }).getByRole('button')).toHaveCount(1);
  await expect(earlier).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('finder-all.png') });
  await page.keyboard.press('Escape');
  await expect(all).toHaveCount(0);
  await expect(finder).toBeVisible();
  await seeAll.click();
  await earlier.last().click();
  await expect(all).toHaveCount(0);
  await drawn();
  await expect(says).toContainText('You liked this one.');
  const idea = (await says.textContent())!;
  await expect(
    finder.getByRole('group', { name: 'These five' }).locator('[aria-current="true"]'),
  ).toHaveCount(0);
  await expect(finder.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await useIt(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await song(songId)).backgroundMediaId).toBeTruthy();
  const id = (await song(songId)).backgroundMediaId;
  const made = (await json<{ id: string; name: string; generated?: object }[]>(api.get('media'))).find(
    (m) => m.id === id,
  )!;
  expect(made.generated).toMatchObject({ v: 3 });
  expect(made.generated).not.toHaveProperty('preset');
  // It has the name of the idea.
  expect(idea).toContain(made.name);

  // That search is finished, also when the page is loaded again: a new one begins, and Back is in the old one.
  await page.reload();
  await openPicker(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
  await openFinder();
  await expect(startOver).toHaveCount(0);
  await expect(finder.locator('.said')).toHaveCount(0);
  await expect(liked).toHaveCount(3);
  await back.click();
  await drawn();
  await expect(says).toContainText('You liked this one.');
  await expect(finder.locator('.said')).toHaveCount(1);
});

test('a screen drawing with WebGPU moves it too', async ({ context }) => {
  // The first test's item (the specs of a file run in order, on one hub).
  const item = (await json<Item[]>(api.get('media'))).find((m) => m.generated);
  test.skip(!item, 'needs the item the first test made');
  await api.put('settings/motion', { data: { enabled: true, moving: true } });
  const { playlistId } = await makeService(api, { backgroundId: item!.id });
  await goLive(api, playlistId);
  const out = (await outputs(api)).find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
  const screen = await openRoleWindow(context, out, 'test=1&renderer=webgpu&motion=force');
  await waitCacheReady(screen);
  await go(0);
  await expect.poll(() => shownSlideCue(screen), { timeout: 20_000 }).toBe(0);
  const compositor = () =>
    screen.evaluate(
      () => (window as unknown as { __ordo: { state(): { compositor?: string } } }).__ordo.state().compositor,
    );
  expect(await compositor()).toBe('webgpu');
  await expect.poll(() => movement(screen), { timeout: 30_000 }).toMatch(/^1 moving/);
  const a = await shot(screen);
  await screen.waitForTimeout(3000);
  expect(changed(a, await shot(screen), 2), 'the background moved').toBeGreaterThan(0.02);
  expect(words(a).length, 'the words are on the screen').toBeGreaterThan(2000);
});

test('the finder stops when the graphics card goes, and goes on when it is opened again', async ({
  page,
}) => {
  await api.put('settings/motion', { data: { enabled: true, moving: true } });
  const { songId } = await makeService(api);
  await login(page, OP);
  await page.evaluate((id) => {
    location.hash = `#/edit/${id}`;
  }, songId);
  await openPicker(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
  const started = page.waitForEvent('worker', (w) => w.url().includes('finder'));
  await page.getByRole('button', { name: 'Help me find one' }).click();
  const worker = await started;
  const finder = page.getByRole('dialog', { name: 'Find a background' });
  const state = (is: string) =>
    expect(finder.locator('.mixer-preview')).toHaveAttribute('data-state', is, { timeout: 60_000 });
  const more = finder.getByRole('button', { name: 'Like', exact: true });
  await state('shown');
  await more.click();
  await state('shown');
  // It goes under the canvas the worker draws on, as that hands over its next picture.
  await worker.evaluate(() => {
    const own = OffscreenCanvas.prototype.transferToImageBitmap;
    OffscreenCanvas.prototype.transferToImageBitmap = function () {
      const picture = own.call(this);
      this.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
      return picture;
    };
  });
  await state('lost');
  await expect(finder.getByText('The graphics card stopped drawing.')).toBeVisible();
  await expect(more).toBeDisabled();
  await expect(finder.getByRole('button', { name: 'Use this background' })).toBeDisabled();

  await finder.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Help me find one' }).click();
  await state('shown');
  await expect(finder.getByRole('status')).toContainText('You are back where you left off.');
  await expect(finder.locator('.said')).toHaveCount(1);
  await more.click();
  await state('shown');
});
