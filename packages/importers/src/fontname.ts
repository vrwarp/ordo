import { DEFAULT_THEME } from '@ordo/domain';
import { scriptFallbacks } from '@ordo/pptx-scene/fontmap.ts';

/*
 * The font names ProPresenter stores, read as CSS fonts. Its RTF and attributes carry PostScript names
 * (`TimesNewRomanPS-BoldMT`, `VMC-Builder-BoldRegular`), full names (`Montserrat Black`) or families
 * (`Comic Sans MS`). Beside the name it stores a family, which on a Mac is the real one and on Windows the
 * PostScript name again or a leftover of another font. The family wanted is the one a font file states
 * (name id 16, else 1), since that is what an uploaded font is matched by.
 */

export type FontName = { family: string; weight: number; italic: boolean };

/** Longer names are cut (a real one is far shorter). */
const NAME_MAX = 200;

/** Letters and digits in lower case: what two spellings of one name share. */
export const squash = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Families that end in a face word (with the weight it stands for) or whose capitals no rule gives. */
const KNOWN: ReadonlyMap<string, { family: string; weight?: number }> = new Map([
  [squash('Arial Black'), { family: 'Arial Black', weight: 900 }],
  ...[
    'Arial Rounded MT Bold',
    'Cooper Black',
    'Britannic Bold',
    'Franklin Gothic Medium',
    'Script MT Bold',
    'Bernard MT Condensed',
    'Gill Sans MT',
    'Tw Cen MT',
    'Bell MT',
    'Bodoni MT',
    'Calisto MT',
    'Perpetua Titling MT',
    'Comic Sans MS',
    'Trebuchet MS',
    'Segoe UI',
    'DejaVu Sans',
    'DejaVu Serif',
    'DejaVu Sans Mono',
    'JetBrains Mono',
    'TeX Gyre Adventor',
    'TeX Gyre Bonum',
    'TeX Gyre Chorus',
    'TeX Gyre Cursor',
    'TeX Gyre Heros',
    'TeX Gyre Pagella',
    'TeX Gyre Schola',
    'TeX Gyre Termes',
    'Noto Sans',
    'Noto Sans CJK JP',
    'Noto Sans CJK KR',
    'Noto Sans CJK SC',
    'Noto Sans CJK TC',
    'Hiragino Kaku Gothic ProN',
    'Microsoft YaHei',
    'Apple SD Gothic Neo',
    'PingFang HK',
    'PingFang SC',
    'PingFang TC',
  ].map((family): [string, { family: string; weight?: number }] => [squash(family), { family }]),
]);

/** Weight words, the longer before those they end in (`extrabold` before `bold`). */
const WEIGHT_WORDS: readonly [string, number][] = [
  ['extralight', 200],
  ['ultralight', 200],
  ['semilight', 300],
  ['demilight', 300],
  ['extrablack', 900],
  ['ultrablack', 900],
  ['ultraheavy', 900],
  ['extrabold', 800],
  ['ultrabold', 800],
  ['semibold', 600],
  ['demibold', 600],
  ['hairline', 100],
  ['regular', 400],
  ['normal', 400],
  ['medium', 500],
  ['roman', 400],
  ['plain', 400],
  ['light', 300],
  ['black', 900],
  ['heavy', 900],
  ['thin', 100],
  ['book', 400],
  ['bold', 700],
  ['demi', 600],
];

/** Adobe's abbreviations, read only after a hyphen. */
const ABBREVIATIONS: ReadonlyMap<string, number> = new Map([
  ['th', 100],
  ['lt', 300],
  ['rg', 400],
  ['md', 500],
  ['sb', 600],
  ['bd', 700],
  ['blk', 900],
  ['hv', 900],
]);

const SLANT = /(italic|oblique|slanted)$/;
const SHORT_SLANT = /(?<=^|th|lt|rg|md|sb|bd|blk|hv)(it|obl)$/;
const WIDTH = /^(ultra|extra|semi|demi)?(condensed|compressed|narrow|expanded|extended|wide)/;
const SUFFIX = /(psmt|ps|mt|vf|variable)$/;

const isWidth = (s: string) => WIDTH.test(s.toLowerCase());

/**
 * Read a face from the end of `raw` (`BoldItalicMT`, `CondensedExtraBold`, `W6`, `500`, `BdIt`): its weight
 * (0: none said) and slant, and `rest`, what comes before it. `short` allows the abbreviations.
 */
