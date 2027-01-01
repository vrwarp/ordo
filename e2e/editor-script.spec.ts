import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import {
  content,
  editorHub,
  editorState,
  type Obj,
  opOrigin,
  type PresentationRec,
  save,
  slidesOf,
} from './editorhelpers.ts';
import { portOf } from './ports.ts';
import type { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { closeContextsAfterEach } from './contexts.ts';

closeContextsAfterEach(test);

/**
 * The Lyric Script (design/15 "Lyric Script"; songScript.ts), the desktop default for songs:
 * - Split at cursor and Alt+Enter cut only at the caret of the field that has the focus: Alt+Enter at the end
 *   of a verse gives an empty next slide with the focus in it, ✂ on a verse whose field never had the caret
 *   does nothing; neither cuts a word in two (#24 cut at the text's middle: 'sweet the so' | 'und').
 * - On a formatted song (numbered lines, a bold word), typing in the field and Alt+Enter keep the numbers a
 *   paragraph style (never typed into the words: '1. 1. Amazing grace') and the bold on its word, on both
 *   halves, through Save and a reload. The slide's Bottom-Third Stream text stays on the first half only:
 *   the second half's strap is its own words.
 * Lyrics: "Amazing Grace" (John Newton, 1779), public domain. Its port: e2e/ports.ts row 'editor-script'.
 */
const PORT = portOf('editor-script');
let hub: HubProcess;
test.beforeAll(async () => {
  hub = await editorHub(PORT);
});
test.afterAll(() => hub?.kill());

const SONG = `Amazing Grace

Verse 1
Amazing grace how sweet the sound
That saved a wretch like me

Verse 2
I once was lost but now am found
Was blind but now I see
`;
const V1 = 'Amazing grace how sweet the sound\nThat saved a wretch like me';
const V2 = 'I once was lost but now am found\nWas blind but now I see';

const lyricOf = (s: ReturnType<typeof slidesOf>[number]): Obj =>
  s.objects.find((o) => o.id === s.lyricObjectId) ?? s.objects.find((o) => o.type === 'text')!;
const texts = (p: PresentationRec) => slidesOf(p).map((s) => lyricOf(s)?.text ?? '');
const bold = (o: Obj) =>
  (o.runs ?? []).filter((r) => r.fontWeight === 700).map((r) => (o.text ?? '').slice(r.start, r.end));

async function openSong(page: Page, id: string): Promise<void> {
  await login(page, opOrigin(PORT));
  await page.evaluate((pid) => {
    location.hash = `#/edit/${encodeURIComponent(pid)}`;
  }, id);
  await expect
    .poll(async () => {
      const s = await editorState(page).catch(() => undefined);
      return s?.id === id && !!s.draft;
    })
    .toBe(true);
  await expect(page.locator('textarea[data-reflow-slide]').first()).toBeVisible();
}

const draft = async (page: Page) => (await editorState(page)).draft as PresentationRec;

/**
 * `saveAndReload` for a song: Save, the stored presentation is the draft; after a reload the editor opens
 * the song in the Lyric Script again (no canvas) and holds the stored presentation exactly.
 */
async function saveAndReloadSong(page: Page, a: APIRequestContext, id: string): Promise<PresentationRec> {
  const before = await draft(page);
  await save(page);
  const saved = (await (await a.get(`presentations/${id}`)).json()) as PresentationRec;
  expect(content(saved), 'the stored presentation is the draft that was saved').toEqual(content(before));
  await page.reload();
  await expect(page.locator('textarea[data-reflow-slide]').first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await editorState(page).catch(() => undefined))?.draft?.rev).toBe(saved.rev);
  expect(await draft(page), 'after a reload the editor holds the stored presentation').toEqual(saved);
  return saved;
}
const field = (page: Page, slideId: string) => page.locator(`textarea[data-reflow-slide="${slideId}"]`);

