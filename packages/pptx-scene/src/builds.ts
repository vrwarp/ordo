/**
 * What appears, leaves or turns on a slide (`p:timing`'s main sequence), read into ordo's `Slide.build` (design/36).
 *
 * - **Clicks.** Each `clickEffect` opens a click, whatever its effect: a deck asks for as many clicks in ordo as in
 *   PowerPoint. An effect ordo cannot draw (a motion path, a colour change, a pulse) keeps its click and moves
 *   nothing. Only an effect that starts a clip or a sound is left out: a clip has a control of its own.
 * - **What it does** is read from the effect's behaviours first (`p:animEffect filter`, `p:anim` on place or size,
 *   `p:animRot`), as other writers number their presets differently; the preset only says what they do not.
 * - **Where.** `p:spTgt spid`: a shape, a group (every shape in it), a chart or a table; `p:txEl/p:pRg`: some
 *   paragraphs of its text; `p:bg`: the shape without its text.
 * - Triggers (`interactiveSeq`: "on click of") are not read.
 *
 * Bounded by the timing walk's budget and `BUILD_MAX`. Pure.
 */
import type { BuildEffect, SlideObject } from '@ordo/domain';
import { BUILD_MAX } from '@ordo/domain/build.ts';
import { child, num, path, textOf, type XNode } from './xml.ts';

/** An effect as the file has it: its shape by `p:cNvPr id`, its paragraphs by their place in the file. */
export type SceneEffect = Omit<BuildEffect, 'target'> & {
  spid?: number;
  /** First and last paragraph. */
  paras?: [number, number];
  /** Only the shape under the text. */
  bg?: boolean;
};

type Walk = (root: XNode, budget: { left: number }) => Generator<XNode>;

const MAX_MS = 600_000;
const ms = (v: string | undefined): number => {
  const n = num(v);
  return n !== undefined && n > 0 ? Math.min(MAX_MS, Math.round(n)) : 0;
};

/** The delay of a time node's start condition; 0 for "indefinite". */
const delayOf = (ctn: XNode | undefined): number => ms(path(ctn, 'p:stCondLst', 'p:cond')?.attrs.delay);

type Side = 'l' | 'r' | 'u' | 'd';

/** `presetSubtype` of the presets that come from a side. A corner counts as the side it is nearer on a wide slide. */
const SIDES = new Map<number, Side>([
  [8, 'l'],
  [2, 'r'],
  [1, 'u'],
  [4, 'd'],
  [9, 'l'],
  [12, 'l'],
  [3, 'r'],
  [6, 'r'],
]);

/**
 * Where a place away from its own is: off the slide ("0-#ppt_w/2", "1+#ppt_h/2", and Google's "#ppt_x-1"), or a little
 * to one side ("#ppt_y+.1").
 */
