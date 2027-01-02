import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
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
};
const texts = (s: Song) =>
  s.sections.flatMap((x) => x.slides).map((x) => x.objects.find((o) => o.text)?.text);

async function phone(browser: Browser, more: BrowserContextOptions = {}): Promise<Page> {
  const page = await (await browser.newContext({ ...test.info().project.use, ...more })).newPage();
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
      await api.post('plans', {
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
    await expect(waits(p)).toContainText('Review');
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
    await p
      .getByRole('dialog', { name: 'Save before leaving?' })
      .getByRole('button', { name: 'Keep draft' })
      .tap();
    await expect(p.locator('[data-view-waits]')).toBeVisible();
    expect(texts(await get())).toEqual(before);
    await p.reload();
    await p.goto(`${url}#/edit/${made.id}`);
    await expect(field(p, 0)).toHaveValue(first);
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to song' }).tap();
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
    await p.getByRole('dialog').getByRole('button', { name: 'Save to song' }).tap();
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

test('long words say that they do not fit', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', 2 + phoneSlot()));
  try {
    const made = (await (await api.post('import/songselect', { data: { text: SONG } })).json()) as Song;
    const p = await phone(browser);
    const refusals = watchRefusals(p);
    await signInPhone(p, url);
    await p.goto(`${url}#/edit/${made.id}`);
    await field(p, 0).fill(Array.from({ length: 24 }, () => 'far too many words for one slide').join('\n'));
    await expect(p.locator('[data-fit-note]')).toContainText('do not fit');
    await shot(p, 'cut');
    await field(p, 0).fill('Just a few');
    await expect(p.locator('[data-fit-note]')).toHaveText('');
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to song' }).tap();
    await expect(waits(p)).toHaveCount(0);
    expect(texts((await (await api.get(`presentations/${made.id}`)).json()) as Song)[0]).toBe('Just a few');
    expect(await refusals()).toEqual([]);
  } finally {
    await api.dispose();
    hub.kill();
  }
});

test('words kept on the phone are still told after the page loads again', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', phoneSlot()));
  try {
    const text = 'Placeholder song\n\nVerse 1\nPlaceholder line one\nPlaceholder line two\n';
    const made = (await (await api.post('import/songselect', { data: { text } })).json()) as Song;
    const p = await phone(browser);
    await signInPhone(p, url);
    const more = p.locator('[data-more-drafts]');
    const openMore = () => p.locator('nav.tabbar').getByRole('button', { name: 'More' }).tap();
    await openMore();
    await expect(more).toContainText('All edits are synced.');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();

    await p.goto(`${url}#/edit/${made.id}`);
    await field(p, 0).fill('Placeholder line changed');
    await expect(waits(p)).toBeVisible();
    await tap(p, 'Back');
    await p.getByRole('dialog').getByRole('button', { name: 'Keep draft' }).tap();
    await p.goto(`${url}#/library`);
    await p.reload();

    const row = p.locator(`a[href="#/view/${made.id}"]`);
    await expect(row).toContainText('Your changes are not in it yet');
    await openMore();
    await expect(more).toContainText('Placeholder song');
    await expect(more).not.toContainText('synced');
    await shot(p, 'more-left');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
    await row.tap();
    await expect(p.locator('[data-view-waits]')).toBeVisible();
    await shot(p, 'view-left');
    await p.locator('[data-view-waits]').getByRole('link').tap();
    await expect(field(p, 0)).toHaveValue('Placeholder line changed');
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to song' }).tap();
    await expect(waits(p)).toHaveCount(0);
    await p.goto(`${url}#/library`);
    await expect(row).toBeVisible();
    await expect(row).not.toContainText('Your changes are not in it yet');
    await openMore();
    await expect(more).toContainText('All edits are synced.');
  } finally {
    await api.dispose();
    hub.kill();
  }
});

test('windows that cannot be loaded leave the page and its words alone', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', 2 + phoneSlot()));
  try {
    const made = (await (await api.post('import/songselect', { data: { text: SONG } })).json()) as Song;
    await api.put('settings/motion', { data: { enabled: true, moving: true } });
    // The service worker would answer with the file all the same.
    const p = await phone(browser, { serviceWorkers: 'block' });
    await p.route(/\/assets\/(SongOrder|PhoneHistory|GeneratedScenes)-/, (r) => r.abort());
    await signInPhone(p, url);
    await p.goto(`${url}#/edit/${made.id}`);
    await field(p, 0).fill('Kept through it all');
    for (const [button, title] of [
      ['Order…', 'Order'],
      ['Version history…', 'Version history'],
    ] as const) {
      await tap(p, 'Song settings');
      await p.getByRole('dialog', { name: 'Song settings' }).getByRole('button', { name: button }).tap();
      const sheet = p.getByRole('dialog', { name: title, exact: true });
      await expect(sheet.getByRole('button', { name: 'Try again' })).toBeVisible();
      await shot(p, `no-${title}`);
      await sheet.getByRole('button', { name: 'Close' }).tap();
      await expect(field(p, 0)).toHaveValue('Kept through it all');
    }
    await tap(p, 'Song settings');
    const settings = p.getByRole('dialog', { name: 'Song settings' });
    await settings.getByRole('button', { name: 'Choose…' }).tap();
    const picker = p.getByRole('dialog', { name: 'Choose a background' });
    await picker.getByRole('button', { name: 'Generated' }).tap();
    await expect(picker.getByRole('button', { name: 'Try again' })).toBeVisible();
    await shot(p, 'no-generated');
    await picker.getByRole('button', { name: 'Close' }).tap();
    await settings.getByRole('button', { name: 'Close' }).tap();
    await expect(field(p, 0)).toHaveValue('Kept through it all');
    await tap(p, 'Done');
    await p.getByRole('dialog').getByRole('button', { name: 'Save to song' }).tap();
    await expect(waits(p)).toHaveCount(0);
    expect(texts((await (await api.get(`presentations/${made.id}`)).json()) as Song)[0]).toBe(
      'Kept through it all',
    );
  } finally {
    await api.dispose();
    hub.kill();
  }
});

