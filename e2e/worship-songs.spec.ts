/**
 * The worship team's week (docs/prd/15): W2 bringing a song in, W3 correcting its chart. Grace at a computer, and what the
 * band has of it on an iPad.
 */
import { expect, type Page, test } from '@playwright/test';
import { BandWeek, BOOTH, openSong, shot, WELL, wellSheet, step } from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-songs', 0), portOf('worship-songs', 1));
});
test.afterAll(() => w?.stop());

type Song = {
  id: string;
  title: string;
  meta: { key?: string; ccli?: string; pdfs?: { key?: string; files: string[]; bytes: number }[] };
  sections: {
    label: string;
    slides: { id: string }[];
    chart?: { text: string; chords: { at: number; c: string }[] }[];
  }[];
};
const songs = () => w.ask<Song[]>(w.admin, 'GET', 'presentations');
const named = async (title: string) => (await songs()).filter((s) => s.title === title);
const importTab = async (page: Page) => {
  await page.goto(`${w.url}/#/library/import`);
  await expect(page.getByLabel('SongSelect lyrics or ChordPro text')).toBeVisible();
};
const drop = (page: Page, files: { name: string; text: string }[]) =>
  page
    .locator('.prop-section', { hasText: 'Songs (SongSelect' })
    .locator('input[type=file]')
    .setInputFiles(files.map((f) => ({ name: f.name, mimeType: 'text/plain', buffer: Buffer.from(f.text) })));
const paste = async (page: Page, text: string) => {
  await page.goto(`${w.url}/#/library`);
  if (!(await page.getByRole('dialog').isVisible()))
    await page.getByRole('button', { name: 'New song' }).first().click();
  await page.getByLabel('Lyrics', { exact: true }).fill(text);
  return page.getByRole('dialog');
};
const chords = async (page: Page, title: string, tab?: string) => {
  const [s] = await named(title);
  await page.goto(`${w.url}/#/edit/${s!.id}`);
  await page.locator('[data-song-chart-open]').click();
  if (tab) await page.getByRole('tab', { name: tab }).click();
  return page.locator('[data-song-band]');
};

/** Reginald Heber's hymn again, from another church: with chords, a number, and two words of its own. */
const HOLY_CHART = `{title: Holy Holy Holy (Nicaea)}
{ccli: 1156}
{key: D}

{comment: Verse 1}
[D]Holy, [Bm]holy, [A]holy! [D]Lord God Al[G]mighty
[A]Early in the [D]morning our [A]song shall rise to Thee

{comment: Verse 2}
[D]Holy, [Bm]holy, [A]holy! [D]All the saints a[G]dore thee
[A]Casting down their [D]golden crowns a[A]round the crystal sea
`;
/** Thomas Ken, 1674. */
const DOX = `Doxology
Verse 1
G        D    Em  Bm
Praise God from whom all blessings flow
C              G     D     G
Praise him all creatures here below`;

