/**
 * Scoring against PowerPoint for the web (`--reference pptweb`): the pure part. The reference is a corpus laid out as
 * `reference/3p-pptx-goldens-corpus` is: `manifest.json` (one entry per deck: `id`, `filename`, `category`, `features`),
 * `renderings-manifest.csv` (per deck: `status`, `rendered`, `repaired_view` or `zero_slides`), the decks under
 * `files/<category>/` and PowerPoint for the web's "Export to images" under `renderings/<category>/<deck>/slide-NN.jpg`.
 *
 * What the goldens are (measured over all 717 images of the corpus; Microsoft documents none of it):
 * - each image is the slide at 96 dpi, `round(EMU / 9525)` px a side (not always 1280x720 or 960x720), IJG quality 90,
 *   4:2:0 chroma: the harness scores at each golden's own size, in greyscale, with a JPEG-robust variant beside;
 * - a slide is drawn in its static state: hidden shapes are not drawn, empty placeholders show no prompt;
 * - a font that is neither a cloud font (`pptweb-cloud-fonts.ts`) nor embedded in the deck is drawn with a plain sans,
 *   and Helvetica-like Mac names with an Arial-like face: such a golden does not show the deck's face;
 * - a deck PowerPoint for the web repaired on open is drawn as repaired (`repaired_view`); a deck without slides has no
 *   golden (`zero_slides`);
 * - 3D, glow, reflection, soft edges, WordArt warps, artistic effects, metafiles, OLE previews, media posters, pattern
 *   fills, SVG and GIF pictures render, but whether as desktop PowerPoint does is not known: such slides are
 *   down-weighted (`reliability`).
 *
 * Deck strings are only tested here, never kept, except font names (`SlideFont`), which the run records.
 */
import { attributes, relatedTargets, relsPartOf, startTags } from './features/xml.ts';
import { CLOUD_FONTS } from './pptweb-cloud-fonts.ts';

/** The renderers scored against PowerPoint for the web. */
export const PPTWEB_ENGINES = ['native', 'hub', 'ppv', 'lo'] as const;
export type PptwebEngine = (typeof PPTWEB_ENGINES)[number];

/** One deck of the corpus: its manifest entry and its rendering status. */
export type CorpusDeck = {
  id: number;
  filename: string;
  category: string;
  /** The manifest's features (`corpus.py`'s package inspection). */
  features: string[];
  /** `renderings-manifest.csv`: `rendered`, `repaired_view`, `zero_slides` (absent: no row). */
  status?: string;
  /** The slide count the manifest gives. */
  slides: number;
};

/** A deck's name in reports and folders: category and manifest id (never its file name). */
export const deckLabel = (d: Pick<CorpusDeck, 'category' | 'id'>) => `${d.category}#${d.id}`;
/** A deck's folder in a run: `<category>-<id>`, ids padded to three digits. */
export const deckFolder = (d: Pick<CorpusDeck, 'category' | 'id'>) =>
  `${d.category.replace(/[^a-z0-9-]+/gi, '_')}-${String(d.id).padStart(3, '0')}`;

/** RFC 4180 CSV: quoted fields may hold commas, newlines and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** `renderings-manifest.csv` by deck file name: `{ status, images }`. */
export function renderingStatus(
  csv: string,
): Map<string, { status: string; images: number; category: string }> {
  const [head, ...rows] = parseCsv(csv);
  const out = new Map<string, { status: string; images: number; category: string }>();
  if (!head) return out;
  const col = (n: string) => head.indexOf(n);
  const [f, s, im, cat] = [col('filename'), col('status'), col('images'), col('category')];
  if (f < 0 || s < 0) return out;
  for (const r of rows)
    if (r[f]) out.set(r[f]!, { status: r[s] ?? '', images: Number(r[im] ?? 0) || 0, category: r[cat] ?? '' });
  return out;
}

/** The corpus's decks: `manifest.json` joined with `renderings-manifest.csv`, in manifest order. */
export function corpusDecks(manifestJson: unknown, renderingsCsv: string): CorpusDeck[] {
  const status = renderingStatus(renderingsCsv);
  const list = Array.isArray(manifestJson) ? manifestJson : [];
  const out: CorpusDeck[] = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const id = Number(r.id);
    if (!Number.isInteger(id) || typeof r.filename !== 'string' || typeof r.category !== 'string') continue;
    const feats = Array.isArray(r.features)
      ? r.features
      : typeof r.features === 'string'
        ? r.features.split(';')
        : [];
    const st = status.get(r.filename);
    out.push({
      id,
      filename: r.filename,
      category: r.category,
      features: feats.filter((x): x is string => typeof x === 'string' && x !== ''),
      ...(st ? { status: st.status } : {}),
      slides: Number(r.slides) || 0,
    });
  }
  return out;
}

