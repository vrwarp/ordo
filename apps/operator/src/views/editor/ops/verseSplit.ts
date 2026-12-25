import type { TextObject } from '@ordo/domain';

/*
 * Where a passage breaks over slides (design/33 §7): between verses, the words shared evenly, a slide ending on a
 * finished sentence where that costs little; or by paragraph. Pure: widths come from `measure`.
 */

export type Measure = (text: string) => number;
export type SplitBy = 'words' | 'paragraphs';

/** How far words may go down in size before another slide is due, and when fewer slides are asked for. */
export const FULL = 0.92;
export const SMALL = 0.68;
/** Under this share of the box's size the words are not put in it. */
export const TIGHT = 0.6;
const LEAST = 0.2;

/**
 * How large words can be drawn in box `o`, as a share of its own size (1: as they are); 0 when not even at a fifth.
 * A line is broken as the canvas breaks it, by words; the drawing itself fits them again, exactly.
 */
export function boxFitter(o: Pick<TextObject, 'box' | 'style'>, measure: Measure, sizeScale = 1) {
  const { padding, insets, fontSizePx, lineHeight, lineModel } = o.style;
  const w = Math.max(1, o.box.w - (insets ? insets.l + insets.r : 2 * padding));
  const h = Math.max(1, o.box.h - (insets ? insets.t + insets.b : 2 * padding));
  const line = fontSizePx * sizeScale * lineHeight * (lineModel === 'office' ? 1.2 : 1);
  const space = measure(' ');
  const widths = new Map<string, number>();
  const width = (t: string) => {
    let x = widths.get(t);
    if (x === undefined) widths.set(t, (x = measure(t)));
    return x;
  };
  const seen = new Map<string, number>();
  return (text: string): number => {
    const t = text.trim();
    const had = seen.get(t);
    if (had !== undefined) return had;
    const paras = t.split('\n').map((p) => p.split(/\s+/).map(width));
    const fits = (s: number) => {
      const max = w / s;
      let lines = 0;
      for (const p of paras) {
        lines++;
        let at = 0;
        for (const x of p) {
          if (at && at + space + x > max) {
            lines++;
            at = x;
          } else at += (at ? space : 0) + x;
        }
      }
      return lines * line * s <= h + 0.5;
    };
    let r = 1;
    if (!fits(1)) {
      let lo = LEAST;
      if (!fits(lo)) r = 0;
      else {
        let hi = 1;
        while (hi - lo > 0.01) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) lo = mid;
          else hi = mid;
        }
        r = lo;
      }
    }
    seen.set(t, r);
    return r;
  };
}

/** What can go on a slide by itself: a verse, or a part of one too long for a slide. */
type Unit = { at: number; chapter: number; verse: number; para?: 1 | 2; part?: boolean };

