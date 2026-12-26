/**
 * The layout of a SmartArt diagram ordo places itself (design/27 "SmartArt without a drawing"): sizes, places and
 * font sizes of the nodes `smartart-model.ts` expanded, by ECMA-376 21.4's constraints, rules and algorithms.
 *
 * - **Units.** Lengths are millimetres, font sizes and margins points; a constraint that refers from one to the
 *   other carries the plain number (`h = primFontSz * 0.8`), as PowerPoint's saved drawings show.
 * - **Constraints** (`Solver`). A value set by a nearer node wins over an ancestor's, a later one over an earlier;
 *   one without a number or reference only counts when nothing else sets the value. A reference made by a node sees
 *   what that node and its ancestors set, not what a deeper node changes. `lte`/`gte` bound the value afterwards;
 *   `equ` with a reference binds both ways, `equ` without one makes the nodes it names equal.
 * - **Algorithms.** `lin` places its children in a line and scales what refers to its own size until they fit;
 *   `snake` does so in rows, with the column count that leaves them largest; `composite` places each child by its
 *   own constraints; `hierRoot`/`hierChild` build an org chart from its leaves up; `conn` draws between two placed
 *   nodes. Scales are rounded down as PowerPoint's own are (`scaleFor`).
 * - **Rules.** A font rule lets a font group shrink from its start (65 pt unless set) to the rule's minimum until
 *   every text of the group fits; a `h` rule of INF lets a node grow to its text. A diagram whose font rule is an
 *   ancestor's shrinks until the whole flow fits.
 *
 * Whatever is not known throws `Unsupported` (the diagram stays with LibreOffice), and every loop spends from the
 * diagram's `Budget`.
 */
import {
  type Budget,
  type Constraint,
  type PNode,
  type Rule,
  showsType,
  Unsupported,
} from './smartart-model.ts';

const FONTS: ReadonlySet<string> = new Set(['primFontSz', 'secFontSz']);
const WIDTHS: ReadonlySet<string> = new Set(['w', 'l', 'r', 'ctrX', 'wOff', 'lOff', 'rOff', 'ctrXOff']);
const HEIGHTS: ReadonlySet<string> = new Set(['h', 't', 'b', 'ctrY', 'hOff', 'tOff', 'bOff', 'ctrYOff']);
const OTHERS: ReadonlySet<string> = new Set([
  'sp',
  'sibSp',
  'secSibSp',
  'begPad',
  'endPad',
  'connDist',
  'bendDist',
  'alignOff',
  'lMarg',
  'rMarg',
  'tMarg',
  'bMarg',
]);
const USER = /^user[A-Z]$/;
const known = (t: string) => WIDTHS.has(t) || HEIGHTS.has(t) || OTHERS.has(t) || USER.test(t) || FONTS.has(t);

/** Largest font size, where nothing sets one. */
const START_PT = 65;
/**
 * The least size a font shrinks to for the sake of whole words: PowerPoint's saved drawings hold words of 11 pt and more
 * whole, and break them in nodes where only 5 or 6 pt would.
 */
const WHOLE_WORDS_PT = 8;
const EDGES = new Set(['l', 't', 'r', 'b', 'ctrX', 'ctrY']);
/** How near a flow's scale is looked for, as a share of it, and in how many halvings at most. */
const SCALE_STEP = 0.002;
const SCALE_STEPS = 24;
/** What counts as fitting, mm: rounding, not a tolerance on the look. */
const EPS = 1e-6;

/** A node's box, relative to its parent node, mm. */
export interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a text needs in a node's box; asked by the layout, answered by `smartart-draw.ts`. */
export interface TextFit {
  /** The least height of the node's box, mm, for its text at these sizes, and whether its words fit the width. */
  need(
    n: PNode,
    w: number,
    h: number,
    prim: number,
    sec: number,
    margins: Margins,
  ): { h: number; words: boolean };
  /** The largest size, pt, of a node whose author gave every run one. */
  fixed(n: PNode): number | undefined;
}
export interface Margins {
  l: number;
  t: number;
  r: number;
  b: number;
}

interface Bound {
  c: Constraint;
  by: PNode;
}

interface Group {
  size: number;
  start: number;
  /** The least size a rule lets it shrink to; undefined: no rule. */
  min?: number;
  /** The rule is an ancestor's: the whole flow must fit too. */
  wide: boolean;
  members: { n: PNode; type: string }[];
}

/** The scale of a node's own size in the constraints it makes on others. */
interface Scale {
  w: number;
  h: number;
}

const PARAMS: Readonly<Record<string, ReadonlySet<string>>> = {
  composite: new Set(['ar', 'horzAlign', 'vertAlign']),
  lin: new Set(['linDir', 'nodeHorzAlign', 'nodeVertAlign', 'horzAlign', 'vertAlign']),
  snake: new Set(['grDir', 'flowDir', 'contDir', 'off', 'bkpt', 'horzAlign', 'vertAlign']),
  sp: new Set(),
  tx: new Set([
    'parTxLTRAlign',
    'parTxRTLAlign',
    'shpTxLTRAlignCh',
    'shpTxRTLAlignCh',
    'txAnchorVert',
    'txAnchorVertCh',
    'txAnchorHorz',
    'txAnchorHorzCh',
    'stBulletLvl',
    'autoTxRot',
  ]),
  conn: new Set([
    'connRout',
    'dim',
    'begSty',
    'endSty',
    'begPts',
    'endPts',
    'bendPt',
    'srcNode',
    'dstNode',
    'autoRot',
  ]),
  hierRoot: new Set(['hierAlign']),
  hierChild: new Set(['chAlign', 'linDir', 'secChAlign', 'secLinDir']),
};

