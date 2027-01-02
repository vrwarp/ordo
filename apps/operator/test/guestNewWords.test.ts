/**
 * The words a guest puts on a slide without a text box (decks/guest/newWords.ts): as the editor's own new text box, and
 * readable on what the link shows of the slide.
 */
import { DEFAULT_THEME, type DeckLook, type Presentation, type Rgba, type Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { newWords } from '../src/decks/guest/newWords.ts';
import { autoInk } from '../src/lib/autoInk.ts';
import { deckTheme } from '../src/views/editor/deckTheme.ts';
import { backdrop, DEFAULT_LOOK, LOOK_PRESETS } from '../src/views/editor/ops/deckLook.ts';
import { contrastRatio } from '../src/views/editor/pickDeckColour.ts';

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
type Obj = Slide['objects'][number];
/** A plain background as a link shows it: without where it came from. */
const plain = (fill: Rgba): Obj => {
  const { origin: _from, ...o } = backdrop(fill);
  return o;
};
const picture = (box: Partial<Obj['box']> = {}): Obj =>
  ({
    id: 'pic',
    type: 'image',
    mediaId: 'm',
    fit: 'cover',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0, ...box },
    opacity: 1,
    radius: 0,
  }) as Obj;
const add = (objects: Obj[], look?: DeckLook, more: Partial<Slide> = {}) => {
  const s = { id: 's', objects, ...more } as Slide;
  return newWords('Placeholder words', s, { slides: [s] }, look);
};

describe('words a guest adds', () => {
  it('are dark on a white slide of a deck that names no look', () => {
    const o = add([plain(WHITE)]);
    expect(o.text).toBe('Placeholder words');
    expect(o.style.color).toEqual({ ...DEFAULT_LOOK.body, theme: 'body' });
    expect(o.style.outline).toBeUndefined();
    expect(contrastRatio(o.style.color, WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(LOOK_PRESETS.map((x) => [x.name, { ...DEFAULT_LOOK, ...x.look }] as const))(
    'have the font and colour of a new text box in the editor: %s',
    (_, look) => {
      const o = add([plain(look.background)], look);
      const s = { id: 's', objects: [backdrop(look.background)] } as unknown as Slide;
      const p = { meta: { look }, sections: [{ slides: [s] }] } as unknown as Presentation;
      const { color, fontFamily, fontWeight, fontSizePx } = deckTheme(DEFAULT_THEME, p, s).textBoxDefaults;
      expect(o.style).toMatchObject({ color, fontFamily, fontWeight, fontSizePx });
      expect(color).toEqual({ ...look.body, theme: 'body' });
    },
  );

  it('leave the colour of the look where it cannot be read on the slide', () => {
    const light = autoInk('body', [{ r: 0, g: 0, b: 0, a: 1 }]);
    expect(contrastRatio(light, WHITE)).toBeLessThan(1.1);
    expect(add([plain({ r: 17, g: 24, b: 39, a: 1 })]).style.color).toEqual({ ...light, theme: 'body' });
    // No background at all is black.
    expect(add([]).style.color).toEqual({ ...light, theme: 'body' });
  });

  it('are outlined where a picture lies under them, and only there', () => {
    const dark = add([plain(WHITE), picture({ x: 400, y: 300, w: 600, h: 400 })]);
    expect(dark.style.color).toEqual({ ...DEFAULT_LOOK.body, theme: 'body' });
    expect(dark.style.outline?.color).toEqual(WHITE);
    for (const o of [add([picture()]), add([], undefined, { backgroundMediaId: 'm' })]) {
      expect(o.style.color).toEqual(WHITE);
      expect(o.style.outline?.color).toMatchObject({ r: 0, g: 0, b: 0 });
    }
    expect(add([plain(WHITE), picture({ w: 100, h: 100 })]).style.outline).toBeUndefined();
  });
});
