/**
 * The layouts and themes of a deck's masters, for new slides (design/31 §4.7). A layout is read as a made-up slide on it,
 * whose own shapes are the layout's placeholders with one stand-in character each: the ordinary walk and emit then give
 * its art, its background and the styles its boxes inherit, and `finishLayout` empties the boxes. Nothing here reads or
 * changes a slide of the deck (`index.ts` `convertLayouts` runs it, on a package of its own).
 */
import type { DeckColors, DeckLook, Rgba as OrdoRgba, Slide, SlideObject } from '@ordo/domain';
import { colorContext } from './color.ts';
import type { SlideRef } from './deck.ts';
import { ordo } from './emit-ctx.ts';
import { nvOf, placeholderOf, type PhRef } from './inherit.ts';
import { clean } from './log.ts';
import type { Package, Rel } from './opc.ts';
import { readTheme, SCHEME_COLORS, type Theme } from './theme.ts';
import { child, path, type XNode } from './xml.ts';

/** The most themes and layouts a deck keeps (the domain's `DECK_THEMES_MAX`, `DECK_LAYOUTS_MAX`). */
export const MAX_FILE_THEMES = 20;
export const MAX_FILE_LAYOUTS = 240;
/** Placeholders read of one layout, and the group nesting followed for them. */
const MAX_PLACEHOLDERS = 60;
const MAX_DEPTH = 16;
/** Shape-tree nodes looked at for them. */
const MAX_NODES = 20_000;
/** Longest name kept. */
const NAME_CHARS = 200;

/** What a deck's own new slides keep a number in (`@ordo/domain` `NUMBER_MARK`, `NUMBER_ROLE`; its tests compare them). */
export const NUMBER_TEXT = '#';
export const NUMBER_BOX_ROLE = 'slideNumber';
const STAND_IN = 'x';
/** What PowerPoint and Google Slides store for a slide number on a layout. */
const NUMBER_FIELD = '‹#›';

/** One theme of the file: one slide master of it. */
export interface FileTheme {
  name: string;
  colors: DeckColors;
  look: DeckLook;
}

/** One layout of the file as a slide with empty boxes (`@ordo/domain` `DeckLayout.slide`). */
export interface FileLayout {
  name: string;
  /** Its place in `FileLayouts.themes`. */
  theme: number;
  /** How many of the slides read use it. */
  used: number;
  slide: Slide;
}

/** A layout to read: its made-up slide and where it belongs. */
export interface LayoutPlan {
  ref: SlideRef;
  layout: string;
  master: string;
  used: number;
}

/** The layouts of every master a slide of `refs` uses, and which master each slide has. */
export interface LayoutPlans {
  masters: string[];
  /** In the masters' and the file's order. */
  plans: LayoutPlan[];
  /** [`SlideRef.index`, place in `masters`]. */
  slides: [number, number][];
}

/** The layouts a master lists, in its order; without a list, those it is related to. */
export function layoutsOf(pkg: Package, master: string): string[] {
  const out = new Set<string>();
  const add = (r: Rel | undefined) => {
    if (!r || r.external || out.size >= 2 * MAX_FILE_LAYOUTS) return;
    const part = pkg.find(r.target);
    // A layout belongs to one master; a list that names another's is not followed.
    if (part && pkg.relOfType(part, 'slideMaster')?.target === master) out.add(part);
  };
  let list: XNode | undefined;
  try {
    list = child(pkg.xml(master), 'p:sldLayoutIdLst');
  } catch {
    return [];
  }
  for (const n of list?.children ?? []) {
    const id = n.name === 'p:sldLayoutId' ? n.attrs['r:id'] : undefined;
    if (id) add(pkg.rel(master, id));
  }
  if (!list) for (const r of pkg.rels(master)) if (r.type.endsWith('/slideLayout')) add(r);
  return [...out];
}

