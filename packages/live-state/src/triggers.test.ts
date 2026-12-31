/** design/47: what sections, items and trigger rows do as they begin, and never do twice. */
import {
  DEFAULT_SERVICE_PARTS,
  DEFAULT_THEME,
  lightSteps,
  actionsOf,
  lyricSlide,
  type LiveEvent,
  type LiveState,
  type Media,
  type MidiPreset,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
  type ServicePart,
  type TriggerAction,
  withParts,
} from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkInvariants, initialState, lightsBehind, reduce } from './index.ts';

const MIN = 60_000;
const file = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const media = (id: string, kind: Media['kind']): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind,
  original: file,
  delivery: file,
  state: 'ready',
  loop: false,
  isBackground: false,
  durationMs: 60_000,
});
const deck = (id: string, n: number, bg?: string): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'slides',
  meta: { tags: [] },
  ...(bg ? { backgroundMediaId: bg } : {}),
  sections: [
    {
      id: `${id}-s`,
      label: 'S',
      short: 'S',
      slides: Array.from({ length: n }, (_, i) => ({
        ...lyricSlide(`${id}-${i}`, DEFAULT_THEME),
        id: `${id}-${i}`,
      })),
    },
  ],
  arrangements: [],
  archived: false,
});
const note = (id: string, number: number) => ({
  id,
  channel: 1,
  type: 'noteOn' as const,
  number,
  value: 127,
});
const presets: MidiPreset[] = [
  { id: 'next', name: 'Next scene', cues: [note('n', 72)], step: 'next' },
  { id: 'prev', name: 'Previous scene', cues: [note('p', 84)], step: 'prev' },
  { id: 'warm', name: 'Warm', cues: [note('w', 10)] },
  { id: 'cool', name: 'Cool', cues: [note('c', 11)] },
];
const PARTS: ServicePart[] = DEFAULT_SERVICE_PARTS.map((p) => ({
  ...p,
  ...(p.kind === 'before' || p.kind === 'after' ? { musicId: 'songs' } : { presetId: 'next' }),
  ...(p.kind === 'worship' ? { minutes: 20, stageLookId: 'look-worship' } : {}),
  ...(p.kind === 'sermon' ? { minutes: 35, stageLookId: 'look-sermon', presetId: 'warm' } : {}),
}));
const H = (id: string, kind?: string, over: object = {}): PlaylistItem => ({
  id,
  kind: 'header',
  title: id,
  ...(kind ? { part: { typeId: `part-${kind}`, ...over } } : {}),
});
const P = (id: string, over: object = {}): PlaylistItem => ({
  id,
  kind: 'presentation',
  presentationId: 'plain',
  ...over,
});
const T = (id: string, ...actions: TriggerAction[]): PlaylistItem => ({
  id,
  kind: 'trigger',
  title: id,
  actions,
});

let manifest = 0;
function resolved(items: PlaylistItem[], serviceTime?: string): ResolvedPlaylist {
  const playlist = withParts(
    {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items,
      ...(serviceTime ? { serviceTime } : {}),
      music: [{ id: 'songs', name: 'Songs', songs: [{ id: 's1', mediaId: 'song' }] }],
    },
    PARTS,
  );
  return {
    playlist,
    presentations: { plain: deck('plain', 2), lit: deck('lit', 2, 'bg') },
    media: {
      bg: media('bg', 'image'),
      bg2: media('bg2', 'image'),
      song: media('song', 'audio'),
      vid: media('vid', 'video'),
    },
    fonts: [],
    looks: [],
    midiPresets: presets,
    files: [],
    manifestId: `m${++manifest}`,
  };
}
const start = (items: PlaylistItem[], serviceTime?: string) =>
  reduce(initialState(), { k: 'goLive', resolved: resolved(items, serviceTime) });