test('Split at cursor and Alt+Enter cut only at the focused caret, never a word in two', async ({ page }) => {
  const a = await hubApi(PORT);
  const song = (await (await a.post('import/songselect', { data: { text: SONG } })).json()) as { id: string };
  await openSong(page, song.id);
  const p0 = await draft(page);
  expect(texts(p0)).toEqual([V1, V2]);
  const [s1, s2] = slidesOf(p0);

  // Alt+Enter at the end of verse 1: an empty next slide, the focus in its field.
  await field(page, s1!.id).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+Enter');
  await expect.poll(async () => texts(await draft(page))).toEqual([V1, '', V2]);
  const empty = slidesOf(await draft(page))[1]!;
  await expect(field(page, empty.id)).toBeFocused();

  // ✂ of verse 2, whose field never had the caret: nothing happens.
  const card2 = field(page, s2!.id).locator('xpath=..');
  await card2.getByRole('button', { name: 'Split at cursor' }).click();
  await page.waitForTimeout(300);
  expect(texts(await draft(page))).toEqual([V1, '', V2]);

  // A caret inside verse 2 (after 'found') with ✂: the cut is there, at a line break.
  await field(page, s2!.id).click();
  await field(page, s2!.id).evaluate((el, at) => (el as HTMLTextAreaElement).setSelectionRange(at, at), 32);
  await card2.getByRole('button', { name: 'Split at cursor' }).click();
  await expect
    .poll(async () => texts(await draft(page)))
    .toEqual([V1, '', 'I once was lost but now am found', 'Was blind but now I see']);

  // Alt+Enter with the caret at the start of a field does nothing.
  await field(page, s1!.id).click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Alt+Enter');
  await page.waitForTimeout(300);
  expect(texts(await draft(page))).toHaveLength(4);
  const words = new Set(`${V1} ${V2}`.split(/\s+/));
  const broken = texts(await draft(page))
    .flatMap((t) => t.split(/\s+/))
    .filter((w) => w && !words.has(w));
  expect(broken, 'every word on the slides is a whole word of the song').toEqual([]);
});

test('Ctrl+Z right after Lines per slide takes the new cut back', async ({ page }) => {
  const a = await hubApi(PORT);
  const song = (await (await a.post('import/songselect', { data: { text: SONG } })).json()) as { id: string };
  await openSong(page, song.id);
  const lines = page.locator('[data-song-tools="reflow"] select');
  await lines.focus();
  await lines.selectOption('1');
  await expect.poll(async () => texts(await draft(page)).length).toBe(4);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => texts(await draft(page))).toEqual([V1, V2]);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => texts(await draft(page)).length).toBe(4);
});

test('typing and Alt+Enter in a formatted song keep its numbers and bold through Save and a reload', async ({
  page,
}) => {
  const a = await hubApi(PORT);
  const song = (await (await a.post('import/songselect', { data: { text: SONG } })).json()) as { id: string };
  // Format verse 1 as a volunteer would in the Slide Canvas: numbered lines, 'sweet' bold.
  const full = (await (await a.get(`presentations/${song.id}`)).json()) as PresentationRec;
  const v1 = slidesOf(full)[0]!;
  const lyric = lyricOf(v1);
  lyric.paras = [{ bullet: { auto: 'arabicPeriod' } }, { bullet: { auto: 'arabicPeriod' } }];
  lyric.runs = [{ start: 18, end: 23, fontWeight: 700 }];
  // A shorter strap for the livestream.
  v1.bottomThirdText = 'Amazing grace';
  expect((await a.put(`presentations/${song.id}`, { data: full })).ok()).toBe(true);

  await openSong(page, song.id);
  const f = field(page, v1.id);
  // The field shows the words as stored: no '1.' typed into them.
  await expect(f).toHaveValue(V1);

  // Type a word at the end of the first line, then cut before 'That' with Alt+Enter.
  await f.click();
  await f.evaluate((el, at) => (el as HTMLTextAreaElement).setSelectionRange(at, at), 33);
  await page.keyboard.type(' (Amen)');
  await f.evaluate((el, at) => (el as HTMLTextAreaElement).setSelectionRange(at, at), 41);
  await page.keyboard.press('Alt+Enter');
  await expect
    .poll(async () => texts(await draft(page)))
    .toEqual(['Amazing grace how sweet the sound (Amen)', 'That saved a wretch like me', V2]);

  const saved = await saveAndReloadSong(page, a, song.id);
  const [x, y] = slidesOf(saved);
  const lx = lyricOf(x!);
  const ly = lyricOf(y!);
  expect(lx.text).toBe('Amazing grace how sweet the sound (Amen)');
  expect(bold(lx)).toEqual(['sweet']);
  expect(lx.paras).toEqual([{ bullet: { auto: 'arabicPeriod' } }]);
  expect(ly.text).toBe('That saved a wretch like me');
  expect(ly.paras).toEqual([{ bullet: { auto: 'arabicPeriod' } }]);
  expect(bold(ly)).toEqual([]);
  for (const t of texts(saved)) expect(t).not.toMatch(/^\d+\./m);
  // The strap text stays on the first half.
  expect(x!.bottomThirdText).toBe('Amazing grace');
  expect(y!.bottomThirdText).toBeUndefined();
});

