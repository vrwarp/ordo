/**
 * Booth's side of private decks (design/34 §4.4): why a playlist's deck is not in Booth, the refused save of a playlist,
 * Go live's question, the offline Go live, and what a hub without accounts must not notice.
 */
import {
  DEFAULT_GENERAL,
  DEFAULT_LOOKS,
  LEFT_OUT_REASON,
  localDigest,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  resolvePlaylist,
} from '@ordo/domain';
import { ACCOUNT_CODES, type AccessMap, API_PREFIX, type ItemAccess } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { localPlaylist, localResolveCaps } from '../src/core/localResolve.ts';
import { accessTo, deckLink, isShared, mayLeaveBooth } from '../src/lib/access.ts';
import { moveText, playlistsWith, removeDeckText, removeFolderText } from '../src/lib/boothDeck.ts';
import { buildChecklist } from '../src/lib/checklist.ts';
import { leftOutTitle, summarizeDegraded } from '../src/lib/degraded.ts';
import { goLiveWithout, leftOutItems, leftOutLine, missingHint, placeOf } from '../src/lib/leftOut.ts';
import { computePlaylistReadiness } from '../src/lib/playlists.ts';
import { itemSubtitle, itemTitle } from '../src/lib/playlistItems.ts';
import { serviceRelevantUnsaved, startService } from '../src/lib/startService.ts';
import { setDraftJournalBackendForTests } from '../src/state/draftJournal.ts';
import { upsertLocal, useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { followOwnDecks, holdOwnDecks, loadOwnDecks, useOwnDecks } from '../src/state/ownDecks.ts';
import {
  askPlaylistCheck,
  askWhileFailed,
  missingDeck,
  missingKey,
  shouldAsk,
  usePlaylistChecks,
} from '../src/state/playlistCheck.ts';
import {
  flushPlaylist,
  refusedItems,
  refusedText,
  resetPlaylistOutboxForTests,
  updatePlaylistDraft,
  usePlaylistOutbox,
} from '../src/state/playlistOutbox.ts';
import { useSession } from '../src/state/session.ts';
import { useToasts } from '../src/state/toasts.ts';
import { duplicateOf } from '../src/views/library/PresentationsTab.tsx';
import { clearUnsavedRegistryForTests, upsertUnsaved, useUnsaved } from '../src/state/unsaved.ts';

const deck = (id: string, title = id): Presentation => ({
  id,
  rev: 1,
  title,
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: `${id}-s`, label: 'S', short: 'S', slides: [{ id: `${id}-1`, objects: [] }] }],
  arrangements: [],
  archived: false,
});
const pres = (id: string, presentationId: string, more: object = {}): PlaylistItem =>
  ({ id, kind: 'presentation', presentationId, ...more }) as PlaylistItem;
const header = (id: string, title: string): PlaylistItem => ({ id, kind: 'header', title }) as PlaylistItem;
const playlist = (...items: PlaylistItem[]): Playlist => ({ id: 'pl', rev: 1, name: 'Sunday', items });

const SECRET = 'Pastoral visit notes';
const CHURCH: ItemAccess = { can: 'own', booth: 'edit' };
const accessMap = (over: Partial<AccessMap> = {}): AccessMap => ({
  presentations: { song: CHURCH },
  folders: {},
  media: {},
  ...over,
});

type Call = { method: string; path: string; body?: Record<string, unknown> };
let calls: Call[] = [];
/** The hub: decks by id, whether Booth has them, and whose they are. */
let hub: Record<string, { inBooth: boolean; mine?: boolean; there: boolean; owner?: string }> = {};
/** How many more questions about the playlist the hub leaves without an answer (its library process is away). */
let down = 0;
let stored: Playlist;

function open(p: Playlist, accounts = true): void {
  stored = structuredClone(p);
  const lib = emptyLibrary();
  lib.presentations = [deck('song', 'Amazing Grace')];
  lib.playlists = [p];
  if (accounts) lib.access = accessMap();
  useLibrary.setState({ data: lib, loaded: true, attempted: true, source: 'hub', rev: 1 });
}

