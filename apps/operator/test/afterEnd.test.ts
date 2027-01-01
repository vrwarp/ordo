/** What is told once a service or a rehearsal has ended, on whatever page (services/afterEnd.ts). */
import type { BandSkip, LiveState, Playlist, Presentation } from '@ordo/domain';
import { initialState } from '@ordo/live-state';
import type { BandLeft } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { openCount, skipsOpen } from '../src/lib/bandPlan.ts';
import { watchEnd } from '../src/services/afterEnd.ts';
import { useBand } from '../src/state/band.ts';
import { useLibrary } from '../src/state/library.ts';
import { useLive } from '../src/state/live.ts';
import { useToasts } from '../src/state/toasts.ts';
import { skipText } from '../src/views/band/After.tsx';

const ITEM = { item: 'i1', song: 's1', title: 'Placeholder song' };
const left = (more: Partial<BandLeft> = {}): BandLeft => ({
  id: 'r1',
  plan: 'plan',
  name: 'Sunday',
  at: Date.now(),
  rehearsal: false,
  played: [{ ...ITEM, at: 1 }],
  tried: [],
  settled: [],
  ...more,
});
const tried = [{ ...ITEM, key: { was: 'D', now: 'A' } }];
const live = (rehearsal = false) =>
  useLive.setState({
    state: {
      ...initialState(),
      mode: 'live',
      resolved: { playlist: { id: 'plan', items: [] } },
      ...(rehearsal ? { rehearsal: {} } : {}),
    } as unknown as LiveState,
  });
const end = () => useLive.setState({ state: initialState() });
const notice = () => useToasts.getState().list[0];

describe('once a service has ended', () => {
  let off: () => void;
  beforeEach(() => {
    vi.stubGlobal('location', { hash: '#/live' });
    useToasts.setState({ list: [] });
    useBand.setState({ left: [], after: undefined });
    useLibrary.setState({
      data: {
        ...emptyLibrary(),
        presentations: [{ id: 's1', kind: 'song', sections: [], meta: { pdfs: [{}] } }] as never,
      },
    });
    off = watchEnd();
  });
  afterEach(() => {
    off();
    end();
    useLibrary.setState({ data: emptyLibrary() });
    vi.unstubAllGlobals();
  });

  it('tells it on any page, and its button opens the window there', () => {
    live();
    end();
    location.hash = '#/library';
    expect(notice()).toBeUndefined();
    useBand.setState({ left: [left()] });
    expect(notice()).toMatchObject({
      text: 'The service has ended.',
      act: { label: 'Was it a practice?' },
    });
    notice()!.act!.run();
    expect(useBand.getState().after).toBe('plan');
  });
  it('waits for the record of this service, and tells it once', () => {
    useBand.setState({ left: [left({ tried })] });
    live();
    end();
    useBand.setState({ left: [left({ tried })] });
    expect(notice()).toBeUndefined();
    useBand.setState({ left: [left({ id: 'r2' }), left({ tried })] });
    expect(notice()).toMatchObject({ act: { label: 'Was it a practice?' } });
    useBand.setState({ left: [left({ id: 'r2', rehearsal: true })] });
    expect(useToasts.getState().list).toHaveLength(1);
  });
  it('opens what was tried in a rehearsal by itself on Live, and offers it on another page', () => {
    live(true);
    end();
    useBand.setState({ left: [left({ rehearsal: true, tried })] });
    expect(useBand.getState().after).toBe('plan');
    expect(notice()).toBeUndefined();
    useBand.setState({ after: undefined });
    live(true);
    end();
    location.hash = '#/edit/s1';
    useBand.setState({ left: [left({ id: 'r2', rehearsal: true, tried })] });
    expect(useBand.getState().after).toBeUndefined();
    expect(notice()).toMatchObject({ act: { label: 'What was different' } });
  });
  it('tells a church without charts what a rehearsal changed, as the playlist has none of it', () => {
    const playlist = { id: 'plan', items: [{ id: 'i1', kind: 'presentation', presentationId: 's1' }] };
    useLibrary.setState({ data: { ...emptyLibrary(), playlists: [playlist] as never } });
    const skips = [{ item: 'i1', skipped: true }];
    live();
    end();
    useBand.setState({ left: [left()] });
    expect(notice()).toBeUndefined();
    live(true);
    end();
    useBand.setState({
      left: [left({ id: 'r2', rehearsal: true, skips: [{ item: 'gone', skipped: true }] })],
    });
    expect(useBand.getState().after).toBeUndefined();
    live(true);
    end();
    useBand.setState({ left: [left({ id: 'r3', rehearsal: true, skips })] });
    expect(useBand.getState().after).toBe('plan');
  });
});

describe('what a rehearsal skipped', () => {
  const plan = {
    id: 'plan',
    items: [
      { id: 'i1', kind: 'presentation', presentationId: 's1' },
      { id: 'i2', kind: 'presentation', presentationId: 's1', skipped: true },
    ],
  } as unknown as Playlist;
  const skips = [
    { item: 'i1', slides: [{ deck: 'i1', skipped: ['a', 'b'], shown: ['c'] }] },
    { item: 'i2', skipped: true },
    { item: 'gone', skipped: true },
  ];
  it('is open until it is answered, and where the plan does not say so already', () => {
    const l = left({ rehearsal: true, tried, skips });
    expect(skipsOpen(l, plan)).toEqual([skips[0]]);
    expect(openCount([l], [plan])).toBe(2);
    expect(openCount([{ ...l, settled: ['skip:i1'] }], [plan])).toBe(1);
    expect(openCount([{ ...l, settled: ['i1'] }], [plan])).toBe(1);
    // The plan is gone, and a record from before this.
    expect(openCount([l], [])).toBe(1);
    expect(skipsOpen(left({ rehearsal: true }), plan)).toEqual([]);
  });
  it('is said with the sections of the slides', () => {
    const song = {
      id: 's1',
      kind: 'song',
      sections: [
        { label: 'Verse 1', slides: [{ id: 'a' }, { id: 'b' }] },
        { label: 'Chorus', slides: [{ id: 'c' }] },
      ],
    } as unknown as Presentation;
    const said = (s: BandSkip) => skipText(s, plan.items[0]!, () => song);
    expect(said(skips[0]!)).toBe('2 slides skipped (Verse 1) · 1 slide shown, planned as skipped (Chorus)');
    expect(said({ item: 'i1', skipped: true })).toBe('skipped');
    expect(said({ item: 'i1', skipped: false })).toBe('shown, planned as skipped');
  });
});
