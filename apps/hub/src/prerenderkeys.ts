/**
 * The keys of pre-rendered slides, computed by the hub when a presentation is saved (design/29 §1.3 "Keys computed
 * at save"). The hub is the authority: a writer's key is never trusted. `keysFor` runs in the routes BEFORE the save,
 * in the CPU pool (`prerender-keys`, slidetasks.ts), and the save writes the rows in its transaction with the saved
 * revision, so a save never returns before its rows exist and the editor's bake never races it. A slide whose row
 * can be copied (the same `sig` as the previous revision's) costs no pool call; a library with no pre-rendered
 * slide pays one pass over the saved slides.
 *
 * `sig` is the digest of what produced a row: the stand-in (without the notes, timing and cues that never draw),
 * the file each drawn picture decodes and the faces of the slide's font chain (the families its head names, the
 * default face and the script fallbacks), and a drawn-part switch (`WORDART_ON`, `PICTURE_FX_ON`, `CHART_ON`,
 * `ADJ_WIDE_ON`) while it is off, or `WARP_OUTLINE_ON` while on (plan §4.2 fix 6), and the marks those switches put on
 * the slide's drawn part (`sigMarks`, 0.15.0), and the drawing version (`PRERENDER_VERSION`) once it is past 1. Rows are additive per revision: a font or media change adds the new key
 * beside the old one, so a bake that started before the change still lands. The jobs (a font or picture change, a
 * writer that saved without keys, a library that starts with slides lacking rows) are paced one slide at a time
 * and never run while a service is live.
 */
import { CHART_PPT_ON } from '@ordo/domain/chartPpt.ts';
import { TEXT_PPT_ON } from '@ordo/domain/textPpt.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_FONT,
  drawnMediaIds,
  PICTURE_FX_ON,
  type Presentation,
  SCRIPT_FALLBACK_FONTS,
  type Slide,
  slideMediaIds,
  stillFile,
  WORDART_ON,
  scaleField,
} from '@ordo/domain';
import { ADJ_WIDE_ON } from '@ordo/domain/adjWide.ts';
import { CHART_ON } from '@ordo/domain/charts.ts';
import {
  FIT_HOLD_SUBSTITUTES_ON,
  FIT_LINE_FLOOR_ON,
  INSET_ANCHOR_ON,
  STORED_FIT_HOLD_ON,
} from '@ordo/domain/pptxWeb016.ts';
import { PROGRESS_LOOK_ON } from '@ordo/domain/progressLook.ts';
import { drawnPart, PRERENDER_VERSION, slideUses } from '@ordo/domain/prerender.ts';
import {
  CHART_LOOK_ON,
  EVEN_BENT_OUTLINE_ON,
  GLOW_AROUND_OUTLINE_ON,
  GLOW_REDUCED_BLUR_ON,
  WARP_BOX_ON,
  WARP_SPACING_ON,
} from '@ordo/domain/fx016.ts';
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';
import { WARP_OUTLINE_ON } from '@ordo/domain/warpOutline.ts';
import type { Logger } from 'pino';
import type { Change, Library, PrerenderKeyRow } from './library.ts';
import type { CpuPool } from './pool.ts';
import type { HeadRow } from './slidefiles.ts';
import type { PrerenderKeysTaskInput, SlideUses } from './slidetasks.ts';
import type { Store } from './store.ts';

/** A library that starts with pre-rendered slides lacking rows fills them this long after the start. */
export const KEYS_START_DELAY_MS = 120_000;
/** Changes of one burst (a Google font's subsets, an import's media) share one recompute. */
const DEBOUNCE_MS = 300;
/** Go live's `fillNow` waits at most this for the playlist's presentations' rows (else lists no rows for the rest). */
export const FILL_NOW_DEADLINE_MS = 3000;
/** The pause between two slides of a job: it never holds the library's loop. */
const JOB_PAUSE_MS = 5;
/**
 * The most bytes of slide pages one pool task is given (store-2 step 3b, the Q54 data-safety items): a slide file may be
 * 16 MiB, and a pool worker's heap is 512 MB (pool.ts), so the changed slides of a save are sent in batches of at most
 * this many bytes of pages, a slide alone when it is bigger than the batch.
 */
export const KEYS_PAGES_BYTES_MAX = 32 * 1024 * 1024;

