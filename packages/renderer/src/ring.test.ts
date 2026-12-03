import { describe, expect, it } from 'vitest';
import { FLIP_RING_RECORDS, RING_STALL_MS } from './picture-contract.ts';
import { FlipRing } from './ring.ts';

/** B1 Track A: the render flip ring (design/29 B1 §1.4), plan section 4 Track A test 6. */

const rows = (r: FlipRing) =>
  r.snapshot().records.map((x) => [x.seq, x.kind, x.at, x.cue, x.frames, x.maxDur, x.totalDur]);

describe('FlipRing', () => {
  it('records GO and flip with a counting seq', () => {
    const r = new FlipRing(16);
    r.go(3, 100);
    r.flip(3, 116.5);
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
    r.go(1, 203); // ends the run
    r.frame(203, 40);
    r.frame(243, 41);
    r.flip(1, 284);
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
    for (let i = 0; i < 12; i++) r.go(i, i * 10);
    const s = r.snapshot();
    expect(s.dropped).toBe(7);
    expect(s.seq).toBe(12);
    expect(s.records.map((x) => x.seq)).toEqual([7, 8, 9, 10, 11]);
    expect(s.records.map((x) => x.cue)).toEqual([7, 8, 9, 10, 11]);
    // Not one more or less: dropped is seq - capacity once wrapped, 0 before.
    const q = new FlipRing(5);
    for (let i = 0; i < 5; i++) q.go(i, i);
    expect(q.snapshot().dropped).toBe(0);
    q.go(5, 5);
    expect(q.snapshot().dropped).toBe(1);
  });

  it('a ring of one record still coalesces a run in place and counts what the next record overwrites', () => {
    const r = new FlipRing(1);
    r.frame(0, 30);
    r.frame(30, 60);
    expect(rows(r)).toEqual([[0, 'stall-run', 0, -1, 2, 60, 90]]);
    r.go(1, 90);
    r.frame(90, 30);
    expect(rows(r)).toEqual([[2, 'stall-run', 90, -1, 1, 30, 30]]);
    expect(r.snapshot().dropped).toBe(2);
  });

  it('refuses a capacity that is not a positive integer', () => {
    expect(() => new FlipRing(0)).toThrow();
    expect(() => new FlipRing(2.5)).toThrow();
  });

  it("holds arm N's worst window at the Phase 0 peak rate without dropping (size derived, not guessed)", () => {
    // Phase 0 (notes/phase0.md): at most 43.3 coalesced records/s (every frame alternating stall/short at 60 Hz
    // plus GO and flip records) over arm N's 222-GO window at 1.5 s per GO = 333 s, with a 2x margin.
    const peakPerS = 43.3;
    const windowS = 222 * 1.5;
    const need = Math.ceil(peakPerS * windowS * 2);
    expect(need).toBe(28_838);
    expect(FLIP_RING_RECORDS).toBeGreaterThanOrEqual(need);
    // Drive the default ring with that many records at the worst shape (alternating stalled and short frames).
    const r = new FlipRing();
    let t = 0;
    let written = 0;
    for (let go = 0; go < 222; go++) {
      r.go(go, t);
      r.flip(go, t + 16);
      written += 2;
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
});
