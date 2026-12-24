import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  type LiveEvent,
  type LiveState,
  type Presentation,
  type ResolvedPlaylist,
  parseLyrics,
  songFromParsed,
} from '@ordo/domain';
import {
  OptimisticState,
  autoAdvance,
  initialState,
  isLiveEventShape,
  isLiveStateShape,
  reduce,
  reduceAll,
  safeReduce,
} from './index.ts';
import { actionToEvent } from './actions.ts';
import { expandCues } from '@ordo/domain';

function song(text: string): Presentation {
  return songFromParsed(parseLyrics(text), { linesPerSlide: 2 });
}

function fixture(): ResolvedPlaylist {
  const a = song('Verse 1\na\nb\nc\nd\n\nChorus\ne\nf');
  a.backgroundMediaId = 'bg1';
  const b = song('Verse 1\ng\nh');
  b.backgroundMediaId = 'bg2';
  const loop: Presentation = { ...song('Verse 1\nx\n\ny'), kind: 'loop', loop: { defaultSlideMs: 5000 } };
  return {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [
        { id: 'i0', kind: 'presentation', presentationId: a.id },
        { id: 'i1', kind: 'media', mediaId: 'vid' },
        { id: 'i2', kind: 'presentation', presentationId: b.id },
        { id: 'i3', kind: 'timer', timer: { kind: 'elapsed', label: 'Sermon' } },
        { id: 'i4', kind: 'media', mediaId: 'aud', loop: true },
        { id: 'i5', kind: 'presentation', presentationId: loop.id },
      ],
    },
    presentations: { [a.id]: a, [b.id]: b, [loop.id]: loop },
    media: {
      vid: {
        id: 'vid',
        rev: 1,
        name: 'Video',
        tags: [],
        kind: 'video',
        original: f(),
        state: 'ready',
        loop: false,
        isBackground: false,
      },
      aud: {
        id: 'aud',
        rev: 1,
        name: 'Bed',
        tags: [],
        kind: 'audio',
        original: f(),
        state: 'ready',
        loop: false,
        isBackground: false,
      },
    },
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm1',
  };
}
function f() {
  return { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
}

describe('reduce', () => {
  it('goes live and pre-arms the first cue', () => {
    const s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    expect(s.mode).toBe('live');
    expect(s.cues.map((c) => c.kind)).toEqual([
      'slide',
      'slide',
      'slide',
      'media',
      'slide',
      'timer',
      'media',
      'slide',
      'slide',
    ]);
    expect(s.armed).toBe(0);
    expect(s.seq).toBe(1);
  });

  it('next walks slides, sets backgrounds, and pre-arms the following cue', () => {
    let s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    s = reduce(s, { k: 'next', at: 100 });
    expect(s.live).toBe(0);
    expect(s.armed).toBe(1);
    expect(s.layers.slide.content?.cueIndex).toBe(0);
    expect(s.layers.background.content?.mediaId).toBe('bg1');
    const bgSeq = s.layers.background.seq;
    s = reduce(s, { k: 'next', at: 200 });
    expect(s.layers.background.seq).toBe(bgSeq); // unchanged background is not re-set
    s = reduceAll(s, [
      { k: 'next', at: 300 },
      { k: 'next', at: 400 },
    ]);
    expect(s.live).toBe(3);
    expect(s.layers.media.content?.mediaId).toBe('vid');
    expect(s.layers.slide.content).toBeNull(); // the video item takes the screen: no slide stays under it
    s = reduce(s, { k: 'next', at: 500 });
    expect(s.layers.media.content).toBeNull();
    expect(s.layers.background.content?.mediaId).toBe('bg2');
  });

  it('clears layers independently and clear-all goes black', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'next', at: 1 },
    ]);
    s = reduce(s, { k: 'clear', layer: 'slide', at: 2 });
    expect(s.layers.slide.content).toBeNull();
    expect(s.layers.background.content).not.toBeNull();
    s = reduce(s, { k: 'clear', layer: 'all', at: 3 });
    expect(s.black).toBe(true);
    expect(s.layers.background.content).toBeNull();
    s = reduce(s, { k: 'next', at: 4 });
    expect(s.black).toBe(false);
  });

  it('handles media end rules', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 3, at: 1000 },
    ]);
    s = reduce(s, { k: 'media.ended', cueIndex: 3, at: 5000 });
    expect(s.layers.media.content?.state).toBe('ended');
    s = reduce(s, { k: 'media.restart', at: 6000 });
    expect(s.layers.media.content?.state).toBe('playing');
    s = reduce(s, { k: 'media.pause', at: 7000 });
    expect(s.layers.media.content?.positionMs).toBe(1000);
    s = reduce(s, { k: 'media.play', at: 9000 });
    expect(s.layers.media.content?.startedAt).toBe(8000);
  });

  it('starts timers and audio from playlist items', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 5, at: 10 },
    ]);
    expect(s.timers['i3']?.running).toBe(true);
    s = reduce(s, { k: 'next', at: 20 });
    expect(s.audio.content?.mediaId).toBe('aud');
    expect(s.audio.content?.loop).toBe(true);
    s = reduce(s, { k: 'audio.ended', cueIndex: 6, at: 30 });
    expect(s.audio.content).not.toBeNull(); // looping audio ignores ended
    s = reduce(s, { k: 'timer.stop', timerId: 'i3', at: 1010 });
    expect(s.timers['i3']?.elapsedMs).toBe(1000);
  });

  it('item navigation and sections', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 1, at: 0 },
    ]);
    s = reduce(s, { k: 'nextItem', at: 1 });
    expect(s.live).toBe(3);
    s = reduce(s, { k: 'prevItem', at: 2 });
    expect(s.live).toBe(0);
    s = reduce(s, { k: 'goToSection', sectionIndex: 1, at: 3 });
    expect(s.cues[s.live!]?.sectionLabel).toBe('Chorus');
  });

  it('auto-advances loop presentations with wrap', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 8, at: 100 },
    ]);
    expect(autoAdvance(s)).toEqual({ dueAt: 5100, target: 7 });
    s = reduce(s, { k: 'go', cueIndex: 7, at: 5100 });
    expect(autoAdvance(s)?.target).toBe(8);
  });

  it('pins armed to the first shown cue after a loop and exits the loop on manual Next from any slide', () => {
    const f = fixture();
    // Put the loop item (i5) first, followed by song a (i0) and song b (i2)
    const reordered: ResolvedPlaylist = {
      ...f,
      playlist: {
        ...f.playlist,
        items: [f.playlist.items[5]!, f.playlist.items[0]!, f.playlist.items[2]!],
      },
    };
    let s = reduce(initialState(), { k: 'goLive', resolved: reordered });
    // Before first GO, armed is slide 1 of the loop (cue 0)
    expect(s.armed).toBe(0);

    // Enter loop slide 1 (cue 0): armed jumps past the loop to the first slide of song a (cue 2)
    s = reduce(s, { k: 'next', at: 100 });
    expect(s.live).toBe(0);
    expect(s.armed).toBe(2);
    expect(autoAdvance(s)).toEqual({ dueAt: 5100, target: 1 });

    // Auto-advance to loop slide 2 (cue 1): armed stays pinned to cue 2, auto-advance wraps to cue 0
    s = reduce(s, { k: 'go', cueIndex: 1, at: 5100 });
    expect(s.live).toBe(1);
    expect(s.armed).toBe(2);
    expect(autoAdvance(s)).toEqual({ dueAt: 10100, target: 0 });

    // Manual Next from slide 1 of the loop exits directly to song a (cue 2)
    const fromFirst = reduce(reduce(s, { k: 'go', cueIndex: 0, at: 10100 }), { k: 'next', at: 10200 });
    expect(fromFirst.live).toBe(2);
    expect(fromFirst.armed).toBe(3);

    // Manual Next from slide 2 of the loop also exits directly to song a (cue 2)
    const fromSecond = reduce(s, { k: 'next', at: 6000 });
    expect(fromSecond.live).toBe(2);
    expect(fromSecond.armed).toBe(3);

    // Stepping Prev from song a slide 1 (cue 2) back into the loop lands on the loop's FIRST shown slide (cue 0), not last
    const backIntoLoop = reduce(fromSecond, { k: 'prev', at: 7000 });
    expect(backIntoLoop.live).toBe(0);
    expect(backIntoLoop.armed).toBe(2);

    // Pressing Prev from slide 2 of a leading loop restarts slide 1 of the loop (cue 0)
    const prevInFirstLoop = reduce(s, { k: 'prev', at: 6500 });
    expect(prevInFirstLoop.live).toBe(0);

    // Custom pre-arming (select) during a loop survives 8s loop auto-advance ticks and is fired by Next
    let custom = reduce(s, { k: 'select', cueIndex: 5 }); // Song b slide 1
    expect(custom.armed).toBe(5);
    custom = reduce(custom, { k: 'go', cueIndex: 0, at: 10100 }); // Loop wraps 1 -> 0
    expect(custom.live).toBe(0);
    expect(custom.armed).toBe(5); // Preserved!
    custom = reduce(custom, { k: 'next', at: 10500 }); // Space/Next fires custom armed cue 5
    expect(custom.live).toBe(5);
  });

  it('leaves armed undefined for a trailing (post-service) loop while auto-advance still wraps', () => {
    const s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 8, at: 100 },
    ]);
    expect(s.live).toBe(8);
    expect(s.armed).toBeUndefined();
    expect(autoAdvance(s)).toEqual({ dueAt: 5100, target: 7 });
    // Manual Next holds on the current slide when nothing follows the loop
    const afterNext = reduce(s, { k: 'next', at: 200 });
    expect(afterNext.live).toBe(8);
    expect(afterNext.armed).toBeUndefined();
    // Manual Prev from slide 2 of the trailing loop exits backward to the previous playlist item (cue 6)
    const afterPrev = reduce(s, { k: 'prev', at: 300 });
    expect(afterPrev.live).toBe(6);
  });

  it('messages keep newest first and dismiss', () => {
    let s = reduce(initialState(), { k: 'message.send', id: 'm1', text: 'hi', ttlMs: 1000, at: 5 });
    s = reduce(s, { k: 'message.send', id: 'm2', text: 'yo', at: 6 });
    expect(s.messages.map((m) => m.id)).toEqual(['m2', 'm1']);
    expect(s.messages[1]?.expiresAt).toBe(1005);
    s = reduce(s, { k: 'message.dismiss', id: 'm2' });
    expect(s.messages.map((m) => m.id)).toEqual(['m1']);
  });
});

