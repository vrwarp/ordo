/**
 * One run of the native import, as its parts see it (`nativeImport.ts` builds the run and hands it to each of
 * them): the job's context, resume pairs and limits, the import core with `source.log`, the job log, the cancel check, and
 * what every step draws on together: the pool time and the picture budget. No step of the import is here.
 */
import { ImportCore } from '@ordo/importers/pptx-core.ts';
import { ImportLog } from '@ordo/importers/pptx-report.ts';
import type { RasterPutBack, SlideRef } from '@ordo/pptx-scene';
import type { JobCtx } from '../jobs.ts';
import { baseName } from '../media/service.ts';
import type { CpuPool } from '../pool.ts';
import { readSlideParts } from './deckParts.ts';
import { PictureBudget } from './pictures.ts';
import { logSafe } from './report.ts';
import {
  PPTX_LIMITS,
  type PptxDeps,
  type PptxImportOptions,
  type PptxNativePayload,
  type PptxNativeProgress,
  type SceneTaskInput,
  type SceneTaskOutput,
} from './shared.ts';

/** Reads the slide parts `names` of the stored deck (`readSlideParts`, `deckParts.ts`). */
type ReadSlideParts = (
  deck: string,
  scratch: string,
  signal: AbortSignal,
  names: Iterable<string>,
) => Promise<Map<string, Uint8Array>>;

/**
 * What the job may be given besides its deps (tests): a pool, smaller batches, pool-time budget or budget
 * of geometry files.
 */
export type NativeJobEnv = {
  pool?: Pick<CpuPool, 'run'>;
  limits?: Partial<Limits>;
  /**
   * 'Re-import from PowerPoint' (`buildNative`, `reimport.ts`): the deck slides (`SlideRef.index`) to build,
   * decided once the scan has listed the deck; undefined: every slide. Batches without one are not
   * converted, and only those slides' pictures and clips are stored.
   */
  only?: (listed: readonly SlideRef[]) => ReadonlySet<number> | undefined;
  /**
   * A re-import: the bytes of the stored slides it keeps as they are, which share the presentation's size
   * budget with the slides it builds (§3.4): added to `planImportSizes`' reserve, so the new slides go compact
   * where the merged presentation would pass it.
   */
  reserve?: number;
  /** A re-import: the bytes of the kept slides that carry a pre-render record, which share the whole-slide share (Q28.a). */
  heavyReserve?: number;
  /**
   * Reads the slide parts of a pool call from the stored deck just before the call, and again for the text rescue of a slide the
   * call could not convert (the import holds no slide between them): a test seam, `readSlideParts` by default.
   */
  readSlideParts?: ReadSlideParts;
  /**
   * Q57.d ('Reset slide from PowerPoint', `PptxReimportReq.rasters`): 'off' converts without the picture step of shapes (the
   * shapes within the limits come back as shapes, the ones over a limit as today's boxes or LibreOffice's art); decided once at
   * the job's start by `rastersFor`. Absent: the import's own answer.
   */
  rasters?: 'off';
  /**
   * B5 Part A ("Make shapes editable", `reimport.ts`): convert with the picture plan and write the run of this stored picture
   * of shapes as its shapes (`EmitOptions.rasterPutBack`). No picture is drawn (no browser, no picture step, nothing
   * deferred for a service beyond the re-import's lock rule); every other run's picture is left out of the built slides,
   * which the job never stores. `NativeBuild.putBack` says what became of it, per deck slide.
   */
  putBack?: RasterPutBack;
};

/**
 * A slide of a failed batch converted again on its own gets this long before its worker is stopped (the
 * pool's own timeout is 2 minutes for a batch of up to 150 slides).
 */
export const RETRY_SLIDE_MS = 30_000;
/** The text rescue: per slide, and for the whole import (lo-dependencies §4.5). */
export const RESCUE_SLIDE_MS = 2_000;
export const RESCUE_TOTAL_MS = 2 * 60_000;

/** The limits one run works under (`PPTX_LIMITS`, or a test's smaller ones). */
export type Limits = {
  batchSlides: number;
  batchXmlBytes: number;
  importPoolMs: number;
  geomFileBytes: number;
  batchGeomBytes: number;
  retrySlideMs: number;
  rescueSlideMs: number;
  rescueTotalMs: number;
  /** Reads a call's slide parts from the stored deck (`NativeJobEnv.readSlideParts`). */
  readSlides: ReadSlideParts;
};

/** The job's limits: `PPTX_LIMITS` and the rescue's, or the smaller ones the env gives (tests). */
export function jobLimits(env: NativeJobEnv): Limits {
  return {
    batchSlides: env.limits?.batchSlides ?? PPTX_LIMITS.batchSlides,
    batchXmlBytes: env.limits?.batchXmlBytes ?? PPTX_LIMITS.batchXmlBytes,
    importPoolMs: env.limits?.importPoolMs ?? PPTX_LIMITS.importPoolMs,
    geomFileBytes: env.limits?.geomFileBytes ?? PPTX_LIMITS.geomFileBytes,
    batchGeomBytes: env.limits?.batchGeomBytes ?? PPTX_LIMITS.batchGeomBytes,
    retrySlideMs: env.limits?.retrySlideMs ?? RETRY_SLIDE_MS,
    rescueSlideMs: env.limits?.rescueSlideMs ?? RESCUE_SLIDE_MS,
    rescueTotalMs: env.limits?.rescueTotalMs ?? RESCUE_TOTAL_MS,
    readSlides: env.readSlideParts ?? readSlideParts,
  };
}

