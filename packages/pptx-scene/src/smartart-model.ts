/**
 * SmartArt's data model and layout definition, read into the nodes a layout places (design/27 "SmartArt
 * without a drawing", ECMA-376 21.4). `smartart-layout.ts` places them and `smartart.ts` draws the result.
 *
 * - **Data model** (`dgm:dataModel`): the points and the parent/child connections between them, each child with
 *   the two transitions its connection names. A parent's children are, in order, each child's `parTrans`, the
 *   child and its `sibTrans`; the last child's `sibTrans` is hidden unless `hideLastTrans="0"`.
 * - **Layout definition** (`dgm:layoutDef`): `forEach`, `choose`/`if`/`else`, `presOf`, `varLst`, `alg`, `shape`,
 *   `constrLst` and `ruleLst` of nested `layoutNode`s, walked over the points (`expand`). Nothing looks at a
 *   layout's id.
 * - **Saved presentation points** (`type="pres"`) give what the author changed: the direction and branch style
 *   (`presLayoutVars`), scale and offset (`cust*`), a node's own fill (`spPr`) and its style label. They are
 *   matched to the nodes by name, in order.
 *
 * All or nothing: whatever this reader does not know throws `Unsupported`, and the caller leaves the diagram to
 * LibreOffice. A deck is untrusted: points, nodes, nesting and steps are counted (`DGM_LIMITS`, `Budget`).
 */
import { child, children, num, textOf, type XNode } from './xml.ts';

/** Thrown for anything the reader does not know, or past a bound: the diagram stays with LibreOffice. */
export class Unsupported extends Error {}

export const DGM_LIMITS = {
  /** Points of a data model (all types). */
  points: 5_000,
  /** Nodes a layout definition is expanded into. */
  nodes: 1_500,
  /** Elements of a layout definition visited while expanding it. */
  visits: 60_000,
  /** Nesting of the layout's elements, `forEach ref` followed. */
  depth: 80,
  /** Constraints read, over all nodes. */
  constraints: 60_000,
  /** Steps of the solver and the layout. */
  steps: 2_000_000,
  /** Characters laid out while fitting text. */
  chars: 300_000,
} as const;

/** What a diagram may still cost; every loop over deck data spends from it. */
export class Budget {
  private steps: number = DGM_LIMITS.steps;
  private chars: number = DGM_LIMITS.chars;
  /** Steps spent, a character measured as eight (about what it takes), for the deck's total. */
  get spent(): number {
    return DGM_LIMITS.steps - this.steps + 8 * (DGM_LIMITS.chars - this.chars);
  }
  step(n = 1): void {
    this.steps -= n;
    if (this.steps < 0) throw new Unsupported('too many steps');
  }
  text(n: number): void {
    this.chars -= n;
    if (this.chars < 0) throw new Unsupported('too much text to fit');
  }
}

export type PointType = 'doc' | 'node' | 'asst' | 'parTrans' | 'sibTrans' | 'pres';

export interface Point {
  id: string;
  type: PointType;
  el: XNode;
  parent?: Point;
  /** Child nodes, in order (not the transitions). */
  kids: Point[];
  /** The transitions of the connection to its parent. */
  parTrans?: Point;
  sibTrans?: Point;
  /** The document is 0, its children 1; a transition has its node's. */
  depth: number;
  /** Place in the document (a walk of the tree). */
  order: number;
}

export interface Model {
  doc: Point;
  /** The saved presentation root and the presentation children of a saved point, in order. */
  presRoot?: Point;
  presKids: Map<string, Point[]>;
}

const POINT_TYPES: ReadonlySet<string> = new Set(['doc', 'node', 'asst', 'parTrans', 'sibTrans', 'pres']);

