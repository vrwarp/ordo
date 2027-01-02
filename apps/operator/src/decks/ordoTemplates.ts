import {
  type Box,
  type DeckLook,
  EVERY_LAYOUT,
  type Gradient,
  isPictureFrame,
  newId,
  type Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
  type TextStyle,
} from '@ordo/domain';
import {
  followLayouts,
  type LayoutId,
  layoutSlide,
  type LayoutText,
  updateLayout,
  withAsks,
  withLayouts,
} from '../views/editor/ops/layouts.ts';

/**
 * The templates that come with ordo (design/50 §7). They are drawn in code from a look and a few shapes: nothing to
 * download, no picture or font that somebody else owns, and the same on a hub without the internet. Each has its motif on
 * "Every slide", so what is added to a deck made from one goes on looking like it.
 */
export type OrdoTemplate = { id: string; name: string; what: string };

const hex = (c: string, a = 1): Rgba => ({
  r: Number.parseInt(c.slice(1, 3), 16),
  g: Number.parseInt(c.slice(3, 5), 16),
  b: Number.parseInt(c.slice(5, 7), 16),
  a,
});
const at = (x: number, y: number, w: number, h: number, rotation = 0): Box => ({ x, y, w, h, rotation });

type Look = Partial<Pick<ShapeObject, 'gradient' | 'stroke' | 'opacity' | 'radius'>>;
const shape = (kind: 'rect' | 'ellipse', box: Box, fill?: string, more: Look = {}): ShapeObject => ({
  id: newId(),
  type: 'shape',
  shape: kind,
  box,
  ...(fill ? { fill: hex(fill) } : {}),
  opacity: 1,
  radius: 0,
  ...more,
});
const rect = (x: number, y: number, w: number, h: number, fill?: string, more?: Look) =>
  shape('rect', at(x, y, w, h), fill, more);
const disc = (cx: number, cy: number, r: number, fill?: string, more?: Look) =>
  shape('ellipse', at(cx - r, cy - r, 2 * r, 2 * r), fill, more);
const fade = (angle: number, ...stops: string[]): Gradient => ({
  kind: 'linear',
  angle,
  stops: stops.map((c, i) => ({ at: i / (stops.length - 1), color: hex(c) })),
});

type Box4 = [x: number, y: number, w: number, h: number];
type Put = { box?: Box4; style?: Partial<TextStyle> };
type Recipe = OrdoTemplate & {
  /** Titles, words, background; the fonts of both. */
  look: [title: string, body: string, background: string, titleFont: string, bodyFont: string];
  /** On every slide, lowest first. */
  motif: () => SlideObject[];
  /** More on one layout only, and its boxes elsewhere than usual: by layout, then by placeholder. */
  on?: Partial<
    Record<
      LayoutId,
      { motif?: () => SlideObject[]; put?: Record<string, Put>; within?: Box4; picture?: Box4 }
    >
  >;
  /** The part of the slide clear of the motif: a big number, steps and a timeline, with what is drawn for them, go in it. */
  clear: Box4;
  slides: 'sermon' | 'news' | 'lesson';
};

const SANS = 'Inter';
const SERIF = 'Caladea';
const SOFT = 'Carlito';
/** Titles and words that begin at `x`, clear of something down the left. */
const beside = (x: number): NonNullable<Recipe['on']> => {
  const w = 1810 - x;
  const left: Partial<TextStyle> = { align: 'left' };
  return {
    title: {
      put: {
        title: { box: [x, 330, w, 260], style: left },
        subTitle: { box: [x, 610, w, 160], style: left },
      },
    },
    points: { put: { title: { box: [x, 80, w, 170] }, body: { box: [x, 280, w, 720] } } },
    section: { put: { title: { box: [x, 380, w, 320], style: left } } },
    quote: {
      put: {
        'body:quote': { box: [x, 140, w, 680], style: left },
        'body:ref': { box: [x, 850, w, 110], style: left },
      },
    },
    picture: { put: { 'body:caption': { box: [x, 860, w, 130], style: left } } },
    photo: { put: { title: { box: [x, 660, w, 230] }, subTitle: { box: [x, 890, w, 110] } } },
    photoText: {
      put: { title: { box: [x, 110, 1200 - x, 340] }, 'body:text': { box: [x, 500, 1200 - x, 450] } },
      picture: [1250, 0, 670, 1080],
    },
    columns: {
      put: {
        title: { box: [x, 80, w, 170] },
        'body:left': { box: [x, 280, (w - 50) / 2, 720] },
        'body:right': { box: [x + (w + 50) / 2, 280, (w - 50) / 2, 720] },
      },
    },
  };
};