export type KeysOptions = {
  live: () => 'idle' | 'live';
  log: Logger;
  startDelayMs?: number;
  /**
   * false while the hub's switch is off (ORDO_PRERENDER=off, `HubConfig.prerender.store`): `keysFor` returns no row
   * without looking at the presentation, and the jobs (a font or media change, the start-up scan, `fill`) queue and
   * do nothing. Rows already stored stay; the start-up scan of the next start that is not off fills what a save made
   * meanwhile left without rows. Absent: always open.
   */
  open?: () => boolean;
  /**
   * The drawing version the keys are computed at (default `PRERENDER_VERSION`). Injected by tests only, to write the
   * rows a build of an older version wrote: at 1 the sig is the one such a build computed.
   */
  version?: number;
  /** The bytes of pages one pool task may be given (tests lower it; default `KEYS_PAGES_BYTES_MAX`). */
  pagesBytesMax?: number;
  /**
   * B2 (`movingOn`: ORDO_PRERENDER_MOVING under ORDO_PRERENDER): whether a slide whose inline record has a live set is
   * keyed (in the pool, only while the set still fits the slide). Absent: never.
   */
  moving?: () => boolean;
  /**
   * B3 WordArt and B5 Part B (B2-B5 plan §4.2 fix 6): whether warps are drawn bent and pictures' reflections and inner
   * shadows drawn (defaults `WORDART_ON`, `PICTURE_FX_ON`). Each is in the sig while off, and passed to the pool's key
   * task, so a build that turns one off recomputes the rows `drawnPart` now gives instead of reusing those computed
   * with it on (and back on, again). Injected by tests only.
   */
  wordart?: boolean;
  pictureFx?: boolean;
  /**
   * 0.15.0 (review finding compat-keyrow-sig-misses-chart-adjwide-switches): whether charts are drawn by the chart
   * drawer, `adjWide` by name and warped text from mapped outlines (defaults `CHART_ON`, `ADJ_WIDE_ON`,
   * `WARP_OUTLINE_ON`). Charts and adjWide are in the sig while off, the outline warp while on (its default is off),
   * and each is passed to the pool's key task; a slide whose drawn part they mark carries the marks in its sig
   * (`sigMarks`). Injected by tests only.
   */
  charts?: boolean;
  adjWide?: boolean;
  warpOutline?: boolean;
  /**
   * 0.16.0 BT1/BT2: letter spacing and the Boxed look on bent text (defaults `WARP_SPACING_ON`, `WARP_BOX_ON`, both
   * on in 0.16.0): in the sig while off, as charts; a slide whose drawn part they mark carries the marks in its sig.
   * Injected by tests only.
   */
  warpSpacing?: boolean;
  warpBox?: boolean;
  /**
   * Judge-40 B: whether a glow is cast from the outlined letter (default `GLOW_AROUND_OUTLINE_ON`, on): in the sig while
   * off, as charts; a slide with a glowing outlined text carries the `glowOutline` mark. Injected by tests only.
   */
  glowOutline?: boolean;
  /**
   * Judge-40 D: whether bent text's outline is stroked at an even width (default `EVEN_BENT_OUTLINE_ON`, on): in the
   * sig while off; a slide with an outlined bent text carries the `warpStroke` mark. Injected by tests only.
   */
  evenOutline?: boolean;
  /**
   * Judge-40 check gochk-2: whether a glow cast around an outline is blurred at a reduced resolution (default
   * `GLOW_REDUCED_BLUR_ON`, on): in the sig while off; a slide with a glowing outlined text carries the `glowBlur` mark.
   * Injected by tests only.
   */
  glowBlur?: boolean;
  /**
   * 0.18 ET6: whether a chart's own shadow is drawn (default `PROGRESS_LOOK_ON`); in the sig while off, passed to the
   * pool's key task; a chart with a shadow carries the `chartShadow` mark in its sig. Injected by tests only.
   */
  progressLook?: boolean;
  /**
   * 0.16.0 HD-2 (review tests-1): whether `vert` / `vert270` table cells are drawn turned (default `TABLE_VERT_ON`,
   * on in 0.16.0): in the sig while off, as the Boxed look; a slide with such a cell carries the `tableVert` mark.
   * Tests only.
   */
  tableVert?: boolean;
  /**
   * 0.16.0 N4, N8 and the fit floor (defaults `STORED_FIT_HOLD_ON`, `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON`, on): in the
   * sig while off, as glowOutline; a slide with a text they draw otherwise carries the `fitHold`, `insetAnchor` or
   * `fitFloor` mark. Injected by tests only. `fitHoldSubstitutes` (owner answer "Keep stored scale", default
   * `FIT_HOLD_SUBSTITUTES_ON`, off in 0.16.0 by owner answer "Turn it off"): in the sig while on, as warpOutline, so a
   * build with it off keeps 0bd4be3b's sigs; a slide with a `fitHold` text carries the `fitHoldFace` mark while it and
   * `fitHold` are on.
   */
  fitHold?: boolean;
  fitHoldSubstitutes?: boolean;
  insetAnchor?: boolean;
  fitFloor?: boolean;
  /**
   * N7: whether charts are laid out as PowerPoint does (default `CHART_LOOK_ON`, on): in the sig while off; a chart
   * with axes carries the `chartLook` mark. Injected by tests only.
   */
  chartLook?: boolean;
  chartPpt?: boolean;
  textPpt?: boolean;
};

