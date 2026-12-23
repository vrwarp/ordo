import { describe, expect, it } from 'vitest';
import {
  baselineOf,
  compareReference,
  decodeBaseline,
  DEFAULT_LIMITS,
  encodeBaseline,
  mergeBaseline,
} from './reference-baseline.ts';
import type { ReferenceDeckResult, SlideOutcome } from './reference-deck.ts';

const scored = (
  n: number,
  ssim: number,
  ink: number,
  verdict: 'match' | 'mismatch' = 'match',
): SlideOutcome =>
  ({
    n,
    status: 'scored',
    score: { n, ssim, ink: { score: ink } },
    masked: {},
    backdrop: { verdict, delta: 0 },
    strayLink: 0,
  }) as unknown as SlideOutcome;
const excluded = (n: number, reason: 'blank' | 'missing-media'): SlideOutcome => ({
  n,
  status: 'excluded',
  reason,
});
const deck = (name: string, slides: SlideOutcome[], fonts = 'aaaaaaaa') =>
  ({ name, slides, fonts, slideCount: slides.length }) as unknown as ReferenceDeckResult;

const NAME = "vifa--🎶 Songs--It's on • 🇮🇩";
const good = [scored(1, 0.98, 0.8), scored(2, 0.97, 0.7), excluded(3, 'blank'), excluded(4, 'missing-media')];
const base = baselineOf([deck(NAME, good)]);
const compare = (slides: SlideOutcome[], fonts?: string) =>
  compareReference([deck(NAME, slides, fonts)], base, [NAME]);

describe('reference baseline', () => {
  it('survives writing and reading, one short line a deck', () => {
    const b = baselineOf([deck('b', [scored(1, 1, 0, 'mismatch')]), deck(NAME, good)]);
    const text = encodeBaseline(b);
    expect(decodeBaseline(text)).toEqual(b);
    expect(text).toContain('"slides": "1:9800/8000 2:9700/7000 3:-blank 4:-missing-media"');
    expect(text).toContain('"slides": "1:10000/0b"');
    expect(encodeBaseline(decodeBaseline(text))).toBe(text);
  });
  it('refuses what it cannot read', () => {
    expect(() => decodeBaseline('{"version":9,"decks":{}}')).toThrow(/version/);
    expect(() => decodeBaseline('{"version":1,"decks":{"a":{"fonts":"x","slides":"1:?"}}}')).toThrow(
      /"a".*1:\?/,
    );
  });
  it('merges a partial run, and starts a deck over when its fonts changed', () => {
    const one = mergeBaseline(base, baselineOf([deck(NAME, [scored(2, 0.99, 0.9)])])).get(NAME)!;
    expect(one.slides.size).toBe(4);
    expect(one.slides.get(2)).toMatchObject({ ssim: 0.99 });
    expect(
      mergeBaseline(base, baselineOf([deck(NAME, [scored(2, 1, 1)], 'bbbbbbbb')])).get(NAME)!.slides.size,
    ).toBe(1);
  });
});

describe('compareReference', () => {
  it('passes the same run and a better one', () => {
    expect(compare(good)).toMatchObject({ passed: true, compared: 2, failures: [] });
    expect(compare([scored(1, 0.99, 0.9), ...good.slice(1)]).passed).toBe(true);
  });
  it('fails on ink alone when SSIM hides it, and on SSIM alone', () => {
    expect(compare([scored(1, 0.98, 0.6), ...good.slice(1)]).failures[0]).toMatch(
      /slide 1: ink 80.00% -> 60.00%/,
    );
    expect(compare([scored(1, 0.97, 0.8), ...good.slice(1)]).failures[0]).toMatch(/slide 1: SSIM/);
  });
  it('fails on a small drop of the whole deck', () => {
    const r = compare([scored(1, 0.98, 0.78), scored(2, 0.97, 0.68), ...good.slice(2)]);
    expect(r.failures).toEqual([expect.stringMatching(/mean ink 75.00% -> 73.00% over 2 slides/)]);
  });
  it('fails when a slide leaves the score, a blank one draws, or a backdrop goes wrong', () => {
    expect(compare([excluded(1, 'blank'), ...good.slice(1)]).failures[0]).toMatch(/was scored, now excluded/);
    expect(compare([...good.slice(0, 2), scored(3, 0.9, 0)]).failures[0]).toMatch(/was blank, now draws/);
    expect(compare([scored(1, 0.98, 0.8, 'mismatch')]).failures[0]).toMatch(/backdrop/);
  });
  it('fails for a deck without a result, and when nothing could be compared', () => {
    expect(compareReference([], base, [NAME]).failures).toEqual([
      `"${NAME}": no result`,
      'no slide could be compared with the baseline',
    ]);
  });
  it('widens the limits for a deck drawn with other font files, and says so', () => {
    const slides = [scored(1, 0.97, 0.74), scored(2, 0.97, 0.7)];
    expect(compare(slides).passed).toBe(false);
    const drifted = compare(slides, 'bbbbbbbb');
    expect(drifted.passed).toBe(true);
    expect(drifted.notes[0]).toMatch(/other font files/);
  });
  it('compares only what a sampled run scored, and counts new slides', () => {
    const r = compare([scored(1, 0.98, 0.8), { n: 2, status: 'unsampled' }, scored(9, 1, 1)]);
    expect(r).toMatchObject({ passed: true, compared: 1 });
    expect(r.notes).toEqual(['1 slide(s) are not in the baseline and were not compared']);
  });
  it('asks for a gain on either metric with requireGain', () => {
    const go = (ink: number) =>
      compareReference([deck(NAME, [scored(1, 0.98, ink)])], base, [NAME], {
        ...DEFAULT_LIMITS,
        requireGain: true,
      });
    expect(go(0.8).passed).toBe(false);
    expect(go(0.81).passed).toBe(true);
  });
});
