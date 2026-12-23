/**
 * The faces a deck is drawn with in the reference mode, from fontconfig: for every family, weight and slope the slides ask
 * for (runs, bullets and `fallbackFonts` included), the real file of that weight and slope, so bold text is drawn bold and
 * not synthesised from the regular face.
 *
 * A face is registered only under its own family's name, never one of the same widths under another's (Liberation Sans as
 * Helvetica). For a family without a file the renderer goes on to the style's `fallbackFonts` and then ordo's default face,
 * as an output without the font does. Putting a good face under the family's name instead would hide an import that names
 * no stand-in, the wrong one first, or garbles the name.
 *
 * What the reference was drawn with is known (`MAC_FAMILIES`, `REFERENCE_FALLBACK`), so every family gets a verdict:
 * - `substituted`: drawn with other widths than ProPresenter's. Its line breaks and glyph shapes differ for a reason that is
 *   not the importer's.
 * - `problems`: a family without a stand-in, one drawn in other widths though a face with its own is here, or one that is neither on the Mac nor known to be missing there
 *   (`MISSING_ON_MAC`), which is what a wrongly split PostScript name looks like. The ratchet fails on these.
 *
 * ProPresenter drew a missing family bold only where the RTF says `\b`, whatever its name says (`VMC-Builder-BoldRegular` is
 * regular). That is for the importer's weight to carry; nothing here corrects it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_FONT, readableText, SCRIPT_FALLBACK_FONTS, type Slide, textScripts } from '@ordo/domain';
import { metricCompatible } from '@ordo/renderer/text/fonts.ts';

export type FaceNeed = { family: string; weight: number; italic: boolean };

export type HostFace = {
  file: string;
  index: number;
  variable: boolean;
  names: string[];
  weight: number;
  italic: boolean;
};

export type HostFont = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** SHA-256 of the file. */
  hash: string;
  file: string;
  unicodeRange?: string;
  /** Another family's face under this family's name (`extra-faces.ts`): its widths are not the family's own. */
  substitute?: true;
};

export type FontPlan = {
  fonts: HostFont[];
  /** Families drawn with another family's widths, and what draws them. */
  substituted: Map<string, string>;
  /** What the import should have said about a family and did not, one line each. */
  problems: string[];
  /** Names what the text was drawn with: equal here and on CI only when the same glyphs draw it. */
  fingerprint: string;
};

/** What ProPresenter drew a family with that the reference Mac did not have. */
export const REFERENCE_FALLBACK = 'Helvetica';

/** Families the reference Mac had: ProPresenter drew their own shapes. */
const MAC_FAMILIES: ReadonlySet<string> = new Set(
  `american typewriter|andale mono|apple chancery|apple color emoji|apple sd gothic neo|arial|arial black|arial hebrew|
arial narrow|arial rounded mt bold|arial unicode ms|avenir|avenir next|avenir next condensed|baskerville|big caslon|
bodoni 72|bradley hand|brush script mt|century gothic|chalkboard|chalkboard se|chalkduster|charter|cochin|comic sans ms|
copperplate|courier|courier new|damascus|didot|din alternate|din condensed|futura|geeza pro|geneva|georgia|gill sans|
helvetica|helvetica neue|herculanum|hiragino sans|hoefler text|impact|lucida grande|luminari|marker felt|menlo|monaco|
noteworthy|optima|palatino|papyrus|phosphate|pingfang sc|pingfang tc|rockwell|savoye let|sf pro|sf pro display|
sf pro text|signpainter|skia|snell roundhand|symbol|tahoma|times|times new roman|trattatello|trebuchet ms|verdana|
zapf dingbats|zapfino`
    .split('|')
    .map((f) => f.trim()),
);

/**
 * The other families of the corpus, all drawn in Helvetica (measured by line widths). `Futura BT` is not Apple's Futura.
 * A name in neither list is a problem until someone has looked at its slides.
 */
const MISSING_ON_MAC: ReadonlySet<string> = new Set([
  'agrandir grand',
  'bebas neue',
  'bison',
  'bronson',
  'futura bt',
  'have heart one',
  'mr eaves san ot',
  'tex gyre adventor',
  'vmc gibraltar bold',
  'vmc-builder-bold',
  'vmc-builder-boldoblique',
  'vmc-rundle',
  'vmc-worship-bold',
  'yu gothic ui',
]);

const key = (s: string) => s.trim().toLowerCase();

