import {
  dressedSlide,
  type DeckColors,
  type DeckLayout,
  type DeckLook,
  type DeckTheme,
  DECK_LAYOUTS_MAX,
  EVERY_LAYOUT,
  isPictureFrame,
  type ImageObject,
  NUMBER_ROLE,
  Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDeckFile, saveDeckFile } from '../src/decks/deckFile.ts';
import {
  parseSlidesFromHtml,
  pasteSlides,
  serializeSlidesToHtml,
} from '../src/views/editor/ops/clipboard.ts';
import { ThemeSwitch } from '../src/views/editor/DeckTools.tsx';
import { promptFor } from '../src/views/editor/prompts.ts';
import { lockGuard } from '../src/views/editor/ops/userLock.ts';
import { LayoutsPanel } from '../src/views/editor/LayoutsPanel.tsx';
import { applyDeckLook, DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import {
  addLayout,
  addLayoutSlide,
  asItStands,
  BASIC,
  deckLayouts,
  followLayouts,
  hidesBackground,
  layoutGroupOf,
  layoutGroups,
  layoutsOf,
  layoutTile,
  nextLayout,
  relayoutSlide,
  setNumbers,
  slideOf,
  updateLayout,
  withLayouts,
} from '../src/views/editor/ops/layouts.ts';

/** A deck as an import of a PowerPoint file with two masters leaves it, made here by hand. */
const c = (r: number, g = r, b = r): Rgba => ({ r, g, b, a: 1 });
const NAVY = c(20, 30, 90);
const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const FULL = box(0, 0, 1920, 1080);
const shape = (id: string, b: typeof FULL, fill: Rgba, origin: SlideObject['origin']): ShapeObject => ({
  id,
  type: 'shape',
  shape: 'rect',
  box: b,
  fill,
  opacity: 1,
  radius: 0,
  origin,
});
const bg = (id: string, fill: Rgba): ShapeObject => shape(id, FULL, fill, { src: 'pptx', role: 'bg' });
const words = (
  id: string,
  text: string,
  b: typeof FULL,
  style: Partial<TextObject['style']>,
  origin: SlideObject['origin'],
): TextObject => ({
  id,
  type: 'text',
  box: b,
  text,
  style: {
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    fontSizePx: 60,
    color: c(0),
    align: 'left',
    valign: 'top',
    lineHeight: 1.2,
    letterSpacing: 0,
    padding: 0,
    transform: 'none',
    ...style,
  },
  opacity: 1,
  origin,
});
const place = (id: string, ph: string, b: typeof FULL, style: Partial<TextObject['style']>) =>
  words(id, '', b, style, { src: 'ordo', ph });
const deco = { src: 'pptx', role: 'deco' };
const colors = Object.fromEntries(
  'dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'
    .split(' ')
    .map((k) => [k, k === 'lt1' ? c(255) : c(0)]),
) as DeckColors;
const light: DeckLook = { ...DEFAULT_LOOK, title: c(0), body: c(0), background: c(255) };
const dark: DeckLook = { ...DEFAULT_LOOK, title: c(255), body: c(255), background: NAVY };
const theme = (id: string, look: DeckLook): DeckTheme => ({ id, name: 'Office Theme', colors, look });
const layout = (id: string, of: string, objects: SlideObject[], more: Partial<Slide> = {}): DeckLayout => ({
  id,
  name: id,
  plain: true,
  theme: of,
  slide: { id: `${id}-slide`, objects, ...more },
});
const T = box(100, 60, 1700, 160);
const B = box(100, 300, 1700, 700);
const HALF = box(100, 300, 800, 700);
const PIC = box(1000, 300, 800, 700);
const logo = (id: string) => shape(id, box(1700, 980, 160, 60), c(200, 0, 0), deco);

const LAYOUTS: DeckLayout[] = [
  layout('A title', 'a', [
    bg('a1', c(255)),
    place('a2', 'ctrTitle', box(100, 400, 1700, 300), { fontSizePx: 120, align: 'center' }),
    place('a3', 'subTitle:1', box(100, 720, 1700, 120), { fontSizePx: 50, align: 'center' }),
  ]),
  layout('A content', 'a', [
    bg('b1', c(255)),
    logo('b2'),
    place('b3', 'title', T, { fontSizePx: 80, fontWeight: 700 }),
    { ...place('b4', 'body:1', B, {}), paras: [{ bullet: { char: '•' } }] },
  ]),
  layout('A picture', 'a', [
    bg('c1', c(255)),
    logo('c2'),
    place('c3', 'title', T, { fontSizePx: 80, fontWeight: 700 }),
    place('c4', 'body:1', HALF, { fontSizePx: 40 }),
    shape('c5', PIC, c(128), { src: 'ordo', role: 'picture' }),
  ]),
  layout('B content', 'b', [
    bg('d1', NAVY),
    {
      ...bg('d2', NAVY),
      gradient: {
        kind: 'linear',
        angle: 0,
        stops: [
          { at: 0, color: NAVY },
          { at: 1, color: c(0) },
        ],
      },
    },
    words('d3', 'Our church', box(100, 1000, 600, 60), { color: c(255) }, deco),
    place('d4', 'title:0', T, { fontSizePx: 90, color: c(255) }),
    place('d5', 'obj:1', B, { color: c(255) }),
  ]),
  layout(
    'B photo',
    'b',
    // No background object, and the art's lowest shape covers the slide.
    [shape('e1', FULL, { ...c(0), a: 0.4 }, deco), place('e2', 'title:0', T, { color: c(255) })],
    { backgroundMediaId: 'photo' },
  ),
];
const run = (text: string, more: object) => [{ start: 0, end: text.length, ...more }];
const imported = (id: string, more: Partial<Slide> = {}): Slide => ({
  id,
  theme: 'a',
  objects: [
    bg('s1', c(255)),
    logo('s2'),
    {
      ...words(
        's3',
        'Grace',
        T,
        { fontSizePx: 80, fontWeight: 700 },
        { src: 'pptx', ph: 'title', shapeId: 2 },
      ),
      runs: run('Grace', { color: c(0) }),
    },
    {
      ...words('s4', 'One\nTwo', B, {}, { src: 'pptx', ph: 'body:1', shapeId: 3 }),
      paras: [{ bullet: { char: '•' } }, { bullet: { char: '•' } }],
    },
    {
      id: 's5',
      type: 'image',
      mediaId: 'pic',
      box: box(1200, 700, 300, 200),
      fit: 'stretch',
      opacity: 1,
      radius: 0,
      origin: { src: 'pptx', role: 'picture', shapeId: 4 },
    } as ImageObject,
  ],
  ...more,
});
const deck = (slides: Slide[] = [imported('s')], layouts: DeckLayout[] = LAYOUTS): Presentation =>
  Presentation.parse({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [], themes: [theme('a', light), theme('b', dark)], layouts },
    sections: [{ id: 'sec', label: '', short: '', slides }],
    arrangements: [],
    archived: false,
  });
