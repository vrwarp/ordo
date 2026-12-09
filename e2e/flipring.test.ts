import { describe, expect, it } from 'vitest';
import { HOLD_BOUND_MS, LATE_TIMER_FAIL_MS } from '../apps/output/src/picture-contract.ts';
import { FakeRing } from '../apps/output/src/picture-fakes.test-util.ts';
import {
  type ClassifiedGo,
  type Classification,
  assertAllDrawn,
  assertNoDrops,
  classifyLost,
  excusedVerdict,
  holdInputsFor,
  holdVerdict,
  quantile,
  realFramesBetween,
  s1Residue,
  standInFlips,
  standInPathMisses,
  standInReplaced,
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
    expect(c.counts).toEqual({ ok: 2, standin: 0, late: 0, superseded: 1, unseen: 1, stale: 0 });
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
    const withTimer = classifyLost({
      ...base,
      holdsByIndex: new Map([[0, { lagMs: 0, giveupLatenessMs: 35 }]]),
    });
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
      allowRevisitWithoutGen: true,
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
    expect(c.lines[0]).toBe(
      'unit: 2 GOs: 2 ok, 0 stand-in only, 0 superseded-unseen, 0 lost (0 late, 0 unseen, 0 stale), 0 excused by lag/timer',
    );
  });
});

