import { FLIP_RING_RECORDS, type RingSnapshot } from './picture-contract.ts';

/**
 * The render flip ring (design/29 B1 §1.4; contract in `picture-contract.ts`): every GO and flip with its `seq`,
 * and stalled frames (longer than RING_STALL_MS) run-length coalesced, in a typed array of FLIP_RING_RECORDS.
 *
 * T0 STUB: records nothing and answers an empty snapshot. Track A replaces the body; the method shapes are the
 * contract the render worker and the e2e helpers code against (`picture-fakes.test-util.ts` FakeRenderSide has a
 * faithful implementation).
 */
export class FlipRing {
  readonly capacity: number;
  constructor(capacity = FLIP_RING_RECORDS) {
    this.capacity = capacity;
  }

  /** A `flipCue` received for `cue` at monotonic time `at`. */
  go(_cue: number, _at: number): void {}

  /** `cue` presented at `at`. */
  flip(_cue: number, _at: number): void {}

  /** A frame that started at `at` and lasted `dur` ms (only frames past RING_STALL_MS are recorded). */
  frame(_at: number, _dur: number): void {}

  snapshot(): RingSnapshot {
    return { records: [], seq: 0, dropped: 0, capacity: this.capacity };
  }
}
