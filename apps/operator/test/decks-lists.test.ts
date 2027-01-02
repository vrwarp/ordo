/**
 * The lists of Decks' home on a hub with accounts (design/34 §4.2; `decks/deckList.ts`): which place shows what, where a
 * new deck goes, and what a menu offers. Nothing a person may open may be in no list.
 */
import type { Presentation } from '@ordo/domain';
import type { AccessMap, Folder, ItemAccess } from '@ordo/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deckAccess,
  deckActs,
  folderActs,
  folderChoices,
  hiddenCount,
  homeLists,
  isInside,
  marksOf,
  mayMove,
  opened,
  slideCount,
  type Reader,
  whereIs,
} from '../src/decks/deckList.ts';
import { goWhereItLands, homeListsNow, isPin, landing, readerOf, useFolder } from '../src/decks/homeStore.ts';
import { useLibrary } from '../src/state/library.ts';
import { refreshSession, useSession } from '../src/state/session.ts';

const api = vi.hoisted(() => vi.fn());
vi.mock('@ordo/client', async (real) => ({ ...(await real<object>()), api }));

const deck = (id: string, o: Partial<Presentation> = {}): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'slides',
  meta: { tags: [] },
  sections: [],
  arrangements: [],
  themeId: 'default',
  archived: false,
  source: { kind: 'manual' },
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...o,
});
const folder = (id: string, parentId?: string): Folder => ({
  id,
  name: id,
  ...(parentId ? { parentId } : {}),
});
const ben = { id: 'ben', name: 'Ben' };
const own: ItemAccess = { can: 'own', mine: true };
const theirs = (o: Partial<ItemAccess> = {}): ItemAccess => ({ can: 'view', owner: ben, ...o });
const access = (
  presentations: AccessMap['presentations'],
  folders: AccessMap['folders'] = {},
): AccessMap => ({ presentations, folders, media: {} });

const YOUTH = { id: 'y', name: 'Youth' };
const maria: Reader = { booth: false, teams: [YOUTH] };
const inBooth: Reader = { booth: true, teams: [YOUTH] };
const lists = (
  decks: Presentation[],
  a: AccessMap,
  reader: Reader | undefined = maria,
  folders: Folder[] = [],
) => homeLists({ presentations: decks, folders, access: a }, reader);
const shown = (l: ReturnType<typeof lists>) =>
  Object.fromEntries(l.shelves.map((s) => [s.place, s.decks.map((p) => p.id)]));