const arbEvent: fc.Arbitrary<LiveEvent> = fc.oneof(
  fc.integer({ min: 0, max: 10_000 }).map((at) => ({ k: 'next' as const, at })),
  fc.integer({ min: 0, max: 10_000 }).map((at) => ({ k: 'prev' as const, at })),
  fc
    .record({ cueIndex: fc.integer({ min: -1, max: 12 }), at: fc.integer({ min: 0, max: 10_000 }) })
    .map((r) => ({ k: 'go' as const, ...r })),
  fc.record({ cueIndex: fc.integer({ min: -1, max: 12 }) }).map((r) => ({ k: 'select' as const, ...r })),
  fc
    .constantFrom('slide', 'lowerThird', 'props', 'media', 'background', 'audio', 'all')
    .map((layer) => ({ k: 'clear' as const, layer, at: 1 })),
  fc.constant({ k: 'logo' as const, at: 2 }),
  fc.constant({ k: 'nextItem' as const, at: 3 }),
  fc.constant({ k: 'prevItem' as const, at: 4 }),
  fc.constant({ k: 'media.play' as const, at: 5 }),
  fc.constant({ k: 'media.pause' as const, at: 6 }),
  fc.constant({ k: 'media.ended' as const, cueIndex: 3, at: 7 }),
  fc.constant({ k: 'goToSection' as const, sectionIndex: 1, at: 8 }),
  fc
    .option(fc.boolean(), { nil: undefined })
    .map((on) => ({ k: 'blankText' as const, ...(on !== undefined ? { on } : {}), at: 9 })),
);

