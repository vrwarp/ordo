/**
 * The drawing of a SmartArt diagram that has none saved (design/27 "SmartArt without a drawing"): the nodes
 * `smartart-model.ts` reads and `smartart-layout.ts` places, written as the `dsp:spTree` PowerPoint would have
 * saved, which `smartart.ts` then reads like any other.
 *
 * - **Look.** A shape takes its style label's `dgm:style` from the quick style part with the colours part's lists
 *   for that label in place of the style's colours; what the author changed on the shape (`dgm:spPr`) is over it.
 *   A style's 3-D is not written: ordo draws 3-D flat in any case.
 * - **Text.** The points a node shows, one level per level of the model, as PowerPoint writes them: 90% lines, 35%
 *   of a line after a paragraph (15% in lists), bullets from the level the layout names, in the preset's text
 *   rectangle and turned back upright when the shape is turned.
 * - **Lines and arrows.** An arrow between two neighbours is a block arrow in the gap; an org chart's lines are
 *   open paths from under a node to the top or side of the next.
 *
 * Bounded and all or nothing: see `smartart-model.ts`. `undefined` means LibreOffice draws the diagram.
 */
import { DEFAULT_FONT } from '@ordo/domain/defaults.ts';
import { PRESET_GEOMS } from '@ordo/renderer/geom/presets.gen.ts';
import { type ColorCtx, readColor } from './color.ts';
import type { SlideCtx } from './context.ts';
import { scriptFallbacks, substituteOf } from './fontmap.ts';
import { lenPx } from './frame.ts';
import { presetText } from './geom.ts';
import type { TextBody } from './ir.ts';
import { advanceOf } from './metrics.ts';
import { Layout, type Margins, param, type Placed, type TextFit } from './smartart-layout.ts';
import { Budget, expand, hasText, parasOf, type PNode, readModel, Unsupported } from './smartart-model.ts';
import { Measure } from './tables.ts';
import { readTextBody } from './text.ts';
import { child, children, num, type XNode } from './xml.ts';

const EMU_MM = 36_000;
const MM_PT = 25.4 / 72;
const EMU_PT = 12_700;
/** A straight line's box is this wide on either side, so that it has one. */
const LINE_PAD = 45_720;

/** The parts of a diagram, parsed. */
export interface DiagramParts {
  data: XNode | undefined;
  layout: XNode | undefined;
  style: XNode | undefined;
  colors: XNode | undefined;
}

const el = (name: string, attrs: Record<string, string | number> = {}, kids: XNode[] = []): XNode => {
  const a = Object.create(null) as Record<string, string>;
  for (const k in attrs) a[k] = String(attrs[k]);
  return { name, attrs: a, children: kids, text: '' };
};

/** Lay a diagram out in a frame of `cx` x `cy` EMU and write its drawing, or undefined (LibreOffice's). */
export function drawDiagram(
  ctx: SlideCtx,
  parts: DiagramParts,
  cx: number,
  cy: number,
): { tree: XNode; spent: number } | { tree?: undefined; why: string; spent: number } {
  const b = new Budget();
  try {
    if (!(cx > 0 && cy > 0 && cx < 1e9 && cy < 1e9)) throw new Unsupported('no size');
    const root = expand(parts.layout, readModel(parts.data), b);
    const texts = new Texts(ctx, b);
    const layout = new Layout(root, texts, b);
    texts.look = new Look(parts, layout.nodes, ctx.color);
    layout.run(cx / EMU_MM, cy / EMU_MM);
    const tree = new Drawing(layout, texts, cx, cy).tree();
    return { tree, spent: b.spent };
  } catch (e) {
    if (e instanceof Unsupported) return { why: e.message, spent: b.spent };
    // A reader of untrusted parts never takes the import down: anything else is a diagram ordo cannot read.
    return { why: 'could not be read', spent: b.spent };
  }
}

// ── Look ────────────────────────────────────────────────────────────────────────────────────────────────

const REFS = {
  'a:lnRef': 'lin',
  'a:fillRef': 'fill',
  'a:effectRef': 'effect',
  'a:fontRef': 'txFill',
} as const;

/** Style labels of the quick style and the colours part. */
class Look {
  private readonly styles = new Map<string, XNode>();
  private readonly colors = new Map<string, XNode>();
  private readonly places = new Map<PNode, number>();
  private readonly counts: ReadonlyMap<string, number>;
  private readonly color: ColorCtx;