export function param(n: PNode, name: string, d: string, allowed: readonly string[]): string {
  const v = n.params[name] ?? d;
  if (!allowed.includes(v)) throw new Unsupported(`${n.alg} ${name}`);
  return v;
}

/** Constraint values over the expanded nodes, for the current scales, font sizes and placed boxes. */
export class Layout {
  readonly nodes: PNode[] = [];
  /** Each node's box, by its index. */
  readonly box: Placed[] = [];
  private readonly values: Map<string, Bound[]>[] = [];
  private readonly bounds: Map<string, Bound[]>[] = [];
  /** Constraints `equ` with a reference, by what they refer to. */
  private readonly links: Map<string, { n: PNode; type: string; fact: number }[]>[] = [];
  private readonly groups = new Map<string, Group>();
  private readonly equalH: (PNode[] | undefined)[] = [];
  private readonly grow = new Set<PNode>();
  private readonly shrinkW = new Map<PNode, Set<PNode>>();
  private readonly scales = new Map<PNode, Scale>();
  /** The size a node was given, seen by its own constraints. */
  private readonly own: ({ w: number; h: number } | undefined)[] = [];
  /** What a flow's content took beyond its size. */
  private readonly content: ({ w: number; h: number } | undefined)[] = [];
  /** The ancestor whose value a node's height is, past the node's own bounds. */
  private readonly setBy: (PNode | undefined)[] = [];
  private readonly grown: number[] = [];
  /** The height each growing node's own text asked for when it was last placed. */
  private readonly tall: number[] = [];
  private memo = new Map<string, number | undefined>();
  private readonly dist = new Map<PNode, number>();
  /** Whether a composite's size is read as its ratio left it, whoever asks. */
  private seen = false;
  private regrow = false;
  /** Flows whose content stays larger than their box. */
  private readonly overflow = new Set<PNode>();
  private busy = 0;

  private readonly root: PNode;
  private readonly text: TextFit;
  private readonly b: Budget;

  constructor(root: PNode, text: TextFit, b: Budget) {
    this.root = root;
    this.text = text;
    this.b = b;
    const stack = [root];
    while (stack.length) {
      const n = stack.pop()!;
      this.nodes[n.index] = n;
      this.values[n.index] = new Map();
      this.bounds[n.index] = new Map();
      this.links[n.index] = new Map();
      this.box[n.index] = { x: 0, y: 0, w: 0, h: 0 };
      const allowed = PARAMS[n.alg];
      if (!allowed) throw new Unsupported(`algorithm ${n.alg.slice(0, 20) || 'none'}`);
      for (const p in n.params) if (!allowed.has(p)) throw new Unsupported(`${n.alg} ${p.slice(0, 20)}`);
      for (const k of n.kids) stack.push(k);
    }
    for (const n of this.nodes) for (const c of n.constraints) this.bind(n, c);
    for (const n of this.nodes) for (const r of n.rules) this.bindRule(n, r);
  }

  // ── Constraints ─────────────────────────────────────────────────────────────────────────────────────

  /** The nodes a constraint or rule of `n` names. */
  private targets(n: PNode, to: Constraint['for'], name: string, ptType: string): PNode[] {
    if (to === 'self') return [n];
    const out: PNode[] = [];
    const take = (k: PNode) => {
      this.b.step();
      if ((!name || k.name === name) && showsType(k, ptType)) out.push(k);
    };
    if (to === 'ch') n.kids.forEach(take);
    else {
      const stack = [...n.kids].reverse();
      while (stack.length) {
        const k = stack.pop()!;
        take(k);
        for (let i = k.kids.length - 1; i >= 0; i--) stack.push(k.kids[i]!);
      }
    }
    return out;
  }

  private readonly refCache = new Map<Constraint, PNode | undefined>();
  /** The first node a constraint refers to. */
  private refOf(b: Bound): PNode | undefined {
    if (b.c.refFor === 'self') return b.by;
    if (this.refCache.has(b.c)) return this.refCache.get(b.c);
    const r = this.targets(b.by, b.c.refFor, b.c.refForName, b.c.refPtType)[0];
    this.refCache.set(b.c, r);
    return r;
  }

  private bind(by: PNode, c: Constraint): void {
    if (c.type === 'none') return;
    if (!known(c.type) || (c.refType !== 'none' && !known(c.refType)))
      throw new Unsupported(`constraint ${c.type.slice(0, 20)}`);
    const to = this.targets(by, c.for, c.forName, c.ptType);
    const at: Bound = { c, by };
    for (const n of to) {
      this.b.step();
      const map = c.op === 'lte' || c.op === 'gte' ? this.bounds[n.index]! : this.values[n.index]!;
      const list = map.get(c.type);
      if (list) list.push(at);
      else map.set(c.type, [at]);
    }
    if (FONTS.has(c.type) ? c.op !== 'equ' && !(c.op === 'none' && c.val !== undefined) : c.op !== 'equ')
      return;
    if (!to.length) return;
    // Nodes one constraint gives a font size share it, with `equ` or without.
    if (FONTS.has(c.type)) {
      const all = to.map((n) => ({ n, type: c.type }));
      if (FONTS.has(c.refType)) {
        const r = this.refOf(at);
        if (r && c.fact === 1 && c.op === 'equ') all.push({ n: r, type: c.refType });
      }
      for (const m of all) this.join(all[0]!, m);
      return;
    }
    if (c.refType !== 'none') {
      const r = this.refOf(at);
      if (!r || c.fact === 0) return;
      const map = this.links[r.index]!;
      const list = map.get(c.refType) ?? [];
      for (const n of to) list.push({ n, type: c.type, fact: c.fact });
      map.set(c.refType, list);
    } else if (c.type === 'h' && to.length > 1) {
      for (const n of to) this.equalH[n.index] = to;
    }
  }

