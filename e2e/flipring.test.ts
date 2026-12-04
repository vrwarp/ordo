import { describe, expect, it } from 'vitest';
import { HOLD_BOUND_MS, LATE_TIMER_FAIL_MS } from '../apps/output/src/picture-contract.ts';
import { FakeRing } from '../apps/output/src/picture-fakes.test-util.ts';
import {
  assertAllDrawn,
  assertNoDrops,
  classifyLost,
  holdVerdict,
  quantile,
  realFramesBetween,
  s1Residue,
  standInFlips,
} from './flipring.ts';

/**
 * The flip ring helpers on synthetic rings (B1 Track E helpers; design/29 B1 §1.4, §1.6). The rings come from the
 * contract's FakeRing (run-length coalescing, `dropped`), so a helper reads what the real ring (Track A) writes.
 */

const ARM = 'unit';

/** A ring with a 'go' record at 0 (recording from then), then `build` applied. */
function ring(build: (r: FakeRing) => void, capacity = 1024) {
  const r = new FakeRing(capacity);
  r.go(0, 0);
  build(r);
  return r.snapshot();
}

describe('assertNoDrops', () => {
  it('passes a ring that never wrapped', () => {
    expect(() =>
      assertNoDrops(
        ring(() => {}),
        'flip ring',
        ARM,
      ),
    ).not.toThrow();
  });

  it('fails a wrapped ring, naming the ring, the arm and the count', () => {
    const snap = ring((r) => {
      for (let i = 1; i <= 10; i++) r.go(i, i * 10);
    }, 4);
    expect(snap.dropped).toBe(7);
    expect(() => assertNoDrops(snap, 'flip ring', 'arm N')).toThrow(/arm N: the flip ring dropped 7 records/);
  });

  it('fails a snapshot whose records are not the contiguous newest ones (a gap, or dropped not counted)', () => {
    const snap = ring((r) => {
      r.go(1, 10);
      r.go(2, 20);
    });
    const gap = { ...snap, records: [snap.records[0]!, snap.records[2]!], seq: 2 };
    expect(() => assertNoDrops(gap, 'link trace', ARM)).toThrow(/seq 2, expected 1: a gap/);
    const uncounted = { ...snap, records: snap.records.slice(1) };
    expect(() => assertNoDrops(uncounted, 'link trace', ARM)).toThrow(/inconsistent snapshot/);
  });
});

describe('realFramesBetween (Q111.a, recorded frames only)', () => {
  it('counts the stalled frames of runs wholly inside the window exactly, and nothing for short frames', () => {
    const snap = ring((r) => {
      // 100 frames of 16 ms (not recorded), then a run of 3 stalled frames, a short frame, a run of 2.
      for (let i = 0; i < 100; i++) r.frame(10 + i * 16, 16);
      r.frame(1700, 40);
      r.frame(1740, 30);
      r.frame(1770, 26);
      r.frame(1796, 16);
      r.frame(1812, 50);
      r.frame(1862, 60);
      r.go(1, 2000);
    });
    const f = realFramesBetween(snap, 0, 2000, { arm: ARM });
    expect(f.frames).toBe(5);
    expect(f.runs).toBe(2);
    expect(f.stalledMs).toBe(40 + 30 + 26 + 50 + 60);
    expect(f.straddling).toEqual([]);
    // The 100 short frames (1600 ms) are not estimated as 1600 / 16.7 frames.
    expect(realFramesBetween(snap, 0, 1690, { arm: ARM }).frames).toBe(0);
    expect(f.line).toContain('5 in 2 runs');
  });

  it('a frame of exactly RING_STALL_MS is not a stalled frame', () => {
    const snap = ring((r) => {
      r.frame(10, 25);
      r.go(1, 100);
    });
    expect(realFramesBetween(snap, 0, 100, { arm: ARM }).frames).toBe(0);
  });

  it('reports a run straddling an edge apart, never splitting its frames by time', () => {
    const snap = ring((r) => {
      r.frame(90, 40);
      r.frame(130, 40);
      r.go(1, 300);
    });
    const f = realFramesBetween(snap, 100, 300, { arm: ARM });
    expect(f.frames).toBe(0);
    expect(f.straddling).toEqual([{ at: 90, frames: 2, totalDur: 80 }]);
  });

  it('fails a window the ring does not cover, at either end, and prints the coverage', () => {
    const snap = ring((r) => r.go(1, 500));
    // Starts before the first record and no earlier snapshot proves the ring was recording.
    expect(() => realFramesBetween(snap, -10, 400, { arm: ARM })).toThrow(/does not cover the window/);
    // Ends after the last record and the snapshot was taken before the end.
    expect(() => realFramesBetween(snap, 0, 900, { arm: ARM, takenAt: 800 })).toThrow(/does not cover/);
    expect(realFramesBetween(snap, 0, 900, { arm: ARM, takenAt: 950 }).frames).toBe(0);
    // An earlier snapshot of the same ring proves the start.
    expect(realFramesBetween(snap, -10, 400, { arm: ARM, since: { seq: 0, takenAt: -20 } }).frames).toBe(0);
    // ... but not one of a ring that restarted (its seq is behind the earlier snapshot's).
    expect(() => realFramesBetween(snap, -10, 400, { arm: ARM, since: { seq: 50, takenAt: -20 } })).toThrow(
      /does not cover/,
    );
  });

  it('fails a ring that dropped records before counting anything', () => {
    const snap = ring((r) => {
      for (let i = 0; i < 20; i++) r.frame(i * 100, 40 + (i % 2));
      for (let i = 0; i < 20; i++) r.go(i, 3000 + i);
    }, 8);
    expect(() => realFramesBetween(snap, 0, 4000, { arm: 'arm J' })).toThrow(/arm J: the flip ring dropped/);
  });
});