/**
 * A way to the hub that drops the connection of whoever asks for a file like `drop`. Not a route of Playwright's, which turns the
 * browser's cache off: WebKit keeps a module that failed there, over a reload too (`forgetFailures` in pages.ts).
 */
async function dropping(port: string, drop: RegExp) {
  const way: { url: string; drop: RegExp | undefined; stop: () => void } = {
    url: '',
    drop,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
  const server = createServer((q, r) => {
    if (way.drop?.test(q.url ?? '')) {
      q.socket.destroy();
      return;
    }
    const up = request(
      { host: '127.0.0.1', port, method: q.method, path: q.url, headers: q.headers },
      (a) => {
        r.writeHead(a.statusCode ?? 502, a.headers);
        a.pipe(r);
      },
    );
    up.on('error', () => r.destroy());
    q.pipe(up);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  way.url = `http://localhost:${(server.address() as AddressInfo).port}/`;
  return way;
}

test('the words of a deck that could not be loaded can be loaded again', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-words', 2 + phoneSlot()));
  const way = await dropping(new URL(url).port, /\/assets\/DeckLightEditor-/);
  try {
    const made = (await (await api.post('import/songselect', { data: { text: SONG } })).json()) as Song;
    const full = (await (await api.get(`presentations/${made.id}`)).json()) as object;
    const r = await api.post('presentations', {
      data: { ...full, id: undefined, title: 'Notices', kind: 'slides' },
    });
    expect(r.ok(), await r.text()).toBe(true);
    const deck = (await r.json()) as Song;
    const p = await phone(browser, { serviceWorkers: 'block' });
    await signInPhone(p, way.url);
    await p.goto(`${way.url}#/edit/${deck.id}`);
    const again = p.getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible();
    await expect(p.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    await shot(p, 'no-deck');
    way.drop = undefined;
    await again.tap();
    await expect(p.locator('[data-deck-slide]').first()).toBeVisible();
    await expect(again).toHaveCount(0);
  } finally {
    way.stop();
    await api.dispose();
    hub.kill();
  }
});
