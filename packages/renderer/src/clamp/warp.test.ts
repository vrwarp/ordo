import { TEXT_WARPS } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { warpAdjustNames } from '../geom/textwarp.ts';
import { clampWarp, warpAdjNames } from './warp.ts';

/* The full warp clamp (B3 WordArt, spec-b3-wordart §3 and §6): the adjust names of the preset only, the first of each,
 * finite and within ±21,600,000; an empty list is dropped; a hostile value is no warp. */

describe('clampWarp', () => {
  it("names each preset's own adjust values, as the geometry table does", () => {
    for (const name of TEXT_WARPS) expect(warpAdjNames(name), name).toEqual(warpAdjustNames(name));
    expect(warpAdjNames('textSpiral')).toBeUndefined();
  });

  it("keeps only the preset's own adjust names, the first of each", () => {
    expect(
      clampWarp({
        preset: 'textWave1',
        adj: [
          ['adj1', 5000],
          ['adj', 7],
          ['adj1', 9000],
          ['adj2', -3000],
        ],
      }),
    ).toEqual({
      preset: 'textWave1',
      adj: [
        ['adj1', 5000],
        ['adj2', -3000],
      ],
    });
    expect(clampWarp({ preset: 'textArchUp', adj: [['adj1', 1]] })).toEqual({ preset: 'textArchUp' });
    expect(clampWarp({ preset: 'textArchUp', adj: [] })).toEqual({ preset: 'textArchUp' });
  });

  it('keeps values finite and within the schema bound', () => {
    // The schema refuses an out-of-range value; a stored one within it passes on as it is.
    expect(clampWarp({ preset: 'textArchUp', adj: [['adj', 21_600_000]] })?.adj).toEqual([
      ['adj', 21_600_000],
    ]);
    expect(clampWarp({ preset: 'textArchUp', adj: [['adj', 1e12]] })).toBeUndefined();
  });

  it('an unknown preset is textPlain (the schema), with its adjust names', () => {
    expect(clampWarp({ preset: 'textSpiral', adj: [['adj', 3]] })).toEqual({
      preset: 'textPlain',
      adj: [['adj', 3]],
    });
  });

  it('a hostile value is no warp, never a throw', () => {
    const evil = {
      preset: 'textArchUp',
      get adj(): never {
        throw new Error('boom');
      },
    };
    for (const v of [null, 7, 'textArchUp', [], { adj: { length: { valueOf: () => Symbol() } } }, evil])
      expect(() => clampWarp(v)).not.toThrow();
    expect(clampWarp(evil)).toBeUndefined();
  });
});