const texts = (s: Slide) => s.objects.flatMap((o) => (o.type === 'text' && o.text ? [o.text] : []));
const find = (s: Slide, ph: string) => s.objects.find((o): o is TextObject => o.origin?.ph === ph)!;
const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);

describe('the layouts offered', () => {
  it('are those of the slide’s theme, each theme by a name of its own', () => {
    const p = deck([imported('s'), imported('t', { theme: 'b' }), imported('u', { theme: 'gone' })]);
    expect(layoutGroups(p)).toEqual([
      { id: 'a', name: 'Office Theme' },
      { id: 'b', name: 'Office Theme 2' },
    ]);
    expect(all(p).map((s) => layoutGroupOf(p, s))).toEqual(['a', 'b', 'a']);
    expect(deckLayouts(p, 'b').map((l) => l.id)).toEqual(['B content', 'B photo']);
    expect(deckLayouts(p).map((l) => l.id)).toEqual(['A title', 'A content', 'A picture']);
  });
  it('are the ready-made ones, in its look, for a theme with none', () => {
    const p = deck(undefined, LAYOUTS.slice(0, 3));
    expect(deckLayouts(p, 'b').map((l) => l.id)).toContain('quote');
    const s = slideOf(p, 'points', {}, 'b');
    expect(s).toMatchObject({ layout: 'points', theme: 'b' });
    expect((s.objects[0] as ShapeObject).fill).toEqual(NAVY);
  });
  it('are named in plain words where Google Slides named them', () => {
    const p = deck(undefined, [
      { ...LAYOUTS[0]!, name: 'TITLE_AND_BODY' },
      { ...LAYOUTS[1]!, name: 'My ONE' },
    ]);
    expect(deckLayouts(p).map((l) => l.name)).toEqual(['Title and body', 'My ONE']);
    expect(withLayouts(p).meta.layouts![1]!.name).toBe('Title and body');
  });
  it('are one list with nothing to choose in a deck without themes', () => {
    const p = deck();
    const old = { ...p, meta: { tags: [] } } as Presentation;
    expect(layoutGroups(old)).toEqual([]);
    expect(deckLayouts(old).map((l) => l.id)[1]).toBe('points');
    expect(nextLayout(old, undefined)).toBe('points');
    expect(withLayouts(old).meta.layouts).toHaveLength(13);
  });
  it('have a group for slides of the ready-made layouts', () => {
    const p = deck([imported('s'), { id: 'q', objects: [], layout: 'quote' }]);
    expect(layoutGroups(p).at(-1)!.id).toBe(BASIC);
    expect(layoutGroupOf(p, all(p)[1])).toBe(BASIC);
  });
  it('go on from the open slide: the same layout, else the one for a title and points', () => {
    const p = deck();
    expect(nextLayout(p, all(p)[0])).toBe('A content');
    expect(nextLayout(p, { id: 'x', objects: [], layout: 'A picture' })).toBe('A picture');
    expect(nextLayout(p, { id: 'x', objects: [], theme: 'b' })).toBe('B content');
    // Every layout deleted.
    expect(nextLayout({ ...p, meta: { tags: [], layouts: [] } }, undefined)).toBe('blank');
  });
});