/** Every preset sent on the way, in order, as the Booth window finds them: each run once, by its number. */
function walk(s: LiveState, ...events: LiveEvent[]): { s: LiveState; sent: string[] } {
  const sent: string[] = [];
  for (const e of events) {
    const next = reduce(s, e);
    const was = s.ran?.n ?? 0;
    for (const r of Object.values(next.ran?.by ?? {})
      .filter((x) => x.n > was)
      .sort((a, b) => a.n - b.n))
      sent.push(...r.presets);
    expect(checkInvariants(next)).toEqual([]);
    s = next;
  }
  return { s, sent };
}
const cueOf = (s: LiveState, itemId: string, n = 0) => s.cues.filter((c) => c.itemId === itemId)[n]!.index;
const go = (s: LiveState, itemId: string, at = MIN, n = 0): LiveEvent => ({
  k: 'go',
  cueIndex: cueOf(s, itemId, n),
  at,
});
const next = (at = MIN): LiveEvent => ({ k: 'next', at });
const prev = (at = MIN): LiveEvent => ({ k: 'prev', at });

describe('a section begins', () => {
  const items = [H('hw', 'worship'), P('a'), P('b'), H('hs', 'sermon'), P('c')];

  it('with whichever item comes first, also in its middle', () => {
    for (const first of ['a', 'b']) {
      const s0 = start(items);
      const { s, sent } = walk(s0, go(s0, first, 5 * MIN, 1));
      expect(sent).toEqual(['next']);
      expect(s.stageLook).toBe('look-worship');
      expect(s.stageTimer).toMatchObject({
        itemId: 'hw',
        lengthMs: 20 * MIN,
        running: true,
        startedAt: 5 * MIN,
      });
      expect(s.ran?.by.hw).toMatchObject({ at: 5 * MIN });
    }
  });

  it('once: moving inside it runs nothing', () => {
    const s0 = start(items);
    const { s, sent } = walk(s0, next(1), next(2), next(3), next(4), prev(5), prev(6));
    expect(sent).toEqual(['next']);
    expect(s.ran?.n).toBe(1);
    expect(s.stageTimer?.startedAt).toBe(1);
  });

  it('come back to: the layout and a preset that names a look are set again, a scene is not', () => {
    const s0 = start(items);
    const one = walk(s0, go(s0, 'a', 1), go(s0, 'c', 2));
    expect(one.sent).toEqual(['next', 'warm']);
    expect(one.s.stageLook).toBe('look-sermon');
    const back = walk(one.s, prev(3 * MIN));
    expect(back.sent).toEqual([]);
    expect(back.s.stageLook).toBe('look-worship');
    // The time of the first timer, which counted on.
    expect(back.s.stageTimer).toMatchObject({ itemId: 'hw', startedAt: 1 });
    expect(back.s.ran?.by.hw?.at).toBe(1);
    const again = walk(back.s, next(4 * MIN));
    expect(again.sent).toEqual(['warm']);
    expect(again.s.stageTimer).toMatchObject({ itemId: 'hs', startedAt: 2 });
  });

  it('does nothing where the header has no section, or one that was deleted', () => {
    const s0 = start([H('h'), P('a'), H('x', 'gone'), P('b')]);
    const { s, sent } = walk(s0, next(), go(s0, 'b'));
    expect(sent).toEqual([]);
    expect(s.ran).toMatchObject({ n: 0, by: {} });
  });

  it('what is different in this playlist counts, and null is none of it', () => {
    const s0 = start([H('hw', 'worship', { minutes: 10, stageLookId: null, presetId: 'cool' }), P('a')]);
    const { s, sent } = walk(s0, next());
    expect(sent).toEqual(['cool']);
    expect(s.stageTimer?.lengthMs).toBe(10 * MIN);
    expect(s).not.toHaveProperty('stageLook');
  });

  it('two sections of one type each run', () => {
    const s0 = start([H('h1', 'worship'), P('a'), H('h2', 'worship', { minutes: 10 }), P('b')]);
    const { s, sent } = walk(s0, go(s0, 'a', 1), go(s0, 'b', 2));
    expect(sent).toEqual(['next', 'next']);
    expect(s.stageTimer).toMatchObject({ itemId: 'h2', lengthMs: 10 * MIN, startedAt: 2 });
  });

  it('everything is new when the service goes live again', () => {
    const s0 = start(items);
    const one = walk(s0, next());
    const s1 = reduce(one.s, { k: 'goLive', resolved: resolved(items) });
    expect(s1).not.toHaveProperty('stageLook');
    expect(s1.ran).toEqual({ since: s1.seq, n: 0, steps: 0, by: {} });
    expect(walk(s1, next()).sent).toEqual(['next']);
    const ended = reduce(one.s, { k: 'endService', at: 9 });
    expect(ended).not.toHaveProperty('ran');
    expect(ended).not.toHaveProperty('stageLook');
  });
});