describe('classifyLost per GO (guidance 71)', () => {
  const TAKEN = 20_000;
  /** A ring of flips [cue, at, go?, what?]. */
  function rf(
    list: [cue: number, at: number, go?: number, what?: 'picture' | 'fallback' | 'standin' | 'other'][],
  ) {
    return ring((r) => {
      for (const [cue, at, go, what] of list) r.flip(cue, at, 0, go ?? 0, what ?? 'other');
    });
  }

  it('T1: a cue GOed twice keeps each GO its own give-up lateness', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 3000 },
        { cue: 1, at: 5000 },
      ],
      ring: rf([
        [1, 1160],
        [2, 3050],
        [1, 5280],
      ]),
      giveups: [{ cue: 1, mono: 1150, lateness: 100 }],
      takenAt: TAKEN,
      allowRevisitWithoutGen: true,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[2]!.cls).toBe('late');
    expect(c.lost).toHaveLength(1);
  });

  it('T2: a link gap elsewhere in the window subtracts nothing', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 9000 },
      ],
      ring: rf([
        [1, 1050],
        [2, 9300],
      ]),
      lagGaps: [{ end: 5120, ms: 120 }],
      takenAt: TAKEN,
    });
    expect(c.gos[1]!.cls).toBe('late');
    expect(c.gos[1]!.hold!.subtractedMs).toBe(0);
  });

  it('T3: a gap is clipped to [GO, flip]', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000 }],
      ring: rf([[1, 1200]]),
      lagGaps: [{ end: 1010, ms: 120 }],
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('late');
    expect(c.gos[0]!.hold!.subtractedMs).toBe(10);
  });

  it('T4: the overlapping gap is subtracted', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000 }],
      ring: rf([[1, 1200]]),
      lagGaps: [{ end: 1150, ms: 60 }],
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[0]!.hold!.source).toBe('lag');
    expect(c.gos[0]!.hold!.effectiveMs).toBe(140);
  });

  it('T5: a link gap over 150 ms fails the hold on its own', () => {
    const v = holdVerdict({ holdMs: 330, lagMs: 160 });
    expect(v.ok).toBe(false);
    expect(v.reasons.join(' ')).toMatch(/link stalled 160\.0/);
    expect(holdVerdict({ holdMs: 330, lagMs: 150 }).ok).toBe(true);
    const full = holdVerdict({ holdMs: 100, lagMs: 10, lagFullMs: 400 });
    expect(full.ok).toBe(false);
    expect(full.reasons.join(' ')).toMatch(/link stalled 400\.0/);
  });

  it('T6: holdsByIndex is by GO index and rejects an unknown index', () => {
    const base = {
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 3000 },
        { cue: 1, at: 5000 },
      ],
      ring: rf([
        [1, 1100],
        [2, 3050],
        [1, 5185],
      ]),
      takenAt: TAKEN,
      allowRevisitWithoutGen: true,
    };
    const c = classifyLost({ ...base, holdsByIndex: new Map([[2, { giveupLatenessMs: 35 }]]) });
    expect(c.gos[2]!.cls).toBe('ok');
    expect(c.gos[0]!.hold!.subtractedMs).toBe(0);
    expect(() => classifyLost({ ...base, holdsByIndex: new Map([[7, { giveupLatenessMs: 1 }]]) })).toThrow(
      /index 7/,
    );
  });

  it('T7: GO marks out of receipt order throw', () => {
    expect(() =>
      classifyLost({
        arm: ARM,
        gos: [
          { cue: 1, at: 2000 },
          { cue: 2, at: 1000 },
        ],
        ring: rf([]),
        takenAt: TAKEN,
      }),
    ).toThrow(/receipt order/);
  });

  it('T8: with gen, a late flip of the first visit is stale and does not serve the revisit', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, gen: 1 },
        { cue: 2, at: 1100, gen: 2 },
        { cue: 1, at: 1200, gen: 3 },
      ],
      ring: rf([
        [2, 1110, 2],
        [1, 1210, 1],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('stale');
    expect(c.gos[2]!.cls).toBe('unseen');
    expect(c.lost).toHaveLength(2);
  });

  it('T9: with gen, a flip stamped before its GO is a clock-domain error; 1 ms is tolerated', () => {
    const one = (at: number) =>
      classifyLost({ arm: ARM, gos: [{ cue: 1, at: 1000, gen: 1 }], ring: rf([[1, at, 1]]), takenAt: TAKEN });
    expect(() => one(990)).toThrow(/BEFORE its GO/);
    expect(one(999.5).gos[0]!.cls).toBe('ok');
  });

  it('T10: gen on some marks only, a repeated gen, or a repeated cue without gen throws', () => {
    const r = rf([]);
    expect(() =>
      classifyLost({
        arm: ARM,
        gos: [
          { cue: 1, at: 1000, gen: 1 },
          { cue: 2, at: 2000 },
        ],
        ring: r,
        takenAt: TAKEN,
      }),
    ).toThrow(/all or none/);
    expect(() =>
      classifyLost({
        arm: ARM,
        gos: [
          { cue: 1, at: 1000, gen: 1 },
          { cue: 2, at: 2000, gen: 1 },
        ],
        ring: r,
        takenAt: TAKEN,
      }),
    ).toThrow(/gen 1 appears twice/);
    expect(() =>
      classifyLost({
        arm: ARM,
        gos: [
          { cue: 1, at: 1000 },
          { cue: 1, at: 2000 },
        ],
        ring: r,
        takenAt: TAKEN,
      }),
    ).toThrow(/GOed twice/);
  });

  it('T10b: with gen, a base-path flip (go 0) is matched by cue inside the turn', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, gen: 1 },
        { cue: 2, at: 2000, gen: 2 },
      ],
      ring: rf([
        [1, 1040, 0],
        [2, 2030, 2, 'picture'],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos.map((g) => g.cls)).toEqual(['ok', 'ok']);
  });

  it('T11: a cue whose only flip is the stand-in is standin, not ok and not lost', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, gen: 1 },
        { cue: 2, at: 3000, gen: 2 },
      ],
      ring: rf([
        [1, 1160, 1, 'standin'],
        [2, 3040, 2, 'picture'],
      ]),
      takenAt: TAKEN,
    });
    expect(c.counts.ok).toBe(1);
    expect(c.counts.standin).toBe(1);
    expect(c.lost).toHaveLength(0);
    expect(c.standin.map((g) => g.cue)).toEqual([1]);
    expect(c.lines[0]).toContain('1 stand-in only');
  });

  it('T12: a stand-in replaced before the successor is ok with replacedAt', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, gen: 1 },
        { cue: 2, at: 3000, gen: 2 },
      ],
      ring: rf([
        [1, 1160, 1, 'standin'],
        [1, 1900, 1, 'picture'],
        [2, 3040, 2, 'picture'],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[0]!.replacedAt).toBe(1900);
    expect(c.gos[0]!.replacedBy).toBe('picture');
    expect(c.gos[0]!.hold!.effectiveMs).toBe(160);
  });

  it('T13: a replacement after the successor does not rescue a stand-in only GO', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, gen: 1 },
        { cue: 2, at: 3000, gen: 2 },
      ],
      ring: rf([
        [1, 1160, 1, 'standin'],
        [2, 3040, 2, 'picture'],
        [1, 3100, 1, 'picture'],
      ]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('standin');
  });

  it('T14: a stand-in flip outside the bound is late, not standin', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000, gen: 1 }],
      ring: rf([[1, 1300, 1, 'standin']]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('late');
    expect(c.lost).toHaveLength(1);
  });

  it('T19: late send: superseded is judged from dueFrom + 150', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, dueFrom: 1400 },
        { cue: 2, at: 1500 },
      ],
      ring: rf([[2, 1540]]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('superseded');
    expect(c.lost).toHaveLength(0);
  });

  it('T20: late send: the hold runs from dueFrom; a successor exactly at dueFrom + 150 is not a supersession', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000, dueFrom: 1400 }],
      ring: rf([[1, 1560]]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[0]!.hold!.effectiveMs).toBe(160);
    expect(c.gos[0]!.line).toContain('due from +400.0 ms (late send)');
    const u = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000, dueFrom: 1400 },
        { cue: 2, at: 1550 },
      ],
      ring: rf([[2, 1600]]),
      takenAt: TAKEN,
    });
    expect(u.gos[0]!.cls).toBe('unseen');
  });

  it('T21: dueFrom before the GO throws', () => {
    expect(() =>
      classifyLost({ arm: ARM, gos: [{ cue: 1, at: 1000, dueFrom: 900 }], ring: rf([]), takenAt: TAKEN }),
    ).toThrow(/dueFrom/);
  });

  it('T22: holdInputsFor: a give-up after the flip is not this hold s', () => {
    const h = holdInputsFor({ cue: 1, at: 1000 }, 1170, 2000, [], [{ cue: 1, mono: 1400, lateness: 90 }]);
    expect(h.giveupLatenessMs).toBeUndefined();
    const g = holdInputsFor({ cue: 1, at: 1000 }, 1170, 2000, [], [{ cue: 1, mono: 1160, lateness: 10 }]);
    expect(g.giveupLatenessMs).toBe(10);
  });

  it('T23: counts a GO that passes only by subtraction, not one that passes raw', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [
        { cue: 1, at: 1000 },
        { cue: 2, at: 2000 },
      ],
      ring: rf([
        [1, 1185],
        [2, 2100],
      ]),
      holdsByIndex: new Map([
        [0, { giveupLatenessMs: 35 }],
        [1, { lagMs: 30 }],
      ]),
      takenAt: TAKEN,
    });
    expect(c.excused.map((g) => g.cue)).toEqual([1]);
    expect(c.lines[0]).toContain('1 excused by lag/timer');
  });

  it('T24: excusedVerdict fails the pictures arm buying holds with stalls', () => {
    const mk = (n: number) => ({ excused: Array.from({ length: n }) }) as never;
    expect(excusedVerdict(ARM, mk(5), mk(1)).ok).toBe(false);
    expect(excusedVerdict(ARM, mk(3), mk(1)).ok).toBe(true);
  });

  it('Q141: the scheduled wait is subtracted from a stand-in hold only', () => {
    const one = (what: 'standin' | 'picture') =>
      classifyLost({
        arm: ARM,
        gos: [{ cue: 1, at: 1000, gen: 1, schedMs: 10 }],
        ring: rf([[1, 1190, 1, what]]),
        takenAt: TAKEN,
      }).gos[0]!;
    expect(one('standin').cls).toBe('standin');
    expect(one('standin').hold!.effectiveMs).toBe(180);
    expect(one('picture').cls).toBe('late');
  });

  it('T27: the send time is printed and never changes a class', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [{ cue: 1, at: 1000, sentAt: 700 }],
      ring: rf([[1, 1100]]),
      takenAt: TAKEN,
    });
    expect(c.gos[0]!.cls).toBe('ok');
    expect(c.gos[0]!.fromSendMs).toBe(400);
    expect(c.gos[0]!.receiptDelayMs).toBe(300);
    expect(c.gos[0]!.line).toContain('sent 300.0 ms before its receipt (send to flip 400.0 ms)');
    expect(() =>
      classifyLost({ arm: ARM, gos: [{ cue: 1, at: 1000, sentAt: 1010 }], ring: rf([]), takenAt: TAKEN }),
    ).toThrow(/clock domain/);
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
      'arm L: S1 residue 2 (never drawn with pictures, drawn with ?picture=off): GO 0 cue 1 (superseded), GO 1 cue 2 (unseen); 0 stand-in only where off drew the slide',
    );
    expect(s.ok).toBe(true);
    // T26: a blocking cap (arms H and L) fails above it, at exactly the cap it passes.
    expect(s1Residue('arm L', on, off, { max: 1 }).ok).toBe(false);
    expect(s1Residue('arm L', on, off, { max: 2 }).ok).toBe(true);
    expect(s1Residue('arm L', on, off, { max: 1 }).line).toContain('(at most 1: FAIL)');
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