describe('a slide that clears the background', () => {
  it('stops the running background, and the next slide with one starts it again', () => {
    const r = fixture();
    const a =
      r.presentations[
        r.playlist.items[0]!.kind === 'presentation' ? r.playlist.items[0]!.presentationId : ''
      ]!;
    const slides = a.sections.flatMap((x) => x.slides);
    slides[1]!.clearBackground = true;
    let s = reduce(initialState(), { k: 'goLive', resolved: r });
    s = reduce(s, { k: 'go', cueIndex: 0, at: 1 });
    expect(s.layers.background.content?.mediaId).toBe('bg1');
    s = reduce(s, { k: 'go', cueIndex: 1, at: 2 });
    expect(s.layers.background.content).toBeNull();
    s = reduce(s, { k: 'go', cueIndex: 2, at: 3 });
    expect(s.layers.background.content?.mediaId).toBe('bg1');
  });
});

describe('reducer properties', () => {
  it('is deterministic, counts seq, and keeps live/armed in range', () => {
    const resolved = fixture();
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 60 }), (events) => {
        const all: LiveEvent[] = [{ k: 'goLive', resolved }, ...events];
        const a = reduceAll(initialState(), all);
        const b = reduceAll(initialState(), all);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        expect(a.seq).toBe(all.length);
        if (a.live !== undefined) expect(a.cues[a.live]).toBeDefined();
        if (a.armed !== undefined) expect(a.cues[a.armed]).toBeDefined();
      }),
    );
  });

  it('optimistic rebasing converges with the hub', () => {
    const resolved = fixture();
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 30 }), (events) => {
        const hub = { s: reduce(initialState(), { k: 'goLive', resolved }) };
        const op = new OptimisticState(hub.s);
        events.forEach((e, i) => {
          op.propose(String(i), e);
          const from = hub.s.seq;
          hub.s = reduce(hub.s, e);
          expect(op.applyDelta(from, e, String(i))).toBe(true);
        });
        expect(JSON.stringify(op.view)).toBe(JSON.stringify(hub.s));
        expect(op.pendingCount).toBe(0);
      }),
    );
  });
});

