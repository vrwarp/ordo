import {
  type BuildEffect,
  type BuildEffectName,
  buildOf,
  buildTimeline,
  BUILD_MAX,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { FROM, OPEN, type SideChoice, STRIPS } from '../../../lib/transitions.ts';
import { pairOf } from './shapeText.ts';

/*
 * What moves on a slide and how it comes in (design/36), as the Motion panel edits it. A row of the panel is one
 * thing with one effect; a text that comes in one paragraph at a time is one row of several effects.
 */

/** One row: effects `from` to `to` of the slide's build. */
export type MotionRow = {
  from: number;
  to: number;
  effect: BuildEffect;
  /** The object, unless the file named one ordo has not. */
  object?: SlideObject;
  byPara: boolean;
  /** A shape's, its words coming in with it: the rest of the row follows its first effect. */
  words?: boolean;
  /** When it plays: '3', '1–4', 'with', 'after'. */
  when: string;
};

const alike = (a: BuildEffect, b: BuildEffect): boolean =>
  a.effect === b.effect && a.dir === b.dir && !a.out === !b.out && a.ms === b.ms && a.turnDeg === b.turnDeg;

export function motionRows(slide: Slide): MotionRow[] {
  const build = buildOf(slide);
  const steps = buildTimeline(slide).effects.map((t) => t.step);
  const rows: MotionRow[] = [];
  for (let i = 0; i < build.length; i++) {
    const e = build[i]!;
    const from = i;
    if (e.target?.paras)
      while (i + 1 < build.length) {
        const n = build[i + 1]!;
        const p = build[i]!.target!.paras!;
        const q = n.target?.objectId === e.target.objectId ? n.target.paras : undefined;
        if (!q || q[0] <= p[1] || !alike(e, n)) break;
        // One click each, or all by themselves: not a click in the middle of a run that needs none.
        if (i > from && n.start !== build[from + 1]!.start) break;
        i++;
      }
    // A shape and its words, side by side, are one thing that moves.
    const pair = e.target?.paras ? undefined : pairOf(slide.objects, e.target?.objectId);
    const mate = build[i + 1];
    const words =
      !!pair &&
      mate?.start === 'with' &&
      !mate.target?.paras &&
      !(mate.delayMs ?? 0) === !(e.delayMs ?? 0) &&
      mate.target?.objectId !== e.target?.objectId &&
      pairOf(slide.objects, mate.target?.objectId) === pair &&
      alike(e, mate);
    if (words) i++;
    const a = steps[from]!;
    const b = steps[i]!;
    rows.push({
      from,
      to: i,
      effect: e,
      object: words ? pair.shape : slide.objects.find((o) => o.id === e.target?.objectId),
      byPara: !!e.target?.paras,
      ...(words ? { words } : {}),
      when:
        e.start !== 'click' && a === b
          ? e.start === 'with'
            ? 'with'
            : 'after'
          : a === b
            ? `${a}`
            : `${a}–${b}`,
    });
  }
  return rows;
}

const withBuild = (s: Slide, build: BuildEffect[]): Slide => {
  if (build.length) return { ...s, build: build.slice(0, BUILD_MAX) };
  const { build: _b, ...rest } = s;
  return rest;
};

/** Effects `row` holds, changed by `fn`. */
function onRow(s: Slide, row: MotionRow, fn: (own: BuildEffect[]) => BuildEffect[]): Slide {
  const build = [...(s.build ?? [])];
  build.splice(row.from, row.to - row.from + 1, ...fn(build.slice(row.from, row.to + 1)));
  return withBuild(s, build);
}

/** Paragraphs of a text, soft lines with the one they continue; empty ones left out. */
export function paragraphs(o: SlideObject | undefined): [number, number][] {
  if (o?.type !== 'text') return [];
  const lines = o.text.split('\n');
  const out: [number, number][] = [];
  lines.forEach((_, i) => {
    if (i > 0 && o.paras?.[i]?.soft && out.length) out[out.length - 1]![1] = i;
    else out.push([i, i]);
  });
  return out.filter(([a, b]) => lines.slice(a, b + 1).some((l) => l.trim()));
}

/** Give a row another effect, time or side. */
export const patchRow = (s: Slide, row: MotionRow, patch: Partial<BuildEffect>): Slide =>
  onRow(s, row, (own) =>
    own.map((e, i) => {
      const next = { ...e, ...patch, ...(row.words && i ? { start: 'with' as const } : {}) };
      for (const k of ['dir', 'out', 'turnDeg', 'delayMs'] as const)
        if (next[k] === undefined) delete next[k];
      return next;
    }),
  );

export const setRowByPara = (s: Slide, row: MotionRow, on: boolean): Slide =>
  onRow(s, row, (own) => {
    const e = own[0]!;
    if (!e.target) return own;
    const { paras: _p, ...target } = e.target;
    if (!on) return [{ ...e, target }];
    const all = paragraphs(row.object);
    return all.length ? all.map((paras) => ({ ...e, target: { ...target, paras } })) : own;
  });

export const removeRow = (s: Slide, row: MotionRow): Slide => onRow(s, row, () => []);

/** Swap a row with the one before (`-1`) or after it. */
export function moveRow(s: Slide, at: number, by: -1 | 1): Slide {
  const rows = motionRows(s);
  const a = rows[Math.min(at, at + by)];
  const b = rows[Math.max(at, at + by)];
  if (!a || !b || a === b) return s;
  const build = s.build ?? [];
  return withBuild(s, [
    ...build.slice(0, a.from),
    ...build.slice(b.from, b.to + 1),
    ...build.slice(a.from, a.to + 1),
    ...build.slice(b.to + 1),
  ]);
}

/** A fade on click for each of `ids`: together, so one click brings them all. */
export function addRows(s: Slide, ids: readonly string[]): Slide {
  const add = ids
    .filter((id) => s.objects.some((o) => o.id === id))
    .map(
      (objectId, i): BuildEffect => ({
        start: i ? 'with' : 'click',
        ms: 500,
        effect: 'fade',
        target: { objectId },
      }),
    );
  return add.length ? withBuild(s, [...(s.build ?? []), ...add]) : s;
}

/** What a thing on the slide can do, with the sides each has. */
export const EFFECTS: readonly { value: BuildEffectName; label: string; out: string; dirs: SideChoice[] }[] =
  [
    { value: 'appear', label: 'Appear', out: 'Disappear', dirs: [] },
    { value: 'fade', label: 'Fade in', out: 'Fade out', dirs: [] },
    { value: 'wipe', label: 'Wipe in', out: 'Wipe out', dirs: FROM },
    { value: 'float', label: 'Float in', out: 'Float out', dirs: [FROM[3]!, FROM[2]!, FROM[0]!, FROM[1]!] },
    { value: 'fly', label: 'Fly in', out: 'Fly out', dirs: [FROM[3]!, FROM[0]!, FROM[1]!, FROM[2]!] },
    { value: 'peek', label: 'Peek in', out: 'Peek out', dirs: [FROM[3]!, FROM[0]!, FROM[1]!, FROM[2]!] },
    {
      value: 'zoom',
      label: 'Zoom in',
      out: 'Zoom out',
      dirs: [
        { value: 'in', label: 'From small' },
        { value: 'out', label: 'From large' },
      ],
    },
    { value: 'split', label: 'Split in', out: 'Split out', dirs: OPEN },
    { value: 'circle', label: 'Circle in', out: 'Circle out', dirs: OPEN },
    { value: 'blinds', label: 'Blinds in', out: 'Blinds out', dirs: STRIPS },
    { value: 'dissolve', label: 'Dissolve in', out: 'Dissolve out', dirs: [] },
    { value: 'spin', label: 'Spin', out: 'Spin', dirs: [] },
  ];

export const effectWord = (e: BuildEffect): string => {
  const x = EFFECTS.find((f) => f.value === e.effect) ?? EFFECTS[1]!;
  return e.out ? x.out : x.label;
};

/** The effect a menu's value ('fade', 'out:fade') names, as a change to a row. */
export function effectPatch(value: string): Partial<BuildEffect> {
  const out = value.startsWith('out:');
  const effect = (out ? value.slice(4) : value) as BuildEffectName;
  const dir = EFFECTS.find((f) => f.value === effect)?.dirs[0]?.value;
  return { effect, dir, out: out || undefined, turnDeg: effect === 'spin' ? 360 : undefined };
}
