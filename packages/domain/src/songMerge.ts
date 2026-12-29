import { isChordLine, type ParsedSection, type ParsedSong, parseSectionLabel } from './lyrics.ts';
import { newId } from './ids.ts';
import type { Presentation, Section, SongLine } from './schemas.ts';
import { bandLyricBox } from './songops.ts';
import { hasWords, lyricLines } from './songChart.ts';
import { knowsChord, parseKey, type SongKey, transposeChord } from './chords.ts';

/*
 * A song file and the songs that are there already (prd/16 IN-3, IN-4), and where a chord may stand in a word (IN-2, EDIT-1).
 */

const VOWEL = /[aeiouyàáâäãåèéêëìíîïòóôöõøùúûüýÿæœ]/i;
const LETTER = /\p{L}/u;
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Where the syllables of a line begin. English is not spelled by rule: near enough for a finger, and a chord can still be moved. */
export function syllables(text: string): number[] {
  const out: number[] = [];
  const re =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
  for (const m of text.matchAll(re)) {
    const w = m[0];
    out.push(m.index);
    if (HAN.test(w)) continue;
    let sung = false;
    for (let i = 1; i < w.length; i++) {
      if (VOWEL.test(w[i - 1]!)) sung = true;
      const starts = LETTER.test(w[i]!) && !VOWEL.test(w[i]!) && VOWEL.test(w[i + 1] ?? '');
      // A silent e at the end is no syllable, and "th", "ch" are not broken.
      const silent = /^(?:.e|[^td]ed|[^sxz]es)$/i.test(w.slice(i).replace(/[^\p{L}]+$/u, ''));
      if (!sung || !starts || silent) continue;
      const pair = /^(?:th|ch|sh|ph|wh|gh|qu|bl|br|cl|cr|dr|fl|fr|gl|gr|pl|pr|tr)$/i.test(
        w.slice(i - 1, i + 1),
      );
      const at = pair && i > 1 ? i - 1 : i;
      if (m.index + at > out.at(-1)!) out.push(m.index + at);
      sung = false;
    }
  }
  return out;
}
/** The syllable a letter is in. */
export const syllableAt = (text: string, at: number): number =>
  syllables(text)
    .filter((s) => s <= at)
    .at(-1) ?? 0;

/**
 * Whether a syllable can begin here: not between a consonant and its vowel, nor inside the consonants a word begins with.
 * Where exactly English breaks a word is a matter of taste ("es-tate", "e-state"), and no fault.
 */
function begins(text: string, at: number): boolean {
  const before = text[at - 1];
  const c = text[at];
  if (!before || !c || !LETTER.test(before) || HAN.test(before) || HAN.test(c)) return true;
  if (VOWEL.test(before)) return true;
  if (VOWEL.test(c)) return false;
  return VOWEL.test(/\p{L}*$/u.exec(text.slice(0, at))![0]);
}

/** Chords that slipped into the middle of a word, each at the beginning of the next syllable (W2.d). */
export function toNextSyllable(l: SongLine): SongLine {
  if (!hasWords(l) || !l.chords.length) return l;
  const starts = syllables(l.text);
  const chords = l.chords.map((c) =>
    begins(l.text, c.at) || c.at >= l.text.length
      ? c
      : { ...c, at: starts.find((s) => s > c.at) ?? l.text.length },
  );
  return chords.every((c, i) => c === l.chords[i]) ? l : { ...l, chords };
}
/** Whether chords of a song stand where no syllable begins. */
export const slipped = (lines: readonly SongLine[]): number =>
  lines.reduce((n, l) => {
    const m = toNextSyllable(l);
    return n + (m === l ? 0 : m.chords.filter((c, i) => c.at !== l.chords[i]!.at).length);
  }, 0);

