/**
 * 0.16.0 HD-4: one part of a split deck scans with its share of the import's picture and clip counts
 * (`scanDeck` limits); never more than the import's own, and the default is unchanged.
 */
import { buildDeck, imageRel, pic } from '@ordo/pptx-scene/test-util.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { readDeck } from '@ordo/pptx-scene/deck.ts';
import { describe, expect, it } from 'vitest';
import { solidPng } from './pptx-guard.test-util.ts';
import { PPTX_IMPORT_LIMITS, scanDeck } from './pptx-scan.ts';

const IN = 914_400;
function deck(n: number) {
  const media: Record<string, Uint8Array> = {};
  const slides = Array.from({ length: n }, (_, i) => {
    media[`ppt/media/p${i}.png`] = solidPng(4, 4, [i, 0, 0]);
    return {
      shapes: pic({ id: 3, x: IN, y: IN, cx: IN, cy: IN, rId: 'rId2' }),
      rels: [imageRel('rId2', `../media/p${i}.png`)],
    };
  });
  return buildDeck({ slides, media });
}

describe('scanDeck limits (HD-4 part share)', () => {
  const pkg = () => openPackage(deck(5));
  it('default: every picture (within the import limit)', () => {
    const p = pkg();
    const s = scanDeck(p, readDeck(p).slides);
    expect(s.pictures).toHaveLength(5);
    expect(s.picturesOver).toBe(0);
  });
  it("a part's share: the first pictures, the rest counted over", () => {
    const p = pkg();
    const s = scanDeck(p, readDeck(p).slides, { pictures: 2 });
    expect(s.pictures).toEqual(['ppt/media/p0.png', 'ppt/media/p1.png']);
    expect(s.picturesOver).toBe(3);
  });
  it("a share above the import's limit is the import's limit", () => {
    const p = pkg();
    const s = scanDeck(p, readDeck(p).slides, { pictures: PPTX_IMPORT_LIMITS.pictures * 10 });
    expect(s.pictures).toHaveLength(5);
  });
});