/** Read a data model part, or throw `Unsupported`. */
export function readModel(root: XNode | undefined): Model {
  if (root?.name !== 'dgm:dataModel') throw new Unsupported('no data model');
  const pts = children(child(root, 'dgm:ptLst'), 'dgm:pt');
  const cxns = children(child(root, 'dgm:cxnLst'), 'dgm:cxn');
  if (pts.length > DGM_LIMITS.points || cxns.length > 3 * DGM_LIMITS.points)
    throw new Unsupported('too many points');
  const byId = new Map<string, Point>();
  let doc: Point | undefined;
  for (const el of pts) {
    const id = el.attrs.modelId;
    const type = el.attrs.type ?? 'node';
    if (!id || byId.has(id) || !POINT_TYPES.has(type)) throw new Unsupported('a point ordo does not read');
    const p: Point = { id, type: type as PointType, el, kids: [], depth: 0, order: 0 };
    byId.set(id, p);
    if (type === 'doc') doc ??= p;
  }
  if (!doc) throw new Unsupported('no document point');
  const parents: [number, Point, Point][] = [];
  const presParents: [number, string, Point][] = [];
  let presRoot: Point | undefined;
  for (const c of cxns) {
    const type = c.attrs.type ?? 'parOf';
    const src = byId.get(c.attrs.srcId ?? '');
    const dst = byId.get(c.attrs.destId ?? '');
    if (!src || !dst) throw new Unsupported('a connection to no point');
    const ord = num(c.attrs.srcOrd) ?? 0;
    if (type === 'parOf') {
      if (dst.parent || dst === doc) throw new Unsupported('a point with two parents');
      dst.parent = src;
      const par = c.attrs.parTransId ? byId.get(c.attrs.parTransId) : undefined;
      const sib = c.attrs.sibTransId ? byId.get(c.attrs.sibTransId) : undefined;
      if (par) dst.parTrans = par;
      if (sib) dst.sibTrans = sib;
      parents.push([ord, src, dst]);
    } else if (type === 'presParOf') {
      presParents.push([ord, src.id, dst]);
    } else if (type === 'presOf') {
      if (src === doc) presRoot ??= dst;
    }
  }
  parents.sort((a, b) => a[0] - b[0]);
  for (const [, src, dst] of parents) src.kids.push(dst);
  presParents.sort((a, b) => a[0] - b[0]);
  const presKids = new Map<string, Point[]>();
  for (const [, id, dst] of presParents) {
    const list = presKids.get(id);
    if (list) list.push(dst);
    else presKids.set(id, [dst]);
  }
  // Walk from the document: depths and document order. A cycle of parents is never reached from it.
  let order = 0;
  const stack: Point[] = [doc];
  while (stack.length) {
    const p = stack.pop()!;
    if (p.parent) {
      p.depth = p.parent.depth + 1;
      if (p.parTrans) Object.assign(p.parTrans, { depth: p.depth, order: order++, parent: p.parent });
    }
    p.order = order++;
    if (p.sibTrans) Object.assign(p.sibTrans, { depth: p.depth, order: order++, parent: p.parent });
    for (let i = p.kids.length - 1; i >= 0; i--) stack.push(p.kids[i]!);
  }
  // The root of the saved presentation tree: the pres point of the document without a pres parent.
  if (!presRoot) {
    const held = new Set(presParents.map((x) => x[2]));
    for (const p of byId.values())
      if (p.type === 'pres' && !held.has(p) && child(p.el, 'dgm:prSet')?.attrs.presAssocID === doc.id) {
        presRoot = p;
        break;
      }
  }
  return { doc, presKids, ...(presRoot ? { presRoot } : {}) };
}

/** The paragraphs of a point that show something: none for an untouched placeholder. */
export function parasOf(p: Point): XNode[] {
  const ph = child(p.el, 'dgm:prSet')?.attrs.phldr;
  if (ph === '1' || ph === 'true') return [];
  return children(child(p.el, 'dgm:t'), 'a:p');
}

/** Whether a point's text draws something (a run or field with a visible character). */
export function hasText(p: Point): boolean {
  for (const para of parasOf(p))
    for (const r of para.children)
      if ((r.name === 'a:r' || r.name === 'a:fld') && textOf(child(r, 'a:t')).trim()) return true;
  return false;
}

// ── Axes ────────────────────────────────────────────────────────────────────────────────────────────────

const words = (s: string | undefined, d: string): string[] => {
  const v = (s ?? '').trim().split(/\s+/).filter(Boolean);
  return v.length ? v : [d];
};
const flag = (v: string | undefined, d: boolean) => (v === undefined ? d : v === '1' || v === 'true');