describe('expandCues tolerates incomplete resolved playlists', () => {
  it('skips items whose presentation or media is missing and sections an arrangement cannot find', () => {
    const r = fixture();
    const item0 = r.playlist.items[0] as { presentationId: string; arrangementId?: string };
    const item2 = r.playlist.items[2] as { presentationId: string };
    const a = r.presentations[item0.presentationId]!;
    delete r.presentations[item2.presentationId];
    delete r.media['aud'];
    a.arrangements = [{ id: 'arr', name: 'x', sectionIds: ['missing', a.sections[1]!.id] }];
    item0.arrangementId = 'arr';
    const cues = expandCues(r);
    expect(cues.map((c) => c.kind)).toEqual(['slide', 'media', 'timer', 'slide', 'slide']);
    expect(cues[0]!.sectionLabel).toBe('Chorus');
    expect(cues.every((c, i) => c.index === i)).toBe(true);
    // Unknown arrangement id, no arrangements at all, and a slide without text still produce cues.
    a.arrangements = [];
    item0.arrangementId = 'nope';
    a.sections[0]!.slides.push({ id: 'blank', objects: [] });
    const c2 = expandCues(r);
    expect(c2.filter((c) => c.presentationId === a.id)).toHaveLength(4);
    expect(c2.find((c) => c.slideId === 'blank')!.label).toBe('Verse 1 3');
    expect(
      expandCues({ playlist: { id: 'p', rev: 1, name: '', items: [] }, presentations: {}, media: {} }),
    ).toEqual([]);
  });
});