/** The folder of a deck's goldens: `renderings/<category>/<file name without its extension>`. */
export function goldenFolder(d: Pick<CorpusDeck, 'category' | 'filename'>): string {
  return `renderings/${d.category}/${d.filename.replace(/\.[^.]+$/, '')}`;
}

/** A folder's golden images by slide number (1-based): `slide-NN.jpg`, any number of digits. */
export function pairGoldens(names: readonly string[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const n of names) {
    const m = /^slide-(\d{1,4})\.jpe?g$/i.exec(n);
    if (m && Number(m[1]) >= 1) out.set(Number(m[1]), n);
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}

/**
 * Each golden's slide matched with each renderer's picture. `goldens` by slide number (1-based, presentation order);
 * `shown`: for each shown slide in order, its presentation index (0-based; LibreOffice and the native column draw shown
 * slides only); pptx-preview's pages are in presentation order. A slide a renderer did not draw has no picture.
 */
export function pairSlides(
  goldens: ReadonlyMap<number, string>,
  shown: readonly number[] | undefined,
): { n: number; golden: string; shownIndex?: number }[] {
  const byIndex = new Map<number, number>();
  for (const [k, index] of (shown ?? []).entries()) byIndex.set(index, k);
  return [...goldens].map(([n, golden]) => {
    const k = shown ? byIndex.get(n - 1) : n - 1;
    return { n, golden, ...(k !== undefined ? { shownIndex: k } : {}) };
  });
}

/** One JPEG's frame size and chroma sampling, read from its SOF marker. */
export type JpegInfo = {
  w: number;
  h: number;
  components: number;
  sampling?: '4:4:4' | '4:2:2' | '4:2:0' | 'other';
};

/** A JPEG's size and sampling (the first SOF0..SOF15 marker, not DHT/JPG/DAC), or undefined. */
export function jpegInfo(b: Uint8Array): JpegInfo | undefined {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return undefined;
    const m = b[i + 1]!;
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      i += 2;
      continue;
    }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2) return undefined;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 10 > b.length) return undefined;
      const h = (b[i + 5]! << 8) | b[i + 6]!;
      const w = (b[i + 7]! << 8) | b[i + 8]!;
      const components = b[i + 9]!;
      let sampling: JpegInfo['sampling'];
      if (components === 3 && i + 10 + 9 <= b.length) {
        const y = b[i + 11]!;
        const cb = b[i + 14]!;
        const cr = b[i + 17]!;
        if (cb !== 0x11 || cr !== 0x11) sampling = 'other';
        else sampling = y === 0x11 ? '4:4:4' : y === 0x21 ? '4:2:2' : y === 0x22 ? '4:2:0' : 'other';
      }
      return { w, h, components, ...(sampling ? { sampling } : {}) };
    }
    if (m === 0xda || m === 0xd9) return undefined;
    i += 2 + len;
  }
  return undefined;
}

/** EMU per px at 96 dpi. */
export const EMU_PER_PX = 9525;

/** The slide's size as PowerPoint for the web exports it: 96 dpi, each side rounded (`round(EMU / 9525)`). */
export function exportSize(cx: number, cy: number): { w: number; h: number } {
  return { w: Math.max(1, Math.round(cx / EMU_PER_PX)), h: Math.max(1, Math.round(cy / EMU_PER_PX)) };
}

/** The slide size of `presentation.xml` (`p:sldSz`), in EMU. */
export function slideSizeEmu(presentationXml: string): { cx: number; cy: number } | undefined {
  for (const t of startTags(presentationXml, 'p:sldSz')) {
    const a = attributes(t.attrs);
    const cx = Number(a.get('cx'));
    const cy = Number(a.get('cy'));
    if (cx > 0 && cy > 0) return { cx, cy };
  }
  return undefined;
}

