/** The background of "Every slide" (design/31 §4.4): it goes to the layouts and slides that were still on the earlier one. */
import {
  EVERY_LAYOUT,
  type Media,
  type Presentation,
  type Rgba,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import { change, openPresentation, undo, useEditor } from '../src/views/editor/editorStore.ts';
import { backdrop, DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import {
  addLayout,
  addLayoutSlide,
  followLayouts,
  layoutSlide,
  slideOf,
  updateLayout,
  withLayouts,
} from '../src/views/editor/ops/layouts.ts';
import { replaceBackground, setSlideColor } from '../src/views/editor/ops/slides.ts';

const c = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
const [WHITE, NAVY, RED] = [DEFAULT_LOOK.background, c(20, 30, 90), c(200, 0, 0)];

const deck = (slides: Slide[]): Presentation =>
  ({
    id: 'p',
    rev: 1,
    kind: 'slides',
    title: 'Deck',
    meta: { tags: [] },
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides }],
    arrangements: [],
    archived: false,
    source: { kind: 'manual' },
  }) as unknown as Presentation;
const points = (id: string, more: Partial<Slide> = {}): Slide => ({
  ...layoutSlide('points', DEFAULT_LOOK, { title: id }),
  id,
  ...more,
});
const on = (s: Slide, ...under: SlideObject[]): Slide => ({
  ...s,
  objects: [...under, ...s.objects.slice(1)],
});

const layoutOf = (p: Presentation, id: string) => p.meta.layouts!.find((l) => l.id === id)!.slide;
const slideIn = (p: Presentation, id: string) =>
  p.sections.flatMap((s) => s.slides).find((s) => s.id === id)!;
/** What lies under a slide: its picture, and the colour or kind of each background object. */
const under = (s: Slide) => [
  ...(s.backgroundMediaId ? [s.backgroundMediaId] : []),
  ...s.objects.flatMap((o) =>
    o.origin?.role === 'bg' ? [o.type !== 'shape' ? o.type : o.gradient ? 'gradient' : o.fill] : [],
  ),
];
const edit = (p: Presentation, fn: (s: Slide) => Slide) =>
  followLayouts(
    p,
    updateLayout(p, EVERY_LAYOUT, (l) => ({ ...l, slide: fn(l.slide) })),
  );

const gradient = (): SlideObject => ({
  ...backdrop(NAVY),
  gradient: {
    kind: 'linear',
    angle: 90,
    stops: [
      { at: 0, color: NAVY },
      { at: 1, color: RED },
    ],
  },
});
const photo = (): SlideObject =>
  ({
    id: 'photo',
    type: 'image',
    mediaId: 'm',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    fit: 'cover',
    opacity: 1,
    radius: 0,
    origin: { src: 'pptx', role: 'bg' },
  }) as SlideObject;