describe('what the kinds do by themselves', () => {
  it('Announcements clears the background that ran before, and not the one its first slide brings', () => {
    const lit = P('l', { presentationId: 'lit' });
    const kept = P('k', { keepBackground: true });
    let s = start([lit, H('ha', 'announcements'), kept]);
    s = walk(s, next(), go(s, 'k')).s;
    expect(s.layers.background.content).toBeNull();
    let t = start([lit, H('ha', 'announcements'), P('l2', { presentationId: 'lit' })]);
    t = walk(t, next(1)).s;
    const { at } = t.layers.background;
    t = walk(t, go(t, 'l2', 9)).s;
    expect(t.layers.background).toMatchObject({ content: { mediaId: 'bg' }, at });
  });

  it('Pre-service counts down to the service over all its items, and Worship ends it, the music and the messages', () => {
    const s0 = start([H('hb', 'before'), P('a'), T('t'), P('b'), H('hw', 'worship'), P('c')], '10:00');
    let { s } = walk(s0, next(1));
    expect(s.props.countdownTimerId).toBe('hb-timer');
    expect(s.timers['hb-timer']?.spec).toEqual({ kind: 'countdownTo', timeOfDay: '10:00' });
    expect(s.audio.content).toMatchObject({ list: 'songs', state: 'playing' });
    s = walk(s, { k: 'message.send', id: 'm', text: 'Soon', at: 2 }, go(s, 't', 3), go(s, 'b', 4)).s;
    expect(s.props.countdownTimerId).toBe('hb-timer');
    expect(s.audio.content).toMatchObject({ list: 'songs', startedAt: 1 });
    s = walk(s, go(s, 'c', 5)).s;
    expect(s.props.countdownTimerId).toBeUndefined();
    expect(s.audio.content).toBeNull();
    expect(s.messages).toEqual([]);
    // Back: the countdown is there again, the music is not.
    s = walk(s, go(s, 'b', 6)).s;
    expect(s.props.countdownTimerId).toBe('hb-timer');
    expect(s.timers['hb-timer']?.startedAt).toBe(1);
    expect(s.audio.content).toBeNull();
  });

  it('a loop with a countdown and music of its own keeps to them', () => {
    const loop: PlaylistItem = {
      id: 'loop',
      kind: 'loop',
      defaultSlideMs: 5000,
      entries: [{ id: 'e', kind: 'presentation', presentationId: 'plain' }],
      countdownTimer: { kind: 'countdownTo', timeOfDay: '09:30' },
      musicId: 'songs',
    };
    const s0 = start([H('hb', 'before'), loop], '10:00');
    expect(actionsOf(s0.resolved!.playlist.items[0])).toEqual([]);
  });

  it('a section countdown stays as a loop in it is left', () => {
    const loop: PlaylistItem = {
      id: 'loop',
      kind: 'loop',
      defaultSlideMs: 5000,
      entries: [{ id: 'e', kind: 'presentation', presentationId: 'plain' }],
    };
    const s0 = start([H('hb', 'before'), loop, P('b')], '10:00');
    expect(walk(s0, next(), go(s0, 'b')).s.props.countdownTimerId).toBe('hb-timer');
  });

  it('an item with a stage timer of its own takes over from its section', () => {
    const s0 = start([H('hw', 'worship'), P('a', { stageTimer: { lengthMs: 5 * MIN } }), P('b')]);
    const { s } = walk(s0, next(1));
    expect(s.stageTimer).toMatchObject({ itemId: 'a', lengthMs: 5 * MIN });
    expect(s.stageTimers?.hw).toMatchObject({ lengthMs: 20 * MIN, startedAt: 1 });
  });
});

