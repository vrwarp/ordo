/**
 * The Share window's rules (design/34 §4.2; `decks/shareRules.ts`), what Home says before a folder is deleted, and what it
 * draws on a hub with accounts and on one without.
 */
import { ApiFailure } from '@ordo/client';
import type { ShareRow } from '@ordo/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { refused } from '../src/decks/actions.ts';
import { DeckAbout } from '../src/decks/DeckCard.tsx';
import { type FolderRow, homeLists } from '../src/decks/deckList.ts';
import { Home } from '../src/decks/Home.tsx';
import { useFolder } from '../src/decks/homeStore.ts';
import { ImportPage } from '../src/decks/ImportPage.tsx';
import { deleteWords, Shelves } from '../src/decks/Shelves.tsx';
import {
  askWhom,
  boothWarning,
  fromFolder,
  knownShares,
  nobodyFound,
  shareChoices,
  shareLines,
  shareSent,
  targetsFor,
  wholeAddress,
} from '../src/decks/shareRules.ts';
import { useLibrary } from '../src/state/library.ts';
import { useSession } from '../src/state/session.ts';

const user = (id: string, can: 'view' | 'edit', folder?: ShareRow['folder']): ShareRow => ({
  with: { kind: 'user', id },
  name: id,
  can,
  ...(folder ? { folder } : {}),
});
const CAMP = { id: 'f', name: 'Camp' };

describe('the lines of the Share window', () => {
  it('are one for each person and team, with what comes from a folder on the same line', () => {
    const { booth, everyone, others } = shareLines({
      shares: [
        user('Zoe', 'view'),
        user('Ana', 'edit', CAMP),
        user('Zoe', 'edit', CAMP),
        { with: { kind: 'booth' }, can: 'edit' },
      ],
    });
    expect(others.map((l) => [l.name, l.own, l.folder?.can, l.can])).toEqual([
      ['Zoe', 'view', 'edit', 'edit'],
      ['Ana', undefined, 'edit', 'edit'],
    ]);
    expect(booth.can).toBe('edit');
    expect(everyone).toEqual({});
  });

  it('keep the strongest of several folders', () => {
    const { others } = shareLines({
      shares: [
        user('Ana', 'view', CAMP),
        user('Ana', 'edit', { id: 'g', name: 'Top' }),
        user('Ana', 'view', CAMP),
      ],
    });
    expect(others[0]!.folder).toEqual({ id: 'g', name: 'Top', can: 'edit' });
  });

  it('do not offer less than a folder gives', () => {
    expect(shareChoices({})).toEqual(['none', 'view', 'edit']);
    expect(shareChoices({ folder: { can: 'view' } })).toEqual(['view', 'edit']);
    expect(shareChoices({ folder: { can: 'edit' } })).toEqual([]);
    expect(shareSent({}, 'none')).toBeNull();
    expect(shareSent({}, 'view')).toBe('view');
    // "Can view" is what the folder gives already: the deck's own share ends.
    expect(shareSent({ folder: { can: 'view' } }, 'view')).toBeNull();
    expect(shareSent({ folder: { can: 'view' } }, 'edit')).toBe('edit');
  });

  it('say which folder it comes from, without the name of one that is not to be seen', () => {
    expect(fromFolder({})).toBeUndefined();
    expect(fromFolder({ folder: { ...CAMP, can: 'edit' } })).toBe('Through the folder “Camp”');
    expect(fromFolder({ own: 'edit', folder: { can: 'view' } })).toBe('Can view through the folder it is in');
  });
});

describe('adding someone', () => {
  const all = {
    teams: [{ id: 't', name: 'Youth' }],
    people: [
      { id: 'a', name: 'José Ramos', email: 'jose@example.org' },
      { id: 'b', name: 'Ben', email: 'ben@example.org' },
      { id: 'o', name: 'Owner', email: 'owner@example.org' },
    ],
  };
  const names = (typed: string, has = shareLines({ shares: [] }).others, only?: 'people') =>
    targetsFor(all, has, 'o', typed, only).map((t) => t.name);

  it('finds by any part of the name or the address, without accents, and never the owner', () => {
    expect(names('')).toEqual(['Youth', 'José Ramos', 'Ben']);
    expect(names('ram jose')).toEqual(['José Ramos']);
    expect(names('ben@')).toEqual(['Ben']);
    expect(names('owner')).toEqual([]);
    expect(names('', [], 'people')).toEqual(['José Ramos', 'Ben']);
  });

  it('leaves out who has it by name, but not who has it through a folder only', () => {
    expect(names('', shareLines({ shares: [user('b', 'view'), user('a', 'view', CAMP)] }).others)).toEqual([
      'Youth',
      'José Ramos',
    ]);
  });
});

