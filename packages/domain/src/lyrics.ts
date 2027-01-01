import { chordFromNumber, guessKey, isChordNumber, keyName, knowsChord, parseKey } from './chords.ts';
import { newId } from './ids.ts';
import type { SongChord, SongLine, Presentation, Section, Slide, TextStyle, Box, Theme } from './schemas.ts';
import { DEFAULT_THEME } from './defaults.ts';

/** Known section labels and their short forms. Matching is case-insensitive. */
const SECTION_PATTERNS: { full: string; abbr: string; label: string; short: string }[] = [
  // German, Spanish, French and Portuguese names are accepted too (libraries imported from ProPresenter
  // carry them); the normalized label stays the English one.
  { full: 'verse|strophe|vers|estrofa|couplet|verso', abbr: 'V', label: 'Verse', short: 'V' },
  { full: 'pre[- ]?chorus|pre[- ]?coro', abbr: 'PC', label: 'Pre-Chorus', short: 'PC' },
  { full: 'chorus|chor|coro|estribillo', abbr: 'C', label: 'Chorus', short: 'C' },
  { full: 'bridge|br[üu]cke|puente|pont|ponte', abbr: 'B', label: 'Bridge', short: 'B' },
  { full: 'tag', abbr: 'T', label: 'Tag', short: 'T' },
  { full: 'ending|outro', abbr: 'E', label: 'Ending', short: 'E' },
  { full: 'intro', abbr: 'I', label: 'Intro', short: 'I' },
  { full: 'interlude', abbr: 'IL', label: 'Interlude', short: 'IL' },
  { full: 'instrumental', abbr: 'IN', label: 'Instrumental', short: 'IN' },
  { full: 'refrain', abbr: 'R', label: 'Refrain', short: 'R' },
  { full: 'vamp', abbr: 'VA', label: 'Vamp', short: 'VA' },
  { full: 'blank|turnaround', abbr: 'BLK', label: 'Blank', short: 'BLK' },
  { full: 'misc', abbr: 'M', label: 'Misc', short: 'M' },
].map((p) => p);
/** A number with an optional letter suffix (`1`, `1a`), as SongSelect and CCLI exports use. */
const NUM = '(\\d{1,4}[a-zA-Z]?)?';

/** Bounds on parser output (design/25: output within bounds whatever the input). */
export const LYRIC_LABEL_MAX = 40;
/** A lyric line longer than this is cut (no projected line is that long; a pasted blob would be). */
export const LYRIC_LINE_MAX = 500;
/** Title, author, CCLI number, copyright and key. */
export const LYRIC_META_MAX = 300;
/** `Chorus x99` repeats at most this many times. */
export const LYRIC_REPEAT_MAX = 16;
/** Lines longer than this are never section labels (also keeps the label regexes linear). */
const LABEL_INPUT_MAX = 80;

function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max).trimEnd() : s;
}
const FULL_RES = SECTION_PATTERNS.map((p) => ({ p, re: new RegExp(`^(?:${p.full})\\s*${NUM}$`, 'i') }));
/** Abbreviations are case-sensitive so a lyric line like "c" or "be" is never taken for a label. */
const ABBR_RES = SECTION_PATTERNS.map((p) => ({ p, re: new RegExp(`^${p.abbr}${NUM}$`) }));
/** Trailing repeat markers on a label: `x2`, `×2`, `2x`, `(x2)`, `(repeat)`, `repeat 3 times`. */
const REPEAT_RE = /\s*\(?\s*(?:[x×]\s*(\d+)|(\d+)\s*[x×]|repeat(?:\s*(\d+)\s*(?:times|x))?)\s*\)?\s*:?$/i;
/** ChordPro short section directives (`{soc}` … `{eob}`) and their long forms. */
export const CHORDPRO_SECTION_DIRECTIVES: Record<string, string> = {
  soc: 'start_of_chorus',
  eoc: 'end_of_chorus',
  sov: 'start_of_verse',
  eov: 'end_of_verse',
  sob: 'start_of_bridge',
  eob: 'end_of_bridge',
  sop: 'start_of_part',
  eop: 'end_of_part',
  sog: 'start_of_grid',
  eog: 'end_of_grid',
  sot: 'start_of_tab',
  eot: 'end_of_tab',
};

export type SectionLabel = { label: string; short: string; repeat?: number };

/**
 * If `line` is a section label (`Verse 1`, `[Chorus]`, `C2:`, `(Chorus)`, `Verse 1a`, `Chorus x2`), return the
 * normalized label and short form. A repeat marker (`x2`) is stripped and reported as `repeat`.
 */
export function parseSectionLabel(line: string): SectionLabel | null {
  let t = line.trim();
  if (!t || t.length > LABEL_INPUT_MAX) return null;
  const bracket =
    /^\[(.+)\]$/.exec(t) ?? /^\((.+)\)$/.exec(t) ?? /^\{(?:c|comment|start_of_\w+)\s*:\s*(.+)\}$/i.exec(t);
  if (bracket) t = bracket[1]!.trim();
  t = t.replace(/:$/, '').trim();
  let repeat: number | undefined;
  const rep = REPEAT_RE.exec(t);
  if (rep && rep.index > 0) {
    const n = Number(rep[1] ?? rep[2] ?? rep[3] ?? 2);
    repeat = Number.isFinite(n) && n > 1 ? Math.min(Math.floor(n), LYRIC_REPEAT_MAX) : 2;
    t = t.slice(0, rep.index).trim();
  }
  // Parentheses around the label after the marker was removed: `(Chorus) x2`.
  const paren = /^\((.+)\)$/.exec(t);
  if (paren) t = paren[1]!.trim();
  t = t.replace(/:$/, '').trim();
  // `TURNAROUND / OUTRO`: one part with two names. "Turnaround" alone says the least.
  const names = t.split(/\s+\/\s+/);
  if (names.length === 2) {
    const [a, b] = names.map((n) => parseSectionLabel(n));
    if (!a || !b) return null;
    const one = a.label === 'Blank' ? b : a;
    return repeat ? { ...one, repeat } : one;
  }
  for (const { p, re } of [...FULL_RES, ...ABBR_RES]) {
    const m = re.exec(t);
    if (m) {
      const n = (m[1] ?? '').toLowerCase();
      const out: SectionLabel = { label: `${p.label}${n ? ' ' + n : ''}`, short: `${p.short}${n}` };
      if (repeat) out.repeat = repeat;
      return out;
    }
  }
  return null;
}

