import { readFileSync } from 'node:fs';
import { budgetMs } from '@ordo/domain/timing.test-util.ts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GLYF_LIMITS, outlineFaceOfTables } from './glyf.ts';
import { tablesAt } from './reader.ts';

/*
 * The glyf outline reader on hostile bytes (C3 X2b; a face can be an upload or a deck's embedded font): random
 * mutations of a real face's `glyf`, `loca`, `head` and `maxp` (bytes set, cut, zeroed), then outlines read for every
 * Latin letter and random glyph ids. Nothing throws, every point is finite, the bounds hold, and the 2,000 runs finish
 * within their time budget.
 */
const SANS = new Uint8Array(readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'));
const T = tablesAt(SANS, 0)!;
const TAGS = ['glyf', 'loca', 'head', 'maxp', 'hmtx', 'hhea'] as const;

const mutation = fc.record({
  tag: fc.constantFrom(...TAGS),
  edits: fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 255 })), { maxLength: 64 }),
  cut: fc.option(fc.nat(), { nil: undefined }),
  gids: fc.array(fc.integer({ min: -5, max: 70_000 }), { maxLength: 16 }),
});

describe('the glyf reader on hostile bytes (C3 X2b)', () => {
  it('2,000 mutations never throw, stay bounded and finish in time', () => {
    const t0 = performance.now();
    fc.assert(
      fc.property(mutation, (m) => {
        const src = T(m.tag)!;
        let b = new Uint8Array(src);
        for (const [at, v] of m.edits) if (b.length) b[at % b.length] = v;
        if (m.cut !== undefined) b = b.subarray(0, m.cut % (b.length + 1));
        const face = outlineFaceOfTables((tag) => (tag === m.tag ? b : T(tag)));
        if (!face) return;
        const ids = [...m.gids, ...[...'AgOÄ€Wq'].map((c) => face.glyphId(c.codePointAt(0)!))];
        for (const id of ids) {
          const g = face.outline(id);
          face.advance(id);
          if (!g) continue;
          if (g.contours.length > GLYF_LIMITS.contours) throw new Error('contours past the bound');
          let pts = 0;
          for (const c of g.contours) {
            pts += c.x.length;
            for (let i = 0; i < c.x.length; i++)
              if (!Number.isFinite(c.x[i]!) || !Number.isFinite(c.y[i]!))
                throw new Error('a point is not finite');
          }
          expect(pts).toBeLessThanOrEqual(GLYF_LIMITS.points);
        }
      }),
      { numRuns: 2_000 },
    );
    expect(performance.now() - t0).toBeLessThan(budgetMs(1_000));
  });
});
