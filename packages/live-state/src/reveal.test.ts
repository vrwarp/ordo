import {
  DEFAULT_THEME,
  lyricSlide,
  type Presentation,
  type ResolvedPlaylist,
  revealGroups,
  type Slide,
  type TextObject,
  withRevealStep,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { initialState, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

/*
 * B4 Split reveal (plan §4.2 fix 3): the steps of a reveal are slides that share object ids (design/27 §9). The live
 * text fix (Q152) and its stale picture rows are keyed by presentation, slide and object, so a fix on one step
 * changes that step only, and only that step's picture rows go stale.
 */

const base = lyricSlide('One\nTwo\nThree', DEFAULT_THEME);
const lyric = { ...(base.objects[0] as TextObject), id: 'lyr' };
const groups = revealGroups(lyric);
const step = (id: string, k: number): Slide => ({
  ...base,
  id,
  objects: [withRevealStep(lyric, groups, k)],
  lyricObjectId: 'lyr',
});

function fixture(): ResolvedPlaylist {
  const song: Presentation = {
    id: 'song',
    rev: 1,
    title: 'Song',
    kind: 'song',
    meta: { tags: [] },
    sections: [{ id: 'v', label: 'V', short: 'V', slides: [step('a', 0), step('b', 1), step('c', 2)] }],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['v'] }],
    archived: false,
  };
  const other: Presentation = {
    ...song,
    id: 'other',
    sections: [{ id: 'o', label: 'O', short: 'O', slides: [{ ...step('x', 2) }] }],
    arrangements: [{ id: 'arr2', name: 'Default', sectionIds: ['o'] }],
  };
  const key = (n: number) => n.toString(16).padStart(64, '0');
  return {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [
        { id: 'i0', kind: 'presentation', presentationId: 'other' },
        { id: 'i1', kind: 'presentation', presentationId: 'song' },
      ],
    },
    presentations: { song, other },
    media: {},
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm1',
    prerenders: [
      { presentationId: 'song', slideId: 'a', key: key(1), size: 1920, file: key(1) },
      { presentationId: 'song', slideId: 'b', key: key(1), size: 1920, file: key(1) },
    ],
    prerenderKeys: [key(1)],
  };
}

describe('a live text fix on a reveal step', () => {
  it('changes that step only, and stales only its picture rows', () => {
    let s = reduceAll(initialState(), [
      { k: 'goLive', resolved: fixture() },
      { k: 'go', cueIndex: 0, at: 100 },
    ]);
    s = reduce(s, {
      k: 'slide.editText',
      presentationId: 'song',
      slideId: 'b',
      objectId: 'lyr',
      text: 'Fixed',
    });
    expect(checkInvariants(s)).toEqual([]);
    const slides = s.resolved!.presentations.song!.sections[0]!.slides;
    const text = (i: number) => (slides[i]!.objects[0] as TextObject).text;
    expect([text(0), text(1), text(2)]).toEqual(['One\nTwo\nThree', 'Fixed', 'One\nTwo\nThree']);
    // The other presentation's slide with the same object id is untouched.
    expect((s.resolved!.presentations.other!.sections[0]!.slides[0]!.objects[0] as TextObject).text).toBe(
      'One\nTwo\nThree',
    );
    expect(s.stalePictures?.map((x) => x.slideId)).toEqual(['b']);
  });
});