const flame = (x: number, lit: boolean): SlideObject[] => [
  rect(x, 820, 46, 260, lit ? '#8e6bbf' : '#5b4480'),
  ...(lit
    ? [
        disc(x + 23, 780, 60, '#f6c453', { opacity: 0.18 }),
        shape('ellipse', at(x + 10, 740, 26, 70), '#f6c453'),
      ]
    : []),
];

const RECIPES: readonly Recipe[] = [
  {
    id: 'evergreen',
    name: 'Evergreen',
    what: 'Deep green with a gold bar. For a sermon series',
    look: ['#f3d98b', '#eef5ee', '#123524', SERIF, SOFT],
    motif: () => [rect(0, 0, 56, 1080, '#c9a227'), rect(72, 0, 6, 1080, '#c9a227')],
    on: beside(170),
    clear: [170, 80, 1640, 920],
    slides: 'sermon',
  },
  {
    id: 'first-light',
    name: 'First light',
    what: 'A sunrise over the horizon. For Easter, or any morning',
    look: ['#7a3b12', '#4a3a30', '#fff6e6', SERIF, SOFT],
    motif: () => [
      disc(960, 1130, 330, undefined, { gradient: fade(90, '#ffcf70', '#ff9a5a') }),
      disc(960, 1130, 430, undefined, { stroke: { width: 6, color: hex('#ffcf70', 0.7) } }),
      disc(960, 1130, 520, undefined, { stroke: { width: 4, color: hex('#ffcf70', 0.4) } }),
    ],
    on: {
      photoText: { put: { title: { box: [110, 90, 810, 300] }, 'body:text': { box: [110, 430, 810, 300] } } },
      title: { put: { title: { box: [140, 170, 1640, 260] }, subTitle: { box: [240, 450, 1440, 120] } } },
      section: { put: { title: { box: [140, 200, 1640, 300] } } },
      points: { put: { body: { box: [110, 270, 1700, 500] } } },
      quote: {
        put: { 'body:quote': { box: [170, 90, 1580, 480] }, 'body:ref': { box: [170, 590, 1580, 100] } },
      },
      columns: {
        put: { 'body:left': { box: [110, 270, 830, 500] }, 'body:right': { box: [980, 270, 830, 500] } },
      },
    },
    clear: [110, 60, 1700, 640],
    slides: 'sermon',
  },
  {
    id: 'clear-night',
    name: 'Clear night',
    what: 'A moon and a few stars. For evening services',
    look: ['#ffffff', '#d5def0', '#0d1630', SANS, SANS],
    motif: () => [
      disc(1700, 190, 190, '#f5efd8', { opacity: 0.08 }),
      disc(1700, 190, 110, '#f5efd8', { opacity: 0.9 }),
      disc(1650, 160, 100, '#0d1630'),
      ...[
        [180, 120, 4],
        [420, 60, 3],
        [760, 110, 4],
        [1120, 50, 3],
        [1350, 130, 5],
        [90, 420, 3],
        [1850, 520, 4],
        [60, 860, 4],
        [1790, 900, 3],
      ].map(([x, y, r]) => disc(x!, y!, r!, '#ffffff', { opacity: 0.75 })),
    ],
    on: {
      number: { within: [110, 200, 1480, 800] },
      steps: { put: { title: { box: [110, 150, 1380, 155] } } },
      timeline: { put: { title: { box: [110, 150, 1380, 155] } } },
      points: { put: { title: { box: [110, 150, 1380, 150] }, body: { box: [110, 330, 1640, 660] } } },
      columns: {
        put: {
          title: { box: [110, 150, 1380, 150] },
          'body:left': { box: [110, 330, 830, 660] },
          'body:right': { box: [980, 330, 830, 660] },
        },
      },
    },
    clear: [110, 150, 1700, 840],
    slides: 'sermon',
  },
  {
    id: 'plain-paper',
    name: 'Plain paper',
    what: 'White, with a thin line. Reads well in a bright room',
    look: ['#16213a', '#37415a', '#ffffff', SANS, SANS],
    motif: () => [rect(110, 1020, 1700, 3, '#c9d1e0'), rect(110, 1014, 160, 9, '#1d4ed8')],
    on: {
      photoText: {
        put: { title: { box: [110, 110, 810, 340] }, 'body:text': { box: [110, 500, 810, 450] } },
      },
      points: { put: { body: { box: [110, 280, 1700, 690] } } },
    },
    clear: [110, 80, 1700, 900],
    slides: 'lesson',
  },
  {
    id: 'four-candles',
    name: 'Four candles',
    what: 'Purple, with the candles of Advent',
    look: ['#f6e7b4', '#ebe3f7', '#2a1745', SERIF, SOFT],
    motif: () => [0, 1, 2, 3].flatMap((i) => flame(1500 + i * 90, i < 2)),
    on: {
      title: { put: { title: { box: [140, 260, 1640, 260] }, subTitle: { box: [240, 530, 1440, 130] } } },
      points: { put: { body: { box: [110, 280, 1330, 720] } } },
      section: { put: { title: { box: [140, 300, 1640, 320] } } },
      quote: {
        put: { 'body:quote': { box: [170, 110, 1580, 520] }, 'body:ref': { box: [170, 650, 1300, 90] } },
      },
      columns: {
        put: { 'body:left': { box: [110, 280, 650, 720] }, 'body:right': { box: [800, 280, 650, 720] } },
      },
      picture: { put: { 'body:caption': { box: [110, 870, 1330, 120] } } },
    },
    clear: [110, 80, 1330, 920],
    slides: 'sermon',
  },
  {
    id: 'bright-corner',
    name: 'Bright corner',
    what: 'Bold shapes and strong color. For youth nights',
    look: ['#ffffff', '#f3f0ff', '#4c1fb8', SANS, SANS],
    motif: () => [
      disc(1860, 60, 330, '#ff5d73'),
      disc(1590, 30, 120, '#ffc93c'),
      disc(40, 1060, 190, '#25c9b0'),
    ],
    on: {
      photoText: {
        put: { title: { box: [110, 100, 810, 330] }, 'body:text': { box: [110, 470, 810, 380] } },
      },
      number: { within: [110, 170, 1400, 690] },
      steps: { put: { title: { box: [110, 80, 1330, 146] } } },
      timeline: { put: { title: { box: [110, 80, 1330, 146] } } },
      points: { put: { title: { box: [110, 80, 1330, 170] }, body: { box: [240, 330, 1560, 680] } } },
      columns: {
        put: {
          title: { box: [110, 80, 1330, 170] },
          'body:left': { box: [240, 400, 740, 600] },
          'body:right': { box: [1030, 400, 740, 600] },
        },
      },
    },
    clear: [110, 80, 1700, 790],
    slides: 'lesson',
  },
  {
    id: 'picture-book',
    name: 'Picture book',
    what: 'Soft hills and a round sun. For children',
    look: ['#1c5d3a', '#2f4a3b', '#e9f7ff', SANS, SANS],
    motif: () => [
      disc(1690, 180, 110, '#ffd447'),
      shape('ellipse', at(-300, 880, 1500, 560), '#8fd18a'),
      shape('ellipse', at(800, 920, 1600, 520), '#63b76c'),
    ],
    on: {
      photoText: { put: { title: { box: [110, 90, 810, 310] }, 'body:text': { box: [110, 430, 810, 400] } } },
      steps: { put: { title: { box: [110, 80, 1400, 142] } } },
      timeline: { put: { title: { box: [110, 80, 1400, 142] } } },
      title: { put: { title: { box: [140, 260, 1420, 260] }, subTitle: { box: [140, 540, 1420, 150] } } },
      points: { put: { title: { box: [110, 80, 1400, 170] }, body: { box: [110, 280, 1400, 580] } } },
      section: { put: { title: { box: [140, 280, 1420, 320] } } },
      quote: {
        put: { 'body:quote': { box: [170, 110, 1350, 580] }, 'body:ref': { box: [170, 710, 1350, 100] } },
      },
      columns: {
        put: {
          title: { box: [110, 80, 1400, 170] },
          'body:left': { box: [110, 320, 830, 540] },
          'body:right': { box: [980, 320, 830, 540] },
        },
      },
    },
    clear: [110, 80, 1700, 770],
    slides: 'lesson',
  },
  {
    id: 'frame',
    name: 'Framed',
    what: 'A fine double line on black. For weddings and funerals',
    look: ['#f4efe6', '#ddd6ca', '#15130f', SERIF, SERIF],
    motif: () => [
      rect(40, 40, 1840, 1000, undefined, { stroke: { width: 3, color: hex('#bfa76f') } }),
      rect(56, 56, 1808, 968, undefined, { stroke: { width: 1, color: hex('#bfa76f', 0.7) } }),
    ],
    on: {
      photoText: {
        put: { title: { box: [140, 110, 800, 340] }, 'body:text': { box: [140, 500, 800, 440] } },
        picture: [1010, 64, 846, 952],
      },
      photo: { put: { title: { box: [140, 640, 1640, 220] }, subTitle: { box: [140, 870, 1640, 110] } } },
      points: { put: { title: { box: [140, 100, 1640, 160] }, body: { box: [140, 290, 1640, 670] } } },
      picture: { put: { 'body:caption': { box: [260, 850, 1400, 120] } } },
    },
    clear: [140, 100, 1640, 860],
    slides: 'sermon',
  },
  {
    id: 'notice-board',
    name: 'Notice board',
    what: 'A colored side and clear words. For announcements',
    look: ['#0b3b60', '#274257', '#f4f8fb', SANS, SANS],
    motif: () => [
      rect(0, 0, 330, 1080, undefined, { gradient: fade(90, '#0f6cbf', '#0b3b60') }),
      disc(165, 540, 90, undefined, { stroke: { width: 10, color: hex('#ffffff', 0.85) } }),
      disc(165, 540, 40, '#ffc93c'),
    ],
    on: beside(430),
    clear: [430, 80, 1380, 920],
    slides: 'news',
  },
  {
    id: 'warm-clay',
    name: 'Warm clay',
    what: 'Earth colors in soft bands. For autumn and harvest',
    look: ['#fff3e2', '#fbe3cd', '#7c3a22', SERIF, SOFT],
    motif: () => [
      rect(0, 930, 1920, 150, '#5f2a18'),
      rect(0, 900, 1920, 30, '#d98e4a'),
      rect(0, 880, 1920, 12, '#f0c27b'),
    ],
    on: {
      photoText: { put: { title: { box: [110, 90, 810, 310] }, 'body:text': { box: [110, 430, 810, 400] } } },
      title: { put: { title: { box: [140, 250, 1640, 260] }, subTitle: { box: [240, 530, 1440, 150] } } },
      points: { put: { body: { box: [110, 270, 1700, 580] } } },
      section: { put: { title: { box: [140, 280, 1640, 320] } } },
      quote: {
        put: { 'body:quote': { box: [170, 90, 1580, 620] }, 'body:ref': { box: [170, 730, 1580, 100] } },
      },
      columns: {
        put: { 'body:left': { box: [110, 270, 830, 580] }, 'body:right': { box: [980, 270, 830, 580] } },
      },
    },
    clear: [110, 70, 1700, 780],
    slides: 'news',
  },
];