  constructor(parts: DiagramParts, nodes: readonly PNode[], color: ColorCtx) {
    this.color = color;
    for (const [part, name, map] of [
      [parts.style, 'dgm:styleDef', this.styles],
      [parts.colors, 'dgm:colorsDef', this.colors],
    ] as const) {
      if (part?.name !== name) throw new Unsupported('no style or colours');
      for (const l of children(part, 'dgm:styleLbl').slice(0, 256))
        if (l.attrs.name && !map.has(l.attrs.name)) map.set(l.attrs.name, l);
    }
    const seen = new Map<string, number>();
    for (const n of nodes) {
      // Only what shows takes a colour, as PowerPoint counts them (`presStyleCnt`).
      if (!n.shape || n.shape.hidden) continue;
      const l = labelOf(n);
      const i = seen.get(l) ?? 0;
      seen.set(l, i + 1);
      this.places.set(n, num(saved(n)?.presStyleIdx) ?? i);
    }
    this.counts = seen;
  }

  /** A node's `p:style`, its colours from the colours part. */
  style(n: PNode): XNode {
    const label = labelOf(n);
    const style = child(this.styles.get(label), 'dgm:style');
    const colors = this.colors.get(label);
    if (!style || !colors) throw new Unsupported('a style label');
    const at = this.places.get(n) ?? 0;
    return el(
      'dsp:style',
      {},
      style.children
        .filter((r) => r.name in REFS)
        .map((r) => {
          const list = child(colors, `dgm:${REFS[r.name as keyof typeof REFS]}ClrLst`);
          const all = (list?.children ?? []).filter((c) => c.name.startsWith('a:'));
          if (!all.length) return r;
          const how = list!.attrs.meth ?? 'span';
          if (all.length > 1 && how === 'span') {
            const count = num(saved(n)?.presStyleCnt) ?? this.counts.get(label) ?? 1;
            const share = count > 1 ? Math.min(1, Math.max(0, at) / (count - 1)) : 0;
            if (all.length > 2 || list!.attrs.hueDir) throw new Unsupported('colours blended over the nodes');
            return { ...r, children: [this.between(all[0]!, all[1]!, share)] };
          }
          if (all.length > 1 && how !== 'repeat') throw new Unsupported('colours blended over the nodes');
          return { ...r, children: [all[Math.max(0, at) % all.length]!] };
        }),
    );
  }

  /**
   * A colour on the way from one to another: the first, moved by a share of the difference of the two in hue (as the
   * numbers are, not the short way round), saturation, luminance and opacity, as PowerPoint writes it in a saved drawing.
   */
  private between(a: XNode, b: XNode, share: number): XNode {
    if (!share) return a;
    const [p, q] = [a, b].map((c) => {
      const v = readColor(c, this.color);
      if (!v) throw new Unsupported('a colour');
      return [...hsl(v), v.a];
    });
    const off = (i: number, unit: number) => Math.round((q![i]! - p![i]!) * share * unit);
    return {
      ...a,
      children: [
        ...a.children,
        el('a:hueOff', { val: off(0, 21_600_000) }),
        el('a:satOff', { val: off(1, 100_000) }),
        el('a:lumOff', { val: off(2, 100_000) }),
        el('a:alphaOff', { val: off(3, 100_000) }),
      ],
    };
  }
}

/** Hue, saturation and luminance, each 0 to 1. */
function hsl(c: { r: number; g: number; b: number }): [number, number, number] {
  const [r, g, b] = [c.r / 255, c.g / 255, c.b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, d / (1 - Math.abs(2 * l - 1)), l];
}

const saved = (n: PNode): Record<string, string> | undefined =>
  n.saved ? child(n.saved.el, 'dgm:prSet')?.attrs : undefined;

function labelOf(n: PNode): string {
  const own = saved(n)?.presStyleLbl ?? n.styleLbl;
  if (own) return own;
  return n.alg === 'conn' ? (n.params.dim === '1D' ? 'parChTrans1D2' : 'sibTrans2D1') : 'node1';
}

// ── Shapes ──────────────────────────────────────────────────────────────────────────────────────────────

interface Geom {
  type: string;
  adj: [string, number][];
}

/** Presets whose adjust values are angles, which a layout gives in degrees. */
const ANGLED = /arc|chord|pie|circular|gear/i;

function geomOf(n: PNode): Geom {
  const s = n.shape;
  if (!s) return { type: 'rect', adj: [] };
  if (s.type === 'conn') return n.alg === 'conn' ? ARROW : { type: 'rect', adj: [] };
  const names = PRESET_GEOMS.get(s.type)?.a;
  if (!names) throw new Unsupported('a shape');
  // Layouts say adjusts of a plain rectangle too, which has none.
  if (!names.length) return { type: s.type, adj: [] };
  if (s.adj.length && ANGLED.test(s.type)) throw new Unsupported('a shape with angles');
  return {
    type: s.type,
    adj: s.adj.map(([i, v]) => {
      const name = names[i - 1];
      if (!name) throw new Unsupported('an adjust value');
      return [name, Math.round(v * 100_000)];
    }),
  };
}

