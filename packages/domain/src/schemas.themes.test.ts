import { describe, expect, it } from 'vitest';
import {
  DECK_LAYOUTS_MAX,
  DECK_THEMES_MAX,
  type DeckLayout,
  type DeckTheme,
  Presentation,
  type Rgba,
} from './schemas.ts';

const c = (r: number): Rgba => ({ r, g: 20, b: 30, a: 1 });
const theme = (id: string): DeckTheme => ({
  id,
  name: 'Simple Light',
  colors: {
    dk1: c(1),
    lt1: c(2),
    dk2: c(3),
    lt2: c(4),
    accent1: c(5),
    accent2: c(6),
    accent3: c(7),
    accent4: c(8),
    accent5: c(9),
    accent6: c(10),
    hlink: c(11),
    folHlink: c(12),
  },
  look: { titleFont: 'Inter', bodyFont: 'Inter', title: c(1), body: c(3), background: c(2) },
});
const layout = (id: string, of?: string): DeckLayout => ({
  id,
  name: 'Title and body',
  plain: true,
  slide: { id: `slide-${id}`, objects: [] },
  ...(of ? { theme: of } : {}),
});
const deck = (meta: object, slide: object = {}) => ({
  id: 'p',
  rev: 1,
  title: 'Deck',
  kind: 'slides',
  meta: { tags: ['kept'], ...meta },
  sections: [{ id: 's', label: 'Slides', short: 'S', slides: [{ id: 'one', objects: [], ...slide }] }],
  arrangements: [],
  archived: false,
});
const many = <T>(n: number, make: (id: string) => T): T[] =>
  Array.from({ length: n }, (_, i) => make(`${i}`));

describe('themes and layouts a deck’s file brought along (design/31 §4.7)', () => {
  it('come back from the stored deck as they were', () => {
    const d = deck(
      { themes: [theme('t1'), theme('t2')], layouts: [layout('a', 't1'), layout('b')] },
      { theme: 't1' },
    );
    expect(Presentation.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('leave no key in a deck without them', () => {
    const p = Presentation.parse(deck({ layouts: [layout('a')] }));
    expect(p.meta).not.toHaveProperty('themes');
    expect(p.meta.layouts![0]).not.toHaveProperty('theme');
    expect(p.sections[0]!.slides[0]).not.toHaveProperty('theme');
  });

  it('hold as many as the caps say, and past them are dropped without the rest of the deck', () => {
    const full = Presentation.parse(
      deck({ themes: many(DECK_THEMES_MAX, theme), layouts: many(DECK_LAYOUTS_MAX, (i) => layout(i)) }),
    );
    expect(full.meta.themes).toHaveLength(DECK_THEMES_MAX);
    expect(full.meta.layouts).toHaveLength(DECK_LAYOUTS_MAX);
    const over = Presentation.parse(
      deck({
        themes: many(DECK_THEMES_MAX + 1, theme),
        layouts: many(DECK_LAYOUTS_MAX + 1, (i) => layout(i)),
      }),
    );
    expect(over.meta.themes).toBeUndefined();
    expect(over.meta.layouts).toBeUndefined();
    expect(over.meta.tags).toEqual(['kept']);
    expect(over.sections[0]!.slides).toHaveLength(1);
  });

  it.each([
    ['no list', 'x'],
    ['no colours', [{ ...theme('t'), colors: undefined }]],
    ['a colour that is none', [{ ...theme('t'), colors: { ...theme('t').colors, accent3: '#fff' } }]],
    ['no look', [{ ...theme('t'), look: null }]],
    ['an empty id', [theme('')]],
    ['an endless name', [{ ...theme('t'), name: 'x'.repeat(501) }]],
  ])('themes with %s are dropped, and the deck is read', (_, themes) => {
    const p = Presentation.parse(deck({ themes, layouts: [layout('a', 't')] }));
    expect(p.meta.themes).toBeUndefined();
    expect(p.meta.layouts).toEqual([layout('a', 't')]);
    expect(p.meta.tags).toEqual(['kept']);
  });

  it.each([7, null, {}, 'x'.repeat(101)])('a broken name of a theme (%#) costs only itself', (bad) => {
    const p = Presentation.parse(deck({ layouts: [{ ...layout('a'), theme: bad }] }, { theme: bad }));
    expect(p.meta.layouts).toHaveLength(1);
    expect(p.meta.layouts![0]!.theme).toBeUndefined();
    expect(p.sections[0]!.slides[0]!.theme).toBeUndefined();
  });
});