/** Split a label into its base (`Chorus`) and numeric part (`2` of `Chorus 2`, `1a` → 1). */
function splitLabel(label: string): { base: string; n: number } {
  const m = /^(.*?)\s*(\d+)[a-z]?$/i.exec(label);
  return m ? { base: m[1]!, n: Number(m[2]) } : { base: label, n: 0 };
}

/** The next free numbered label for `base` among `labels` (`Chorus` + `Chorus 2` → `Chorus 3`). */
export function nextFreeLabel(base: string, labels: readonly string[]): string {
  let max = 0;
  for (const l of labels) {
    const s = splitLabel(l);
    if (s.base.toLowerCase() !== base.toLowerCase()) continue;
    max = Math.max(max, s.n || 1);
  }
  return `${base} ${max + 1}`;
}

function normLine(l: string): string {
  return l.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** True when two stanza lists carry the same lyrics (case and spacing ignored). */
export function sameStanzas(a: readonly string[][], b: readonly string[][]): boolean {
  const fa = a.flat().map(normLine);
  const fb = b.flat().map(normLine);
  return fa.length === fb.length && fa.every((l, i) => l === fb[i]);
}

export type ParsedSection = {
  label: string;
  short: string /** stanzas = blocks separated by blank lines */;
  stanzas: string[][];
  chart?: SongLine[];
};
export type ParsedSong = {
  title?: string;
  author?: string;
  ccli?: string;
  copyright?: string;
  key?: string;
  /** `key` is a guess from the chords, because the file names none: a person has to say yes before it is the song's. */
  keyGuessed?: boolean;
  tempo?: number;
  time?: string;
  capo?: number;
  /** The chords were numbers. `noKey`: the file names no key, so they are written in C until a person says which. */
  numbers?: 'keyed' | 'noKey';
  /** The spaces that said where chords stand are gone, as in text copied out of a PDF. */
  flat?: boolean;
  sections: ParsedSection[];
  /** Section labels in the order they appeared, used as the default arrangement when it repeats. */
  order: string[];
  /** The file gave the order itself. */
  flow?: boolean;
};

/** What stands between chords in a line of bars. */
const BAR_TOKEN = /^(?:[|:.]+\d?>?|[-/%~]+|\(?[x×]\d+\)?|\(?\d+[x×]\)?)$/i;
const BRACKETED = /\[([^\][]{1,62})\]/g;
/** Bracketed chords (`[G]`, `[Am7]`) anywhere in the file mark it as a chord chart. */
const hasBracketChord = (s: string) => [...s.matchAll(BRACKETED)].some((m) => knowsChord(m[1]!));

/**
 * A line made of chord symbols only. A single token (`A`, `Am`) is a lyric unless the file has bracketed
 * chords elsewhere: lines such as "A" or "Be" occur in lyrics far more often than one-chord lines.
 */
export function isChordLine(line: string, chordChart = false, knows = knowsChord): boolean {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return false;
  if (!toks.every((t) => knows(t) || BAR_TOKEN.test(t))) return false;
  const chords = toks.filter(knows).length;
  return chords >= 2 || (chords === 1 && (chordChart || toks.some((t) => t.includes('|'))));
}

/** Tabs as the spaces they show as, so that columns count. */
function untabbed(s: string): string {
  if (!s.includes('\t')) return s;
  let out = '';
  for (const c of s) out += c === '\t' ? ' '.repeat(8 - (out.length % 8)) : c;
  return out;
}

/** A line of words with its chords: spaces are tidied, and each chord stays before the same character. */
function placed(raw: string, chords: readonly SongChord[]): SongLine {
  let text = '';
  /** For each character of `raw`, where it is now. */
  const now: number[] = [];
  for (const c of raw) {
    const space = /\s/.test(c);
    for (let i = 0; i < c.length; i++) now.push(text.length);
    if (!space) text += c;
    else if (text && !text.endsWith(' ')) text += ' ';
  }
  text = clip(text.trimEnd(), LYRIC_LINE_MAX);
  return {
    text,
    chords: chords.map(({ at, c }) => ({ at: Math.min(now[at] ?? text.length, text.length), c })),
  };
}

/** ChordPro's `[G]words`. What stands in brackets and is no chord is a chord ordo does not know, or `[*said]`. */
function inlineLine(line: string): SongLine {
  const chords: SongChord[] = [];
  let raw = '';
  let from = 0;
  for (const m of line.matchAll(/\[([^\]]+)\]/g)) {
    raw += line.slice(from, m.index);
    from = m.index + m[0].length;
    const c = clip(m[1]!.trim(), 60);
    if (c) chords.push({ at: raw.length, c });
  }
  raw += line.slice(from);
  return placed(raw, chords);
}

/** A line of chords as it stands over words, by column. A chord over a gap belongs to the word after it. */
function overWords(chordLine: string, words: string, knows = knowsChord): SongLine {
  const below = untabbed(words);
  const chords = [...untabbed(chordLine).matchAll(/\S+/g)]
    .filter((m) => knows(m[0]))
    .map((m) => {
      let at = Math.min(m.index, below.length);
      while (at < below.length && /\s/.test(below[at]!)) at++;
      return { at, c: m[0] };
    });
  return placed(below, chords);
}

/** A line of bars: `G | D/F# | Em7`, `[G] / / / [C] / / /`, or a ChordPro grid. */
export function barLine(line: string, knows = knowsChord): SongLine {
  const chords: SongChord[] = [];
  let text = '';
  for (const t of line.replace(BRACKETED, ' $1 ').trim().split(/\s+/)) {
    if (!t) continue;
    if (knows(t)) chords.push({ at: text.length, c: t });
    else text = clip(`${text}${t} `, 1000);
  }
  // The space before a chord at the end stays.
  if (chords.at(-1)?.at !== text.length) text = text.trimEnd();
  return { text, chords: chords.slice(0, 200), bars: true };
}
/** Whether a line has chords in brackets and nothing to sing. */
const onlyBars = (line: string): boolean =>
  hasBracketChord(line) &&
  line
    .replace(BRACKETED, (_m, c: string) => (knowsChord(c) ? ' ' : ' words '))
    .trim()
    .split(/\s+/)
    .every((t) => !t || BAR_TOKEN.test(t));

/** A direction that stands behind a line's chords: `6m  4  (1)  (To Br.)`. */
function directionBehind(line: string): { chords: string; note: string } | null {
  const m = /^(.*\S)\s+\(([^()]*\p{L}[^()]*)\)\s*$/u.exec(line);
  if (!m || knowsChord(m[2]!) || isChordNumber(m[2]!)) return null;
  return { chords: m[1]!, note: m[2]!.trim() };
}

/**
 * Whether the chords of a text are numbers. Verses are numbered too, and people count in "1 2 3 4": so there must be two
 * lines of several numbers, and a key, bars, or a number that can only be a chord.
 */