describe('the places', () => {
  const decks = ['mine', 'given', 'team', 'all', 'church'].map((id) => deck(id));
  const a = access({
    mine: { ...own, teams: ['y'], everyone: 'view' },
    given: theirs(),
    team: theirs({ teams: ['y'], can: 'edit' }),
    all: theirs({ everyone: 'view' }),
    church: { can: 'edit', booth: 'edit' },
  });

  it('list mine, what is shared with me, each of my teams and everyone', () => {
    expect(shown(lists(decks.slice(0, 4), a))).toEqual({
      mine: ['mine'],
      shared: ['given', 'team'],
      'team:y': [],
      everyone: ['mine', 'all'],
    });
  });

  it('of a team: what it owns, and apart from that what others share with it', () => {
    const youths: ItemAccess = { can: 'team', owner: { id: 'team:y', name: 'Youth' } };
    const l = lists([...decks, deck('youth')], access({ ...a.presentations, youth: youths }), inBooth);
    const at = (place: string) => l.shelves.find((s) => s.place === place)!;
    expect(at('team:y').decks.map((p) => p.id)).toEqual(['youth']);
    expect(at('team:y').lent!.decks.map((p) => p.id)).toEqual(['mine', 'team']);
    expect(at('booth').lent!.decks).toEqual([]);
    expect(at('mine').lent).toBeUndefined();
    expect(shown(l).shared).not.toContain('youth');
    // One who is not in Youth has it by somebody's share.
    const l2 = lists([deck('youth')], access({ youth: { ...youths, can: 'view' } }), {
      booth: false,
      teams: [],
    });
    expect(shown(l2).shared).toEqual(['youth']);
  });

  it("show Booth's decks as a place of their own to someone with Booth", () => {
    const l = lists(decks, a, inBooth);
    expect(l.shelves.map((s) => s.name)).toEqual([
      'My decks',
      'Shared with me',
      'Booth',
      'Youth',
      'Everyone',
    ]);
    expect(shown(l).booth).toEqual(['church']);
    expect(shown(l).shared).not.toContain('church');
  });

  it('are one list for a PIN session, which has no decks of its own', () => {
    const l = homeLists({ presentations: decks, folders: [], access: a }, undefined);
    expect(l.shelves.map((s) => s.name)).toEqual(['All decks']);
    expect(shown(l).all).toHaveLength(5);
  });

  it('leave out nothing that may be opened, whatever way it came', () => {
    // Every way an item can reach someone: owner or not, Booth, everyone, a team of theirs or one they are not in.
    const all: ItemAccess[] = [];
    for (const who of [{ mine: true as const }, { owner: ben }, {}])
      for (const booth of [undefined, 'view'] as const)
        for (const everyone of [undefined, 'edit'] as const)
          for (const teams of [undefined, ['y'], ['gone']])
            all.push({
              can: 'mine' in who ? 'own' : 'view',
              ...who,
              ...(booth ? { booth } : {}),
              ...(everyone ? { everyone } : {}),
              ...(teams ? { teams } : {}),
            });
    const many = all.map((_, i) => deck(`d${i}`));
    const map = access(Object.fromEntries(all.map((x, i) => [`d${i}`, x])));
    for (const reader of [maria, inBooth, undefined]) {
      const l = homeLists({ presentations: many, folders: [], access: map }, reader);
      const listed = new Set(l.shelves.flatMap((s) => s.decks.map((p) => p.id)));
      expect(many.filter((p) => !listed.has(p.id))).toEqual([]);
    }
  });

  it('put a deck the hub has not described yet into My decks: this page has just made it', () => {
    expect(shown(lists([deck('new')], access({}))).mine).toEqual(['new']);
  });

  it('show a person their own song that Booth does not have: no other list would', () => {
    const songs = ['mine', 'lent', 'church', 'unknown'].map((id) => deck(id, { kind: 'song' }));
    const l = lists(
      songs,
      access({ mine: own, lent: { ...own, booth: 'edit' }, church: { can: 'own', booth: 'edit' } }),
      inBooth,
    );
    expect(l.decks.map((p) => p.id)).toEqual(['mine']);
    expect(shown(l).mine).toEqual(['mine']);
  });

  it('are newest first, without songs, and with archived decks apart, for those who can bring them back', () => {
    const l = lists(
      [
        deck('old', { updatedAt: '2025-01-01T00:00:00.000Z' }),
        deck('new'),
        deck('song', { kind: 'song' }),
        deck('away', { archived: true }),
        deck('theirs', { archived: true }),
      ],
      access({
        old: own,
        new: own,
        song: { ...own, booth: 'edit' },
        away: own,
        theirs: theirs({ can: 'edit' }),
      }),
    );
    expect(shown(l).mine).toEqual(['new', 'old']);
    expect(l.archive.map((p) => p.id)).toEqual(['away']);
  });

  it('offer Restore and Delete for one’s own, and for a team’s to its people', () => {
    // As the hub describes a deck (access.ts `accessOf`): its owner and a team's managers have `own`, its people `team`.
    const said: Record<string, { a?: ItemAccess; restore: boolean; del: boolean }> = {
      mine: { a: { ...own, booth: 'edit', shared: true }, restore: true, del: true },
      view: { a: theirs({ everyone: 'view' }), restore: false, del: false },
      edit: { a: theirs({ can: 'edit', teams: ['y'], booth: 'edit' }), restore: false, del: false },
      churchView: { a: { can: 'view', everyone: 'view' }, restore: false, del: false },
      churchEdit: { a: { can: 'edit', everyone: 'edit' }, restore: false, del: false },
      churchTeam: { a: { can: 'team', booth: 'edit' }, restore: true, del: true },
      churchOwn: { a: { can: 'own', booth: 'edit' }, restore: true, del: true },
      // Not described: someone's deck may come back from a save that was answered after it was taken away.
      unknown: { restore: false, del: false },
    };
    const decks = Object.keys(said).map((id) => deck(id, { archived: true }));
    const map = access(
      Object.fromEntries(Object.entries(said).flatMap(([id, x]) => (x.a ? [[id, x.a]] : []))),
    );
    for (const reader of [maria, inBooth, undefined]) {
      const l = lists(decks, map, reader);
      const offered = (act: 'restore' | 'delete') =>
        l.archive.filter((p) => deckActs(deckAccess(l, p.id), true).includes(act)).map((p) => p.id);
      expect(offered('restore').sort()).toEqual(
        decks
          .map((p) => p.id)
          .filter((id) => said[id]!.restore)
          .sort(),
      );
      expect(offered('delete').sort()).toEqual(
        decks
          .map((p) => p.id)
          .filter((id) => said[id]!.del)
          .sort(),
      );
      // From the other lists too: it goes to the trash, and comes back from there.
      for (const x of Object.values(said)) if (x.a) expect(deckActs(x.a).includes('delete')).toBe(x.del);
    }
  });
});