describe('guards', () => {
  const bad: unknown[] = [
    null,
    42,
    'go',
    {},
    { k: 'go' },
    { k: 'go', cueIndex: 'x', at: 1 },
    { k: 'goLive' },
    { k: 'goLive', resolved: { playlist: {} } },
    { k: 'clear', at: 1 },
    { k: 'message.send', id: 'm', at: 1 },
    { k: 'nope', at: 1 },
    { k: 'next', at: Number.NaN },
  ];

  it('rejects malformed events and accepts every real one', () => {
    for (const b of bad) expect(isLiveEventShape(b), JSON.stringify(b)).toBe(false);
    fc.assert(fc.property(arbEvent, (e) => isLiveEventShape(e)));
    expect(isLiveEventShape({ k: 'goLive', resolved: fixture() })).toBe(true);
    expect(isLiveEventShape({ k: 'select', cueIndex: 1 })).toBe(true);
    expect(isLiveEventShape({ k: 'message.dismiss', id: 'm' })).toBe(true);
    expect(isLiveEventShape({ k: 'message.clear' })).toBe(true);
  });

  it('checks the live state shape', () => {
    expect(isLiveStateShape(initialState())).toBe(true);
    expect(isLiveStateShape(reduce(initialState(), { k: 'goLive', resolved: fixture() }))).toBe(true);
    expect(isLiveStateShape(null)).toBe(false);
    expect(isLiveStateShape({})).toBe(false);
    expect(isLiveStateShape({ ...initialState(), layers: { slide: null } })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), cues: 'x' })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), live: -1 })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), live: 1.5 })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), mode: 'x' })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), resolved: { playlist: {} } })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), props: { logo: 'yes', at: 0, seq: 0 } })).toBe(false);
    expect(isLiveStateShape({ ...initialState(), messages: {} })).toBe(false);
  });

  it('safeReduce never throws and keeps the previous state on bad input', () => {
    const s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    const errors: unknown[] = [];
    for (const b of bad) expect(safeReduce(s, b, (e) => errors.push(e))).toBe(s);
    expect(errors).toHaveLength(bad.length);
    // An event that passes the shape check but makes the reducer throw (a presentation without arrangements).
    const broken = fixture();
    const first = broken.playlist.items[0] as { presentationId: string };
    (broken.presentations[first.presentationId] as { arrangements?: unknown }).arrangements = undefined;
    expect(safeReduce(s, { k: 'goLive', resolved: broken }, (e) => errors.push(e))).toBe(s);
    expect(errors).toHaveLength(bad.length + 1);
    expect(safeReduce(s, { k: 'next', at: 5 })).toEqual(reduce(s, { k: 'next', at: 5 }));
    // Without a handler it still does not throw.
    expect(() => safeReduce(s, { k: 'goLive', resolved: broken })).not.toThrow();
  });

  it('OptimisticState survives malformed deltas, proposals and states', () => {
    const op = new OptimisticState(reduce(initialState(), { k: 'goLive', resolved: fixture() }));
    const errors: unknown[] = [];
    op.onError = (e) => errors.push(e);
    const seq = op.confirmed.seq;
    expect(op.applyDelta(seq, { k: 'go' } as unknown as LiveEvent)).toBe(false);
    expect(op.confirmed.seq).toBe(seq);
    expect(op.applyDelta(seq, { k: 'next', at: 1 })).toBe(true);
    op.propose('p1', { k: 'clear', layer: 'all' } as unknown as LiveEvent);
    op.propose('p2', { k: 'next', at: 2 });
    const view = op.view;
    expect(view.live).toBe(1);
    expect(view.black).toBe(false);
    expect(op.replace({ seq: 1 } as unknown as LiveState)).toBe(false);
    expect(op.pendingCount).toBe(2);
    expect(op.replace(initialState())).toBe(true);
    expect(op.pendingCount).toBe(0);
    expect(errors).toHaveLength(3);
  });
});

