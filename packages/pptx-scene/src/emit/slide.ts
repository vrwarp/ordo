import type { EmitCtx } from '../emit-ctx.ts';
import type { Element, ShapeElement, SlideScene } from '../ir.ts';
import type { Slide, SlideObject } from '@ordo/domain';
import { emitBackground } from './background.ts';
import { MAX_GROUP, ORIGIN_SRC, originOf } from './origin.ts';
import { type Emitted, MAX_OBJECTS } from './types.ts';
import { applyRasterForm, type RasterRunPlan } from '../raster-plan.ts';
import { emitElement } from './elements.ts';
import { emitRaster } from '../raster-emit.ts';
import { emitDecor, platePlan } from '../decor.ts';
import { atlasSlide, emitComposite } from '../sheet.ts';
import { emitMerged } from './shapes.ts';
import { lockDiagram } from '../smartart.ts';
import { emitMedia } from '../media.ts';
import { missingEntry } from '@ordo/domain/missing.ts';
import { fitDrawing, fitEffects } from './fit.ts';
import { emitBuild } from '../builds.ts';
import { lyricOf } from './lyric.ts';
import { sentToArt } from '../budget.ts';

/** `spans` receives, per element, the range of `objects` it emitted (the art of a hybrid slide, `hybrid.ts`). */
export function emitSlide(ctx: EmitCtx, s: SlideScene, spans: [number, number][] = []): Slide {
  const objects: SlideObject[] = [];
  const slide: Slide = { id: ctx.newId(), objects };
  if (s.error) return slide;
  emitBackground(ctx, s, slide);
  // Where each object came from (`originOf`); the M1 emission (`richText: false`) writes only the fields of
  // the release before design/27, as it always did.
  const marks = ctx.rich;
  if (marks) for (const o of objects) o.origin = { src: ORIGIN_SRC, role: 'bg' };
  const texts: Emitted[] = [];
  // Pairs (a shape and its text, a picture and its outline) get group numbers past the deck's groups.
  let pairs = 0;
  for (const e of s.elements) pairs = Math.max(pairs, e.group ?? 0);
  // Runs of shapes of one look (`classify.ts` `shapeRuns`): one object, emitted at the run's first element.
  const runs = new Map<number, ShapeElement[]>();
  s.elements.forEach((e) => {
    if (e.kind !== 'shape' || e.merge === undefined || e.hidden) return;
    const run = runs.get(e.merge) ?? [];
    run.push(e);
    runs.set(e.merge, run);
  });
  // M9 (`decor-conv`): runs drawn as one decoration (`ElementBase.decor`), written at the run's first
  // element when `emitDecor` writes it; otherwise each member is emitted as below.
  const decors = new Map<number, Element[]>();
  s.elements.forEach((e) => {
    if (e.decor === undefined || e.hidden) return;
    const run = decors.get(e.decor) ?? [];
    run.push(e);
    decors.set(e.decor, run);
  });
  const decorated = new Set<number>();
  // M9 (`decor-conv`): runs of plain pictures drawn as one composite picture (`ElementBase.sheet`, `sheet.ts`).
  const sheetRuns = new Map<number, Element[]>();
  s.elements.forEach((e) => {
    if (e.sheet === undefined || e.hidden) return;
    const run = sheetRuns.get(e.sheet) ?? [];
    run.push(e);
    sheetRuns.set(e.sheet, run);
  });
  const composited = new Set<number>();
  // The objects each shape or group that moves became (`builds.ts`).
  const madeOf = new Map<number, string[]>();
  // Q53: runs drawn as one picture of shapes (`SlideScene.rasters`), written at the run's first element when
  // `emitRaster` writes it; a run it cannot write is emitted member by member, each as today's converter emits it.
  const rasterRuns = new Map<number, RasterRunPlan>();
  for (const run of s.rasters?.runs ?? []) rasterRuns.set(run.first, run);
  const rastered = new Set<number>();
  ctx.pairGroup = () => (pairs < MAX_GROUP ? ++pairs : undefined);
  // A member of a decoration or a composite, as the single-element emitter writes it.
  const emitOne = (x: Element, sink: SlideObject[]) => emitElement(ctx, x, sink, texts);
  s.elements.forEach((e, i) => {
    const at = objects.length;
    const mf = ctx.metafiles?.length ?? 0;
    const rasterRun = rasterRuns.get(i);
    if (rasterRun) {
      if (ctx.raster && !e.hidden && emitRaster(ctx, rasterRun, objects, emitOne)) rastered.add(i);
      else for (const m of rasterRun.members) if (m.candidate && m.form) applyRasterForm(m.element, m.form);
    }
    const decor = e.decor !== undefined && !e.hidden ? decors.get(e.decor) : undefined;
    if (decor && e.decor === i && emitDecor(ctx, decor, objects, emitOne)) decorated.add(i);
    const sheet = e.sheet !== undefined && !e.hidden ? sheetRuns.get(e.sheet) : undefined;
    if (sheet && e.sheet === i && emitComposite(ctx, sheet, objects, emitOne)) composited.add(i);
    if (e.kind === 'shape' && e.raster !== undefined && rastered.has(e.raster)) {
      // Drawn by its run's picture of shapes.
    } else if (decor && e.decor !== undefined && decorated.has(e.decor)) {
      // Drawn by its run's decoration.
    } else if (sheet && e.sheet !== undefined && composited.has(e.sheet)) {
      // Drawn by its run's composite.
    } else if (e.kind === 'shape' && e.merge !== undefined && !e.hidden) {
      const run = runs.get(i);
      if (e.merge === i && run) emitMerged(ctx, run, objects, texts);
    } else if (!e.hidden && !pastBudget(e)) {
      emitElement(ctx, e, objects, texts);
      if (e.link) for (let k = at; k < objects.length; k++) objects[k]!.link = e.link;
      const seen = e.alt ? objects.slice(at).find((o) => o.type !== 'text') : undefined;
      if (seen) seen.alt = e.alt;
    }
    spans.push([at, objects.length]);
    for (const id of e.moved ?? []) {
      const made = madeOf.get(id) ?? [];
      for (const o of objects.slice(at)) made.push(o.id);
      madeOf.set(id, made);
    }
    if (marks) {
      const made = objects.length - at;
      const group = e.group ?? (made > 1 && pairs < MAX_GROUP ? ++pairs : undefined);
      // A table's cells and grid come with their own origin (roles 'cell' and 'grid', `tables.ts`).
      for (let k = at; k < objects.length; k++) objects[k]!.origin ??= originOf(e, objects[k]!, group);
      for (const m of ctx.metafiles?.slice(mf) ?? []) m.object.origin = originOf(e, m.object, e.group);
    }
    // M6: a SmartArt drawing's objects are a locked group with editable text (`smartart.ts`).
    if (e.diagram !== undefined) lockDiagram(e, objects, at);
  });
  const media = emitMedia(ctx, s, slide, spans);
  for (const o of objects) if (o.type === 'image' && o.play && o.origin) o.origin.role = 'poster';
  ctx.clips?.push(...media.clips);
  if (media.remove.size) leaveOut(ctx, slide, spans, media.remove);
  if (objects.length > MAX_OBJECTS) {
    ctx.log(`more than ${MAX_OBJECTS} objects: the top ones are not drawn`);
    // W10 (design/29 section 3): the same line as the shape cap's, for a slide that keeps only 1,000 objects.
    (ctx.cut ??= new Set()).add(missingEntry('element', 'shapes'));
    objects.length = MAX_OBJECTS;
  }
  // M9 (`decor-conv`): the slide's picture budget, its fewest smallest pictures in one atlas (`sheet.ts`).
  if (s.classification.atlas?.length) atlasSlide(ctx, objects, s.classification.atlas);
  // A composite's members as they are without it carry the origin it has.
  for (const sh of ctx.sheets ?? []) {
    const at = objects.find((o) => o.id === sh.uses[0]);
    if (at?.origin) for (const o of sh.objects) o.origin ??= { ...at.origin };
  }
  // M9: what is only slow to draw is kept whole (decisions.md "Slow-to-draw elements"): the drawing budgets
  // choose how it is drawn, whole from a geometry unit or a decoration plate or live, never whether
  // (`fitEffects`, `fitDrawing`).
  const slow = new Set([...fitEffects(ctx, objects), ...fitDrawing(ctx, objects)]);
  const plan = platePlan(slide);
  if (plan.stack.length || plan.effects.length || slow.size)
    ctx.plate = { ...plan, pastBudget: objects.filter((o) => slow.has(o.id)).map((o) => o.id) };
  const build = marks ? emitBuild(s.build ?? [], objects, madeOf) : undefined;
  if (build) slide.build = build;
  // A SmartArt node's text is a fragment of a diagram, never the lyric box.
  const picked = lyricOf(texts.filter((t) => objects.includes(t.o) && t.e.diagram === undefined));
  if (picked) slide.lyricObjectId = picked.lyric.id;
  // B4: the other language of a bilingual slide, for the lyric-only band (provenance only: never drawn).
  if (picked?.translation?.origin && ctx.songTools) picked.translation.origin.role = 'translation';
  return slide;
}

