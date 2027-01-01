import type { Playlist, Presentation } from '@ordo/domain';
import { API_PREFIX, type AuthMeRes, type DeckDraft, type DeckDraftPut } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import {
  type DraftStoreBackend,
  journalFlushNow,
  setDraftAuthor,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import { lateLines, waitingLines } from '../src/lib/waitingDrafts.ts';
import { askDrafts, useDeckDrafts } from '../src/state/deckDrafts.ts';
import { askDraftsHere, takeUpPlan, useDraftsHere, waitingHere } from '../src/state/draftsHere.ts';
import {
  discardPlaylistDraft,
  resetPlaylistOutboxForTests,
  updatePlaylistDraft,
  usePlaylistOutbox,
} from '../src/state/playlistOutbox.ts';
import { useLibrary } from '../src/state/library.ts';
import { startApp, useSession } from '../src/state/session.ts';
import { useToasts } from '../src/state/toasts.ts';
import { clearUnsavedRegistryForTests, useUnsaved } from '../src/state/unsaved.ts';
import { change, resetEditorSessionsForTests, undo, useEditor } from '../src/views/editor/editorStore.ts';
import {
  DRAFT_MS,
  discardDraft,
  done,
  draftChanged,
  flush,
  openWithDraft,
  resetPhoneDraftsForTests,
  useDraftPlace,
  waitsForDone,
  whichDraft,
} from '../src/views/editor/phoneDraft.ts';

/* Editing on a phone (design/28 §17.4): a change waits as a draft, and only Done puts it into the deck. */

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
const withNote = (p: Presentation, id: string, notes: string): Presentation => ({
  ...p,
  sections: p.sections.map((s) => ({
    ...s,
    slides: s.slides.map((x) => (x.id === id ? { ...x, notes } : x)),
  })),
});
const note = (id: string, notes: string) => change((p) => withNote(p, id, notes));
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

/** A hub with one deck and at most one draft of it, as routes.ts answers. */
class Hub {
  stored = deck();
  draft?: DeckDraft;
  away = false;
  refuse?: number;
  sent: string[] = [];
  answer(method: string, path: string, body: unknown): [number, unknown] {
    this.sent.push(`${method} ${path}`);
    const [at, query] = path.split('?') as [string, string | undefined];
    const no = (status: number, code: string, more = {}): [number, unknown] => [
      status,
      { error: { code, message: code, ...more } },
    ];
    if (at === '/presentations/d1/draft') {
      if (method === 'GET') return [200, this.draft ? { draft: this.draft } : {}];
      if (method === 'DELETE') {
        this.draft = undefined;
        return [204, null];
      }
      if (this.refuse) return no(this.refuse, 'refused');
      const b = body as DeckDraftPut;
      if ((this.draft?.draftRev ?? 0) !== b.draftRev)
        return no(409, 'draft_changed', { draftRev: this.draft?.draftRev });
      this.draft = {
        baseRev: b.baseRev,
        base: b.base ?? this.draft?.base ?? this.stored,
        draft: b.draft,
        draftRev: b.draftRev + 1,
        savedAt: 'now',
      } as DeckDraft;
      return [200, { draftRev: this.draft.draftRev, savedAt: 'now' }];
    }
    if (method === 'PUT') {
      const b = body as Presentation;
      if (b.rev !== this.stored.rev)
        return no(409, 'conflict', { rev: this.stored.rev, current: this.stored });
      this.stored = { ...b, rev: b.rev + 1 };
      if (query?.includes(`draft=${this.draft?.draftRev}`)) this.draft = undefined;
      return [200, this.stored];
    }
    return [200, this.stored];
  }
}
let hub: Hub;
let journal: MemoryJournal;

const signIn = (account: boolean) =>
  useSession.setState({
    status: 'ready',
    me: (account
      ? { role: 'edit', person: { id: 'u1', name: 'Maria' } }
      : { role: 'edit' }) as unknown as AuthMeRes,
    offlinePerson: undefined,
    ended: undefined,
  });
/** A page load: what is on the phone stays, what was in memory is gone. */
function load(): void {
  resetPhoneDraftsForTests();
  resetEditorSessionsForTests();
  setDraftJournalBackendForTests(journal);
  clearUnsavedRegistryForTests();
  waitsForDone();
}
beforeEach(() => {
  hub = new Hub();
  journal = new MemoryJournal();
  startApp('decks');
  signIn(true);
  load();
  useToasts.setState({ list: [] });
  useLibrary.setState({
    loaded: true,
    data: {
      ...emptyLibrary(),
      presentations: [deck()],
      access: { presentations: {}, folders: {}, media: {} },
    },
  });
  vi.stubGlobal('location', { hash: '#/', href: 'http://decks.localhost/', reload: vi.fn() });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (hub.away) throw new TypeError('Failed to fetch');
    const [status, body] = hub.answer(
      init.method ?? 'GET',
      String(url).slice(API_PREFIX.length),
      typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    );
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
});
afterEach(() => {
  resetPhoneDraftsForTests();
  startApp('booth');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const puts = () => hub.sent.filter((s) => s.startsWith('PUT /presentations/d1') && !s.includes('/draft'));

describe('a change on a phone', () => {
  it('goes to the hub as a draft a moment later, and never into the deck', async () => {
    await openWithDraft('d1', deck());
    vi.useFakeTimers();
    note('one', 'typed');
    draftChanged('d1');
    expect(useDraftPlace.getState().d1).toEqual({ at: 'going' });
    await vi.advanceTimersByTimeAsync(DRAFT_MS + 50);
    expect(notesOf(hub.draft?.draft)).toEqual(['typed', 'two']);
    expect(useDraftPlace.getState().d1).toEqual({ at: 'hub' });
    expect(puts()).toEqual([]);
    expect(notesOf(hub.stored)).toEqual(['one', 'two']);
  });

  it('Done puts it in as a version of its own, and the draft goes with it', async () => {
    await openWithDraft('d1', deck());
    note('one', 'typed');
    await flush('d1');
    expect(await done('d1')).toBe(true);
    expect(puts()).toHaveLength(1);
    expect(puts()[0]).toContain('draft=1');
    expect(puts()[0]).not.toContain('auto=1');
    expect(notesOf(hub.stored)).toEqual(['typed', 'two']);
    expect(hub.draft).toBeUndefined();
    expect(useUnsaved.getState().items['pres:d1']).toBeUndefined();
  });

  it('everything undone leaves no draft behind', async () => {
    await openWithDraft('d1', deck());
    note('one', 'typed');
    await flush('d1');
    undo();
    await flush('d1');
    expect(hub.draft).toBeUndefined();
  });

  it('a draft the hub refuses is said and not sent again until it changes', async () => {
    hub.refuse = 403;
    await openWithDraft('d1', deck());
    note('one', 'typed');
    await flush('d1');
    expect(useDraftPlace.getState().d1?.at).toBe('here');
    const n = hub.sent.length;
    draftChanged('d1');
    expect(useDraftPlace.getState().d1?.at).toBe('here');
    expect(hub.sent).toHaveLength(n);
  });

  it('Discard lets go of it here and on the hub', async () => {
    await openWithDraft('d1', deck());
    note('one', 'typed');
    await flush('d1');
    expect(await discardDraft('d1')).toBe(true);
    expect(hub.draft).toBeUndefined();
    expect(notesOf(useEditor.getState().draft)).toEqual(['one', 'two']);
    expect(useEditor.getState().dirty).toBe(false);
  });

  it('without an account it stays on the phone, and Done still works', async () => {
    signIn(false);
    await openWithDraft('d1', deck());
    note('one', 'typed');
    draftChanged('d1');
    expect(useDraftPlace.getState().d1).toEqual({ at: 'here' });
    expect(hub.sent.some((s) => s.includes('/draft'))).toBe(false);
    expect(await done('d1')).toBe(true);
    expect(notesOf(hub.stored)).toEqual(['typed', 'two']);
  });
});

describe('opening a deck again', () => {
  it('has the draft made on another device', async () => {
    hub.draft = {
      base: deck(),
      draft: withNote(deck(), 'one', 'from the tablet'),
      draftRev: 4,
      savedAt: 'now',
    } as DeckDraft;
    await openWithDraft('d1', deck());
    expect(notesOf(useEditor.getState().draft)).toEqual(['from the tablet', 'two']);
    expect(useDraftPlace.getState().d1).toEqual({ at: 'hub' });
    await done('d1');
    expect(notesOf(hub.stored)).toEqual(['from the tablet', 'two']);
    expect(hub.draft).toBeUndefined();
  });

  it('has what the phone could not send before it was closed', async () => {
    await openWithDraft('d1', deck());
    note('one', 'sent');
    await flush('d1');
    hub.away = true;
    note('two', 'not sent');
    await flush('d1');
    await journalFlushNow();
    const kept = journal;
    // The page is closed: its journal stays as it is.
    journal = new MemoryJournal();
    journal.data = structuredClone(kept.data);
    load();
    hub.away = false;
    await openWithDraft('d1', deck());
    expect(notesOf(useEditor.getState().draft)).toEqual(['sent', 'not sent']);
    await flush('d1');
    expect(notesOf(hub.draft?.draft)).toEqual(['sent', 'not sent']);
  });

  it('one changed on two devices keeps both', async () => {
    await openWithDraft('d1', deck());
    note('one', 'phone');
    await flush('d1');
    hub.draft = { ...hub.draft!, draft: withNote(hub.draft!.draft, 'two', 'tablet'), draftRev: 2 };
    note('one', 'phone again');
    await flush('d1');
    await flush('d1');
    expect(notesOf(hub.draft?.draft)).toEqual(['phone again', 'tablet']);
  });
});

describe('which draft a deck opens with', () => {
  const l = (hub?: { rev: number; same: boolean }) => ({
    base: deck(),
    draft: deck(),
    ...(hub ? { hub } : {}),
  });
  const h = (draftRev: number) => ({ draftRev }) as DeckDraft;
  it.each([
    ['nothing anywhere', undefined, null, 'none'],
    ['the hub alone', undefined, h(1), 'hub'],
    ['the phone alone, never sent', l({ rev: 0, same: false }), null, 'local'],
    ['the hub cannot be asked', l({ rev: 2, same: true }), undefined, 'local'],
    ['put in or discarded elsewhere', l({ rev: 2, same: true }), null, 'none'],
    ['put in elsewhere, but more was typed here', l({ rev: 2, same: false }), null, 'local'],
    ['the phone goes on from the hub', l({ rev: 2, same: false }), h(2), 'local'],
    ['newer on the hub, nothing new here', l({ rev: 2, same: true }), h(3), 'hub'],
    ['newer on both', l({ rev: 2, same: false }), h(3), 'both'],
  ] as const)('%s', (_n, local, on, want) => expect(whichDraft(local, on)).toBe(want));
});

describe('the warning before a service', () => {
  const items = [
    { id: 'i1', kind: 'presentation' as const, presentationId: 'd1' },
    { id: 'i2', kind: 'presentation' as const, presentationId: 'gone' },
    { id: 'i3', kind: 'presentation' as const, presentationId: 'd1', skipped: true },
  ];
  it('names the person and a deck Booth has, and only the place of any other', () => {
    const lines = waitingLines(
      { items } as never,
      [{ id: 'd1', title: 'Sermon' }],
      [
        { itemId: 'i1', name: 'Maria' },
        { itemId: 'i2', name: 'Jo' },
        { itemId: 'i3', name: 'Sam' },
      ],
    );
    expect(lines).toEqual([
      '“Sermon”: changes by Maria are not in the deck yet',
      'Item 2: changes by Jo are not in the deck yet',
    ]);
  });

  it('says once what a phone changed, when and by whom, and nothing of a deck Booth does not have', () => {
    const at = new Date(2026, 10, 26, 21, 14).toISOString();
    const lines = lateLines(
      { items } as never,
      [{ id: 'd1', title: 'Sermon' }],
      [
        { itemId: 'i1', at, name: 'Maria' },
        { itemId: 'i3', at, name: 'Maria' },
        { itemId: 'i2', at },
      ],
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^“Sermon” was changed on a phone Thu.* .*14.*, by Maria$/);
  });
});

describe('what an earlier page load left on this phone', () => {
  const known = (over = {}) => ({
    person: undefined as string | undefined,
    rows: undefined,
    presentations: [hub.stored],
    playlists: [],
    ...over,
  });
  const here = (over = {}) => waitingHere(useDraftsHere.getState().left, known(over)).decks;
  /** Change the deck as `who`, then the phone loads the page again. */
  async function leftBy(who: string | undefined): Promise<void> {
    signIn(!!who);
    setDraftAuthor(who);
    await openWithDraft('d1', hub.stored);
    note('one', 'changed');
    await journalFlushNow();
    load();
    await askDraftsHere();
  }

  it('is told after a reload, until the deck is opened to edit', async () => {
    await leftBy(undefined);
    expect(here()).toEqual({ d1: 'Sermon' });
    await openWithDraft('d1', hub.stored);
    expect(notesOf(useEditor.getState().draft)).toEqual(['changed', 'two']);
    expect(here()).toEqual({});
    await askDraftsHere();
    expect(here()).toEqual({});
  });

  it("is not another person's, on a phone that is shared", async () => {
    await leftBy('u1');
    expect(here({ person: 'u1' })).toEqual({ d1: 'Sermon' });
    expect(here({ person: 'u2' })).toEqual({});
    expect(here()).toEqual({});
  });

  it('of a plan comes back when the plan is opened, for who made it, and nothing is sent by itself', async () => {
    const plan = { id: 'p1', rev: 2, name: 'Plan', items: [] } as unknown as Playlist;
    const lib = useLibrary.getState();
    useLibrary.setState({ data: { ...lib.data, playlists: [plan] } });
    setDraftAuthor('u1');
    updatePlaylistDraft(plan, (p) => ({ ...p, name: 'Plan, changed' }));
    await journalFlushNow();
    // The page goes before the save: its timers and what it held go with it.
    vi.clearAllTimers();
    usePlaylistOutbox.setState({ entries: {} });
    load();
    await askDraftsHere();
    const plans = (person: string) =>
      waitingHere(useDraftsHere.getState().left, known({ person, playlists: [plan] })).plans;
    expect(plans('u1')).toEqual({ p1: 'Plan' });
    expect(plans('u2')).toEqual({});

    await takeUpPlan('p1', 'u2');
    expect(usePlaylistOutbox.getState().entries).toEqual({});
    await takeUpPlan('p1', 'u1');
    expect(usePlaylistOutbox.getState().entries.p1).toMatchObject({
      baseRev: 2,
      status: 'error',
      draft: { name: 'Plan, changed' },
    });
    expect(plans('u1')).toEqual({});

    // Discarded: it does not come back.
    discardPlaylistDraft('p1');
    await journalFlushNow();
    load();
    await takeUpPlan('p1', 'u1');
    expect(usePlaylistOutbox.getState().entries).toEqual({});
    resetPlaylistOutboxForTests();
    useLibrary.setState({ data: lib.data });
  });

  it('is not what is saved already, nor what was put in or discarded on another device', async () => {
    await leftBy(undefined);
    expect(here({ presentations: [{ ...withNote(hub.stored, 'one', 'changed'), rev: 9 }] })).toEqual({});
    const left = useDraftsHere.getState().left!;
    const had = left.map((d) => ({
      ...d,
      entry: { ...d.entry, hub: { rev: 2, same: true } },
    })) as typeof left;
    expect(waitingHere(had, known({ rows: {} })).decks).toEqual({});
    // The hub has not said: it may still wait.
    expect(waitingHere(had, known()).decks).toEqual({ d1: 'Sermon' });
    expect(waitingHere(left, known({ rows: {} })).decks).toEqual({ d1: 'Sermon' });
  });

  it('a hub that does not answer is not one without drafts', async () => {
    hub.away = true;
    useDeckDrafts.setState({ rows: undefined });
    expect(await askDrafts()).toBe(false);
    expect(useDeckDrafts.getState().rows).toBeUndefined();
    signIn(false);
    expect(await askDrafts()).toBe(true);
  });
});
