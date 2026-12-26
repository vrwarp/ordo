import { noteLink } from '@ordo/domain';
import type { GoogleCopy } from '../lib/googleClip.ts';
import { type PptxPage, type PptxPart, pptxFile, type Rel, xmlText } from './pptxFile.ts';

/**
 * What Google Slides puts on the clipboard, as a PowerPoint file for the hub's import (design/31 §4.6).
 *
 * Google writes slides as a list of commands, each an array that starts with its number ("make a shape", "put in
 * text", "style these letters"), with properties as `[number, value, number, value…]`. Nothing of it is documented:
 * the numbers below were read from public decks, each beside the PowerPoint file Google itself makes of it. So a
 * command or property that is not known is skipped, never guessed, and data that is not of this shape gives nothing.
 *
 * Lengths are in units of 25 EMU: a slide is 365,760 wide. What a slide inherits from its layout and master is
 * worked out here, so the file needs neither.
 */
/** A picture of the copied slides: its address at Google, and what to call it in the file. */
export type GooglePicture = { id: string; url: string };
/** One that came. `cropped`: only what the slide shows of it. */
export type GottenPicture = { data: Blob; ext: 'png' | 'jpeg' | 'gif'; cropped?: boolean };

type Props = Map<number, unknown>;
type Matrix = readonly [number, number, number, number, number, number];
type Style = { from: number; to: number; cleared: readonly unknown[]; props: Props };
type Words = { text: string; styles: Style[]; lists: Map<string, Map<number, Props>> };
type Item = {
  id: string;
  type: number;
  m: Matrix;
  props: Props;
  /** The words of a shape under '', of a table's cells under "row,column". */
  words: Map<string, Words>;
  alt: string;
  children?: Item[];
  table?: {
    rows: number[];
    cols: number[];
    cells: [number[], Props][];
    borders: [number[], Props][];
    merges: number[][];
  };
};
type Page = { id: string; kind: number; parent: Props; props: Props; items: Item[] };

const EMU = 25;
const WIDE = 365_760;
const LIMITS = { chars: 60_000_000, commands: 400_000, slides: 500, text: 100_000, cells: 2_000 };

const TEXT_BOX = 108;
const PICTURE = 3;
const WORDART = 2;
const VIDEO = 157;
const THUMBNAIL = 158;
/** Shapes that are only a line until they are given a fill: arcs, braces and brackets. */
const OPEN = new Set([9, 14, 15, 46, 47, 74, 75]);
/** Shapes drawn through their points in curves. */
const CURVES = new Set([4, 139, 154]);
const PLACEHOLDER = { body: 1, centeredTitle: 4, slideNumber: 12, subtitle: 13, title: 15 };

/** The shapes by number: PowerPoint's names in the order of the alphabet, as Google numbers them. */
const SHAPES: ReadonlyMap<number, string> = new Map([
  ...'rect roundRect ellipse arc bentArrow bentUpArrow bevel blockArc bracePair bracketPair can chevron chord cloud corner cube curvedDownArrow curvedLeftArrow curvedRightArrow curvedUpArrow decagon diagStripe diamond dodecagon donut doubleWave downArrow downArrowCallout foldedCorner frame halfFrame heart heptagon hexagon homePlate horizontalScroll irregularSeal1 irregularSeal2 leftArrow leftArrowCallout leftBrace leftBracket leftRightArrow leftRightArrowCallout leftRightUpArrow leftUpArrow lightningBolt mathDivide mathEqual mathMinus mathMultiply mathNotEqual mathPlus moon noSmoking notchedRightArrow octagon parallelogram pentagon pie plaque plus quadArrow quadArrowCallout ribbon ribbon2 rightArrow rightArrowCallout rightBrace rightBracket round1Rect round2DiagRect round2SameRect rtTriangle smileyFace snip1Rect snip2DiagRect snip2SameRect snipRoundRect star10 star12 star16 star24 star32 star4 star5 star6 star7 star8 stripedRightArrow sun trapezoid triangle upArrow upArrowCallout upDownArrow uturnArrow verticalScroll wave wedgeEllipseCallout wedgeRectCallout wedgeRoundRectCallout rect flowChartAlternateProcess flowChartCollate flowChartConnector flowChartDecision flowChartDelay flowChartDisplay flowChartDocument flowChartExtract flowChartInputOutput flowChartInternalStorage flowChartMagneticDisk flowChartMagneticDrum flowChartMagneticTape flowChartManualInput flowChartManualOperation flowChartMerge flowChartMultidocument flowChartOfflineStorage flowChartOffpageConnector flowChartOnlineStorage flowChartOr flowChartPredefinedProcess flowChartPreparation flowChartProcess flowChartPunchedCard flowChartPunchedTape flowChartSort flowChartSummingJunction flowChartTerminator'
    .split(' ')
    .map((name, i): [number, string] => [i + 6, name]),
  ...'bentConnector2 bentConnector3 bentConnector4 bentConnector5 curvedConnector2 curvedConnector3 curvedConnector4 curvedConnector5 straightConnector1'
    .split(' ')
    .map((name, i): [number, string] => [i + 145, name]),
]);
/** The shapes that are not drawn on a box of 120,000, as the others are, but on that of PowerPoint's own drawing of them. */
const BOXES: Readonly<Record<string, number>> = {
  cloud: 43200,
  flowChartCollate: 2,
  flowChartDecision: 2,
  flowChartDisplay: 6,
  flowChartDocument: 21600,
  flowChartExtract: 2,
  flowChartInputOutput: 5,
  flowChartInternalStorage: 1,
  flowChartMagneticDisk: 6,
  flowChartMagneticDrum: 6,
  flowChartManualInput: 5,
  flowChartManualOperation: 5,
  flowChartMerge: 2,
  flowChartMultidocument: 21600,
  flowChartOfflineStorage: 2,
  flowChartOffpageConnector: 10,
  flowChartOnlineStorage: 6,
  flowChartPredefinedProcess: 1,
  flowChartPreparation: 10,
  flowChartProcess: 1,
  flowChartPunchedCard: 5,
  flowChartPunchedTape: 20,
  flowChartSort: 2,
  flowChartTerminator: 21600,
  irregularSeal1: 21600,
  irregularSeal2: 21600,
  lightningBolt: 21600,
};
/** The shapes whose handles PowerPoint does not call "adj1", "adj2"…, but "adj" alone. */
const ONE_HANDLE = new Set(
  'roundRect bevel bracePair bracketPair can chevron cube diagStripe donut foldedCorner hexagon homePlate horizontalScroll leftBracket moon noSmoking octagon parallelogram plaque plus rightBracket round1Rect smileyFace snip1Rect star10 star12 star16 star24 star32 star4 star5 star6 star7 star8 sun trapezoid triangle verticalScroll'.split(
    ' ',
  ),
);
const DASHES = ['solid', 'dot', 'dash', 'dashDot', 'lgDash', 'lgDashDot'];
const ENDS = new Map([
  [1, 'diamond'],
  [2, 'diamond'],
  [3, 'oval'],
  [4, 'oval'],
  [5, 'triangle'],
  [6, 'triangle'],
  [7, 'stealth'],
]);
const NUMBERING = new Map([
  [4, 'arabicPeriod'],
  [5, 'alphaLcPeriod'],
  [6, 'alphaUcPeriod'],
  [7, 'romanLcPeriod'],
  [8, 'romanUcPeriod'],
  [10, 'arabic'],
  [11, 'arabic'],
  [12, 'alphaUc'],
  [13, 'alphaLc'],
  [14, 'romanUc'],
  [15, 'romanLc'],
]);
const BULLETS = ['●', '○', '■'];
/** Google's own theme colours, for a copied box whose deck's are not on the clipboard. */
const COLOURS = [
  '#000000',
  '#FFFFFF',
  '#595959',
  '#EEEEEE',
  '#4285F4',
  '#212121',
  '#78909C',
  '#FFAB40',
  '#0097A7',
  '#EEFF41',
  '#0097A7',
  '#0097A7',
];

