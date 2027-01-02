import { DEFAULT_FONT, SCRIPT_FALLBACK_FONTS } from '@ordo/domain';

import { metricCompatible, sizeAdjust, widthSize } from './metricFamilies.ts';
import type { OutlineFace } from './sfnt/glyf.ts';
import type { FaceRequest, FontEnv } from './types.ts';

export {
  METRIC_FAMILIES,
  metricCompatible,
  sizeAdjust,
  type StandInFields,
  standInFields,
} from './metricFamilies.ts';

/*
 * The font resolver (design/27 §10). Owner: fonts (E).
 *
 * Each drawer (the outputs' asset worker, the operator's thumbnail worker and the editor page) installs one
 * `FontResolver` as its `FontEnv`:
 * - Every face is registered as FontFace('o' + hash8(scope + family + sorted face keys), data,
 *   {weight, style, unicodeRange}), and no internal name is ever registered twice. A worker that measured a
 *   family string before the face was added keeps the fallback width for that string (the verified probe),
 *   while a family name never resolved before takes the new face; so a changed face set (a late, retried or
 *   added face) registers the whole family again under a fresh name and it takes effect without a restart.
 * - A family enters font strings only once all its faces of that round have loaded and been added; then
 *   `generation` changes, which invalidates memoised layouts (rich.ts), and the width cache never sees the
 *   new string before (its key is the font string).
 * - Font strings are built only from loaded internal names, in this order: the exact library face, the
 *   style's `fallbackFonts`, the script fallback for `FaceRequest.script` (SCRIPT_FALLBACK_FONTS), then the
 *   original family name (last resort: the asset worker reports it), ordo's default face (Inter, once
 *   shipped) and today's generic chain.
 * - A face whose file cannot be read or parsed is retried with backoff (2 s doubling to 5 min) and at once on
 *   the next `sync`; the rest of its family loads without it meanwhile. A retry loads the failed face alone
 *   first (one read, not the whole family's), and only when it loads is the family registered again with it.
 * - Reading and parsing a face time out (15 s: a half-open fetch to a NAS that restarted counts as a
 *   failure), and `sync` never waits for a background retry already running: it reports the state as it is,
 *   and the retry's result is announced through `onChange` as a late change. So a stalled file can never
 *   hold up the asset worker's job queue, which runs `sync` in order with the raster jobs.
 * - The legacy `fontString` (text2d.ts) uses the installed resolver too, so legacy and rich objects resolve
 *   families identically in every drawer; with no resolver installed (`LEGACY_FONT_ENV`) it is byte for byte
 *   today's string.
 *
 * Bundled substitutes and script fallbacks (M3) are ordinary faces to the resolver: once the hub lists them
 * in the output-config fonts they load like any other and their families appear in the stacks above. They
 * should carry their script's `unicodeRange`, so a script fallback never draws Latin text ahead of the
 * original family name.
 *
 * `metricMatch(family, fallbacks)` says whether the face that draws a family's text is the family's own or
 * a metric-compatible one (`METRIC_FAMILIES`): the family's faces when they have loaded and are not a
 * stand-in (`FontFile.substitute`), else the first loaded `fallbackFonts` entry when it is a metric
 * substitute of the family. Only then does PowerPoint's stored autofit scale hold (design/27 §6 step 10):
 * PowerPoint computed it with the family's own widths, and a face of other widths (Aptos drawn with Inter)
 * breaks the lines elsewhere, so the box is fitted again from full size, as LibreOffice fits it.
 *
 * The bake profile (`new FontResolver(host, { profile: 'bake', blank })`, sub-wave 3; design 29 section 1.2): the
 * pre-rendered picture of a slide is made with the library's and the bundled faces ONLY, so the same slide gives the
 * same picture on every computer and no screen ever sees a face the picture did not use. A bake font string holds,
 * in this order, the exact library face, the loaded `fallbackFonts`, the loaded script fallbacks, the loaded
 * default face (`DEFAULT_FONT`) and the BLANK face (blankface.ts) last. It never holds the requested family as the
 * computer might have it and never the legacy chain (Inter, Segoe UI, Arial, sans-serif): a character no loaded
 * face covers lands on the blank face and draws as nothing, where it would otherwise be drawn by a face of the
 * computer that makes the picture. The resolver reports what the bake could not resolve (`bakeReport`: the
 * families asked for, the stacks that held no loaded face, the requests served by the default face alone;
 * `failedFamilies`: wanted faces that are not loaded); `bake.ts` turns them into a failed picture or a list of
 * stand-in names. The live profile, the default, is byte for byte what it was (bake.pins.test.ts).
 */

/** Today's generic chain after the requested family (`fontString` in text2d.ts). */
const LEGACY_TAIL = ['"Inter"', '"Segoe UI"', 'Arial', 'sans-serif'] as const;
/** Today's fallback chain after the requested family, as one CSS family list. */
export const LEGACY_FALLBACK = LEGACY_TAIL.join(', ');

/** A CSS family name, quoted. Callers pass clamped names (no quotes, backslashes or newlines). */
export function quoteFamily(family: string): string {
  return `"${family}"`;
}

/** The CSS font shorthand for `req` with this family list. */
export function cssFont(req: FaceRequest, families: string): string {
  const style = req.italic ? 'italic ' : '';
  const variant = req.smallCaps ? 'small-caps ' : '';
  return `${style}${variant}${req.weight} ${req.sizePx}px ${families}`;
}

/** Family names straight from the request, then today's chain: what drawers did before the resolver. */
export const LEGACY_FONT_ENV: FontEnv = {
  generation: 0,
  font(req) {
    const families = [req.family, ...req.fallbacks].filter((f) => f).map(quoteFamily);
    return cssFont(req, families.length ? `${families.join(', ')}, ${LEGACY_FALLBACK}` : LEGACY_FALLBACK);
  },
};

