import type { DeckScene, SlideScene } from '../ir.ts';
import {
  BAKE_PREFIX,
  CLIP_PREFIX,
  type EmitOptions,
  type EmitResult,
  GEOM_PREFIX,
  MEDIA_PREFIX,
} from './types.ts';
import { bakeKey, type PictureBake, type SheetBake, sheetKey } from '../bake.ts';
import type { DecorFile, GeomFile, SlideObject } from '@ordo/domain';
import { ALL_M9_FIELDS, type EmitCtx } from '../emit-ctx.ts';
import { DECOR_PREFIX, decorFiles } from '../decor.ts';
import { type EmittedRaster, type EmittedRasterInfo, rasterRegistry } from '../raster-emit.ts';
import { SHEET_PREFIX } from '../sheet.ts';
import { type Log, noteList } from '../log.ts';
import { artInfo, noteWithoutLibreOffice, withoutLibreOffice } from '../hybrid.ts';
import { STORED_FIT_HOLD_ON, SVG_BLIP_ON } from '@ordo/domain/pptxWeb016.ts';
import { GAP_OF_LINE_ON, PPT_TEXT_ON } from '@ordo/domain/officeAscent.ts';
import { SONG_TOOLS_ON } from '@ordo/domain/songtools.ts';
import { emitSlide } from './slide.ts';
import { slideBudget } from '../emit-budget.ts';
import { RASTER_WORDS_MAX } from '../raster.ts';
import { slideRect } from '../frame.ts';