test('W2 Many songs at once, and what became of each', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const [holy] = await named('Holy, Holy, Holy');
  await w.ask(w.admin, 'PUT', `presentations/${holy!.id}`, {
    ...holy,
    meta: { ...holy!.meta, ccli: '1156' },
  });
  await importTab(grace);
  await drop(grace, [
    { name: 'holy.cho', text: HOLY_CHART },
    { name: 'doxology.txt', text: DOX },
    { name: 'psalm.txt', text: 'Psalm 23\nVerse 1\nThe Lord is my shepherd\nI shall not want' },
    { name: 'broken.cho', text: '\u0000\u0001\u0002' },
  ]);
  const list = grace.locator('[data-song-imports]');
  const one = (title: string) => list.locator(`[data-song-import="${title}"]`);
  await step('W2.k', 'one list: added, with a question, not read and why', async () => {
    await expect(list).toContainText('2 songs added, 2 have a question, 1 not read');
    await expect(one('broken')).toContainText('no words or chords');
    await expect(one('Psalm 23')).toContainText('Words only');
    expect(await named('broken')).toHaveLength(0);
    await shot(grace, 'W2.k');
  });
  await step('W2.i', 'the key is proposed and asked', async () => {
    await expect(one('Doxology').locator('[data-key-question]')).toContainText('looks like');
    await one('Doxology').getByRole('button', { name: 'Yes, it is in G' }).click();
    await expect(one('Doxology').locator('[data-key-question]')).toHaveCount(0);
    expect((await named('Doxology'))[0]!.meta.key).toBe('G');
  });
  await step('W2.a W2.b W2.e W2.f', 'found by its number; the words that differ are chosen', async () => {
    await expect(one('Holy Holy Holy (Nicaea)')).toContainText(
      '“Holy, Holy, Holy” is in the library already, with the same CCLI number (1156)',
    );
    await shot(grace, 'W2.b');
    await one('Holy Holy Holy (Nicaea)').getByRole('button', { name: 'Add the chart to it' }).click();
    const join = grace.locator('[data-join]');
    await expect(join.locator('[data-clash]')).toHaveCount(1);
    await expect(join.locator('[data-clash]')).toContainText('glassy sea');
    await expect(join.locator('[data-clash]')).toContainText('crystal sea');
    await shot(grace, 'W2.f');
    await grace.getByRole('button', { name: 'Add the chart', exact: true }).click();
    await expect(one('Holy Holy Holy (Nicaea)')).toHaveAttribute('data-state', 'joined');
    const [now, ...twins] = await named('Holy, Holy, Holy');
    expect(twins).toHaveLength(0);
    expect(await named('Holy Holy Holy (Nicaea)')).toHaveLength(0);
    expect(now!.sections.map((s) => s.slides.map((x) => x.id))).toEqual(
      holy!.sections.map((s) => s.slides.map((x) => x.id)),
    );
    expect(now!.sections[0]!.chart![0]!.chords.map((c) => c.c)).toEqual(['D', 'Bm', 'A', 'D', 'G']);
  });
  await step('W2.e', 'the library lists the songs without a chart', async () => {
    await grace.goto(`${w.url}/#/library`);
    await grace.locator('[data-without-chart] button').click();
    const rows = grace.locator('.vrow');
    await expect(rows.filter({ hasText: 'Psalm 23' })).toBeVisible();
    await expect(rows.filter({ hasText: 'It Is Well' })).toHaveCount(0);
    await shot(grace, 'W2.e');
  });
});

test('W2 One song, looked at before it is saved', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  await step('W2.d', 'chords that slipped into a syllable', async () => {
    const box = await paste(grace, 'Verse 1\nWhen s[D]orrows like s[G]ea billows roll\nWhen [A]peace');
    await expect(box.locator('[data-slips]')).toContainText('2 chords stand inside a syllable');
    await shot(grace, 'W2.d');
    await box.locator('[data-slips] input').check();
    const line = box.locator('.song-line').first();
    await expect(line.locator('.song-piece', { hasText: 'rows' }).locator('.song-chord')).toHaveText('D');
  });
  await step('W2.g W2.h', 'a line that is not what it looks like', async () => {
    const box = await paste(grace, 'Verse 1\nG H D\nHow sweet the sound\n[C]That saved');
    await expect(box.locator('[data-doubt]')).toContainText('“G H D” was read as words');
    await shot(grace, 'W2.h');
    await box.getByRole('button', { name: 'They are chords' }).click();
    await expect(box.locator('[data-doubt]')).toHaveCount(0);
    await expect(box.locator('.song-chord')).toHaveText(['G', 'H', 'D', 'C']);
  });
  await step('W2.3', 'saved, and slides and chart have the same words', async () => {
    const box = await paste(grace, 'My Hope Is Built\nVerse 1\n[G]My hope is built on [C]nothing [G]less');
    await box.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(box).toHaveCount(0);
    const [s] = await named('My Hope Is Built');
    expect(s!.sections[0]!.chart![0]!.text).toBe('My hope is built on nothing less');
    expect(JSON.stringify(s!.sections[0]!.slides)).toContain('My hope is built on nothing less');
  });
  await step('W2.a', '"You have this song", before it is saved', async () => {
    const box = await paste(grace, WELL);
    await expect(box.locator('[data-same-song]')).toContainText('“It Is Well” is in the library already');
    await expect(box.getByRole('button', { name: 'Add the chart to it' })).toBeVisible();
    await shot(grace, 'W2.a');
  });
});

