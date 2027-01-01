import type { Presentation } from '@ordo/domain';
import { API_PREFIX, type AuthMeRes, type ItemAccess } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as confirmMod from '../src/components/Confirm.tsx';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { copyDeck } from '../src/decks/actions.ts';
import { slidesFrom } from '../src/decks/slidesFrom.ts';
import { freeName } from '../src/lib/copyName.ts';
import {
  type DraftStoreBackend,
  journalFlushNow,
  journalReadAll,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import { checkStartupDraftRecovery, resetDraftRecoveryForTests } from '../src/state/draftRecovery.ts';
import { useLibrary } from '../src/state/library.ts';
import { startApp, useSession } from '../src/state/session.ts';
import { guardedLogout } from '../src/state/signOut.ts';
import { useLocks } from '../src/state/slideLocks.ts';
import { useToasts } from '../src/state/toasts.ts';
import { clearUnsavedRegistryForTests, useUnsaved } from '../src/state/unsaved.ts';
import { asksName } from '../src/views/editor/DeckTools.tsx';
import { saveAsCopy } from '../src/views/editor/deckCopy.ts';
import {
  change,
  flushDeck,
  openPresentation,
  resetEditorSessionsForTests,
  save,
  savePresentationById,
  selectSlide,
  setAutoSave,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { followJob } from '../src/views/editor/original.ts';
import { goesBack } from '../src/views/editor/PresentationPanel.tsx';
import { followReimport, reimportRunning, useReimport } from '../src/views/editor/pptxJobs.ts';
import { restoreWords, RevisionsDialog } from '../src/views/editor/RevisionsDialog.tsx';
import { savesItself } from '../src/views/editor/useDeckEditing.ts';

/* Unsaved work: Decks saves by itself, from every page, and nothing typed is lost or said wrongly. */

const deck = (over: Partial<Presentation> = {}): Presentation => ({
  id: 'd1',
  rev: 3,
  title: 'Sermon',
  kind: 'slides',
  meta: { tags: [] },
  sections: [
    {
      id: 's',
      label: 'Slides',
      short: 'S',
      slides: [
        { id: 'one', objects: [], notes: 'one' },
        { id: 'two', objects: [], notes: 'two' },
      ],
    },
  ],
  arrangements: [],
  archived: false,
  ...over,
});
const EDIT: ItemAccess = { can: 'edit', owner: { id: 'u2', name: 'Maria' } };
function library(access: ItemAccess | 'none' | 'gone', decks: Presentation[] = [deck()]) {
  useLibrary.setState({
    loaded: true,
    data: {
      ...emptyLibrary(),
      presentations: access === 'gone' ? decks.filter((p) => p.id !== 'd1') : decks,
      ...(access === 'none'
        ? {}
        : { access: { presentations: access === 'gone' ? {} : { d1: access }, folders: {}, media: {} } }),
    },
  });
}

type Sent = { method: string; path: string; body?: Presentation };
type Answer = [number, unknown] | 'away';
function hub(answer: (r: Sent) => Answer | Promise<Answer>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const r: Sent = {
      method: init.method ?? 'GET',
      path: String(url).slice(API_PREFIX.length),
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as Presentation } : {}),
    };
    sent.push(r);
    const a = await answer(r);
    if (a === 'away') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(a[1]), {
      status: a[0],
      headers: { 'content-type': 'application/json' },
    });
  });
  return sent;
}
const refuse = (status: number, code: string): Answer => [
  status,
  { error: { code, message: `the hub says ${code}` } },
];
const saves = (r: Sent): Answer => [200, { ...r.body, rev: (r.body?.rev ?? 0) + 1 }];
const rename = (title: string) => change((p) => ({ ...p, title }));
const note = (id: string, notes: string) =>
  change((p) => ({
    ...p,
    sections: p.sections.map((s) => ({
      ...s,
      slides: s.slides.map((x) => (x.id === id ? { ...x, notes } : x)),
    })),
  }));
