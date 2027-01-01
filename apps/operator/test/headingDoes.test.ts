/** The line under a heading: what its section does, as the playlist is now, and in a service as it was at Go live. */
import type { HeaderItem, Playlist } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PlaylistItemRowContent } from '../src/components/PlaylistItemRow.tsx';

// As a playlist made from a past service was stored before: with what the heading did that day.
const item: HeaderItem = {
  id: 'h',
  kind: 'header',
  title: 'Before',
  part: { typeId: 'part-before' },
  actions: [{ do: 'countdown', timer: { kind: 'countdownTo', timeOfDay: '01:52' } }],
};
const row = (playlist: Pick<Playlist, 'items' | 'serviceTime'>, running?: boolean) =>
  renderToStaticMarkup(
    createElement(PlaylistItemRowContent, {
      item: playlist.items[0]!,
      index: 0,
      lookup: { presentation: () => undefined, media: () => undefined },
      playlist,
      ...(running ? { running } : {}),
    }),
  );

it('goes by the playlist while it is prepared', () => {
  expect(row({ items: [item] })).not.toContain('Countdown');
  expect(row({ items: [item], serviceTime: '10:30' })).toContain('Countdown to 10:30');
  const worship = { ...item, part: { typeId: 'part-worship' } };
  expect(row({ items: [worship], serviceTime: '10:30' })).not.toContain('Countdown');
});

it('goes by what the service runs from while it runs', () => {
  expect(row({ items: [item], serviceTime: '10:30' }, true)).toContain('Countdown to 01:52');
});
