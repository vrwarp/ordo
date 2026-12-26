/**
 * The words Booth shows about decks people share with it, or do not (design/34 §4.4): the rows, the notes, the banner of a
 * running service and the phone's lists. A private deck's title is in none of them, and without accounts nothing is new.
 */
import {
  LEFT_OUT_REASON,
  type Media,
  type Playlist,
  type PlaylistItem,
  type Presentation,
} from '@ordo/domain';
import type { AccessMap } from '@ordo/protocol';
import { createElement, type FunctionComponent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlaylistItemRowContent } from '../src/components/PlaylistItemRow.tsx';
import { PlaylistReadinessStrip } from '../src/components/PlaylistReadinessStrip.tsx';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import '../src/i18n/compactStrings.ts';
import { useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { useOwnDecks } from '../src/state/ownDecks.ts';
import { usePlaylistChecks } from '../src/state/playlistCheck.ts';
import { usePlaylistOutbox } from '../src/state/playlistOutbox.ts';
import { MediaP0 } from '../src/views/compact/MediaP0.tsx';
import { PlansP0 } from '../src/views/compact/PlansP0.tsx';
import { OwnerTag } from '../src/views/library/OwnerTag.tsx';
import { DegradedBanner } from '../src/views/live/DegradedBanner.tsx';
import { LocalGoLiveDialog } from '../src/views/live/LiveDialogs.tsx';
import { MissingDeckNote, RefusedItems } from '../src/views/playlists/MissingDecks.tsx';

const SECRET = 'Pastoral visit notes';
const html = (e: ReactElement) => renderToStaticMarkup(e);
/** Static rendering reads a store's initial state (see editorMedia.test.ts), so the tests write it there too. */
function put<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
): void {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}

const pl: Playlist = {
  id: 'pl',
  rev: 1,
  name: 'Sunday',
  items: [
    { id: 'a', kind: 'presentation', presentationId: 'song' },
    { id: 'h', kind: 'header', title: 'Message' } as PlaylistItem,
    { id: 'b', kind: 'presentation', presentationId: 'priv' },
  ],
};
const song = {
  id: 'song',
  rev: 1,
  title: 'Amazing Grace',
  kind: 'song',
  meta: { tags: [] },
  sections: [],
  arrangements: [],
  archived: false,
} as Presentation;
const picture = (id: string, name: string) =>
  ({
    id,
    name,
    kind: 'image',
    state: 'ready',
    rev: 1,
    tags: [],
    original: { hash: 'a'.repeat(64) },
  }) as never as Media;

function open(accounts: boolean, access: Partial<AccessMap> = {}): void {
  const data = emptyLibrary();
  data.presentations = [song];
  data.playlists = [pl];
  data.media = [picture('m1', 'Sunrise'), picture('m2', 'Held picture')];
  if (accounts) data.access = { presentations: {}, folders: {}, media: {}, ...access };
  put(useLibrary, { data, loaded: true });
}

beforeEach(() => {
  open(true);
  for (const k of Object.keys(usePlaylistChecks.getInitialState()))
    delete usePlaylistChecks.getInitialState()[k];
  put(usePlaylistOutbox, { entries: {} });
  put(useOwnDecks, { list: undefined, sharing: {} });
  put(useLive, { hubConnected: true, localGoLive: undefined, offlineChecks: {} });
});

const row = (missing?: (d: string) => object | undefined) =>
  html(
    createElement(PlaylistItemRowContent as FunctionComponent<Record<string, unknown>>, {
      item: pl.items[2],
      number: 2,
      lookup: { presentation: () => undefined, media: () => undefined, ...(missing ? { missing } : {}) },
    }),
  );

describe('a playlist row whose deck Booth does not have', () => {
  it('says why, and is as before without accounts', () => {
    expect(row(() => ({ why: 'not_shared' }))).toContain('Not shared with Booth');
    expect(row(() => ({ why: 'not_shared' }))).toContain('data-item-missing="not_shared"');
    expect(row(() => ({ why: 'gone' }))).toContain('Deleted deck');
    const plain = row();
    expect(plain).toContain('Missing presentation');
    expect(plain).not.toContain('data-item-missing');
  });
});

