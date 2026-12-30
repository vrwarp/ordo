import type { Draft, PptxLoSlide } from './types.ts';
import { ART_TEXT_CHARS, textOfObjects } from './texts.ts';
import type { LadderSlide } from '../pptx-ladder.ts';
import {
  MISSING_LIMITS,
  missingEntry,
  missingKind,
  type MissingKind,
  type Slide,
  type SlidePptx,
} from '@ordo/domain';
import { CONVERTER_VERSION } from '@ordo/pptx-scene/version.ts';
import { logSafe } from '../pptx-report.ts';
import { type ArtInfo, rowOf, type SlideClass } from '@ordo/pptx-scene';
import { digestOf } from '@ordo/pptx-scene/emit.ts';

/*
 * What LibreOffice draws of a slide, or would have drawn, and the slide's record of it.
 */

/** A slide's `pptx.notes` (the schema's bound). */
const SLIDE_NOTES = 16;

/** Make a draft picture class: no objects, its text kept for search (version 2 adds the page picture). */
export function toPicture(d: Draft): void {
  const text = textOfObjects(d.slide.objects);
  d.cls = 'picture';
  d.slide.objects = [];
  delete d.slide.lyricObjectId;
  delete d.art;
  delete d.metafiles;
  // The whole slide is what is missing now (`provenance`), and what LibreOffice draws is its page.
  delete d.missing;
  delete d.artKinds;
  // A hybrid slide's art text is part of the page too.
  const all = [text, d.artText].filter(Boolean).join('\n').slice(0, ART_TEXT_CHARS);
  if (all) d.artText = all;
  else delete d.artText;
}

/** The ladder fitted the slide within 64 KB by leaving something out ('plain': its formatting; 'minimal': its decorations). */
export function leftOut(r: LadderSlide): boolean {
  return (r.level === 'plain' || r.level === 'minimal') && (r.dropped > 0 || r.plain > 0);
}

/** The slide as it will be stored, with a stand-in digest (for its size). */
export function record(d: Draft, digest: string, lo: boolean): Slide {
  return { ...d.slide, pptx: { ...provenance(d, 'x'.repeat(64), lo), digest } };
}

/**
 * `Slide.pptx` of a draft (without its digest). With LibreOffice (`lo`), a hybrid or picture slide and one
 * with metafile pictures waits for it (`pending`); without it nothing waits, and what nothing draws is listed
 * (`missing`: the draft's, or 'slide' for a picture-class slide, design/27 M9).
 */
export function provenance(d: Draft, hash: string, lo: boolean): SlidePptx {
  // A hybrid slide waits for its art; one that is hybrid only for what the budgets left out does not.
  const pending = lo && (d.cls === 'picture' || !!d.art || !!d.metafiles?.length);
  let missing = lo ? undefined : d.cls === 'picture' ? [missingEntry('slide')] : d.missing;
  if (d.cls !== 'picture')
    for (const e of d.dropped ?? []) missing = addMissing(missing ? [...missing] : [], e);
  const artText = d.artText;
  return {
    fileId: hash,
    index: d.ref.index,
    ...(d.ref.shown !== undefined ? { shown: d.ref.shown } : {}),
    class: d.cls,
    version: CONVERTER_VERSION,
    ...(pending ? { pending: true } : {}),
    ...(missing?.length ? { missing: missing.slice(0, MISSING_LIMITS.entries) } : {}),
    ...(d.notes.length ? { notes: d.notes.slice(0, SLIDE_NOTES).map((n) => logSafe(n)) } : {}),
    ...(artText ? { artText } : {}),
  };
}

