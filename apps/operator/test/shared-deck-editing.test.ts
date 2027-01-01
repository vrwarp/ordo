import type { Media, Presentation, Slide } from '@ordo/domain';
import { API_PREFIX, type ItemAccess } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppMode, AppModeContext } from '../src/components/appMode.ts';
import { type Comment, CommentThread } from '../src/components/Comments.tsx';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { useLibrary } from '../src/state/library.ts';
import {
  type DraftStoreBackend,
  journalFlushNow,
  journalPut,
  journalReadAll,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import { checkStartupDraftRecovery, resetDraftRecoveryForTests } from '../src/state/draftRecovery.ts';
import { useToasts } from '../src/state/toasts.ts';
import { clearUnsavedRegistryForTests, useUnsaved } from '../src/state/unsaved.ts';
import { ClosedBar } from '../src/views/editor/ClosedBar.tsx';
import { closedTo, closedWords, mayBeSong } from '../src/views/editor/deckAccess.ts';
import { asCopy, copyAndOpen, saveAsCopy, withoutOthers } from '../src/views/editor/deckCopy.ts';
import {
  change,
  closedNow,
  dropDraft,
  enterPresentation,
  flushDeck,
  openPresentation,
  refuseDeck,
  resetEditorSessionsForTests,
  save,
  savePresentationById,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { insertBlocked } from '../src/views/editor/insertKinds.ts';
import { mediaTabOf, mediaTabs, namesIn } from '../src/views/editor/mediaTabs.ts';
import { savedByWords } from '../src/views/editor/RevisionsDialog.tsx';

/* The editor for decks that are shared (design/34 §4.2): looking only, refused saves, and drafts that become copies. */

const HASH = 'a'.repeat(64);
const image = (id: string, mediaId: string) => ({
  id,
  type: 'image' as const,
  mediaId,
  box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
  fit: 'contain' as const,
  opacity: 1,
  radius: 0,
});
const deck = (over: Partial<Presentation> = {}, slide: Partial<Slide> = {}): Presentation => ({
  id: 'd1',
  rev: 3,
  title: 'Sermon',
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 's', label: 'Slides', short: 'S', slides: [{ id: 'one', objects: [], ...slide }] }],
  arrangements: [],
  archived: false,
  ...over,
});
const media = (id: string): Media =>
  ({ id, rev: 1, name: id, kind: 'image', state: 'ready', tags: [] }) as unknown as Media;

const EDIT: ItemAccess = { can: 'edit', owner: { id: 'u2', name: 'Maria' } };
const VIEW: ItemAccess = { can: 'view', owner: { id: 'u2', name: 'Maria' } };
/** The library with this deck as the hub describes it; `undefined`: a hub without accounts. */
function library(
  access: ItemAccess | undefined | 'none',
  decks: Presentation[] = [deck()],
  pics: string[] = [],
) {
  useLibrary.setState({
    loaded: true,
    data: {
      ...emptyLibrary(),
      presentations: decks,
      media: pics.map(media),
      ...(access === 'none'
        ? {}
        : { access: { presentations: access ? { d1: access } : {}, folders: {}, media: {} } }),
    },
  });
}

type Sent = { method: string; path: string; body?: Presentation };
/** The hub: `answer` says what a request gets, `[status, body]`. */
function hub(answer: (r: Sent) => [number, unknown]): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const r: Sent = {
      method: init.method ?? 'GET',
      path: String(url).slice(API_PREFIX.length),
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as Presentation } : {}),
    };
    sent.push(r);
    const [status, body] = answer(r);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return sent;
}
const refuse = (status: number, code: string): [number, unknown] => [
  status,
  { error: { code, message: `the hub says ${code}` } },
];
const rename = (title: string) => change((p) => ({ ...p, title }));
const toasts = () => useToasts.getState().list.map((t) => t.text);

class MemoryJournal implements DraftStoreBackend {
  data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
}

