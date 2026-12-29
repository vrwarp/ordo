import {
  chordNumber,
  keyAt,
  keyName,
  knowsChord,
  parseKey,
  type SongKey,
  stepsBetween,
  transposeChord,
} from './chords.ts';
import type { SongChord, SongLine, Presentation, Section } from './schemas.ts';
import { bandLyricBox } from './songops.ts';

/*
 * A song's chart (prd/16 SONG-1 to SONG-4). The words belong to the slides. A section keeps its chart lines beside them: the
 * words as they were when the chords were placed, and where each chord stood. Reading puts the chords over the words the
 * slides have now, so that whatever changes words, the editor, a phone or a live fix, knows nothing about chords and
 * loses none.
 */

/** A chord of a chart as it is read. `check`: the words under it have gone, and a person should look. */
export type ShownChord = SongChord;
export type ShownLine = SongLine;

/** A word, or one character of a script without spaces, and where it stands in its line. */
type Word = { t: string; line: number; at: number; end: number };
const WORD_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || s;
/** Past this many comparisons the words are paired in order: no song is this long. */
const MOST_COMPARED = 4_000_000;

function wordsOf(lines: readonly string[]): Word[] {
  return lines.flatMap((l, line) =>
    [...l.matchAll(WORD_RE)].map((m) => ({ t: m[0], line, at: m.index, end: m.index + m[0].length })),
  );
}
/** Whether a chart line has words; the others hold bars, a direction or a new key. */
export const hasWords = (l: Pick<SongLine, 'text' | 'bars'>): boolean => !l.bars && /\p{L}/u.test(l.text);

/** The lines of words a section has on its slides. */
export function lyricLines(section: Pick<Section, 'slides'>): string[] {
  return section.slides.flatMap((s) => (bandLyricBox(s)?.text ?? '').split('\n')).filter((l) => l.trim());
}

/** For each old word its new one, or -1: the longest common run of words, then what was replaced, in order. */
function matched(a: readonly Word[], b: readonly Word[]): Int32Array {
  const to = new Int32Array(a.length).fill(-1);
  const x = a.map((w) => norm(w.t));
  const y = b.map((w) => norm(w.t));
  let lo = 0;
  while (lo < x.length && lo < y.length && x[lo] === y[lo]) to[lo] = lo++;
  let ea = x.length;
  let eb = y.length;
  while (ea > lo && eb > lo && x[ea - 1] === y[eb - 1]) to[--ea] = --eb;
  const n = ea - lo;
  const m = eb - lo;
  if (n && m && n * m <= MOST_COMPARED) {
    const w = m + 1;
    const best = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        best[i * w + j] =
          x[lo + i] === y[lo + j]
            ? best[(i + 1) * w + j + 1]! + 1
            : Math.max(best[(i + 1) * w + j]!, best[i * w + j + 1]!);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (x[lo + i] === y[lo + j]) to[lo + i++] = lo + j++;
      else if (best[(i + 1) * w + j]! >= best[i * w + j + 1]!) i++;
      else j++;
    }
  }
  // Between two words that stayed, as many new words as old ones: each took the place of one.
  for (let i = 0, next = 0; i < a.length; ) {
    if (to[i]! >= 0) {
      next = to[i++]! + 1;
      continue;
    }
    let end = i;
    while (end < a.length && to[end]! < 0) end++;
    const until = end < a.length ? to[end]! : b.length;
    for (let k = 0; i + k < end && next + k < until; k++) if (end - i === until - next) to[i + k] = next + k;
    i = end;
  }
  return to;
}

