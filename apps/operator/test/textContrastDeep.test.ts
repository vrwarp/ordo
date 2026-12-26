/**
 * Deepen round 1 (W, design-editor-tools §3.1 "Contrast hint", Q6): the hint's verdict is right in the cases the
 * draft got wrong.
 * - A translucent box, glow or shadow is judged as it is drawn: blended over the slide background (the draft took
 *   its colour at full strength: black words in the Boxed look over a white slide read as black on black, a hint
 *   for text that reads well).
 * - An outline that cannot be seen (alpha under .5) does not back the glyphs (the draft counted any colour).
 * - Words coloured run by run are judged by every colour they show (the draft read only the style's colour).
 * - The background is the slide's as drawn (`contrastBackground`): a background shape is a solid colour, a
 *   background picture object, an imported slide picture or the slide's/presentation's media is a picture to
 *   sample (with its media id); the draft read every slide without media as black.
 * Red first.
 */
import { DEFAULT_THEME, Presentation, type Rgba, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { contrastBackground, readableOutline, textContrast } from '../src/views/editor/textContrast.ts';

const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const black: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const light = { kind: 'solid', color: white } as const;
const dark = { kind: 'solid', color: black } as const;
const style = (over: object) => ({
  ...DEFAULT_THEME.textBoxDefaults,
  fontSizePx: 120,
  fontWeight: 700,
  ...over,
});

describe('translucent backing is blended over the background', () => {
  it('black words in a .55 black box over white read on grey (no hint)', () => {
    const v = textContrast(
      style({ color: black, fill: { color: { ...black, a: 0.55 }, radius: 12 } }),
      light,
    );
    expect(v.ok).toBe(true);
    expect(v.ratio!).toBeGreaterThan(3);
    expect(v.ratio!).toBeLessThan(6);
  });
  it('white words in a .55 black box over white read on grey too', () => {
    const v = textContrast(
      style({ color: white, fill: { color: { ...black, a: 0.55 }, radius: 12 } }),
      light,
    );
    expect(v.ok).toBe(true);
    expect(v.ratio!).toBeLessThan(6);
  });
  it('a translucent box is blended over each sample of a picture', () => {
    const samples = Array.from({ length: 128 }, () => white);
    const v = textContrast(
      style({ color: white, fill: { color: { ...black, a: 0.55 }, radius: 12 } }),
      { kind: 'media' },
      samples,
    );
    expect(v.ratio!).toBeLessThan(6);
  });
});

describe('an invisible outline backs nothing', () => {
  it('white words with a transparent 4 px outline on white: the hint shows', () => {
    expect(
      textContrast(style({ color: white, outline: { width: 4, color: { ...black, a: 0 } } }), light).ok,
    ).toBe(false);
    expect(textContrast(style({ color: white, outline: { width: 4, color: black } }), light).ok).toBe(true);
  });
});

describe('run colours', () => {
  it('a black run on black is hard to read though the style is white', () => {
    expect(textContrast(style({ color: white }), dark, undefined, [black]).ok).toBe(false);
    expect(textContrast(style({ color: white }), dark, undefined, [white]).ok).toBe(true);
    // Hostile run colours are skipped.
    expect(
      textContrast(style({ color: white }), dark, undefined, [null, { r: Number.NaN }] as never).ok,
    ).toBe(true);
  });
});

describe('contrastBackground: the slide as drawn', () => {
  const deck = (objects: SlideObject[], slide: object = {}, pres: object = {}) =>
    Presentation.parse({
      id: 'cb',
      title: 'Deck',
      kind: 'slides',
      ...pres,
      sections: [
        {
          id: 'sec',
          label: 'Main',
          short: 'M',
          slides: [SlideSchema.parse({ id: 's1', objects, ...slide })],
        },
      ],
      arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
    });
  const full = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
  it('a white background shape is white', () => {
    const p = deck([
      { id: 'bg', type: 'shape', shape: 'rect', box: full, fill: white, opacity: 1 } as SlideObject,
    ]);
    expect(contrastBackground(p, p.sections[0]!.slides[0]!)).toEqual({ bg: light });
  });
  it('nothing: black', () => {
    const p = deck([]);
    expect(contrastBackground(p, p.sections[0]!.slides[0]!)).toEqual({ bg: dark });
  });
  it('background media of the slide or the presentation: a picture with its id, drawn to cover', () => {
    const p = deck([], { backgroundMediaId: 'm1' });
    expect(contrastBackground(p, p.sections[0]!.slides[0]!)).toEqual({
      bg: { kind: 'media' },
      media: { id: 'm1', fit: 'cover', box: { x: 0, y: 0, w: 1920, h: 1080 } },
    });
    const q = deck([], {}, { backgroundMediaId: 'm2' });
    expect(contrastBackground(q, q.sections[0]!.slides[0]!).media).toEqual({
      id: 'm2',
      fit: 'cover',
      box: { x: 0, y: 0, w: 1920, h: 1080 },
    });
  });
  it('a background picture object: its picture in its box', () => {
    const p = deck([
      {
        id: 'pic',
        type: 'image',
        mediaId: 'm3',
        box: { x: 100, y: 0, w: 1720, h: 1080, rotation: 0 },
        fit: 'contain',
        opacity: 1,
        origin: { src: 'pptx', role: 'bg' },
      } as unknown as SlideObject,
    ]);
    expect(contrastBackground(p, p.sections[0]!.slides[0]!).media).toEqual({
      id: 'm3',
      fit: 'contain',
      box: { x: 100, y: 0, w: 1720, h: 1080 },
    });
  });
});

describe('the outline of "Fix"', () => {
  const grey = (v: number): Rgba => ({ r: v, g: v, b: v, a: 1 });
  it('is black for light text and white for dark text', () => {
    expect(readableOutline(style({ color: white })).color).toEqual(black);
    expect(readableOutline(style({ color: grey(40) })).color).toEqual(white);
    // The words' own colours count, not only the box's.
    expect(readableOutline(style({ color: grey(40) }), [grey(20)]).color).toEqual(white);
  });
  it('makes text of any one colour readable, on black and on white, small or large', () => {
    for (let v = 0; v <= 255; v += 5)
      for (const fontSizePx of [30, 120])
        for (const bg of [light, dark]) {
          const s = style({ color: grey(v), fontSizePx, fontWeight: 400 });
          expect(textContrast({ ...s, outline: readableOutline(s) }, bg).ok, `${v} at ${fontSizePx}`).toBe(
            true,
          );
        }
  });
});
