/** The clock of a practice (prd/11 J10). */
import type { Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  newRun,
  pause,
  readTarget,
  recall,
  remember,
  resume,
  slideTime,
  summary,
  timed,
  toSlide,
  totalTime,
  untimed,
  writeTarget,
} from '../src/decks/practiceTimes.ts';

const deck = {
  id: 'd',
  sections: [
    { id: 's1', slides: [{ id: 'a', durationMs: 4000 }, { id: 'b' }] },
    { id: 's2', slides: [{ id: 'c', hidden: true }, { id: 'e' }] },
  ],
} as unknown as Presentation;
const times = (d: Pick<Presentation, 'sections'>) =>
  d.sections.flatMap((s) => s.slides.map((x) => x.durationMs));

describe('the time of a practice', () => {
  it('runs from the first slide on, not from the start', () => {
    const r = newRun('d');
    expect(totalTime(r, 90_000)).toBe(0);
    expect(totalTime(toSlide(r, 'a', 100_000), 103_000)).toBe(3000);
  });

  it('goes to the slide that is up, and a second visit is added to the first', () => {
    let r = toSlide(newRun('d'), 'a', 0);
    r = toSlide(r, 'b', 10_000);
    r = toSlide(r, 'a', 15_000);
    expect(slideTime(r, 'a', 17_000)).toBe(12_000);
    expect(slideTime(r, 'b', 17_000)).toBe(5000);
    expect(totalTime(r, 17_000)).toBe(17_000);
  });

  it('stands while paused, also when slides are looked through', () => {
    let r = pause(toSlide(newRun('d'), 'a', 0), 5000);
    r = toSlide(r, 'b', 60_000);
    expect(totalTime(r, 90_000)).toBe(5000);
    r = resume(r, 100_000);
    expect(slideTime(r, 'b', 102_000)).toBe(2000);
    expect(totalTime(r, 102_000)).toBe(7000);
    expect(pause(pause(r, 102_000), 200_000).ms).toEqual({ a: 5000, b: 2000 });
  });

  it('never goes back with the computer’s clock', () => {
    expect(totalTime(toSlide(newRun('d'), 'a', 10_000), 4000)).toBe(0);
  });
});

describe('what came of it', () => {
  it('lists the slides that were shown, by their numbers, and counts the others', () => {
    // b was passed on the way; c is hidden and was jumped to.
    expect(summary({ e: 8000, b: 300, c: 2000 }, deck)).toEqual({
      total: 10_300,
      rows: [
        { id: 'c', n: 3, ms: 2000 },
        { id: 'e', n: 4, ms: 8000 },
      ],
      missed: 2,
    });
  });

  it('a hidden slide is not missed', () => {
    expect(summary({ a: 1000, b: 1000, e: 1000 }, deck).missed).toBe(0);
  });

  it('gives a slide that was shown its time and leaves the others as they were', () => {
    expect(times({ sections: timed(deck, { b: 7400, e: 200, c: 9_999_000 }) })).toEqual([
      4000,
      7000,
      3_600_000,
      undefined,
    ]);
  });

  it('is run without any slide moving on by itself, and the deck is not touched', () => {
    expect(times(untimed(deck))).toEqual([undefined, undefined, undefined, undefined]);
    expect(times(deck)[0]).toBe(4000);
  });
});

describe('the target', () => {
  it('is minutes, or minutes and seconds', () => {
    expect(readTarget(' 25 ')).toBe(1_500_000);
    expect(readTarget('7:30')).toBe(450_000);
    for (const no of ['', '0', '7:75', '-3', 'abc', '1:2']) expect(readTarget(no)).toBeUndefined();
    expect(writeTarget(1_500_000)).toBe('25');
    expect(writeTarget(450_000)).toBe('7:30');
    expect(writeTarget(undefined)).toBe('');
  });
});

describe('what the device remembers', () => {
  it('is per person and deck, and bounded', () => {
    let text: string | null = remember(null, 'maria|d', {
      target: 60_000,
      last: { ms: 5000, at: 9 },
    });
    text = remember(text, 'jo|d', { target: 1000 });
    expect(recall(text, 'maria|d')).toMatchObject({
      target: 60_000,
      last: { ms: 5000, at: 9 },
    });
    expect(recall(text, 'jo|d').last).toBeUndefined();
    for (let i = 0; i < 60; i++) text = remember(text, `x${i}`, { target: 1000 });
    expect(JSON.parse(text)).toHaveLength(50);
    expect(recall(text, 'maria|d')).toEqual({});
  });

  it('takes nothing that is broken', () => {
    expect(recall('{', 'a')).toEqual({});
    expect(recall('[null,{"key":"a","target":"x","last":{"ms":-1,"at":2}}]', 'a')).toEqual({ key: 'a' });
  });
});
