import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  type LiveEvent,
  type LiveState,
  type Media,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
  type TextObject,
  lyricSlide,
} from '@ordo/domain';
import { actionToEvent } from './actions.ts';
import { initialState, isLiveStateShape, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

/*
 * The reducer's part of the stress test of 0.15.0 and 0.16.0:
 * - an item skipped and included again is the one Space goes to (the armed cue follows every adjustment, unless
 *   the operator picked a slide);
 * - a video or image item takes the screen: the last lyric does not stay under it;
 * - a live text fix keeps the text's formatting, and one for the slide on air waits until it leaves.
 */

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const media = (id: string, kind: Media['kind']): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind,
  original: f,
  delivery: f,
  state: 'ready',
  loop: false,
  isBackground: false,
});

const textSlide = (id: string, text: string, over: Partial<TextObject> = {}): Slide => {
  const sl = lyricSlide(text, DEFAULT_THEME);
  const first = sl.objects[0] as TextObject;
  return { ...sl, id, objects: [{ ...first, id: `${id}-t`, ...over }], lyricObjectId: `${id}-t` };
};

function pres(
  id: string,
  kind: Presentation['kind'],
  sections: { id: string; label: string; slides: Slide[] }[],
  arrangement = sections.map((s) => s.id),
): Presentation {
  return {
    id,
    rev: 1,
    title: id,
    kind,
    meta: { tags: [] },
    sections: sections.map((s) => ({ ...s, short: s.label })),
    arrangements: [{ id: `${id}-def`, name: 'Default', sectionIds: arrangement }],
    ...(kind === 'loop' ? { loop: { defaultSlideMs: 5000 } } : {}),
    archived: false,
  };
}

const RED = { r: 1, g: 0, b: 0, a: 1 };

/**
 * Cues: 0-1 the welcome loop, 2-5 song 1 (verse, chorus, verse 2, chorus again), 6-7 song 2, 8 a video that ends
 * in black, 9 a picture, 10 a closing slide.
 */
function fixture(): ResolvedPlaylist {
  const welcome = pres('welcome', 'loop', [
    { id: 'w-s', label: 'Loop', slides: [textSlide('w1', 'Welcome'), textSlide('w2', 'Notices')] },
  ]);
  const s1 = pres(
    's1',
    'song',
    [
      { id: 's1-v1', label: 'V1', slides: [textSlide('s1-1', 'Verse one')] },
      {
        id: 's1-c',
        label: 'C',
        slides: [
          textSlide('s1-c1', '1 Amazing grace\nhow sweet', {
            // "1 " is a raised red verse number; the second line is a bulleted paragraph.
            runs: [{ start: 0, end: 1, color: RED, baseline: 0.3 }],
            paras: [null, { bullet: { char: '•' } }],
          }),
        ],
      },
      { id: 's1-v2', label: 'V2', slides: [textSlide('s1-2', 'Verse two')] },
    ],
    ['s1-v1', 's1-c', 's1-v2', 's1-c'],
  );
  const s2 = pres('s2', 'song', [
    { id: 's2-v1', label: 'V1', slides: [textSlide('s2-1', 'Song two'), textSlide('s2-2', 'Song two b')] },
  ]);
  const closing = pres('closing', 'slides', [
    { id: 'c-s', label: 'End', slides: [textSlide('c1', 'Go in peace')] },
  ]);
  return {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [
        { id: 'i0', kind: 'presentation', presentationId: 'welcome' },
        { id: 'i1', kind: 'presentation', presentationId: 's1' },
        { id: 'i2', kind: 'presentation', presentationId: 's2' },
        { id: 'i3', kind: 'media', mediaId: 'vid', onEnd: 'black' },
        { id: 'i4', kind: 'media', mediaId: 'pic' },
        { id: 'i5', kind: 'presentation', presentationId: 'closing' },
      ],
    },
    presentations: { welcome, s1, s2, closing },
    media: { vid: media('vid', 'video'), pic: media('pic', 'image') },
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm1',
  };
}

