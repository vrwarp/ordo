import type { Playlist, Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { cutOffNote, slidesToCheck } from '../src/lib/cutOffText.ts';

const deck = (id: string, slides: object[]) =>
  ({
    id,
    title: id.toUpperCase(),
    sections: [{ slides: slides.slice(0, 1) }, { slides: slides.slice(1) }],
  }) as unknown as Presentation;
const item = (presentationId: string, more: object = {}) => ({
  kind: 'presentation',
  presentationId,
  ...more,
});
const playlist = (...items: object[]) => ({ items }) as unknown as Playlist;
const s = (id: string, more: object = {}) => ({ id, objects: [], ...more });

describe('the slides the readiness strip looks at', () => {
  const a = deck('a', [s('1'), s('2', { hidden: true }), s('3'), s('4')]);
  const at = (p: Playlist, fonts: { scope?: string }[] = []) =>
    slidesToCheck(p, [a], fonts).map((x) => `${x.deck}${x.number}`);

  it('only those shown, each once, numbered through the deck', () => {
    expect(at(playlist(item('a', { hiddenSlides: ['4'] })))).toEqual(['a1', 'a3']);
    expect(at(playlist(item('a'), item('a')))).toEqual(['a1', 'a3', 'a4']);
    expect(at(playlist(item('a', { skipped: true }), item('gone'), { kind: 'header' }))).toEqual([]);
  });

  it('not a deck with fonts of its own, which this page has not loaded', () => {
    expect(at(playlist(item('a')), [{ scope: 'a' }])).toEqual([]);
    expect(at(playlist(item('a')), [{}, { scope: 'b' }])).toHaveLength(3);
  });

  it('the note names the decks and slides', () => {
    const f = (d: string, number: number) => ({
      deck: d,
      title: d.toUpperCase(),
      number,
      slide: s('x') as never,
    });
    expect(cutOffNote([])).toBeUndefined();
    expect(cutOffNote([f('a', 2)])).toBe('Text runs off the slide: A (slide 2)');
    expect(cutOffNote([f('a', 1), f('a', 2), f('a', 3), f('a', 5), f('b', 1)])).toBe(
      'Text runs off the slide: A (slides 1, 2, 3 and 1 more); B (slide 1)',
    );
  });
});