describe('a trigger row and the trigger of an item', () => {
  const lit = P('l', { presentationId: 'lit' });

  it('leaves the screens, the music and the running countdown as they are', () => {
    const s0 = start([
      P('c', { presentationId: 'lit', countdownTimer: { kind: 'countdownFor', lengthMs: MIN } }),
      T('t', { do: 'lights', presetId: 'warm' }),
      P('b'),
    ]);
    const a = walk(s0, next(1)).s;
    const { s, sent } = walk(a, go(a, 't', 2));
    expect(sent).toEqual(['warm']);
    expect(s.layers).toEqual(a.layers);
    expect(s.props).toEqual(a.props);
    // The countdown of the item before it goes with what comes next, as it would without the row.
    expect(walk(s, next(3)).s.props.countdownTimerId).toBeUndefined();
  });

  it('clears, covers and shows the logo when it says so', () => {
    const s0 = start([
      lit,
      T('t1', { do: 'clear', what: 'background' }),
      T('t2', { do: 'clear', what: 'words' }),
      T('t3', { do: 'screen', what: 'logo' }),
      T('t4', { do: 'screen', what: 'black' }),
      T('t5', { do: 'clear', what: 'all' }),
      P('z'),
    ]);
    let { s } = walk(s0, next(1), go(s0, 't1', 2));
    expect(s.layers.background.content).toBeNull();
    expect(s.layers.slide.content).not.toBeNull();
    s = walk(s, next()).s;
    expect(s.layers.slide.content).toBeNull();
    s = walk(s, next()).s;
    expect(s.props.logo).toBe(true);
    s = walk(s, next()).s;
    expect(s.blackout).toBe(true);
    s = walk(s, next()).s;
    expect(s).toMatchObject({ black: true });
    s = walk(s, next()).s;
    expect(s).toMatchObject({ black: false, props: { logo: false } });
    expect(s.blackout).toBeFalsy();
  });

  it('starts its music and its timers once', () => {
    const s0 = start([
      P('a'),
      T(
        't',
        { do: 'music', play: 'songs' },
        { do: 'stageTimer', lengthMs: 5 * MIN },
        { do: 'countdown', timer: { kind: 'countdownFor', lengthMs: 9 * MIN } },
      ),
      P('b'),
    ]);
    let { s } = walk(s0, next(1), go(s0, 't', 2));
    expect(s.stageTimer).toMatchObject({ itemId: 't', startedAt: 2 });
    expect(s.audio.content?.list).toBe('songs');
    s = walk(s, next(3), { k: 'audio.stop', at: 4 }, go(s, 't', 5)).s;
    expect(s.audio.content).toBeNull();
    expect(s.stageTimer?.startedAt).toBe(2);
    expect(s.timers['t-timer']?.startedAt).toBe(2);
    expect(s.props.countdownTimerId).toBe('t-timer');
  });

  it('of an item comes after its section, and wins', () => {
    const s0 = start([
      H('hw', 'worship'),
      P('a', {
        trigger: [
          { do: 'stageLook', lookId: 'own' },
          { do: 'lights', presetId: 'cool' },
        ],
      }),
    ]);
    const { s, sent } = walk(s0, next());
    expect(sent).toEqual(['next', 'cool']);
    expect(s.stageLook).toBe('own');
  });

  it('music that a loop carries on goes past it', () => {
    const loop: PlaylistItem = {
      id: 'loop',
      kind: 'loop',
      defaultSlideMs: 5000,
      entries: [{ id: 'e', kind: 'presentation', presentationId: 'plain' }],
      audioMediaId: 'song',
      musicCarries: true,
    };
    const s0 = start([loop, T('t'), P('a'), P('b')]);
    let { s } = walk(s0, next(1), go(s0, 't', 2));
    expect(s.audio.content?.mediaId).toBe('song');
    s = walk(s, go(s, 'a', 3)).s;
    expect(s.audio.content?.mediaId).toBe('song');
    expect(walk(s, go(s, 'b', 4)).s.audio.content).toBeNull();
  });
});

describe('run by hand', () => {
  const items = [P('z'), H('hw', 'worship'), P('a')];

  it('before the section begins: it does not do it again as it does', () => {
    const s0 = start(items);
    const { s, sent } = walk(s0, next(1), { k: 'trigger.run', itemId: 'hw', at: 2 }, go(s0, 'a', 3));
    expect(sent).toEqual(['next']);
    expect(s.stageTimer).toMatchObject({ itemId: 'hw', startedAt: 2 });
    expect(lightsBehind(s)).toBe(0);
  });

  it('again: all of it, with the timer from its whole length', () => {
    const s0 = start(items);
    const { s, sent } = walk(s0, go(s0, 'a', 1), { k: 'trigger.run', itemId: 'hw', at: 9 });
    expect(sent).toEqual(['next', 'next']);
    expect(s.stageTimer?.startedAt).toBe(9);
    expect(s.ran?.by.hw?.at).toBe(9);
    expect(lightsBehind(s)).toBe(-1);
  });

  it('of something that has none, or without a service: nothing', () => {
    const s0 = start(items);
    expect(walk(s0, { k: 'trigger.run', itemId: 'z', at: 1 }).s.ran?.n).toBe(0);
    expect(reduce(initialState(), { k: 'trigger.run', itemId: 'hw', at: 1 }).mode).toBe('idle');
  });
});

