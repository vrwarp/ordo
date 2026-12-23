import type { TextRun } from '@ordo/domain';

/** [start, end) in UTF-16 units. */
export type TextRange = { start: number; end: number };

/** Sorted, without overlaps or empty ranges; ranges that touch become one. */
export function unionOf(ranges: readonly TextRange[]): TextRange[] {
  const out: TextRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (!(r.end > r.start)) continue;
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

/** Does `ranges` (a `unionOf`) hold every letter of `text` that upper case would change? */
export function coversLowerCase(text: string, ranges: readonly TextRange[]): boolean {
  let k = 0;
  for (let i = 0; i < text.length; i++) {
    while (k < ranges.length && ranges[k]!.end <= i) k++;
    const r = ranges[k];
    if (r && i >= r.start) i = r.end - 1;
    else if (text[i] !== text[i]!.toUpperCase()) return false;
  }
  return true;
}

/** `runs` with `patch` over `ranges` (a `unionOf`): runs are split at the edges, bare text gets a run of its own. */
export function overlayRuns(
  runs: readonly TextRun[],
  ranges: readonly TextRange[],
  patch: Partial<Omit<TextRun, 'start' | 'end'>>,
): TextRun[] {
  const out: TextRun[] = [];
  let i = 0;
  let run = runs[0];
  for (const { start, end } of ranges) {
    while (run && run.end <= start) {
      out.push(run);
      run = runs[++i];
    }
    let at = start;
    while (run && run.start < end) {
      if (run.start < start) out.push({ ...run, end: start });
      const from = Math.max(run.start, at);
      if (from > at) out.push({ start: at, end: from, ...patch });
      at = Math.min(run.end, end);
      out.push({ ...run, start: from, end: at, ...patch });
      if (run.end > end) {
        run = { ...run, start: end };
        break;
      }
      run = runs[++i];
    }
    if (at < end) out.push({ start: at, end, ...patch });
  }
  while (run) {
    out.push(run);
    run = runs[++i];
  }
  return out;
}