const signIn = (decks: boolean) =>
  useSession.setState({
    status: 'ready',
    me: {
      role: 'edit',
      setupRequired: false,
      version: 't',
      domain: 'localhost',
      ...(decks
        ? {
            person: {
              id: 'u1',
              name: 'Miriam Bell',
              email: 'miriam@example.org',
              decks: true,
              booth: 'prepare',
              admin: false,
              teams: [],
              keep: true,
              until: '2099-01-01T00:00:00Z',
            },
          }
        : {}),
    } as never,
  });

/** The deck reaches Booth's library, as the hub's message brings it. */
const arrive = (id: string) => {
  upsertLocal('presentations', deck(id, SECRET));
};

beforeEach(() => {
  calls = [];
  down = 0;
  hub = { song: { inBooth: true, there: true }, priv: { inBooth: false, there: true } };
  setDraftJournalBackendForTests({ get: async () => undefined, set: async () => {} }, new Map() as never);
  resetPlaylistOutboxForTests();
  clearUnsavedRegistryForTests();
  usePlaylistChecks.setState({}, true);
  useOwnDecks.setState({ list: undefined, sharing: {} });
  useToasts.setState({ list: [] });
  useLive.setState({ hubConnected: true, localGoLive: undefined });
  signIn(false);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.slice(API_PREFIX.length);
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body ? { body } : {}) });
    const json = (status: number, b: unknown) =>
      new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/playlists/pl/check' && down > 0) {
      down--;
      return json(503, { error: { code: 'library_unavailable', message: 'The library is starting.' } });
    }
    if (path === '/playlists/pl/check')
      return json(200, {
        missing: stored.items.flatMap((it) => {
          if (it.kind !== 'presentation') return [];
          const d = hub[it.presentationId];
          if (!d?.there) return [{ itemId: it.id, why: 'gone' }];
          return d.inBooth
            ? []
            : [
                {
                  itemId: it.id,
                  why: 'not_shared',
                  ...(d.mine ? { yours: true } : {}),
                  ...(d.owner ? { owner: d.owner } : {}),
                },
              ];
        }),
      });
    if (path === '/decks/mine')
      return json(
        200,
        Object.entries(hub)
          .filter(([, d]) => d.mine && !d.inBooth)
          .map(([id]) => ({ id, title: SECRET, updatedAt: '2026-01-01T00:00:00Z' })),
      );
    const share = /^\/presentations\/([^/]+)\/shares$/.exec(path);
    if (share && method === 'PUT') {
      hub[share[1]!]!.inBooth = true;
      arrive(share[1]!);
      return json(200, { shares: [] });
    }
    if (path === '/playlists/pl' && method === 'PUT') {
      const next = body as unknown as Playlist;
      const had = new Set(
        stored.items.flatMap((it) => (it.kind === 'presentation' ? [it.presentationId] : [])),
      );
      const refused = next.items.some(
        (it) => it.kind === 'presentation' && !had.has(it.presentationId) && !hub[it.presentationId]?.inBooth,
      );
      if (refused)
        return json(409, {
          error: { code: ACCOUNT_CODES.notInBooth, message: 'This deck is not shared with Booth.' },
        });
      stored = { ...next, rev: stored.rev + 1 };
      return json(200, stored);
    }
    return json(404, { error: { code: 'not_found', message: 'Not found' } });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const puts = () => calls.filter((c) => c.method === 'PUT' && c.path === '/playlists/pl');
const checks = () => calls.filter((c) => c.path.endsWith('/check'));

/** Answers the next questions in turn, and keeps what they said. */
async function answering(...values: string[]) {
  const mod = await import('../src/components/Confirm.tsx');
  const asked: { title: string; text: string; choices: string[] }[] = [];
  const spy = vi.spyOn(mod, 'choiceDialog').mockImplementation(async (o) => {
    asked.push({ title: o.title, text: o.text, choices: o.choices.map((c) => c.value) });
    return (values.shift() ?? 'cancel') as never;
  });
  return { asked, done: () => spy.mockRestore() };
}

