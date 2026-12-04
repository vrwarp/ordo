import { expect, it } from 'vitest';
import { renderSideContract } from './picture-contract.suite.test-util.ts';
import type { RenderCaps } from './picture-fakes.test-util.ts';
import { RealRenderSide, type Started, startEngine } from './render-side.real.test-util.ts';

/**
 * B1 Track A: the REAL render side (RenderEngine's layer stacks, `CueFlips`, `FlipRing`) passes the shared render
 * side contract unchanged. The adapter (engine, no-op compositor, manual rAF and clock) is in
 * render-side.real.test-util.ts.
 */

// The contract's `make` is synchronous and the engine starts asynchronously: start enough engines up front (S8's
// property makes one per run: 100 runs).
const pool: Started[] = await Promise.all(Array.from({ length: 192 }, () => startEngine()));

/**
 * What the real render side has built of the contract freeze (the suite skips a case whose cap is false): the
 * stand-in slot, `pictureGone`, the ring's flipSeq/go/what. All built (Track A, second round, AB2).
 */
const CAPS: RenderCaps = { slot: true, gone: true, ring: true };

renderSideContract(
  'real',
  (cap) => {
    const s = pool.shift();
    if (!s) throw new Error('engine pool exhausted: raise its size');
    return new RealRenderSide(s, cap);
  },
  CAPS,
);

// Every render cap is built (AB2): flipped from `it.fails` to `it` with the caps (guidance 21 section 5), so a cap
// set back to false is a failure here.
it('every render contract cap is built', () => {
  expect(Object.values(CAPS).every(Boolean)).toBe(true);
});