describe('a new slide of a file’s layout', () => {
  it('has the boxes and the whole background, and its art is drawn', () => {
    const p = deck();
    const { p: q, id } = addLayoutSlide(p, 'B content', 's');
    const s = all(q).find((x) => x.id === id)!;
    expect(s).toMatchObject({ layout: 'B content', theme: 'b' });
    expect(s.objects.map((o) => o.origin?.role ?? o.origin?.ph)).toEqual(['bg', 'bg', 'title:0', 'obj:1']);
    expect(find(s, 'title:0').style).toMatchObject({ fontSizePx: 90, color: c(255) });
    expect(texts(dressedSlide(q, s))).toEqual(['Our church']);
  });
  it('has a picture background, and the shade over it', () => {
    const s = slideOf(deck(), 'B photo');
    expect(s.backgroundMediaId).toBe('photo');
    expect(s.objects.map((o) => o.type)).toEqual(['shape', 'text']);
  });
  it('stays in the theme of the slide before it when the layout has none', () => {
    const p = deck([imported('s', { theme: 'b' })]);
    expect(all(addLayoutSlide(p, 'quote', 's').p)[1]).toMatchObject({ layout: 'quote', theme: 'b' });
  });
  it('shows its empty places on its tile only', () => {
    const p = deck();
    const tile = layoutTile(p, 'A picture');
    expect(texts(tile)).toEqual(['Add a title', 'Add words']);
    expect(tile.objects.length).toBeGreaterThan(slideOf(p, 'A picture').objects.length + 4);
    expect(texts(slideOf(p, 'A picture'))).toEqual([]);
  });
});

