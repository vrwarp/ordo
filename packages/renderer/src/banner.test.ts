import { LOOK_LOWER_THIRD, LOOK_STREAM, type Box, type Look, type Slide, type TextStyle } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { bannerPlace } from './banner.ts';
import { lowerThirdStyle } from './raster.ts';
import { layoutText } from './text2d.ts';
import type { Ctx2D } from './text2d.ts';

/** Where the name banner is drawn on the lobby and the stream: above the words, which share its usual band. */

const ctx = new Proxy({ font: '10px x', letterSpacing: '0px', direction: 'ltr' } as Record<string, unknown>, {
  get(t, k) {
    if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
    if (typeof k === 'string' && k in t) return t[k];
    return () => undefined;
  },
  set(t, k, v) {
    t[k as string] = v;
    return true;
  },
}) as unknown as Ctx2D;

const NAME = 'Fake Person, Placeholder Title';
const lines = (n: number) => Array.from({ length: n }, (_, i) => `Placeholder line ${i + 1}`).join('\n');
const slide = (text: string): Slide => ({
  id: 's',
  objects: [
    {
      id: 't',
      type: 'text',
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      text,
      style: lowerThirdStyle(LOOK_LOWER_THIRD).style,
      opacity: 1,
    },
  ],
});
const words = (n: number) => ({ slide: slide(lines(n)), isSong: true });
const withBand = (band: Partial<Box>, style: Partial<TextStyle> = {}): Look => {
  const rule = LOOK_LOWER_THIRD.layers.slide;
  if (rule.mode !== 'lyricOnly') throw new Error('lyric-only');
  return {
    ...LOOK_LOWER_THIRD,
    layers: {
      ...LOOK_LOWER_THIRD.layers,
      slide: { ...rule, band: { ...rule.band, ...band }, style: { ...rule.style, ...style } },
    },
  };
};
/** The painted block (the fill included) of the banner and of `n` lines of words under `look`. */
function blocks(look: Look, n: number, name = NAME, scale = 1) {
  const p = bannerPlace(ctx, name, look, scale, words(n));
  const w = lowerThirdStyle(look);
  const at = (t: string, s: TextStyle, b: Box) => {
    const { y, h } = layoutText(ctx, t, s, b, scale, true).block;
    return { top: y / scale, bottom: (y + h) / scale };
  };
  return { banner: at(name, p.style, p.band), words: at(lines(n), w.style, w.band) };
}

describe('bannerPlace', () => {
  it('is the usual place while no words are up', () => {
    expect(bannerPlace(ctx, NAME, LOOK_LOWER_THIRD, 1)).toEqual(lowerThirdStyle(LOOK_LOWER_THIRD));
  });

  it.each([LOOK_LOWER_THIRD, LOOK_STREAM])('$name: above the words, on the picture, however many', (look) => {
    for (const scale of [0.5, 1, 2])
      for (let n = 1; n <= 20; n++) {
        const b = blocks(look, n, NAME, scale);
        expect(b.banner.bottom, `${n} lines`).toBeLessThanOrEqual(b.words.top);
        expect(b.banner.top, `${n} lines`).toBeGreaterThanOrEqual(0);
      }
  });

  it('stays still while slides whose words fit the band change', () => {
    const at = (n: number) => bannerPlace(ctx, NAME, LOOK_LOWER_THIRD, 1, words(n)).band;
    for (const n of [2, 3, 4, 5]) expect(at(n)).toEqual(at(1));
  });

  it('a banner of several lines stays clear of the words too', () => {
    const b = blocks(LOOK_STREAM, 2, lines(3));
    expect(b.banner.bottom).toBeLessThanOrEqual(b.words.top);
    expect(b.banner.top).toBeGreaterThanOrEqual(0);
  });

  it('a band as tall as the picture: above the words themselves', () => {
    const b = blocks(withBand({ y: 20, h: 1040 }), 2);
    expect(b.banner.bottom).toBeLessThanOrEqual(b.words.top);
    expect(b.words.top - b.banner.bottom).toBeLessThan(60);
  });

  it('words up to the top of the picture: the banner’s lines stay on the picture', () => {
    for (const name of [NAME, lines(4)]) {
      const b = blocks(withBand({ y: 0, h: 400 }, { valign: 'top' }), 9, name);
      // Its first line: the margin of its card may run off.
      expect(b.banner.top + lowerThirdStyle(LOOK_LOWER_THIRD).style.padding).toBeGreaterThanOrEqual(0);
      expect(b.banner.bottom).toBeLessThanOrEqual(1080);
    }
  });
});
