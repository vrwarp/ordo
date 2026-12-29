import {
  DEFAULT_LYRIC_STYLE,
  firstText,
  Slide as SlideSchema,
  hiddenParas,
  type Playlist,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { findRowKey, findRows } from '../src/views/editor/FindReplaceDialog.tsx';
import { getSlide, updateObject } from '../src/views/editor/ops.ts';
import { findText } from '../src/views/editor/ops/slides.ts';
import {
  canSplitReveal,
  linePieces,
  reflowSong,
  revealCopy,
  serviceHiddenSlides,
  revealInfo,
  setTranslationBox,
  showAllLines,
  splitReveal,
  translationChoices,
} from '../src/views/editor/ops/song.ts';

/*
 * B4 song tools in the editor (spec-b4-songs.md §3, §4.2, §5.1; plan §4.2 fix 3): Split reveal makes steps that
 * share object ids and have fresh slide ids, the object-id uniqueness assumptions hold per slide, and the other ops.
 */

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
function text(id: string, t: string, extra: Partial<TextObject> = {}): TextObject {
  return {
    id,
    type: 'text',
    box: box(0, 0, 800, 400),
    text: t,
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
    ...extra,
  };
}
function pres(slides: Slide[], kind: Presentation['kind'] = 'song', more: Slide[] = []): Presentation {
  return {
    id: 'p',
    rev: 1,
    title: 'Song',
    kind,
    meta: { tags: [] },
    sections: [
      { id: 'sec', label: 'Verse 1', short: 'V1', slides },
      ...(more.length ? [{ id: 'sec2', label: 'Chorus', short: 'C', slides: more }] : []),
    ],
    arrangements: [],
  } as unknown as Presentation;
}
const slides = (p: Presentation) => p.sections.flatMap((s) => s.slides);

const lyric = text('lyr', 'Amazing grace\nHow sweet the sound\n\nThat saved a wretch\nLike me', {
  paras: [{ align: 'center' }],
});
const deco = text('title', 'Amazing Grace', { box: box(0, 0, 1920, 100) });
const full: Slide = {
  id: 's1',
  objects: [deco, lyric],
  lyricObjectId: 'lyr',
  notes: 'Watch the band',
  midi: { kind: 'note', channel: 1, note: 60 } as never,
  midiCues: [{ id: 'c', kind: 'note' }] as never,
  bottomThirdText: 'Strap',
  audio: { mediaId: 'snd' } as never,
  prerender: { why: ['chosen'], live: [] },
  pptx: {
    fileId: 'f',
    index: 3,
    class: 'native',
    version: 3,
    digest: 'd'.repeat(64),
    pending: true,
  } as never,
};

describe('Split reveal into slides', () => {
  const p0 = pres([full]);
  const { p, ids } = splitReveal(p0, 's1');
  const steps = slides(p);

  it('makes one slide per step, the blank line joining the next step', () => {
    expect(steps).toHaveLength(4);
    expect(ids).toEqual(steps.slice(1).map((s) => s.id));
    const lyr = (s: Slide) => s.objects.find((o) => o.id === 'lyr') as TextObject;
    const hidden = (o: TextObject) => o.text.split('\n').map((_, i) => hiddenParas(o)[i] ?? false);
    expect(steps.map((s) => hidden(lyr(s)))).toEqual([
      [false, true, true, true, true],
      [false, false, true, true, true],
      [false, false, false, false, true],
      [false, false, false, false, false],
    ]);
    // The text, the runs and the other paragraph styles stay: nothing moves between steps.
    for (const s of steps) {
      expect(lyr(s).text).toBe(lyric.text);
      expect(lyr(s).paras?.[0]).toMatchObject({ align: 'center' });
    }
  });

  it('keeps object ids and gives fresh slide ids (plan §4.2 fix 3)', () => {
    expect(new Set(steps.map((s) => s.id)).size).toBe(4);
    expect(steps[0]!.id).toBe('s1');
    for (const s of steps) {
      expect(s.objects.map((o) => o.id)).toEqual(['title', 'lyr']);
      expect(s.lyricObjectId).toBe('lyr');
    }
  });

  it('step 0 keeps everything; the copies drop what fires once and what belongs to the first slide', () => {
    expect(steps[0]).toMatchObject({
      notes: 'Watch the band',
      bottomThirdText: 'Strap',
      prerender: { why: ['chosen'], live: [] },
    });
    expect(steps[0]!.pptx?.digest).toBe('d'.repeat(64));
    for (const s of steps.slice(1)) {
      expect(s.midi).toBeUndefined();
      expect(s.midiCues).toBeUndefined();
      expect(s.bottomThirdText).toBeUndefined();
      expect(s.audio).toBeUndefined();
      expect(s.prerender).toBeUndefined();
      expect(s.pptx?.digest).toBeUndefined();
      expect(s.pptx?.pending).toBeUndefined();
      expect(s.pptx?.index).toBe(3);
      expect(s.notes).toBe('Watch the band');
    }
  });

  it('the steps still parts are one picture: equal keys with the reveal text in the live set', () => {
    const inputs = { mediaFile: () => undefined, fonts: [] };
    const keys = steps.map((s) => prerenderKey(pictureSource(s, ['lyr'], inputs)));
    expect(new Set(keys).size).toBe(1);
    // Without the live set each step is its own picture (the hidden lines differ): never a stale match.
    expect(new Set(steps.map((s) => prerenderKey(pictureSource(s, [], inputs)))).size).toBe(4);
  });

  it('editing one step changes that slide only (object ids repeat across slides, never within one)', () => {
    const edited = updateObject(p, steps[1]!.id, 'lyr', (o) => ({ ...o, opacity: 0.5 }));
    expect(getSlide(edited, steps[1]!.id)!.objects[1]).toMatchObject({ opacity: 0.5 });
    expect(getSlide(edited, 's1')).toBe(steps[0]);
    expect(getSlide(edited, steps[2]!.id)).toBe(steps[2]);
  });

  it('find rows keep a distinct key per slide although the steps share object ids', () => {
    const matches = findText(p, 'sweet');
    expect(matches).toHaveLength(4);
    const rows = findRows(p, matches);
    expect(new Set(rows.map(findRowKey)).size).toBe(rows.length);
  });

  it('cue labels and thumbnails keep the whole text (owner OQ3)', () => {
    expect(new Set(steps.map((s) => firstText(s))).size).toBe(1);
  });

  it('is a no-op with fewer than two steps, a missing slide or a non-text target', () => {
    const one = pres([{ id: 'x', objects: [text('t', 'Only line')], lyricObjectId: 't' }]);
    expect(canSplitReveal(one.sections[0]!.slides[0]!)).toBe(false);
    expect(splitReveal(one, 'x').p).toBe(one);
    expect(splitReveal(p0, 'nope').p).toBe(p0);
    expect(canSplitReveal(full)).toBe(true);
    expect(canSplitReveal(full, 'title')).toBe(false);
  });

  it('respects the section bound of 5,000 slides: the last steps stay together', () => {
    const filler = Array.from({ length: 4998 }, (_, i) => ({ id: `f${i}`, objects: [] }) as Slide);
    const big = pres([full, ...filler]);
    const out = splitReveal(big, 's1');
    expect(out.p.sections[0]!.slides).toHaveLength(5000);
    const second = out.p.sections[0]!.slides[1]!.objects[1] as TextObject;
    expect(hiddenParas(second).every((h) => !h)).toBe(true);
  });

  it('Show all lines clears one slide; the Slide panel says the step', () => {
    expect(revealInfo(steps[1]!)).toEqual({ shown: 2, total: 4 });
    expect(revealInfo(full)).toBeUndefined();
    const shown = showAllLines(p, steps[0]!.id);
    expect(revealInfo(getSlide(shown, 's1')!)).toBeUndefined();
    expect(getSlide(shown, steps[1]!.id)).toBe(steps[1]);
    expect(showAllLines(p0, 's1')).toBe(p0);
  });

  it("revealCopy keeps the object ids in the same order as the source (track P: a reveal sibling is a no-record slide whose object-id list equals, in order, a recorded slide's)", () => {
    const order = ['z', 'lyr', 'a', 'm'];
    const src: Slide = {
      ...full,
      objects: [
        text('z', 'Zeta'),
        lyric,
        text('a', 'Alpha', { box: box(10, 10, 100, 100) }),
        text('m', 'Mid'),
      ],
    };
    expect(revealCopy(src).objects.map((o) => o.id)).toEqual(order);
    const split = slides(splitReveal(pres([src]), 's1').p);
    expect(split.length).toBeGreaterThan(1);
    for (const s of split) expect(s.objects.map((o) => o.id)).toEqual(order);
    // The copies carry no record; the recorded step 0 is the sibling they match.
    expect(split[0]!.prerender).toBeDefined();
    for (const s of split.slice(1)) expect(s.prerender).toBeUndefined();
  });

  it('revealCopy never shares nested objects with the slide it copies', () => {
    const c = revealCopy(full);
    expect(c.objects[0]).not.toBe(full.objects[0]);
    expect(c.objects[0]).toEqual(full.objects[0]);
  });
});

describe('the translation mark', () => {
  const a = text('a', 'Amazing grace', { origin: { src: 'pptx', role: 'body', ph: 'body:1' } });
  const b = text('b', 'Sublime gracia', { origin: { src: 'pptx', role: 'text' } });
  const mine = text('m', 'Made in ordo');
  const p = pres([{ id: 's', objects: [a, b, mine], lyricObjectId: 'a' }]);

  it('lists imported boxes only, never the lyric box', () => {
    expect(translationChoices(p.sections[0]!.slides[0]!).map((o) => o.id)).toEqual(['b']);
  });
  it('marks one box and unmarks it back to the converter role', () => {
    const on = setTranslationBox(p, 's', 'b');
    expect(getSlide(on, 's')!.objects[1]!.origin?.role).toBe('translation');
    const off = setTranslationBox(on, 's', undefined);
    expect(getSlide(off, 's')!.objects[1]!.origin?.role).toBe('text');
    expect(setTranslationBox(p, 's', 'm')).toBe(p);
    expect(setTranslationBox(p, 's', 'a')).toBe(p);
    expect(setTranslationBox(p, 's', undefined)).toBe(p);
  });
});

describe('Re-flow lyrics', () => {
  const lyr = (id: string, t: string, extra: Partial<TextObject> = {}) => text(id, t, extra);
  const sl = (id: string, t: string, extra: Partial<Slide> = {}): Slide => ({
    id,
    objects: [lyr(`${id}-t`, t)],
    lyricObjectId: `${id}-t`,
    ...extra,
  });

  it('cuts every n lines, blank lines staying with the lines before them', () => {
    expect(linePieces('a\nb\nc\nd\ne', 2)).toEqual([
      [0, 3],
      [4, 7],
      [8, 9],
    ]);
    expect(linePieces('a\n\nb\nc', 1)).toEqual([
      [0, 2],
      [3, 4],
      [5, 6],
    ]);
  });

  it('joins a section and cuts it again, keeping formatting and writing linesPerSlide', () => {
    const bold = sl('a', 'One\nTwo', {});
    (bold.objects[0] as TextObject).runs = [{ start: 0, end: 3, fontWeight: 700 }];
    const p = pres([bold, sl('b', 'Three'), sl('c', 'Four\nFive')]);
    const { p: out, skipped } = reflowSong(p, 3);
    expect(skipped).toBe(0);
    expect(out.linesPerSlide).toBe(3);
    const texts = out.sections[0]!.slides.map((s) => (s.objects[0] as TextObject).text);
    expect(texts).toEqual(['One\nTwo\nThree', 'Four\nFive']);
    expect(out.sections[0]!.slides[0]!.id).toBe('a');
    expect((out.sections[0]!.slides[0]!.objects[0] as TextObject).runs).toEqual([
      { start: 0, end: 3, fontWeight: 700 },
    ]);
  });

  it('skips a section whose later slides carry their own settings, and anything not a song', () => {
    const p = pres([sl('a', 'One'), sl('b', 'Two', { notes: 'keep me' })], 'song', [
      sl('c', 'X'),
      sl('d', 'Y'),
    ]);
    const { p: out, skipped } = reflowSong(p, 4);
    expect(skipped).toBe(1);
    expect(out.sections[0]!.slides.map((s) => s.id)).toEqual(['a', 'b']);
    expect(out.sections[1]!.slides.map((s) => (s.objects[0] as TextObject).text)).toEqual(['X\nY']);
    const slidesP = pres([sl('a', 'One'), sl('b', 'Two')], 'slides');
    expect(reflowSong(slidesP, 2).p).toBe(slidesP);
    expect(reflowSong(p, 0).p).toBe(p);
    expect(reflowSong(p, 13).p).toBe(p);
  });

  it('skips a section whose later slide has any stored field of its own: every Slide field, auto-advance, clear and draw included (closing review)', () => {
    // One value per Slide field a later slide can carry; its id, objects and lyric object are what a re-flow re-cuts.
    const own: Record<string, Partial<Slide>> = {
      backgroundMediaId: { backgroundMediaId: 'm1' },
      backgroundBefore: { backgroundBefore: { mediaId: 'm1' } },
      clearBackground: { clearBackground: true },
      durationMs: { durationMs: 8000 },
      notes: { notes: 'keep me' },
      bottomThirdText: { bottomThirdText: 'strap' },
      overrides: { overrides: ['x'] },
      hidden: { hidden: true },
      transition: { transition: { kind: 'cut' } as Slide['transition'] },
      pptx: { pptx: {} as Slide['pptx'] },
      imported: { imported: {} as Slide['imported'] },
      scripture: {
        scripture: { ref: {}, text: 't', fetchedAt: 'x', provider: 'p' } as unknown as Slide['scripture'],
      },
      audio: { audio: {} as Slide['audio'] },
      midiCues: { midiCues: [{}] as unknown as Slide['midiCues'] },
      midi: { midi: {} as Slide['midi'] },
      onShow: { onShow: { music: { fade: true } } },
      prerender: { prerender: {} as Slide['prerender'] },
      draw: { draw: 'live' },
      cut: { cut: ['line'] },
      // 0.16.0 SO-3: a ProPresenter slide label and hot key are the slide's own too.
      label: { label: 'Intro' },
      hotKey: { hotKey: 'Q' },
      layout: { layout: 'points' },
      theme: { theme: 't' },
      secondOf: { secondOf: { by: 'Sam', of: 'a' } },
      song: { song: {} as Slide['song'] },
      build: { build: [{ start: 'click', ms: 0, effect: 'fade' }] },
    };
    const recut = new Set(['id', 'objects', 'lyricObjectId']);
    expect(
      Object.keys(SlideSchema.shape)
        .filter((k) => !recut.has(k))
        .sort(),
    ).toEqual(Object.keys(own).sort());
    for (const [field, extra] of Object.entries(own)) {
      const p = pres([sl('a', 'One'), sl('b', 'Two'), sl('c', 'Three', extra)]);
      const { p: out, skipped } = reflowSong(p, 4);
      expect({ field, skipped }).toEqual({ field, skipped: 1 });
      expect(out.sections[0]!.slides).toEqual(p.sections[0]!.slides);
    }
  });

  it('keeps as it is a section one of whose slides a service hides (hiddenSlides), first slide included', () => {
    const p = pres([sl('a', 'One'), sl('b', 'Two')], 'song', [sl('c', 'X'), sl('d', 'Y')]);
    for (const named of ['b', 'a']) {
      const { p: out, skipped } = reflowSong(p, 4, { kept: new Set([named]) });
      expect(skipped).toBe(1);
      expect(out.sections[0]!.slides).toEqual(p.sections[0]!.slides);
      expect(out.sections[1]!.slides.map((s) => (s.objects[0] as TextObject).text)).toEqual(['X\nY']);
    }
    // Named in another presentation's service: not this one's.
    expect(reflowSong(p, 4, { kept: new Set(['zz']) }).skipped).toBe(0);
  });

  it('serviceHiddenSlides: the slide ids the services of the library hide in this presentation', () => {
    const item = (presentationId: string, hiddenSlides?: string[]) => ({
      id: `i${presentationId}`,
      kind: 'presentation' as const,
      presentationId,
      ...(hiddenSlides ? { hiddenSlides } : {}),
    });
    const playlists = [
      { id: 'l1', name: 'A', items: [item('p', ['b']), item('q', ['c'])] },
      { id: 'l2', name: 'B', items: [item('p', ['d', 'b']), item('p'), { id: 'x', kind: 'blank' }] },
    ] as unknown as Playlist[];
    expect([...serviceHiddenSlides(playlists, 'p')].sort()).toEqual(['b', 'd']);
    expect(serviceHiddenSlides([], 'p').size).toBe(0);
  });
});