const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, or = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nums = (v: unknown): number[] => list(v).map((x) => num(x));
const emu = (v: number) => Math.round(v * EMU);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function props(v: unknown): Props {
  const a = list(v);
  const out: Props = new Map();
  for (let i = 0; i + 1 < a.length; i += 2) if (typeof a[i] === 'number') out.set(a[i] as number, a[i + 1]);
  return out;
}
const matrix = (v: unknown): Matrix => {
  const a = nums(v);
  return a.length === 6 ? (a as unknown as Matrix) : [1, 0, 0, 1, 0, 0];
};
/** `outer` after `inner`. */
const times = (o: Matrix, i: Matrix): Matrix => [
  o[0] * i[0] + o[2] * i[1],
  o[1] * i[0] + o[3] * i[1],
  o[0] * i[2] + o[2] * i[3],
  o[1] * i[2] + o[3] * i[3],
  o[0] * i[4] + o[2] * i[5] + o[4],
  o[1] * i[4] + o[3] * i[5] + o[5],
];

/** The clipboard's JSON: Google wraps its data in an object, as a string. */
function unwrap(raw: string): Record<string, unknown> | undefined {
  if (!raw || raw.length > LIMITS.chars) return undefined;
  try {
    const outer = JSON.parse(raw) as { data?: unknown };
    const data = typeof outer?.data === 'string' ? JSON.parse(outer.data) : outer?.data;
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
/** A list that may itself be JSON in a string. */
function commandsOf(v: unknown): readonly unknown[] {
  let a = v;
  if (typeof v === 'string')
    try {
      a = JSON.parse(v);
    } catch {
      a = [];
    }
  return list(a).slice(0, LIMITS.commands);
}

/** Runs the commands: the pages they make, with what is on them, bottom first. */
function readPages(commands: readonly unknown[], pages = new Map<string, Page>()): Map<string, Page> {
  const items = new Map<string, { item: Item; on: Item[] }>();
  const pageOf = (id: string) => {
    let p = pages.get(id);
    if (!p) pages.set(id, (p = { id, kind: 0, parent: new Map(), props: new Map(), items: [] }));
    return p;
  };
  const put = (item: Item, page: unknown) => {
    const on = pageOf(str(page)).items;
    on.push(item);
    items.set(item.id, { item, on });
  };
  const wordsOf = (id: unknown, cell: unknown): Words | undefined => {
    const item = items.get(str(id))?.item;
    if (!item) return undefined;
    const key = Array.isArray(cell) ? nums(cell).slice(0, 2).join(',') : '';
    let w = item.words.get(key);
    if (!w) item.words.set(key, (w = { text: '', styles: [], lists: new Map() }));
    return w;
  };
  for (const raw of commands) {
    const c = list(raw);
    switch (c[0]) {
      case 12: {
        const p = pageOf(str(c[1]));
        p.kind = num(c[3]);
        p.parent = props(c[4]);
        break;
      }
      case 9: {
        const p = pageOf(str(c[3]));
        for (const [k, v] of props(c[2])) p.props.set(k, v);
        break;
      }
      case 3:
        put(
          { id: str(c[1]), type: num(c[2]), m: matrix(c[3]), props: props(c[4]), words: new Map(), alt: '' },
          c[5],
        );
        break;
      case 22:
        put(
          {
            id: str(c[1]),
            type: -1,
            m: matrix(c[4]),
            props: props(c[5]),
            words: new Map(),
            alt: '',
            table: { rows: nums(c[2]), cols: nums(c[3]), cells: [], borders: [], merges: [] },
          },
          c[6],
        );
        break;
      case 2: {
        const children = list(c[2]).flatMap((id) => items.get(str(id)) ?? []);
        const on = children.at(-1)?.on;
        if (!on) break;
        const at = on.indexOf(children.at(-1)!.item);
        const group: Item = {
          id: str(c[1]),
          type: -2,
          m: matrix(c[3]),
          props: new Map(),
          words: new Map(),
          alt: '',
          children: children.map((x) => x.item),
        };
        on.splice(at, 1, group);
        for (const x of children) {
          const k = x.on.indexOf(x.item);
          if (k >= 0) x.on.splice(k, 1);
        }
        items.set(group.id, { item: group, on });
        break;
      }
      case 15: {
        const w = wordsOf(c[1], c[2]);
        if (!w) break;
        const at = clamp(num(c[3]), 0, w.text.length);
        w.text = (w.text.slice(0, at) + str(c[4]) + w.text.slice(at)).slice(0, LIMITS.text);
        break;
      }
      case 17:
        wordsOf(c[1], c[2])?.styles.push({
          from: num(c[3]),
          to: num(c[4]),
          cleared: list(c[5]),
          props: props(c[6]),
        });
        break;
      case 41: {
        const w = wordsOf(c[1], c[2]);
        if (!w) break;
        const levels = w.lists.get(str(c[3])) ?? new Map<number, Props>();
        const a = list(c[4]);
        // Level, its properties, those taken away.
        for (let i = 0; i + 1 < a.length; i += 3) {
          const level = num(a[i]);
          levels.set(level, new Map([...(levels.get(level) ?? []), ...props(a[i + 1])]));
        }
        w.lists.set(str(c[3]), levels);
        break;
      }
      case 44: {
        const it = items.get(str(c[1]))?.item;
        if (it) it.alt = str(c[3]) || str(c[2]);
        break;
      }
      case 29:
        items.get(str(c[1]))?.item.table?.cells.push([nums(c[2]), props(c[4])]);
        break;
      case 30:
        items.get(str(c[1]))?.item.table?.borders.push([nums(c[2]), props(c[3])]);
        break;
      case 31:
        items.get(str(c[1]))?.item.table?.merges.push(nums(c[2]));
        break;
    }
  }
  return pages;
}

/** Where a placeholder's look comes from, nearest first: the layout's, then the master's. */
function ancestors(item: Item, page: Page, pages: Map<string, Page>): Item[] {
  const role = num(item.props.get(54));
  if (!role) return [];
  const out: Item[] = [];
  const nth = num(item.props.get(55));
  const alike = (a: number) =>
    a === PLACEHOLDER.centeredTitle ? PLACEHOLDER.title : a === PLACEHOLDER.subtitle ? PLACEHOLDER.body : a;
  for (const p of parents(page, pages)) {
    const of = (test: (t: number, n: number) => boolean) =>
      p.items.find((x) => test(num(x.props.get(54)), num(x.props.get(55))));
    const found =
      of((t, n) => t === role && n === nth) ??
      of((t) => t === role) ??
      of((t) => t > 0 && alike(t) === alike(role));
    if (found) out.push(found);
  }
  return out;
}
/** A slide's layout and its master; a layout's master. */
function parents(page: Page, pages: Map<string, Page>): Page[] {
  const master = pages.get(str(page.parent.get(1)));
  const name = page.parent.get(2);
  const layout =
    page.kind === 0 && name !== undefined
      ? [...pages.values()].find(
          (p) => p.kind === 1 && p.parent.get(1) === page.parent.get(1) && p.parent.get(2) === name,
        )
      : undefined;
  return [layout, master].filter((p): p is Page => !!p && p !== page);
}

type Ctx = {
  colours: readonly string[];
  pictures: ReadonlyMap<string, PptxPart>;
  /** Those of them that are cropped already. */
  cropped: ReadonlySet<string>;
  /** Copied slides by id: a link to one becomes a link to its place in the file. */
  slides: ReadonlyMap<string, number>;
  rels: Rel[];
  files: Map<string, PptxPart>;
  n: number;
  lost: { pictures: number };
};

function colour(v: unknown, ctx: Ctx, alpha = 1): string {
  const named = Array.isArray(v) ? ctx.colours[num(v[1]) - 1] : v;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(str(named));
  const a = clamp(alpha * (m?.[2] ? Number.parseInt(m[2], 16) / 255 : 1), 0, 1);
  return `<a:srgbClr val="${(m?.[1] ?? '000000').toUpperCase()}">${a < 1 ? `<a:alpha val="${Math.round(a * 100_000)}"/>` : ''}</a:srgbClr>`;
}
const solid = (v: unknown, ctx: Ctx, alpha = 1) => `<a:solidFill>${colour(v, ctx, alpha)}</a:solidFill>`;

function line(tag: string, p: Props, ctx: Ctx, ends = false): string {
  const width = clamp(emu(num(p.get(22), 381)), 0, 1_000_000);
  const end = (name: string, k: number) => {
    const type = ENDS.get(num(p.get(k)));
    return ends && type ? `<a:${name} type="${type}" w="med" len="med"/>` : '';
  };
  return `<a:${tag} w="${width}">${solid(p.get(19) ?? [null, 3], ctx, num(p.get(20), 1))}<a:prstDash val="${DASHES[num(p.get(43))] ?? 'solid'}"/><a:round/>${end('headEnd', 26)}${end('tailEnd', 29)}</a:${tag}>`;
}

function relate(ctx: Ctx, type: string, target: string, outside: boolean): string {
  const id = `rIdG${ctx.rels.length + 1}`;
  ctx.rels.push(outside ? [id, type, target, true] : [id, type, target]);
  return id;
}
/** A link on words or a shape; one to nowhere is left out. */
function click(v: unknown, ctx: Ctx): string {
  const to = str(v);
  const slide = /^#slide=id\.(.+)$/.exec(to)?.[1];
  if (slide !== undefined) {
    const at = ctx.slides.get(slide);
    return at === undefined
      ? ''
      : `<a:hlinkClick r:id="${relate(ctx, 'slide', `slide${at + 1}.xml`, false)}" action="ppaction://hlinksldjump"/>`;
  }
  if (!/^(https?:|mailto:|tel:)/i.test(to)) return '';
  return `<a:hlinkClick r:id="${relate(ctx, 'hyperlink', to.slice(0, 2000), true)}"/>`;
}

const PARAGRAPH = [11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 27, 28];

/** The properties at one letter of `w`. */
function at(w: Words, i: number): Props {
  const out: Props = new Map();
  for (const s of w.styles) {
    if (i < s.from || i >= s.to) continue;
    for (const k of s.cleared) out.delete(k as number);
    for (const [k, v] of s.props) out.set(k, v);
  }
  return out;
}

const FONT_WEIGHTS: Record<string, string> = {
  100: 'Thin',
  200: 'ExtraLight',
  300: 'Light',
  500: 'Medium',
  600: 'SemiBold',
  800: 'ExtraBold',
  900: 'Black',
};
function face(v: unknown): string {
  const [name, weight] = str(v).split(';');
  return [name, weight && FONT_WEIGHTS[weight]].filter(Boolean).join(' ').slice(0, 100);
}

function runXml(tag: string, p: Props, ctx: Ctx): string {
  const size = clamp(Math.round(num(p.get(6), 14) * 100), 100, 400_000);
  const rise = num(p.get(7));
  const font = face(p.get(5)) || 'Arial';
  const bold = p.get(0) === 1 || str(p.get(5)).endsWith(';700');
  return `<a:${tag} lang="en-US" sz="${size}"${bold ? ' b="1"' : ''}${p.get(1) === 1 ? ' i="1"' : ''}${p.get(2) === 1 ? ' u="sng"' : ''}${p.get(20) === 1 ? ' strike="sngStrike"' : ''}${p.get(10) === 1 ? ' cap="small"' : ''}${rise === 1 ? ' baseline="30000"' : rise === 2 ? ' baseline="-25000"' : ''}>${solid(p.get(4) ?? '#000000', ctx)}${p.get(3) ? `<a:highlight>${colour(p.get(3), ctx)}</a:highlight>` : ''}<a:latin typeface="${xmlText(font)}"/><a:ea typeface="${xmlText(font)}"/><a:cs typeface="${xmlText(font)}"/>${p.get(8) ? click(p.get(8), ctx) : ''}</a:${tag}>`;
}

/** Notes as Ordo keeps them: plain text, and its links. */
function noteWords(w: Words): string {
  const cuts = new Set([0, w.text.length]);
  for (const s of w.styles) for (const i of [s.from, s.to]) if (i > 0 && i < w.text.length) cuts.add(i);
  for (const [i, c] of w.text.split('').entries()) if (c === '\n' || c === '\u000b') cuts.add(i).add(i + 1);
  const pieces: { text: string; to: string }[] = [];
  const stops = [...cuts].sort((a, b) => a - b);
  for (let k = 0; k + 1 < stops.length; k++) {
    const text = w.text.slice(stops[k], stops[k + 1]).replace('\u000b', '\n');
    const to = text === '\n' ? '' : str(at(w, stops[k]!).get(8));
    const last = pieces.at(-1);
    if (last && last.to === to) last.text += text;
    else pieces.push({ text, to });
  }
  return pieces
    .map((p) => (/^(https?:|mailto:|tel:)/i.test(p.to) ? noteLink(p.text, p.to) : p.text))
    .join('')
    .trim();
}

/** The paragraphs of a shape or cell. `above`: the placeholder's words on the layout and master, nearest first. */
function paragraphs(w: Words, above: readonly Words[], ctx: Ctx): string {
  let next = 0;
  const all = w.text.split('\n').map((text) => {
    const start = next;
    const end = start + text.length;
    next = end + 1;
    const own = at(w, end);
    const level = clamp(num(own.get(18)), 0, 8);
    // A placeholder's paragraph n on the layout and the master says how level n looks.
    const base: Props = new Map();
    for (const a of [...above].reverse()) {
      const i = a.text.split('\n').slice(0, level).join('\n').length + (level ? 1 : 0);
      for (const [k, v] of at(a, i)) base.set(k, v);
    }
    // A paragraph is in a list only when it says so itself.
    base.delete(27);
    const para = new Map(base);
    for (const k of PARAGRAPH) if (own.has(k)) para.set(k, own.get(k));
    return { start, end, own, level, base, para };
  });
  type Paragraph = (typeof all)[number];
  /** The space between two paragraphs: the larger of the two asked for, once. */
  const gap = (a: Paragraph | undefined, b: Paragraph | undefined) => {
    if (!a) return num(b?.para.get(15));
    if (!b) return num(a.para.get(16));
    // Lines of a list close up, unless their space is their own.
    const inList = a.para.get(27) && b.para.get(27);
    const space = (p: Paragraph, k: number) => (inList && !p.own.has(k) ? 0 : num(p.para.get(k)));
    return Math.max(space(a, 16), space(b, 15));
  };
  const spacing = (tag: string, v: number) =>
    `<a:${tag}><a:spcPts val="${clamp(Math.round(v * 100), 0, 158_400)}"/></a:${tag}>`;
  return all
    .map(({ start, end, level, base, para }, nth) => {
      const letters = (i: number) => {
        const p = new Map(base);
        for (const [k, v] of at(w, i)) if (!PARAGRAPH.includes(k)) p.set(k, v);
        return p;
      };
      const pt = (k: number) => clamp(Math.round(num(para.get(k)) * 12_700), -51_206_400, 51_206_400);
      let bullet = '<a:buNone/>';
      let indent = pt(28) - pt(13);
      const id = str(para.get(27));
      if (id) {
        const glyph: Props = new Map();
        for (const words of [w, ...above].reverse())
          for (const [k, v] of words.lists.get(id)?.get(level) ?? []) glyph.set(k, v);
        const kind = num(glyph.get(17), -1);
        const number = NUMBERING.get(kind);
        // A mark looks like the words after it (not like a link), unless it has a look of its own.
        const first = letters(start);
        const plain = first.get(8) ? letters(end) : first;
        const size = num(para.get(22)) || num(first.get(6), 14);
        const font = xmlText(face(para.get(21)) || face(plain.get(5)) || 'Arial');
        const look = `<a:buClr>${colour(para.get(19) ?? plain.get(4) ?? '#000000', ctx)}</a:buClr><a:buSzPts val="${clamp(Math.round(size * 100), 100, 400_000)}"/><a:buFont typeface="${font}"/>`;
        if (number) {
          const f = str(glyph.get(36));
          const dress = number.endsWith('Period')
            ? ''
            : /^\(.*\)$/.test(f)
              ? 'ParenBoth'
              : f.endsWith(')')
                ? 'ParenR'
                : 'Period';
          bullet = `${look}<a:buAutoNum type="${number}${dress}"/>`;
        } else if (kind !== 0) {
          const mark =
            str(glyph.get(37)).slice(0, 4) || BULLETS[(kind >= 1 && kind <= 3 ? kind - 1 : level) % 3]!;
          bullet = `${look}<a:buChar char="${xmlText(mark)}"/>`;
        }
        // Google keeps the mark's own width before the words; PowerPoint starts the mark at the indent.
        if (bullet !== '<a:buNone/>' && indent < 0) indent -= Math.round(size * 6350);
      }
      const align = ['', 'l', 'ctr', 'r', 'just'][num(para.get(12), 1)] || 'l';
      const lines = clamp(Math.round(num(para.get(11), 100) * 1000), 10_000, 1_000_000);
      const head = `<a:pPr marL="${Math.max(0, pt(13))}" marR="${Math.max(0, pt(14))}" indent="${indent}" algn="${align}" lvl="${level}"><a:lnSpc><a:spcPct val="${lines}"/></a:lnSpc>${spacing('spcBef', gap(all[nth - 1], all[nth]))}${spacing('spcAft', nth + 1 < all.length ? 0 : gap(all[nth], undefined))}${bullet}</a:pPr>`;
      const cuts = new Set([start, end]);
      for (const s of w.styles) for (const i of [s.from, s.to]) if (i > start && i < end) cuts.add(i);
      const stops = [...cuts].sort((a, b) => a - b);
      let body = '';
      for (let k = 0; k + 1 < stops.length; k++) {
        const rpr = runXml('rPr', letters(stops[k]!), ctx);
        body += w.text
          .slice(stops[k], stops[k + 1])
          .split('\u000b')
          .map((s) => (s ? `<a:r>${rpr}<a:t>${xmlText(s)}</a:t></a:r>` : ''))
          .join(`<a:br>${rpr}</a:br>`);
      }
      return `<a:p>${head}${body}${runXml('endParaRPr', letters(end), ctx)}</a:p>`;
    })
    .join('');
}

const CROPPED = [79, 80, 84, 85];
function pictureFill(p: Props, ctx: Ctx, tag: string): string | undefined {
  const file = ctx.pictures.get(str(p.get(49)));
  if (!file) {
    ctx.lost.pictures++;
    return undefined;
  }
  ctx.files.set(file.name, file);
  const id = relate(ctx, 'image', `../${file.name.slice('ppt/'.length)}`, false);
  const alpha = num(p.get(89), 1);
  const bright = num(p.get(102));
  const contrast = num(p.get(103));
  const look = `${alpha < 1 ? `<a:alphaModFix amt="${Math.round(clamp(alpha, 0, 1) * 100_000)}"/>` : ''}${bright || contrast ? `<a:lum bright="${Math.round(clamp(bright, -1, 1) * 100_000)}" contrast="${Math.round(clamp(contrast, -1, 1) * 100_000)}"/>` : ''}`;
  let crop = '';
  if (!ctx.cropped.has(str(p.get(49))) && CROPPED.some((k) => p.has(k))) {
    const side = (scale: number, off: number, a: string, b: string) => {
      const s = num(p.get(scale), 1) || 1;
      const near = -num(p.get(off)) / s;
      const v = (x: number) => Math.round(clamp(x, -10, 1) * 100_000);
      return ` ${a}="${v(near)}" ${b}="${v(1 - near - 1 / s)}"`;
    };
    crop = `<a:srcRect${side(79, 84, 'l', 'r')}${side(80, 85, 't', 'b')}/>`;
  }
  return `<${tag}><a:blip r:embed="${id}">${look}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></${tag}>`;
}

/** Where a box of `w` × `h` lies: PowerPoint turns and mirrors a box about its middle. */
function placed(m: Matrix, w: number, h: number): string {
  const [a, b, c, d, x, y] = m;
  const cx = Math.hypot(a, b) * w;
  const cy = Math.hypot(c, d) * h;
  const midX = x + (a * w + c * h) / 2;
  const midY = y + (b * w + d * h) / 2;
  let turn = a || b ? Math.atan2(b, a) : Math.atan2(-c, d);
  const mirrored = a * d - b * c < 0;
  let flip = '';
  if (mirrored) {
    // Mirrored top to bottom, or, the same once turned half way round, left to right.
    if (Math.abs(turn) > Math.PI / 2 + 1e-6) {
      flip = ' flipH="1"';
      turn -= Math.sign(turn) * Math.PI;
    } else flip = ' flipV="1"';
  }
  const rot = Math.round((turn * 180 * 60_000) / Math.PI);
  return `<a:xfrm${rot ? ` rot="${rot}"` : ''}${flip}><a:off x="${emu(midX - cx / 2)}" y="${emu(midY - cy / 2)}"/><a:ext cx="${emu(cx)}" cy="${emu(cy)}"/></a:xfrm>`;
}

function geometry(it: Item, w: number, h: number): string {
  const name = SHAPES.get(it.type);
  const paths = list(it.props.get(12));
  if (!name && paths.length) {
    const pt = (x: number, y: number) => `<a:pt x="${Math.round(x)}" y="${Math.round(y)}"/>`;
    const d = paths.slice(0, 200).map((raw) => {
      const p = list(raw);
      const ops = nums(p[2]);
      const v = nums(p[3]);
      let k = 0;
      let out = '';
      let last: [number, number] = [0, 0];
      for (let i = 0; i + 1 < ops.length; i += 2) {
        const n = Math.max(0, ops[i + 1]!);
        const xy: [number, number][] = [];
        for (let j = 0; j + 1 < n; j += 2) xy.push([v[k + j] ?? 0, v[k + j + 1] ?? 0]);
        k += n;
        if (ops[i] === 0) for (const q of xy) out += `<a:moveTo>${pt(...q)}</a:moveTo>`;
        else if (ops[i] === 1 && CURVES.has(it.type) && xy.length > 1) {
          // Through its points, each bend along the line between its neighbours.
          const all = [last, ...xy];
          for (let j = 0; j + 1 < all.length; j++) {
            const [p0, p1, p2, p3] = [all[j - 1] ?? all[j]!, all[j]!, all[j + 1]!, all[j + 2] ?? all[j + 1]!];
            out += `<a:cubicBezTo>${pt(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)}${pt(p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)}${pt(...p2)}</a:cubicBezTo>`;
          }
        } else if (ops[i] === 1) for (const q of xy) out += `<a:lnTo>${pt(...q)}</a:lnTo>`;
        else if (ops[i] === 2)
          for (let j = 0; j + 1 < xy.length; j += 2)
            out += `<a:quadBezTo>${pt(...xy[j]!)}${pt(...xy[j + 1]!)}</a:quadBezTo>`;
        else if (ops[i] === 3)
          for (let j = 0; j + 2 < xy.length; j += 3)
            out += `<a:cubicBezTo>${pt(...xy[j]!)}${pt(...xy[j + 1]!)}${pt(...xy[j + 2]!)}</a:cubicBezTo>`;
        else if (ops[i] === 5) out += '<a:close/>';
        last = xy.at(-1) ?? last;
      }
      return `<a:path w="${Math.max(1, Math.round(w))}" h="${Math.max(1, Math.round(h))}"${p[0] === 0 ? ' fill="none"' : ''}${p[1] === 0 ? ' stroke="0"' : ''}>${out}</a:path>`;
    });
    return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst>${d.join('')}</a:pathLst></a:custGeom>`;
  }
  // A rounded callout has square corners until they are pulled.
  const handles: Props = name === 'wedgeRoundRectCallout' ? new Map([[2, 0], ...it.props]) : it.props;
  const adj = [...handles]
    .filter(([k, v]) => k < 8 && typeof v === 'number')
    .sort(([x], [y]) => x - y)
    .map(
      ([k, v]) =>
        `<a:gd name="${name && ONE_HANDLE.has(name) ? 'adj' : `adj${k + 1}`}" fmla="val ${Math.round(num(v))}"/>`,
    );
  return `<a:prstGeom prst="${name ?? 'rect'}"><a:avLst>${name && ONE_HANDLE.has(name) ? (adj[0] ?? '') : adj.join('')}</a:avLst></a:prstGeom>`;
}

function shadow(p: Props, ctx: Ctx): string {
  if (p.get(47) !== 1) return '';
  const m = matrix(p.get(138));
  const turn = Math.atan2(m[5], m[4]);
  const dir = Math.round((((turn * 180) / Math.PI + 360) % 360) * 60_000);
  // Google's blur is a radius to the eye, PowerPoint's to the edge.
  return `<a:effectLst><a:outerShdw blurRad="${Math.round(num(p.get(141)) * EMU * 1.5)}" dist="${emu(Math.hypot(m[4], m[5]))}" dir="${dir}" algn="bl" rotWithShape="0">${colour(p.get(142) ?? '#000000', ctx, num(p.get(143), 1))}</a:outerShdw></a:effectLst>`;
}

function bodyPr(p: Props, shape: boolean): string {
  const inset = nums(p.get(53));
  const side = (i: number) => clamp(emu(inset[i] ?? 3657), 0, 51_206_400);
  const anchor = ['t', 'ctr', 'b'][num(p.get(44), shape ? 1 : 0)] ?? 't';
  const fit =
    p.get(165) === 2
      ? '<a:spAutoFit/>'
      : p.get(165) === 1
        ? `<a:normAutofit${num(p.get(163), 1) < 1 ? ` fontScale="${Math.round(num(p.get(163), 1) * 100_000)}"` : ''}${num(p.get(164)) > 0 ? ` lnSpcReduction="${Math.round(num(p.get(164)) * 100_000)}"` : ''}/>`
        : '<a:noAutofit/>';
  return `<a:bodyPr wrap="square" spcFirstLastPara="1" lIns="${side(3)}" tIns="${side(0)}" rIns="${side(1)}" bIns="${side(2)}" anchor="${anchor}">${fit}</a:bodyPr>`;
}

const NO_WORDS: Words = { text: '', styles: [], lists: new Map() };

function tableXml(it: Item, name: string, ctx: Ctx): string {
  const { rows, cols, cells, borders, merges } = it.table!;
  if (!rows.length || !cols.length || rows.length * cols.length > LIMITS.cells) return '';
  const inside = (r: readonly number[], row: number, col: number) =>
    row >= r[0]! && row < r[0]! + r[2]! && col >= r[1]! && col < r[1]! + r[3]!;
  /** The border along one side: a row line is `[row, column, 0, columns]`, a column line `[row, column, rows, 0]`. */
  const edge = (tag: string, across: boolean, row: number, col: number) => {
    // Google's plain table: thin grey lines, which it does not write down.
    if (!borders.length) return line(tag, props([19, '#9E9E9E', 22, 381]), ctx);
    const b = borders.findLast(([r]) =>
      across
        ? r[2] === 0 && r[0] === row && col >= r[1]! && col < r[1]! + r[3]!
        : r[3] === 0 && r[1] === col && row >= r[0]! && row < r[0]! + r[2]!,
    )?.[1];
    return b && b.get(14) !== 0 ? line(tag, b, ctx) : `<a:${tag}><a:noFill/></a:${tag}>`;
  };
  const body = rows
    .map((h, r) => {
      const tcs = cols.map((_, c) => {
        const merged = merges.find((m) => inside(m, r, c) && (m[2]! > 1 || m[3]! > 1));
        const span = merged
          ? merged[0] === r && merged[1] === c
            ? `${merged[2]! > 1 ? ` rowSpan="${Math.min(merged[2]!, rows.length - r)}"` : ''}${merged[3]! > 1 ? ` gridSpan="${Math.min(merged[3]!, cols.length - c)}"` : ''}`
            : `${merged[0]! < r ? ' vMerge="1"' : ''}${merged[1]! < c ? ' hMerge="1"' : ''}`
          : '';
        const p: Props = new Map();
        for (const [where, more] of cells) if (inside(where, r, c)) for (const [k, v] of more) p.set(k, v);
        const inset = nums(p.get(53));
        const side = (i: number) => clamp(emu(inset[i] ?? 3657), 0, 51_206_400);
        const anchor = ['t', 'ctr', 'b'][num(p.get(44))] ?? 't';
        const fill = p.has(15) && p.get(14) !== 0 ? solid(p.get(15), ctx, num(p.get(16), 1)) : '<a:noFill/>';
        return `<a:tc${span}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs(it.words.get(`${r},${c}`) ?? NO_WORDS, [], ctx)}</a:txBody><a:tcPr marL="${side(3)}" marT="${side(0)}" marR="${side(1)}" marB="${side(2)}" anchor="${anchor}">${edge('lnL', false, r, c)}${edge('lnR', false, r, c + 1)}${edge('lnT', true, r, c)}${edge('lnB', true, r + 1, c)}${fill}</a:tcPr></a:tc>`;
      });
      return `<a:tr h="${Math.max(0, emu(h))}">${tcs.join('')}</a:tr>`;
    })
    .join('');
  const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
  return `<p:graphicFrame><p:nvGraphicFramePr>${name}<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(it.m[4])}" y="${emu(it.m[5])}"/><a:ext cx="${emu(sum(cols))}" cy="${emu(sum(rows))}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${cols.map((c) => `<a:gridCol w="${Math.max(0, emu(c))}"/>`).join('')}</a:tblGrid>${body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function itemXml(raw: Item, outer: Matrix, page: Page, pages: Map<string, Page>, ctx: Ctx): string {
  const it: Item = { ...raw, m: times(outer, raw.m) };
  const id = ++ctx.n + 1;
  const name = (link = '') =>
    `<p:cNvPr id="${id}" name="Google ${id}"${it.alt ? ` descr="${xmlText(it.alt.slice(0, 2000))}"` : ''}>${link}</p:cNvPr>`;
  if (it.children) {
    const inner = it.children.map((c) => itemXml(c, it.m, page, pages, ctx)).filter(Boolean);
    if (inner.length < 2) return inner.join('');
    // A group whose own box is the slide: what is in it is placed on the slide already.
    const box = '<a:off x="0" y="0"/><a:ext cx="9144000" cy="5143500"/>';
    return `<p:grpSp><p:nvGrpSpPr>${name()}<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${box}${box.replace('a:off', 'a:chOff').replace('a:ext', 'a:chExt')}</a:xfrm></p:grpSpPr>${inner.join('')}</p:grpSp>`;
  }
  if (it.table) return tableXml(it, name(), ctx);
  if (it.type === THUMBNAIL) return '';
  const role = num(it.props.get(54));
  // Its number there is not its number here.
  if (role === PLACEHOLDER.slideNumber) return '';
  const above = ancestors(it, page, pages);
  const p: Props = new Map();
  for (const a of [...above].reverse()) for (const [k, v] of a.props) p.set(k, v);
  for (const [k, v] of it.props) p.set(k, v);
  const words = it.words.get('');
  if (role && !words?.text.trim() && !p.get(49)) return '';
  const box = BOXES[SHAPES.get(it.type) ?? ''] ?? 120_000;
  const w = num(p.get(8)) || box;
  const h = num(p.get(9)) || box;
  const xfrm = placed(it.m, w, h);
  const connector = it.type >= 145 && it.type <= 153;
  const boxed = it.type === TEXT_BOX || it.type === PICTURE || it.type === VIDEO;
  const outlined = p.get(18) === 1 || (!p.has(18) && !boxed);
  const ln = outlined ? line('ln', p, ctx, true) : '<a:ln><a:noFill/></a:ln>';
  const link = p.get(72) ? click(p.get(72), ctx) : '';

  const film = str(p.get(58));
  const watch =
    it.type === VIDEO && /^[\w-]{5,100}$/.test(film)
      ? click(
          p.get(57) === 2
            ? `https://drive.google.com/file/d/${film}/view`
            : `https://www.youtube.com/watch?v=${film}`,
          ctx,
        )
      : '';
  const fill = p.get(49) ? pictureFill(p, ctx, 'p:blipFill') : undefined;
  if (fill)
    return `<p:pic><p:nvPicPr>${name(link || watch)}<p:cNvPicPr/><p:nvPr/></p:nvPicPr>${fill}<p:spPr>${xfrm}${geometry({ ...it, props: p }, w, h)}${p.get(18) === 1 ? ln : ''}${shadow(p, ctx)}</p:spPr></p:pic>`;
  // A video whose picture is not to be had: a plain box that opens it.
  if (watch)
    return `<p:sp><p:nvSpPr>${name(watch)}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid('#202124', ctx)}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/>${`<a:r>${runXml('rPr', props([4, '#FFFFFF', 6, 18]), ctx)}<a:t>▶ Video</a:t></a:r>`}</a:p></p:txBody></p:sp>`;
  if (p.get(49) || it.type === PICTURE || it.type === VIDEO) return '';
  if (it.type === WORDART) {
    const look = `<a:rPr lang="en-US" b="${p.get(35) === 1 || num(p.get(156)) >= 600 ? 1 : 0}" i="${p.get(36) === 1 ? 1 : 0}">${ln}${p.get(14) === 0 ? '<a:noFill/>' : solid(p.get(15) ?? [null, 4], ctx, num(p.get(16), 1))}<a:latin typeface="${xmlText(face(p.get(34)) || 'Arial')}"/></a:rPr>`;
    const lines = str(p.get(33)).slice(0, 2000).split('\n');
    return `<p:sp><p:nvSpPr>${name(link)}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr><a:prstTxWarp prst="textPlain"/></a:bodyPr><a:lstStyle/>${lines.map((t) => `<a:p><a:pPr algn="ctr"/><a:r>${look}<a:t>${xmlText(t)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
  }
  const filled =
    p.get(14) === 1 || (!p.has(14) && !boxed && !connector && !CURVES.has(it.type) && !OPEN.has(it.type));
  const spPr = `<p:spPr>${xfrm}${geometry({ ...it, props: p }, w, h)}${filled ? solid(p.get(15) ?? [null, 4], ctx, num(p.get(16), 1)) : '<a:noFill/>'}${ln}${shadow(p, ctx)}</p:spPr>`;
  if (connector)
    return `<p:cxnSp><p:nvCxnSpPr>${name(link)}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>${spPr.replace('<a:noFill/><a:ln', '<a:ln')}</p:cxnSp>`;
  const looks = above.flatMap((a) => a.words.get('') ?? []);
  const body = words
    ? `<p:txBody>${bodyPr(p, true)}<a:lstStyle/>${paragraphs(words, looks, ctx)}</p:txBody>`
    : '';
  return `<p:sp><p:nvSpPr>${name(link)}<p:cNvSpPr${it.type === TEXT_BOX ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>${spPr}${body}</p:sp>`;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function background(page: Page, pages: Map<string, Page>, ctx: Ctx): string | undefined {
  for (const p of [page, ...parents(page, pages)]) {
    if (p.props.get(14) === 0) return undefined;
    if (p.props.get(49)) {
      const fill = pictureFill(p.props, ctx, 'a:blipFill');
      if (fill) return `<p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg>`;
    }
    if (p.props.has(15) && p.props.get(14) !== 0)
      return `<p:bg><p:bgPr>${solid(p.props.get(15), ctx, num(p.props.get(16), 1))}<a:effectLst/></p:bgPr></p:bg>`;
  }
  return undefined;
}

type Copied = { slides: Page[]; pages: Map<string, Page>; size: { w: number; h: number } };

/** What was copied, or undefined when it is not what this reads. */
function readCopy(copy: GoogleCopy): Copied | undefined {
  const d = unwrap(copy.page);
  if (!d) return undefined;
  if (copy.kind === 'boxes') {
    const pages = readPages(commandsOf(d.resolved));
    const page = [...pages.values()].find((p) => p.items.length);
    if (!page) return undefined;
    // The clipboard does not say how large their slide is: 16:9, unless something lies below it.
    const low = page.items.some((i) => !i.children && i.m[5] > 206_000);
    return { slides: [page], pages, size: { w: WIDE, h: low ? 274_320 : 205_740 } };
  }
  const pages = readPages(commandsOf(d.unresolvedCommands), readPages(commandsOf(d.masterCommands)));
  const slides = list(d.contentIds)
    .slice(0, LIMITS.slides)
    .flatMap((id) => pages.get(str(id)) ?? []);
  const [w = 0, h = 0] = nums(d.size);
  if (!slides.length) return undefined;
  return {
    slides,
    pages,
    size: w > 1000 && h > 1000 && w < 2e6 && h < 2e6 ? { w, h } : { w: WIDE, h: 205_740 },
  };
}

/** The pictures the copied slides show, each once. */
export function googlePictures(copy: GoogleCopy): GooglePicture[] {
  const c = readCopy(copy);
  const urls = unwrap(copy.pictures)?.image_urls as Record<string, unknown> | undefined;
  if (!c || !urls || typeof urls !== 'object') return [];
  const ids = new Map<string, string>();
  // The picture of a YouTube video has an address of its own.
  const see = (p: Props) => p.get(49) && ids.set(str(p.get(49)), str(p.get(39)));
  const walk = (items: readonly Item[]) => {
    for (const i of items) {
      see(i.props);
      if (i.children) walk(i.children);
    }
  };
  for (const s of c.slides)
    for (const p of [s, ...parents(s, c.pages)]) {
      see(p.props);
      walk(p.items);
    }
  return [...ids].flatMap(([id, still]) => {
    const at = Object.hasOwn(urls, id) ? str(urls[id]) : '';
    const url = at || (still.startsWith('https://i.ytimg.com/') ? still : '');
    return url ? [{ id, url }] : [];
  });
}

/** Google's id for the picture of copied boxes when they have just one. */
export function onlyPicture(copy: GoogleCopy): string | undefined {
  if (copy.kind !== 'boxes') return undefined;
  const all = (items: readonly Item[]): Item[] => items.flatMap((i) => [i, ...all(i.children ?? [])]);
  const shown = all(readCopy(copy)?.slides[0]?.items ?? []).filter((i) => i.props.get(49));
  const [one, more] = shown;
  // A picture cut to an oval or another shape is a shape with a picture in it. The HTML has it before that cut.
  return one && !more && (one.type === PICTURE || SHAPES.has(one.type)) ? str(one.props.get(49)) : undefined;
}

export type GoogleDeck = { slides: number; lostPictures: number; parts: PptxPart[] };

/** The PowerPoint file of what was copied; `pictures` by Google's id for them. */
export function googleToPptx(
  copy: GoogleCopy,
  pictures: ReadonlyMap<string, GottenPicture>,
): GoogleDeck | undefined {
  const c = readCopy(copy);
  if (!c) return undefined;
  const files = new Map(
    [...pictures].map(([id, x], i): [string, PptxPart] => [
      id,
      { name: `ppt/media/image${i + 1}.${x.ext}`, data: x.data },
    ]),
  );
  const order = new Map(c.slides.map((s, i) => [s.id, i]));
  const lost = { pictures: 0 };
  const cropped = new Set([...pictures].filter(([, x]) => x.cropped).map(([id]) => id));
  const written = new Set<string>();
  const out = c.slides.map((s): PptxPage => {
    const chain = parents(s, c.pages);
    const master = [s, ...chain].at(-1)!;
    const colours = list(list(master.parent.get(0))[1]).map(str);
    const ctx: Ctx = {
      colours: colours.length ? colours : COLOURS,
      pictures: files,
      cropped,
      slides: order,
      rels: [],
      files: new Map(),
      n: 0,
      lost,
    };
    const bg = background(s, c.pages, ctx);
    // The master's own art, the layout's over it, then the slide's; their placeholders are only a pattern.
    const art = chain
      .reverse()
      .flatMap((p) =>
        p.items.filter((i) => !i.props.has(54)).map((i) => itemXml(i, IDENTITY, p, c.pages, ctx)),
      );
    const own = s.items.map((i) => itemXml(i, IDENTITY, s, c.pages, ctx));
    const notes = c.pages
      .get(`${s.id}:notes`)
      ?.items.find((i) => i.props.get(54) === PLACEHOLDER.body)
      ?.words.get('');
    const mine = [...ctx.files.values()].filter((f) => !written.has(f.name));
    for (const f of mine) written.add(f.name);
    return {
      ...(bg ? { background: bg } : {}),
      body: [...art, ...own].join(''),
      rels: ctx.rels,
      files: mine,
      notes: notes ? noteWords(notes) : '',
    };
  });
  return {
    slides: out.length,
    lostPictures: lost.pictures,
    parts: pptxFile('Google Slides', out, { w: emu(c.size.w), h: emu(c.size.h) }),
  };
}