/** The verses of `o`, one longer than a slide cut at a sentence, else a clause, else between words. */
function unitsOf(o: TextObject, fit: (t: string) => number): Unit[] {
  const p = o.passage!;
  const out: Unit[] = [];
  p.marks.forEach((m, i) => {
    let at = i ? m.at : 0;
    const end = p.marks[i + 1]?.at ?? p.end;
    out.push({ at, chapter: m.chapter, verse: m.verse, ...(m.para ? { para: m.para } : {}) });
    while (fit(o.text.slice(at, end)) < SMALL) {
      const rest = o.text.slice(at, end);
      const ends = [...rest.trimEnd().matchAll(/\s+/g)].map((x) => x.index).filter((x) => x > m.digits + 1);
      // The longest start that fits, found by halving: more words never fit better.
      let lo = -1;
      let hi = ends.length;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (fit(rest.slice(0, ends[mid])) >= FULL) lo = mid;
        else hi = mid;
      }
      if (lo < 0) break;
      const far = ends[lo]!;
      const good = (re: RegExp) =>
        ends
          .slice(0, lo + 1)
          .filter((x) => x > far * 0.45 && re.test(rest.slice(0, x)))
          .pop();
      const cut = good(/[.!?]["”’')]*$/) ?? good(/[;:,—]["”’')]*$/) ?? far;
      at += cut + (/^\s+/.exec(rest.slice(cut))?.[0].length ?? 0);
      out.push({ at, chapter: m.chapter, verse: m.verse, part: true });
    }
  });
  return out;
}

const COST = { jump: 1000, inside: 100, quote: 60, paras: 10, words: 1, small: 2.5 };
/** What it costs to end a slide on these words. */
function ending(text: string): number {
  const c = text
    .trim()
    .replace(/[^\p{L}.!?;:,—–-]+$/u, '')
    .slice(-1);
  return /[.!?]/.test(c) ? 0 : /[;:]/.test(c) ? 0.15 : /[,—–-]/.test(c) ? 0.5 : 0.7;
}

export type SplitPlan = {
  /** Where each slide after the first begins in the text. */
  cuts: number[];
  slides: number;
  /** The fewest slides that stay readable, and one a verse. */
  least: number;
  most: number;
};

/**
 * The words of `o` (a box with a passage and nothing after it) over `want` slides whose box is as `fit` measures, or
 * without `want` over as few as show them near their full size. Two chapters never share a slide; where verses are
 * skipped ("8-10, 17-19") the slides break first. By paragraph: as few breaks inside a paragraph as can be, then the
 * paragraphs shared evenly, then the words.
 */
export function planSplit(
  o: TextObject,
  fit: (text: string) => number,
  opts: { want?: number; by?: SplitBy } = {},
): SplitPlan {
  const units = unitsOf(o, fit);
  const N = units.length;
  const byPara = opts.by === 'paragraphs';
  const at = (i: number) => (i < N ? units[i]!.at : o.passage!.end);
  const slice = (a: number, e: number) => o.text.slice(at(a), at(e));
  const starts = (i: number) => {
    const u = units[i]!;
    return !i || u.chapter !== units[i - 1]!.chapter || u.para === 2;
  };
  const jumps = (i: number) => {
    const [u, was] = [units[i]!, units[i - 1]!];
    return !!u.verse && !u.part && u.chapter === was.chapter && u.verse > was.verse + 1;
  };
  const sums = (f: (i: number) => number) => {
    const s = [0];
    for (let i = 0; i < N; i++) s.push(s[i]! + f(i));
    return s;
  };
  const count = (i: number) =>
    slice(i, i + 1)
      .split(/\s+/)
      .filter((x) => /\p{L}/u.test(x)).length || 1;
  const said = sums(count);
  const jumped = sums((i) => (i && jumps(i) ? 1 : 0));
  // Each verse as a share of its paragraph, so that a slide's paragraphs can be counted.
  const of: number[] = [];
  let P = 0;
  for (let i = 0; i < N; i++) {
    if (starts(i)) P++;
    of.push(P);
  }
  const big = new Map<number, number>();
  for (let i = 0; i < N; i++) big.set(of[i]!, (big.get(of[i]!) ?? 0) + count(i));
  const paras = sums((i) => count(i) / big.get(of[i]!)!);

  /** For each end, the furthest back its slide can begin. */
  const reach = (min: number) => {
    const lo = [0];
    let a = 0;
    for (let e = 1; e <= N; e++) {
      while (a < e - 1 && (units[a]!.chapter !== units[e - 1]!.chapter || fit(slice(a, e)) < min)) a++;
      lo[e] = a;
    }
    return lo;
  };
  const need = (lo: number[]) => {
    let n = 0;
    for (let e = N; e > 0; e = lo[e]!) n++;
    return n;
  };
  const lo = reach(SMALL);
  const least = need(lo);
  const usual = need(reach(FULL));

  const stop: number[] = [0];
  for (let e = 1; e <= N; e++) {
    const inside = e < N && byPara && !starts(e) ? (units[e]!.para ? COST.quote : COST.inside) : 0;
    stop[e] = e === N || (byPara && starts(e)) ? 0 : inside + ending(slice(e - 1, e));
  }
  const best = (k: number) => {
    const words = said[N]! / k;
    const pars = P / k;
    let was = [0, ...Array<number>(N).fill(Number.POSITIVE_INFINITY)];
    const from: number[][] = [];
    for (let g = 1; g <= k; g++) {
      const now = Array<number>(N + 1).fill(Number.POSITIVE_INFINITY);
      const f: number[] = [];
      for (let e = g; e <= N; e++)
        for (let a = e - 1; a >= lo[e]! && a >= g - 1; a--) {
          if (was[a] === Number.POSITIVE_INFINITY) continue;
          const c =
            was[a]! +
            stop[e]! +
            COST.jump * (jumped[e]! - jumped[a + 1]!) +
            (byPara && k < P ? COST.paras * ((paras[e]! - paras[a]!) / pars - 1) ** 2 : 0) +
            COST.words * ((said[e]! - said[a]!) / words - 1) ** 2 +
            COST.small * (1 - fit(slice(a, e)));
          if (c < now[e]!) {
            now[e] = c;
            f[e] = a;
          }
        }
      was = now;
      from.push(f);
    }
    const cuts: number[] = [];
    let inside = 0;
    for (let g = k - 1, e = N; g > 0; g--) {
      e = from[g]![e]!;
      cuts.unshift(at(e));
      if (!starts(e)) inside++;
    }
    return { cuts, inside: inside - Math.max(0, k - P) };
  };
  let slides = Math.min(N, Math.max(opts.want ?? usual, least));
  let pick = best(slides);
  if (byPara && !opts.want) {
    let low = Number.POSITIVE_INFINITY;
    for (let n = least; n <= Math.min(N, usual + 2); n++) {
      const x = best(n);
      const c = x.inside + 0.6 * Math.abs(n - usual);
      if (c < low) {
        low = c;
        slides = n;
        pick = x;
      }
    }
  }
  return { cuts: pick.cuts, slides, least, most: N };
}