describe('another layout for an imported slide', () => {
  it('moves the words, draws the art once and keeps the pictures', () => {
    const p = deck();
    const s = relayoutSlide(all(p)[0]!, 'A picture', p);
    expect(s).toMatchObject({ id: 's', layout: 'A picture', theme: 'a' });
    expect(texts(s)).toEqual(['Grace', 'One\nTwo']);
    expect(find(s, 'title')).toMatchObject({ box: T, origin: { src: 'ordo' } });
    expect(find(s, 'body:1')).toMatchObject({ box: HALF, style: { fontSizePx: 40 } });
    const red = (x: Slide) => x.objects.filter((o) => o.type === 'shape' && o.fill?.r === 200);
    expect(red(s)).toHaveLength(0);
    expect(red(dressedSlide(p, s))).toHaveLength(1);
    expect(s.objects.some((o) => o.type === 'image' && o.mediaId === 'pic')).toBe(true);
    expect(s.objects.filter(isPictureFrame)).toHaveLength(1);
  });
  it('takes the other theme’s colours and background, but keeps what was chosen by hand', () => {
    const p = deck();
    const s = all(p)[0]!;
    const plain = relayoutSlide(s, 'B content', p);
    expect(plain.objects.filter((o) => o.origin?.role === 'bg')).toHaveLength(2);
    expect(find(plain, 'title:0')).toMatchObject({ style: { color: c(255) }, runs: [{ color: c(255) }] });
    const own: Slide = {
      ...s,
      objects: s.objects.map((o, i) =>
        i === 0
          ? { ...(o as ShapeObject), fill: c(9, 99, 9) }
          : o.type === 'text' && o.text === 'Grace'
            ? { ...o, runs: undefined, style: { ...o.style, color: c(9, 9, 200) } }
            : o,
      ),
    };
    const mine = relayoutSlide(own, 'B content', p);
    expect((mine.objects[0] as ShapeObject).fill).toEqual(c(9, 99, 9));
    expect(find(mine, 'title:0').style.color).toEqual(c(9, 9, 200));
  });
  it('keeps words that no layout has, and a footer where it was', () => {
    const at = box(100, 1000, 600, 40);
    const s = imported('s');
    s.objects.push(words('x', 'Changed by hand', at, {}, deco));
    s.objects.push(words('y', '1 May', at, {}, { src: 'pptx', ph: 'dt:10' }));
    const p = deck([s]);
    const next = relayoutSlide(all(p)[0]!, 'A title', p);
    expect(texts(next).sort()).toEqual(['1 May', 'Changed by hand', 'Grace', 'One\nTwo']);
    expect(next.objects.find((o) => o.id === 'y')!.box).toEqual(at);
  });
  it('gives words sized by their runs the size of the layout', () => {
    const s = imported('s');
    const o = s.objects[2] as TextObject;
    s.objects[2] = {
      ...o,
      runs: [
        { start: 0, end: 2, sizeScale: 0.4 },
        { start: 2, end: 5, sizeScale: 0.2 },
      ],
    };
    const p = deck([s]);
    const runs = find(relayoutSlide(all(p)[0]!, 'A picture', p), 'title').runs!;
    expect(runs.map((r) => r.sizeScale)).toEqual([undefined, 0.5]);
  });
  it('puts the picture of a picture place in the new one', () => {
    const s = imported('s');
    s.objects[4] = { ...s.objects[4]!, origin: { src: 'pptx', role: 'picture', ph: 'pic:13' } };
    const p = deck([s]);
    const next = relayoutSlide(all(p)[0]!, 'A picture', p);
    expect(next.objects.filter(isPictureFrame)).toHaveLength(0);
    expect(next.objects.find((o) => o.type === 'image')).toMatchObject({ box: PIC, fit: 'cover' });
  });
  it('there and back again leaves one of everything', () => {
    const p = deck();
    const s = ['B content', 'A picture', 'points', 'A content'].reduce(
      (x, id) => relayoutSlide(x, id, p, id === 'points' ? BASIC : undefined),
      all(p)[0]!,
    );
    expect(texts(s)).toEqual(['Grace', 'One\nTwo']);
    expect(dressedSlide(p, s).objects).toHaveLength(5);
    expect(find(s, 'title').style).toMatchObject({ color: c(0), fontSizePx: 80, fontWeight: 700 });
  });
});

it('every picture of an imported slide outlives another layout in a deck without layouts too', () => {
  const p = { meta: {}, sections: [] } as unknown as Presentation;
  const s = relayoutSlide(imported('s', { theme: undefined }), 'points', p);
  expect(s.objects.some((o) => o.type === 'image')).toBe(true);
});

