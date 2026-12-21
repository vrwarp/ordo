/*
 * Chart numbers (track K): a value written with a spreadsheet number format code (`ChartData.fmts`, the cache's
 * `formatCode`), and the round steps of a value axis. Pure and bounded: a code's first section only (the positive
 * one; a negative value takes a minus sign), literal text in quotes or after a backslash kept, colours and locales
 * (`[Red]`, `[$-409]`) dropped, at most 10 decimals, at most 40 characters out. Codes it does not know (dates,
 * fractions, scientific) are written as General.
 */

const MAX_OUT = 40;
const MAX_DECIMALS = 10;

type Parsed = {
  prefix: string;
  suffix: string;
  decimals: number;
  group: boolean;
  percent: boolean;
  general: boolean;
};

const parsedCodes = new Map<string, Parsed>();

function parseCode(code: string): Parsed {
  const hit = parsedCodes.get(code);
  if (hit) return hit;
  const section = code.slice(0, 200).split(';')[0] ?? '';
  let prefix = '';
  let suffix = '';
  let digits = '';
  let seenDigit = false;
  for (let i = 0; i < section.length; i++) {
    const ch = section[i]!;
    let lit: string | undefined;
    if (ch === '[') {
      const end = section.indexOf(']', i);
      i = end < 0 ? section.length : end;
      continue;
    }
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      lit = section.slice(i + 1, end < 0 ? section.length : end);
      i = end < 0 ? section.length : end;
    } else if (ch === '\\') {
      lit = section[i + 1] ?? '';
      i++;
    } else if (ch === '_' || ch === '*') {
      i++;
      continue;
    } else if ('0#?,.'.includes(ch)) {
      digits += ch;
      seenDigit = true;
      continue;
    } else if (ch === '%') {
      digits += ch;
      continue;
    } else if ('$€£¥-+()/: '.includes(ch)) {
      lit = ch;
    } else continue;
    if (seenDigit) suffix += lit;
    else prefix += lit;
  }
  const dot = digits.indexOf('.');
  const decimals = dot < 0 ? 0 : Math.min(MAX_DECIMALS, (digits.slice(dot + 1).match(/[0#?]/g) ?? []).length);
  const general = !/[0#?]/.test(digits);
  const p: Parsed = {
    prefix: prefix.slice(0, 8),
    suffix: suffix.slice(0, 8),
    decimals,
    group: /[0#?],[0#?]/.test(digits),
    percent: digits.includes('%'),
    general,
  };
  if (parsedCodes.size > 64) parsedCodes.clear();
  parsedCodes.set(code, p);
  return p;
}

function grouped(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** General: up to two decimals, trailing zeros dropped; very large or small values in exponent form. */
function general(v: number): string {
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e15 || a < 1e-4)) return v.toExponential(2);
  return String(Math.round(v * 100) / 100);
}

/** `v` written with `code` (undefined or 'General': General); '' for a value that is not a number. */
export function formatValue(v: number, code: string | undefined): string {
  if (!Number.isFinite(v)) return '';
  const p = parseCode(typeof code === 'string' ? code : 'General');
  if (p.general) return (p.prefix + general(v) + p.suffix).slice(0, MAX_OUT);
  const x = p.percent ? v * 100 : v;
  if (Math.abs(x) >= 1e15) return general(v).slice(0, MAX_OUT);
  const fixed = Math.abs(x).toFixed(p.decimals);
  const [int = '0', frac] = fixed.split('.');
  const body = (p.group ? grouped(int) : int) + (frac ? `.${frac}` : '');
  const sign = x < 0 && Number(fixed) !== 0 ? '-' : '';
  return (sign + p.prefix + body + (p.percent ? '%' : '') + p.suffix).slice(0, MAX_OUT);
}

/** At most this many steps on a value axis. */
const MAX_STEPS = 12;

/**
 * The value axis over [lo, hi]: round steps (1, 2 or 5 times a power of ten, about five of them) and the range rounded
 * out to them, zero included for a range that does not cross it far away (as spreadsheets draw bars from zero); a
 * fixed `min`/`max` (the axis's own) is kept. An empty or reversed range is widened; never more than 12 steps.
 */
export function niceScale(
  lo: number,
  hi: number,
  fixedMin?: number,
  fixedMax?: number,
): { min: number; max: number; step: number } {
  const fin = (v: number, d: number) => (Number.isFinite(v) ? Math.max(-1e300, Math.min(1e300, v)) : d);
  let a = fin(lo, 0);
  let b = fin(hi, 0);
  if (a > b) [a, b] = [b, a];
  if (a > 0) a = 0;
  if (b < 0) b = 0;
  const fMin = fixedMin !== undefined && Number.isFinite(fixedMin) ? fixedMin : undefined;
  const fMax = fixedMax !== undefined && Number.isFinite(fixedMax) ? fixedMax : undefined;
  if (fMin !== undefined) a = fMin;
  if (fMax !== undefined) b = fMax;
  if (!(b > a)) {
    const pad = Math.abs(a) > 0 ? Math.abs(a) : 1;
    if (fMax === undefined || fMin !== undefined) b = a + pad;
    else a = b - pad;
  }
  const span = Math.min(b / 2 - a / 2, 1e300) * 2;
  const raw = (Number.isFinite(span) ? span : 1e300) / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  let step = (unit < 1.5 ? 1 : unit < 3 ? 2 : unit < 7 ? 5 : 10) * pow;
  if (!Number.isFinite(step) || step <= 0) step = 1;
  let min = fMin ?? Math.floor(a / step) * step;
  let max = fMax ?? Math.ceil(b / step) * step;
  if (!Number.isFinite(min)) min = a;
  if (!Number.isFinite(max)) max = b;
  while ((max - min) / step > MAX_STEPS && Number.isFinite(step * 2)) step *= 2;
  if (!(max > min)) max = min + step;
  return { min: min === 0 ? 0 : min, max, step };
}

/** N7: the share of the data's span PowerPoint leaves past the data on an automatic value axis. */
const HEADROOM = 0.05;

/**
 * N7 (`CHART_LOOK_ON`): the value axis over [lo, hi] as PowerPoint draws an automatic one. Zero is included (as
 * `niceScale`); 5 % of the span is added past the data at each automatic end away from zero, which is then rounded out
 * to the smallest 1, 2 or 5 times a power of ten that gives at most `maxSteps` steps (the room the axis has: the
 * layout's estimate of PowerPoint's label spacing), so data up to 5 on a tall axis shows 0-6 by 1. A percent-stacked
 * axis (`percent`) runs 0 to 100 (-100 with negative shares) without headroom; beside other groups, its range is
 * `unpadded` (covered, no headroom added to it). A fixed `fixedMin` / `fixedMax` (the axis's own) is kept, the unit
 * chosen to fit it; the axis's own unit (`major`, c:majorUnit) is taken as it is, the ends rounded out to it. Never more than 12 steps; an empty or reversed range is widened.
 * Calibrated on PowerPoint for the web's pictures of edge-cases#52-#56 and #89: 0-6 by 1, 0-6 by 2, 0-10 by 2, 0-10
 * by 5, 0-15 by 5, 0-20 by 10, 0-100 % by 20 % and by 50 %.
 */
export function autoScale(
  lo: number,
  hi: number,
  o: {
    fixedMin?: number | undefined;
    fixedMax?: number | undefined;
    maxSteps: number;
    percent?: boolean;
    /** The axis's own major unit (`ChartAxis.major`, c:majorUnit): taken when a positive finite number. */
    major?: number | undefined;
    /** A range the axis covers without headroom (a percent-stacked group's 0..100 beside other groups). */
    unpadded?: readonly [number, number] | undefined;
  },
): { min: number; max: number; step: number } {
  const fin = (v: number, d: number) => (Number.isFinite(v) ? Math.max(-1e300, Math.min(1e300, v)) : d);
  let a = fin(lo, 0);
  let b = fin(hi, 0);
  if (a > b) [a, b] = [b, a];
  if (a > 0) a = 0;
  if (b < 0) b = 0;
  const fMin = o.fixedMin !== undefined && Number.isFinite(o.fixedMin) ? o.fixedMin : undefined;
  const fMax = o.fixedMax !== undefined && Number.isFinite(o.fixedMax) ? o.fixedMax : undefined;
  const room = Math.max(1, Math.min(MAX_STEPS, Math.floor(Number.isNaN(o.maxSteps) ? 5 : o.maxSteps)));
  if (o.percent) {
    if (b > 0) b = 100;
    if (a < 0) a = -100;
  } else {
    const pad = (b / 2 - a / 2) * 2 * HEADROOM;
    if (Number.isFinite(pad)) {
      if (b > 0) b = Math.min(1e300, b + pad);
      if (a < 0) a = Math.max(-1e300, a - pad);
    }
  }
  const u = o.unpadded;
  if (u && Number.isFinite(u[0]) && Number.isFinite(u[1])) {
    a = Math.min(a, u[0]);
    b = Math.max(b, u[1]);
  }
  if (fMin !== undefined) a = fMin;
  if (fMax !== undefined) b = fMax;
  if (!(b > a)) {
    const pad = Math.abs(a) > 0 ? Math.abs(a) : 1;
    if (fMax === undefined || fMin !== undefined) b = a + pad;
    else a = b - pad;
  }
  const span = Math.min(b / 2 - a / 2, 1e300) * 2;
  // The smallest round unit that fits the room: from a tenth of the span's power of ten upward.
  const e0 = Math.floor(Math.log10(Number.isFinite(span) && span > 0 ? span : 1)) - 1;
  const stepsOf = (s: number) =>
    (fMax ?? Math.ceil(b / s - 1e-9) * s) / s - (fMin ?? Math.floor(a / s + 1e-9) * s) / s;
  let step = 1;
  const own = o.major !== undefined && Number.isFinite(o.major) && o.major > 0 ? o.major : undefined;
  if (own !== undefined) step = own;
  else
    for (let i = 0; i < 12; i++) {
      const m = round12([1, 2, 5][i % 3]! * 10 ** (e0 + Math.floor(i / 3)));
      if (!Number.isFinite(m) || m <= 0) break;
      step = m;
      if (stepsOf(m) <= room + 1e-9) break;
    }
  let min = fMin ?? round12(Math.floor(a / step + 1e-9) * step);
  let max = fMax ?? round12(Math.ceil(b / step - 1e-9) * step);
  if (!Number.isFinite(min)) min = a;
  if (!Number.isFinite(max)) max = b;
  while ((max - min) / step > MAX_STEPS && Number.isFinite(step * 2)) step *= 2;
  if (!(max > min)) max = min + step;
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max, step };
}

/** `v` to 12 significant digits: a unit or a multiple of one without the binary fraction's tail (0.30000000000000004). */
function round12(v: number): number {
  return Number.isFinite(v) && v !== 0 ? Number(v.toPrecision(12)) : v;
}