/** PowerPoint's arrow between two nodes. */
const ARROW: Geom = {
  type: 'rightArrow',
  adj: [
    ['adj1', 60_000],
    ['adj2', 50_000],
  ],
};

/** The turn of a node's shape, degrees in [0, 360). */
const turnOf = (n: PNode): number => {
  const v = ((((n.shape?.rot ?? 0) + (num(saved(n)?.custAng) ?? 0) / 60_000) % 360) + 360) % 360;
  if (!Number.isFinite(v)) throw new Unsupported('a turn');
  return v;
};

/** A node's text rectangle in its box of `w` x `h`, as displayed (the shape turned, its text upright). */
function textBox(n: PNode, w: number, h: number): Placed {
  const turn = turnOf(n);
  const g = geomOf(n);
  // PowerPoint's saved drawings give this one its whole box when it is turned half way round.
  if (turn === 180 && g.type === 'homePlate') return { x: 0, y: 0, w, h };
  const side = turn === 90 || turn === 270;
  const [sw, sh] = side ? [h, w] : [w, h];
  const [l, t, r, b] = presetText(g.type, sw * EMU_MM, sh * EMU_MM, g.adj);
  if (turn === 90) return { x: (1 - b) * w, y: l * h, w: (b - t) * w, h: (r - l) * h };
  if (turn === 180) return { x: (1 - r) * w, y: (1 - b) * h, w: (r - l) * w, h: (b - t) * h };
  if (turn === 270) return { x: t * w, y: (1 - r) * h, w: (b - t) * w, h: (r - l) * h };
  return { x: l * w, y: t * h, w: (r - l) * w, h: (b - t) * h };
}

// ── Text ────────────────────────────────────────────────────────────────────────────────────────────────

/** A paragraph of a node: the deck's own, its level from 0, and whether it is text under the node's own. */
interface Line {
  p: XNode;
  level: number;
  under: boolean;
}

/** A word's width, em, by which size it is set in (its own points when the run has them). */
interface Word {
  prim: number;
  sec: number;
  fixed: number;
  under: boolean;
}

interface NodeText {
  lines: Line[];
  chars: number;
  /** Whether any is text under the node's own. */
  list: boolean;
  /** The largest of the runs' own sizes, pt, when every run has one. */
  fixed?: number;
  words?: Word[];
}

const NONE: NodeText = { lines: [], chars: 0, list: false };

class Texts implements TextFit {
  look!: Look;
  private readonly measure: Measure;
  private readonly cache = new Map<PNode, NodeText>();
  private readonly needs = new Map<string, { h: number; words: boolean }>();
  private readonly ctx: SlideCtx;
  private readonly b: Budget;

  constructor(ctx: SlideCtx, b: Budget) {
    this.ctx = ctx;
    this.b = b;
    this.measure = new Measure(ctx.frame, ctx.fontFace);
  }

  of(n: PNode): NodeText {
    let t = this.cache.get(n);
    if (!t) this.cache.set(n, (t = this.read(n)));
    return t;
  }

  private read(n: PNode): NodeText {
    if (n.alg !== 'tx' || !n.shows.length) return NONE;
    if (!n.shows.some(hasText)) return NONE;
    const from = Number(n.params.stBulletLvl ?? 2);
    if (!Number.isInteger(from) || from < 0) throw new Unsupported('a bullet level');
    let top = Number.POSITIVE_INFINITY;
    for (const p of n.shows) top = Math.min(top, p.depth);
    const lines: Line[] = [];
    let chars = 0;
    for (const p of n.shows) {
      const level = p.depth - top;
      const under = from > 0 && level + 1 >= from;
      for (const para of parasOf(p)) {
        lines.push({ p: para, level: Math.min(8, under ? level - from + 2 : level), under });
        chars += 8 + sizeOf(para, this.b);
      }
    }
    let fixed: number | undefined = 0;
    for (const l of lines)
      for (const r of l.p.children) {
        if (r.name !== 'a:r' && r.name !== 'a:fld') continue;
        const sz = num(child(r, 'a:rPr')?.attrs.sz);
        if (sz === undefined) fixed = undefined;
        else if (fixed !== undefined) fixed = Math.max(fixed, sz / 100);
      }
    return { lines, chars, list: lines.some((l) => l.under), ...(fixed ? { fixed } : {}) };
  }

  fixed(n: PNode): number | undefined {
    return this.of(n).fixed;
  }

