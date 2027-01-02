import { join } from 'node:path';
import {
  DEFAULT_GENERAL,
  DEFAULT_THEME,
  type LiveCommand,
  type LiveEvent,
  type LiveState,
  lyricSlide,
  type Media,
  type Playlist,
  type Presentation,
  resolvePlaylist,
  type TextObject,
} from '@ordo/domain';
import { checkInvariants } from '@ordo/live-state';
import fc from 'fast-check';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveCore } from '../../operator/src/lib/liveCore.ts';
import { openLiveDb } from '../src/db.ts';
import { type GoLiveInputs, LiveRejection, type LiveSource } from '../src/livesource.ts';
import { LiveService } from '../src/live.ts';
import { tempDir } from './helpers.ts';

/*
 * One service, run by the hub and by Booth without it (design/42 step 0): the same commands at the same times, by the
 * people and screens that send them, give the same state after each. The rules both follow are `@ordo/live-core`; what
 * differs is listed in KNOWN with its reason. The list only gets shorter: a new difference fails here.
 */

/** Differences that are there and are meant to go. None is left. */
const KNOWN: readonly string[] = [];

const deck = (id: string, words: string[], kind: Presentation['kind'] = 'song'): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind,
  meta: { tags: [] },
  sections: [
    {
      id: `${id}-s`,
      label: 'V1',
      short: 'V1',
      slides: words.map((w, i) => {
        const sl = lyricSlide(w, DEFAULT_THEME);
        return { ...sl, id: `${id}-${i}`, objects: [{ ...(sl.objects[0] as TextObject), id: 't' }] };
      }),
    },
  ],
  arrangements: [],
  archived: false,
});
const clip = (id: string, durationMs: number): Media => {
  const hash = id.padEnd(64, '0');
  const file = { hash, bytes: 10, mime: 'video/mp4', path: `media/${hash}` };
  return {
    id,
    rev: 1,
    name: id,
    tags: [],
    kind: 'video',
    original: file,
    delivery: file,
    state: 'ready',
    durationMs,
    loop: false,
    isBackground: false,
  } as Media;
};
const DECKS = [
  deck('song', ['one', 'two', 'three']),
  deck('news', ['a', 'b'], 'slides'),
  deck('last', ['z']),
];
const song = (id: string, ms: number) => ({ ...clip(id, ms), kind: 'audio' }) as Media;
const MEDIA = [clip('film', 5000), clip('ad', 700), song('carol', 900), song('hymn', 1500)];
const PLAYLIST = {
  id: 'pl',
  rev: 1,
  name: 'Sunday',
  items: [
    { id: 'i-song', kind: 'presentation', presentationId: 'song' },
    {
      id: 'i-loop',
      kind: 'loop',
      defaultSlideMs: 1000,
      musicId: 'quiet',
      music: {
        id: 'quiet',
        name: 'Quiet',
        songs: [
          { id: 's1', mediaId: 'carol' },
          { id: 's2', mediaId: 'hymn' },
        ],
      },
      entries: [
        { id: 'e-news', kind: 'presentation', presentationId: 'news' },
        { id: 'e-ad', kind: 'media', mediaId: 'ad' },
      ],
    },
    { id: 'i-film', kind: 'media', mediaId: 'film' },
    { id: 'i-last', kind: 'presentation', presentationId: 'last' },
  ],
} as unknown as Playlist;
const inputs = (): GoLiveInputs =>
  ({
    playlist: PLAYLIST,
    presentation: (id: string) => DECKS.find((d) => d.id === id),
    media: (id: string) => MEDIA.find((m) => m.id === id),
    file: () => undefined,
    fonts: () => [],
    looks: [],
    general: DEFAULT_GENERAL,
    themes: [],
    midiPresets: [],
  }) as unknown as GoLiveInputs;

/** A command by whoever runs the service, or a screen's report. */
type Sent = { by: 'operate' | 'sound' | 'other'; event: LiveCommand; id: string };
type Runner = { send(s: Sent): void; state(): LiveState; stop(): void };
const T0 = 1_800_000_000_000;

function hub(): Runner {
  const source: LiveSource = {
    goLiveInputs: () => inputs(),
    settings: () =>
      ({
        outputs: [{ id: 'sound', audioMaster: true, kind: 'main' }],
        surfaces: { messagePresets: [] },
      }) as never,
  };
  const live = new LiveService(openLiveDb(join(tempDir(), 'live.db')), source, pino({ level: 'silent' }), {
    snapshotIntervalMs: 60_000,
  });
  // The socket's list of ids it has taken (ws.ts).
  const taken = new Set<string>();
  return {
    send({ by, event, id }) {
      if (taken.has(id)) return;
      try {
        live.submit(event, by === 'operate' ? { role: 'operate', id } : { role: 'output', outputId: by, id });
        taken.add(id);
      } catch (e) {
        if (!(e instanceof LiveRejection)) throw e;
      }
    },
    state: () => live.state,
    stop: () => live.stop(),
  };
}

