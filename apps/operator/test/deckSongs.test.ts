import {
  DEFAULT_THEME,
  EVERY_LAYOUT,
  expandCues,
  type Media,
  parseLyrics,
  Playlist,
  Presentation,
  type Slide,
  songFromParsed,
  type TextObject,
} from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import { describe, expect, it } from 'vitest';
import { cloneSlide, duplicateSlide, moveSlide } from '../src/views/editor/ops.ts';
import {
  CREDITS_ROLE,
  expandStanzas,
  followSongs,
  freeSongCode,
  makeDifferent,
  makeSame,
  orderText,
  repeatOf,
  setSongBackground,
  setSongLines,
  setSongLook,
  setSongOrder,
  setStandaloneSongBackground,
  slideUnits,
  songAt,
  songBackgroundTarget,
  songOrder,
  songSlides,
  songWords,
  stanzaSlides,
} from '../src/views/editor/ops/deckSongs.ts';
import { pasteSlides } from '../src/views/editor/ops/clipboard.ts';
import { backdrop, DEFAULT_LOOK, plainBackdrop } from '../src/views/editor/ops/deckLook.ts';
import { followLayouts, layoutSlide, updateLayout, withLayouts } from '../src/views/editor/ops/layouts.ts';
import { canShiftSlide, moveSlideUnits, moveSlides, shiftSlide } from '../src/views/editor/slidePicks.ts';

const LYRICS = `Verse 1
v1 a
v1 b

v1 c
v1 d

Chorus
c a
c b

c c
c d

Verse 2
v2 a
v2 b

Bridge
b a
b b
`;

function library(): Presentation {
  const song = songFromParsed(parseLyrics(LYRICS), { title: 'Grace', theme: DEFAULT_THEME });
  return Presentation.parse({
    ...song,
    rev: 4,
    backgroundMediaId: 'waves',
    meta: { tags: [], author: 'A. Writer', ccli: '123' },
    arrangements: [
      {
        id: 'sun',
        name: 'Sunday',
        sectionIds: ['V1', 'C', 'V2', 'C'].map((c) => song.sections.find((s) => s.short === c)!.id),
      },
    ],
  });
}

function deckWith(slides: Slide[]): Presentation {
  return Presentation.parse({
    id: 'deck',
    title: 'Youth night',
    kind: 'slides',
    meta: { tags: [], look: DEFAULT_LOOK },
    sections: [
      {
        id: 'sec',
        label: 'Slides',
        short: 'S',
        slides: [
          { ...layoutSlide('title', DEFAULT_LOOK, { title: 'Welcome' }), id: 'welcome' },
          ...slides,
          { ...layoutSlide('title', DEFAULT_LOOK, { title: 'Game' }), id: 'game' },
        ],
      },
    ],
  });
}

const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const tagged = (p: Presentation) => all(p).filter((s) => s.song);
/** "V1 C (B) V2": the parts as they stand, those left out in brackets. */
const layout = (p: Presentation) => {
  const s = tagged(p)[0];
  return songAt(p, s?.id)!
    .song.parts.map((x) => (x.hidden ? `(${x.code})` : x.code))
    .join(' ');
};
const words = (p: Presentation, code: string) =>
  songAt(p, tagged(p)[0]!.id)!
    .song.parts.filter((x) => x.code === code)
    .map((x) => x.slides.map((s) => songWords(s)).join('|'));
const typed = (p: Presentation, id: string, text: string): Presentation => ({
  ...p,
  sections: p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s) =>
      s.id === id
        ? { ...s, objects: s.objects.map((o) => (o.type === 'text' && !o.origin?.role ? { ...o, text } : o)) }
        : s,
    ),
  })),
});
const made = (look: 'song' | 'deck' = 'song', order?: string) => {
  const deck = deckWith([]);
  const slides = songSlides(library(), deck, { look, order });
  return deckWith(slides);
};
const use = (p: Presentation) => tagged(p)[0]!.song!.use;
const partNo = (p: Presentation, code: string, n: number) =>
  songAt(p, tagged(p)[0]!.id)!.song.parts.filter((x) => x.code === code)[n]!;

