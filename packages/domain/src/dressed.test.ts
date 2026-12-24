import { describe, expect, it } from 'vitest';
import { shownDeck, withoutFrames } from './dressed.ts';
import type { Presentation, Slide } from './schemas.ts';

const frame = { id: 'f', type: 'shape', origin: { src: 'ordo', role: 'picture' } };
const words = { id: 't', type: 'text' };
const slide = (...objects: unknown[]) => ({ id: 's', objects }) as unknown as Slide;

describe('an empty picture place', () => {
  it('is on no screen, and nothing else is left out', () => {
    expect(withoutFrames(slide(frame, words)).objects).toEqual([words]);
    const p = { meta: {}, sections: [{ slides: [slide(frame, words)] }] } as unknown as Presentation;
    expect(shownDeck(p).sections[0]!.slides[0]!.objects).toEqual([words]);
  });
  it('changes nothing of a deck without one', () => {
    const filled = slide({ ...frame, type: 'image' }, words);
    expect(withoutFrames(filled)).toBe(filled);
    const p = { meta: {}, sections: [{ slides: [filled] }] } as unknown as Presentation;
    expect(shownDeck(p)).toBe(p);
  });
});
