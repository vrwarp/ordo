/**
 * The Share window's rules (design/34 §4.2; `decks/shareRules.ts`), what Home says before a folder is deleted, and what it
 * draws on a hub with accounts and on one without.
 */
import { ApiFailure } from '@ordo/client';
import type { ShareRow, SharesRes } from '@ordo/protocol';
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
  boothToo,
  boothWarning,
  fileNewsWords,
  fromFolder,
  goneWithLink,
  handsWords,
  knownShares,
  nobodyFound,
  openTo,
  shareChoices,
  shareLines,
  shareSent,
  takeOutWords,
  targetsFor,
  wholeAddress,
} from '../src/decks/shareRules.ts';
import { aboutTeam, joinWords, newsWords, outWords, teamHas } from '../src/decks/teamWords.ts';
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
    teams: [{ id: 't', name: 'Youth', count: 6, managers: ['Ben'] }],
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

  it('says how many a team has and who manages it, to people who are not in it', () => {
    expect(targetsFor(all, [], 'o', 'you')[0]!.about).toBe('Team, 6 people, managed by Ben');
  });

  it('leaves out who has it by name, but not who has it through a folder only', () => {
    expect(names('', shareLines({ shares: [user('b', 'view'), user('a', 'view', CAMP)] }).others)).toEqual([
      'Youth',
      'José Ramos',
    ]);
  });
});

describe('teams in Decks', () => {
  it('say who manages them', () => {
    expect(aboutTeam({ count: 1, managers: [] })).toBe('1 person, no manager');
    expect(aboutTeam({ count: 3, managers: ['Ann', 'Ben', 'Cy'] })).toBe(
      '3 people, managed by Ann, Ben and Cy',
    );
  });
  it('say what somebody can open then, and what no longer', () => {
    const folder = { id: 'f', name: 'Camp' } as unknown as FolderRow;
    const lists = { shelves: [{ place: 'team:t', folders: [folder], decks: [1, 2] }] } as never;
    const has = teamHas(lists, 't');
    expect(has).toBe('1 folder and 2 decks');
    expect(teamHas(lists, 'other')).toBeUndefined();
    expect(joinWords('Omar', 'Youth', has)).toBe('Omar can then open what Youth has: 1 folder and 2 decks.');
    expect(joinWords('Omar', 'Youth', undefined)).toMatch(/^Youth has nothing yet\./);
    expect(outWords('Omar', 'Youth', has)).toContain('what they shared with Youth stays shared with it');
    expect(outWords('You', 'Youth', has, true)).toContain('Your own decks stay yours');
  });
  it('tell somebody who put them there', () => {
    const t = { name: 'Youth' };
    expect(newsWords({ ...t, news: { what: 'added', by: 'Ben' } })).toMatch(
      /^Ben added you to the team Youth\./,
    );
    expect(newsWords({ ...t, news: { what: 'manager' } })).toMatch(/^Somebody made you a manager of Youth\./);
  });
  it('that can edit what Booth has too are named', () => {
    const team = (can: 'view' | 'edit'): ShareRow => ({
      with: { kind: 'team', id: 't' },
      name: 'Youth',
      can,
    });
    const booth: ShareRow = { with: { kind: 'booth' }, name: 'Booth', can: 'view' };
    expect(boothToo(shareLines({ shares: [team('edit')] }))).toBeUndefined();
    expect(boothToo(shareLines({ shares: [team('view'), booth] }))).toBeUndefined();
    expect(boothToo(shareLines({ shares: [team('edit'), booth] }))).toMatch(/what Youth can change/);
  });
  it('who to ask for an invitation is named', () => {
    expect(nobodyFound('Zed', undefined, ['Ruth', 'Kim'])).toContain('Ruth or Kim can invite them.');
    expect(nobodyFound('', undefined, ['Ruth'])).toContain('Ruth can invite people.');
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
      'Could not look for ann@example.org: The hub is away.',
    );
    expect(nobodyFound(' ')).toMatch(/nobody else to share with yet/);
  });
});

