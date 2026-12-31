import { expect, type Page, test } from '@playwright/test';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { signInPhone } from './phone/phonehelpers.ts';
import { portOf } from './ports.ts';

/**
 * A song with its chords (prd/16 release A): pasted as a chart, read in another key, with a capo and as numbers, on a
 * computer and on a phone; its words changed under the chords; and its band-only intro on no screen.
 */
const PORT = portOf('song-charts');
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/song-charts-${name}.png` });
};
const CHART = `{title: Amazing Grace}
{author: John Newton}
{time: 3/4}
{tempo: 72}

{comment: Intro}
[G] | [G/B] | [C] | [G]

{comment: Verse 1}
A[G]mazing [G/B]grace, how [C]sweet the [G]sound
That saved a wretch like [D]me
I [G]once was [G/B]lost, but [C]now am [G]found
Was [Em7]blind, but [D]now I [G]see

{comment: Verse 2}
'Twas [G]grace that taught my [C]heart to [G]fear
And [Em]grace my [D]fears re[G]lieved
`;
/** Laid out as SongSelect prints a song with numbers. */
const NUMBERS = `Amazing Grace (numbers)
John Newton | Edwin Excell
(original key: G)
Key - A | Tempo - 81 | Time - 4/4

VERSE 1
1                 5
Amazing grace how sweet the sound
     6m     4          1
That saved a wretch    like me

CHORUS
1           5
I once was  lost but now
6m            4        (1)  (To Br.)
Was blind but now I see

TURNAROUND / OUTRO
|  1  |  1  |  (1)

