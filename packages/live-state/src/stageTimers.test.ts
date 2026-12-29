/** design/16: the stage timers that come with playlist items. */
import {
  type LiveEvent,
  type LiveState,
  type PlaylistItem,
  type ResolvedPlaylist,
  type StageTimerSpec,
  stageTimerView,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { initialState, isLiveStateShape, reduce } from './index.ts';
import { checkInvariants } from './invariants.ts';

const MIN = 60_000;
const slide = (id: string, hidden?: true) => ({ id, objects: [], ...(hidden ? { hidden } : {}) });
const deck = (id: string, slides: object[]) => ({
  id,
  rev: 1,
  title: id,
  kind: 'slides',
  arrangements: [],
  sections: [{ id: `${id}-s`, label: 'S', short: 'S', slides }],
});
const item = (id: string, stageTimer?: StageTimerSpec, more: object = {}) =>
  ({
    id,
    kind: 'presentation',
    presentationId: id,
    ...(stageTimer ? { stageTimer } : {}),
    ...more,
  }) as PlaylistItem;
const header = (id: string) => ({ id, kind: 'header', title: id }) as PlaylistItem;
const resolved = (items: PlaylistItem[], hidden: string[] = []) =>
  ({
    playlist: { id: 'P', rev: 1, name: 'P', items },
    presentations: Object.fromEntries(
      items
        .filter((x) => x.kind === 'presentation')
        .map((x) => [
          x.id,
          deck(
            x.id,
            [0, 1, 2].map((n) => slide(`${x.id}${n}`, hidden.includes(`${x.id}${n}`) || undefined)),
          ),
        ]),
    ),
    media: {},
    fonts: [],
    looks: [],
    manifestId: 'm',
  }) as unknown as ResolvedPlaylist;

/** Each deck has three slides: cues 0-2, 3-5 and so on. */
const live = (items: PlaylistItem[], hidden?: string[]) =>
  reduce(initialState(), { k: 'goLive', resolved: resolved(items, hidden) } as LiveEvent);
const run = (s: LiveState, ...es: LiveEvent[]): LiveState =>
  es.reduce((x, e) => {
    const y = reduce(x, e);
    expect(checkInvariants(y)).toEqual([]);
    expect(isLiveStateShape(JSON.parse(JSON.stringify(y)))).toBe(true);
    return y;
  }, s);
const go = (cueIndex: number, min: number): LiveEvent => ({ k: 'go', cueIndex, at: min * MIN });
const shown = (s: LiveState, min: number) =>
  s.stageTimer && stageTimerView(s.stageTimer, min * MIN, 'UTC')?.text;

const SERMON: StageTimerSpec = { lengthMs: 35 * MIN };
const SET: StageTimerSpec = { lengthMs: 20 * MIN };

describe('a stage timer on an item', () => {
  it('starts with the item, and goes on from slide to slide', () => {
    const s = run(live([item('a'), item('b', SERMON)]), go(0, 1));
    expect(s).not.toHaveProperty('stageTimer');
    const t = run(s, go(3, 2), go(4, 5), go(5, 6));
    expect(shown(t, 12)).toBe('25:00');
    expect(t.timers).toEqual({});
    expect(shown(t, 40)).toBe('-03:00');
  });

  it('waits, whole, for its start slide', () => {
    const s = run(live([item('a', { ...SERMON, startSlideId: 'a1' })]), go(0, 1));
    expect(s.stageTimer).toMatchObject({ running: false, elapsedMs: 0 });
    expect(shown(s, 9)).toBe('35:00');
    expect(shown(run(s, go(1, 10)), 15)).toBe('30:00');
    // Past it counts too.
    expect(shown(run(s, go(2, 10)), 15)).toBe('30:00');
    // Back before it: it counts on.
    expect(shown(run(s, go(1, 10), go(0, 12)), 15)).toBe('30:00');
  });

  it('a hidden start slide starts it at the next one, and one that is gone at the first', () => {
    const s = run(live([item('a', { ...SERMON, startSlideId: 'a1' })], ['a1']), go(0, 1), {
      k: 'next',
      at: 4 * MIN,
    });
    expect(s.live).toBe(2);
    expect(shown(s, 5)).toBe('34:00');
    expect(shown(run(live([item('a', { ...SERMON, startSlideId: 'x' })]), go(0, 1)), 2)).toBe('34:00');
  });

  it('leaves at the next header and counts on underneath for whoever goes back', () => {
    const items = [header('w'), item('a', SET), item('b'), header('m'), item('c'), item('d', SERMON)];
    let s = run(live(items), go(0, 0), go(3, 5));
    expect(shown(s, 6)).toBe('14:00');
    s = run(s, go(6, 7));
    expect(s).not.toHaveProperty('stageTimer');
    s = run(s, go(9, 8));
    expect(shown(s, 9)).toBe('34:00');
    // Back to the song beside the one it is on, and to that one.
    expect(shown(run(s, go(3, 10)), 11)).toBe('09:00');
    s = run(s, go(0, 10));
    expect(shown(s, 11)).toBe('09:00');
    expect(shown(run(s, go(9, 12)), 13)).toBe('30:00');
  });

  it('another one that starts takes its place, not one that waits', () => {
    const s = run(live([item('a', SET), item('b', { ...SERMON, startSlideId: 'b1' })]), go(0, 0), go(3, 5));
    expect(shown(s, 6)).toBe('14:00');
    expect(shown(run(s, go(4, 6)), 7)).toBe('34:00');
  });

  it('Reset starts it over, and it starts again on its slide', () => {
    let s = run(live([item('a', SERMON)]), go(0, 0), { k: 'stageTimer.reset', at: 5 * MIN });
    expect(shown(s, 9)).toBe('35:00');
    s = run(s, go(1, 10));
    expect(shown(s, 12)).toBe('35:00');
    expect(shown(run(s, { k: 'stageTimer.resume', at: 12 * MIN }), 13)).toBe('34:00');
  });

  it('taken off, it stays off on the next slide', () => {
    const s = run(
      live([item('a', SET), item('b', SERMON), item('c')]),
      go(0, 0),
      go(3, 1),
      { k: 'stageTimer.clear', at: 2 * MIN },
      go(4, 3),
      go(6, 4),
    );
    expect(s).not.toHaveProperty('stageTimer');
  });

  it('gives way to one started by hand, which stays past a header', () => {
    const hand: LiveEvent = { k: 'stageTimer.start', lengthMs: 5 * MIN, warn: false, at: 2 * MIN };
    const s = run(live([item('a', SERMON), header('h'), item('b')]), go(0, 0), hand, go(3, 3));
    expect(shown(s, 4)).toBe('03:00');
    expect(s.stageTimers?.a).toMatchObject({ running: true, startedAt: 0 });
    expect(run(s, { k: 'endService', at: 5 * MIN })).not.toHaveProperty('stageTimers');
  });

  it('to a time of day it is there with its item, beside the audience’s countdown with its own time', () => {
    const pre = item(
      'a',
      { timeOfDay: '00:29', pastZero: false },
      {
        countdownTimer: { kind: 'countdownTo', timeOfDay: '00:30' },
      },
    );
    let s = run(live([pre, item('b')]), go(0, 10));
    expect(shown(s, 12)).toBe('17:00');
    expect(s.timers['a-timer']?.spec).toEqual({ kind: 'countdownTo', timeOfDay: '00:30' });
    // Stopped, it stands; and it goes on with the time that is left.
    s = run(s, { k: 'stageTimer.stop', at: 12 * MIN });
    expect(shown(s, 20)).toBe('17:00');
    s = run(s, { k: 'stageTimer.resume', at: 20 * MIN });
    expect(shown(s, 20)).toBe('09:00');
    expect(run(s, { k: 'stageTimer.reset', at: 21 * MIN }).stageTimer).toEqual(s.stageTimer);
    s = run(s, go(3, 22));
    expect(s).not.toHaveProperty('stageTimer');
  });

  it('Update show changes its length where it counts, and brings one to the item on the screens', () => {
    const update = (s: LiveState, items: PlaylistItem[], min: number) =>
      run(s, {
        k: 'goLive',
        keep: true,
        resolved: { ...resolved(items), manifestId: `m${min}` },
        at: min * MIN,
      } as LiveEvent);
    const s = run(live([item('a', SERMON), item('b')]), go(1, 0));
    expect(shown(update(s, [item('a', { lengthMs: 40 * MIN }), item('b')], 5), 10)).toBe('30:00');
    expect(shown(update(s, [item('a', SERMON), item('b'), item('c')], 5), 10)).toBe('25:00');
    expect(update(s, [item('a'), item('b')], 5)).not.toHaveProperty('stageTimer');
    const none = run(live([item('a'), item('b')]), go(1, 0));
    expect(shown(update(none, [item('a', SERMON), item('b')], 5), 10)).toBe('30:00');
  });
});