  /** The node's `a:p`s at its sizes. */
  paras(n: PNode, prim: number, sec: number): XNode[] {
    const t = this.of(n);
    const flush = param(n, 'shpTxLTRAlignCh', 'l', ['l', 'ctr', 'r']);
    const alone = param(n, 'parTxLTRAlign', 'ctr', ['l', 'ctr', 'r']);
    return t.lines.map(({ p, level, under }) => {
      const size = under ? sec : prim;
      const own = child(p, 'a:pPr');
      const has = new Set((own?.children ?? []).map((c) => c.name));
      // A list's step, EMU: PowerPoint's sizes of it (57,150 for each six points).
      const step = 57_150 * Math.max(1, Math.floor((size + 1) / 6));
      const attrs: Record<string, string | number> = {
        marL: under ? step * level : 0,
        lvl: level,
        indent: under ? -step : 0,
        algn: t.list ? flush : alone,
      };
      if (own?.attrs.algn) attrs.algn = own.attrs.algn;
      if (own?.attrs.rtl) attrs.rtl = own.attrs.rtl;
      const spacing = (name: string, pct: number) =>
        has.has(name) ? child(own, name)! : el(name, {}, [el('a:spcPct', { val: pct })]);
      const bullet = own?.children.filter((c) => c.name.startsWith('a:bu')) ?? [];
      const ppr = el('a:pPr', attrs, [
        spacing('a:lnSpc', 90_000),
        spacing('a:spcBef', 0),
        spacing('a:spcAft', under ? 15_000 : 35_000),
        ...(bullet.length ? bullet : [under ? el('a:buChar', { char: '•' }) : el('a:buNone')]),
      ]);
      const sz = Math.round(size * 100);
      const sized = (r: XNode | undefined, name: string): XNode => ({
        name,
        attrs: Object.assign(Object.create(null), { sz: String(sz) }, r?.attrs) as Record<string, string>,
        children: r?.children ?? [],
        text: '',
      });
      const kids: XNode[] = [ppr];
      for (const r of p.children) {
        if (r.name === 'a:r' || r.name === 'a:br' || r.name === 'a:fld')
          kids.push({
            ...r,
            children: [
              sized(child(r, 'a:rPr'), 'a:rPr'),
              ...r.children.filter((c) => c.name !== 'a:rPr' && c.name !== '#text'),
            ],
          });
      }
      kids.push(sized(child(p, 'a:endParaRPr'), 'a:endParaRPr'));
      return el('a:p', {}, kids);
    });
  }

  /** The node's `dsp:txBody`. */
  body(n: PNode, prim: number, sec: number, m: Margins): XNode {
    const t = this.of(n);
    const ins = (pt: number) => Math.round(Math.max(0, pt) * EMU_PT);
    const anchor = t.list
      ? param(n, 'txAnchorVertCh', 't', ['t', 'mid', 'b'])
      : param(n, 'txAnchorVert', 'mid', ['t', 'mid', 'b']);
    const attrs: Record<string, string | number> = {
      spcFirstLastPara: 0,
      vert: 'horz',
      wrap: 'square',
      lIns: ins(m.l),
      tIns: ins(m.t),
      rIns: ins(m.r),
      bIns: ins(m.b),
      numCol: 1,
      spcCol: 1270,
      anchor: anchor === 'mid' ? 'ctr' : anchor,
      anchorCtr: 0,
    };
    param(n, 'txAnchorHorz', 'none', ['none', 'ctr']);
    param(n, 'txAnchorHorzCh', 'none', ['none', 'ctr']);
    const own = child(child(n.shows[0]?.el, 'dgm:t'), 'a:bodyPr');
    for (const k of ['vert', 'lIns', 'tIns', 'rIns', 'bIns', 'anchor', 'anchorCtr'])
      if (own?.attrs[k] !== undefined) attrs[k] = own.attrs[k];
    return el('dsp:txBody', {}, [
      el('a:bodyPr', attrs, [el('a:noAutofit')]),
      el('a:lstStyle'),
      ...this.paras(n, prim, sec),
    ]);
  }

  /** A body as the converter reads it. */
  private readBody(n: PNode, prim: number, sec: number): TextBody {
    const zero = { l: 0, t: 0, r: 0, b: 0 };
    const sp = el('p:sp', {}, [
      { ...this.look.style(n), name: 'p:style' },
      { ...this.body(n, prim, sec, zero), name: 'p:txBody' },
    ]);
    const body = readTextBody(this.ctx, { own: sp, from: 'slide' });
    if (!body) throw new Unsupported('a text');
    this.measure.spaceByFont(body);
    return body;
  }

