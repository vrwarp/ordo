import { type Browser, expect, type Page, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { layoutChecks, phoneSlot, signInPhone, startPhoneHub, watchRefusals } from './phonehelpers.ts';

/**
 * A song's words on a phone, in Booth (design/28 §17.6): the Lyric Script with its bar and its sheets. What is changed
 * waits on this phone (a PIN has no draft on the hub) until Done.
 */
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-words-${name}.png` });
};
const SONG = `Amazing Grace

Verse 1
Amazing grace how sweet the sound
That saved a wretch like me
I once was lost but now am found
Was blind but now I see

Verse 2
'Twas grace that taught my heart to fear
And grace my fears relieved

CCLI Song # 1234567
John Newton
`;
type Song = {
  id: string;
  rev: number;
  sections: { id: string; slides: Slide[] }[];
  arrangements: { sectionIds: string[] }[];
};
type Slide = {
  id: string;
  hidden?: boolean;
  notes?: string;
  objects: { text?: string }[];
  midiCues?: unknown[];
};
const texts = (s: Song) =>
  s.sections.flatMap((x) => x.slides).map((x) => x.objects.find((o) => o.text)?.text);

async function phone(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext(test.info().project.use)).newPage();
  page.setDefaultTimeout(10_000);
  return page;
}
const field = (page: Page, n: number) => page.locator('[data-reflow-slide]').nth(n);
const tap = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).tap();
const waits = (page: Page) => page.locator('[data-draft-waits]');

test('words are split, noted and hidden, wait, and go into the song with Done', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', phoneSlot()));
  try {
    const made = (await (await api.post('import/songselect', { data: { text: SONG } })).json()) as Song;
    const get = async () => (await (await api.get(`presentations/${made.id}`)).json()) as Song;
    const before = texts(await get());
    for (const name of ['First', 'Second'])
      await api.post('playlists', {
        data: { name, items: [{ id: `i-${name}`, kind: 'presentation', presentationId: made.id }] },
      });
    const p = await phone(browser);
    const refusals = watchRefusals(p);
    await signInPhone(p, url);
    await p.goto(`${url}#/view/${made.id}`);
    await expect(p.locator('[data-compact-view="words"]')).toBeVisible();
    await shot(p, 'song');
    await p.getByRole('link', { name: 'Edit words' }).tap();
    await expect(p.locator('[data-words-page]')).toBeVisible();
    await expect(p.locator('[data-used-in="2"]')).toBeVisible();
    await shot(p, 'page');
    expect(await layoutChecks(p, 'the words', { focusFields: false })).toEqual([]);

    // Split at the cursor: the keyboard stays, in the next slide.
    const first = (await field(p, 0).inputValue()).split('\n')[0]!;
    await field(p, 0).tap();
    await field(p, 0).evaluate((el: HTMLTextAreaElement, n) => el.setSelectionRange(n, n), first.length);
    await tap(p, 'Split here');
    await expect(field(p, 0)).toHaveValue(first);
    await expect(field(p, 1)).toBeFocused();
    await expect(waits(p)).toContainText('Not in the song yet.');
    expect(texts(await get())).toEqual(before);

    // The rest is in the slide's sheet and the song's.
    await tap(p, 'Slide 1: more');
    const sheet = p.getByRole('dialog', { name: 'Slide 1' });
    await expect(sheet).toBeVisible();
    await shot(p, 'slide-sheet');
    expect(await layoutChecks(p, 'a slide’s sheet', { root: '.sheet', focusFields: false })).toEqual([]);
    await sheet.getByRole('button', { name: 'Hide everywhere' }).tap();
    await p.getByRole('textbox', { name: 'Slide 1 speaker notes' }).fill('Quiet');
    await tap(p, 'Song settings');
    const settings = p.getByRole('dialog', { name: 'Song settings' });
    await shot(p, 'song-sheet');
    expect(await layoutChecks(p, 'the song’s sheet', { root: '.sheet', focusFields: false })).toEqual([]);
    await settings.getByLabel('Key').fill('G');
    await settings.getByRole('button', { name: 'Close' }).tap();
    await tap(p, 'This slide on every screen');
    await expect(
      p.getByRole('dialog', { name: 'On every screen' }).locator('[data-look-preview]').first(),
    ).toBeVisible();
    await shot(p, 'screens');
    await tap(p, 'Close');

    // Left, and a page loaded again: it waits on this phone, and the song's page says so.
    await tap(p, 'Back');
    await expect(p.locator('[data-view-waits]')).toBeVisible();
    expect(texts(await get())).toEqual(before);
    await p.reload();
    await p.goto(`${url}#/edit/${made.id}`);
    await expect(field(p, 0)).toHaveValue(first);
    await tap(p, 'Done');
    await expect(waits(p)).toHaveCount(0);
    const now = await get();
    expect(texts(now)[0]).toBe(first);
    expect(texts(now)).toHaveLength(before.length + 1);
    expect(now.sections[0]!.slides[0]).toMatchObject({ hidden: true, notes: 'Quiet' });

    // The order it is sung in, and the version from before.
    await tap(p, 'Song settings');
    await settings.getByRole('button', { name: 'Order…' }).tap();
    const order = p.getByRole('dialog', { name: 'Order' });
    await order.getByRole('button', { name: '+ V1', exact: true }).tap();
    await order.locator('[data-arr-chip="2"]').tap();
    await order.getByRole('button', { name: 'Earlier' }).tap();
    await shot(p, 'order');
    expect(await layoutChecks(p, 'the order', { root: '.sheet', focusFields: false })).toEqual([]);
    await order.getByRole('button', { name: 'Close' }).tap();
    await tap(p, 'Done');
    await expect(waits(p)).toHaveCount(0);
    const [v1, v2] = now.sections.map((s) => s.id);
    expect((await get()).arrangements[0]!.sectionIds).toEqual([v1, v1, v2]);
    await tap(p, 'Song settings');
    await settings.getByRole('button', { name: 'Version history…' }).tap();
    const history = p.getByRole('dialog', { name: 'Version history' });
    await expect(history.getByRole('listitem').first()).toContainText('Phone');
    await history.getByRole('listitem').last().getByRole('button').tap();
    await tap(p, 'Restore this version');
    await p.getByRole('dialog', { name: 'Restore version' }).getByRole('button', { name: 'Restore' }).tap();
    await expect(field(p, 0)).not.toHaveValue(first);
    expect(texts(await get())).toEqual(before);
    expect(await refusals()).toEqual([]);
  } finally {
    await api.dispose();
    hub.kill();
  }
});

