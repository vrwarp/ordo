/**
 * The library's font faces for a PowerPoint parse (design/27 §15 M6 tables; the regroup's import core): a
 * table row is as tall as its text, measured with the faces the outputs' font resolver draws it with
 * (`@ordo/pptx-scene` `ParseOptions.fontFace`). One selection rule for the hub's pool task (`apps/hub/src/
 * pptx/faces.ts`, which reads face files lazily from disk) and the operator's import worker (which fetches
 * the faces a deck needs before it parses, `facesForDeck`), so both measure a table alike.
 *
 * - **Selection** (`faceSourceOf`): as the resolver does, a family is its library faces only: the converter
 *   asks for the metric substitute (Carlito for Calibri, ...), the script fallbacks and ordo's default face by
 *   name next. The slant asked for if the family has it, then the weight nearest the one asked for; faces of
 *   one family, weight and slant (Google Fonts' unicode-range subsets) are tried in turn for each character,
 *   their line metrics the first face's, a pair kerned by a face that has both characters.
 * - **A font match's slices** (`LibraryFace.unicodeRange`, set for the rows of `Font.standIn` only): a Korean match has 93
 *   files a weight, more than a task may read. A slice is read only for a character its range covers, as a browser
 *   loads it; one of them gives the line metrics.
 * - **A script's face** (`FaceSource.script`, M9 tables-conv): the face the outputs fall back to for a script
 *   none of a run's faces has, the first of the script's fallback families (`SCRIPT_FALLBACK_FONTS`: Noto
 *   Sans KR for Hangul ...) the library has, upright and regular; the converter spaces such a cell's lines by
 *   it (`tables.ts` `Measure`). One rule, so the hub's pool task and the browser's parse write the same line
 *   spacing.
 * - **What a deck needs** (`deckFaceNeeds`): tables are measured, and the text of SmartArt whose drawing PowerPoint
 *   did not save, which ordo lays out; so only a deck with one of them (a table on a slide, a layout or a master, as
 *   the hub's task measures every table the walk reaches) needs faces: the families its parts name (`typeface` attributes of runs, themes and tables), their metric
 *   substitutes, the script fallbacks of the scripts its text uses (`SCRIPT_FALLBACK_FONTS`) and ordo's default
 *   face. Bounded: `FACE_LIMITS`.
 */
import { DEFAULT_FONT, SCRIPT_FALLBACK_FONTS } from '@ordo/domain/defaults.ts';
import { textScripts } from '@ordo/domain/readable.ts';
import type { FaceMetrics, FaceSource } from '@ordo/pptx-scene';
import { substituteOf } from '@ordo/pptx-scene/fontmap.ts';
import { metricsOfTables, tablesAt } from '@ordo/pptx-scene/metrics.ts';

export const FACE_LIMITS = {
  /** Faces listed in a task's input. */
  listed: 2_000,
  /** Files read per task (the hub's pool task, the browser's parse). */
  files: 64,
  /** Slices of one font match read per task, beside `files`: a match never takes another family's reads. */
  slices: 256,
  /** One font file read at most. */
  fileBytes: 32 * 1024 * 1024,
  /** Bytes read per task. */
  bytes: 256 * 1024 * 1024,
} as const;

/** One library face: family, weight, italic, and its metrics when asked for (undefined: not readable). */
export type LibraryFace = {
  family: string;
  weight: number;
  italic: boolean;
  /** A font match's slice: the CSS unicode-range it is read for. Absent: read whenever its family is asked for. */
  unicodeRange?: string;
  /** A font match drawn at another size (`FontMatchFace.scale`): `metrics` are the file's own. */
  scale?: number;
  metrics: () => FaceMetrics | undefined;
};

/** The faces of one family, weight and slant that may have `cp`, in order; without `cp`, for the line metrics. */
type Readable = (cp?: number) => Iterable<FaceMetrics>;

/** Whether a code point is in a CSS unicode-range ('U+0-FF,U+131,U+4??'), parsed once. */
function rangeTest(range: string): (cp: number) => boolean {
  const spans: [number, number][] = [];
  for (const part of range.split(',')) {
    const m = /^U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?$/i.exec(part.trim());
    if (!m) continue;
    const at = (fill: string) => Number.parseInt(m[1]!.replaceAll('?', fill), 16);
    spans.push([at('0'), m[2] ? Number.parseInt(m[2], 16) : at('F')]);
  }
  return (cp) => spans.some(([lo, hi]) => cp >= lo && cp <= hi);
}