/** The drawn-part switches as `sigMarks` reads them. */
type DrawSwitches = {
  wordart?: boolean;
  charts?: boolean;
  adjWide?: boolean;
  warpOutline?: boolean;
  warpSpacing?: boolean;
  warpBox?: boolean;
  glowOutline?: boolean;
  evenOutline?: boolean;
  glowBlur?: boolean;
  progressLook?: boolean;
  tableVert?: boolean;
  fitHold?: boolean;
  fitHoldSubstitutes?: boolean;
  insetAnchor?: boolean;
  fitFloor?: boolean;
  chartLook?: boolean;
  chartPpt?: boolean;
  textPpt?: boolean;
};

/**
 * The marks 0.15.0's drawn-part switches put on a slide's drawn part (`drawnPart`: `chartDraw` for a chart, `adjDraw`
 * for an `adjWide` geometry, `warpDraw` for a warp drawn from outlines), as a term of its sig: `{}` for a slide they
 * do not mark, so its sig stays the one 0.14.0 computes. A marked slide's sig is then one no build without these
 * switches computes, and such a build (0.14.0 after a rollback) never reuses its row: it keys the slide itself, as the
 * legacy rect or the clamped angle it draws. A slide kept as a slide file is not read here (its objects are in its
 * pages), so it is marked `file` while any of the switches is on: its key is computed again once after such a change
 * (`textMiter` there too, for the cut corners of mitred text, `chartFit`, for a chart's names and a pie's slices, and
 * `chartGoal`, for a progress chart's label).
 */
export function sigMarks(slide: Slide, sw: DrawSwitches): { drawn?: string[] } {
  const wordart = sw.wordart ?? WORDART_ON;
  const charts = sw.charts ?? CHART_ON;
  const adjWide = sw.adjWide ?? ADJ_WIDE_ON;
  const warpOutline = wordart && (sw.warpOutline ?? WARP_OUTLINE_ON);
  const warpSpacing = wordart && (sw.warpSpacing ?? WARP_SPACING_ON);
  const warpBox = wordart && (sw.warpBox ?? WARP_BOX_ON);
  const glowOutline = sw.glowOutline ?? GLOW_AROUND_OUTLINE_ON;
  const evenOutline = wordart && (sw.evenOutline ?? EVEN_BENT_OUTLINE_ON);
  const glowBlur = glowOutline && (sw.glowBlur ?? GLOW_REDUCED_BLUR_ON);
  const progressLook = charts && (sw.progressLook ?? PROGRESS_LOOK_ON);
  const tableVert = sw.tableVert ?? TABLE_VERT_ON;
  const fitHold = sw.fitHold ?? STORED_FIT_HOLD_ON;
  const fitHoldSubstitutes = sw.fitHoldSubstitutes ?? FIT_HOLD_SUBSTITUTES_ON;
  const insetAnchor = sw.insetAnchor ?? INSET_ANCHOR_ON;
  const fitFloor = sw.fitFloor ?? FIT_LINE_FLOOR_ON;
  const chartLook = charts && (sw.chartLook ?? CHART_LOOK_ON);
  const chartPpt = charts && (sw.chartPpt ?? CHART_PPT_ON);
  const textPpt = sw.textPpt ?? TEXT_PPT_ON;
  if (
    !charts &&
    !adjWide &&
    !warpOutline &&
    !warpSpacing &&
    !warpBox &&
    !glowOutline &&
    !tableVert &&
    !fitHold &&
    !insetAnchor &&
    !fitFloor &&
    !textPpt
  )
    return {};
  const pre = slide.prerender;
  if (pre?.file) return { drawn: ['chartFit', 'chartGoal', 'file', 'textMiter'] };
  const marks = new Set<string>();
  const part = drawnPart(slide, pre?.live ?? [], {
    wordart,
    charts,
    adjWide,
    warpOutline,
    warpSpacing,
    warpBox,
    glowOutline,
    evenOutline,
    glowBlur,
    progressLook,
    tableVert,
    fitHold,
    fitHoldSubstitutes,
    insetAnchor,
    fitFloor,
    chartLook,
    chartPpt,
    textPpt,
  });
  for (const o of part.objects)
    for (const k of [
      'adjDraw',
      'chartDraw',
      'chartFit',
      'chartGoal',
      'chartLook',
      'chartPpt',
      'chartShadow',
      'fitFloor',
      'fitHold',
      'fitHoldFace',
      'glowBlur',
      'glowOutline',
      'insetAnchor',
      'tableVert',
      'textMiter',
      'textPpt',
      'warpBox',
      'warpDraw',
      'warpSpacing',
      'warpStroke',
    ] as const)
      if (o[k] !== undefined) marks.add(k);
  return marks.size ? { drawn: [...marks].sort() } : {};
}

