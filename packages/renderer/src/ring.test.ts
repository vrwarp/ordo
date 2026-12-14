import { describe, expect, it } from 'vitest';
import { FLIP_RING_RECORDS, RING_STALL_MS, WHAT_CODES, WHAT_ORDER } from './picture-contract.ts';
import { FlipRing } from './ring.ts';

/** B1 Track A: the render flip ring (design/29 B1 §1.4), plan section 4 Track A test 6. */

const rows = (r: FlipRing) =>
  r.snapshot().records.map((x) => [x.seq, x.kind, x.at, x.cue, x.frames, x.maxDur, x.totalDur]);

describe('FlipRing', () => {
  it('records GO and flip with a counting seq', () => {
    const r = new FlipRing(16);
    r.go(3, 100, 1, 1, 'other');
    r.flip(3, 116.5, 1, 1, 'other', true);
    expect(rows(r)).toEqual([
      [0, 'go', 100, 3, 0, 0, 0],
      [1, 'flip', 116.5, 3, 0, 0, 0],
    ]);
    expect(r.snapshot()).toMatchObject({ seq: 2, dropped: 0, capacity: 16 });
  });

  it('coalesces consecutive stalled frames into one run with exact counts; a short frame, GO or flip ends it', () => {
    const r = new FlipRing(16);
    r.frame(0, 16);
    r.frame(16, RING_STALL_MS); // exactly the limit: not a stall
    r.frame(41, 30);
    r.frame(71, 50);
    r.frame(121, 26);
    r.frame(147, 16); // ends the run
    r.frame(163, 40);
    r.go(1, 203, 1, 1, 'other'); // ends the run
    r.frame(203, 40);
    r.frame(243, 41);
    r.flip(1, 284, 1, 1, 'other', true);
    r.frame(284, 33);
    expect(rows(r)).toEqual([
      [0, 'stall-run', 41, -1, 3, 50, 106],
      [1, 'stall-run', 163, -1, 1, 40, 40],
      [2, 'go', 203, 1, 0, 0, 0],
      [3, 'stall-run', 203, -1, 2, 41, 81],
      [4, 'flip', 284, 1, 0, 0, 0],
      [5, 'stall-run', 284, -1, 1, 33, 33],
    ]);
    // Exact frame count over the window: every stalled frame is in exactly one run.
    expect(r.snapshot().records.reduce((n, x) => n + x.frames, 0)).toBe(7);
  });

  it('counts dropped exactly on overflow and keeps the newest records, oldest first', () => {
    const r = new FlipRing(5);
    for (let i = 0; i < 12; i++) r.go(i, i * 10, 1, 1, 'other');
    const s = r.snapshot();
    expect(s.dropped).toBe(7);
    expect(s.seq).toBe(12);
    expect(s.records.map((x) => x.seq)).toEqual([7, 8, 9, 10, 11]);
    expect(s.records.map((x) => x.cue)).toEqual([7, 8, 9, 10, 11]);
    // Not one more or less: dropped is seq - capacity once wrapped, 0 before.
    const q = new FlipRing(5);
    for (let i = 0; i < 5; i++) q.go(i, i, 1, 1, 'other');
    expect(q.snapshot().dropped).toBe(0);
    q.go(5, 5, 1, 1, 'other');
    expect(q.snapshot().dropped).toBe(1);
  });

  it('a ring of one record still coalesces a run in place and counts what the next record overwrites', () => {
    const r = new FlipRing(1);
    r.frame(0, 30);
    r.frame(30, 60);
    expect(rows(r)).toEqual([[0, 'stall-run', 0, -1, 2, 60, 90]]);
    r.go(1, 90, 1, 1, 'other');
    r.frame(90, 30);
    expect(rows(r)).toEqual([[2, 'stall-run', 90, -1, 1, 30, 30]]);
    expect(r.snapshot().dropped).toBe(2);
  });

  it('refuses a capacity that is not a positive integer', () => {
    expect(() => new FlipRing(0)).toThrow();
    expect(() => new FlipRing(2.5)).toThrow();
  });

  it("holds arm N's worst window at the Phase 0 peak rate without dropping (size derived, not guessed)", () => {
    // Phase 0 (ADR 0017, Context): 30 coalesced stall runs/s (every frame alternating stall/short at 60 Hz) plus, with
    // B1's stand-in, up to five records per GO (go + flip of the stand-in, go + flip of the picture, O46's seen) at a
    // GO every 150 ms, over arm N's 222-GO window at 1.5 s per GO = 333 s, with a 2x margin.
    const peakPerS = 30 + (1000 / 150) * 5;
    const windowS = 222 * 1.5;
    const need = Math.ceil(peakPerS * windowS * 2);
    expect(need).toBe(42_180);
    expect(FLIP_RING_RECORDS).toBeGreaterThanOrEqual(need);
    // Drive the default ring with that many records at the worst shape (alternating stalled and short frames).
    const r = new FlipRing();
    let t = 0;
    let written = 0;
    for (let go = 0; go < 222; go++) {
      r.seen(go, t, go, false);
      r.go(go, t, 1, go, 'standin');
      r.flip(go, t + 16, 1, go, 'standin', true);
      r.go(go, t + 20, 2, go, 'picture');
      r.flip(go, t + 32, 2, go, 'picture', true);
      written += 5;
      while (written < ((go + 1) * need) / 222) {
        r.frame(t, 30);
        r.frame(t + 30, 10);
        t += 40;
        written++;
      }
    }
    const s = r.snapshot();
    expect(s.seq).toBeGreaterThanOrEqual(need);
    expect(s.dropped, `flip ring dropped ${s.dropped} of ${s.seq} records in arm N's window`).toBe(0);
  });

  // ---- the contract freeze's ring ids (flipSeq, go, what) and the drawn bit (guidance 50) ----

  const ids = (r: FlipRing) => r.snapshot().records.map((x) => [x.kind, x.flipSeq, x.go, x.what, x.drawn]);

  it("go and flip carry the flipCue's flipSeq, go and what; a stall run carries 0, 0, 'other', drawn", () => {
    const r = new FlipRing(8);
    r.go(7, 10, 41, 5, 'standin');
    r.flip(7, 20, 41, 5, 'standin', true);
    r.frame(30, 40);
    expect(ids(r)).toEqual([
      ['go', 41, 5, 'standin', true],
      ['flip', 41, 5, 'standin', true],
      ['stall-run', 0, 0, 'other', true],
    ]);
  });

  it('every ContentWhat round-trips through the 2-bit code', () => {
    expect(new Set(WHAT_CODES)).toEqual(new Set(WHAT_ORDER));
    expect(WHAT_CODES.length).toBeLessThanOrEqual(4);
    const r = new FlipRing(8);
    for (const w of WHAT_CODES) r.flip(1, 1, 1, 1, w, true);
    expect(r.snapshot().records.map((x) => x.what)).toEqual([...WHAT_CODES]);
  });

  it('an undrawn flip is marked and keeps its what', () => {
    const r = new FlipRing(8);
    r.flip(1, 5, 2, 3, 'picture', false);
    r.flip(1, 6, 2, 3, 'picture', true);
    expect(ids(r)).toEqual([
      ['flip', 2, 3, 'picture', false],
      ['flip', 2, 3, 'picture', true],
    ]);
  });

  it("a reused slot does not keep the overwritten record's fields", () => {
    const r = new FlipRing(2);
    r.flip(1, 1, 99, 77, 'standin', false);
    r.go(2, 2, 1, 1, 'other');
    r.frame(3, 40); // overwrites slot 0 (the flip)
    const s = r.snapshot();
    expect(s.dropped).toBe(1);
    expect(s.records[1]).toMatchObject({ kind: 'stall-run', flipSeq: 0, go: 0, what: 'other', drawn: true });
  });

  it('extending a run in place leaves ids and flags alone', () => {
    const r = new FlipRing(1);
    r.frame(0, 30);
    r.frame(30, 60);
    expect(ids(r)).toEqual([['stall-run', 0, 0, 'other', true]]);
  });

  it("O46: a seen record carries the GO's cue and go, how it was seen in frames (1 counter, 0 message), and ends a run", () => {
    const r = new FlipRing(8);
    r.frame(0, 30);
    r.seen(6, 31.5, 12, false);
    r.frame(31.5, 40);
    r.seen(7, 80, 13, true);
    expect(rows(r)).toEqual([
      [0, 'stall-run', 0, -1, 1, 30, 30],
      [1, 'seen', 31.5, 6, 0, 0, 0],
      [2, 'stall-run', 31.5, -1, 1, 40, 40],
      [3, 'seen', 80, 7, 1, 0, 0],
    ]);
    expect(ids(r).filter((x) => x[0] === 'seen')).toEqual([
      ['seen', 0, 12, 'other', true],
      ['seen', 0, 13, 'other', true],
    ]);
  });

  it('ids are counters: the largest Int32 round-trips', () => {
    const r = new FlipRing(2);
    r.go(1, 0, 2 ** 31 - 1, 2 ** 31 - 1, 'fallback');
    expect(ids(r)).toEqual([['go', 2 ** 31 - 1, 2 ** 31 - 1, 'fallback', true]]);
  });
});
