/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`), review imp-d1-split-share: the parts of one split deck share the import's picture,
 * clip and spill-byte budgets by what the parts before them use, not by a fixed slice per slide count. A part whose
 * pictures are concentrated in its own window keeps every picture the one import would have kept (0.15.0's import
 * of the first 2,000 slides kept them all); the parts together never take more than the import's budget.
 * The scan is the pool task's own (`sceneTask`), run here in process on a deck of 4,100 slides built here.
 */
import { rmSync } from 'node:fs';
import { solidPng } from '@ordo/importers/pptx-guard.test-util.ts';
import { PPTX_IMPORT_LIMITS } from '@ordo/importers/pptx-scan.ts';
import { body, buildDeck, imageRel, para, pic, run, sp } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mediaSizes } from '../src/pptx/deckParts.ts';
import { sceneTask } from '../src/pptx/sceneTask.ts';
import type { SceneTaskOutput } from '../src/pptx/shared.ts';
import { partShare } from '../src/pptx/splitPart.ts';
import { tempDir } from './helpers.ts';
import { zipDeck } from './pptx-helpers.ts';

vi.mock('@ordo/pptx-scene/version.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ordo/pptx-scene/version.ts')>()),
  PPTX_SPLIT_ON: true,
}));

const IN = 914_400;
const N = 4100;

/** A deck of 4,100 slides; `pictured(i)` distinct pictures on slide i. */
function deck(pictured: (i: number) => number) {
  const media: Record<string, Uint8Array> = {};
  const slides = Array.from({ length: N }, (_, i) => {
    const text = sp({ id: 2, x: IN, y: IN, cx: 4 * IN, cy: IN, txBody: body(para(run(`Slide ${i + 1}`))) });
    const n = pictured(i);
    if (!n) return { shapes: text };
    let shapes = text;
    const rels = [];
    for (let j = 0; j < n; j++) {
      media[`ppt/media/p${i}-${j}.png`] = solidPng(2, 2, [i % 256, j % 256, 90]);
      shapes += pic({ id: 3 + j, x: IN, y: 3 * IN, cx: IN, cy: IN, rId: `rId${2 + j}` });
      rels.push(imageRel(`rId${2 + j}`, `../media/p${i}-${j}.png`));
    }
    return { shapes, rels };
  });
  return buildDeck({ slides, media });
}

const scanOf = (parts: ReturnType<typeof deck>, window: { from: number; to: number }): SceneTaskOutput =>
  sceneTask({
    parts,
    pictureSizes: [],
    range: { from: 0, to: 0 },
    options: {},
    scan: true,
    scanWindow: window,
  });

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('split deck: the import budget goes where the pictures are (imp-d1-split-share)', () => {
  // 1,200 distinct pictures, all on slides 1-1,200; one more on slide 4,051 (part 3).
  const parts = deck((i) => (i < 1200 || i === 4050 ? 1 : 0));

  it('part 1 keeps all 1,200 of its pictures (the import keeps 2,000)', () => {
    const out = scanOf(parts, { from: 0, to: 2000 });
    expect(out.scan!.pictures).toHaveLength(1200);
    expect(out.scan!.picturesOver).toBe(0);
    expect(out.partMedia ?? []).toEqual([]);
  });

  it('part 3 (100 slides) keeps its picture, and names what parts 1 and 2 take before it', () => {
    const out = scanOf(parts, { from: 4000, to: 6000 });
    expect(out.scan!.pictures).toEqual(['ppt/media/p4050-0.png']);
    expect(out.scan!.picturesOver).toBe(0);
    expect(out.partMedia).toHaveLength(2);
    expect(out.partMedia![0]).toHaveLength(1200);
    expect(out.partMedia![1]).toEqual([]);
  });
});

describe('split deck: the parts together never take more than the import (imp-d1-split-share)', () => {
  // 2,100 distinct pictures on part 1's slides, one on part 2's.
  const parts = deck((i) => (i < 1050 ? 2 : i === 2500 ? 1 : 0));

  it('part 1 takes the import picture budget and counts the rest over', () => {
    const out = scanOf(parts, { from: 0, to: 2000 });
    expect(out.scan!.pictures).toHaveLength(PPTX_IMPORT_LIMITS.pictures);
    expect(out.scan!.picturesOver).toBe(100);
  });

  it("part 2's picture is over: part 1 used the whole budget", () => {
    const out = scanOf(parts, { from: 2000, to: 4000 });
    expect(out.scan!.pictures).toEqual([]);
    expect(out.scan!.picturesOver).toBe(1);
    expect(out.partMedia![0]).toHaveLength(PPTX_IMPORT_LIMITS.pictures);
  });
});

describe('split deck: spill bytes (imp-d1-split-share)', () => {
  it("a later part gets the import's spill bytes less what the parts before it extract", () => {
    const B = 1000;
    expect(partShare(B, [])).toBe(B);
    // Parts 1 and 2 extract nothing: a 100-slide part 3 gets the whole budget.
    expect(partShare(B, [0, 0])).toBe(B);
    expect(partShare(B, [300, 200])).toBe(500);
    // An earlier part never extracts past what was left for it.
    expect(partShare(B, [1500, 200])).toBe(0);
  });

  it("the parts' uses, each within its share, never add up past the budget", () => {
    for (const demands of [
      [0, 0, 0],
      [900, 900, 900],
      [2000, 0, 5],
      [10, 20, 30, 40, 5000],
    ]) {
      const B = 1000;
      let used = 0;
      for (let k = 0; k < demands.length; k++) {
        const share = partShare(B, demands.slice(0, k));
        used += Math.min(demands[k]!, share);
      }
      expect(used).toBeLessThanOrEqual(B);
    }
  });

  it("media sizes come from the deck's directory, as the spill counts them", async () => {
    const dir = tempDir('ordo-split-budget-');
    dirs.push(dir);
    const png = solidPng(2, 2, [3, 0, 90]);
    const file = await zipDeck(
      deck((i) => (i === 3 ? 1 : 0)),
      dir,
      'Sizes.pptx',
    );
    const sizes = await mediaSizes(file, new AbortController().signal, [
      'ppt/media/p3-0.png',
      'ppt/media/none.png',
    ]);
    expect(sizes.get('ppt/media/p3-0.png')).toBe(png.length);
    expect(sizes.has('ppt/media/none.png')).toBe(false);
  });
});