let installed: FontEnv = LEGACY_FONT_ENV;

/** Install the drawer's font environment (once per worker or page; the editor and both workers do). */
export function installFontEnv(env: FontEnv): void {
  installed = env;
}

/** The installed font environment (`LEGACY_FONT_ENV` until a drawer installs one). */
export function currentFontEnv(): FontEnv {
  return installed;
}

/** FNV-1a (32 bit) of the UTF-16 units of `s`, as 8 lower-case hex digits. */
export function hash8(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** One font file to register: a library `Font` (upload, google, bundled) as the drawers receive it. */
export type FontFile = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** SHA-256 of the file: what the drawer reads it by. */
  hash: string;
  /** CSS unicode-range of a subset face (Google Fonts subsets, M3). */
  unicodeRange?: string;
  /** A deck-embedded face: only that presentation's objects use it (M8). '' or absent: the library. */
  scope?: string;
  /**
   * Another family's face registered under `family`, with other widths: a stand-in such as fontconfig's
   * face for a family the machine lacks (the fidelity harness). Text in the family draws with it, but
   * PowerPoint's stored autofit scale for the family no longer holds (`metricMatch`). A metric-compatible
   * stand-in (Carlito for Calibri) is not a substitute in this sense.
   */
  substitute?: boolean;
  /**
   * A font match's face (`Font.standIn`), of the missing family's widths or not: it draws only while it is listed
   * (`sync`). Any other face goes on drawing when its family leaves the list.
   */
  standIn?: boolean;
  /** A font match's size as a share of the text's (`FontMatchFace.scale`); absent: 1. */
  scale?: number;
};

/** What a face needs to be once created: a FontFace, or a test double. */
export type FaceLike = { load(): Promise<unknown> };

/** Where faces come from and go to; each drawer passes its own. */
export type FontHost = {
  /** The face set font strings resolve against: `self.fonts` in a worker, `document.fonts` on a page. */
  set: { add(face: FaceLike): unknown; delete(face: FaceLike): unknown } | undefined;
  /** The face's file: its bytes, or a URL the browser fetches (`url(...)`). Throws when unavailable. */
  data(file: FontFile): Promise<ArrayBuffer | string>;
  /** Create a face (default: `new FontFace(name, data, descriptors)`). */
  face?(name: string, data: ArrayBuffer | string, descriptors: FontFaceDescriptors): FaceLike;
  /** Run `fn` after `ms`; returns a cancel function (default: setTimeout). */
  timer?(fn: () => void, ms: number): () => void;
  /** Milliseconds, monotonic enough for backoff (default: Date.now). */
  now?(): number;
  /** Retry backoff of a face that failed: first delay, doubling up to max. */
  retry?: { firstMs: number; maxMs: number };
  /** Reading a face's file, and parsing it, each fail after this long (default 15 s). */
  timeoutMs?: number;
  /** Text asked for a family that has no face here: a drawer that reads its fonts as they are needed looks for one. */
  missed?(family: string, scope: string): void;
};

/** Which font strings a resolver builds: `live` (the default: today's) or `bake` (the picture's, see the header). */
export type FontProfile = 'live' | 'bake';

/** Options of a resolver. A `bake` profile needs the blank face's family (`BlankFace.family`, already quoted). */
export type FontResolverOptions = {
  profile?: FontProfile;
  blank?: { family: string };
};

/** What the bake profile could not resolve, since the last `bakeReset`; families lower-cased. */
export type BakeFontReport = {
  /** Every family a request looked at: its own, its fallbacks, its script fallbacks and the default. */
  chain: Set<string>;
  /** Families of requests whose stack held no loaded face at all (their text would draw as nothing). */
  empty: Set<string>;
  /** Families of requests served by the default face alone (no face of theirs, no listed fallback loaded). */
  standIns: Set<string>;
};

const bakeState = (): BakeFontReport => ({ chain: new Set(), empty: new Set(), standIns: new Set() });

/** A change of the resolved faces: these families (lower-case) draw differently from now on. */
export type FontChange = {
  families: string[];
  /** True when a retry loaded them, outside any `sync`: content drawn before used a fallback for them. */
  late: boolean;
};

export type FontSyncResult = {
  /** Faces of the listed families that are loaded. */
  loaded: number;
  /** One line per listed face that is not loaded: family, weight (i = italic) and the reason. */
  failed: string[];
  /** Families (lower-case) whose faces changed during this sync: content drawn before used others. */
  ready: string[];
};

/** The identity of a face within its family: its file, its descriptors and whether it is a stand-in or a match's. */
export function faceKey(f: FontFile): string {
  return `${f.hash}|${f.weight}|${f.style}|${f.unicodeRange ?? ''}${f.substitute === true ? '|substitute' : ''}${f.standIn === true ? '|standin' : ''}${f.scale ? `|x${f.scale}` : ''}`;
}

/** 'o' + hash8 of the scope, the family and its sorted face keys: the base of a family's internal name. */
export function internalFamilyName(scope: string, family: string, keys: readonly string[]): string {
  return `o${hash8(`${scope}\u0000${family.trim().toLowerCase()}\u0000${[...keys].sort().join('\u0001')}`)}`;
}

const familyKey = (scope: string, family: string) => `${scope}\u0000${family.trim().toLowerCase()}`;

const DEFAULT_RETRY = { firstMs: 2000, maxMs: 300_000 };
const DEFAULT_TIMEOUT_MS = 15_000;
/**
 * Faces read and parsed at once, over all families. A library may list thousands (a Korean family comes in about a hundred
 * slices a weight), and a browser refuses every request past some 2,800 in flight (`ERR_INSUFFICIENT_RESOURCES`).
 */