describe('a song put into a deck', () => {
  it('follows its arrangement, repeats written out, and keeps what that leaves out hidden and not last', () => {
    const p = made();
    expect(songOrder(library())).toBe('V1 C V2 C');
    expect(layout(p)).toBe('V1 C V2 (B) C');
    expect(tagged(p).every((s) => s.song!.of === library().id || s.song!.title === 'Grace')).toBe(true);
    expect(Presentation.parse(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it('has its own look with its background, or the theme of the deck', () => {
    const own = made();
    expect(tagged(own).every((s) => s.backgroundMediaId === 'waves' && !plainBackdrop(s))).toBe(true);
    const themed = made('deck');
    expect(tagged(themed).every((s) => !s.backgroundMediaId && plainBackdrop(s))).toBe(true);
    expect(words(themed, 'C')).toEqual(words(own, 'C'));
    const lyric = tagged(themed)[0]!.objects.find((o): o is TextObject => o.type === 'text')!;
    expect(lyric.style.color).toEqual(DEFAULT_LOOK.body);
  });

  it('has its credits once, on the first slide shown, also after a new order', () => {
    const credited = (p: Presentation) =>
      tagged(p).filter((s) => s.objects.some((o) => o.origin?.role === CREDITS_ROLE));
    const p = made();
    expect(credited(p).map((s) => s.id)).toEqual([tagged(p)[0]!.id]);
    const q = setSongOrder(p, use(p), 'C V1').p;
    expect(credited(q).map((s) => s.id)).toEqual([tagged(q).find((s) => !s.hidden)!.id]);
  });
});

describe('the typed order', () => {
  it('rearranges, repeats and leaves out, and brings a section back as it was', () => {
    const p = made();
    const edited = followSongs(p, typed(p, partNo(p, 'B', 0).slides[0]!.id, 'new bridge')).p;
    const q = setSongOrder(edited, use(p), 'v1 c c').p;
    expect(orderText(songAt(q, tagged(q)[0]!.id)!.song)).toBe('V1 C C');
    expect(
      tagged(q)
        .filter((s) => s.hidden)
        .map((s) => s.song!.code),
    ).toEqual(['V2', 'B']);
    const r = setSongOrder(q, use(p), 'v1, bridge c v2').p;
    expect(layout(r)).toBe('V1 B C V2');
    expect(words(r, 'B')).toEqual(['new bridge']);
  });

  it('names an unknown code and changes nothing', () => {
    const p = made();
    expect(setSongOrder(p, use(p), 'v1 v5 c')).toEqual({ p, unknown: ['v5'] });
    expect(setSongOrder(p, use(p), '  ').p).toBe(p);
  });

  it('leaves the other slides of the deck, those between its parts too', () => {
    const p = made();
    const at = partNo(p, 'V2', 0).slides[0]!.id;
    const talk: Slide = { ...layoutSlide('section', DEFAULT_LOOK, { title: 'Talk' }), id: 'talk' };
    const q = setSongOrder(pastedAfter(p, at, talk), use(p), 'v2 v1').p;
    const ids = all(q).map((s) => s.song?.code ?? s.id);
    expect(ids[0]).toBe('welcome');
    expect(ids.at(-1)).toBe('game');
    expect(ids[ids.indexOf('talk') - 1]).toBe('V2');
  });
});

function pastedAfter(p: Presentation, id: string, s: Slide): Presentation {
  return {
    ...p,
    sections: p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.flatMap((x) => (x.id === id ? [x, s] : [x])),
    })),
  };
}

describe('repeats', () => {
  it('take over a change of one, and say so for the open slide', () => {
    const p = made();
    const id = partNo(p, 'C', 1).slides[1]!.id;
    const r = followSongs(p, typed(p, id, 'changed'), id);
    expect(words(r.p, 'C')).toEqual(['c a\nc b|changed', 'c a\nc b|changed']);
    expect(r.synced).toMatchObject({ code: 'C' });
    expect(all(r.p).map((s) => s.id)).toEqual(all(p).map((s) => s.id));
    const verse = partNo(p, 'V1', 0).slides[0]!.id;
    expect(followSongs(p, typed(p, verse, 'x'), verse).synced).toBeUndefined();
  });

  it('keep their own notes and whether they are hidden', () => {
    const p = made();
    const id = partNo(p, 'C', 0).slides[0]!.id;
    const noted: Presentation = {
      ...p,
      sections: p.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((s) => (s.id === id ? { ...s, notes: 'softly', hidden: true } : s)),
      })),
    };
    const r = followSongs(p, noted, id);
    expect(r.synced).toBeUndefined();
    expect(all(r.p).filter((s) => s.notes === 'softly')).toHaveLength(1);
  });

  it('get a slide added to one, and lose a slide deleted from one, but not a whole repeat', () => {
    const p = made();
    const c1 = partNo(p, 'C', 0);
    const more = followSongs(p, duplicateSlide(p, c1.slides[0]!.id), c1.slides[0]!.id).p;
    expect([0, 1].map((n) => partNo(more, 'C', n).slides.length)).toEqual([3, 3]);
    const without = (q: Presentation, ids: string[]): Presentation => ({
      ...q,
      sections: q.sections.map((sec) => ({ ...sec, slides: sec.slides.filter((s) => !ids.includes(s.id)) })),
    });
    const less = followSongs(p, without(p, [c1.slides[0]!.id])).p;
    expect(words(less, 'C')).toEqual(['c c\nc d', 'c c\nc d']);
    const one = followSongs(
      p,
      without(
        p,
        c1.slides.map((s) => s.id),
      ),
    ).p;
    expect(words(one, 'C')).toEqual(['c a\nc b|c c\nc d']);
  });

  it('can be made different, which puts the others back, and the same again', () => {
    const p = made();
    const id = partNo(p, 'C', 1).slides[0]!.id;
    const now = followSongs(p, typed(p, id, 'last time'), id).p;
    const part = songAt(now, id)!.part.part;
    const q = makeDifferent(now, p, use(p), part);
    expect(orderText(songAt(q, id)!.song)).toBe('V1 C V2 C2');
    expect(words(q, 'C')).toEqual(['c a\nc b|c c\nc d']);
    expect(words(q, 'C2')).toEqual(['last time|c c\nc d']);
    // Both are typed in an order from now on.
    expect(orderText(songAt(setSongOrder(q, use(p), 'c2 c c2').p, id)!.song)).toBe('C2 C C2');
    const back = makeSame(setSongOrder(q, use(p), 'c c2').p, use(p), part);
    expect(words(back, 'C')).toEqual(['c a\nc b|c c\nc d', 'c a\nc b|c c\nc d']);
    expect(repeatOf(songAt(back, id)!.song, songAt(back, id)!.part)).toEqual({ at: 2, of: 2 });
  });

  it('leave the other version of a clash alone', () => {
    const p = made();
    const [first, second] = [0, 1].map((n) => partNo(p, 'C', n).slides[0]!) as [Slide, Slide];
    const theirs: Slide = {
      ...cloneSlide(first),
      id: 'theirs',
      hidden: true,
      secondOf: { of: first.id, by: 'Sam' },
    };
    const clash = pastedAfter(p, first.id, theirs);
    const r = followSongs(clash, typed(clash, second.id, 'mine'), second.id).p;
    expect(all(r).find((s) => s.id === 'theirs')).toBe(theirs);
    expect(words(r, 'C')).toEqual(['mine|c c\nc d', 'mine|c c\nc d']);
  });

  it('have codes that are free', () => {
    expect(freeSongCode('C', ['c', 'C2'])).toBe('C3');
    expect(freeSongCode('V1', ['V1', 'V2'])).toBe('V1b');
  });

  it('a pasted chorus is one more repeat, a pasted slide of it elsewhere is no part of the song', () => {
    const p = made();
    const c = partNo(p, 'C', 1).slides;
    const chorus = followSongs(p, pasteSlides(p, c.at(-1)!.id, c).p).p;
    expect(songAt(chorus, c[0]!.id)!.song.parts.filter((x) => x.code === 'C')).toHaveLength(3);
    const alone = followSongs(p, pasteSlides(p, 'game', [c[0]!]).p).p;
    expect(all(alone).at(-1)!.song).toBeUndefined();
    const whole = followSongs(p, pasteSlides(p, 'game', tagged(p)).p).p;
    expect(new Set(tagged(whole).map((s) => s.song!.use)).size).toBe(2);
    expect(cloneSlide(c[0]!).song).toEqual(c[0]!.song);
  });
});