type Pool = Pick<CpuPool, 'run'>;
type Work = {
  slide: Slide;
  /** The slide's presentation: its deck-embedded faces count in its key (B3). */
  scope: string;
  head?: HeadRow;
  media: Record<string, string | null>;
  sig: string;
  /** B2: the presentation's kind (the lyric rule of the pool's `liveSetHolds`). */
  kind?: Presentation['kind'];
};

const lower = (s: string) => s.trim().toLowerCase();
const FALLBACK_FAMILIES: ReadonlySet<string> = new Set(
  [DEFAULT_FONT, ...Object.values(SCRIPT_FALLBACK_FONTS).flat()].map(lower),
);
/** Fields of a stand-in that never change a pixel of the picture: left out of `sig`. */
const UNDRAWN = ['notes', 'durationMs', 'theme'] as const;

export class PrerenderKeys {
  private lib: Library;
  private store: Store;
  private pool: () => Pool;
  private opts: KeysOptions;
  private faceCache?: { family: string; hash: string; scope?: string }[];
  private queue = new Set<string>();
  private running = false;
  private stopped = false;
  private timers = new Set<NodeJS.Timeout>();
  private pending = new Set<string>();
  private debounce?: NodeJS.Timeout;
  private idleWaiters: (() => void)[] = [];
  /** Bumped by every font or media change: a key computed across a bump may carry faces that are gone. */
  private gen = 0;
  /** false from the start until the start-up scan has listed the presentations to look at. */
  private scanned = false;
  /** Before the scan: the presentations a fill completed for (they are not dirty). */
  private clean = new Set<string>();
  /** Listed by the start-up scan and not yet filled. */
  private unscanned = new Set<string>();
  /** A fill that ended without every row (a pool error, a change during it, cut by live or the deadline). */
  private failed = new Set<string>();
  /** The presentation a fill is working on. */
  private current?: string;
  /** One fill at a time: the paced job and `fillNow` share it. */
  private chain: Promise<void> = Promise.resolve();

  constructor(lib: Library, store: Store, pool: () => Pool, opts: KeysOptions) {
    this.lib = lib;
    this.store = store;
    this.pool = pool;
    this.opts = opts;
  }

  // ── at save ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * The rows of the presentation about to be saved: its key and stand-by id per pre-rendered slide. Never throws:
   * a slide whose key cannot be computed now is left to the safety net.
   */
  async keysFor(p: Presentation): Promise<PrerenderKeyRow[]> {
    if (!this.isOpen()) return [];
    // A font or media change during the pool's await would make these rows carry faces the library no longer has,
    // and the caller saves them as the new revision's only rows: plan again once. The check and
    // the return are one turn with the caller's save, so nothing can land between them.
    for (let tries = 0; ; tries++) {
      const gen = this.gen;
      const out = await this.keysOnce(p);
      if (gen === this.gen) return out;
      if (tries === 1) {
        // changed twice: saved as is, the job repairs it and the presentation is dirty meanwhile
        this.later(new Set([p.id]));
        return out;
      }
    }
  }

  private async keysOnce(p: Presentation): Promise<PrerenderKeyRow[]> {
    const out: PrerenderKeyRow[] = [];
    const todo: Work[] = [];
    let prev: Map<string, ReturnType<Library['prerenderIndex']['keysAt']>> | undefined;
    // The library cannot change between the slides of this loop (nothing in it awaits), so a picture that many slides
    // show is read once: heavy slides share their pictures, and each read is a statement and a parsed row.
    const files = new Map<string, string | null>();
    for (const sec of p.sections ?? [])
      for (const slide of sec.slides) {
        if (!slide.prerender) continue;
        const w = this.plan(slide, p.id, files, p.kind);
        if (!w) continue;
        prev ??= this.previousRows(p.id);
        const hit = prev.get(slide.id)?.find((r) => r.sig === w.sig);
        if (hit) out.push({ slideId: slide.id, key: hit.key, standbyId: hit.standbyId, sig: w.sig });
        else todo.push(w);
      }
    if (todo.length) {
      try {
        out.push(...(await this.compute(todo)).rows);
      } catch (e) {
        this.opts.log.warn(
          { err: (e as Error).message },
          'the keys of a save could not be computed: left to the safety net',
        );
      }
    }
    return out;
  }

  private isOpen(): boolean {
    return this.opts.open?.() ?? true;
  }

  private previousRows(id: string) {
    const idx = this.lib.prerenderIndex;
    const rev = idx.latestKeyRev(id);
    const by = new Map<string, ReturnType<typeof idx.keysAt>>();
    if (rev === undefined) return by;
    for (const r of idx.keysAt(id, rev)) {
      const list = by.get(r.slideId) ?? [];
      list.push(r);
      by.set(r.slideId, list);
    }
    return by;
  }