describe('holdVerdict (Q112.a, Q116.a)', () => {
  it('uses the owner-pinned bound and late-timer check by default', () => {
    expect(HOLD_BOUND_MS).toBeCloseTo(183.33, 2);
    expect(LATE_TIMER_FAIL_MS).toBe(150);
    expect(holdVerdict({ holdMs: 183.3 }).ok).toBe(true);
    expect(holdVerdict({ holdMs: 183.4 }).ok).toBe(false);
  });

  it('round 8 arm L: a 185 ms hold whose timer fired 35 ms late passes although the lag meter saw nothing', () => {
    const v = holdVerdict({ holdMs: 185, lagMs: 0, giveupLatenessMs: 35 }, HOLD_BOUND_MS, 150);
    expect(v.ok).toBe(true);
    expect(v.subtractedMs).toBe(35);
    expect(v.source).toBe('timer');
    expect(v.effectiveMs).toBe(150);
  });

  it('subtracts the larger of the two figures, never their sum', () => {
    const v = holdVerdict({ holdMs: 230, lagMs: 30, giveupLatenessMs: 20 });
    expect(v.subtractedMs).toBe(30);
    expect(v.source).toBe('lag');
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toMatch(/230.0 ms - 30.0 ms \(lag\) = 200.0 ms > 183.3 ms/);
  });

  it('fails a timer more than 150 ms late on its own, even when the subtraction would pass the hold', () => {
    const v = holdVerdict({ holdMs: 300, giveupLatenessMs: 151 });
    expect(v.effectiveMs).toBe(149);
    expect(v.ok).toBe(false);
    expect(v.reasons).toEqual(['the give-up timer fired 151.0 ms late (> 150 ms)']);
    expect(holdVerdict({ holdMs: 300, giveupLatenessMs: 150 }).ok).toBe(true);
  });

  it('Q141: a scheduled wait (schedMs) is subtracted as well as the larger of lag and timer lateness', () => {
    // The C1-int continuation 3 failure form: the give-up waited 25 ms for a GO scheduled ahead of the hub clock.
    const v = holdVerdict({ holdMs: 192.1, schedMs: 25, giveupLatenessMs: 3.6 });
    expect(v.subtractedMs).toBeCloseTo(28.6, 5);
    expect(v.effectiveMs).toBeCloseTo(163.5, 5);
    expect(v.ok).toBe(true);
    expect(v.line).toMatch(/sched 25\.0/);
    // added to the larger of lag and lateness, not maxed with them
    expect(holdVerdict({ holdMs: 230, schedMs: 10, lagMs: 30, giveupLatenessMs: 20 }).subtractedMs).toBe(40);
    // clamped at 0; not a number fails
    expect(holdVerdict({ holdMs: 190, schedMs: -40 }).subtractedMs).toBe(0);
    expect(holdVerdict({ holdMs: 100, schedMs: Number.NaN }).ok).toBe(false);
  });

  it('Q141: a missed render frame is never subtracted: the continuation 3 frame-miss form still fails', () => {
    // give-up on time (152.0, lateness 2.0), no scheduled wait, presented 193.3 after a 33.4 ms frame
    const v = holdVerdict({ holdMs: 193.3, schedMs: 0, giveupLatenessMs: 2 });
    expect(v.effectiveMs).toBeCloseTo(191.3, 5);
    expect(v.ok).toBe(false);
  });

  it('a negative figure subtracts nothing; a figure that is not a number fails', () => {
    expect(holdVerdict({ holdMs: 190, giveupLatenessMs: -40 }).subtractedMs).toBe(0);
    expect(holdVerdict({ holdMs: 100, giveupLatenessMs: Number.NaN }).ok).toBe(false);
    expect(holdVerdict({ holdMs: Number.POSITIVE_INFINITY }).ok).toBe(false);
  });
});

