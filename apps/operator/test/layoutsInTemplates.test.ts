/** The layouts that draw something, in templates and with a master (design/50, design/31 §4.8b and §4.8c). */
import {
  dressedSlide,
  EVERY_LAYOUT,
  isLayoutPart,
  Presentation,
  type Rgba,
  shownDeck,
  type Slide,
  templateFrom,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import { ORDO_TEMPLATES, ordoTemplate } from '../src/decks/ordoTemplates.ts';
import { newStarterDeck } from '../src/decks/starters.ts';
import {
  applyDeckLook,
  DEFAULT_LOOK,
  LOOK_PRESETS,
  plainBackdrop,
} from '../src/views/editor/ops/deckLook.ts';
import {
  addLayoutSlide,
  followLayouts,
  layoutSlide,
  layoutTile,
  relayoutSlide,
  updateLayout,
  withLayouts,
} from '../src/views/editor/ops/layouts.ts';
import { pastedOn } from '../src/views/editor/ops/pasted.ts';
import { isQrPlace } from '../src/views/editor/ops/qrPlace.ts';
import { readably } from '../src/views/editor/ops/readableText.ts';
import { setSlideColor } from '../src/views/editor/ops/slides.ts';

const deck = (slides: Slide[], meta: object = {}): Presentation =>
  Presentation.parse({
    id: 'd',
    rev: 1,
    title: 'D',
    kind: 'slides',
    meta: { tags: [], ...meta },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    archived: false,
    source: { kind: 'manual' },
  });
const of = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const NAVY: Rgba = { r: 10, g: 16, b: 50, a: 1 };
const words = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');
const STEPS = { title: 'T', items: ['a', 'b', 'c'] };
/** As a change in the editor is made: the background, then what follows the layouts. */
const paintEvery = (p: Presentation, c: Rgba) => {
  const every = p.meta.layouts!.find((l) => l.id === EVERY_LAYOUT)!.slide.id;
  return followLayouts(p, readably((q) => setSlideColor(q, every, c, 'slide'))(p));
};

describe.each(ORDO_TEMPLATES.map((t) => [t.id] as const))('%s', (id) => {
  it('has its steps, points and number on the slide, and its words off them', () => {
    const p = ordoTemplate(id);
    for (const layout of ['number', 'steps', 'timeline', 'photo', 'photoText']) {
      const r = addLayoutSlide(p, layout);
      const s = of(r.p).find((x) => x.id === r.id)!;
      for (const o of s.objects.slice(1)) {
        expect(o.box.x + o.box.w, `${layout} ${o.type}`).toBeLessThanOrEqual(1920);
        expect(o.box.y + o.box.h).toBeLessThanOrEqual(1080);
      }
      const screen = of(shownDeck(r.p)).find((x) => x.id === r.id)!;
      expect(screen.objects.filter(isLayoutPart)).toEqual([]);
    }
  });
});

it('what is on every slide lies under a full-screen image, and over the ground where there is none', () => {
  const r = addLayoutSlide(ordoTemplate('clear-night'), 'photo');
  const s = of(r.p).find((x) => x.id === r.id)!;
  const all = dressedSlide(r.p, s).objects;
  const art = all.flatMap((o, i) => (o.id.startsWith('layout:') ? [i] : []));
  expect(art[0]).toBe(1);
  expect(all.findIndex((o) => o.origin?.role === 'picture')).toBe(art.at(-1)! + 1);
});

describe('a new color on "Every slide"', () => {
  it('reaches the slides with their words readable, parts too, and goes back', () => {
    const p = withLayouts(
      deck([layoutSlide('title', DEFAULT_LOOK, { title: 'T' }), layoutSlide('steps', DEFAULT_LOOK, STEPS)]),
    );
    const q = paintEvery(p, NAVY);
    for (const s of of(q)) {
      expect(plainBackdrop(s)!.fill).toEqual(NAVY);
      for (const o of words(s)) expect(contrastRatio(o.style.color, NAVY), o.text).toBeGreaterThanOrEqual(3);
    }
    const made = addLayoutSlide(q, 'steps');
    for (const o of words(of(made.p).find((s) => s.id === made.id)!))
      expect(contrastRatio(o.style.color, NAVY)).toBeGreaterThanOrEqual(3);
    expect(of(paintEvery(q, DEFAULT_LOOK.background)).map((s) => s.objects)).toEqual(
      of(p).map((s) => s.objects),
    );
  });

  it('in a template keeps its motif, and its words can be read', () => {
    const q = paintEvery(ordoTemplate('plain-paper'), NAVY);
    const s = of(q)[0]!;
    expect(dressedSlide(q, s).objects.filter((o) => o.id.startsWith('layout:'))).toHaveLength(2);
    for (const o of words(s)) expect(contrastRatio(o.style.color, NAVY)).toBeGreaterThanOrEqual(3);
  });

  it('leaves the words of a slide on a background of its own, and a layout painted alone takes only its slides', () => {
    const RED: Rgba = { r: 200, g: 40, b: 40, a: 1 };
    const own = setSlideColor(
      deck([layoutSlide('steps', DEFAULT_LOOK, STEPS), layoutSlide('steps', DEFAULT_LOOK, STEPS)]),
      'x',
      RED,
      'slide',
    );
    const red = withLayouts(setSlideColor(own, of(own)[0]!.id, RED, 'slide'));
    const steps = red.meta.layouts!.find((l) => l.id === 'steps')!.slide.id;
    const alone = followLayouts(red, readably((q) => setSlideColor(q, steps, NAVY, 'slide'))(red));
    for (const q of [paintEvery(red, NAVY), alone]) {
      expect(of(q)[0]).toBe(of(red)[0]);
      const s = of(q)[1]!;
      expect(plainBackdrop(s)!.fill).toEqual(NAVY);
      for (const o of words(s)) expect(contrastRatio(o.style.color, NAVY)).toBeGreaterThanOrEqual(3);
    }
  });

  it('leaves a full-screen image its dark ground', () => {
    const p = withLayouts(deck([layoutSlide('photo', DEFAULT_LOOK, { title: 'T' })]));
    expect(of(paintEvery(p, { r: 255, g: 240, b: 200, a: 1 }))[0]!.objects).toEqual(of(p)[0]!.objects);
  });
});

it('a theme for every slide goes to the numbers and lines of a template too', () => {
  const p = addLayoutSlide(ordoTemplate('evergreen'), 'steps').p;
  const look = { ...DEFAULT_LOOK, ...LOOK_PRESETS.find((x) => x.name === 'Ocean')!.look };
  const q = applyDeckLook(p, look);
  const s = of(q).find((x) => x.layout === 'steps')!;
  for (const o of s.objects.filter(isLayoutPart))
    expect(
      contrastRatio(o.type === 'text' ? o.style.color : (o as { fill: Rgba }).fill, look.background),
    ).toBeGreaterThanOrEqual(3);
});

describe('saved as a template', () => {
  it('numbers, lines and shades are not taken for something pasted', () => {
    const p = deck(
      ['steps', 'steps', 'steps', 'timeline', 'photo'].map((id) =>
        layoutSlide(id as 'steps', DEFAULT_LOOK, STEPS),
      ),
    );
    expect(pastedOn(p)).toEqual([]);
    // Nor the dark ground of full-screen images, when most slides are on it.
    const ids = ['photo', 'photo', 'photo', 'title'] as const;
    expect(pastedOn(deck(ids.map((id) => layoutSlide(id, DEFAULT_LOOK, STEPS))))).toEqual([]);
  });

  it('keeps the place for a QR code, what its boxes ask for, and what its layouts draw', () => {
    const made = newStarterDeck('nextSteps');
    const p = deck(made.slides, { look: made.look });
    let n = 0;
    const t = Presentation.parse(
      templateFrom(p, { id: 't', title: 'Next steps', notes: false, hidden: false }, () => `n${n++}`),
    );
    expect(of(t).some((s) => s.objects.some(isQrPlace))).toBe(true);
    expect(of(t).flatMap((s) => s.objects.filter(isLayoutPart)).length).toBe(
      of(p).flatMap((s) => s.objects.filter(isLayoutPart)).length,
    );
    expect(words(of(t)[1]!).some((o) => o.prompt?.startsWith('How somebody here'))).toBe(true);
  });
});

it('a layout applied asks for what it asks for, and its tile says it', () => {
  const p = ordoTemplate('evergreen');
  const s = relayoutSlide(layoutSlide('steps', p.meta.look!, STEPS), 'title', p);
  expect(words(s).map((o) => [o.text, o.prompt])).toEqual([
    ['T', 'Sermon title'],
    ['a\nb\nc', 'Speaker and date'],
  ]);
  const asked = updateLayout(p, 'steps', (l) => ({
    ...l,
    slide: {
      ...l.slide,
      objects: l.slide.objects.map((o) => (o.origin?.ph === 'body:step1' ? { ...o, prompt: 'Pray' } : o)),
    },
  }));
  const tile = words(layoutTile(asked, 'steps', STEPS)).map((o) => o.text);
  expect(tile).toContain('Pray');
  expect(tile).toContain('b');
});