/**
 * An element a budget sent to the art (`budget.ts` `sentToArt`: what the guard leaves out on a hub with
 * LibreOffice, 'budget:shapes' / 'budget:pictures'; `classify.ts` `fitShapes` behind `ParseOptions.budgetArt`,
 * the harness's A/B): like a residual table it emits nothing, so version 1 stays within the render clamp with
 * the slide's own text drawn, until the art draws it. Nothing is left to the art for being slow to draw.
 */
function pastBudget(e: Element): boolean {
  return sentToArt(e);
}

/**
 * Leave the objects at `remove` out of the slide, keeping `spans` and the metafiles' places pointing at the
 * same objects (an element whose objects all went keeps an empty span where they were).
 */
function leaveOut(ctx: EmitCtx, slide: Slide, spans: [number, number][], remove: Set<number>): void {
  const before: number[] = []; // before[k]: objects kept below index k
  let kept = 0;
  for (let k = 0; k <= slide.objects.length; k++) {
    before.push(kept);
    if (k < slide.objects.length && !remove.has(k)) kept++;
  }
  const at = (k: number) => before[Math.min(k, before.length - 1)]!;
  // In place: the slide's object array is the emitter's.
  let n = 0;
  for (let k = 0; k < slide.objects.length; k++) if (!remove.has(k)) slide.objects[n++] = slide.objects[k]!;
  slide.objects.length = n;
  for (const span of spans) {
    span[0] = at(span[0]);
    span[1] = at(span[1]);
  }
  for (const m of ctx.metafiles ?? []) m.at = at(m.at);
}
