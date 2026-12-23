/**
 * The faces a deck is drawn with in the reference mode, from fontconfig: for every family, weight and slope the slides ask
 * for (runs and bullets included), the real file of that weight and slope, so bold text is drawn bold and not synthesised
 * from the regular face.
 *
 * A family is served by, in order:
 * - itself or a family of the same widths (`metricCompatible`: Liberation Sans for Helvetica);
 * - the nearest open face by `NEAREST` (flagged `substitute`);
 * - for a face macOS ships and Linux has no equal of (`MAC_FAMILIES`): nothing, and the resolver draws ordo's default
 *   face, as an output without the font does;
 * - for every other family: Liberation Sans. The reference Mac did not have it either, and ProPresenter drew it in
 *   Helvetica (every such family of the corpus: VMC, Bison, BRONSON, Bebas Neue, YuGothicUI, ...), so Helvetica's widths
 *   are the right ones here, whatever an output with the real font would draw.
 *
 * Every family drawn with other widths than ProPresenter's is reported (`substituted`): its line breaks and glyph shapes
 * differ for a reason that is not the importer's.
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
  hash: string;
  file: string;
  unicodeRange?: string;
  substitute?: boolean;
};

export type FontPlan = {
  fonts: HostFont[];
  /** Families drawn with another family's widths, and what draws them. */
  substituted: Map<string, string>;
  /** Names what the text was drawn with: equal here and on CI only when the same files draw it. */
  fingerprint: string;
};

/** Nearest open faces of macOS families with no metric-compatible one. Helvetica Neue is within a percent of Helvetica. */
const NEAREST: ReadonlyMap<string, string> = new Map([
  ['helvetica neue', 'Liberation Sans'],
  ['verdana', 'DejaVu Sans'],
  ['lucida grande', 'DejaVu Sans'],
  ['menlo', 'DejaVu Sans Mono'],
]);

/** What ProPresenter draws a family with that the machine does not have. */
export const REFERENCE_FALLBACK = 'Liberation Sans';

/** Families macOS ships (so the reference has their real shapes) and Linux has no face of the same widths for. */
const MAC_FAMILIES: ReadonlySet<string> = new Set(
  `american typewriter|andale mono|apple chancery|apple color emoji|apple sd gothic neo|arial black|arial hebrew|
arial rounded mt bold|arial unicode ms|avenir|avenir next|avenir next condensed|baskerville|big caslon|bodoni 72|
bradley hand|brush script mt|chalkboard|chalkboard se|chalkduster|charter|cochin|comic sans ms|copperplate|damascus|
didot|din alternate|din condensed|futura|geeza pro|geneva|georgia|gill sans|helvetica neue|herculanum|hiragino sans|
hoefler text|impact|lucida grande|luminari|marker felt|menlo|monaco|noteworthy|optima|palatino|papyrus|phosphate|
pingfang sc|pingfang tc|rockwell|savoye let|sf pro|sf pro display|sf pro text|signpainter|skia|snell roundhand|
tahoma|trattatello|trebuchet ms|verdana|zapfino`
    .split('|')
    .map((f) => f.trim()),
);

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

/**
 * The installed family that draws `family`; `faithful` when its widths are those ProPresenter drew the reference with;
 * `own` when it is the family or one of the same widths. Undefined: ordo's default face draws it.
 */
export function hostFamily(
  family: string,
  match: FaceMatcher = fcMatch,
): { family: string; own: boolean; faithful: boolean } | undefined {
  const own = match(family, 400, false);
  if (own?.names.some((n) => metricCompatible(family, n))) return { family, own: true, faithful: true };
  const k = key(family);
  const other = NEAREST.get(k) ?? (MAC_FAMILIES.has(k) ? undefined : REFERENCE_FALLBACK);
  if (!other) return undefined;
  const got = match(other, 400, false);
  if (!got?.names.some((n) => key(n) === key(other))) return undefined;
  return { family: other, own: false, faithful: !MAC_FAMILIES.has(k) };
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

const buffers = new Map<string, { hash: string; bytes: Buffer }>();

/** A font file and its SHA-256, read once per process. */
export function fontFile(file: string): { hash: string; bytes: Buffer } {
  let got = buffers.get(file);
  if (!got) {
    const bytes = readFileSync(file);
    got = { hash: createHash('sha256').update(bytes).digest('hex'), bytes };
    buffers.set(file, got);
  }
  return got;
}

/** The faces to register for `slides`. */
export function planFonts(slides: readonly Slide[], match: FaceMatcher = fcMatch): FontPlan {
  const fonts = new Map<string, HostFont>();
  const substituted = new Map<string, string>();
  const facts = new Set<string>();

  const register = (as: string, from: string, need: FaceNeed, extra: Partial<HostFont>): boolean => {
    const face = match(from, need.weight, need.italic);
    if (!loadable(face)) return false;
    if (!face.names.some((n) => metricCompatible(from, n))) return false;
    const { hash } = fontFile(face.file);
    const style = face.italic ? 'italic' : 'normal';
    // Named by what the file is, not by what was asked: the browser thickens or slants it when they differ.
    fonts.set(`${key(as)}|${face.weight}|${style}`, {
      family: as,
      weight: face.weight,
      style,
      hash,
      file: face.file,
      ...extra,
    });
    return true;
  };

  const needs = facesNeeded(slides);
  for (const n of needs) {
    const host = hostFamily(n.family, match);
    if (!host) {
      substituted.set(n.family, DEFAULT_FONT);
      facts.add(`${key(n.family)}=default`);
      continue;
    }
    if (!host.faithful) substituted.set(n.family, host.family);
    const ok = register(n.family, host.family, n, host.own ? {} : { substitute: true });
    facts.add(`${key(n.family)}|${n.weight}|${n.italic}=${ok ? 'file' : 'system'}`);
  }
  for (const n of [{ family: DEFAULT_FONT, weight: 400, italic: false }, ...needs])
    register(DEFAULT_FONT, DEFAULT_FONT, n, {});

  const scripts = new Set<string>();
  for (const s of slides)
    for (const o of s.objects)
      if (o.type === 'text') for (const c of textScripts(readableText(o))) scripts.add(c);
  for (const code of scripts) {
    let served = false;
    for (const f of SCRIPT_FALLBACK_FONTS[code] ?? []) {
      const range = SCRIPT_RANGE[code];
      if (fonts.has(`${key(f)}|400|normal`)) served = true;
      for (const weight of [400, 700])
        served =
          register(f, f, { family: f, weight, italic: false }, range ? { unicodeRange: range } : {}) ||
          served;
      if (served) break;
    }
    // Drawn by whatever installed face the browser picks for the script.
    if (!served) facts.add(`script ${code}=system`);
  }

  for (const f of fonts.values()) facts.add(`${key(f.family)}|${f.weight}|${f.style}#${f.hash}`);
  const fingerprint = createHash('sha256')
    .update([...facts].sort().join('\n'))
    .digest('hex')
    .slice(0, 8);
  return { fonts: [...fonts.values()], substituted, fingerprint };
}
