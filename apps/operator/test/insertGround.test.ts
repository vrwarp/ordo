/** What new objects land on, and the colours they take there: a theme whose layouts are dark and light by turns. */
import {
  DEFAULT_THEME,
  type DeckTheme,
  hexToRgba as c,
  type Presentation,
  type Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/components/colorMath.ts';
import { deckTheme } from '../src/views/editor/deckTheme.ts';
import { backdrop } from '../src/views/editor/ops/deckLook.ts';
import { insertBackground, insertGround } from '../src/views/editor/ops/insertBackground.ts';
import { addPlaceholder } from '../src/views/editor/ops/layouts.ts';
import { readableSlide } from '../src/views/editor/ops/readableText.ts';
import { insertColours } from '../src/views/editor/shapeInsert.ts';

const [GREEN, CREAM, BLACK, WHITE] = [c('#1e4740'), c('#faf6f0'), c('#000000'), c('#ffffff')];
const theme: DeckTheme = {
  id: 't',
  name: 'Show and Tell',
  // A Google Slides theme: its "light 1" is the green, its "dark 1" a gold that cannot be read on the cream.
  colors: {
    lt1: GREEN,
    dk1: c('#a98a4e'),
    lt2: CREAM,
    dk2: BLACK,
    accent1: c('#203c36'),
    accent2: c('#d5b97a'),
    accent3: WHITE,
    accent4: c('#94a3bb'),
    accent5: c('#b35050'),
    accent6: c('#3a171b'),
    hlink: BLACK,
    folHlink: BLACK,
  },
  look: { titleFont: 'A', bodyFont: 'B', title: c('#d5b97a'), body: WHITE, background: GREEN },
};
/** The cream panel with its notch: a drawn outline over the green, not as high as the slide. */
const panel = {
  ...backdrop(CREAM),
  id: 'panel',
  box: { x: 0, y: 96, w: 1920, h: 888, rotation: 0 },
  origin: { src: 'pptx', role: 'shape' },
} as unknown as SlideObject;
const green = { ...backdrop(GREEN), id: 'green' };
const sheet: Slide = { id: 'sheet', objects: [green, panel] };
const plain: Slide = { id: 'plain', objects: [{ ...green, id: 'green2' }] };
const onPanel: Slide = { id: 'a', layout: 'section', theme: 't', objects: [{ ...green, id: 'g3' }] };
const onGreen: Slide = { id: 'b', layout: 'plain', theme: 't', objects: [{ ...green, id: 'g4' }] };
const deck = {
  id: 'd',
  kind: 'slides',
  meta: {
    tags: [],
    themes: [theme],
    layouts: [
      { id: 'section', name: 'Section header 1', slide: sheet, theme: 't' },
      { id: 'plain', name: 'Plain', slide: plain, theme: 't' },
    ],
  },
  sections: [{ id: 's', label: '', short: '', slides: [onPanel, onGreen] }],
} as unknown as Presentation;
const ink = (s: Slide) => deckTheme(DEFAULT_THEME, deck, s).textBoxDefaults.color;

describe('a light panel over a dark background', () => {
  it('is what new objects land on, on the layout and on its slides', () => {
    expect(insertBackground(deck, sheet)).toEqual({ kind: 'solid', color: GREEN });
    for (const s of [sheet, onPanel]) expect(insertGround(deck, s)).toEqual({ kind: 'solid', color: CREAM });
    for (const s of [plain, onGreen]) expect(insertGround(deck, s)).toEqual({ kind: 'solid', color: GREEN });
  });

  it("gives new text and placeholders the theme's dark text colour, and its body colour on the green", () => {
    for (const s of [sheet, onPanel]) expect(ink(s)).toEqual(BLACK);
    for (const s of [plain, onGreen]) expect(ink(s)).toEqual(WHITE);
    const made = (id: string) => {
      const r = addPlaceholder(deck, id);
      const l = r.p.meta.layouts!.find((x) => x.id === id)!;
      return (l.slide.objects.find((o) => o.id === r.id) as TextObject).style.color;
    };
    expect(made('section')).toEqual(BLACK);
    expect(made('plain')).toEqual(WHITE);
  });

  it('gives new lines and shapes a colour that stands out on it', () => {
    const deckColours = [CREAM, WHITE, c('#d5b97a')].map((color, i) => ({ color, uses: 9 - i }));
    const got = insertColours(deckColours, insertGround(deck, sheet));
    for (const color of [got.line, got.fill, got.ink])
      expect(contrastRatio(color, CREAM)).toBeGreaterThanOrEqual(3);
  });

  it('keeps what someone put on the slide out of it', () => {
    const card = { ...panel, id: 'card' } as SlideObject;
    expect(insertGround(deck, { ...onGreen, objects: [...onGreen.objects, card] })).toEqual({
      kind: 'solid',
      color: GREEN,
    });
  });

  it('keeps its words dark, and turns them only where they could not be read', () => {
    const words = {
      id: 'w',
      type: 'text',
      text: 'Hi',
      opacity: 1,
      box: { x: 400, y: 400, w: 900, h: 200, rotation: 0 },
    };
    const style = { ...DEFAULT_THEME.textBoxDefaults, color: BLACK };
    const withWords = (s: Slide): Slide => ({
      ...s,
      objects: [...s.objects, { ...words, style } as unknown as SlideObject],
    });
    const after = (s: Slide) => (readableSlide(deck, s).objects.at(-1) as TextObject).style.color;
    expect(after(withWords(onPanel))).toEqual(BLACK);
    expect(after(withWords(onGreen))).toEqual(WHITE);
  });
});