/** The slides of `presentation.xml` in order: each `p:sldId`'s part (through the presentation's rels). */
export function slideOrder(presentationXml: string, presentationRels: string): string[] {
  const byId = new Map<string, string>();
  for (const t of startTags(presentationRels, 'Relationship')) {
    const a = attributes(t.attrs);
    if (a.get('TargetMode')?.toLowerCase() === 'external' || !a.get('Type')?.endsWith('/slide')) continue;
    const [target] = relatedTargets('ppt/presentation.xml', `<Relationship${t.attrs}/>`, '/slide');
    if (target && a.get('Id')) byId.set(a.get('Id')!, target);
  }
  const out: string[] = [];
  for (const t of startTags(presentationXml, 'p:sldId')) {
    const part = byId.get(attributes(t.attrs).get('r:id') ?? '');
    if (part) out.push(part);
  }
  return out;
}

/** The families `p:embeddedFontLst` embeds (`p:font/@typeface`). */
export function embeddedFonts(presentationXml: string): string[] {
  const at = presentationXml.indexOf('<p:embeddedFontLst');
  if (at < 0) return [];
  const end = presentationXml.indexOf('</p:embeddedFontLst>', at);
  const list = presentationXml.slice(at, end < 0 ? undefined : end);
  const out: string[] = [];
  for (const t of startTags(list, 'p:font')) {
    const f = attributes(t.attrs).get('typeface');
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/** A theme's fonts: `+mj-lt`, `+mn-lt`, `+mj-ea`, … to the family (`a:majorFont`/`a:minorFont`'s latin, ea, cs). */
export function themeFonts(themeXml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [tag, k] of [
    ['a:majorFont', 'mj'],
    ['a:minorFont', 'mn'],
  ] as const) {
    const at = themeXml.indexOf(`<${tag}>`);
    if (at < 0) continue;
    const end = themeXml.indexOf(`</${tag}>`, at);
    const body = themeXml.slice(at, end < 0 ? undefined : end);
    for (const [el, s] of [
      ['a:latin', 'lt'],
      ['a:ea', 'ea'],
      ['a:cs', 'cs'],
    ] as const)
      for (const t of startTags(body, el)) {
        const f = attributes(t.attrs).get('typeface');
        if (f) out.set(`+${k}-${s}`, f);
        break;
      }
  }
  return out;
}

/** A shape `<p:sp>…</p:sp>` (shapes do not nest), with whether its `p:cNvPr` hides it. */
function* shapes(xml: string): Generator<{ body: string; hidden: boolean }> {
  let at = 0;
  for (;;) {
    const s = xml.indexOf('<p:sp>', at);
    if (s < 0) return;
    const e = xml.indexOf('</p:sp>', s);
    if (e < 0) return;
    const body = xml.slice(s, e);
    const nv = body.slice(0, Math.max(0, body.indexOf('</p:nvSpPr>')));
    let hidden = false;
    for (const t of startTags(nv, 'p:cNvPr'))
      hidden = /^(1|true)$/.test(attributes(t.attrs).get('hidden') ?? '');
    yield { body, hidden };
    at = e + 7;
  }
}

/** A family a slide's visible text asks for, and where from. */
export type SlideFont = { name: string; from: 'run' | 'theme' };

/** East Asian text (`a:ea` draws it) and complex-script text (`a:cs`: Hebrew, Arabic, Indic, Thai, …). */
const EA_TEXT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const CS_TEXT = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\ufb1d-\ufdff\ufe70-\ufeff]/;

/**
 * The families a slide's visible text names: each run (`a:r`) with text, in a shape that is not hidden, by its
 * `a:rPr`'s `a:latin` typeface, its `a:ea` one when the run has East Asian text and its `a:cs` one when it has
 * complex-script text (`+mj-lt`-style names through the theme). A shape with a run that names no latin face lists the
 * theme's major and minor latin faces as `from: 'theme'`: what the run inherits is not read further (the master's text
 * styles may name another face), so `reliability` does not judge by them. Text in tables and charts is not read.
 */