export function emitDeck(scene: DeckScene, opts: EmitOptions = {}): EmitResult {
  let n = 0;
  const newId = opts.newId ?? (() => `pptx-${++n}`);
  const media = new Map<string, string>();
  const mediaId = opts.mediaId ?? (() => `${MEDIA_PREFIX}${media.size + 1}`);
  const clips = new Map<string, string>();
  const clipId = (key: string) => {
    let id = clips.get(key);
    if (id === undefined) {
      id = opts.clipId ? opts.clipId(key) : `${CLIP_PREFIX}${clips.size + 1}`;
      clips.set(key, id);
    }
    return id;
  };
  const bakes = new Map<string, { id: string; part: string; bake: PictureBake }>();
  const bake = (part: string, recipe: PictureBake) => {
    const key = bakeKey(part, recipe);
    let b = bakes.get(key);
    if (!b) {
      b = {
        id: opts.bakeId ? opts.bakeId(part, recipe) : `${BAKE_PREFIX}${bakes.size + 1}`,
        part,
        bake: recipe,
      };
      bakes.set(key, b);
    }
    return b.id;
  };
  const files = new Map<string, { id: string; file: GeomFile }>();
  const geomRef =
    opts.geomFiles === false
      ? undefined
      : (json: string, file: GeomFile) => {
          let f = files.get(json);
          if (!f) {
            f = { id: opts.geomId ? opts.geomId(json) : `${GEOM_PREFIX}${files.size + 1}`, file };
            files.set(json, f);
          }
          return f.id;
        };
  const decorFileList = new Map<string, { id: string; file: DecorFile }>();
  // M9: decoration files only where the importer stores them (the 'decorFile' field): a placeholder no one
  // names would be stored as it is, and the decoration would draw nothing.
  const decorRef =
    opts.geomFiles === false || !(opts.m9Writes ?? ALL_M9_FIELDS).has('decorFile')
      ? undefined
      : (json: string, file: DecorFile) => {
          let f = decorFileList.get(json);
          if (!f) {
            f = { id: opts.decorId ? opts.decorId(json) : `${DECOR_PREFIX}${decorFileList.size + 1}`, file };
            decorFileList.set(json, f);
          }
          return f.id;
        };
  const rasters = opts.rasters === 'plan' ? (opts.rasterRegistry ?? rasterRegistry()) : undefined;
  const sheets = new Map<string, { id: string; bake: SheetBake }>();
  const sheet = (recipe: SheetBake) => {
    const key = sheetKey(recipe);
    let b = sheets.get(key);
    if (!b) {
      b = { id: opts.sheetId ? opts.sheetId(recipe) : `${SHEET_PREFIX}${sheets.size + 1}`, bake: recipe };
      sheets.set(key, b);
    }
    return b.id;
  };
  // What a placeholder media id stands for (the sheets' cells name parts and recipes).
  const mediaPart = (id: string): { part: string; bake?: PictureBake } | undefined => {
    for (const b of bakes.values()) if (b.id === id) return { part: b.part, bake: b.bake };
    for (const [part, m] of media) if (m === id) return { part };
    return undefined;
  };
  const slides = scene.slides.map((s) => {
    const t0 = performance.now();
    const { notes, log: put } = noteList();
    // M9: a hub without LibreOffice says what is not drawn, never that LibreOffice draws it.
    const log: Log =
      opts.libreoffice === false
        ? (msg) => {
            const note = noteWithoutLibreOffice(msg);
            if (note !== undefined) put(note);
          }
        : put;
    for (const note of s.notes) log(note);
    const ctx: EmitCtx = {
      frame: scene.frame,
      newId,
      mediaId,
      extend: opts.extendBackgrounds ?? true,
      crop: opts.crop ?? true,
      rich: opts.richText ?? true,
      lo: opts.loCompat === true,
      ...((opts.fitHold ?? STORED_FIT_HOLD_ON) && opts.loCompat !== true ? { fitHold: true } : {}),
      ...((opts.pptText ?? PPT_TEXT_ON) && opts.loCompat !== true ? { pptText: true } : {}),
      ...((opts.gapOfLine ?? GAP_OF_LINE_ON) && opts.loCompat !== true ? { gapOfLine: true } : {}),
      ...((opts.svgBlip ?? SVG_BLIP_ON) ? { svgBlip: true } : {}),
      libreoffice: opts.libreoffice !== false,
      m9: opts.m9Writes ?? ALL_M9_FIELDS,
      media,
      bake,
      log,
      textBytes: 0,
      clipId,
      transitionSounds: opts.transitionSounds ?? false,
      songTools: opts.songTools ?? SONG_TOOLS_ON,
      ...(opts.sheets === false ? {} : { sheet, sheets: [] }),
      ...(rasters
        ? {
            raster: (recipe, hash) => rasters.add(recipe, hash),
            rasters: [],
            ...(opts.rasterGeometry ? { rasterGeometry: opts.rasterGeometry } : {}),
            ...(opts.rasterPutBack ? { putBack: opts.rasterPutBack } : {}),
          }
        : {}),
      mediaPart,
    };
    const rasterFails: string[] = [];
    if (rasters) ctx.rasterFailed = (reason) => rasterFails.push(reason);
    const spans: [number, number][] = [];
    ctx.metafiles = [];
    ctx.clips = [];
    ctx.cut = new Set();
    const slide = emitSlide(ctx, s, spans);
    // M9 (`decor-conv`): large decorations in decoration files first, so the slide's budget below counts
    // them as stored (`storedSlideBytes`), as its large geometries go to geometry files there.
    decorFiles(slide, decorRef);
    // The slide's whole JSON as the hub stores it, its large geometries in files (design/27 §3.4); one still
    // over the budget keeps its class and is fitted by the importer (M9 `ladder`).
    const { over } = slideBudget(ctx, slide, notes, geomRef);
    let art = artInfo(s, scene.frame, spans, slide.objects);
    let metafiles = ctx.metafiles.map(({ part, object, at }) => {
      const before = slide.objects[at]?.id;
      return { part, object, ...(before !== undefined ? { before } : {}) };
    });
    let classification = s.classification;
    // M9: without LibreOffice nothing draws the art or converts the metafiles: neither is planned, on any
    // slide, and what they would draw is listed as missing (a picture-class slide's by the importer).
    const gaps = ctx.libreoffice
      ? undefined
      : withoutLibreOffice(s, classification, art, metafiles.length, log);
    if (!ctx.libreoffice) {
      art = undefined;
      metafiles = [];
    }
    if (gaps) classification = gaps.classification;
    // M9: what the slide budgets' guard left out (`budget.ts`), whatever draws the rest.
    const left = s.classification.missing ?? [];
    const missing = [...new Set([...left, ...(ctx.cut ?? []), ...(gaps?.missing ?? [])])];
    const plate = ctx.plate;
    ctx.plate = undefined;
    const rasterInfo = rasterInfoOf(s, ctx.rasters ?? [], rasterFails);
    const rasterWords = (ctx.rasters ?? [])
      .map((r) => r.words)
      .filter((w): w is string => !!w)
      .join('\n')
      .slice(0, RASTER_WORDS_MAX);
    return {
      index: s.index,
      ...(s.shown !== undefined ? { shown: s.shown } : {}),
      hidden: s.hidden,
      slide,
      classification,
      digest: digestOf(slide.objects),
      notes,
      ms: performance.now() - t0,
      ...(art ? { art } : {}),
      ...(metafiles.length ? { metafiles } : {}),
      ...(over && s.classification.class !== 'picture' ? { overBudget: true as const } : {}),
      ...(ctx.clips.length ? { clips: ctx.clips } : {}),
      ...(missing.length ? { missing } : {}),
      ...(gaps?.artText ? { artText: gaps.artText } : {}),
      ...(ctx.sheets?.length ? { sheets: ctx.sheets } : {}),
      ...(ctx.rasters?.length ? { rasters: ctx.rasters } : {}),
      ...(rasterInfo ? { rasterInfo } : {}),
      ...(rasterWords ? { rasterWords } : {}),
      ...(ctx.putBackResult ? { putBack: ctx.putBackResult } : {}),
      ...(plate ? { plate } : {}),
    };
  });
  return {
    slides,
    media: [
      ...[...media].map(([part, id]) => ({ id, part })),
      ...[...bakes.values()].map((b) => ({ id: b.id, part: b.part, bake: b.bake })),
    ],
    slideRect: slideRect(scene.frame),
    notes: [...scene.notes],
    geoms: [...files.values()],
    decors: [...decorFileList.values()],
    sheets: [...sheets.values()],
    ...(rasters ? { rasters: rasters.list() } : {}),
  };
}

/** What a slide's picture plan came to (`EmittedSlide.rasterInfo`); undefined for a slide that planned none. */
function rasterInfoOf(
  s: SlideScene,
  written: readonly EmittedRaster[],
  failed: readonly string[],
): EmittedRasterInfo | undefined {
  const plan = s.rasters;
  if (!plan?.candidates) return undefined;
  const byFirst = new Set(written.map((r) => r.members[0]));
  let pictures = 0;
  let wordShapes = 0;
  for (const run of plan.runs) {
    if (!byFirst.has(run.members[0]?.element.shapeId)) continue;
    pictures++;
    wordShapes += run.members.filter((m) => m.text).length;
  }
  return {
    candidates: plan.candidates,
    shapes: plan.shapes,
    runs: plan.runs.length,
    pictures,
    failed: [...new Set(failed)].slice(0, 16),
    wordShapes,
    skipped: plan.skipped,
    reasons: plan.reasons,
  };
}

/** FNV-1a over the objects' JSON, two 32-bit lanes: 16 hex digits. */
export function digestOf(objects: readonly SlideObject[]): string {
  const s = JSON.stringify(objects);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x01000193) ^ (h2 >>> 13);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
