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
export type EGo = { delayMs: number; late: boolean; censored?: true };
/**
 * A GO as the arm measured it: `delayMs` null when it never flipped inside its window (undrawn); `openMs` how long it
 * was open (GO to the window's end), when known. An arm builds its windows from the GOs it SENT (its driver's log),
 * joined to flips by GO number, never from the flips it saw: an undrawn GO dropped makes the pictures side look
 * faster (survivor bias, guidance 3 C8, 74).
 */
export type RawGo = { delayMs: number | null; late: boolean; openMs?: number };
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
  if (!n1 || !n2) throw new Error(`mannWhitneyGreater: an empty side (n ${n1}/${n2}); no test is possible`);
  for (const [i, v] of [...x, ...y].entries())
    if (!Number.isFinite(v)) throw new Error(`mannWhitneyGreater: value ${i} is ${v}`);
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
  results: (MannWhitney & { name: string; alarm: boolean; pMin: number; canAlarm: boolean })[];
  /** Figures whose smallest attainable p is not below their alpha: they cannot alarm on this data. */
  blind: string[];
  lines: string[];
};

/**
 * The smallest p this data's tie structure can give: the p of the most extreme split (the n1 largest pooled values on
 * the first side), by the same method as the test. With 5 a side and no ties it is 1/252; ties raise it.
 */
export function minAttainableP(x: readonly number[], y: readonly number[]): number {
  const s = [...x, ...y].sort((a, b) => b - a);
  return mannWhitneyGreater(s.slice(0, x.length), s.slice(x.length)).p;
}

