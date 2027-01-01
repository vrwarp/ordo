import type { Playlist, PlaylistItem, Presentation } from '@ordo/domain';
import { API_PREFIX, type AuthMeRes, type ItemAccess } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as confirmMod from '../src/components/Confirm.tsx';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { mergePlaylists } from '@ordo/domain';
import {
  type DraftStoreBackend,
  journalFlushNow,
  journalLeaving,
  journalLeftBehind,
  journalPut,
  journalReadAll,
  markBypassBeforeUnload,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import { checkStartupDraftRecovery, resetDraftRecoveryForTests } from '../src/state/draftRecovery.ts';
import { useLibrary } from '../src/state/library.ts';
import {
  flushPlaylist,
  resetPlaylistOutboxForTests,
  restorePlaylistDraftFromJournal,
  updatePlaylistDraft,
  usePlaylistOutbox,
} from '../src/state/playlistOutbox.ts';
import * as sessionMod from '../src/state/session.ts';
import { startApp, useSession } from '../src/state/session.ts';
import { guardedLogout, saveForOthers } from '../src/state/signOut.ts';
import { useToasts } from '../src/state/toasts.ts';
import { clearUnsavedRegistryForTests, useUnsaved } from '../src/state/unsaved.ts';
import {
  change,
  enterPresentation,
  mergeTheirs,
  openPresentation,
  parkActivePresentation,
  reloadLatest,
  resetEditorSessionsForTests,
  restorePresentationDraftFromJournal,
  save,
  setAutoSave,
  takeTheirs,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { savesItself } from '../src/views/editor/useDeckEditing.ts';

/* Unsaved work when things happen at once: a deck opened while it is saved, an answer that got lost, a question that stood
   open, two tabs, two computers. */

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
function library(decks: Presentation[], playlists: Playlist[] = []) {
  useLibrary.setState({
    loaded: true,
    data: {
      ...emptyLibrary(),
      presentations: decks,
      playlists,
      access: {
        presentations: Object.fromEntries(decks.map((d) => [d.id, EDIT])),
        folders: {},
        media: {},
      },
    },
  });
}
type Sent = { method: string; path: string; body?: Presentation & Playlist };
type Answer = [number, unknown] | 'away';
function hub(answer: (r: Sent) => Answer | Promise<Answer>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const r: Sent = {
      method: init.method ?? 'GET',
      path: String(url).slice(API_PREFIX.length),
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as Sent['body'] } : {}),
    };
    sent.push(r);
    const a = await answer(r);
    if (a === 'away') throw new TypeError('Failed to fetch');
    return Response.json(a[1], { status: a[0] });
  });
  return sent;
}
const refuse = (status: number, code: string, more: object = {}): Answer => [
  status,
  { error: { code, message: `the hub says ${code}`, ...more } },
];
const saves = (r: Sent): Answer => [200, { ...r.body, rev: (r.body?.rev ?? 0) + 1 }];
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
beforeEach(() => {
  journal = new MemoryJournal();
  setDraftJournalBackendForTests(journal);
  load();
  startApp('booth');
  setAutoSave(undefined);
  useSession.setState({ status: 'ready', me: undefined, offlinePerson: undefined, ended: undefined });
  useToasts.setState({ list: [] });
  vi.stubGlobal('location', { hash: '#/', href: 'http://decks.localhost/', reload: vi.fn() });
});
afterEach(() => {
  resetPlaylistOutboxForTests();
  startApp('booth');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const decks = () => {
  startApp('decks');
  savesItself();
};
const answers = (v: string) => vi.spyOn(confirmMod, 'choiceDialog').mockResolvedValue(v as never);
/** A save that is answered when the test says so. */
function held(): { answer: Promise<void>; go: () => void } {
  let go = () => {};
  const answer = new Promise<void>((r) => {
    go = r;
  });
  return { answer, go: () => go() };
}

describe('a saved deck opened again, back from another page (Practice)', () => {
  /** Typed in, saved, and left with its text box open. */
  const left = async () => {
    library([deck()]);
    decks();
    hub(saves);
    openPresentation(deck());
    note('one', 'typed');
    useEditor.setState({ slideId: 'two', inlineEditingId: 'box', textRange: { start: 2, end: 4, caret: 4 } });
    expect(await save()).toBe(true);
    parkActivePresentation();
    return useEditor.getState().base!;
  };

  it('goes on as it was left: what was done can be undone, and the text box is open', async () => {
    const saved = await left();
    hub(() => [200, structuredClone(saved)]);
    await enterPresentation('d1');
    expect(useEditor.getState()).toMatchObject({
      dirty: false,
      canUndo: true,
      slideId: 'two',
      inlineEditingId: 'box',
      textRange: { start: 2, end: 4, caret: 4 },
    });
    undo();
    expect(notesOf(useEditor.getState().draft)).toEqual(['one', 'two']);
  });

  it('with the hub away too, where the copy on this computer is the same version', async () => {
    const saved = await left();
    hub(() => 'away');
    await enterPresentation('d1', structuredClone(saved));
    expect(useEditor.getState()).toMatchObject({ canUndo: true, loadError: undefined });
  });

  it('is loaded afresh when somebody else saved it meanwhile', async () => {
    const saved = await left();
    hub(() => [200, { ...saved, rev: saved.rev + 1, title: 'Placeholder title' }]);
    await enterPresentation('d1');
    expect(useEditor.getState()).toMatchObject({ canUndo: false, inlineEditingId: undefined });
    expect(useEditor.getState().draft?.title).toBe('Placeholder title');
  });

  it('keeps what was typed and saved while the hub’s answer was on its way', async () => {
    const saved = await left();
    const gate = held();
    hub(async (r) => {
      if (r.method !== 'GET') return saves(r);
      await gate.answer;
      return [200, structuredClone(saved)];
    });
    const opening = enterPresentation('d1');
    note('two', 'typed at once');
    expect(await save()).toBe(true);
    gate.go();
    await opening;
    expect(notesOf(useEditor.getState().draft)).toEqual(['typed', 'typed at once']);
    expect(useEditor.getState().base?.rev).toBe(saved.rev + 1);
  });

  it('“Load the latest” still drops what was done here', async () => {
    const saved = await left();
    note('two', 'not wanted');
    hub(() => [200, structuredClone(saved)]);
    await reloadLatest();
    expect(notesOf(useEditor.getState().draft)).toEqual(['typed', 'two']);
    expect(useEditor.getState()).toMatchObject({ dirty: false, canUndo: false });
  });
});

describe('a deck opened again while Home is saving it', () => {
  const start = (then: (r: Sent) => Answer) => {
    library([deck(), deck({ id: 'd2' })]);
    decks();
    const gate = held();
    let first = true;
    const sent = hub(async (r) => {
      if (!first) return saves(r);
      first = false;
      await gate.answer;
      return then(r);
    });
    openPresentation(deck());
    note('one', 'typed away');
    openPresentation(deck({ id: 'd2' }));
    const running = item()!.save();
    return { sent, running, go: gate.go };
  };

  it.each([
    ['it is saved', saves, 4],
    ['that save fails', () => 'away' as const, 3],
  ])('goes on saving: %s', async (_what, then, rev) => {
    const { sent, running, go } = start(then);
    await enterPresentation('d1');
    note('two', 'typed meanwhile');
    go();
    await running;
    expect(useEditor.getState()).toMatchObject({ id: 'd1', saving: false, dirty: true });
    expect(useEditor.getState().base?.rev).toBe(rev);
    expect(await save()).toBe(true);
    expect(notesOf(sent.at(-1)!.body)).toEqual(['typed away', 'typed meanwhile']);
    expect(sent.at(-1)!.body!.rev).toBe(rev);
    expect(useEditor.getState()).toMatchObject({ dirty: false, saving: false });
    expect(item()).toBeUndefined();
  });

  it('is put together with somebody else’s when that save meets theirs', async () => {
    const theirs = deck({ rev: 7, title: 'Sermon, second draft' });
    const { sent, running, go } = start(() => refuse(409, 'conflict', { rev: 7, current: theirs }));
    let refused = false;
    const again = vi.fn((r: Sent): Answer => {
      if (r.path.startsWith('/presentations/d1/revisions')) return [200, []];
      if (r.method === 'GET') return [200, theirs];
      if (r.body!.rev === 7) return saves(r);
      refused = true;
      return refuse(409, 'conflict', { rev: 7, current: theirs });
    });
    await enterPresentation('d1');
    note('two', 'typed meanwhile');
    const later = hub(again);
    go();
    expect(await running).toBe(true);
    expect(sent).toHaveLength(1);
    expect(refused).toBe(true);
    const last = later.at(-1)!.body!;
    expect(last.title).toBe('Sermon, second draft');
    expect(notesOf(last)).toEqual(['typed away', 'typed meanwhile']);
    expect(useEditor.getState()).toMatchObject({ dirty: false, saving: false });
  });
});

describe('a save that was stored, but whose answer got lost', () => {
  /** Stores what it is sent and does not answer the first time; then it is a hub like any other. */
  function lossy() {
    let stored = deck();
    let lost = false;
    return hub((r) => {
      if (r.path.includes('/revisions')) return [200, []];
      if (r.method === 'GET') return [200, stored];
      if (r.body!.rev !== stored.rev) return refuse(409, 'conflict', { rev: stored.rev, current: stored });
      stored = { ...r.body!, rev: stored.rev + 1 };
      if (lost) return [200, stored];
      lost = true;
      return 'away';
    });
  }

  it.each([
    ['Decks', decks],
    ['Booth', () => startApp('booth')],
  ])('is this person’s own, not somebody else’s: %s', async (_app, app) => {
    library([deck()]);
    app();
    const sent = lossy();
    openPresentation(deck());
    note('one', 'First part.');
    expect(await save()).toBe(false);
    note('one', 'First part. Second part.');
    expect(await save()).toBe(true);
    const last = sent.at(-1)!.body!;
    expect(notesOf(last), 'one slide, whole, and no second version of it').toEqual([
      'First part. Second part.',
      'two',
    ]);
    expect(last.rev).toBe(4);
    expect(toasts().join()).not.toMatch(/someone/i);
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('also when it comes back with the library, and when the deck was left', async () => {
    library([deck(), deck({ id: 'd2' })]);
    decks();
    lossy();
    openPresentation(deck());
    note('one', 'First part.');
    const sentThen = useEditor.getState().draft!;
    await save();
    note('one', 'First part. Second part.');
    const { base } = useEditor.getState();
    expect(mergeTheirs({ id: 'd1', base }, { ...sentThen, rev: 4 })).toBe('own');
    expect(useEditor.getState()).toMatchObject({ dirty: true, base: { rev: 4 } });
    expect(notesOf(useEditor.getState().draft)).toEqual(['First part. Second part.', 'two']);

    load();
    decks();
    const sent = lossy();
    openPresentation(deck());
    note('one', 'First part.');
    await save();
    note('one', 'First part. Second part.');
    openPresentation(deck({ id: 'd2' }));
    expect(await item()!.keep!()).toBe(true);
    expect(notesOf(sent.at(-1)!.body)).toEqual(['First part. Second part.', 'two']);
    expect(toasts()).toEqual([]);
  });
});

describe('a lost answer, and then', () => {
  /** Stores the first save without answering it, and nothing while `away`. */
  function hubWithOneLost() {
    const h = { stored: deck(), away: false, lost: false, old: new Map<number, Presentation>() };
    const sent = hub((r) => {
      if (h.away) return 'away';
      const rev = /revisions\/(\d+)$/.exec(r.path)?.[1];
      if (rev) return h.old.has(+rev) ? [200, h.old.get(+rev)] : refuse(404, 'not_found');
      if (r.path.includes('/revisions')) return [200, [{ rev: h.stored.rev, savedBy: 'Ben' }]];
      if (r.method === 'GET') return [200, h.stored];
      if (r.body!.rev !== h.stored.rev)
        return refuse(409, 'conflict', { rev: h.stored.rev, current: h.stored });
      store({ ...r.body!, rev: h.stored.rev + 1 });
      if (h.lost) return [200, h.stored];
      h.lost = true;
      return 'away';
    });
    const store = (p: Presentation) => {
      h.stored = p;
      h.old.set(p.rev, p);
    };
    return { h, sent, store };
  }

  it('many more saves that fail: it is still this person’s own', async () => {
    library([deck()]);
    decks();
    const { h } = hubWithOneLost();
    openPresentation(deck());
    note('one', 'First.');
    await save();
    h.away = true;
    for (let i = 0; i < 25; i++) {
      note('one', `First. ${i}`);
      await save();
    }
    h.away = false;
    expect(await save()).toBe(true);
    expect(notesOf(h.stored)).toEqual(['First. 24', 'two']);
  });

  it('somebody else saves another slide on top of it', async () => {
    library([deck()]);
    decks();
    const { h, store } = hubWithOneLost();
    openPresentation(deck());
    note('one', 'Maria one.');
    await save();
    const ben = structuredClone(h.stored);
    ben.sections[0]!.slides[1]!.notes = 'Ben';
    store({ ...ben, rev: 5 });
    note('one', 'Maria one. Maria two.');
    expect(await save()).toBe(true);
    expect(notesOf(h.stored)).toEqual(['Maria one. Maria two.', 'Ben']);
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('and theirs comes by itself, before the next save', async () => {
    library([deck()]);
    decks();
    const { h, store } = hubWithOneLost();
    openPresentation(deck());
    note('one', 'Maria one.');
    await save();
    const ben = structuredClone(h.stored);
    ben.sections[0]!.slides[1]!.notes = 'Ben';
    store({ ...ben, rev: 5 });
    note('one', 'Maria one. Maria two.');
    const at = () => ({ id: 'd1', base: useEditor.getState().base! });
    h.away = true;
    await takeTheirs(at(), h.stored);
    expect(at().base.rev, 'nothing is guessed while the hub is away').toBe(3);
    h.away = false;
    await takeTheirs(at(), h.stored);
    expect(at().base.rev).toBe(4);
    await takeTheirs(at(), h.stored);
    expect(notesOf(useEditor.getState().draft)).toEqual(['Maria one. Maria two.', 'Ben']);
    expect(await save()).toBe(true);
    expect(notesOf(h.stored)).toEqual(['Maria one. Maria two.', 'Ben']);
  });

  it('the page is loaded again and the draft restored', async () => {
    library([deck()]);
    decks();
    const { h } = hubWithOneLost();
    openPresentation(deck());
    note('one', 'First words.');
    await save();
    note('one', 'First words. And more.');
    await journalFlushNow();
    const kept = await journalReadAll();
    load();
    decks();
    const entry = kept[0]!.entry as Extract<(typeof kept)[0]['entry'], { kind: 'presentation' }>;
    restorePresentationDraftFromJournal('d1', entry.base, entry.draft, undefined, undefined, entry.sent);
    expect(await item()!.save()).toBe(true);
    expect(notesOf(h.stored)).toEqual(['First words. And more.', 'two']);
  });

  it('everything is undone: the hub ends without the words too', async () => {
    library([deck()]);
    decks();
    const { h } = hubWithOneLost();
    openPresentation(deck());
    note('one', 'Wrong words');
    await save();
    undo();
    expect(useEditor.getState().dirty).toBe(true);
    expect(await save()).toBe(true);
    expect(notesOf(h.stored)).toEqual(['one', 'two']);
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('a save the hub refuses leaves nothing unsaved behind after an undo', async () => {
    library([deck()]);
    decks();
    hub((r) => (r.method === 'PUT' ? refuse(423, 'locked') : [200, []]));
    openPresentation(deck());
    note('one', 'x');
    expect(await save()).toBe(false);
    undo();
    expect(useEditor.getState().dirty).toBe(false);
  });
});

describe('drafts of an earlier visit', () => {
  const left = async (notes = 'Written on the train') => {
    library([deck()]);
    openPresentation(deck());
    note('one', notes);
    await journalFlushNow();
    load();
  };

  it('taken away while the question stood open: kept as a copy, and nothing says "Restored"', async () => {
    await left();
    decks();
    const sent = hub((r) => (r.method === 'GET' ? refuse(404, 'not_found') : [200, r.body]));
    vi.spyOn(confirmMod, 'choiceDialog').mockImplementation(async () => {
      library([]);
      return 'restore' as never;
    });
    await checkStartupDraftRecovery('edit');
    const made = sent.find((r) => r.method === 'POST');
    expect(notesOf(made?.body)).toEqual(['Written on the train', 'two']);
    expect(toasts().join()).toContain('Saved as your own copy');
    expect(toasts().join()).not.toContain('Restored');
    await journalFlushNow();
    expect(await journalReadAll()).toEqual([]);
  });

  it.each([
    ['is still on its way', false],
    ['could not be had, with the hub away', true],
  ])(
    'of the deck that this page wants to open, which %s: the page has it, and saves it',
    async (_what, away) => {
      await left();
      decks();
      const gate = held();
      const sent = hub(async (r) => {
        if (r.method !== 'GET') return saves(r);
        if (!away) await gate.answer;
        return away ? 'away' : [200, deck()];
      });
      const opening = enterPresentation('d1');
      if (away) await opening;
      answers('restore');
      await checkStartupDraftRecovery('edit');
      gate.go();
      await opening;
      expect(useEditor.getState()).toMatchObject({ id: 'd1', dirty: true, loadError: undefined });
      expect(notesOf(useEditor.getState().draft)).toEqual(['Written on the train', 'two']);
      expect(await save()).toBe(true);
      expect(notesOf(sent.at(-1)!.body)).toEqual(['Written on the train', 'two']);
    },
  );

  it('and with a hub that does not answer: the draft stays for the next start', async () => {
    await left();
    decks();
    hub(() => 'away');
    vi.spyOn(confirmMod, 'choiceDialog').mockImplementation(async () => {
      library([]);
      return 'restore' as never;
    });
    await checkStartupDraftRecovery('edit');
    expect(toasts().join()).toContain('offered again next time');
    await journalFlushNow();
    expect(await journalReadAll()).toHaveLength(1);
  });

  it('of a deck that left Booth, but that this person may still open: offered there, and saved into it', async () => {
    await left();
    library([]);
    const sent = hub((r) => (r.method === 'GET' ? [200, deck()] : saves(r)));
    const asked = answers('restore');
    await checkStartupDraftRecovery('operate');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0]![0].text).not.toContain('saved as a copy');
    expect(await item()!.keep!()).toBe(true);
    expect(sent.at(-1)).toMatchObject({ method: 'PUT', path: '/presentations/d1' });
    expect(notesOf(sent.at(-1)!.body)).toEqual(['Written on the train', 'two']);
  });

  it('is not what another tab is just working on', async () => {
    const locks = new Set<string>();
    const page = {
      request: (name: string, fn: () => Promise<void>) => {
        locks.add(name);
        return fn();
      },
      query: async () => ({ held: [...locks].map((name) => ({ name })) }),
    };
    vi.stubGlobal('navigator', { locks: page });
    await left('Typed in the first tab');
    const asked = answers('restore');
    await checkStartupDraftRecovery('edit');
    expect(asked).not.toHaveBeenCalled();
    expect(await journalReadAll()).toHaveLength(1);
    // That tab is closed.
    locks.clear();
    resetDraftRecoveryForTests();
    await checkStartupDraftRecovery('edit');
    expect(asked).toHaveBeenCalledTimes(1);
  });

  describe('when that person signs out', () => {
    const signedIn = () => {
      const me: Partial<AuthMeRes> = {
        role: 'edit',
        accounts: { google: true } as AuthMeRes['accounts'],
        person: { id: 'maria', name: 'Maria', email: 'm@example.org', keep: false } as AuthMeRes['person'],
      };
      useSession.setState({ me: me as AuthMeRes });
      return vi.spyOn(sessionMod, 'logout').mockResolvedValue(undefined);
    };
    it('are named, and saved with the rest', async () => {
      await left();
      signedIn();
      decks();
      const sent = hub(saves);
      const asked = answers('save');
      await guardedLogout();
      expect(asked.mock.calls[0]![0].text).toContain('Presentation: Sermon (from an earlier visit)');
      const put = sent.find((r) => r.method === 'PUT');
      expect(notesOf(put?.body)).toEqual(['Written on the train', 'two']);
    });

    it('do not hold the page when they are discarded and the hub is silent', async () => {
      library([deck()]);
      const out = signedIn();
      decks();
      hub(() => new Promise<Answer>(() => undefined));
      openPresentation(deck());
      note('one', 'typed');
      answers('discard');
      vi.useFakeTimers();
      const done = guardedLogout();
      await vi.advanceTimersByTimeAsync(20_000);
      vi.useRealTimers();
      await done;
      expect(out).toHaveBeenCalledOnce();
    });

    it('keep them signed in when they cannot be saved', async () => {
      await left();
      signedIn();
      decks();
      const sent = hub(() => 'away');
      answers('save');
      await guardedLogout();
      expect(sent.some((r) => r.path.startsWith('/auth/logout'))).toBe(false);
      expect(toasts().join()).toContain('you are still signed in');
      await journalFlushNow();
      expect(await journalReadAll()).toHaveLength(1);
    });
  });
});

describe('a save refused because this person has not got Decks any more', () => {
  it.each([
    ['the deck in the editor', () => save()],
    ['one that was left', () => (openPresentation(deck({ id: 'd2' })), item()!.save())],
    ['a playlist', () => flushPlaylist('pl')],
  ])('makes the page ask who is here: %s', async (what, go) => {
    const list: Playlist = { id: 'pl', rev: 1, name: 'Sunday', items: [] };
    library([deck(), deck({ id: 'd2' })], [list]);
    const sent = hub((r) => (r.method === 'PUT' ? refuse(403, 'forbidden') : [200, { role: null }]));
    openPresentation(deck());
    note('one', 'typed');
    if (what === 'a playlist') updatePlaylistDraft(list, (p) => ({ ...p, name: 'Sunday evening' }));
    expect(await go()).toBe(false);
    await vi.waitFor(() => expect(sent.filter((r) => r.path === '/auth/me')).toHaveLength(1));
  });
});

describe('signing out with one tab open', () => {
  it('names an unsaved deck once: the page does not answer itself', async () => {
    library([deck()]);
    decks();
    const off = saveForOthers();
    openPresentation(deck());
    note('one', 'not saved yet');
    const asked = answers('cancel');
    await guardedLogout();
    off();
    expect(asked.mock.calls[0]![0].text.match(/•/g)).toHaveLength(1);
    expect(asked.mock.calls[0]![0].text).not.toContain('in another tab');
  });
});

describe('the journal', () => {
  it('is written while someone types on without a pause', async () => {
    vi.useFakeTimers();
    const d = deck();
    for (let i = 0; i < 24; i++) {
      journalPut('pres:d1', {
        kind: 'presentation',
        id: 'd1',
        base: d,
        draft: { ...d, title: `Sermon ${i}` },
        updatedAt: Date.now(),
      });
      await vi.advanceTimersByTimeAsync(100);
    }
    const kept = journal.data.get('pres:d1') as { draft: Presentation } | undefined;
    expect(kept?.draft.title).toMatch(/^Sermon (19|2\d)$/);
  });

  describe('in the last moment before the page goes', () => {
    const marks = new Map<string, string>();
    const local = {
      getItem: (k: string) => marks.get(k) ?? null,
      setItem: (k: string, v: string) => void marks.set(k, v),
      removeItem: (k: string) => void marks.delete(k),
      key: (i: number) => [...marks.keys()][i] ?? null,
      get length() {
        return marks.size;
      },
    };
    const typed = (title: string) => {
      const d = deck();
      journalPut('pres:d1', {
        kind: 'presentation',
        id: 'd1',
        base: d,
        draft: { ...d, title },
        updatedAt: Date.now(),
      });
    };
    const titles = async () =>
      (await journalReadAll()).map((d) => (d.entry.kind === 'presentation' ? d.entry.draft.title : ''));
    /** Whatever goes to the database from now on does not arrive: the page is gone. */
    const gone = () => setDraftJournalBackendForTests(journal, local);
    beforeEach(() => {
      marks.clear();
      setDraftJournalBackendForTests(journal, local);
    });

    it('keeps what is not written yet, once', async () => {
      typed('Written');
      await journalFlushNow();
      await new Promise((r) => setTimeout(r, 2));
      typed('Written, and the last wo');
      const set = vi.spyOn(journal, 'set').mockImplementation(() => new Promise(() => undefined));
      journalLeaving();
      set.mockRestore();
      gone();
      expect(await titles()).toEqual(['Written, and the last wo']);
      gone();
      expect(await titles()).toEqual(['Written, and the last wo']);
      expect([...marks.keys()]).toEqual([]);
    });

    it('also what was just on its way, and nothing of it stays after "Stay on the page"', async () => {
      typed('On its way');
      let land = () => {};
      const set = vi
        .spyOn(journal, 'set')
        .mockImplementationOnce(() => new Promise<void>((r) => (land = r)))
        .mockImplementation(async () => undefined);
      const flush = journalFlushNow();
      await new Promise((r) => setTimeout(r, 5));
      journalLeaving();
      expect([...marks.values()].join()).toContain('On its way');
      land();
      await flush;
      await journalFlushNow();
      set.mockRestore();
      expect([...marks.keys()]).toEqual([]);
    });

    it('of two tabs that close together: each one’s own', async () => {
      typed('First tab');
      journalLeaving();
      gone();
      const d = deck({ id: 'd2' });
      const draft = { ...d, title: 'Second tab' };
      journalPut('pres:d2', { kind: 'presentation', id: 'd2', base: d, draft, updatedAt: Date.now() });
      journalLeaving();
      expect([...marks.keys()].filter((k) => k.startsWith('ordo-drafts-last#'))).toHaveLength(2);
      journal.data.clear();
      gone();
      expect((await titles()).sort()).toEqual(['First tab', 'Second tab']);
    });

    it('nothing when the page leaves because someone signs out', () => {
      typed('Private');
      markBypassBeforeUnload(true);
      journalLeaving();
      expect(marks.size).toBe(0);
    });

    it('is not put over something newer of the same page', async () => {
      typed('Older');
      journalLeaving();
      const [at, last] = [...marks].find(([k]) => k.startsWith('ordo-drafts-last#'))!;
      expect(last).toContain('Older');
      await journalFlushNow();
      await new Promise((r) => setTimeout(r, 2));
      typed('Newer');
      await journalFlushNow();
      marks.set(at, last);
      gone();
      expect(await titles()).toEqual(['Newer']);
    });
  });

  it('two tabs that write at once lose nothing', async () => {
    let turn: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        query: async () => ({ held: [] }),
        request: (name: string, ...rest: unknown[]) => {
          const fn = rest.at(-1) as () => Promise<void>;
          if (name !== 'ordo-journal') return fn();
          const mine = turn.then(fn);
          turn = mine.catch(() => undefined);
          return mine;
        },
      },
    });
    const slow: DraftStoreBackend = {
      get: async (k) => (await new Promise((r) => setTimeout(r, 3)), journal.get(k)),
      set: async (k, v) => (await new Promise((r) => setTimeout(r, 3)), journal.set(k, v)),
    };
    const tabs = [];
    for (const id of ['d1', 'd2']) {
      vi.resetModules();
      const tab = await import('../src/state/draftJournal.ts');
      tab.setDraftJournalBackendForTests(slow);
      const d = deck({ id });
      tab.journalPut(`pres:${id}`, { kind: 'presentation', id, base: d, draft: d, updatedAt: 1 });
      tabs.push(tab);
    }
    await Promise.all(tabs.map((t) => t.journalFlushNow()));
    expect(await tabs[0]!.journalReadAll()).toHaveLength(2);
  });

  it('says what nobody works on, this page’s own included', async () => {
    const d = deck();
    journalPut('pres:d1', { kind: 'presentation', id: 'd1', base: d, draft: d, updatedAt: 1 });
    expect(await journalLeftBehind()).toHaveLength(1);
  });
});

describe('a playlist changed on two computers', () => {
  const header = (id: string, title = id): PlaylistItem => ({ id, kind: 'header', title });
  const list = (items: PlaylistItem[], over: Partial<Playlist> = {}): Playlist => ({
    id: 'pl',
    rev: 1,
    name: 'Sunday',
    items,
    ...over,
  });
  const [a, b, c, x, y] = ['a', 'b', 'c', 'x', 'y'].map((id) => header(id)) as [
    PlaylistItem,
    PlaylistItem,
    PlaylistItem,
    PlaylistItem,
    PlaylistItem,
  ];
  const ids = (p: Playlist) => p.items.map((i) => i.id).join('');
  const put = (mine: Playlist, theirs: Playlist, base = list([a, b, c])) =>
    mergePlaylists(base, mine, { ...theirs, rev: 5 });

  it('has what each of them added, took out, moved and renamed', () => {
    const r = put(list([a, b, x, c], { name: 'Sunday, Dec 27' }), list([y, a, c]));
    expect(ids(r.merged)).toBe('yaxc');
    expect(r).toMatchObject({ lost: false, merged: { rev: 5, name: 'Sunday, Dec 27' } });
    expect(ids(put(list([c, a, b]), list([a, b, c, y])).merged)).toBe('cyab');
    expect(ids(put(list([a, b, c, x]), list([c, b, a])).merged)).toBe('cxba');
    expect(put(list([a, b, c]), list([b])).merged.items).toEqual([b]);
    expect(put(list([]), list([a, b, c, y])).merged.items).toEqual([y]);
  });

  it('what both changed is as theirs and says so; what one changed and the other took out stays', () => {
    const r = put(list([header('a', 'mine'), b, c]), list([header('a', 'theirs'), b, c]));
    expect(r).toMatchObject({ lost: true, merged: { items: [{ title: 'theirs' }, b, c] } });
    expect(put(list([header('a', 'mine'), b, c]), list([b, c])).merged.items[0]).toMatchObject({
      title: 'mine',
    });
    expect(put(list([b, c]), list([header('a', 'theirs'), b, c])).merged.items).toHaveLength(3);
    expect(put(list([c, a, b]), list([b, a, c]))).toMatchObject({ lost: true });
    expect(put(list([a, b, c], { serviceDate: '2026-12-27' }), list([a, b, c])).merged.serviceDate).toBe(
      '2026-12-27',
    );
    expect(
      'serviceDate' in
        put(
          list([a, b, c]),
          list([a, b, c], { serviceDate: '2026-12-27' }),
          list([a, b, c], { serviceDate: '2026-12-27' }),
        ).merged,
    ).toBe(false);
  });

  it('is saved with both, however long the draft waited', async () => {
    let stored = list([a, b, c]);
    library([], [stored]);
    let away = true;
    const sent = hub((r) => {
      if (away) return 'away';
      if (r.method === 'GET') return [200, stored];
      if (r.body!.rev !== stored.rev) return refuse(409, 'conflict');
      stored = { ...r.body!, rev: stored.rev + 1 };
      return [200, stored];
    });
    updatePlaylistDraft(stored, (p) => ({ ...p, items: [...p.items, x] }));
    expect(await flushPlaylist('pl')).toBe(false);
    updatePlaylistDraft(stored, (p) => ({ ...p, name: 'Sunday, Dec 27' }));
    away = false;
    stored = { ...list([y, a, b, c]), rev: 4 };
    useToasts.setState({ list: [] });
    expect(await flushPlaylist('pl')).toBe(true);
    expect(stored).toMatchObject({ rev: 5, name: 'Sunday, Dec 27' });
    expect(ids(stored)).toBe('yabcx');
    expect(sent.filter((r) => r.method === 'PUT')).toHaveLength(3);
    expect(usePlaylistOutbox.getState().entries.pl).toBeUndefined();
    expect(toasts()).toEqual(['Saved and merged with changes made on another device.']);
  });

  it.each(['a later save failed too', 'the page was loaded again'])(
    'a lost answer: what was done after it stays, also when %s',
    async (what) => {
      let stored = list([a, b]);
      library([], [stored]);
      let state: 'lose' | 'away' | 'up' = 'lose';
      hub((r) => {
        if (state === 'away') return 'away';
        if (r.method === 'GET') return [200, stored];
        if (r.body!.rev !== stored.rev) return refuse(409, 'conflict');
        stored = { ...r.body!, rev: stored.rev + 1 };
        return state === 'lose' ? 'away' : [200, stored];
      });
      const first = stored;
      updatePlaylistDraft(first, (p) => ({ ...p, items: [...p.items, x] }));
      await flushPlaylist('pl');
      state = 'away';
      updatePlaylistDraft(first, (p) => ({ ...p, name: 'Sunday evening' }));
      await flushPlaylist('pl');
      // Taken out again: just as the library here still says, but not the hub.
      updatePlaylistDraft(first, (p) => ({ ...p, name: 'Sunday', items: [a, b] }));
      if (what.startsWith('the page')) {
        const e = usePlaylistOutbox.getState().entries.pl!;
        updatePlaylistDraft(first, (p) => ({ ...p, name: 'Late' }));
        const draft = usePlaylistOutbox.getState().entries.pl!.draft;
        resetPlaylistOutboxForTests();
        restorePlaylistDraftFromJournal('pl', e.baseRev, draft, e.base, e.sent);
      }
      state = 'up';
      expect(await flushPlaylist('pl')).toBe(true);
      expect(ids(stored)).toBe('ab');
      expect(stored.name).toBe(what.startsWith('the page') ? 'Late' : 'Sunday');
    },
  );

  it('its own save that got no answer is not somebody else’s', async () => {
    let stored = list([a, b]);
    library([], [stored]);
    let lost = false;
    hub((r) => {
      if (r.method === 'GET') return [200, stored];
      if (r.body!.rev !== stored.rev) return refuse(409, 'conflict');
      stored = { ...r.body!, rev: stored.rev + 1 };
      if (lost) return [200, stored];
      lost = true;
      return 'away';
    });
    updatePlaylistDraft(stored, (p) => ({ ...p, name: 'Sun' }));
    expect(await flushPlaylist('pl')).toBe(false);
    useToasts.setState({ list: [] });
    updatePlaylistDraft(stored, (p) => ({ ...p, name: 'Sunday evening' }));
    expect(await flushPlaylist('pl')).toBe(true);
    expect(stored.name).toBe('Sunday evening');
    expect(toasts()).toEqual([]);
  });
});
