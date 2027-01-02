/** Words in the deck's own colours on a background that changes (design/31 §4.8c). */
import { Presentation, type Rgba, type Slide, type SlideObject, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import { CARD_OUTLINE, CARD_SHADOW } from '../src/lib/textValues.ts';
import { autoInk, autoRole } from '../src/lib/autoInk.ts';
import {
  applyDeckLook,
  DEFAULT_LOOK,
  LOOK_PRESETS,
  lookOf,
  plainBackdrop,
} from '../src/views/editor/ops/deckLook.ts';
import { type LayoutId, layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { atRisk, onPicture, readableSlide, readably } from '../src/views/editor/ops/readableText.ts';
import {
  putCountdown,
  removeCountdown,
  replaceBackground,
  setBackgroundFrom,
  setSlideColor,
} from '../src/views/editor/ops/slides.ts';

const c = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
const NAVY = c(12, 20, 50);
const WHITE = c(255, 255, 255);
const RED = c(200, 30, 30);
const WORDS = {
  title: 'T',
  subtitle: 'S',
  body: 'one\ntwo',
  right: 'r',
  caption: 'c',
  items: ['a', 'b', 'c', 'd'],
  when: ['1', '2', '3', '4'],
};
const deck = (slides: Slide[], meta: object = {}): Presentation =>
  Presentation.parse({
    id: 'd',
    rev: 1,
    title: 'D',
    kind: 'slides',
    meta: { tags: [], ...meta },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    themeId: 't',
    archived: false,
    source: { kind: 'manual' },
  });
const first = (p: Presentation) => p.sections[0]!.slides[0]!;
const box = (s: Slide, ph: string) => s.objects.find((o) => o.origin?.ph === ph) as TextObject;
const made = (id: LayoutId, look = DEFAULT_LOOK) => layoutSlide(id, look, WORDS);
const painted = (p: Presentation, color: Rgba, scope: 'slide' | 'all' = 'slide') =>
  readably((q) => setSlideColor(q, first(q).id, color, scope))(p);
const withObject = (s: Slide, o: object, at = s.objects.length): Slide => ({
  ...s,
  objects: [...s.objects.slice(0, at), o as SlideObject, ...s.objects.slice(at)],
});

describe('another background colour', () => {
  it('leaves no words of any layout in any theme hidden, and back gives the slide as it was', () => {
    const looks = LOOK_PRESETS.map((x) => ({ ...DEFAULT_LOOK, ...x.look }));
    for (const look of looks)
      for (const id of ['title', 'points', 'quote', 'columns', 'number', 'steps', 'timeline'] as const)
        for (const bg of [NAVY, WHITE, RED, c(128, 128, 128), c(250, 220, 90)]) {
          const p = deck([made(id, look)], { look });
          const q = painted(p, bg);
          for (const o of first(q).objects)
            if (o.type === 'text') expect(contrastRatio(o.style.color, bg), id).toBeGreaterThanOrEqual(3);
          expect(first(painted(q, look.background)).objects).toEqual(first(p).objects);
        }
  });

  it('works in a deck of one slide that names no look', () => {
    const p = deck([made('title')]);
    const q = painted(p, NAVY);
    expect(autoRole(box(first(q), 'title').style.color)).toBe('title');
    expect(lookOf(q).title).toEqual(DEFAULT_LOOK.title);
    expect(first(painted(q, WHITE)).objects).toEqual(first(p).objects);
  });

  it('changes every slide with scope all', () => {
    const q = painted(deck([made('title'), made('points')]), NAVY, 'all');
    for (const s of q.sections[0]!.slides)
      expect(contrastRatio(box(s, 'title').style.color, NAVY)).toBeGreaterThan(10);
  });

  it('never touches a colour someone chose, and a word of a colour of its own', () => {
    const s = made('points');
    const title = box(s, 'title');
    title.style = { ...title.style, color: c(40, 30, 30) };
    const body = box(s, 'body');
    body.runs = [
      { start: 0, end: 3, color: RED },
      { start: 4, end: 7, color: body.style.color },
    ] as TextObject['runs'];
    const q = first(painted(deck([s]), NAVY));
    expect(box(q, 'title').style.color).toEqual(c(40, 30, 30));
    expect(box(q, 'body').runs!.map((r) => r.color)).toEqual([RED, box(q, 'body').style.color]);
    // White that was chosen on a dark slide is not taken for what was put there for them.
    const dark = first(painted(deck([made('title')]), NAVY));
    box(dark, 'title').style.color = WHITE;
    expect(box(first(painted(deck([dark]), WHITE)), 'title').style.color).toEqual(WHITE);
  });

  it('leaves words with a box of their own, on a shape, or from a file', () => {
    const plain = made('title');
    const t = box(plain, 'title');
    const filled = { ...t, id: 'f', style: { ...t.style, fill: { color: WHITE, radius: 0 } } };
    const shape = {
      id: 'sh',
      type: 'shape',
      shape: 'rect',
      box: box(plain, 'subTitle').box,
      fill: WHITE,
      opacity: 1,
      radius: 0,
    };
    const file = { ...t, id: 'x', origin: { src: 'pptx', ph: 'title' } };
    const { layout: _l, ...own } = withObject(withObject(withObject(plain, filled), file), shape, 1);
    const q = first(painted(deck([own as Slide]), NAVY));
    const colour = (id: string) => (q.objects.find((o) => o.id === id) as TextObject).style.color;
    expect(colour('f')).toEqual(DEFAULT_LOOK.title);
    expect(colour('x')).toEqual(DEFAULT_LOOK.title);
    expect(box(q, 'subTitle').style.color).toEqual(DEFAULT_LOOK.body);
    expect(autoRole(colour(t.id))).toBe('title');
  });

  it('leaves the words on a full-screen image, which are on its shade', () => {
    const p = deck([made('photo')]);
    expect(box(first(painted(p, WHITE)), 'title').style.color).toEqual(WHITE);
  });

  it('follows a theme chosen later where its colour can be read, and the slide keeps its own background', () => {
    const night = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Night')!.look };
    const q = applyDeckLook(painted(deck([made('title'), made('points'), made('points')]), NAVY), night);
    expect(plainBackdrop(first(q))!.fill).toEqual(NAVY);
    expect(box(first(q), 'title').style.color).toEqual(night.title);
  });
});

describe('a picture, video or countdown behind words', () => {
  it('changes no colour, and its words are looked at', () => {
    const p = deck([made('title')]);
    const q = readably((x) => putCountdown(x, first(x).id, 'cd', () => true))(p);
    expect(box(first(q), 'title').style).toEqual(box(first(p), 'title').style);
    expect(atRisk(q, first(q)).map((o) => o.text)).toEqual(['T', 'S']);
    const back = readably((x) => removeCountdown(x, first(x).id, () => true))(q);
    expect(first(back).objects).toEqual(first(p).objects);
    const r = readably((x) =>
      replaceBackground(x, first(x).id, { id: 'm', width: 1920, height: 1080 }, 'slide'),
    )(p);
    expect(atRisk(r, first(r))).toHaveLength(2);
    expect(readableSlide(r, first(r))).toBe(first(r));
  });
});

describe('words made readable on a picture', () => {
  const on = (samples: Rgba[]) => {
    const p = replaceBackground(deck([made('title')]), 'x', { id: 'm' }, 'slide');
    const q = replaceBackground(p, first(p).id, { id: 'm', width: 1920, height: 1080 }, 'slide');
    const t = onPicture(q, first(q), box(first(q), 'title'), samples);
    return { q, t };
  };
  it('are light on a dark one, dark on a bright one, and outlined where neither reads', () => {
    expect(on([c(20, 20, 40)]).t.style).toMatchObject({ color: { r: 250 } });
    expect(on([c(20, 20, 40)]).t.style.outline).toBeUndefined();
    expect(on([c(240, 240, 220)]).t.style.color.r).toBe(20);
    const mixed = on([...Array(8).fill(WHITE), ...Array(8).fill(c(0, 0, 0))]).t.style;
    expect(mixed).toMatchObject({ color: { r: 250 }, outline: CARD_OUTLINE, shadow: CARD_SHADOW });
  });
  it('are as before when a plain background comes back', () => {
    const { q, t } = on([WHITE, c(0, 0, 0)]);
    const s = first(q);
    const fixed = deck([{ ...s, objects: s.objects.map((o) => (o.id === t.id ? t : o)) }]);
    const back = readably((x) => setSlideColor(setBackgroundFrom(x, s.id, 'before'), s.id, WHITE, 'slide'))(
      fixed,
    );
    expect(box(first(back), 'title').style).toEqual(box(s, 'title').style);
  });
});

it('the stand-in colours are read on any background', () => {
  for (let v = 0; v < 256; v += 5)
    expect(contrastRatio(autoInk('body', [c(v, v, v)]), c(v, v, v))).toBeGreaterThanOrEqual(4);
});