function awayFrom(attr: string, value: string | undefined): { side: Side; off: boolean } | undefined {
  const v = (value ?? '').slice(0, 100).replaceAll(' ', '');
  const side = (less: boolean): Side => (attr === 'ppt_x' ? (less ? 'l' : 'r') : less ? 'u' : 'd');
  if (v.startsWith('0-') || v.startsWith('-')) return { side: side(true), off: true };
  if (v.startsWith('1+') || v.startsWith('1.')) return { side: side(false), off: true };
  const by = Number(/^\(?#ppt_[xy]([+-][\d.]+)\)?$/.exec(v)?.[1]);
  return by ? { side: side(by < 0), off: Math.abs(by) >= 0.5 } : undefined;
}

/** A `p:animEffect filter`, e.g. "wipe(left)", as an effect and its side. */
function filterOf(raw: string): Pick<BuildEffect, 'effect' | 'dir'> {
  const f = raw.split(';')[0]!.trim().toLowerCase();
  const name = f.replace(/\(.*/, '');
  const arg = /\(([^)]*)\)/.exec(f)?.[1] ?? '';
  const side: Side | undefined = arg.includes('left')
    ? 'l'
    : arg.includes('right')
      ? 'r'
      : arg.includes('up') || arg.includes('top')
        ? 'u'
        : arg.includes('down') || arg.includes('bottom')
          ? 'd'
          : undefined;
  switch (name) {
    case 'wipe':
    case 'strips':
      return { effect: 'wipe', dir: side ?? 'l' };
    case 'slide':
      return { effect: 'peek', dir: side ?? 'd' };
    case 'barn':
      return { effect: 'split', dir: arg.startsWith('in') ? 'in' : 'out' };
    case 'circle':
    case 'diamond':
    case 'plus':
    case 'box':
    case 'wheel':
    case 'wedge':
      return { effect: 'circle', dir: arg.startsWith('in') ? 'in' : 'out' };
    case 'blinds':
    case 'randombar':
      return { effect: 'blinds', dir: arg.startsWith('v') ? 'l' : 'u' };
    case 'dissolve':
    case 'checkerboard':
      return { effect: 'dissolve' };
    default:
      return { effect: 'fade' };
  }
}

/** What an effect's behaviours do, or undefined when ordo cannot draw it. */
function effectOf(
  e: XNode,
  cls: string,
  budget: { left: number },
  walk: Walk,
): Pick<BuildEffect, 'effect' | 'dir' | 'turnDeg' | 'ms'> | undefined {
  const out = cls === 'exit';
  const subtype = num(e.attrs.presetSubtype) ?? 0;
  let long = 0;
  let filter: string | undefined;
  let side: Side | undefined;
  let near: Side | undefined;
  let moveMs = 0;
  let sizes = false;
  let big = false;
  let turn: number | undefined;
  for (const n of walk(e, budget)) {
    if (n.name === 'p:animRot') turn = (num(n.attrs.by) ?? 0) / 60_000;
    if (n.name === 'p:animScale') sizes = true;
    if (n.name === 'p:animEffect' && n.attrs.filter) filter ??= n.attrs.filter;
    if (n.name === 'p:set' || !n.name.startsWith('p:anim')) continue;
    const b = child(n, 'p:cBhvr');
    const t = child(b, 'p:cTn');
    const dur = ms(t?.attrs.dur);
    long = Math.max(long, dur + delayOf(t));
    const tavs = (child(n, 'p:tavLst')?.children ?? []).filter((c) => c.name === 'p:tav');
    // Where it is while away: the first value of one that comes in, the last of one that leaves.
    const away = path(out ? tavs.at(-1) : tavs[0], 'p:val', 'p:strVal')?.attrs.val;
    for (const a of child(b, 'p:attrNameLst')?.children ?? []) {
      const name = textOf(a).trim();
      if (name === 'ppt_x' || name === 'ppt_y') {
        const s = awayFrom(name, away);
        if (s?.off) {
          side = s.side;
          moveMs = Math.max(moveMs, dur);
        } else if (s) near = s.side;
      } else if (name === 'ppt_w' || name === 'ppt_h') {
        sizes = true;
        if (/^\s*[2-9][\d.]*\s*\*/.test(away ?? '')) big = true;
      }
    }
  }
  if (cls === 'emph')
    return turn
      ? { effect: 'spin', turnDeg: Math.max(-36_000, Math.min(36_000, turn)), ms: long }
      : undefined;
  if (cls === 'path') return undefined;
  if (side) return { effect: 'fly', dir: SIDES.get(subtype) ?? side, ms: moveMs || long };
  if (sizes) return { effect: 'zoom', dir: big ? 'out' : 'in', ms: long };
  if (filter) {
    const f = filterOf(filter);
    // A fade with a short move is PowerPoint's Float (and Ascend, Descend).
    if (near && f.effect === 'fade') return { effect: 'float', dir: near, ms: long };
    return { ...f, ms: long };
  }
  // Only its visibility is set: it is there, or gone.
  return long > 0 ? { effect: 'fade', ms: long } : { effect: 'appear', ms: 0 };
}

/** The shape and paragraphs an effect is on: its first behaviour's. */
function targetOf(
  e: XNode,
  budget: { left: number },
  walk: Walk,
): Pick<SceneEffect, 'spid' | 'paras' | 'bg'> {
  for (const n of walk(e, budget)) {
    if (n.name !== 'p:spTgt') continue;
    const spid = num(n.attrs.spid);
    if (spid === undefined || !Number.isInteger(spid) || spid < 0) return {};
    const r = path(n, 'p:txEl', 'p:pRg');
    const a = num(r?.attrs.st);
    const b = num(r?.attrs.end);
    if (a !== undefined && b !== undefined && a >= 0 && b >= a)
      return { spid, paras: [Math.min(9_999, Math.floor(a)), Math.min(9_999, Math.floor(b))] };
    return child(n, 'p:bg') ? { spid, bg: true } : { spid };
  }
  return {};
}

const CLASSES: ReadonlySet<string> = new Set(['entr', 'exit', 'emph', 'path', 'verb', 'mediacall']);

/** The effects of a slide's main sequence, in playing order. */
export function readBuild(timing: XNode, budget: { left: number }, walk: Walk): SceneEffect[] {
  const out: SceneEffect[] = [];
  let owed = false;
  for (const seq of walk(timing, budget)) {
    if (seq.name !== 'p:cTn' || seq.attrs.nodeType?.trim() !== 'mainSeq') continue;
    for (const e of walk(seq, budget)) {
      if (e.name !== 'p:cTn') continue;
      const type = e.attrs.nodeType?.trim();
      if (type !== 'clickEffect' && type !== 'withEffect' && type !== 'afterEffect') continue;
      const cls = e.attrs.presetClass?.trim() ?? '';
      if (type === 'clickEffect') owed = false;
      if (cls === 'mediacall') {
        // What plays with the clip is still asked for by that click.
        if (type === 'clickEffect') owed = true;
        continue;
      }
      if (out.length >= BUILD_MAX) return out;
      const start = type === 'clickEffect' || owed ? 'click' : type === 'withEffect' ? 'with' : 'after';
      owed = false;
      const what = !cls || CLASSES.has(cls) ? effectOf(e, cls, budget, walk) : undefined;
      const delay = delayOf(e);
      const base = { start, ...(delay ? { delayMs: delay } : {}) } as const;
      if (!what) {
        // Nothing ordo draws: only a click is worth keeping.
        if (start === 'click') out.push({ ...base, effect: 'appear', ms: 0 });
        continue;
      }
      out.push({ ...base, ...what, ...(cls === 'exit' ? { out: true } : {}), ...targetOf(e, budget, walk) });
    }
    break;
  }
  return out;
}

/** The shapes and groups effects are on. */
export const movedShapes = (effects: readonly SceneEffect[]): ReadonlySet<number> =>
  new Set(effects.flatMap((e) => (e.spid === undefined ? [] : [e.spid])));

/** The lines of a text paragraphs `a`..`b` of the file became: a line break within a paragraph makes a line more. */
function linesOf(
  o: Extract<SlideObject, { type: 'text' }>,
  [a, b]: [number, number],
): [number, number] | undefined {
  const lines = o.text.split('\n').length;
  let para = -1;
  let from = -1;
  let to = -1;
  for (let i = 0; i < lines; i++) {
    if (i === 0 || !o.paras?.[i]?.soft) para++;
    if (para < a || para > b) continue;
    if (from < 0) from = i;
    to = i;
  }
  return from < 0 ? undefined : [from, to];
}

/** The effects on the objects the slide's shapes became (`madeOf`: by shape or group id, bottom first). */
export function emitBuild(
  effects: readonly SceneEffect[],
  objects: readonly SlideObject[],
  madeOf: ReadonlyMap<number, readonly string[]>,
): BuildEffect[] | undefined {
  if (!effects.length) return undefined;
  const byId = new Map(objects.map((o) => [o.id, o]));
  const out: BuildEffect[] = [];
  for (const { spid, paras, bg, ...e } of effects) {
    const targets: NonNullable<BuildEffect['target']>[] = [];
    for (const id of spid === undefined ? [] : (madeOf.get(spid) ?? [])) {
      const o = byId.get(id);
      if (!o) continue;
      if (paras) {
        const lines = o.type === 'text' ? linesOf(o, paras) : undefined;
        if (lines) targets.push({ objectId: id, paras: lines });
      } else if (!bg || o.type !== 'text') targets.push({ objectId: id });
    }
    // One shape can have become several objects: they go together.
    targets.forEach((target, i) => {
      if (out.length < BUILD_MAX) out.push({ ...e, ...(i ? { start: 'with' as const } : {}), target });
    });
    if (!targets.length && e.start === 'click' && out.length < BUILD_MAX)
      out.push({ start: 'click', effect: 'appear', ms: 0 });
  }
  // A build that moves nothing is still so many clicks; one without either is none.
  return out.length ? out : undefined;
}