function isType(p: Point, t: string): boolean {
  switch (t) {
    case 'all':
      return true;
    case 'node':
      return p.type === 'node' || p.type === 'asst';
    case 'norm':
    case 'nonAsst':
      return p.type === 'node';
    case 'asst':
    case 'doc':
    case 'parTrans':
    case 'sibTrans':
    case 'pres':
      return p.type === t;
  }
  throw new Unsupported(`point type ${t.slice(0, 20)}`);
}

/** A parent's children with their transitions, the last sibling transition left out when hidden. */
function sequence(p: Point, hideLast: boolean, b: Budget): Point[] {
  const out: Point[] = [];
  b.step(1 + 3 * p.kids.length);
  for (let i = 0; i < p.kids.length; i++) {
    const k = p.kids[i]!;
    if (k.parTrans) out.push(k.parTrans);
    out.push(k);
    if (k.sibTrans && !(hideLast && i === p.kids.length - 1)) out.push(k.sibTrans);
  }
  return out;
}

function descendants(p: Point, hideLast: boolean, b: Budget): Point[] {
  const out: Point[] = [];
  const stack: Point[] = [p];
  while (stack.length) {
    const x = stack.pop()!;
    if (x !== p) out.push(x);
    if (x.type === 'parTrans' || x.type === 'sibTrans') continue;
    const s = sequence(x, hideLast, b);
    for (let i = s.length - 1; i >= 0; i--) stack.push(s[i]!);
  }
  return out;
}

const root = (p: Point): Point => {
  let x = p;
  while (x.parent) x = x.parent;
  return x;
};

/** The points on one axis from a point, in document order. */
function axisOf(p: Point, axis: string, hideLast: boolean, b: Budget): Point[] {
  b.step();
  const isTrans = p.type === 'parTrans' || p.type === 'sibTrans';
  switch (axis) {
    case 'none':
      return [];
    case 'self':
      return [p];
    case 'ch':
      return isTrans ? [] : sequence(p, hideLast, b);
    case 'des':
      return isTrans ? [] : descendants(p, hideLast, b);
    case 'desOrSelf':
      return isTrans ? [p] : [p, ...descendants(p, hideLast, b)];
    case 'par':
      return p.parent ? [p.parent] : [];
    case 'ancst':
    case 'ancstOrSelf': {
      const out: Point[] = [];
      for (let x = axis === 'ancst' ? p.parent : p; x; x = x.parent) out.push(x);
      return out.reverse();
    }
    case 'root':
      return [root(p)];
    case 'followSib':
    case 'precedSib': {
      if (!p.parent) return [];
      const s = sequence(p.parent, hideLast, b);
      const at = s.indexOf(p);
      // A hidden last transition is still a point the axis can start from.
      if (at < 0) return axis === 'precedSib' ? s : [];
      return axis === 'precedSib' ? s.slice(0, at) : s.slice(at + 1);
    }
  }
  throw new Unsupported(`axis ${axis.slice(0, 20)}`);
}

/** The points an iterator's attributes (`axis`, `ptType`, `st`, `cnt`, `step`) select, and its last step's bases. */
function select(p: Point, at: Record<string, string>, b: Budget): { points: Point[]; base: Point } {
  const axes = words(at.axis, 'none');
  const types = words(at.ptType, 'all');
  const st = words(at.st, '1');
  const cnt = words(at.cnt, '0');
  const step = words(at.step, '1');
  const hide = words(at.hideLastTrans, 'true');
  if (axes.length > 8) throw new Unsupported('axes');
  let from: Point[] = [p];
  let base = p;
  for (let i = 0; i < axes.length; i++) {
    const seen = new Set<Point>();
    const next: Point[] = [];
    if (from.length) base = from[0]!;
    const s = num(st[i] ?? '1') ?? 1;
    const c = num(cnt[i] ?? '0') ?? 0;
    const by = num(step[i] ?? '1') ?? 1;
    if (!Number.isInteger(s) || !Number.isInteger(c) || c < 0 || !Number.isInteger(by) || by < 1)
      throw new Unsupported('an iterator ordo does not read');
    for (const x of from) {
      const all = axisOf(x, axes[i]!, flag(hide[i] ?? hide[0], true), b).filter((q) =>
        isType(q, types[i] ?? 'all'),
      );
      b.step(all.length);
      // `st` counts from 1; a negative one from the end (-1 the last).
      const first = s < 0 ? all.length + s : Math.max(0, s - 1);
      for (let k = first, taken = 0; k < all.length && (c === 0 || taken < c); k += by, taken++) {
        const q = all[k];
        if (q && !seen.has(q)) {
          seen.add(q);
          next.push(q);
        }
      }
    }
    from = next;
  }
  return { points: from, base };
}

