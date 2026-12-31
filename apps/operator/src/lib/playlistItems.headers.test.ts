/** 0.16.0 SO-1: header rows in the operator's playlist helpers (titles, numbering, the add entry's switch). */
import { PLAYLIST_HEADERS_ON } from '@ordo/domain/serviceOrder.ts';
import type { PlaylistItem } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { playlistItemIconName } from '../components/Icons.tsx';
import {
  headerAddEntry,
  itemNumbers,
  itemKindLabel,
  itemsUnderHeader,
  itemSubtitle,
  itemTitle,
  newHeader,
} from './playlistItems.ts';

const op = { presentation: () => undefined, media: () => undefined };
const items: PlaylistItem[] = [
  { id: 'h1', kind: 'header', title: 'Worship' },
  { id: 'p', kind: 'presentation', presentationId: 'x' },
  { id: 'h2', kind: 'header', title: '' },
  { id: 'a', kind: 'trigger', title: '', actions: [] },
];

describe('header items in the operator helpers', () => {
  it('a header shows its title (or "Header"), no subtitle, an icon', () => {
    expect(itemTitle(items[0]!, op)).toBe('Worship');
    expect(itemTitle(items[2]!, op)).toBe('Header');
    expect(itemSubtitle(items[0]!, op)).toBe('');
    expect(playlistItemIconName('header')).toBe('list');
  });
  it('item numbers count items that are not headers (as goToItem does)', () => {
    expect(itemNumbers(items)).toEqual([undefined, 1, undefined, 2]);
  });
  it('a header is over the items up to the next header', () => {
    const under = (id: string) => itemsUnderHeader(items, id).map((x) => [x.item.id, x.index]);
    expect(under('h1')).toEqual([['p', 1]]);
    expect(under('h2')).toEqual([['a', 3]]);
    expect(itemsUnderHeader(items.slice(0, 1), 'h1')).toEqual([]);
    expect(under('gone')).toEqual([]);
    expect(itemKindLabel('header')).toBe('Header');
  });
  it('newHeader makes a stored-valid header', () => {
    const h = newHeader('Message');
    expect(h).toMatchObject({ kind: 'header', title: 'Message' });
    expect(h.id).toBeTruthy();
  });
  it('the add entry exists only with PLAYLIST_HEADERS_ON', () => {
    expect(headerAddEntry()).toBe(PLAYLIST_HEADERS_ON);
  });
});