  need(n: PNode, w: number, h: number, prim: number, sec: number, m: Margins): { h: number; words: boolean } {
    const t = this.of(n);
    if (!t.lines.length) return { h: 0, words: true };
    const key = `${n.index}|${w}|${h}|${prim}|${sec}`;
    const known = this.needs.get(key);
    if (known) return known;
    this.b.text(t.chars);
    const box = textBox(n, w, h);
    const inner = box.w - (m.l + m.r) * MM_PT;
    const px = lenPx(this.ctx.frame, Math.max(1, inner * EMU_MM));
    const body = this.readBody(n, prim, sec);
    const tall = this.measure.height(body, px) / lenPx(this.ctx.frame, EMU_MM);
    const out = {
      h: tall + (m.t + m.b) * MM_PT + (h - box.h),
      words: inner > 0 && this.widest(t, body, prim, sec) * MM_PT <= inner + 1e-6,
    };
    this.needs.set(key, out);
    return out;
  }

  /** The widest word of a text, pt, with its indent. */
  private widest(t: NodeText, body: TextBody, prim: number, sec: number): number {
    if (!t.words) {
      const words: Word[] = [];
      body.paras.forEach((p, i) => {
        const under = t.lines[i]?.under ?? false;
        const runs = (t.lines[i]?.p.children ?? []).filter(
          (r) => r.name === 'a:r' || r.name === 'a:br' || r.name === 'a:fld',
        );
        let w: Word = { prim: 0, sec: 0, fixed: 0, under };
        const done = () => {
          if (w.prim || w.sec || w.fixed) words.push(w);
          w = { prim: 0, sec: 0, fixed: 0, under };
        };
        p.runs.forEach((r, k) => {
          if (r.kind === 'break') {
            done();
            return;
          }
          const s = r.style;
          const own = child(runs[k], 'a:rPr')?.attrs.sz !== undefined;
          const family = s.latin ?? DEFAULT_FONT;
          const sub = substituteOf(family);
          const fallbacks = [...(sub ? [sub] : []), ...scriptFallbacks(r.text, s.lang), DEFAULT_FONT];
          // East Asian text breaks between characters: each is a word.
          for (const part of r.text.split(/(\s+|[⺀-鿿가-힯豈-﫿＀-￯])/)) {
            if (!part) continue;
            const wide = /^[⺀-鿿가-힯豈-﫿＀-￯]$/.test(part);
            if (wide || !part.trim()) done();
            if (!part.trim()) continue;
            const a = advanceOf(
              this.ctx.fontFace,
              part,
              { family, bold: s.bold, italic: s.italic },
              fallbacks,
            );
            if (own) w.fixed += a * s.sizePt;
            else if (under) w.sec += a;
            else w.prim += a;
            if (wide) done();
          }
        });
        done();
      });
      t.words = words;
    }
    let max = 0;
    this.b.step(t.words.length);
    const step = 4.5 * Math.max(1, Math.floor((sec + 1) / 6));
    for (const w of t.words)
      max = Math.max(max, w.prim * prim + w.sec * sec + w.fixed + (w.under ? step : 0));
    return max;
  }
}

/** The characters of a paragraph. */
function sizeOf(p: XNode, b: Budget): number {
  let n = 0;
  const stack = [p];
  while (stack.length) {
    const x = stack.pop()!;
    b.step();
    n += x.text.length;
    for (const c of x.children) stack.push(c);
  }
  return n;
}

// ── Drawing ─────────────────────────────────────────────────────────────────────────────────────────────

/** What an author's change of a shape may hold. */
const CHANGES: ReadonlySet<string> = new Set([
  'a:noFill',
  'a:solidFill',
  'a:gradFill',
  'a:blipFill',
  'a:pattFill',
  'a:ln',
  'a:effectLst',
  'a:scene3d',
  'a:sp3d',
]);
const FILLS = /^a:(no|solid|grad|blip|patt)Fill$/;
/** Changes of a node ordo follows; any other `cust*` leaves the diagram to LibreOffice. */
const FOLLOWED: ReadonlySet<string> = new Set([
  'custT',
  'custAng',
  'custScaleX',
  'custScaleY',
  'custLinFactNeighborX',
  'custLinFactNeighborY',
]);

class Drawing {
  private readonly abs: Placed[] = [];
  private readonly out: { z: number; late: number; sp: XNode }[] = [];
  private count = 0;
  private readonly layout: Layout;
  private readonly texts: Texts;
  private readonly cx: number;
  private readonly cy: number;

  constructor(layout: Layout, texts: Texts, cx: number, cy: number) {
    this.layout = layout;
    this.texts = texts;
    this.cx = cx;
    this.cy = cy;
  }

  tree(): XNode {
    const root = this.layout.nodes[0]!;
    this.spread(root, 0, 0);
    this.visit(root, false);
    // Later in the document is in front, a shape's own order moved by its layout's offset. Stable.
    this.out.sort((a, b) => a.z - b.z || a.late - b.late);
    return el('dsp:spTree', {}, [
      el('dsp:nvGrpSpPr', {}, [el('dsp:cNvPr', { id: 0, name: '' }), el('dsp:cNvGrpSpPr')]),
      el('dsp:grpSpPr'),
      ...this.out.map((o) => o.sp),
    ]);
  }

