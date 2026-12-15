import { describe, expect, it } from 'vitest';
import { opens3840, TAG_3840, wideRefusal } from './wide.ts';

/** O61: what a 3840 window is (the viewport or the output's `?res=`), and the refusal for a test not tagged for it. */
const HD = { width: 1920, height: 1080 };
const UHD = { width: 3840, height: 2160 };

describe('O61: 3840 windows', () => {
  it('a 3840 viewport, or a ?res= of 3840x2160 in a 1920 viewport, is a 3840 window', () => {
    expect(opens3840(UHD, 'renderer=2d')).toBe(true);
    expect(opens3840(HD, 'test=1&renderer=2d&res=3840x2160')).toBe(true);
    expect(opens3840(HD, 'res=3840x2160&test=1')).toBe(true);
  });

  it('1920 and smaller windows, and a ?res= of 1920x1080, are not', () => {
    expect(opens3840(HD)).toBe(false);
    expect(opens3840(HD, 'test=1&renderer=2d&res=1920x1080')).toBe(false);
    expect(opens3840({ width: 1280, height: 720 }, 'renderer=2d')).toBe(false);
    // a query key that only ends in "res" is not the output's resolution
    expect(opens3840(HD, 'xres=3840x2160')).toBe(false);
  });

  it('a test without the tag is refused a 3840 window, naming the tag; with it, or for a 1080 window, it is not', () => {
    expect(wideRefusal([], UHD)).toMatch(new RegExp(`${TAG_3840}.*3840`));
    expect(wideRefusal(['@nightly'], HD, 'res=3840x2160')).toMatch(TAG_3840);
    expect(wideRefusal([TAG_3840], UHD)).toBe('');
    expect(wideRefusal(['@nightly', TAG_3840], HD, 'res=3840x2160')).toBe('');
    expect(wideRefusal([], HD, 'res=1920x1080')).toBe('');
  });
});
