import { referencePicture } from './content.ts';
import type { BuildEffect, Slide, SlideObject, TextObject } from './schemas.ts';

/**
 * What appears, leaves or moves on a slide while it is up (design/36): `Slide.build` read into clicks and times.
 * Pure and shared: the reducer counts clicks with it, screens and the editor's preview draw from it, and the
 * importer and editor write it.
 *
 * A slide's STEPS: step 0 is what plays by itself once the slide is up; each click starts the next one. `n` clicks
 * make n + 1 steps.
 */

/** Effects of one slide that are read; more are ignored. */
export const BUILD_MAX = 200;

/** An effect with its place in time: `step`, and when in that step it starts. */
export type TimedEffect = { step: number; from: number; ms: number; index: number; e: BuildEffect };

export type BuildTimeline = {
  /** Clicks the slide takes before the next one. */
  clicks: number;
  effects: TimedEffect[];
  /** How long each step plays, ms, `clicks + 1` of them. */
  stepMs: number[];
};

/** The slide's effects, or none: absent, damaged, or a slide that shows its PowerPoint picture (nothing to move). */
export function buildOf(slide: Pick<Slide, 'build' | 'pptx'> | undefined): readonly BuildEffect[] {
  const b = (slide as { build?: unknown } | undefined)?.build;
  if (!Array.isArray(b) || b.length === 0 || !slide || referencePicture(slide)) return [];
  return b.length > BUILD_MAX ? b.slice(0, BUILD_MAX) : (b as BuildEffect[]);
}

const span = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Whether an effect is on blank lines alone: there is nothing of it to see, not a bullet either. */
function onBlank(slide: Partial<Pick<Slide, 'objects'>> | undefined, e: BuildEffect): boolean {
  if (!e.target?.paras) return false;
  const o = slide?.objects?.find((x) => x.id === e.target!.objectId);
  const range = effectParas(e, o);
  if (!range || o?.type !== 'text') return false;
  const lines = o.text.split('\n');
  for (let i = range[0]; i <= range[1]; i++) if (lines[i]?.trim()) return false;
  return true;
}

/**
 * When each effect plays. As PowerPoint: `click` opens a step; `with` starts with the effect before it; `after`
 * starts when everything so far in the step has ended. A delay is added to each.
 *
 * An effect on a blank line takes no click and no time: it waits for words (`buildAfterEdit` gives it to every new
 * line). What plays with it takes its click over.
 */
export function buildTimeline(
  slide: (Pick<Slide, 'build' | 'pptx'> & Partial<Pick<Slide, 'objects'>>) | undefined,
): BuildTimeline {
  const effects: TimedEffect[] = [];
  const stepMs = [0];
  let step = 0;
  let group = 0;
  let owed = false;
  buildOf(slide).forEach((e, index) => {
    if (onBlank(slide, e)) {
      owed ||= e.start === 'click';
      effects.push({ step, from: 0, ms: 0, index, e });
      return;
    }
    const click = owed || e.start === 'click';
    owed = false;
    if (click) {
      step++;
      stepMs.push(0);
      group = 0;
    } else if (e.start === 'after') group = stepMs[step]!;
    const from = group + span(e.delayMs);
    const ms = span(e.ms);
    effects.push({ step, from, ms, index, e });
    stepMs[step] = Math.max(stepMs[step]!, from + ms);
  });
  return { clicks: step, effects, stepMs };
}

/** Whether an effect brings its target in (it is not on the slide before). */
export const entersBy = (e: Pick<BuildEffect, 'effect' | 'out'>): boolean => e.effect !== 'spin' && !e.out;

/** Paragraphs an effect names, as whole numbers within the text; undefined: the whole object. */
export function effectParas(e: BuildEffect, o: SlideObject | undefined): [number, number] | undefined {
  const p = e.target?.paras;
  if (!p || o?.type !== 'text') return undefined;
  const count = paraCount(o);
  const a = Math.max(0, Math.floor(p[0]));
  const b = Math.min(count - 1, Math.floor(p[1]));
  return a <= b ? [a, b] : undefined;
}

/** Lines of a text object, one for each entry of `paras` (a soft line continues the paragraph before it). */
export const paraCount = (o: Pick<TextObject, 'text'>): number =>
  (typeof o.text === 'string' ? o.text : '').split('\n').length;