  private bindRule(by: PNode, r: Rule): void {
    const to = this.targets(by, r.for, r.forName, r.ptType);
    if (FONTS.has(r.type)) {
      if (r.val === undefined || !(r.val >= 1)) throw new Unsupported('a font rule');
      for (const n of to) {
        const g = this.group(n, r.type);
        g.min = Math.min(g.min ?? Number.POSITIVE_INFINITY, r.val);
        if (n !== by) g.wide = true;
      }
      return;
    }
    if (r.type === 'h') {
      // A share to grow by first (`fact`) is not followed: PowerPoint's own drawings shrink the font instead.
      if (r.val === undefined) return;
      if (r.val !== Number.POSITIVE_INFINITY) throw new Unsupported('a height rule');
      for (const n of to) this.grow.add(n);
      return;
    }
    if (r.type === 'w') {
      if (r.val === Number.POSITIVE_INFINITY) return; // a flow's width is its content's in any case
      if (r.val !== 0) throw new Unsupported('a width rule');
      const set = this.shrinkW.get(by) ?? new Set();
      for (const n of to) set.add(n);
      this.shrinkW.set(by, set);
      return;
    }
    throw new Unsupported(`rule ${r.type.slice(0, 20)}`);
  }

  // ── Fonts ───────────────────────────────────────────────────────────────────────────────────────────

  private group(n: PNode, type: string): Group {
    const key = `${n.index}|${type}`;
    let g = this.groups.get(key);
    if (!g) {
      g = { size: START_PT, start: START_PT, wide: false, members: [{ n, type }] };
      this.groups.set(key, g);
    }
    return g;
  }

  private join(a: { n: PNode; type: string }, m: { n: PNode; type: string }): void {
    const g = this.group(a.n, a.type);
    const o = this.group(m.n, m.type);
    if (g === o) return;
    this.b.step(o.members.length);
    for (const x of o.members) {
      g.members.push(x);
      this.groups.set(`${x.n.index}|${x.type}`, g);
    }
  }