describe('folders', () => {
  const folders = [folder('Camp'), folder('Games', 'Camp'), folder('Theirs'), folder('Inner', 'Theirs')];
  const a = access(
    { a: own, b: own, c: theirs({ teams: ['y'] }) },
    { Camp: own, Games: { ...own, teams: ['y'] }, Theirs: theirs(), Inner: theirs({ can: 'edit' }) },
  );
  const l = lists(
    [deck('a', { folderId: 'Camp' }), deck('b', { folderId: 'Games' }), deck('c', { folderId: 'Games' })],
    a,
    maria,
    folders,
  );
  const tree = (place: string) =>
    l.shelves.find((s) => s.place === place)!.folders.map((r) => [r.folder.id, r.depth, r.decks.length]);

  it('stand under each other in their place and count the decks in all that is inside', () => {
    expect(tree('mine')).toEqual([
      ['Camp', 0, 3],
      ['Games', 1, 2],
    ]);
  });
  it('stand at the top of a place that does not have the folder above', () => {
    expect(tree('team:y')).toEqual([]);
    const lent = l.shelves.find((s) => s.place === 'team:y')!.lent!;
    expect(lent.folders.map((r) => [r.folder.id, r.depth, r.decks.length])).toEqual([['Games', 0, 2]]);
  });
  it('are all listed when they are inside each other, or in one that is gone', () => {
    const odd = lists([deck('a', { folderId: 'x' })], access({ a: own }, { x: own, y: own, z: own }), maria, [
      folder('x', 'y'),
      folder('y', 'x'),
      folder('z', 'deleted'),
    ]);
    expect(odd.shelves[0]!.folders.map((r) => r.folder.id).sort()).toEqual(['x', 'y', 'z']);
  });
  it('open: a folder that is gone leaves its place, a place that is gone leaves the first', () => {
    expect(opened(l, { place: 'mine', id: 'Games' }).row?.folder.id).toBe('Games');
    expect(opened(l, { place: 'team:y', id: 'Camp' }).shelf.place).toBe('mine');
    expect(opened(l, { place: 'shared', id: 'deleted' })).toMatchObject({ shelf: { place: 'shared' } });
    expect(opened(l, { place: 'shared', id: 'deleted' }).row).toBeUndefined();
    expect(opened(l, { place: 'team:left' }).shelf.place).toBe('mine');
    expect(opened(l, { place: 'archive' }).shelf.place).toBe('mine');
  });
  it('take a deck only from someone who may edit them, and are offered once', () => {
    expect(folderChoices(l).map((c) => [c.place, c.rows.map((r) => r.folder.id)])).toEqual([
      ['My decks', ['Camp', 'Games']],
      ['Shared with me', ['Inner']],
    ]);
  });
  it('do not go into themselves', () => {
    expect(isInside(l, 'Camp', 'Camp')).toBe(true);
    expect(isInside(l, 'Games', 'Camp')).toBe(true);
    expect(isInside(l, 'Camp', 'Games')).toBe(false);
  });
  it('say in a search where a deck is', () => {
    expect(l.decks.map((p) => [p.id, whereIs(l, p)]).sort()).toEqual([
      ['a', 'My decks › Camp'],
      ['b', 'My decks › Camp › Games'],
      ['c', 'Youth › Camp › Games'],
    ]);
  });
});