export const FACES_AT_ONCE = 16;
/** The family name of a face loaded only to see whether it loads (never added to a face set). */
const PROBE_NAME = 'o-probe';

function defaultFace(name: string, data: ArrayBuffer | string, descriptors: FontFaceDescriptors): FaceLike {
  if (typeof FontFace === 'undefined') throw new Error('FontFace is not available here');
  return new FontFace(name, typeof data === 'string' ? `url(${JSON.stringify(data)})` : data, descriptors);
}

function defaultTimer(fn: () => void, ms: number): () => void {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
}

/** How loading one face went: the face, or why not. */
type LoadedFace = {
  key: string;
  file: FontFile;
  face?: FaceLike;
  data?: ArrayBuffer | string;
  error: string;
};

type Active = {
  name: string;
  keys: string[];
  files: FontFile[];
  faces: FaceLike[];
  /** Every face is a stand-in (`FontFile.substitute`): the family's text is not drawn in its own widths. */
  substitute: boolean;
  /** Every face is a font match's (`FontFile.standIn`). */
  matched: boolean;
};

type Family = {
  key: string;
  /** The family as first listed (lower-cased in reports). */
  family: string;
  scope: string;
  /** Faces the drawer wants, by face key: the latest `sync` that listed the family. */
  want: Map<string, FontFile>;
  /** The registered face set, or null before the first load. */
  active: Active | null;
  /** Faces that failed, by face key: when they may be tried again, and why. */
  failed: Map<string, { attempts: number; next: number; error: string }>;
  cancel: (() => void) | null;
  /** Loading rounds run one after another per family. */
  chain: Promise<void>;
  /** A background retry round is queued or running: `sync` does not wait for it. */
  retrying: boolean;
};

/** How many wanted faces of `families` are loaded, and why each other one is not. */
function report(families: Iterable<Family>): { loaded: number; failed: string[] } {
  let loaded = 0;
  const failed: string[] = [];
  for (const fam of families)
    for (const [k, f] of fam.want) {
      if (fam.active?.keys.includes(k)) loaded++;
      else {
        const why = fam.failed.get(k)?.error ?? 'not loaded';
        failed.push(`${f.family} ${f.weight}${f.style === 'italic' ? 'i' : ''}: ${why}`);
      }
    }
  return { loaded, failed };
}

/**
 * C3 X2b: the bytes of faces kept for their glyph outlines (`FontResolver.outlines`): a face larger than `face` is not
 * kept (its text draws in slices), and the faces kept stay within `total`, the least recently asked for let go first.
 */
export const OUTLINE_BYTES = { face: 16 * 2 ** 20, total: 48 * 2 ** 20 } as const;
let outlineLimit: { readonly face: number; readonly total: number } = OUTLINE_BYTES;

/** A host with less memory keeps fewer of them (the Cast page, design/46 §7); undefined: `OUTLINE_BYTES` again. */
export function limitOutlines(limit: { face: number; total: number } | undefined): void {
  outlineLimit = limit ?? OUTLINE_BYTES;
}

/** The TrueType outline reader's module (`sfnt/glyf.ts`), loaded on demand. */
export type OutlineReader = () => Promise<{ outlineFace(bytes: Uint8Array): OutlineFace | undefined }>;

let outlineReader: OutlineReader | undefined;

/**
 * Install the outline reader (deepen 1, H): only the warp painter asks for outlines, so its glue (`warp.ts`) installs
 * `() => import('./sfnt/glyf.ts')` when it loads, and the reader's chunk is built only where the painter is (never
 * the phone's thumbnail worker or the page's first load). None installed: no face has outlines (a warp draws in
 * slices, 0.14.0's painter) and no file is read for them. Undefined uninstalls (tests).
 */
export function useOutlineReader(read: OutlineReader | undefined): void {
  outlineReader = read;
}

/** A face's outlines: being read, read (`face`, `bytes` kept), or none (not TrueType, too large, unavailable). */
type OutlineEntry = {
  state: 'loading' | 'ready' | 'none';
  face?: OutlineFace;
  bytes: number;
  promise?: Promise<void>;
};

/** The parts of a CSS font string (`cssFont`): italic, small caps, weight and the quoted families in order. */
function fontParts(
  font: string,
): { italic: boolean; smallCaps: boolean; weight: number; families: string[] } | undefined {
  const m = /^(italic )?(small-caps )?(\d+) [\d.]+px (.*)$/.exec(typeof font === 'string' ? font : '');
  if (!m) return undefined;
  const families: string[] = [];
  for (const part of m[4]!.split(',')) {
    const t = part.trim();
    families.push(t.startsWith('"') && t.endsWith('"') && t.length >= 2 ? t.slice(1, -1) : t);
    if (families.length >= 64) break;
  }
  return { italic: !!m[1], smallCaps: !!m[2], weight: Number(m[3]), families };
}

