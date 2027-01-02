import { animatedIds } from './build.ts';
import { drawnMediaIds, slideContent } from './content.ts';
import { DEFAULT_FONT, DEFAULT_LYRIC_STYLE, SCRIPT_FALLBACK_FONTS } from './defaults.ts';
import { drawnShapeFileRefs, extraFontFamilies, extraText, tableText } from './m9-readers.ts';
import { canonicalJson } from './palette.ts';
import { PICTURE_FX_ON } from './pictureFx.ts';
import { fallbackFontScripts, slideMediaIds } from './resolve.ts';
import {
  type DrawAs,
  isGeomFileRef,
  PRERENDER_LIMITS,
  PRERENDER_WHY,
  type PresentationKind,
  type PrerenderWhy,
  type Slide,
  type SlideObject,
  type SlidePrerender,
  type TextObject,
} from './schemas.ts';
import { sha256Text } from './sha256.ts';
import { ADJ_WIDE_ON } from './adjWide.ts';
import { CHART_PPT_ON, goalLabelled, pptChart } from './chartPpt.ts';
import { mitredText, TEXT_MITER_LIMIT } from './textMiter.ts';
import { pptMeasured, TEXT_PPT_ON } from './textPpt.ts';
import { CHART_ON } from './charts.ts';
import {
  FIT_HOLD_SUBSTITUTES_ON,
  FIT_LINE_FLOOR_ON,
  INSET_ANCHOR_ON,
  STORED_FIT_HOLD_ON,
} from './pptxWeb016.ts';
import {
  CHART_LOOK_ON,
  EVEN_BENT_OUTLINE_ON,
  GLOW_AROUND_OUTLINE_ON,
  GLOW_REDUCED_BLUR_ON,
  WARP_BOX_ON,
  WARP_SPACING_ON,
} from './fx016.ts';
import { TABLE_VERT_ON } from './tableVert.ts';
import { PROGRESS_LOOK_ON } from './progressLook.ts';
import { WARP_OUTLINE_ON } from './warpOutline.ts';
import { WORDART_ON } from './wordart.ts';
import { jsonBytes, minimalSlide, SIZE_BUDGETS } from './size.ts';
import { FILE_OBJECTS_MAX, type SlideFile, SlideFileRefusal, slideFileOf } from './slidefile.ts';

/*
 * Pre-rendered slides (design/29 §1): the model every party shares, with no drawing in it. A slide that is big
 * (`bytes`), moved out of line for its presentation's size (`tail`), too crowded for a screen to draw at once
 * (`count`) or set to Pre-rendered by hand (`chosen`) keeps its full form in a slide file (`slidefile.ts`); the
 * presentation stores its stand-in (`standInOf`); a desktop draws a picture of what does not move
 * (`drawnPart`), keyed by everything it depends on (`prerenderKey`), and the screens show it under the live set
 * (`liveSet`). Every writer of a slide kept in a slide file goes through `withFullSlide`; the inline record of a
 * heavy slide in which nothing moves (the first release, Q24.b) is decided by `easyPlan` and written by
 * `planRecord`. Pure: the editor, the bake worker, the import worker and the hub's pool share it, and the hub
 * cannot import `@ordo/renderer`, so what needs the renderer (the cost reasons, an object's exact reach) is
 * passed in.
 */

/**
 * The one pre-render switch (design/29 §4, the r2b plan §5). Every pre-render path reads it: the import plan
 * (whole slides on a hub without LibreOffice, `wholeSlidesFor`), the editor's Drawing card, the bake triggers (after a
 * save, at Go live), the outputs' picture form and the operator's `prerender.use`. Each path is tested both ways in the
 * track that builds it. It is the default of every hub's `ORDO_PRERENDER=auto` (`prerenderConfig`), the demo's VM hub
 * included (Q120: one switch for all hubs); `ORDO_PRERENDER=off` turns a hub back to the drawing of before. On since
 * B1 (0.13.0, "Pictures on"), lifted in one commit after its gate.
 */
export const PRERENDER_ON = true;

/**
 * The renderer's drawing version of pictures: part of every key, so a renderer that draws a pre-rendered slide
 * differently makes every picture stale at once (stand-bys cover the gap, `standbyId`). The renderer's digest
 * test over its drawing sources forces the bump (design/29 §1.2).
 */
export const PRERENDER_VERSION = 2;

/** The frame every picture is drawn at, and the reference every plan is judged at (design/29 §1.1). */
export const PRERENDER_FRAME = { width: 3840, height: 2160, scale: 2 } as const;

/**
 * The live-raster counts past which a screen would cut a slide drawn live (design/29 §1.1 `count`): the
 * renderer's `CLAMP` (`maxObjects`, `maxImagesPerSlide`, `maxTextChars`, `maxRunFamilies`, `maxSizeScales`),
 * kept equal to it by `packages/renderer/src/prerender-counts.test.ts`, never copied by hand elsewhere.
 */
export const PICTURE_COUNTS = {
  objects: 200,
  pictures: 16,
  /** Characters of one box drawn live (not the lyric box, which stays live). */
  characters: 10_000,
  /** Distinct run and bullet families of one box. */
  families: 16,
  /** Distinct run size scales of one box. */
  sizeScales: 64,
} as const;

/** Anchors a live set keeps (design/29 §1.5, W24): past them step-by-step text goes into the picture. */
export const LIVE_ANCHORS_MAX = 200;
/** Playing pictures a live set keeps (W24): past them a picture shows its still in the picture. */
export const LIVE_PLAYING_MAX = 16;
/** A tail slide without its own switch gets a picture only past this estimate at 4K (owner question 10). */
export const TAIL_PICTURE_MS = 300;
/** Characters of one stand-in box: the schema's bound on a text object (`schemas.ts` MAX.text). */
export const STAND_IN_TEXT_MAX = 20_000;

/**
 * The faces every picture may fall back to beyond the library's: the default face and the script fallbacks
 * (`DEFAULT_FONT`, `SCRIPT_FALLBACK_FONTS`). Part of every key, so a release that changes either makes the
 * pictures stale. A literal (computed by `fallbackFacesDigest`, kept equal by prerender.test.ts) so importing
 * this module computes nothing.
 */
export const FALLBACK_FACES_DIGEST = '0cb7b305465ad20ad005fccdc3561040ab45703010f933c709868df4fc011db2';