const toasts = () => useToasts.getState().list.map((t) => t.text);
const item = (id = 'd1') => useUnsaved.getState().items[`pres:${id}`];
const notesOf = (p: Presentation | undefined) => p?.sections.flatMap((s) => s.slides.map((x) => x.notes));

class MemoryJournal implements DraftStoreBackend {
  data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
}
let journal: MemoryJournal;
/** A page load: what is on the computer stays, what was in memory is gone. */
function load(): void {
  resetEditorSessionsForTests();
  setDraftJournalBackendForTests(journal);
  resetDraftRecoveryForTests();
  clearUnsavedRegistryForTests();
}

const reload = vi.fn();
beforeEach(() => {
  journal = new MemoryJournal();
  setDraftJournalBackendForTests(journal);
  load();
  startApp('booth');
  setAutoSave(undefined);
  useSession.setState({ status: 'ready', me: undefined, offlinePerson: undefined, ended: undefined });
  useToasts.setState({ list: [] });
  vi.stubGlobal('location', { hash: '#/', href: 'http://decks.localhost/', reload });
});
afterEach(() => {
  startApp('booth');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  reload.mockClear();
});
const decks = () => {
  startApp('decks');
  savesItself();
};

describe('leaving a deck', () => {
  it('saves what was typed while the save before it was still on its way', async () => {
    library(EDIT);
    decks();
    let go: (a: Answer) => void = () => undefined;
    const slow = new Promise<Answer>((r) => {
      go = r;
    });
    let first = true;
    const sent = hub(async (r) => {
      if (first) {
        first = false;
        await slow;
      }
      return saves(r);
    });
    openPresentation(deck());
    rename('Half a ti');
    const running = save();
    rename('Half a title, and the rest');
    const left = flushDeck('d1');
    go([200, {}]);
    await Promise.all([running, left]);
    expect(sent.map((r) => r.body?.title)).toEqual(['Half a ti', 'Half a title, and the rest']);
    expect(sent.every((r) => r.path.includes('auto=1'))).toBe(true);
    expect(item()).toBeUndefined();
  });

  it('a hub that is away, or a sign-in that ended, is not told at every try; the draft stays', async () => {
    library(EDIT);
    decks();
    openPresentation(deck());
    rename('Mine');
    hub(() => 'away');
    await save();
    await item()!.keep!();
    hub(() => refuse(401, 'unauthorized'));
    await save();
    expect(toasts()).toEqual([]);
    expect(item()).toBeTruthy();
    // Something else is told, once, and again when it has changed.
    hub(() => refuse(413, 'too_large'));
    await save();
    await item()!.keep!();
    expect(toasts()).toEqual(['Could not save: the hub says too_large']);
    hub(saves);
    await save();
    rename('Mine again');
    hub(() => refuse(413, 'too_large'));
    await save();
    expect(toasts()).toHaveLength(2);
  });

  it('in Booth a save that fails says so each time, as before', async () => {
    library('none');
    openPresentation(deck());
    rename('Mine');
    hub(() => 'away');
    await save();
    await save();
    const AWAY = 'Could not save: No connection. Check the network and try again.';
    expect(toasts()).toEqual([AWAY, AWAY]);
  });

  it('a deck left behind that does not merge opens no page by itself in Decks', async () => {
    library(EDIT, [deck(), deck({ id: 'd2' })]);
    decks();
    openPresentation(deck());
    rename('Mine');
    openPresentation(deck({ id: 'd2' }));
    location.hash = '#/present/d2';
    hub(() => refuse(409, 'conflict'));
    expect(await savePresentationById('d1')).toBe(false);
    expect(location.hash).toBe('#/present/d2');
    expect(useEditor.getState().id).toBe('d2');
    expect(item()).toBeTruthy();
    // In Booth somebody asked for the save, and is taken to the question.
    setAutoSave(undefined);
    expect(await savePresentationById('d1')).toBe(false);
    expect(location.hash).toBe('#/edit/d1');
  });
});