/** CSS weights as fontconfig counts them (fontconfig's `FcWeightFromOpenType`). */
const FC_WEIGHTS: readonly (readonly [css: number, fc: number])[] = [
  [100, 0],
  [200, 40],
  [300, 50],
  [350, 55],
  [380, 75],
  [400, 80],
  [500, 100],
  [600, 180],
  [700, 200],
  [800, 205],
  [900, 210],
  [1000, 215],
];

function interpolate(x: number, from: 0 | 1, to: 0 | 1): number {
  const t = FC_WEIGHTS;
  if (x <= t[0]![from]) return t[0]![to];
  for (let i = 1; i < t.length; i++) {
    const a = t[i - 1]!;
    const b = t[i]!;
    if (x <= b[from]) return Math.round(a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to]));
  }
  return t[t.length - 1]![to];
}

export const fcWeight = (css: number): number => interpolate(css, 0, 1);
export const cssWeight = (fc: number): number => interpolate(fc, 1, 0);

/** Every family, weight and slope the slides' text asks for, runs and bullets included. */
export function facesNeeded(slides: readonly Slide[]): FaceNeed[] {
  const out = new Map<string, FaceNeed>();
  const add = (family: unknown, weight: number, italic: boolean) => {
    if (typeof family !== 'string') return;
    const f = family.trim();
    if (!f || f.length > 300) return;
    out.set(`${key(f)}|${weight}|${italic}`, { family: f, weight, italic });
  };
  for (const s of slides)
    for (const o of s.objects) {
      if (o.type !== 'text') continue;
      const st = o.style;
      const spans: { fontFamily?: string; fontWeight?: number; fontStyle?: string }[] = [
        st,
        ...(o.runs ?? []),
      ];
      for (const r of spans) {
        const weight = r.fontWeight ?? st.fontWeight;
        const italic = (r.fontStyle ?? st.fontStyle) === 'italic';
        for (const f of [r.fontFamily ?? st.fontFamily, ...(st.fallbackFonts ?? [])]) add(f, weight, italic);
      }
      // Bullets name a family of their own inside the paragraphs.
      const walk = (v: unknown, depth: number) => {
        if (!v || typeof v !== 'object' || depth > 8) return;
        for (const [k, x] of Object.entries(v)) {
          if (k === 'fontFamily') add(x, st.fontWeight, st.fontStyle === 'italic');
          else walk(x, depth + 1);
        }
      };
      walk((o as { paragraphs?: unknown }).paragraphs, 0);
    }
  return [...out.values()];
}

/** The other names of a face fontconfig matched (`,` separated, `\` escapes). */
export function familyNames(list: string): string[] {
  return list
    .split(/(?<!\\),/)
    .map((n) => n.replace(/\\(.)/g, '$1').trim())
    .filter(Boolean);
}

const fcFamily = (family: string) => family.replace(/[\\\-:,]/g, (c) => `\\${c}`);

export type FaceMatcher = (family: string, weight: number, italic: boolean) => HostFace | undefined;

const matches = new Map<string, HostFace | undefined>();

/** fontconfig's file for a family in a weight and slope (one argv element, no shell); undefined without fontconfig. */
export const fcMatch: FaceMatcher = (family, weight, italic) => {
  const pattern = `${fcFamily(family)}:weight=${fcWeight(weight)}:slant=${italic ? 100 : 0}`;
  if (matches.has(pattern)) return matches.get(pattern);
  let got: HostFace | undefined;
  const r = spawnSync(
    'fc-match',
    ['-f', '%{file}\t%{index}\t%{variable}\t%{weight}\t%{slant}\t%{family}', pattern],
    { encoding: 'utf8', timeout: 10_000 },
  );
  if (r.status === 0 && r.stdout) {
    const [file, index, variable, w, slant, names] = r.stdout.split('\t');
    if (file)
      got = {
        file,
        index: Number(index) || 0,
        variable: variable === 'True',
        weight: cssWeight(Number(w)),
        italic: Number(slant) >= 100,
        names: familyNames(names ?? ''),
      };
  }
  matches.set(pattern, got);
  return got;
};

/** A file a web page can load as one face: not a collection, not one instance of a variable font. */
function loadable(f: HostFace | undefined): f is HostFace {
  return !!f && f.index === 0 && !f.variable && /\.(ttf|otf)$/i.test(f.file) && existsSync(f.file);
}

