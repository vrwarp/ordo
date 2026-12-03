import { describe, expect, it } from 'vitest';
import {
  AA_MAX_RATE,
  aaRate,
  armEFigures,
  chooseArmERule,
  type EWindow,
  injectLateFlips,
  mannWhitneyGreater,
  normalUpper,
  POWER_MIN_RATE,
  powerRate,
  rankGate,
  rng,
} from './ranktest.ts';

/**
 * Arm E's rank test (Q102.a, Q103.a) on synthetic data: the test itself against exact enumeration, the Bonferroni
 * split, and the A/A (<= 5 %) and power (+0.7 late flips) checks. The synthetic windows model what round 7
 * measured: about 19 GOs a window, 0.98 late flips a window without pictures, flip delay two frames plus a few ms of
 * jitter, a late flip one frame more.
 */

const FRAME = 1000 / 60;

/** `n` synthetic no-picture windows (seeded). */
function offWindows(seed: number, n: number): EWindow[] {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return Array.from({ length: n }, () => ({
    gos: Array.from({ length: 19 }, () => {
      const late = r() < 0.98 / 19;
      return { delayMs: 2 * FRAME + 4 * gauss() + (late ? FRAME : 0), late };
    }),
  }));
}

/** The exact one-sided p by enumerating every split of the pooled values (a permutation test of U). */
function permutationP(x: number[], y: number[]): number {
  const all = [...x, ...y];
  const n1 = x.length;
  const u = (a: number[], b: number[]) => {
    let s = 0;
    for (const p of a) for (const q of b) s += p > q ? 1 : p === q ? 0.5 : 0;
    return s;
  };
  const observed = u(x, y);
  let hit = 0;
  let total = 0;
  const pick = (start: number, chosen: number[]) => {
    if (chosen.length === n1) {
      const a = chosen.map((i) => all[i]!);
      const b = all.filter((_, i) => !chosen.includes(i));
      total++;
      if (u(a, b) >= observed - 1e-9) hit++;
      return;
    }
    for (let i = start; i < all.length; i++) pick(i + 1, [...chosen, i]);
  };
  pick(0, []);
  return hit / total;
}

describe('mannWhitneyGreater', () => {
  it('is one-sided: three larger values out of six is p 1/20; the reverse is p 1', () => {
    expect(mannWhitneyGreater([4, 5, 6], [1, 2, 3])).toEqual({
      n1: 3,
      n2: 3,
      u: 9,
      p: 0.05,
      method: 'exact',
    });
    expect(mannWhitneyGreater([1, 2, 3], [4, 5, 6]).p).toBe(1);
  });

  it('the exact p equals a full permutation enumeration without ties', () => {
    const r = rng(7);
    for (let k = 0; k < 6; k++) {
      const x = Array.from({ length: 5 }, () => r() + 0.2);
      const y = Array.from({ length: 6 }, () => r());
      const mw = mannWhitneyGreater(x, y);
      expect(mw.method).toBe('exact');
      expect(mw.p).toBeCloseTo(permutationP(x, y), 10);
    }
  });

  it('with ties (arm E per-window counts), the exact p equals the permutation enumeration', () => {
    const cases: [number[], number[]][] = [
      [
        [2, 1, 3, 2, 2, 4, 1, 2, 3],
        [1, 0, 1, 2, 0, 1, 1, 2, 0],
      ],
      [
        [1, 2, 1, 3, 0, 2, 1, 2, 1],
        [0, 1, 0, 1, 1, 0, 2, 0, 1],
      ],
      [
        [1, 1, 1],
        [1, 1, 0, 1],
      ],
    ];
    for (const [x, y] of cases) {
      const mw = mannWhitneyGreater(x, y);
      expect(mw.method).toBe('exact');
      expect(mw.p).toBeCloseTo(permutationP(x, y), 10);
    }
  });

  it('above EXACT_MAX_PAIRS (the per-GO figure) the tie-corrected normal p is within 15 % of the exact one', () => {
    // Delays in whole ms over a narrow spread: heavy ties, as real flip delays have.
    for (const [seed, spread, shift] of [
      [5, 2, 0],
      [5, 2, 0.3],
      [6, 6, 0.6],
      [7, 2, 0.3],
    ] as const) {
      const r = rng(seed);
      const x = Array.from({ length: 80 }, () => Math.round(33 + spread * r() + shift));
      const y = Array.from({ length: 80 }, () => Math.round(33 + spread * r()));
      const normal = mannWhitneyGreater(x, y);
      const exact = mannWhitneyGreater(x, y, { exact: true });
      expect([normal.method, exact.method]).toEqual(['normal', 'exact']);
      expect(Math.abs(normal.p - exact.p), `seed ${seed}: ${normal.p} vs ${exact.p}`).toBeLessThan(
        0.15 * exact.p,
      );
    }
  });

  it('every value tied is no evidence at all (p 1); an empty side too', () => {
    expect(mannWhitneyGreater([1, 1, 1], [1, 1, 1]).p).toBe(1);
    expect(mannWhitneyGreater([], [1]).p).toBe(1);
  });

  it('the normal tail matches known values', () => {
    expect(normalUpper(0)).toBeCloseTo(0.5, 7);
    expect(normalUpper(2.326348)).toBeCloseTo(0.01, 6);
    expect(normalUpper(-1.644854)).toBeCloseTo(0.95, 6);
  });
});