// ── Layout nodes ────────────────────────────────────────────────────────────────────────────────────────

/** A constraint of a node's `constrLst`, its numbers read. */
export interface Constraint {
  type: string;
  for: 'self' | 'ch' | 'des';
  forName: string;
  ptType: string;
  refType: string;
  refFor: 'self' | 'ch' | 'des';
  refForName: string;
  refPtType: string;
  op: 'none' | 'equ' | 'gte' | 'lte';
  val?: number;
  fact: number;
}

export interface Rule {
  type: string;
  for: 'self' | 'ch' | 'des';
  forName: string;
  ptType: string;
  /** `Infinity` for INF; undefined for NaN (then `fact` counts). */
  val?: number;
}

export interface ShapeDef {
  type: string;
  rot: number;
  hidden: boolean;
  zOff: number;
  adj: [number, number][];
}

/** One presented layout node. */
export interface PNode {
  name: string;
  parent?: PNode;
  kids: PNode[];
  depth: number;
  /** The point the node was made for. */
  at: Point;
  alg: string;
  params: Record<string, string>;
  shape?: ShapeDef;
  /** The points it shows (`presOf`). */
  shows: Point[];
  constraints: Constraint[];
  rules: Rule[];
  vars: Map<string, string>;
  styleLbl?: string;
  /** Children stack from the last to the first (`chOrder="t"`). */
  topFirst: boolean;
  /** Its saved presentation point. */
  saved?: Point;
  /** Order in the document, from 0. */
  index: number;
}

/** Where the walk is: the point, and its place in the nearest `forEach`. */
interface At {
  p: Point;
  pos: number;
  of: number;
}

/** The next saved presentation point of a name, among a node's saved children. */
type Take = (name: string) => Point | undefined;

const VAR_DEFAULTS: Readonly<Record<string, string>> = {
  dir: 'norm',
  hierBranch: 'std',
  orgChart: 'false',
  chMax: '-1',
  chPref: '-1',
  bulletEnabled: 'false',
  animLvl: 'none',
  animOne: 'one',
  resizeHandles: 'rel',
};
const VAR_NAMES = Object.keys(VAR_DEFAULTS);

function readVars(list: XNode | undefined, into: Map<string, string>): void {
  for (const n of VAR_NAMES) {
    const v = child(list, `dgm:${n}`);
    if (v) into.set(n, v.attrs.val ?? VAR_DEFAULTS[n]!);
  }
}

const SCOPES = { self: 'self', ch: 'ch', des: 'des' } as const;
const scope = (v: string | undefined): 'self' | 'ch' | 'des' => {
  const s = SCOPES[(v ?? 'self') as keyof typeof SCOPES];
  if (!s) throw new Unsupported('a constraint scope');
  return s;
};

function readConstraint(c: XNode): Constraint {
  const a = c.attrs;
  const op = a.op ?? 'none';
  if (op !== 'none' && op !== 'equ' && op !== 'gte' && op !== 'lte') throw new Unsupported('a constraint op');
  const val = num(a.val);
  const fact = num(a.fact) ?? 1;
  return {
    type: a.type ?? 'none',
    for: scope(a.for),
    forName: a.forName ?? '',
    ptType: a.ptType ?? 'all',
    refType: a.refType ?? 'none',
    refFor: scope(a.refFor),
    refForName: a.refForName ?? '',
    refPtType: a.refPtType ?? 'all',
    op,
    ...(val !== undefined ? { val } : {}),
    fact,
  };
}