/** Each script's blocks, for its fallback face's CSS unicode-range (it must never draw Latin text). */
const SCRIPT_RANGE: Readonly<Record<string, string>> = {
  Grek: 'U+0370-03FF, U+1F00-1FFF',
  Cyrl: 'U+0400-052F, U+1C80-1C8F, U+2DE0-2DFF, U+A640-A69F',
  Hebr: 'U+0590-05FF, U+FB1D-FB4F',
  Arab: 'U+0600-06FF, U+0750-077F, U+0870-08FF, U+FB50-FDFF, U+FE70-FEFF',
  Deva: 'U+0900-097F, U+A8E0-A8FF',
  Taml: 'U+0B80-0BFF, U+11FC0-11FFF',
  Thai: 'U+0E00-0E7F',
  Mymr: 'U+1000-109F, U+A9E0-A9FF, U+AA60-AA7F',
  Hani: 'U+2E80-2FDF, U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF',
  Hira: 'U+3040-309F',
  Kana: 'U+30A0-30FF, U+31F0-31FF',
  Hang: 'U+1100-11FF, U+3130-318F, U+A960-A97F, U+AC00-D7AF, U+D7B0-D7FF',
};

/** The same by family: a script face never draws Latin text ahead of the stand-ins, also when the style names it. */
const rangeOf = new Map<string, string>();
for (const [code, families] of Object.entries(SCRIPT_FALLBACK_FONTS))
  for (const f of families) {
    // `Noto Sans` serves Greek and Cyrillic, and has Latin of its own that a document may ask for.
    if (f === 'Noto Sans' || !SCRIPT_RANGE[code]) continue;
    const had = rangeOf.get(key(f));
    rangeOf.set(key(f), had ? `${had}, ${SCRIPT_RANGE[code]}` : SCRIPT_RANGE[code]!);
  }

const buffers = new Map<string, { hash: string; glyphs: string; bytes: Buffer }>();

/** The tables that decide what a text looks like and where its lines break. */
const GLYPH_TABLES = new Set('CFF ,CFF2,GPOS,GSUB,OS/2,cmap,glyf,hhea,hmtx,kern,loca,maxp'.split(','));

/**
 * A hash of a font's shapes and widths. Two builds of one release differ in dates, checksums and names, and draw the same
 * text: they must not count as other fonts. Anything that is not a plain sfnt is hashed whole.
 */
export function glyphHash(bytes: Uint8Array): string {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const h = createHash('sha256');
  const count = v.byteLength >= 12 ? v.getUint16(4) : 0;
  let found = 0;
  for (let i = 0, o = 12; i < count && o + 16 <= v.byteLength; i++, o += 16) {
    const tag = Buffer.from(bytes.subarray(o, o + 4)).toString('latin1');
    const at = v.getUint32(o + 8);
    const size = v.getUint32(o + 12);
    if (at + size > v.byteLength) return createHash('sha256').update(bytes).digest('hex');
    // `head` holds the dates, and the one number here that scales everything.
    const part = tag === 'head' ? bytes.subarray(at + 18, at + 20) : bytes.subarray(at, at + size);
    if (tag !== 'head' && !GLYPH_TABLES.has(tag)) continue;
    h.update(`${tag}:${part.length}:`).update(part);
    found++;
  }
  return found ? h.digest('hex') : createHash('sha256').update(bytes).digest('hex');
}

/** A font file, its SHA-256 and `glyphHash`, read once per process. */
export function fontFile(file: string): { hash: string; glyphs: string; bytes: Buffer } {
  let got = buffers.get(file);
  if (!got) {
    const bytes = readFileSync(file);
    got = { hash: createHash('sha256').update(bytes).digest('hex'), glyphs: glyphHash(bytes), bytes };
    buffers.set(file, got);
  }
  return got;
}

/** The families this mode cannot do without: the reference's Helvetica and Times, and ordo's default. */
export function missingEssentials(match: FaceMatcher = fcMatch): string[] {
  return ['Liberation Sans', 'Liberation Serif', DEFAULT_FONT].filter((f) => {
    const face = match(f, 400, false);
    return !loadable(face) || !face.names.some((n) => key(n) === key(f));
  });
}