/** The rank test of one run (Q102.a): every figure one-sided, Bonferroni-split so the family alpha is `familyAlpha`. */
export function rankGate(figures: readonly Figure[], familyAlpha = 0.01): RankGate {
  if (!figures.length) throw new Error('rank test: no figures (no figure is not "no alarm")');
  const alphaEach = familyAlpha / figures.length;
  const results = figures.map((f) => {
    let r: MannWhitney;
    let pMin: number;
    try {
      r = mannWhitneyGreater(f.pictures, f.off);
      pMin = minAttainableP(f.pictures, f.off);
    } catch (e) {
      throw new Error(`rank test, figure "${f.name}": ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ...r, name: f.name, alarm: r.p < alphaEach, pMin, canAlarm: pMin < alphaEach };
  });
  const alarm = results.some((r) => r.alarm);
  const blind = results.filter((r) => !r.canAlarm).map((r) => r.name);
  const verdict = alarm
    ? `ALARM${blind.length ? ` (BLIND for: ${blind.join(', ')})` : ''}`
    : blind.length === results.length
      ? 'NO TEST (no figure can alarm)'
      : blind.length
        ? `no alarm (BLIND for: ${blind.join(', ')})`
        : 'no alarm';
  const lines = [
    `rank test (Q102.a, one-sided Mann-Whitney, family alpha ${familyAlpha}, ${alphaEach.toPrecision(3)} each): ${verdict}`,
    ...results.map(
      (r) =>
        `  ${r.name}: U ${r.u} of ${r.n1 * r.n2} (n ${r.n1}/${r.n2}), p ${r.p.toPrecision(3)} ${r.method}, ` +
        `smallest attainable ${r.pMin.toPrecision(3)}${r.canAlarm ? '' : `: CANNOT alarm at ${alphaEach.toPrecision(3)}`}` +
        `${r.alarm ? ' ALARM' : ''}`,
    ),
  ];
  return { alarm, familyAlpha, alphaEach, results, blind, lines };
}

export type RuleMode = 'per-window' | 'per-go';

/**
 * Arm E's figures. 'per-window' (Q102.a): late flips per window and the p95 flip delay per window. 'per-go'
 * (Q103.a): every GO's flip delay, pooled over the windows of each side.
 */
export function armEFigures(pictures: readonly EWindow[], off: readonly EWindow[], mode: RuleMode): Figure[] {
  // Interleaved windows only (arm E, Q98.a); arm H's sequential sides have their own helper (guidance 18, 74).
  if (!pictures.length || !off.length)
    throw new Error(`arm E: no windows on a side (pictures ${pictures.length}, off ${off.length})`);
  for (const [side, ws] of [
    ['pictures', pictures],
    ['off', off],
  ] as const)
    ws.forEach((w, i) => {
      if (!w.gos.length) throw new Error(`arm E window ${i} (${side}) has no GOs`);
    });
  if (mode === 'per-go') {
    // Right-censored GOs (never drawn) tie at the top rank on both sides: their window-local value is only a lower
    // bound and could rank below a slow drawn GO of another window.
    const all = [...pictures, ...off].flatMap((w) => w.gos);
    const top = Math.max(...all.map((g) => g.delayMs)) + 1000 / 60;
    const pool = (ws: readonly EWindow[]) =>
      ws.flatMap((w) => w.gos.map((g) => (g.censored ? top : g.delayMs)));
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

/**
 * Builds a window from the GOs SENT: a drawn GO keeps its delay; an undrawn one (delayMs null) gets a censored delay,
 * a LOWER bound: the largest of the window's drawn delays and the GO's own open time (when known), plus one frame,
 * and counts as late (so a window's p95 is a lower bound too). Throws on a window with no GOs, and on a window with
 * no drawn GO and no `openMs`.
 */
export function censorWindow(gos: readonly RawGo[], frameMs: number): EWindow {
  if (!gos.length) throw new Error('censorWindow: a window with no GOs');
  const drawn = gos.filter((g) => g.delayMs !== null).map((g) => g.delayMs as number);
  const maxDrawn = drawn.length ? Math.max(...drawn) : Number.NEGATIVE_INFINITY;
  return {
    gos: gos.map((g, i) => {
      if (g.delayMs !== null) return { delayMs: g.delayMs, late: g.late };
      const base = Math.max(maxDrawn, g.openMs ?? Number.NEGATIVE_INFINITY);
      if (!Number.isFinite(base))
        throw new Error(`censorWindow: GO ${i} never drew and the window has no drawn GO and no openMs`);
      return { delayMs: base + frameMs, late: true, censored: true as const };
    }),
  };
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
  if (!pool.length) throw new Error('resampling from no windows');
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
  if (!(opts.runs > 0)) throw new Error(`aaRate: runs ${opts.runs}`);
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
  if (!(opts.runs > 0)) throw new Error(`powerRate: runs ${opts.runs}`);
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
export function chooseArmERule(perGo: { aa: Calibration; power: Calibration; realAa?: Calibration }): {
  rule: 'per-go' | 'per-window-gross';
  line: string;
} {
  for (const c of [perGo.aa, perGo.power, ...(perGo.realAa ? [perGo.realAa] : [])])
    if (!Number.isFinite(c.rate))
      throw new Error(`chooseArmERule: a rate is ${c.rate} (${c.alarms}/${c.runs})`);
  const ok =
    perGo.aa.rate <= AA_MAX_RATE &&
    perGo.power.rate >= POWER_MIN_RATE &&
    (perGo.realAa === undefined || perGo.realAa.alarms === 0);
  const pct = (c: Calibration) => `${(100 * c.rate).toFixed(1)} % (${c.alarms}/${c.runs})`;
  return {
    rule: ok ? 'per-go' : 'per-window-gross',
    line:
      `arm E rule (Q103.a): per-GO resampled A/A ${pct(perGo.aa)} (<= ${100 * AA_MAX_RATE} %)` +
      `${perGo.realAa ? `, real A/A ${pct(perGo.realAa)} (0 alarms required)` : ', real A/A not run'}, ` +
      `power ${pct(perGo.power)} (>= ${100 * POWER_MIN_RATE} %): ` +
      `${ok ? 'per-GO rank test' : 'per-window test as a gross-regression gate (fallback a)'}`,
  };
}

/**
 * Splits windows measured in time order A, B, A, B, ... (or B first) into the two sides. Throws unless the sides
 * differ by at most one window and there are at least 2 a side.
 */
export function splitInterleaved(
  ws: readonly EWindow[],
  first: 'a' | 'b' = 'a',
): { a: EWindow[]; b: EWindow[] } {
  const even = ws.filter((_, i) => i % 2 === 0);
  const odd = ws.filter((_, i) => i % 2 === 1);
  const [a, b] = first === 'a' ? [even, odd] : [odd, even];
  if (a.length < 2 || b.length < 2 || Math.abs(a.length - b.length) > 1)
    throw new Error(`splitInterleaved: sides of ${a.length} and ${b.length} windows`);
  return { a, b };
}

/** P(X >= k) for X ~ Binomial(n, p). */
function binomUpperTail(n: number, k: number, p: number): number {
  let sum = 0;
  let term = (1 - p) ** n; // P(X = 0)
  for (let i = 0; i <= n; i++) {
    if (i >= k) sum += term;
    term = (term * (n - i) * p) / ((i + 1) * (1 - p));
  }
  return sum;
}

/**
 * The exact one-sided Clopper-Pearson 95 % upper bound of a rate seen as `alarms` of `runs`: for 0 alarms
 * 1 - 0.05^(1/runs) (1 run: 0.95; 30: 0.095; 59: 0.0495).
 */
export function upper95(alarms: number, runs: number): number {
  if (!(runs > 0) || alarms < 0 || alarms > runs) throw new Error(`upper95: ${alarms} of ${runs}`);
  if (alarms === runs) return 1;
  if (alarms === 0) return 1 - 0.05 ** (1 / runs);
  let lo = alarms / runs;
  let hi = 1;
  // P(X <= alarms | p) = 0.05 at the bound: the lower tail falls as p rises.
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (1 - binomUpperTail(runs, alarms + 1, mid) > 0.05) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * A REAL A/A (Q102.a, guidance 74): runs where BOTH sides were measured without pictures, in the slots and order of
 * the real arm (side `a` the slots pictures would have), each judged by the same rank test. One run shows nothing but a
 * gross fault; the line says what the run count can show.
 */
export function realAa(
  runs: readonly { a: readonly EWindow[]; b: readonly EWindow[] }[],
  opts: { mode: RuleMode; familyAlpha?: number },
): Calibration & { upper95: number; lines: string[] } {
  if (!runs.length) throw new Error('realAa: no runs');
  const alarmed: string[] = [];
  runs.forEach((r, i) => {
    const g = rankGate(armEFigures(r.a, r.b, opts.mode), opts.familyAlpha);
    if (g.alarm)
      alarmed.push(
        `  real A/A run ${i}: ALARM on ${g.results
          .filter((x) => x.alarm)
          .map((x) => x.name)
          .join(', ')}`,
      );
  });
  const alarms = alarmed.length;
  const up = upper95(alarms, runs.length);
  const sides = runs[0] ? `${runs[0].a.length}/${runs[0].b.length}` : '?';
  const lines = [
    `real A/A (off vs off, interleaved, ${sides} windows, ${opts.mode}): ${alarms} alarms in ${runs.length} runs; ` +
      `with 95 % confidence the rate is at most ${(100 * up).toFixed(1)} %`,
    ...(up > AA_MAX_RATE
      ? [`  this does NOT show the <= ${100 * AA_MAX_RATE} % of Q102.a (59 clean runs would)`]
      : []),
    ...alarmed,
  ];
  return { runs: runs.length, alarms, rate: alarms / runs.length, upper95: up, lines };
}