/** A line of a pasted text said to be chords: they go into the words under it, or stay as they are for the band. */
export function lineIsChords(text: string, n: number): string {
  const lines = text.split('\n');
  const line = (lines[n] ?? '').replace(/^\{words:\s?(.*)\}$/, '$1');
  const chords = [...line.matchAll(/\S+/g)].map((m) => ({ at: m.index, c: m[0].replace(/^\[|\]$/g, '') }));
  const under = lines[n + 1];
  if (!under?.trim() || /^\s*[{[]/.test(under)) {
    lines[n] = chords.map((c) => `[${c.c}]`).join(' ');
    return lines.join('\n');
  }
  let out = '';
  let from = 0;
  for (const c of chords) {
    const at = Math.min(c.at, under.length);
    out += `${under.slice(from, at)}[${c.c}]`;
    from = at;
  }
  lines.splice(n, 2, out + under.slice(from));
  return lines.join('\n');
}
/** … and one said to be words. */
export function lineIsWords(text: string, n: number): string {
  const lines = text.split('\n');
  lines[n] = `{words: ${(lines[n] ?? '').trim()}}`;
  return lines.join('\n');
}

/**
 * Lines a parser may have taken for the wrong thing, by number: half of a line of "words" reads as chords, or a line of
 * chords is ordinary words as well ("A", "Am").
 */
export function doubtfulLines(text: string): { n: number; text: string; as: 'words' | 'chords' }[] {
  const lines = text.split('\n');
  const chart = /\[[A-G][^\]]{0,12}\]/.test(text) || lines.some((l) => isChordLine(l));
  const out: { n: number; text: string; as: 'words' | 'chords' }[] = [];
  lines.forEach((l, n) => {
    const toks = l.trim().split(/\s+/).filter(Boolean);
    if (!toks.length || /[{}[\]]/.test(l) || parseSectionLabel(l)) return;
    const chords = toks.filter((t) => knowsChord(t)).length;
    if (isChordLine(l, chart)) {
      if (toks.every((t) => /^(?:A|Am|Be)$/.test(t))) out.push({ n, text: l.trim(), as: 'chords' });
    } else if (chords >= 1 && chords * 2 >= toks.length) out.push({ n, text: l.trim(), as: 'words' });
  });
  return out.slice(0, 20);
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The song a file is, if it is there already: by its CCLI number first, then by its title. */
export function sameSong(
  songs: readonly Presentation[],
  f: { title?: string; ccli?: string },
): Presentation | undefined {
  const own = songs.filter((p) => p.kind === 'song' && !p.archived);
  const n = f.ccli?.trim();
  const byNumber = n ? own.find((p) => p.meta.ccli?.trim() === n) : undefined;
  if (byNumber) return byNumber;
  const t = f.title ? plain(f.title) : '';
  return t
    ? own.find((p) => plain(p.title) === t && !(n && p.meta.ccli?.trim() && p.meta.ccli.trim() !== n))
    : undefined;
}

/** A line of words that is one thing on the slides and another in the file. */
export type WordClash = { section: string; label: string; here: string; file: string };
export type SongMerge = {
  /** For each section of the song that the file has, its chart. */
  charts: Map<string, SongLine[]>;
  /** What only the band has in the file: added without a slide. */
  added: ParsedSection[];
  clashes: WordClash[];
  /** Sections of the song that the file does not have. */
  without: string[];
};

const words = (s: string) => plain(s);
/** How much of two sections' words is the same, 0 to 1. */
function alike(a: readonly string[], b: readonly string[]): number {
  const x = new Set(a.flatMap((l) => words(l).split(' ')));
  const y = new Set(b.flatMap((l) => words(l).split(' ')));
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return (2 * n) / (x.size + y.size);
}

/** What a file brings to a song that is there: its slides, orders and past plans stay as they are. */
export function mergeSong(p: Presentation, f: ParsedSong): SongMerge {
  const out: SongMerge = { charts: new Map(), added: [], clashes: [], without: [] };
  const left = new Set(p.sections.filter((s) => s.slides.length).map((s) => s.id));
  for (const s of f.sections) {
    if (!s.stanzas.length) {
      const has = p.sections.find((x) => !x.slides.length && words(x.label) === words(s.label));
      if (has) out.charts.set(has.id, s.chart ?? []);
      else if (s.chart?.length) out.added.push(s);
      continue;
    }
    const lines = s.stanzas.flat();
    const best = p.sections
      .filter((x) => left.has(x.id))
      .map((x) => ({
        x,
        n: alike(lyricLines(x), lines) + (words(x.label) === words(s.label) ? 0.3 : 0),
      }))
      .sort((a, b) => b.n - a.n)[0];
    if (!best || best.n < 0.45) continue;
    left.delete(best.x.id);
    if (s.chart) out.charts.set(best.x.id, s.chart);
    const here = lyricLines(best.x);
    if (words(here.join(' ')) === words(lines.join(' '))) continue;
    // Whole lines beside each other: a slide may break where the file does not, which is no difference.
    const free = lines.filter((l) => !here.some((h) => words(h) === words(l)));
    for (const h of here) {
      if (
        lines.some((l) => words(l) === words(h) || words(l).includes(words(h)) || words(h).includes(words(l)))
      )
        continue;
      const near = free.map((l, i) => ({ i, n: alike([h], [l]) })).sort((a, b) => b.n - a.n)[0];
      if (!near || near.n < 0.3) continue;
      const [file] = free.splice(near.i, 1);
      out.clashes.push({ section: best.x.id, label: best.x.label, here: h, file: file! });
    }
  }
  for (const s of p.sections) if (left.has(s.id)) out.without.push(s.label);
  return out;
}

/** The song with a file's chart. `take`: the clashes in which the file's words are right. */
export function withChartOf(
  p: Presentation,
  f: ParsedSong,
  m: SongMerge,
  take: ReadonlySet<WordClash> = new Set(),
): Presentation {
  const sections = p.sections.map((s): Section => {
    const chart = m.charts.get(s.id);
    const mine = [...take].filter((c) => c.section === s.id);
    return {
      ...s,
      ...(chart ? { chart } : {}),
      slides: mine.length ? s.slides.map((x) => mine.reduce(lineReplaced, x)) : s.slides,
    };
  });
  const added = m.added.map(
    (s): Section => ({
      id: newId(),
      label: s.label,
      short: s.short,
      slides: [],
      chart: s.chart!,
    }),
  );
  const intro = added.filter((s) => /^intro/i.test(s.label)).map((s) => s.id);
  return {
    ...p,
    sections: [...sections, ...added],
    // An intro has one place; where the others go, a person says.
    arrangements: intro.length
      ? p.arrangements.map((a, i) => (i ? a : { ...a, sectionIds: [...intro, ...a.sectionIds] }))
      : p.arrangements,
    meta: {
      ...p.meta,
      key: p.meta.key ?? (f.keyGuessed ? undefined : f.key),
      tempo: p.meta.tempo ?? f.tempo,
      ...((p.meta.time ?? f.time) ? { time: p.meta.time ?? f.time } : {}),
      ccli: p.meta.ccli ?? f.ccli,
      author: p.meta.author ?? f.author,
      copyright: p.meta.copyright ?? f.copyright,
    },
  };
}
function lineReplaced(s: Section['slides'][number], c: WordClash): Section['slides'][number] {
  const box = bandLyricBox(s);
  if (!box?.text.split('\n').some((l) => l.trim() === c.here.trim())) return s;
  return {
    ...s,
    objects: s.objects.map((o) =>
      o.id === box.id && o.type === 'text'
        ? {
            ...o,
            text: o.text
              .split('\n')
              .map((l) => (l.trim() === c.here.trim() ? c.file : l))
              .join('\n'),
          }
        : o,
    ),
  };
}

/** Bars as somebody writes them: `G | D/F# | Em7`, what `barLine` reads. */
export function barsText(l: SongLine): string {
  let out = '';
  let from = 0;
  for (const c of l.chords) {
    out += `${l.text.slice(from, c.at)}${c.c} `;
    from = c.at;
  }
  return (out + l.text.slice(from)).replace(/\s+/g, ' ').trim();
}

/** A chord at a place of a line: another one there goes. `was`: the chord that is changed or moved. */
export function withChord(l: SongLine, at: number, c: string | undefined, was?: number): SongLine {
  const chords = l.chords.filter((x, i) => i !== was && (c === undefined || x.at !== at));
  if (c) chords.push({ at, c });
  return { ...l, chords: chords.sort((a, b) => a.at - b.at) };
}

const STEPS = { major: ['', 'm', 'm', '', '', 'm'], minor: ['m', '', 'm', 'm', '', ''] };
const HALF = { major: [0, 2, 4, 5, 7, 9], minor: [0, 3, 5, 7, 8, 10] };
/** The chords a finger wants first: those of the key, then what the song has besides. */
export function likelyChords(key: SongKey | null, has: readonly string[]): string[] {
  const kind = key?.minor ? 'minor' : 'major';
  const own = key ? HALF[kind].map((h, i) => transposedTonic(key, h) + STEPS[kind][i]!) : [];
  return [...new Set([...own, ...has.filter((c) => !c.startsWith('*'))])].slice(0, 18);
}
const transposedTonic = (key: SongKey, half: number) => {
  // The degree's own letter: F# in D, never Gb.
  const c = parseKey('C')!;
  const from = key.minor ? parseKey('Am')! : c;
  const note = key.minor ? ['A', 'C', 'D', 'E', 'F', 'G'] : ['C', 'D', 'E', 'F', 'G', 'A'];
  return transposeChord(note[HALF[key.minor ? 'minor' : 'major'].indexOf(half)]!, from, key);
};
