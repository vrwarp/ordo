import {
  DEFAULT_THEME,
  type LiveEvent,
  type LiveState,
  lyricSlide,
  type Media,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
} from '@ordo/domain';
import { initialState, reduceAll } from '@ordo/live-state';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { castDrawings, castPlan, photoSizes } from '../src/lib/castFrame.ts';

/** What a TV is told of a show (design/46): the slide and its step, one clip at a time, and photos of the right size. */

const file = (hash: string) => ({ hash, bytes: 1, mime: 'x', path: hash });
const media = (id: string, kind: Media['kind'], extra: Partial<Media> = {}): Media =>
  ({
    id,
    rev: 1,
    name: id,
    tags: [],
    kind,
    original: file(`${id}-original`),
    delivery: file(`${id}-play`),
    state: 'ready',
    loop: false,
    isBackground: false,
    durationMs: 60_000,
    ...extra,
  }) as Media;
const all: Record<string, Media> = {
  clip: media('clip', 'video', { audio: { gainDb: -20 } } as Partial<Media>),
  moving: media('moving', 'video'),
  photo: media('photo', 'image'),
  song: media('song', 'audio'),
  five: media('five', 'image', {
    countdown: { v: 1, scene: 'tide', seed: 3, lengthMs: 300_000 },
  } as Partial<Media>),
  drawn: media('drawn', 'image', { generated: { v: 3 } } as unknown as Partial<Media>),
  ten: media('ten', 'image', {
    countdown: { v: 1, scene: 'moon', seed: 3, timeOfDay: '10:00' },
  } as Partial<Media>),
};
const words = (id: string): Slide => ({ ...lyricSlide(id, DEFAULT_THEME), id });
const text = (id: string) => ({ ...words(id).objects[0]!, id });
const video = {
  id: 'v',
  type: 'image',
  mediaId: 'clip',
  box: { x: 960, y: 540, w: 960, h: 540, rotation: 0 },
  fit: 'contain',
  opacity: 1,
  play: { mediaId: 'clip', start: 'auto', loop: false, muted: false },
};

function showOf(slides: Slide[], extra: Partial<Presentation> = {}): LiveState {
  const deck = {
    id: 'd',
    rev: 1,
    title: 'd',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'x', label: 'S', short: 'S', slides }],
    arrangements: [],
    archived: false,
    ...extra,
  };
  const resolved = {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'pl',
      items: [{ id: 'deck', kind: 'presentation', presentationId: 'd', clicks: true }],
    },
    presentations: { d: deck },
    media: all,
    fonts: [],
    manifestId: 'm',
  } as unknown as ResolvedPlaylist;
  return reduceAll(initialState(), [{ k: 'goLive', resolved }]);
}
const at = (s: LiveState, ...events: LiveEvent[]) => reduceAll(s, events);
const plan = (s: LiveState, now = 5000) => castPlan(s, (id) => all[id], now);
const ids = (s: Slide | undefined) => s?.objects.map((o) => o.id);

