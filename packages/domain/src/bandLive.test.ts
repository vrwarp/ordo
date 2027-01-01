import { describe, expect, it } from 'vitest';
import { bandRecordOf, skipsOf, withSkip } from './bandLive.ts';
import type { LiveState } from './live.ts';
import type { Playlist, PlaylistItem } from './schemas.ts';

const deck = (id: string, more: object = {}) =>
  ({ id, kind: 'presentation', presentationId: `p-${id}`, ...more }) as PlaylistItem;
const plan = (...items: PlaylistItem[]) => ({ id: 'plan', rev: 3, name: 'Sunday', items }) as Playlist;
const loop = (more: object = {}) =>
  ({
    id: 'loop',
    kind: 'loop',
    entries: [{ id: 'e1', kind: 'presentation', presentationId: 'p-e1', ...more }],
  }) as unknown as PlaylistItem;

describe('what a rehearsal skipped', () => {
  const was = plan(deck('a'), deck('b', { hiddenSlides: ['s1'] }), deck('c', { skipped: true }), loop());
  const now = plan(
    deck('a', { skipped: true }),
    deck('b', { hiddenSlides: ['s2', 's3'] }),
    deck('c'),
    loop({ hiddenSlides: ['x'] }),
  );
  const skips = [
    { item: 'a', skipped: true },
    { item: 'b', slides: [{ deck: 'b', skipped: ['s2', 's3'], shown: ['s1'] }] },
    { item: 'c', skipped: false },
    { item: 'loop', slides: [{ deck: 'e1', skipped: ['x'] }] },
  ];
  it('is what differs from the plan, of items of any kind', () => {
    expect(skipsOf(was, now)).toEqual(skips);
    expect(skipsOf(was, was)).toEqual([]);
    // Not known as it was, new in the service, or another deck since: nothing to compare with.
    expect(skipsOf(undefined, now)).toEqual([]);
    expect(
      skipsOf(plan(deck('b')), plan(deck('b', { presentationId: 'other', hiddenSlides: ['s'] }))),
    ).toEqual([]);
  });
  it('is in the record of a rehearsal, and not in that of a service, which keeps it itself', () => {
    const state = (rehearsal: boolean) =>
      ({
        mode: 'live',
        resolved: { playlist: now, presentations: {} },
        ...(rehearsal ? { rehearsal: {} } : {}),
      }) as unknown as LiveState;
    expect(bandRecordOf(state(true), was).skips).toEqual(skips);
    expect(bandRecordOf(state(false), was)).not.toHaveProperty('skips');
  });
  it('is kept beside what somebody else has changed since', () => {
    const kept = (p: Playlist) => skips.reduce(withSkip, p);
    expect(kept(was).items).toEqual(now.items);
    const since = plan(deck('new'), deck('b', { hiddenSlides: ['s1', 's9'], stageNote: 'Placeholder' }));
    expect(kept(since).items).toEqual([
      deck('new'),
      deck('b', { hiddenSlides: ['s9', 's2', 's3'], stageNote: 'Placeholder' }),
    ]);
    // Nothing left to keep: the same playlist.
    expect(kept(now)).toBe(now);
    expect(kept(plan(deck('new'))).items).toEqual([deck('new')]);
  });
});