/** A `FaceSource` over library faces (see the module comment), with the scripts' faces (`script`). */
export function faceSourceOf(faces: readonly LibraryFace[]): FaceSource {
  const source = familyFaces(faces);
  source.script = (code) => {
    for (const family of SCRIPT_FALLBACK_FONTS[code] ?? []) {
      const f = source(family, false, false);
      if (f) return f;
    }
    return undefined;
  };
  return source;
}

/** A face's metrics drawn at `k` times the text's size. */
function scaled(m: FaceMetrics | undefined, k: number): FaceMetrics | undefined {
  return (
    m && {
      advance: (cp) => {
        const a = m.advance(cp);
        return a === undefined ? undefined : a * k;
      },
      ...(m.lineHeight !== undefined ? { lineHeight: m.lineHeight * k } : {}),
      ...(m.ascent !== undefined ? { ascent: m.ascent * k } : {}),
      ...(m.descent !== undefined ? { descent: m.descent * k } : {}),
      kern: (l, r) => (m.kern?.(l, r) ?? 0) * k,
    }
  );
}

/** A family's faces of a weight and slant (see the module comment). */
function familyFaces(faces: readonly LibraryFace[]): FaceSource {
  const byFamily = new Map<string, LibraryFace[]>();
  for (const face of faces.slice(0, FACE_LIMITS.listed)) {
    const { scale, metrics } = face;
    const f = scale ? { ...face, metrics: () => scaled(metrics(), scale) } : face;
    const k = f.family.trim().toLowerCase();
    let list = byFamily.get(k);
    if (!list) byFamily.set(k, (list = []));
    list.push(f);
  }
  return (family, bold, italic) => {
    const list = byFamily.get(family.trim().toLowerCase());
    if (!list?.length) return undefined;
    const want = bold ? 700 : 400;
    // The slant asked for if the family has it, then the weight nearest the one asked for.
    const slant = list.some((f) => f.italic === italic) ? list.filter((f) => f.italic === italic) : list;
    let best = Number.POSITIVE_INFINITY;
    for (const f of slant) best = Math.min(best, Math.abs(f.weight - want));
    const near = slant.filter((f) => Math.abs(f.weight - want) === best);
    const whole = near.filter((f) => f.unicodeRange === undefined);
    const found = whole.map((f) => f.metrics()).filter((m): m is FaceMetrics => m !== undefined);
    if (whole.length < near.length) return sliced(found, near);
    if (!found.length) return undefined;
    if (found.length === 1) return found[0];
    // Subsets of one face: a character from the first that has it; the line metrics are the first face's
    // (the subsets of one family share them), and a pair's kerning is that of a face that has both.
    return merged(found[0]!, () => found);
  };
}

/** A face that has a font match's slices: `whole` (a deck's own face of the family) first, then a slice as asked for. */
function sliced(whole: readonly FaceMetrics[], near: readonly LibraryFace[]): FaceMetrics | undefined {
  const slices = near.flatMap((f) =>
    f.unicodeRange === undefined ? [] : [{ covers: rangeTest(f.unicodeRange), metrics: f.metrics }],
  );
  const from: Readable = function* (cp) {
    yield* whole;
    for (const s of slices) {
      const m = cp === undefined || s.covers(cp) ? s.metrics() : undefined;
      if (m) yield m;
    }
  };
  for (const first of from()) return merged(first, from);
  return undefined;
}

/** One face of several: `first`'s line metrics, a character of the first of `from` that has it. */
function merged(first: FaceMetrics, from: Readable): FaceMetrics {
  return {
    advance: (cp) => {
      for (const m of from(cp)) {
        const a = m.advance(cp);
        if (a !== undefined) return a;
      }
      return undefined;
    },
    ...(first.lineHeight !== undefined ? { lineHeight: first.lineHeight } : {}),
    ...(first.ascent !== undefined ? { ascent: first.ascent } : {}),
    ...(first.descent !== undefined ? { descent: first.descent } : {}),
    kern: (l, r) => {
      for (const m of from(l))
        if (m.advance(l) !== undefined && m.advance(r) !== undefined) return m.kern?.(l, r) ?? 0;
      return 0;
    },
  };
}

/** XML parts a deck's text and fonts are named in. */
const TEXT_PART =
  /^ppt\/(slides|slideLayouts|slideMasters|theme|tableStyles|notesSlides)\b.*\.xml$|^ppt\/tableStyles\.xml$/i;