describe('lights that only know next', () => {
  const items = [H('h1', 'worship'), P('a'), H('h2', 'announcements'), P('b'), H('h3', 'worship'), P('c')];

  it('says how many scenes were jumped over, and makes up for them', () => {
    const s0 = start(items);
    const jumped = walk(s0, go(s0, 'a'), go(s0, 'c'));
    expect(jumped.sent).toEqual(['next', 'next']);
    expect(lightsBehind(jumped.s)).toBe(1);
    const made = walk(jumped.s, { k: 'lights.step', by: 1, at: 5 });
    expect(made.sent).toEqual(['next']);
    expect(lightsBehind(made.s)).toBe(0);
  });

  it('a section without an item, or with all of them skipped, still has its scene', () => {
    const s0 = start([
      H('h1', 'worship'),
      P('a'),
      H('h2', 'announcements'),
      H('h4', 'announcements'),
      P('x', { skipped: true }),
      H('h3', 'worship'),
      P('c'),
    ]);
    const { s } = walk(s0, go(s0, 'a'), go(s0, 'c'));
    expect(lightsBehind(s)).toBe(2);
  });

  it('gone back they are ahead; Previous takes them along, and forward again nothing is sent twice', () => {
    const s0 = start(items);
    const back = walk(s0, go(s0, 'a'), go(s0, 'b'), go(s0, 'a'));
    expect(back.sent).toEqual(['next', 'next']);
    expect(lightsBehind(back.s)).toBe(-1);
    const forth = walk(back.s, go(s0, 'b'));
    expect(forth.sent).toEqual([]);
    expect(lightsBehind(forth.s)).toBe(0);
    const taken = walk(back.s, { k: 'lights.step', by: -1, at: 5 });
    expect(taken.sent).toEqual(['prev']);
    expect(lightsBehind(taken.s)).toBe(0);
  });

  it('somebody says that they are right', () => {
    const s0 = start(items);
    const { s, sent } = walk(s0, go(s0, 'c'), { k: 'lights.step', by: 0, at: 5 });
    expect(sent).toEqual(['next']);
    expect(lightsBehind(s)).toBe(0);
  });

  it('after a rehearsal the service runs its sections anew, and the lights are known to be ahead', () => {
    const s0 = start(items);
    const r = walk(s0, { k: 'rehearse', on: true, at: 1 }, go(s0, 'a'), go(s0, 'b'), go(s0, 'a'), {
      k: 'rehearse',
      on: false,
      at: 2,
    });
    expect(lightsBehind(r.s)).toBe(-1);
    const { sent } = walk(r.s, go(s0, 'b'));
    expect(sent).toEqual(['next']);
  });
});

describe('Update show', () => {
  it('keeps what ran, and a section that gets minutes starts them', () => {
    const s0 = start([H('hw', 'worship', { minutes: null }), P('a'), P('b')]);
    let { s } = walk(s0, next(1));
    const { n } = s.ran!;
    s = reduce(s, {
      k: 'goLive',
      keep: true,
      at: 7,
      resolved: resolved([H('hw', 'worship', { minutes: 15 }), P('a'), P('b')]),
    });
    expect(s.ran?.n).toBe(n);
    expect(s.stageTimer).toMatchObject({ itemId: 'hw', lengthMs: 15 * MIN, startedAt: 7 });
  });

  it('a heading put in above what is live does not run until its section is entered', () => {
    const s0 = start([P('a'), P('b')]);
    let { s } = walk(s0, next(1));
    s = reduce(s, {
      k: 'goLive',
      keep: true,
      at: 2,
      resolved: resolved([H('hw', 'worship'), P('a'), P('b')]),
    });
    const { s: t, sent } = walk(s, go(s, 'b', 3));
    expect(sent).toEqual([]);
    expect(t).not.toHaveProperty('stageTimer');
    expect(walk(t, { k: 'trigger.run', itemId: 'hw', at: 4 }).sent).toEqual(['next']);
  });
});

