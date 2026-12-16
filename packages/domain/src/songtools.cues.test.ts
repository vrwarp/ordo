/**
 * Convert to song and the services that already use the deck (plan §6 "B4 songs (S)" deepen, correctness;
 * spec-b4-songs §4.2): a playlist item keeps showing the same slides, in the same order, with the same per-service
 * hidden slides, after Convert to song, whichever arrangement it names (the presentation's arrangements are expanded
 * section by section, slides are moved, never copied). And a song made by Convert to song, treated as slides and
 * converted again, is the same song: the per-service section orders a service wrote while it was a song (only songs
 * have that editor) keep resolving, part by part.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import type { Playlist, Presentation, Slide, TextObject } from './schemas.ts';
import { convertToSlides, convertToSong } from './songops.ts';

const box = (y: number) => ({ x: 0, y, w: 800, h: 300, rotation: 0 });
const text = (id: string, t: string, y = 0): TextObject => ({
  id,
  type: 'text',
  box: box(y),
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
});
const label = fc.constantFrom('Chorus', 'Verse 1', 'Verse 2', 'Bridge', '', 'Words', 'Chorus');
const slideArb = fc.record({ title: label, first: label, hidden: fc.boolean() });

const presArb = fc
  .tuple(
    fc.array(fc.array(slideArb, { maxLength: 5 }), { minLength: 1, maxLength: 4 }),
    fc.array(fc.array(fc.integer({ min: 0, max: 4 }), { maxLength: 6 }), { maxLength: 3 }),
  )
  .map(([secs, arrs]): Presentation => {
    let k = 0;
    const sections = secs.map((sl, si) => ({
      id: `sec${si}`,
      label: `S${si}`,
      short: `S${si}`,
      slides: sl.map(({ title, first, hidden }) => {
        k++;
        return {
          id: `s${k}`,
          objects: [text(`t${k}`, title), text(`l${k}`, `${first}\nwords ${k}`, 400)],
          lyricObjectId: `l${k}`,
          ...(hidden ? { hidden: true } : {}),
        } as Slide;
      }),
    }));
    return {
      id: 'p',
      rev: 1,
      title: 'Deck',
      kind: 'slides',
      meta: { tags: [] },
      sections,
      arrangements: arrs.map((ix, i) => ({
        id: `a${i}`,
        name: `A${i}`,
        sectionIds: ix.map((x) => (x < sections.length ? sections[x]!.id : 'gone')),
      })),
    } as unknown as Presentation;
  });

function cuesOf(p: Presentation, item: Record<string, unknown>) {
  const playlist = {
    id: 'pl',
    rev: 1,
    name: 'Sunday',
    items: [{ id: 'it', kind: 'presentation', presentationId: p.id, ...item }],
  } as unknown as Playlist;
  return expandCues({ playlist, presentations: { [p.id]: p }, media: {}, midiPresets: [] } as never)
    .filter((c) => c.kind === 'slide')
    .map((c) => [c.slideId, c.hidden === true] as const);
}

describe('Convert to song keeps every service resolving', () => {
  it('the same slides, order and hidden slides for every arrangement a service names (fuzz)', () => {
    fc.assert(
      fc.property(presArb, fc.array(fc.nat({ max: 30 }), { maxLength: 6 }), (p, hide) => {
        const song = convertToSong(
          p,
          (() => {
            let n = 0;
            return () => `new${++n}`;
          })(),
        );
        const hiddenSlides = hide.map((i) => `s${i}`);
        const items: Record<string, unknown>[] = [
          {},
          { hiddenSlides },
          { arrangementId: 'missing', hiddenSlides },
          ...p.arrangements.map((a) => ({ arrangementId: a.id, hiddenSlides })),
        ];
        for (const item of items) expect(cuesOf(song, item)).toEqual(cuesOf(p, item));
      }),
      { numRuns: 300 },
    );
  });

  it('a song treated as slides and converted again is the same song: section orders written meanwhile resolve', () => {
    fc.assert(
      fc.property(presArb, fc.array(fc.nat({ max: 12 }), { maxLength: 8 }), (p, pick) => {
        let n = 0;
        const song = convertToSong(p, () => `new${++n}`);
        // A per-service section order written while it was a song: any of its sections, repeats included.
        const order = pick.map((i) => song.sections[i % song.sections.length]!.id);
        const again = convertToSong(convertToSlides(song), () => `other${++n}`);
        expect(again.sections.map((s) => [s.id, s.slides.map((x) => x.id)])).toEqual(
          song.sections.map((s) => [s.id, s.slides.map((x) => x.id)]),
        );
        expect(again.arrangements).toEqual(song.arrangements);
        expect(cuesOf(again, { sections: order })).toEqual(cuesOf(song, { sections: order }));
      }),
      { numRuns: 300 },
    );
  });
});