export const ORDO_TEMPLATES: readonly OrdoTemplate[] = RECIPES.map(({ id, name, what }) => ({
  id,
  name,
  what,
}));

/** What each slide asks for, and after it the words that are meant to be shown. */
type Sample = readonly [LayoutId, LayoutText?, LayoutText?];
const SLIDES: Record<Recipe['slides'], readonly Sample[]> = {
  sermon: [
    ['title', { title: 'Sermon title', subtitle: 'Speaker and date' }],
    ['quote', { body: 'The passage', caption: 'Book, chapter and verses' }],
    ['points', { title: 'The first point', body: 'What it says, what it means, what we do' }],
    ['points', { title: 'The second point', body: 'What it says, what it means, what we do' }],
    ['points', { title: 'The third point', body: 'What it says, what it means, what we do' }],
    ['section', {}, { title: 'Let’s pray' }],
  ],
  news: [
    ['title', { subtitle: 'The name of your church' }, { title: 'Welcome!' }],
    ['points', { title: 'The event', body: 'Day and time\nPlace\nWhom to ask' }],
    ['picture', { caption: 'What the picture shows' }],
    ['columns', { title: 'This week', body: 'Sunday to Wednesday', right: 'Thursday to Saturday' }],
    ['section', {}, { title: 'See you next week' }],
  ],
  lesson: [
    ['title', { title: 'Lesson title', subtitle: 'Series and week' }],
    ['quote', { body: 'The passage', caption: 'Book, chapter and verses' }],
    ['points', { title: 'What do you see?', body: 'Questions to talk about' }],
    ['section', { title: 'The big idea' }],
    ['columns', { title: 'In your groups', body: 'Talk about', right: 'Pray for' }],
  ],
};