  /** Every box in the frame's own coordinates, mm, with what the author moved. */
  private spread(n: PNode, x: number, y: number): void {
    const b = this.layout.box[n.index]!;
    const at = { x: x + b.x, y: y + b.y, w: b.w, h: b.h };
    const s = saved(n);
    for (const k in s)
      if (k.startsWith('cust') && !FOLLOWED.has(k)) throw new Unsupported('a change of the author');
    const dx = num(s?.custLinFactNeighborX);
    const dy = num(s?.custLinFactNeighborY);
    if (dx || dy) {
      at.x += ((dx ?? 0) / 100_000) * this.unit(n, 'w', 'custScaleX');
      at.y += ((dy ?? 0) / 100_000) * this.unit(n, 'h', 'custScaleY');
      // PowerPoint keeps a moved shape in the frame.
      at.x = Math.max(0, Math.min(this.cx / EMU_MM - b.w, at.x));
      at.y = Math.max(0, Math.min(this.cy / EMU_MM - b.h, at.y));
    }
    for (const v of [at.x, at.y, at.w, at.h])
      if (!Number.isFinite(v) || Math.abs(v) > 30_000) throw new Unsupported('a place far outside');
    this.abs[n.index] = at;
    for (const k of n.kids) this.spread(k, at.x, at.y);
  }

  /** What an author's shift is a share of: the space to the neighbour along the node's line, else its own size. */
  private unit(n: PNode, side: 'w' | 'h', scale: string): number {
    const up = n.parent;
    const down = up?.params.linDir === 'fromT' || up?.params.linDir === 'fromB';
    if (up?.alg === 'lin' && down === (side === 'h')) {
      const i = up.kids.indexOf(n);
      for (const k of [up.kids[i + 1], up.kids[i - 1]])
        if (k?.alg === 'sp' && this.layout.box[k.index]![side] > 0) return this.layout.box[k.index]![side];
    }
    return this.layout.box[n.index]![side] / ((num(saved(n)?.[scale]) ?? 100_000) / 100_000 || 1);
  }

  private visit(n: PNode, reversed: boolean): void {
    if (n.alg === 'conn') this.connector(n);
    else {
      if (n.shape || this.texts.of(n).lines.length) this.shape(n);
      const back = reversed || n.topFirst;
      for (const k of back ? [...n.kids].reverse() : n.kids) this.visit(k, back);
    }
  }

  private push(n: PNode, sp: XNode): void {
    const off = n.shape?.zOff ?? 0;
    this.out.push({ z: this.count++ + off, late: Math.sign(off), sp });
  }

  private shape(n: PNode): void {
    const at = this.abs[n.index]!;
    const text = this.texts.of(n);
    const hidden = !n.shape || n.shape.hidden;
    if (hidden && !text.lines.length) return;
    if (!(at.w > 0 && at.h > 0)) {
      if (text.lines.length) throw new Unsupported('text in a shape without a size');
      return;
    }
    const turn = turnOf(n);
    const side = turn === 90 || turn === 270;
    const upright = param(n, 'autoTxRot', 'upr', ['upr', 'none', 'grav']) !== 'none';
    if (text.lines.length && turn % 90 !== 0 && upright) throw new Unsupported('text in a turned shape');
    // The box is as displayed: a shape turned on its side is as wide as that is high, and one turned by another angle
    // is as large as still fits, which only a square says.
    const lean =
      turn % 90 === 0
        ? 1
        : Math.abs(Math.cos((turn * Math.PI) / 180)) + Math.abs(Math.sin((turn * Math.PI) / 180));
    if (lean !== 1 && Math.abs(at.w - at.h) > 0.01 * at.w)
      throw new Unsupported('a turned shape that is no square');
    const slim = (v: number) => (v * (1 - 1 / lean)) / 2;
    const own = side
      ? { x: at.x + (at.w - at.h) / 2, y: at.y + (at.h - at.w) / 2, w: at.h, h: at.w }
      : lean !== 1
        ? { x: at.x + slim(at.w), y: at.y + slim(at.h), w: at.w / lean, h: at.h / lean }
        : at;
    const g = geomOf(n);
    const parts: XNode[] = [];
    if (text.lines.length) {
      const { prim, sec } = this.layout.fontsOf(n);
      const r = textBox(n, at.w, at.h);
      const box = { x: at.x + r.x, y: at.y + r.y, w: r.w, h: r.h };
      const tx = side
        ? { x: box.x + (box.w - box.h) / 2, y: box.y + (box.h - box.w) / 2, w: box.h, h: box.w }
        : box;
      parts.push(this.texts.body(n, prim, sec, this.layout.margins(n, prim)));
      // Turned back by as much as the shape is turned: PowerPoint writes the rectangle upright, its turn beside it.
      parts.push(
        el(
          'dsp:txXfrm',
          upright && turn ? { rot: -Math.round(turn * 60_000) } : {},
          offExt(upright && side ? box : tx),
        ),
      );
    }
    this.push(
      n,
      this.sp(
        n,
        hidden,
        el('a:xfrm', turn ? { rot: Math.round(turn * 60_000) } : {}, offExt(own)),
        prst(g),
        parts,
      ),
    );
  }

