import {
  DEFAULT_THEME,
  type DeckLook,
  type DeckTheme,
  hexToRgba,
  type Presentation,
  type Rgba,
  type ShapeObject,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaintPopover } from '../src/components/ColorPicker.tsx';
import { DeckSwatchesSource, type SwatchSource } from '../src/components/deckSwatches.ts';
import { deckTheme } from '../src/views/editor/deckTheme.ts';
import {
  applyDeckLook,
  DEFAULT_LOOK,
  deckThemeOf,
  inThemeOf,
  LOOK_PRESETS,
  newSlideLook,
  themeColors,
  themeLook,
} from '../src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { contrastRatio } from '../src/views/editor/pickDeckColour.ts';
import { deckChoices, readyChoices, ThemeTiles } from '../src/views/editor/ThemeDialog.tsx';

const c = hexToRgba;
const look = (title: string, body: string, background: string): DeckLook => ({
  titleFont: 'Caladea',
  bodyFont: 'Carlito',
  title: c(title),
  body: c(body),
  background: c(background),
});
const theme = (id: string, name: string, l: DeckLook): DeckTheme => ({
  id,
  name,
  look: l,
  colors: {
    dk1: c('#101010'),
    lt1: c('#fefefe'),
    dk2: c('#203040'),
    lt2: c('#e0e0d0'),
    accent1: c('#a00001'),
    accent2: c('#a00002'),
    accent3: c('#a00003'),
    accent4: c('#a00004'),
    accent5: c('#a00005'),
    accent6: c('#a00006'),
    hlink: c('#a00001'),
    folHlink: c('#a00007'),
  },
});
const GREEN = look('#ffffff', '#f0fff0', '#104020');
const CREAM = look('#402010', '#201008', '#fff8e8');
const themes = [theme('g', 'Office Theme', GREEN), theme('c', 'Office Theme', CREAM)];
const PHOTO: Slide['objects'][number] = {
  id: 'photo',
  type: 'image',
  mediaId: 'm',
  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
  opacity: 1,
} as Slide['objects'][number];
const slideIn = (l: DeckLook, more: Partial<Slide> = {}): Slide => {
  const { layout: _l, ...s } = layoutSlide('points', l, { title: 'T', body: 'a' });
  return { ...s, ...more };
};
const deck = (slides: Slide[], meta: Partial<Presentation['meta']> = {}): Presentation =>
  ({
    id: 'p',
    kind: 'slides',
    title: 'Deck',
    meta: { tags: [], ...meta },
    sections: [{ id: 's', label: '', short: '', slides }],
  }) as unknown as Presentation;
const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');
const fill = (s: Slide) => (s.objects[0] as ShapeObject).fill;
const reads = (l: Pick<DeckLook, 'title' | 'body' | 'background'>) =>
  Math.min(contrastRatio(l.title, l.background), contrastRatio(l.body, l.background));

describe('the theme of the open slide', () => {
  const g = slideIn(GREEN, { theme: 'g' });
  const k = slideIn(CREAM, { theme: 'c' });
  const p = deck([g, k], { themes });

  it('is that the slide names, or its layout; an unknown one is none', () => {
    const l = { id: 'l', name: 'L', slide: slideIn(CREAM), theme: 'c' };
    const q = deck([g, k], { themes, layouts: [l] });
    expect(deckThemeOf(p, k)?.id).toBe('c');
    expect(deckThemeOf(q, slideIn(CREAM, { layout: 'l' }))?.id).toBe('c');
    expect(deckThemeOf(q, l.slide)?.id).toBe('c');
    expect(deckThemeOf(p, slideIn(CREAM, { theme: 'gone' }))).toBeUndefined();
    expect(deckThemeOf(p, undefined)).toBeUndefined();
  });

  it('gives new slides, text boxes and Bible slides its look; one chosen for every slide goes first', () => {
    expect(newSlideLook(p, g)).toEqual(GREEN);
    expect(newSlideLook(p, k)).toEqual(CREAM);
    expect(deckTheme(DEFAULT_THEME, p, k).textBoxDefaults).toMatchObject({
      fontFamily: 'Carlito',
      color: CREAM.body,
    });
    expect(newSlideLook(inThemeOf(p, k))).toEqual(CREAM);
    expect(inThemeOf(p, undefined)).toBe(p);
    const chosen = applyDeckLook(p, GREEN);
    expect(newSlideLook(chosen, k)).toEqual(GREEN);
    expect(inThemeOf(chosen, k)).toBe(chosen);
  });

  it('can always be read: white words of a theme on white go on its own dark colour', () => {
    const t = theme('w', 'White', look('#ffffff', '#ffffff', '#ffffff'));
    expect(themeLook(t).background).toEqual(t.colors.dk1);
    expect(newSlideLook(deck([g], { themes: [t] }), { ...g, theme: 'w' })).toEqual(themeLook(t));
  });

  it('gives the colour picker its colours once each, by names', () => {
    const got = themeColors(p, k);
    expect(got.map((x) => x.name)).toEqual([
      'Theme light 1',
      'Theme dark 1',
      'Theme light 2',
      'Theme dark 2',
      ...[1, 2, 3, 4, 5, 6].map((n) => `Theme accent ${n}`),
    ]);
    expect(themeColors(deck([k]), k)).toEqual([]);
  });

  it('a ready-made theme brings its accents, also with other fonts', () => {
    const night = LOOK_PRESETS.find((x) => x.name === 'Night')!;
    const q = applyDeckLook(p, { ...GREEN, ...night.look });
    expect(themeColors(q, k).map((x) => x.color)).toEqual(
      expect.arrayContaining([
        { ...night.look.background, theme: 'background' },
        ...night.accents.map((c, i) => ({ ...c, theme: `accent${i + 1}` })),
      ]),
    );
    // A new deck is in the first of them.
    expect(themeColors(deck([slideIn(DEFAULT_LOOK)]), undefined)).toHaveLength(9);
  });
});