describe('standInReplaced (O22, arm L)', () => {
  /** A classification of synthetic GOs (only the fields the rule reads). */
  const cls = (gos: Partial<ClassifiedGo>[]): Classification => {
    const all = gos.map((g, index) => ({
      index,
      cue: index + 1,
      at: 0,
      successorAt: Infinity,
      cls: 'ok',
      ...g,
    }));
    return {
      gos: all,
      standin: all.filter((g) => g.cls === 'standin'),
    } as unknown as Classification;
  };
  const none = cls([]);

  it('fails a stand-in alone for 2000 ms while its cue is live, and one replaced later than that', () => {
    const on = cls([
      { at: 0, successorAt: 170, cls: 'standin' }, // superseded at +170: not live long enough to judge
      { at: 170, successorAt: 2500, cls: 'standin' }, // live 2330 ms on its stand-in
      { at: 2500, successorAt: 5000, cls: 'ok', replacedAt: 4600 }, // replaced at +2100
      { at: 5000, cls: 'ok', replacedAt: 6900 }, // replaced at +1900: ok
    ]);
    const v = standInReplaced('arm L', on, none, 2000, 9000);
    expect(v.failures).toEqual([
      'arm L: GO 1 cue 2: stand-in not replaced in 2000 ms while live',
      'arm L: GO 2 cue 3: stand-in replaced +2100.0 ms',
    ]);
    expect(v.line).toBe(
      'arm L: 2 GOs shown only by their stand-in (off: 0); stand-in replaced within 2000 ms while live: FAIL (2)',
    );
  });

  it("the window's last GO is judged up to the window's end", () => {
    const on = cls([{ at: 1000, cls: 'standin' }]);
    expect(standInReplaced('arm L', on, none, 2000, 2900).failures).toEqual([]);
    expect(standInReplaced('arm L', on, none, 2000, 3000).failures).toHaveLength(1);
  });
});

