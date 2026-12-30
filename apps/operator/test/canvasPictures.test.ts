import type { Media, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { pictureHashes, slidesNear } from '../src/views/editor/canvasPictures.ts';

const slide = (id: string, objects: unknown[] = []) => ({ id, objects }) as unknown as Slide;
const deck = {
  sections: [{ slides: [slide('a'), slide('b')] }, { slides: [slide('c'), slide('d')] }],
} as never;
const near = (id: string) => slidesNear(deck, id).map((s) => s.id);

describe('slidesNear', () => {
  it('is the next two and the one before, across sections', () => {
    expect(near('b')).toEqual(['c', 'd', 'a']);
    expect(near('a')).toEqual(['b', 'c']);
    expect(near('d')).toEqual(['c']);
    expect(near('gone')).toEqual([]);
  });
});

describe('pictureHashes', () => {
  it('is the background and the pictures, without media the library lacks', () => {
    const media = (id: string) =>
      id === 'lost'
        ? undefined
        : ({ id, kind: 'image', original: { hash: `h-${id}`, mime: 'image/png' } } as unknown as Media);
    const s = slide('s', [
      { id: '1', type: 'image', mediaId: 'one' },
      { id: '2', type: 'image', mediaId: 'lost' },
      { id: '3', type: 'text' },
    ]);
    expect(pictureHashes(s, 'bg', media)).toEqual(['h-bg', 'h-one']);
    expect(pictureHashes(s, undefined, media)).toEqual(['h-one']);
  });
});