/** Where a layout without a picture has its things, when nothing is in their way. */
const USUAL: Box4 = [110, 80, 1700, 920];
/** `s` with everything but its background moved from the usual part of the slide into `to`; lines and dots keep their weight. */
const within = (s: Slide, to: Box4): Slide => {
  const [kx, ky] = [to[2] / USUAL[2], to[3] / USUAL[3]];
  return {
    ...s,
    objects: s.objects.map((o, i) => {
      if (!i) return o;
      const { x, y, w, h } = o.box;
      const small = w === h && w < 60;
      const line = h <= 10;
      const nw = small ? w : w * kx;
      const nh = small || line ? h : h * ky;
      const ny = to[1] + (y - USUAL[1]) * ky + (small || line ? (h * ky - h) / 2 : 0);
      const box = { ...o.box, x: to[0] + (x - USUAL[0]) * kx, y: ny, w: nw, h: nh };
      return {
        ...o,
        box: {
          ...box,
          x: Math.round(box.x),
          y: Math.round(box.y),
          w: Math.round(box.w),
          h: Math.round(box.h),
        },
      };
    }),
  };
};

const put = (s: Slide, by: Record<string, Put>): Slide => ({
  ...s,
  objects: s.objects.map((o) => {
    const p = o.type === 'text' ? by[o.origin?.ph ?? ''] : undefined;
    if (!p) return o;
    const t = o as TextObject;
    return { ...t, ...(p.box ? { box: at(...p.box) } : {}), style: { ...t.style, ...p.style } };
  }),
});