  /** The style the author gave the shape or the text's own node (a shape style of the gallery), else the diagram's. */
  private styleOf(n: PNode): XNode {
    for (const p of [n.saved, n.shows[0]]) {
      const own = child(child(p?.el, 'dgm:prSet'), 'dgm:style');
      if (own?.children.some((c) => c.name in REFS))
        return el(
          'dsp:style',
          {},
          own.children.filter((c) => c.name in REFS),
        );
    }
    return this.texts.look.style(n);
  }

  private sp(n: PNode, hidden: boolean, xfrm: XNode, geom: XNode, parts: XNode[]): XNode {
    // What the author changed on the shape, over what they changed on the text's own node.
    let look: XNode[] = [];
    for (const p of [n.saved, n.shows[0]])
      for (const c of child(p?.el, 'dgm:spPr')?.children ?? []) {
        if (c.name === '#text') continue;
        if (!CHANGES.has(c.name)) throw new Unsupported('a change of the author');
        const kind = (x: XNode) => (FILLS.test(x.name) ? 'fill' : x.name);
        if (!look.some((x) => kind(x) === kind(c))) look.push(c);
      }
    let style = this.styleOf(n);
    if (hidden) {
      look = [el('a:noFill'), el('a:ln', {}, [el('a:noFill')])];
      style = {
        ...style,
        children: style.children.map((r) =>
          r.name === 'a:effectRef' ? el('a:effectRef', { idx: 0 }, r.children) : r,
        ),
      };
    }
    const order = (c: XNode) => (FILLS.test(c.name) ? 0 : c.name === 'a:ln' ? 1 : 2);
    return el('dsp:sp', {}, [
      el('dsp:nvSpPr', {}, [el('dsp:cNvPr', { id: 0, name: '' }), el('dsp:cNvSpPr')]),
      el('dsp:spPr', {}, [xfrm, geom, ...[...look].sort((a, b) => order(a) - order(b))]),
      style,
      ...parts,
    ]);
  }

  // ── Connectors ──────────────────────────────────────────────────────────────────────────────────────

  private connector(n: PNode): void {
    for (const p of n.shows) if (hasText(p)) throw new Unsupported('text on a connector');
    param(n, 'begSty', 'noArr', ['noArr']);
    if (n.params.dim === '1D') this.line(n);
    else this.arrow(n);
  }

  /** A node by name under another (or it), if there is one. */
  private find(n: PNode, name: string): PNode | undefined {
    const stack = [n];
    while (stack.length) {
      const k = stack.pop()!;
      if (k.name === name) return k;
      for (let i = k.kids.length - 1; i >= 0; i--) stack.push(k.kids[i]!);
    }
    return undefined;
  }

  private arrow(n: PNode): void {
    param(n, 'dim', '2D', ['2D']);
    param(n, 'begPts', 'auto', ['auto']);
    param(n, 'endPts', 'auto', ['auto']);
    param(n, 'connRout', 'stra', ['stra']);
    const flow = n.parent;
    const dir = flow?.params.linDir ?? 'fromL';
    if (flow?.alg !== 'lin' || (dir !== 'fromL' && dir !== 'fromR'))
      throw new Unsupported('an arrow outside a row');
    const beside = flow.kids.filter((k) => k.alg !== 'sp' && (k.alg !== 'conn' || k === n));
    const i = beside.indexOf(n);
    const from = beside[i - 1];
    const to = beside[i + 1];
    if (!from || !to || from.alg === 'conn' || to.alg === 'conn')
      throw new Unsupported('an arrow to nothing');
    const end = (k: PNode, name: string | undefined) => this.abs[((name && this.find(k, name)) || k).index]!;
    const a = end(from, n.params.srcNode);
    const b = end(to, n.params.dstNode);
    const back = dir === 'fromR';
    const gap = back ? a.x - (b.x + b.w) : b.x - (a.x + a.w);
    this.layout.setDistance(n, gap);
    const beg = this.layout.final(n, 'begPad') ?? 0;
    const len = gap - beg - (this.layout.final(n, 'endPad') ?? 0);
    const thick = this.abs[n.index]!.h;
    if (!(len > 0) || !(thick > 0)) return;
    const x = back ? a.x - beg - len : a.x + a.w + beg;
    const at = { x, y: (a.y + a.h / 2 + b.y + b.h / 2) / 2 - thick / 2, w: len, h: thick };
    if (n.shape && !n.shape.hidden)
      this.push(
        n,
        this.sp(n, false, el('a:xfrm', back ? { rot: 10_800_000 } : {}, offExt(at)), prst(geomOf(n)), []),
      );
  }