describe('where an item is, and why its deck is missing', () => {
  it('names the place by the row’s number and the header above, never by a title', () => {
    const items = [
      pres('a', 'song'),
      header('h', 'Message'),
      pres('b', 'priv'),
      header('h2', ' '),
      pres('c', 'x'),
    ];
    expect(placeOf(items, 0)).toBe('item 1');
    expect(placeOf(items, 2)).toBe('item 2, under “Message”');
    expect(placeOf(items, 4)).toBe('item 3');
  });

  it('the row says the reason', () => {
    const op = {
      presentation: () => undefined,
      media: () => undefined,
      missing: (d: string) =>
        d === 'mine'
          ? { why: 'not_shared' as const, yours: true as const }
          : d === 'gone'
            ? { why: 'gone' as const }
            : {},
    };
    expect(itemTitle(pres('a', 'mine'), op)).toBe('Not shared with Booth');
    expect(itemSubtitle(pres('a', 'mine'), op)).toContain('yours');
    expect(itemTitle(pres('a', 'gone'), op)).toBe('Deleted deck');
    expect(itemTitle(pres('a', 'other'), op)).toBe('Missing presentation');
    // Without accounts, as before.
    const plain = { presentation: () => undefined, media: () => undefined };
    expect(itemTitle(pres('a', 'other'), plain)).toBe('Missing presentation');
    expect(itemSubtitle(pres('a', 'other'), plain)).toBe('');
  });

  it('readiness lists the places by reason, and is unchanged without accounts', () => {
    const pl = playlist(header('h', 'Message'), pres('a', 'priv'), pres('b', 'gone'), pres('c', 'song'));
    const why = (d: string) => ({ why: d === 'gone' ? ('gone' as const) : ('not_shared' as const) });
    const texts = computePlaylistReadiness(pl, [deck('song')], [], {}, why).map((i) => i.text);
    expect(texts).toEqual([
      'Not shared with Booth: item 1, under “Message”',
      'Deleted presentation: item 2, under “Message”',
    ]);
    expect(computePlaylistReadiness(pl, [deck('song')], [], {})[0]?.text).toBe('2 missing presentations');
  });
});