describe('classifyLost (Q109.a strict)', () => {
  /** A ring that recorded from 0 and the given flips, taken at 20 s. */
  function flips(list: [cue: number, at: number][]) {
    return ring((r) => {
      for (const [cue, at] of list) r.flip(cue, at);
    });
  }
  const TAKEN = 20_000;

  it('superseded-unseen only when the successor came before the cue own 150 ms deadline and it was never drawn', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 1149 }, // successor of 1 before 1000 + 150: 1 is superseded
        { cue: 3, at: 1299 }, // exactly at 2's deadline (1149 + 150 = 1299): 2 is NOT superseded
        { cue: 4, at: 2000 },
      ],
      ring: flips([
        [3, 1400],
        [4, 2100],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos.map((g) => g.cls)).toEqual(['superseded', 'unseen', 'ok', 'ok']);
    expect(c.lost.map((g) => g.cue)).toEqual([2]);
    expect(c.counts).toEqual({ ok: 2, late: 0, superseded: 1, unseen: 1, stale: 0 });
  });

  it('a flip record whose frame was not drawn is not a presentation: counted undrawn, the later drawn flip counts', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 2000 },
      ],
      ring: ring((r) => {
        r.flip(1, 1040, 0, 0, 'picture', false); // the device was lost: settled, never presented
        r.flip(1, 1100);
        r.flip(2, 2030, 0, 0, 'picture', false); // never drawn before the window ends
      }),
      takenAt: TAKEN,
    });
    expect(c.gos.map((g) => [g.cls, g.flipAt])).toEqual([
      ['ok', 1100],
      ['unseen', undefined],
    ]);
    expect(c.undrawn).toBe(2);
    expect(c.lines[0]).toContain('2 undrawn flip records');
    expect(() => assertAllDrawn(c, ARM)).toThrow(/unit: 2 flip records of frames the engine did not draw/);
    const drawn = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000 }],
      ring: flips([[1, 1040]]),
      takenAt: TAKEN,
    });
    expect(drawn.undrawn).toBe(0);
    expect(() => assertAllDrawn(drawn, ARM)).not.toThrow();
  });

  it('a cue drawn 6-26 ms before its successor after a slow fallback is judged on its hold: late, lost', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 13, at: 0 },
        { cue: 14, at: 291 },
      ],
      ring: flips([
        [13, 290],
        [14, 400],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('late');
    expect(c.gos[0]!.lost).toBe(true);
    expect(c.gos[1]!.cls).toBe('ok');
  });

  it('a cue delivered seconds late, after its successor GO, is stale and lost (the 10.5 s asset stall)', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 21, at: 0 },
        { cue: 22, at: 300 },
      ],
      ring: flips([
        [22, 380],
        [21, 10_500],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('stale');
    expect(c.lost).toHaveLength(1);
  });

  it('the last GO never drawn is lost (no successor ever supersedes it)', () => {
    const c = classifyLost({ arm: ARM, gos: [{ cue: 5, at: 100 }], ring: flips([]), takenAt: TAKEN });
    expect(c.gos[0]!.cls).toBe('unseen');
  });

  it('applies the hold verdict with the cue lateness figures (Q116.a), so a 185 ms flip with a 35 ms late timer is ok', () => {
    const base = {
      arm: ARM,
      gos: [
        { cue: 1, at: 0 },
        { cue: 2, at: 1000 },
      ],
      ring: flips([
        [1, 185],
        [2, 1100],
      ]),
      takenAt: TAKEN,
    };
    expect(classifyLost(base).gos[0]!.cls).toBe('late');
    const withTimer = classifyLost({ ...base, holds: new Map([[1, { lagMs: 0, giveupLatenessMs: 35 }]]) });
    expect(withTimer.gos[0]!.cls).toBe('ok');
  });

  it('a revisited cue takes the flip inside its own turn, not the earlier visit', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 7, at: 0 },
        { cue: 8, at: 1000 },
        { cue: 7, at: 2000 },
        { cue: 9, at: 3000 },
      ],
      ring: flips([
        [7, 50],
        [8, 1050],
        [9, 3050],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos.map((g) => g.cls)).toEqual(['ok', 'ok', 'unseen', 'ok']);
  });

  it('refuses a wrapped ring before classifying, and attaches stalled frames for attribution only', () => {
    const wrapped = ring((r) => {
      for (let i = 0; i < 30; i++) r.flip(i, i);
    }, 16);
    expect(() => classifyLost({ arm: 'arm L', gos: [{ cue: 1, at: 0 }], ring: wrapped })).toThrow(
      /arm L: the flip ring dropped 15 records/,
    );
    const stalled = ring((r) => {
      r.frame(20, 60);
      r.frame(80, 60);
      r.flip(1, 170);
      r.flip(2, 1100);
    });
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 10 },
        { cue: 2, at: 1000 },
      ],
      ring: stalled,
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[0]!.frames!.frames).toBe(2);
    expect(c.lines[0]).toBe('unit: 2 GOs: 2 ok, 0 superseded-unseen, 0 lost (0 late, 0 unseen, 0 stale)');
  });
});