describe('rankGate (Q102.a)', () => {
  it('splits the 1 % family alpha over the figures (Bonferroni)', () => {
    const f = { name: 'f', pictures: [1, 2], off: [1, 2] };
    expect(rankGate([f]).alphaEach).toBe(0.01);
    expect(rankGate([f, f, f, f]).alphaEach).toBe(0.0025);
  });

  it('alarms when one figure is below its share, and prints each figure', () => {
    const big = Array.from({ length: 15 }, (_, i) => 100 + i);
    const small = Array.from({ length: 15 }, (_, i) => i);
    const g = rankGate([
      { name: 'late flips per window', pictures: big, off: small },
      { name: 'p95 flip delay per window', pictures: small, off: big },
    ]);
    expect(g.alarm).toBe(true);
    expect(g.results.map((r) => r.alarm)).toEqual([true, false]);
    expect(g.lines[0]).toBe(
      'rank test (Q102.a, one-sided Mann-Whitney, family alpha 0.01, 0.00500 each): ALARM',
    );
    expect(g.lines[1]).toMatch(/^ {2}late flips per window: U 225 of 225 \(n 15\/15\), p .* exact ALARM$/);
  });
});

describe('arm E figures and the injected cost', () => {
  it('per window: late flips and p95; per GO: every delay pooled', () => {
    const w: EWindow = {
      gos: [
        { delayMs: 30, late: false },
        { delayMs: 50, late: true },
      ],
    };
    expect(
      armEFigures([w], [w, w], 'per-window').map((f) => [f.name, f.pictures.length, f.off.length]),
    ).toEqual([
      ['late flips per window', 1, 2],
      ['p95 flip delay per window', 1, 2],
    ]);
    expect(armEFigures([w], [w, w], 'per-go')[0]!.off).toEqual([30, 50, 30, 50]);
  });

  it('injects 0.7 late flips a window on average, each an on-time GO one frame later', () => {
    const r = rng(3);
    const off = offWindows(11, 2000);
    let added = 0;
    for (const w of off) {
      const inj = injectLateFlips(w, 0.7, FRAME, r);
      const before = w.gos.filter((g) => g.late).length;
      added += inj.gos.filter((g) => g.late).length - before;
      for (let i = 0; i < w.gos.length; i++) {
        const d = inj.gos[i]!.delayMs - w.gos[i]!.delayMs;
        expect(d === 0 || (Math.abs(d - FRAME) < 1e-9 && !w.gos[i]!.late)).toBe(true);
      }
    }
    expect(added / off.length).toBeGreaterThan(0.66);
    expect(added / off.length).toBeLessThan(0.74);
  });
});

describe('A/A and power checks (Q102.a, Q103.a) on synthetic windows, 15 a side', () => {
  const off = offWindows(1, 400);
  const runs = 400;

  it.each(['per-window', 'per-go'] as const)('A/A: the %s family false-alarm rate is at most 5 %', (mode) => {
    const aa = aaRate(off, { runs, perSide: 15, mode, seed: 2 });
    console.log(`A/A ${mode}: ${aa.alarms}/${aa.runs} = ${(100 * aa.rate).toFixed(1)} %`);
    expect(aa.rate).toBeLessThanOrEqual(AA_MAX_RATE);
  });

  it.each(['per-window', 'per-go'] as const)(
    'power: a gross regression (+3 late flips) is caught (%s)',
    (mode) => {
      const p = powerRate(off, { runs: 200, perSide: 15, mode, seed: 3, extra: 3, frameMs: FRAME });
      console.log(`power +3 late flips ${mode}: ${(100 * p.rate).toFixed(1)} %`);
      expect(p.rate).toBeGreaterThanOrEqual(POWER_MIN_RATE);
    },
  );

  it('power at the measured +0.7 late flips is printed, and Q103.a picks the rule from the per-GO checks', () => {
    const perWindow = powerRate(off, {
      runs,
      perSide: 15,
      mode: 'per-window',
      seed: 3,
      extra: 0.7,
      frameMs: FRAME,
    });
    const perGo = {
      aa: aaRate(off, { runs, perSide: 15, mode: 'per-go', seed: 2 }),
      power: powerRate(off, { runs, perSide: 15, mode: 'per-go', seed: 3, extra: 0.7, frameMs: FRAME }),
    };
    const choice = chooseArmERule(perGo);
    console.log(`power +0.7 late flips per-window: ${(100 * perWindow.rate).toFixed(1)} %`);
    console.log(choice.line);
    // Round 7 measured too little power at 15 windows a side (Q103); this model reproduces it for both figures, so
    // Q103.a falls back to the per-window test as a gross-regression gate. The arm decides on its real windows.
    expect(perWindow.rate).toBeLessThan(POWER_MIN_RATE);
    expect(choice.rule).toBe(
      perGo.power.rate >= POWER_MIN_RATE && perGo.aa.rate <= AA_MAX_RATE ? 'per-go' : 'per-window-gross',
    );
    expect(choice.rule).toBe('per-window-gross');
  });

  it('chooseArmERule keeps the per-GO rule only with A/A <= 5 % and power >= 80 %', () => {
    const c = (alarms: number) => ({ runs: 100, alarms, rate: alarms / 100 });
    expect(chooseArmERule({ aa: c(5), power: c(80) }).rule).toBe('per-go');
    expect(chooseArmERule({ aa: c(6), power: c(95) }).rule).toBe('per-window-gross');
    expect(chooseArmERule({ aa: c(1), power: c(79) }).rule).toBe('per-window-gross');
    expect(chooseArmERule({ aa: c(1), power: c(90) }).line).toBe(
      'arm E rule (Q103.a): per-GO A/A 1.0 % (1/100) (<= 5 %), power 90.0 % (90/100) (>= 80 %): per-GO rank test',
    );
  });
});