describe('"Save all & Sign out" with a deck that is not there for this person any more', () => {
  const out = async (sent: Sent[]) => {
    vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue('save');
    await guardedLogout();
    return sent.map((r) => `${r.method} ${r.path.split('?')[0]}`);
  };
  it.each([
    ['decks', true],
    ['decks', false],
    ['booth', true],
    ['booth', false],
  ] as const)('in %s, still in the editor: %s: one copy of their own, then signed out', async (app, open) => {
    library(EDIT, [deck(), deck({ id: 'd2' })]);
    if (app === 'decks') decks();
    openPresentation(deck());
    rename("Ben's work");
    if (!open) openPresentation(deck({ id: 'd2' }));
    library('gone', [deck({ id: 'd2' })]);
    const sent = hub((r) => {
      if (r.method === 'PUT') return refuse(404, 'not_found');
      return r.path === '/presentations' ? [200, r.body] : [200, {}];
    });
    const asked = await out(sent);
    expect(asked.filter((x) => x === 'POST /presentations')).toHaveLength(1);
    expect(asked).toContain('POST /auth/logout');
    expect(sent.find((r) => r.path === '/presentations')!.body!.title).toMatch(/^Ben's work \(/);
    expect(toasts().join()).toMatch(/^Saved as (your own|a) copy/);
    expect(item()).toBeUndefined();
  });

  it('stays signed in, and says so, when the hub does not answer', async () => {
    library(EDIT);
    decks();
    openPresentation(deck());
    rename('Mine');
    const asked = await out(hub(() => 'away'));
    expect(asked).not.toContain('POST /auth/logout');
    expect(toasts()).toEqual([
      '“Mine” is not saved yet, so you are still signed in. Your changes are kept on this computer.',
    ]);
    expect(item()).toBeTruthy();
  });
});

describe('a reload with the editor open', () => {
  const crash = async (title = 'An hour of work') => {
    openPresentation(deck());
    rename(title);
    await journalFlushNow();
    load();
  };
  const answer = (v: 'restore' | 'discard') =>
    vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue(v as never);

  it('opens the deck again and still asks; what is clicked before the answer changes nothing', async () => {
    library('none');
    await crash();
    openPresentation(deck());
    selectSlide('two');
    await journalFlushNow();
    expect(await journalReadAll()).toHaveLength(1);
    const asked = answer('restore');
    await checkStartupDraftRecovery('edit');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(useEditor.getState()).toMatchObject({ id: 'd1', dirty: true });
    expect(useEditor.getState().draft?.title).toBe('An hour of work');
    // It is this page's draft now: a crash after that offers it once more, and once only.
    await journalFlushNow();
    load();
    expect(await journalReadAll()).toHaveLength(1);
  });

  it('asks nothing when the save had landed and only this page’s copy of the library is older', async () => {
    library('none');
    const asked = answer('restore');
    const landed = { ...deck({ title: 'An hour of work' }), rev: 4 };
    await crash();
    hub(() => [200, landed]);
    await checkStartupDraftRecovery('edit');
    expect(asked).not.toHaveBeenCalled();
    expect(await journalReadAll()).toHaveLength(0);

    // The hub has something else, or does not answer: the words are offered.
    for (const a of [[200, { ...landed, title: 'Sermon' }], 'away'] as Answer[]) {
      await crash();
      hub(() => a);
      asked.mockClear();
      await checkStartupDraftRecovery('edit');
      expect(asked).toHaveBeenCalledTimes(1);
    }
  });

  it('a hub that says nothing holds the question for a moment only', async () => {
    library('none');
    const asked = answer('restore');
    await crash();
    hub(() => new Promise<Answer>(() => undefined));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const done = checkStartupDraftRecovery('edit');
      await vi.advanceTimersByTimeAsync(5000);
      await done;
    } finally {
      vi.useRealTimers();
    }
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('a second reload before anyone answered loses neither draft', async () => {
    library('none');
    openPresentation(deck());
    note('one', 'from before');
    await journalFlushNow();
    load();
    openPresentation(deck());
    note('two', 'typed at once');
    await journalFlushNow();
    load();
    openPresentation(deck());
    const asked = answer('restore');
    await checkStartupDraftRecovery('edit');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(notesOf(useEditor.getState().draft)).toEqual(['from before', 'typed at once']);
  });

  it('is put together with what was typed before the answer', async () => {
    library('none');
    openPresentation(deck());
    note('one', 'from before');
    await journalFlushNow();
    load();
    openPresentation(deck({ rev: 4 }));
    note('two', 'typed since');
    const asked = answer('restore');
    await checkStartupDraftRecovery('edit');
    expect(asked.mock.calls[0]![0].text.match(/•/g), 'what is typed here is not from earlier').toHaveLength(
      1,
    );
    const { draft, canUndo } = useEditor.getState();
    expect(notesOf(draft)).toEqual(['from before', 'typed since']);
    expect(draft?.rev, 'it saves over what the hub has').toBe(4);
    expect(canUndo).toBe(true);
  });

  it('when the two cannot be put together, Booth keeps both and says so; Decks keeps the older slide hidden', async () => {
    library('none');
    openPresentation(deck());
    note('one', 'from before');
    await journalFlushNow();
    const kept = structuredClone(journal.data);
    load();
    openPresentation(deck());
    note('one', 'typed since');
    answer('restore');
    await checkStartupDraftRecovery('edit');
    expect(notesOf(useEditor.getState().draft)).toEqual(['typed since', 'two']);
    expect(toasts().join()).toContain('offered again next time');
    await journalFlushNow();
    expect(await journalReadAll()).toHaveLength(2);

    journal.data = kept;
    load();
    useToasts.setState({ list: [] });
    decks();
    openPresentation(deck());
    note('one', 'typed since');
    await checkStartupDraftRecovery('edit');
    expect(notesOf(useEditor.getState().draft)).toEqual(['typed since', 'from before', 'two']);
    expect(useEditor.getState().draft!.sections[0]!.slides.map((s) => !!s.hidden)).toEqual([
      false,
      true,
      false,
    ]);
    expect(toasts().join()).toContain('The restored version is right after it, hidden.');
  });

  it('in Decks what is restored is saved by Decks itself, with the editor never opened', async () => {
    library(EDIT);
    await crash('Written on the train');
    setAutoSave(undefined);
    startApp('decks');
    answer('restore');
    await checkStartupDraftRecovery('edit');
    const sent = hub(saves);
    expect(await item()!.keep!()).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', body: { title: 'Written on the train' } });
    expect(sent[0]!.path).toContain('auto=1');
    await journalFlushNow();
    expect(await journalReadAll()).toEqual([]);
  });

  it('"Discard all" removes what was asked about, not what is typed here', async () => {
    library('none', [deck(), deck({ id: 'd2' })]);
    await crash();
    openPresentation(deck({ id: 'd2' }));
    rename('Typed here');
    answer('discard');
    await checkStartupDraftRecovery('edit');
    await journalFlushNow();
    expect((await journalReadAll()).map((d) => d.key)).toEqual(['pres:d2']);
  });

  it('Save after "Discard" and after "Restore" leaves nothing to ask about', async () => {
    library('none');
    await crash();
    openPresentation(deck());
    answer('restore');
    await checkStartupDraftRecovery('edit');
    hub(saves);
    expect(await save()).toBe(true);
    await journalFlushNow();
    expect(await journalReadAll()).toEqual([]);
  });
});

describe('a draft that never reached the hub, in Decks', () => {
  /** The page locks of the browser: what is in `open` is held by a tab that is still there. */
  const open = new Set<string>();
  const WORDS = 'An hour of work';
  const SAVED = 'Saved changes you made earlier to “An hour of work”.';
  const https = () =>
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, ...rest: unknown[]) => {
          if (name.startsWith('ordo-page-')) open.add(name);
          return (rest.at(-1) as () => unknown)();
        },
        query: async () => ({ held: [...open].map((name) => ({ name })) }),
      },
    });
  const crash = async (title = WORDS) => {
    decks();
    library(EDIT);
    openPresentation(deck());
    rename(title);
    await journalFlushNow();
    load();
    open.clear();
  };
  const hubHas = (p: Presentation, put: (r: Sent) => Answer | Promise<Answer> = saves) =>
    hub((r) => (r.method === 'PUT' ? put(r) : [200, p]));
  const start = async () => {
    const asked = vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue('discard' as never);
    await checkStartupDraftRecovery('edit');
    return asked.mock.calls.length;
  };
  const drafts = async () => (await journalReadAll()).filter((d) => d.entry.kind === 'presentation');
  beforeEach(() => {
    open.clear();
    https();
  });

  it('is saved without a question when nobody changed the deck, as a version of its own, and it is said then', async () => {
    await crash();
    const sent = hubHas(deck());
    expect(await start()).toBe(0);
    expect(toasts()).toEqual([]);
    expect((await drafts()).map((d) => (d.entry.draft as Presentation).title)).toEqual([WORDS]);
    expect(await item()!.keep!()).toBe(true);
    const put = sent.find((r) => r.method === 'PUT')!;
    expect(put.body).toMatchObject({ title: WORDS, rev: 3 });
    expect(put.path).not.toContain('auto=1');
    expect(toasts()).toEqual([SAVED]);
    expect(await drafts()).toEqual([]);
    // The next save is an ordinary one, and says nothing.
    openPresentation({ ...deck({ title: WORDS }), rev: 4 });
    rename('And more');
    expect(await save()).toBe(true);
    expect(sent.at(-1)!.path).toContain('auto=1');
    expect(toasts()).toEqual([SAVED]);
  });

  it('stays until the hub has it: a save that fails keeps it, for the next try and the next start', async () => {
    await crash();
    hubHas(deck(), () => 'away');
    expect(await start()).toBe(0);
    expect(await item()!.keep!()).toBe(false);
    expect(toasts()).toEqual([]);
    expect(await drafts()).toHaveLength(1);
    load();
    open.clear();
    hubHas(deck());
    expect(await start()).toBe(0);
    expect(await item()!.keep!()).toBe(true);
    expect(toasts()).toEqual([SAVED]);
    expect(await drafts()).toEqual([]);
  });

  it('meets somebody who saves right after the look: theirs stays, and mine beside it', async () => {
    await crash();
    const theirs = { ...deck(), rev: 4 };
    theirs.sections = [
      {
        ...theirs.sections[0]!,
        slides: [{ id: 'one', objects: [], notes: 'theirs' }, theirs.sections[0]!.slides[1]!],
      },
    ];
    const sent = hubHas(deck(), (r) =>
      r.body!.rev === 4 ? saves(r) : [409, { error: { code: 'conflict', message: 'x', current: theirs } }],
    );
    expect(await start()).toBe(0);
    expect(await item()!.keep!()).toBe(true);
    const last = sent.filter((r) => r.method === 'PUT').at(-1)!.body!;
    expect(last).toMatchObject({ rev: 4, title: WORDS });
    expect(notesOf(last)).toEqual(['theirs', 'two']);
  });

  it('is asked about when somebody else changed the deck, or the hub does not say', async () => {
    await crash();
    const sent = hubHas({ ...deck({ title: 'Theirs' }), rev: 4 });
    expect(await start()).toBe(1);
    expect(sent.filter((r) => r.method === 'PUT')).toEqual([]);
    await crash();
    hub(() => 'away');
    expect(await start()).toBe(1);
  });

  it('is asked about when the deck may only be viewed now', async () => {
    await crash();
    library({ ...EDIT, can: 'view' });
    hubHas(deck());
    expect(await start()).toBe(1);
  });

  it('is asked about when two pages left one of the same deck', async () => {
    await crash();
    openPresentation(deck());
    note('two', 'more');
    await journalFlushNow();
    load();
    open.clear();
    hubHas(deck());
    expect(await start()).toBe(1);
  });

  it('of a tab that is open is left to it; without https nobody can tell, and it is asked about', async () => {
    await crash();
    const [d] = await drafts();
    open.add(`ordo-page-${d!.entry.page}`);
    const sent = hubHas(deck());
    expect(await start()).toBe(0);
    expect(sent).toEqual([]);
    expect(await drafts()).toHaveLength(1);

    vi.stubGlobal('navigator', {});
    resetDraftRecoveryForTests();
    expect(await start()).toBe(1);
    expect(sent.filter((r) => r.method === 'PUT')).toEqual([]);
  });

  it('is asked about when it waits for Done on a phone', async () => {
    await crash();
    const [d] = await drafts();
    await journal.set(d!.key, { ...d!.entry, hub: { rev: 1, same: true } });
    hubHas(deck());
    expect(await start()).toBe(1);
  });

  it('in Booth is always asked about', async () => {
    await crash();
    startApp('booth');
    hubHas(deck());
    expect(await start()).toBe(1);
  });
});

