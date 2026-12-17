import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { CMD_CLOSE, CMD_CUBIC, CMD_LINE, CMD_MOVE, CMD_QUAD } from './ops.ts';
import { buildGeom, COORD_LIMIT } from './path.ts';

/*
 * The warp geometry's self-contained core (track H, C1 headroom, H1-3): its pinned literals equal ops.ts's and
 * path.ts's, and until the facade (or the painter's glue) installs `buildGeom` a warp builds to undefined, which every
 * caller draws plain (never a throw). The installer keeps the first function it is given.
 */

const fresh = async () => {
  vi.resetModules();
  return import('./textwarp-core.ts');
};

describe('the warp geometry core', () => {
  it('pins the path commands and the coordinate limit to ops.ts and path.ts', () => {
    const src = readFileSync(new URL('./textwarp-core.ts', import.meta.url), 'utf8');
    const lit = (name: string) => Number(new RegExp(`const ${name} = ([^;]+);`).exec(src)?.[1]);
    expect(lit('CMD_MOVE')).toBe(CMD_MOVE);
    expect(lit('CMD_LINE')).toBe(CMD_LINE);
    expect(lit('CMD_QUAD')).toBe(CMD_QUAD);
    expect(lit('CMD_CUBIC')).toBe(CMD_CUBIC);
    expect(lit('CMD_CLOSE')).toBe(CMD_CLOSE);
    expect(lit('COORD_LIMIT')).toBe(COORD_LIMIT);
  });

  it('with no builder installed, a warp builds to undefined (drawn plain), never a throw', async () => {
    const core = await fresh();
    expect(core.hasTextWarp('textArchUp')).toBe(true);
    expect(core.textWarpGeometry('textArchUp', 1600, 280)).toBeUndefined();
    expect(core.warpArcs('textArchUp', 1600, 280)).toBeUndefined();
    expect(core.warpMemoStats()).toEqual({ entries: 0, points: 0 });
  });

  it('a non-function is ignored; the first builder installed stays', async () => {
    const core = await fresh();
    core.useGeomBuilder(42 as unknown as typeof buildGeom);
    expect(core.warpArcs('textArchUp', 1600, 280)).toBeUndefined();
    const first = vi.fn(buildGeom);
    core.useGeomBuilder(first);
    const other = vi.fn(() => {
      throw new Error('not this one');
    });
    core.useGeomBuilder(other);
    expect(core.warpArcs('textArchUp', 1600, 280)?.mode).toBe('path');
    expect(first).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  });

  it('the facade installs buildGeom: its warps equal the core’s with buildGeom', async () => {
    vi.resetModules();
    const facade = await import('./textwarp.ts');
    const a = facade.warpArcs('textWave1', 800, 300);
    expect(a?.mode).toBe('envelope');
    expect(facade.textWarpGeometry('textWave1', 800, 300)?.paths.length).toBe(2);
  });
});