const live = (...events: LiveEvent[]): LiveState =>
  reduceAll(initialState(), [{ k: 'goLive', resolved: fixture() }, ...events]);
const go = (cueIndex: number, at = 100): LiveEvent => ({ k: 'go', cueIndex, at });
const skip = (itemId: string, skipped: boolean): LiveEvent => ({ k: 'item.skip', itemId, skipped });
/** What Space does: the surface's `go` action on the state as it is. */
const space = (s: LiveState, at: number): LiveState => reduce(s, actionToEvent(s, { id: 'go' }, at)!);
const sound = (s: LiveState) => expect(checkInvariants(s)).toEqual([]);

describe('the armed cue follows a live adjustment (bug 7)', () => {
  it('the fixture is laid out as the tests read it', () => {
    const s = live();
    expect(s.cues.map((c) => `${c.itemId}:${c.slideId ?? c.mediaId}`)).toEqual([
      'i0:w1',
      'i0:w2',
      'i1:s1-1',
      'i1:s1-c1',
      'i1:s1-2',
      'i1:s1-c1',
      'i2:s2-1',
      'i2:s2-2',
      'i3:vid',
      'i4:pic',
      'i5:c1',
    ]);
  });

  it('with the welcome loop running, a song skipped and included again is where Space goes', () => {
    let s = live(go(0));
    expect(s.armed).toBe(2);
    s = reduce(s, skip('i1', true));
    expect(s.armed).toBe(6);
    s = reduce(s, skip('i1', false));
    expect(s.armed).toBe(2);
    s = space(s, 200);
    expect(s.cues[s.live!]?.itemId).toBe('i1');
    sound(s);
  });

  it('before the first GO, item 1 skipped and included again is where Space goes', () => {
    let s = live();
    expect(s.armed).toBe(0);
    s = reduce(s, skip('i0', true));
    expect(s.armed).toBe(2);
    s = reduce(s, skip('i0', false));
    expect(s.armed).toBe(0);
    s = space(s, 100);
    expect(s.live).toBe(0);
  });

  it('a slide the operator picked stays armed through a skip elsewhere', () => {
    let s = live(go(0), { k: 'select', cueIndex: 7 });
    s = reduceAll(s, [skip('i1', true), skip('i1', false)]);
    expect(s.armed).toBe(7);
  });

  it('slides hidden and shown again are where Space goes', () => {
    let s = live(go(0));
    s = reduce(s, { k: 'item.hideSlides', itemId: 'i1', hiddenSlides: ['s1-1'] });
    expect(s.armed).toBe(3);
    s = reduce(s, { k: 'item.hideSlides', itemId: 'i1', hiddenSlides: [] });
    expect(s.armed).toBe(2);
    sound(s);
  });

  it('an item skipped, then rearranged, then included is where Space goes', () => {
    let s = live(go(0));
    s = reduceAll(s, [
      skip('i1', true),
      { k: 'item.arrange', itemId: 'i1', sections: ['s1-c', 's1-v1'] },
      skip('i1', false),
    ]);
    expect(s.armed).toBe(2);
    expect(s.cues[2]?.slideId).toBe('s1-c1');
    sound(s);
  });
});

describe('a video or image item takes the screen (bug 8)', () => {
  it('going from a song to a video leaves no lyric under it, so none comes back when it ends in black', () => {
    let s = live(go(7, 100));
    expect(s.layers.slide.content?.slideId).toBe('s2-2');
    s = reduce(s, { k: 'next', at: 200 });
    expect(s.live).toBe(8);
    expect(s.layers.media.content).toMatchObject({ mediaId: 'vid', state: 'playing' });
    expect(s.layers.slide).toEqual({ content: null, at: 200, seq: s.seq });
    s = reduce(s, { k: 'media.ended', cueIndex: 8, at: 9000 });
    expect(s.layers.media.content).toBeNull();
    expect(s.layers.slide.content).toBeNull();
    sound(s);
  });

  it('a picture item clears the lyric too, and stepping back shows the slide again', () => {
    let s = live(go(7, 100), go(9, 200));
    expect(s.layers.media.content).toMatchObject({ mediaId: 'pic', mediaKind: 'image' });
    expect(s.layers.slide.content).toBeNull();
    s = reduce(s, go(7, 300));
    expect(s.layers.slide.content?.slideId).toBe('s2-2');
    expect(s.layers.media.content).toBeNull();
    sound(s);
  });
});