export function slideFonts(slideXml: string, theme: ReadonlyMap<string, string>): SlideFont[] {
  const found = new Map<string, SlideFont>();
  const add = (name: string | undefined, from: SlideFont['from']) => {
    if (!name) return;
    const resolved = name.startsWith('+') ? theme.get(name) : name;
    if (!resolved) return;
    const k = resolved.toLowerCase();
    const had = found.get(k);
    if (!had || (had.from === 'theme' && from === 'run')) found.set(k, { name: resolved, from });
  };
  for (const sp of shapes(slideXml)) {
    if (sp.hidden) continue;
    let bare = false;
    let at = 0;
    for (;;) {
      const s = sp.body.indexOf('<a:r>', at);
      if (s < 0) break;
      const e = sp.body.indexOf('</a:r>', s);
      if (e < 0) break;
      const run = sp.body.slice(s, e);
      at = e + 6;
      const t = /<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/.exec(run);
      if (!t || !t[1]!.trim()) continue;
      let latin = false;
      const els = [
        'a:latin',
        ...(EA_TEXT.test(t[1]!) ? ['a:ea'] : []),
        ...(CS_TEXT.test(t[1]!) ? ['a:cs'] : []),
      ];
      for (const el of els)
        for (const tag of startTags(run, el)) {
          const f = attributes(tag.attrs).get('typeface');
          if (f && el === 'a:latin') latin = true;
          add(f, 'run');
        }
      if (!latin) bare = true;
    }
    if (bare) {
      add(theme.get('+mj-lt'), 'theme');
      add(theme.get('+mn-lt'), 'theme');
    }
  }
  return [...found.values()];
}

const CLOUD = new Set(CLOUD_FONTS.map((f) => f.toLowerCase()));

/** Whether PowerPoint for the web has a family as a cloud font: its name, or its name with a style word after it. */
export function isCloudFont(name: string): boolean {
  const k = name.trim().toLowerCase();
  if (CLOUD.has(k)) return true;
  for (let i = k.lastIndexOf(' '); i > 0; i = k.lastIndexOf(' ', i - 1))
    if (CLOUD.has(k.slice(0, i))) return true;
  return false;
}

/** Mac names PowerPoint for the web draws with an Arial-like (or other metric) face: a down-weight, not a substitute. */
export const MAC_ALIASES: ReadonlySet<string> = new Set([
  'helvetica',
  'helvetica neue',
  'helvetica light',
  'helvetica neue light',
  'times',
  'courier',
  'geneva',
  'lucida grande',
]);

/** A family a slide uses, as each side has it. */
export type FontUse = SlideFont & {
  /** Embedded in the deck (`p:embeddedFontLst`): PowerPoint for the web draws it. */
  embedded: boolean;
  /** A cloud font: PowerPoint for the web draws it. */
  cloud: boolean;
  /**
   * On this machine (fontconfig), which the native column and LibreOffice draw with: `installed`, a `metric`-compatible
   * face (Liberation Sans for Arial, Carlito for Calibri), or another family's `substitute`.
   */
  host: HostStatus;
};

export type HostStatus = 'installed' | 'metric' | 'substitute';

export function fontUses(
  fonts: readonly SlideFont[],
  embedded: readonly string[],
  host: (name: string) => HostStatus,
): FontUse[] {
  const emb = new Set(embedded.map((f) => f.toLowerCase()));
  return fonts.map((f) => ({
    ...f,
    embedded: emb.has(f.name.toLowerCase()),
    cloud: isCloudFont(f.name),
    host: host(f.name),
  }));
}

/**
 * The features of a slide's own XML that PowerPoint for the web may not draw as desktop PowerPoint does (the
 * research's checklist), by key: `3d` (`a:scene3d` with a non-flat camera or `a:sp3d`, `a:bevelT`, `a:bevelB`),
 * `glow`, `reflection`, `softEdge`, `warp` (`a:prstTxWarp` other than `textNoShape`), `artEffect` (`a14:imgEffect`),
 * `metafile` (an `.emf`/`.wmf` picture), `ole` (`p:oleObj`), `media` (`a:videoFile`, `a:audioFile`, `p14:media`),
 * `pattFill`, `svg` (`asvg:svgBlip`), `gif` (a `.gif` picture), `math`, `ink`, `model3d`, `linked` (an external
 * picture or object).
 */