function booth(): Runner {
  const nothing = () => undefined;
  const core = new LiveCore({
    sendHub: () => false,
    fallback: { activate: nothing, deactivate: nothing, broadcastDelta: nothing },
    setClockFallback: nothing,
    newId: () => 'made-here',
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
    onChange: nothing,
    onNotice: nothing,
    resolveLocal: (id) => resolvePlaylist(inputs(), id, { digest: () => 'x', warn: nothing }),
    audioMaster: () => 'sound',
  });
  return {
    send({ by, event, id }) {
      if (by !== 'operate') core.externalEvent(event as LiveEvent, by, id);
      else core.submit(event, id, { local: event.k === 'goLive' });
    },
    state: () => core.view,
    stop: () => core.dispose(),
  };
}

/** What the screens go by. The two copies are resolved by the same function, and named by their own digests. */
const shown = (s: LiveState) => {
  const { resolved, ...rest } = s;
  return {
    ...rest,
    playlist: resolved?.playlist,
    decks: resolved?.presentations,
    media: resolved && Object.keys(resolved.media),
  };
};

type Step = { after: number } & Sent;
function play(steps: readonly Step[], settleMs = 0): void {
  const [h, b] = [hub(), booth()];
  try {
    const same = (what: string) => {
      expect(shown(b.state()), what).toEqual(shown(h.state()));
      expect(checkInvariants(h.state()), what).toEqual([]);
    };
    for (const [i, s] of steps.entries()) {
      vi.advanceTimersByTime(s.after);
      same(`${s.after} ms on, before step ${i} (${s.event.k})`);
      h.send(s);
      b.send(s);
      same(`after step ${i} (${s.event.k} by ${s.by})`);
    }
    vi.advanceTimersByTime(settleMs);
    same('at the end');
  } finally {
    h.stop();
    b.stop();
  }
}