describe('an address the list does not show', () => {
  it('is asked for only when it is whole, and says what came of it', () => {
    expect(wholeAddress(' Ann.Home@Example.org ')).toBe('ann.home@example.org');
    for (const s of ['', 'ann', 'ann@', 'ann@example', 'ann bell@example.org', 'ann@example.o'])
      expect(wholeAddress(s)).toBeUndefined();
    expect(nobodyFound('Zed')).toMatch(/^Nobody here is called “Zed”/);
    expect(nobodyFound('ann@example.org')).toBe('Looking for ann@example.org…');
    expect(nobodyFound('ann@example.org', {})).toMatch(/^Nobody here signs in with ann@example\.org\./);
    expect(nobodyFound('ann@example.org', { person: { name: 'Ann Bell' } })).toBe('Ann Bell has it already.');
    expect(nobodyFound('ann@example.org', { failed: 'The hub is away.' })).toBe(
      'Couldn’t search for ann@example.org: The hub is away.',
    );
    expect(nobodyFound(' ')).toMatch(/nobody else to share with yet/);
  });
});

describe('what is said', () => {
  it('before Booth loses a deck that playlists use, and only then', () => {
    expect(boothWarning(undefined, 'deck')).toBeUndefined();
    expect(boothWarning(0, 'deck')).toBeUndefined();
    expect(boothWarning(1, 'deck')).toMatch(/^1 playlist uses this deck\..*“Not shared with Booth”/);
    expect(boothWarning(3, 'folder')).toMatch(/^3 playlists use decks in this folder\./);
  });

  it('to someone who may not share it: who has it as far as they may know, and whom to ask', () => {
    const a = {
      can: 'view' as const,
      owner: { id: 'b', name: 'Ben' },
      booth: 'edit' as const,
      teams: ['t', 'x'],
    };
    expect(knownShares(a, [{ id: 't', name: 'Youth' }])).toEqual(['Booth: can edit', 'Youth, your team']);
    expect(askWhom(a, 'deck')).toBe('Only Ben can share this deck. Ask them to share it.');
    // To a PIN too: an account of one's own is not enough for it, only Booth or an admin is.
    expect(askWhom({ can: 'edit' }, 'folder')).toBe(
      'This folder belongs to the church. An admin or someone with Booth access can share it.',
    );
  });

  it('before a folder is deleted: that the decks in it are not, and who loses them', () => {
    const f = { id: 'f', name: 'Camp' };
    const l = homeLists(
      {
        presentations: [],
        folders: [f, { ...f, id: 'g', parentId: 'f' }],
        access: { presentations: {}, folders: {}, media: {} },
      },
      { booth: false, teams: [] },
    );
    const row = (n: number, shared: boolean): FolderRow => ({
      folder: f,
      depth: 0,
      access: { can: 'own', mine: true, ...(shared ? { shared: true } : {}) },
      decks: Array.from({ length: n }, () => ({}) as never),
    });
    expect(deleteWords(l, row(2, true))).toMatch(/The 2 decks and 1 folder inside won’t be deleted/);
    expect(deleteWords(l, row(2, true))).toMatch(
      /only had access through this folder will no longer be able to open them/,
    );
    expect(deleteWords(l, row(2, false))).not.toMatch(/cannot open/);
    expect(deleteWords({ ...l, folders: new Map([['f', f]]) }, row(0, true))).toBe('“Camp” is empty.');
  });
});

