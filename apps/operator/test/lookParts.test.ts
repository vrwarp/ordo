/** What Settings → Screens and → Looks do to screens and looks (views/settings/lookParts.ts). */
import {
  DEFAULT_LYRIC_STYLE,
  KEY_GREEN,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STAGE,
  LOOK_STREAM,
  type Output,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  ensureAudioMaster,
  keyedOut,
  lastAudience,
  nameList,
  nextSlideOf,
  screensProblem,
  showsPart,
  withNextSlide,
  withPart,
  withSlideMode,
} from '../src/views/settings/lookParts.ts';

const screen = (id: string, patch: Partial<Output> = {}): Output => ({
  id,
  name: id,
  kind: 'output',
  hostIndex: 1,
  lookId: LOOK_MAIN.id,
  enabled: true,
  audioMaster: false,
  ...patch,
});

describe('the screen that plays the sound', () => {
  const stage = screen('S', { kind: 'stage', lookId: LOOK_STAGE.id });
  it('is one enabled audience screen', () => {
    const list = ensureAudioMaster([stage, screen('A', { enabled: false, audioMaster: true }), screen('B')]);
    expect(list.map((o) => o.audioMaster)).toEqual([false, false, true]);
    expect(ensureAudioMaster([screen('A'), screen('B', { audioMaster: true })])[1]!.audioMaster).toBe(true);
  });
  it('has to stay on', () => {
    const list = [stage, screen('A'), screen('B', { enabled: false })];
    expect(lastAudience(list, 'A')).toBe(true);
    expect(lastAudience(list, 'B')).toBe(false);
    expect(lastAudience([screen('A'), screen('B')], 'A')).toBe(false);
  });
  it('is asked for before the hub refuses the screens, as is a look that is gone', () => {
    const looks = [LOOK_MAIN, LOOK_STAGE];
    expect(screensProblem([stage, screen('A')], looks)).toBeUndefined();
    expect(screensProblem([stage, screen('A', { enabled: false })], looks)).toContain('audience screen');
    expect(screensProblem([screen('Lobby', { lookId: 'gone' })], looks)).toContain('Lobby');
  });
});

describe('the edits of a look', () => {
  it('give the words setup back when slides go to another mode and back', () => {
    const own = structuredClone(LOOK_LOWER_THIRD);
    if (own.layers.slide.mode !== 'lyricOnly') throw new Error('words only');
    own.layers.slide.band.y = 700;
    const off = withSlideMode(own, 'authored');
    expect(off.layers.slide).toEqual({ mode: 'authored' });
    expect(withSlideMode(off, 'lyricOnly').layers.slide).toEqual(own.layers.slide);
    // A look that never had one starts from the ready-made look of its kind.
    expect(withSlideMode(LOOK_MAIN, 'lyricOnly').layers.slide).toEqual(LOOK_LOWER_THIRD.layers.slide);
  });
  it('give the next slide its place and style back', () => {
    const slide = LOOK_STAGE.layers.slide;
    if (slide.mode !== 'lyricOnly') throw new Error('words only');
    const off = withNextSlide(LOOK_STAGE, false);
    expect(nextSlideOf(off)).toEqual({ on: false });
    expect(withNextSlide(off, true).layers.slide).toEqual(slide);
    expect(nextSlideOf(LOOK_MAIN).why).toBeTruthy();
    expect(withNextSlide(LOOK_MAIN, true)).toBe(LOOK_MAIN);
  });
  it('switch the elapsed time and the time left of a video apart', () => {
    const off = withPart(LOOK_STAGE, 'elapsed', false);
    expect(showsPart(off, 'elapsed')).toBe(false);
    expect(showsPart(off, 'mediaRemaining')).toBe(true);
    expect(showsPart(withPart(off, 'mediaRemaining', false), 'mediaRemaining')).toBe(false);
  });
  it('warn about words in the key color', () => {
    const rule = LOOK_STREAM.layers.slide;
    if (rule.mode !== 'lyricOnly') throw new Error('words only');
    const green = {
      ...LOOK_STREAM,
      layers: {
        ...LOOK_STREAM.layers,
        slide: { ...rule, style: { ...DEFAULT_LYRIC_STYLE, color: KEY_GREEN } },
      },
    };
    expect(keyedOut(LOOK_STREAM)).toBe(false);
    expect(keyedOut(green)).toBe(true);
  });
});

it('names screens in a sentence', () => {
  expect(nameList(['A'])).toBe('A');
  expect(nameList(['A', 'B', 'C'])).toBe('A, B and C');
});