/** The chart of a section over the words its slides have now, in whole lines. */
export function sectionChart(section: Pick<Section, 'slides' | 'chart'>): ShownLine[] {
  const chart = section.chart ?? [];
  const now = lyricLines(section);
  if (!chart.length) return now.map((text) => ({ text, chords: [] }));
  const old = chart.map((l) => (hasWords(l) ? l.text : ''));
  const a = wordsOf(old);
  const b = wordsOf(now);
  if (!section.slides.length || (a.length === b.length && a.every((w, i) => w.t === b[i]!.t))) return chart;
  const to = matched(a, b);

  // Which chart line each new word belongs to: a slide may break a line in two, and a new line is one of its own.
  const lineOf = new Array<number>(b.length).fill(-1);
  to.forEach((j, i) => {
    if (j >= 0) lineOf[j] = a[i]!.line;
  });
  const lines: { from: number; line: ShownLine }[] = [];
  const place: { line: ShownLine; at: number }[] = [];
  for (let j = 0; j < b.length; j++) {
    const w = b[j]!;
    const before = b[j - 1];
    const cur = lines.at(-1);
    const own = lineOf[j]!;
    const goesOn =
      cur &&
      before &&
      (own >= 0 ? own === cur.from || (cur.from < 0 && before.line === w.line) : before.line === w.line);
    if (goesOn) {
      if (cur.from < 0) cur.from = own;
      const gap = before.line === w.line ? now[w.line]!.slice(before.end, w.at) : ' ';
      place.push({ line: cur.line, at: cur.line.text.length + gap.length });
      cur.line.text += gap + w.t;
    } else {
      const line: ShownLine = { text: w.t, chords: [] };
      lines.push({ from: own, line });
      place.push({ line, at: 0 });
    }
  }

  const out: ShownLine[] = [];
  let done = 0;
  const wordless = (until: number) => {
    for (; done < until; done++) if (!hasWords(chart[done]!)) out.push(chart[done]!);
  };
  for (const { from, line } of lines) {
    if (from >= 0) {
      wordless(from);
      done = Math.max(done, from + 1);
      if (chart[from]!.key) line.key ??= chart[from]!.key;
    }
    out.push(line);
  }
  const orphans: ShownChord[] = [];
  chart.forEach((l, n) => {
    if (!hasWords(l)) return;
    for (const c of l.chords) {
      // The word it stands in or before; after the last one, that one's end.
      let i = a.findIndex((w) => w.line === n && w.end > c.at);
      const after = i < 0;
      if (after) i = a.reduce((last, w, k) => (w.line === n ? k : last), -1);
      const w = a[i]!;
      let j = to[i]!;
      let check = !!c.check;
      let off = after ? w.t.length : Math.max(0, c.at - w.at);
      if (j < 0) {
        check = true;
        off = 0;
        for (let d = 1; j < 0 && (i - d >= 0 || i + d < a.length); d++) {
          if (i + d < a.length && to[i + d]! >= 0) j = to[i + d]!;
          else if (i - d >= 0 && to[i - d]! >= 0) {
            j = to[i - d]!;
            off = b[j]!.t.length;
          }
        }
      } else if (
        !after &&
        off > 0 &&
        b[j]!.t.slice(0, off).toLowerCase() !== w.t.slice(0, off).toLowerCase()
      ) {
        check ||= off > b[j]!.t.length;
        off = Math.min(off, b[j]!.t.length);
      } else if (after) off = b[j]!.t.length;
      const p = j >= 0 ? place[j] : undefined;
      if (!p) orphans.push({ at: 0, c: c.c, check: true });
      else p.line.chords.push({ at: p.at + off, c: c.c, ...(check ? { check: true as const } : {}) });
    }
  });
  for (const { line } of lines) line.chords.sort((p, q) => p.at - q.at);
  wordless(chart.length);
  if (orphans.length) out.push({ text: '', chords: orphans });
  return out;
}

/** A section the band plays and nobody sees: it has a chart and no slide, so there is nothing of it to put on a screen. */
export const isBandOnly = (s: Pick<Section, 'slides' | 'chart'>): boolean =>
  !s.slides.length && !!s.chart?.length;
export const hasSongChart = (p: Pick<Presentation, 'sections'>): boolean =>
  p.sections.some((s) => s.chart?.some((l) => l.chords.length));
export const chordsOf = (sections: readonly Pick<Section, 'chart'>[]): string[] =>
  sections.flatMap((s) => (s.chart ?? []).flatMap((l) => l.chords.map((c) => c.c)));

/** How one person reads a chart: the key the room hears, and what they make of it. */
export type Reading = { key?: SongKey; capo?: number; as?: 'letters' | 'numbers' };