/** Above the backdrop, under everything to fill in. */
const under = (s: Slide, motif: readonly SlideObject[]): Slide => ({
  ...s,
  objects: [...s.objects.slice(0, 1), ...motif, ...s.objects.slice(1)],
});

const made = new Map<string, Presentation>();
/** One of ordo's templates, whole; the same each time, so that its pictures are drawn once. */
export function ordoTemplate(id: string): Presentation {
  const had = made.get(id);
  if (had) return had;
  const r = RECIPES.find((x) => x.id === id);
  if (!r) throw new Error(`No template ${id}`);
  const look: DeckLook = {
    title: hex(r.look[0]),
    body: hex(r.look[1]),
    background: hex(r.look[2]),
    titleFont: r.look[3],
    bodyFont: r.look[4],
  };
  const start = withLayouts({
    id: `ordo-${r.id}`,
    rev: 1,
    title: r.name,
    kind: 'slides',
    meta: { tags: [], template: true, look },
    sections: [
      {
        id: newId(),
        label: 'Slides',
        short: 'S',
        slides: SLIDES[r.slides].map(([layout, asks = {}, words = {}]) =>
          withAsks(layoutSlide(layout, look, words), asks),
        ),
      },
    ],
    arrangements: [],
    archived: false,
    source: { kind: 'manual' },
  });
  // A new slide asks for what the sample of its kind asks for.
  let p = start;
  for (const [layout, asks] of [...SLIDES[r.slides]].reverse())
    p = updateLayout(p, layout, (l) => ({
      ...l,
      slide: { ...layoutSlide(layout, look, asks), id: l.slide.id },
    }));
  p = updateLayout(p, EVERY_LAYOUT, (l) => ({ ...l, slide: under(l.slide, r.motif()) }));
  for (const layout of ['number', 'steps', 'timeline'] as const)
    p = updateLayout(p, layout, (l) => ({
      ...l,
      slide: within(l.slide, r.on?.[layout]?.within ?? r.clear),
    }));
  for (const [layout, { motif, put: boxes, picture }] of Object.entries(r.on ?? {}))
    p = updateLayout(p, layout, (l) => {
      const framed = picture
        ? {
            ...l.slide,
            objects: l.slide.objects.map((o) => (isPictureFrame(o) ? { ...o, box: at(...picture) } : o)),
          }
        : l.slide;
      const placed = boxes ? put(framed, boxes) : framed;
      return { ...l, slide: motif ? under(placed, motif()) : placed };
    });
  p = followLayouts(start, p);
  made.set(id, p);
  return p;
}
