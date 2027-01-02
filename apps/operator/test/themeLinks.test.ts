/** Colours linked to the deck's theme, and what another theme makes of them (design/31 §4.8d). */
import {
  DEFAULT_THEME,
  type DeckLook,
  type DeckTheme,
  hexToRgba as c,
  Presentation,
  type Rgba,
  type Slide,
  type SlideObject,
  type ThemeColor,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import { deckTheme } from '../src/views/editor/deckTheme.ts';
import { newText } from '../src/views/editor/ops.ts';
import {
  applyDeckLook,
  backdrop,
  DEFAULT_LOOK,
  LOOK_PRESETS,
  themeColors,
} from '../src/views/editor/ops/deckLook.ts';
import { readableSlide } from '../src/views/editor/ops/readableText.ts';
import { insertColoursOn } from '../src/views/editor/shapeInsert.ts';

const preset = (name: string): DeckLook => ({
  ...DEFAULT_LOOK,
  ...LOOK_PRESETS.find((x) => x.name === name)!.look,
});
const accent = (name: string, i: number) => LOOK_PRESETS.find((x) => x.name === name)!.accents[i - 1]!;
const as = (hex: string, theme: ThemeColor, a = 1): Rgba => ({ ...c(hex, a), theme });
const rgb = ({ r, g, b }: Rgba) => ({ r, g, b });
const [PAPER, NIGHT, FOREST] = [preset('Paper'), preset('Night'), preset('Forest')];
const CREAM = c('#faf6f0');
const at = (id: string, y: number) => ({ id, opacity: 1, box: { x: 300, y, w: 900, h: 160, rotation: 0 } });
const text = (id: string, color: Rgba, y = 300, more: object = {}) =>
  ({
    ...at(id, y),
    type: 'text',
    text: 'Hello there',
    style: { ...DEFAULT_THEME.textBoxDefaults, color },
    ...more,
  }) as unknown as SlideObject;
const shape = (id: string, more: object, y = 300) =>
  ({ ...at(id, y), type: 'shape', shape: 'rect', radius: 0, ...more }) as unknown as SlideObject;
const deck = (objects: SlideObject[], look: DeckLook = PAPER, meta: object = {}): Presentation =>
  Presentation.parse({
    id: 'd',
    rev: 1,
    title: 'D',
    kind: 'slides',
    meta: { tags: [], look, ...meta },
    sections: [
      {
        id: 's',
        label: '',
        short: '',
        slides: [{ id: 'one', objects: [{ ...backdrop(look.background), id: 'bg' }, ...objects] }],
      },
    ],
    arrangements: [],
    themeId: 't',
    archived: false,
    source: { kind: 'manual' },
  });
const first = (p: Presentation) => p.sections[0]!.slides[0]!;
// biome-ignore lint/suspicious/noExplicitAny: read field by field
const get = (p: Presentation, id: string): any => first(p).objects.find((o) => o.id === id);

describe('colours linked to the theme', () => {
  it('are stored with their names; one no build knows is left out, the colour kept', () => {
    const p = deck([text('a', as('#333c4d', 'body'))]);
    expect(get(p, 'a').style.color).toEqual(as('#333c4d', 'body'));
    const odd = deck([text('a', { ...c('#333c4d'), theme: 'accent99' } as unknown as Rgba)]);
    expect(rgb(get(odd, 'a').style.color)).toEqual(rgb(c('#333c4d')));
    expect(get(odd, 'a').style.color.theme).toBeUndefined();
  });

  it('are what the theme row of the colour picker gives', () => {
    const p = deck([]);
    for (const s of themeColors(p, first(p))) expect(s.color.theme, s.name).toBeDefined();
  });

  it('become those of the new theme: words, runs, fills, lines and gradients, as see-through as they were', () => {
    const p = deck([
      text('words', as('#333c4d', 'body'), 100, {
        runs: [{ start: 0, end: 5, color: as('#1d4ed8', 'accent1') }],
      }),
      shape('card', { fill: as('#c2410c', 'accent2', 0.5) }, 300),
      shape('line', { shape: 'line', stroke: { width: 6, color: as('#1d4ed8', 'accent1') } }, 500),
      shape(
        'fade',
        {
          gradient: {
            kind: 'linear',
            stops: [
              { at: 0, color: as('#1d4ed8', 'accent1') },
              { at: 1, color: c('#123456') },
            ],
          },
        },
        700,
      ),
    ]);
    const q = applyDeckLook(p, NIGHT);
    expect(get(q, 'words').style.color).toEqual({ ...NIGHT.body, theme: 'body' });
    expect(get(q, 'words').runs[0].color).toEqual({ ...accent('Night', 1), theme: 'accent1' });
    expect(get(q, 'card').fill).toEqual({ ...accent('Night', 2), a: 0.5, theme: 'accent2' });
    expect(get(q, 'line').stroke.color).toEqual({ ...accent('Night', 1), theme: 'accent1' });
    expect(get(q, 'fade').gradient.stops.map((s: { color: Rgba }) => s.color)).toEqual([
      { ...accent('Night', 1), theme: 'accent1' },
      c('#123456'),
    ]);
  });

  it('come back with the theme they came from', () => {
    const p = deck([
      text('words', as('#333c4d', 'body'), 100),
      shape('card', { fill: as('#c2410c', 'accent2') }, 300),
      shape('line', { shape: 'line', stroke: { width: 6, color: as('#1d4ed8', 'accent1') } }, 500),
    ]);
    for (const x of LOOK_PRESETS) {
      const there = applyDeckLook(p, { ...DEFAULT_LOOK, ...x.look });
      expect(first(applyDeckLook(there, PAPER)).objects, x.name).toEqual(first(p).objects);
    }
  });

  it('leave a colour that someone chose alone', () => {
    const p = deck([
      shape('line', { shape: 'line', stroke: { width: 6, color: c('#d5b97a') } }, 500),
      shape('card', { fill: c('#1d4ed8') }),
    ]);
    const q = applyDeckLook(p, NIGHT);
    expect(get(q, 'line')).toEqual(get(p, 'line'));
    expect(get(q, 'card')).toEqual(get(p, 'card'));
  });

  it('can be read wherever they could be, in every theme', () => {
    const p = deck([
      shape('panel', { fill: CREAM }, 100),
      text('on panel', as('#333c4d', 'body'), 100),
      shape(
        'on panel too',
        { ...at('on panel too', 110), shape: 'line', stroke: { width: 6, color: as('#1d4ed8', 'accent1') } },
        100,
      ),
      shape('card', { fill: as('#1d4ed8', 'accent1') }, 400),
      text('on card', c('#ffffff'), 400),
      text('plain', as('#333c4d', 'body'), 700),
    ]);
    for (const x of LOOK_PRESETS) {
      const look = { ...DEFAULT_LOOK, ...x.look };
      const q = applyDeckLook(p, look);
      expect(get(q, 'panel').fill, x.name).toEqual(CREAM);
      for (const [fg, bg] of [
        [get(q, 'on panel').style.color, CREAM],
        [get(q, 'on panel too').stroke.color, CREAM],
        [get(q, 'on card').style.color, get(q, 'card').fill],
        [get(q, 'card').fill, look.background],
        [get(q, 'plain').style.color, look.background],
      ])
        expect(contrastRatio(fg, bg), x.name).toBeGreaterThanOrEqual(3);
    }
  });

  it('keep words over a picture as they are', () => {
    const photo = {
      ...at('photo', 300),
      type: 'image',
      mediaId: 'm',
      fit: 'cover',
      radius: 0,
    } as unknown as SlideObject;
    const p = deck([photo, text('words', as('#ffffff', 'body'))]);
    expect(get(applyDeckLook(p, FOREST), 'words')).toEqual(get(p, 'words'));
  });

  it('take a plain background in an accent along, its words read on it', () => {
    const p = deck([text('words', c('#ffffff'))]);
    const s = first(p);
    (s.objects[0] as { fill: Rgba }).fill = as('#1d4ed8', 'accent1');
    const q = applyDeckLook(p, NIGHT);
    expect(get(q, 'bg').fill).toEqual({ ...accent('Night', 1), theme: 'accent1' });
    expect(contrastRatio(get(q, 'words').style.color, get(q, 'bg').fill)).toBeGreaterThanOrEqual(3);
  });

  it('reach the layouts, and the names of a theme from a file', () => {
    const file: DeckTheme = {
      id: 'f',
      name: 'File',
      look: { ...DEFAULT_LOOK, title: c('#402010'), body: c('#201008'), background: c('#fff8e8') },
      colors: Object.fromEntries(
        [
          'dk1',
          'lt1',
          'dk2',
          'lt2',
          'accent1',
          'accent2',
          'accent3',
          'accent4',
          'accent5',
          'accent6',
          'hlink',
          'folHlink',
        ].map((n, i) => [n, c(`#a000${10 + i}`)]),
      ) as DeckTheme['colors'],
    };
    const sheet: Slide = {
      id: 'sheet',
      objects: [
        { ...backdrop(PAPER.background), id: 'b' },
        shape('deco', { fill: as('#1d4ed8', 'accent3') }),
      ],
    };
    const p = deck([], PAPER, { themes: [file], layouts: [{ id: 'l', name: 'L', slide: sheet }] });
    const deco = applyDeckLook(p, file.look).meta.layouts![0]!.slide.objects[1] as unknown as { fill: Rgba };
    expect(deco.fill).toEqual({ ...file.colors.accent3, theme: 'accent3' });
  });
});

describe('what is new on a slide', () => {
  it('is linked: words, shapes and lines, and follows to another theme', () => {
    const p = deck([]);
    const s = first(p);
    const got = insertColoursOn(p, s);
    for (const x of [got.fill, got.line, got.ink]) expect(x.theme).toBeDefined();
    const words = newText(deckTheme(DEFAULT_THEME, p, s));
    expect(words.style.color).toEqual({ ...PAPER.body, theme: 'body' });
    const q = applyDeckLook(
      deck([
        { ...words, id: 'w', box: { ...words.box, y: 100 } },
        shape('line', { shape: 'line', stroke: { width: 6, color: got.line } }, 800),
      ]),
      NIGHT,
    );
    expect(rgb(get(q, 'w').style.color)).toEqual(rgb(NIGHT.body));
    expect(contrastRatio(get(q, 'line').stroke.color, NIGHT.background)).toBeGreaterThanOrEqual(3);
  });

  it('keeps its link through another background, and has its colour back after', () => {
    const p = deck([text('w', as('#333c4d', 'body'))]);
    const on = (s: Slide, fill: Rgba): Slide => ({
      ...s,
      objects: [{ ...s.objects[0]!, fill } as SlideObject, ...s.objects.slice(1)],
    });
    const dark = readableSlide(p, on(first(p), c('#0c1432')));
    const ink = (dark.objects[1] as unknown as { style: { color: Rgba } }).style.color;
    expect(ink.theme).toBe('body');
    expect(contrastRatio(ink, c('#0c1432'))).toBeGreaterThanOrEqual(4.5);
    expect(readableSlide(p, on(dark, PAPER.background)).objects[1]).toEqual(first(p).objects[1]);
  });
});
