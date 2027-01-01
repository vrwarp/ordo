/** The clock of a practice as it is drawn, in a wide window and in a narrow one (prd/11 J10.1, J10.3). */
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobilePresenterView } from '../src/decks/MobilePresenterView.tsx';
import { PracticeBar } from '../src/decks/PracticeClock.tsx';
import { usePractice } from '../src/decks/practice.ts';
import { newRun, pause, type PracticeRun, toSlide } from '../src/decks/practiceTimes.ts';
import { useShow } from '../src/services/show.ts';

const MIN = 60_000;
/** Drawn to markup, a store is read as it began. */
const draw = (run: PracticeRun, el: ReactElement): string => {
  Object.assign(usePractice.getInitialState(), { run });
  Object.assign(useShow.getInitialState(), { deckId: 'd', where: 'practice', startedAt: 0 });
  return renderToStaticMarkup(el);
};
const wide = () => createElement(PracticeBar, { slideId: 'b' });
const narrow = () =>
  createElement(MobilePresenterView, {
    id: 'd',
    practice: true,
    slideId: 'b',
    slides: [],
    cues: [],
    all: [],
    later: [],
    at: 1,
    clicks: 0,
    made: 0,
    tvLoops: 0,
    prefs: { notes: 20 },
  } as unknown as Parameters<typeof MobilePresenterView>[0]);
const words = (html: string) => html.replace(/<[^>]+>/g, '|');
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

/** A minute of the first slide, then two of the second. The page was opened long before that. */
const run = (target?: number) => toSlide(toSlide(newRun('d', target), 'a', 10 * MIN), 'b', 11 * MIN);

describe.each([
  ['wide', wide],
  ['narrow', narrow],
])('the clock of a practice, %s', (_, view) => {
  afterEach(() => {
    vi.useRealTimers();
    Object.assign(usePractice.getInitialState(), { run: undefined });
    Object.assign(useShow.getInitialState(), { deckId: undefined, where: undefined, startedAt: undefined });
  });
  const at = (ms: number) => vi.useFakeTimers({ now: ms, toFake: ['Date'] });

  it('counts what was practiced, and what is left', () => {
    at(13 * MIN);
    const html = draw(run(5 * MIN), view());
    expect(words(html)).toContain('|03:00|');
    expect(words(html)).toContain('|02:00 left|');
    expect(words(html)).toContain('|This slide 02:00|');
    expect(words(html)).not.toContain('Paused');
    expect(buttons(html)).toEqual(expect.arrayContaining(['Pause', 'Start over']));
  });

  it('says by how much it is over, and nothing without a target', () => {
    at(17 * MIN);
    expect(words(draw(run(5 * MIN), view()))).toContain('|02:00 over|');
    expect(draw(run(), view())).not.toContain('data-practice-left');
  });

  it('stands while paused, says so, and can go on', () => {
    at(60 * MIN);
    const html = draw(pause(run(5 * MIN), 13 * MIN), view());
    expect(words(html)).toContain('|03:00|');
    expect(words(html)).toContain('|Paused|');
    expect(buttons(html)).toEqual(expect.arrayContaining(['Resume', 'Start over']));
    expect(buttons(html)).not.toContain('Pause');
    // No other clock beside it that goes on.
    expect(html).not.toContain('data-elapsed');
  });
});
