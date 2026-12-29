import { describe, expect, it } from 'vitest';
import { castPlanes } from './castPlanes.ts';
import { DEFAULT_THEME, lyricSlide, type Slide } from './index.ts';

const text = (id: string) => ({ ...lyricSlide(id, DEFAULT_THEME).objects[0]!, id });
const video = {
  id: 'v',
  type: 'image',
  mediaId: 'clip',
  box: { x: 0, y: 0, w: 960, h: 540, rotation: 0 },
  fit: 'contain',
  opacity: 1,
  play: { mediaId: 'clip', start: 'auto', loop: false },
};
const slide = { id: 'a', objects: [text('below'), video, text('above')] } as unknown as Slide;
const ids = (s: Slide | undefined) => s?.objects.map((o) => o.id);

describe('a slide around what plays on it', () => {
  it('is whole where nothing plays', () => {
    expect(castPlanes(slide)).toEqual({ under: slide });
  });

  it('is cut at the video, whose still stays below it', () => {
    const two = castPlanes(slide, { of: 'v' });
    expect(ids(two.under)).toEqual(['below', 'v']);
    expect(ids(two.over)).toEqual(['above']);
    expect(castPlanes({ ...slide, objects: slide.objects.slice(0, 2) }, { of: 'v' }).over).toBeUndefined();
    expect(castPlanes(slide, { of: 'gone' })).toEqual({ under: slide });
  });

  it('lies all over a moving background, with the page it was imported as', () => {
    const two = castPlanes(slide, {});
    expect(ids(two.under)).toEqual([]);
    expect(ids(two.over)).toEqual(['below', 'v', 'above']);
    const page = { ...slide, imported: { fileId: 'f', page: 0, imageMediaId: 'p' } } as Slide;
    expect(castPlanes(page, {}).over?.imported?.imageMediaId).toBe('p');
    expect(castPlanes({ id: 'e', objects: [] } as Slide, {}).over).toBeUndefined();
  });
});
