import { type Presentation, SIZE_BUDGETS, type Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { saveSizeCheck } from '../src/lib/sizes.ts';

const MiB = 1024 * 1024;
const style = {
  fontFamily: 'Calibri',
  fontWeight: 400,
  fontStyle: 'normal' as const,
  fontSizePx: 40,
  color: { r: 255, g: 255, b: 255, a: 1 },
  align: 'left' as const,
  valign: 'top' as const,
  lineHeight: 1.2,
  letterSpacing: 0,
  padding: 0,
  transform: 'none' as const,
};

function slide(i: number, chars: number, objects = 1): Slide {
  return {
    id: `s${i}`,
    objects: Array.from({ length: objects }, (_, k) => ({
      id: `t${i}_${k}`,
      type: 'text' as const,
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      text: 'z'.repeat(chars),
      style,
      opacity: 1,
    })),
  };
}

function presentation(slides: Slide[]): Presentation {
  return {
    id: 'p',
    rev: 3,
    title: 'Imported deck',
    kind: 'slides',
    meta: { tags: [] },
    backgroundMediaId: 'bg',
    sections: [{ id: 'sec', label: 'Deck', short: '', slides }],
    arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
    archived: false,
  };
}

describe('saveSizeCheck', () => {
  it('saves quietly within 8 MiB, warns above it, and refuses above the hub body limit', () => {
    expect(saveSizeCheck(presentation([slide(0, 1000)]))).toEqual({ bytes: expect.any(Number) });
    // 6.4 MiB: over the old budget (4 MiB) and over the Go-live line (W59 reads `goLiveSlow`: 6 MiB since Q16.b, it
    // was 3 MiB), under the budget: quiet. (It was 4.6 MiB, 300 slides, which the 6 MiB line no longer passes.)
    const mid = saveSizeCheck(presentation(Array.from({ length: 420 }, (_, i) => slide(i, 15_000))));
    expect(mid.bytes).toBeGreaterThan(4 * MiB);
    expect(mid.bytes).toBeGreaterThan(SIZE_BUDGETS.goLiveSlow);
    expect(mid.bytes).toBeLessThan(SIZE_BUDGETS.presentationMax);
    expect(mid).toEqual({ bytes: mid.bytes });
    const big = saveSizeCheck(presentation(Array.from({ length: 600 }, (_, i) => slide(i, 15_000))));
    expect(big.bytes).toBeGreaterThan(SIZE_BUDGETS.presentationMax);
    expect(big.refuse).toBeUndefined();
    expect(big.warn).toMatch(/^This presentation is 8\.\d MiB, more than the 8\.0 MiB ordo is made for/);
    const huge = saveSizeCheck(presentation(Array.from({ length: 1700 }, (_, i) => slide(i, 20_000))));
    expect(huge.bytes).toBeGreaterThan(SIZE_BUDGETS.putMax);
    expect(huge.refuse).toMatch(/more than the hub accepts \(32\.0 MiB\)/);
  });
});
