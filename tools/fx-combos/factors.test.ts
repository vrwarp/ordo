import { describe, expect, it } from 'vitest';
import { glyphPainterFor, PLAIN_PAINTER } from '../../packages/renderer/src/text/paint.ts';
import { allCases } from './cases.ts';
import { NOT_DRAWABLE } from './factors.ts';

/*
 * Judge-40 theme A: vertical (upright CJK) writing is not drawable in this build. The schema stores `writing`, but no
 * upright glyph painter is registered (renderer text/paint.ts `glyphPainterFor` falls back to the plain painter), so a
 * vertical case is drawn horizontally on every host. The harness says so in run.json (`NOT_DRAWABLE.vertical`, as for
 * 'vertical x bend') and its expectations do not ask for a vertical line.
 */
describe('fx-combos: vertical writing is not drawable', () => {
  const vertical = allCases().filter((c) => c.factors.vertical === 'vertical');

  it('run.json marks vertical writing not drawable, with its reason', () => {
    const marks = NOT_DRAWABLE as Record<string, string>;
    expect(marks.vertical).toMatch(/not drawable/);
    expect(marks.vertical).toMatch(/upright painter/);
    expect(marks['vertical x bend']).toBeDefined();
  });

  it('the reason holds: an object with upright writing gets the plain painter (none registered)', () => {
    expect(vertical.length).toBeGreaterThan(0);
    for (const c of vertical) {
      expect(c.object.writing).toEqual({ upright: 'cjk' });
      expect(glyphPainterFor(c.object), c.id).toBe(PLAIN_PAINTER);
    }
  });

  it('a vertical case expects horizontal text, not a vertical line', () => {
    for (const c of vertical) {
      expect(c.expectation.join('\n'), c.id).not.toMatch(/reads top to bottom|stand upright/);
      expect(c.expectation.join('\n'), c.id).toMatch(/not drawable/);
    }
  });
});