BRIDGE
4
Praise God we de - clare
(REPEAT)
`;
type Song = {
  id: string;
  rev: number;
  meta: { key?: string; time?: string };
  sections: { label: string; slides: { objects: { type: string; text: string }[] }[]; chart?: unknown[] }[];
};

closeContextsAfterEach(test);

let hub: HubProcess;
test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
});
test.afterAll(() => hub?.kill());

/** Lines whose words do not all stand on one row, or whose chord is not over the start of its word (when nothing wraps). */
const crooked = (page: Page) =>
  page.evaluate(() => {
    const bad: string[] = [];
    for (const line of document.querySelectorAll('[data-song-chart] .song-line:not([data-bars])')) {
      const words = [...line.querySelectorAll('.song-text')].map((x) => x.getBoundingClientRect());
      const rows: number[] = [];
      for (const w of words) if (!rows.some((y) => Math.abs(y - w.bottom) < 2)) rows.push(w.bottom);
      const least = words[0]!.height * 1.5;
      rows.sort((a, b) => a - b);
      if (rows.some((y, i) => i > 0 && y - rows[i - 1]! < least)) bad.push(`rows: ${line.textContent}`);
      for (const c of line.querySelectorAll('.song-chord')) {
        const a = c.getBoundingClientRect();
        const b = c.nextElementSibling!.getBoundingClientRect();
        if (Math.abs(a.left - b.left) > 1 || a.bottom > b.top + 1) bad.push(`chord: ${line.textContent}`);
      }
    }
    return bad;
  });

/** The chords of a section, as they are read from left to right. */
const chords = (page: Page, section: string) =>
  page
    .locator('[data-song-chart] section')
    .filter({ has: page.getByRole('heading', { name: section, exact: true }) })
    .locator('.song-chord')
    .allTextContents();

test('a pasted chart is a song with its chords, in any key', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await hubApi(PORT);
  const page = await (
    await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: SHOTS ? 2 : 1,
    })
  ).newPage();
  page.setDefaultTimeout(10_000);
  await login(page, `http://localhost:${PORT}`);
  await page.goto(`http://localhost:${PORT}/#/library/presentations`);
  await page.getByRole('button', { name: 'New song' }).click();
  await page.getByRole('textbox', { name: 'Lyrics' }).fill(CHART);
  const preview = page.locator('[data-song-preview]');
  await expect(preview).toContainText('Band only: it is on no screen');
  await expect(preview.locator('[data-key-guess] select')).toHaveValue('G');
  await expect(preview.locator('.song-chord').first()).toBeVisible();
  await shot(page, 'paste');
  await page.getByRole('button', { name: 'Save and edit' }).click();
  await page.waitForURL(/#\/edit\//);
  const id = decodeURIComponent(page.url().split('#/edit/')[1]!.split('/')[0]!);
  const stored = async (): Promise<Song> => (await a.get(`presentations/${id}`)).json();
  const song = await stored();
  expect(song.meta).toMatchObject({ key: 'G', time: '3/4' });
  expect(song.sections.map((s) => [s.label, s.slides.length])).toEqual([
    ['Intro', 0],
    ['Verse 1', 2],
    ['Verse 2', 1],
  ]);
  // No chord is among the words a screen shows.
  for (const s of song.sections)
    for (const sl of s.slides) for (const o of sl.objects) expect(o.text ?? '').not.toMatch(/\[|G\/B|Em7/);

  await page.locator('[data-song-chart-open]').click();
  const chart = page.getByRole('dialog');
  expect(await chords(page, 'Intro')).toEqual(['G', 'G/B', 'C', 'G']);
  await chart.getByLabel('Key').selectOption('B');
  expect(await chords(page, 'Intro')).toEqual(['B', 'B/D#', 'E', 'B']);
  await chart.getByLabel('Capo').selectOption('4');
  expect(await chords(page, 'Intro')).toEqual(['G', 'G/B', 'C', 'G']);
  await chart.getByLabel('Chords as').selectOption('numbers');
  expect(await chords(page, 'Verse 1')).toEqual('1 1/3 4 1 5 1 1/3 4 1 6m7 5 1'.split(' '));
  await chart.getByLabel('Chords as').selectOption('letters');
  await chart.getByLabel('Capo').selectOption('0');
  expect(await crooked(page)).toEqual([]);
  await shot(page, 'computer');

  // Someone who knows nothing of chords corrects the words: the chords stay over theirs.
  const now = await stored();
  const text = now.sections[1]!.slides[0]!.objects.find((o) => o.type === 'text')!;
  text.text = text.text.replace('wretch', 'lost soul');
  expect((await a.put(`presentations/${id}`, { data: now })).ok()).toBe(true);
  expect((await stored()).sections[1]!.chart).toEqual(song.sections[1]!.chart);
});

