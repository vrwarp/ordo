/**
 * Greedy all-pairs (pairwise) case generation for the combination harness (spec-fx H1): every pair of levels of two
 * factors that `allowed` admits appears in at least one case, and every case is allowed (all its pairs). Deterministic:
 * a fixed order, no randomness. Each case starts from the first uncovered pair; the other factors are filled one at a
 * time with the level that covers most uncovered pairs against those set so far (ties: the first level).
 */
export type Allowed = (a: string, av: string, b: string, bv: string) => boolean;

export function allPairs(
  factors: Readonly<Record<string, readonly string[]>>,
  allowed: Allowed = () => true,
): Record<string, string>[] {
  const names = Object.keys(factors);
  const key = (a: string, av: string, b: string, bv: string) => `${a}=${av}|${b}=${bv}`;
  const uncovered = new Set<string>();
  const firsts: [string, string, string, string][] = [];
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) {
      const a = names[i]!;
      const b = names[j]!;
      for (const av of factors[a]!)
        for (const bv of factors[b]!)
          if (allowed(a, av, b, bv)) {
            uncovered.add(key(a, av, b, bv));
            firsts.push([a, av, b, bv]);
          }
    }
  const cover = (c: Record<string, string>) => {
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++)
        uncovered.delete(key(names[i]!, c[names[i]!]!, names[j]!, c[names[j]!]!));
  };
  const cases: Record<string, string>[] = [];
  for (const [a, av, b, bv] of firsts) {
    if (!uncovered.has(key(a, av, b, bv))) continue;
    const c: Record<string, string> = { [a]: av, [b]: bv };
    for (const f of names) {
      if (f in c) continue;
      let best: string | undefined;
      let bestGain = -1;
      for (const v of factors[f]!) {
        let ok = true;
        let gain = 0;
        for (const [g, gv] of Object.entries(c)) {
          // Factor order, as the pairs were listed: `allowed` is asked about a pair one way only.
          const first = names.indexOf(f) < names.indexOf(g);
          const pair: [string, string, string, string] = first ? [f, v, g, gv] : [g, gv, f, v];
          if (!allowed(...pair)) {
            ok = false;
            break;
          }
          if (uncovered.has(key(...pair))) gain++;
        }
        if (ok && gain > bestGain) {
          best = v;
          bestGain = gain;
        }
      }
      if (best === undefined) throw new Error(`no allowed level of ${f} for ${JSON.stringify(c)}`);
      c[f] = best;
    }
    const ordered = Object.fromEntries(names.map((n) => [n, c[n]!]));
    cover(ordered);
    cases.push(ordered);
  }
  return cases;
}
