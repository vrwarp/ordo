import { describe, expect, it } from 'vitest';
import { SNAP_IDLE_MS, SNAP_PROGRAM_MS, snapshotRequest } from './snapshot-rate.ts';

/**
 * GateFix11: the hold's copies (no program view) are taken only of a frame that shows something new; while the program
 * view is watched its 10 fps track needs a copy on every period, changed or not.
 */
describe('snapshotRequest', () => {
  it('asks for copies of changed frames only while no program view is watched', () => {
    expect(snapshotRequest(false, { width: 1920, height: 1080 })).toEqual({
      t: 'snapshot',
      everyMs: SNAP_IDLE_MS,
      width: 1920,
      height: 1080,
      changedOnly: true,
    });
  });

  it('asks for a copy on every period while the program view is watched', () => {
    expect(snapshotRequest(true, { width: 640, height: 360 })).toEqual({
      t: 'snapshot',
      everyMs: SNAP_PROGRAM_MS,
      width: 640,
      height: 360,
      changedOnly: false,
    });
  });
});