describe('editing the layouts of a file', () => {
  it('"Every slide" comes beside them, and shows on slides old and new', () => {
    const p = setNumbers(addLayoutSlide(deck(), 'B content', 's').p, true);
    expect(p.meta.layouts).toHaveLength(LAYOUTS.length + 1);
    expect(p.meta.layouts![0]!.id).toBe(EVERY_LAYOUT);
    const numbers = all(p).map((s) =>
      dressedSlide(p, s).objects.filter((o) => o.origin?.role === NUMBER_ROLE),
    );
    expect(numbers.map((x) => x.length)).toEqual([1, 1]);
    expect(withLayouts(p)).toBe(p);
  });
  it('"Every slide" is on the background of the open slide’s theme', () => {
    const p = deck();
    const fill = (q: Presentation) => (q.meta.layouts![0]!.slide.objects[0] as ShapeObject).fill;
    for (const t of p.meta.themes!)
      expect(fill(withLayouts(p, { id: 'x', objects: [], theme: t.id }))).toEqual(t.look.background);
  });
  it('one number a slide, where a layout had its own', () => {
    const own = structuredClone(LAYOUTS);
    own[1]!.slide.objects.push(words('n', '#', logo('z').box, {}, { src: 'ordo', role: NUMBER_ROLE }));
    const p = setNumbers(addLayoutSlide(deck(undefined, own), 'A content', 's').p, true);
    const s = dressedSlide(p, all(p)[1]!);
    expect(s.objects.filter((o) => o.origin?.role === NUMBER_ROLE)).toHaveLength(1);
  });
  it('slides follow a moved box, a moved picture place and a new background', () => {
    const p = addLayoutSlide(addLayoutSlide(deck(), 'A picture', 's').p, 'B content', 's').p;
    const at = box(10, 20, 500, 500);
    let next = updateLayout(p, 'A picture', (l) => ({
      ...l,
      slide: { ...l.slide, objects: l.slide.objects.map((o) => (o.id === 'c5' ? { ...o, box: at } : o)) },
    }));
    next = updateLayout(next, 'B content', (l) => ({
      ...l,
      slide: { ...l.slide, backgroundMediaId: 'new', objects: l.slide.objects.slice(2) },
    }));
    const done = followLayouts(p, next);
    const by = (id: string) => all(done).find((s) => s.layout === id)!;
    expect(by('A picture').objects.find(isPictureFrame)!.box).toEqual(at);
    expect(by('B content').backgroundMediaId).toBe('new');
    expect(by('B content').objects).toHaveLength(2);
    expect(all(done)[0]).toBe(all(p)[0]);
  });
  it('opening them changes no background; a new one on "Every slide" goes where its earlier one was', () => {
    const p = addLayoutSlide(deck([imported('s'), imported('t', { theme: 'b' })]), 'B content', 't').p;
    const open = withLayouts(p, all(p)[0]);
    expect(all(open)).toEqual(all(p));
    for (const l of open.meta.layouts!.slice(1))
      expect(l.slide).toBe(p.meta.layouts!.find((x) => x.id === l.id)!.slide);
    const next = followLayouts(
      open,
      updateLayout(open, EVERY_LAYOUT, (l) => ({ ...l, slide: { ...l.slide, objects: [bg('new', c(9))] } })),
    );
    const fill = (s: Slide) => (s.objects[0] as ShapeObject).fill;
    // The white of the first theme, on its layouts and on the file's own slides; not what the second theme has.
    for (const id of ['A title', 'A content', 'A picture']) expect(fill(slideOf(next, id))).toEqual(c(9));
    expect(all(next).map(fill)).toEqual([c(9), c(9), NAVY]);
    for (const id of ['B content', 'B photo'])
      expect(next.meta.layouts!.find((l) => l.id === id)).toBe(open.meta.layouts!.find((l) => l.id === id));
  });
  it('a copy stays in its theme; past the most there is none', () => {
    const r = addLayout(deck(), 'A content');
    expect(r.p.meta.layouts![2]).toMatchObject({ name: 'A content copy', theme: 'a' });
    const full = Array.from({ length: DECK_LAYOUTS_MAX }, (_, i) => ({ ...LAYOUTS[1]!, id: `l${i}` }));
    const p = deck([], full);
    expect(addLayout(p, 'l0')).toEqual({ p });
    expect(withLayouts(p)).toBe(p);
  });
});