describe('drawn', () => {
  // The server's rendering reads a store's first state; here it is to read the one that a test sets.
  const before = { ...useLibrary.getState() };
  const first = { ...useLibrary.getInitialState() };
  const load = (o: object) => {
    useLibrary.setState({ data: { ...first.data, ...o }, source: 'hub' });
    Object.assign(useLibrary.getInitialState(), { data: useLibrary.getState().data });
  };
  afterEach(() => {
    Object.assign(useLibrary.getInitialState(), first);
    useLibrary.setState(before, true);
  });
  const html = (q = '') =>
    renderToStaticMarkup(createElement(Home, { phone: false, q, onSearch: () => undefined }));
  const p = {
    id: 'd',
    rev: 1,
    title: 'The lost son',
    kind: 'slides',
    meta: { tags: [] },
    sections: [],
    arrangements: [],
    themeId: 'default',
    archived: false,
    source: { kind: 'manual' },
  };

  it('Home of a hub without accounts has no word of them', () => {
    load({ presentations: [p], folders: [], access: undefined });
    const text = html();
    expect(text).toContain('The lost son');
    for (const word of ['My decks', 'Shared', 'Private', 'Everyone', 'data-place', 'church', 'account'])
      expect(text).not.toContain(word);
  });

  it('Home says whose a deck is, and where a search found it', () => {
    load({
      presentations: [p],
      folders: [],
      access: {
        presentations: { d: { can: 'view', owner: { id: 'b', name: 'Ben' }, everyone: 'view' } },
        folders: {},
        media: {},
      },
    });
    const text = html('lost');
    expect(text).toContain('1 deck with “lost”');
    expect(text).toMatch(/data-from="true">From Ben</);
    expect(text).toContain('>View-only<');
    expect(text).toMatch(/data-where[^>]*><span[^>]*>All decks/);
  });

  it('an empty My decks says where the others are', () => {
    const lists = homeLists(
      {
        presentations: [p as never],
        folders: [],
        access: { presentations: { d: { can: 'view', everyone: 'view' } }, folders: {}, media: {} },
      },
      { booth: false, teams: [] },
    );
    const text = renderToStaticMarkup(
      createElement(Shelves, { lists, phone: false, q: '', onSearch: () => undefined }),
    );
    expect(text).toContain('You have no decks of your own yet');
    expect(text).toMatch(/data-others.*Everyone \(1\)/);
  });

  it("a card says the church's, not that nobody owns it", () => {
    expect(
      renderToStaticMarkup(createElement(DeckAbout, { access: { can: 'edit', booth: 'edit' } })),
    ).toContain('>The church<');
  });

  /** Signed in as said: the pages read a store's first state here. */
  const signIn = (me: object | undefined) => {
    Object.assign(useSession.getInitialState(), { me });
    useSession.setState({ me: me as never });
  };
  const PIN = { role: 'edit', setupRequired: false, version: '', domain: '', accounts: { google: true } };
  const maria = { id: 'm', name: 'Maria', decks: true, booth: 'none', admin: false, teams: [] };
  const none = { presentations: {}, folders: {}, media: {} };

  it('a PIN is told before whose the decks it makes are; a person and a hub without accounts are not', () => {
    const words = 'Decks you create here belong to the church; everyone can open and edit them.';
    signIn(PIN);
    load({ presentations: [], folders: [], access: none });
    expect(html()).toContain(words);
    signIn({ ...PIN, person: maria });
    expect(html()).not.toContain(words);
    signIn({ ...PIN, accounts: undefined });
    load({ presentations: [], folders: [], access: undefined });
    expect(html()).not.toContain(words);
    signIn(undefined);
  });

  it('Import says that a folder’s people get the deck, only for a folder that others have', () => {
    const words = 'Anyone with access to this folder can open the decks inside.';
    const page = (id?: string) => {
      Object.assign(useFolder.getInitialState(), { id });
      useFolder.setState({ id });
      return renderToStaticMarkup(createElement(ImportPage));
    };
    signIn({ ...PIN, person: maria });
    const folders = [
      { id: 'youth', name: 'Youth retreat' },
      { id: 'own', name: 'Drafts' },
    ];
    load({
      presentations: [],
      folders,
      access: {
        ...none,
        folders: { youth: { can: 'own', mine: true, shared: true }, own: { can: 'own', mine: true } },
      },
    });
    expect(page('youth')).toContain(words);
    expect(page('own')).not.toContain(words);
    expect(page()).not.toContain(words);
    load({ presentations: [], folders, access: undefined });
    expect(page('youth')).not.toContain(words);
    page();
    signIn(undefined);
  });

  it('a refusal says what happened, in the same words for "deleted" and "not shared any more"', () => {
    const gone = new ApiFailure(404, 'not_found', 'No such presentation');
    load({ access: undefined });
    expect(refused(gone, 'deck')).toBe('No such presentation');
    load({ access: { presentations: {}, folders: {}, media: {} } });
    expect(refused(gone, 'deck')).toMatch(/It was deleted or is no longer shared with you\.$/);
    expect(refused(new ApiFailure(409, 'last_share', 'Share it with someone else first.'), 'deck')).toBe(
      'Share it with someone else first.',
    );
  });
});