export function pptwebFeatures(slideXml: string, relsXml: string): string[] {
  const out: string[] = [];
  const has = (re: RegExp) => re.test(slideXml);
  if (has(/<a:scene3d\b|<a:sp3d\b|<a:bevel[TB]\b/)) out.push('3d');
  if (has(/<a:glow\b/)) out.push('glow');
  if (has(/<a:reflection\b/)) out.push('reflection');
  if (has(/<a:softEdge\b/)) out.push('softEdge');
  if (has(/<a:prstTxWarp\s[^>]*prst="(?!textNoShape")/)) out.push('warp');
  if (has(/<a14:imgEffect\b|<a14:artistic/)) out.push('artEffect');
  const exts = new Set<string>();
  let linked = false;
  for (const t of startTags(relsXml, 'Relationship')) {
    const a = attributes(t.attrs);
    const type = a.get('Type') ?? '';
    const external = a.get('TargetMode')?.toLowerCase() === 'external';
    if (/\/(image|oleObject|package)$/.test(type) && external) linked = true;
    if (!type.endsWith('/image') || external) continue;
    const m = /\.([a-z0-9]+)$/i.exec(a.get('Target') ?? '');
    if (m) exts.add(m[1]!.toLowerCase());
  }
  if (exts.has('emf') || exts.has('wmf')) out.push('metafile');
  if (has(/<p:oleObj\b/)) out.push('ole');
  if (has(/<a:videoFile\b|<a:audioFile\b|<a:wavAudioFile\b|<p14:media\b/)) out.push('media');
  if (has(/<a:pattFill\b/)) out.push('pattFill');
  if (has(/svgBlip\b/)) out.push('svg');
  if (exts.has('gif')) out.push('gif');
  if (has(/<a14:m\b|<m:oMath/)) out.push('math');
  if (has(/<p:contentPart\b|<p14:contentPart\b/)) out.push('ink');
  if (has(/model3d/)) out.push('model3d');
  if (linked) out.push('linked');
  return out;
}

/**
 * What a slide is made of (for the per-feature means, never for the tier): `table`, `chart`, `smartart`, `picture`,
 * `group`, `customGeom`, `gradient`, `shadow` (`a:outerShdw`), `connector`, `vertText`, `rtl`, `field` (a slide number or
 * date field).
 */