/** Whether a CSS unicode-range ('U+0000-00FF, U+0131, U+4??') covers `cp`; no range covers everything. */
function inRange(range: string | undefined, cp: number): boolean {
  if (!range) return true;
  for (const part of range.split(',').slice(0, 256)) {
    const t = part.trim().toUpperCase();
    const m = /^U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?$/.exec(t);
    if (!m) continue;
    const lo = Number.parseInt(m[1]!.replace(/\?/g, '0'), 16);
    const hi = m[2] ? Number.parseInt(m[2], 16) : Number.parseInt(m[1]!.replace(/\?/g, 'F'), 16);
    if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

/**
 * The drawers' font resolver: registers faces under internal names, retries failed ones and builds font
 * strings from what has loaded. `new FontResolver()` without a host only resolves families announced with
 * `loaded()` (tests, and drawers that register faces themselves).
 */
export class FontResolver implements FontEnv {
  #generation = 0;
  readonly #host: FontHost | undefined;
  readonly #families = new Map<string, Family>();
  /** Every internal name ever handed out: none is used twice. */
  readonly #used = new Set<string>();
  readonly #listeners = new Set<(c: FontChange) => void>();
  #disposed = false;
  /** Faces loading now (`FACES_AT_ONCE`), and those that wait for a place, first come first served. */
  #loading = 0;
  readonly #waiting: (() => void)[] = [];
  /** The blank face's quoted family, last in every bake font string: set only in the bake profile. */
  readonly #blank: string = '';
  /** What the bake profile's `font` looked at since `bakeReset`. */
  #bake: BakeFontReport = bakeState();
  /** C3 X2b: faces' outlines by face key, least recently asked for first (`OUTLINE_BYTES`). */
  readonly #outlines = new Map<string, OutlineEntry>();
  #outlineAsks = 0;
  #outlineBytes = 0;
  /** Judge-40 check gochk-1: outline reads settled (`outlineReads`), and who is told (`onOutlinesRead`). */
  #outlineReads = 0;
  readonly #outlineListeners = new Set<() => void>();

  constructor(host?: FontHost, options: FontResolverOptions = {}) {
    this.#host = host;
    if (options.profile === 'bake') {
      if (!options.blank?.family.trim()) throw new Error('no blank face');
      this.#blank = options.blank.family;
    }
  }

  /** The profile this resolver builds font strings for (`FontProfile`). */
  get profile(): FontProfile {
    return this.#blank ? 'bake' : 'live';
  }

  get generation(): number {
    return this.#generation;
  }

  /**
   * Register the drawer's faces: the whole list it should have (the output's config and service fonts, the
   * library). A listed family whose face set changed loads again under a fresh name; failed faces are tried
   * again now. Families absent from the list keep their faces (content still on screen may use them) but
   * are no longer retried; only a family drawn wholly with a font match's faces (`FontFile.standIn`) stops
   * drawing at once, so nothing (a warm bake worker above all) draws a match that was removed. Resolves once
   * this round of loads has settled (each read and parse is bounded by the host's timeout); a family busy with
   * a background retry is not waited for. Retries continue in the background and are announced through
   * `onChange`.
   */
  async sync(files: readonly FontFile[]): Promise<FontSyncResult> {
    const groups = this.#grouped(files);
    const ready = new Set<string>();
    for (const fam of this.#families.values()) {
      if (groups.has(fam.key)) continue;
      fam.cancel?.();
      fam.cancel = null;
      fam.failed.clear();
      if (!fam.scope && fam.active?.files.length && fam.active.files.every((f) => f.standIn === true)) {
        this.#removeFaces(fam.active);
        fam.active = null;
        ready.add(fam.family.toLowerCase());
        this.#changed([fam.family.toLowerCase()], false);
      }
      fam.want = new Map((fam.active?.files ?? []).map((f) => [faceKey(f), f]));
    }
    return this.#want(groups, ready);
  }

  /**
   * As `sync`, for the families in `files` alone, each with all the faces it should have: the others stay as they are, and
   * this waits for none of them.
   */
  add(files: readonly FontFile[]): Promise<FontSyncResult> {
    return this.#want(this.#grouped(files), new Set());
  }

  #grouped(files: readonly FontFile[]): Map<string, FontFile[]> {
    const groups = new Map<string, FontFile[]>();
    for (const f of files) {
      if (!f || typeof f.family !== 'string' || !f.family.trim() || typeof f.hash !== 'string' || !f.hash)
        continue;
      const key = familyKey(f.scope ?? '', f.family);
      const g = groups.get(key);
      if (g) g.push(f);
      else groups.set(key, [f]);
    }
    return groups;
  }

  async #want(groups: Map<string, FontFile[]>, ready: Set<string>): Promise<FontSyncResult> {
    const now = this.#now();
    const rounds: Promise<void>[] = [];
    for (const [key, list] of groups) {
      let fam = this.#families.get(key);
      if (!fam) {
        fam = {
          key,
          family: list[0]!.family.trim(),
          scope: list[0]!.scope ?? '',
          want: new Map(),
          active: null,
          failed: new Map(),
          cancel: null,
          chain: Promise.resolve(),
          retrying: false,
        };
        this.#families.set(key, fam);
      }
      fam.want = new Map(list.map((f) => [faceKey(f), f]));
      for (const [k, x] of fam.failed) {
        if (fam.want.has(k)) x.next = now;
        else fam.failed.delete(k);
      }
      // Behind a background retry (whose read may hang until its timeout) the round runs later and is
      // announced as a late change; this sync reports the state as it is.
      if (fam.retrying) void this.#enqueue(fam);
      else rounds.push(this.#enqueue(fam, ready));
    }
    await Promise.all(rounds);
    return { ...report([...groups.keys()].map((k) => this.#families.get(k)!)), ready: [...ready] };
  }

  /**
   * Announce faces registered elsewhere under `internal` (a name never resolved before): the family resolves
   * to it from now on. `substitute`: they are another family's faces (`FontFile.substitute`); `standIn`: a font match's.
   */
  loaded(f: {
    family: string;
    internal: string;
    scope?: string;
    substitute?: boolean;
    standIn?: boolean;
  }): void {
    const key = familyKey(f.scope ?? '', f.family);
    let fam = this.#families.get(key);
    if (!fam) {
      fam = {
        key,
        family: f.family.trim(),
        scope: f.scope ?? '',
        want: new Map(),
        active: null,
        failed: new Map(),
        cancel: null,
        chain: Promise.resolve(),
        retrying: false,
      };
      this.#families.set(key, fam);
    }
    fam.active = {
      name: f.internal,
      keys: [],
      files: [],
      faces: [],
      substitute: f.substitute === true,
      matched: f.standIn === true,
    };
    this.#used.add(f.internal);
    this.#changed([fam.family.toLowerCase()], false);
  }

  /** Whether `family` has loaded faces (case-insensitive): text in it draws in its own face. */
  isLoaded(family: string, scope = ''): boolean {
    return this.#name(family, scope) !== undefined;
  }

  /** The internal name `family` resolves to, or undefined while none of its faces has loaded. */
  nameOf(family: string, scope = ''): string | undefined {
    return this.#name(family, scope);
  }

  /** Every listed face: how many are loaded, and why each other one is not. */
  stats(): { loaded: number; failed: string[] } {
    return report(this.#families.values());
  }

  /** Called after every change of the resolved faces (generation bumped). Returns the unsubscribe. */
  onChange(fn: (c: FontChange) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** Stop retrying (tests, a drawer going away). Faces already registered stay. */
  dispose(): void {
    this.#disposed = true;
    for (const fam of this.#families.values()) {
      fam.cancel?.();
      fam.cancel = null;
    }
  }

  font(req: FaceRequest): string {
    return this.#fontIn(req, '');
  }

  /** Views of this resolver for one presentation's deck-embedded faces (`scoped`), one per scope. */
  readonly #scopes = new Map<string, FontEnv>();

  /**
   * The font environment of one presentation (B3 embedded fonts): its deck-embedded faces (`FontFile.scope`) come
   * first in every font string, then exactly what `font` builds (live or bake profile), so a character a subset
   * face lacks falls through to the library's face of the family. One stable object per scope (layouts memoised by
   * environment stay valid), sharing this resolver's `generation`. `scoped('')` is the resolver itself.
   */
  scoped(scope: string): FontEnv {
    if (!scope) return this;
    let env = this.#scopes.get(scope);
    if (!env) {
      const self = this;
      env = {
        font: (req: FaceRequest) => self.#fontIn(req, scope),
        get generation() {
          return self.generation;
        },
        get outlineReads() {
          return self.outlineReads;
        },
        metricMatch: (family: string, fallbacks: readonly string[]) => {
          const own = self.#active(family, scope);
          return own ? !own.substitute : self.metricMatch(family, fallbacks);
        },
        matched: (family: string) =>
          (self.#active(family, scope) ?? self.#active(family, ''))?.matched === true,
        // Internal names are unique across scopes: the resolver answers for the scope's faces too.
        outlines: (font: string) => self.outlines(font),
        outlinesSettled: (font: string) => self.outlinesSettled(font),
        outlineFor: (font: string, cp: number) => self.outlineFor(font, cp),
      };
      this.#scopes.set(scope, env);
    }
    return env;
  }

  /** The loaded families a font string names, in its order; undefined at the first name that is none of ours. */
  #outlineFamilies(
    font: string,
  ): { parts: NonNullable<ReturnType<typeof fontParts>>; actives: (Active | undefined)[] } | undefined {
    const parts = fontParts(font);
    if (!parts) return undefined;
    const byName = new Map<string, Active>();
    for (const fam of this.#families.values())
      if (fam.active?.files.length) byName.set(fam.active.name, fam.active);
    return { parts, actives: parts.families.map((n) => byName.get(n)) };
  }

  /**
   * C3 X2b: read the TrueType outlines of every face of the loaded families `font` names (each face's bytes read again
   * through the host, kept within `OUTLINE_BYTES`). Resolves when they are read or known unreadable; never rejects.
   * Nothing draws waiting for it: a draw before draws slices (`outlineFor` is undefined meanwhile).
   */
  async outlines(font: string): Promise<void> {
    try {
      const fams = this.#outlineFamilies(font);
      if (!fams) return;
      if (!this.outlinesSettled(font)) this.#outlineAsks++;
      const waits: Promise<void>[] = [];
      for (const a of fams.actives) for (const f of a?.files ?? []) waits.push(this.#outlineOf(f));
      await Promise.all(waits);
    } catch {
      /* never rejects */
    }
  }

  /**
   * Review stale-1: how many times `outlines` was asked for a font whose outlines were not all read yet. The warp
   * painter asks only then, and a draw right after such an ask draws slices; the bake compares this before and after
   * its draw and, when it moved, awaits `outlinesRead` and draws again, so a picture stored under the outline key is
   * drawn from outlines.
   */
  get outlineAsks(): number {
    return this.#outlineAsks;
  }

  /**
   * Judge-40 check gochk-1: how many faces' outline reads have settled (read or known unreadable). A draw made before
   * one settled may draw otherwise than one after it (the warp painter strokes an affine run's outline from the glyph
   * outlines only once they are read, and affine text is not pictured, so no picture key tells them apart); a cache of
   * drawn text keys on this (the editor's text raster, `textRasterKey`). Not `generation`: layouts stay valid.
   */
  get outlineReads(): number {
    return this.#outlineReads;
  }

  /** Called after each face's outline read settles (`outlineReads` advanced). Returns the unsubscribe. */
  onOutlinesRead(fn: () => void): () => void {
    this.#outlineListeners.add(fn);
    return () => this.#outlineListeners.delete(fn);
  }

  /** Resolves once every outline read in flight has settled (read or known unreadable); never rejects. */
  async outlinesRead(): Promise<void> {
    for (;;) {
      const waits = [...this.#outlines.values()].flatMap((e) => (e.promise ? [e.promise] : []));
      if (!waits.length) return;
      await Promise.all(waits.map((p) => p.catch(() => undefined)));
    }
  }

  /** Whether every face of the loaded families `font` names has its outlines read or known unreadable. */
  outlinesSettled(font: string): boolean {
    const fams = this.#outlineFamilies(font);
    if (!fams) return true;
    for (const a of fams.actives)
      for (const f of a?.files ?? []) {
        const e = this.#outlines.get(faceKey(f));
        if (!e || e.state === 'loading') return false;
      }
    return true;
  }

  /**
   * C3 X2b: the outline glyph drawing `cp` in `font`, synchronously (`FontEnv.outlineFor`): the families are tried in
   * the string's order as the browser does; the first of ours whose faces of exactly the asked weight and style cover
   * `cp` (unicode-range and cmap) answers, with outlines read. Undefined when a family that may draw it is not ours (a
   * system face), would draw it from another weight or style (synthesised), is not settled, or with small caps.
   */
  outlineFor(font: string, cp: number): { face: OutlineFace; gid: number } | undefined {
    try {
      const fams = this.#outlineFamilies(font);
      if (!fams || fams.parts.smallCaps || !Number.isInteger(cp)) return undefined;
      const style = fams.parts.italic ? 'italic' : 'normal';
      for (const a of fams.actives) {
        if (!a) return undefined;
        let other = false;
        for (const f of a.files) {
          if (!inRange(f.unicodeRange, cp)) continue;
          const e = this.#outlines.get(faceKey(f));
          if (!e || e.state === 'loading') return undefined;
          const gid = e.face?.glyphId(cp) ?? 0;
          const exact = f.weight === fams.parts.weight && f.style === style;
          if (exact && e.face && gid) {
            // Most recently asked for: last to be let go.
            this.#outlines.delete(faceKey(f));
            this.#outlines.set(faceKey(f), e);
            return { face: e.face, gid };
          }
          // A face of the family that may draw it but is not read, or of another weight or style: not ours to draw.
          if (exact && e.state === 'none') return undefined;
          if (!exact) other ||= e.state === 'none' || gid > 0;
        }
        if (a.files.some((f) => f.weight === fams.parts.weight && f.style === style)) continue;
        if (other) return undefined;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  /** Bytes of faces kept for outlines (tests). */
  outlineBytes(): number {
    return this.#outlineBytes;
  }

  #outlineOf(f: FontFile): Promise<void> {
    const key = faceKey(f);
    const hit = this.#outlines.get(key);
    if (hit) return hit.promise ?? Promise.resolve();
    const e: OutlineEntry = { state: 'loading', bytes: 0 };
    this.#outlines.set(key, e);
    e.promise = (async () => {
      try {
        const host = this.#host;
        const read = outlineReader;
        const data = host && read ? await this.#timed(host.data(f), 'reading the font') : undefined;
        if (read && data instanceof ArrayBuffer && data.byteLength <= outlineLimit.face) {
          // The reader is loaded with the first warped object that asks (never on a first load without WordArt).
          const { outlineFace } = await read();
          const face = outlineFace(new Uint8Array(data));
          if (face) {
            // Drawn at another size: as many more units to the em.
            e.face = f.scale ? { ...face, upm: face.upm / f.scale } : face;
            e.bytes = data.byteLength;
          }
        }
      } catch {
        /* none */
      }
      e.state = e.face ? 'ready' : 'none';
      delete e.promise;
      if (this.#outlines.get(key) !== e) return;
      this.#outlineBytes += e.bytes;
      // Let the least recently asked for go until the kept bytes are within the total.
      for (const [k, x] of this.#outlines) {
        if (this.#outlineBytes <= outlineLimit.total) break;
        if (k === key || x.state === 'loading') continue;
        this.#outlines.delete(k);
        this.#outlineBytes -= x.bytes;
      }
      this.#outlineReads++;
      for (const fn of [...this.#outlineListeners])
        try {
          fn();
        } catch {
          /* a listener's failure is its own */
        }
    })();
    return e.promise;
  }

  /** `req` at the size it is drawn at: `asWide` text in a substitute whose widths are only near its family's. */
  #sized(req: FaceRequest, scope: string): FaceRequest {
    if (!req.asWide || (scope && this.#active(req.family, scope)) || this.#active(req.family, '')) return req;
    const face = req.fallbacks.find((f) => this.#active(f, ''));
    const k = face ? widthSize(req.family, face, req.weight, req.italic) : 1;
    return k === 1 ? req : { ...req, sizePx: req.sizePx * k };
  }

  #fontIn(asked: FaceRequest, scope: string): string {
    const req = this.#sized(asked, scope);
    if (this.#blank) return this.#bakeFont(req, scope);
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (css: string) => {
      const k = css.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push(css);
    };
    const pushLoaded = (family: string) => {
      const name = this.#name(family, '');
      if (name) push(quoteFamily(name));
    };
    const own = scope && req.family ? this.#name(req.family, scope) : undefined;
    if (own) push(quoteFamily(own));
    const exact = req.family ? this.#name(req.family, '') : undefined;
    if (exact) push(quoteFamily(exact));
    for (const f of req.fallbacks) pushLoaded(f);
    if (req.script && Object.hasOwn(SCRIPT_FALLBACK_FONTS, req.script))
      for (const f of SCRIPT_FALLBACK_FONTS[req.script]!) pushLoaded(f);
    if (!exact && req.family.trim()) push(quoteFamily(req.family));
    pushLoaded(DEFAULT_FONT);
    for (const t of LEGACY_TAIL) push(t);
    return cssFont(req, out.join(', '));
  }

  /**
   * The bake profile's font string (see the header): the exact face, the loaded fallbacks, the loaded script
   * fallbacks, the loaded default face and the blank face last; never the raw family, never the legacy tail.
   * Records what it looked at (`bakeReport`).
   */
  #bakeFont(req: FaceRequest, scope: string): string {
    const out: string[] = [];
    const rec = this.#bake;
    let own = 0;
    // The presentation's embedded face of the family first (B3): it counts as the family's own.
    const embedded = scope && req.family ? this.#name(req.family, scope) : undefined;
    if (embedded) {
      out.push(quoteFamily(embedded));
      own++;
    }
    const take = (f: string): boolean => {
      const k = f.trim().toLowerCase();
      if (!k) return false;
      rec.chain.add(k);
      const n = this.#name(f, '');
      if (!n) return false;
      const q = quoteFamily(n);
      if (!out.includes(q)) out.push(q);
      return true;
    };
    own += +take(req.family);
    for (const f of req.fallbacks) own += +take(f);
    if (req.script && Object.hasOwn(SCRIPT_FALLBACK_FONTS, req.script))
      for (const f of SCRIPT_FALLBACK_FONTS[req.script]!) own += +take(f);
    const dflt = take(DEFAULT_FONT);
    const fam = req.family.trim().toLowerCase();
    if (!out.length) rec.empty.add(fam || '-');
    else if (!own && dflt && fam) rec.standIns.add(fam);
    return cssFont(req, [...out, this.#blank].join(', '));
  }

  /** What the bake profile's font strings could not resolve since the last `bakeReset` (empty for a live resolver). */
  bakeReport(): BakeFontReport {
    return this.#bake;
  }

  /**
   * Forget the bake profile's report: a bake starts with a clean one. A bake resolver also advances `generation`, so
   * the layouts an earlier bake of the same objects memoised (rich.ts) are laid out again and ask for their font
   * strings again: the report is then complete whatever was cached. Nothing for a live resolver.
   */
  bakeReset(): void {
    if (!this.#blank) return;
    this.#bake = bakeState();
    this.#generation++;
  }

  /**
   * Families (lower-cased) with a wanted face that is not loaded: a face that failed to read or parse and is backing
   * off, or a family none of whose faces has loaded. A picture whose chain meets one is not made (`bake.ts`), because
   * the face it would have drawn with is not the face a screen will.
   */
  failedFamilies(): string[] {
    return [...this.#families.values()]
      .filter((f) => [...f.want.keys()].some((k) => !f.active?.keys.includes(k)))
      .map((f) => f.family.toLowerCase());
  }

  /**
   * Whether text asked for in `family` with these fallbacks is drawn with the family's own face or a
   * metric-compatible one (`FontEnv.metricMatch`). The face drawing it is the first loaded one of the stack
   * `font` builds: the family's own faces, else the first loaded fallback (the converter lists the box
   * family's metric substitute first), else ordo's default face, which is no family's metric match.
   */
  metricMatch(family: string, fallbacks: readonly string[]): boolean {
    const own = this.#active(family, '');
    if (own) return !own.substitute;
    for (const f of fallbacks) {
      const got = this.#active(f, '');
      if (got) return !got.substitute && metricCompatible(family, f);
    }
    return false;
  }

  /** Whether `family` is drawn in a font match (`FontEnv.matched`). */
  matched(family: string): boolean {
    return this.#active(family, '')?.matched === true;
  }

  #active(family: string, scope: string): Active | undefined {
    if (typeof family !== 'string' || !family) return undefined;
    return this.#families.get(familyKey(scope, family))?.active ?? undefined;
  }

  #name(family: string, scope: string): string | undefined {
    const name = this.#active(family, scope)?.name;
    if (name === undefined && family) this.#host?.missed?.(family, scope);
    return name;
  }

  #now(): number {
    return this.#host?.now?.() ?? Date.now();
  }

  #changed(families: string[], late: boolean): void {
    this.#generation++;
    for (const fn of [...this.#listeners]) {
      try {
        fn({ families, late });
      } catch {
        /* a listener's failure is its own */
      }
    }
  }

  #enqueue(fam: Family, ready?: Set<string>): Promise<void> {
    fam.chain = fam.chain.then(() => this.#round(fam, ready)).catch(() => undefined);
    return fam.chain;
  }

  /** A name for `keys` of `fam` that was never handed out before (reserved at once). */
  #freshName(fam: Family, keys: readonly string[]): string {
    let name = internalFamilyName(fam.scope, fam.family, keys);
    for (let n = 1; this.#used.has(name); n++) name = `o${hash8(`${name}#${n}`)}`;
    this.#used.add(name);
    return name;
  }

  /**
   * One loading round: every wanted face that is not backing off is loaded under a fresh name; when all of
   * them load, the family switches to that name. Faces that fail back off and the round tries again without
   * them, so a family never waits for its broken face.
   */
  async #round(fam: Family, ready: Set<string> | undefined): Promise<void> {
    // Files read in this round: a face is read once even when the round tries again without a broken one.
    const read = new Map<string, ArrayBuffer | string>();
    for (let guard = 0; guard <= fam.want.size && !this.#disposed; guard++) {
      const now = this.#now();
      const target = [...fam.want.entries()].filter(([k]) => (fam.failed.get(k)?.next ?? 0) <= now);
      if (!target.length) break;
      const keys = target.map(([k]) => k).sort();
      const active = fam.active;
      if (active && active.keys.length === keys.length && active.keys.every((k, i) => k === keys[i])) break;
      // A family that already draws loads its new and retried faces alone first, under a name never added
      // to the face set: a face that fails again costs its own read, not the whole family's.
      const fresh = active ? target.filter(([k]) => !active.keys.includes(k)) : [];
      if (fresh.length && fresh.length < target.length) {
        const probed = await Promise.all(
          fresh.map(([k, f]) => this.#loadFace(PROBE_NAME, k, f, read.get(k))),
        );
        if (this.#disposed) return;
        let failed = 0;
        for (const r of probed) {
          if (r.face && r.data !== undefined) read.set(r.key, r.data);
          else {
            failed++;
            this.#fail(fam, r.key, r.error);
          }
        }
        if (failed) continue;
      }
      const name = this.#freshName(fam, keys);
      const results = await Promise.all(target.map(([k, f]) => this.#loadFace(name, k, f, read.get(k))));
      if (this.#disposed) return;
      let bad = 0;
      for (const r of results) {
        if (r.face && r.data !== undefined) read.set(r.key, r.data);
        if (r.face) continue;
        bad++;
        this.#fail(fam, r.key, r.error);
      }
      if (bad) continue;
      // A match removed or replaced while its faces loaded never starts drawing (the sync that changed the list
      // queued the round of what it wants now, if anything).
      if (target.every(([k, f]) => f.standIn === true && fam.want.get(k) === undefined)) break;
      this.#activate(fam, name, results as { key: string; file: FontFile; face: FaceLike }[], ready);
      break;
    }
    this.#schedule(fam);
  }

  /** `#readFace` once there is a place for it: its time limits start then, not while it waits. */
  async #loadFace(
    name: string,
    key: string,
    file: FontFile,
    known?: ArrayBuffer | string,
  ): Promise<LoadedFace> {
    if (this.#loading < FACES_AT_ONCE) this.#loading++;
    else await new Promise<void>((go) => this.#waiting.push(go));
    try {
      if (this.#disposed) return { key, file, error: 'disposed' };
      return await this.#readFace(name, key, file, known);
    } finally {
      // The place goes straight to the next in line.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#loading--;
    }
  }

  /** Load one face under `name` from its file (or from `data` already read), each step bounded in time. */
  async #readFace(
    name: string,
    key: string,
    file: FontFile,
    known?: ArrayBuffer | string,
  ): Promise<LoadedFace> {
    try {
      const host = this.#host;
      if (!host?.set) throw new Error('no font face set here');
      const data = known ?? (await this.#timed(host.data(file), 'reading the font'));
      const descriptors: FontFaceDescriptors = { weight: String(file.weight), style: file.style };
      if (file.unicodeRange) descriptors.unicodeRange = file.unicodeRange;
      Object.assign(descriptors, sizeAdjust(file.scale));
      const face = (host.face ?? defaultFace)(name, data, descriptors);
      await this.#timed(face.load(), 'loading the font');
      return { key, file, face, data, error: '' };
    } catch (err) {
      return { key, file, error: String((err as Error)?.message ?? err).slice(0, 200) || 'failed' };
    }
  }

  /** `p`, or a rejection after the host's timeout. */
  #timed<T>(p: Promise<T>, what: string): Promise<T> {
    const ms = this.#host?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = this.#host?.timer ?? defaultTimer;
    return new Promise<T>((resolve, reject) => {
      const cancel = timer(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms);
      p.then(
        (v) => {
          cancel();
          resolve(v);
        },
        (e) => {
          cancel();
          reject(e);
        },
      );
    });
  }

  #fail(fam: Family, key: string, error: string): void {
    const retry = this.#host?.retry ?? DEFAULT_RETRY;
    const prev = fam.failed.get(key);
    const attempts = (prev?.attempts ?? 0) + 1;
    const delay = Math.min(retry.maxMs, retry.firstMs * 2 ** Math.min(30, attempts - 1));
    fam.failed.set(key, { attempts, next: this.#now() + delay, error });
  }

  #activate(
    fam: Family,
    name: string,
    loaded: { key: string; file: FontFile; face: FaceLike }[],
    ready: Set<string> | undefined,
  ): void {
    const set = this.#host?.set;
    if (!set) return;
    for (const r of loaded) {
      set.add(r.face);
      fam.failed.delete(r.key);
    }
    const old = fam.active;
    fam.active = {
      name,
      keys: loaded.map((r) => r.key).sort(),
      files: loaded.map((r) => r.file),
      faces: loaded.map((r) => r.face),
      substitute: loaded.length > 0 && loaded.every((r) => r.file.substitute === true),
      matched: loaded.length > 0 && loaded.every((r) => r.file.standIn === true),
    };
    // The old name is never used again: its faces only cost memory now.
    if (old) this.#removeFaces(old);
    const family = fam.family.toLowerCase();
    ready?.add(family);
    this.#changed([family], ready === undefined);
  }

  #removeFaces(active: Active): void {
    for (const f of active.faces) {
      try {
        this.#host?.set?.delete(f);
      } catch {
        /* already gone */
      }
    }
  }

  /** Retry the family's failed faces when the first of them is due. */
  #schedule(fam: Family): void {
    fam.cancel?.();
    fam.cancel = null;
    if (this.#disposed || !this.#host?.set) return;
    let due = Number.POSITIVE_INFINITY;
    for (const [k, x] of fam.failed) if (fam.want.has(k)) due = Math.min(due, x.next);
    if (due === Number.POSITIVE_INFINITY) return;
    const timer = this.#host?.timer ?? defaultTimer;
    fam.cancel = timer(
      () => {
        fam.cancel = null;
        fam.retrying = true;
        void this.#enqueue(fam).finally(() => {
          fam.retrying = false;
        });
      },
      Math.max(0, due - this.#now()),
    );
  }
}

/**
 * Run a slide's synchronous measure and draw with the deck-embedded faces of presentation `scope` (B3 embedded fonts):
 * the installed resolver's `scoped(scope)` view is installed for `fn` only and the previous environment restored
 * after, even when `fn` throws. No scope, or an environment that is not a resolver (`LEGACY_FONT_ENV`): `fn` runs
 * as it is. `fn` must be synchronous: a promise would let another job draw with this scope in its await gap.
 */
export function withFontScope<T>(scope: string | undefined, fn: () => T): T {
  const env = installed;
  const view = scope && env instanceof FontResolver ? env.scoped(scope) : env;
  installed = view;
  try {
    const v = fn();
    if (v !== null && typeof v === 'object' && typeof (v as { then?: unknown }).then === 'function')
      throw new Error('withFontScope runs synchronous drawing only');
    return v;
  } finally {
    installed = env;
  }
}