  /** What one slide's key is made of: its head, the files of its pictures, its font chain, and the sig. */
  private plan(
    slide: Slide,
    scope: string,
    files?: Map<string, string | null>,
    kind?: Presentation['kind'],
  ): Work | undefined {
    const pre = slide.prerender;
    if (!pre) return undefined;
    let head: HeadRow | undefined;
    let uses: SlideUses;
    if (pre.file) {
      head = this.lib.slideFiles.head(pre.file.ref);
      if (!head) return undefined;
      uses = head.uses;
    } else uses = slideUses(slide);
    const ids = new Set<string>([...uses.media, ...drawnMediaIds(slide), ...slideMediaIds(slide)]);
    const media: Record<string, string | null> = {};
    for (const id of [...ids].sort()) {
      let hash = files?.get(id);
      if (hash === undefined) {
        const m = this.lib.media.get(id);
        hash = (m && stillFile(m)?.hash) || null;
        files?.set(id, hash);
      }
      media[id] = hash;
    }
    const chain = new Set([...uses.fonts.map(lower), ...FALLBACK_FAMILIES]);
    const faces = this.faces()
      .filter((f) => chain.has(lower(f.family)) && (!f.scope || f.scope === scope))
      .map((f) => {
        const file = f.scale ? `${f.hash}|x${f.scale}` : f.hash;
        return f.scope ? [lower(f.family), file, f.scope] : [lower(f.family), file];
      })
      .sort((a, b) => (a[0]! + a[1]!).localeCompare(b[0]! + b[1]!));
    const stable: Record<string, unknown> = { ...slide };
    for (const k of UNDRAWN) delete stable[k];
    stable.prerender = {
      why: pre.why,
      live: pre.live,
      ...(pre.file ? { file: pre.file.ref } : {}),
    };
    // The sig only tells whether this slide's inputs are the ones a row was computed from: the text of what the
    // save carries, in the order the library keeps it, hashed natively (a stand-in is up to hundreds of KB and
    // every save looks at each one). Equal text is the same inputs; the same inputs in another key order only
    // cost a recompute by the pool, which works the key from canonical bytes, never a wrong key.
    // B2: a live-set record's row depends on the switch and the kind too (a row kept from a run with the switch on must
    // not be reused with it off); nothing is added for any other slide, so B1's sigs are unchanged.
    const moving = !pre.file && pre.live.length > 0 ? { moving: this.movingOn(), kind: kind ?? null } : {};
    // §4.2 fix 6: a switch of the drawn part that is off joins the sig (on, nothing is added: the sigs stay B1's);
    // the outline warp, off by default, joins it while on. 0.15.0: the marks of a slide's drawn part (`sigMarks`).
    const off = this.switchesOff();
    const marks = sigMarks(slide, {
      wordart: off.wordart ?? true,
      charts: off.charts ?? true,
      adjWide: off.adjWide ?? true,
      warpOutline: off.warpOutline === true,
      warpSpacing: off.warpSpacing ?? true,
      warpBox: off.warpBox ?? true,
      glowOutline: off.glowOutline ?? true,
      evenOutline: off.evenOutline ?? true,
      glowBlur: off.glowBlur ?? true,
      progressLook: off.progressLook ?? true,
      tableVert: off.tableVert ?? true,
      fitHold: off.fitHold ?? true,
      fitHoldSubstitutes: off.fitHoldSubstitutes === true,
      insetAnchor: off.insetAnchor ?? true,
      fitFloor: off.fitFloor ?? true,
      chartLook: off.chartLook ?? true,
      chartPpt: off.chartPpt ?? true,
      textPpt: off.textPpt ?? true,
    });
    // The drawing version (owner 2026-12-24, PRERENDER_VERSION 2): a row a build of another version computed is never
    // copied at a save nor kept by the jobs, so every stored picture is stale once after the update (its stand-by id
    // holds no version: it stands by, W39, until remade). At 1 nothing is added: the sigs a version-1 build wrote.
    const version = this.version();
    const sig = createHash('sha256')
      .update(
        JSON.stringify({
          ...(version !== 1 ? { v: version } : {}),
          slide: stable,
          media,
          faces,
          ...moving,
          ...(Object.keys(off).length ? { off } : {}),
          ...marks,
        }),
      )
      .digest('hex');
    return { slide, scope, head, media, sig, ...(kind ? { kind } : {}) };
  }

  private version(): number {
    return this.opts.version ?? PRERENDER_VERSION;
  }

  private movingOn(): boolean {
    try {
      return this.opts.moving?.() === true;
    } catch {
      return false;
    }
  }