describe('the whole song', () => {
  it('has its lines shared out again, in every repeat, and back', () => {
    const p = made();
    const { p: four, skipped } = setSongLines(p, use(p), 4);
    expect(skipped).toBe(0);
    expect(words(four, 'C')).toEqual(['c a\nc b\nc c\nc d', 'c a\nc b\nc c\nc d']);
    expect(tagged(four).every((s) => s.backgroundMediaId === 'waves')).toBe(true);
    const one = setSongLines(four, use(p), 1).p;
    expect(words(one, 'C')).toEqual(['c a|c b|c c|c d', 'c a|c b|c c|c d']);
    expect(layout(one)).toBe(layout(p));
  });

  it('changes its look both ways and keeps words changed here', () => {
    const p = made();
    const id = partNo(p, 'V2', 0).slides[0]!.id;
    const q = typed(p, id, 'our own words');
    const deck = setSongLook(q, use(p), { kind: 'deck' });
    expect(words(deck, 'V2')).toEqual(['our own words']);
    expect(tagged(deck).every((s) => plainBackdrop(s))).toBe(true);
    const back = setSongLook(deck, use(p), { kind: 'song', song: library() });
    expect(words(back, 'V2')).toEqual(['our own words']);
    expect(words(back, 'C')).toEqual(words(p, 'C'));
    expect(tagged(back).every((s) => s.backgroundMediaId === 'waves' && !plainBackdrop(s))).toBe(true);
  });

  it('takes one background, which nothing of the theme covers', () => {
    const q = made('deck');
    const r = setSongBackground(q, use(q), 'fire');
    expect(tagged(r).every((s) => s.backgroundMediaId === 'fire' && !plainBackdrop(s))).toBe(true);
  });

  it('identifies multi-slide song targets for background scope prompting', () => {
    const deck = made();
    const songSlide = tagged(deck)[0]!;
    expect(songBackgroundTarget(deck, 'welcome')).toBeUndefined();
    expect(songBackgroundTarget(deck, songSlide.id)).toEqual({
      kind: 'deck-song',
      use: use(deck),
      title: 'Grace',
      slides: tagged(deck).length,
    });
    const oneSlideDeck = deckWith([songSlide]);
    expect(songBackgroundTarget(oneSlideDeck, songSlide.id)).toBeUndefined();

    const standalone = library();
    const standaloneSlides = all(standalone);
    expect(songBackgroundTarget(standalone, standaloneSlides[0]!.id)).toEqual({
      kind: 'song',
      title: 'Grace',
      slides: standaloneSlides.length,
    });
    const oneSlideStandalone = Presentation.parse({
      ...standalone,
      sections: [{ ...standalone.sections[0]!, slides: [standaloneSlides[0]!] }],
    });
    expect(songBackgroundTarget(oneSlideStandalone, standaloneSlides[0]!.id)).toBeUndefined();
  });

  it('applies one background to every slide of a standalone song and clears per-slide overrides', () => {
    const base = library();
    const first = all(base)[0]!;
    const withOverrides: Presentation = {
      ...base,
      sections: base.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((s) =>
          s.id === first.id ? { ...s, backgroundMediaId: 'other', clearBackground: true } : s,
        ),
      })),
    };
    const updated = setStandaloneSongBackground(withOverrides, 'sunset');
    expect(updated.backgroundMediaId).toBe('sunset');
    expect(all(updated).every((s) => s.backgroundMediaId === undefined && !s.clearBackground)).toBe(true);
  });
});