describe('slides taken to another deck', () => {
  const from = addLayoutSlide(deck(), 'B content', 's').p;
  const made = all(from)[1]!;
  const other = { ...deck(), meta: { tags: [] } } as Presentation;
  const copied = () => {
    const { html } = serializeSlidesToHtml([all(from)[0]!, made], 'p', layoutsOf(from, [made]));
    return parseSlidesFromHtml(html)!;
  };
  it('from a deck or file: with the art, without a layout or theme that is not there', () => {
    const s = asItStands(made, from);
    expect(s.layout ?? s.theme).toBeUndefined();
    expect(texts(s)).toEqual(['Our church']);
    expect(asItStands(imported('s'), { ...from, meta: { tags: [] } }).theme).toBeUndefined();
  });
  it('a file’s page number is still one there', () => {
    const o = { id: 'n', type: 'text', text: 'Page ‹#›', origin: { src: 'pptx', role: 'deco' } };
    const s = { ...made, objects: [...made.objects, o] } as unknown as Slide;
    expect(asItStands(s, from).objects.at(-1)).toMatchObject({ text: 'Page ‹#›' });
  });
  it('pasted: as they stood', () => {
    const got = copied();
    expect(got.layouts).toHaveLength(1);
    const r = pasteSlides(other, 's', got.slides, got.layouts);
    const s = all(r.p).find((x) => x.id === r.ids[1])!;
    expect(s.layout).toBeUndefined();
    expect(texts(s)).toEqual(['Our church']);
  });
  it('pasted in their own deck: still of their layout, with places to fill in', () => {
    const got = copied();
    const r = pasteSlides(from, 's', got.slides, got.layouts);
    const [a, b] = r.ids.map((id) => all(r.p).find((x) => x.id === id)!);
    expect(b).toMatchObject({ layout: 'B content', theme: 'b' });
    expect(b!.objects.map((o) => o.origin?.role ?? o.origin?.ph)).toEqual(['bg', 'bg', 'title:0', 'obj:1']);
    // The imported one still knows its art, and can take another layout.
    expect(texts(relayoutSlide(a!, 'A content', from))).toEqual(['Grace', 'One\nTwo']);
    expect(relayoutSlide(a!, 'A content', from).objects.some((o) => o.origin?.role === 'deco')).toBe(false);
  });
  it('broken layouts in a paste are left out', () => {
    const { html } = serializeSlidesToHtml([made], 'p', [{ id: 'B content' }, null, 7] as never);
    const got = parseSlidesFromHtml(html)!;
    expect(got.layouts).toBeUndefined();
    expect(pasteSlides(other, 's', got.slides, got.layouts).ids).toHaveLength(1);
  });
});