function readFace(raw: string, short: boolean): { weight: number; italic: boolean; rest: string } {
  const low = raw.toLowerCase();
  let end = low.length;
  const head = () => low.slice(0, end);
  const cut = (n: number) => {
    end -= n;
    while (end > 0 && /[\s_-]/.test(low[end - 1]!)) end--;
  };
  cut(0);
  cut(SUFFIX.exec(head())?.[0].length ?? 0);
  const slant = SLANT.exec(head()) ?? (short ? SHORT_SLANT.exec(head()) : null);
  if (slant) cut(slant[0].length);
  let weight = 0;
  const h = head();
  const numbered = /(?:^|[^a-z0-9])w([1-9])$/.exec(h) ?? /^([1-9])00$/.exec(h);
  if (numbered) {
    weight = Number(numbered[1]) * 100;
    cut(numbered[0].length);
  } else if (short && ABBREVIATIONS.has(h)) {
    weight = ABBREVIATIONS.get(h)!;
    cut(h.length);
  } else {
    // `Extra Bold` and `ExtraBold` are one word.
    const tail = h.replace(/[\s_]+/g, '');
    const word = WEIGHT_WORDS.find(([w]) => tail.endsWith(w));
    if (word) {
      weight = word[1];
      for (let k = word[0].length; k > 0; ) if (!/[\s_]/.test(low[--end]!)) k--;
      cut(0);
    }
  }
  return { weight, italic: slant !== null, rest: raw.slice(0, end) };
}

/** `HelveticaNeue` as `Helvetica Neue`, `DINCondensed` as `DIN Condensed`, `SourceSans3` as `Source Sans 3`. */
function spaced(s: string): string {
  const known = KNOWN.get(squash(s));
  if (known) return known.family;
  if (/\s/.test(s)) return s.replace(/\s+/g, ' ').trim();
  return s
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}{2})(\p{Lu}\p{Ll}{2})/gu, '$1 $2')
    .replace(/(\p{Ll})(\d)/gu, '$1 $2')
    .trim();
}

/** Without the PostScript suffixes of the Monotype core fonts, but with `Gill Sans MT`'s own. */
function withoutCoreSuffix(s: string): string {
  return s
    .replace(/(?<=[a-z])PS(MT)?$/, '')
    .replace(/^(Arial|Arial ?Narrow|ArialUnicodeMS|Times ?New ?Roman|Courier ?New) ?MT$/, '$1');
}

/** Whether `raw` is a face and nothing else (`ThinItalic`, `SemiBold-Italic`). */
function wholeFace(raw: string): boolean {
  const { weight, italic, rest } = readFace(raw, false);
  return !rest && (weight > 0 || italic);
}

/**
 * macOS names an instance of a variable font by the font's default face and then the instance's
 * (`Montserrat-Thin_Bold`): only the second is drawn. As a plain PostScript name (`Montserrat-Bold`).
 */
function withoutDefaultFace(name: string): string {
  const m = /^(.+)-([^\s_-]+)_([^\s_]+)$/.exec(name);
  if (!m || !wholeFace(m[2]!) || !wholeFace(m[3]!)) return name;
  const from = readFace(m[2]!, false);
  const to = readFace(m[3]!, false);
  // `Bold_Italic` is one face: a slanted instance comes from a slanted file.
  if (!to.weight && !from.italic) return name;
  const italic = from.italic && !to.italic;
  return `${m[1]}-${m[3]!.replace(/-/g, '')}${italic ? 'Italic' : ''}`;
}

/** `name` read with the help of the family stored beside it, or null when that is another font's. */
function withStoredFamily(name: string, family: string): FontName | null {
  const sq = squash(name);
  const sf = squash(family);
  if (!sf || family === name) return null;
  if (sf === sq)
    return /\s/.test(family) && !/[\s-]/.test(name) ? { family, weight: 400, italic: false } : null;
  if (!sq.startsWith(sf)) return null;
  // What follows the family in the name, counted in squashed letters.
  let i = 0;
  for (let n = 0; i < name.length && n < sf.length; i++) n += squash(name[i]!).length;
  let rest = name.slice(i);
  // `MontserratRoman-Bold`: the upright or the slanted file of a variable font, which are one family.
  const file = /^(Roman|Italic)-(.+)$/.exec(rest);
  if (file && wholeFace(file[2]!)) rest = `-${file[2]}${file[1] === 'Italic' ? 'Italic' : ''}`;
  const face = readFace(rest.replace(/^[\s_-]+/, ''), /^[\s_-]/.test(rest));
  const known = KNOWN.get(sq);
  if (known) return { family: known.family, weight: known.weight ?? 400, italic: face.italic };
  // `FuturaBT-Medium` beside `Futura` is another foundry's font, not the Futura macOS ships.
  const own = face.rest && !/^(PS|MT|PSMT)$/.test(face.rest) ? `${family} ${spaced(face.rest)}` : family;
  return { family: own, weight: face.weight || 400, italic: face.italic };
}

