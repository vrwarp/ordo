import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  DEFAULT_THEME,
  parseLyrics,
  type Presentation,
  type Slide,
  songFromParsed,
} from '../packages/domain/src/index.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/** Songs in a deck (design/31 W14, prd/11 J19 to J23). */
const PORT = portOf('decks-songs', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';

const VERSE = 'Verse 1\nmorning comes\nover the hill\n\n';
const CHORUS = 'Chorus\nwe will sing\nall day long\n\n';
const LYRICS = `${VERSE}${CHORUS}Verse 2\nevening falls\nover the sea\n\nBridge\nlouder now\nlouder still\n`;

async function person(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript((n) => {
    localStorage.setItem('ordo.test', '1');
    localStorage.setItem('ordo.myName', n);
  }, name);
  await page.goto(`${DECKS}/`);
  await page.locator('input.pin').fill(EDIT_PIN);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  return page;
}

test('a song from the library: added in a look, its order typed, a chorus changed, and the band followed', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const made = songFromParsed(parseLyrics(LYRICS), { title: 'Morning Song', theme: DEFAULT_THEME });
    const by = (code: string) => made.sections.find((s) => s.short === code)!.id;
    const song = {
      ...made,
      meta: { ...made.meta, author: 'A. Writer' },
      arrangements: [{ id: 'arr', name: 'Sunday', sectionIds: ['V1', 'C', 'V2', 'C'].map(by) }],
    };
    expect((await a.post('presentations', { data: song })).ok()).toBe(true);
    const short = songFromParsed(parseLyrics(`${VERSE}${CHORUS}`), {
      title: 'Morning Song (Youth)',
      theme: DEFAULT_THEME,
    });
    expect((await a.post('presentations', { data: short })).ok()).toBe(true);
    await a.put('settings/motion', { data: { enabled: true, moving: true } });
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const deck = async () => (await (await a.get(`presentations/${id}`)).json()) as Presentation;
    const songSlides = async () =>
      (await deck()).sections.flatMap((s) => s.slides).filter((s): s is Slide & { song: object } => !!s.song);
    const codes = async () =>
      (await songSlides()).map((s) => `${s.song!.code}${s.hidden ? '-' : ''}`).join(' ');
    const words = (s: Slide) => s.objects.flatMap((o) => (o.type === 'text' ? [o.text] : [])).join('/');

    // Found by a line of it; both versions are there, and what the order leaves out is said.
    await page.getByRole('button', { name: 'Song', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search songs' }).fill('we will sing');
    await page
      .locator('.song-list')
      .getByRole('button', { name: /^Morning Song A/ })
      .click();
    await expect(page.locator('.song-versions > button')).toHaveCount(2);
    await expect(page.locator('.song-versions mark').first()).toBeVisible();
    await expect(page.locator('[data-song-left]')).toContainText('Bridge');
    await expect(page.locator('.song-looks img').nth(1)).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/add.png` });
    await page.locator('[data-song-look="deck"]').click();
    await expect.poll(codes).toBe('V1 C V2 B- C');
    expect(words((await songSlides())[0]!)).toContain('A. Writer');

    // One chorus is edited: the other follows, and that is said.
    const chorus = page.locator('.ed-slide-card', { hasText: 'Chorus · 2 of 2' });
    await chorus.click();
    await expect(page.locator('[data-song-note]')).toHaveCount(0);
    const box = (await page.locator('[data-stage-box]').boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('we will shout');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-song-note]')).toContainText('Changing both choruses');
    await expect(page.locator('.ed-slide-card.changing')).toHaveCount(2);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/edit.png` });
    const choruses = async () => (await songSlides()).filter((s) => s.song!.code.startsWith('C')).map(words);
    await expect.poll(choruses).toEqual(['we will shout', 'we will shout']);
    await page.getByRole('button', { name: 'Only this one' }).click();
    await expect.poll(codes).toBe('V1 C V2 B- C2');
    await expect.poll(choruses).toEqual(['we will sing\nall day long', 'we will shout']);
    await expect
      .poll(async () =>
        page.locator('[data-song-bar] [data-arr-strip-chip] .order-chip-btn').allTextContents(),
      )
      .toEqual(['V1', 'C', 'V2', 'C2']);

    // Add a chorus with one click, then remove it, then use the Type order toggle; unknown codes change nothing.
    await page.locator('[data-song-bar]').getByRole('button', { name: '+C', exact: true }).click();
    await expect.poll(codes).toBe('V1 C V2 B- C2 C');
    await page
      .locator('[data-song-bar] [data-arr-strip-chip="4"]')
      .getByRole('button', { name: /^Remove/ })
      .click();
    await expect.poll(codes).toBe('V1 C V2 B- C2');

    await page.locator('[data-song-bar]').getByRole('button', { name: 'Type order' }).click();
    await page.getByLabel('Order').fill('v1 c x9');
    await page.getByLabel('Order').press('Enter');
    await expect(page.locator('[data-song-bar] [role="alert"]')).toContainText('x9');
    await page.getByLabel('Order').fill('v1 c v2 c c2');
    await page.getByLabel('Order').press('Enter');
    await expect.poll(codes).toBe('V1 C V2 B- C C2');

    // The show: every section by its name, the one left out a click away, Next goes on in the song.
    await page.locator('.ed-slide-card').first().click();
    await page.getByRole('button', { name: 'Where to present' }).click();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
    const show = await opened;
    // The venue's generated backgrounds move in it.
    expect(show.url()).toContain('moving=1');
    await page.getByRole('button', { name: 'All slides' }).click();
    await expect(page.locator('.presenter-song h3')).toHaveText('Morning Song');
    // In a window too low for them all the slides keep their shape, and the grid scrolls.
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: size.width, height: 460 });
    const shapes = await page
      .locator('.presenter-grid .slide-pic')
      .evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => r.width / r.height));
    for (const s of shapes) expect(s).toBeCloseTo(16 / 9, 1);
    await page.setViewportSize(size);
    const part = (name: string) => page.locator('.presenter-part', { hasText: name });
    await expect(part('Bridge')).toContainText('not in the arrangement');
    await part('Bridge').getByRole('button').click();
    await expect(part('Bridge')).toHaveClass(/now/);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/grid.png` });
    await page.keyboard.press('PageDown');
    await expect(page.locator('.presenter-part').nth(4)).toHaveClass(/now/);
    // One key hides the words, on either window, and brings them back.
    await page.keyboard.press('w');
    await expect(page.getByRole('button', { name: 'Show text' })).toBeVisible();
    await show.bringToFront();
    await show.keyboard.press('w');
    await expect(page.getByRole('button', { name: 'Hide text' })).toBeVisible();
    await page.getByRole('button', { name: 'End show' }).click();
    // The library's song is as it was.
    const now = (await (await a.get(`presentations/${song.id}`)).json()) as Presentation;
    expect(now.sections).toEqual(made.sections);
  } finally {
    hub.kill();
  }
});

test('the background finder has the booth’s layout: a large picture, the five beside it', async ({
  browser,
}) => {
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    await a.put('settings/motion', { data: { enabled: true, moving: true } });
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    await page.getByRole('button', { name: 'Background', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Generated', exact: true }).click();
    await page.getByRole('button', { name: 'Help me find one' }).click();
    const finder = page.getByRole('dialog', { name: 'Find a background' });
    const tiles = finder.getByRole('group', { name: 'These five' }).getByRole('button');
    await expect(tiles).toHaveCount(5);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/finder.png` });
    const picture = (await finder.locator('.mixer-preview').boundingBox())!;
    expect(picture.width).toBeGreaterThan(700);
    for (const tile of await tiles.all()) {
      const box = (await tile.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(picture.x + picture.width);
      expect(box.width / box.height).toBeLessThan(2.2);
    }
  } finally {
    hub.kill();
  }
});