describe('what is said', () => {
  it('of who can open it: the links too, as long as they work', () => {
    const mine: SharesRes = { can: 'own', may: 'share', owner: { id: 'me', name: 'Maria' }, shares: [] };
    const shared: SharesRes = { ...mine, shares: [user('ben', 'view')] };
    expect(openTo(mine, 'deck')).toBe('Only you can open this deck.');
    expect(openTo(mine, 'deck', 1)).toBe('You can open this deck, and so can anyone with its link.');
    expect(openTo(shared, 'deck', 2)).toBe(
      'These people can open it. So can anyone with one of its 2 links.',
    );
    expect(openTo({ ...mine, owner: { id: 'team:y', name: 'Youth' } }, 'deck', 1)).toBe(
      'Everyone in Youth can open and change it. So can anyone with its link.',
    );
  });

  it('before a link is ended with its comments: how many go, and the answers to them', () => {
    expect(goneWithLink({ comments: 0, answers: 0 })).toBeUndefined();
    expect(goneWithLink({ comments: 1 })).toBe('1 comment');
    expect(goneWithLink({ comments: 2, answers: 1 })).toBe('2 comments and 1 answer');
  });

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
    expect(askWhom(a, 'deck')).toBe('Whoever can edit this deck in Decks can share it. Ask Ben.');
    expect(askWhom({ can: 'edit' }, 'folder')).toBe('This folder belongs to Booth. Its people can share it.');
  });

  it('before something is taken out of a folder: only when somebody loses it', () => {
    expect(takeOutWords('deck', { gains: [], loses: [] }, { owner: 'Omar' })).toBeUndefined();
    const text = takeOutWords(
      'deck',
      { gains: [], loses: ['Booth', 'Youth', 'Ben'], playlists: 1 },
      { owner: 'Omar', me: 'Ben' },
    );
    expect(text).toContain('The deck goes back to Omar, who is told.');
    expect(text).toContain('Who loses access: you, Booth and Youth.');
    expect(text).toContain('1 playlist uses this deck.');
    expect(takeOutWords('deck', { gains: [], loses: ['Youth'] }, {})).toContain('stays in My decks');
  });

  it('to an owner, of what somebody else did', () => {
    const n = { kind: 'presentation' as const, id: 'd', name: 'Story night', about: '', by: 'Ben', at: '' };
    const booth = { kind: 'booth' as const };
    const cleo = { with: { kind: 'user' as const, id: 'c' }, name: 'Cleo' };
    const say = (o: object) => fileNewsWords({ ...n, ...o });
    expect(say({ share: { with: booth, now: 'edit' } })).toBe(
      'Ben shared your deck “Story night” with Booth: can edit.',
    );
    expect(say({ share: { with: booth, was: 'edit' }, by: undefined })).toBe(
      'Somebody with the booth PIN took your deck “Story night” out of Booth.',
    );
    expect(say({ share: { ...cleo, was: 'edit', now: 'view' } })).toBe(
      'Ben changed how your deck “Story night” is shared with Cleo: can view now.',
    );
    expect(say({ share: { ...cleo, was: 'edit' } })).toBe(
      'Ben stopped sharing your deck “Story night” with Cleo.',
    );
    expect(say({ move: { from: { id: 'f', name: 'Youth slides' } } })).toBe(
      'Ben took your deck “Story night” out of the folder “Youth slides”. It is in My decks.',
    );
    expect(say({ link: { now: 'comment' } })).toBe(
      'Ben made a link to your deck “Story night”: people without an account can view it and comment.',
    );
    expect(say({ link: {} })).toBe('Ben ended a link to your deck “Story night”.');
    expect(say({ move: { to: {} }, kind: 'folder' })).toBe(
      'Ben moved your folder “Story night” to another folder.',
    );
  });

  it('before a folder is deleted: that it goes to the trash with what is its owner’s, and what stays', () => {
    const f = { id: 'f', name: 'Camp' };
    const own = { can: 'own' as const, mine: true as const };
    const decks = ['a', 'b', 'c'].map((id) => ({ id, title: id, meta: {}, kind: 'slides', folderId: 'f' }));
    const of = (n: number, theirs = false, folders = [f]) => {
      const l = homeLists(
        {
          presentations: decks.slice(0, n) as never,
          folders,
          access: {
            presentations: {
              a: own,
              b: own,
              c: theirs ? { can: 'edit' as const, owner: { id: 'o', name: 'Omar' } } : own,
            },
            folders: { f: own, g: own },
            media: {},
          },
        },
        { booth: false, teams: [] },
      );
      return deleteWords(l, { folder: f, depth: 0, access: own, decks: decks.slice(0, n) as never });
    };
    expect(of(2, false, [f, { ...f, id: 'g', parentId: 'f' } as never])).toBe(
      '“Camp” goes to the trash for 30 days, with the 2 decks and 1 folder in it. You can restore all of it.',
    );
    expect(of(3, true)).toContain('1 deck in it belongs to other people and stays theirs');
    expect(of(0)).toBe('“Camp” goes to the trash for 30 days. You can restore it.');
  });

  it('before a move: who owns it then, and what is somebody else’s and stays so', () => {
    const none = { gains: [], loses: [] };
    expect(handsWords(none, 'deck')).toEqual([]);
    const youth = { team: 't', name: 'Youth' } as never;
    expect(handsWords({ ...none, owner: youth, final: true }, 'deck')).toEqual([
      'Youth will own this. You can still edit it, but not move it out again.',
    ]);
    expect(handsWords({ ...none, owner: youth, others: 2 }, 'folder')[1]).toMatch(
      /^2 items in it are somebody else’s/,
    );
    expect(handsWords({ ...none, owner: { mine: true } }, 'deck')[0]).toMatch(/^It will be yours/);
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
    expect(text).toContain('>You can view<');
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

  it("a card says that it is from Booth, but not on Booth's own page", () => {
    expect(
      renderToStaticMarkup(createElement(DeckAbout, { access: { can: 'edit', booth: 'edit' } })),
    ).toContain('>From Booth<');
    expect(
      renderToStaticMarkup(
        createElement(DeckAbout, { access: { can: 'team', booth: 'edit' }, team: 'booth' }),
      ),
    ).not.toContain('From');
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
    const words = 'Decks you make here belong to Booth: everyone can open and change them.';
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
    expect(refused(gone, 'deck')).toMatch(/It was deleted, or nobody shares it with you now\.$/);
    expect(refused(new ApiFailure(409, 'last_share', 'Share it with someone else first.'), 'deck')).toBe(
      'Share it with someone else first.',
    );
  });
});