function readRule(r: XNode): Rule {
  const a = r.attrs;
  const v = a.val === 'INF' ? Number.POSITIVE_INFINITY : num(a.val);
  return {
    type: a.type ?? 'none',
    for: scope(a.for),
    forName: a.forName ?? '',
    ptType: a.ptType ?? 'all',
    ...(v !== undefined ? { val: v } : {}),
  };
}

function readShape(s: XNode): ShapeDef | undefined {
  const a = s.attrs;
  if (a['r:blip']) throw new Unsupported('a picture in the layout');
  const type = a.type ?? 'none';
  const adj: [number, number][] = [];
  for (const g of children(child(s, 'dgm:adjLst'), 'dgm:adj')) {
    const i = num(g.attrs.idx);
    const v = num(g.attrs.val);
    if (i === undefined || v === undefined || adj.length >= 8) throw new Unsupported('an adjust value');
    adj.push([i, v]);
  }
  if (type === 'none' || type === '') return undefined;
  return {
    type,
    rot: num(a.rot) ?? 0,
    hidden: flag(a.hideGeom, false),
    zOff: num(a.zOrderOff) ?? 0,
    adj,
  };
}

/** Whether a node or point of the layout is one a constraint's `ptType` names (by the points it shows). */
export function showsType(n: PNode, t: string): boolean {
  if (t === 'all') return true;
  const p = n.shows[0];
  return p !== undefined && isType(p, t);
}