  /**
   * The drawn-part switches not at their 0.14.0 state, as the pool's key task takes them (`{}` while each is on and
   * the outline warp off): wordart, pictureFx, charts and adjWide when off, warpOutline when on.
   */
  private switchesOff(): {
    wordart?: false;
    pictureFx?: false;
    charts?: false;
    adjWide?: false;
    warpOutline?: true;
    warpSpacing?: false;
    warpBox?: false;
    glowOutline?: false;
    evenOutline?: false;
    glowBlur?: false;
    progressLook?: false;
    tableVert?: false;
    fitHold?: false;
    fitHoldSubstitutes?: true;
    insetAnchor?: false;
    fitFloor?: false;
    chartLook?: false;
    chartPpt?: false;
    textPpt?: false;
  } {
    return {
      ...((this.opts.wordart ?? WORDART_ON) ? {} : { wordart: false as const }),
      ...((this.opts.pictureFx ?? PICTURE_FX_ON) ? {} : { pictureFx: false as const }),
      ...((this.opts.charts ?? CHART_ON) ? {} : { charts: false as const }),
      ...((this.opts.adjWide ?? ADJ_WIDE_ON) ? {} : { adjWide: false as const }),
      ...((this.opts.warpOutline ?? WARP_OUTLINE_ON) ? { warpOutline: true as const } : {}),
      ...((this.opts.warpSpacing ?? WARP_SPACING_ON) ? {} : { warpSpacing: false as const }),
      ...((this.opts.warpBox ?? WARP_BOX_ON) ? {} : { warpBox: false as const }),
      ...((this.opts.glowOutline ?? GLOW_AROUND_OUTLINE_ON) ? {} : { glowOutline: false as const }),
      ...((this.opts.evenOutline ?? EVEN_BENT_OUTLINE_ON) ? {} : { evenOutline: false as const }),
      ...((this.opts.glowBlur ?? GLOW_REDUCED_BLUR_ON) ? {} : { glowBlur: false as const }),
      ...((this.opts.progressLook ?? PROGRESS_LOOK_ON) ? {} : { progressLook: false as const }),
      ...((this.opts.tableVert ?? TABLE_VERT_ON) ? {} : { tableVert: false as const }),
      ...((this.opts.fitHold ?? STORED_FIT_HOLD_ON) ? {} : { fitHold: false as const }),
      ...((this.opts.fitHoldSubstitutes ?? FIT_HOLD_SUBSTITUTES_ON)
        ? { fitHoldSubstitutes: true as const }
        : {}),
      ...((this.opts.insetAnchor ?? INSET_ANCHOR_ON) ? {} : { insetAnchor: false as const }),
      ...((this.opts.fitFloor ?? FIT_LINE_FLOOR_ON) ? {} : { fitFloor: false as const }),
      ...((this.opts.chartLook ?? CHART_LOOK_ON) ? {} : { chartLook: false as const }),
      ...((this.opts.chartPpt ?? CHART_PPT_ON) ? {} : { chartPpt: false as const }),
      ...((this.opts.textPpt ?? TEXT_PPT_ON) ? {} : { textPpt: false as const }),
    };
  }

  private faces(): PrerenderKeysTaskInput['fonts'] {
    // Deck-embedded faces only while ORDO_EMBEDDED_FONTS is on (`listFonts`): off, every key is the library's.
    this.faceCache ??= this.lib.fonts.listFonts().map((f) => ({
      family: f.family,
      hash: f.file.hash,
      ...(f.scope ? { scope: f.scope } : {}),
      ...scaleField(f),
    }));
    return this.faceCache;
  }

  /** The pool's keys for `works`, as rows: the pages of file-form slides go in batches of `pagesBytesMax`. */
  private async compute(works: Work[]): Promise<{ rows: PrerenderKeyRow[]; skipped: Set<string> }> {
    const max = this.opts.pagesBytesMax ?? KEYS_PAGES_BYTES_MAX;
    const rows: PrerenderKeyRow[] = [];
    const skipped = new Set<string>();
    let batch: PrerenderKeysTaskInput['slides'] = [];
    let batchWorks: Work[] = [];
    let bytes = 0;
    const flush = async () => {
      if (!batch.length) return;
      rows.push(...(await this.runKeys(batch, batchWorks, skipped)));
      batch = [];
      batchWorks = [];
      bytes = 0;
    };
    for (const w of works) {
      if (!w.head) {
        batch.push({
          slideId: w.slide.id,
          standIn: w.slide,
          media: w.media,
          scope: w.scope,
          ...(w.kind ? { kind: w.kind } : {}),
        });
        batchWorks.push(w);
        continue;
      }
      const headFile = this.lib.files.getFile(w.slide.prerender!.file!.ref);
      const files = w.head.pages.map((h) => this.lib.files.getFile(h));
      if (!headFile || files.some((f) => !f)) continue;
      // The size the files are known to have: the pages are read only for a slide that is next in its batch.
      const size = headFile.bytes + files.reduce((n, f) => n + f!.bytes, 0);
      if (batch.length && bytes + size > max) await flush();
      const [head, ...pages] = await Promise.all([
        readFile(this.store.abs(headFile.path)),
        ...files.map((f) => readFile(this.store.abs(f!.path))),
      ]);
      batch.push({
        slideId: w.slide.id,
        standIn: w.slide,
        head: new Uint8Array(head!.buffer, head!.byteOffset, head!.byteLength),
        pages: pages.map((b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength)),
        media: w.media,
        scope: w.scope,
      });
      batchWorks.push(w);
      bytes += size;
    }
    await flush();
    return { rows, skipped };
  }