test('multi-slide song stanzas stay locked together after setting lines per slide', async ({ browser }) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const made = songFromParsed(parseLyrics(LYRICS), { title: 'Morning Song', theme: DEFAULT_THEME });
    const by = (code: string) => made.sections.find((s) => s.short === code)!.id;
    const song = {
      ...made,
      arrangements: [{ id: 'arr', name: 'Sunday', sectionIds: ['V1', 'C', 'V2'].map(by) }],
    };
    expect((await a.post('presentations', { data: song })).ok()).toBe(true);
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const deck = async () => (await (await a.get(`presentations/${id}`)).json()) as Presentation;
    const songCodes = async () =>
      (await deck()).sections
        .flatMap((s) => s.slides)
        .filter((s) => !!s.song)
        .map((s) => `${s.song!.code}${s.hidden ? '-' : ''}`)
        .join(' ');

    await page.getByRole('button', { name: 'Song', exact: true }).click();
    await page
      .locator('.song-list')
      .getByRole('button', { name: /^Morning Song/ })
      .click();
    await page.locator('[data-song-look="deck"]').click();
    await expect.poll(songCodes).toBe('V1 C B- V2');

    // Change Lines per slide to 1 so every 2-line stanza splits into 2 slides.
    await page.locator('[data-song-bar]').getByLabel('Lines per slide').selectOption('1');
    await expect.poll(songCodes).toBe('V1 V1 C C B- B- V2 V2');

    // Each multi-slide stanza is visually locked in one .ed-stanza group.
    await expect(page.locator('.ed-stanza')).toHaveCount(4);
    const chorusStanza = page.locator('.ed-stanza', { hasText: 'Chorus' });
    await expect(chorusStanza.locator('.ed-slide-card')).toHaveCount(2);

    // Right-clicking the 2nd slide of Chorus offers "Move stanza up" and moves both Chorus slides above Verse 1.
    await chorusStanza.locator('.ed-slide-card').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move stanza up' }).click();
    await expect.poll(songCodes).toBe('C C V1 V1 B- B- V2 V2');
    await page.locator('[data-song-bar]').getByRole('button', { name: 'Type order' }).click();
    await expect(page.getByLabel('Order')).toHaveValue('C V1 V2');
  } finally {
    hub.kill();
  }
});