describe('the name others see', () => {
  const maria = { id: 'm', name: 'Maria', until: '2099-01-01' };
  it('stays the person’s when the sign-in ends over the open deck, and is not asked for then', () => {
    startApp('decks');
    const me = {
      role: 'edit',
      accounts: {},
      person: { ...maria, decks: true },
    } as unknown as AuthMeRes;
    useSession.setState({ me });
    expect(useLocks.getState().name).toBe('Maria');
    expect(asksName(useSession.getState())).toBe(false);
    useSession.setState({ me: { role: null, accounts: {} } as unknown as AuthMeRes, ended: maria });
    expect(useLocks.getState().name).toBe('Maria');
    expect(asksName(useSession.getState())).toBe(false);
  });
  it('is asked of a PIN session, with accounts and without, and never while nobody is signed in', () => {
    startApp('decks');
    for (const accounts of [undefined, {}]) {
      useSession.setState({ me: { role: 'edit', accounts } as unknown as AuthMeRes, ended: undefined });
      expect(asksName(useSession.getState())).toBe(true);
      useSession.setState({ me: { role: null, accounts } as unknown as AuthMeRes });
      expect(asksName(useSession.getState())).toBe(false);
    }
  });
});

describe('the history of a deck', () => {
  it('asks before it brings a version back under somebody who has the deck open', () => {
    expect(restoreWords(4, [])).toBe(
      'Restore version 4? It becomes the newest version; previous versions stay in version history.',
    );
    expect(restoreWords(4, ['Tom'])).toMatch(/^Tom has this deck open\. Restore version 4\?/);
    expect(restoreWords(4, ['Tom', 'Ruth'])).toMatch(/^Tom and Ruth have/);
    expect(restoreWords(4, ['A', 'B', 'C', 'D'])).toMatch(/^A, B, C, and others have/);
  });
  it('says why nothing can be brought back', () => {
    const html = (readOnly: boolean) =>
      renderToStaticMarkup(createElement(RevisionsDialog, { id: 'd1', readOnly, onClose: () => undefined }));
    expect(html(true)).toContain('in the live service');
    expect(html(false)).not.toContain('data-restore-why');
  });
});