/** What to read for the slides `refs`: past a cap, the layouts the slides use come first. */
export function planLayouts(pkg: Package, refs: readonly SlideRef[]): LayoutPlans {
  const masters: string[] = [];
  const slides: [number, number][] = [];
  const used = new Map<string, number>();
  for (const ref of refs) {
    const layout = pkg.relOfType(ref.part, 'slideLayout')?.target;
    const master = layout === undefined ? undefined : pkg.relOfType(layout, 'slideMaster')?.target;
    if (layout === undefined || master === undefined) continue;
    let at = masters.indexOf(master);
    if (at < 0) {
      if (masters.length >= MAX_FILE_THEMES) continue;
      at = masters.push(master) - 1;
    }
    used.set(layout, (used.get(layout) ?? 0) + 1);
    slides.push([ref.index, at]);
  }
  const all: { layout: string; master: string; used: number }[] = [];
  for (const master of masters) {
    const listed = new Set(layoutsOf(pkg, master));
    for (const l of used.keys()) if (pkg.relOfType(l, 'slideMaster')?.target === master) listed.add(l);
    for (const layout of listed) all.push({ layout, master, used: used.get(layout) ?? 0 });
  }
  const kept = new Set(
    all.length <= MAX_FILE_LAYOUTS
      ? all
      : [...all.filter((l) => l.used), ...all.filter((l) => !l.used)].slice(0, MAX_FILE_LAYOUTS),
  );
  const plans = all
    .filter((l) => kept.has(l))
    .map((l, i): LayoutPlan => ({ ...l, ref: { index: i, part: `ordo/layout${i}.xml`, hidden: false } }));
  return { masters, plans, slides };
}

function el(name: string, attrs: Record<string, string> = {}, children: XNode[] = []): XNode {
  return { name, attrs: Object.assign(Object.create(null), attrs), children, text: '' };
}

/** A layout's placeholders in document order, those in its groups too. */
function placeholdersOf(layout: XNode): { ph: PhRef; node: XNode }[] {
  const out: { ph: PhRef; node: XNode }[] = [];
  const tree = path(layout, 'p:cSld', 'p:spTree');
  const stack: [XNode, number][] = tree ? [[tree, 0]] : [];
  for (let seen = 0; stack.length && seen < MAX_NODES && out.length < MAX_PLACEHOLDERS; seen++) {
    const [n, depth] = stack.pop()!;
    const ph = n === tree ? undefined : placeholderOf(n);
    if (ph) {
      if (!child(nvOf(n), 'p:cNvPr')?.attrs.hidden?.match(/^(1|true)$/)) out.push({ ph, node: n });
      continue;
    }
    if ((n !== tree && n.name !== 'p:grpSp') || depth > MAX_DEPTH) continue;
    for (let i = n.children.length - 1; i >= 0; i--) stack.push([n.children[i]!, depth + 1]);
  }
  return out;
}

/** What a placeholder of a layout becomes. */
type PlaceKind = 'text' | 'picture' | 'number';
const PICTURES: ReadonlySet<string> = new Set(['pic', 'clipArt', 'media', 'chart', 'tbl', 'dgm']);
const LEFT_OUT: ReadonlySet<string> = new Set(['dt', 'ftr', 'hdr', 'sldImg']);

function kindOf(type: string): PlaceKind | undefined {
  if (LEFT_OUT.has(type)) return undefined;
  return type === 'sldNum' ? 'number' : PICTURES.has(type) ? 'picture' : 'text';
}

/** The first shape id of the made-up shapes: `finishLayout` knows them by it. */
const FIRST_ID = 1_000_000;

/** A layout's made-up slide and what each of its shapes stands for. */
export function madeUpSlide(layout: XNode, numbers: boolean): { root: XNode; kinds: PlaceKind[] } {
  const kinds: PlaceKind[] = [];
  const shapes: XNode[] = [];
  for (const { ph } of placeholdersOf(layout)) {
    const kind = kindOf(ph.type);
    if (!kind || (kind === 'number' && !numbers)) continue;
    const id = String(FIRST_ID + kinds.length);
    kinds.push(kind);
    const text = { ...el('#text'), text: kind === 'number' ? NUMBER_TEXT : STAND_IN };
    shapes.push(
      el('p:sp', {}, [
        el('p:nvSpPr', {}, [
          el('p:cNvPr', { id, name: '' }),
          el('p:cNvSpPr'),
          el('p:nvPr', {}, [el('p:ph', { type: ph.type, ...(ph.idx !== undefined ? { idx: ph.idx } : {}) })]),
        ]),
        // A picture's place is read as a filled shape with a word in it (an empty box is not drawn): its box and
        // corners are the layout's, the word goes (`finishLayout`).
        el(
          'p:spPr',
          {},
          kind === 'picture' ? [el('a:solidFill', {}, [el('a:srgbClr', { val: '808080' })])] : [],
        ),
        el('p:txBody', {}, [
          el('a:bodyPr'),
          el('a:p', {}, [el('a:r', {}, [el('a:rPr'), el('a:t', {}, [text])])]),
        ]),
      ]),
    );
  }
  const tree = el('p:spTree', {}, [el('p:nvGrpSpPr'), el('p:grpSpPr'), ...shapes]);
  return { root: el('p:sld', {}, [el('p:cSld', {}, [tree])]), kinds };
}