  private line(n: PNode): void {
    const route = param(n, 'connRout', 'stra', ['stra', 'bend']);
    param(n, 'endSty', 'arr', ['noArr']);
    param(n, 'begPts', 'auto', ['bCtr']);
    const ends = n.params.endPts ?? 'auto';
    if (!['tCtr', 'midL', 'midR', 'midL midR'].includes(ends)) throw new Unsupported('conn endPts');
    const up = n.parent?.parent;
    const kids = n.parent?.kids ?? [];
    const to = kids[kids.indexOf(n) + 1];
    if (up?.alg !== 'hierRoot' || to?.alg !== 'hierRoot') throw new Unsupported('a line outside a hierarchy');
    const head = (h: PNode) => h.kids.find((k) => k.alg !== 'hierChild')!;
    const first = (h: PNode) => (h.alg === 'composite' ? (h.kids.find((k) => k.alg === 'tx') ?? h) : h);
    // Some layouts name a node this branch does not have: the line then starts where it does without a name.
    const end = (h: PNode, name: string | undefined) => (name && this.find(h, name)) || first(h);
    const src = end(head(up), n.params.srcNode);
    const dst = end(head(to), n.params.dstNode);
    const a = this.abs[src.index]!;
    const b = this.abs[dst.index]!;
    const x0 = a.x + a.w / 2;
    const y0 = a.y + a.h;
    let pts: [number, number][];
    if (ends === 'tCtr') {
      const x1 = b.x + b.w / 2;
      const y1 = b.y;
      const bend = n.params.bendPt === 'end' ? this.layout.final(n, 'bendDist') : undefined;
      const y = y1 - (bend && bend > 0 ? bend : (y1 - y0) / 2);
      pts = [
        [x0, y0],
        [x0, y],
        [x1, y],
        [x1, y1],
      ];
      if (route === 'stra' || Math.abs(x1 - x0) < 1e-3)
        pts = [
          [x0, y0],
          [x1, y1],
        ];
    } else {
      const left = ends === 'midL' || (ends !== 'midR' && b.x + b.w / 2 >= x0);
      const x1 = left ? b.x : b.x + b.w;
      const y1 = b.y + b.h / 2;
      pts =
        route === 'stra'
          ? [
              [x0, y0],
              [x1, y1],
            ]
          : [
              [x0, y0],
              [x0, y1],
              [x1, y1],
            ];
    }
    const emu = pts.map(([x, y]) => [Math.round(x * EMU_MM), Math.round(y * EMU_MM)] as const);
    let [l, t, r, bot] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of emu) {
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      bot = Math.max(bot, y);
    }
    if (r === l) [l, r] = [l - LINE_PAD, r + LINE_PAD];
    if (bot === t) [t, bot] = [t - LINE_PAD, bot + LINE_PAD];
    const pt = ([x, y]: readonly [number, number]) => el('a:pt', { x: x - l, y: y - t });
    const geom = el('a:custGeom', {}, [
      el('a:avLst'),
      el('a:gdLst'),
      el('a:ahLst'),
      el('a:cxnLst'),
      el('a:rect', { l: 0, t: 0, r: 0, b: 0 }),
      el('a:pathLst', {}, [
        el('a:path', { w: r - l, h: bot - t, fill: 'none' }, [
          el('a:moveTo', {}, [pt(emu[0]!)]),
          ...emu.slice(1).map((p) => el('a:lnTo', {}, [pt(p)])),
        ]),
      ]),
    ]);
    const xfrm = el('a:xfrm', {}, [el('a:off', { x: l, y: t }), el('a:ext', { cx: r - l, cy: bot - t })]);
    this.push(n, this.sp(n, false, xfrm, geom, []));
  }
}

const offExt = (p: Placed): XNode[] => {
  const x = Math.round(p.x * EMU_MM);
  const y = Math.round(p.y * EMU_MM);
  return [el('a:off', { x, y }), el('a:ext', { cx: Math.round(p.w * EMU_MM), cy: Math.round(p.h * EMU_MM) })];
};

const prst = (g: Geom): XNode =>
  el('a:prstGeom', { prst: g.type }, [
    el(
      'a:avLst',
      {},
      g.adj.map(([name, v]) => el('a:gd', { name, fmla: `val ${v}` })),
    ),
  ]);