describe('s1Residue', () => {
  it('lists GOs never drawn with pictures that the off arm drew, by position and cue', () => {
    const gos = [
      { cue: 1, at: 0 },
      { cue: 2, at: 100 },
      { cue: 3, at: 400 },
    ];
    const on = classifyLost({
      arm: 'on',
      gos,
      ring: ring((r) => r.flip(3, 450)),
      takenAt: 5000,
    });
    const off = classifyLost({
      arm: 'off',
      gos,
      ring: ring((r) => {
        r.flip(1, 30);
        r.flip(2, 130);
        r.flip(3, 430);
      }),
      takenAt: 5000,
    });
    const s = s1Residue('arm L', on, off);
    expect(s.residue.map((g) => g.cue)).toEqual([1, 2]);
    expect(s.line).toBe(
      'arm L: S1 residue 2 (never drawn with pictures, drawn with ?picture=off): GO 0 cue 1 (superseded), GO 1 cue 2 (unseen)',
    );
  });
});

describe('quantile', () => {
  it('interpolates between order statistics', () => {
    expect(quantile([3, 1, 2, 4], 0.5)).toBe(2.5);
    expect(quantile([5], 0.99)).toBe(5);
    expect(quantile([], 0.5)).toBeNaN();
    expect(quantile([0, 100], 0.99)).toBe(99);
  });
});

describe('standInFlips (guidance 78 P-b)', () => {
  it('none: a ring of pictures and fallbacks has no stand-in', () => {
    const snap = ring((r) => {
      r.flip(1, 10, 1, 1, 'picture');
      r.flip(2, 20, 2, 2, 'fallback');
    });
    expect(standInFlips(snap, { arm: ARM })).toEqual([]);
  });

  it('one stand-in never replaced', () => {
    const snap = ring((r) => r.flip(3, 160, 1, 1, 'standin'));
    expect(standInFlips(snap, { arm: ARM })).toEqual([{ cue: 3, go: 1, at: 160 }]);
  });

  it('one stand-in replaced by the fallback; the picture after it replaces the fallback, not the stand-in', () => {
    const snap = ring((r) => {
      r.flip(3, 160, 1, 1, 'standin');
      r.flip(3, 700, 2, 1, 'fallback');
      r.flip(3, 900, 3, 1, 'picture');
    });
    expect(standInFlips(snap, { arm: ARM })).toEqual([
      { cue: 3, go: 1, at: 160, replacedAt: 700, replacedBy: 'fallback' },
    ]);
  });

  it('replacement is matched by the GO, not the cue alone (A, B, A): the second visit is its own entry', () => {
    const snap = ring((r) => {
      r.flip(5, 160, 1, 1, 'standin');
      r.flip(6, 400, 2, 2, 'picture');
      r.flip(5, 560, 3, 3, 'standin');
      r.flip(5, 900, 4, 3, 'picture');
    });
    expect(standInFlips(snap, { arm: ARM })).toEqual([
      { cue: 5, go: 1, at: 160 },
      { cue: 5, go: 3, at: 560, replacedAt: 900, replacedBy: 'picture' },
    ]);
  });

  it('a full slide of an older GO never counts as the replacement', () => {
    const snap = ring((r) => {
      r.flip(5, 160, 1, 2, 'standin');
      r.flip(5, 300, 2, 1, 'picture');
    });
    expect(standInFlips(snap, { arm: ARM })).toEqual([{ cue: 5, go: 2, at: 160 }]);
  });

  it('`cues` narrows the list', () => {
    const snap = ring((r) => {
      r.flip(5, 160, 1, 1, 'standin');
      r.flip(6, 460, 2, 2, 'standin');
    });
    expect(standInFlips(snap, { arm: ARM, cues: [6] })).toEqual([{ cue: 6, go: 2, at: 460 }]);
  });

  it('fails on a wrapped ring', () => {
    const snap = ring((r) => {
      for (let i = 1; i <= 10; i++) r.flip(i, i * 10, i, i, 'standin');
    }, 4);
    expect(() => standInFlips(snap, { arm: 'arm S' })).toThrow(/arm S: the flip ring dropped/);
  });
});