  private async runKeys(
    slides: PrerenderKeysTaskInput['slides'],
    works: Work[],
    skipped: Set<string>,
  ): Promise<PrerenderKeyRow[]> {
    const out = await this.pool().run('prerender-keys', {
      slides,
      fonts: this.faces(),
      ...(this.movingOn() ? { moving: true } : {}),
      ...this.switchesOff(),
      ...(this.version() !== PRERENDER_VERSION ? { version: this.version() } : {}),
    });
    const sigs = new Map(works.map((w) => [w.slide.id, w.sig]));
    const rows: PrerenderKeyRow[] = [];
    for (const k of out.keys) {
      if ('skipped' in k) {
        skipped.add(k.slideId);
        continue;
      }
      if ('error' in k) {
        this.opts.log.warn(
          { slide: k.slideId, err: k.error },
          'the key of a pre-rendered slide could not be computed',
        );
        continue;
      }
      rows.push({ slideId: k.slideId, key: k.key, standbyId: k.standbyId, sig: sigs.get(k.slideId)! });
    }
    return rows;
  }

  // ── the jobs ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Whether this presentation's rows may be older than its fonts, pictures or revision (a Go live then lists no
   * picture of it rather than an old one as its own). Before the start-up scan every presentation not yet filled is.
   * Closed switch: never.
   */
  dirty(id: string): boolean {
    if (!this.isOpen()) return false;
    return (
      (!this.scanned && !this.clean.has(id)) ||
      this.unscanned.has(id) ||
      this.pending.has(id) ||
      this.queue.has(id) ||
      this.current === id ||
      this.failed.has(id)
    );
  }

  /**
   * Go live: bring these presentations' rows up to date now, unpaced, one fill at a time with the job. Returns the
   * ids still dirty when `deadlineMs` passed (their rows are then not listed). The common case (nothing dirty) awaits
   * nothing.
   */
  async fillNow(ids: readonly string[], deadlineMs = FILL_NOW_DEADLINE_MS): Promise<string[]> {
    if (!this.isOpen() || this.stopped) return [];
    const todo = [...new Set(ids)].filter((id) => this.dirty(id));
    if (!todo.length) return [];
    const end = Date.now() + deadlineMs;
    const work = (async () => {
      for (const id of todo) {
        if (Date.now() > end || this.stopped) break;
        this.pending.delete(id);
        this.queue.delete(id);
        await this.serial(() => this.fill(id, { force: true }));
      }
    })();
    let t: NodeJS.Timeout | undefined;
    await Promise.race([
      work,
      new Promise<void>((r) => {
        t = setTimeout(r, deadlineMs);
        t.unref();
      }),
    ]);
    clearTimeout(t);
    this.settle();
    return todo.filter((id) => this.dirty(id));
  }

  private serial(fn: () => Promise<unknown>): Promise<void> {
    const p = this.chain.then(fn).then(
      () => undefined,
      (e) => this.opts.log.warn({ err: (e as Error).message }, 'the pre-render keys job failed'),
    );
    this.chain = p;
    return p;
  }

  /** Hooks the library's changes and arms the start-up fill. */
  start(): void {
    this.lib.onChange((changes) => this.onChanges(changes));
    const t = setTimeout(() => {
      this.timers.delete(t);
      this.scanAll();
    }, this.opts.startDelayMs ?? KEYS_START_DELAY_MS);
    t.unref();
    this.timers.add(t);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.debounce) clearTimeout(this.debounce);
    this.settle();
  }

  /** The service started or ended: a held job resumes at End service. */
  onLiveMode(mode: 'idle' | 'live'): void {
    if (mode !== 'idle') return;
    // a fill that ended without every row is tried again once per End service
    for (const id of this.failed) this.queue.add(id);
    this.kick();
  }

  /** Resolves when no job is queued, waiting for its debounce or running (tests, and a clean stop). */
  idle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }
  private isIdle(): boolean {
    return !this.running && !this.queue.size && !this.debounce && !this.pending.size;
  }
  private settle(): void {
    if (!this.isIdle() && !this.stopped) return;
    for (const w of this.idleWaiters.splice(0)) w();
  }

  private onChanges(changes: Change[]): void {
    if (this.stopped || !this.isOpen()) return;
    const ids = new Set<string>();
    let all = false;
    for (const c of changes) {
      if (c.kind === 'font') {
        this.faceCache = undefined;
        this.gen++;
        all = true;
      } else if (c.kind === 'media') {
        this.gen++;
        all = true;
      } else if (c.kind === 'presentation' && c.deleted) {
        for (const set of [this.unscanned, this.failed, this.pending, this.queue, this.clean])
          set.delete(c.id);
      } else if (c.kind === 'presentation' && !c.deleted && c.entity) {
        // a save through the routes wrote its rows with the revision (`keysFor`, gen-checked): that presentation is
        // up to date; a writer that saved without keys is filled by the job
        if (this.lacksRows(c.entity as Presentation)) ids.add(c.id);
        else this.done(c.id);
      }
    }
    if (all) for (const id of this.lib.prerenderIndex.presentationsWithKeys()) ids.add(id);
    if (ids.size) this.later(ids);
  }

  /** Whether a saved revision has a pre-rendered slide with no row (a writer that saved without keys). */
  private lacksRows(p: Presentation): boolean {
    let have: Set<string> | undefined;
    for (const sec of p.sections ?? [])
      for (const s of sec.slides)
        if (s.prerender && (!s.prerender.file || this.lib.slideFiles.have([s.prerender.file.ref]).size)) {
          have ??= this.lib.prerenderIndex.slidesWithKeys(p.id, p.rev);
          if (!have.has(s.id)) return true;
        }
    return false;
  }

  private scanAll(): void {
    if (!this.isOpen()) return;
    const ids = this.lib.prerenderIndex
      .presentationsMentioningPrerender()
      .filter((id) => !this.clean.has(id));
    for (const id of ids) this.unscanned.add(id);
    this.scanned = true;
    this.clean.clear();
    if (ids.length) this.later(new Set(ids));
  }

  private later(ids: Set<string>): void {
    if (!this.isOpen()) return;
    for (const id of ids) this.pending.add(id);
    if (this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      for (const id of this.pending) this.queue.add(id);
      this.pending.clear();
      this.kick();
    }, DEBOUNCE_MS);
    this.debounce.unref();
  }

  private kick(): void {
    if (this.running || this.stopped || !this.queue.size || this.opts.live() === 'live') {
      this.settle();
      return;
    }
    this.running = true;
    setImmediate(() => void this.drain());
  }

  private async drain(): Promise<void> {
    try {
      while (this.queue.size && !this.stopped) {
        if (this.opts.live() === 'live') break;
        const id = this.queue.values().next().value as string;
        this.queue.delete(id);
        await this.serial(() => this.fill(id));
      }
    } catch (e) {
      this.opts.log.warn({ err: (e as Error).message }, 'the pre-render keys job failed');
    } finally {
      this.running = false;
      this.settle();
    }
  }

  /**
   * The current revision's missing rows, one slide at a time: a slide whose newest row has the sig is left alone.
   * True when every pre-rendered slide with a plan has its row (the presentation is clean); false when a row is
   * missing (pool error, a change during the computation, cut by live), and the id stays dirty (`failed`).
   * `force` (Go live's `fillNow`): not paused for a live service.
   */
  private async fill(id: string, opts: { force?: boolean } = {}): Promise<boolean> {
    if (!this.isOpen()) return false;
    const p = this.lib.presentations.get(id);
    if (!p) {
      this.done(id);
      return true;
    }
    const idx = this.lib.prerenderIndex;
    let ok = true;
    this.current = id;
    try {
      for (const sec of p.sections ?? [])
        for (const slide of sec.slides) {
          if (this.stopped) return false;
          if (!slide.prerender) continue;
          let added = false;
          for (let tries = 0; tries < 2 && !added; tries++) {
            const gen = this.gen;
            const w = this.plan(slide, id, undefined, p.kind);
            if (!w) {
              added = true;
              break;
            }
            // skip only when the slide's NEWEST row has the sig: an older row with it is computed again and re-put last
            if (idx.newestKeyRow(id, p.rev, slide.id)?.sig === w.sig) {
              added = true;
              break;
            }
            let rows: PrerenderKeyRow[] = [];
            let skippedHere = false;
            try {
              const got = await this.compute([w]);
              rows = got.rows;
              skippedHere = got.skipped.has(slide.id);
            } catch (e) {
              this.opts.log.warn({ err: (e as Error).message }, 'the pre-render keys job failed');
              break;
            }
            // a font or media change during the computation: the row would carry faces that are gone; plan again
            if (gen !== this.gen) continue;
            if (rows.length) {
              idx.addKeys(id, p.rev, rows);
              added = true;
            } else if (skippedHere) {
              // B2: no key on purpose (switch off, or a stale live set): drawn live, not a missing row.
              added = true;
            } else break;
          }
          if (!added) ok = false;
          await new Promise((r) => setTimeout(r, JOB_PAUSE_MS));
          if (!opts.force && this.opts.live() === 'live') {
            this.queue.add(id);
            return false;
          }
        }
    } finally {
      this.current = undefined;
    }
    if (ok) this.done(id);
    else {
      this.failed.add(id);
      this.opts.log.warn({ presentationId: id }, 'a presentation is left with pre-render keys missing');
    }
    return ok;
  }

  private done(id: string): void {
    this.unscanned.delete(id);
    this.failed.delete(id);
    if (!this.scanned) this.clean.add(id);
  }
}
