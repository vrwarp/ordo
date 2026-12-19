import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo, TEXT_WARP_NAMES, warpAdjustNames, warpArcs } from './textwarp.ts';

/*
 * The warp geometry pinned (track H, H1-2): `warpArcs` for every preset at four boxes and two adjust sets, digested
 * as recorded at 2dfdd8f (0.14.0) BEFORE the warp code was split into self-contained core modules for one shared
 * chunk. The split moves code, not values: the digest stays. Numbers rounded to 1e-9 (as trace.test-util's log).
 */

const BOXES = [
  [1600, 280],
  [800, 300],
  [1, 1],
  [0, 5],
] as const;

function round(v: unknown): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e9) / 1e9 : String(v);
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return Array.from(v as ArrayLike<unknown>, round);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, round(x)]));
  return v;
}

function digest(): { digest: string; presets: number; drawn: number } {
  clearWarpMemo();
  const out: unknown[] = [];
  let drawn = 0;
  for (const name of TEXT_WARP_NAMES)
    for (const [w, h] of BOXES)
      for (const adj of [
        undefined,
        (warpAdjustNames(name) ?? []).map((n, i) => [n, i % 2 ? -9e6 : 9e6] as const),
      ]) {
        const a = warpArcs(name, w, h, adj);
        if (a) drawn++;
        out.push([name, w, h, adj ?? null, round(a) ?? null]);
      }
  clearWarpMemo();
  return {
    digest: createHash('sha256').update(JSON.stringify(out)).digest('hex'),
    presets: TEXT_WARP_NAMES.length,
    drawn,
  };
}

describe('the warp geometry, pinned', () => {
  it('warpArcs for all 40 presets x 4 boxes x {default, extreme} adjust equals the digest recorded at 0.14.0', () => {
    const d = digest();
    expect(d.presets).toBe(40);
    expect(d.drawn).toBeGreaterThan(100);
    expect(d.digest).toBe('8125f3067686faa563d849c2794387cc1058a2a4fff983849cf5f6ef85d1baf6');
  });
});