/** `o` with `hide(i)` of its paragraphs laid out but not drawn; `o` itself when none is. */
export function withHiddenParas(o: TextObject, hide: (i: number) => boolean): TextObject {
  const n = paraCount(o);
  const paras: NonNullable<TextObject['paras']> = [];
  let any = false;
  for (let i = 0; i < n; i++) {
    const p = o.paras?.[i] ?? {};
    const h = hide(i) || p.hidden === true;
    // Said on every line: a soft line would else take its head's.
    paras.push(h ? { ...p, hidden: true } : any ? { ...p, hidden: false } : p);
    any ||= h;
  }
  return any ? { ...o, paras } : o;
}

/** Whether each effect's target is shown once `step` has played: by object, and by paragraph where one is named. */
function shownAt(slide: Slide, step: number): { hidden: Set<string>; paras: Map<string, Set<number>> } {
  const hidden = new Set<string>();
  const paras = new Map<string, Set<number>>();
  const byId = new Map(slide.objects.map((o) => [o.id, o]));
  const set = (e: BuildEffect, hide: boolean): void => {
    const id = e.target?.objectId;
    const o = id === undefined ? undefined : byId.get(id);
    if (!id || !o) return;
    const range = effectParas(e, o);
    if (!range) {
      if (hide) hidden.add(id);
      else hidden.delete(id);
      return;
    }
    let s = paras.get(id);
    if (!s) paras.set(id, (s = new Set()));
    for (let i = range[0]; i <= range[1]; i++) {
      if (hide) s.add(i);
      else s.delete(i);
    }
  };
  const { effects } = buildTimeline(slide);
  // Before its first effect a thing that comes in is not there; one that leaves or turns is.
  const seen = new Set<string>();
  for (const { e } of effects) {
    const key = `${e.target?.objectId}|${e.target?.paras?.join('-') ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (entersBy(e)) set(e, true);
  }
  for (const t of effects) if (t.step <= step && t.e.effect !== 'spin') set(t.e, !!t.e.out);
  return { hidden, paras };
}

/**
 * The slide as it stands once `step` has played: what is still to come, and what has left, is not drawn. Text keeps
 * its layout, so nothing jumps. The slide itself when that is everything. For the speaker's next picture, the bottom
 * third, and any drawer that shows a step as one still.
 */
export function slideAtStep(slide: Slide, step: number): Slide {
  if (!buildOf(slide).length) return slide;
  const { hidden, paras } = shownAt(slide, step);
  let changed = false;
  const objects: SlideObject[] = [];
  for (const o of slide.objects) {
    if (hidden.has(o.id)) {
      changed = true;
      continue;
    }
    const gone = paras.get(o.id);
    const next = gone?.size && o.type === 'text' ? withHiddenParas(o, (i) => gone.has(i)) : o;
    if (next !== o) changed = true;
    objects.push(next);
  }
  return changed ? { ...slide, objects } : slide;
}

/** Whether anything on the slide is named by an effect. */
export const animates = (slide: Slide): boolean =>
  buildOf(slide).some((e) => slide.objects.some((o) => o.id === e.target?.objectId));

/** Ids of the objects effects name. */
export const animatedIds = (slide: Pick<Slide, 'build' | 'pptx'>): Set<string> =>
  new Set(buildOf(slide).flatMap((e) => (e.target ? [e.target.objectId] : [])));

/**
 * `build` after the slide's objects changed: effects of objects that are gone go, and an effect on lines that a text
 * no longer has is cut to the ones it has. A click that starts with a dropped effect passes to the next effect that
 * played with it, so the clicks that are left stay. The same array when nothing changed.
 */
export function buildFor(slide: Slide): Slide['build'] {
  const build = slide.build;
  if (!build?.length) return build;
  const byId = new Map(slide.objects.map((o) => [o.id, o]));
  const out: BuildEffect[] = [];
  let changed = false;
  let owed = false;
  for (const e of build) {
    if (e.start === 'click') owed = false;
    const o = e.target ? byId.get(e.target.objectId) : undefined;
    let next = e;
    if (e.target) {
      const range = e.target.paras ? effectParas(e, o) : undefined;
      if (!o || (e.target.paras && !range)) {
        changed = true;
        if (e.start === 'click') owed = true;
        continue;
      }
      if (range && (range[0] !== e.target.paras![0] || range[1] !== e.target.paras![1]))
        next = { ...e, target: { ...e.target, paras: range } };
    }
    if (owed && next.start !== 'click') next = { ...next, start: 'click' };
    owed = false;
    if (next !== e) changed = true;
    out.push(next);
  }
  if (!changed) return build;
  return out.length ? out : undefined;
}

/**
 * `build` after lines of a text object moved: `at(i)` is where old line `i` is now, or undefined when it is gone. A
 * range keeps the lines between its first and last that are left, so a line typed inside it comes with it.
 */
export function buildWithLines(
  build: Slide['build'],
  objectId: string,
  at: (i: number) => number | undefined,
): Slide['build'] {
  if (!build?.length) return build;
  let changed = false;
  const out = build.map((e) => {
    const p = e.target?.paras;
    if (!e.target || e.target.objectId !== objectId || !p) return e;
    const now: number[] = [];
    for (let i = p[0]; i <= p[1]; i++) {
      const v = at(i);
      if (v !== undefined) now.push(v);
    }
    const range: [number, number] = now.length ? [Math.min(...now), Math.max(...now)] : [MAX_LINE, MAX_LINE];
    if (range[0] === p[0] && range[1] === p[1]) return e;
    changed = true;
    return { ...e, target: { ...e.target, paras: range } };
  });
  return changed ? out : build;
}

/** A line no text has: `buildFor` then drops the effect and hands its click on. */
const MAX_LINE = 100_000;

/** `build` for copies of objects: `ids` maps an old id to its copy's. Effects of objects not copied are dropped. */
export function buildWithIds(build: Slide['build'], ids: ReadonlyMap<string, string>): Slide['build'] {
  if (!build?.length) return build;
  return build.map((e) => {
    const id = e.target && ids.get(e.target.objectId);
    return id ? { ...e, target: { ...e.target!, objectId: id } } : e;
  });
}

/**
 * `build` after the words of a text object changed: its effects stay with the lines they were on, and a line typed
 * after one that comes in by itself comes in by itself too.
 */
export function buildAfterEdit(
  build: Slide['build'],
  objectId: string,
  was: string,
  now: string,
): Slide['build'] {
  if (was === now || !build?.some((e) => e.target?.objectId === objectId && e.target.paras)) return build;
  const a = was.split('\n');
  const b = now.split('\n');
  // Lines changed where they stand: nothing moved.
  if (a.length === b.length) return build;
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const at = (i: number): number | undefined =>
    i < head ? i : i >= a.length - tail ? i + b.length - a.length : i < b.length - tail ? i : undefined;
  const out = [...buildWithLines(build, objectId, at)!];
  const kept = new Set(a.map((_, i) => at(i)));
  for (let line = 1; line < b.length; line++) {
    if (kept.has(line)) continue;
    const alone = (e: BuildEffect, l: number): boolean =>
      e.target?.objectId === objectId && e.target.paras?.[0] === l && e.target.paras[1] === l;
    const host = out.findIndex((e) => alone(e, line - 1));
    if (host < 0 || !entersBy(out[host]!) || out.length >= BUILD_MAX) continue;
    const e = out[host]!;
    let to = host + 1;
    // After what plays with the line above, when each line has a click of its own.
    if (e.start === 'click') while (to < out.length && out[to]!.start !== 'click') to++;
    out.splice(to, 0, { ...e, target: { objectId, paras: [line, line] } });
  }
  return out;
}

/**
 * `next` with every slide's build following what an edit did to it since `was`: words moved, objects gone. The same
 * slide when it needs nothing.
 */
export function buildFollows(was: Slide | undefined, next: Slide): Slide {
  if (!next.build?.length || !was || was.objects === next.objects) return next;
  let build = next.build;
  for (const o of next.objects) {
    if (o.type !== 'text') continue;
    const before = was.objects.find((x) => x.id === o.id);
    if (before && before !== o && before.type === 'text')
      build = buildAfterEdit(build, o.id, before.text, o.text) ?? build;
  }
  const out = buildFor(build === next.build ? next : { ...next, build });
  if (out === next.build) return next;
  if (out) return { ...next, build: out };
  const { build: _b, ...rest } = next;
  return rest;
}
