import {
  DEFAULT_THEME,
  parseLyrics,
  Presentation,
  type Slide,
  songFromParsed,
  type TextObject,
  TRANSLATION_ROLE,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { CREDITS_ROLE, type LinesLeft, linesLeftText, linesOf } from '../src/views/editor/ops/deckLines.ts';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import {
  setSongLines,
  setSongLook,
  slidesBySection,
  songAt,
  songSlides,
  songToAdd,
} from '../src/views/editor/ops/deckSongs.ts';
import { reflowSong } from '../src/views/editor/ops/song.ts';

/** "Lines per slide" of a song in a deck: what may differ between a section's slides, two languages, and what is said. */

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

v2 c
v2 d
`;

type Edit = (s: Slide, code: string, i: number) => Partial<Slide> | undefined;
function library(edit: Edit = () => undefined, lyrics = LYRICS): Presentation {
  const song = songFromParsed(parseLyrics(lyrics), { title: 'Grace', theme: DEFAULT_THEME });
  return Presentation.parse({
    ...song,
    rev: 4,
    backgroundMediaId: 'waves',
    meta: { tags: [], author: 'A. Writer', ccli: '123' },
    sections: song.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s, i) => ({ ...s, ...edit(s, sec.short!, i) })),
    })),
  });
}

const deckOf = (slides: Slide[]): Presentation =>
  Presentation.parse({
    id: 'deck',
    title: 'Youth night',
    kind: 'slides',
    meta: { tags: [], look: DEFAULT_LOOK },
    sections: [{ id: 'sec', label: 'Slides', short: 'S', slides }],
  });
const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const inDeck = (song: Presentation, order = 'v1 c v2 c') =>
  deckOf(songSlides(song, deckOf([]), { look: 'song', order }));
/** `edit` put on the slides of a deck that is there already. */
const edited = (p: Presentation, edit: Edit): Presentation =>
  deckOf(
    all(p).map((s) => {
      const part = songAt(p, s.id)!.part;
      return {
        ...s,
        ...edit(
          s,
          part.code,
          part.slides.findIndex((x) => x.id === s.id),
        ),
      };
    }),
  );
const use = (p: Presentation) => all(p)[0]!.song!.use;
const lines = (p: Presentation, n: number, anyway = false) => setSongLines(p, use(p), n, { anyway });
const parts = (p: Presentation) => songAt(p, all(p)[0]!.id)!.song.parts;
const texts = (s: Slide) =>
  s.objects.filter((o): o is TextObject => o.type === 'text' && o.origin?.role !== CREDITS_ROLE);
/** The slides of each singing of `code`, a slide as its boxes' words. */
const words = (p: Presentation, code: string) =>
  parts(p)
    .filter((x) => x.code === code)
    .map((x) =>
      x.slides.map((s) =>
        texts(s)
          .map((o) => o.text)
          .join(' | '),
      ),
    );
const whys = (left: readonly LinesLeft[]) => left.map((x) => `${x.code} ${x.why}`);

describe('what slides of a section may have of their own', () => {
  it('a label from ProPresenter, in a deck made before too, and stays with the slide that keeps its words', () => {
    const p = edited(inDeck(library()), (_s, code, i) => ({ label: `${code} slide ${i + 1}` }));
    const two = lines(p, 2);
    expect(two.p).toBe(p);
    const four = lines(p, 4);
    expect(four.left).toEqual([]);
    expect(words(four.p, 'C')).toEqual([['c a\nc b\nc c\nc d'], ['c a\nc b\nc c\nc d']]);
    expect(all(four.p).map((s) => s.label)).toEqual([undefined, undefined, undefined, undefined]);
    const back = lines(lines(four.p, 1).p, 2).p;
    expect(words(back, 'V1')).toEqual(words(p, 'V1'));
    // A section that was not cut keeps its labels.
    const some = edited(inDeck(library(undefined, `${LYRICS}\nBridge\nb a\n`), 'v1 b'), (_s, code) => ({
      label: code,
    }));
    expect(parts(lines(some, 4).p).find((x) => x.code === 'B')!.slides[0]!.label).toBe('B');
  });

  it('what only a service reads, and where the slide came from', () => {
    const p = edited(inDeck(library()), (_s, _c, i) => ({
      hotKey: `Digit${i}`,
      bottomThirdText: `stream ${i}`,
      overrides: [`style.${i}`],
      cut: [`left out ${i}`],
      ...(i ? { draw: 'picture' as const, clearBackground: true } : {}),
      pptx: { fileId: 'f', index: i, version: 1, class: 'native' as const },
    }));
    const r = lines(p, 4);
    expect(r.left).toEqual([]);
    expect(all(r.p)[0]!.bottomThirdText).toBeUndefined();
    expect(all(r.p)[0]!.hotKey).toBeUndefined();
  });

  it('a song of the library itself is still not re-flowed over labels and hot keys (Booth)', () => {
    expect(
      reflowSong(
        library((_s, _c, i) => ({ label: `Slide ${i}` })),
        4,
      ).skipped,
    ).toBe(3);
    expect(
      reflowSong(
        library((_s, _c, i) => (i ? { hotKey: 'A' } : undefined)),
        4,
      ).skipped,
    ).toBe(3);
  });

  it('a transition, time or animation of the first slide stays at the start of the section', () => {
    const fade = { transition: { kind: 'crossfade' as const, ms: 900 }, durationMs: 4000 };
    const p = edited(inDeck(library()), (_s, _c, i) => (i ? undefined : fade));
    const one = lines(p, 1);
    expect(one.left).toEqual([]);
    expect(parts(one.p)[0]!.slides.map((s) => [!!s.transition, s.durationMs])).toEqual([
      [true, 4000],
      [false, undefined],
      [false, undefined],
      [false, undefined],
    ]);
  });

  it('what all slides of the section have is on all of them after the cut', () => {
    const p = edited(inDeck(library()), () => ({ transition: { kind: 'cut' }, durationMs: 4000 }));
    const one = lines(p, 1);
    expect(one.left).toEqual([]);
    expect(all(one.p).every((s) => s.transition?.kind === 'cut' && s.durationMs === 4000)).toBe(true);
  });

  it('nothing at all where the slides have the lines asked for already', () => {
    const p = edited(inDeck(library()), (_s, _c, i) => (i ? { transition: { kind: 'cut' } } : undefined));
    expect(lines(p, 2)).toEqual({ p, left: [] });
  });
});

it('words on a slide made for fewer lines get smaller where they would not fit', () => {
  const p = inDeck(library());
  expect(texts(all(p)[0]!)[0]!.style.autofit).not.toBe('shrink');
  expect(texts(all(lines(p, 4).p)[0]!)[0]!.style.autofit).toBe('shrink');
  expect(texts(all(lines(p, 1).p)[0]!)[0]!.style.autofit).not.toBe('shrink');
});

describe('fewer lines', () => {
  it('are no matter of what the slides have in common: each is cut for itself, with what it had', () => {
    const song = library((s, _c, i) => ({
      durationMs: 1000 * (i + 1),
      audio: { mediaId: `a${i}` },
      notes: `note ${i}`,
      objects: [
        ...s.objects,
        {
          id: 'pic',
          type: 'image',
          mediaId: `m${i}`,
          box: { x: 0, y: 0, w: 200, h: 200, rotation: 0 },
          fit: 'contain',
          opacity: 1,
          radius: 0,
        },
      ],
    }));
    const p = edited(inDeck(song), (_s, _c, i) => ({ audio: { mediaId: `a${i}` } }));
    expect(lines(p, 4).left).toHaveLength(3);
    const r = lines(p, 1);
    expect(r.left).toEqual([]);
    expect(
      parts(r.p)[0]!.slides.map((s) => [
        texts(s)[0]!.text,
        s.durationMs,
        s.audio?.mediaId,
        s.notes,
        s.objects.flatMap((o) => (o.type === 'image' ? [o.mediaId] : [])).join(),
      ]),
    ).toEqual([
      ['v1 a', 1000, 'a0', 'note 0', 'm0'],
      ['v1 b', 1000, undefined, undefined, 'm0'],
      ['v1 c', 2000, 'a1', 'note 1', 'm1'],
      ['v1 d', 2000, undefined, undefined, 'm1'],
    ]);
  });
});

describe('settings that differ', () => {
  const bg = (i: number): Partial<Slide> => (i ? { backgroundMediaId: 'fire' } : {});
  const cases: [string, Edit, string][] = [
    ['transition', (_s, _c, i) => (i ? { transition: { kind: 'cut' } } : undefined), 'a transition'],
    ['background', (_s, _c, i) => bg(i), 'a background'],
    ['timing', (_s, _c, i) => ({ durationMs: 1000 * (i + 1) }), 'a time'],
    ['layout', (_s, _c, i) => (i ? { layout: 'quote' } : undefined), 'a layout'],
    [
      'animation',
      (s, _c, i) =>
        i
          ? { build: [{ start: 'click', ms: 500, effect: 'fade', target: { objectId: s.objects[0]!.id } }] }
          : undefined,
      'an animation',
    ],
  ];
  it.each(cases)('%s: the section stays, and "Change anyway" takes the first slide’s', (why, edit, said) => {
    const p = edited(inDeck(library()), (s, code, i) => (code === 'V2' ? edit(s, code, i) : undefined));
    const r = lines(p, 4);
    expect(whys(r.left)).toEqual([`V2 ${why}`]);
    expect(words(r.p, 'V2')).toEqual(words(p, 'V2'));
    expect(words(r.p, 'V1')).toEqual([['v1 a\nv1 b\nv1 c\nv1 d']]);
    const text = linesLeftText(r.left)!;
    expect(text.anyway).toBe(true);
    expect(text.text).toContain(`Verse 2 was left as it is: one of its slides has ${said}`);
    const done = lines(r.p, 4, true);
    expect(done.left).toEqual([]);
    const first = parts(p).find((x) => x.code === 'V2')!.slides[0]!;
    const [slide, ...none] = parts(done.p).find((x) => x.code === 'V2')!.slides;
    expect(none).toEqual([]);
    expect(texts(slide!)[0]!.text).toBe('v2 a\nv2 b\nv2 c\nv2 d');
    for (const k of ['transition', 'backgroundMediaId', 'durationMs', 'layout', 'build'] as const)
      expect(slide![k]).toEqual(first[k]);
  });

  it('a background of the slide’s own kind, a full shape at the bottom', () => {
    const plate = (id: string, r: number) => ({
      id,
      type: 'shape' as const,
      shape: 'rect' as const,
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      opacity: 1,
      radius: 0,
      fill: { r, g: 0, b: 0, a: 1 },
      origin: { src: 'pro7' as const, role: 'bg' },
    });
    const p = edited(inDeck(library(), 'v1'), (s, _c, i) =>
      i || s.song!.code !== 'V1' ? undefined : { objects: [plate('bg', 9), ...s.objects] },
    );
    expect(whys(lines(p, 4).left)).toEqual(['V1 background']);
    const one = lines(lines(p, 4, true).p, 1).p;
    expect(
      parts(one)
        .find((x) => x.code === 'V1')!
        .slides.map((s) => s.objects[0]!.type),
    ).toEqual(['shape', 'shape', 'shape', 'shape']);
  });
});

describe('content that would be lost', () => {
  const picture = {
    id: 'pic',
    type: 'image' as const,
    mediaId: 'm',
    box: { x: 0, y: 0, w: 200, h: 200, rotation: 0 },
    fit: 'contain' as const,
    opacity: 1,
    radius: 0,
  };
  const second: (e: Edit) => Edit = (e) => (s, c, i) => (c === 'C' && i ? e(s, c, i) : undefined);
  const cases: [string, Edit, string][] = [
    [
      'picture',
      (s) => ({ objects: [...s.objects, picture] }),
      'one of its slides has a picture of its own. Delete the picture',
    ],
    [
      'sound',
      () => ({ audio: { mediaId: 'a' } }),
      'one of its slides has a sound of its own. Remove the sound',
    ],
    [
      'text',
      (s) => ({
        objects: [
          ...s.objects,
          {
            ...(s.objects[0] as TextObject),
            id: 't',
            text: 'clap',
            box: { x: 9, y: 9, w: 99, h: 50, rotation: 0 },
          },
        ],
      }),
      'one of its slides has a text box of its own. Delete that text box',
    ],
    ['hidden', () => ({ hidden: true }), 'only some of its slides are hidden. Show the hidden slides'],
    [
      'reveal',
      (s) => ({
        objects: s.objects.map((o) => (o.type === 'text' ? { ...o, paras: [null, { hidden: true }] } : o)),
      }),
      'its lines appear one by one.',
    ],
  ];
  it.each(cases)('%s: never changed, not anyway either, and what to do is said', (why, edit, said) => {
    const p = edited(inDeck(library()), second(edit));
    for (const anyway of [false, true]) {
      const r = lines(p, 4, anyway);
      expect(whys(r.left)).toEqual([`C ${why}`]);
      expect(parts(r.p).filter((x) => x.code === 'C')).toEqual(parts(p).filter((x) => x.code === 'C'));
    }
    const text = linesLeftText(lines(p, 4).left)!;
    expect(text.anyway).toBe(false);
    expect(text.text).toContain(`Chorus was left as it is: ${said}`);
  });

  it('a slide without words stays between the words before and after it', () => {
    const p = edited(inDeck(library(undefined, 'Verse 1\na\n\nb\n\nx\n\nc\n\nd\n'), 'v1'), (s, _c, i) =>
      i === 2 ? { objects: s.objects.map((o) => (o.type === 'text' ? { ...o, text: '' } : o)) } : undefined,
    );
    expect(words(lines(p, 4).p, 'V1')).toEqual([['a\nb', '', 'c\nd']]);
  });
});

/** A song whose slides have a second box under the lyrics. */
const ZH: Record<string, string[]> = {
  V1: ['奇异恩典\n何等甘甜', '我罪已得赦免\n前我失丧'],
  C: ['瞎眼今得看见\n如此恩典', '使我敬畏\n使我心得安慰'],
  V2: ['初信之时\n即蒙恩惠', '真是何等宝贵\n许多危险'],
};
const under = (s: Slide, text: string, role?: string): Partial<Slide> => ({
  objects: [
    ...s.objects.map((o) => ({ ...o, box: { x: 100, y: 100, w: 1720, h: 400, rotation: 0 } })),
    {
      ...(s.objects[0] as TextObject),
      id: `${s.id}-zh`,
      text,
      box: { x: 100, y: 600, w: 1720, h: 300, rotation: 0 },
      ...(role ? { origin: { src: 'pro7' as const, role } } : {}),
    },
  ],
});
const bilingual = (zh: (code: string, i: number) => string = (c, i) => ZH[c]![i]!, lyrics = LYRICS) =>
  library((s, code, i) => under(s, zh(code, i)), lyrics);

describe('two languages', () => {
  it('are cut in step, both ways, each in its own box', () => {
    const p = inDeck(bilingual());
    expect(linesOf(slidesBySection(parts(p)))).toBe(2);
    const four = lines(p, 4);
    expect(four.left).toEqual([]);
    expect(words(four.p, 'V1')).toEqual([
      ['v1 a\nv1 b\nv1 c\nv1 d | 奇异恩典\n何等甘甜\n我罪已得赦免\n前我失丧'],
    ]);
    const one = lines(four.p, 1).p;
    expect(words(one, 'C')[0]).toEqual([
      'c a | 瞎眼今得看见',
      'c b | 如此恩典',
      'c c | 使我敬畏',
      'c d | 使我心得安慰',
    ]);
    expect(words(one, 'C')[1]).toEqual(words(one, 'C')[0]);
    const back = lines(one, 2).p;
    for (const c of ['V1', 'C', 'V2']) expect(words(back, c)).toEqual(words(p, c));
  });

  it('with one line for every two of the other', () => {
    const p = inDeck(bilingual((c, i) => ZH[c]![i]!.replace('\n', '')));
    const four = lines(p, 4);
    expect(four.left).toEqual([]);
    expect(words(four.p, 'V1')).toEqual([
      ['v1 a\nv1 b\nv1 c\nv1 d | 奇异恩典何等甘甜\n我罪已得赦免前我失丧'],
    ]);
    expect(words(lines(four.p, 2).p, 'V1')).toEqual(words(p, 'V1'));
    // Two lines that share one cannot be taken apart.
    const one = lines(four.p, 1);
    expect(whys(one.left)).toEqual([]);
    expect(words(one.p, 'V1')).toEqual(words(p, 'V1'));
    expect(whys(lines(one.p, 1).left)).toEqual(['V1 languages', 'C languages', 'V2 languages']);
  });

  it('stay where their lines do not go into each other, or one has none', () => {
    const odd = inDeck(bilingual((c, i) => (c === 'V2' && i ? '一\n二\n三' : ZH[c]![i]!)));
    const r = lines(odd, 4, true);
    expect(whys(r.left)).toEqual(['V2 languages']);
    expect(words(r.p, 'V2')).toEqual(words(odd, 'V2'));
    expect(linesLeftText(r.left)).toEqual({
      text: 'Verse 2 was left as it is: its two languages don’t have matching lines on every slide. Give both languages the same number of lines on each slide, then try again.',
      anyway: false,
    });
    const none = library((s, c, i) => (c === 'V1' && i ? undefined : under(s, ZH[c]![i]!)));
    const q = inDeck(none);
    expect(whys(lines(q, 4).left)).toHaveLength(1);
    expect(words(lines(q, 4).p, 'V1')).toEqual(words(q, 'V1'));
  });

  it('a line that is the same twice in one language is still sung twice', () => {
    const p = inDeck(bilingual((c, i) => (c === 'C' ? '哈利路亚\n阿们' : ZH[c]![i]!)));
    expect(words(lines(p, 4).p, 'C')[0]).toEqual(['c a\nc b\nc c\nc d | 哈利路亚\n阿们\n哈利路亚\n阿们']);
  });

  it('on sections of one slide each', () => {
    const song = reflowSong(library(), 4).p;
    const two = Presentation.parse({
      ...song,
      sections: song.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((s) => ({ ...s, ...under(s, ZH[sec.short!]!.join('\n')) })),
      })),
    });
    expect(words(lines(inDeck(two), 2).p, 'V1')).toEqual(words(inDeck(bilingual()), 'V1'));
  });

  it('a name of the church and the section’s name are no language', () => {
    for (const still of [() => 'Grace Church', (c: string) => (c === 'C' ? 'Chorus' : 'Verse 1')]) {
      const p = inDeck(bilingual(still));
      const four = lines(p, 4);
      expect(four.left).toEqual([]);
      expect(words(four.p, 'V1')).toEqual([[`v1 a\nv1 b\nv1 c\nv1 d | ${still('V1')}`]]);
      expect(words(lines(four.p, 2).p, 'V1')[0]).toEqual([
        `v1 a\nv1 b | ${still('V1')}`,
        `v1 c\nv1 d | ${still('V1')}`,
      ]);
    }
  });

  it('a box that is the same on both slides of the only section is asked about, unless it is marked as the translation', () => {
    const lyrics = 'Chorus\nholy\n\nworthy\n';
    expect(
      whys(
        lines(
          inDeck(
            bilingual(() => '圣哉', lyrics),
            'c',
          ),
          2,
        ).left,
      ),
    ).toEqual(['C unsure']);
    const marked = library((s) => under(s, '圣哉', TRANSLATION_ROLE), lyrics);
    expect(words(lines(inDeck(marked, 'c'), 2).p, 'C')).toEqual([['holy\nworthy | 圣哉\n圣哉']]);
  });

  it('the words are found where the import took the church’s name for the lyrics', () => {
    const song = library((s, c, i) => {
      const made = under(s, 'Grace Church').objects!;
      const zh = under(s, ZH[c]![i]!).objects![1]!;
      return {
        objects: [...made, { ...zh, id: `${s.id}-2`, box: { ...zh.box, y: 20 } } as TextObject],
        lyricObjectId: made[1]!.id,
      };
    });
    const p = inDeck(song);
    expect(linesOf(slidesBySection(parts(p)))).toBe(2);
    expect(words(lines(p, 4).p, 'V1')).toEqual([
      ['v1 a\nv1 b\nv1 c\nv1 d | Grace Church | 奇异恩典\n何等甘甜\n我罪已得赦免\n前我失丧'],
    ]);
  });
});

describe('the song around it', () => {
  it('keeps notes, each singing its own, credits once, hidden sections and the background', () => {
    const bare = inDeck(library(), 'v1 c c');
    const p = deckOf(all(bare).map((s, i) => ({ ...s, notes: `note ${i}` })));
    expect(
      all(p)
        .map((s) => s.song!.code + (s.hidden ? '-' : ''))
        .join(' '),
    ).toBe('V1 V1 C C V2- V2- C C');
    const r = lines(p, 4);
    expect(r.left).toEqual([]);
    expect(all(r.p).map((s) => [s.song!.code, !!s.hidden, s.notes])).toEqual([
      ['V1', false, 'note 0\nnote 1'],
      ['C', false, 'note 2\nnote 3'],
      ['V2', true, 'note 4\nnote 5'],
      ['C', false, 'note 6\nnote 7'],
    ]);
    const one = lines(r.p, 1).p;
    for (const q of [r.p, one]) {
      expect(all(q).every((s) => s.backgroundMediaId === 'waves')).toBe(true);
      expect(
        all(q).flatMap((s, i) => (s.objects.some((o) => o.origin?.role === CREDITS_ROLE) ? [i] : [])),
      ).toEqual([0]);
      expect(
        parts(q)
          .filter((x) => x.hidden)
          .map((x) => x.code),
      ).toEqual(['V2']);
      expect(
        all(q)
          .flatMap((s) => (s.notes ?? '').split('\n'))
          .filter(Boolean),
      ).toHaveLength(8);
    }
  });

  it('a song put in with its lines chosen follows the same rules, and says what it left', () => {
    const song = bilingual((c, i) => (c === 'V2' && i ? '一\n二\n三' : ZH[c]![i]!));
    const made = songToAdd(song, deckOf([]), { look: 'song', lines: 4, order: 'v1 c v2 c' });
    expect(whys(made.left)).toEqual(['V2 languages']);
    expect(words(deckOf(made.slides), 'V1')[0]).toHaveLength(1);
    // A transition is not taken to the deck's look: nothing is in the way there.
    const faded = library((_s, _c, i) => (i ? { transition: { kind: 'cut' } } : undefined));
    expect(whys(songToAdd(faded, deckOf([]), { look: 'song', lines: 4 }).left)).toEqual([
      'V1 transition',
      'C transition',
      'V2 transition',
    ]);
    const deck = songToAdd(faded, deckOf([]), { look: 'deck', lines: 4 });
    expect(deck.left).toEqual([]);
    expect(deck.slides).toHaveLength(3);
  });

  it('a hidden section of the library stays hidden when it is cut', () => {
    const song = library((_s, c) => (c === 'C' ? { hidden: true } : undefined));
    const made = songToAdd(song, deckOf([]), { look: 'song', lines: 1, order: 'v1 v2' });
    expect(made.slides.filter((s) => s.song!.code === 'C').map((s) => !!s.hidden)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it('after a change of the look too, each language back in its own box', () => {
    const song = bilingual();
    const p = inDeck(song);
    const themed = setSongLook(lines(p, 4).p, use(p), { kind: 'deck' });
    const back = setSongLook(themed, use(p), { kind: 'song', song });
    expect(words(back, 'V1')).toEqual(words(lines(p, 4).p, 'V1'));
    expect(words(lines(back, 2).p, 'V1')).toEqual(words(p, 'V1'));
    expect(all(back).filter((s) => s.objects.some((o) => o.origin?.role === CREDITS_ROLE))).toHaveLength(1);
  });
});

describe('the message', () => {
  const left = (...x: [string, LinesLeft['why']][]) =>
    linesLeftText(x.map(([label, why]) => ({ code: label, label, why })));

  it('is short for several sections, and keeps apart what can be changed anyway', () => {
    expect(left()).toBeUndefined();
    expect(left(['Verse 1', 'transition'], ['Verse 2', 'transition'])).toEqual({
      text: 'Verse 1 and Verse 2 were left as they are: some of their slides have a transition of their own. “Change anyway” gives each the transition of its first slide.',
      anyway: true,
    });
    expect(
      left(['Verse 1', 'background'], ['Verse 2', 'timing'], ['Chorus', 'timing'], ['Bridge', 'timing'])!
        .text,
    ).toBe(
      'Verse 1, Verse 2 and 2 more were left as they are. In Verse 1, one of its slides has a background of its own. “Change anyway” gives each the settings of its first slide.',
    );
    expect(left(['Verse 1', 'picture'], ['Chorus', 'transition'])).toEqual({
      text: 'Verse 1 was left as it is: one of its slides has a picture of its own. Delete the picture or put it on every slide of the section, then try again. Chorus was left as it is: one of its slides has a transition of its own. “Change anyway” gives it the transition of its first slide.',
      anyway: true,
    });
  });
});