/** What `FALLBACK_FACES_DIGEST` is: the SHA-256 of the default face and the script fallbacks. */
export function fallbackFacesDigest(): string {
  return sha256Text(canonicalJson({ default: DEFAULT_FONT, scripts: SCRIPT_FALLBACK_FONTS }));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const objectsOf = (s: Pick<Slide, 'objects'>): SlideObject[] => (Array.isArray(s?.objects) ? s.objects : []);
const idOf = (o: unknown): string => (isObj(o) && typeof o.id === 'string' ? o.id : '');
const famKey = (f: unknown): string => (typeof f === 'string' ? f.trim().toLowerCase() : '');

// ---------------------------------------------------------------------------------------------------------
// Which slides get a picture (design/29 §1.1)

/** A bound `pictureUnits` found passed: a count of `PICTURE_COUNTS`, `bytes`, or a cost reason passed in. */
export type PictureOver = keyof typeof PICTURE_COUNTS | 'bytes' | (string & {});

/** Which slides get a picture, and why. */
export type PicturePlan = {
  /** The reasons a writer stores (`Slide.prerender.why`): `bytes`, `count`, or none. */
  why: ('bytes' | 'count')[];
  /** Each bound passed, for the import report and the slide card (W1, W4). */
  over: PictureOver[];
  counts: {
    objects: number;
    pictures: number;
    bytes: number;
    /** The largest of the boxes (the lyric box aside). */
    characters: number;
    families: number;
    sizeScales: number;
  };
};

/**
 * The cost reasons of a slide (`@ordo/renderer` `costReasons`: prepared pictures past 192 MiB, a geometry no
 * single task can draw), asked at the reference frame: the converter and the editor pass the renderer's in, the
 * hub stores what the writer sends. Each reason returned makes the slide `count`.
 */
export type CostReasons = (slide: Slide, at: typeof PRERENDER_FRAME) => readonly string[];

/**
 * Which slides get a picture (design/29 §1.1): `bytes` stored over 64 KiB, `count` past a live count
 * (`PICTURE_COUNTS`) or a cost reason. Judged at the fixed 3840 reference whatever the caller's screen, so every
 * view plans the same. `tail` and `chosen` are the import plan's and the editor's, not found here. The caller
 * passes the slide as the hub stores it, after the lossless grid step and with its shape files named: a
 * converter's placeholders (`pptxgeom:<n>`) are shorter than the hub's names, and one E slide measured
 * 65,514 bytes emitted that the ladder stores past 64 KiB.
 */
export function pictureUnits(slide: Slide, cost?: CostReasons): PicturePlan {
  const drawn = slideContent(slide).objects;
  const pictures = new Set<string>();
  let characters = 0;
  let families = 0;
  let sizeScales = 0;
  for (const o of drawn) {
    if (!isObj(o)) continue;
    if (o.type === 'image' && typeof o.mediaId === 'string') pictures.add(o.mediaId);
    if (o.type !== 'text') continue;
    if (o.id !== slide.lyricObjectId && typeof o.text === 'string')
      characters = Math.max(characters, o.text.length);
    const fams = new Set<string>();
    const scales = new Set<number>();
    for (const r of Array.isArray(o.runs) ? o.runs : []) {
      const k = famKey(r?.fontFamily);
      if (k) fams.add(k);
      if (typeof r?.sizeScale === 'number') scales.add(r.sizeScale);
    }
    for (const p of Array.isArray(o.paras) ? o.paras : []) {
      const k = famKey(p?.bullet?.fontFamily);
      if (k) fams.add(k);
    }
    families = Math.max(families, fams.size);
    sizeScales = Math.max(sizeScales, scales.size);
  }
  const counts = {
    objects: drawn.length,
    pictures: pictures.size,
    bytes: jsonBytes(slide),
    characters,
    families,
    sizeScales,
  };
  const over: PictureOver[] = [];
  if (counts.bytes > SIZE_BUDGETS.slideMax) over.push('bytes');
  for (const k of Object.keys(PICTURE_COUNTS) as (keyof typeof PICTURE_COUNTS)[])
    if (counts[k] > PICTURE_COUNTS[k]) over.push(k);
  for (const r of cost?.(slide, PRERENDER_FRAME) ?? [])
    if (typeof r === 'string' && r && !over.includes(r)) over.push(r);
  const why: PicturePlan['why'] = [];
  if (over.includes('bytes')) why.push('bytes');
  if (over.some((r) => r !== 'bytes')) why.push('count');
  return { why, over, counts };
}

// ---------------------------------------------------------------------------------------------------------
// Which slides get a record in the first release (design/29 §1.1, Q24.b)

/**
 * The one gate Q24.a (a heavy slide with something that moves in it) flips. Off: a slide with an anchor is not
 * eligible, `planRecord` writes `live: []` and leaves a record that has a live set alone. On (B2, 0.14.0, ADR 0018):
 * an anchored slide is eligible when one live draw holds its live set (`livePlan`), and `planRecord` writes and
 * refreshes that set. It is the `auto` answer of the hub's ORDO_PRERENDER_MOVING; every production caller passes the
 * hub's answer as `anchored`, so this constant decides only where no hub answers (tests, the census, the demo).
 */
export const PRERENDER_ANCHORED = true;

/**
 * The one gate for slide files (design/29 §1.2): a heavy slide kept as a head and pages with a bounded stand-in.
 * Read by one place, the importer's `wholeFilesFor` (a slide over 1,000 objects, Q54), and by nothing in this
 * module: `withFullSlide` keeps the file branch whatever it says, so its tests and the hub's helper stay as they
 * are. The release that turns slide files on flips it with `PRERENDER_ON`.
 */
export const PRERENDER_FILES = false;

/** What stops a slide from getting a picture in this release: something in it that moves or steps. */
export type EasyAnchorKind = 'play' | 'steps' | 'lyric' | 'background';
/** An anchor: an object id, or for a background the media id. */
export type EasyAnchor = { id: string; kind: EasyAnchorKind };

/** What `easyPlan` and `planRecord` read besides the slide. */
export type EasyOptions = {
  /** The kind of presentation the slide is in: the lyric box is an anchor in a `song` only (Q25.a). */
  kind?: PresentationKind;
  /**
   * Whether a media file moves (a video). Every production caller passes it (Q25.c.b, decided: only a video counts
   * as a moving background, so a slide's own background picture keeps nothing out). Without it, or when it answers
   * `undefined` or throws, an own background is an anchor: only a media the caller knows to be a still passes.
   */
  isMotion?: (mediaId: string) => boolean | undefined;
  /**
   * The slide's size as its store counts it, for a writer whose copy is not yet in the stored form (the client's
   * `pptxgeom:<n>` placeholders are shorter than the hub's names). Given the slide as drawn and without its own
   * record; an answer that is not a finite number of at least 0, or a throw, counts as the JSON size.
   */
  size?: (slide: Slide) => number;
  /** 'song' (the default): the lyric box is an anchor in a song only; 'any': in every deck (Q25.b). */
  lyric?: 'song' | 'any';
  /** The gate of `PRERENDER_ANCHORED`, for tests, the census and Q24.a; no production caller passes it. */
  anchored?: boolean;
  /** Where an object can draw, for the live set under the gate (the renderer's `objectBounds` where at hand). */
  reach?: Reach;
};

/** Which slides get a record, and why: `pictureUnits`' counts, cut down to what a flat picture can fix. */
export type EasyPlan = {
  /** No anchor (or the gate is on): the slide may get a picture. */
  eligible: boolean;
  /** `eligible` and heavy: the slide gets a record (what both writers need). */
  record: boolean;
  /** Everything in the slide that moves or steps, in drawn order, the background last; listed even when the gate is on. */
  anchors: EasyAnchor[];
  /** `bytes` (stored over 64 KiB) and `count` (over 200 drawn objects or 16 distinct pictures), in that order. */
  why: ('bytes' | 'count')[];
  /** Every bound passed, the unfixable ones included (a box over 10,000 characters, 16 families, 64 size scales). */
  over: PictureOver[];
  counts: PicturePlan['counts'];
  /**
   * B2 (Q24.a): with the gate on and the slide eligible, the live set its record carries (`livePlan`); `[]` when
   * no object anchors it (an own background only). Absent with the gate off.
   */
  live?: string[];
};

const NO_COUNTS: PicturePlan['counts'] = {
  objects: 0,
  pictures: 0,
  bytes: 0,
  characters: 0,
  families: 0,
  sizeScales: 0,
};

/** The anchors of the drawn objects, then the slide's own background. */
function easyAnchors(slide: Slide, drawn: readonly SlideObject[], opts: EasyOptions): EasyAnchor[] {
  const out: EasyAnchor[] = [];
  const lyricRule = (opts.lyric ?? 'song') === 'any' || opts.kind === 'song';
  for (const o of drawn) {
    if (!isObj(o)) continue;
    const id = idOf(o);
    if (!id) continue;
    if (lyricRule && id === slide.lyricObjectId) out.push({ id, kind: 'lyric' });
    else if (o.type === 'image' && isObj(o.play)) out.push({ id, kind: 'play' });
    else if (hasSteps(o)) out.push({ id, kind: 'steps' });
  }
  const bg = slide.backgroundMediaId;
  if (typeof bg === 'string' && bg) {
    let still = false;
    try {
      still = opts.isMotion?.(bg) === false;
    } catch {
      // A callback that cannot tell is no proof that the media does not move.
    }
    if (!still) out.push({ id: bg, kind: 'background' });
  }
  return out;
}

/**
 * Which slides get a record in the first release (Q24.b): a heavy slide in which nothing moves or steps. Both
 * writers, the PowerPoint import and the editor's save, ask this one function (through `planRecord`), so a slide
 * never flips between "has a picture" and "has none" because of who looked. Pure; never throws; no I/O.
 *
 * - DRAWN: everything is read from `slideContent(slide).objects`, what the screens draw, never from the raw
 *   objects (a slide set to show its PowerPoint picture stores its imported objects and draws the operator's).
 * - ANCHORS (design/29 §1.5), one entry per object in drawn order, the precedence of `liveAnchors` (lyric box,
 *   then playing picture, then step-by-step text): an in-slide picture with `play` (a playing video or picture);
 *   text with a hidden paragraph (`TextPara.hidden`); the lyric box, in a `song` only (Q25.a: ordo marks the main
 *   text of nearly every PowerPoint slide as its lyric box, and a picture is only used where a screen shows the
 *   slide as drawn, never in the lyric-only looks); and, last, the slide's own `backgroundMediaId` unless the
 *   caller says it is a still (Q25.c.b: only a video counts as moving). The presentation's shared background is
 *   not a slide's own and is never read. An anchor keeps the slide out of this release ("an anchored slide stays
 *   exactly as today", Q24.b); it is a gate, never a stored reason, so an anchored slide still gets its `why`,
 *   `over` and `counts` (the census and Q24.a/Q24.c read them). No cap on the number of anchors.
 * - WHY: only what a flat picture can fix. `bytes`: stored over 64 KiB (Q26.c), measured on the slide as drawn
 *   and WITHOUT its own record, so the answer is a pure function of the content: a record adds about 40 bytes,
 *   and within that band of 64 KiB a slide would otherwise answer differently with it and without it, so the
 *   importer (no record yet) and the editor (a record already) could disagree. `count`: more than 200 drawn
 *   objects or 16 distinct pictures (Q26.a: what the screens cut today). The other bounds `pictureUnits` knows (a
 *   box over 10,000 characters, 16 families, 64 size scales) stay in `over` and give no reason: a bake draws
 *   under the same per-object clamps. No cost reason (Q26.b: a slide that is only slow to draw gets none).
 * - A slide of any size the slide-file form can hold is judged by the same rules (Q54): the cost is one
 *   `jsonBytes` of the slide.
 */
export function easyPlan(slide: Slide, opts: EasyOptions = {}): EasyPlan {
  const none = (): EasyPlan => ({
    eligible: true,
    record: false,
    anchors: [],
    why: [],
    over: [],
    counts: { ...NO_COUNTS },
  });
  try {
    if (!isObj(slide)) return none();
    const o: EasyOptions = isObj(opts) ? opts : {};
    const drawn = slideContent(slide).objects;
    const anchors = easyAnchors(slide, drawn, o);
    const gateOn = (o.anchored ?? PRERENDER_ANCHORED) === true;
    // B2 (Q24.a): under the gate an anchored slide is eligible only when one live draw holds every anchor and
    // what lies above it (`livePlan`); otherwise it stays as today.
    let live: string[] | undefined;
    if (gateOn) {
      const lp = anchors.length ? livePlan(slide, o) : { live: [], ok: true };
      if (lp.ok) live = lp.live;
    }
    const eligible = anchors.length === 0 || live !== undefined;
    const liveField = gateOn && live !== undefined ? { live } : {};
    const base: Slide =
      slide.prerender === undefined && drawn === slide.objects
        ? slide
        : { ...slide, objects: drawn, prerender: undefined };
    let plan: PicturePlan;
    try {
      plan = pictureUnits(base);
    } catch {
      // A slide that cannot be measured (a cycle, a BigInt) is not planned.
      return { ...none(), eligible, anchors, ...liveField };
    }
    let bytes = plan.counts.bytes;
    if (o.size) {
      try {
        const n = o.size(base);
        if (typeof n === 'number' && Number.isFinite(n) && n >= 0) bytes = n;
      } catch {
        // The writer's own measure failed: the JSON size stands.
      }
    }
    const rest = plan.over.filter((r) => r !== 'bytes');
    const over: PictureOver[] = bytes > SIZE_BUDGETS.slideMax ? ['bytes', ...rest] : rest;
    const why: EasyPlan['why'] = [];
    if (over.includes('bytes')) why.push('bytes');
    if (over.includes('objects') || over.includes('pictures')) why.push('count');
    return {
      eligible,
      record: eligible && why.length > 0,
      anchors,
      why,
      over,
      counts: { ...plan.counts, bytes },
      ...liveField,
    };
  } catch {
    return none();
  }
}

/**
 * The `Slide.pptx.missing` entry of a slide the slide-file form could not hold (Q54: past 20,000 objects or 16 MiB,
 * W18): it keeps a plain bounded stand-in and never gets a record. Written by the importer's refused-slide path,
 * read here so that no later save, re-import or follow-up can give it one: a record without a file looks exactly
 * like an inline whole slide, and a baker would draw a picture of the stand-in as if it were the slide.
 */
export const PRERENDER_REFUSED_MISSING = 'slide:too-large';

/**
 * Whether a slide's record is this release's to write, refresh or remove: none yet, or `{ why, live }` with only
 * `bytes` and `count` for reasons, no slide file and no `uses`, and a live set only while the gate is on (a
 * record with a live set belongs to Q24.a, `tail` and `chosen` to the editor, a file to the slide-file form).
 */
function recordIsOurs(pre: unknown, gateOn: boolean): boolean {
  if (pre === undefined) return true;
  if (!isObj(pre) || !Array.isArray(pre.why) || !Array.isArray(pre.live)) return false;
  if (pre.file !== undefined || pre.uses !== undefined) return false;
  return pre.why.every((w) => w === 'bytes' || w === 'count') && (pre.live.length === 0 || gateOn);
}

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The one writer of the inline record of this release (the PowerPoint import, its re-import and follow-ups, the
 * editor's save): the slide with `prerender: { why, live: [] }` added when `easyPlan` says it gets one, refreshed
 * when its reasons changed, removed when it no longer needs one (it shrank, or something now moves in it).
 *
 * - IDENTITY: the SAME object when nothing changes (callers compare by identity, as the editor store does);
 *   otherwise a shallow copy that shares `objects` and every other field. Pure; never throws; the input is never
 *   mutated.
 * - OURS ONLY: a record that is not this release's (a slide file, `tail`, `chosen`, `uses`, a live set while
 *   `PRERENDER_ANCHORED` is off, a damaged record) and a slide the slide file refused (`PRERENDER_REFUSED_MISSING`)
 *   come back untouched, whatever the plan says. The file form and `tail`/`chosen` have their own writers
 *   (`withFullSlide`, the editor); this one only maintains the inline record, so the two never fight.
 * - IDEMPOTENT, and the record never changes the plan: `easyPlan` measures the slide without its record, so
 *   `planRecord(planRecord(s)) === planRecord(s)` and `easyPlan(planRecord(s))` equals `easyPlan(s)`.
 * - `live` is `[]` in this release and written explicitly, never absent; with the gate on it is
 *   `liveSet(slide, reach)` and is refreshed. Pass the same options as the other writer (`kind`, `isMotion`).
 */
export function planRecord(slide: Slide, opts: EasyOptions = {}): Slide {
  try {
    if (!isObj(slide)) return slide;
    const o: EasyOptions = isObj(opts) ? opts : {};
    const missing: unknown = slide.pptx?.missing;
    if (Array.isArray(missing) && missing.includes(PRERENDER_REFUSED_MISSING)) return slide;
    const gateOn = (o.anchored ?? PRERENDER_ANCHORED) === true;
    const pre: unknown = slide.prerender;
    if (!recordIsOurs(pre, gateOn)) return slide;
    const plan = easyPlan(slide, o);
    if (!plan.record) {
      if (pre === undefined) return slide;
      const { prerender: _, ...rest } = slide;
      return rest;
    }
    // B2 (Q24.a): with the gate on, the live set `easyPlan` judged (`livePlan`: every anchor live, no tier demotion).
    const live: string[] = gateOn ? (plan.live ?? []) : [];
    if (isObj(pre) && sameList(pre.why as unknown[], plan.why) && sameList(pre.live as unknown[], live))
      return slide;
    return { ...slide, prerender: { why: plan.why, live } };
  } catch {
    return slide;
  }
}

// ---------------------------------------------------------------------------------------------------------
// What stays live above the picture (design/29 §1.5)

/** An axis-aligned rect in logical px. */
export type Rect = { x: number; y: number; w: number; h: number };
/** Where an object can draw: the renderer's `objectBounds` where it is at hand, else `objectReach`. */
export type Reach = (o: SlideObject) => Rect;

const fin = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

/** The axis-aligned bounds of a box turned about its centre. */
function rotatedBounds(b: unknown): Rect {
  const box = isObj(b) ? b : {};
  const w = fin(box.w, 0, 1e6, 0);
  const h = fin(box.h, 0, 1e6, 0);
  const cx = fin(box.x, -1e6, 1e6, 0) + w / 2;
  const cy = fin(box.y, -1e6, 1e6, 0) + h / 2;
  const th = (fin(box.rotation, -36_000, 36_000, 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(th));
  const s = Math.abs(Math.sin(th));
  const hw = (w * c + h * s) / 2;
  const hh = (w * s + h * c) / 2;
  return { x: cx - hw, y: cy - hh, w: 2 * hw, h: 2 * hh };
}

/** How far a shadow, outline, glow or stroke of `x` reaches past its box (the renderer's `effectMargin` rule). */
function effectMargin(x: unknown): number {
  if (!isObj(x)) return 0;
  // A mitred text outline's corners reach up to the miter limit x its width; one that casts the shadow widens it.
  const ol = isObj(x.outline) ? x.outline : undefined;
  const line = ol ? fin(ol.width, 0, 1e4, 0) * (ol.join === 'miter' ? TEXT_MITER_LIMIT : 1) : 0;
  let m = line;
  const sh = x.shadow;
  if (isObj(sh))
    m = Math.max(
      m,
      Math.max(Math.abs(fin(sh.dx, -1e4, 1e4, 0)), Math.abs(fin(sh.dy, -1e4, 1e4, 0))) +
        2 * fin(sh.blur, 0, 1e4, 0) +
        (ol?.cast === true ? line : 0),
    );
  if (isObj(x.glow)) m = Math.max(m, 2 * fin(x.glow.radius, 0, 1e4, 0));
  if (isObj(x.stroke)) m = Math.max(m, fin(x.stroke.width, 0, 1e4, 0));
  return m;
}

/**
 * Where an object can draw, without the renderer: its turned box widened by its effects' reach and a pixel of
 * anti-aliasing. A geometry's own overflow (a callout's tail) needs the renderer's `objectBounds`, which the
 * converter and the editor pass as `liveSet`'s reach.
 */
export function objectReach(o: SlideObject): Rect {
  const r = rotatedBounds((o as { box?: unknown })?.box);
  const m = Math.max(effectMargin(o), o?.type === 'text' ? effectMargin(o.style) : 0) + 1;
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether a text object has build steps: a paragraph laid out but not yet shown (`TextPara.hidden`). */
function hasSteps(o: SlideObject): boolean {
  return o.type === 'text' && Array.isArray(o.paras) && o.paras.some((p) => p?.hidden === true);
}

/**
 * Which anchors `liveAnchors` lists. `lyric` (default true): the lyric box is one. B2's writers pass
 * `kind === 'song' || lyric === 'any'`, `easyAnchors`' rule (Q25.a), so a PowerPoint slide's lyric box is not
 * live outside a song and its B1 record and key stay as they are.
 */
export type LiveAnchorOptions = { lyric?: boolean };

/**
 * A slide's anchors, bottom first (design/29 §1.5): the lyric box, text with build steps and pictures that
 * play (an in-slide video, a motion background in the slide), at most `LIVE_PLAYING_MAX` playing and
 * `LIVE_ANCHORS_MAX` in all (past them, W24: a picture shows its still, a step-by-step text all its steps).
 */
export function liveAnchors(
  slide: Pick<Slide, 'objects' | 'lyricObjectId'> & Partial<Slide>,
  opts: LiveAnchorOptions = {},
): string[] {
  const out: string[] = [];
  let playing = 0;
  const lyric = opts.lyric !== false;
  // What comes, goes or moves (design/36) is drawn over the picture, never into it.
  const moves = animatedIds(slide);
  for (const o of slideContent(slide).objects) {
    if (!isObj(o) || out.length >= LIVE_ANCHORS_MAX) continue;
    const id = idOf(o);
    if (!id) continue;
    if (lyric && id === slide.lyricObjectId) out.push(id);
    else if (o.type === 'image' && isObj(o.play)) {
      if (playing < LIVE_PLAYING_MAX) {
        playing++;
        out.push(id);
      }
    } else if (hasSteps(o) || moves.has(id)) out.push(id);
  }
  return out;
}

/** The anchors among `anchors` with what lies above them and overlaps them; undefined past `PRERENDER_LIMITS.live`. */
function closure(
  objects: readonly SlideObject[],
  anchors: ReadonlySet<string>,
  reach: Reach,
): string[] | undefined {
  const live: string[] = [];
  const rects: Rect[] = [];
  for (const o of objects) {
    const id = idOf(o);
    if (!id) continue;
    const anchor = anchors.has(id);
    if (!anchor && !rects.length) continue;
    const r = reach(o);
    if (anchor || rects.some((x) => overlaps(r, x))) {
      if (live.length >= PRERENDER_LIMITS.live) return undefined;
      live.push(id);
      rects.push(r);
    }
  }
  return live;
}

/**
 * The live set (design/29 §1.5): the anchors plus every object above an anchor that overlaps it or overlaps an
 * object already live, with shadows and glows in its reach (`splitScene`'s rule, renderer `scene.ts`); bottom
 * first. Everything else is in the picture, under it: exact for source-over drawing. Past
 * `PRERENDER_LIMITS.live` ids the step-by-step texts, then the playing pictures, then the lyric box are drawn
 * into the picture instead, until it fits.
 */
export function liveSet(
  slide: Pick<Slide, 'objects' | 'lyricObjectId'> & Partial<Slide>,
  reach: Reach = objectReach,
  opts: LiveAnchorOptions = {},
): string[] {
  const objects = slideContent(slide).objects;
  const anchors = liveAnchors(slide, opts);
  if (!anchors.length) return [];
  const byId = new Map(objects.map((o) => [idOf(o), o]));
  const lyric = anchors.filter((id) => id === slide.lyricObjectId);
  const playing = anchors.filter((id) => byId.get(id)?.type === 'image');
  for (const tier of [anchors, [...lyric, ...playing], lyric]) {
    if (!tier.length) continue;
    const live = closure(objects, new Set(tier), reach);
    if (live) return live;
  }
  return [];
}

/** Whether `easyAnchors` calls the lyric box an anchor for these options (Q25.a): in a song, or `lyric: 'any'`. */
const lyricIsAnchor = (o: { kind?: PresentationKind; lyric?: 'song' | 'any' }): boolean =>
  o.lyric === 'any' || o.kind === 'song';

/** What one live draw over a picture may hold: the screens' live counts (`PICTURE_COUNTS`, the renderer's `CLAMP`). */
function liveCountsFit(
  objects: readonly SlideObject[],
  live: ReadonlySet<string>,
): 'objects' | 'pictures' | undefined {
  let n = 0;
  const pictures = new Set<string>();
  for (const o of objects) {
    if (!live.has(idOf(o))) continue;
    n++;
    if (o.type === 'image' && typeof o.mediaId === 'string') pictures.add(o.mediaId);
  }
  if (n > PICTURE_COUNTS.objects) return 'objects';
  if (pictures.size > PICTURE_COUNTS.pictures) return 'pictures';
  return undefined;
}

/** What `livePlan` found: the live set, and whether a record may carry it (else why not). */
export type LivePlan = { live: string[]; ok: boolean; why?: 'demoted' | 'objects' | 'pictures' | 'reach' };

/**
 * The live set a B2 record carries (Q24.a, ADR 0018): the object anchors `easyAnchors` lists (the lyric box only
 * in a song, Q25.a) and everything above that overlaps them (`liveSet`'s closure), with NO tier demotion: `ok`
 * only when every anchor is live (more than `LIVE_ANCHORS_MAX` anchors or `LIVE_PLAYING_MAX` playing pictures
 * would show a step from its first step or a still: `demoted`), the closure stays within `PRERENDER_LIMITS.live`
 * (`reach`) and one live draw holds it (`PICTURE_COUNTS` objects and distinct pictures). No object anchor (an own
 * background only): `{ live: [], ok: true }`. Pure; never throws.
 */
export function livePlan(slide: Slide, opts: EasyOptions = {}): LivePlan {
  try {
    if (!isObj(slide)) return { live: [], ok: false, why: 'reach' };
    const o: EasyOptions = isObj(opts) ? opts : {};
    const objects = slideContent(slide).objects;
    const lyric = lyricIsAnchor(o);
    const anchors: string[] = [];
    let playing = 0;
    for (const x of objects) {
      if (!isObj(x)) continue;
      const id = idOf(x);
      if (!id) continue;
      if (lyric && id === slide.lyricObjectId) anchors.push(id);
      else if (x.type === 'image' && isObj(x.play)) {
        playing++;
        anchors.push(id);
      } else if (hasSteps(x)) anchors.push(id);
    }
    if (!anchors.length) return { live: [], ok: true };
    if (anchors.length > LIVE_ANCHORS_MAX || playing > LIVE_PLAYING_MAX)
      return { live: [], ok: false, why: 'demoted' };
    const live = closure(objects, new Set(anchors), typeof o.reach === 'function' ? o.reach : objectReach);
    if (!live) return { live: [], ok: false, why: 'reach' };
    const over = liveCountsFit(objects, new Set(live));
    return over ? { live, ok: false, why: over } : { live, ok: true };
  } catch {
    return { live: [], ok: false, why: 'reach' };
  }
}

/**
 * Whether a stored live set still fits its slide (B2, ADR 0018), checked by every key site (the hub's keys job,
 * the operator's bake plan and bake job) before a live-set record is keyed: the editor does not re-plan, so an
 * edit can leave a set that no longer covers the anchors or is no longer closed, and such a record must never get
 * a picture (it is drawn live, as today). True when (a) every object anchor (the lyric box by `kind`/`lyric`, as
 * `livePlan`) is in `live`, within `LIVE_ANCHORS_MAX` and `LIVE_PLAYING_MAX`; (b) no object that is not live lies
 * above a live one and overlaps it (source-over compositing is then exact); (c) one live draw holds it
 * (`PICTURE_COUNTS`); (d) every id is a drawn object of `full`, once. `live: []` holds only with no anchor.
 * Bounded: a list past `PRERENDER_LIMITS.live` or a slide past `FILE_OBJECTS_MAX` objects is refused unread; the
 * cost is objects x live rect tests, run in the hub's pool or a worker, never on a live path. Pure; never throws.
 */
export function liveSetHolds(
  full: Slide,
  live: readonly string[],
  opts: { kind?: PresentationKind; lyric?: 'song' | 'any'; reach?: Reach } = {},
): boolean {
  try {
    if (!isObj(full) || !Array.isArray(live) || live.length > PRERENDER_LIMITS.live) return false;
    // More live objects than one live draw holds can never fit (`liveCountsFit`): refused before the walk, so the
    // walk's cost (objects x live) is at most FILE_OBJECTS_MAX x PICTURE_COUNTS.objects.
    if (live.length > PICTURE_COUNTS.objects) return false;
    const o = isObj(opts) ? opts : {};
    const ids = new Set<string>();
    for (const id of live) {
      if (typeof id !== 'string' || !id || ids.has(id)) return false;
      ids.add(id);
    }
    if (!Array.isArray(full.objects) || full.objects.length > FILE_OBJECTS_MAX) return false;
    const objects = slideContent(full).objects;
    const lyric = lyricIsAnchor(o);
    const reach: Reach = typeof o.reach === 'function' ? o.reach : objectReach;
    const below: Rect[] = [];
    // The live objects' bounding box (edges): a rect that misses it misses every live one, so the walk tests each
    // object once against it and only then against each live rect (B2 perf round 2: a slide whose other objects lie
    // away from its live set costs objects x 1 tests, not objects x live). A live reach with a NaN edge overlaps
    // nothing (`overlaps` compares false), so it is left out of the box.
    let ux0 = Number.POSITIVE_INFINITY;
    let uy0 = Number.POSITIVE_INFINITY;
    let ux1 = Number.NEGATIVE_INFINITY;
    let uy1 = Number.NEGATIVE_INFINITY;
    let seen = 0;
    let anchors = 0;
    let playing = 0;
    for (const x of objects) {
      if (!isObj(x)) continue;
      const id = idOf(x);
      const isLive = id !== '' && ids.has(id);
      if (id) {
        const anchor =
          (lyric && id === full.lyricObjectId) || (x.type === 'image' && isObj(x.play)) || hasSteps(x);
        if (anchor) {
          if (!isLive) return false;
          anchors++;
          if (!(lyric && id === full.lyricObjectId) && x.type === 'image' && isObj(x.play)) playing++;
        }
      }
      const r = isLive || below.length ? reach(x) : undefined;
      if (isLive) {
        seen++;
        const b = r as Rect;
        below.push(b);
        const x1 = b.x + b.w;
        const y1 = b.y + b.h;
        if (!Number.isNaN(b.x) && !Number.isNaN(b.y) && !Number.isNaN(x1) && !Number.isNaN(y1)) {
          ux0 = Math.min(ux0, b.x);
          uy0 = Math.min(uy0, b.y);
          ux1 = Math.max(ux1, x1);
          uy1 = Math.max(uy1, y1);
        }
      } else if (
        r &&
        r.x < ux1 &&
        ux0 < r.x + r.w &&
        r.y < uy1 &&
        uy0 < r.y + r.h &&
        below.some((b) => overlaps(r, b))
      )
        return false;
    }
    if (seen !== ids.size) return false;
    if (anchors > LIVE_ANCHORS_MAX || playing > LIVE_PLAYING_MAX) return false;
    return liveCountsFit(objects, ids) === undefined;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------
// The stand-in (design/29 §1.2)

/** A text object holding `text` in the plain style of `like`, at its box. */
function plainBox(id: string, like: SlideObject, text: string): TextObject {
  const base = like.type === 'shape' ? like.table?.base : undefined;
  const style: TextObject['style'] | undefined =
    like.type === 'text' ? like.style : isObj(base) ? (base as TextObject['style']) : undefined;
  return {
    id,
    type: 'text',
    box: like.box,
    text,
    style: style ?? { ...DEFAULT_LYRIC_STYLE, fontWeight: 400, fontSizePx: 24, align: 'left', valign: 'top' },
    opacity: 1,
  };
}

/** `text` cut into pieces of at most `STAND_IN_TEXT_MAX` characters, at a line break where one is near. */
function splitText(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > STAND_IN_TEXT_MAX) {
    let cut = rest.lastIndexOf('\n', STAND_IN_TEXT_MAX);
    if (cut < STAND_IN_TEXT_MAX / 2) cut = STAND_IN_TEXT_MAX;
    // Never between the halves of a surrogate pair.
    const c = rest.charCodeAt(cut - 1);
    if (cut === STAND_IN_TEXT_MAX && c >= 0xd800 && c <= 0xdbff) cut--;
    out.push(rest.slice(0, cut));
    rest = rest.slice(rest[cut] === '\n' ? cut + 1 : cut);
  }
  out.push(rest);
  return out;
}

/** The text of a simplified object a stand-in would merge (a text box's, a table's cells'). */
const textOf = (o: SlideObject): string =>
  o.type === 'text' ? o.text : o.type === 'shape' ? tableText(o.table) : '';

/** The area of an object's box. */
const areaOf = (o: SlideObject): number => fin(o?.box?.w, 0, 1e6, 0) * fin(o?.box?.h, 0, 1e6, 0);

/**
 * The stand-in of a full slide (design/29 §1.2): the live objects whole, then the simplified rest
 * (`minimalSlide`: text and tables plain, pictures as they are, the background as its colour), capped to what a
 * screen draws at once (`PICTURE_COUNTS` objects and pictures): live first, then text, then pictures by area,
 * kept in z order. Text that does not fit is merged into plain boxes of at most 20,000 characters within the cap
 * (only past that is it cut, W5). Every other field is the full slide's: notes, cues, timing, provenance. What an
 * older build draws, what every reader reads (search, cue labels, Stage, lyric-only looks, Bottom-Third Stream)
 * and what a screen draws with neither the file nor the picture. `prerender.live` is set to `live`.
 */
export function standInOf(full: Slide, live: readonly string[]): Slide {
  const objects = objectsOf(full);
  const liveIds = new Set(live);
  const rest = objects.filter((o) => !liveIds.has(idOf(o)));
  // `minimalSlide` keeps ids and order: walk its result against the rest to know each one's z position.
  const minimal = objectsOf(minimalSlide({ ...full, objects: rest }));
  type Kept = { z: number; o: SlideObject; kind: 'live' | 'bg' | 'text' | 'picture' };
  const all: Kept[] = [];
  const zOf = new Map<SlideObject, number>(objects.map((o, z) => [o, z]));
  for (const o of objects) if (liveIds.has(idOf(o))) all.push({ z: zOf.get(o)!, o, kind: 'live' });
  let j = 0;
  for (const m of minimal) {
    while (j < rest.length && idOf(rest[j]) !== idOf(m)) j++;
    const z = j < rest.length ? zOf.get(rest[j]!)! : objects.length;
    j++;
    const kind =
      m.type === 'image' ? 'picture' : m.type === 'text' || (m.type === 'shape' && m.table) ? 'text' : 'bg';
    all.push({ z, o: m, kind });
  }
  const chosen: Kept[] = [];
  const media = new Set<string>();
  const room = () => PICTURE_COUNTS.objects - chosen.length;
  const fitsMedia = (o: SlideObject) =>
    o.type !== 'image' || media.has(o.mediaId) || media.size < PICTURE_COUNTS.pictures;
  const take = (k: Kept) => {
    chosen.push(k);
    if (k.o.type === 'image') media.add(k.o.mediaId);
  };
  for (const k of all.filter((k) => k.kind === 'bg')) if (room() > 0) take(k);
  // The live objects: the anchors first (the lyric box, the playing pictures), then the rest bottom first.
  const anchors = new Set(liveAnchors(full));
  const liveKept = all.filter((k) => k.kind === 'live');
  for (const k of [
    ...liveKept.filter((k) => anchors.has(idOf(k.o))),
    ...liveKept.filter((k) => !anchors.has(idOf(k.o))),
  ])
    if (room() > 0 && fitsMedia(k.o)) take(k);
  // Text: whole boxes while they fit, the rest merged into plain boxes of at most 20,000 characters.
  const texts = all.filter((k) => k.kind === 'text').sort((a, b) => a.z - b.z);
  const boxesFor = (from: number) => {
    let n = 0;
    for (let i = from; i < texts.length; i++) n += textOf(texts[i]!.o).length + 1;
    return n ? Math.ceil(n / STAND_IN_TEXT_MAX) : 0;
  };
  let whole = Math.min(texts.length, room());
  while (whole > 0 && whole + boxesFor(whole) > room()) whole--;
  for (const k of texts.slice(0, whole)) take(k);
  const merged = texts.slice(whole);
  if (merged.length) {
    const joined = merged.map((k) => textOf(k.o)).join('\n');
    const used = new Set(objects.map(idOf));
    const pieces = splitText(joined).slice(0, Math.max(0, room()));
    let at = 0;
    pieces.forEach((piece, n) => {
      // Each piece sits at the box of the first object whose text it starts in.
      let first = merged[0]!;
      let pos = 0;
      for (const k of merged) {
        if (pos > at) break;
        first = k;
        pos += textOf(k.o).length + 1;
      }
      at += piece.length + 1;
      const base = `${idOf(first.o).slice(0, 180)}~${n + 1}`;
      let id = base;
      for (let i = 2; used.has(id); i++) id = `${base}.${i}`;
      used.add(id);
      take({ z: first.z + n / (pieces.length + 1), o: plainBox(id, first.o, piece), kind: 'text' });
    });
  }
  // Pictures by area, the largest first, within the distinct-picture cap.
  const pics = all.filter((k) => k.kind === 'picture').sort((a, b) => areaOf(b.o) - areaOf(a.o) || a.z - b.z);
  for (const k of pics) if (room() > 0 && fitsMedia(k.o)) take(k);
  const out = chosen.sort((a, b) => a.z - b.z).map((k) => k.o);
  const kept = new Set(out.map(idOf));
  const { lyricObjectId, prerender, ...restFields } = full;
  const record: SlidePrerender = { ...(prerender ?? { why: [] }), live: [...live] };
  return {
    ...restFields,
    objects: out,
    ...(lyricObjectId && kept.has(lyricObjectId) ? { lyricObjectId } : {}),
    prerender: record,
  };
}

// ---------------------------------------------------------------------------------------------------------
// The picture's key (design/29 §1.2)

/** A picture's fields drawn only while `PICTURE_FX_ON` (B5 Part B): left out of the drawn part while it is off. */
const PICTURE_FX_FIELDS = /* @__PURE__ */ new Set(['reflection', 'innerShadow']);

/** Fields of an object that never change what it draws: left out of the drawn part. */
const UNDRAWN = /* @__PURE__ */ new Set(['id', 'origin', 'locked', 'lock', 'alt', 'link']);

/** Whether a stored geometry holds `adjWide` pairs (M9), which a build with `ADJ_WIDE_ON` draws by name. */
function hasAdjWide(g: unknown): boolean {
  if (!g || typeof g !== 'object') return false;
  const wide = (g as { adjWide?: unknown }).adjWide;
  return Array.isArray(wide) && wide.length > 0;
}

/** BT1: whether a text's style or any of its runs sets a non-zero letter spacing. */
function spacedText(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  if (typeof style.letterSpacing === 'number' && style.letterSpacing !== 0) return true;
  return (Array.isArray(o.runs) ? o.runs : []).some(
    (r) => isObj(r) && typeof r.letterSpacing === 'number' && r.letterSpacing !== 0,
  );
}

/** BT2: whether a text has the Boxed look (`style.fill`) and something to draw. */
function boxedText(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  return isObj(style.fill) && typeof o.text === 'string' && o.text.trim() !== '';
}

/** Judge-40 B: whether a text has a glow and an outline (its style's or a run's), which the glow is cast around. */
function glowOutlinedText(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  if (!isObj(style.glow)) return false;
  if (isObj(style.outline)) return true;
  return (Array.isArray(o.runs) ? o.runs : []).some((r) => isObj(r) && isObj(r.outline));
}

/** 0.16.0 N4: a shrink-to-fit text still carrying its import's mark (`TextStyle.fitHold`). */
function heldFit(o: Record<string, unknown>): boolean {
  return isObj(o.style) && o.style.autofit === 'shrink' && o.style.fitHold === true;
}

/**
 * A shrink-to-fit text in the office line model with a proportional spacing other than single (a paragraph's
 * `lineSpacing`, else the box's `lineHeight` / 1.2): the lines the fit floor keeps (renderer `officeLine`).
 */
function shrinkText(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  if (style.autofit !== 'shrink' || style.lineModel !== 'office') return false;
  const single = (p: unknown) => typeof p !== 'number' || p <= 0 || Math.abs(p - 1) <= 1e-9;
  const box = typeof style.lineHeight === 'number' ? style.lineHeight / 1.2 : 1;
  const paras = Array.isArray(o.paras) ? o.paras : [];
  const text = typeof o.text === 'string' ? o.text : '';
  let count = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) count++;
  for (let i = 0; i < count; i++) {
    const p = paras[i];
    const own = isObj(p) && typeof p.lineSpacing === 'number' ? p.lineSpacing : undefined;
    if (!single(own ?? box)) return true;
  }
  return false;
}

/**
 * 0.16.0 N8: a text whose box is shorter than its top and bottom insets (`insets`, else `padding` on each side) and
 * that is not top-anchored: its anchor is placed with the inner height as it is (below 1 px).
 */
function insetOverflow(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  const box = isObj(o.box) ? o.box : {};
  if (style.valign === 'top' || typeof box.h !== 'number') return false;
  const pad = typeof style.padding === 'number' ? style.padding : 0;
  const ins = isObj(style.insets) ? style.insets : undefined;
  const t = ins && typeof ins.t === 'number' ? ins.t : pad;
  const b = ins && typeof ins.b === 'number' ? ins.b : pad;
  return box.h - t - b < 1;
}

/**
 * Judge-40 check gochk-3: whether a table's cells glow around an outline. A cell is painted with the table's base
 * style (`cellTextStyle` keeps its glow and outline; a cell style sets neither), its runs with the run styles, so the
 * base's glow is cast around the base's outline or a run style's.
 */
function glowOutlinedTable(t: unknown): boolean {
  if (!isObj(t) || !isObj(t.base) || !isObj(t.base.glow)) return false;
  if (isObj(t.base.outline)) return true;
  return (Array.isArray(t.runStyles) ? t.runStyles : []).some((r) => isObj(r) && isObj(r.outline));
}

/** Judge-40 D: whether a text has an outline (its style's or a run's). */
function outlinedText(o: Record<string, unknown>): boolean {
  const style = isObj(o.style) ? o.style : {};
  if (isObj(style.outline)) return true;
  return (Array.isArray(o.runs) ? o.runs : []).some((r) => isObj(r) && isObj(r.outline));
}

/** N7: whether a chart has a group the PowerPoint look lays out otherwise (any but a pie or doughnut). */
function lookedChart(chart: unknown): boolean {
  const groups = isObj(chart) && Array.isArray(chart.groups) ? chart.groups : [];
  return groups.some((g) => isObj(g) && g.kind !== 'pie' && g.kind !== 'doughnut');
}

/** What the picture draws: the slide's picture under its objects (`slideContent`), and the objects not live. */
export type DrawnPart = { picture?: string; objects: Record<string, unknown>[] };

/**
 * The drawn part of a full slide (design/29 §1.2): its picture (`slideContent`: a reference picture or an
 * imported page) and the objects the picture draws, bottom first, without the live set and without each
 * object's id, origin and lock, which never change a pixel. With WordArt off (`opts.wordart`, default
 * `WORDART_ON`) a text's warp is left out too: every path then draws it flat; with picture effects off
 * (`opts.pictureFx`, default `PICTURE_FX_ON`) a picture's reflection and inner shadow are left out: no path draws
 * them then (B2-B5 plan §4.2 fix 6). So a picture baked bent or with effects while a switch was on never matches
 * the key, nor stands in, once it is off; a slide without them has the same drawn part either way. With the warp
 * outline switch on too (`opts.warpOutline`, default `WARP_OUTLINE_ON`, C3 X2) a warped text carries `warpDraw: 2`.
 * With charts on (`opts.charts`, default `CHART_ON`, track K) a shape holding `chart` carries `chartDraw: 1`: the chart
 * drawer draws it, so a picture of its legacy rect (0.14.0, or the switch off) never matches; off, the part is 0.14.0's.
 * With `adjWide` drawn (`opts.adjWide`, default `ADJ_WIDE_ON`, track S) a shape whose `geom`, or a picture whose `mask`,
 * holds `adjWide` pairs carries `adjDraw: 1`: such a geometry is drawn at the wide angle, not at the clamped one in
 * `adj` that 0.14.0 (or the switch off) drew, so neither build's picture matches the other's key.
 * 0.16.0 BT1/BT2 (key, not version): with WordArt on, a warped text with a non-zero letter spacing carries
 * `warpSpacing: 1` while `opts.warpSpacing` (default `WARP_SPACING_ON`) is on, and a warped Boxed text with non-blank
 * text carries `warpBox: 1` while `opts.warpBox` (default `WARP_BOX_ON`) is on.
 * Judge-40 B (key, not version; a fix that defaults on): a text with a glow and an outline (its style's or a run's),
 * flat or bent, and a table whose base glows around its base's or a run style's outline (its cells are painted with the
 * base), carry `glowOutline: 1` while `opts.glowOutline` (default `GLOW_AROUND_OUTLINE_ON`) is on: its glow is
 * cast from the outlined letter, so a picture drawn before the fix (or with the switch off) never matches. Judge-40 D
 * (the same): with WordArt on, a warped text with an outline carries `warpStroke: 1` while `opts.evenOutline` (default
 * `EVEN_BENT_OUTLINE_ON`) is on: its outline is stroked at an even width. Judge-40 check gochk-2 (the same): such a
 * glowing outlined text or table carries `glowBlur: 1` too while `opts.glowBlur` (default `GLOW_REDUCED_BLUR_ON`) is on:
 * its glow is blurred at a reduced resolution and enlarged.
 * N7 (the same): with charts on, a chart shape with a group other than a pie or doughnut carries `chartLook: 1` while
 * `opts.chartLook` (default `CHART_LOOK_ON`) is on: its bars, axis and legend keys are laid out as PowerPoint does.
 * A chart laid out at PowerPoint's measures (`pptChart`: any but the progress bar) carries `chartPpt: 1` while
 * `opts.chartPpt` (default `CHART_PPT_ON`) is on, and `chartFit: 1` with it (key, not version; no switch of its own): a
 * long name under a column is cut to its band, and the rings of a pie have a colour for each slice. An imported text with a raised run or a blank bullet carries
 * `textPpt: 1` while `opts.textPpt` (default `TEXT_PPT_ON`) is on.
 * Ordo's own progress chart with its goal in the label carries `chartGoal: 1` too (`goalLabelled`; key, not version): the label
 * says the amount before the goal.
 * Text with a mitred outline carries `textMiter`, the limit it is stroked with (key, not version; no switch).
 */
export function drawnPart(
  full: Slide,
  live: readonly string[] = full.prerender?.live ?? [],
  opts: {
    wordart?: boolean;
    pictureFx?: boolean;
    warpOutline?: boolean;
    charts?: boolean;
    adjWide?: boolean;
    warpSpacing?: boolean;
    warpBox?: boolean;
    /** Judge-40 B: whether a glow is cast from the outlined letter (default `GLOW_AROUND_OUTLINE_ON`). */
    glowOutline?: boolean;
    /** Judge-40 D: whether bent text's outline is stroked at an even width (default `EVEN_BENT_OUTLINE_ON`). */
    evenOutline?: boolean;
    /** Judge-40 check gochk-2: whether a glow cast around an outline is blurred reduced (default `GLOW_REDUCED_BLUR_ON`). */
    glowBlur?: boolean;
    /** 0.18 ET6: whether a chart's own shadow is drawn (default `PROGRESS_LOOK_ON`). */
    progressLook?: boolean;
    /** 0.16.0 HD-2: whether a `vert` / `vert270` table cell is drawn turned (default `TABLE_VERT_ON`). */
    tableVert?: boolean;
    /** 0.16.0 N4: whether a `fitHold` box is drawn at its stored scale (default `STORED_FIT_HOLD_ON`). */
    fitHold?: boolean;
    /** Owner answer "Keep stored scale": a `fitHold` box keeps its scale on a substituted face (`FIT_HOLD_SUBSTITUTES_ON`, off). */
    fitHoldSubstitutes?: boolean;
    /** 0.16.0 N8: whether text overflows from the anchor of a box narrower than its insets (`INSET_ANCHOR_ON`). */
    insetAnchor?: boolean;
    /** 0.16.0 N4 note: whether ordo's fit keeps lines at or above single spacing (`FIT_LINE_FLOOR_ON`). */
    fitFloor?: boolean;
    /** N7: whether charts are laid out as PowerPoint does (default `CHART_LOOK_ON`). */
    chartLook?: boolean;
    /** Whether charts are laid out at PowerPoint's measures (default `CHART_PPT_ON`). */
    chartPpt?: boolean;
    /** Whether an imported text's raised runs and blank bullets take PowerPoint's room (default `TEXT_PPT_ON`). */
    textPpt?: boolean;
  } = {},
): DrawnPart {
  const c = slideContent(full);
  const liveIds = new Set(live);
  const flatWarps = !(opts.wordart ?? WORDART_ON);
  // C3 X2 (owner question 2, default: key, not version): warped text drawn from mapped outlines and the measured line
  // box keys anew, so only warped slides' pictures are made again; every other picture keeps its key.
  const outlined = !flatWarps && (opts.warpOutline ?? WARP_OUTLINE_ON);
  const plainPictures = !(opts.pictureFx ?? PICTURE_FX_ON);
  const charts = opts.charts ?? CHART_ON;
  const adjWide = opts.adjWide ?? ADJ_WIDE_ON;
  const warpSpacing = !flatWarps && (opts.warpSpacing ?? WARP_SPACING_ON);
  const warpBox = !flatWarps && (opts.warpBox ?? WARP_BOX_ON);
  const glowOutline = opts.glowOutline ?? GLOW_AROUND_OUTLINE_ON;
  const evenOutline = !flatWarps && (opts.evenOutline ?? EVEN_BENT_OUTLINE_ON);
  const glowBlur = glowOutline && (opts.glowBlur ?? GLOW_REDUCED_BLUR_ON);
  const progressLook = charts && (opts.progressLook ?? PROGRESS_LOOK_ON);
  const tableVert = opts.tableVert ?? TABLE_VERT_ON;
  const fitHold = opts.fitHold ?? STORED_FIT_HOLD_ON;
  const fitHoldFace = fitHold && (opts.fitHoldSubstitutes ?? FIT_HOLD_SUBSTITUTES_ON);
  const insetAnchor = opts.insetAnchor ?? INSET_ANCHOR_ON;
  const fitFloor = opts.fitFloor ?? FIT_LINE_FLOOR_ON;
  const chartLook = charts && (opts.chartLook ?? CHART_LOOK_ON);
  const chartPpt = charts && (opts.chartPpt ?? CHART_PPT_ON);
  const textPpt = opts.textPpt ?? TEXT_PPT_ON;
  const objects: Record<string, unknown>[] = [];
  for (const o of c.objects) {
    if (!isObj(o) || liveIds.has(idOf(o))) continue;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o))
      if (
        !UNDRAWN.has(k) &&
        !(flatWarps && k === 'warp' && o.type === 'text') &&
        !(plainPictures && o.type === 'image' && PICTURE_FX_FIELDS.has(k))
      )
        out[k] = v;
    if (outlined && o.type === 'text' && o.warp !== undefined) out.warpDraw = 2;
    if (warpSpacing && o.type === 'text' && o.warp !== undefined && spacedText(o)) out.warpSpacing = 1;
    if (warpBox && o.type === 'text' && o.warp !== undefined && boxedText(o)) out.warpBox = 1;
    if (glowOutline && o.type === 'text' && glowOutlinedText(o)) out.glowOutline = 1;
    if (glowOutline && o.type === 'shape' && glowOutlinedTable((o as { table?: unknown }).table))
      out.glowOutline = 1;
    // Judge-40 check gochk-2: the glow cast around an outline blurred at a reduced resolution (only such a cast is).
    if (glowBlur && out.glowOutline === 1) out.glowBlur = 1;
    if (evenOutline && o.type === 'text' && o.warp !== undefined && outlinedText(o)) out.warpStroke = 1;
    if (charts && o.type === 'shape' && o.chart !== undefined) out.chartDraw = 1;
    // N7: a chart laid out as PowerPoint does; off, the layout of before, so the keys differ.
    if (chartLook && o.type === 'shape' && lookedChart(o.chart)) out.chartLook = 1;
    if (chartPpt && o.type === 'shape' && pptChart(o.chart as Parameters<typeof pptChart>[0])) {
      out.chartPpt = 1;
      out.chartFit = 1;
      if (goalLabelled(o.chart as Parameters<typeof goalLabelled>[0])) out.chartGoal = 1;
    }
    // 0.18 ET6: a chart drawn with its own shadow; without the switch its shadow is not drawn, so the keys differ.
    if (progressLook && o.type === 'shape' && o.chart !== undefined && o.shadow !== undefined)
      out.chartShadow = 1;
    // 0.16.0 HD-2 (review tests-1): a table with a turned cell; off, its text is drawn horizontally, so the keys differ.
    if (tableVert && o.type === 'shape' && turnedTable((o as { table?: unknown }).table)) out.tableVert = 1;
    // 0.16.0 N4, N8 and the fit floor: a text these switches draw otherwise; off, the keys are 0.16.0's before them.
    if (o.type === 'text') {
      const held = fitHold && heldFit(o);
      if (held) out.fitHold = 1;
      // Owner answer "Keep stored scale": a held box keeps its stored scale on a substituted face too. Whether its face
      // is substituted is the drawer's to know (`metricMatch`), so every held box keys anew; off (0.16.0's default,
      // owner answer "Turn it off"), the keys of before.
      if (held && fitHoldFace) out.fitHoldFace = 1;
      if (insetAnchor && insetOverflow(o)) out.insetAnchor = 1;
      if (fitFloor && !held && shrinkText(o)) out.fitFloor = 1;
      if (textPpt && pptMeasured(o)) out.textPpt = 1;
    }
    if (
      adjWide &&
      (hasAdjWide(o.type === 'shape' ? o.geom : undefined) || hasAdjWide((o as { mask?: unknown }).mask))
    )
      out.adjDraw = 1;
    if (mitredText(o)) out.textMiter = TEXT_MITER_LIMIT;
    objects.push(out);
  }
  return { ...(c.pictureMediaId ? { picture: c.pictureMediaId } : {}), objects };
}

/**
 * 0.16.0 HD-2: whether a table has a cell whose style entry is `vert` or `vert270` (the cells TABLE_VERT_ON turns,
 * renderer `cellTurn`; `eaVert` stays horizontal). Defensive: the stored table is not parsed here.
 */
function turnedTable(t: unknown): boolean {
  if (!t || typeof t !== 'object') return false;
  const { cells, styles } = t as { cells?: unknown; styles?: unknown };
  if (!Array.isArray(cells) || !Array.isArray(styles) || !styles.length) return false;
  const turned = new Set<number>();
  styles.forEach((st, i) => {
    const v = st && typeof st === 'object' ? (st as { vert?: unknown }).vert : undefined;
    if (v === 'vert' || v === 'vert270') turned.add(i);
  });
  if (!turned.size) return false;
  for (const c of cells) {
    const i = c && typeof c === 'object' ? (c as { style?: unknown }).style : undefined;
    if (typeof i === 'number' && turned.has(i)) return true;
  }
  return false;
}

/** What a picture's key is computed from besides the slide: the library's files and faces. */
export type PictureInputs = {
  /** The file a drawn picture decodes (`stillFile(media).hash`: an image's delivery, a video's poster). */
  mediaFile(mediaId: string): string | undefined;
  /**
   * The faces the drawers have: the library's, bundled ones included, and deck-embedded ones (`Font.scope`, B3; the
   * hub lists those only while ORDO_EMBEDDED_FONTS is on). `scale`: a font match drawn at another size (`scaleField`).
   */
  fonts: readonly { family: string; file: { hash: string }; scope?: string; scale?: number }[];
  /**
   * The slide's presentation (B3 embedded fonts): its deck-embedded faces join the key's faces, and the key's scope is
   * this id, only when one of them is of a family the picture's text resolves through; otherwise the scope is '' and
   * the key is the library's (plan §4.2 fix 1: a deck without embedded faces keeps its key). Absent: ''.
   */
  scope?: string;
  /** false: the variant without the slide's backdrops, for a background override (question 5). */
  backdrops?: boolean;
  /** B3 WordArt: whether warps are drawn bent (default `WORDART_ON`; `drawnPart`). Injected by tests only. */
  wordart?: boolean;
  /** B5 Part B: whether pictures' reflections and inner shadows are drawn (default `PICTURE_FX_ON`; `drawnPart`). Tests only. */
  pictureFx?: boolean;
  /** C3 X2: whether warped text is drawn from mapped outlines (default `WARP_OUTLINE_ON`; `drawnPart`). Tests only. */
  warpOutline?: boolean;
  /** Track K: whether charts are drawn by the chart drawer (default `CHART_ON`; `drawnPart`). Tests only. */
  charts?: boolean;
  /** Track S: whether `adjWide` is drawn by name (default `ADJ_WIDE_ON`; `drawnPart`). Tests only. */
  adjWide?: boolean;
  /** 0.16.0 BT1: letter spacing on bent text (default `WARP_SPACING_ON`; `drawnPart`). Tests only. */
  warpSpacing?: boolean;
  /** 0.16.0 BT2: the Boxed look on bent text (default `WARP_BOX_ON`; `drawnPart`). Tests only. */
  warpBox?: boolean;
  /** Judge-40 B: a glow cast from the outlined letter (default `GLOW_AROUND_OUTLINE_ON`; `drawnPart`). Tests only. */
  glowOutline?: boolean;
  /** Judge-40 D: bent text's outline at an even width (default `EVEN_BENT_OUTLINE_ON`; `drawnPart`). Tests only. */
  evenOutline?: boolean;
  /** Judge-40 check gochk-2: the glow blurred reduced (default `GLOW_REDUCED_BLUR_ON`; `drawnPart`). Tests only. */
  glowBlur?: boolean;
  /** 0.18 ET6: whether a chart's own shadow is drawn (default `PROGRESS_LOOK_ON`; `drawnPart`). Tests only. */
  progressLook?: boolean;
  /** 0.16.0 HD-2: whether turned table cells are drawn turned (default `TABLE_VERT_ON`; `drawnPart`). Tests only. */
  tableVert?: boolean;
  /** 0.16.0 N4: a `fitHold` box at its stored scale (default `STORED_FIT_HOLD_ON`; `drawnPart`). Tests only. */
  fitHold?: boolean;
  /** Owner answer "Keep stored scale": a `fitHold` box's scale on any face (`FIT_HOLD_SUBSTITUTES_ON`, off). Tests only. */
  fitHoldSubstitutes?: boolean;
  /** 0.16.0 N8: overflow from the anchor of a box narrower than its insets (`INSET_ANCHOR_ON`). Tests only. */
  insetAnchor?: boolean;
  /** 0.16.0 N4 note: the fit's single-spacing floor (default `FIT_LINE_FLOOR_ON`; `drawnPart`). Tests only. */
  fitFloor?: boolean;
  /** N7: whether charts are laid out as PowerPoint does (default `CHART_LOOK_ON`; `drawnPart`). Tests only. */
  chartLook?: boolean;
  /** `CHART_PPT_ON`, injected by tests and hubs with it off. */
  chartPpt?: boolean;
  /** `TEXT_PPT_ON`, injected by tests and hubs with it off. */
  textPpt?: boolean;
};

/** A picture's source (design/29 §1.2), canonical JSON of which (with the version) is hashed into its key. */
export type PictureSource = {
  kind: 'slide';
  frame: [number, number];
  /** SHA-256 of the drawn part's canonical JSON. */
  slide: string;
  live: string[];
  backdrops: boolean;
  /** The file each drawn picture decodes; null when the library lacks it. */
  media: Record<string, string | null>;
  /** Every face of the resolution chain of the picture's text: by family (lower case), sorted; null if none. */
  fonts: { scope: string; faces: Record<string, string[] | null> };
  fallback: string;
};

/** The families the picture's text resolves through: its own, `fallbackFonts`, script fallbacks, the default. */
function chainFamilies(objects: readonly Record<string, unknown>[]): Set<string> {
  const fams = new Set<string>();
  const add = (f: unknown) => {
    const k = famKey(f);
    if (k) fams.add(k);
  };
  const scripts = new Set<string>();
  const scan = (t: string) => {
    if (!t) return;
    const found = fallbackFontScripts(t);
    const kanaOrHangul = found.has('Hira') || found.has('Kana') || found.has('Hang');
    for (const code of found) if (code !== 'Hani' || !kanaOrHangul) scripts.add(code);
  };
  let text = false;
  for (const o of objects) {
    if (o.type === 'text') {
      text = true;
      const style = isObj(o.style) ? o.style : {};
      add(style.fontFamily);
      for (const f of Array.isArray(style.fallbackFonts) ? style.fallbackFonts : []) add(f);
      for (const r of Array.isArray(o.runs) ? o.runs : []) add(isObj(r) ? r.fontFamily : undefined);
      for (const p of Array.isArray(o.paras) ? o.paras : [])
        add(isObj(p) && isObj(p.bullet) ? p.bullet.fontFamily : undefined);
      scan(typeof o.text === 'string' ? o.text : '');
    } else {
      const extra = extraFontFamilies(o as SlideObject);
      if (extra.length) text = true;
      for (const f of extra) add(f);
      scan(extraText(o as SlideObject));
    }
  }
  for (const code of scripts) for (const f of SCRIPT_FALLBACK_FONTS[code] ?? []) add(f);
  if (text) add(DEFAULT_FONT);
  return fams;
}

/** The families a slide's text resolves through, as drawn whole. */
export const slideFamilies = (s: Pick<Slide, 'objects'>): Set<string> =>
  chainFamilies(s.objects as unknown as Record<string, unknown>[]);

/** The files `families` are drawn with, for a key: the library's, and those of presentation `own` where it has some. */
export function fontFaces(
  families: ReadonlySet<string>,
  fonts: PictureInputs['fonts'],
  own = '',
): PictureSource['fonts'] {
  const faces: Record<string, string[] | null> = {};
  // The deck's embedded faces count only for their own presentation and only through a chain family (B3).
  const scope = own && fonts.some((f) => f?.scope === own && families.has(famKey(f.family))) ? own : '';
  for (const fam of families) {
    const hashes = new Set<string>();
    for (const f of fonts)
      if (
        famKey(f?.family) === fam &&
        typeof f.file?.hash === 'string' &&
        (!f.scope || (scope !== '' && f.scope === scope))
      )
        hashes.add(f.scale ? `${f.file.hash}|x${f.scale}` : f.file.hash);
    faces[fam] = hashes.size ? [...hashes].sort() : null;
  }
  return { scope, faces };
}

/**
 * The source of a picture of `full` with `live` drawn above it (design/29 §1.2): the drawn part's digest (from
 * the full slide's pages or inline, never the head's hash, so ids, origins and locks never change it), the live
 * set, the backdrops variant, the file each drawn picture decodes, every face of the resolution chain and the
 * fallback faces' digest.
 */
export function pictureSource(full: Slide, live: readonly string[], inputs: PictureInputs): PictureSource {
  const part = drawnPart(full, live, {
    ...(inputs.wordart === undefined ? {} : { wordart: inputs.wordart }),
    ...(inputs.pictureFx === undefined ? {} : { pictureFx: inputs.pictureFx }),
    ...(inputs.warpOutline === undefined ? {} : { warpOutline: inputs.warpOutline }),
    ...(inputs.charts === undefined ? {} : { charts: inputs.charts }),
    ...(inputs.adjWide === undefined ? {} : { adjWide: inputs.adjWide }),
    ...(inputs.warpSpacing === undefined ? {} : { warpSpacing: inputs.warpSpacing }),
    ...(inputs.warpBox === undefined ? {} : { warpBox: inputs.warpBox }),
    ...(inputs.glowOutline === undefined ? {} : { glowOutline: inputs.glowOutline }),
    ...(inputs.evenOutline === undefined ? {} : { evenOutline: inputs.evenOutline }),
    ...(inputs.glowBlur === undefined ? {} : { glowBlur: inputs.glowBlur }),
    ...(inputs.progressLook === undefined ? {} : { progressLook: inputs.progressLook }),
    ...(inputs.tableVert === undefined ? {} : { tableVert: inputs.tableVert }),
    ...(inputs.fitHold === undefined ? {} : { fitHold: inputs.fitHold }),
    ...(inputs.fitHoldSubstitutes === undefined ? {} : { fitHoldSubstitutes: inputs.fitHoldSubstitutes }),
    ...(inputs.insetAnchor === undefined ? {} : { insetAnchor: inputs.insetAnchor }),
    ...(inputs.fitFloor === undefined ? {} : { fitFloor: inputs.fitFloor }),
    ...(inputs.chartLook === undefined ? {} : { chartLook: inputs.chartLook }),
    ...(inputs.chartPpt === undefined ? {} : { chartPpt: inputs.chartPpt }),
    ...(inputs.textPpt === undefined ? {} : { textPpt: inputs.textPpt }),
  });
  const media: Record<string, string | null> = {};
  const addMedia = (id: unknown) => {
    if (typeof id === 'string' && id && !(id in media)) media[id] = inputs.mediaFile(id) ?? null;
  };
  addMedia(part.picture);
  for (const o of part.objects) if (o.type === 'image') addMedia(o.mediaId);
  return {
    kind: 'slide',
    frame: [PRERENDER_FRAME.width, PRERENDER_FRAME.height],
    slide: sha256Text(canonicalJson(part)),
    live: [...live],
    backdrops: inputs.backdrops !== false,
    media,
    fonts: fontFaces(chainFamilies(part.objects), inputs.fonts, inputs.scope),
    fallback: FALLBACK_FACES_DIGEST,
  };
}

/** A picture's key: the SHA-256 of `{ v: PRERENDER_VERSION, source }` (design/29 §1.2). Never stored on a slide. */
export function prerenderKey(source: PictureSource, version: number = PRERENDER_VERSION): string {
  return sha256Text(canonicalJson({ v: version, source }));
}

/**
 * A picture's stand-by id (design/29 §1.2): its slide, live set, backdrops and media files, without fonts or the
 * renderer's version, so a picture made before a font upload or by an older renderer stands in (W39) while the
 * new one is made; a replaced picture file has none (owner question 11).
 */
export function standbyId(source: PictureSource): string {
  const { slide, live, backdrops, media } = source;
  return sha256Text(canonicalJson({ slide, live, backdrops, media }));
}

// ---------------------------------------------------------------------------------------------------------
// Draw as (design/29 §1.2)

/**
 * Whether a slide is drawn from its picture or live: `slide.draw ?? meta.draw ?? 'picture'` for a pre-rendered
 * slide, except that a `tail` slide without its own switch is drawn live from its file unless its estimate at
 * 4K (passed in) passes 0.3 s (owner question 10); a slide without a record is live unless set to Pre-rendered.
 */
export function resolveDraw(
  slide: Pick<Slide, 'draw' | 'prerender'> & Partial<Slide>,
  meta?: { draw?: DrawAs },
  opts: { estimateMs?: number } = {},
): DrawAs {
  if (!slide.prerender) return slide.draw === 'picture' ? 'picture' : 'live';
  if (slide.draw) return slide.draw;
  const why = slide.prerender.why;
  const tailOnly = why.includes('tail') && !why.some((w) => w !== 'tail');
  if (tailOnly && !((opts.estimateMs ?? 0) > TAIL_PICTURE_MS)) return 'live';
  return meta?.draw ?? 'picture';
}

// ---------------------------------------------------------------------------------------------------------
// Every writer through the full slide (design/29 §1.8)

/** What `withFullSlide` needs besides the slide: the library (for the key), the reach and the cost reasons. */
export type FullSlideInputs = PictureInputs & { reach?: Reach; cost?: CostReasons };

/** A full slide written: the slide, what the presentation stores, its file and its picture's key. */
export type FullSlideResult = {
  /** The full slide after the operation. */
  full: Slide;
  /** What the presentation stores: the stand-in, or the slide itself when it is stored inline whole. */
  standIn: Slide;
  /** The slide file to upload (pages the hub lacks first, then the head); absent when stored inline. */
  pages?: SlideFile;
  /** The picture's key and stand-by id; absent when the slide gets no picture. */
  key?: string;
  standbyId?: string;
  /** Why the full form was refused (W18): the slide keeps only its stand-in, with no file and no picture. */
  refused?: string;
};

/**
 * What the file draws (`Slide.prerender.uses`), within its bounds; the hub rewrites it from its own record, which its
 * pool computes with this same function (apps/hub slidetasks.ts), so a head's `uses` is what `withFullSlide` writes.
 */
export function slideUses(full: Slide): NonNullable<SlidePrerender['uses']> {
  const media = new Set<string>([...drawnMediaIds(full), ...slideMediaIds(full)]);
  const files = drawnShapeFileRefs(full).filter(isGeomFileRef);
  const fonts = new Set<string>();
  for (const o of objectsOf(full)) {
    if (o.type === 'text') {
      for (const f of [
        o.style?.fontFamily,
        ...(o.style?.fallbackFonts ?? []),
        ...(o.runs ?? []).map((r) => r.fontFamily),
      ])
        if (typeof f === 'string' && f.trim()) fonts.add(f);
      for (const p of o.paras ?? []) if (p?.bullet?.fontFamily) fonts.add(p.bullet.fontFamily);
    } else for (const f of extraFontFamilies(o)) fonts.add(f);
  }
  return {
    media: [...media].slice(0, PRERENDER_LIMITS.media),
    files: files.slice(0, PRERENDER_LIMITS.files),
    fonts: [...fonts].slice(0, PRERENDER_LIMITS.fonts),
  };
}

/**
 * The one way every writer changes a pre-rendered slide (design/29 §1.8, §1.12): `fn` changes the full slide
 * (loaded from its file by the caller: `slideFromFile`), and the result is planned again (`pictureUnits`; `tail`
 * kept; `chosen` when it is set to Pre-rendered and needs none), written into new pages, and its stand-in and
 * key rebuilt. A slide that no longer needs a picture is stored inline whole; a `chosen` one inline with its
 * record; one the content store cannot hold keeps only its stand-in (W18). An operation that changes only what
 * the file does not hold (notes, cues, timing) changes neither the pages nor the key. Pure.
 */
export function withFullSlide(
  full: Slide,
  fn: (slide: Slide) => Slide,
  inputs: FullSlideInputs,
): FullSlideResult {
  const next = fn(full);
  const plan = pictureUnits(next, inputs.cost);
  const reasons = new Set<PrerenderWhy>(plan.why);
  if (full.prerender?.why.includes('tail') || next.prerender?.why.includes('tail')) reasons.add('tail');
  if (!reasons.size && next.draw === 'picture') reasons.add('chosen');
  const why = PRERENDER_WHY.filter((w) => reasons.has(w));
  if (!why.length) {
    const { prerender: _, ...inline } = next;
    return { full: next, standIn: inline };
  }
  const live = liveSet(next, inputs.reach);
  const key = () => {
    const src = pictureSource(next, live, inputs);
    return { key: prerenderKey(src), standbyId: standbyId(src) };
  };
  if (why.length === 1 && why[0] === 'chosen')
    return { full: next, standIn: { ...next, prerender: { why, live } }, ...key() };
  let pages: SlideFile;
  try {
    pages = slideFileOf(next);
  } catch (e) {
    if (!(e instanceof SlideFileRefusal)) throw e;
    const standIn = standInOf({ ...next, prerender: { why: ['bytes'], live } }, live);
    return { full: next, standIn: { ...standIn, prerender: { why: ['bytes'], live } }, refused: e.message };
  }
  const record: SlidePrerender = {
    why,
    file: { ref: pages.name, bytes: pages.bytes },
    live,
    uses: slideUses(next),
  };
  const standIn = standInOf({ ...next, prerender: record }, live);
  return { full: next, standIn, pages, ...key() };
}

/**
 * The widest picture a screen decodes: the output's PICTURE_MAX_WIDTH (renderer picture-contract.ts; the output's
 * bounds.test.ts holds the two equal). W33 counts a slide as pictured only with a row of at most this width (O3).
 */
export const SCREEN_PICTURE_MAX = 1920;
