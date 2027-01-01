/** bd12: a theme saved with another look is offered to the songs that use it; nothing changes until it is accepted. */
import {
  DEFAULT_THEME,
  parseLyrics,
  type Presentation,
  songFromParsed,
  type TextObject,
  type Theme,
} from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { useLibrary } from '../src/state/library.ts';
import {
  openThemeEditor,
  resetThemeDraftsForTests,
  saveThemeDraft,
  updateThemeDraft,
} from '../src/state/themeDrafts.ts';
import { useThemeOffers } from '../src/state/themeOffers.ts';
import { useToasts } from '../src/state/toasts.ts';
import { clearUnsavedRegistryForTests } from '../src/state/unsaved.ts';
import { notUpdatedLines, ThemeOfferBanner } from '../src/views/library/ThemeOffer.tsx';
import { songsToUpdate, updateSongs } from '../src/views/library/themeSongs.ts';
import {
  change,
  enterPresentation,
  openPresentation,
  parkActivePresentation,
  resetEditorSessionsForTests,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { applyTheme } from '../src/views/editor/ops.ts';

const theme: Theme = { ...structuredClone(DEFAULT_THEME), id: 't', name: 'Sunday', rev: 1 };
const bigger = (t: Theme): Theme => ({ ...t, text: { ...t.text, fontSizePx: 120 } });

const WORDS = 'Verse 1\nPlaceholder line one\nPlaceholder line two\n\nVerse 2\nPlaceholder line three';
const song = (id: string, over: Partial<Presentation> = {}): Presentation => ({
  ...songFromParsed(parseLyrics(WORDS), { title: id, theme }),
  id,
  rev: 3,
  ...over,
});
const lyric = (p: Presentation, sec = 0) => p.sections[sec]!.slides[0]!.objects[0] as TextObject;

let hub: { songs: Map<string, Presentation>; theme: Theme; puts: string[]; editing: Record<string, string> };
/** What the hub answers a save of a song with instead of taking it. */
let refuse: Record<string, number>;

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const inLibrary = (id: string) => useLibrary.getState().data.presentations.find((p) => p.id === id)!;
const offer = () => useThemeOffers.getState().t;
const banner = () => {
  const s = useLibrary.getState();
  Object.assign(useLibrary.getInitialState(), { data: s.data });
  const html = renderToStaticMarkup(createElement(ThemeOfferBanner, { themeId: 't' }));
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
};

function start(songs: Presentation[], access?: Record<string, { can: 'view' | 'edit' }>): void {
  hub = { songs: new Map(songs.map((p) => [p.id, p])), theme, puts: [], editing: {} };
  useLibrary.setState({
    data: {
      ...emptyLibrary(),
      themes: [theme],
      presentations: songs,
      ...(access ? { access: { presentations: access, folders: {}, media: {} } } : {}),
    } as never,
  });
}

async function saveTheme(change: (t: Theme) => Theme): Promise<void> {
  openThemeEditor(useLibrary.getState().data.themes[0]!);
  updateThemeDraft('t', change);
  expect(await saveThemeDraft('t')).toBe(true);
  // zustand renders a page without a browser from the state it began with.
  Object.assign(useThemeOffers.getInitialState(), { t: offer() });
}

beforeEach(() => {
  refuse = {};
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = String(url).slice(API_PREFIX.length).split('?')[0]!;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === '/themes/t') return json(200, (hub.theme = { ...body, rev: (hub.theme.rev ?? 1) + 1 }));
    const [, , id, sub] = path.split('/');
    if (sub === 'editing') {
      const name = hub.editing[id!];
      return json(200, {
        holds: null,
        asks: [],
        others: name ? [{ client: 'x', name, slideId: 'some-slide' }] : [],
      });
    }
    const now = hub.songs.get(id!);
    if (!body) return json(200, now);
    hub.puts.push(id!);
    const status = refuse[id!] ?? (now?.rev === body.rev ? 0 : 409);
    if (status) return json(status, { error: { code: status === 409 ? 'conflict' : 'x', message: 'No.' } });
    const saved = { ...body, rev: body.rev + 1 };
    hub.songs.set(id!, saved);
    return json(200, saved);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetThemeDraftsForTests();
  resetEditorSessionsForTests();
  clearUnsavedRegistryForTests();
  useThemeOffers.setState({}, true);
  useToasts.setState({ list: [] });
});

