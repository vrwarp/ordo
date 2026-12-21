/** The harness's command line (`main.ts` documents each option). */

export type Engine = 'ppv' | 'native';

/** One `--slides` value: slide numbers (1-based, as the report numbers them), for one deck or for all. */
export type SlideSpec = {
  /** Applies to decks whose run name contains this (case-insensitive); every deck when absent. */
  deck?: string;
  slides: ReadonlySet<number>;
};

export type Args = {
  out: string;
  corpus: boolean;
  raw: boolean;
  freshLo: boolean;
  engines: Set<Engine>;
  chromium?: string;
  baseline?: string;
  manifest?: string;
  maxDrop: number;
  /** Draw native slides as LibreOffice would where the policies differ (design/27 §14.1). */
  loCompat: boolean;
  /** Register fontconfig's face for a script under a missing script fallback family's name (`fonts.ts`). */
  scriptStandIns: boolean;
  /**
   * `--before hub`: also score what a hub with LibreOffice showed (`beforehub.ts`): its real version 2,
   * drawn, with the pixel paste as the labelled fallback; `--before paste`: the paste alone.
   */
  before?: 'hub' | 'paste';
  /** `--hub dist|source`: the hub `--before hub` imports through (default: this checkout's sources). */
  hub?: 'dist' | 'source';
  /** `--no-libreoffice`: also score what a hub without LibreOffice shows (`noLoSsim`, `missing`). */
  noLibreOffice: boolean;
  /** `--hub-budget`: draw every slide as the hub stores it once its budgets ran (`withHubBudget`). */
  hubBudget: boolean;
  /**
   * `--whole` (Q24.b; implies `--hub-budget`): read every deck with `ParseOptions.wholeSlides` and draw each slide as a hub that
   * keeps heavy slides whole stores it (the ladder's `whole` model, `selectWhole`). `--whole-anchors own|motion`: which
   * backgrounds keep a slide out (Q25.c.b: 'motion', the default, only a video).
   */
  whole: boolean;
  wholeAnchors?: 'own' | 'motion';
  /**
   * `--rasters` (Q53): read every deck with the pictures of many-point shapes planned (`ParseOptions.rasters` 'plan'; the converter-alone
   * columns count them, `raster-census.ts`, and the harness's own page draws none: a hub that makes them is `--before hub`);
   * `--raster-points N` (implies `--rasters`): the census sweep's threshold (default 128).
   */
  rasters: boolean;
  rasterPoints?: number;
  /**
   * `--frames`: draw a slide past a count (more than 200 objects, 16 pictures) or past one frame of unit area as an output
   * does since the underlay frame (a direct part over the frame made beforehand, renderer `frame.ts`), not cut at 200 objects.
   */
  frames: boolean;
  /**
   * `--table-vert` (0.16.0 HD-2): convert and draw with `TABLE_VERT_ON` on for this run only (`ParseOptions.tableVert`,
   * and the page bundled with the switch on, `switchPlugins`); the product constant is untouched. Since the 0.16.0 close
   * the build ships the switch on, so a plain run is the same and the flag changes nothing (kept for old command lines);
   * the off side is reached through the API only (`convertDeckIsolated(..., { tableVert: false })`).
   */
  tableVert: boolean;
  /**
   * `--sheets` (0.16.0 HD-3): convert with picture sheets (`PPTX_SHEETS` on for this run) and make each sheet as the hub
   * would, so the native column draws pictures from sheets; the product constant is untouched.
   */
  sheets: boolean;
  /** `--slides`, in the order given; empty: every slide of every deck. */
  slides: SlideSpec[];
  /** `--ask-hub`, in the order given: slides `--before hub` asks the hub for whatever it stores. */
  askHub: SlideSpec[];
  /**
   * `--ask-hub-nolo`, in the order given: slides a hub WITHOUT LibreOffice is asked for (`noLoHubSsim`,
   * `beforehub.ts`); `--ask-hub-nolo all-tables` (`askHubNoLoTables`) asks it for every table slide.
   */
  askHubNoLo: SlideSpec[];
  askHubNoLoTables: boolean;
  decks: string[];
};

/** Slide numbers a `--slides` list may name, and how many one range may span. */
const MAX_SLIDE = 100_000;
const MAX_RANGE = 10_000;

/**
 * A `--slides` (or `--ask-hub`, `flag`) value: `3`, `1,4-6`, or `<deck>:<list>` for the decks whose run name
 * contains `<deck>` (run names never contain ':'). Throws on anything else.
 */