export function slideStructure(slideXml: string): string[] {
  const out: string[] = [];
  const has = (re: RegExp) => re.test(slideXml);
  if (has(/<a:tbl>/)) out.push('table');
  if (has(/drawingml\/2006\/chart"/)) out.push('chart');
  if (has(/drawingml\/2006\/diagram"/)) out.push('smartart');
  if (has(/<p:pic>/)) out.push('picture');
  if (has(/<p:grpSp>/)) out.push('group');
  if (has(/<a:custGeom\b/)) out.push('customGeom');
  if (has(/<a:gradFill\b/)) out.push('gradient');
  if (has(/<a:outerShdw\b/)) out.push('shadow');
  if (has(/<p:cxnSp>/)) out.push('connector');
  if (has(/\bvert="(vert|vert270|eaVert|wordArtVert|mongolianVert|wordArtVertRtl)"/)) out.push('vertText');
  if (has(/\brtl="1"/)) out.push('rtl');
  if (has(/<a:fld\b[^>]*type="(slidenum|datetime\d*)"/)) out.push('field');
  return out;
}

/** Features PowerPoint for the web draws but whose golden is not known to match desktop PowerPoint: down-weight. */
export const DOWN_WEIGHT: ReadonlySet<string> = new Set([
  '3d',
  'glow',
  'reflection',
  'softEdge',
  'warp',
  'artEffect',
  'metafile',
  'ole',
  'media',
  'pattFill',
  'svg',
  'gif',
  'math',
  'ink',
  'model3d',
  'linked',
]);

export type Tier = 'use' | 'down-weight' | 'exclude';

/** How far a golden can be trusted, and why. */
export type Reliability = { tier: Tier; reasons: string[] };

/**
 * A golden's tier: `exclude` for a deck PowerPoint for the web repaired (`repaired_view`) or a slide whose visible text
 * uses a family that is neither a cloud font nor embedded (drawn with a plain sans there); `down-weight` for a slide with
 * a feature of `DOWN_WEIGHT` or a Mac alias (Helvetica-like); else `use`. Fonts missing on this machine do not change
 * the tier (they are this machine's limit, not PowerPoint's): they are listed as `host:` reasons.
 */
export function reliability(o: {
  status?: string;
  features: readonly string[];
  fonts: readonly FontUse[];
}): Reliability {
  const reasons: string[] = [];
  let tier: Tier = 'use';
  if (o.status === 'repaired_view') {
    reasons.push('repaired view');
    tier = 'exclude';
  }
  // A run's own face only: a shape's inherited one is not known (`slideFonts`).
  const off = o.fonts.filter((f) => f.from === 'run' && !f.embedded && !f.cloud);
  const alias = off.filter((f) => MAC_ALIASES.has(f.name.toLowerCase()));
  const subst = off.filter((f) => !MAC_ALIASES.has(f.name.toLowerCase()));
  if (subst.length) {
    reasons.push(`font substituted: ${subst.length}`);
    tier = 'exclude';
  }
  const down = o.features.filter((f) => DOWN_WEIGHT.has(f));
  if (alias.length) down.push('mac font alias');
  if (down.length && tier === 'use') tier = 'down-weight';
  reasons.push(...down);
  const missing = o.fonts.filter((f) => f.host === 'substitute');
  if (missing.length) reasons.push(`host: ${missing.length} font(s) substituted on this machine`);
  return { tier, reasons };
}

/** SSIM of one renderer's picture against the golden: plain, through JPEG q90 4:2:0, both blurred (sigma 1.5). */
export type GoldenScore = { ssim: number; jpeg: number; blur: number };

/**
 * ffmpeg's `ssim` filters' results, in the order the filters appear in the graph (`Parsed_ssim_<n>`, n ascending), as
 * their `All:` values.
 */
export function parseSsimLog(stderr: string): number[] {
  const got: [number, number][] = [];
  for (const m of stderr.matchAll(/Parsed_ssim_(\d+)[^\n]*?All:([0-9.]+)/g))
    got.push([Number(m[1]), Number(m[2])]);
  return got.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** The metrics a summary averages, by name. */
export const METRICS = ['ssim', 'jpeg', 'blur'] as const;
export type Metric = (typeof METRICS)[number];

/** One slide of a pptweb run (`results.json`). */
export type PptwebSlide = {
  n: number;
  /** The golden's file name in the deck's renderings folder (`goldenFolder`). */
  golden: string;
  size: { w: number; h: number };
  /** The slide size at 96 dpi from `p:sldSz`; `sizeOk` when the golden is that size (±1 px). */
  expected?: { w: number; h: number };
  sizeOk?: boolean;
  /** Each renderer's scores; absent when the renderer was not run, 0s when it drew nothing for the slide. */
  scores: Partial<Record<PptwebEngine, GoldenScore>>;
  /** An all-black frame against the golden: the floor. */
  black?: GoldenScore;
  tier: Tier;
  reasons: string[];
  /** The harness's features of the slide (`features/`: text and XML families) and the checklist's (`pptwebFeatures`). */
  features: string[];
  /** The converter's class and reasons. */
  class?: string;
  convReasons?: string[];
  fonts: FontUse[];
  /** The renderers' pictures, relative to the run folder. */
  pictures?: Partial<Record<PptwebEngine, string>>;
};

export type PptwebDeck = {
  label: string;
  folder: string;
  category: string;
  status?: string;
  /** The manifest's deck features. */
  features: string[];
  slides: PptwebSlide[];
  embedded: string[];
  notes: string[];
  ms: Partial<Record<PptwebEngine, number>>;
};

/** One table row: a group's slide count and each renderer's mean of each metric. */
export type MeanRow = {
  key: string;
  slides: number;
  /** Over the slides every renderer of the run scored (`slides`), so the renderers are compared like with like. */
  means: Partial<Record<PptwebEngine, Record<Metric, number>>>;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

/** Means of each engine and metric over `slides`, counting only slides every engine in `engines` scored. */
export function meanRow(
  key: string,
  slides: readonly PptwebSlide[],
  engines: readonly PptwebEngine[],
): MeanRow {
  const paired = slides.filter((s) => engines.every((e) => s.scores[e] !== undefined));
  const means: MeanRow['means'] = {};
  for (const e of engines) {
    const m = {} as Record<Metric, number>;
    for (const k of METRICS) m[k] = avg(paired.map((s) => s.scores[e]![k]));
    means[e] = m;
  }
  return { key, slides: paired.length, means };
}

/** Rows grouped by `keys` of each slide (a slide in several groups counts in each), sorted by count, then key. */
export function groupRows(
  slides: readonly PptwebSlide[],
  keys: (s: PptwebSlide) => readonly string[],
  engines: readonly PptwebEngine[],
): MeanRow[] {
  const by = new Map<string, PptwebSlide[]>();
  for (const s of slides) for (const k of new Set(keys(s))) by.set(k, [...(by.get(k) ?? []), s]);
  return [...by]
    .map(([k, xs]) => meanRow(k, xs, engines))
    .sort((a, b) => b.slides - a.slides || a.key.localeCompare(b.key));
}

/** The engines that scored any slide of `decks`, in `PPTWEB_ENGINES` order. */
export function enginesOf(decks: readonly PptwebDeck[]): PptwebEngine[] {
  const on = new Set<PptwebEngine>();
  for (const d of decks)
    for (const s of d.slides) for (const e of Object.keys(s.scores)) on.add(e as PptwebEngine);
  return PPTWEB_ENGINES.filter((e) => on.has(e));
}

export type PptwebSummary = {
  engines: PptwebEngine[];
  decks: number;
  slides: number;
  tiers: Record<Tier, number>;
  /** Every scored slide but those of tier `exclude`. */
  overall: MeanRow;
  /** Tier `use` alone. */
  use: MeanRow;
  all: MeanRow;
  byTier: MeanRow[];
  byCategory: MeanRow[];
  /** Per feature (the harness's and the checklist's), tier `exclude` left out. */
  byFeature: MeanRow[];
  /** Per manifest deck feature, tier `exclude` left out. */
  byDeckFeature: MeanRow[];
  /**
   * Tier `exclude` left out, split by whether this machine has every face the slide's text uses (`hostFonts`): `host
   * faces`, or `host substitutes` (a face, cloud, embedded or inherited, that fontconfig gives another family's face for:
   * the native page and LibreOffice draw that, not the deck's face, and the native page never loads embedded faces).
   */
  byHostFonts: MeanRow[];
  /** The `worst` lowest native slides (robust metric `blur`), tier `exclude` left out. */
  worstNative: {
    deck: string;
    n: number;
    tier: Tier;
    native: GoldenScore;
    ppv?: GoldenScore;
    lo?: GoldenScore;
    black?: GoldenScore;
    features: string[];
    reasons: string[];
    class?: string;
  }[];
};

/** Whether this machine draws every face of a slide's text as itself or a metric-compatible face (`byHostFonts`). */
export const hostFonts = (s: Pick<PptwebSlide, 'fonts'>) =>
  s.fonts.some((f) => f.host === 'substitute') ? 'host substitutes' : 'host faces';

/** The summary of a pptweb run (or of several merged). */
export function summarize(decks: readonly PptwebDeck[], worst = 40): PptwebSummary {
  const engines = enginesOf(decks);
  const all = decks.flatMap((d) => d.slides.map((s) => ({ d, s })));
  const slides = all.map((x) => x.s);
  const kept = slides.filter((s) => s.tier !== 'exclude');
  const tiers: Record<Tier, number> = { use: 0, 'down-weight': 0, exclude: 0 };
  for (const s of slides) tiers[s.tier]++;
  const catOf = new Map(all.map((x) => [x.s, x.d.category]));
  const deckOf = new Map(all.map((x) => [x.s, x.d]));
  return {
    engines,
    decks: decks.length,
    slides: slides.length,
    tiers,
    overall: meanRow('kept', kept, engines),
    use: meanRow(
      'use',
      slides.filter((s) => s.tier === 'use'),
      engines,
    ),
    all: meanRow('all', slides, engines),
    byTier: groupRows(slides, (s) => [s.tier], engines),
    byCategory: groupRows(kept, (s) => [catOf.get(s)!], engines),
    byFeature: groupRows(kept, (s) => s.features, engines),
    byDeckFeature: groupRows(kept, (s) => deckOf.get(s)!.features, engines),
    byHostFonts: groupRows(kept, (s) => [hostFonts(s)], engines),
    worstNative: all
      .filter((x) => x.s.tier !== 'exclude' && x.s.scores.native)
      .sort((a, b) => a.s.scores.native!.blur - b.s.scores.native!.blur)
      .slice(0, worst)
      .map(({ d, s }) => ({
        deck: d.label,
        n: s.n,
        tier: s.tier,
        native: s.scores.native!,
        ...(s.scores.ppv ? { ppv: s.scores.ppv } : {}),
        ...(s.scores.lo ? { lo: s.scores.lo } : {}),
        ...(s.black ? { black: s.black } : {}),
        features: s.features,
        reasons: s.reasons,
        ...(s.class ? { class: s.class } : {}),
      })),
  };
}

/** The parts a slide's reliability reads, from a lookup of the deck's XML parts (empty string: missing). */
export function slideParts(
  part: string,
  xml: (name: string) => string,
): { slide: string; rels: string; theme: string } {
  const rels = xml(relsPartOf(part));
  const layout = relatedTargets(part, rels, '/slideLayout')[0];
  const master = layout ? relatedTargets(layout, xml(relsPartOf(layout)), '/slideMaster')[0] : undefined;
  const theme = master ? relatedTargets(master, xml(relsPartOf(master)), '/theme')[0] : undefined;
  return { slide: xml(part), rels, theme: theme ? xml(theme) : xml('ppt/theme/theme1.xml') };
}

/** `--reference pptweb`'s command line. */
export type PptwebArgs = {
  corpus: string;
  out: string;
  engines: PptwebEngine[];
  /** Only decks of these categories; empty: all. */
  categories: string[];
  /** Only these decks (`church#7`, or the manifest id `7`); empty: all. */
  decks: string[];
  chromium?: string;
  freshLo: boolean;
  /** Reuse a deck's `result.json` from an earlier run into the same `--out`. */
  resume: boolean;
  /** `--merge DIR...`: summarize earlier runs' `results.json` into `--out` instead of running. */
  merge: string[];
  worst: number;
  /** The native column's faces: this machine's, a fresh hub's, or a hub's whose offers were taken (hub-faces.ts). */
  faces: 'host' | 'hub' | 'offers';
  /** With `offers`: a JSON table like `FONT_MATCHES`, tried before it. */
  tryFaces?: string;
  /** Where Google's files are kept between runs. */
  fontCache?: string;
};

export function parsePptwebArgs(argv: readonly string[]): PptwebArgs {
  const a: PptwebArgs = {
    corpus: 'reference/3p-pptx-goldens-corpus',
    out: 'tmp/pptx-fidelity-pptweb',
    engines: [...PPTWEB_ENGINES],
    categories: [],
    decks: [],
    freshLo: false,
    resume: false,
    merge: [],
    worst: 40,
    faces: 'host',
  };
  const value = (i: number, name: string) => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`);
    return v;
  };
  let merging = false;
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]!;
    if (v === '--reference') {
      if (value(++i, v) !== 'pptweb') throw new Error('this entry is --reference pptweb');
    } else if (v === '--corpus') a.corpus = value(++i, v);
    else if (v === '--out') a.out = value(++i, v);
    else if (v === '--chromium') a.chromium = value(++i, v);
    else if (v === '--fresh-lo') a.freshLo = true;
    else if (v === '--resume') a.resume = true;
    else if (v === '--faces') {
      const m = value(++i, v);
      if (m !== 'host' && m !== 'hub' && m !== 'offers') throw new Error('--faces takes host, hub or offers');
      a.faces = m;
    } else if (v === '--try-faces') a.tryFaces = value(++i, v);
    else if (v === '--font-cache') a.fontCache = value(++i, v);
    else if (v === '--category') a.categories.push(value(++i, v));
    else if (v === '--deck') a.decks.push(value(++i, v));
    else if (v === '--worst') {
      a.worst = Number(value(++i, v));
      if (!Number.isInteger(a.worst) || a.worst < 1) throw new Error('--worst takes a whole number from 1');
    } else if (v === '--engine') {
      const list = value(++i, v);
      const got = list === 'all' ? [...PPTWEB_ENGINES] : list.split(',').map((x) => x.trim());
      for (const e of got)
        if (!(PPTWEB_ENGINES as readonly string[]).includes(e))
          throw new Error(`--engine takes a list of ${PPTWEB_ENGINES.join(', ')} (or all)`);
      // The hub's page is the native one with LibreOffice's pictures laid in.
      a.engines = PPTWEB_ENGINES.filter((e) => got.includes(e) || (e === 'native' && got.includes('hub')));
    } else if (v === '--merge') merging = true;
    else if (v.startsWith('--')) throw new Error(`unknown option ${v}`);
    else if (merging) a.merge.push(v);
    else throw new Error(`unexpected ${v}: decks come from --corpus`);
  }
  if (a.tryFaces && a.faces !== 'offers') throw new Error('--try-faces belongs to --faces offers');
  if (merging && !a.merge.length) throw new Error('--merge takes the run folders to merge');
  return a;
}

/** Whether a deck is picked by `--category` and `--deck` (`church#7`, `#7` or `7`). */
export function deckPicked(
  d: Pick<CorpusDeck, 'category' | 'id'>,
  a: Pick<PptwebArgs, 'categories' | 'decks'>,
): boolean {
  if (a.categories.length && !a.categories.includes(d.category)) return false;
  if (!a.decks.length) return true;
  return a.decks.some((x) => {
    const m = /^(?:(.*)#)?(\d+)$/.exec(x.trim());
    return !!m && Number(m[2]) === d.id && (!m[1] || m[1] === d.category);
  });
}