describe('a saved theme is offered to the songs that use it', () => {
  it('counts the songs with the theme, and changes none of them by itself', async () => {
    start([
      song('a'),
      song('b'),
      song('other', { themeId: 'other' }),
      song('none', { themeId: undefined }),
      song('deck', { kind: 'slides' }),
    ]);
    await saveTheme(bigger);
    expect(offer()).toEqual({});
    expect(banner()).toContain('2 songs use this theme and still have the look from before.');
    expect(hub.puts).toEqual([]);
    expect(lyric(inLibrary('a')).style.fontSizePx).toBe(theme.text.fontSizePx);
  });

  it('offers nothing for a new name or another style of new text boxes, or when no song has the theme', async () => {
    start([song('a')]);
    await saveTheme((t) => ({
      ...t,
      name: 'Evening',
      textBoxDefaults: { ...t.textBoxDefaults, fontSizePx: 33 },
    }));
    expect(offer()).toBeUndefined();
    start([song('a', { themeId: 'other' })]);
    await saveTheme(bigger);
    expect(banner().trim()).toBe('');
  });

  it('gives each song what Apply in the editor gives it, words, order and hand-set looks kept', async () => {
    const a = song('a');
    const second = a.sections[1]!.slides[0]!;
    second.overrides = ['style.fontSizePx', 'box'];
    lyric(a, 1).style.fontSizePx = 61;
    lyric(a, 1).box = { x: 1, y: 2, w: 300, h: 200, rotation: 0 };
    start([a, song('b')]);
    await saveTheme(bigger);
    const now = useLibrary.getState().data.themes[0]!;
    // The editor's own way, on the same song.
    openPresentation(a);
    change((p) => applyTheme(p, now), { lockExempt: 'deck' });
    const applied = useEditor.getState().draft!;
    resetEditorSessionsForTests();
    clearUnsavedRegistryForTests();

    await updateSongs('t');
    expect(hub.puts).toEqual(['a', 'b']);
    expect({ ...hub.songs.get('a'), rev: 0 }).toEqual({ ...applied, rev: 0 });
    expect(lyric(inLibrary('a')).style.fontSizePx).toBe(120);
    expect(lyric(inLibrary('a'), 1).style.fontSizePx).toBe(61);
    expect(lyric(inLibrary('a'), 1).box.w).toBe(300);
    expect(inLibrary('a').arrangements).toEqual(a.arrangements);
    expect(offer()).toBeUndefined();
    expect(useToasts.getState().list.at(-1)).toMatchObject({
      kind: 'ok',
      text: '2 songs updated to “Sunday”.',
    });
    expect(songsToUpdate(useLibrary.getState().data.presentations, now)).toEqual([]);
  });

  it('says which songs could not be updated and why, and leaves them as they are', async () => {
    const list = ['fine', 'mine', 'theirs', 'busy', 'stale'].map((id) => song(id));
    start(list, { theirs: { can: 'view' } });
    await saveTheme(bigger);
    await enterPresentation('mine', list[1]);
    change((p) => ({ ...p, title: 'mine, edited' }));
    parkActivePresentation();
    hub.editing.busy = 'Kim';
    hub.songs.set('stale', { ...list[4]!, rev: 9 });

    await updateSongs('t');
    expect(hub.puts).toEqual(['fine', 'stale']);
    const r = offer()!.result!;
    expect(r.updated).toBe(1);
    expect(r.not.map((x) => [x.id, x.why])).toEqual([
      ['mine', 'unsaved'],
      ['theirs', 'view'],
      ['busy', 'editing'],
      ['stale', 'changed'],
    ]);
    expect(notUpdatedLines(r.not)).toEqual([
      'Save or discard your changes first: “mine”.',
      'You can only view “theirs”.',
      'Kim is editing “busy”.',
      'Changed by someone else just now: “stale”.',
    ]);
    for (const id of ['mine', 'theirs', 'busy', 'stale'])
      expect(lyric(inLibrary(id)).style.fontSizePx).toBe(theme.text.fontSizePx);
  });

  it('stops when the hub does not answer, and the rest can be tried again', async () => {
    start(['a', 'b', 'c'].map((id) => song(id)));
    await saveTheme(bigger);
    refuse.b = 503;
    await updateSongs('t');
    expect(hub.puts).toEqual(['a', 'b']);
    expect(offer()!.result!.not.map((x) => [x.id, x.why])).toEqual([
      ['b', 'hub'],
      ['c', 'hub'],
    ]);
    refuse = {};
    await updateSongs('t');
    expect(offer()).toBeUndefined();
    expect(lyric(inLibrary('c')).style.fontSizePx).toBe(120);
  });

  it('updates hundreds of songs', async () => {
    start(Array.from({ length: 300 }, (_, i) => song(`s${i}`)));
    await saveTheme(bigger);
    await updateSongs('t');
    expect(new Set(hub.puts).size).toBe(300);
    expect(offer()).toBeUndefined();
  });
});