/** `pkg` with the made-up slides of `plans` in it: parts no file names, each related to its layout alone. */
export function withMadeUp(
  pkg: Package,
  plans: readonly LayoutPlan[],
  numbers: ReadonlySet<string>,
): Package {
  const by = new Map(plans.map((p) => [p.ref.part, p]));
  return {
    ...pkg,
    log: pkg.log,
    has: (name) => by.has(name) || pkg.has(name),
    find: (name) => (by.has(name) ? name : pkg.find(name)),
    xml(name, opts) {
      const p = by.get(name);
      if (!p) return pkg.xml(name, opts);
      const layout = pkg.xml(p.layout);
      if (layout?.name !== 'p:sldLayout') throw new Error('not a layout');
      return madeUpSlide(layout, numbers.has(p.master)).root;
    },
    rels: (part) => (by.has(part) ? [] : pkg.rels(part)),
    rel: (part, id) => (by.has(part) ? undefined : pkg.rel(part, id)),
    relOfType(part, type) {
      const p = by.get(part);
      if (!p) return pkg.relOfType(part, type);
      return type === 'slideLayout' ? { id: 'rId1', type, target: p.layout, external: false } : undefined;
    },
  };
}

/** Whether a box of the made-up slide was not drawn: a slide past its object budget goes without the topmost. */
export function lostBoxes(slide: Slide, kinds: readonly PlaceKind[]): boolean {
  const there = new Set(slide.objects.map((o) => o.origin?.shapeId));
  return kinds.some((_, i) => !there.has(FIRST_ID + i));
}

/**
 * The emitted made-up slide as a layout: boxes emptied (their style and first paragraph kept), the shape a filled box
 * stands on drawn as art, picture places in the look's colours (`paintPlaces`), the number a number box.
 */
export function finishLayout(slide: Slide, kinds: readonly PlaceKind[]): Slide {
  const keys = new Set<string>();
  const unique = (ph: string) => {
    let k = ph;
    for (let n = 2; keys.has(k); n++) k = `${ph.slice(0, 36)}-${n}`;
    keys.add(k);
    return k;
  };
  const objects = slide.objects.flatMap((o): SlideObject[] => {
    // A number field in the art itself, not a placeholder: a new slide shows its own number there.
    if (o.type === 'text' && o.origin?.role === 'deco' && o.text.trim() === NUMBER_FIELD) {
      const { runs, ...rest } = o;
      const [run] = runs ?? [];
      return [
        {
          ...rest,
          text: NUMBER_TEXT,
          ...(run ? { runs: [{ ...run, start: 0, end: NUMBER_TEXT.length }] } : {}),
          origin: { src: 'ordo', role: NUMBER_BOX_ROLE },
        },
      ];
    }
    const { ph, shapeId = 0, role } = o.origin ?? {};
    const kind = role === 'bg' || role === 'deco' ? undefined : kinds[shapeId - FIRST_ID];
    if (!kind) return [o];
    if (kind === 'picture') {
      if (o.type !== 'shape') return [];
      const flat = o.shape === 'ellipse' ? 'ellipse' : 'rect';
      return [
        {
          id: o.id,
          type: 'shape',
          shape: flat,
          box: o.box,
          fill: o.fill,
          opacity: 1,
          radius: flat === 'rect' ? (o.radius ?? 0) : 0,
          origin: { src: 'ordo', role: 'picture' },
        },
      ];
    }
    if (o.type !== 'text') return [{ ...o, origin: { src: 'pptx', role: 'deco' } }];
    const { runs: _r, paras, ...rest } = o;
    const first = paras?.[0];
    const one = first ? { paras: [first] } : {};
    if (kind === 'number')
      return [{ ...o, text: NUMBER_TEXT, origin: { src: 'ordo', role: NUMBER_BOX_ROLE } }];
    return [{ ...rest, text: '', ...one, origin: { src: 'ordo', ph: unique(ph ?? 'body') } }];
  });
  return {
    id: slide.id,
    objects,
    ...(slide.backgroundMediaId ? { backgroundMediaId: slide.backgroundMediaId } : {}),
  };
}

