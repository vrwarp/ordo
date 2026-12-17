import { readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The warp core stays self-contained (track H, C1 headroom, H1-3): the operator's page build and worker builds make
 * one `warpcore` chunk with the same bytes only if its modules import nothing at run time outside the set (an import of
 * a host module would bind the chunk to its host build: three copies again, as 0.14.0). Type imports are free.
 * tools/bundle-report.mjs --check checks the same on a build.
 */

const SRC = join(import.meta.dirname, '..');
export const WARP_CORE_FILES = [
  'geom/textwarps.gen.ts',
  'geom/textwarp-core.ts',
  'text/warp-core.ts',
  'text/warp-outline.ts',
];

/** The runtime imports of a source (static, bare, dynamic, re-exports), as paths under src/ or package names. */
export function runtimeImports(file: string, src: string): string[] {
  const out: string[] = [];
  const at = (spec: string) =>
    spec.startsWith('.')
      ? relative(SRC, normalize(join(SRC, dirname(file), spec))).replaceAll('\\', '/')
      : spec;
  for (const m of src.matchAll(/^\s*(import|export)\s+(type\s+)?([^;]*?)\s*from\s*['"]([^'"]+)['"]/gms))
    if (!m[2]) out.push(at(m[4]!));
  for (const m of src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) out.push(at(m[1]!));
  for (const m of src.matchAll(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]/g)) out.push(at(m[1]!));
  return out;
}

describe('the warp core set', () => {
  for (const file of WARP_CORE_FILES)
    it(`${file} imports nothing at run time outside the warp core set`, () => {
      const src = readFileSync(join(SRC, file), 'utf8');
      for (const spec of runtimeImports(file, src))
        expect(WARP_CORE_FILES, `${file}: ${spec}`).toContain(spec);
    });

  it('the walker sees a runtime import of a host module, a bare import and a dynamic one (and skips type imports)', () => {
    const src = [
      "import { CMD_MOVE } from './ops.ts';",
      "import type { BuiltGeom } from './path.ts';",
      "import {\n  arcAt,\n  type WarpArc,\n} from './textwarp-core.ts';",
      "import './side.ts';",
      "export { x } from '../text/paint.ts';",
      "const l = () => import('./lazy.ts');",
    ].join('\n');
    expect(runtimeImports('geom/textwarp-core.ts', src)).toEqual([
      'geom/ops.ts',
      'geom/textwarp-core.ts',
      'text/paint.ts',
      'geom/side.ts',
      'geom/lazy.ts',
    ]);
  });
});