export function parseSlideSpec(v: string | undefined, flag = '--slides'): SlideSpec {
  if (!v) throw new Error(`${flag} takes a list such as 3,5-7 or deck:3,5-7`);
  const at = v.lastIndexOf(':');
  const deck = at >= 0 ? v.slice(0, at).trim() : undefined;
  const list = at >= 0 ? v.slice(at + 1) : v;
  if (deck === '') throw new Error(`${flag} ${v}: the deck before ':' is empty`);
  const slides = new Set<number>();
  for (const item of list.split(',')) {
    const m = /^\s*(\d{1,6})\s*(?:-\s*(\d{1,6})\s*)?$/.exec(item);
    const from = Number(m?.[1]);
    const to = m?.[2] === undefined ? from : Number(m[2]);
    if (!m || from < 1 || to < from || to > MAX_SLIDE || to - from >= MAX_RANGE)
      throw new Error(`${flag} ${v}: '${item}' is not a slide number or a range a-b of them`);
    for (let n = from; n <= to; n++) slides.add(n);
  }
  return { ...(deck !== undefined ? { deck } : {}), slides };
}

/**
 * The slide numbers to score in the deck named `name` (its run name), or undefined for every slide: the
 * union of the specs without a deck and of those whose deck it matches. An empty set leaves the deck out.
 */
export function slidesFor(specs: readonly SlideSpec[], name: string): Set<number> | undefined {
  if (!specs.length) return undefined;
  const lower = name.toLowerCase();
  const out = new Set<number>();
  for (const s of specs)
    if (s.deck === undefined || lower.includes(s.deck.toLowerCase())) for (const n of s.slides) out.add(n);
  return out;
}

export function parseArgs(argv: readonly string[]): Args {
  const a: Args = {
    out: 'tmp/pptx-fidelity',
    corpus: false,
    raw: false,
    freshLo: false,
    engines: new Set(['ppv']),
    maxDrop: 0.02,
    loCompat: false,
    scriptStandIns: false,
    noLibreOffice: false,
    hubBudget: false,
    whole: false,
    rasters: false,
    frames: false,
    tableVert: false,
    sheets: false,
    slides: [],
    askHub: [],
    askHubNoLo: [],
    askHubNoLoTables: false,
    decks: [],
  };
  let noPpv = false;
  const value = (i: number, name: string) => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === '--out') a.out = value(++i, v);
    else if (v === '--corpus') a.corpus = true;
    else if (v === '--raw') a.raw = true;
    else if (v === '--fresh-lo') a.freshLo = true;
    else if (v === '--lo-compat') a.loCompat = true;
    else if (v === '--script-stand-ins') a.scriptStandIns = true;
    else if (v === '--no-libreoffice') a.noLibreOffice = true;
    else if (v === '--hub-budget') a.hubBudget = true;
    else if (v === '--whole') {
      a.whole = true;
      a.hubBudget = true;
    } else if (v === '--whole-anchors') {
      const w = value(++i, v);
      if (w !== 'own' && w !== 'motion') throw new Error('--whole-anchors takes own or motion');
      a.wholeAnchors = w;
    } else if (v === '--rasters') a.rasters = true;
    else if (v === '--raster-points') {
      const n = Number(value(++i, v));
      if (!Number.isInteger(n) || n < 1)
        throw new Error('--raster-points takes a whole number of points from 1');
      a.rasterPoints = n;
      a.rasters = true;
    } else if (v === '--frames') a.frames = true;
    else if (v === '--table-vert') a.tableVert = true;
    else if (v === '--sheets') a.sheets = true;
    else if (v === '--hub') {
      const h = value(++i, v);
      if (h !== 'dist' && h !== 'source') throw new Error('--hub takes dist or source');
      a.hub = h;
    } else if (v === '--chromium') a.chromium = value(++i, v);
    else if (v === '--baseline') a.baseline = value(++i, v);
    else if (v === '--manifest') a.manifest = value(++i, v);
    else if (v === '--slides') a.slides.push(parseSlideSpec(value(++i, v)));
    else if (v === '--ask-hub') a.askHub.push(parseSlideSpec(value(++i, v), v));
    else if (v === '--ask-hub-nolo') {
      const list = value(++i, v);
      if (list === 'all-tables') a.askHubNoLoTables = true;
      else a.askHubNoLo.push(parseSlideSpec(list, v));
    } else if (v === '--before') {
      const b = value(++i, v);
      if (b !== 'hub' && b !== 'paste') throw new Error('--before takes hub or paste');
      a.before = b;
    } else if (v === '--no-ppv') noPpv = true;
    else if (v === '--max-drop') {
      a.maxDrop = Number(argv[++i]);
      if (!(a.maxDrop >= 0)) throw new Error('--max-drop takes a number ≥ 0');
    } else if (v === '--engine') {
      const e = argv[++i];
      if (e === 'ppv' || e === 'native') a.engines = new Set([e]);
      else if (e === 'both') a.engines = new Set(['ppv', 'native']);
      else throw new Error('--engine takes native, ppv or both');
    } else if (v === '--') continue;
    else if (v.startsWith('--')) throw new Error(`unknown option ${v}`);
    else a.decks.push(v);
  }
  if (noPpv) a.engines.delete('ppv');
  return a;
}