test('a slide that sends lighting cues stays as it is, and long words say that they do not fit', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', 2 + phoneSlot()));
  try {
    const made = (await (await api.post('import/songselect', { data: { text: SONG } })).json()) as Song;
    const full = (await (await api.get(`presentations/${made.id}`)).json()) as Song;
    full.sections[0]!.slides[0]!.midiCues = [{ id: 'cue', type: 'noteOn', channel: 1, number: 60, value: 1 }];
    const put = await api.put(`presentations/${made.id}`, {
      data: full,
      headers: { 'if-match': String(full.rev) },
    });
    expect(put.ok(), await put.text()).toBe(true);
    const p = await phone(browser);
    const refusals = watchRefusals(p);
    await signInPhone(p, url);
    await p.goto(`${url}#/edit/${made.id}`);
    await tap(p, 'Slide 1: more');
    const sheet = p.getByRole('dialog', { name: 'Slide 1' });
    for (const name of ['Duplicate', 'Delete'])
      await expect(sheet.getByRole('button', { name })).toBeDisabled();
    await expect(sheet.locator('[data-slide-stays]')).toContainText('This slide sends lighting cues.');
    await sheet.getByRole('button', { name: 'Close' }).tap();
    // Its words are free to change.
    await field(p, 0).fill(Array.from({ length: 24 }, () => 'far too many words for one slide').join('\n'));
    await expect(p.locator('[data-fit-note]')).toContainText('do not fit');
    await shot(p, 'cut');
    await field(p, 0).fill('Just a few');
    await expect(p.locator('[data-fit-note]')).toHaveText('');
    await tap(p, 'Done');
    await expect(waits(p)).toHaveCount(0);
    expect(texts((await (await api.get(`presentations/${made.id}`)).json()) as Song)[0]).toBe('Just a few');
    expect(await refusals()).toEqual([]);
  } finally {
    await api.dispose();
    hub.kill();
  }
});