test('Song info, movable Title slide, and Blank step persist through Save and reload', async ({ page }) => {
  const a = await hubApi(PORT);
  const song = (await (await a.post('import/songselect', { data: { text: SONG } })).json()) as { id: string };
  await openSong(page, song.id);

  // Open Song info and edit it in the Lyric Script.
  await page.locator('[data-song-info-toggle]').click();
  const infoPanel = page.locator('[data-song-info-panel]');
  await expect(infoPanel).toBeVisible();
  await infoPanel.getByLabel('Author / Artist').fill('John Newton');
  await infoPanel.getByLabel('CCLI Song #').fill('22025');
  await infoPanel.getByLabel('Copyright').fill('Public Domain');

  // Enable Title slide and verify the live Title slide preview card and its step appear.
  await page.locator('[data-title-slide-toggle]').click();
  await expect(page.locator('#section-title-slide')).toBeVisible();
  await expect(page.locator('#section-title-slide')).toContainText('John Newton');
  await expect(page.locator('#section-title-slide')).toContainText('CCLI Song #22025');
  await expect(page.locator('[data-arrangement-strip]')).toContainText('Title');

  // Insert a Blank step at the start: arrangement should place BLK before the title.
  await page.locator('[data-arrangement-strip]').getByRole('button', { name: 'Add step' }).click();
  await page.getByRole('menuitem', { name: 'Blank at start' }).click();
  await expect
    .poll(async () => page.locator('[data-arrangement-strip] .song-arr-jump').allTextContents())
    .toEqual(['BLK', 'Title', 'V1', 'V2']);

  // Save and reload: metadata, titleSlide flag, and the arrangement survive.
  const saved = await saveAndReloadSong(page, a, song.id);
  expect((saved as unknown as { meta: Record<string, unknown> }).meta).toMatchObject({
    author: 'John Newton',
    ccli: '22025',
    copyright: 'Public Domain',
    titleSlide: true,
  });
  await expect
    .poll(async () => page.locator('[data-arrangement-strip] .song-arr-jump').allTextContents())
    .toEqual(['BLK', 'Title', 'V1', 'V2']);
});

test('two people in one song: the slide someone else has is locked alone, and says so', async ({
  page,
  browser,
}) => {
  const a = await hubApi(PORT);
  const res = await a.post('import/songselect', {
    data: {
      text: 'Two at once\n\nVerse 1\nPlaceholder line one\nPlaceholder line two\n\nVerse 2\nPlaceholder line three\nPlaceholder line four\n',
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const song = (await res.json()) as PresentationRec;
  const [one, two] = slidesOf(song).map((s) => s.id) as [string, string];
  const field = (p: Page, id: string) => p.locator(`textarea[data-reflow-slide="${id}"]`);
  const second = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const other = await second.newPage();
    await openSong(page, song.id);
    await openSong(other, song.id);
    await field(other, two).click();
    await other.keyboard.type('Theirs ');
    await field(page, one).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' mine');

    // The slide the other person types on: it says who has it, and it alone is locked.
    await expect(page.locator('[data-slide-holder]')).toHaveText('Someone else is editing', {
      timeout: 10_000,
    });
    await field(page, two).click();
    const bar = page.locator('[data-lock-held]');
    await expect(bar).toContainText('Someone else is editing this slide.');
    await expect(bar.getByRole('button', { name: 'Ask for it' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Take over' })).toBeVisible();
    await expect(field(page, two)).not.toBeEditable();
    await expect(field(page, one)).toBeEditable();

    // What changes the whole song leaves their slide as it is.
    const before = await draft(page);
    await page.locator('[data-song-tools="reflow"] select').selectOption('1');
    await expect(page.getByText('Someone else is editing this slide.', { exact: true })).toHaveCount(2);
    expect(content(await draft(page))).toEqual(content(before));

    // The waiting change is saved from here, and the own slide is typed on again.
    await page.locator('body').press('Control+s');
    await expect.poll(async () => (await editorState(page)).dirty).toBe(false);
    await field(page, one).click();
    await expect(bar).toHaveCount(0);
    await page.keyboard.press('End');
    await page.keyboard.type(' again');
    await expect.poll(async () => texts(await draft(page))[0]).toContain('again');

    // Both save, and both keep their words.
    await save(other);
    await save(page);
    const stored = (await (await a.get(`presentations/${song.id}`)).json()) as PresentationRec;
    expect(texts(stored)[0]).toContain('mine');
    expect(texts(stored)[0]).toContain('again');
    expect(texts(stored)[1]).toContain('Theirs');
  } finally {
    await second.close();
  }
});
