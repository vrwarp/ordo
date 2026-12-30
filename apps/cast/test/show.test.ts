import type { Transition } from '@ordo/domain';
import type { CastShot } from '@ordo/protocol/cast.ts';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/style.css', () => ({}));
const { keyOf } = await import('../src/draw.ts');
const { moveFor } = await import('../src/stage.ts');
type Made = import('../src/draw.ts').Made;

const push: Transition = { kind: 'crossfade', ms: 700, style: { name: 'push', dir: 'l' } };
const clip = {
  key: 'k',
  hash: 'h',
  box: { x: 0, y: 0, w: 1, h: 1, turn: 0 },
  fit: 'cover',
  opacity: 1,
  volume: 0,
  loop: true,
  playing: true,
  at: 0,
} as const;
const shot = (slide: string, more: Partial<CastShot> = {}): CastShot => ({
  rev: 1,
  fonts: 1,
  slide,
  photos: {},
  black: false,
  move: push,
  ...more,
});
const made = (s: CastShot) => ({ shot: s }) as Made;

describe('how a slide comes in on a TV (design/46 §6)', () => {
  it('as the deck says where nothing plays', () => {
    const { ms, code } = moveFor(made(shot('a')), made(shot('b')));
    expect(ms).toBe(700);
    expect(code).toBeGreaterThan(0);
    expect(moveFor(made(shot('a')), made(shot('b', { move: { kind: 'crossfade', ms: 300 } })))).toEqual({
      ms: 300,
      code: 0,
    });
    expect(moveFor(made(shot('a')), made(shot('b', { move: { kind: 'cut' } }))).ms).toBe(0);
  });

  it('at once to and from a video, with a short fade to and from a countdown', () => {
    const plays = made(shot('v', { clip }));
    expect(moveFor(made(shot('a')), plays)).toEqual({ ms: 0, code: 0 });
    expect(moveFor(plays, made(shot('b')))).toEqual({ ms: 0, code: 0 });
    expect(moveFor(plays, made(shot('w', { clip })))).toEqual({ ms: 0, code: 0 });
    const counts = made(shot('t', { timer: {} as CastShot['timer'] }));
    expect(moveFor(made(shot('a')), counts)).toEqual({ ms: 150, code: 0 });
    expect(moveFor(counts, made(shot('b')))).toEqual({ ms: 150, code: 0 });
    expect(moveFor(counts, made(shot('b', { move: { ...push, ms: 80 } as Transition }))).ms).toBe(80);
    expect(moveFor(counts, plays).ms).toBe(0);
    // A sound is nothing to see.
    const { box: _, ...sound } = clip;
    expect(moveFor(made(shot('a')), made(shot('s', { clip: sound }))).ms).toBe(700);
  });

  it('at once for the first slide and for a change made to the one that is up; words hidden come and go as the deck says', () => {
    expect(moveFor(undefined, made(shot('a'))).ms).toBe(0);
    expect(moveFor(made(shot('a')), made(shot('a', { rev: 2 }))).ms).toBe(0);
    expect(moveFor(made(shot('a')), made(shot('a', { bare: true }))).ms).toBe(700);
  });
});

describe('what is drawn again', () => {
  const key = (s: CastShot, text = 't', round = 0) => keyOf(s, text, round);

  it('is a slide whose own text, photos or fonts changed, not every slide of a new version', () => {
    expect(key(shot('a', { rev: 2 }))).toBe(key(shot('a')));
    expect(key(shot('a', { black: true, move: { kind: 'cut' } }))).toBe(key(shot('a')));
    expect(key(shot('a'), 'other')).not.toBe(key(shot('a')));
    expect(key(shot('a'), 't', 1)).not.toBe(key(shot('a')));
    expect(key(shot('a', { fonts: 2 }))).not.toBe(key(shot('a')));
    expect(key(shot('a', { photos: { p: ['n', 1, 1] } }))).not.toBe(key(shot('a')));
  });

  it('is a step of a build only over a video, where it has no pieces', () => {
    expect(key(shot('a', { step: { n: 1 } }))).toBe(key(shot('a', { step: { n: 2 } })));
    expect(key(shot('a', { clip, step: { n: 1 } }))).not.toBe(key(shot('a', { clip, step: { n: 2 } })));
  });
});