/** Expand a layout definition over a data model, or throw `Unsupported`. */
export function expand(layout: XNode | undefined, m: Model, b: Budget): PNode {
  const def = child(layout, 'dgm:layoutNode');
  if (layout?.name !== 'dgm:layoutDef' || !def) throw new Unsupported('no layout definition');
  const named = new Map<string, XNode>();
  // The definition's named iterators, for `forEach ref` (iterative: a deck can nest them deeply).
  const stack: XNode[] = [def];
  let seen = 0;
  while (stack.length) {
    const x = stack.pop()!;
    if (++seen > DGM_LIMITS.visits) throw new Unsupported('a layout definition too large');
    if (x.name === 'dgm:forEach' && x.attrs.name && !x.attrs.ref && !named.has(x.attrs.name))
      named.set(x.attrs.name, x);
    for (const c of x.children) stack.push(c);
  }

  let visits = 0;
  let nodes = 0;
  let constraints = 0;

  const varOf = (n: PNode | undefined, name: string): string => {
    for (let x = n; x; x = x.parent) {
      b.step();
      const v = x.vars.get(name);
      if (v !== undefined) return v;
    }
    const d = VAR_DEFAULTS[name];
    if (d === undefined) throw new Unsupported('a layout variable');
    return d;
  };

  const holds = (i: XNode, n: PNode, at: At): boolean => {
    const a = i.attrs;
    const op = a.op ?? 'equ';
    const want = a.val ?? '';
    if (a.func === 'var') {
      const v = varOf(n, a.arg ?? '');
      if (op === 'equ') return v === want;
      if (op === 'neq') return v !== want;
      return compare(num(v), op, num(want));
    }
    const { points, base } = select(at.p, a, b);
    let v: number;
    switch (a.func) {
      case 'cnt':
        v = points.length;
        break;
      case 'pos':
        v = at.pos;
        break;
      case 'revPos':
        v = at.of - at.pos + 1;
        break;
      case 'posEven':
        v = at.pos % 2 === 0 ? 1 : 0;
        break;
      case 'posOdd':
        v = at.pos % 2;
        break;
      case 'depth':
        v = points[0]?.depth ?? 0;
        break;
      case 'maxDepth':
        v = 0;
        for (const p of points) v = Math.max(v, p.depth - base.depth);
        break;
      default:
        throw new Unsupported('a function');
    }
    return compare(v, op, num(want));
  };

  /** Read an element's children into node `n`, for point `at`. */
  const walk = (el: XNode, n: PNode, at: At, depth: number, take: Take): void => {
    if (depth > DGM_LIMITS.depth) throw new Unsupported('nested too deeply');
    for (const c of el.children) {
      if (++visits > DGM_LIMITS.visits) throw new Unsupported('too many elements');
      switch (c.name) {
        case 'dgm:choose': {
          let took: XNode | undefined;
          for (const i of c.children) {
            if (i.name === 'dgm:if' ? holds(i, n, at) : i.name === 'dgm:else') {
              took = i;
              break;
            }
          }
          if (took) walk(took, n, at, depth + 1, take);
          break;
        }
        case 'dgm:forEach': {
          const body = c.attrs.ref ? named.get(c.attrs.ref) : c;
          if (!body) throw new Unsupported('an iterator that is not there');
          const { points } = select(at.p, body.attrs, b);
          for (const [i, p] of points.entries())
            walk(body, n, { p, pos: i + 1, of: points.length }, depth + 1, take);
          break;
        }
        case 'dgm:layoutNode':
          n.kids.push(node(c, n, at, depth + 1, take));
          break;
        case 'dgm:alg': {
          n.alg = c.attrs.type ?? '';
          n.params = Object.create(null) as Record<string, string>;
          for (const p of children(c, 'dgm:param')) n.params[p.attrs.type ?? ''] = p.attrs.val ?? '';
          break;
        }
        case 'dgm:shape': {
          const s = readShape(c);
          if (s) n.shape = s;
          else delete n.shape;
          break;
        }
        case 'dgm:presOf':
          n.shows = select(at.p, c.attrs, b).points;
          break;
        case 'dgm:varLst':
          break; // read before the node's children
        case 'dgm:constrLst':
        case 'dgm:ruleLst':
          for (const x of c.children) {
            if (++constraints > DGM_LIMITS.constraints) throw new Unsupported('too many constraints');
            if (x.name === 'dgm:constr') n.constraints.push(readConstraint(x));
            else if (x.name === 'dgm:rule') n.rules.push(readRule(x));
          }
          break;
        case 'dgm:extLst':
        case '#text':
          break;
        default:
          throw new Unsupported(`element ${c.name.slice(0, 30)}`);
      }
    }
  };

  const node = (
    el: XNode,
    parent: PNode | undefined,
    at: At,
    depth: number,
    take: Take | undefined,
  ): PNode => {
    if (++nodes > DGM_LIMITS.nodes) throw new Unsupported('too many layout nodes');
    const n: PNode = {
      name: el.attrs.name ?? '',
      kids: [],
      depth: parent ? parent.depth + 1 : 0,
      at: at.p,
      alg: '',
      params: Object.create(null) as Record<string, string>,
      shows: [],
      constraints: [],
      rules: [],
      vars: new Map(),
      topFirst: el.attrs.chOrder === 't',
      index: nodes - 1,
      ...(parent ? { parent } : {}),
      ...(el.attrs.styleLbl ? { styleLbl: el.attrs.styleLbl } : {}),
    };
    readVars(child(el, 'dgm:varLst'), n.vars);
    // The saved point: the next of the parent's saved children with this name (and for this point).
    if (!parent) {
      if (m.presRoot) n.saved = m.presRoot;
    } else if (take) {
      const p = take(n.name);
      if (p) n.saved = p;
    }
    if (n.saved) readVars(child(child(n.saved.el, 'dgm:prSet'), 'dgm:presLayoutVars'), n.vars);
    // Each saved child is used once, in order: the search goes on after the last one matched.
    const kids = n.saved ? (m.presKids.get(n.saved.id) ?? []) : [];
    let next = 0;
    walk(el, n, at, depth, (name) => {
      for (let i = next; i < kids.length; i++) {
        b.step();
        if (child(kids[i]!.el, 'dgm:prSet')?.attrs.presName !== name) continue;
        next = i + 1;
        return kids[i];
      }
      return undefined;
    });
    return n;
  };
  return node(def, undefined, { p: m.doc, pos: 1, of: 1 }, 0, undefined);
}

function compare(v: number | undefined, op: string, w: number | undefined): boolean {
  if (v === undefined || w === undefined) throw new Unsupported('a comparison');
  switch (op) {
    case 'equ':
      return v === w;
    case 'neq':
      return v !== w;
    case 'gt':
      return v > w;
    case 'lt':
      return v < w;
    case 'gte':
      return v >= w;
    case 'lte':
      return v <= w;
  }
  throw new Unsupported('an operator');
}
