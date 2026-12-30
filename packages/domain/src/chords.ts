/**
 * Chords as a musician reads them (prd/16 SONG-7 to SONG-9): what a chord symbol is, what it is in another key, with a capo
 * and as a number. A symbol nobody here understands is left as it was typed.
 */
const LETTERS = 'CDEFGAB';
const NATURAL = [0, 2, 4, 5, 7, 9, 11];

/** A note by its letter (0 = C) and its sharps (+) or flats (-). */
type Note = { letter: number; acc: number };
export type Chord = { root: Note; quality: string; bass?: Note };
export type SongKey = { tonic: Note; minor: boolean };

const NOTE = '[A-G](?:##|bb|[#b♯♭])?';
const QUALITY =
  '(?:maj|min|dim|aug|sus|add|alt|omit|no|M|m|[°ºøØΔ+]|-(?=\\d|$|/|\\()|[#b♯♭]?\\d{1,2}|[(),])*';
const CHORD_RE = new RegExp(`^(${NOTE})(${QUALITY})(?:/(${NOTE}))?$`);
const KEY_RE = new RegExp(`^(${NOTE})\\s*(m|min|minor|-)?(?:\\s*(?:maj|major))?$`, 'i');
/** The longest chord symbol that is looked at; also what a chart keeps of one. */
export const CHORD_MAX = 60;

const mod = (n: number, m: number) => ((n % m) + m) % m;
const pitch = (n: Note) => mod(NATURAL[n.letter]! + n.acc, 12);

function noteOf(s: string): Note {
  const acc = s.slice(1);
  return {
    letter: LETTERS.indexOf(s[0]!.toUpperCase()),
    acc: acc === '' ? 0 : /^[b♭]/.test(acc) ? -acc.length : acc.length,
  };
}
const nameOf = (n: Note) => LETTERS[n.letter]! + (n.acc < 0 ? 'b'.repeat(-n.acc) : '#'.repeat(n.acc));

export function parseChord(s: string): Chord | null {
  if (s.length > CHORD_MAX) return null;
  const m = CHORD_RE.exec(s);
  if (!m) return null;
  return { root: noteOf(m[1]!), quality: m[2]!, ...(m[3] ? { bass: noteOf(m[3]) } : {}) };
}

/** "No chord": understood, and the same in every key. */
export const isNoChord = (s: string): boolean => /^N\.?\s?C\.?$/i.test(s);

export function parseKey(s: string | undefined): SongKey | null {
  const m = s && s.length <= 20 ? KEY_RE.exec(s.trim()) : null;
  return m && /[A-G]/.test(m[1]![0]!) ? { tonic: noteOf(m[1]!), minor: !!m[2] && m[2] !== 'M' } : null;
}
export const keyName = (k: SongKey): string => nameOf(k.tonic) + (k.minor ? 'm' : '');

/** The keys there are to choose from; the two that are written in two ways are there twice. */
export const MAJOR_KEYS = [
  'C',
  'C#',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
] as const;
export const MINOR_KEYS = [
  'Cm',
  'C#m',
  'Dm',
  'D#m',
  'Ebm',
  'Em',
  'Fm',
  'F#m',
  'Gm',
  'G#m',
  'Am',
  'Bbm',
  'Bm',
] as const;
export const keysLike = (k: SongKey): readonly string[] => (k.minor ? MINOR_KEYS : MAJOR_KEYS);

/** Of two spellings, the one a band reads more often. */
const usual = (k: string) => k !== 'C#' && k !== 'Gb' && k !== 'D#m';

/** The key `steps` half steps higher, as it is usually written. */
export function keyAt(k: SongKey, steps: number): SongKey {
  if (mod(steps, 12) === 0) return k;
  const want = mod(pitch(k.tonic) + steps, 12);
  const name = keysLike(k).find((x) => usual(x) && pitch(parseKey(x)!.tonic) === want)!;
  return parseKey(name)!;
}
/** Half steps up from one key to the other, 0 to 11. */
export const stepsBetween = (from: SongKey, to: SongKey): number =>
  mod(pitch(to.tonic) - pitch(from.tonic), 12);

/** Sharps (+) or flats (-) a key is written with. */
function signature(k: SongKey): number {
  const fifths = [0, 2, 4, -1, 1, 3, 5][k.tonic.letter]! + 7 * k.tonic.acc;
  return k.minor ? fifths - 3 : fifths;
}

/** A note as people write it in this key: never B#, Fb or a double sign, and E# or Cb only where the key has them. */
function plain(n: Note, k: SongKey): Note {
  const name = nameOf(n);
  const sig = signature(k);
  if (Math.abs(n.acc) < 2 && name !== 'B#' && name !== 'Fb') {
    if (name === 'E#' ? sig >= 6 : name === 'Cb' ? sig <= -6 : true) return n;
  }
  const p = pitch(n);
  const natural = NATURAL.indexOf(p);
  if (natural >= 0) return { letter: natural, acc: 0 };
  return sig < 0
    ? { letter: NATURAL.indexOf(mod(p + 1, 12)), acc: -1 }
    : { letter: NATURAL.indexOf(mod(p - 1, 12)), acc: 1 };
}

function moved(n: Note, from: SongKey, to: SongKey): Note {
  const letter = mod(n.letter + to.tonic.letter - from.tonic.letter, 7);
  let acc = mod(pitch(n) + stepsBetween(from, to) - NATURAL[letter]!, 12);
  if (acc > 6) acc -= 12;
  return plain({ letter, acc }, to);
}