describe('castPlan', () => {
  it('is nothing before a slide is up', () => {
    expect(plan(showOf([words('a')]))).toBeUndefined();
  });

  it('says which slide of which version it is, and how it comes in', () => {
    const show = showOf([words('a')], { backgroundMediaId: 'photo' });
    const p = plan(at(show, { k: 'go', cueIndex: 0, at: 1000 }))!;
    expect(p.clip).toBeUndefined();
    expect(p).toMatchObject({
      deckId: 'd',
      rev: 1,
      slide: { id: 'a' },
      bg: 'photo',
      bare: false,
      plainer: false,
    });
    expect(p.move.kind).toBeDefined();
    expect(castDrawings(p)).toEqual({ under: { slide: p.slide, bg: 'photo' } });
    const hidden = { ...show.layers.slide, content: null };
    const s = at(show, { k: 'go', cueIndex: 0, at: 1000 });
    const bare = plan({ ...s, layers: { ...s.layers, slide: hidden } } as LiveState)!;
    expect(bare).toMatchObject({ bare: true, bg: 'photo' });
    expect(ids(castDrawings(bare).under.slide)).toEqual([]);
  });

  it('says where a build is, and since when', () => {
    const slide = {
      id: 'a',
      objects: [text('one'), text('two')],
      build: [
        { start: 'click', ms: 400, effect: 'fly', target: { objectId: 'one' } },
        { start: 'click', ms: 400, effect: 'fade', target: { objectId: 'two' } },
      ],
    } as unknown as Slide;
    const up = at(showOf([slide]), { k: 'go', cueIndex: 0, at: 1000 });
    expect(plan(up)!.step).toEqual({ n: 0, at: 1000 });
    const one = plan(at(up, { k: 'next', at: 3000 }))!;
    expect(one.step).toEqual({ n: 1, at: 3000 });
    expect(one.key).not.toBe(plan(up)!.key);
    // All of the slide goes to the TV; a picture the laptop draws is of the step.
    expect(ids(one.slide)).toEqual(['one', 'two']);
    expect(ids(castDrawings(one).under.slide)).toEqual(['one']);
    // Back: what was made is there, without playing again.
    const back = plan(at(up, { k: 'next', at: 3000 }, { k: 'next', at: 4000 }, { k: 'prev', at: 5000 }))!;
    expect(back.step).toEqual({ n: 1 });
  });

  it('has the TV count down itself, from when the countdown came up, under the words', () => {
    const show = at(showOf([words('a'), words('b')], { backgroundMediaId: 'five' }), {
      k: 'go',
      cueIndex: 0,
      at: 1000,
    });
    const p = plan(show, 61_000)!;
    expect(p.timer).toMatchObject({ scene: 'tide', seed: show.countdownTurn, total: 300_000, left: 240_000 });
    expect(p.clip).toBeUndefined();
    // Not a new thing to say each second; after zero it says how long ago that was.
    const later = plan(show, 311_000)!;
    expect(later.key).toBe(p.key);
    expect(later.timer!.left).toBe(-10_000);
    // The words are a picture of their own over it.
    const { under, over } = castDrawings(p);
    expect(ids(under.slide)).toEqual([]);
    expect(ids(over?.slide)).toEqual(ids(p.slide));
    // It goes on on the next slide.
    expect(plan(at(show, { k: 'next', at: 70_000 }), 71_000)!.timer!.key).toBe(p.timer!.key);
  });

  it('counts to a time of day where the venue is', () => {
    const nine = Date.UTC(2026, 0, 5, 8, 0);
    const show = at(showOf([words('a')], { backgroundMediaId: 'ten' }), { k: 'go', cueIndex: 0, at: nine });
    const inOslo = castPlan(show, (id) => all[id], nine + 60_000, 'Europe/Oslo')!;
    expect(inOslo.timer).toMatchObject({ total: 3_600_000, left: 3_540_000 });
  });

  it('plays a generated background as the video made of it, once there is one', () => {
    const show = at(showOf([words('a'), words('b')], { backgroundMediaId: 'drawn' }), {
      k: 'go',
      cueIndex: 0,
      at: 1000,
    });
    const still = plan(show, 5000)!;
    expect(still.clip).toBeUndefined();
    const of = (s: LiveState) =>
      castPlan(
        s,
        (id) => all[id],
        5000,
        'UTC',
        (m) => (m.id === 'drawn' ? 'made1234' : undefined),
      )!;
    const moving = of(show);
    expect(moving.key).not.toBe(still.key);
    // From its first picture on, which is the still.
    expect(moving.clip).toMatchObject({ hash: 'made1234', made: true, loop: true, volume: 0, at: 0 });
    // It goes on on the next slide.
    expect(of(at(show, { k: 'next', at: 3000 })).clip!.key).toBe(moving.clip!.key);
  });

  it('leaves the countdown out where a video plays: a TV has one thing under the words', () => {
    const slide = { id: 'a', objects: [video] } as unknown as Slide;
    const p = plan(at(showOf([slide], { backgroundMediaId: 'five' }), { k: 'go', cueIndex: 0, at: 1000 }))!;
    expect(p.clip?.key).toMatch(/^video/);
    expect(p.timer).toBeUndefined();
  });

  it('names the object a video plays in, and draws the slide in two around it where it has to', () => {
    const slide = { id: 'a', objects: [text('below'), video, text('above')] } as unknown as Slide;
    const p = plan(at(showOf([slide]), { k: 'go', cueIndex: 0, at: 1000 }))!;
    expect(p.clip).toMatchObject({
      hash: 'clip-play',
      box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
      playing: true,
      at: 4000,
      loop: false,
    });
    expect(p.clip!.volume).toBeCloseTo(0.1);
    expect(p.clipOf).toBe('v');
    const two = castDrawings(p);
    expect(ids(two.under.slide)).toEqual(['below', 'v']);
    expect(ids(two.over?.slide)).toEqual(['above']);
    expect(two.over).toMatchObject({ clear: true });
    expect(two.over?.bg).toBeUndefined();
  });

  it('puts the words over a moving background, which goes on from slide to slide', () => {
    const show = showOf([words('a'), words('b')], { backgroundMediaId: 'moving' });
    const one = plan(at(show, { k: 'go', cueIndex: 0, at: 1000 }))!;
    const two = plan(at(show, { k: 'go', cueIndex: 0, at: 1000 }, { k: 'go', cueIndex: 1, at: 3000 }))!;
    expect(one.clip).toMatchObject({ hash: 'moving-play', loop: true, volume: 0, fit: 'cover' });
    expect(two.clip!.key).toBe(one.clip!.key);
    expect(two.clip!.at).toBe(4000);
    expect(one.clipOf).toBeUndefined();
    expect(ids(castDrawings(one).under.slide)).toEqual([]);
    expect(castDrawings(one).over?.slide.objects).toHaveLength(1);
  });

  it('says when the TV moves less than the deck asks for', () => {
    const slide = { id: 'a', objects: [video] } as unknown as Slide;
    const s = at(showOf([slide]), { k: 'go', cueIndex: 0, at: 1000 });
    const how = (transition: object) =>
      plan({
        ...s,
        layers: { ...s.layers, slide: { ...s.layers.slide, transition } },
      } as unknown as LiveState)!.plainer;
    expect(how({ kind: 'cut' })).toBe(false);
    expect(how({ kind: 'crossfade', ms: 150 })).toBe(true);
    expect(how({ kind: 'crossfade', ms: 600 })).toBe(true);
    expect(how({ kind: 'crossfade', ms: 100, style: { name: 'push' } })).toBe(true);
    const still = at(showOf([words('a')]), { k: 'go', cueIndex: 0, at: 1000 });
    expect(plan(still)!.plainer).toBe(false);
  });

  it('plays the slide’s own video before a background: a TV has one player', () => {
    const slide = { id: 'a', objects: [video] } as unknown as Slide;
    const p = plan(at(showOf([slide], { backgroundMediaId: 'moving' }), { k: 'go', cueIndex: 0, at: 1000 }))!;
    expect(p.clip!.hash).toBe('clip-play');
    expect(p.bg).toBe('moving');
  });

  it('takes the volume of the slide in place of the file’s, and muted is silent', () => {
    const volume = (play: object) => {
      const slide = { id: 'a', objects: [{ ...video, play: { mediaId: 'clip', ...play } }] };
      return plan(at(showOf([slide as unknown as Slide]), { k: 'go', cueIndex: 0, at: 1000 }))!.clip!.volume;
    };
    expect(volume({ gainDb: -6 })).toBeCloseTo(0.501);
    expect(volume({ gainDb: 6 })).toBe(1);
    expect(volume({ muted: true })).toBe(0);
  });

  it('is black under a cover, and says when a clip is over by what the show knows it as', () => {
    const slide = { id: 'a', objects: [video] } as unknown as Slide;
    const s = at(showOf([slide]), { k: 'go', cueIndex: 0, at: 1000 });
    expect(plan({ ...s, blackout: true })!.black).toBe(true);
    const p = plan(s)!;
    expect(p.ends).toEqual({ k: 'media.ended', cueIndex: 0, startedAt: 1000 });
    const after = at(s, { ...p.ends!, at: 9000 } as LiveEvent);
    expect(after.layers.media.content?.state).toBe('ended');
  });

  it('is news when something changes, and not as time goes by', () => {
    const slide = { id: 'a', objects: [video] } as unknown as Slide;
    const s = at(showOf([slide]), { k: 'go', cueIndex: 0, at: 1000 });
    expect(plan(s, 5000)!.key).toBe(plan(s, 9000)!.key);
    const paused = at(s, { k: 'media.pause', at: 6000 });
    expect(plan(paused)!.key).not.toBe(plan(s)!.key);
    expect(plan(paused, 60_000)!.clip).toMatchObject({ playing: false, at: 5000 });
  });
});