test('New song with a typed title keeps the first line of the words', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const box = await paste(
    grace,
    'Placeholder line one\nPlaceholder line two\nPlaceholder line three\nPlaceholder line four',
  );
  await box.getByLabel('Title', { exact: true }).fill('Typed title');
  await expect(box.locator('[data-song-preview] .fallback-text')).toHaveText([
    'Placeholder line one\nPlaceholder line two',
    'Placeholder line three\nPlaceholder line four',
  ]);
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box).toHaveCount(0);
  const [song] = await named('Typed title');
  expect(song!.sections.map((s) => [s.label, s.slides.length])).toEqual([['Verse 1', 2]]);
  expect(JSON.stringify(song!.sections[0]!.slides[0])).toContain('Placeholder line one');
});

test('W2 A PDF of a song', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const box = await chords(grace, 'It Is Well', 'PDFs');
  await step('W2.4 W2.j', 'attached with its key, and made small for iPads', async () => {
    await grace
      .locator('[data-pdf-input]')
      .setInputFiles({ name: 'It Is Well in D.pdf', mimeType: 'application/pdf', buffer: wellSheet('D') });
    const pdf = box.locator('[data-pdf="It Is Well in D"]');
    await expect(pdf).toContainText('2 pages, in D, 4 sections found');
    await expect(box).toContainText('It stays in its key, and has no capo'.replace('It', 'it'));
    await expect(pdf.locator('img')).toHaveJSProperty('complete', true);
    await shot(grace, 'W2.4');
  });
  await step('W2.k', 'one that does not open is refused with the reason', async () => {
    await grace.locator('[data-pdf-input]').setInputFiles({
      name: 'half.pdf',
      mimeType: 'application/pdf',
      buffer: wellSheet('D').subarray(0, 60),
    });
    await expect(box.getByRole('alert')).toContainText('“half” was not added. This PDF does not open');
    await expect(box.locator('[data-pdf]')).toHaveCount(1);
    await shot(grace, 'W36.g');
  });
});

