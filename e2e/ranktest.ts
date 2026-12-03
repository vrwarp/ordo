/**
 * B1 "Pictures on": arm E's rank test (owner decisions Q102.a, Q103.a; Q105.b makes arm E non-blocking at 1080 with
 * an E4k FYI arm, so this is built and PRINTED with its checks and does not gate). Pure functions, unit-tested on
 * synthetic data in ranktest.test.ts; the arm feeds it real windows.
 *
 * Q102.a: each figure is judged by a ONE-SIDED Mann-Whitney U test (exact, or with a tie correction; alternative:
 * the pictures windows are stochastically LARGER than the no-picture windows), with a Bonferroni split so all the
 * figures of one run together have at most a 1 % false-alarm rate (alpha = 0.01 / number of figures), over about 15
 * windows a side. Before use: an A/A check (both sides without pictures) must show a family false-alarm rate of 5 %
 * or less, and a power check must catch the measured cost (+0.7 late flips per window of about 19 GOs).
 * Q103.a: judge EVERY GO's flip delay (pooled, about 285 a side) by the same test, with its own A/A and power
 * checks; if it still lacks power, fall back to the per-window test as a gate for big regressions only.
 *
 * Figures (Q102 text, reconstructed where the arm's source was lost): per window, the late flips and the p95 flip
 * delay; per GO, the flip delay. `armEFigures` builds them; `aaRate` and `powerRate` resample real (or synthetic)
 * no-picture windows; `chooseArmERule` applies Q103.a. The 80 % power target is the one the Q103 question named.
 */
import { quantile } from './flipring.ts';

/** One GO of an arm E window: its flip delay (ms) and whether it missed its flip frame (a late flip). */
export type EGo = { delayMs: number; late: boolean };
export type EWindow = { gos: EGo[] };

export type MannWhitney = {
  n1: number;
  n2: number;
  /** U of the first sample: pairs where it is larger, ties counted one half. */
  u: number;
  /** One-sided p: the chance of a U this large or larger when both come from one distribution. */
  p: number;
  method: 'exact' | 'normal';
};

/**
 * The exact one-sided p, P(U >= u), of the permutation distribution of U given the tie groups (`groups`: the sizes of
 * the runs of equal values in sorted order). A dynamic program over the groups in increasing order: choosing k of a
 * group of t for the first sample adds k x (second-sample values below) + k x (t - k) / 2 to U, in C(t, k) ways.
 * Exact with and without ties.
 */
function exactUpper(n1: number, n2: number, groups: readonly number[], u: number): number {
  const width = 2 * n1 * n2 + 1; // U is a multiple of one half: index by 2U
  let dp: (Float64Array | undefined)[] = [new Float64Array(width)];
  dp[0]![0] = 1;
  let seen = 0;
  for (const t of groups) {
    const next: (Float64Array | undefined)[] = [];
    const choose = [1];
    for (let k = 1; k <= t; k++) choose.push((choose[k - 1]! * (t - k + 1)) / k);
    for (let a = 0; a < dp.length; a++) {
      const row = dp[a];
      if (!row) continue;
      const below = seen - a; // second-sample values below this group
      for (let k = 0; k <= t && a + k <= n1; k++) {
        if (t - k > n2 - below) continue;
        const add = 2 * k * below + k * (t - k);
        const c = choose[k]!;
        let out = next[a + k];
        if (!out) {
          out = new Float64Array(width);
          next[a + k] = out;
        }
        for (let v = 0; v + add < width; v++) if (row[v]) out[v + add]! += row[v]! * c;
      }
    }
    dp = next;
    seen += t;
  }
  const dist = dp[n1];
  if (!dist) return 1;
  let total = 0;
  let tail = 0;
  const from = Math.round(2 * u);
  for (let v = 0; v < width; v++) {
    total += dist[v]!;
    if (v >= from) tail += dist[v]!;
  }
  return Math.min(1, tail / total);
}

/** The standard normal upper tail, 1 - Phi(z) (erfc by a rational approximation, absolute error under 1.2e-7). */
export function normalUpper(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * x);
  const erfc =
    t *
    Math.exp(
      -x * x -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return z >= 0 ? erfc / 2 : 1 - erfc / 2;
}

/** Samples up to this many pairs get the exact p (ties included); larger ones the normal approximation. */
export const EXACT_MAX_PAIRS = 2500;

