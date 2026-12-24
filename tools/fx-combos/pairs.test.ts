import { describe, expect, it } from 'vitest';
import { allowedPair, FACTOR_NAMES, FACTORS } from './factors.ts';
import { allPairs } from './pairs.ts';

/** The harness's generator (spec-fx H1): every allowed pair covered, every case allowed, deterministic. */
describe('allPairs', () => {
  const cases = allPairs(FACTORS, allowedPair as never);

  it('covers every pair of allowed levels of two factors', () => {
    const seen = new Set(
      cases.flatMap((c) =>
        FACTOR_NAMES.flatMap((a, i) => FACTOR_NAMES.slice(i + 1).map((b) => `${a}=${c[a]}|${b}=${c[b]}`)),
      ),
    );
    let pairs = 0;
    for (const [i, a] of FACTOR_NAMES.entries())
      for (const b of FACTOR_NAMES.slice(i + 1))
        for (const av of FACTORS[a])
          for (const bv of FACTORS[b])
            if (allowedPair(a, av, b, bv)) {
              pairs++;
              expect(seen.has(`${a}=${av}|${b}=${bv}`), `${a}=${av} with ${b}=${bv}`).toBe(true);
            }
    expect(pairs).toBeGreaterThan(300);
  });

  it('generates only allowed cases, each with every factor', () => {
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      expect(Object.keys(c)).toEqual(FACTOR_NAMES);
      for (const [i, a] of FACTOR_NAMES.entries())
        for (const b of FACTOR_NAMES.slice(i + 1)) expect(allowedPair(a, c[a]!, b, c[b]!)).toBe(true);
    }
  });

  it('is deterministic and small (about 40-60 cases)', () => {
    expect(allPairs(FACTORS, allowedPair as never)).toEqual(cases);
    expect(cases.length).toBeLessThanOrEqual(60);
  });

  it('a constraint that forbids every level of a factor is an error, not a silent gap', () => {
    expect(() =>
      allPairs({ a: ['x'], b: ['y'], c: ['z'] }, (a, _av, b) => !(a === 'a' && b === 'c')),
    ).toThrow();
  });
});