/** The symbol inside brackets a chart may put around it, as in `(G)`. */
function inside(s: string): [string, string, string] {
  const m = /^(\()(.*)(\))$/.exec(s);
  return m ? [m[1]!, m[2]!, m[3]!] : ['', s, ''];
}
export const knowsChord = (s: string): boolean => isNoChord(s) || !!parseChord(inside(s)[1]);

/** The chord in another key. What is not understood comes back as it is. */
export function transposeChord(s: string, from: SongKey, to: SongKey): string {
  const [a, core, b] = inside(s);
  const c = parseChord(core);
  if (!c) return s;
  if (nameOf(from.tonic) === nameOf(to.tonic)) return s;
  return (
    a +
    nameOf(moved(c.root, from, to)) +
    c.quality +
    (c.bass ? `/${nameOf(moved(c.bass, from, to))}` : '') +
    b
  );
}

/**
 * The chord as a number of the major scale, as in Nashville charts: in G, Em7 is 6m7 and D/F# is 5/7. A song in a minor key
 * counts from its relative major, so that Em in E minor is 6m.
 */
export function chordNumber(s: string, key: SongKey): string {
  const [a, core, b] = inside(s);
  const c = parseChord(core);
  if (!c) return s;
  const letter = mod(key.tonic.letter + (key.minor ? 2 : 0), 7);
  const base = pitch(key.tonic) + (key.minor ? 3 : 0);
  const num = (n: Note) => {
    const degree = mod(n.letter - letter, 7);
    let acc = mod(pitch(n) - base - NATURAL[degree]!, 12);
    if (acc > 6) acc -= 12;
    return (acc < 0 ? 'b'.repeat(-acc) : '#'.repeat(acc)) + (degree + 1);
  };
  return a + num(c.root) + c.quality + (c.bass ? `/${num(c.bass)}` : '') + b;
}

const EASY = { major: ['G', 'C', 'D', 'A', 'E'], minor: ['Em', 'Am', 'Dm'] };
const NUMBER_RE = new RegExp(`^([#b♯♭]?)([1-7])(?:(?=7|9|11|13|\\D|$)(${QUALITY}))(?:/([#b♯♭]?)([1-7]))?$`);
/** A chord written as a number of the scale, as `1`, `6m`, `b7`, `5/7` or `(1)`. A count such as 12 or 4/4 is none. */
export function isChordNumber(s: string): boolean {
  if (s.length > CHORD_MAX) return false;
  const m = NUMBER_RE.exec(inside(s)[1]);
  return !!m && !(m[5] && m[1] + m[2]! === m[4]! + m[5]);
}

/** The other way from `chordNumber`: in A, 6m is F#m and 5/7 is E/G#. What is no number comes back as it is. */
export function chordFromNumber(s: string, key: SongKey): string {
  const [a, core, b] = inside(s);
  const m = isChordNumber(s) ? NUMBER_RE.exec(core) : null;
  if (!m) return s;
  const letter = key.tonic.letter + (key.minor ? 2 : 0);
  const base = pitch(key.tonic) + (key.minor ? 3 : 0);
  const note = (acc: string, degree: string) => {
    const d = Number(degree) - 1;
    const l = mod(letter + d, 7);
    let sharps = mod(base + NATURAL[d]! + (acc ? (/[b♭]/.test(acc) ? -1 : 1) : 0) - NATURAL[l]!, 12);
    if (sharps > 6) sharps -= 12;
    return nameOf({ letter: l, acc: sharps });
  };
  return `${a}${note(m[1]!, m[2]!)}${m[3]}${m[5] ? `/${note(m[4]!, m[5])}` : ''}${b}`;
}

export type CapoShape = { capo: number; reads: string; easy: boolean };
/** What a guitar reads with each capo, the easy shapes first and the lower capo before the higher. */
export function capoShapes(key: SongKey, most = 9): CapoShape[] {
  const out: CapoShape[] = [];
  for (let capo = 0; capo <= most; capo++) {
    const reads = keyName(keyAt(key, -capo));
    out.push({ capo, reads, easy: EASY[key.minor ? 'minor' : 'major'].includes(reads) });
  }
  return out.sort((a, b) => Number(b.easy) - Number(a.easy) || a.capo - b.capo);
}

/** The key these chords are most likely in, to be confirmed by a person; undefined when they do not say. */
export function guessKey(chords: readonly string[]): string | undefined {
  const known = chords.map((s) => parseChord(inside(s)[1])).filter((c): c is Chord => !!c);
  if (!known.length) return undefined;
  const isMinor = (c: Chord) => /^(?:m(?!aj)|min|-)/.test(c.quality);
  // of a major key: which steps are major chords there, and which minor ones
  const MAJOR = [0, 5, 7];
  const MINOR = [2, 4, 9];
  let best: { name: string; score: number } | undefined;
  for (const name of [...MAJOR_KEYS, ...MINOR_KEYS].filter(usual)) {
    const k = parseKey(name)!;
    const one = pitch(k.tonic) + (k.minor ? 3 : 0);
    let score = 0;
    for (const c of known) {
      const step = mod(pitch(c.root) - one, 12);
      if ((isMinor(c) ? MINOR : MAJOR).includes(step)) score += 1;
    }
    const home = (c: Chord) => pitch(c.root) === pitch(k.tonic) && isMinor(c) === k.minor;
    if (home(known[0]!)) score += known.length * 0.15 + 0.2;
    if (home(known.at(-1)!)) score += known.length * 0.15 + 0.3;
    if (!best || score > best.score) best = { name, score };
  }
  return best && best.score >= known.length * 0.5 ? best.name : undefined;
}