/** Any playlist, and any way through it. */
describe('whatever the way', () => {
  const action = fc.constantFrom<TriggerAction>(
    { do: 'lights', presetId: 'next' },
    { do: 'lights', presetId: 'warm' },
    { do: 'lights', presetId: 'gone' },
    { do: 'stageLook', lookId: 'x' },
    { do: 'music', play: 'songs' },
    { do: 'music' },
    { do: 'clear', what: 'background' },
    { do: 'clear', what: 'all' },
    { do: 'stageTimer', lengthMs: MIN },
    { do: 'countdown', timer: { kind: 'countdownFor', lengthMs: MIN } },
    { do: 'screen', what: 'black' },
  );
  const item = fc.oneof(
    fc
      .constantFrom('before', 'worship', 'announcements', 'sermon', 'after', undefined)
      .map((k) => (i: number) => H(`i${i}`, k)),
    fc.record({ skipped: fc.boolean(), lit: fc.boolean(), keepBackground: fc.boolean() }).map(
      ({ lit, ...o }) =>
        (i: number) =>
          P(`i${i}`, { ...o, presentationId: lit ? 'lit' : 'plain' }),
    ),
    fc.array(action, { maxLength: 4 }).map((a) => (i: number) => T(`i${i}`, ...a)),
    fc.constant((i: number): PlaylistItem => ({ id: `i${i}`, kind: 'media', mediaId: 'vid' })),
  );
  const step = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom('next', 'prev', 'nextItem', 'prevItem') },
    { weight: 2, arbitrary: fc.nat(60) },
  );

  it('no scene is sent twice for a section or a trigger, and none on the way back', () => {
    fc.assert(
      fc.property(
        fc.array(item, { minLength: 1, maxLength: 14 }),
        fc.array(step, { maxLength: 40 }),
        (makers, steps) => {
          let s = start(
            makers.map((m, i) => m(i)),
            '10:00',
          );
          const moved = new Map<string, number>();
          let due = 0;
          for (const [i, x] of steps.entries()) {
            if (typeof x === 'number' && !s.cues.length) continue;
            const e: LiveEvent =
              typeof x === 'number'
                ? { k: 'go', cueIndex: x % s.cues.length, at: i + 1 }
                : { k: x as 'next', at: i + 1 };
            const now = reduce(s, e);
            expect(checkInvariants(now)).toEqual([]);
            for (const [id, r] of Object.entries(now.ran!.by)) {
              if (r.n <= s.ran!.n) continue;
              const steps = lightSteps(
                r.presets.map((presetId) => ({ do: 'lights', presetId })),
                presets,
              );
              const all = lightSteps(
                actionsOf(now.resolved!.playlist.items.find((it) => it.id === id)),
                presets,
              );
              moved.set(id, (moved.get(id) ?? 0) + steps);
              expect(moved.get(id)).toBe(all);
              due += steps;
            }
            expect(now.ran!.steps).toBe(due);
            // At most the section and the item.
            expect(now.ran!.n - s.ran!.n).toBeLessThanOrEqual(2);
            s = now;
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it('in order from the first to the last cue, the lights are never behind but by sections nobody enters', () => {
    fc.assert(
      fc.property(fc.array(item, { minLength: 1, maxLength: 14 }), (makers) => {
        const list = makers.map((m, i) => m(i));
        let s = start(list);
        for (let i = 0; i < s.cues.length; i++) {
          s = reduce(s, { k: 'next', at: i + 1 });
          const { items } = s.resolved!.playlist;
          const live = s.live === undefined ? -1 : s.cues[s.live]!.itemIndex;
          const empty = items.filter((it, k) => {
            if (it.kind !== 'header' || k > live) return false;
            const rest = items.slice(k + 1);
            const end = rest.findIndex((x) => x.kind === 'header');
            return !rest.slice(0, end < 0 ? undefined : end).some((x) => !x.skipped);
          });
          expect(lightsBehind(s)).toBe(
            live < 0 ? 0 : empty.reduce((n, it) => n + lightSteps(actionsOf(it), presets), 0),
          );
        }
      }),
      { numRuns: 200 },
    );
  });
});
