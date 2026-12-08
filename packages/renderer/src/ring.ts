import {
  type ContentWhat,
  FLIP_RING_RECORDS,
  RING_STALL_MS,
  type RingRecord,
  type RingSnapshot,
  WHAT_CODES,
} from './picture-contract.ts';

const KIND_GO = 0;
const KIND_FLIP = 1;
const KIND_STALL = 2;
const KIND_SEEN = 3;
const KINDS: RingRecord['kind'][] = ['go', 'flip', 'stall-run', 'seen'];

/** `flags`: bits 0-1 the WHAT_CODES index, bit 2 drawn. */
const WHAT_MASK = 0x03;
const DRAWN = 0x04;

/** A ContentWhat's WHAT_CODES index (a branch chain: no allocation in the frame loop). */
function whatCode(w: ContentWhat): number {
  /* @hot */
  return w === 'picture' ? 1 : w === 'fallback' ? 2 : w === 'standin' ? 3 : 0;
}

/**
 * The render flip ring (design/29 B1 §1.4; contract in `picture-contract.ts`): every GO (`flipCue` received) and
 * flip (the cue presented) with its `seq` (and the flipCue's `flipSeq`, `go`, worst `what`; a flip's `drawn`), and stalled frames (longer than RING_STALL_MS) run-length coalesced:
 * consecutive stalled frames are ONE record {at of the first, frames, maxDur, totalDur}, so the record rate is
 * bounded and the frame count stays exact (a GO, a flip or a frame within RING_STALL_MS ends a run).
 *
 * Backing store: typed arrays of `capacity` records (FLIP_RING_RECORDS), written in place: no allocation per
 * record, so `go`, `flip` and `frame` are safe in the frame loop. On overflow the oldest record is overwritten and
 * `dropped` counts it exactly; every arm asserts `dropped === 0`.
 */
export class FlipRing {
  readonly capacity: number;
  private readonly kind: Uint8Array;
  private readonly cue: Int32Array;
  private readonly frames: Int32Array;
  private readonly at: Float64Array;
  private readonly maxDur: Float64Array;
  private readonly totalDur: Float64Array;
  /** FlipCue.seq and FlipCue.go of a go/flip record (counters from 1; 0 on a stall run). */
  private readonly flipSeq: Int32Array;
  private readonly goId: Int32Array;
  /** WHAT_CODES index | DRAWN. */
  private readonly flags: Uint8Array;
  /** Records ever written; the newest is `seq - 1`, at slot `(seq - 1) % capacity`. */
  private seq = 0;
  /** The seq of the open stall run (the newest record while stalled frames continue), or -1. */
  private run = -1;

  constructor(capacity = FLIP_RING_RECORDS) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error(`flip ring capacity ${capacity}`);
    this.capacity = capacity;
    this.kind = new Uint8Array(capacity);
    this.cue = new Int32Array(capacity);
    this.frames = new Int32Array(capacity);
    this.at = new Float64Array(capacity);
    this.maxDur = new Float64Array(capacity);
    this.totalDur = new Float64Array(capacity);
    this.flipSeq = new Int32Array(capacity);
    this.goId = new Int32Array(capacity);
    this.flags = new Uint8Array(capacity);
  }

  /** Records overwritten so far. */
  get dropped(): number {
    return Math.max(0, this.seq - this.capacity);
  }

  /** Every field is written every time: a slot reused after a wrap never keeps the overwritten record's values. */
  private write(
    kind: number,
    at: number,
    cue: number,
    frames: number,
    dur: number,
    flipSeq: number,
    go: number,
    flags: number,
  ): number {
    /* @hot */
    const s = this.seq++;
    const i = s % this.capacity;
    this.kind[i] = kind;
    this.flipSeq[i] = flipSeq;
    this.goId[i] = go;
    this.flags[i] = flags;
    this.at[i] = at;
    this.cue[i] = cue;
    this.frames[i] = frames;
    this.maxDur[i] = dur;
    this.totalDur[i] = dur;
    return s;
  }

  /**
   * A `flipCue` received for `cue` at monotonic time `at`, with its `seq` and `go` and the worst `what` of its
   * layers. Ends a stall run.
   */
  go(cue: number, at: number, flipSeq: number, go: number, what: ContentWhat): void {
    /* @hot */
    this.run = -1;
    this.write(KIND_GO, at, cue, 0, 0, flipSeq, go, whatCode(what) | DRAWN);
  }

  /**
   * O46 (Q167): a GO for `cue` (the link's `go` number) reached this worker at monotonic `at`: by its GO counter at
   * a frame (`byCounter`, recorded in `frames` as 1) or by its `goSeen` message (0), whichever came first. Measures
   * the window from the link's receipt of the GO (its trace `go` record) to the render worker's. Ends a stall run.
   */
  seen(cue: number, at: number, go: number, byCounter: boolean): void {
    /* @hot */
    this.run = -1;
    this.write(KIND_SEEN, at, cue, byCounter ? 1 : 0, 0, 0, go, DRAWN);
  }

  /**
   * `cue` presented on the frame at monotonic time `at` (the flipCue's `seq`, `go`, worst `what`); `drawn` false when
   * the engine did not draw that frame. Ends a stall run.
   */
  flip(cue: number, at: number, flipSeq: number, go: number, what: ContentWhat, drawn: boolean): void {
    /* @hot */
    this.run = -1;
    this.write(KIND_FLIP, at, cue, 0, 0, flipSeq, go, whatCode(what) | (drawn ? DRAWN : 0));
  }

  /**
   * A frame that started at monotonic `at` and lasted `dur` ms. Only frames longer than RING_STALL_MS are recorded;
   * one within it ends the open run. A stalled frame extends the open run while that run is the newest record.
   */
  frame(at: number, dur: number): void {
    /* @hot */
    if (!(dur > RING_STALL_MS)) {
      this.run = -1;
      return;
    }
    if (this.run >= 0 && this.run === this.seq - 1) {
      const i = this.run % this.capacity;
      this.frames[i] = this.frames[i]! + 1;
      if (dur > this.maxDur[i]!) this.maxDur[i] = dur;
      this.totalDur[i] = this.totalDur[i]! + dur;
      return;
    }
    this.run = this.write(KIND_STALL, at, -1, 1, dur, 0, 0, DRAWN);
  }

  /** The records held, oldest first (allocates: called on request, never per frame). */
  snapshot(): RingSnapshot {
    const n = Math.min(this.seq, this.capacity);
    const records: RingRecord[] = [];
    for (let s = this.seq - n; s < this.seq; s++) {
      const i = s % this.capacity;
      records.push({
        seq: s,
        kind: KINDS[this.kind[i]!]!,
        at: this.at[i]!,
        cue: this.cue[i]!,
        flipSeq: this.flipSeq[i]!,
        go: this.goId[i]!,
        what: WHAT_CODES[this.flags[i]! & WHAT_MASK]!,
        drawn: (this.flags[i]! & DRAWN) !== 0,
        frames: this.frames[i]!,
        maxDur: this.maxDur[i]!,
        totalDur: this.totalDur[i]!,
      });
    }
    return { records, seq: this.seq, dropped: this.dropped, capacity: this.capacity };
  }
}
