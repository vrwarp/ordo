import { describe, expect, it } from 'vitest';
import type { AcceptedReason } from './accepted.ts';
import type { ReferenceDeckResult, SlideOutcome } from './reference-deck.ts';
import { summarize } from './reference-report.ts';

const slide = (n: number, ink: number, accepted?: AcceptedReason[]) =>
  ({
    n,
    status: 'scored',
    score: { n, ssim: 0.9, features: [], ink: { score: ink } },
    masked: {},
    backdrop: { verdict: 'match', delta: 0 },
    strayLink: 0,
    ...(accepted ? { accepted } : {}),
  }) as unknown as SlideOutcome;

describe('summarize', () => {
  it('counts and scores accepted differences apart from everything else', () => {
    const deck = {
      name: 'a',
      title: 'a',
      folder: 'a',
      slideCount: 3,
      slides: [slide(1, 0.8), slide(2, 0.6), slide(3, 0.1, ['rtl-base', 'chords'])],
      fonts: 'x',
      substituted: [],
      fontProblems: ['"X" is wrong'],
      importNotes: [],
    } as unknown as ReferenceDeckResult;
    const s = summarize([deck], [], { exportCompat: true });
    expect(s.decks[0]!.perSlide!.map((p) => p.n)).toEqual([1, 2]);
    expect(s.accepted).toMatchObject({
      slides: 1,
      reasons: { 'rtl-base': { slides: 1 }, chords: { slides: 1 }, 'overflow-cut': { slides: 0 } },
    });
    expect(s.accepted.meanInk).toBeCloseTo(0.1);
    expect(s.fontProblems).toEqual([{ problem: '"X" is wrong', decks: 1 }]);
  });
});