describe('a card', () => {
  it('is marked private only when nobody else has it', () => {
    expect(marksOf(own)).toEqual(['private']);
    for (const more of [
      { shared: true as const },
      { teams: ['y'] },
      { everyone: 'view' as const },
      { booth: 'view' as const },
    ])
      expect(marksOf({ ...own, ...more })).not.toContain('private');
    expect(marksOf({ ...own, shared: true, booth: 'edit' })).toEqual(['shared', 'booth']);
    expect(marksOf(theirs())).toEqual([]);
  });
  it('is not called private while a link opens it to anyone, and is again once the link is over', () => {
    expect(marksOf({ ...own, linked: 2000 }, 1000)).toEqual(['link']);
    expect(marksOf({ ...own, linked: 2000 }, 2000)).toEqual(['private']);
    expect(marksOf({ ...own, linked: 2000, shared: true }, 1000)).toEqual(['shared']);
  });

  it('offers what its access allows and nothing else', () => {
    expect(deckActs(theirs())).toEqual(['copy', 'share', 'downloads']);
    expect(deckActs(theirs({ can: 'edit' }))).toEqual(['copy', 'rename', 'share', 'downloads']);
    // A team's: its people look after it, those it is shared with do not.
    const all = ['copy', 'rename', 'share', 'downloads', 'move', 'archive', 'delete'];
    expect(deckActs({ can: 'team' })).toEqual(all);
    expect(deckActs({ can: 'edit' })).toEqual(['copy', 'rename', 'share', 'downloads']);
    expect(deckActs({ can: 'edit' }, true)).toEqual(['copy']);
    expect(deckActs(own)).toEqual(all);
    // On the page of a team it is shared with: its owner can give it to the team, and its sharing there ends.
    expect(deckActs(own, false, { lentTo: 'y' })).toEqual([
      ...all.slice(0, 5),
      'here',
      'unlend',
      'archive',
      'delete',
    ]);
    expect(deckActs(theirs({ can: 'edit', share: true }), false, { lentTo: 'y' })).not.toContain('here');
    expect(deckActs(theirs({ booth: 'view' }), false, { lentTo: 'booth' })).toContain('unlend');
    expect(deckActs(own, true)).toEqual(['copy', 'restore', 'delete']);
    expect(folderActs(theirs())).toEqual(['share']);
    expect(folderActs(theirs({ can: 'edit' }))).toEqual(['share', 'inside', 'rename']);
    expect(folderActs(own)).toEqual(['share', 'inside', 'rename', 'move', 'delete']);
    // Theirs to edit, and in a folder they may change too: moved and taken out, never archived or deleted.
    const shared = { moves: true, inFolder: true };
    expect(deckActs(theirs({ can: 'edit', share: true }), false, shared)).toEqual([
      'copy',
      'rename',
      'share',
      'downloads',
      'move',
      'takeout',
    ]);
    expect(folderActs(theirs({ can: 'edit', share: true }), shared)).toEqual([
      'share',
      'inside',
      'rename',
      'move',
      'takeout',
    ]);
  });

  it('may be moved by whoever may edit it and the folder it is in', () => {
    const edit = theirs({ can: 'edit', share: true });
    const l = lists([], access({}, { open: edit, look: theirs() }), maria, [folder('open'), folder('look')]);
    expect(mayMove(l, edit, undefined)).toBe(true);
    expect(mayMove(l, edit, 'open')).toBe(true);
    expect(mayMove(l, edit, 'look')).toBe(false);
    // In a folder they do not see.
    expect(mayMove(l, edit, 'hidden')).toBe(false);
    // Only lent to Booth: edited there, and nothing more.
    expect(mayMove(l, theirs({ can: 'edit' }), undefined)).toBe(false);
    expect(mayMove(l, own, 'hidden')).toBe(true);
  });
});

