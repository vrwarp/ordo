/**
 * d/svc item 8d: the library process's stall watchdog can be shortened for the chaos e2e by `ORDO_STALL_LIBRARY_MS`
 * (a config knob; unset, the supervisor keeps `STALL_MS`). Anything but a whole number of ms from 1,000 to 600,000 is
 * ignored.
 */
import { describe, expect, it } from 'vitest';
import { STALL_MS, stallOverrides } from '../src/supervisor.ts';

describe('stall overrides from the environment', () => {
  it('none by default: the supervisor keeps STALL_MS', () => {
    expect(stallOverrides({})).toEqual({});
    expect(STALL_MS.library).toBe(60_000);
  });

  it('ORDO_STALL_LIBRARY_MS shortens the library watchdog', () => {
    expect(stallOverrides({ ORDO_STALL_LIBRARY_MS: '8000' })).toEqual({ library: 8000 });
  });

  it('ignores a value that is not a whole number of ms in range', () => {
    for (const v of ['', 'soon', '-5', '999', '600001', '1.5e3x'])
      expect(stallOverrides({ ORDO_STALL_LIBRARY_MS: v }), v).toEqual({});
  });
});
