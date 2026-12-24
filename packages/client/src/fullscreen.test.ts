import { describe, expect, it } from 'vitest';
import { isSmallWindow } from './fullscreen.ts';

describe('isSmallWindow', () => {
  const small = (w: number, h: number, dw: number, dh: number) =>
    isSmallWindow({ outerWidth: w, outerHeight: h }, { availWidth: dw, availHeight: dh });

  it('is true for the small windows of a rehearsal, on a laptop too', () => {
    expect(small(960, 540, 1920, 1080)).toBe(true);
    expect(small(960, 540, 1366, 768)).toBe(true);
    expect(small(640, 360, 1280, 720)).toBe(true);
  });

  it('is false for a window at the size of its display, with or without its taskbar', () => {
    expect(small(1920, 1080, 1920, 1080)).toBe(false);
    expect(small(1920, 1040, 1920, 1040)).toBe(false);
    expect(small(1600, 900, 1920, 1080)).toBe(false);
  });
});