describe('a show', () => {
  it('keeps the background running through the song, jumps and hidden parts too, and ends it after the song', () => {
    const p = made();
    const media = { waves: { id: 'waves', kind: 'video', name: 'Waves' } as unknown as Media };
    const playlist = Playlist.parse({
      id: 'pl',
      name: 'x',
      items: [{ id: 'deck', kind: 'presentation', presentationId: 'deck' }],
    });
    const cues = expandCues({ playlist, presentations: { deck: p }, media });
    let s = { ...initialState(), mode: 'live' as const, cues };
    const go = (code: string | undefined, id?: string) => {
      const cueIndex = cues.findIndex((c) => {
        const slide = all(p).find((x) => x.id === c.slideId);
        return id ? slide?.id === id : slide?.song?.code === code;
      });
      s = reduce(s, { k: 'go', cueIndex, at: s.seq + 100 }) as typeof s;
      return s.layers.background;
    };
    const started = go('V1');
    expect(started.content).toMatchObject({ mediaId: 'waves' });
    for (const code of ['C', 'B', 'V2', 'V1']) expect(go(code)).toBe(started);
    expect(go(undefined, 'game').content).toBeNull();
  });
});

describe('stanza slides locked together', () => {
  const unitLabels = (p: Presentation) =>
    slideUnits(all(p)).map((u) => {
      const s = u.slides[0]!;
      return s.song ? `${s.song.code}x${u.slides.length}` : s.id;
    });

  it('groups contiguous slides of each stanza into one movable unit', () => {
    const p = made();
    // V1 has 2 slides, C has 2 slides, V2 has 1, B has 1 (hidden), C has 2 slides
    expect(unitLabels(p)).toEqual(['welcome', 'V1x2', 'Cx2', 'V2x1', 'Bx1', 'Cx2', 'game']);
    const c1 = partNo(p, 'C', 0);
    expect(stanzaSlides(p, c1.slides[1]!.id).map((s) => s.id)).toEqual(c1.slides.map((s) => s.id));
    expect(stanzaSlides(p, 'welcome')).toEqual([]);
    expect(expandStanzas(p, ['welcome', c1.slides[1]!.id])).toEqual([
      'welcome',
      ...c1.slides.map((s) => s.id),
    ]);
  });

  it('refuses to reorder slides within a stanza and moves the whole stanza together via moveSlide', () => {
    const p = made();
    const c1 = partNo(p, 'C', 0);
    const v1 = partNo(p, 'V1', 0);
    // Intra-stanza move is a no-op
    const c1Idx0 = all(p).findIndex((s) => s.id === c1.slides[0]!.id);
    const c1Idx1 = all(p).findIndex((s) => s.id === c1.slides[1]!.id);
    expect(moveSlide(p, c1.slides[1]!.id, 'sec', c1Idx0)).toBe(p);
    expect(moveSlide(p, c1.slides[0]!.id, 'sec', c1Idx1)).toBe(p);

    // Moving the 2nd slide of C above V1 moves the whole C stanza before V1
    const v1Idx1 = all(p).findIndex((s) => s.id === v1.slides[1]!.id);
    const moved = moveSlide(p, c1.slides[1]!.id, 'sec', v1Idx1);
    expect(unitLabels(moved)).toEqual(['welcome', 'Cx2', 'V1x2', 'V2x1', 'Bx1', 'Cx2', 'game']);
    expect(orderText(songAt(moved, c1.slides[0]!.id)!.song)).toBe('C V1 V2 C');
    // Words inside the moved stanza keep their exact order
    expect(words(moved, 'C')).toEqual(['c a\nc b|c c\nc d', 'c a\nc b|c c\nc d']);
  });

  it('prevents non-song slides from landing inside a multi-slide stanza', () => {
    const p = made();
    const v1 = partNo(p, 'V1', 0);
    const v1Idx0 = all(p).findIndex((s) => s.id === v1.slides[0]!.id);
    // Moving welcome down onto V1's 1st slide snaps it past all of V1
    const afterV1 = moveSlide(p, 'welcome', 'sec', v1Idx0);
    expect(unitLabels(afterV1)).toEqual(['V1x2', 'welcome', 'Cx2', 'V2x1', 'Bx1', 'Cx2', 'game']);
    // Moving game up onto the 2nd slide of the last C snaps it before all of that C
    const c2 = partNo(p, 'C', 1);
    const c2Idx1 = all(p).findIndex((s) => s.id === c2.slides[1]!.id);
    const beforeC2 = moveSlide(p, 'game', 'sec', c2Idx1);
    expect(unitLabels(beforeC2)).toEqual(['welcome', 'V1x2', 'Cx2', 'V2x1', 'Bx1', 'game', 'Cx2']);
  });

  it('shifts stanzas and surrounding slides by whole units, and disables shift at deck ends', () => {
    const p = made();
    const c1 = partNo(p, 'C', 0);
    // Shift C1 up (from its 2nd slide) -> jumps over V1 (2 slides)
    const up = shiftSlide(p, c1.slides[1]!.id, -1);
    expect(unitLabels(up)).toEqual(['welcome', 'Cx2', 'V1x2', 'V2x1', 'Bx1', 'Cx2', 'game']);
    // Shift welcome down -> jumps over all of V1
    const down = shiftSlide(p, 'welcome', 1);
    expect(unitLabels(down)).toEqual(['V1x2', 'welcome', 'Cx2', 'V2x1', 'Bx1', 'Cx2', 'game']);
    // When V1 is at the very top, neither slide of V1 can shift up
    expect(canShiftSlide(down, partNo(down, 'V1', 0).slides[0]!.id, -1)).toBe(false);
    expect(canShiftSlide(down, partNo(down, 'V1', 0).slides[1]!.id, -1)).toBe(false);
    expect(shiftSlide(down, partNo(down, 'V1', 0).slides[1]!.id, -1)).toBe(down);
  });

  it('keeps reflowed lines-per-slide stanzas locked during unit and multi-slide moves', () => {
    const base = made();
    const p = setSongLines(base, use(base), 1).p;
    // Every 4-line section now has 4 slides; 2-line sections have 2 slides
    expect(unitLabels(p)).toEqual(['welcome', 'V1x4', 'Cx4', 'V2x2', 'Bx2', 'Cx4', 'game']);
    const c1 = partNo(p, 'C', 0);
    const moved = moveSlideUnits(p, ['welcome', c1.slides[2]!.id], c1.slides[0]!.id, 'sec', 6);
    expect(unitLabels(moved)).toEqual(['V1x4', 'V2x2', 'Bx2', 'Cx4', 'game', 'welcome', 'Cx4']);
    // Multi-slide moveSlides also expands touched stanzas
    const moved2 = moveSlides(p, ['welcome', c1.slides[2]!.id], 'welcome', 'sec', all(p).length - 1);
    expect(unitLabels(moved2)).toEqual(['V1x4', 'V2x2', 'Bx2', 'Cx4', 'game', 'welcome', 'Cx4']);
    // followSongs leaves the moved stanza and repeats intact
    const followed = followSongs(p, moved, c1.slides[0]!.id);
    expect(followed.synced).toBeUndefined();
    expect(words(followed.p, 'C')).toEqual(['c a|c b|c c|c d', 'c a|c b|c c|c d']);
  });
});

it('a song in the deck’s look takes a new background of "Every slide", in each of its repeats', () => {
  const was = withLayouts(made('deck'));
  const fill = { r: 20, g: 30, b: 90, a: 1 };
  const laidOut = followLayouts(
    was,
    updateLayout(was, EVERY_LAYOUT, (l) => ({ ...l, slide: { ...l.slide, objects: [backdrop(fill)] } })),
  );
  const { p } = followSongs(was, laidOut, undefined);
  expect(p).toBe(laidOut);
  for (const s of tagged(p)) expect(s.objects[0]).toMatchObject({ fill });
  expect(tagged(p).map((s) => songWords(s))).toEqual(tagged(was).map((s) => songWords(s)));
});