  /** The value constraint that sets a font: the last with a number or a reference. */
  private fontSetter(n: PNode, type: string): Bound | undefined {
    const list = this.values[n.index]!.get(type);
    if (!list) return undefined;
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i]!.c;
      if (c.val !== undefined || c.refType !== 'none') return list[i];
    }
    return undefined;
  }

  /** A node's font size, pt: its group's, or a share of another's; never past its caps. */
  font(n: PNode, type: string): number {
    const key = `f${n.index}|${type}`;
    const m = this.memo.get(key);
    if (m !== undefined) return m;
    this.b.step();
    if (++this.busy > 200) throw new Unsupported('constraints that never end');
    const own = this.text.fixed(n);
    if (own !== undefined) {
      this.busy--;
      this.memo.set(key, own);
      return own;
    }
    const g = this.group(n, type);
    const s = this.fontSetter(n, type);
    let v = g.size;
    if (s && s.c.refType !== 'none' && !(s.c.op === 'equ' && s.c.fact === 1)) {
      if (!FONTS.has(s.c.refType)) throw new Unsupported('a font size from a length');
      const r = this.refOf(s);
      if (r && !(r === n && s.c.refType === type)) v = this.font(r, s.c.refType) * s.c.fact;
    }
    for (const x of g.members) {
      this.b.step();
      for (const { c, by } of this.bounds[x.n.index]!.get(x.type) ?? []) {
        if (c.op !== 'lte') throw new Unsupported('a font size with a lower bound');
        if (c.refType === 'none') {
          if (c.val) v = Math.min(v, c.val);
          continue;
        }
        if (!FONTS.has(c.refType)) throw new Unsupported('a font size from a length');
        const r = this.refOf({ c, by });
        if (r && this.group(r, c.refType) !== g) v = Math.min(v, this.font(r, c.refType) * c.fact);
      }
    }
    this.busy--;
    this.memo.set(key, v);
    return v;
  }

  /** The sizes of a node's own text and of the text under it. */
  fontsOf(n: PNode): { prim: number; sec: number } {
    const prim = this.font(n, 'primFontSz');
    // Text under a node without a size of its own is drawn at about four fifths of its parent's.
    return {
      prim,
      sec: this.fontSetter(n, 'secFontSz') ? this.font(n, 'secFontSz') : Math.round(prim * 0.78),
    };
  }

  // ── Values ──────────────────────────────────────────────────────────────────────────────────────────

  /** A constraint's number, or undefined when it refers to nothing that has one. */
  private number(b: Bound, target: PNode, type: string, depth = 0): number | undefined {
    const { c, by } = b;
    if (c.refType === 'none') return c.val;
    const r = this.refOf(b);
    if (!r) {
      // Nodes that are not in this diagram still have what the same node says of them.
      if (depth > 20) return undefined;
      this.b.step(by.constraints.length);
      const said = by.constraints.find(
        (x) =>
          x.type === c.refType &&
          x.for === c.refFor &&
          x.forName === c.refForName &&
          x.ptType === c.refPtType &&
          x.op !== 'lte' &&
          x.op !== 'gte',
      );
      const v = said && this.number({ c: said, by }, target, said.type, depth + 1);
      return v === undefined ? undefined : v * c.fact;
    }
    // Where a node stands follows the size its neighbour came out with.
    const depthOf = r !== by && EDGES.has(type) ? Number.POSITIVE_INFINITY : by.depth;
    const v = FONTS.has(c.refType) ? this.font(r, c.refType) : this.value(r, c.refType, depthOf);
    if (v === undefined) return undefined;
    let k = c.fact;
    if (r === by && target !== by) {
      const s = this.scales.get(by);
      const only = this.shrinkW.get(by);
      if (s && (!only || only.has(target))) {
        const along = type === 'w' || type === 'h' ? type : c.refType;
        k *= along === 'w' ? s.w : along === 'h' ? s.h : 1;
      }
    }
    return v * k;
  }

  /** What the constraints of the nodes down to `depth` say about a node; undefined: nothing. */
  value(n: PNode, type: string, depth: number): number | undefined {
    if (type === 'w' || type === 'h') {
      const o = this.own[n.index];
      if (o && (depth >= n.depth || (this.seen && n.alg === 'composite'))) return o[type];
    }
    if (type === 'connDist') return this.dist.get(n);
    const key = `${n.index}|${type}|${depth}`;
    if (this.memo.has(key)) return this.memo.get(key);
    this.b.step();
    if (++this.busy > 200) throw new Unsupported('constraints that never end');
    const list = this.values[n.index]!.get(type) ?? [];
    let v: number | undefined;
    let blank: PNode | undefined;
    let setter: PNode | undefined;
    for (let i = list.length - 1; i >= 0 && v === undefined; i--) {
      this.b.step();
      const { c, by } = list[i]!;
      if (by.depth > depth) continue;
      if (c.refType === 'none' && c.val === undefined) {
        // Any set value counts before one that is only named.
        if (c.op !== 'equ') blank ??= by;
        continue;
      }
      v = this.number(list[i]!, n, type);
      setter = by;
    }
    if (v === undefined && blank) v = 0;
    // A node that does not name the value itself takes an ancestor's as it is, past its own `lte`.
    if (blank === n) setter = undefined;
    if (v !== undefined) v = this.bounded(n, type, depth, v, setter);
    if (type === 'h' && depth === n.depth) this.setBy[n.index] = setter;
    const c = this.content[n.index];
    if (c && (type === 'w' || type === 'h')) v = c[type];
    this.busy--;
    this.memo.set(key, v);
    return v;
  }

  private bounded(n: PNode, type: string, depth: number, v: number, setter?: PNode): number {
    let out = v;
    for (const b of this.bounds[n.index]!.get(type) ?? []) {
      this.b.step();
      if (b.by.depth > depth) continue;
      if (b.c.op === 'lte' && setter && b.by.depth > setter.depth) continue;
      const x = this.number(b, n, type);
      if (x === undefined || (x <= 0 && v >= 0)) continue;
      out = b.c.op === 'lte' ? Math.min(out, x) : Math.max(out, x);
    }
    // `equ` binds both ways: a bound on the other node is one on this.
    for (const l of this.links[n.index]!.get(type) ?? [])
      for (const b of this.bounds[l.n.index]!.get(l.type) ?? []) {
        this.b.step();
        if (b.by.depth > depth || b.c.op !== 'lte') continue;
        const x = this.number(b, l.n, l.type);
        if (x !== undefined && x > 0) out = Math.min(out, x / l.fact);
      }
    return out;
  }

  /** A node's value as finally seen (by itself and everything above it). */
  final(n: PNode, type: string): number | undefined {
    return this.value(n, type, Number.POSITIVE_INFINITY);
  }

  /** A text node's margins, pt: the constraints', else PowerPoint's own shares of the font size. */
  margins(n: PNode, font: number): Margins {
    return {
      l: this.final(n, 'lMarg') ?? 0.56 * font,
      r: this.final(n, 'rMarg') ?? 0.56 * font,
      t: this.final(n, 'tMarg') ?? 0.32 * font,
      b: this.final(n, 'bMarg') ?? 0.32 * font,
    };
  }

  private forget(): void {
    this.memo = new Map();
  }

  // ── Placement ───────────────────────────────────────────────────────────────────────────────────────

  /** Lay the diagram out in a frame of `w` x `h` mm. */
  run(w: number, h: number): void {
    const groups = [...new Set(this.groups.values())];
    for (const g of groups) {
      let start = Number.POSITIVE_INFINITY;
      for (const m of g.members) {
        const c = this.fontSetter(m.n, m.type)?.c;
        if (c?.refType === 'none' && c.val) start = Math.min(start, c.val);
      }
      g.start = g.size = Number.isFinite(start) ? start : START_PT;
    }
    this.whole(w, h);
    // Where no box follows a font, a new size changes nothing but whether the group's texts fit.
    const retry = this.rigid()
      ? (g: Group) => {
          this.forget();
          for (const m of g.members) if (m.n.alg === 'tx') this.placeText(m.n);
        }
      : () => this.whole(w, h);
    for (const g of groups) {
      if (g.min === undefined) continue;
      if (this.fits(g)) continue;
      let lo = Math.min(g.min, g.start);
      g.size = Math.max(lo, Math.min(g.start, WHOLE_WORDS_PT));
      retry(g);
      for (const m of g.members) if (this.short.has(m.n)) this.breaks.add(m.n);
      if (this.breaks.size) {
        g.size = g.start;
        retry(g);
        if (this.fits(g)) continue;
      }
      let hi = Math.ceil(g.start) - 1;
      let set = lo;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi + 1) / 2);
        g.size = mid;
        retry(g);
        if (this.fits(g)) {
          set = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      g.size = set;
      retry(g);
    }
  }

  private rigid(): boolean {
    if (this.grow.size) return false;
    for (const n of this.nodes)
      for (const c of n.constraints)
        if (FONTS.has(c.refType) && !FONTS.has(c.type) && !c.type.endsWith('Marg')) return false;
    return true;
  }

  private readonly short = new Set<PNode>();
  /** Nodes too narrow for their longest word at a small size: PowerPoint breaks it and fits the height alone. */
  private readonly breaks = new Set<PNode>();
  private fits(g: Group): boolean {
    if (g.wide && this.overflow.size) return false;
    for (const m of g.members) {
      this.b.step();
      if (this.short.has(m.n)) return false;
    }
    return true;
  }

  private whole(w: number, h: number): void {
    this.grown.length = 0;
    // Nodes of equal height take the tallest's: again until none grows (one more pass in practice).
    for (let i = 0; i < 4; i++) {
      this.forget();
      this.regrow = false;
      this.overflow.clear();
      this.short.clear();
      this.scales.clear();
      this.content.length = 0;
      this.own.length = 0;
      this.tall.length = 0;
      this.place(this.root, w, h);
      // Taken from where the nodes ended: a width tried on the way makes them taller than they are.
      for (const n of this.nodes) {
        const own = this.tall[n.index];
        const first = this.equalH[n.index]?.[0]?.index;
        if (own === undefined || first === undefined || own <= (this.grown[first] ?? 0) + EPS) continue;
        this.grown[first] = own;
        this.regrow = true;
      }
      if (!this.regrow) break;
    }
    // A diagram its own ratio left smaller than its frame is in the middle of it.
    const at = this.box[this.root.index]!;
    at.x = (w - at.w) / 2;
    at.y = (h - at.h) / 2;
  }

  private cust(n: PNode, name: string): number {
    const v = Number(n.saved?.el.children.find((c) => c.name === 'dgm:prSet')?.attrs[name] ?? 100_000);
    if (!(v > 0 && v <= 10_000_000)) throw new Unsupported('a size of the author');
    return v / 100_000;
  }

  /** Give a node its box in a space of `pw` x `ph`, and place what is in it. */
  private size(n: PNode, pw: number, ph: number): void {
    const depth = n.depth;
    this.own[n.index] = undefined;
    this.content[n.index] = undefined;
    let w = this.value(n, 'w', depth);
    let h = this.value(n, 'h', depth);
    const flow = n.alg === 'lin' || n.alg === 'snake' || n.alg === 'hierRoot' || n.alg === 'hierChild';
    if (w !== undefined) w *= this.cust(n, 'custScaleX');
    if (h !== undefined) h *= this.cust(n, 'custScaleY');
    this.place(n, w ?? pw, h ?? ph, flow && w === undefined, flow && h === undefined);
  }

  private place(n: PNode, w: number, h: number, freeW = false, freeH = false): void {
    this.b.step();
    const at = this.box[n.index]!;
    at.w = w;
    at.h = h;
    this.own[n.index] = { w, h };
    switch (n.alg) {
      case 'tx':
        this.placeText(n);
        for (const k of n.kids) this.size(k, w, h);
        return;
      case 'sp':
      case 'conn':
        for (const k of n.kids) this.size(k, w, h);
        return;
      case 'composite':
        this.placeComposite(n);
        return;
      case 'lin':
        this.placeLine(n, freeW, freeH);
        return;
      case 'snake':
        this.placeSnake(n);
        return;
      case 'hierChild':
        this.placeHierarchy(n);
        return;
    }
    throw new Unsupported(`${n.alg} outside its parent`);
  }

  private placeText(n: PNode): void {
    const at = this.box[n.index]!;
    const { prim, sec } = this.fontsOf(n);
    const need = this.text.need(n, Math.abs(at.w), Math.abs(at.h), prim, sec, this.margins(n, prim));
    const growing = this.grow.has(n) && !n.rules.some((r) => FONTS.has(r.type));
    if (growing) {
      let h = Math.max(at.h, need.h);
      const group = this.equalH[n.index];
      if (group) {
        const first = group[0]!.index;
        this.tall[n.index] = h;
        h = Math.max(h, this.grown[first] ?? 0);
      }
      at.h = this.bounded(n, 'h', n.depth, h, this.setBy[n.index]);
      this.own[n.index] = { w: at.w, h: at.h };
      this.forget();
    }
    if (need.h > at.h + EPS || (!need.words && !this.breaks.has(n))) this.short.add(n);
    else this.short.delete(n);
  }

  private align(n: PNode, name: string, d: string, allowed: readonly string[]): string {
    return param(n, name, d, allowed);
  }

  private placeComposite(n: PNode): void {
    const at = this.box[n.index]!;
    const ar = n.params.ar === undefined ? 0 : Number(n.params.ar);
    if (!(ar >= 0 && ar < 1000)) throw new Unsupported('an aspect ratio');
    const horz = this.align(n, 'horzAlign', 'ctr', ['ctr', 'none']);
    const vert = this.align(n, 'vertAlign', 'mid', ['mid', 'none']);
    let w = at.w;
    let h = at.h;
    if (ar) {
      w = Math.min(w, h * ar);
      h = w / ar;
    }
    this.own[n.index] = { w, h };
    this.forget();
    for (const c of n.kids) this.size(c, w, h);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const c of n.kids) {
      const b = this.box[c.index]!;
      b.x = this.placeOn(c, 'l', 'ctrX', 'r', b.w, 0);
      b.y = this.placeOn(c, 't', 'ctrY', 'b', b.h, 0);
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w);
      y1 = Math.max(y1, b.y + b.h);
    }
    if (!n.kids.length) [x0, y0, x1, y1] = [0, 0, w, h];
    // The box takes what reaches past it, and what is in it is centred.
    if (!n.parent && (x1 - x0 > w * 1.01 || y1 - y0 > h * 1.01))
      throw new Unsupported('a diagram larger than its frame');
    at.w = Math.max(w, x1 - x0);
    at.h = this.grow.has(n) ? y1 - y0 : Math.max(h, y1 - y0);
    const dx = horz === 'none' ? 0 : (at.w - (x1 - x0)) / 2 - x0;
    const dy = vert === 'none' ? 0 : (at.h - (y1 - y0)) / 2 - y0;
    for (const c of n.kids) {
      const b = this.box[c.index]!;
      b.x += dx;
      b.y += dy;
    }
  }

  /** A child's near edge from whichever of its two edges and its centre is set. */
  private placeOn(c: PNode, near: string, mid: string, far: string, size: number, d: number): number {
    const off = (t: string) => this.final(c, `${t}Off`) ?? 0;
    const l = this.final(c, near);
    if (l !== undefined) return l + off(near);
    const m = this.final(c, mid);
    if (m !== undefined) return m + off(mid) - size / 2;
    const r = this.final(c, far);
    if (r !== undefined) return r + off(far) - size;
    return d;
  }

  /**
   * The largest scale `ok` holds for, or 0: halved until the step is within a five hundredth of the scale, the
   * lower end taken, as every scale in PowerPoint's saved drawings comes out.
   */
  private scaleFor(ok: (k: number) => boolean): number {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < SCALE_STEPS && !(lo > 0 && hi - lo <= lo * SCALE_STEP); i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Whether a node's width or height sets anything of what is in it: a flow that sets nothing cannot scale. */
  private readonly sets = new Map<PNode, { w: boolean; h: boolean }>();
  private scalable(n: PNode): { w: boolean; h: boolean } {
    let s = this.sets.get(n);
    if (!s) {
      s = { w: false, h: false };
      for (const c of n.constraints) {
        if (c.for === 'self' || c.refFor !== 'self' || c.op === 'lte' || c.op === 'gte') continue;
        if (c.refType !== 'w' && c.refType !== 'h') continue;
        s[c.type === 'w' || c.type === 'h' ? c.type : c.refType] = true;
      }
      this.sets.set(n, s);
    }
    return s;
  }

  private placeLine(n: PNode, freeW: boolean, freeH: boolean): void {
    const at = this.box[n.index]!;
    const dir = param(n, 'linDir', 'fromL', ['fromL', 'fromR', 'fromT', 'fromB']);
    const across = dir === 'fromT' || dir === 'fromB';
    const nodeH = param(n, 'nodeHorzAlign', 'ctr', ['l', 'ctr', 'r']);
    const nodeV = param(n, 'nodeVertAlign', 'mid', ['t', 'mid', 'b']);
    const horz = param(n, 'horzAlign', 'ctr', ['ctr', 'l', 'r', 'none']);
    const vert = param(n, 'vertAlign', 'mid', ['mid', 't', 'b', 'none']);
    const { w, h } = at;
    const m = across ? 'h' : 'w';
    const c = across ? 'w' : 'h';
    const s: Scale = { w: 1, h: 1 };
    this.scales.set(n, s);
    let main = 0;
    let cross = 0;
    const sizes = () => {
      this.forget();
      main = 0;
      cross = 0;
      // Flows first: what holds one can ask to be as wide as it came out (`gte`).
      for (const k of n.kids) if (k.alg === 'lin') this.size(k, w, h);
      for (const k of n.kids) {
        if (k.alg !== 'lin') this.size(k, w, h);
        const b = this.box[k.index]!;
        main += across ? b.h : b.w;
        // A space without a size across the flow takes none.
        const none = k.alg === 'sp' && this.value(k, c, k.depth - 1) === undefined;
        if (k.alg !== 'conn' && !none) cross = Math.max(cross, across ? b.w : b.h);
      }
    };
    const room = across ? h : w;
    const side = across ? w : h;
    const freeMain = across ? freeH : freeW;
    const freeCross = across ? freeW : freeH;
    sizes();
    const can = this.scalable(n);
    if (can[m] && !freeMain && main > room + EPS) {
      s[m] = this.scaleFor((k) => {
        s[m] = k;
        sizes();
        return main <= room + EPS;
      });
      // A flow whose content does not follow its size keeps it: it is larger than its box.
      if (s[m] === 0) s[m] = 1;
      sizes();
    }
    if ((can[c] || can[m]) && !freeCross && cross > side + EPS) {
      const before = s[c];
      const k = !can[c]
        ? 0
        : this.scaleFor((x) => {
            s[c] = x;
            sizes();
            return cross <= side + EPS;
          });
      s[c] = k || before;
      if (!k && can[m] && ![...this.groups.values()].some((g) => g.wide)) {
        const was = s[m];
        const j = this.scaleFor((x) => {
          s[m] = was * x;
          sizes();
          return cross <= side + EPS;
        });
        s[m] = j ? was * j : was;
      }
      sizes();
    }
    // One inside another that cannot scale is as large as its content, which the outer one then fits.
    const over = (!freeMain && main > room + EPS) || (!freeCross && cross > side + EPS);
    if (over && (can.w || can.h || !n.parent)) this.overflow.add(n);
    else this.overflow.delete(n);
    // A flow's box holds what is in it, and one that sets nothing in it is just that large.
    const tight = !can.w && !can.h && n.parent !== undefined;
    const bw = tight
      ? across
        ? cross
        : main
      : across
        ? Math.max(freeW ? 0 : w, cross)
        : Math.max(freeW ? 0 : w, main);
    const bh = tight
      ? across
        ? main
        : cross
      : across
        ? Math.max(freeH ? 0 : h, main)
        : Math.max(freeH ? 0 : h, cross);
    if (tight || freeW || freeH || bw > w + EPS || bh > h + EPS) {
      this.content[n.index] = { w: bw, h: bh };
      this.forget();
    }
    at.w = bw;
    at.h = bh;
    const spare = (across ? bh : bw) - main;
    const start = across ? vert : horz;
    let p =
      start === 'none' || start === 'l' || start === 't'
        ? 0
        : start === 'r' || start === 'b'
          ? spare
          : spare / 2;
    const back = dir === 'fromR' || dir === 'fromB';
    // The block of nodes is centred across the flow, each node aligned within the block.
    const block = across ? horz : vert;
    const crossRoom = (across ? bw : bh) - cross;
    const c0 =
      block === 'none' || block === 'l' || block === 't'
        ? 0
        : block === 'r' || block === 'b'
          ? crossRoom
          : crossRoom / 2;
    for (const k of n.kids) {
      const b = this.box[k.index]!;
      const len = across ? b.h : b.w;
      const pos = back ? (across ? bh : bw) - p - len : p;
      const free = cross - (across ? b.w : b.h);
      const a = across ? nodeH : nodeV;
      const q = c0 + (a === 'l' || a === 't' ? 0 : a === 'r' || a === 'b' ? free : free / 2);
      b.x = across ? q : pos;
      b.y = across ? pos : q;
      p += len;
    }
  }

  private placeSnake(n: PNode): void {
    const at = this.box[n.index]!;
    const gr = param(n, 'grDir', 'tL', ['tL', 'tR']);
    param(n, 'flowDir', 'row', ['row']);
    param(n, 'contDir', 'sameDir', ['sameDir']);
    param(n, 'bkpt', 'endCnv', ['endCnv']);
    param(n, 'horzAlign', 'ctr', ['ctr']);
    param(n, 'vertAlign', 'mid', ['mid']);
    const off = param(n, 'off', 'off', ['off', 'ctr']);
    const { w, h } = at;
    const s: Scale = { w: 1, h: 1 };
    this.scales.set(n, s);
    // Every other child is the space between two nodes.
    const items = n.kids.filter((k) => k.alg !== 'sp');
    const gaps = n.kids.filter((k) => k.alg === 'sp');
    if (n.kids.some((k) => k.alg === 'conn')) throw new Unsupported('arrows in rows');
    if (!items.length) return;
    let cw = 0;
    let ch = 0;
    let gap = 0;
    let sp = 0;
    const sizes = () => {
      this.forget();
      for (const k of n.kids) this.size(k, w, h);
      cw = Math.max(...items.map((k) => this.box[k.index]!.w));
      ch = Math.max(...items.map((k) => this.box[k.index]!.h));
      gap = gaps.length ? this.box[gaps[0]!.index]!.w : 0;
      sp = this.final(n, 'sp') ?? 0;
    };
    const wide = (cols: number) => cols * cw + (cols - 1) * gap;
    const high = (rows: number) => rows * ch + (rows - 1) * sp;
    let best = { area: -1, cols: 1, scale: 1 };
    const most = Math.min(items.length, 40);
    for (let cols = 1; cols <= most; cols++) {
      const rows = Math.ceil(items.length / cols);
      s.w = s.h = 1;
      sizes();
      if (wide(cols) > w + EPS || high(rows) > h + EPS)
        s.w = this.scaleFor((k) => {
          s.w = s.h = k;
          sizes();
          return wide(cols) <= w + EPS && high(rows) <= h + EPS;
        });
      s.h = s.w;
      if (!s.w) continue;
      sizes();
      if (cw * ch > best.area * (1 + 1e-9)) best = { area: cw * ch, cols, scale: s.w };
    }
    if (best.area < 0) throw new Unsupported('rows that do not fit');
    s.w = s.h = best.scale;
    sizes();
    // The spaces fit by the size the nodes were given; they are drawn by the size a node's own ratio left it.
    this.seen = true;
    this.forget();
    sp = this.final(n, 'sp') ?? 0;
    if (gaps.length) gap = this.value(gaps[0]!, 'w', n.depth) ?? gap;
    this.seen = false;
    this.forget();
    const cols = best.cols;
    const rows = Math.ceil(items.length / cols);
    const top = (h - high(rows)) / 2;
    const left = (w - wide(cols)) / 2;
    items.forEach((k, i) => {
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, items.length - row * cols);
      const from = off === 'ctr' ? (w - wide(inRow)) / 2 : left;
      const col = i % cols;
      const b = this.box[k.index]!;
      const x = from + col * (cw + gap) + (cw - b.w) / 2;
      b.x = gr === 'tR' ? w - x - b.w : x;
      b.y = top + row * (ch + sp) + (ch - b.h) / 2;
    });
  }

  // ── Hierarchies ─────────────────────────────────────────────────────────────────────────────────────

  private placeHierarchy(n: PNode): void {
    const at = this.box[n.index]!;
    const { w, h } = at;
    const s: Scale = { w: 1, h: 1 };
    this.scales.set(n, s);
    let r: Block | undefined;
    const build = () => {
      this.forget();
      r = this.children(n);
      return r.x1 - r.x0 <= w + EPS && r.y1 <= h + EPS;
    };
    if (!build()) {
      const k = this.scaleFor((x) => {
        s.w = s.h = x;
        return build();
      });
      if (!k) throw new Unsupported('a hierarchy that does not fit');
      s.w = s.h = k;
      build();
    }
    const dx = (w - (r!.x1 - r!.x0)) / 2 - r!.x0;
    const dy = (h - r!.y1) / 2;
    for (const k of n.kids) {
      const b = this.box[k.index]!;
      b.x += dx;
      b.y += dy;
    }
    at.w = w;
    at.h = h;
  }

  /** The children of a hierarchy node placed, their boxes relative to it. */
  private children(n: PNode): Block {
    if (n.alg !== 'hierChild') throw new Unsupported('a hierarchy without its children');
    const dir = param(n, 'linDir', 'fromL', ['fromL', 'fromR', 'fromT']);
    const align = param(n, 'chAlign', 't', ['t', 'l', 'r']);
    const second = param(n, 'secLinDir', 'none', ['none', 'fromT']);
    param(n, 'secChAlign', 't', ['t']);
    const at = this.box[n.index]!;
    Object.assign(at, { x: 0, y: 0, w: 0, h: 0 });
    const kids = n.kids.filter((k) => k.alg !== 'conn');
    const out: Block = { boxes: [], x0: 0, x1: 0, y1: 0, first: 0, last: 0, left: 0, right: 0 };
    if (!kids.length) return out;
    const gap = this.final(n, 'sibSp') ?? 0;
    const blocks = kids.map((k) => this.hierarchy(k));
    const put = (i: number, x: number, y: number) => {
      const r = blocks[i]!;
      const b = this.box[kids[i]!.index]!;
      b.x = x;
      b.y = y;
      this.b.step(r.boxes.length);
      for (const q of r.boxes) out.boxes.push({ ...q, x: q.x + x, y: q.y + y });
      out.y1 = Math.max(out.y1, y + r.y1);
    };
    const mid = (i: number) => {
      const r = blocks[i]!;
      return this.box[kids[i]!.index]!.x + (r.left + r.right) / 2;
    };
    if (second === 'fromT') {
      // Two columns on either side of the parent's line, pair by pair.
      let y = 0;
      for (let i = 0; i < kids.length; i += 2) {
        const flip = dir === 'fromR';
        const a = blocks[i]!;
        const b = blocks[i + 1];
        put(i, flip ? gap / 2 - a.x0 : -gap / 2 - a.x1, y);
        if (b) put(i + 1, flip ? -gap / 2 - b.x1 : gap / 2 - b.x0, y);
        y += Math.max(a.y1, b?.y1 ?? 0) + (this.final(n, 'secSibSp') ?? gap);
      }
      out.first = out.last = 0;
    } else if (dir === 'fromT') {
      if (align === 't') throw new Unsupported('a column without a side');
      let y = 0;
      for (let i = 0; i < kids.length; i++) {
        put(i, align === 'l' ? -blocks[i]!.left : -blocks[i]!.right, y);
        y += blocks[i]!.y1 + gap;
      }
      out.first = mid(0);
      out.last = mid(kids.length - 1);
    } else {
      // Side by side, each as near as its boxes allow at every height.
      const order = kids.map((_, i) => i);
      if (dir === 'fromR') order.reverse();
      for (const i of order) {
        let x = 0;
        if (out.boxes.length) {
          x = Number.NEGATIVE_INFINITY;
          for (const q of blocks[i]!.boxes) {
            this.b.step(out.boxes.length);
            for (const o of out.boxes)
              if (o.y < q.y + q.h - EPS && q.y < o.y + o.h - EPS) x = Math.max(x, o.x + o.w + gap - q.x);
          }
        }
        put(i, x, 0);
      }
      out.first = mid(order[0]!);
      out.last = mid(order[order.length - 1]!);
    }
    let [l, r, x0, x1] = [Infinity, -Infinity, Infinity, -Infinity];
    kids.forEach((k, i) => {
      const x = this.box[k.index]!.x;
      l = Math.min(l, x + blocks[i]!.left);
      r = Math.max(r, x + blocks[i]!.right);
    });
    for (const q of out.boxes) {
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x + q.w);
    }
    return Object.assign(out, { x0, x1, left: l, right: r });
  }

  /** A node of a hierarchy with everything under it, relative to it. */
  private hierarchy(n: PNode): Block {
    this.b.step();
    if (n.alg !== 'hierRoot') throw new Unsupported('a hierarchy with something else in it');
    const align = param(n, 'hierAlign', 'tCtrCh', ['tCtrCh', 'tL', 'tR']);
    Object.assign(this.box[n.index]!, { x: 0, y: 0, w: 0, h: 0 });
    const heads = n.kids.filter((k) => k.alg !== 'hierChild');
    const head = heads[0];
    if (heads.length !== 1 || !head || head.alg === 'conn' || head.alg === 'hierRoot')
      throw new Unsupported('a hierarchy node without one head');
    this.size(head, this.box[this.root.index]!.w, this.box[this.root.index]!.h);
    const b = this.box[head.index]!;
    const sp = this.final(n, 'sp') ?? 0;
    const off = (this.final(n, 'alignOff') ?? 0) * b.w;
    const out: Block = {
      boxes: [{ x: 0, y: 0, w: b.w, h: b.h }],
      x0: 0,
      x1: b.w,
      y1: b.h,
      first: 0,
      last: 0,
      left: 0,
      right: b.w,
    };
    b.x = 0;
    b.y = 0;
    let y = b.h;
    const blocks = n.kids.filter((k) => k.alg === 'hierChild');
    // Assistants hang between a node and its children, whatever the order in the definition.
    const helps = (k: PNode) => k.kids.some((x) => x.at.type === 'asst');
    for (const k of [...blocks.filter(helps), ...blocks.filter((x) => !helps(x))]) {
      const r = this.children(k);
      if (!r.boxes.length) continue;
      y += sp;
      const pairs = k.params.secLinDir !== undefined;
      const x = pairs
        ? b.w / 2
        : align === 'tL'
          ? off - r.left
          : align === 'tR'
            ? b.w - off - r.right
            : b.w / 2 - (r.first + r.last) / 2;
      const at = this.box[k.index]!;
      at.x = x;
      at.y = y;
      this.b.step(r.boxes.length);
      for (const q of r.boxes) out.boxes.push({ ...q, x: q.x + x, y: q.y + y });
      out.x0 = Math.min(out.x0, x + r.x0);
      out.x1 = Math.max(out.x1, x + r.x1);
      y += r.y1;
    }
    out.y1 = y;
    return out;
  }

  /** The distance a connector spans, for its `connDist` constraints. */
  setDistance(n: PNode, mm: number): void {
    this.dist.set(n, mm);
    this.forget();
  }
}

/** A placed part of a hierarchy: its boxes, their extent, and its roots' edges and centres. */
interface Block {
  boxes: Placed[];
  x0: number;
  x1: number;
  y1: number;
  first: number;
  last: number;
  left: number;
  right: number;
}