test('a SongSelect sheet with numbers has its chords in its key, and none of them on a screen', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const a = await hubApi(PORT);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })
  ).newPage();
  page.setDefaultTimeout(10_000);
  await login(page, `http://localhost:${PORT}`);
  await page.goto(`http://localhost:${PORT}/#/library/presentations`);
  await page.getByRole('button', { name: 'New song' }).click();
  const lyrics = page.getByRole('textbox', { name: 'Lyrics' });
  // Copied out of a PDF, its spaces are gone.
  await lyrics.fill(NUMBERS.replace(/^ +/gm, '').replace(/ {2,}/g, ' '));
  await expect(page.locator('[data-flat-chords]')).toBeVisible();
  // With no key in it, the key is asked for, and the chords follow.
  await lyrics.fill(NUMBERS.replace(/^.*key.*\n/gim, ''));
  await expect(page.locator('[data-flat-chords]')).toHaveCount(0);
  const ask = page.locator('[data-key-guess] select');
  await expect(ask).toHaveValue('C');
  await ask.selectOption('G');
  await expect(page.locator('[data-song-preview] .song-chord').nth(1)).toHaveText('D');
  await lyrics.fill(NUMBERS);
  await expect(ask).toHaveCount(0);
  await expect(page.locator('[data-song-preview] .song-chord').nth(1)).toHaveText('E');
  await shot(page, 'numbers-paste');
  await page.getByRole('button', { name: 'Save and edit' }).click();
  await page.waitForURL(/#\/edit\//);
  const id = decodeURIComponent(page.url().split('#/edit/')[1]!.split('/')[0]!);
  const song: Song = await (await a.get(`presentations/${id}`)).json();
  expect(song.meta).toMatchObject({ key: 'A', time: '4/4', tempo: 81, author: 'John Newton, Edwin Excell' });
  const shown = song.sections.flatMap((s) =>
    s.slides.flatMap((sl) => sl.objects.flatMap((o) => (o.text ?? '').split('\n'))),
  );
  expect(shown).toEqual([
    'Amazing grace how sweet the sound',
    'That saved a wretch like me',
    'I once was lost but now',
    'Was blind but now I see',
    'Praise God we declare',
  ]);
  await page.locator('[data-song-chart-open]').click();
  const chart = page.getByRole('dialog');
  expect(await chords(page, 'Verse 1')).toEqual(['A', 'E', 'F#m', 'D', 'A']);
  await chart.getByLabel('Chords as').selectOption('numbers');
  expect(await chords(page, 'Verse 1')).toEqual(['1', '5', '6m', '4', '1']);
  // A number is understood: the wavy line is for what is not.
  await expect(chart.locator('.song-chord[data-look]')).toHaveCount(0);
  await shot(page, 'numbers-chart');
});
test('a file that names no key leaves it open, and a text without chords says so (W2.c, W2.g, W2.i)', async ({
  browser,
}) => {
  const a = await hubApi(PORT);
  const song: Song = await (
    await a.post('import/songselect', { data: { text: CHART.replace('[Em7]', '[Hx7]') } })
  ).json();
  expect(song.meta.key).toBeUndefined();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.setDefaultTimeout(10_000);
  await login(page, `http://localhost:${PORT}`);
  await page.goto(`http://localhost:${PORT}/#/edit/${song.id}`);
  await page.locator('[data-song-chart-open]').click();
  await expect(page.locator('[data-song-chart]')).toContainText('They look like G');
  await expect(page.locator('[data-song-chart]')).toContainText('not a chord ordo knows');
  await expect(page.getByRole('dialog').getByLabel('Key')).toHaveCount(0);
  await page.getByRole('button', { name: 'The key is G' }).click();
  await page.getByRole('dialog').getByLabel('Key').selectOption('A');
  expect(await chords(page, 'Verse 1')).toContain('Hx7');
  expect((await chords(page, 'Intro'))[0]).toBe('A');
  await page.keyboard.press('Escape');

  await page.goto(`http://localhost:${PORT}/#/library/presentations`);
  await page.getByRole('button', { name: 'New song' }).click();
  await page.getByRole('textbox', { name: 'Lyrics' }).fill('Verse 1\nAmazing grace, how sweet the sound');
  await expect(page.locator('[data-words-only]')).toBeVisible();
});

test('a phone shows the chords, and a line that wraps keeps them over their words', async ({ browser }) => {
  const a = await hubApi(PORT);
  const text = CHART.replace('{time', '{key: G}\n{time');
  const song: Song = await (await a.post('import/songselect', { data: { text } })).json();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: SHOTS ? 3 : 1,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  await signInPhone(page, `http://localhost:${PORT}`);
  await page.goto(`http://localhost:${PORT}/#/view/${song.id}`);
  await page.getByRole('button', { name: 'Chords' }).click();
  await expect(page.locator('[data-song-chart]')).toBeVisible();
  await page.getByLabel('Key').selectOption('Eb');
  expect(await chords(page, 'Intro')).toEqual(['Eb', 'Eb/G', 'Ab', 'Eb']);
  await shot(page, 'phone');
  // On a narrow screen too, where lines wrap; and nothing is wider than the screen.
  expect(await crooked(page)).toEqual([]);
  await page.addStyleTag({ content: '.song-lines { font-size: 1.75rem !important; }' });
  expect(await crooked(page)).toEqual([]);
  await shot(page, 'phone-large');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