/** The faces to register for `slides`. */
export function planFonts(slides: readonly Slide[], match: FaceMatcher = fcMatch): FontPlan {
  const fonts = new Map<string, HostFont>();
  /** Registered families, by key: the family whose file it is. */
  const drawn = new Map<string, string>();
  const facts = new Set<string>();

  const register = (need: FaceNeed): boolean => {
    const { family } = need;
    const face = match(family, need.weight, need.italic);
    const name = loadable(face) ? face.names.find((n) => key(n) === key(family)) : undefined;
    if (!face || !name) return false;
    const { hash } = fontFile(face.file);
    const style = face.italic ? 'italic' : 'normal';
    const range = rangeOf.get(key(family));
    // Named by what the file is, not by what was asked: the browser thickens or slants it when they differ.
    fonts.set(`${key(family)}|${face.weight}|${style}`, {
      family,
      weight: face.weight,
      style,
      hash,
      file: face.file,
      ...(range ? { unicodeRange: range } : {}),
    });
    drawn.set(key(family), name);
    return true;
  };

  const stacks = new Map<string, { family: string; fallbacks: string[] }>();
  const standIns = new Set<string>();
  for (const s of slides)
    for (const o of s.objects) {
      if (o.type !== 'text') continue;
      const fallbacks = o.style.fallbackFonts ?? [];
      for (const f of fallbacks) standIns.add(key(f));
      for (const r of [o.style, ...(o.runs ?? [])]) {
        const family = (r.fontFamily ?? o.style.fontFamily).trim();
        if (family) stacks.set(`${key(family)}|${fallbacks.map(key).join('|')}`, { family, fallbacks });
      }
    }

  // A family the reference Mac lacked is left out even where this machine has it: the picture shows Helvetica.
  const lacked = (f: string) =>
    !MAC_FAMILIES.has(key(f)) && !standIns.has(key(f)) && key(f) !== key(DEFAULT_FONT);
  for (const n of [{ family: DEFAULT_FONT, weight: 400, italic: false }, ...facesNeeded(slides)]) {
    if (lacked(n.family)) continue;
    const ok = register(n);
    facts.add(`${key(n.family)}|${n.weight}|${n.italic}=${ok ? 'file' : 'none'}`);
    // The last resort of every stack, in every weight asked for.
    register({ ...n, family: DEFAULT_FONT });
  }

  const substituted = new Map<string, string>();
  const problems = new Set<string>();
  for (const { family, fallbacks } of stacks.values()) {
    const k = key(family);
    const standIn = fallbacks.find((f) => drawn.has(key(f)) && !rangeOf.has(key(f)));
    const by = drawn.get(k) ?? (standIn ? drawn.get(key(standIn))! : DEFAULT_FONT);
    facts.add(`${k}=>${key(by)}`);
    const reference = MAC_FAMILIES.has(k) ? family : REFERENCE_FALLBACK;
    if (!metricCompatible(reference, by)) substituted.set(family, by);
    if (k === key(by)) continue;
    if (!standIn) problems.add(`"${family}" has no stand-in among its fallback fonts`);
    else if (MAC_FAMILIES.has(k) && !metricCompatible(family, by)) {
      const twin = match(family, 400, false);
      const name = loadable(twin) ? twin.names.find((n) => metricCompatible(family, n)) : undefined;
      if (name) problems.add(`"${family}" is drawn in ${by}, not in its metric twin ${name}`);
    }
    if (!MAC_FAMILIES.has(k) && !MISSING_ON_MAC.has(k))
      problems.add(`"${family}" is not a family of the corpus (MAC_FAMILIES, MISSING_ON_MAC in fonts.ts)`);
  }

  const scripts = new Set<string>();
  for (const s of slides)
    for (const o of s.objects)
      if (o.type === 'text') for (const c of textScripts(readableText(o))) scripts.add(c);
  for (const code of scripts) {
    let served = false;
    for (const family of SCRIPT_FALLBACK_FONTS[code] ?? []) {
      for (const weight of [400, 700]) served = register({ family, weight, italic: false }) || served;
      if (served) break;
    }
    // Drawn by whatever installed face the browser picks for the script.
    if (!served) facts.add(`script ${code}=system`);
  }

  for (const f of fonts.values())
    facts.add(`${key(f.family)}|${f.weight}|${f.style}#${fontFile(f.file).glyphs}`);
  const fingerprint = createHash('sha256')
    .update([...facts].sort().join('\n'))
    .digest('hex')
    .slice(0, 8);
  return { fonts: [...fonts.values()], substituted, problems: [...problems].sort(), fingerprint };
}