/** Empty picture places as the ready-made layouts draw them, in the colour of the theme's text. */
export function paintPlaces(slide: Slide, body: OrdoRgba): Slide {
  return {
    ...slide,
    objects: slide.objects.map((o) =>
      o.type === 'shape' && o.origin?.role === 'picture'
        ? { ...o, stroke: { width: 3, color: { ...body, a: 0.35 } }, fill: { ...body, a: 0.08 } }
        : o,
    ),
  };
}

/** What a layout draws, its ids aside: two of a theme that say the same are one. */
export function layoutKey(slide: Slide): string {
  return JSON.stringify([
    slide.backgroundMediaId,
    slide.objects.map(({ id: _id, origin, ...o }) => [o, origin?.role, origin?.ph]),
  ]);
}

const TYPE_NAMES: Record<string, string> = Object.assign(Object.create(null), {
  title: 'Title slide',
  obj: 'Title and content',
  tx: 'Title and text',
  twoObj: 'Two contents',
  titleOnly: 'Title only',
  secHead: 'Section header',
  blank: 'Blank',
  picTx: 'Picture with caption',
});

/** A layout's name in the file; without one, what kind it is, else its number `n`. */
export function layoutName(layout: XNode | undefined, n: number): string {
  const own = clean(child(layout, 'p:cSld')?.attrs.name ?? '', NAME_CHARS);
  return own || TYPE_NAMES[layout?.attrs.type ?? ''] || `Layout ${n}`;
}

const whole = (c: OrdoRgba): OrdoRgba => ({
  r: Math.round(c.r),
  g: Math.round(c.g),
  b: Math.round(c.b),
  a: c.a,
});

function usual<T>(list: readonly T[]): T | undefined {
  const n = new Map<string, [T, number]>();
  for (const v of list) {
    const k = JSON.stringify(v);
    const had = n.get(k);
    if (had) had[1]++;
    else n.set(k, [v, 1]);
  }
  return [...n.values()].reduce<[T, number] | undefined>(
    (a, b) => (a && a[1] >= b[1] ? a : b),
    undefined,
  )?.[0];
}

const isTitleKey = (ph: string) => /^(title|ctrTitle)/.test(ph);

/**
 * A master's theme: the file's names and colours, and the look its layouts' own boxes have (their usual font and colour,
 * so an editor that changes the look finds them by it); what no layout says is the theme's, mapped by the master.
 */
export function fileTheme(
  master: XNode | undefined,
  themeRoot: XNode | undefined,
  layouts: readonly Slide[],
  n: number,
): FileTheme {
  const theme: Theme = readTheme(themeRoot);
  const color = colorContext(theme, child(master, 'p:clrMap'));
  const scheme = (name: string) => whole(ordo(theme.colors.get(name as (typeof SCHEME_COLORS)[number])!));
  const mapped = (name: string, or: string) => scheme(color.map.get(name) ?? or);
  const texts = layouts.flatMap((s) =>
    s.objects.flatMap((o) =>
      o.type === 'text' && o.origin?.ph ? [{ ph: o.origin.ph, style: o.style }] : [],
    ),
  );
  const titles = texts.filter((t) => isTitleKey(t.ph));
  const bodies = texts.filter((t) => !isTitleKey(t.ph));
  const backs = layouts.flatMap((s) => {
    const under = s.objects.filter((o) => o.origin?.role === 'bg');
    const [bg] = under;
    return under.length === 1 && bg?.type === 'shape' && bg.fill ? [bg.fill] : [];
  });
  const text = mapped('tx1', 'dk1');
  return {
    name: clean(themeRoot?.attrs.name ?? '', NAME_CHARS) || `Theme ${n}`,
    colors: Object.fromEntries(SCHEME_COLORS.map((c) => [c, scheme(c)])) as DeckColors,
    look: {
      titleFont: (usual(titles.map((t) => t.style.fontFamily)) ?? theme.major.latin).slice(0, NAME_CHARS),
      bodyFont: (usual(bodies.map((t) => t.style.fontFamily)) ?? theme.minor.latin).slice(0, NAME_CHARS),
      title: usual(titles.map((t) => whole(t.style.color))) ?? text,
      body: usual(bodies.map((t) => whole(t.style.color))) ?? text,
      background: usual(backs.map(whole)) ?? mapped('bg1', 'lt1'),
    },
  };
}
