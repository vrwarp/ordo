import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ImageObject, Presentation } from '@ordo/domain';
import {
  canUnpicture,
  RASTER_PICTURE_CARD,
  RASTER_UNPICTURE_BUTTON,
  RASTER_UNPICTURE_HINT,
  unpictureMessage,
} from './pptxRaster.ts';

/** B5 Part A, "Make shapes editable": who may ask, and what the editor says (plain words: the owner's). */
const pic = (extra: Partial<ImageObject> = {}): ImageObject => ({
  id: 'pic',
  type: 'image',
  box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
  mediaId: 'm',
  fit: 'stretch',
  opacity: 1,
  radius: 0,
  locked: true,
  origin: {
    src: 'pptx',
    role: 'raster',
    raster: { from: 'slide', cv: 3, rv: 1, pts: 128, h: '0123456789abcdef', n: 3 },
  },
  ...extra,
});
const deck = { source: { kind: 'pptx', fileId: 'a'.repeat(64) } } as unknown as Pick<Presentation, 'source'>;

describe('canUnpicture (the switch injected both ways)', () => {
  it('a picture of shapes with its provenance, from a presentation with its PowerPoint file, while on', () => {
    expect(canUnpicture(pic(), deck, true)).toBe(true);
    expect(canUnpicture(pic(), deck, false)).toBe(false);
    expect(canUnpicture(pic({ origin: { src: 'pptx', role: 'picture' } }), deck, true)).toBe(false);
    expect(canUnpicture(pic({ origin: { src: 'pptx', role: 'raster' } }), deck, true)).toBe(false);
    expect(canUnpicture(pic(), { source: undefined } as Pick<Presentation, 'source'>, true)).toBe(false);
  });
});

describe('the words', () => {
  it('say what happens, each refusal in plain words, never "raster", "recipe" or "converter"', () => {
    const lines = [
      RASTER_UNPICTURE_BUTTON,
      RASTER_UNPICTURE_HINT,
      RASTER_PICTURE_CARD,
      ...(['limit', 'objects', 'points', 'changed', 'gone', 'whole'] as const).map(
        (refused) => unpictureMessage({ refused }).text,
      ),
      unpictureMessage({ shapes: 8, placed: 'same' }).text,
      unpictureMessage({ shapes: 1, placed: 'imported' }).text,
      unpictureMessage(undefined).text,
    ];
    for (const l of lines) expect(l).not.toMatch(/raster|recipe|converter/i);
    expect(RASTER_UNPICTURE_BUTTON).toBe('Make shapes editable');
    expect(RASTER_PICTURE_CARD).toMatch(/Make shapes editable/);
    expect(unpictureMessage({ shapes: 8, placed: 'same' })).toEqual({
      text: 'The image is 8 shapes again.',
      tone: 'ok',
    });
    expect(unpictureMessage({ refused: 'limit' }).tone).toBe('warn');
    expect(unpictureMessage({ shapes: 1, placed: 'imported' }).text).toMatch(/where it was imported/);
    // OQ5 as built: a flip or a crop counts as a turn or a resize, and the words say so.
    expect(unpictureMessage({ shapes: 1, placed: 'imported' }).text).toMatch(
      /resized, rotated, flipped, or cropped/,
    );
  });

  it('the editor sends the request with one slide and the picture', () => {
    const src = readFileSync(new URL('../views/editor/RasterPictureNote.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/slideIds: \[slideId\], unpicture: o\.id/);
  });
});
