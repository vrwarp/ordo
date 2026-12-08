/**
 * O46 (Q167): the GO counter. The link worker writes it the moment a GO arrives, before it stamps the GO's receipt
 * (its trace `go` record); the render worker reads it synchronously at a frame, just before the frame's flips and
 * again after the draw, before the frame is stamped and committed. A frame that drew an older cue's flip while a GO
 * arrived is drawn again without it (`RenderEngine`, `CueFlips.goGuard`), so no frame of the replaced cue is stamped
 * after the link's receipt, and no flip waits for anything.
 *
 * Shared memory between workers needs a cross-origin isolated window (`crossOriginIsolated`, here by the output's
 * Document-Isolation-Policy header, hub static.ts). Without it there is no counter (`goCounterBuffer` is undefined)
 * and the render worker learns of a GO only from its `goSeen` message, between frames: no web API lets a worker read
 * another thread's state during a task without shared memory (postMessage and BroadcastChannel are queued tasks).
 *
 * Layout (Int32): [0] a sequence, odd while the link writes, +2 per GO; [1] the GO's cue; [2] the link's GO number.
 * One writer (the live link worker; a restarted one keeps the same buffer, so the sequence only grows).
 */

export const GO_COUNTER_INTS = 3;
const SEQ = 0;
const CUE = 1;
const GO = 2;
/** `take`'s bound on reads while a write is in progress. */
const TAKE_SPINS = 10_000;

/** A new counter's buffer, or undefined when this window cannot share memory with its workers. */
export function goCounterBuffer(): SharedArrayBuffer | undefined {
  const g = globalThis as { crossOriginIsolated?: boolean };
  if (g.crossOriginIsolated !== true || typeof SharedArrayBuffer !== 'function') return undefined;
  return new SharedArrayBuffer(GO_COUNTER_INTS * Int32Array.BYTES_PER_ELEMENT);
}

/** The link's side: `write` runs before the GO's receipt is stamped. */
export class GoCounterWriter {
  private readonly a: Int32Array;
  constructor(buf: SharedArrayBuffer) {
    this.a = new Int32Array(buf, 0, GO_COUNTER_INTS);
  }

  write(cue: number, go: number): void {
    const a = this.a;
    // A link worker terminated between its stores left the sequence odd: close that write first (no GO of it).
    if ((Atomics.load(a, SEQ) & 1) === 1) Atomics.add(a, SEQ, 1);
    Atomics.add(a, SEQ, 1); // odd: writing
    Atomics.store(a, CUE, cue);
    Atomics.store(a, GO, go);
    Atomics.add(a, SEQ, 1); // even: done
  }
}

/** The render worker's side. Allocation free (frame path). */
export class GoCounterReader {
  private readonly a: Int32Array;
  /** The sequence last taken (`take`); the counter starts at 0. */
  private seen = 0;
  /** The GO `take` returned last. */
  cue = -1;
  go = 0;
  constructor(buf: SharedArrayBuffer) {
    this.a = new Int32Array(buf, 0, GO_COUNTER_INTS);
    this.seen = Atomics.load(this.a, SEQ) & ~1;
  }

  /** Whether a GO arrived since the last `take` (one being written counts: its write started). */
  changed(): boolean {
    /* @hot */
    return Atomics.load(this.a, SEQ) !== this.seen;
  }

  /**
   * The newest GO since the last `take` into `cue` and `go`: false when none. Waits out a write in progress (two
   * stores long), at most TAKE_SPINS reads: a writer terminated mid-write leaves it odd until the next GO.
   */
  take(): boolean {
    /* @hot */
    const a = this.a;
    for (let i = 0; i < TAKE_SPINS; i++) {
      const s1 = Atomics.load(a, SEQ);
      if (s1 === this.seen) return false;
      if ((s1 & 1) === 1) continue;
      const cue = Atomics.load(a, CUE);
      const go = Atomics.load(a, GO);
      if (Atomics.load(a, SEQ) !== s1) continue;
      this.seen = s1;
      this.cue = cue;
      this.go = go;
      return true;
    }
    return false;
  }
}
