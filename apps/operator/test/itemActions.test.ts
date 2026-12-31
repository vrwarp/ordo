import type { PlaylistItem, Slide } from '@ordo/domain';
import type { OutputHealthEntry } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { lampState } from '../src/views/OutputLamps.tsx';
import {
  slideMenu,
  toggledSlide,
  withArrangement,
  withSections,
  withSkippedSlides,
} from '../src/views/playlists/itemActions.ts';

const song = { id: 'i1', kind: 'presentation', presentationId: 'p1' } as unknown as PlaylistItem;
const slide = (p: Partial<Slide> = {}) => ({ id: 's1', objects: [], ...p }) as unknown as Slide;

describe('what a playlist item can do', () => {
  it('an arrangement of the song takes the place of an order of its own, and the reverse keeps the arrangement', () => {
    const own = withSections({ ...song, arrangementId: 'a1' } as PlaylistItem, ['v1', 'c']);
    expect(own).toMatchObject({ arrangementId: 'a1', sections: ['v1', 'c'] });
    expect(withSections(own, null)).toEqual({ ...song, arrangementId: 'a1' });
    expect(withArrangement(own, 'a2')).toEqual({ ...song, arrangementId: 'a2' });
    expect(withArrangement(own, undefined)).toEqual(song);
  });

  it('skipping a slide twice leaves the item as it was', () => {
    const skipped = withSkippedSlides(song, toggledSlide(song, 's1'));
    expect(skipped).toMatchObject({ hiddenSlides: ['s1'] });
    expect(withSkippedSlides(skipped, toggledSlide(skipped, 's1'))).toEqual(song);
  });

  it('a slide the presentation hides has no Skip, and a skip that has to wait says why', () => {
    const labels = (s: Slide, item = song, skipWaits?: string) =>
      slideMenu({
        from: { name: 'live' },
        item,
        slide: s,
        presentation: undefined,
        locked: false,
        onSkipSlides: () => {},
        skipWaits,
      }).map((e) => ('label' in e ? e.label : '-'));
    expect(labels(slide())).toEqual(['Skip slide']);
    expect(labels(slide(), withSkippedSlides(song, ['s1']))).toEqual(['Don’t skip slide']);
    expect(labels(slide({ hidden: true }))).toEqual([]);
    expect(labels(slide(), song, 'once the hub is back')).toEqual(['Skip slide (once the hub is back)']);
  });
});

describe('the lamp of a group of screens', () => {
  const good = {
    connected: true,
    lastSeen: Date.now(),
    cache: { ready: 2, total: 2 },
  } as unknown as OutputHealthEntry;
  const filling = { ...good, cache: { ready: 1, total: 2 } } as OutputHealthEntry;
  const gone = { connected: false } as unknown as OutputHealthEntry;
  const two = [{ id: 'a' }, { id: 'b' }];

  it('is off with no screen open, amber with one of two or one that needs a look, else green', () => {
    expect(lampState([], {})).toBe('off');
    expect(lampState(two, { a: gone })).toBe('off');
    expect(lampState(two, { a: good, b: gone })).toBe('amber');
    expect(lampState(two, { a: good, b: good })).toBe('green');
    expect(lampState(two, { a: good, b: filling })).toBe('amber');
  });
});