let n = 0;
const op = (after: number, event: LiveCommand, id = `c${++n}`): Step => ({ after, by: 'operate', event, id });
const GO_LIVE: LiveCommand = { k: 'goLive', playlistId: 'pl' };
const at = (off = 33) => Date.now() + off;
/** The command with its time taken when it is sent. */
const timed = (after: number, make: (now: number) => LiveCommand, base: { t: number }, off = 33): Step => {
  base.t += after;
  return op(after, make(base.t + off));
};

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a service run by the hub and by Booth', () => {
  it('has no known differences left', () => {
    expect(KNOWN).toEqual([]);
  });

  it('is the same through songs, blanks, messages, timers and fixes', () => {
    const t = { t: Date.now() };
    play([
      op(0, GO_LIVE),
      timed(100, (at) => ({ k: 'next', at }), t),
      timed(900, (at) => ({ k: 'go', cueIndex: 1, at }), t),
      op(0, { k: 'slide.editText', presentationId: 'song', slideId: 'song-1', objectId: 't', text: 'won' }),
      timed(500, (at) => ({ k: 'blankText', at }), t),
      timed(500, (at) => ({ k: 'blackout', on: true, at }), t),
      timed(500, (at) => ({ k: 'blackout', on: false, at }), t),
      timed(500, (at) => ({ k: 'prev', at }), t),
      op(0, { k: 'item.skip', itemId: 'i-last', skipped: true }),
      op(0, { k: 'item.hideSlides', itemId: 'i-song', hiddenSlides: ['song-2'] }),
      timed(10, (at) => ({ k: 'message.send', id: 'm', text: 'Move your car', ttlMs: 5000, at }), t),
      timed(
        10,
        (at) => ({ k: 'timer.start', timerId: 'talk', spec: { kind: 'countdownFor', lengthMs: 60_000 }, at }),
        t,
      ),
      timed(3000, (at) => ({ k: 'timer.stop', timerId: 'talk', at }), t),
      timed(10, (at) => ({ k: 'endService', at }), t),
    ]);
  });

  it('moves a loop on at the same moments, with a clip in it', () => {
    const t = { t: Date.now() };
    play(
      [
        op(0, GO_LIVE),
        timed(100, (at) => ({ k: 'go', cueIndex: 3, at }), t),
        op(7300, { k: 'select', cueIndex: 0 }),
      ],
      9000,
    );
  });

  it('goes on to the next song at the same moments, whoever says that one is over, and after a fade', () => {
    const t = { t: Date.now() };
    const steps = [
      op(0, GO_LIVE),
      timed(100, (at) => ({ k: 'go', cueIndex: 3, at }), t),
      timed(3000, (at) => ({ k: 'music.next', at }), t),
      timed(400, (at) => ({ k: 'clear', layer: 'audio', at }), t),
      timed(2500, (at) => ({ k: 'music.play', at }), t),
      timed(4000, (at) => ({ k: 'go', cueIndex: 0, at }), t),
      timed(500, (at) => ({ k: 'go', cueIndex: 3, at }), t),
    ];
    play(steps, 9000);
    // And it was music that was compared.
    const h = hub();
    vi.setSystemTime(T0);
    for (const s of steps.slice(0, 2)) h.send(s);
    const heard = new Set<string | undefined>();
    for (let i = 0; i < 80; i++) {
      heard.add(h.state().audio.content?.mediaId);
      vi.advanceTimersByTime(100);
    }
    expect([...heard]).toEqual(['carol', 'hymn']);
    h.stop();
  });

  it('corrects a time that is far off, and never applies a command twice', () => {
    const t = { t: Date.now() };
    const twice = timed(50, (at) => ({ k: 'next', at }), t);
    play([
      op(0, GO_LIVE),
      twice,
      { ...twice, after: 10 },
      timed(50, (at) => ({ k: 'next', at }), t, -60_000),
      timed(50, (at) => ({ k: 'next', at }), t, 60_000),
    ]);
  });

  it('takes the end of a clip from the screen that plays the sound, once, and not a stale one', () => {
    const film = 6;
    const t = { t: Date.now() };
    const ended = (by: Sent['by'], cueIndex: number, after = 0): Step => {
      t.t += after;
      return { after, by, id: `e${++n}`, event: { k: 'media.ended', cueIndex, at: t.t } as LiveCommand };
    };
    play([
      op(0, GO_LIVE),
      timed(10, (at) => ({ k: 'go', cueIndex: film, at }), t),
      ended('other', film, 5000),
      ended('sound', 0),
      ended('sound', film),
      ended('sound', film, 10),
      { after: 0, by: 'sound', id: 'x', event: { k: 'next', at: at() } },
    ]);
  });

  it('takes the end of a song that is told twice once, though the next one plays from the same cue', () => {
    const now = at();
    const ended: Step = {
      after: 0,
      by: 'sound',
      id: `e${++n}`,
      event: { k: 'audio.ended', cueIndex: 3, at: now },
    };
    const steps = [
      op(0, GO_LIVE),
      op(0, { k: 'go', cueIndex: 6, at: now }),
      // Back from the film into the loop, whose music begins.
      op(0, { k: 'prev', at: now }),
      ended,
      ended,
    ];
    play(steps);
    // The song after the first, and not the one after that.
    const b = booth();
    for (const s of steps) b.send(s);
    expect(b.state().audio.content).toMatchObject({ mediaId: 'hymn', song: 1 });
    b.stop();
  });

  it('is the same for any commands, at any time', () => {
    const cues = 9;
    const time = fc.oneof(
      { weight: 8, arbitrary: fc.constant(33) },
      fc.integer({ min: -120_000, max: 120_000 }),
    );
    const cue = fc.nat({ max: cues });
    type Make = (at: number) => LiveCommand;
    const command: fc.Arbitrary<Make> = fc.oneof(
      {
        weight: 5,
        arbitrary: fc.constantFrom<Make[]>(
          (at) => ({ k: 'next', at }),
          (at) => ({ k: 'prev', at }),
        ),
      },
      {
        weight: 5,
        arbitrary: cue.map(
          (cueIndex): Make =>
            (at) => ({ k: 'go', cueIndex, at }),
        ),
      },
      cue.map(
        (cueIndex): Make =>
          () => ({ k: 'select', cueIndex }),
      ),
      fc.constantFrom<Make[]>(
        (at) => ({ k: 'nextItem', at }),
        (at) => ({ k: 'prevItem', at }),
        (at) => ({ k: 'media.pause', at }),
        (at) => ({ k: 'media.play', at }),
        (at) => ({ k: 'media.restart', at }),
        (at) => ({ k: 'blankText', at }),
        (at) => ({ k: 'blackout', at }),
        (at) => ({ k: 'clear', layer: 'media', at }),
        (at) => ({ k: 'clear', layer: 'audio', at }),
        (at) => ({ k: 'music.next', at }),
        (at) => ({ k: 'music.play', at }),
        (at) => ({ k: 'endService', at }),
        () => GO_LIVE,
      ),
      fc.tuple(fc.constantFrom('i-song', 'i-loop', 'i-film', 'i-last'), fc.boolean()).map(
        ([itemId, skipped]): Make =>
          () => ({ k: 'item.skip', itemId, skipped }),
      ),
      cue.map(
        (cueIndex): Make =>
          (at) =>
            ({ k: 'media.ended', cueIndex, at }) as LiveCommand,
      ),
      cue.map(
        (cueIndex): Make =>
          (at) =>
            ({ k: 'audio.ended', cueIndex, at }) as LiveCommand,
      ),
    );
    const step = fc.record({
      after: fc.oneof(fc.nat({ max: 200 }), fc.nat({ max: 4000 })),
      make: command,
      off: time,
      from: fc.constantFrom<Sent['by'][]>('sound', 'other'),
      again: fc.integer({ min: 0, max: 9 }),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (list) => {
        vi.setSystemTime(T0);
        let t = Date.now();
        const steps: Step[] = [op(0, GO_LIVE)];
        for (const s of list) {
          t += s.after;
          const event = s.make(t + s.off);
          const last = steps.at(-1)!;
          if (s.again === 0) steps.push({ ...last, after: s.after });
          else if (['media.ended', 'audio.ended'].includes(event.k))
            steps.push({ after: s.after, by: s.from, id: `e${++n}`, event });
          else steps.push(op(s.after, event));
        }
        play(steps, 3000);
      }),
      { numRuns: 60 },
    );
  });
});