const fix = (slideId: string, text: string): LiveEvent => ({
  k: 'slide.editText',
  presentationId: 's1',
  slideId,
  objectId: `${slideId}-t`,
  text,
});
const chorus = (s: LiveState) =>
  s.resolved!.presentations.s1!.sections[1]!.slides[0]!.objects[0] as TextObject;

describe('a live text fix keeps the formatting (bug 2b)', () => {
  it('a typo fixed after the verse number leaves the number raised and red, and the bullets', () => {
    let s = live(go(0));
    s = reduce(s, fix('s1-c1', '1 Amazing Grace!\nhow sweet'));
    const o = chorus(s);
    expect(o.text).toBe('1 Amazing Grace!\nhow sweet');
    expect(o.runs).toEqual([{ start: 0, end: 1, color: RED, baseline: 0.3 }]);
    expect(o.paras).toEqual([null, { bullet: { char: '•' } }]);
    sound(s);
  });

  it('words typed before a coloured run move the run with its text', () => {
    const fx = fixture();
    fx.presentations.s1!.sections[0]!.slides[0] = textSlide('s1-1', 'ab cd', {
      runs: [{ start: 3, end: 5, color: RED }],
    });
    let s = reduceAll(initialState(), [{ k: 'goLive', resolved: fx }, go(0)]);
    s = reduce(s, fix('s1-1', 'abXX cd'));
    const o = s.resolved!.presentations.s1!.sections[0]!.slides[0]!.objects[0] as TextObject;
    expect(o.text).toBe('abXX cd');
    expect(o.runs).toEqual([{ start: 5, end: 7, color: RED }]);
  });
});

describe('a text fix for the slide on air waits until it leaves (bug 2c)', () => {
  it('the chorus on air is fixed for its repeat once the operator moves on', () => {
    let s = live(go(3, 100));
    s = reduce(s, fix('s1-c1', '1 Amazing Grace\nhow sweet'));
    // on air: the words on the screens do not change under the congregation
    expect(chorus(s).text).toBe('1 Amazing grace\nhow sweet');
    expect(s.pendingTextEdits).toEqual([
      { presentationId: 's1', slideId: 's1-c1', objectId: 's1-c1-t', text: '1 Amazing Grace\nhow sweet' },
    ]);
    expect(isLiveStateShape(s)).toBe(true);
    sound(s);
    s = reduce(s, { k: 'next', at: 200 });
    expect(s.live).toBe(4);
    expect(chorus(s).text).toBe('1 Amazing Grace\nhow sweet');
    expect(s.pendingTextEdits).toBeUndefined();
    expect(s.cues[5]?.label).toContain('Grace');
    sound(s);
  });

  it('a second fix of the same text replaces the first, and both wait while the cue is live', () => {
    let s = live(go(3, 100));
    s = reduceAll(s, [fix('s1-c1', 'one'), fix('s1-c1', 'two')]);
    expect(s.pendingTextEdits).toHaveLength(1);
    s = reduce(s, { k: 'clear', layer: 'slide', at: 200 });
    // the cue is still live (a GO would show it again): the fix waits for the cue to change
    expect(chorus(s).text).toBe('1 Amazing grace\nhow sweet');
    s = reduce(s, go(4, 300));
    expect(chorus(s).text).toBe('two');
  });

  it('End service keeps no waiting fix in the idle state', () => {
    let s = live(go(3, 100), fix('s1-c1', 'late'));
    s = reduce(s, { k: 'endService', at: 500 });
    expect(s.pendingTextEdits).toBeUndefined();
    sound(s);
  });
});