describe('the size of a photo on a TV', () => {
  const photo = (mediaId: string, w: number, h: number, extra: object = {}) => ({
    id: `o-${mediaId}-${w}`,
    type: 'image',
    mediaId,
    box: { x: 0, y: 0, w, h, rotation: 0 },
    fit: 'cover',
    opacity: 1,
    ...extra,
  });
  const slide = (...objects: object[]) => ({ id: 'a', objects }) as unknown as Slide;

  it('is what the slide shows of it, and never more than it has', () => {
    const own = { big: { w: 6000, h: 4000 }, small: { w: 300, h: 200 } };
    const s = slide(photo('big', 960, 540), photo('big', 480, 270), photo('small', 1920, 1080));
    expect(photoSizes(s, undefined, own)).toEqual({ big: { w: 960, h: 640 }, small: { w: 300, h: 200 } });
    // Half of it is cut off: what is left has to fill the box.
    const cut = photo('big', 960, 540, { crop: { l: 0.25, r: 0.25, t: 0.25, b: 0.25 } });
    expect(photoSizes(slide(cut), undefined, own).big).toEqual({ w: 1920, h: 1280 });
    expect(photoSizes(undefined, 'big', own)).toEqual({ big: { w: 1920, h: 1280 } });
    // The page a slide was imported as.
    const page = { ...slide(), imported: { fileId: 'f', page: 0, imageMediaId: 'big' } } as Slide;
    expect(photoSizes(page, undefined, own).big).toEqual({ w: 1920, h: 1280 });
    expect(photoSizes(slide(photo('unknown', 10, 10)), undefined, own)).toEqual({});
  });

  it('keeps all of a slide together within what the TV has for photos', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: 9000 }), fc.integer({ min: 1, max: 9000 })), {
          maxLength: 40,
        }),
        (sizes) => {
          const own = Object.fromEntries(sizes.map(([w, h], i) => [`p${i}`, { w, h }]));
          const s = slide(...Object.keys(own).map((id) => photo(id, 1920, 1080)));
          const to = photoSizes(s, undefined, own);
          const all = Object.values(to).reduce((n, v) => n + v.w * v.h * 4, 0);
          expect(all).toBeLessThanOrEqual(24 * 1024 * 1024);
          for (const [id, v] of Object.entries(to)) {
            expect(v.w).toBeLessThanOrEqual(own[id]!.w);
            expect(v.h).toBeLessThanOrEqual(own[id]!.h);
          }
        },
      ),
      // A photo one pixel wide gets no smaller with the others.
      {
        examples: [
          [
            [
              [1, 5781],
              [1, 2081],
              [2665, 8998],
              [579, 12],
            ],
          ],
        ],
      },
    );
  });
});