/**
 * One-sided Mann-Whitney U: is `x` stochastically LARGER than `y`? Exact (the permutation distribution given the
 * ties) up to EXACT_MAX_PAIRS pairs, so arm E's tied per-window counts get an exact p; larger samples (the per-GO
 * figure) the normal approximation with the tie correction of the variance and a continuity correction of one half.
 * `exact: true` forces the exact p at any size (tests, and a check of the approximation on real data).
 */
export function mannWhitneyGreater(
  x: readonly number[],
  y: readonly number[],
  opts: { exact?: boolean } = {},
): MannWhitney {
  const n1 = x.length;
  const n2 = y.length;
  if (!n1 || !n2) return { n1, n2, u: 0, p: 1, method: 'exact' };
  const all = [...x.map((v) => ({ v, s: 0 })), ...y.map((v) => ({ v, s: 1 }))].sort((a, b) => a.v - b.v);
  const N = n1 + n2;
  let rankSumX = 0;
  let tieTerm = 0;
  const groups: number[] = [];
  for (let i = 0; i < N; ) {
    let j = i;
    while (j + 1 < N && all[j + 1]!.v === all[i]!.v) j++;
    const t = j - i + 1;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k]!.s === 0) rankSumX += rank;
    if (t > 1) tieTerm += t ** 3 - t;
    groups.push(t);
    i = j + 1;
  }
  const u = rankSumX - (n1 * (n1 + 1)) / 2;
  if (opts.exact || n1 * n2 <= EXACT_MAX_PAIRS) {
    return { n1, n2, u, p: exactUpper(n1, n2, groups, u), method: 'exact' };
  }
  const mean = (n1 * n2) / 2;
  const variance = ((n1 * n2) / 12) * (N + 1 - tieTerm / (N * (N - 1)));
  if (variance <= 0) return { n1, n2, u, p: 1, method: 'normal' };
  const z = (u - mean - 0.5) / Math.sqrt(variance);
  return { n1, n2, u, p: normalUpper(z), method: 'normal' };
}

/** One figure of a run: its name and its values with pictures and without. */
export type Figure = { name: string; pictures: readonly number[]; off: readonly number[] };

export type RankGate = {
  /** Any figure's p below its share of the family alpha. */
  alarm: boolean;
  familyAlpha: number;
  alphaEach: number;
  results: (MannWhitney & { name: string; alarm: boolean })[];
  lines: string[];
};

/** The rank test of one run (Q102.a): every figure one-sided, Bonferroni-split so the family alpha is `familyAlpha`. */
export function rankGate(figures: readonly Figure[], familyAlpha = 0.01): RankGate {
  const alphaEach = familyAlpha / Math.max(1, figures.length);
  const results = figures.map((f) => {
    const r = mannWhitneyGreater(f.pictures, f.off);
    return { ...r, name: f.name, alarm: r.p < alphaEach };
  });
  const alarm = results.some((r) => r.alarm);
  const lines = [
    `rank test (Q102.a, one-sided Mann-Whitney, family alpha ${familyAlpha}, ${alphaEach.toPrecision(3)} each): ` +
      (alarm ? 'ALARM' : 'no alarm'),
    ...results.map(
      (r) =>
        `  ${r.name}: U ${r.u} of ${r.n1 * r.n2} (n ${r.n1}/${r.n2}), p ${r.p.toPrecision(3)} ${r.method}${r.alarm ? ' ALARM' : ''}`,
    ),
  ];
  return { alarm, familyAlpha, alphaEach, results, lines };
}

export type RuleMode = 'per-window' | 'per-go';

/**
 * Arm E's figures. 'per-window' (Q102.a): late flips per window and the p95 flip delay per window. 'per-go'
 * (Q103.a): every GO's flip delay, pooled over the windows of each side.
 */
export function armEFigures(pictures: readonly EWindow[], off: readonly EWindow[], mode: RuleMode): Figure[] {
  if (mode === 'per-go') {
    const pool = (ws: readonly EWindow[]) => ws.flatMap((w) => w.gos.map((g) => g.delayMs));
    return [{ name: 'flip delay per GO', pictures: pool(pictures), off: pool(off) }];
  }
  const late = (ws: readonly EWindow[]) => ws.map((w) => w.gos.filter((g) => g.late).length);
  const p95 = (ws: readonly EWindow[]) =>
    ws.map((w) =>
      quantile(
        w.gos.map((g) => g.delayMs),
        0.95,
      ),
    );
  return [
    { name: 'late flips per window', pictures: late(pictures), off: late(off) },
    { name: 'p95 flip delay per window', pictures: p95(pictures), off: p95(off) },
  ];
}