describe('Home', () => {
  const before = { lib: useLibrary.getState(), me: useSession.getState().me };
  afterEach(() => {
    useLibrary.setState(before.lib, true);
    useSession.setState({ me: before.me });
    useFolder.setState({ place: undefined, id: undefined });
  });
  const load = (o: object) =>
    useLibrary.setState({ data: { ...useLibrary.getState().data, ...o }, source: 'hub' });

  it('has no places on a hub without accounts, and a new deck goes where it went before', () => {
    load({ presentations: [deck('a')], folders: [folder('f')], access: undefined });
    expect(homeListsNow()).toBeUndefined();
    expect(landing(undefined, 'f')).toBe('f');
    useFolder.setState({ id: 'f' });
    goWhereItLands(undefined);
    expect(useFolder.getState()).toEqual({ place: undefined, id: 'f' });
  });

  it('puts a new deck into the open folder only when it takes one, else it shows My decks', () => {
    const a = access({}, { f: own, look: theirs(), edit: theirs({ can: 'edit' }) });
    const l = homeLists(
      { presentations: [], folders: ['f', 'look', 'edit'].map((x) => folder(x)), access: a },
      maria,
    );
    expect(['f', 'edit', 'look', 'gone'].map((id) => landing(l, id))).toEqual([
      'f',
      'edit',
      undefined,
      undefined,
    ]);
    load({ presentations: [], folders: [], access: a });
    useSession.setState({
      me: {
        role: null,
        setupRequired: false,
        version: '',
        domain: '',
        person: { id: 'm', name: 'M', decks: true, booth: 'none', admin: false, teams: [YOUTH] },
      } as never,
    });
    useFolder.setState({ place: 'team:y', id: undefined });
    goWhereItLands(undefined);
    expect(useFolder.getState()).toMatchObject({ place: 'mine', id: undefined });
  });

  it('stays as it was when the sign-in ends under it, and does not turn into a PIN’s', async () => {
    const said = { role: null, setupRequired: false, version: '', domain: '', accounts: { google: true } };
    const person = { id: 'm', name: 'M', decks: true, booth: 'prepare', admin: false, teams: [YOUTH] };
    load({ presentations: [deck('a')], folders: [], access: access({ a: own }) });
    useSession.setState({ me: { ...said, role: 'edit', person } as never, ended: undefined });
    const was = homeListsNow();
    expect(was!.shelves.map((s) => s.name)).toEqual([
      'My decks',
      'Shared with me',
      'Booth',
      'Youth',
      'Everyone',
    ]);
    // The hub says that nobody is signed in (state/session.ts `refreshSession` keeps who it was).
    api.mockResolvedValueOnce(said);
    await refreshSession();
    expect(useSession.getState().me?.person).toBeUndefined();
    expect(homeListsNow()).toBe(was);
    expect(isPin(useSession.getState())).toBe(false);
    // Asked again, as the page does while it waits.
    api.mockResolvedValueOnce(said);
    await refreshSession();
    expect(homeListsNow()).toBe(was);
    // A PIN session is one, also after it ended.
    useSession.setState({ me: { ...said, role: 'edit' } as never, ended: undefined });
    expect(isPin(useSession.getState())).toBe(true);
    expect(homeListsNow()!.shelves.map((s) => s.name)).toEqual(['All decks']);
    api.mockResolvedValueOnce(said);
    await refreshSession();
    expect(isPin(useSession.getState())).toBe(true);
    // Opened without the hub, a person is known and their teams are not.
    const offline = { id: 'm', name: 'M', until: '2099-01-01T00:00:00.000Z' };
    expect(readerOf({ status: 'ready', me: said as never, ended: offline })).toEqual(
      readerOf({ status: 'offline', offlinePerson: offline }),
    );
    useSession.setState({ ended: undefined });
  });

  it('computes its lists once per change, also with 3,000 decks', () => {
    const folders = Array.from({ length: 40 }, (_, i) => folder(`f${i}`, i > 9 ? `f${i % 10}` : undefined));
    const decks = Array.from({ length: 3000 }, (_, i) => deck(`d${i}`, { folderId: `f${i % 40}` }));
    const a = access(
      Object.fromEntries(decks.map((p, i) => [p.id, i % 2 ? own : theirs({ teams: ['y'] })])),
      Object.fromEntries(folders.map((f) => [f.id, own])),
    );
    load({ presentations: decks, folders, access: a });
    const t = performance.now();
    const first = homeListsNow();
    // A generous bound: about 10 ms on a laptop; quadratic work would take seconds.
    expect(performance.now() - t).toBeLessThan(500);
    expect(first!.decks).toHaveLength(3000);
    // A picture, a playlist or a theme changes: the same lists.
    load({ media: [], access: { ...a, media: {} } });
    expect(homeListsNow()).toBe(first);
    load({ presentations: decks.slice(1) });
    expect(homeListsNow()).not.toBe(first);
  });
});

it('a card counts the slides that are shown, and the hidden ones beside them', () => {
  const s = (id: string, hidden?: boolean) => ({ id, objects: [], ...(hidden ? { hidden } : {}) });
  const p = deck('d', {
    sections: [
      { id: 'a', label: '', short: '', slides: [s('1'), s('2', true)] },
      { id: 'b', label: '', short: '', slides: [s('3'), s('4', true)] },
    ] as Presentation['sections'],
  });
  expect([slideCount(p), hiddenCount(p)]).toEqual([2, 2]);
  expect(hiddenCount(deck('e'))).toBe(0);
});