test('lines per slide of a song with ProPresenter labels and a second language, in its own look; what is in the way is said', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const a = await hubApi(PORT);
    const made = songFromParsed(
      parseLyrics(
        'Verse 1\nmorning comes\nover the hill\n\nlight is here\nnight is gone\n\nChorus\nwe will sing\nall day long\n\nsing with us\nsing it out\n',
      ),
      { title: 'Morning Song', theme: DEFAULT_THEME },
    );
    const zh: Record<string, string[]> = {
      V1: ['清晨来到\n越过山岗', '光明已临\n黑夜已过'],
      C: ['我们歌唱\n整日不停', '同来歌唱\n放声歌唱'],
    };
    const song = {
      ...made,
      sections: made.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((s, i) => ({
          ...s,
          label: `Slide ${i + 1}`,
          ...(sec.short === 'C' && i ? { transition: { kind: 'crossfade', ms: 800 } } : {}),
          objects: s.objects.flatMap((o) => [
            { ...o, box: { x: 140, y: 120, w: 1640, h: 420, rotation: 0 } },
            {
              ...o,
              id: `${o.id}-zh`,
              text: zh[sec.short!]![i]!,
              box: { x: 140, y: 560, w: 1640, h: 420, rotation: 0 },
            },
          ]),
        })),
      })),
    };
    expect((await a.post('presentations', { data: song })).ok()).toBe(true);
    const page = await person(browser, 'Maria');
    await page.getByRole('button', { name: /^Sermon/ }).click();
    await page.getByRole('button', { name: 'Create deck' }).click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    const id = /#\/edit\/([^?]+)/.exec(page.url())![1]!;
    const slides = async () =>
      ((await (await a.get(`presentations/${id}`)).json()) as Presentation).sections
        .flatMap((s) => s.slides)
        .filter((s) => s.song)
        .map(
          (s) =>
            `${s.song!.code}: ${s.objects.flatMap((o) => (o.type === 'text' ? [o.text.replace(/\n/g, ' ')] : [])).join(' | ')}`,
        );
    await page.getByRole('button', { name: 'Song', exact: true }).click();
    await page
      .locator('.song-list')
      .getByRole('button', { name: /^Morning Song/ })
      .click();
    await page.locator('[data-song-look="song"]').click();
    const verse = [
      'V1: morning comes over the hill | 清晨来到 越过山岗',
      'V1: light is here night is gone | 光明已临 黑夜已过',
    ];
    const chorus = [
      'C: we will sing all day long | 我们歌唱 整日不停',
      'C: sing with us sing it out | 同来歌唱 放声歌唱',
    ];
    await expect.poll(slides).toEqual([...verse, ...chorus]);

    const lines = page.locator('[data-song-bar]').getByLabel('Lines per slide');
    const said = page.locator('.toast', { hasText: 'left as it is' });
    await expect(lines).toHaveValue('2');
    const shot = (name: string) =>
      process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : undefined;
    await shot('lines-2');

    // The labels are in nobody's way; the chorus has a transition on its second slide, which is asked about.
    await lines.selectOption('4');
    const verse4 =
      'V1: morning comes over the hill light is here night is gone | 清晨来到 越过山岗 光明已临 黑夜已过';
    const chorus4 =
      'C: we will sing all day long sing with us sing it out | 我们歌唱 整日不停 同来歌唱 放声歌唱';
    await expect.poll(slides).toEqual([verse4, ...chorus]);
    await expect(said).toContainText(
      'Chorus was left as it is: one of its slides has a transition of its own. “Change anyway” gives it the transition of its first slide.',
    );
    await shot('lines-message');
    await said.getByRole('button', { name: 'Change anyway' }).click();
    await expect.poll(slides).toEqual([verse4, chorus4]);
    await expect(said).toHaveCount(0);
    await expect(lines).toHaveValue('4');
    await shot('lines-4');

    // One step back brings the chorus and its transition back; again, and it goes on.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(slides).toEqual([verse4, ...chorus]);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(slides).toEqual([verse4, chorus4]);

    await lines.selectOption('1');
    await expect
      .poll(slides)
      .toEqual([
        'V1: morning comes | 清晨来到',
        'V1: over the hill | 越过山岗',
        'V1: light is here | 光明已临',
        'V1: night is gone | 黑夜已过',
        'C: we will sing | 我们歌唱',
        'C: all day long | 整日不停',
        'C: sing with us | 同来歌唱',
        'C: sing it out | 放声歌唱',
      ]);
    await shot('lines-1');
    await lines.selectOption('2');
    await expect.poll(slides).toEqual([...verse, ...chorus]);
    await expect(said).toHaveCount(0);
  } finally {
    hub.kill();
  }
});