function hasNumbers(lines: readonly string[], keyed: boolean): boolean {
  let several = 0;
  let sure = keyed;
  for (const l of lines.slice(0, 5000)) {
    if (l.length > LYRIC_LINE_MAX) continue;
    const bare = directionBehind(l)?.chords ?? l;
    const inline = [...bare.matchAll(BRACKETED)].map((m) => m[1]!).filter(isChordNumber);
    const toks = bare.trim().split(/\s+/);
    const over = toks.every((t) => isChordNumber(t) || BAR_TOKEN.test(t)) ? toks.filter(isChordNumber) : [];
    const n = over.length > 1 ? over : inline;
    if (n.length < 2) continue;
    several++;
    sure ||= n.some((t) => !/^\(?\d\)?$/.test(t)) || (over.length > 1 && bare.includes('|'));
  }
  return several >= 2 && sure;
}

/**
 * The top of a sheet as SongSelect prints it: the title, who wrote it, `(original key: C)`, and
 * `Key - A | Tempo - 81 | Time - 4/4`. It is taken out of `lines`.
 */
function sheetTop(lines: string[]): Pick<ParsedSong, 'title' | 'author' | 'key' | 'tempo' | 'time'> | null {
  const first = lines.findIndex((l) => parseSectionLabel(l));
  const end = Math.min(first < 0 ? lines.length : first, 12);
  for (let i = 0; i < end; i++) {
    const out: NonNullable<ReturnType<typeof sheetTop>> = {};
    const ok = lines[i]!.split('|').every((part) => {
      const m = /^\s*(key|tempo|bpm|time)\s*[-–:=]\s*(\S{1,12})\s*(?:bpm)?\s*$/i.exec(part);
      if (!m) return false;
      const what = m[1]!.toLowerCase();
      const is = m[2]!;
      if (what === 'key' && parseKey(is)) out.key = is;
      else if (what === 'time' && /^\d{1,2}\/\d{1,2}$/.test(is)) out.time = is;
      else if ((what === 'tempo' || what === 'bpm') && /^\d{2,3}(?:\.\d+)?$/.test(is)) out.tempo = Number(is);
      else return false;
      return true;
    });
    if (!ok || !out.key) continue;
    const above = lines
      .slice(0, i)
      .map((l) => l.trim())
      .filter((l) => l && !/^\(?\s*original key\b/i.test(l));
    if (above.length > 3 || above.some((l) => l.startsWith('{'))) return null;
    lines.splice(0, i + 1);
    if (above[0]) out.title = clip(above[0], LYRIC_META_MAX);
    if (above[1])
      out.author = clip(
        above
          .slice(1)
          .join(', ')
          .replace(/\s*\|\s*/g, ', '),
        LYRIC_META_MAX,
      );
    return out;
  }
  return null;
}

/** What a credit line says somebody made. */
const MADE = '(?:words|lyrics?|text|music|tune|melody)';
const CREDIT_BOTH = new RegExp(
  `^${MADE}\\s*(?:and|&|\\+|/|,)\\s*${MADE}\\s*(?:by\\b\\s*:?|[:–-])\\s*(\\S.*)$`,
  'i',
);
const CREDIT_COLON = new RegExp(
  `^(?:(${MADE}|composers?|arr(?:\\.|angers?|angement)?|translat(?:ion|ors?))|(?:song)?writers?|authors?|artists?|written by)\\s*:\\s*(\\S.*)$`,
  'i',
);
const CREDIT_BY = new RegExp(
  `^(?:(${MADE}|composed|arranged|arr\\.?|translated)|written(?: and composed)?|song)\\s+by\\s+(\\S.*)$`,
  'i',
);
/** Words in small letters that may stand in a list of names. */
const AMONG_NAMES =
  /^(?:and|by|words|lyrics|text|music|tune|arr|arranged|alt|trad|traditional|unknown|anonymous|public|domain|de|da|di|du|del|della|van|von|der|den|la|le|el|al|bin|jr|sr)$/;
/** Words that are sung, and are in nobody's name: `Written by Your hand`. */
const NO_NAME = /^(?:you|your|he|his|him|thy|thee|thine|the|my|our|her|us|we|it|its|all)$/i;

/** Credit lines taken at one edge of a song at most. */
const CREDITS_MAX = 12;

/** Whether a text is names and nothing else. In capitals throughout, nothing tells a name from a word. */
function onlyNames(s: string, capitals = false): boolean {
  const words = s.match(/[\p{L}\p{M}'’.]+/gu)?.map((w) => w.replace(/\.$/, '')) ?? [];
  if (!words.length || words.some((w) => NO_NAME.test(w))) return false;
  if (!capitals && /\p{Lu}{3}/u.test(s) && !/\p{Ll}/u.test(s)) return false;
  return words.every((w) => /^[\p{Lu}\p{Lo}]/u.test(w) || AMONG_NAMES.test(w));
}

/**
 * Who made the song, where a line plainly says so: `Words and Music by …`, `Written by …`, `Music: …`, `© 2020 …`.
 * A name alone is none: it could be sung. At an edge of the song (`names`), `Ann Example | Bo Example` is one too.
 */
export function songCredit(line: string, names = false): { author?: string; copyright?: string } | null {
  const whole = line.trim();
  const t = /^\(([^()]+(?:\([^()]*\)[^()]*)*)\)$/.exec(whole)?.[1]?.trim() ?? whole;
  // With chords over it, it is sung: `Music: [G]fills the air`.
  if (!t || t.length > LYRIC_META_MAX || parseSectionLabel(t) || hasBracketChord(t)) return null;
  if (/^(?:©|\(c\)\s*\d{4}|copyright\s*(?:©|\(c\)|:|\d{4}))/i.test(t))
    return { copyright: t.replace(/^©\s*/, '') };
  const both = CREDIT_BOTH.exec(t);
  if (both && (onlyNames(both[1]!, true) || /[:–-]\s*$/.test(t.slice(0, -both[1]!.length))))
    return { author: both[1]! };
  const colon = CREDIT_COLON.exec(t);
  if (colon) return { author: colon[1] ? t : colon[2]! };
  // One name could be a word with a capital, and `Written By Grace Alone` a line with capitals all over.
  const by = CREDIT_BY.exec(t);
  if (by && / by\s/.test(t) && /\S\s+\S/.test(by[2]!) && onlyNames(by[2]!))
    return { author: by[1] ? t : by[2]! };
  const parts = names && t.includes('|') ? t.split('|').map((x) => x.trim()) : [];
  if (parts.length > 1 && parts.every((x) => /\p{L}{3}/u.test(x) && onlyNames(x) && !parseSectionLabel(x)))
    return { author: t };
  return null;
}

/**
 * The credit lines at the edges of a song, taken out of `lines`: under its title, before anything that is sung, and
 * at its end, where the licence lines stand (`footed`).
 */
function takeCredits(
  lines: string[],
  titled: boolean,
  footed: boolean,
): { author: string[]; copyright?: string } {
  const out: ReturnType<typeof takeCredits> = { author: [] };
  let left = CREDITS_MAX;
  const take = (i: number, names: boolean): boolean => {
    if (left-- <= 0) return false;
    const c = songCredit(lines[i]!, names);
    if (!c) return false;
    if (c.author) out.author.push(c.author);
    out.copyright ??= c.copyright;
    lines.splice(i, 1);
    return true;
  };
  const after = (i: number) => lines.slice(i + 1).filter((l) => l.trim());
  const sectionNext = (i: number) => !!parseSectionLabel(after(i)[0] ?? '');
  /** Over the title: a section follows, or one line (the title, or one more credit) and then a section. */
  const overTitle = (i: number) => {
    const next = after(i);
    return next.slice(0, 2).some((l) => parseSectionLabel(l));
  };
  let title = titled;
  for (let i = 0; i < lines.length; ) {
    const t = lines[i]!.trim();
    if (!t) i++;
    else if (parseSectionLabel(t)) break;
    else if (t.startsWith('{')) {
      title ||= /^\{\s*(?:title|t)\b/i.test(t);
      i++;
    } else if (!title && !(songCredit(t) && CREDIT_BOTH.test(t) && overTitle(i))) {
      title = true;
      i++;
    } else if (!take(i, true)) {
      // `By …` opens many a lyric. Right between the title and a section it is who wrote it.
      const by = /^(?:written )?by:?\s+(\S.*)$/i.exec(t)?.[1];
      if (!by || t.length > LYRIC_META_MAX || left <= 0 || !onlyNames(by) || !sectionNext(i)) break;
      out.author.push(by);
      lines.splice(i, 1);
    }
  }
  const first = lines.findIndex((l) => l.trim());
  const end: string[] = [];
  left = CREDITS_MAX;
  const top = out.author;
  for (let i = lines.length - 1; i > first; i--) {
    if (!lines[i]!.trim()) continue;
    out.author = [];
    if (!take(i, footed)) break;
    end.unshift(...out.author);
  }
  out.author = [...top, ...end];
  return out;
}

/** A word that a sheet pulls apart to make room for its chords, whole again: `de - clare`. */
function joined(l: SongLine): SongLine {
  let { text, chords } = l;
  for (;;) {
    const m = /(?<=\p{L}) - (?=\p{Ll})/u.exec(text);
    if (!m) return { ...l, text, chords };
    const at = m.index;
    text = text.slice(0, at) + text.slice(at + 3);
    chords = chords.map((c) => ({ ...c, at: c.at <= at ? c.at : Math.max(at, c.at - 3) }));
  }
}

/** Whether line `i` is a title over the song: a section comes next, or it is the `title` with an empty line under it. */
function standsAsTitle(lines: readonly string[], i: number, title: string): boolean {
  const next = lines.slice(i + 1).find((l) => l.trim());
  if (next && (parseSectionLabel(next) || /^\s*\{(?!words:)/i.test(next))) return true;
  return normLine(lines[i]!) === normLine(title) && !lines[i + 1]?.trim();
}

/**
 * Parse plain lyrics, SongSelect's lyrics text export, or ChordPro.
 * Chords, in brackets or on a line over the words, are taken out of the lyrics and kept with their place in `chart`. A section
 * with chords and no words stays, for the band only (prd/16 SONG-4).
 *
 * A repeated label (`Chorus` again) repeats the section in `order`; when its lyrics differ from the first
 * occurrence it becomes the next free numbered section (`Chorus 2`) instead.
 *
 * Chords written as numbers become chords in the key the file names, or else in `numbersIn`.
 *
 * `title` is the one a person gave. The first line is then a title only where it stands like one; else it is sung.
 */
export function parseLyrics(input: string, numbersIn?: string, title?: string): ParsedSong {
  const lines = normalizeInput(input).split('\n');
  const song: ParsedSong = { sections: [], order: [] };
  const letters = hasBracketChord(input) || lines.some((l) => isChordLine(l));
  const top = sheetTop(lines);
  const named = top?.key ?? /^\s*\{\s*key\s*:?\s*([^}\s]{1,20})\s*\}/im.exec(input)?.[1];
  const numbered = !letters && hasNumbers(lines, !!parseKey(named));
  const chordChart = letters || numbered;
  const knows = numbered ? isChordNumber : knowsChord;
  /** `[C]` alone on its line is a chord, unless the file names its sections that way: `[V1]`, `[C]`, `[B]`. */
  const lettersAreChords =
    hasBracketChord(input) &&
    !/^\s*\[(?:V|PC)\d?\]\s*$/m.test(input) &&
    /[^\]\s]\s*\[|\]\s*[^[\s]/.test(input);
  /** The section being collected; `_repeatOf` is set while re-reading an existing label. */
  type Cur = ParsedSection & { _repeatOf?: ParsedSection; _orderIndex: number; _repeat: number };
  const ctx: { current: Cur | null } = { current: null };
  let stanza: string[] = [];
  let sawDirectiveTitle = false;
  let sawDirective = false;
  /** Inside `{start_of_grid}` or `{start_of_tab}`. */
  let inside: 'grid' | 'tab' | undefined;
  let flow = '';
  /** A line of chords that waits for the words under it. */
  let over: string | undefined;
  const addChart = (l: SongLine) => {
    if (!ctx.current) startSection('Intro', 'I');
    const cur = ctx.current!;
    cur.chart ??= [];
    if (cur.chart.length < 2000) cur.chart.push(l);
  };
  /** What stood behind those chords, `(To Br.)`, said after their line. */
  let behind: string | undefined;
  const sayBehind = () => {
    if (behind) addChart({ text: '', chords: [], note: clip(behind, 300) });
    behind = undefined;
  };
  /** Lines of two chords or more, and those that have more than one space anywhere. */
  let wide = 0;
  let spaced = 0;
  const letGo = () => {
    if (over !== undefined) addChart(barLine(over, knows));
    over = undefined;
    sayBehind();
  };
  const flush = () => {
    letGo();
    if (ctx.current && stanza.length) ctx.current.stanzas.push(stanza);
    stanza = [];
  };
  /** A repeated label has been fully read: keep it as a repeat, or promote differing lyrics to a new section. */
  const settle = () => {
    const cur = ctx.current;
    if (!cur?._repeatOf) return;
    const existing = cur._repeatOf;
    const words = cur.stanzas.length > 0;
    // The chords may stand over a later time only.
    if (
      words &&
      !existing.chart?.some((l) => l.chords.length) &&
      sameStanzas(cur.stanzas, existing.stanzas) &&
      cur.chart
    )
      existing.chart = cur.chart;
    if (
      words ? sameStanzas(cur.stanzas, existing.stanzas) : existing.stanzas.length || sameBars(cur, existing)
    )
      return;
    const { base } = splitLabel(existing.label);
    const twin = song.sections.find(
      (sec) =>
        sec !== existing &&
        splitLabel(sec.label).base === base &&
        sameStanzas(sec.stanzas, cur.stanzas) &&
        (words || sameBars(sec, cur)),
    );
    let label: string;
    if (twin) label = twin.label;
    else {
      label = nextFreeLabel(
        base,
        song.sections.map((sec) => sec.label),
      );
      const short = parseSectionLabel(label)?.short ?? label;
      const next: ParsedSection = { label, short, stanzas: cur.stanzas };
      if (cur.chart?.length) next.chart = cur.chart;
      song.sections.push(next);
    }
    for (let i = 0; i < cur._repeat; i++) song.order[cur._orderIndex + i] = label;
  };
  /** The name of the section that a line begins, if it begins one. */
  const begins = (raw: string): string | undefined => {
    const line = raw.trim();
    const alone = /^\[([^\][]+)\]$/.exec(line)?.[1];
    if (alone && lettersAreChords && knowsChord(alone)) return undefined;
    const name = parseSectionLabel(line)?.label;
    const dir = name ? null : parseDirective(line);
    const key = dir && (CHORDPRO_SECTION_DIRECTIVES[dir.name] ?? dir.name);
    if (!dir || !key?.startsWith('start_of_')) return name;
    const kind = key.slice('start_of_'.length);
    const named = /^label\s*=\s*["'](.*)["']/i.exec(dir.val)?.[1] ?? dir.val;
    return parseSectionLabel(named || (kind === 'verse' ? 'Verse 1' : kind))?.label;
  };
  const given = new Set(lines.flatMap((l) => begins(l) ?? []));
  /** Words before the first label: they take no name that the text gives to others, so Verse 1 stays Verse 1. */
  const startUnnamed = () => {
    const free = ['Verse 1', 'Intro', 'Misc'].find((x) => !given.has(x)) ?? nextFreeLabel('Misc', [...given]);
    startSection(free, parseSectionLabel(free)!.short);
  };
  const startSection = (label: string, short: string, repeat = 1) => {
    flush();
    settle();
    const existing = song.sections.find((s) => s.label === label);
    const orderIndex = song.order.length;
    for (let i = 0; i < repeat; i++) song.order.push(label);
    if (existing && (existing.stanzas.length > 0 || existing.chart?.length)) {
      ctx.current = {
        label,
        short,
        stanzas: [],
        _repeatOf: existing,
        _orderIndex: orderIndex,
        _repeat: repeat,
      };
      return;
    }
    const next: Cur = existing
      ? Object.assign(existing, { _orderIndex: orderIndex, _repeat: repeat })
      : { label, short, stanzas: [], _orderIndex: orderIndex, _repeat: repeat };
    ctx.current = next;
    if (!existing) song.sections.push(next);
  };
  /** `{sov}` / `{start_of_verse}` without a name: the next free verse number. */
  const startDirectiveSection = (kind: string, val: string) => {
    let lbl = parseSectionLabel(val || kind);
    if (!lbl) return;
    if (!val && /^verse$/i.test(kind)) {
      const label = nextFreeLabel(
        'Verse',
        song.sections.map((s) => s.label),
      );
      lbl = parseSectionLabel(label) ?? lbl;
    }
    startSection(lbl.label, lbl.short, lbl.repeat);
  };

  // Footer detection for SongSelect text exports: everything from "CCLI Song #" on, else trailing licence lines.
  const footer: string[] = [];
  const songLine = lines.findIndex((l) => /^\s*ccli\s*song\s*#?/i.test(l));
  if (songLine >= 0) {
    footer.push(
      ...lines
        .splice(songLine)
        .map((l) => l.trim())
        .filter(Boolean),
    );
  } else {
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i]!.trim();
      if (!l) continue;
      if (/^©|copyright|^for use solely|^ccli/i.test(l)) {
        footer.unshift(l);
        lines.splice(i, 1);
        continue;
      }
      break;
    }
  }
  const authorLine = songLine >= 0 ? footer[1] : undefined;
  if (authorLine && !/©|copyright|^for use|^ccli/i.test(authorLine))
    song.author = clip(authorLine, LYRIC_META_MAX);
  for (const f of footer) {
    const m = /ccli\s*(?:song)?\s*#?\s*(\d{3,})/i.exec(f);
    if (m && !/license/i.test(f)) song.ccli = clip(m[1]!, LYRIC_META_MAX);
    if (/©|copyright/i.test(f)) song.copyright = clip(f.replace(/^©\s*/, ''), LYRIC_META_MAX);
  }

  if (top) {
    const { author, ...rest } = top;
    Object.assign(song, rest);
    song.author ??= author;
  }
  const credits = takeCredits(lines, !!top?.title, footer.length > 0);
  if (credits.copyright) song.copyright ??= clip(credits.copyright, LYRIC_META_MAX);
  let lineIndex = 0;
  for (const raw of lines) {
    lineIndex++;
    const line = raw.trimEnd();
    // `{words: A}`: somebody said that this line is no chord (songMerge.ts `lineIsWords`).
    const sung = /^\{words:\s?(.+)\}$/i.exec(line.trim())?.[1];
    if (sung) {
      if (!ctx.current) startUnnamed();
      const cur = ctx.current as unknown as Cur;
      const read =
        over === undefined ? { text: clip(sung, LYRIC_LINE_MAX), chords: [] } : overWords(over, sung, knows);
      over = undefined;
      (cur.chart ??= []).push(read);
      sayBehind();
      stanza.push(read.text);
      continue;
    }
    const dir = parseDirective(line.trim());
    if (dir) {
      sawDirective = true;
      letGo();
      const short = CHORDPRO_SECTION_DIRECTIVES[dir.name];
      const key = short ?? dir.name;
      const val = clip(dir.val, LYRIC_META_MAX);
      if (key === 'title' || key === 't') {
        song.title = val;
        sawDirectiveTitle = true;
      } else if (
        key === 'artist' ||
        key === 'author' ||
        key === 'composer' ||
        key === 'subtitle' ||
        key === 'st'
      ) {
        song.author = song.author ?? val;
      } else if (key === 'ccli') song.ccli = val;
      else if (key === 'copyright') song.copyright = val;
      else if (key === 'key') {
        // A second one inside the song changes the key from there on.
        const k = song.key && song.sections.length ? keyInLine(val) : undefined;
        if (k && k !== song.key) addChart({ text: '', chords: [], key: k });
        else song.key ??= clip(val, 20) || undefined;
      } else if (key === 'tempo') {
        const bpm = Number(val);
        song.tempo = Number.isFinite(bpm) && bpm > 0 && bpm <= 1000 ? bpm : undefined;
      } else if (key === 'time') song.time = clip(val, 20) || undefined;
      else if (key === 'capo') {
        const fret = Number.parseInt(val, 10);
        song.capo = fret >= 1 && fret <= 11 ? fret : undefined;
      } else if (key === 'flow') flow = dir.val;
      else if (key === 'keychange') {
        const k = keyInLine(val);
        if (k) addChart({ text: '', chords: [], key: k });
      } else if (key === 'direction' || key === 'guitar_comment' || key === 'gc') {
        if (val) addChart({ text: '', chords: [], note: clip(val, 300) });
      } else if (key === 'chorus') {
        if (song.sections.some((s) => s.label === 'Chorus')) startSection('Chorus', 'C');
      } else if (key === 'c' || key === 'comment' || key === 'ci' || key === 'comment_italic') {
        const lbl = parseSectionLabel(val);
        if (lbl) startSection(lbl.label, lbl.short, lbl.repeat);
        else if (val && ctx.current) addChart({ text: '', chords: [], note: clip(val, 300) });
      } else if (key.startsWith('start_of_')) {
        const kind = key.replace('start_of_', '');
        const named = /^label\s*=\s*["'](.*)["']/i.exec(val)?.[1] ?? val;
        if (kind === 'grid' || kind === 'tab') {
          inside = kind;
          const lbl = parseSectionLabel(named);
          if (lbl) startSection(lbl.label, lbl.short, lbl.repeat);
        } else startDirectiveSection(kind === 'part' ? named : kind, named);
      } else if (key.startsWith('end_of_')) {
        flush();
        inside = undefined;
      }
      continue;
    }
    if (inside === 'tab' || (sawDirective && /^\s*#/.test(line))) continue;
    if (inside === 'grid') {
      if (line.trim()) addChart(barLine(line));
      continue;
    }
    const alone = /^\s*\[([^\][]+)\]\s*$/.exec(line)?.[1];
    const label = alone && lettersAreChords && knowsChord(alone) ? null : parseSectionLabel(line);
    if (label) {
      startSection(label.label, label.short, label.repeat);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    // Title heuristic: first non-empty line of a plain/SongSelect file before any section.
    if (
      !ctx.current &&
      !sawDirectiveTitle &&
      !song.title &&
      song.sections.length === 0 &&
      lineIndex <= 3 &&
      (!title?.trim() || standsAsTitle(lines, lineIndex - 1, title))
    ) {
      song.title = clip(line.trim(), LYRIC_META_MAX);
      continue;
    }
    if (!ctx.current) startUnnamed();
    const cur = ctx.current as unknown as Cur;
    const aside = chordChart ? directionBehind(line) : null;
    const played = aside && isChordLine(aside.chords, false, knows) ? aside.chords : line;
    if (isChordLine(played, chordChart, knows)) {
      letGo();
      over = played;
      behind = played === line ? undefined : aside?.note;
      if (!line.includes('|') && played.trim().split(/\s+/).length > 1) {
        wide++;
        if (/^\s|\s{2}|\t/.test(played)) spaced++;
      }
      continue;
    }
    const again = chordChart && /^\s*\(\s*(repeat\b[^()]*)\)\s*$/i.exec(line)?.[1];
    if (again) {
      letGo();
      addChart({ text: '', chords: [], note: clip(again.trim(), 300) });
      continue;
    }
    if (onlyBars(line)) {
      letGo();
      addChart(barLine(line));
      continue;
    }
    const read0 =
      over !== undefined && !hasBracketChord(line) ? overWords(over, line, knows) : inlineLine(line);
    const read = top || numbered ? joined(read0) : read0;
    if (over !== undefined && hasBracketChord(line)) letGo();
    over = undefined;
    if (!read.text) {
      // `[Repeat chorus]` alone says what to do; it is no chord.
      const said = read.chords.map((c) => c.c.replace(/^\*/, '')).join(' ');
      if (read.chords.some((c) => knowsChord(c.c))) addChart({ ...read, bars: true });
      else if (said) addChart({ text: '', chords: [], note: clip(said, 300) });
      continue;
    }
    cur.chart ??= [];
    if (cur.chart.length < 2000) cur.chart.push(read);
    sayBehind();
    stanza.push(read.text);
  }
  flush();
  settle();
  const makers = [song.author, ...credits.author].filter((a) => a !== undefined);
  if (makers.length) song.author = clip([...new Set(makers)].join(' | '), LYRIC_META_MAX);
  if (wide > 1 && !spaced) song.flat = true;
  if (numbered) {
    const known = parseKey(song.key);
    const key = known ?? parseKey(numbersIn) ?? parseKey('C')!;
    song.numbers = known ? 'keyed' : 'noKey';
    if (!known) song.key = keyName(key);
    for (const s of song.sections) {
      let here = key;
      for (const l of s.chart ?? []) {
        here = parseKey(l.key) ?? here;
        l.chords = l.chords.map((c) => ({ ...c, c: chordFromNumber(c.c, here) }));
      }
    }
  }
  // A chart says more than the slides do: chords, bars, a direction, a key. Otherwise the slides are all there is.
  for (const s of song.sections)
    if (!s.chart?.some((l) => l.chords.length || l.note || l.key)) delete s.chart;
  song.sections = song.sections.filter((s) => s.stanzas.length > 0 || s.chart?.some((l) => l.chords.length));
  song.order = song.order.filter((l) => song.sections.some((s) => s.label === l));
  if (flow) {
    const order = flowOrder(flow, song.sections);
    if (order.length) Object.assign(song, { order, flow: true });
  }
  if (!song.key) {
    const k = guessKey(
      song.sections.flatMap((s) => (s.chart ?? []).flatMap((l) => l.chords.map((c) => c.c))),
    );
    if (k) Object.assign(song, { key: k, keyGuessed: true });
  }
  for (const sec of song.sections) {
    const c = sec as Partial<Cur>;
    delete c._orderIndex;
    delete c._repeat;
    delete c._repeatOf;
  }
  return song;
}

/**
 * Line breaks unified to `\n`; the Unicode line and paragraph separators become line breaks; byte-order marks
 * and control characters other than tab are removed (they come from mis-decoded files, never from lyrics).
 */
function normalizeInput(input: string): string {
  return (
    input
      .replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f\ufeff\ufff9-\ufffb]/g, '')
  );
}

/** A ChordPro directive line `{name}` / `{name: value}` (parsed without backtracking regexes). */
function parseDirective(t: string): { name: string; val: string } | null {
  if (t.length < 3 || t[0] !== '{' || t[t.length - 1] !== '}') return null;
  const inner = t.slice(1, -1).trim();
  let end = 0;
  while (end < inner.length && end <= 40 && /[a-z_\d]/i.test(inner[end]!)) end++;
  const name = inner.slice(0, end);
  const rest = inner.slice(end).trimStart();
  // `{name: value}`, `{name value}` and `{name}`
  if (!name || name.length > 40 || !/^[a-z]/i.test(name)) return null;
  if (rest && rest[0] !== ':' && !/\s/.test(inner[end]!)) return null;
  const dir = { name: name.toLowerCase(), val: rest.replace(/^:/, '').trim() };
  if (dir.name !== 'meta') return dir;
  const [what = '', ...value] = dir.val.split(/\s+/);
  return { name: what.toLowerCase(), val: value.join(' ') };
}

const keyInLine = (val: string): string | undefined => (parseKey(val) ? val : undefined);

function sameBars(a: Pick<ParsedSection, 'chart'>, b: Pick<ParsedSection, 'chart'>): boolean {
  const flat = (s: Pick<ParsedSection, 'chart'>) =>
    (s.chart ?? []).flatMap((l) => l.chords.map((c) => c.c)).join(' ');
  return !a.chart?.length || flat(a) === flat(b);
}

/** WorshipTools' `{flow: V1 C V2 C B C}`: the order by short names. One that names a section the song has not is not used. */
function flowOrder(flow: string, sections: readonly ParsedSection[]): string[] {
  const out: string[] = [];
  for (const t of flow.split(/[\s,]+/).filter(Boolean)) {
    const l = parseSectionLabel(t);
    if (!l) return [];
    const { base, n } = splitLabel(l.label);
    const hit =
      sections.find((s) => s.label === l.label) ??
      (n <= 1
        ? sections.find((s) => splitLabel(s.label).base === base && splitLabel(s.label).n <= 1)
        : undefined);
    if (!hit) return [];
    for (let i = 0; i < (l.repeat ?? 1) && out.length < 1000; i++) out.push(hit.label);
  }
  return out;
}

/** Split a section's stanzas into slide texts. Stanzas longer than linesPerSlide are chunked. */
export function sectionSlideTexts(section: ParsedSection, linesPerSlide: number): string[] {
  const out: string[] = [];
  for (const st of section.stanzas) {
    if (st.length <= linesPerSlide) {
      out.push(st.join('\n'));
      continue;
    }
    for (let i = 0; i < st.length; i += linesPerSlide) out.push(st.slice(i, i + linesPerSlide).join('\n'));
  }
  return out;
}

export function lyricSlide(text: string, theme: Pick<Theme, 'lyricBox' | 'text'> = DEFAULT_THEME): Slide {
  const objId = newId();
  return {
    id: newId(),
    objects: [
      { id: objId, type: 'text', box: { ...theme.lyricBox }, text, style: { ...theme.text }, opacity: 1 },
    ],
    lyricObjectId: objId,
  };
}

export function titleSectionId(presentationId: string): string {
  return `${presentationId}:title-sec`;
}

export function titleSlideId(presentationId: string): string {
  return `${presentationId}:title`;
}

export function isTitleSectionId(id: string): boolean {
  return id.endsWith(':title-sec');
}

export function isTitleSlideId(id: string): boolean {
  return id.endsWith(':title');
}

/** Format full multi-line song attribution & CCLI credit block for the audience title slide. */
export function formatSongCredits(meta: Presentation['meta'], ccliLicense?: string): string {
  const lines: string[] = [];
  const author = meta.author?.trim();
  if (author) lines.push(clip(author, LYRIC_META_MAX));
  const legal: string[] = [];
  const copy = meta.copyright?.trim();
  if (copy) {
    const withSym = /^©|^copyright\b/i.test(copy) ? copy : `© ${copy}`;
    legal.push(clip(withSym, LYRIC_META_MAX));
  }
  const ccli = meta.ccli?.trim().replace(/^#/, '');
  if (ccli) legal.push(`CCLI Song #${clip(ccli, 60)}`);
  const lic = ccliLicense?.trim().replace(/^#/, '');
  if (lic) legal.push(`CCLI License #${clip(lic, 60)}`);
  if (legal.length > 0) lines.push(legal.join(' · '));
  return lines.join('\n');
}

/** Compact single-line credit summary so 2-line livestream lower thirds fit cleanly under the song title. */
export function formatSongStreamCredits(meta: Presentation['meta'], ccliLicense?: string): string {
  const parts: string[] = [];
  const author = meta.author?.trim();
  if (author) parts.push(clip(author, 120));
  const ccli = meta.ccli?.trim().replace(/^#/, '');
  if (ccli) parts.push(`CCLI #${clip(ccli, 40)}`);
  const lic = ccliLicense?.trim().replace(/^#/, '');
  if (lic) parts.push(`Lic #${clip(lic, 40)}`);
  if (parts.length === 0 && meta.copyright?.trim()) {
    const copy = meta.copyright.trim();
    parts.push(clip(/^©|^copyright\b/i.test(copy) ? copy : `© ${copy}`, 120));
  }
  return parts.join(' · ');
}

/** Build the deterministic auto-generated title slide for a song from its title, metadata, and theme. */
export function songTitleSlide(
  p: Pick<Presentation, 'id' | 'title' | 'meta'>,
  opts: { theme?: Pick<Theme, 'lyricBox' | 'text'>; ccliLicense?: string } = {},
): Slide {
  const theme = opts.theme ?? DEFAULT_THEME;
  const box = theme.lyricBox;
  const titleText = clip(p.title.trim() || 'Untitled song', LYRIC_META_MAX);
  const credits = formatSongCredits(p.meta, opts.ccliLicense);
  const streamSub = formatSongStreamCredits(p.meta, opts.ccliLicense);
  const titleObjId = `${p.id}:title-obj`;
  const creditsObjId = `${p.id}:credits-obj`;
  const titleFontSize = Math.min(200, Math.max(40, Math.round(theme.text.fontSizePx * 1.12)));

  if (!credits) {
    return {
      id: titleSlideId(p.id),
      objects: [
        {
          id: titleObjId,
          type: 'text',
          box: { ...box },
          text: titleText,
          style: {
            ...theme.text,
            fontSizePx: titleFontSize,
            align: 'center',
            valign: 'middle',
            autofit: 'shrink',
          },
          opacity: 1,
        },
      ],
      lyricObjectId: titleObjId,
      bottomThirdText: titleText,
    };
  }

  const gap = Math.max(16, Math.round(box.h * 0.04));
  const titleH = Math.max(120, Math.round(box.h * 0.6));
  const creditsY = box.y + titleH + gap;
  const creditsH = Math.max(80, box.h - titleH - gap);
  const creditsFontSize = Math.max(24, Math.min(42, Math.round(theme.text.fontSizePx * 0.36)));

  return {
    id: titleSlideId(p.id),
    objects: [
      {
        id: titleObjId,
        type: 'text',
        box: { ...box, h: titleH },
        text: titleText,
        style: {
          ...theme.text,
          fontSizePx: titleFontSize,
          align: 'center',
          valign: 'bottom',
          autofit: 'shrink',
        },
        opacity: 1,
      },
      {
        id: creditsObjId,
        type: 'text',
        box: { ...box, y: creditsY, h: creditsH },
        text: credits,
        style: {
          ...theme.text,
          fontWeight: 500,
          fontSizePx: creditsFontSize,
          lineHeight: 1.35,
          align: 'center',
          valign: 'top',
          transform: 'none',
          autofit: 'shrink',
          ...(theme.text.outline
            ? { outline: { ...theme.text.outline, width: Math.min(2, theme.text.outline.width) } }
            : {}),
        },
        opacity: 0.86,
      },
    ],
    lyricObjectId: titleObjId,
    bottomThirdText: streamSub ? `${titleText}\n${streamSub}` : titleText,
  };
}

/**
 * Materialize the dynamic Title section on a song presentation when `p.meta.titleSlide` is enabled.
 * Idempotent: calling it again refreshes the title slide in place without duplicating the section or step.
 */
export function withSongTitleSlide(
  p: Presentation,
  opts: { themes?: readonly Theme[]; theme?: Pick<Theme, 'lyricBox' | 'text'>; ccliLicense?: string } = {},
): Presentation {
  const secId = titleSectionId(p.id);
  if (p.kind !== 'song' || !p.meta.titleSlide) {
    if (!p.sections.some((s) => s.id === secId)) return p;
    return {
      ...p,
      sections: p.sections.filter((s) => s.id !== secId),
      arrangements: p.arrangements.map((a) => ({
        ...a,
        sectionIds: a.sectionIds.filter((id) => id !== secId),
      })),
    };
  }
  const resolvedTheme =
    opts.theme ??
    (p.themeId ? opts.themes?.find((t) => t.id === p.themeId) : undefined) ??
    opts.themes?.[0] ??
    DEFAULT_THEME;
  const titleSec: Section = {
    id: secId,
    label: 'Title',
    short: 'TTL',
    slides: [songTitleSlide(p, { theme: resolvedTheme, ccliLicense: opts.ccliLicense })],
  };
  if (p.sections[0]?.id === secId) {
    return {
      ...p,
      sections: [titleSec, ...p.sections.slice(1)],
    };
  }
  const restSections = p.sections.filter((s) => s.id !== secId);
  const authoring = restSections.map((s) => s.id);
  const arrangements =
    p.arrangements.length > 0
      ? p.arrangements.map((a) => ({
          ...a,
          sectionIds: a.sectionIds.includes(secId) ? a.sectionIds : [secId, ...a.sectionIds],
        }))
      : [{ id: `${p.id}:default-arr`, name: 'Default', sectionIds: [secId, ...authoring] }];
  return {
    ...p,
    sections: [titleSec, ...restSections],
    arrangements,
  };
}

/** Create a reusable Blank section (1 empty slide) for intros, instrumentals, or song transitions. */
export function songBlankSection(
  theme: Pick<Theme, 'lyricBox' | 'text'> = DEFAULT_THEME,
  label = 'Blank',
  short = 'BLK',
): Section {
  return {
    id: newId(),
    label,
    short,
    slides: [lyricSlide('', theme)],
  };
}

/** Build a song presentation from parsed lyrics. */
export function songFromParsed(
  parsed: ParsedSong,
  opts: {
    title?: string;
    linesPerSlide?: number;
    theme?: Theme;
    source?: Presentation['source'];
    titleSlide?: boolean;
    /** The text it is from, kept so that it can be read again (IN-7). */
    original?: { name: string; text: string };
  } = {},
): Presentation {
  const lps = opts.linesPerSlide ?? 2;
  const theme = opts.theme ?? DEFAULT_THEME;
  const sections: Section[] = parsed.sections.map((ps) => ({
    id: newId(),
    label: ps.label,
    short: ps.short,
    slides: sectionSlideTexts(ps, lps).map((t) => lyricSlide(t, theme)),
    ...(ps.chart ? { chart: ps.chart } : {}),
  }));
  const byLabel = new Map(sections.map((s) => [s.label, s.id]));
  const authoring = sections.map((s) => s.id);
  const orderIds = parsed.order.map((l) => byLabel.get(l)!).filter(Boolean);
  const arrangements = [
    {
      id: newId(),
      name: 'Default',
      sectionIds: orderIds.length > authoring.length || parsed.flow ? orderIds : authoring,
    },
  ];
  return {
    id: newId(),
    rev: 1,
    title: opts.title ?? parsed.title ?? 'Untitled song',
    kind: 'song',
    meta: {
      author: parsed.author,
      ccli: parsed.ccli,
      copyright: parsed.copyright,
      key: parsed.keyGuessed ? undefined : parsed.key,
      tempo: parsed.tempo,
      ...(parsed.time ? { time: parsed.time } : {}),
      ...(parsed.capo ? { capo: parsed.capo } : {}),
      ...(opts.titleSlide ? { titleSlide: true } : {}),
      ...(opts.original && opts.original.text.length <= 200_000 && parsed.sections.some((s) => s.chart)
        ? { original: { name: opts.original.name.slice(0, 300), text: opts.original.text } }
        : {}),
      tags: [],
    },
    themeId: opts.theme?.id,
    sections,
    arrangements,
    linesPerSlide: lps,
    source: opts.source ?? { kind: 'paste' },
    archived: false,
  };
}

export function textStyleWith(base: TextStyle, patch: Partial<TextStyle>): TextStyle {
  return { ...base, ...patch };
}
export type { Box };