/** `typeface="…"` of `a:latin`, `a:ea`, `a:cs`, `a:sym`, `a:font` (themes) and `a:buFont`. */
const TYPEFACE = /\btypeface="([^"]{1,200})"/g;
const TABLE = /<a:tbl[\s>]/;
/** SmartArt's data models (their text and typefaces) and drawings; a data model without a drawing is laid out. */
const DIAGRAM_PART = /^ppt\/diagrams\/[^/]*\.xml$/i;
const DIAGRAM_DATA = /<dgm:dataModel[\s>]/;
const DIAGRAM_DRAWN = /<dsp:sp[\s>]/;
/** Parts whose shapes a slide shows: slides, their layouts and masters. */
const SHOWN_PART = /^ppt\/(slides|slideLayouts|slideMasters)\//i;
/** Text runs' contents (for the scripts the deck writes in). */
const RUN_TEXT = /<a:t>([^<]{1,5000})<\/a:t>/g;
/** Families and characters looked at, at most. */
const MAX_FAMILIES = 256;
const MAX_TEXT_CHARS = 2_000_000;

/** What a deck needs measured (see the module comment): undefined when it has no table and no SmartArt to lay out. */
export function deckFaceNeeds(parts: ReadonlyMap<string, Uint8Array>): Set<string> | undefined {
  const decoder = new TextDecoder();
  let tables = false;
  const families = new Set<string>();
  let text = '';
  const takeFamilies = (xml: string) => {
    for (const m of xml.matchAll(TYPEFACE)) {
      const f = m[1]!.trim();
      // Theme references (+mj-lt, +mn-ea …) name no family: the theme's own typefaces are listed anyway.
      if (f && !f.startsWith('+') && families.size < MAX_FAMILIES) families.add(f);
    }
  };
  const takeText = (xml: string) => {
    if (text.length >= MAX_TEXT_CHARS) return;
    for (const m of xml.matchAll(RUN_TEXT)) {
      text += m[1]!;
      if (text.length >= MAX_TEXT_CHARS) break;
    }
  };
  // Only a drawing with shapes counts: PowerPoint also writes empty ones.
  let undrawn = 0;
  const models: string[] = [];
  for (const [path, bytes] of parts) {
    if (!bytes.length || !DIAGRAM_PART.test(path)) continue;
    const xml = decoder.decode(bytes);
    if (DIAGRAM_DATA.test(xml) && models.push(xml)) undrawn++;
    else if (DIAGRAM_DRAWN.test(xml)) undrawn--;
  }
  if (undrawn > 0)
    for (const xml of models) {
      takeFamilies(xml);
      takeText(xml);
    }
  for (const [path, bytes] of parts) {
    if (!bytes.length || !TEXT_PART.test(path)) continue;
    const xml = decoder.decode(bytes);
    // A table on a slide, its layout or its master (a template's grid on the master): the hub's task measures
    // every table the walk reaches, so the browser's parse needs faces for each of them as well.
    if (!tables && SHOWN_PART.test(path) && TABLE.test(xml)) tables = true;
    takeFamilies(xml);
    if (SHOWN_PART.test(path)) takeText(xml);
  }
  if (!tables && undrawn <= 0) return undefined;
  const out = new Set<string>();
  for (const f of families) {
    out.add(f);
    const sub = substituteOf(f);
    if (sub) out.add(sub);
  }
  for (const code of textScripts(text)) for (const f of SCRIPT_FALLBACK_FONTS[code] ?? []) out.add(f);
  out.add(DEFAULT_FONT);
  return out;
}

/**
 * A face the parse measures with: its family, weight, slant and file URL (a library face the operator fetches), or
 * its `bytes` (C4: a deck's embedded face decoded in the browser, used without a fetch).
 */
export type FaceFile = {
  family: string;
  weight: number;
  italic: boolean;
  url: string;
  bytes?: Uint8Array;
  /** A font match's slice (`LibraryFace.unicodeRange`). */
  unicodeRange?: string;
  /** `LibraryFace.scale`. */
  scale?: number;
};

/**
 * The faces of `library` a deck needs (`needs`, lower-cased compare), at most `FACE_LIMITS.files`, in
 * library order.
 */
export function facesForDeck(needs: ReadonlySet<string>, library: readonly FaceFile[]): FaceFile[] {
  const want = new Set([...needs].map((f) => f.trim().toLowerCase()));
  const out: FaceFile[] = [];
  for (const f of library.slice(0, FACE_LIMITS.listed)) {
    if (!want.has(f.family.trim().toLowerCase())) continue;
    out.push(f);
    if (out.length >= FACE_LIMITS.files) break;
  }
  return out;
}

