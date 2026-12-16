import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import type { Playlist, Presentation, Slide, TextObject } from './schemas.ts';
import { convertToSlides, convertToSong, remapSectionIds, sectionSplits } from './songops.ts';

/*
 * D2-3 s-1 (deepen round 2): Convert to song splits a deck's section into parts. A playlist item's per-service
 * section order (`sections`) written while it was a deck names the original section, so it is remapped to the parts
 * (`sectionSplits`, read from the presentation before and after the save; nothing stored is added), and that service
 * then shows every slide it showed before, in the same order.
 */

const text = (id: string, t: string): TextObject => ({
  id,
  type: 'text',
  box: { x: 0, y: 0, w: 800, h: 400, rotation: 0 },
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
});
const slide = (id: string, words: string): Slide => ({ id, objects: [text(`${id}t`, words)] }) as Slide;
const deck = (): Presentation =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 'a',
        label: 'Slides',
        short: 'S',
        slides: [
          slide('1', 'Verse 1\nline'),
          slide('2', 'more'),
          slide('3', 'Chorus\nsing'),
          slide('4', 'Verse 2\nx'),
        ],
      },
      { id: 'b', label: 'End', short: 'E', slides: [slide('5', 'amen')] },
      { id: 'c', label: 'Two', short: 'T', slides: [slide('6', 'Chorus\nsing'), slide('7', 'Bridge\ny')] },
    ],
    arrangements: [],
  }) as unknown as Presentation;
let n = 0;
const ids = () => `n${++n}`;

const shown = (p: Presentation, sections: string[]) => {
  const playlist = {
    id: 'pl',
    rev: 1,
    name: 'Sunday',
    items: [{ id: 'i', kind: 'presentation', presentationId: p.id, sections }],
  } as unknown as Playlist;
  return expandCues({ playlist, presentations: { [p.id]: p }, media: {}, midiPresets: [] } as never).map(
    (c) => c.slideId,
  );
};

describe('sectionSplits', () => {
  it('lists each split section with its parts, in order; unsplit sections are not listed', () => {
    n = 0;
    const before = deck();
    const after = convertToSong(before, ids);
    expect(after.sections.map((s) => s.id)).toEqual(['a', 'n1', 'n2', 'b', 'c', 'n3']);
    expect([...sectionSplits(before, after)]).toEqual([
      ['a', ['a', 'n1', 'n2']],
      ['c', ['c', 'n3']],
    ]);
  });
  it('nothing for a save that splits nothing, or between unrelated presentations', () => {
    const before = deck();
    expect(sectionSplits(before, { ...before, kind: 'song' } as Presentation).size).toBe(0);
    expect(sectionSplits(before, convertToSlides(convertToSong(before, ids))).size).toBeGreaterThan(0);
    const other = { ...before, sections: [{ id: 'z', label: 'Z', short: 'Z', slides: [slide('9', 'x')] }] };
    expect(sectionSplits(before, other as Presentation).size).toBe(0);
  });
});

describe('remapSectionIds', () => {
  it('a per-service order written on the deck shows the same slides, in the same order, after the conversion', () => {
    const before = deck();
    const after = convertToSong(before, ids);
    for (const order of [['a'], ['c', 'a'], ['b', 'a', 'c', 'a'], ['c']]) {
      const remapped = remapSectionIds(order, sectionSplits(before, after));
      expect(shown(after, remapped)).toEqual(shown(before, order));
    }
  });
  it('is the same array when nothing it names was split, and is bounded to 500 ids', () => {
    const before = deck();
    const splits = sectionSplits(before, convertToSong(before, ids));
    const order = ['b', 'gone'];
    expect(remapSectionIds(order, splits)).toBe(order);
    expect(remapSectionIds(Array(400).fill('a'), splits)).toHaveLength(500);
  });
  it('fuzz: any order over any labelled deck keeps every slide it showed', () => {
    const words = fc.constantFrom('Verse 1\nx', 'Chorus\ny', 'Bridge\nz', 'plain', 'Verse 2\nw', '');
    fc.assert(
      fc.property(
        fc.array(fc.array(words, { maxLength: 6 }), { minLength: 1, maxLength: 4 }),
        fc.array(fc.nat(3), { maxLength: 6 }),
        (secs, pick) => {
          let k = 0;
          const before = {
            ...deck(),
            sections: secs.map((ws, i) => ({
              id: `s${i}`,
              label: `S${i}`,
              short: 'S',
              slides: ws.map((w) => slide(`x${k++}`, w)),
            })),
          } as Presentation;
          const order = pick.filter((i) => i < secs.length).map((i) => `s${i}`);
          const after = convertToSong(before, ids);
          expect(shown(after, remapSectionIds(order, sectionSplits(before, after)))).toEqual(
            shown(before, order),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});