describe('what can be done about it', () => {
  const note = (p: object) =>
    html(
      createElement(MissingDeckNote, {
        playlistId: 'pl',
        deck: 'priv',
        missing: {},
        locked: false,
        onRemove: () => {},
        ...p,
      }),
    );

  it('sharing is offered only for one’s own deck, taking it out only while the playlist can change', () => {
    expect(note({ missing: { why: 'not_shared' } })).not.toContain('data-share-with-booth');
    expect(note({ missing: { why: 'not_shared' } })).toContain('Its owner can share it with Booth');
    expect(note({ missing: { why: 'not_shared', owner: 'Maria' } })).toContain(
      'Ask Maria to share it with Booth.',
    );
    expect(note({ missing: { why: 'not_shared', yours: true } })).toContain('data-share-with-booth');
    expect(note({ missing: { why: 'gone' } })).toContain('This deck was deleted.');
    expect(note({ missing: { why: 'gone' } })).toContain('Take it out of the playlist');
    expect(note({ missing: { why: 'gone' }, locked: true })).not.toContain('<button');
  });

  it('one’s own deck is named, to its owner only', () => {
    put(useOwnDecks, { list: [{ id: 'priv', title: SECRET, updatedAt: '' }] });
    expect(note({ missing: { why: 'not_shared', yours: true } })).toContain(
      `This deck is yours: “${SECRET}”. Share it with Booth`,
    );
    expect(note({ missing: { why: 'not_shared' } })).not.toContain(SECRET);
    put(useOwnDecks, { list: undefined });
    expect(note({ missing: { why: 'not_shared', yours: true } })).toContain('This deck is yours. Share it');
  });

  it('a refused save names the items, and offers to share when the deck is the reader’s', () => {
    const refused = () => html(createElement(RefusedItems, { playlist: pl }));
    expect(refused()).toBe('');
    put(usePlaylistOutbox, {
      entries: { pl: { id: 'pl', baseRev: 1, draft: pl, status: 'error', refused: ['priv'] } },
    });
    expect(refused()).toContain(
      'The playlist is not saved: item 2, under “Message” is not shared with Booth.',
    );
    expect(refused()).toContain('Take it out and save');
    expect(refused()).not.toContain('Share your deck');
    put(useOwnDecks, { list: [{ id: 'priv', title: SECRET, updatedAt: '' }] });
    expect(refused()).toContain('Share your deck with Booth');
    expect(refused()).not.toContain(SECRET);
  });
});

describe('readiness', () => {
  const strip = (missing?: (d: string) => object) =>
    html(
      createElement(PlaylistReadinessStrip as FunctionComponent<Record<string, unknown>>, {
        playlist: pl,
        presentations: [song],
        media: [],
        unsavedItems: {},
        missing,
      }),
    );
  it('gives the reason and the place', () => {
    expect(strip(() => ({ why: 'not_shared' }))).toContain('Not shared with Booth: item 2, under “Message”');
    expect(strip()).toContain('1 missing presentation');
  });
});

describe('going live and the running service', () => {
  it('from this PC: the left-out items are part of the question', () => {
    put(useLive, {
      hubConnected: false,
      localGoLive: 'pl',
      offlineChecks: { pl: { playlistId: 'pl', ok: true, files: 0, missing: [], hubConnected: false } },
    });
    const dialog = () => html(createElement(LocalGoLiveDialog));
    expect(dialog()).toContain('data-left-out');
    expect(dialog()).toContain('Item 2, under “Message”: not shared with Booth, or deleted');
    open(false);
    expect(dialog()).not.toContain('data-left-out');
  });

  it('the banner names the place, not the deck', () => {
    const state = useLive.getState().state;
    const resolved = {
      manifestId: 'm9',
      playlist: { ...pl, items: pl.items.slice(0, 2) },
      presentations: { song },
      media: {},
      degraded: [{ cueIndex: -1, reason: LEFT_OUT_REASON.not_shared, itemId: 'b' }],
    };
    put(useLive, { state: { ...state, mode: 'live', resolved: resolved as never } });
    const out = html(createElement(DegradedBanner));
    expect(out).toContain('One item from the playlist isn’t in this service:');
    expect(out).toContain('At the start of “Message”: not shared with Booth');
    expect(out).not.toContain('Item 2');
    expect(out).not.toContain('Went live with a warning');
    put(useLive, { state });
  });
});

describe('whose a deck is', () => {
  const tag = (a: object) => html(createElement(OwnerTag, { access: a as never }));
  it('the owner’s name on a person’s deck; nothing on the church’s own', () => {
    expect(tag({ can: 'edit', owner: { id: 'u', name: 'Ben Hart' }, booth: 'edit' })).toContain('Ben Hart');
    expect(tag({ can: 'edit', owner: { id: 'u', name: 'Ben Hart' } })).not.toContain('view-only');
    expect(tag({ can: 'view', owner: { id: 'u', name: 'Ben Hart' } })).toContain('view-only');
    expect(tag({ can: 'own', booth: 'edit' })).toBe('');
    expect(tag({ can: 'own' })).toBe('');
  });
});

describe('phones', () => {
  it('a plan says why an item is missing', () => {
    const plan = () => html(createElement(PlansP0, { id: 'pl' }));
    Object.assign(usePlaylistChecks.getInitialState(), {
      pl: { key: 'priv', at: Date.now(), decks: { priv: { why: 'not_shared' } } },
    });
    expect(plan()).toContain('Not shared with Booth');
    expect(plan()).toContain('Its owner can share it with Booth');
    open(false);
    expect(plan()).toContain('Missing presentation');
  });

  it('media kept with someone’s deck is not listed', () => {
    const list = () => html(createElement(MediaP0));
    open(true, {
      media: { m1: { can: 'own' }, m2: { can: 'view', held: true, owner: { id: 'u', name: 'Ben' } } },
    });
    expect(list()).toContain('Sunrise');
    expect(list()).not.toContain('Held picture');
    open(false);
    expect(list()).toContain('Held picture');
  });
});