/** Whether `bytes` are a font file the browser's parse reads itself (TrueType or OpenType, a collection). */
export function sfntReadable(bytes: Uint8Array): boolean {
  const tag = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);
  return tag === '\u0000\u0001\u0000\u0000' || tag === 'OTTO' || tag === 'true' || tag === 'ttcf';
}

/**
 * The largest table a face is measured with, as the hub reads one (`apps/hub/src/fonts/sfnt.ts`
 * `FONT_LIMITS.maxTableBytes`): an `OS/2`, `GPOS` or `kern` table past it is left out (the face is measured
 * without it), a larger required table makes the face unreadable. The same on both sides, so a large CJK
 * face kerns alike.
 */
export const FACE_TABLE_MAX_BYTES = 4 * 1024 * 1024;
const OPTIONAL_TABLES = new Set(['OS/2', 'GPOS', 'kern']);

/** A TrueType or OpenType face's metrics (the first face of a collection) as the hub reads them. */
export function sfntFaceMetrics(bytes: Uint8Array): FaceMetrics | undefined {
  try {
    if (!sfntReadable(bytes)) return undefined;
    const ttc = bytes[0] === 0x74 && bytes[1] === 0x74 && bytes[2] === 0x63 && bytes[3] === 0x66;
    const at = ttc ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12) : 0;
    const t = tablesAt(bytes, at);
    if (!t) return undefined;
    for (const tag of ['head', 'hhea', 'hmtx', 'cmap'])
      if ((t(tag)?.length ?? 0) > FACE_TABLE_MAX_BYTES) return undefined;
    return metricsOfTables((tag) => {
      const v = t(tag);
      return v && OPTIONAL_TABLES.has(tag) && v.length > FACE_TABLE_MAX_BYTES ? undefined : v;
    });
  } catch {
    return undefined;
  }
}

/** Thrown when a deck's table or diagram needs a face the browser's parse cannot read: the hub parses that deck. */
export class FaceUnreadable extends Error {}
const onlyTheHub = (family: string) =>
  `a table or diagram uses ${family.slice(0, 100)}, whose font file only the hub can measure`;
const sameFamily = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The faces a deck needs (`deckFaceNeeds`), fetched (`get`: the operator's import worker fetches the library's
 * files from the hub) and read as the hub reads them (`sfntFaceMetrics`), within `FACE_LIMITS`: a
 * `FaceSource`, or undefined for a deck without a table or SmartArt to lay out. A needed face that is not TrueType or OpenType (a
 * WOFF or WOFF2 file, which the hub decompresses and a browser cannot measure from) throws `FaceUnreadable`,
 * so that deck is parsed on the hub and measured as there; so does a font match (its slices are WOFF2 files), before
 * anything is fetched: a match of more slices than `FACE_LIMITS.files` would hide the families after it. A face that cannot be fetched is missing, as a
 * file the hub cannot read.
 */
export async function loadDeckFaces(
  parts: ReadonlyMap<string, Uint8Array>,
  library: readonly FaceFile[],
  get: (url: string) => Promise<Uint8Array | undefined>,
): Promise<FaceSource | undefined> {
  const needs = deckFaceNeeds(parts);
  if (!needs) return undefined;
  const matched = library
    .slice(0, FACE_LIMITS.listed)
    .find((f) => f.unicodeRange !== undefined && [...needs].some((n) => sameFamily(n, f.family)));
  if (matched) throw new FaceUnreadable(onlyTheHub(matched.family));
  const faces: LibraryFace[] = [];
  let bytes = 0;
  for (const f of facesForDeck(needs, library)) {
    let b: Uint8Array | undefined = f.bytes;
    if (!b)
      try {
        b = await get(f.url);
      } catch {
        b = undefined;
      }
    if (!b || b.length > FACE_LIMITS.fileBytes || bytes + b.length > FACE_LIMITS.bytes) continue;
    bytes += b.length;
    if (!sfntReadable(b)) throw new FaceUnreadable(onlyTheHub(f.family));
    const m = sfntFaceMetrics(b);
    faces.push({
      family: f.family,
      weight: f.weight,
      italic: f.italic,
      ...(f.scale ? { scale: f.scale } : {}),
      metrics: () => m,
    });
  }
  return faceSourceOf(faces);
}