/** A seeded uniform [0, 1) generator (mulberry32), so a calibration is repeatable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The measured cost injected into a window (the power check's mutation): on average `extra` more late flips (0.7 per
 * window, Q102): floor(extra) GOs, plus one more with chance frac(extra), each a GO that was on time, now missing its
 * flip frame (delay + `frameMs`, late).
 */
export function injectLateFlips(w: EWindow, extra: number, frameMs: number, rand: () => number): EWindow {
  const gos = w.gos.map((g) => ({ ...g }));
  let k = Math.floor(extra) + (rand() < extra - Math.floor(extra) ? 1 : 0);
  const onTime = gos.map((g, i) => (g.late ? -1 : i)).filter((i) => i >= 0);
  while (k-- > 0 && onTime.length) {
    const i = onTime.splice(Math.floor(rand() * onTime.length), 1)[0]!;
    gos[i] = { delayMs: gos[i]!.delayMs + frameMs, late: true };
  }
  return { gos };
}

/** `n` windows drawn from `pool` with replacement. */
function draw(pool: readonly EWindow[], n: number, rand: () => number): EWindow[] {
  return Array.from({ length: n }, () => pool[Math.floor(rand() * pool.length)]!);
}

export type Calibration = { runs: number; alarms: number; rate: number };

/**
 * The A/A false-alarm rate (Q102.a, Q103.a): `runs` resampled runs of `perSide` windows a side, BOTH drawn from the
 * no-picture windows; the share that alarms. Must be at most 5 %.
 */
export function aaRate(
  off: readonly EWindow[],
  opts: { runs: number; perSide: number; mode: RuleMode; seed: number; familyAlpha?: number },
): Calibration {
  const rand = rng(opts.seed);
  let alarms = 0;
  for (let i = 0; i < opts.runs; i++) {
    const a = draw(off, opts.perSide, rand);
    const b = draw(off, opts.perSide, rand);
    if (rankGate(armEFigures(a, b, opts.mode), opts.familyAlpha).alarm) alarms++;
  }
  return { runs: opts.runs, alarms, rate: alarms / opts.runs };
}

/**
 * The power (Q102.a, Q103.a): `runs` resampled runs where the pictures side is no-picture windows with `extra` late
 * flips injected per window (`injectLateFlips`); the share that alarms. Q103's target is 80 %.
 */
export function powerRate(
  off: readonly EWindow[],
  opts: {
    runs: number;
    perSide: number;
    mode: RuleMode;
    seed: number;
    extra: number;
    frameMs: number;
    familyAlpha?: number;
  },
): Calibration {
  const rand = rng(opts.seed);
  let alarms = 0;
  for (let i = 0; i < opts.runs; i++) {
    const a = draw(off, opts.perSide, rand).map((w) => injectLateFlips(w, opts.extra, opts.frameMs, rand));
    const b = draw(off, opts.perSide, rand);
    if (rankGate(armEFigures(a, b, opts.mode), opts.familyAlpha).alarm) alarms++;
  }
  return { runs: opts.runs, alarms, rate: alarms / opts.runs };
}

/** The A/A limit (Q102.a) and the power target (Q103) the calibration is held to. */
export const AA_MAX_RATE = 0.05;
export const POWER_MIN_RATE = 0.8;

/**
 * Q103.a: the per-GO rule is used when its A/A rate is at most 5 % and its power at least 80 %; otherwise the
 * per-window test stays as a gate for big regressions only (fallback (a)), and the measured cost goes to the venue-PC
 * conformance follow-up. Printed either way (arm E does not gate, Q105.b).
 */
export function chooseArmERule(perGo: { aa: Calibration; power: Calibration }): {
  rule: 'per-go' | 'per-window-gross';
  line: string;
} {
  const ok = perGo.aa.rate <= AA_MAX_RATE && perGo.power.rate >= POWER_MIN_RATE;
  const pct = (c: Calibration) => `${(100 * c.rate).toFixed(1)} % (${c.alarms}/${c.runs})`;
  return {
    rule: ok ? 'per-go' : 'per-window-gross',
    line:
      `arm E rule (Q103.a): per-GO A/A ${pct(perGo.aa)} (<= ${100 * AA_MAX_RATE} %), power ${pct(perGo.power)} ` +
      `(>= ${100 * POWER_MIN_RATE} %): ${ok ? 'per-GO rank test' : 'per-window test as a gross-regression gate (fallback a)'}`,
  };
}
