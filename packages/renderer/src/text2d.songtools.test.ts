import {
  DEFAULT_LYRIC_STYLE,
  firstText,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STREAM,
  type Slide,
  type TextObject,
  revealGroups,
  withRevealStep,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { bandSource, lyricTextFor } from './text2d.ts';

/*
 * B4 song tools on the audience-facing lyric-only band (owner OQ3/OQ4, narrow scope): a reveal step's band shows
 * only the lines revealed, a slide with an imported translation box shows both languages. Both ways through the
 * injected `songTools` (the constant is never edited in a test); off is today's band, byte for byte.
 */

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
function text(id: string, t: string, extra: Partial<TextObject> = {}): TextObject {
  return {
    id,
    type: 'text',
    box: box(0, 0, 800, 400),
    text: t,
    style: DEFAULT_LYRIC_STYLE,
    opacity: 1,
    ...extra,
  };
}
const ON = { songTools: true };
const OFF = { songTools: false };

const lyric = text('l', 'Amazing grace\nHow sweet the sound\nThat saved a wretch');
const step0: Slide = {
  id: 's',
  objects: [withRevealStep(lyric, revealGroups(lyric), 0)],
  lyricObjectId: 'l',
};
const en = text('en', 'Amazing grace', {
  box: box(100, 100, 800, 300),
  runs: [{ start: 0, end: 7, fontWeight: 700 }],
});
const ko = text('ko', '나 같은 죄인', {
  box: box(1000, 100, 800, 300),
  origin: { src: 'pptx', role: 'translation' },
  runs: [{ start: 0, end: 1, fontStyle: 'italic' }],
});
const bilingual: Slide = { id: 'b', objects: [en, ko], lyricObjectId: 'en' };

describe('the lyric-only band of a reveal step', () => {
  it('on: shows only the lines revealed, on a song and on a slides presentation', () => {
    expect(lyricTextFor(step0, LOOK_LOWER_THIRD, 'song', ON)).toBe('Amazing grace');
    expect(lyricTextFor(step0, LOOK_STREAM, 'slides', ON)).toBe('Amazing grace');
    const src = bandSource(step0, 'Amazing grace', ON);
    expect(src?.text).toBe('Amazing grace');
  });
  it('off: the whole text, as today', () => {
    expect(lyricTextFor(step0, LOOK_LOWER_THIRD, 'song', OFF)).toBe(firstText(step0));
    expect(bandSource(step0, firstText(step0), OFF)?.id).toBe('l');
  });
  it('leaves the authored look and the operator text alone', () => {
    expect(lyricTextFor(step0, LOOK_MAIN, 'song', ON)).toBeNull();
    expect(firstText(step0)).toBe('Amazing grace\nHow sweet the sound\nThat saved a wretch');
    const strap: Slide = { ...step0, bottomThirdText: 'Operator strap' };
    expect(lyricTextFor(strap, LOOK_LOWER_THIRD, 'song', ON)).toBe('Operator strap');
  });
});

describe('the bilingual band', () => {
  it('on: both languages in reading order, the band object keeping each box runs', () => {
    const t = lyricTextFor(bilingual, LOOK_LOWER_THIRD, 'song', ON);
    expect(t).toBe('Amazing grace\n나 같은 죄인');
    const src = bandSource(bilingual, t!, ON)!;
    expect(src.text).toBe(t);
    expect(src.runs).toEqual([
      { start: 0, end: 7, fontWeight: 700 },
      { start: 14, end: 15, fontStyle: 'italic' },
    ]);
    expect(bandSource(bilingual, 'something else', ON)).toBeUndefined();
  });
  it('off: the lyric box only, as today', () => {
    expect(lyricTextFor(bilingual, LOOK_LOWER_THIRD, 'song', OFF)).toBe('Amazing grace');
    expect(bandSource(bilingual, 'Amazing grace', OFF)?.id).toBe('en');
  });
  it('a slide with neither is the same both ways', () => {
    const plain: Slide = { id: 'p', objects: [text('a', 'Words')] };
    expect(lyricTextFor(plain, LOOK_LOWER_THIRD, 'song', ON)).toBe(
      lyricTextFor(plain, LOOK_LOWER_THIRD, 'song', OFF),
    );
    expect(bandSource(plain, 'Words', ON)).toBe(bandSource(plain, 'Words', OFF));
  });
});
