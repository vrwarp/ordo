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

describe('the hold canvas (deepen round 2, d2-MEM)', () => {
  it('is the size of the copy it shows, half the output’s, never the output’s at 4K', async () => {
    const { holdSize, snapshotSize } = await import('./host.ts');
    for (const [w, h] of [
      [3840, 2160],
      [1920, 1080],
      [1280, 720],
      [7680, 4320],
      [640, 360],
    ] as const) {
      expect(holdSize(w, h)).toEqual(snapshotSize(w, h));
      // Never below 640 x 360 (a smaller output's hold is its own size).
      if (w > 640) expect(holdSize(w, h).width * holdSize(w, h).height).toBeLessThan(w * h);
    }
    expect(holdSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
  });
});