describe('names of copies', () => {
  const taken = (...titles: string[]) => titles.map((title) => ({ title }));
  it('count up when the name is there already', () => {
    expect(freeName('Hymn (Dec 27)', [])).toBe('Hymn (Dec 27)');
    expect(freeName('Hymn (Dec 27)', taken('Hymn (Dec 27)'))).toBe('Hymn (Dec 27) 2');
    expect(freeName('Hymn (Dec 27)', taken('Hymn (Dec 27)', 'Hymn (Dec 27) 2'))).toBe('Hymn (Dec 27) 3');
    expect(freeName('Hymn (my copy)', taken('Hymn (my copy)'))).toBe('Hymn (my copy 2)');
    expect(freeName('Hymn (copy)', taken('Hymn (copy)', 'Hymn (copy 2)'))).toBe('Hymn (copy 3)');
  });

  it('a kept draft of a copy is the next copy, not a copy of the copy', async () => {
    startApp('decks');
    const sent = hub((r) => [200, r.body]);
    library(EDIT);
    await saveAsCopy(deck());
    await saveAsCopy(deck());
    await saveAsCopy(deck({ title: 'Sermon (my copy 2)' }));
    expect(sent.map((r) => r.body!.title)).toEqual([
      'Sermon (my copy)',
      'Sermon (my copy 2)',
      'Sermon (my copy 3)',
    ]);
  });

  it('"Make a copy" on a card, twice, and of the copy', async () => {
    startApp('decks');
    const sent = hub((r) => [200, r.body]);
    library('none');
    await copyDeck(deck());
    await copyDeck(deck());
    await copyDeck(deck({ title: sent[1]!.body!.title }));
    const [a, b, c] = sent.map((r) => r.body!.title);
    expect(a).toMatch(/^Sermon \([A-Z][a-z]{2} \d{1,2}\)$/);
    expect([b, c]).toEqual([`${a} 2`, `${a} 3`]);
  });
});