/** `Family-Face`: a PostScript name. */
function fromPostScript(name: string, dash: number): FontName {
  const base = withoutCoreSuffix(name.slice(0, dash));
  const face = readFace(name.slice(dash + 1), true);
  if (!face.weight && !face.italic && face.rest) {
    // No face (`Akkurat-Mono`): all of it is the family, unless it is a width (`Futura-Condensed`).
    const width = isWidth(face.rest) && !face.rest.toLowerCase().replace(WIDTH, '');
    return { family: width ? `${spaced(base)} ${face.rest}` : name, weight: 400, italic: false };
  }
  let family = spaced(base);
  if (face.rest) {
    // `VMC-Builder-BoldRegular`: a regular face says that the word before it belongs to the family.
    const ofFamily = face.weight === 400 || (!isWidth(face.rest) && readFace(face.rest, false).weight > 0);
    family = ofFamily ? `${name.slice(0, dash)}-${face.rest}` : `${family} ${spaced(face.rest)}`;
  }
  return { family, weight: face.weight || 400, italic: face.italic };
}

/**
 * The CSS family, weight and slant of a font ProPresenter names. `storedFamily` is the family beside the name
 * (`attributes.font.family`); it is used only where the name begins with it.
 */
export function fontNameOf(name: string, storedFamily?: string): FontName {
  const raw = withoutDefaultFace(name.slice(0, NAME_MAX).replace(/^@/, '').trim());
  if (!raw) return { family: '', weight: 400, italic: false };
  const stored = storedFamily?.slice(0, NAME_MAX).trim();
  const read = stored ? withStoredFamily(raw, stored) : null;
  if (read) return read;
  const known = KNOWN.get(squash(raw));
  if (known) return { family: known.family, weight: known.weight ?? 400, italic: false };
  // macOS's own interface fonts (`.SFNS-Regular`) are in no library.
  if (raw.startsWith('.')) {
    const face = readFace(raw.split('-')[1] ?? '', true);
    const family = DEFAULT_THEME.textBoxDefaults.fontFamily;
    return { family, weight: face.weight || 400, italic: face.italic };
  }
  const dash = raw.lastIndexOf('-');
  if (dash > 0 && dash < raw.length - 1 && !/\s/.test(raw)) return fromPostScript(raw, dash);
  if (/\s/.test(raw)) {
    const face = readFace(raw, false);
    // Only whole words are a face (`Open Sans SemiBold Italic`).
    if (face.rest && /\s/.test(raw[face.rest.length] ?? '') && (face.weight || face.italic))
      return { family: withoutCoreSuffix(face.rest), weight: face.weight || 400, italic: face.italic };
    return { family: withoutCoreSuffix(raw), weight: 400, italic: false };
  }
  // One word: a face word in it may be the family's own (`MalgunGothicBold`), so it stays.
  return { family: spaced(withoutCoreSuffix(raw)), weight: 400, italic: false };
}

/** The weight ProPresenter draws: `\b` asks for bold unless the face itself is semibold or heavier. */
export function drawnWeight(font: FontName, bold: boolean): number {
  return bold && font.weight < 600 ? 700 : font.weight;
}

const SERIF =
  /\b(times|serif|georgia|garamond|baskerville|palatino|cambria|didot|bodoni|caslon|cochin|roman|antiqua|minion|bookman|charter|schoolbook|playfair|merriweather|lora|perpetua|goudy|rockwell|hoefler)\b/i;
const MONO = /\b(courier|mono|menlo|monaco|consolas|andale)\b/i;
const NEAREST: ReadonlyMap<string, readonly string[]> = new Map([
  ['calibri', ['Carlito']],
  ['calibri light', ['Carlito']],
  ['cambria', ['Caladea']],
  ['georgia', ['Gelasio', 'Liberation Serif']],
]);

/**
 * The open faces to draw `family` in where it is missing, best first: its metric twin where there is one,
 * else a face of its kind, else Liberation Sans, whose widths are those of the Helvetica ProPresenter draws
 * for a font it does not have.
 */
export function standInsOf(family: string): readonly string[] {
  const near = NEAREST.get(family.trim().toLowerCase());
  if (near) return near;
  if (/sans/i.test(family)) return ['Liberation Sans'];
  if (MONO.test(family)) return ['Liberation Mono'];
  return [SERIF.test(family) ? 'Liberation Serif' : 'Liberation Sans'];
}

/** The schema's bound on `TextStyle.fallbackFonts`. */
const FALLBACKS_MAX = 8;

/**
 * `TextStyle.fallbackFonts` of a box: the stand-ins of its family and of its runs' families, then the faces
 * for the scripts of `text`. Without duplicates or the box's family.
 */
export function fallbackFontsOf(family: string, runFamilies: Iterable<string>, text: string): string[] {
  const out: string[] = [];
  const seen = new Set([family.trim().toLowerCase()]);
  const add = (names: readonly string[]) => {
    for (const f of names) {
      const k = f.toLowerCase();
      if (out.length >= FALLBACKS_MAX || seen.has(k)) continue;
      seen.add(k);
      out.push(f);
    }
  };
  add(standInsOf(family));
  for (const f of new Set(runFamilies)) add(standInsOf(f));
  add(scriptFallbacks(text, undefined));
  return out;
}