/** The slides the LibreOffice follow-up works on, from version 1 as stored. */
export function loSlides(drafts: readonly Draft[], slides: readonly Slide[]): PptxLoSlide[] {
  const byId = new Map(drafts.map((d) => [d.slide.id, d]));
  const out: PptxLoSlide[] = [];
  for (const sl of slides) {
    if (!sl.pptx?.pending) continue;
    const d = byId.get(sl.id);
    out.push({
      slideId: sl.id,
      index: sl.pptx.index,
      ...(sl.pptx.shown !== undefined ? { shown: sl.pptx.shown } : {}),
      class: sl.pptx.class,
      ...(d?.art && sl.pptx.class === 'hybrid' ? { art: d.art } : {}),
      ...(d?.metafiles?.length && sl.pptx.class !== 'picture' ? { metafileObjects: d.metafiles } : {}),
      digest: sl.pptx.digest ?? '',
      ...(d?.art && sl.pptx.class === 'hybrid' ? { replaced: replacedOf(sl, d.art) } : {}),
      kinds: loKinds(sl.pptx.class, d),
    });
  }
  return out;
}

/**
 * What a waiting slide lacks if LibreOffice never draws it (`PptxLoSlide.kinds`, `withoutLibreOffice`): none
 * for an art that only improves on what version 1 draws (`artKinds` empty: flat 3-D past the object budget).
 */
function loKinds(cls: SlideClass, d: Draft | undefined): string[] {
  if (cls === 'picture' || !d) return [missingEntry('slide')];
  let out: string[] = [];
  if (d.art) for (const k of d.artKinds ?? (['element'] as const)) out = addMissing(out, k);
  if (d.metafiles?.length) out = addMissing(out, 'metafile');
  return d.art || d.metafiles?.length ? out : [missingEntry('element')];
}

/** `list` with `entry` added once (a stored `Slide.pptx.missing` entry, within its bounds). */
export function addMissing(list: string[] | undefined, entry: string): string[] {
  const colon = entry.indexOf(':');
  const e = missingEntry(missingKind(entry), colon > 0 ? entry.slice(colon + 1) : undefined);
  const out = list ?? [];
  if (!out.includes(e) && out.length < MISSING_LIMITS.entries) out.push(e);
  return out;
}

/** Reasons of a hybrid slide's art whose element ordo draws as a shape (what a decoration loses). */
const SHAPE_REASONS: ReadonlySet<string> = new Set(['shapes', 'custGeom', 'geom', 'preset', 'path']);

/**
 * The kinds of what a hybrid slide's art holds, read from the converter's `art:<reason>` reasons (design/27
 * M9: what a hub without LibreOffice lists in `Slide.pptx.missing` when the converter does not list it
 * itself, and `PptxLoSlide.kinds` with LibreOffice). A reason the converter's decision table names
 * (`residual.ts` `rowOf`) has the kind the converter records for it without LibreOffice (`missingKindOf`),
 * so both lists agree; for any other reason: a metafile picture (EMF, WMF), decoration shapes for geometry,
 * the reason's own kind when it is one (chart, SmartArt, OLE, an equation, ink), 'element' for the rest. A
 * reason whose element version 1 draws as ordo draws it within the budgets (`ResidualRow.drawn`: flat 3-D
 * past the object budget) has none: an art of only those lacks nothing ([]). Deck strings are only compared.
 */
export function artKinds(reasons: readonly string[]): MissingKind[] {
  const out: MissingKind[] = [];
  let drawn = false;
  for (const r of reasons) {
    if (typeof r !== 'string' || !r.startsWith('art:')) continue;
    const reason = r.slice(4);
    if (rowOf(reason)?.drawn) {
      drawn = true;
      continue;
    }
    let k = reason;
    if (k.startsWith('budget:')) k = k.slice(7);
    const head = k.split(':')[0] ?? '';
    const kind: MissingKind =
      rowOf(reason)?.missing ??
      (k === 'pic:emf' || k === 'pic:wmf'
        ? 'metafile'
        : SHAPE_REASONS.has(head)
          ? 'decoration'
          : missingKind(head));
    if (!out.includes(kind)) out.push(kind);
  }
  return out.length || drawn ? out : ['element'];
}

/** Version 1's objects the art replaces, each with its own digest (`PptxLoSlide.replaced`). */
function replacedOf(slide: Slide, art: ArtInfo): [string, string][] {
  const want = new Set(art.replaces);
  return slide.objects.filter((o) => want.has(o.id)).map((o) => [o.id, digestOf([o])]);
}
