import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The chart core set (track K): `format.ts`, `layout.ts` and the drawer `draw.ts` (deepen 2, BND: its host's readers come
 * from the glue, `index.ts`) import nothing at run time outside the set (types only),
 * so the chunk the operator's builds name `chartcore` (apps/operator/vite.config.ts) has the same bytes in the page
 * build and every worker build, and Vite writes it once.
 */
export const CHART_CORE_FILES = ['format.ts', 'ppt.ts', 'ppt3d.ts', 'layout.ts', 'draw.ts'];

describe('the chart core set', () => {
  for (const file of CHART_CORE_FILES)
    it(`${file} imports nothing at run time outside the chart core set`, () => {
      const src = readFileSync(join(import.meta.dirname, file), 'utf8');
      for (const m of src.matchAll(/^\s*import\s+(type\s+)?([^;]*?)\s*from\s+'([^']+)'/gm)) {
        const [, typeOnly, names, spec] = m;
        const types = typeOnly !== undefined || /^\{\s*(type\s+\w+\s*,?\s*)+\}$/.test(names!.trim());
        if (types) continue;
        expect(
          CHART_CORE_FILES.map((f) => `./${f}`),
          `${file}: ${spec}`,
        ).toContain(spec);
      }
      expect(src).not.toMatch(/\bimport\(/);
    });
});
