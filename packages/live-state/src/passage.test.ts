import {
  DEFAULT_THEME,
  type LiveEvent,
  LiveEvent as LiveEventSchema,
  type LiveState,
  lyricSlide,
  passageView,
  type Presentation,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { actionToEvent } from './actions.ts';
import { autoAdvance, initialState, isLiveEventShape, isLiveStateShape, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

/** A Bible passage over what is live (design/49). */

const words = (id: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ ...lyricSlide(`${id} ${i}`, DEFAULT_THEME), id: `${id}-${i}` }));
const deck = (id: string): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: `${id}-s`, label: 'S', short: 'S', slides: words(id, 2) }],
  arrangements: [],
  archived: false,
});
/** Cues: 0-1 slides with clicks, 2-3 slides that go on by themselves. */
const resolved = {
  playlist: {
    id: 'pl',
    rev: 1,
    name: 'pl',
    items: [
      { id: 'i0', kind: 'presentation', presentationId: 'a' },
      { id: 'i1', kind: 'presentation', presentationId: 'b' },
    ],
  },
  presentations: { a: deck('a'), b: deck('b') },
  media: {},
  fonts: [],
  manifestId: 'm',
} as unknown as ResolvedPlaylist;
const up: LiveEvent = {
  k: 'passage.show',
  id: 'p1',
  title: 'Romans 8',
  slides: words('p', 3),
  index: 0,
  at: 2000,
};
const live = (cueIndex = 0): LiveState => {
  const s = reduce(initialState(), { k: 'goLive', resolved });
  const cues = s.cues.map((c) => ({ ...c, ...(c.index < 2 ? { clicks: 2 } : { advanceMs: 5000 }) }));
  return reduce({ ...s, cues }, { k: 'go', cueIndex, at: 1000 });
};
const part = (s: LiveState) => s.passage?.index;
const press = (s: LiveState, id: Parameters<typeof actionToEvent>[1]['id']) =>
  reduce(s, actionToEvent(s, { id }, 3000)!);

describe('a passage', () => {
  it('is over the slide, which is as it was when it goes', () => {
    const was = { ...live(), step: { n: 1, at: 1500 } };
    const s = reduce(was, up);
    expect(checkInvariants(s)).toEqual([]);
    expect(isLiveStateShape(s)).toBe(true);
    expect([s.live, s.armed, s.step, s.layers]).toEqual([was.live, was.armed, was.step, was.layers]);
    expect(passageView(s).layers.slide.content).toMatchObject({ slideId: 'p-0', presentationId: 'p1' });
    const back = reduce(s, { k: 'passage.end', at: 3000 });
    expect(back.passage).toBeUndefined();
    expect([back.live, back.step, back.layers.slide.content]).toEqual([
      was.live,
      was.step,
      was.layers.slide.content,
    ]);
    // It comes in again, as any change does.
    expect(back.layers.slide.at).toBe(3000);
    expect(passageView(back)).toBe(back);
  });

  it('is turned by Next, Previous and GO, and stays at its ends', () => {
    let s = reduce(live(), up);
    expect(part(press(s, 'prev'))).toBe(0);
    s = press(press(s, 'next'), 'go');
    expect([part(s), part(press(s, 'next')), part(press(s, 'prev'))]).toEqual([2, 2, 1]);
    expect(s.live).toBe(0);
    expect(part(reduce(s, { k: 'passage.part', index: 99, at: 1 }))).toBe(2);
  });

  it('goes with a slide somebody goes to, also by GO to one that was picked', () => {
    const s = reduce(live(), up);
    expect(reduce(s, { k: 'go', cueIndex: 1, at: 3000 }).passage).toBeUndefined();
    const item = press(s, 'nextItem');
    expect([item.live, item.passage]).toEqual([2, undefined]);
    const picked = press(reduce(s, { k: 'select', cueIndex: 3 }), 'go');
    expect([picked.live, picked.passage]).toEqual([3, undefined]);
  });

  it('stays while a slide under it goes on by itself', () => {
    const s = reduce(live(2), up);
    const turn = autoAdvance(s)!;
    const on = reduce(s, { k: 'go', cueIndex: turn.target, at: turn.dueAt });
    expect([on.live, part(on)]).toEqual([3, 0]);
  });

  it('leaves no words when they are blanked or cleared', () => {
    const s = reduce(live(), up);
    for (const id of ['clearSlide', 'toggleBlankText', 'clearAll'] as const) {
      const blank = press(s, id);
      expect([id, blank.passage, blank.layers.slide.content]).toEqual([id, undefined, null]);
    }
    // Over slides that are held blank it can be read, and then they are blank still.
    const held = reduce(press(live(), 'toggleBlankText'), up);
    expect(checkInvariants(held)).toEqual([]);
    const after = press(held, 'clearSlide');
    expect([after.blankText, after.passage]).toEqual([true, undefined]);
  });

  it('is seen over black and the logo, and needs a service', () => {
    const s = reduceAll(live(), [{ k: 'logo', at: 1 }, { k: 'blackout', on: true, at: 2 }, up]);
    expect([s.blackout, s.props.logo, s.black]).toEqual([undefined, false, false]);
    expect(reduce(initialState(), up).passage).toBeUndefined();
    expect(reduce(s, { k: 'endService', at: 3 }).passage).toBeUndefined();
    expect(actionToEvent(live(), { id: 'biblePassage' }, 1)).toBeNull();
    expect(press(s, 'biblePassage').passage).toBeUndefined();
  });

  it('is an event the hub takes, and a broken one is not', () => {
    for (const e of [up, { k: 'passage.part', index: 1, at: 1 }, { k: 'passage.end', at: 1 }]) {
      expect(LiveEventSchema.safeParse(e).success).toBe(true);
      expect(isLiveEventShape(e)).toBe(true);
    }
    expect(LiveEventSchema.safeParse({ ...up, slides: [] }).success).toBe(false);
    expect(isLiveEventShape({ ...up, slides: [null] })).toBe(false);
    const s = reduce(live(), up);
    expect(isLiveStateShape({ ...s, passage: { ...s.passage, index: 3 } })).toBe(false);
  });
});
