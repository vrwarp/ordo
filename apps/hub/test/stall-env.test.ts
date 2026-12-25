/**
 * d/svc item 8d: the library process's stall watchdog can be shortened for the chaos e2e by `ORDO_STALL_LIBRARY_MS`
 * (a config knob; unset, the supervisor keeps `STALL_MS`). Anything but a whole number of ms from 1,000 to 600,000 is
 * ignored. `ORDO_START_GRACE_MS` lengthens the start grace the same way (30,000 to 900,000 ms): the Pages demo's machine
 * boots a hub process in about the normal 30 s, and a second silent start ends the supervisor.
 */
import { describe, expect, it } from 'vitest';
import { VM_GUEST } from '../../demo/src/vm-config.ts';
import { FETCH_TIMEOUT_MS, libraryTiming } from '../src/librarylink.ts';
import { START_GRACE_MS, STALL_MS, stallOverrides, startGraceOverride } from '../src/supervisor.ts';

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

describe('the start grace from the environment', () => {
  it('none by default: the supervisor keeps START_GRACE_MS', () => {
    expect(startGraceOverride({})).toBeUndefined();
    expect(START_GRACE_MS).toBe(30_000);
  });

  it('lengthens it, never shortens it', () => {
    expect(startGraceOverride({ ORDO_START_GRACE_MS: '300000' })).toBe(300_000);
    for (const v of ['', 'soon', '-5', '29999', '900001', '1.5e5'])
      expect(startGraceOverride({ ORDO_START_GRACE_MS: v }), v).toBeUndefined();
  });

  it("the demo's hub has far more than a cold boot in the browser takes", () => {
    expect(startGraceOverride(VM_GUEST.env)).toBeGreaterThanOrEqual(5 * START_GRACE_MS);
  });
});

describe("the library's time to answer the live process from the environment", () => {
  it('none by default', () => {
    expect(libraryTiming({})).toEqual({});
    expect(FETCH_TIMEOUT_MS).toBe(1500);
  });

  it('lengthens it, never shortens it', () => {
    expect(libraryTiming({ ORDO_LIBRARY_ANSWER_MS: '30000' })).toEqual({
      headerMs: 30_000,
      progressMs: 30_000,
    });
    for (const v of ['', 'soon', '-5', '1499', '60001', '3e4'])
      expect(libraryTiming({ ORDO_LIBRARY_ANSWER_MS: v }), v).toEqual({});
  });

  it("the demo's hub waits longer than the first answer in the browser takes", () => {
    expect(libraryTiming(VM_GUEST.env).headerMs).toBeGreaterThanOrEqual(20_000);
  });
});
