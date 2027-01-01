import { type Browser, expect, type Page, test } from '@playwright/test';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../../apps/operator/src/views/editor/ops/layouts.ts';
import { checkBackFidelity, unwindWithBack } from '../backFidelity.ts';
import { SONG, json } from '../helpers.ts';
import { HubProcess } from '../hubproc.ts';
import { portOf } from '../ports.ts';
import { touchDevice } from '../touchdevice.ts';
import { phoneSlot } from './phonehelpers.ts';

const LOOK = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };

async function phone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext(test.info().project.use);
  await ctx.addInitScript(() => localStorage.setItem('ordo.test', '1'));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  await touchDevice(page);
  return page;
}

test('Phone Decks: native Back unwinds Boxes, Words, and sheets step by step instead of jumping home', async ({
  browser,
}) => {
  const port = portOf('phone-back-fidelity', phoneSlot());
  const decks = `http://decks.localhost:${port}`;
  const api = `http://localhost:${port}/api/v1`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    expect((await p.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const deck = await json<{ id: string }>(
      p.request.post(`${api}/presentations`, {
        data: {
          title: 'Hallelujahs',
          kind: 'slides',
          meta: { tags: [], look: LOOK },
          sections: [
            {
              id: 's',
              label: '',
              short: '',
              slides: [
                layoutSlide('title', LOOK, { title: 'With a thousand hallelujahs', subtitle: 'Amen' }),
              ],
            },
          ],
          arrangements: [],
          archived: false,
        },
      }),
    );

    // Sign in on Decks home
    await p.goto(decks);
    await p.locator('input.pin').fill('246810');
    await p.getByRole('button', { name: 'OK' }).tap();
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    // Step 1: Home -> PhoneEditor (SlidesPage)
    await checkBackFidelity(
      p,
      'open deck from home',
      async () => {
        await p.locator(`a[href="#/edit/${deck.id}"]`).first().tap();
      },
      async () => {
        await expect(p.locator('[data-phone-editor="slides"]')).toBeVisible();
      },
    );

    // Step 2: SlidesPage -> Deck settings sheet -> Back closes sheet, stays on slides
    await checkBackFidelity(
      p,
      'open Deck settings sheet',
      async () => {
        await p.getByRole('button', { name: 'Deck settings' }).tap();
      },
      async () => {
        await expect(p.getByRole('dialog', { name: 'Deck' })).toBeVisible();
      },
    );
    // Close via UI Close button and verify no dead entry is left behind
    await p.getByRole('dialog', { name: 'Deck' }).getByRole('button', { name: 'Close' }).tap();
    await expect(p.getByRole('dialog', { name: 'Deck' })).toBeHidden();

    // Step 3: SlidesPage -> Boxes (the exact bug reported in the screenshot)
    await checkBackFidelity(
      p,
      'open Boxes',
      async () => {
        await p.getByRole('button', { name: 'Boxes', exact: true }).tap();
      },
      async () => {
        await expect(p.locator('[data-phone-editor="boxes"]')).toBeVisible();
      },
    );

    // Step 4: Boxes -> Add text -> PhoneWords
    await checkBackFidelity(
      p,
      'add text box from Boxes into Words',
      async () => {
        await p.getByRole('button', { name: 'Add text', exact: true }).tap();
      },
      async () => {
        await expect(p.locator('[data-phone-editor="text"]')).toBeVisible();
      },
    );

    // Step 5: PhoneWords -> Text color sheet
    await checkBackFidelity(
      p,
      'open Text color sheet in Words',
      async () => {
        await p.getByRole('button', { name: 'Text color' }).tap();
      },
      async () => {
        await expect(p.getByRole('dialog', { name: 'Text color' })).toBeVisible();
      },
    );

    // Now unwind the entire 4-level stack with consecutive native Back commands:
    // Text color sheet -> Words -> Boxes -> Slides -> Decks Home
    await unwindWithBack(p, [
      { label: 'close Text color sheet -> Words', expected: { dialogs: [], phoneEditor: 'text' } },
      { label: 'leave Words -> Boxes', expected: { dialogs: [], phoneEditor: 'boxes' } },
      { label: 'leave Boxes -> Slides', expected: { dialogs: [], phoneEditor: 'slides' } },
      { label: 'leave Slides -> Decks Home', expected: { dialogs: [], phoneEditor: null } },
    ]);
    await expect(p.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
  } finally {
    hub.kill();
  }
});

test('Phone Booth compact: native Back unwinds bottom sheets and nested detail routes', async ({
  browser,
}) => {
  const port = portOf('phone-back-fidelity', phoneSlot());
  const op = `http://op.localhost:${port}`;
  const api = `http://localhost:${port}/api/v1`;
  const hub = HubProcess.fresh(port);
  await hub.start();
  try {
    const p = await phone(browser);
    expect((await p.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const song = await json<{ id: string }>(
      p.request.post(`${api}/import/songselect`, { data: { text: SONG } }),
    );
    const pl = await json<{ id: string }>(
      p.request.post(`${api}/playlists`, {
        data: {
          name: 'Sunday Morning',
          items: [{ id: 'it-1', kind: 'presentation', presentationId: song.id }],
        },
      }),
    );

    await p.goto(`${op}/#/playlists`);
    await p.locator('input.pin').fill('246810');
    await p.getByRole('button', { name: 'OK' }).tap();
    await expect(p.getByText('Sunday Morning')).toBeVisible();

    // New plan, before any plan was opened: laid out as it is after one (its styles come with it).
    await p.locator('[data-new-plan]').tap();
    const sheet = p.locator('[data-new-plan-sheet]');
    await expect(sheet).toBeVisible();
    // Both read in one go: the sheet slides in.
    const [date, time] = await sheet
      .locator('input[type="date"], input[type="time"]')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    // On one line: WebKit's two fields are not equally high.
    const middle = (r: DOMRect) => r.y + r.height / 2;
    expect(Math.abs(middle(date!) - middle(time!))).toBeLessThan(date!.height / 4);
    expect(time!.x).toBeGreaterThanOrEqual(date!.right);
    await p.goBack();
    await expect(p.getByRole('dialog')).toBeHidden();

    // More sheet on compact Plans tab
    await checkBackFidelity(
      p,
      'open More sheet',
      async () => {
        await p.getByRole('button', { name: 'More' }).tap();
      },
      async () => {
        await expect(p.getByRole('dialog')).toBeVisible();
      },
    );
    await p.goBack();
    await expect(p.getByRole('dialog')).toBeHidden();

    // Drill down: Plans -> Plan detail -> Song view -> Edit words -> Song settings sheet
    await p.getByText('Sunday Morning').tap();
    await expect(p).toHaveURL(new RegExp(`#/playlists/${pl.id}`));

    await p.locator(`a[href*="#/view/${song.id}"]`).first().tap();
    await expect(p).toHaveURL(new RegExp(`#/view/${song.id}`));

    await p.getByRole('link', { name: /Edit/ }).first().tap();
    await expect(p.locator('[data-words-page]')).toBeVisible();

    await checkBackFidelity(
      p,
      'open Song settings sheet in WordsPage',
      async () => {
        await p.getByRole('button', { name: 'Song settings' }).tap();
      },
      async () => {
        await expect(p.getByRole('dialog', { name: 'Song settings' })).toBeVisible();
      },
    );

    // Unwind: Song settings -> WordsPage -> ViewPage -> Plan -> Plans
    await unwindWithBack(p, [
      { label: 'close Song settings sheet', expected: { dialogs: [], hash: `#/edit/${song.id}` } },
      { label: 'leave WordsPage -> ViewPage', expected: { dialogs: [] } },
      { label: 'leave ViewPage -> Plan', expected: { dialogs: [], hash: `#/playlists/${pl.id}` } },
      { label: 'leave Plan -> Plans', expected: { dialogs: [], hash: '#/playlists' } },
    ]);

    // A song typed into New song is still there after Back, and after a touch beside the sheet.
    await p.goto(`${op}/#/library`);
    const words = 'Placeholder song\n\nVerse 1\nPlaceholder line one\n';
    const lyrics = p.getByLabel('Song lyrics');
    const openNew = () => p.locator('[data-new-song]').tap();
    await openNew();
    await lyrics.fill(words);
    await p.goBack();
    await expect(p.getByRole('dialog')).toBeHidden();
    await openNew();
    await expect(lyrics).toHaveValue(words);
    await p.touchscreen.tap(20, 20);
    await expect(p.getByRole('dialog')).toBeHidden();
    await openNew();
    await expect(lyrics).toHaveValue(words);
    await p.locator('[data-new-song-kept]').getByRole('button', { name: 'Clear' }).tap();
    await expect(lyrics).toHaveValue('');
  } finally {
    hub.kill();
  }
});
