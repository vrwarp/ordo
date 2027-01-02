/** Big number, Image with text, Full-screen image, Steps and Timeline, and the decks that start with them (design/31 §4.8b). */
import {
  dressedSlide,
  isLayoutPart,
  isPictureFrame,
  Presentation,
  type ShapeObject,
  shownDeck,
  type Slide,
  type TextObject,
  withoutFrames,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import { STARTERS, starterDeck } from '../src/decks/starters.ts';
import { partsOf } from '../src/decks/phone/phoneEdit.ts';
import {
  accentOf,
  applyDeckLook,
  DEFAULT_LOOK,
  LOOK_PRESETS,
  lookOf,
  plainBackdrop,
} from '../src/views/editor/ops/deckLook.ts';
import {
  addLayoutSlide,
  deckLayouts,
  LAYOUTS,
  type LayoutId,
  layoutSlide,
  type LayoutText,
  relayoutSlide,
  setNumbers,
} from '../src/views/editor/ops/layouts.ts';
import { newQr } from '../src/views/editor/ops/qr.ts';
import { isQrPlace, qrIntoPlace } from '../src/views/editor/ops/qrPlace.ts';

const deckOf = (slides: Slide[], meta: object = {}): Presentation =>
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
const of = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const texts = (s: Slide) =>
  s.objects.filter((o): o is TextObject => o.type === 'text' && !isLayoutPart(o)).map((o) => o.text);
const box = (s: Slide, ph: string) => s.objects.find((o) => o.origin?.ph === ph) as TextObject;
const parts = (s: Slide) => s.objects.filter(isLayoutPart);
const NEW = ['photoText', 'photo', 'number', 'steps', 'timeline'] as const;
const looks = LOOK_PRESETS.map((x) => ({ name: x.name, look: { ...DEFAULT_LOOK, ...x.look } }));

const WORDS: LayoutText = {
  title: 'Tee',
  subtitle: 'Sub',
  body: 'one\ntwo\nthree',
  right: 'four',
  caption: 'Cap',
  items: ['i1', 'i2', 'i3', 'i4'],
  when: ['w1', 'w2', 'w3', 'w4'],
};
const said = (s: Slide) => texts(s).join('\n').split(/\n|: /).filter(Boolean).sort();

describe('the layouts', () => {
  it('are read on the background of every ready-made theme', () => {
    for (const { name, look } of looks)
      for (const id of NEW) {
        const s = layoutSlide(id, look, WORDS);
        const bg = plainBackdrop(s)!.fill;
        for (const o of s.objects)
          if (o.type === 'text')
            expect(contrastRatio(o.style.color, bg), `${name} ${id} ${o.text}`).toBeGreaterThanOrEqual(3);
      }
  });

  it('keep every word from any layout to any other, and back, and leave nothing of the old one drawn', () => {
    const p = deckOf([]);
    for (const from of LAYOUTS)
      for (const to of LAYOUTS) {
        const s = layoutSlide(from.id, DEFAULT_LOOK, WORDS);
        const next = relayoutSlide(s, to.id, p);
        expect(said(next), `${from.id} > ${to.id}`).toEqual(said(s));
        expect(parts(next)).toHaveLength(parts(layoutSlide(to.id, DEFAULT_LOOK)).length);
        expect(next.objects.filter(isPictureFrame)).toHaveLength(
          layoutSlide(to.id, DEFAULT_LOOK).objects.filter(isPictureFrame).length,
        );
        expect(said(relayoutSlide(next, from.id, p)), `${from.id} > ${to.id} > back`).toEqual(said(s));
      }
  });

  it('give words the look of the layout they come to', () => {
    const p = deckOf([]);
    const photo = layoutSlide('photo', DEFAULT_LOOK, { title: 'T', subtitle: 'S' });
    const points = relayoutSlide(photo, 'points', p);
    expect(box(points, 'title').style.color).toEqual(DEFAULT_LOOK.title);
    expect(box(points, 'title').style.shadow).toBeUndefined();
    expect(box(points, 'body').style.color).toEqual(DEFAULT_LOOK.body);
    expect(plainBackdrop(points)!.fill).toEqual(DEFAULT_LOOK.background);
    expect(box(relayoutSlide(points, 'photo', p), 'title').style.color).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    });
    // A colour someone chose stays.
    const red = { r: 200, g: 0, b: 0, a: 1 };
    const mine = {
      ...photo,
      objects: photo.objects.map((o) =>
        o.origin?.ph === 'title' && o.type === 'text' ? { ...o, style: { ...o.style, color: red } } : o,
      ),
    };
    expect(box(relayoutSlide(mine, 'points', p), 'title').style.color).toEqual(red);
  });

  it('share a list out over steps and points, and make it a list again', () => {
    const p = deckOf([]);
    const list = layoutSlide('points', DEFAULT_LOOK, { title: 'T', body: 'a\nb\nc\nd' });
    const steps = relayoutSlide(list, 'steps', p);
    expect([1, 2, 3].map((k) => box(steps, `body:step${k}`).text)).toEqual(['a', 'b', 'c\nd']);
    expect(box(steps, 'body:step1').paras).toBeUndefined();
    const line = relayoutSlide(list, 'timeline', p);
    expect([1, 2, 3, 4].map((k) => box(line, `body:what${k}`).text)).toEqual(['a', 'b', 'c', 'd']);
    expect(box(line, 'body:when1').text).toBe('');
    const made = layoutSlide('timeline', DEFAULT_LOOK, { when: ['1998', '2007'], items: ['Began', 'Moved'] });
    const back = relayoutSlide(made, 'points', p);
    expect(box(back, 'body').text).toBe('1998: Began\n2007: Moved');
    expect(box(back, 'body').paras).toHaveLength(2);
    expect(box(back, 'body').style.color).toEqual(DEFAULT_LOOK.body);
  });

  it('put a second step in its own box when the same layout is chosen again', () => {
    const s = layoutSlide('steps', DEFAULT_LOOK, { items: ['', 'two'] });
    expect(box(relayoutSlide(s, 'steps', deckOf([])), 'body:step2').text).toBe('two');
  });

  it('move a picture from one picture place to the next', () => {
    const p = deckOf([]);
    const s = layoutSlide('picture', DEFAULT_LOOK, { caption: 'C' });
    const frame = s.objects.find(isPictureFrame)!;
    const pic = {
      id: 'pic',
      type: 'image',
      mediaId: 'm',
      box: frame.box,
      fit: 'cover',
      opacity: 1,
      radius: 12,
    } as const;
    const filled = { ...s, objects: s.objects.map((o) => (o === frame ? pic : o)) } as Slide;
    const photo = relayoutSlide(filled, 'photo', p);
    const at = photo.objects.find((o) => o.id === 'pic')!;
    expect(at.box).toMatchObject({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(photo.objects.some(isPictureFrame)).toBe(false);
    // Under the shade and the words.
    expect(photo.objects.indexOf(at)).toBe(1);
    // Where the next layout has no place for it, it stays, and the words over it keep their look.
    const number = relayoutSlide(photo, 'number', p);
    expect(number.objects.find((o) => o.id === 'pic')!.box).toMatchObject({ w: 1920 });
    expect(box(number, 'body:caption').style.color).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  });

  it('are repeated by New slide, and take slide numbers without drawing anything twice', () => {
    const p = deckOf([layoutSlide('steps', DEFAULT_LOOK, { title: 'T', items: ['a', 'b', 'c'] })]);
    const first = of(p)[0]!;
    const numbered = setNumbers(p, true);
    expect(deckLayouts(numbered).map((l) => l.id)).toEqual(LAYOUTS.map((l) => l.id));
    expect(dressedSlide(numbered, first).objects).toHaveLength(first.objects.length + 1);
    const { p: two } = addLayoutSlide(numbered, 'steps', first.id);
    const made = of(two)[1]!;
    expect(made.layout).toBe('steps');
    expect(parts(made)).toHaveLength(parts(first).length);
    expect(texts(made)).toEqual(['', '', '', '']);
  });
});

describe('on a screen', () => {
  const screen = (s: Slide) =>
    of(shownDeck(deckOf([s])))[0]!.objects.filter((o) => o.type !== 'text' || o.text);

  it('an empty slide shows only its background', () => {
    for (const id of NEW) expect(screen(layoutSlide(id, DEFAULT_LOOK)), id).toHaveLength(1);
  });

  it('a step or a point shows what is drawn for it once it has words', () => {
    const steps = screen(layoutSlide('steps', DEFAULT_LOOK, { title: 'T', items: ['a', 'b'] }));
    expect(steps.filter(isLayoutPart).map((o) => o.origin!.shapeId)).toEqual([1, 1, 2, 2]);
    const line = screen(layoutSlide('timeline', DEFAULT_LOOK, { when: ['1998'], items: ['', 'b', 'c'] }));
    expect([...new Set(line.filter(isLayoutPart).map((o) => o.origin!.shapeId))]).toEqual([1, 2, 3]);
  });

  it('a number whose words were deleted from the slide stays', () => {
    const s = layoutSlide('steps', DEFAULT_LOOK, { title: 'T', items: ['a'] });
    const without = { ...s, objects: s.objects.filter((o) => o.origin?.ph !== 'body:step3') };
    expect(
      withoutFrames(without).objects.filter((o) => isLayoutPart(o) && o.origin?.shapeId === 3),
    ).toHaveLength(2);
  });

  it('a phone lists the words and not what the layout draws', () => {
    expect(partsOf(layoutSlide('steps', DEFAULT_LOOK, WORDS)).map((x) => x.label)).toEqual([
      'Tee',
      'i1',
      'i2',
      'i3',
    ]);
  });
});

describe('the theme', () => {
  it('goes from any theme to any other as if the slide were made there', () => {
    const bare = (s: Slide) => JSON.stringify(s.objects.map(({ id: _i, ...o }) => o));
    for (const a of looks)
      for (const b of looks)
        for (const id of ['number', 'steps', 'timeline', 'photoText'] satisfies LayoutId[]) {
          const p = deckOf([layoutSlide(id, a.look, WORDS)], { look: a.look });
          const to = { ...b.look };
          expect(bare(of(applyDeckLook(p, to))[0]!), `${a.name} > ${b.name} ${id}`).toBe(
            bare(of(deckOf([layoutSlide(id, to, WORDS)]))[0]!),
          );
        }
  });

  it('takes along a slide copied from a deck in another ready-made theme', () => {
    const [paper, sky, olive, night] = ['Paper', 'Sky', 'Olive', 'Night'].map(
      (n) => looks.find((x) => x.name === n)!.look,
    );
    const p = deckOf([layoutSlide('title', sky!, WORDS), layoutSlide('steps', olive!, WORDS)], { look: sky });
    const q = of(applyDeckLook(p, night!))[1]!;
    expect(box(q, 'title').style.color).toEqual(night!.title);
    expect(plainBackdrop(q)!.fill).toEqual(night!.background);
    // A colour someone put behind it is no theme.
    const own = of(p)[0]!;
    own.objects[0] = { ...(own.objects[0] as ShapeObject), fill: { r: 1, g: 2, b: 3, a: 1 } };
    expect(plainBackdrop(of(applyDeckLook(p, paper!))[0]!)!.fill).toEqual({ r: 1, g: 2, b: 3, a: 1 });
  });

  it('leaves the words on a full-screen image light', () => {
    for (const a of looks)
      for (const b of looks) {
        const p = deckOf([layoutSlide('photo', a.look, WORDS)], { look: a.look });
        const s = of(applyDeckLook(p, b.look))[0]!;
        for (const ph of ['title', 'subTitle'])
          expect(contrastRatio(box(s, ph).style.color, plainBackdrop(s)!.fill)).toBeGreaterThan(8);
      }
  });

  it('is not guessed from a number or a full-screen image', () => {
    const p = deckOf([
      layoutSlide('title', DEFAULT_LOOK, WORDS),
      ...[1, 2, 3].map(() => layoutSlide('photo', DEFAULT_LOOK, WORDS)),
      ...[1, 2, 3].map(() => layoutSlide('number', DEFAULT_LOOK, WORDS)),
    ]);
    expect(lookOf(p)).toEqual(DEFAULT_LOOK);
  });

  it('has an accent that is read on its background', () => {
    for (const { look } of looks)
      expect(contrastRatio(accentOf(look), look.background)).toBeGreaterThanOrEqual(3);
  });
});

describe('starting decks', () => {
  it('are whole slides, and those with a theme say so', () => {
    for (const { id } of STARTERS) {
      const { slides, look } = starterDeck(id);
      const p = deckOf(slides, look ? { look } : {});
      expect(of(p), id).toHaveLength(slides.length);
      if (look) expect(lookOf(p)).toEqual(look);
    }
    const used = STARTERS.slice(2).map(({ id }) => JSON.stringify(starterDeck(id).look));
    expect(new Set(used).size).toBe(used.length);
  });

  it('Next steps has a marked place for a QR code and no code', () => {
    const { slides } = starterDeck('nextSteps');
    expect(slides.some((s) => s.objects.some((o) => (o as ShapeObject).qr))).toBe(false);
    const s = slides.find((x) => x.objects.some(isQrPlace))!;
    expect(withoutFrames(s).objects.some(isQrPlace)).toBe(false);
    const code = newQr('church.example/give');
    const filled = qrIntoPlace(s, code)!;
    const place = s.objects.find(isQrPlace)!;
    expect(filled.objects.find((o) => o.id === code.id)!.box).toEqual(place.box);
    expect(filled.objects.some(isQrPlace)).toBe(false);
    expect(qrIntoPlace(filled, code)).toBeUndefined();
  });
});