describe('actionToEvent with ProPresenter navigation actions', () => {
  it('maps firstSlide and lastSlide within the current item', () => {
    const s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    const live = reduce(s, { k: 'go', cueIndex: 1, at: 10 });
    // Item 0 has cues 0, 1, 2
    expect(actionToEvent(live, { id: 'firstSlide' }, 20)).toEqual({ k: 'go', cueIndex: 0, at: 20 });
    expect(actionToEvent(live, { id: 'lastSlide' }, 20)).toEqual({ k: 'go', cueIndex: 2, at: 20 });
  });

  it('maps goToItem to the first cue of the target item', () => {
    const s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    // Target item 2 (1-based index) -> song B
    const ev = actionToEvent(s, { id: 'goToItem', arg: 2 }, 30);
    expect(ev).toMatchObject({ k: 'go', at: 30 });
    expect(s.cues[(ev as { cueIndex: number }).cueIndex]!.itemIndex).toBe(1);
  });

  it('maps goToSlideItem to the exact slide index within the active presentation item', () => {
    const s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    const live = reduce(s, { k: 'go', cueIndex: 0, at: 10 });
    // Slide 3 of item 0 -> cueIndex 2
    expect(actionToEvent(live, { id: 'goToSlideItem', arg: 3 }, 40)).toEqual({
      k: 'go',
      cueIndex: 2,
      at: 40,
    });
  });

  it('starts a timer attached to a slide cue and clears the countdown overlay when navigating to another item', () => {
    let s = reduce(initialState(), { k: 'goLive', resolved: fixture() });
    s.cues[0] = {
      ...s.cues[0]!,
      timer: { kind: 'countdownTo', timeOfDay: '10:00', label: 'Pre-service' },
      timerId: 'loop-timer',
    };
    s = reduce(s, { k: 'go', cueIndex: 0, at: 100 });
    expect(s.timers['loop-timer']?.running).toBe(true);
    expect(s.props.countdownTimerId).toBe('loop-timer');

    // Advancing within the same item keeps the countdown
    s = reduce(s, { k: 'go', cueIndex: 1, at: 200 });
    expect(s.props.countdownTimerId).toBe('loop-timer');

    // Wrapping back to cue 0 within the same loop item does NOT reset startedAt or re-show a cleared prop
    s = reduce(s, { k: 'go', cueIndex: 0, at: 250 });
    expect(s.timers['loop-timer']?.startedAt).toBe(100);
    s = reduce(s, { k: 'clear', layer: 'props', at: 260 });
    expect(s.props.countdownTimerId).toBeUndefined();
    s = reduce(s, { k: 'go', cueIndex: 1, at: 270 });
    s = reduce(s, { k: 'go', cueIndex: 0, at: 280 });
    expect(s.props.countdownTimerId).toBeUndefined();

    // Re-enter item 0 from another item starts the timer fresh, then leaving clears it
    s = reduce(s, { k: 'go', cueIndex: 4, at: 290 });
    s = reduce(s, { k: 'go', cueIndex: 0, at: 300 });
    expect(s.props.countdownTimerId).toBe('loop-timer');
    expect(s.timers['loop-timer']?.startedAt).toBe(300);

    // Navigating to cue 4 (next presentation item, b) automatically clears the pre-service countdown overlay
    s = reduce(s, { k: 'go', cueIndex: 4, at: 400 });
    expect(s.props.countdownTimerId).toBeUndefined();
    // But the timer itself in state is preserved for stage records
    expect(s.timers['loop-timer']).toBeDefined();
  });

  it('keeps a standalone timer active when entering a loop and clears it when leaving the loop', () => {
    const res = fixture();
    const firstPresId = Object.keys(res.presentations)[0]!;
    res.presentations[firstPresId] = { ...res.presentations[firstPresId]!, kind: 'loop' };
    let s = reduce(initialState(), { k: 'goLive', resolved: res });
    // Prepend a standalone timer cue before the loop
    s.cues = [
      {
        index: 0,
        itemIndex: 0,
        itemId: 'standalone-timer-item',
        kind: 'timer',
        label: 'Countdown',
        timer: { kind: 'countdownTo', timeOfDay: '10:00:00', label: 'Starts in' },
        timerId: 'standalone-cd',
        transition: { kind: 'cut' },
      },
      ...s.cues.map((c, idx) => ({ ...c, index: idx + 1, itemIndex: c.itemIndex + 1 })),
    ];

    s = reduce(s, { k: 'go', cueIndex: 0, at: 100 });
    expect(s.props.countdownTimerId).toBe('standalone-cd');

    // Step from standalone timer into the loop presentation -> countdown remains active!
    s = reduce(s, { k: 'go', cueIndex: 1, at: 200 });
    expect(s.props.countdownTimerId).toBe('standalone-cd');

    // Step out of the loop into the opening song -> countdown automatically clears!
    s = reduce(s, { k: 'go', cueIndex: 5, at: 300 });
    expect(s.props.countdownTimerId).toBeUndefined();
  });

  it('cycles clearSlide through blank -> hold blank -> show slide while keeping background active', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 1, at: 10 },
    ]);
    expect(s.layers.slide.content?.cueIndex).toBe(1);
    expect(s.layers.background.content?.mediaId).toBe('bg1');

    // First clearSlide blanks foreground text (one-shot) while keeping background:
    const clearEv = actionToEvent(s, { id: 'clearSlide' }, 20);
    expect(clearEv).toEqual({ k: 'clear', layer: 'slide', at: 20 });
    s = reduce(s, clearEv!);
    expect(s.layers.slide.content).toBeNull();
    expect(s.blankText).toBeUndefined();
    expect(s.layers.background.content?.mediaId).toBe('bg1');

    // Second clearSlide escalates to sticky Hold blank:
    const holdEv = actionToEvent(s, { id: 'clearSlide' }, 30);
    expect(holdEv).toEqual({ k: 'blankText', on: true, at: 30 });
    s = reduce(s, holdEv!);
    expect(s.blankText).toBe(true);
    expect(s.layers.slide.content).toBeNull();
    expect(s.layers.background.content?.mediaId).toBe('bg1');

    // Third clearSlide exits Hold blank and restores the live slide onto the slide layer:
    const showEv = actionToEvent(s, { id: 'clearSlide' }, 40);
    expect(showEv).toEqual({ k: 'blankText', on: false, at: 40 });
    s = reduce(s, showEv!);
    expect(s.blankText).toBeUndefined();
    expect(s.layers.slide.content?.cueIndex).toBe(1);
  });

  it('supports sticky blankText mode across song transitions and restores live text when un-blanked', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 2, at: 10 },
    ]);
    expect(s.layers.slide.content?.cueIndex).toBe(2);
    expect(s.layers.background.content?.mediaId).toBe('bg1');

    // Hold blank turns blankText on and clears audience text while keeping background:
    const holdEv = actionToEvent(s, { id: 'toggleBlankText' }, 20);
    expect(holdEv).toEqual({ k: 'blankText', at: 20 });
    s = reduce(s, holdEv!);
    expect(s.blankText).toBe(true);
    expect(s.layers.slide.content).toBeNull();
    expect(s.layers.background.content?.mediaId).toBe('bg1');
    expect(isLiveStateShape(s)).toBe(true);
    expect(isLiveEventShape(holdEv)).toBe(true);

    // Jump to Song 2 (cue 4) while blankText is held: background switches to bg2, audience text stays null!
    s = reduce(s, { k: 'go', cueIndex: 4, at: 30 });
    expect(s.live).toBe(4);
    expect(s.blankText).toBe(true);
    expect(s.layers.slide.content).toBeNull();
    expect(s.layers.background.content?.mediaId).toBe('bg2');

    // Pressing clearSlide (Esc/F1) or toggleBlankText exits blankText and reveals cue 4's lyric!
    const releaseEv = actionToEvent(s, { id: 'clearSlide' }, 40);
    expect(releaseEv).toEqual({ k: 'blankText', on: false, at: 40 });
    s = reduce(s, releaseEv!);
    expect(s.blankText).toBeUndefined();
    expect(s.layers.slide.content?.cueIndex).toBe(4);
    expect(s.layers.background.content?.mediaId).toBe('bg2');

    // Clear all also resets blankText:
    s = reduce(s, { k: 'blankText', on: true, at: 50 });
    expect(s.blankText).toBe(true);
    s = reduce(s, { k: 'clear', layer: 'all', at: 60 });
    expect(s.blankText).toBeUndefined();
    expect(s.black).toBe(true);
  });
});