describe('standInPathMisses (O58, the forced stand-in window)', () => {
  const TAKEN = 20_000;
  const gos = [
    { cue: 1, at: 1000 },
    { cue: 2, at: 2000 },
    { cue: 3, at: 3000 },
  ];

  it('passes a window whose every GO showed its stand-in first, then the full slide', () => {
    const c = classifyLost({
      arm: ARM,
      gos,
      ring: ring((r) => {
        for (const g of gos) {
          r.flip(g.cue, g.at + 152, 0, 0, 'standin');
          r.flip(g.cue, g.at + 190, 0, 0, 'picture');
        }
      }),
      takenAt: TAKEN,
    });
    expect(standInPathMisses(ARM, c)).toEqual({ misses: [], heldFirst: 0 });
  });

  it('names every GO whose first flip was the picture or the fallback, or that never flipped', () => {
    const c = classifyLost({
      arm: ARM,
      gos,
      ring: ring((r) => {
        r.flip(1, 1152, 0, 0, 'standin');
        r.flip(2, 2040, 0, 0, 'fallback'); // the fallback won the race: the stand-in path did not run
        r.flip(2, 2160, 0, 0, 'standin');
      }),
      takenAt: TAKEN,
    });
    expect(standInPathMisses(ARM, c).misses).toEqual([
      'unit: GO 1 cue 2 did not take the stand-in path (first flip fallback +40.0 ms)',
      'unit: GO 2 cue 3 did not take the stand-in path (first flip none)',
    ]);
  });

  it('fails a window with no GO (nothing was tested)', () => {
    const c = classifyLost({ arm: ARM, gos: [], ring: ring(() => {}), takenAt: TAKEN });
    expect(standInPathMisses(ARM, c).misses).toEqual(['unit: no GO in the forced stand-in window']);
  });

  it('arm K: content held at the GO and shown before its give-up is allowed; anything else first is a miss', () => {
    const c = classifyLost({
      arm: ARM,
      gos: [...gos, { cue: 4, at: 4000 }, { cue: 5, at: 5000 }],
      ring: ring((r) => {
        r.flip(1, 1152, 0, 0, 'standin');
        r.flip(2, 2012, 0, 0, 'picture'); // held at the GO: shown at once, its give-up never fired
        r.flip(3, 3168, 0, 0, 'picture'); // shown at its give-up (+150) instead of the stand-in
        r.flip(4, 4002, 0, 0, 'other'); // LinkCore's slide, held at the GO (no fallback sent)
        r.flip(5, 5009, 0, 0, 'fallback'); // a fallback drawn for the GO won the race (the hold was off)
      }),
      takenAt: TAKEN,
    });
    const giveups = new Map([
      [0, 1150],
      [2, 3150],
    ]);
    const k = { giveupAt: (i: number) => giveups.get(i), fallbackSent: (i: number) => i !== 3 };
    expect(standInPathMisses(ARM, c, k)).toEqual({
      misses: [
        'unit: GO 2 cue 3 did not take the stand-in path (first flip picture +168.0 ms, at or after its give-up +150.0 ms)',
        'unit: GO 4 cue 5 did not take the stand-in path (first flip fallback +9.0 ms, a slide drawn for the GO)',
      ],
      heldFirst: 2,
    });
    // Without the facts (arm J) every GO that did not show its stand-in first is a miss.
    expect(standInPathMisses(ARM, c).misses).toHaveLength(4);
    // A window where every GO showed content held at the GO tested nothing.
    const pics = classifyLost({
      arm: ARM,
      gos: [gos[0]!],
      ring: ring((r) => r.flip(1, 1010, 0, 0, 'picture')),
      takenAt: TAKEN,
    });
    expect(
      standInPathMisses(ARM, pics, { giveupAt: () => undefined, fallbackSent: () => false }).misses,
    ).toEqual(['unit: every GO showed content held at the GO: no GO took the stand-in path']);
  });
});