describe('"Use on every slide"', () => {
  it('dresses each layout from its own theme, and keeps the themes to choose from again', () => {
    const layouts = [
      { id: 'a', name: 'A', slide: slideIn(GREEN), theme: 'g', plain: true },
      { id: 'b', name: 'B', slide: slideIn(CREAM), theme: 'c', plain: true },
    ];
    const to = { ...DEFAULT_LOOK };
    const p = applyDeckLook(deck([slideIn(GREEN, { theme: 'g' })], { themes, layouts }), to);
    expect(p.meta.themes).toBe(themes);
    for (const l of p.meta.layouts!) {
      expect(fill(l.slide)).toEqual(to.background);
      expect(texts(l.slide).map((o) => o.style.color)).toEqual([to.title, to.body]);
      expect(texts(l.slide).map((o) => o.style.fontFamily)).toEqual([to.titleFont, to.bodyFont]);
    }
  });

  it('leaves the colour of words over a picture, and of words on another colour they could not be read on', () => {
    const photo = slideIn(GREEN);
    photo.objects = [PHOTO, ...photo.objects.slice(1)];
    const other = slideIn(GREEN);
    other.objects[0] = { ...(other.objects[0] as ShapeObject), fill: c('#000020') };
    const p = applyDeckLook(deck([slideIn(GREEN), slideIn(GREEN), photo, other]), CREAM);
    const [plain, , pic, dark] = p.sections[0]!.slides as [Slide, Slide, Slide, Slide];
    expect(texts(plain).map((o) => o.style.color)).toEqual([CREAM.title, CREAM.body]);
    expect(texts(pic).map((o) => o.style.color)).toEqual([GREEN.title, GREEN.body]);
    expect(texts(dark).map((o) => o.style.color)).toEqual([GREEN.title, GREEN.body]);
    expect(fill(dark)).toEqual(c('#000020'));
    // A full-slide shape of the file's layout, over a background that does change.
    const art = slideIn(GREEN);
    art.objects.splice(1, 0, {
      ...(art.objects[0] as ShapeObject),
      id: 'art',
      origin: { src: 'pptx', role: 'deco' },
    });
    const q = applyDeckLook(deck([art]), CREAM).sections[0]!.slides[0]!;
    expect(texts(q).map((o) => o.style.color)).toEqual([GREEN.title, GREEN.body]);
  });
});

describe('"Use on every slide" in a deck of several themes', () => {
  const NIGHT = look('#ffffff', '#d0d0d0', '#101010');
  const colours = (s: Slide) => texts(s).map((o) => o.style.color);

  it('changes the slides of each theme, not only of the most used one', () => {
    const slides = [
      slideIn(GREEN, { theme: 'g' }),
      slideIn(GREEN, { theme: 'g' }),
      slideIn(CREAM, { theme: 'c' }),
    ];
    const p = applyDeckLook(deck(slides, { themes }), NIGHT);
    for (const s of p.sections[0]!.slides) {
      expect(fill(s)).toEqual(NIGHT.background);
      expect(colours(s)).toEqual([NIGHT.title, NIGHT.body]);
    }
  });

  it('changes slides made here in a theme whose own colours cannot be read', () => {
    const t = theme('w', 'White', look('#ffffff', '#111111', '#104020'));
    expect(themeLook(t)).not.toEqual(t.look);
    const made = slideIn(themeLook(t), { theme: 'w' });
    const file = slideIn(t.look, { theme: 'w' });
    const p = applyDeckLook(deck([slideIn(CREAM), slideIn(CREAM), file, made], { themes: [t] }), NIGHT);
    for (const s of p.sections[0]!.slides.slice(2)) {
      expect(fill(s)).toEqual(NIGHT.background);
      expect(colours(s)).toEqual([NIGHT.title, NIGHT.body]);
    }
  });

  it('gives words of another colour the new one where its background would hide them', () => {
    const s = slideIn(CREAM, { theme: 'c' });
    const [title, body] = texts(s) as [TextObject, TextObject];
    title.style = { ...title.style, color: c('#000000') };
    body.style = { ...body.style, color: c('#ff8800') };
    const free: TextObject = { ...body, id: 'free', style: { ...body.style, color: c('#111111') } };
    delete free.origin;
    s.objects.push(free);
    const plain = () => slideIn(CREAM, { theme: 'c' });
    const p = applyDeckLook(deck([s, plain(), plain()], { themes }), NIGHT);
    expect(colours(p.sections[0]!.slides[0]!)).toEqual([NIGHT.title, c('#ff8800'), NIGHT.body]);
  });

  it('keeps the colour of words on a panel that the new one cannot be read on', () => {
    const s = slideIn(CREAM, { theme: 'c' });
    const body = texts(s)[1]!;
    s.objects.splice(1, 0, {
      ...(s.objects[0] as ShapeObject),
      id: 'panel',
      box: body.box,
      fill: c('#ffffff'),
      origin: { src: 'pptx', role: 'deco' },
    });
    const p = applyDeckLook(deck([s], { themes }), NIGHT);
    expect(colours(p.sections[0]!.slides[0]!)).toEqual([NIGHT.title, CREAM.body]);
  });
});