describe('a job that is not there any more', () => {
  const job = { id: 'j', state: 'running', progress: 0 } as const;
  it.each([403, 404])('answers %s once, and the waiting ends without a word', async (status) => {
    const sent = hub(() => refuse(status, 'not_found'));
    let t = 0;
    const waited = vi.fn(async (ms: number) => void (t += ms));
    const gone = vi.fn();
    const { api } = await import('@ordo/client');
    const r = await followJob('j', {
      getJob: (id) => api(`/jobs/${id}`),
      wait: waited,
      now: () => t,
      maxMs: 20_000,
      gone,
      ended: () => {
        throw new Error('it did not end');
      },
    });
    expect(r).toBeUndefined();
    expect([sent.length, waited.mock.calls.length, gone.mock.calls.length]).toEqual([1, 0, 1]);
    await followReimport('d1', job, 'all' as never);
    expect(reimportRunning(useReimport.getState().runs.d1), 'another can be asked for').toBe(false);
    expect(toasts()).toEqual([]);
  });

  it('while slides are read from a file: said at once, not after twenty tries', async () => {
    const send = await import('../src/services/sendDocument.ts');
    vi.spyOn(send, 'sendDocument').mockResolvedValue({ id: 'j' } as never);
    const sent = hub((r) => (r.path.startsWith('/jobs/') ? refuse(404, 'not_found') : [200, {}]));
    await expect(slidesFrom(new File(['x'], 'a.pdf'), () => undefined)).rejects.toThrow('Choose it again');
    expect(sent.filter((r) => r.path.startsWith('/jobs/'))).toHaveLength(1);
  });
});

describe('"Treat as slides"', () => {
  const offered = (songs: boolean, over: Partial<Presentation> = {}) =>
    goesBack(useLibrary.getState().data, deck({ kind: 'song', source: { kind: 'manual' }, ...over }), songs);
  it('is offered for every song that belongs to a person, whatever it was made from', () => {
    library({ can: 'own', mine: true });
    expect([offered(true), offered(false)]).toEqual([true, true]);
    library(EDIT);
    expect([offered(true), offered(false)]).toEqual([true, true]);
    expect(offered(true, { kind: 'slides' })).toBe(false);
  });
  it('of the church’s own, and without accounts, only for one that was a deck', () => {
    for (const a of [{ can: 'own' } as const, 'none'] as const) {
      library(a);
      expect(offered(true)).toBe(false);
      expect(offered(true, { source: { kind: 'pptx' } })).toBe(true);
    }
  });
});