/** Job log lines of one kind before the rest are only counted (the job log keeps 500 lines). */
const JOB_LOG_LINES = 20;

/** The job was cancelled: thrown at the next check. */
export class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

/**
 * A pool that cannot start fails the import (design/27 §12): the deck is never parsed on the event loop,
 * and LibreOffice never sees a deck as uploaded, so there is nothing safe to fall back to (the picture
 * import needs the pool for its render copy too). Nothing was saved; the import can be tried again.
 */
export function noPool(reason: string): never {
  throw new Error(
    `The hub could not start a conversion worker (${logSafe(reason)}): the deck was not imported. Try again in a moment.`,
  );
}

/** What the parts of one import share. */
export class ImportRun {
  /** The import core's steps 3-5 and their state (`@ordo/importers` `pptx-core.ts`): `source.log` and outline files. */
  readonly core: ImportCore;
  readonly options: PptxImportOptions;
  /** The presentation's title (0.16.0 HD-4: a part's "Title (part k of n)" once the deck is listed). */
  title: string;
  readonly deps: PptxDeps;
  readonly pool: Pick<CpuPool, 'run'>;
  readonly limits: Limits;
  readonly ctx: JobCtx<PptxNativePayload>;
  readonly done: PptxNativeProgress;
  readonly save: () => void;
  poolMs = 0;
  /** The largest worker heap a pool call reported (the §13 budget: ≤ 256 MB). */
  heapMb = 0;
  private jobLines = new Map<string, number>();
  scratch = '';
  /** The stored deck the calls' slides are read from. */
  deck = '';
  /** The decoded-megapixel budget of the import: the pictures of shapes and the bakes and prepared pictures share it. */
  readonly pictureBudget = new PictureBudget();

  constructor(
    deps: PptxDeps,
    pool: Pick<CpuPool, 'run'>,
    limits: Limits,
    ctx: JobCtx<PptxNativePayload>,
    done: PptxNativeProgress,
    save: () => void,
    reserve: number,
    heavyReserve: number,
  ) {
    this.deps = deps;
    this.pool = pool;
    this.limits = limits;
    this.ctx = ctx;
    this.done = done;
    this.save = save;
    this.options = ctx.payload.options ?? {};
    // The upload's file name: one line, like every other string that reaches a list or a log.
    this.title = logSafe(baseName(ctx.payload.name), 300) || 'PowerPoint';
    // LibreOffice can draw what ordo cannot (`HubTools`): decided once the tools are known (`steps`).
    this.core = new ImportCore({
      lo: true,
      log: new ImportLog(),
      warn: (kind, msg) => this.warn(kind, msg),
      geomFileBytes: limits.geomFileBytes,
      reserve,
      heavyReserve,
    });
  }

  /** `source.log` (the core's). */
  get log(): ImportLog {
    return this.core.log;
  }

  /** Whether LibreOffice draws what ordo cannot (the core's). */
  get lo(): boolean {
    return this.core.lo;
  }

  /**
   * Q24.b: whether this import keeps heavy, eligible slides whole (the core's): decided once, when the tools are known
   * (`steps`, C-IW3), and used for the pool's parse, the check of a browser scene, the import core and the result,
   * so one import never mixes two plans.
   */
  get whole(): boolean {
    return this.core.whole;
  }

  /** B2: whether this import's whole-slide plan lifts the anchors (the core's, decided with `whole`). */
  get anchored(): boolean {
    return this.core.anchored === true;
  }

  /** A warning in the job log (at most `JOB_LOG_LINES` per kind) and in `source.log`. */
  warn(kind: string, msg: string): void {
    this.log.add('warn', msg);
    const n = (this.jobLines.get(kind) ?? 0) + 1;
    this.jobLines.set(kind, n);
    if (n <= JOB_LOG_LINES) this.ctx.log(`[warn] ${logSafe(msg, 400)}`);
    else if (n === JOB_LOG_LINES + 1)
      this.ctx.log(`[warn] more ${kind} warnings are in the presentation's import log`);
  }

  checkCancelled(): void {
    if (this.ctx.signal.aborted) throw new Cancelled();
  }

  /** A `pptx-scene` pool call; `timeoutMs` stops its worker sooner than the pool's own timeout. */
  async scene(
    input: SceneTaskInput,
    transfer: ArrayBuffer[] = [],
    timeoutMs?: number,
  ): Promise<SceneTaskOutput> {
    const t0 = performance.now();
    const signal =
      timeoutMs === undefined
        ? this.ctx.signal
        : AbortSignal.any([this.ctx.signal, AbortSignal.timeout(Math.max(1, timeoutMs))]);
    try {
      const out = await this.pool.run('pptx-scene', input, { signal, transfer });
      this.heapMb = Math.max(this.heapMb, out.heapMb);
      return out;
    } finally {
      this.poolMs += performance.now() - t0;
    }
  }
}