/**
 * The lines of a section in another key, with a capo, or as numbers. `from` is the key the song is written in; without it
 * nothing moves. A line that changes the key moves with it (SONG-8).
 */
export function readChart(
  lines: readonly ShownLine[],
  from: SongKey | null,
  r: Reading,
  began?: SongKey,
): ShownLine[] {
  if (!from) return [...lines];
  const capo = r.capo ?? 0;
  const steps = (r.key ? stepsBetween(from, r.key) : 0) - capo;
  const same = (k: SongKey) => keyName(k) === keyName(from);
  let here = began ?? from;
  return lines.map((l) => {
    const next = parseKey(l.key);
    if (next) here = next;
    const to = same(here) ? keyAt(r.key ?? from, -capo) : keyAt(here, steps);
    const show = (c: string) =>
      c.startsWith('*') ? c : r.as === 'numbers' ? chordNumber(c, here) : transposeChord(c, here, to);
    return {
      ...l,
      ...(next ? { key: keyName(to) } : {}),
      chords: l.chords.map((c) => ({ ...c, c: show(c.c) })),
    };
  });
}
/** Whether a chord moves with the key; one that does not is marked (SONG-9). */
export const movesWithKey = (c: string): boolean => c.startsWith('*') || knowsChord(c);

/** A line as columns: a chord, and the words up to the next one. */
export function chartColumns(l: ShownLine): { chord?: ShownChord; words: string }[] {
  const out: { chord?: ShownChord; words: string }[] = [];
  const cs = l.chords;
  if (!cs.length || cs[0]!.at > 0) out.push({ words: l.text.slice(0, cs[0]?.at) });
  for (const [i, chord] of cs.entries()) out.push({ chord, words: l.text.slice(chord.at, cs[i + 1]?.at) });
  return out;
}

/** The key each section starts in: the song's, or the one it had changed to by then, in the order they are written. */
export function startKeys(
  sections: readonly Pick<Section, 'id' | 'chart'>[],
  from: SongKey,
): Map<string, SongKey> {
  const out = new Map<string, SongKey>();
  let here = from;
  for (const s of sections) {
    out.set(s.id, here);
    for (const l of s.chart ?? []) here = parseKey(l.key) ?? here;
  }
  return out;
}

export type ChartPiece = { chord?: ShownChord; words: string };
/** A line as groups that stay together where it wraps: a word with all its chords, or one Chinese character. */
export function chartGroups(l: ShownLine): ChartPiece[][] {
  const out: ChartPiece[][] = [];
  let open = false;
  for (const { chord, words } of chartColumns(l)) {
    const pieces = words.match(/\p{Script=Han}[^\p{L}\p{N}]*|[^\s\p{Script=Han}]+\s*|\s+/gu) ?? [''];
    pieces.forEach((w, i) => {
      const piece = i === 0 && chord ? { chord, words: w } : { words: w };
      if (open) out.at(-1)!.push(piece);
      else out.push([piece]);
      open = !/\s$|^\p{Script=Han}/u.test(w);
    });
  }
  return out;
}

/** The song in another key of its own from now on: every chord, and where it changes key. The words and slides stay. */
export function songInKey(p: Presentation, key: string): Presentation {
  const from = parseKey(p.meta.key);
  const to = parseKey(key);
  const meta = { ...p.meta, key };
  if (!from || !to) return { ...p, meta };
  const moved = (k: string) => {
    const at = parseKey(k);
    return at ? (parseKey(transposeChord(keyName(at), from, to)) ?? at) : undefined;
  };
  return {
    ...p,
    meta,
    sections: p.sections.map((s) => {
      if (!s.chart) return s;
      let here = from;
      let there = to;
      return {
        ...s,
        chart: s.chart.map((l) => {
          const next = l.key && parseKey(l.key);
          if (next) {
            here = next;
            there = moved(l.key!) ?? next;
          }
          return {
            ...l,
            ...(next ? { key: keyName(there) } : {}),
            chords: l.chords.map((c) =>
              c.c.startsWith('*') ? c : { ...c, c: transposeChord(c.c, here, there) },
            ),
          };
        }),
      };
    }),
  };
}