describe('asking the hub why (GET /playlists/:id/check)', () => {
  it('asks once for one set of missing decks, again when it changes, after a failure or after a minute', () => {
    const at = 1000;
    expect(shouldAsk('', undefined, at)).toBe(false);
    expect(shouldAsk('priv', undefined, at)).toBe(true);
    expect(shouldAsk('priv', { key: 'priv', at }, at + 5)).toBe(false);
    expect(shouldAsk('priv', { key: 'priv', at, decks: {} }, at + 5)).toBe(false);
    expect(shouldAsk('priv x', { key: 'priv', at, decks: {} }, at + 5)).toBe(true);
    expect(shouldAsk('priv', { key: 'priv', at, failed: true }, at + 5)).toBe(true);
    expect(shouldAsk('priv', { key: 'priv', at, decks: {} }, at + 61_000)).toBe(true);
  });

  it('keeps the reasons by deck, and drops them when nothing is missing any more', async () => {
    hub.priv!.mine = true;
    open(playlist(pres('a', 'song'), pres('b', 'priv'), pres('c', 'never')));
    await askPlaylistCheck('pl');
    const e = usePlaylistChecks.getState().pl;
    expect(missingDeck('priv', e)).toEqual({ why: 'not_shared', yours: true });
    expect(missingDeck('never', e)).toEqual({ why: 'gone' });
    arrive('priv');
    arrive('never');
    await askPlaylistCheck('pl');
    expect(usePlaylistChecks.getState().pl).toBeUndefined();
    expect(checks()).toHaveLength(1);
  });

  it('a failure leaves the item missing without a reason, and throws nothing', async () => {
    open(playlist(pres('b', 'priv')));
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await askPlaylistCheck('pl');
    expect(usePlaylistChecks.getState().pl?.failed).toBe(true);
    expect(missingDeck('priv', usePlaylistChecks.getState().pl)).toEqual({});
  });

  it('asks again after a failure, less and less often, until there is an answer or the page closes', async () => {
    vi.useFakeTimers();
    open(playlist(pres('b', 'priv')));
    down = 3;
    await askPlaylistCheck('pl');
    // Two parts of one page may show the same playlist: still one question at a time.
    const stops = [askWhileFailed('pl'), askWhileFailed('pl')];
    await vi.advanceTimersByTimeAsync(4_900);
    expect(checks()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(checks()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(checks()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_100 + 20_000);
    expect(checks()).toHaveLength(4);
    expect(missingDeck('priv', usePlaylistChecks.getState().pl)).toEqual({ why: 'not_shared' });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(checks()).toHaveLength(4);
    // Closed while the hub does not answer.
    down = 100;
    await askPlaylistCheck('pl');
    for (const stop of stops) stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(checks()).toHaveLength(5);
  });

  it('says who can share it, when the hub says so', async () => {
    hub.priv!.owner = 'Maria';
    const p = playlist(pres('b', 'priv'));
    open(p);
    await askPlaylistCheck('pl');
    const missing = (d: string) => missingDeck(d, usePlaylistChecks.getState().pl);
    expect(missingHint(missing('priv'))).toBe('Ask Maria to share it with Booth');
    expect(leftOutItems(p, [], missing).map(leftOutLine)).toEqual([
      'Item 1: not shared with Booth. Ask Maria to share it',
    ]);
    // The church's own, and an older hub: nobody to name.
    expect(missingHint({ why: 'not_shared' })).toBe('Its owner can share it with Booth');
    expect(missingHint({ why: 'not_shared', yours: true, owner: 'Miriam Bell' })).toContain('yours');
    expect(missingHint({ why: 'not_shared', may: true, owner: 'Omar' })).toBe(
      'You can edit this deck of Omar: share it with Booth to use it',
    );
  });

  it('what is missing is one string for one set, whatever the order', () => {
    expect(
      missingKey(playlist(pres('a', 'x'), pres('b', 'song'), pres('c', 'a'), pres('d', 'x')), [deck('song')]),
    ).toBe('a x');
    expect(missingKey(undefined, [])).toBe('');
  });
});

describe('a playlist the hub refuses to save (not_shared_with_booth)', () => {
  const base = playlist(pres('a', 'song'));
  const add = () => updatePlaylistDraft(base, (p) => ({ ...p, items: [...p.items, pres('b', 'priv')] }));

  it('keeps the draft, says which item, and does not send it again until something changes', async () => {
    vi.useFakeTimers();
    open(base);
    add();
    await vi.advanceTimersByTimeAsync(700);
    expect(puts()).toHaveLength(1);
    const entry = usePlaylistOutbox.getState().entries.pl!;
    expect(entry.status).toBe('error');
    expect(entry.draft.items).toHaveLength(2);
    expect(refusedText(refusedItems(entry))).toBe(
      'The playlist is not saved: item 2 is not shared with Booth.',
    );
    // Typing on, leaving the page, asking to save: nothing is sent while the hub would refuse it again.
    updatePlaylistDraft(base, (p) => ({ ...p, name: 'Sunday evening' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await flushPlaylist('pl')).toBe(false);
    expect(await useUnsaved.getState().items['playlist:pl']!.save()).toBe(false);
    expect(puts()).toHaveLength(1);
    expect(usePlaylistOutbox.getState().entries.pl!.draft.name).toBe('Sunday evening');
  });

  it('is saved once the item is taken out', async () => {
    vi.useFakeTimers();
    open(base);
    add();
    await vi.advanceTimersByTimeAsync(700);
    updatePlaylistDraft(base, (p) => ({
      ...p,
      name: 'New name',
      items: p.items.filter((i) => i.id !== 'b'),
    }));
    await vi.advanceTimersByTimeAsync(700);
    expect(puts()).toHaveLength(2);
    expect(stored.name).toBe('New name');
    expect(usePlaylistOutbox.getState().entries.pl).toBeUndefined();
  });

  it('is saved by itself once the deck comes into Booth, and only then', async () => {
    open(base);
    add();
    await flushPlaylist('pl');
    arrive('unrelated');
    await Promise.resolve();
    expect(puts()).toHaveLength(1);
    hub.priv!.inBooth = true;
    arrive('priv');
    await vi.waitFor(() => expect(usePlaylistOutbox.getState().entries.pl).toBeUndefined());
    expect(puts()).toHaveLength(2);
    expect(stored.items).toHaveLength(2);
  });

  it('a plain conflict still loads the other version, as before', async () => {
    open(base);
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? Response.json({ error: { code: 'conflict', message: 'x' } }, { status: 409 })
        : Response.json({ ...base, rev: 5, name: 'Theirs' }),
    );
    updatePlaylistDraft(base, (p) => ({ ...p, name: 'Mine' }));
    expect(await flushPlaylist('pl')).toBe(false);
    expect(usePlaylistOutbox.getState().entries.pl).toBeUndefined();
    expect(useLibrary.getState().data.playlists[0]?.name).toBe('Theirs');
  });
});

describe('Go live with items Booth does not have', () => {
  const pl = playlist(
    pres('a', 'song'),
    header('h', 'Message'),
    pres('b', 'priv'),
    pres('s', 'skip', { skipped: true }),
  );

  it('asks once, names the place and the reason, and goes on; no title and no skipped item', async () => {
    open(pl);
    const q = await answering('go');
    expect(await startService('pl')).toBe(true);
    q.done();
    expect(q.asked).toHaveLength(1);
    expect(q.asked[0]!.title).toBe('Go live without this item?');
    expect(q.asked[0]!.text).toContain('Item 2, under “Message”: not shared with Booth');
    expect(q.asked[0]!.text).not.toContain('tem 3');
    expect(q.asked[0]!.choices).toEqual(['cancel', 'go']);
  });

  it('can be cancelled', async () => {
    open(pl);
    const q = await answering('cancel');
    expect(await startService('pl')).toBe(false);
    q.done();
  });

  it('offers to share one’s own deck first', async () => {
    hub.priv!.mine = true;
    signIn(true);
    open(pl);
    const q = await answering('share');
    expect(await startService('pl')).toBe(true);
    q.done();
    expect(q.asked[0]!.choices).toEqual(['cancel', 'share', 'go']);
    expect(calls.find((c) => c.path === '/presentations/priv/shares')?.body).toEqual({
      with: { kind: 'booth' },
      can: 'edit',
    });
  });

  it('a hub that does not answer holds Go live up for a moment, not for good', async () => {
    vi.useFakeTimers();
    open(pl);
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    const q = await answering('go');
    const going = startService('pl');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await going).toBe(true);
    q.done();
    expect(q.asked[0]!.text).toContain('not shared with Booth, or deleted');
  });

  it('without the hub, the question about this PC says it: no second one', async () => {
    open(pl);
    useLive.setState({ hubConnected: false });
    const q = await answering('go');
    expect(await startService('pl')).toBe(true);
    q.done();
    expect(q.asked).toHaveLength(0);
    expect(useLive.getState().localGoLive).toBe('pl');
  });

  it('a playlist that is not saved because of such an item: take it out, or do not go live', async () => {
    const base = playlist(pres('a', 'song'));
    open(base);
    updatePlaylistDraft(base, (p) => ({ ...p, items: [...p.items, pres('b', 'priv')] }));
    let q = await answering('cancel');
    expect(await startService('pl')).toBe(false);
    q.done();
    expect(q.asked[0]!.title).toBe('The playlist is not saved');
    q = await answering('go');
    expect(await startService('pl')).toBe(true);
    q.done();
    expect(stored.items).toHaveLength(1);
    expect(usePlaylistOutbox.getState().entries.pl).toBeUndefined();
  });

  it('does not show the title of a deck that left Booth while it had unsaved changes here', () => {
    open(pl);
    upsertUnsaved({
      key: 'pres:priv',
      kind: 'presentation',
      id: 'priv',
      label: SECRET,
      route: { name: 'edit', id: 'priv' },
      save: async () => true,
      discard: () => {},
    });
    expect(serviceRelevantUnsaved('pl')).toEqual([]);
    open(pl, false);
    expect(serviceRelevantUnsaved('pl').map((i) => i.key)).toEqual(['pres:priv']);
  });

  it('several items: the words follow', () => {
    const left = leftOutItems(playlist(pres('a', 'x'), pres('b', 'y')), []);
    expect(goLiveWithout(left).title).toBe('Go live without these 2 items?');
  });
});

describe('a hub without accounts', () => {
  it('asks nothing, checks nothing, and has no decks of anyone', async () => {
    open(playlist(pres('a', 'song'), pres('b', 'priv')), false);
    const q = await answering();
    expect(await startService('pl')).toBe(true);
    q.done();
    expect(q.asked).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(await loadOwnDecks()).toEqual([]);
    expect(calls).toHaveLength(0);
    const lib = useLibrary.getState().data;
    expect(deckLink(lib, 'priv')).toBe('edit');
    expect(isShared(lib, 'm')).toBe(true);
    expect(accessTo(lib, 'presentations', 'priv')).toEqual({ can: 'own' });
  });
});

describe('Go live from this PC (the hub away)', () => {
  const inputs = (d: Parameters<typeof localPlaylist>[1], p: Playlist) => ({
    ...localPlaylist(p, d),
    presentation: (id: string) => d.presentations.find((x) => x.id === id),
    media: () => undefined,
    fonts: () => [],
    looks: DEFAULT_LOOKS,
    general: DEFAULT_GENERAL,
  });
  const run = (d: Parameters<typeof localPlaylist>[1], p: Playlist) =>
    resolvePlaylist(inputs(d, p), p.id, { digest: localDigest, ...localResolveCaps() });

  it('leaves the row out like the hub, and names the row only', () => {
    const p = playlist(pres('a', 'song'), pres('b', 'priv'));
    const resolved = run({ access: accessMap(), presentations: [deck('song')] }, p);
    expect(resolved.playlist.items.map((i) => i.id)).toEqual(['a']);
    expect(resolved.degraded).toEqual([{ cueIndex: -1, reason: LEFT_OUT_REASON.not_here, itemId: 'b' }]);
    // The same words as in the question before it: this PC cannot tell whether the deck was deleted.
    expect(summarizeDegraded(resolved, [], 20, p).leftOut).toEqual([
      'After “song”: not shared with Booth, or deleted',
    ]);
  });

  it('without accounts a missing presentation refuses the service, as before', () => {
    const p = playlist(pres('a', 'song'), pres('b', 'priv'));
    expect(localPlaylist(p, { presentations: [deck('song')] })).toEqual({ playlist: p });
    expect(() => run({ presentations: [deck('song')] }, p)).toThrow();
  });
});

describe('during the service', () => {
  /** The running service: what it has of the playlist, and what it goes without. */
  const running = (items: PlaylistItem[], degraded: object[]) =>
    ({
      manifestId: 'm',
      playlist: playlist(...items),
      presentations: { song: deck('song', 'Amazing Grace'), new: deck('new', 'Love your enemies (new)') },
      media: {},
      degraded,
    }) as never;
  const without = (itemId: string, why: keyof typeof LEFT_OUT_REASON = 'not_shared') => ({
    cueIndex: -1,
    reason: LEFT_OUT_REASON[why],
    itemId,
  });

  it('says after which item, never a number: the live list counts without what is left out', () => {
    const items = [pres('w', 'new'), pres('a', 'song'), pres('b', 'priv'), pres('c', 'new')];
    const live = running([items[0]!, items[1]!, items[3]!], [without('b')]);
    expect(summarizeDegraded(live, [], 20, playlist(...items)).leftOut).toEqual([
      'After “Amazing Grace”: not shared with Booth',
    ]);
    // First of all, and first under its header.
    const p = playlist(pres('b', 'priv'), header('h', 'Message'), pres('c', 'x'), pres('a', 'song'));
    expect(
      summarizeDegraded(running([p.items[1]!, p.items[3]!], [without('c'), without('b')]), [], 20, p).leftOut,
    ).toEqual(['At the start: not shared with Booth', 'At the start of “Message”: not shared with Booth']);
  });

  it('tells the reasons apart, and what the hub said before still counts', () => {
    const p = playlist(pres('a', 'song'), pres('b', 'priv'), pres('c', 'x'));
    const live = running(
      [p.items[0]!],
      [without('b'), without('c', 'gone'), { cueIndex: -1, reason: 'cached copy' }],
    );
    expect(summarizeDegraded(live, [], 20, p)).toEqual({
      service: ['cached copy'],
      cues: [],
      counts: {},
      leftOut: [
        'After “Amazing Grace”: not shared with Booth',
        'After “Amazing Grace”: no longer in the library',
      ],
      leftOutCount: 2,
    });
    const known = (why: 'not_shared' | 'gone') => ({ x: { why } });
    expect(summarizeDegraded(live, [], 20, p, known('not_shared')).leftOut).toEqual([
      'After “Amazing Grace”, 2 items: not shared with Booth',
    ]);
    // Started without the hub, which had said before that the deck was deleted.
    const alone = running([p.items[0]!], [without('c', 'not_here')]);
    expect(summarizeDegraded(alone, [], 20, p, known('gone')).leftOut).toEqual([
      'After “Amazing Grace”: no longer in the library',
    ]);
    // The item was taken out of the playlist meanwhile.
    expect(summarizeDegraded(running([], [without('b')]), [], 20, playlist()).leftOut).toEqual([
      'One item: not shared with Booth',
    ]);
  });

  it('counts many left-out items by where they are, in the order of the playlist, and never says a title', () => {
    const many = Array.from({ length: 30 }, (_, i) => pres(`i${i}`, 'priv'));
    const p = playlist(header('h', 'Message'), ...many, pres('a', 'song'), pres('z', 'priv'));
    const out = (...ids: string[]) =>
      running(
        [p.items[0]!, pres('a', 'song')],
        ids.map((id) => without(id)),
      );
    const sum = summarizeDegraded(out('z', ...many.map((i) => i.id).reverse()), [], 20, p);
    expect(sum.leftOut).toEqual([
      'At the start of “Message”, 30 items: not shared with Booth',
      'After “Amazing Grace”: not shared with Booth',
    ]);
    expect(leftOutTitle(sum.leftOutCount!)).toContain('31 items');
    // Two that left the playlist since share a line, and are counted.
    expect(summarizeDegraded(out('i0', 'x', 'y'), [], 20, p).leftOut).toEqual([
      'At the start of “Message”: not shared with Booth',
      '2 items: not shared with Booth',
    ]);
    // A long title does not fill the banner.
    const long = playlist(header('h', 'M'.repeat(90)), pres('b', 'priv'));
    expect(
      summarizeDegraded(running([long.items[0]!], [without('b')]), [], 20, long).leftOut![0]!.length,
    ).toBeLessThan(90);
  });
});

describe('“Your decks” while it is open', () => {
  it('are kept while anything on the page shows them, and forgotten after the last', () => {
    const panel = holdOwnDecks();
    const note = holdOwnDecks();
    useOwnDecks.setState({ list: [{ id: 'priv', title: 'Notes', updatedAt: '' }] });
    panel();
    panel();
    expect(useOwnDecks.getState().list).toHaveLength(1);
    note();
    expect(useOwnDecks.getState().list).toBeUndefined();
  });

  const asked = () => calls.filter((c) => c.path === '/decks/mine').length;
  const change = (presentations: Presentation[]) =>
    useLibrary.setState((s) => ({ data: { ...s.data, presentations } }));

  it('is read again once when decks leave Booth, and not when one is edited', async () => {
    vi.useFakeTimers();
    signIn(true);
    open(playlist());
    change([deck('song'), deck('x'), deck('y')]);
    const stop = followOwnDecks();
    change([deck('song', 'Another title'), deck('x'), deck('y')]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked()).toBe(0);
    change([deck('song'), deck('y')]);
    change([deck('song')]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked()).toBe(1);
    stop();
    change([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked()).toBe(1);
  });
});

describe('Duplicate', () => {
  it('leaves out a folder that is gone, or that takes nothing new from Booth; without accounts it is as before', async () => {
    const folders = [
      { id: 'theirs', name: 'Youth' },
      { id: 'open', name: 'Sunday' },
    ];
    const of = async (folderId: string, accounts = true) => {
      const lib = { ...emptyLibrary(), folders };
      if (accounts) lib.access = accessMap({ folders: { theirs: { can: 'view' }, open: { can: 'edit' } } });
      return duplicateOf({ ...deck('d', 'Sermon'), folderId }, lib);
    };
    expect(await of('open')).toMatchObject({ title: 'Sermon copy', folderId: 'open', rev: 1 });
    expect(await of('theirs')).not.toHaveProperty('folderId');
    expect(await of('never')).not.toHaveProperty('folderId');
    expect(await of('never', false)).toMatchObject({ title: 'Sermon copy', folderId: 'never' });
  });
});

describe('Remove from Booth', () => {
  const ben: ItemAccess = { can: 'edit', booth: 'edit', owner: { id: 'u2', name: 'Ben Hart' } };

  it('is offered for a deck that somebody lends to Booth, never for Booth’s own or a song', () => {
    expect(mayLeaveBooth(ben)).toBe(true);
    expect(mayLeaveBooth({ can: 'team', booth: 'edit', everyone: 'edit' })).toBe(false);
    expect(mayLeaveBooth({ can: 'own', booth: 'edit' })).toBe(false);
    expect(mayLeaveBooth(ben, true)).toBe(false);
    // Without accounts: nothing new.
    expect(mayLeaveBooth({ can: 'own' })).toBe(false);
  });

  it('says where the deck stays, which playlists use it, the running service and the unsaved changes', () => {
    const lists = playlistsWith(
      [{ ...playlist(pres('a', 'd')), name: 'Easter' }, playlist(pres('a', 'other'))],
      'd',
    );
    expect(lists).toEqual(['Easter']);
    const text = removeDeckText({ title: 'Sermon' }, ben, { playlists: lists, running: true, unsaved: true });
    expect(text).toContain('it stays with Ben Hart, who can share it with Booth again');
    expect(text).toContain('The playlist “Easter” uses it. The next Go live leaves it out.');
    expect(text).toContain('keeps its copy until End service');
    expect(text).toContain('unsaved changes');
    const quiet = removeDeckText(
      { title: 'Sermon' },
      { ...ben, mine: true },
      { playlists: [], running: false, unsaved: false },
    );
    expect(quiet).toBe(
      'Remove “Sermon” from Booth? It stays in your decks in Decks, and you can share it with Booth again.',
    );
    expect(removeFolderText('Youth', ben, 2)).toContain('The 2 decks in it leave Booth too');
  });

  it('a move asks only when it changes something for someone', () => {
    expect(moveText({ gains: [], loses: [] })).toBeUndefined();
    expect(moveText({ gains: ['Booth'], loses: [] })).toBe('Can open it from now on: Booth.');
    expect(moveText({ gains: [], loses: ['Booth'] })).toContain('It leaves Booth');
  });
});

describe('the printed checklist', () => {
  it('has the new lines only on a hub with accounts', () => {
    const text = (accounts: boolean) =>
      JSON.stringify(buildChecklist(emptyLibrary().settings, 'http://op', accounts));
    expect(text(false)).not.toContain('shared');
    expect(text(false)).toContain('operate PIN');
    expect(text(true)).toContain('booth PIN');
    expect(text(true)).toContain('Not shared with Booth');
  });
});
