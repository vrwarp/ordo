/**
 * Deepen round 1 (I + W, design-editor-tools §3 "Deck colour rule", §3.1): a new object's colour comes from what
 * the deck actually paints with.
 * - `deckColorCounts` counts every use of a colour across the deck (most used first, ties by first seen), with no
 *   theme or curated standard colours mixed in (the picker list `deckColors` puts the theme's text colour first
 *   and appends the Office colours; read as a rank, a deck without saturated colours handed new objects
 *   'Dark red' it never uses, and the theme colour outranked the deck's most used colour).
 * - WordArt insert (`wordArtFor`) reads the slide's background like the shape inserts (`insertBackground`): a white
 *   background shape is light, so the words take a deck colour or black, never white on white.
 * Red first.
 */
import {
  DEFAULT_THEME,
  Presentation,
  type Rgba,
  Slide as SlideSchema,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { deckColorCounts } from '../src/components/deckSwatches.ts';
import { pickDeckColour } from '../src/views/editor/pickDeckColour.ts';
import { insertColours } from '../src/views/editor/shapeInsert.ts';
import { wordArtFor } from '../src/views/editor/TextLook.tsx';

const rgb = (r: number, g: number, b: number): Rgba => ({ r, g, b, a: 1 });
const WHITE = rgb(255, 255, 255);
const GREY = rgb(90, 90, 90);
const TEAL = rgb(0, 110, 120);
const RED = rgb(170, 20, 20);
const box = { x: 0, y: 0, w: 100, h: 100, rotation: 0 };
const text = (id: string, color: Rgba): SlideObject =>
  ({
    id,
    type: 'text',
    box,
    text: 'x',
    style: { fontFamily: 'Inter', fontSizePx: 60, color },
    opacity: 1,
  }) as SlideObject;
const bgShape: SlideObject = {
  id: 'bg',
  type: 'shape',
  shape: 'rect',
  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
  fill: WHITE,
  opacity: 1,
} as SlideObject;

function deck(objects: SlideObject[]) {
  return Presentation.parse({
    id: 'cdeck',
    title: 'Deck',
    kind: 'slides',
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects })] }],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  });
}

describe('deckColorCounts', () => {
  it('counts every use, most used first, nothing that the deck does not paint with', () => {
    const p = deck([text('a', RED), text('b', TEAL), text('c', TEAL), text('d', TEAL), bgShape]);
    const c = deckColorCounts(p);
    expect(c).toEqual([
      { color: TEAL, uses: 3 },
      { color: RED, uses: 1 },
      { color: WHITE, uses: 1 },
    ]);
  });
  it('is bounded and empty for no deck', () => {
    expect(deckColorCounts(undefined)).toEqual([]);
    const many = Array.from({ length: 300 }, (_, i) => text(`t${i}`, rgb(i % 256, 7, 9)));
    expect(deckColorCounts(deck(many)).length).toBeLessThanOrEqual(64);
  });
  it('a deck without saturated colours gives new shapes the fallback, not a curated colour', () => {
    const p = deck([text('a', GREY), text('b', GREY), bgShape]);
    const picked = pickDeckColour(deckColorCounts(p), { kind: 'solid', color: WHITE }, 3, rgb(40, 90, 200));
    expect(picked.from).toBe('fallback');
    expect(insertColours(deckColorCounts(p), { kind: 'solid', color: WHITE }).fill).toEqual(rgb(40, 90, 200));
  });
});

describe('wordArtFor: the WordArt insert on its slide', () => {
  it('on a white background shape the words take the most used deck colour that reads, never white', () => {
    const p = deck([bgShape, text('a', RED), text('b', TEAL), text('c', TEAL)]);
    const o = wordArtFor(DEFAULT_THEME, 'both', p, p.sections[0]!.slides[0]!) as TextObject;
    expect(o.style.color).toEqual(TEAL);
    expect(o.style.outline?.color).toEqual(WHITE);
  });
  it('with no saturated deck colour: black on white', () => {
    const p = deck([bgShape, text('a', GREY)]);
    const o = wordArtFor(DEFAULT_THEME, 'both', p, p.sections[0]!.slides[0]!) as TextObject;
    expect(o.style.color).toEqual(rgb(0, 0, 0));
  });
  it('on the default (black) slide: white', () => {
    const p = deck([text('a', TEAL)]);
    const o = wordArtFor(DEFAULT_THEME, 'both', p, p.sections[0]!.slides[0]!) as TextObject;
    expect(o.style.color).toEqual(WHITE);
  });
});