describe('a deck file of ordo', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('takes the themes along: its copy offers the same layouts by theme', async () => {
    let made: Presentation | undefined;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      made = JSON.parse(init.body) as Presentation;
      return new Response(init.body, { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const p = deck();
    const { file } = await saveDeckFile(
      p,
      () => undefined,
      [],
      () => undefined,
    );
    await openDeckFile(
      file,
      [],
      () => undefined,
      undefined,
      async () => true,
    );
    expect(made!.meta.themes).toEqual(p.meta.themes);
    expect(layoutGroups(made!)).toEqual(layoutGroups(p));
    for (const g of layoutGroups(p)) expect(deckLayouts(made!, g.id)).toEqual(deckLayouts(p, g.id));
    expect(all(made!).map((s) => s.theme)).toEqual(all(p).map((s) => s.theme));
  });
  it('keeps a slide that only has a record as a slide to edit, not as a picture of it, and leaves the record', async () => {
    let made: Presentation | undefined;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      made = JSON.parse(init.body) as Presentation;
      return new Response(init.body, { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const p = deck();
    const record = { why: ['count' as const], live: [] };
    const sections = p.sections.map((x) => ({
      ...x,
      slides: x.slides.map((s) => ({ ...s, prerender: record })),
    }));
    const nothing = () => undefined;
    const { file } = await saveDeckFile({ ...p, sections }, nothing, [], nothing);
    await openDeckFile(file, [], nothing, undefined, async () => true);
    expect(all(made!).map((s) => s.objects.length)).toEqual(all(p).map((s) => s.objects.length));
    expect(all(made!).some((s) => s.prerender)).toBe(false);
  });
});

describe('what the empty boxes ask for', () => {
  const BLUE = c(66, 133, 244);
  const ask = (o: TextObject, objects: SlideObject[] = [o], scale = 0.5) => {
    const s: Slide = { id: 's', objects };
    return promptFor(o, s, s, undefined, scale);
  };
  it('is in the colour of the words where that can be read, else in one that can', () => {
    const o = place('t', 'title', T, { color: c(255) });
    expect(ask(o, [bg('b', BLUE), o]).color).toEqual(c(255));
    const lost = place('t', 'title', T, { color: BLUE });
    expect(ask(lost, [bg('b', BLUE), lost]).color).toEqual(c(17));
    expect(ask(lost, [bg('b', c(255)), lost]).color).toEqual(BLUE);
    // Paler than words where there is room for it.
    const ink = place('t', 'title', T, { color: c(0) });
    expect(ask(ink, [bg('b', c(255)), ink]).color.a).toBeLessThan(1);
    expect(ask(ink, [bg('b', c(255)), shape('panel', T, c(10), deco), ink]).color).toMatchObject({
      r: 255,
      g: 255,
      b: 255,
    });
  });
  it('is as long as the box has room for', () => {
    expect(ask(place('t', 'title', T, {})).text).toBe('Double-click to add a title');
    expect(ask(place('t', 'title', box(0, 0, 160, 60), {})).text).toBe('Title');
    expect(ask(place('t', 'title', box(0, 0, 40, 20), {})).text).toBe('');
  });
  it('names one title and one subtitle, not each small box of a list', () => {
    const list = Array.from({ length: 6 }, (_, i) => [
      place(`n${i}`, `title:${i + 1}`, box(1500, 100 + i * 120, 120, 60), { fontSizePx: 40 }),
      place(`s${i}`, `subTitle:${i + 1}`, box(900, 100 + i * 120, 600, 90), { fontSizePx: 40 }),
    ]).flat();
    const title = place('t', 'title', T, {});
    const objects = [title, ...list];
    expect(objects.map((o) => ask(o, objects).text)).toEqual([
      'Double-click to add a title',
      ...list.map((o) => (/^s/.test(o.id) ? 'Double-click to add words' : 'Words')),
    ]);
    const sub = place('s', 'subTitle:1', B, {});
    expect(ask(sub, [title, sub]).text).toBe('Subtitle');
  });
});

it('says when artwork of the slide covers the background of its new layout', () => {
  const p = deck();
  const plain = imported('s');
  const art = {
    ...plain,
    objects: [...plain.objects, shape('cover', FULL, c(250, 240, 220), { src: 'pptx' })],
  };
  const to = (s: Slide, id: string) => relayoutSlide(s, id, p, 'b');
  expect(hidesBackground(plain, to(plain, 'B content'))).toBe(false);
  expect(hidesBackground(art, to(art, 'B content'))).toBe(true);
  expect(hidesBackground(art, relayoutSlide(art, 'A content', p, 'a'))).toBe(false);
});

it('the switch between themes does not say the deck is in one once another look is on every slide', () => {
  const said = (p: Presentation) =>
    renderToStaticMarkup(
      createElement(ThemeSwitch, { p, groups: layoutGroups(p), value: 'a', onPick: () => undefined }),
    );
  expect(said(deck())).toContain('<span>Theme</span>');
  expect(said(applyDeckLook(deck(), dark))).toContain('<span>Layouts from</span>');
});

describe('the list of layouts being edited', () => {
  const panel = (p: Presentation, id: string) =>
    renderToStaticMarkup(
      createElement(LayoutsPanel, {
        p,
        open: p.meta.layouts!.find((l) => l.id === id)!,
        readOnly: false,
        onDone: () => undefined,
      }),
    );
  it('has "Every slide" and those of one theme, with the themes to choose from', () => {
    const html = panel(withLayouts(deck()), 'B photo');
    const tiles = html.split('deck-layouts-list')[1]!;
    for (const name of ['Every slide', 'B content', 'B photo'])
      expect(tiles).toContain(`<span>${name}</span>`);
    expect(tiles).not.toContain('A content');
    expect(html).toContain('<option value="b" selected="">Office Theme 2</option>');
  });
  it('has them all, and no themes, in a deck made here', () => {
    const html = panel(withLayouts({ ...deck(), meta: { tags: [] } } as Presentation), 'points');
    expect(html).not.toContain('<select');
    expect(html.split('class="layout-tile').length - 1).toBe(13);
  });
});

/**
 * Follow-up 0.17.0 (OBJECT_LOCK_ON, owner decision "locks vs main's slide layouts") on main's layouts from a file (#85):
 * another layout for an imported slide, and a layout edit carried over to it, apply and skip the user-locked objects,
 * as for Ordo's own layouts. Off: main's results.
 */
describe('user locks and the layouts of a file', () => {
  const ON = { objectLock: true };
  const OFF = { objectLock: false };
  const lockedImport = () => {
    const s = imported('s');
    s.objects = s.objects.map((o) =>
      o.id === 's3' ? { ...o, lock: 'all' } : o.id === 's2' ? { ...o, lock: 'position' } : o,
    );
    return s;
  };
  const one = (p: Presentation) => all(p)[0]!;
  const ids = (s: Slide) => s.objects.map((o) => o.id);
  it('ON: another layout keeps a locked title and locked art where and as they are', () => {
    const p = deck([lockedImport()]);
    const s = one(p);
    const out = relayoutSlide(s, 'A picture', p, undefined, ON);
    expect(out.layout).toBe('A picture');
    expect(out.objects.find((o) => o.id === 's3')).toEqual(s.objects.find((o) => o.id === 's3'));
    expect(out.objects.find((o) => o.id === 's2')).toEqual(s.objects.find((o) => o.id === 's2'));
    // The unlocked words still move into the new layout's box.
    expect(find(out, 'body:1')).toMatchObject({ text: 'One\nTwo', box: HALF });
    // The Lock stays in its place in the stack: the guard "Layout" passes ('background') lets it through.
    expect(ids(out).indexOf('s3')).toBeGreaterThan(ids(out).indexOf('s2'));
    const after = { ...p, sections: [{ ...p.sections[0]!, slides: [out] }] };
    expect(lockGuard(p, after, 'background', ON)).toBeUndefined();
  });
  it("OFF: main's result: the title goes into the layout's box and the art goes", () => {
    const p = deck([lockedImport()]);
    const out = relayoutSlide(one(p), 'A picture', p, undefined, OFF);
    expect(out.objects.some((o) => o.id === 's2')).toBe(false);
    expect(find(out, 'title')).toMatchObject({ text: 'Grace', origin: { src: 'ordo' } });
  });
  it('ON: a layout edit that moves its picture place leaves a locked one where it is', () => {
    const p0 = deck();
    const laid = relayoutSlide(one(p0), 'A picture', p0, undefined, OFF);
    const frame = laid.objects.find(isPictureFrame)!;
    const move = (q: Presentation) =>
      updateLayout(q, 'A picture', (l) => ({
        ...l,
        slide: {
          ...l.slide,
          objects: l.slide.objects.map((o) => (isPictureFrame(o) ? { ...o, box: box(50, 50, 400, 300) } : o)),
        },
      }));
    const at = (q: Presentation) => one(q).objects.find((o) => o.id === frame.id)!;
    const locked = deck([
      { ...laid, objects: laid.objects.map((o) => (o.id === frame.id ? { ...o, lock: 'all' as const } : o)) },
    ]);
    expect(at(followLayouts(locked, move(locked), ON)).box).toEqual(frame.box);
    expect(at(followLayouts(locked, move(locked), OFF)).box).toEqual(box(50, 50, 400, 300));
    const free = deck([laid]);
    expect(at(followLayouts(free, move(free), ON)).box).toEqual(box(50, 50, 400, 300));
  });
});
