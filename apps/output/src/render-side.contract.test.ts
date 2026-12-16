import { SRC_SCENE } from '@ordo/renderer/stacks.ts';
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

// Every render cap is built (AB2): flipped from `it.fails` to `it` with the caps, so a cap
// set back to false is a failure here.
it('every render contract cap is built', () => {
  expect(Object.values(CAPS).every(Boolean)).toBe(true);
});

// B2 deepen (plan §6 "render-side SRC_SCENE picture contract", ADR 0018): a composite of a slide with an in-slide clip
// reaches the render worker as SRC_SCENE content tagged `what: 'picture'`. The real render side holds it, reports it
// held as a picture, flips it at the link's flipCue (acked, recorded in the ring as a picture flip) exactly as a
// bitmap picture, and keeps its scene (the clip's slot and load generation) on the live stack.
it('B2: a composite (SRC_SCENE, what picture) is held, reported, flipped and recorded as a bitmap picture is, its scene kept', async () => {
  const r = new RealRenderSide(await startEngine());
  r.send({ t: 'expectFlip', layers: [{ layer: 1, key: 'P' }], cue: 1, go: 1 }, 0);
  r.take();
  r.offerScene(1, 'P', 10, { what: 'picture', job: 9, cue: 1 }, { videoSlot: 2, videoGen: 5 });
  expect(r.take().filter((m) => m.t === 'pictureHeld')).toEqual([
    expect.objectContaining({ key: 'P', slot: 'stack', what: 'picture', job: 9, cue: 1, layer: 1 }),
  ]);
  expect(r.held(1)).toEqual({ live: '', armed: 'P', queued: '' });
  r.send({ t: 'flipCue', layers: [{ layer: 1, key: 'P' }], at: 20, fadeMs: 0, cue: 1, seq: 3, go: 1 }, 20);
  expect(r.take().filter((m) => m.t === 'flipAck')).toEqual([
    { t: 'flipAck', seq: 3, cue: 1, outcome: 'ok' },
  ]);
  r.frame(36, 16);
  expect(r.held(1).live).toBe('P');
  expect(r.liveContent(1)).toEqual({ key: 'P', kind: SRC_SCENE, videoSlot: 2, videoGen: 5 });
  r.take();
  r.send({ t: 'ring' }, 50);
  const ring = r.take().find((m) => m.t === 'ring');
  const flips = ring?.t === 'ring' ? ring.ring.records.filter((x) => x.kind === 'flip') : [];
  expect(flips.map((x) => [x.what, x.flipSeq, x.go])).toEqual([['picture', 3, 1]]);
  expect(r.bitmaps()).toEqual({ created: 1, closed: 0 });
});