describe('the Theme dialog', () => {
  it('offers ready-made themes whose words and accents can be told from the background', () => {
    expect(new Set(LOOK_PRESETS.map((x) => x.name)).size).toBe(LOOK_PRESETS.length);
    for (const x of LOOK_PRESETS) {
      expect(reads(x.look), x.name).toBeGreaterThanOrEqual(4.5);
      expect(x.accents, x.name).toHaveLength(6);
      const least = Math.min(...x.accents.map((a: Rgba) => contrastRatio(a, x.look.background)));
      expect(least, x.name).toBeGreaterThanOrEqual(3);
    }
  });

  it('names themes apart, and shows which one is taken', () => {
    const own = deckChoices([...themes, theme('n', ' ', look('#101010', '#202020', '#ffffff'))]);
    expect(own.map((x) => x.name)).toEqual(['Office Theme', 'Office Theme 2', 'Theme']);
    const html = renderToStaticMarkup(
      createElement(ThemeTiles, {
        title: 'In this deck',
        choices: own.slice(0, 2),
        look: CREAM,
        onPick: () => {},
      }),
    );
    expect(html.match(/aria-pressed="true"[^>]*title="([^"]+)"/)?.[1]).toBe('Office Theme 2');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  it('shows one theme as taken where two look the same but for an accent', () => {
    const other = theme('g2', 'Office Theme', GREEN);
    other.colors = { ...other.colors, accent6: c('#00ff00') };
    const choices = deckChoices([themes[0]!, other]);
    const on = (taken?: string) =>
      renderToStaticMarkup(
        createElement(ThemeTiles, { title: 'x', choices, look: GREEN, taken, onPick: () => {} }),
      ).match(/aria-pressed="true"[^>]*title="([^"]+)"/g);
    expect(on()).toEqual([expect.stringContaining('"Office Theme"')]);
    expect(on('g2')).toEqual([expect.stringContaining('"Office Theme 2"')]);
  });

  it('offers a theme the file has several times over once', () => {
    const own = deckChoices([...themes, theme('again', 'Office Theme', GREEN)]);
    expect(own.map((x) => x.id)).toEqual(['g', 'c']);
  });

  it('shows a ready-made theme without fonts in the deck’s', () => {
    const ready = readyChoices({ titleFont: 'Jost', bodyFont: 'Rubik' });
    expect(ready[0]!.look).toMatchObject({ titleFont: 'Jost', bodyFont: 'Rubik' });
    expect(ready.find((x) => x.name === 'Advent')!.look.titleFont).toBe('Caladea');
  });
});

describe('the Theme row of the colour picker', () => {
  const popover = (value: SwatchSource) =>
    renderToStaticMarkup(
      createElement(
        DeckSwatchesSource.Provider,
        { value },
        createElement(PaintPopover, {
          inline: true,
          anchor: null,
          value: { kind: 'solid', color: c('#123456') },
          onChange: () => undefined,
          onClose: () => undefined,
        }),
      ),
    );
  it('is there when the editor names a theme (Decks), its colours not repeated below', () => {
    const p = deck([slideIn(GREEN, { theme: 'g' })], { themes });
    const html = popover({
      presentation: p,
      colors: () => [{ color: GREEN.background, name: 'Theme dark 1' }],
    });
    expect(html).toContain('aria-label="Theme"');
    expect(html).toContain('aria-label="Theme dark 1"');
    expect(html).not.toContain('Presentation color #104020');
    const booth = popover({ presentation: p });
    expect(booth).not.toContain('aria-label="Theme"');
    expect(booth).toContain('Presentation color #104020');
    expect(booth).toContain('Presentation and theme colors');
  });
});