describe('a new background on "Every slide"', () => {
  it('opening the layouts changes no slide', () => {
    const p = deck([points('a'), on(points('b'), backdrop(RED))]);
    expect(withLayouts(p).sections[0]!.slides).toEqual(p.sections[0]!.slides);
  });

  for (const [name, fn, want] of [
    ['a colour', (s: Slide) => on(s, backdrop(NAVY)), [NAVY]],
    ['a gradient', (s: Slide) => on(s, gradient()), ['gradient']],
    ['several objects', (s: Slide) => on(s, backdrop(NAVY), photo()), [NAVY, 'image']],
    ['a picture', (s: Slide) => ({ ...on(s), backgroundMediaId: 'pic' }), ['pic']],
  ] as const)
    it(`${name}: layouts, their slides and new slides take it, and the next one after it`, () => {
      const p = edit(withLayouts(deck([points('a'), points('mine')])), fn);
      for (const s of [layoutOf(p, 'points'), layoutOf(p, 'blank'), slideIn(p, 'a'), slideOf(p, 'title')])
        expect(under(s)).toEqual(want);
      expect(slideIn(p, 'a').objects.find((o) => o.type === 'text')).toMatchObject({ text: 'a' });
      const back = edit(p, ({ backgroundMediaId: _m, ...s }) => ({
        ...s,
        objects: [backdrop(WHITE), ...s.objects.filter((o) => o.origin?.role !== 'bg')],
      }));
      expect(under(slideIn(back, 'a'))).toEqual([WHITE]);
      expect(under(layoutOf(back, 'points'))).toEqual([WHITE]);
    });

  it('leaves the backgrounds people chose, and layouts that do not show what is on every slide', () => {
    let p = withLayouts(
      deck([
        points('a'),
        on(points('red'), backdrop(RED)),
        points('pictured', { backgroundMediaId: 'own' }),
        { ...layoutSlide('quote', DEFAULT_LOOK), id: 'q' },
        { ...layoutSlide('section', DEFAULT_LOOK), id: 'plain' },
      ]),
    );
    p = updateLayout(p, 'quote', (l) => ({ ...l, slide: on(l.slide, backdrop(RED)) }));
    p = updateLayout(p, 'section', (l) => ({ ...l, plain: true }));
    for (const fn of [
      (s: Slide) => on(s, backdrop(NAVY)),
      (s: Slide) => ({ ...on(s), backgroundMediaId: 'pic' }),
    ]) {
      const q = edit(p, fn);
      for (const id of ['red', 'pictured', 'q', 'plain']) expect(slideIn(q, id)).toBe(slideIn(p, id));
      for (const id of ['quote', 'section']) expect(layoutOf(q, id)).toBe(layoutOf(p, id));
      expect(under(slideIn(q, 'a'))).not.toEqual([WHITE]);
    }
  });

  it('reaches slides of no layout, which show what is on every slide too, but none drawn from a file or a page', () => {
    const loose: Slide = { id: 'loose', objects: [backdrop(WHITE)] };
    const p = withLayouts(
      deck([
        loose,
        { ...loose, id: 'file', prerender: {} } as Slide,
        { ...loose, id: 'page', imported: { imageMediaId: 'm' } } as Slide,
      ]),
    );
    const q = edit(p, (s) => on(s, backdrop(NAVY)));
    expect(slideIn(q, 'loose').layout).toBeUndefined();
    expect(under(slideIn(q, 'loose'))).toEqual([NAVY]);
    for (const id of ['file', 'page']) expect(slideIn(q, id)).toBe(slideIn(p, id));
  });

  it('other changes of "Every slide" leave every background alone', () => {
    const p = withLayouts(deck([on(points('a'), backdrop(NAVY)), points('b')]));
    const q = edit(p, (s) => ({
      ...s,
      objects: [...s.objects, { ...backdrop(RED), id: 'x', origin: undefined }],
    }));
    expect(q.sections).toEqual(p.sections);
    for (const l of q.meta.layouts!.slice(1)) expect(l.slide).toBe(layoutOf(p, l.id));
  });

  it('a new layout of the deck begins with it', () => {
    const p = edit(withLayouts(deck([points('a')])), (s) => on(s, gradient()));
    const r = addLayout(p, EVERY_LAYOUT);
    const made = r.p.meta.layouts!.find((l) => l.slide.id === r.slideId)!;
    expect(under(made.slide)).toEqual(['gradient']);
  });
});

describe('in the editor', () => {
  beforeEach(() => useToasts.setState({ list: [] }));
  const draft = () => useEditor.getState().draft!;

  it('the Background controls on "Every slide" are one undo step, past a locked background and around locked words', () => {
    const a = points('a');
    const objects = a.objects.map((o, i) =>
      i === 0
        ? { ...o, lock: 'all' as const, origin: { src: 'pptx', role: 'bg' } }
        : { ...o, lock: 'all' as const },
    );
    openPresentation(withLayouts(deck([{ ...a, objects }])));
    const was = draft();
    const every = layoutOf(was, EVERY_LAYOUT).id;
    change((p) => setSlideColor(p, every, NAVY, 'slide'), { lockExempt: 'background' });
    expect(useToasts.getState().list).toEqual([]);
    expect(under(slideIn(draft(), 'a'))).toEqual([NAVY]);
    expect(slideIn(draft(), 'a').objects.slice(1)).toEqual(objects.slice(1));
    const made = addLayoutSlide(draft(), 'columns', 'a');
    expect(under(slideIn(made.p, made.id))).toEqual([NAVY]);
    undo();
    expect(draft().sections).toEqual(was.sections);
    expect(draft().meta).toEqual(was.meta);

    change((p) => replaceBackground(p, every, { id: 'pic', kind: 'image' } as Media, 'slide'), {
      lockExempt: 'background',
    });
    expect(under(slideIn(draft(), 'a'))).toEqual(['pic']);
  });
});