test('W3 A chart is corrected by touch', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', { width: 1180, height: 900 }, 'prepare');
  let box = await chords(grace, 'It Is Well', 'Edit chords');
  const verse = () => box.locator('[data-section="Verse 1"]');
  const line = () => verse().locator('[data-row="0"]');
  const over = (words: string) => line().locator('.ce-piece').filter({ hasText: words }).locator('.ce-chord');
  await step('W3.1', 'a chord over a syllable, moved a letter at a time, and dragged', async () => {
    await line().getByRole('button', { name: 'Chord over ten', exact: true }).tap();
    await grace.locator('[data-chord-tools]').getByRole('button', { name: 'Em', exact: true }).tap();
    await expect(over('ten')).toHaveText('Em');
    await grace.getByRole('button', { name: 'A letter on' }).tap();
    await expect(line().locator('[data-chord="Em"]')).toBeVisible();
    await grace.getByRole('button', { name: 'A syllable on' }).tap();
    await expect(over('deth')).toHaveText('Em');
    await grace.getByLabel('Chord', { exact: true }).fill('F#m7');
    await grace.getByLabel('Chord', { exact: true }).press('Enter');
    await expect(over('deth')).toHaveText('F#m7');
    await shot(grace, 'W3.1');
    const from = (await over('deth').boundingBox())!;
    const to = (await line().getByRole('button', { name: 'Chord over like', exact: true }).boundingBox())!;
    await grace.mouse.move(from.x + 8, from.y + 8);
    await grace.mouse.down();
    await grace.mouse.move(to.x + 6, to.y + 6, { steps: 6 });
    await grace.mouse.up();
    await expect(over('like')).toHaveText('F#m7');
    await expect(over('deth')).toHaveCount(0);
  });
  await step('W3.2', 'a section for the band only, with bars', async () => {
    await box.getByRole('button', { name: '+ A section only the band sees' }).tap();
    await box.getByLabel('Name of the section').last().fill('Turnaround');
    await box.getByLabel('Its bars').fill('D | A/C# | Bm7 | G');
    await box.getByRole('button', { name: 'Add to the song' }).tap();
    await expect(box.locator('[data-section="Turnaround"]').getByLabel('Bars')).toHaveValue(
      'D | A/C# | Bm7 | G',
    );
    await shot(grace, 'W3.2');
  });
  await step('W3.3', 'a direction', async () => {
    await verse().getByRole('button', { name: '+ Direction' }).tap();
    const said = verse().getByLabel('Direction');
    await said.fill('Drums in on beat 3');
    await said.press('Enter');
    await expect(said).toHaveValue('Drums in on beat 3');
    await shot(grace, 'W3.3');
  });
  await step('W3.4', 'as everyone will see it', async () => {
    await box.getByRole('tab', { name: 'Read' }).tap();
    await box.getByLabel('Chords as').selectOption({ label: 'Words only' });
    await expect(box.locator('.song-chord')).toHaveCount(0);
    await box.getByLabel('Chords as').selectOption({ label: 'Letters' });
    await expect(box).toContainText('Drums in on beat 3');
  });
  await test.step('the band has it', async () => {
    await grace.keyboard.press('Escape');
    await grace.keyboard.press('Control+s');
    const plan = await w.plan('Chart', ['well']);
    await expect
      .poll(async () => JSON.stringify((await named('It Is Well'))[0]!.sections.map((s) => s.chart)))
      .toContain('Drums in on beat 3');
    const leah = await w.ipad(browser, 'Leah');
    await leah.evaluate((id) => {
      location.hash = `set=${id}`;
    }, plan.id);
    await openSong(leah, 'It Is Well');
    await expect(leah.locator('.chart')).toContainText('Drums in on beat 3');
    await expect(leah.locator('.chart')).toContainText('Turnaround');
  });
  await step('W3.f', 'the file is read again', async () => {
    box = await chords(grace, 'It Is Well', 'Edit chords');
    await box.getByRole('button', { name: 'Read the file again' }).tap();
    await expect(over('like')).toHaveCount(0);
    await shot(grace, 'W3.f');
  });
});

test('W3 A chart changed for one Sunday', async ({ browser }) => {
  const grace = await w.signedIn(browser, 'Grace', BOOTH, 'prepare');
  const plan = await w.plan('One Sunday', ['fount']);
  await grace.goto(`${w.url}/#/playlists/${plan.id}`);
  await grace.locator('[data-playlist-item]', { hasText: 'Come, Thou Fount' }).click();
  if (!(await grace.locator('[data-item-options-panel]').isVisible()))
    await grace.locator('[data-item-options-toggle]').click();
  const part = grace.locator('[data-for-band]');
  const change = async (chord: string) => {
    await part.getByRole('button', { name: 'Change the chords…' }).click();
    await grace
      .locator('[data-section="Verse 1"] [data-row="0"]')
      .getByRole('button', { name: 'Chord over Come,', exact: true })
      .click();
    await grace.getByLabel('Chord', { exact: true }).fill(chord);
    await grace.getByLabel('Chord', { exact: true }).press('Enter');
  };
  const own = async () => (await named('Come, Thou Fount'))[0]!.sections[0]!.chart![0]!.chords[0]!.c;
  await step('W3.g', '"For this service" leaves the song as it is', async () => {
    await change('C#m');
    await shot(grace, 'W3.g');
    await grace.getByRole('button', { name: 'For this service' }).click();
    await expect(part.locator('[data-own-chart]')).toContainText('different for this service');
    expect(await own()).toBe('E');
  });
  await step('W3.g', 'and it can still go into the song', async () => {
    await part.getByRole('button', { name: 'Put them in the song' }).click();
    await expect(part.locator('[data-own-chart]')).toHaveCount(0);
    await expect.poll(own).toBe('C#m');
  });
});