beforeEach(() => {
  setDraftJournalBackendForTests(new MemoryJournal());
  resetDraftRecoveryForTests();
  resetEditorSessionsForTests();
  clearUnsavedRegistryForTests();
  useToasts.setState({ list: [] });
  vi.stubGlobal('location', { hash: '', href: 'http://decks.localhost/' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a deck one can only view', () => {
  it('stays as it is, whatever asks, and nothing of it is saved', async () => {
    const sent = hub(() => [200, deck()]);
    library(VIEW);
    openPresentation(deck());
    rename('Mine now');
    rename('Mine now, really');
    undo();
    expect(useEditor.getState().draft?.title).toBe('Sermon');
    expect(useEditor.getState().dirty).toBe(false);
    expect(toasts(), 'said once').toEqual(['You can only view this deck. Make a copy to change it.']);
    expect(await save()).toBe(false);
    await flushDeck('d1');
    expect(sent).toEqual([]);
  });

  it('may be changed with can edit, by its owner, just made, and on a hub without accounts', () => {
    for (const a of [EDIT, { can: 'own' as const, mine: true as const }, undefined, 'none' as const]) {
      library(a);
      resetEditorSessionsForTests();
      openPresentation(deck());
      rename('New name');
      expect(useEditor.getState().draft?.title, JSON.stringify(a)).toBe('New name');
    }
  });

  it('says why nothing can be put into it, not that a service has it', () => {
    const slide = deck().sections[0]!.slides[0];
    expect(insertBlocked({ readOnly: true, slide, why: 'You can only view this deck.' })).toBe(
      'You can only view this deck.',
    );
    expect(insertBlocked({ readOnly: true, slide })).toMatch(/live/);
  });
});

describe('access that changes while the deck is open', () => {
  it.each([
    [403, 'view_only', 'view'],
    [404, 'not_found', 'gone'],
  ] as const)('a save refused with %s %s closes the deck and keeps the draft', async (status, code, why) => {
    const sent = hub(() => refuse(status, code));
    library(EDIT);
    openPresentation(deck());
    rename('My work');
    expect(await save()).toBe(false);
    expect(closedNow('d1')).toBe(why);
    expect(useEditor.getState()).toMatchObject({ dirty: true, saving: false, conflict: false });
    expect(useEditor.getState().draft?.title).toBe('My work');
    expect(useUnsaved.getState().items['pres:d1'], 'still guarded').toBeTruthy();
    // Not asked again, and no code or red toast: the editor's line says it.
    await save();
    expect(sent.filter((r) => r.method === 'PUT')).toHaveLength(1);
    expect(toasts()).toEqual([]);
  });

  it('given back: open again as soon as the library says so', () => {
    library(EDIT);
    openPresentation(deck());
    refuseDeck('d1', 'gone');
    rename('no');
    expect(useEditor.getState().draft?.title).toBe('Sermon');
    library({ ...EDIT });
    expect(closedNow('d1')).toBeUndefined();
    rename('yes');
    expect(useEditor.getState().draft?.title).toBe('yes');
  });

  it('the refusal of one deck closes no other', () => {
    library(EDIT);
    refuseDeck('d1', 'gone');
    expect(closedNow('d2')).toBeUndefined();
    refuseDeck('d2', 'view');
    expect([closedNow('d1'), closedNow('d2')]).toEqual(['gone', 'view']);
    refuseDeck('d1', undefined);
    expect([closedNow('d1'), closedNow('d2')]).toEqual([undefined, 'view']);
  });

  it('without accounts a 404 is what it was: an error, and the deck stays open to change', async () => {
    hub(() => refuse(404, 'not_found'));
    library('none');
    openPresentation(deck());
    rename('My work');
    await save();
    expect(closedNow('d1')).toBeUndefined();
    expect(toasts().join()).toContain('the hub says not_found');
    expect(closedTo({}, 'd1', { why: 'gone', at: undefined })).toBeUndefined();
  });

  it('a draft left open elsewhere is kept, and told how to keep it for good', async () => {
    const other = deck({ id: 'd2', title: 'Other' });
    hub((r) => (r.method === 'GET' ? [200, other] : refuse(403, 'view_only')));
    library(EDIT, [deck(), other]);
    openPresentation(deck());
    rename('My work');
    await enterPresentation('d2');
    expect(useEditor.getState().id).toBe('d2');
    expect(await savePresentationById('d1')).toBe(false);
    expect(toasts().join()).toContain('You can no longer edit “My work”');
    await enterPresentation('d1');
    expect(useEditor.getState().draft?.title).toBe('My work');
    expect(closedNow('d1')).toBe('view');
  });

  it('a deck that is gone does not open from the copy on this computer; without accounts it does', async () => {
    hub(() => refuse(404, 'not_found'));
    library(undefined, []);
    await enterPresentation('d1', deck());
    expect(useEditor.getState().id).toBeUndefined();
    expect(useEditor.getState().loadError).toMatch(/not shared with you/);
    resetEditorSessionsForTests();
    library('none');
    await enterPresentation('d1', deck());
    expect(useEditor.getState().draft?.title).toBe('Sermon');
  });

  it('a picture that is not theirs: the draft is kept and the deck stays open to take it out', async () => {
    hub(() => refuse(403, 'not_yours_to_use'));
    library(EDIT);
    openPresentation(deck());
    rename('With a picture');
    expect(await save()).toBe(false);
    const s = useEditor.getState();
    expect(s.notYours).toBe(s.draft);
    expect(closedNow('d1')).toBeUndefined();
    rename('Without it');
    expect(useEditor.getState().notYours).not.toBe(useEditor.getState().draft);
  });
});

describe('the line over a closed deck', () => {
  const bar = (why: 'view' | 'gone', unsaved: boolean, decks = true) =>
    renderToStaticMarkup(
      createElement(
        AppModeContext.Provider,
        { value: { decks } as AppMode },
        createElement(ClosedBar, { p: deck(), why, unsaved }),
      ),
    );
  it('offers a copy, and never the loss of changes without asking', () => {
    expect(bar('view', false)).toContain('You can view this deck. Make a copy to change it.');
    expect(bar('view', false)).toMatch(/>Make a copy</);
    expect(bar('view', false)).not.toContain('Discard');
    expect(bar('view', true)).toMatch(/>Save as your own copy<.*>Discard my changes</);
    expect(bar('gone', true)).toMatch(/no longer shared with you.*>Save as your own copy</);
    expect(bar('gone', false)).toMatch(/no longer shared with you.*>Back to decks</);
    expect(bar('gone', false)).not.toContain('copy');
  });
  it('says Booth in Booth, where a copy is the church’s', () => {
    expect(closedWords('gone', false, false)).toContain('no longer shared with Booth');
    expect(bar('gone', true, false)).toMatch(/>Save as a copy</);
  });
});

describe('a copy of one’s own', () => {
  it('is new, unarchived, and leaves a folder it may not be put into', () => {
    library(VIEW);
    const p = deck({ folderId: 'f', archived: true, createdAt: 'x', updatedAt: 'y' });
    const c = asCopy(p, useLibrary.getState().data);
    expect(c).toMatchObject({ rev: 1, archived: false });
    expect(c.id).not.toBe('d1');
    expect(c).not.toHaveProperty('folderId');
    expect(c).not.toHaveProperty('createdAt');
    expect(p.folderId, 'the deck itself is untouched').toBe('f');
  });

  it('the draft becomes the copy, opens, and is unsaved nowhere any more', async () => {
    const sent = hub((r) => [200, { ...r.body, rev: 1 }]);
    library(EDIT);
    openPresentation(deck());
    rename('My work');
    refuseDeck('d1', 'view');
    expect(await copyAndOpen(useEditor.getState().draft!, true)).toBe(true);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/presentations?copyOf=d1' });
    expect(sent[0]!.body!.title).toMatch(/^My work \(/);
    expect(useUnsaved.getState().items['pres:d1']).toBeUndefined();
    expect(useEditor.getState().draft?.title).toBe('Sermon');
    expect(location.hash).toContain(sent[0]!.body!.id);
  });

  it('a copy the hub does not take loses nothing', async () => {
    hub(() => refuse(507, 'disk'));
    library(EDIT);
    openPresentation(deck());
    rename('My work');
    refuseDeck('d1', 'view');
    expect(await copyAndOpen(useEditor.getState().draft!, true)).toBe(false);
    expect(useEditor.getState()).toMatchObject({ dirty: true });
    expect(useEditor.getState().draft?.title).toBe('My work');
    expect(useUnsaved.getState().items['pres:d1']).toBeTruthy();
    expect(toasts().join()).toContain('Could not make a copy: the hub says disk');
  });

  it('of a deck that is gone: without the pictures that went with it, and says how many', async () => {
    const shape = {
      id: 'sh',
      type: 'shape',
      shape: 'path',
      box: { x: 0, y: 0, w: 1, h: 1, rotation: 0 },
      opacity: 1,
      radius: 0,
      geom: { ref: HASH },
    } as unknown as Slide['objects'][number];
    const draft = deck(
      { backgroundMediaId: 'hers' },
      { objects: [image('a', 'hers'), image('b', 'shared'), shape] },
    );
    const sent = hub((r) =>
      JSON.stringify(r.body).includes('hers') ? refuse(403, 'not_yours_to_use') : [200, r.body],
    );
    library(undefined, [], ['shared']);
    const r = await saveAsCopy(draft);
    expect(sent.map((x) => x.path)).toEqual(['/presentations', '/presentations']);
    expect(r.saved.sections[0]!.slides[0]!.objects.map((o) => o.id)).toEqual(['b']);
    expect(r.saved).not.toHaveProperty('backgroundMediaId');
    expect(r.left).toBe(3);
  });

  it('leaves the deck alone when every picture may be used', () => {
    const p = deck({}, { objects: [image('a', 'x')] });
    expect(withoutOthers(p, () => true, false)).toEqual({ p, left: 0 });
  });

  it('dropping the draft of a deck not open leaves the open one alone', () => {
    library(EDIT, [deck(), deck({ id: 'd2' })]);
    openPresentation(deck());
    rename('Work');
    dropDraft('d2');
    expect(useEditor.getState().draft?.title).toBe('Work');
  });
});

describe('drafts found at the start', () => {
  const stored = async (draft = deck({ title: 'My work' })) => {
    journalPut('pres:d1', {
      kind: 'presentation',
      id: 'd1',
      base: deck(),
      draft,
      updatedAt: Date.now(),
    });
    await journalFlushNow();
  };
  const answers = async (v: 'restore' | 'discard') => {
    const mod = await import('../src/components/Confirm.tsx');
    return vi.spyOn(mod, 'choiceDialog').mockResolvedValue(v);
  };

  it.each([
    ['gone', () => library(undefined, [])],
    ['only to be viewed', () => library(VIEW)],
  ])('of a deck that is %s now: kept as a copy', async (_what, set) => {
    const sent = hub((r) => (r.method === 'GET' ? refuse(404, 'not_found') : [200, r.body]));
    set();
    await stored();
    const dialog = await answers('restore');
    await checkStartupDraftRecovery('edit');
    expect(dialog.mock.calls[0]![0].text).toContain('Your version will be saved as a copy');
    expect(sent.find((r) => r.method === 'POST')!.body!.title).toMatch(/^My work \(/);
    await journalFlushNow();
    expect(await journalReadAll()).toEqual([]);
  });

  it('stays in store when the hub does not answer, and when the copy fails', async () => {
    library(undefined, []);
    await stored();
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('network');
    });
    const dialog = await answers('restore');
    await checkStartupDraftRecovery('edit');
    expect(dialog, 'nothing is known, so nothing is asked').not.toHaveBeenCalled();
    expect(await journalReadAll()).toHaveLength(1);

    resetDraftRecoveryForTests();
    hub((r) => (r.method === 'GET' ? refuse(404, 'not_found') : refuse(500, 'broken')));
    await checkStartupDraftRecovery('edit');
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(await journalReadAll()).toHaveLength(1);
    expect(toasts().join()).toContain('could not be saved as a copy yet');
  });

  it('without accounts one of a deck that is gone is dropped, as before', async () => {
    const sent = hub(() => [200, {}]);
    library('none', []);
    await stored();
    const dialog = await answers('restore');
    await checkStartupDraftRecovery('edit');
    expect(dialog).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(await journalReadAll()).toEqual([]);
  });
});

describe('whose media', () => {
  const held = (mine: boolean): ItemAccess =>
    ({ can: mine ? 'own' : 'view', held: true, ...(mine ? { mine } : {}) }) as ItemAccess;
  it('shared, mine, or in this deck', () => {
    expect(mediaTabOf({ can: 'edit' }, 'decks')).toBe('shared');
    expect(mediaTabOf(held(true), 'booth')).toBe('mine');
    expect(mediaTabOf(held(false), 'decks')).toBe('deck');
    // Uploaded a moment ago: not described yet.
    expect([mediaTabOf(undefined, 'decks'), mediaTabOf(undefined, 'booth')]).toEqual(['mine', 'shared']);
  });
  it('a PIN has nothing of its own, and "In this deck" is there only when something is', () => {
    const access = { a: held(false), b: held(true) };
    const items = [media('a'), media('b')];
    const inDeck = namesIn(deck({}, { objects: [image('o', 'a')] }));
    // An empty box, a line break or a quote before it does not hide it.
    expect(namesIn([{ text: '' }, { text: 'a\n"b"' }, image('o', 'a')]).has('a')).toBe(true);
    expect(mediaTabs(items, access, 'decks', true, inDeck)).toEqual(['shared', 'mine', 'deck']);
    expect(mediaTabs(items, access, 'booth', false, inDeck)).toEqual(['shared', 'deck']);
    expect(mediaTabs(items, access, 'decks', true, new Set())).toEqual(['shared', 'mine']);
  });
});

describe('names', () => {
  it('a version shows the person, not the role and address beside the name', () => {
    expect(savedByWords('Maria (edit@192.0.2.4)')).toBe('Maria');
    expect(savedByWords('Maria (Anna), Booth computer (operate@192.0.2.4)')).toBe(
      'Maria (Anna), Booth computer',
    );
    expect(savedByWords('operate@::1')).toBe('With a PIN');
    expect(savedByWords(undefined)).toBe('');
  });

  it('whoever may only look deletes their own comment and resolves none', () => {
    const c = (id: string, mine?: true): Comment => ({
      id,
      slideId: 'one',
      name: id,
      text: 'hello',
      at: '2026-11-01T10:00:00Z',
      ...(mine ? { mine } : {}),
      ...(id === 'a' ? {} : { replyTo: 'a' }),
    });
    const html = renderToStaticMarkup(
      createElement(CommentThread, {
        first: c('a'),
        answers: [c('b', true)],
        onAnswer: async () => true,
        onDelete: () => undefined,
        mayDelete: (x: Comment) => !!x.mine,
      }),
    );
    expect(html).toContain('Delete b’s comment');
    expect(html).not.toContain('Delete a’s comment');
    expect(html).not.toContain('Resolve');
  });

  it('songs are Booth’s: a deck becomes one there, and someone’s own only by them', () => {
    const lib = (a: ItemAccess) => ({ access: { presentations: { d1: a }, folders: {}, media: {} } });
    expect(mayBeSong({}, 'd1', true)).toBe(true);
    expect(mayBeSong(lib({ can: 'edit' }), 'd1', false)).toBe(true);
    expect(mayBeSong(lib({ can: 'edit' }), 'd1', true)).toBe(false);
    expect(mayBeSong(lib(EDIT), 'd1', false)).toBe(false);
  });
});
