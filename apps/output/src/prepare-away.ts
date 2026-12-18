import { CLAMP, clampCrop } from '@ordo/renderer/clamp.ts';
import type { PictureTarget } from '@ordo/renderer/picture.ts';
import { RANK } from './lanes.ts';
import { PICTURE_MAX_BYTES } from './picture-head.ts';

/**
 * A large picture target prepared off the asset thread (track H, C1 headroom, H2; spec-H §H2): the first band of a
 * fresh 3840 x 2160 canvas (its 33 MB allocated and first touched) cost the asset worker 12-16 ms unloaded and up to
 * 54-58 ms under arm N ('picture-first', closing.md §3), and the 15 bands after it are the asset thread's too. While
 * `PREPARE_AWAY_ON` (@ordo/domain/prepareAway.ts) the output window starts a prepare worker (prepare.worker.ts) and
 * the asset worker sends such a target there: the very same code (`createDecoder` of decode.ts with the same want,
 * then `preparePictureSteps` of @ordo/renderer, one band a turn) runs on that worker's thread and the bitmap comes
 * back by transfer. The asset thread only awaits a message.
 *
 * - Which targets (`isLargeTarget`): 4 Mi px or more (3840-class; a 1920 full frame, 2.07 Mi px, stays in-thread),
 *   with no mask or flips (`shape`), rotation or effects (`ext`): those keep today's path byte for byte.
 * - Bounds: the worker takes only a whole safe id, a Blob of 1 B to PICTURE_MAX_BYTES and a target re-checked here
 *   (`checkTarget`: finite whole sizes from 1 to the output's size, `w * h * 4` within the cue's bitmap budget); one
 *   request runs at a time and at most PREPARE_QUEUE_MAX wait (one more is answered busy), in the rank of the job
 *   that sent them (`RANK` of lanes.ts: live, then armed, then late, as the asset thread's lanes order them), then in
 *   arrival order. Anything else is answered `ok: false`, and the asset thread prepares it as before, under its own
 *   clamps. Every request is answered exactly once, a cancelled one too (`why: 'cancelled'`, once the worker is done
 *   with it), so the client knows when the worker is idle.
 * - A GO's picture never waits behind other jobs' (review live-1): a running decode cannot be stopped and a band
 *   only between turns, so a request of a live job (`RANK.live` or more urgent) is sent only while the worker has
 *   no request of this client unanswered; otherwise it is prepared on the asset thread at the job's own rank, as
 *   0.14.0 did.
 * - The client (`AwayClient`, asset side) matches replies by id and checks the bitmap is exactly the target's size;
 *   anything else is closed and ignored. A worker silent for PREPARE_AWAY_TIMEOUT_MS while requests wait (no answer to
 *   any of them: each answer gives those still waiting the whole timeout again, deepen 1, as a busy worker answers
 *   its queue one at a time) is taken as dead: the waiting requests fall back and nothing more is sent (never a
 *   second 2 s wait). A cancel posts `cancel`; a bitmap that
 *   arrives for a request no longer waited for is closed. A prepare worker that errors is reported by the window
 *   (prepare-host.ts `onDead`, host.ts, `ToAsset` 'prepareGone'): `gone()` then falls back every waiting request at
 *   once and sends nothing more (review live-1: no 2 s wait for a worker known dead).
 */

/** Targets of at least this many pixels go away (4 Mi px: 3840 x 2160 does, 1920 x 1080 does not). */
export const PREPARE_AWAY_MIN_PX = 4 * 1024 * 1024;
/** No answer within this: prepared on the asset thread instead, and no more requests are sent. */
export const PREPARE_AWAY_TIMEOUT_MS = 2_000;
/** Requests waiting in the prepare worker behind the running one, at most. */
export const PREPARE_QUEUE_MAX = 4;
/** While a request is awaited, the job's cancel is checked this often (pictures.ts): far under the 250 ms stop. */
export const PREPARE_AWAY_POLL_MS = 8;

/** asset → prepare worker (its port). */
export type ToPrepare =
  | { t: 'size'; w: number; h: number }
  /** `rank`: the sending job's `RANK` (absent: armed). */
  | { t: 'prepare'; id: number; blob: Blob; target: PictureTarget; rank?: number }
  | { t: 'cancel'; id: number };

/** prepare worker → asset. */
export type FromPrepare =
  | { t: 'prepared'; id: number; ok: true; bitmap: ImageBitmap }
  | { t: 'prepared'; id: number; ok: false; why: string };

type Closable = { width: number; height: number; close(): void };

/** Whether a target goes to the prepare worker (see above). */
export function isLargeTarget(t: PictureTarget): boolean {
  return t.w * t.h >= PREPARE_AWAY_MIN_PX && !t.shape && !t.rotation && !t.ext;
}

const FITS = new Set(['contain', 'cover', 'stretch']);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A target as the prepare worker takes it, rebuilt from its checked fields (the crop clamped again), or why not.
 * `out`: the output's size in device pixels.
 */
export function checkTarget(v: unknown, out: { w: number; h: number }): PictureTarget | string {
  if (!v || typeof v !== 'object') return 'not a target';
  const t = v as Partial<PictureTarget>;
  const { w, h } = t;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !(w! >= 1 && h! >= 1)) return 'size';
  if (!(w! <= out.w && h! <= out.h)) return 'larger than the output';
  if (w! * h! * 4 > CLAMP.maxCueBitmapBytes) return 'over the cue budget';
  if (!finite(t.x) || !finite(t.y) || !finite(t.bx) || !finite(t.by) || !finite(t.bw) || !finite(t.bh))
    return 'geometry';
  if (typeof t.fit !== 'string' || !FITS.has(t.fit)) return 'fit';
  if (typeof t.key !== 'string' || t.key.length > 512) return 'key';
  if (t.shape !== undefined || t.rotation !== undefined || t.ext !== undefined) return 'not a plain target';
  const crop = clampCrop(t.crop);
  return {
    x: t.x,
    y: t.y,
    w: w!,
    h: h!,
    fit: t.fit,
    ...(crop ? { crop } : {}),
    bx: t.bx,
    by: t.by,
    bw: t.bw,
    bh: t.bh,
    key: t.key,
  };
}

/** What the prepare worker runs a request with (prepare.worker.ts: decode.ts and @ordo/renderer; tests: mocks). */
export type PrepareServerDeps<B extends Closable> = {
  /** The file decoded for this one target (decode.ts `createDecoder(...).decode` with `{ targets: [t] }`). */
  decode(blob: Blob, t: PictureTarget): Promise<B>;
  /** `preparePictureSteps` of the decode (with where it lies in its picture): one band a `next()`. */
  steps(src: B, t: PictureTarget): Iterator<void, B | undefined, void>;
  /** Yield to the worker's message loop (a cancel can arrive between two bands). */
  turn(): Promise<void>;
  post(m: FromPrepare, transfer?: Transferable[]): void;
};

type Req = {
  id: number;
  blob: Blob;
  target: PictureTarget;
  rank: number;
  cancelled: boolean;
  /** Dropped by `close()` (its client is gone): answered with nothing. */
  dropped?: boolean;
  /** Answered already (deepen 1: a cancel arriving after the answer, before the worker moved on, is not answered again). */
  answered?: boolean;
};

/** A request's rank as taken: a whole number within RANK, else armed. */
const rankOf = (v: unknown): number =>
  Number.isInteger(v) && (v as number) >= RANK.props && (v as number) <= RANK.bulk
    ? (v as number)
    : RANK.armed;

/** The prepare worker's requests (see above): validated, queued, one at a time, cancelled between bands. */
export class PrepareServer<B extends Closable> {
  deps: PrepareServerDeps<B>;
  private out: { w: number; h: number } | undefined;
  private queue: Req[] = [];
  private running: Req | undefined;

  constructor(deps: PrepareServerDeps<B>) {
    this.deps = deps;
  }

  onMessage(m: ToPrepare): void {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'size') {
      this.out =
        Number.isInteger(m.w) && Number.isInteger(m.h) && m.w > 0 && m.h > 0 ? { w: m.w, h: m.h } : undefined;
      return;
    }
    if (m.t === 'cancel') {
      const left = this.queue.filter((r) => r.id !== m.id);
      if (left.length !== this.queue.length) {
        this.queue = left;
        this.deps.post({ t: 'prepared', id: m.id, ok: false, why: 'cancelled' });
      }
      if (this.running?.id === m.id) this.running.cancelled = true;
      return;
    }
    if (m.t !== 'prepare') return;
    const id = typeof m.id === 'number' ? m.id : -1;
    const target = this.check(m, id);
    if (typeof target === 'string') {
      this.deps.post({ t: 'prepared', id, ok: false, why: target });
      return;
    }
    const r: Req = { id, blob: m.blob, target, rank: rankOf(m.rank), cancelled: false };
    // In rank, then arrival order.
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1]!.rank > r.rank) i--;
    this.queue.splice(i, 0, r);
    void this.pump();
  }

  /** Drops every request (the asset worker this server answered restarted): queued ones never run, a running one stops. */
  close(): void {
    this.queue = [];
    if (this.running) {
      this.running.cancelled = true;
      this.running.dropped = true;
    }
  }

  /** The request's target checked, or why it is refused. */
  private check(m: Extract<ToPrepare, { t: 'prepare' }>, id: number): PictureTarget | string {
    if (!Number.isSafeInteger(m.id) || m.id < 0) return 'id';
    if (this.running?.id === id || this.queue.some((r) => r.id === id)) return 'id';
    const b = m.blob as Partial<Blob> | undefined;
    if (
      !b ||
      typeof b.size !== 'number' ||
      typeof b.slice !== 'function' ||
      !(b.size > 0 && b.size <= PICTURE_MAX_BYTES)
    )
      return 'blob';
    if (!this.out) return 'no output size';
    const target = checkTarget(m.target, this.out);
    if (typeof target === 'string') return target;
    if (this.queue.length >= PREPARE_QUEUE_MAX) return 'busy';
    return target;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    for (let r = this.queue.shift(); r; r = this.queue.shift()) {
      this.running = r;
      try {
        await this.run(r);
      } finally {
        this.running = undefined;
      }
    }
  }

  /** Runs `r`; one that stops cancelled is answered so (its client then knows the worker is free). */
  private async run(r: Req): Promise<void> {
    await this.prepare(r);
    if (r.cancelled && !r.dropped && !r.answered)
      this.answer(r, { t: 'prepared', id: r.id, ok: false, why: 'cancelled' });
  }

  /** Each request is answered once. */
  private answer(r: Req, m: FromPrepare, transfer?: Transferable[]): void {
    r.answered = true;
    this.deps.post(m, transfer);
  }

  private async prepare(r: Req): Promise<void> {
    let src: B | undefined;
    try {
      src = await this.deps.decode(r.blob, r.target);
      if (r.cancelled) return;
      const g = this.deps.steps(src, r.target);
      let done = false;
      try {
        for (;;) {
          const x = g.next();
          if (x.done) {
            done = true;
            const bmp = x.value;
            if (!bmp) return this.answer(r, { t: 'prepared', id: r.id, ok: false, why: 'no canvas' });
            if (r.cancelled) {
              bmp.close();
              return;
            }
            this.answer(r, { t: 'prepared', id: r.id, ok: true, bitmap: bmp as unknown as ImageBitmap }, [
              bmp as unknown as Transferable,
            ]);
            return;
          }
          await this.deps.turn();
          if (r.cancelled) return;
        }
      } finally {
        // Abandoned between bands (a cancel): the generator's canvas is dropped.
        if (!done) g.return?.(undefined);
      }
    } catch {
      if (!r.cancelled) this.answer(r, { t: 'prepared', id: r.id, ok: false, why: 'failed' });
    } finally {
      src?.close();
    }
  }
}

/** One request awaited by the asset worker: its bitmap (undefined: prepare it here instead), and its cancel. */
export type AwayJob<B> = { done: Promise<B | undefined>; cancel(): void };

export type AwayStats = { sent: number; done: number; fallback: number; late: number; timeouts: number };

/** The asset worker's side (see above). */
export class AwayClient<B extends Closable = ImageBitmap> {
  readonly stats: AwayStats = { sent: 0, done: 0, fallback: 0, late: 0, timeouts: 0 };
  /** False once a request went unanswered: the worker is taken as dead and nothing more is sent. */
  usable = true;
  private seq = 0;
  /** Requests this client made that the worker has not answered (cancelled ones included), or whose blob is read. */
  private readonly outstanding = new Set<number>();
  private pending = new Map<
    number,
    { t: PictureTarget; finish: (b: B | undefined, fallback: boolean) => void; arm: () => void }
  >();
  private readonly port: { postMessage(m: ToPrepare, transfer?: Transferable[]): void };
  private readonly timeoutMs: number;
  private readonly onBitmap: ((b: B) => void) | undefined;

  constructor(
    port: { postMessage(m: ToPrepare, transfer?: Transferable[]): void },
    opts: { timeoutMs?: number; onBitmap?: (b: B) => void } = {},
  ) {
    this.port = port;
    this.timeoutMs = opts.timeoutMs ?? PREPARE_AWAY_TIMEOUT_MS;
    this.onBitmap = opts.onBitmap;
  }

  /** The output's size (the worker checks targets against it). */
  size(w: number, h: number): void {
    this.post({ t: 'size', w, h });
  }

  /**
   * Prepare `t` from the file `blob` resolves to, for a job of `rank` (`RANK`); undefined when the worker is not
   * usable, or for a live job while the worker has a request of this client unanswered (see above).
   */
  request(blob: Promise<Blob>, t: PictureTarget, rank: number = RANK.armed): AwayJob<B> | undefined {
    if (!this.usable) return undefined;
    if (rank <= RANK.live && this.outstanding.size > 0) return undefined;
    const id = ++this.seq;
    this.outstanding.add(id);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolve!: (b: B | undefined) => void;
    const done = new Promise<B | undefined>((r) => {
      resolve = r;
    });
    const finish = (b: B | undefined, fallback: boolean) => {
      if (settled) {
        b?.close();
        return;
      }
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      this.pending.delete(id);
      if (fallback) this.stats.fallback++;
      else if (b) this.stats.done++;
      resolve(b);
    };
    blob.then(
      (data) => {
        if (settled || !this.usable) {
          this.outstanding.delete(id);
          if (!settled) finish(undefined, true);
          return;
        }
        const arm = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(() => {
            this.post({ t: 'cancel', id });
            this.stats.timeouts++;
            this.usable = false;
            finish(undefined, true);
          }, this.timeoutMs);
        };
        this.pending.set(id, { t, finish, arm });
        arm();
        if (!this.post({ t: 'prepare', id, blob: data, target: t, rank })) {
          this.outstanding.delete(id);
          finish(undefined, true);
        } else this.stats.sent++;
      },
      () => {
        this.outstanding.delete(id);
        finish(undefined, true);
      },
    );
    return {
      done,
      cancel: () => {
        if (settled) return;
        if (this.pending.has(id)) this.post({ t: 'cancel', id });
        // Still outstanding while sent: the worker answers it once it stops (a blob still read is dropped then).
        else this.outstanding.delete(id);
        finish(undefined, false);
      },
    };
  }

  /** The prepare worker died (the window says so): every waiting request falls back now, and none is sent again. */
  gone(): void {
    this.usable = false;
    this.outstanding.clear();
    for (const p of [...this.pending.values()]) p.finish(undefined, true);
  }

  /** A message from the prepare worker. */
  onMessage(m: FromPrepare): void {
    if (!m || typeof m !== 'object' || m.t !== 'prepared' || typeof m.id !== 'number') return;
    // Deepen 1: an answer to one of this client's requests shows the worker alive (it runs one at a time): the
    // requests still waiting get the whole timeout again from now. Only silence is taken as death.
    if (this.outstanding.delete(m.id)) for (const p of this.pending.values()) p.arm();
    const bmp = m.ok ? (m.bitmap as unknown as Partial<B> | undefined) : undefined;
    const closable = !!bmp && typeof bmp === 'object' && typeof bmp.close === 'function';
    if (closable) this.onBitmap?.(bmp as B);
    const p = this.pending.get(m.id);
    if (!p) {
      if (closable) {
        (bmp as B).close();
        this.stats.late++;
      }
      return;
    }
    if (!m.ok) {
      p.finish(undefined, true);
      return;
    }
    if (!closable || bmp.width !== p.t.w || bmp.height !== p.t.h) {
      // Not the bitmap asked for: closed and ignored (the request times out and falls back).
      if (closable) (bmp as B).close();
      return;
    }
    p.finish(bmp as B, false);
  }

  private post(m: ToPrepare): boolean {
    try {
      this.port.postMessage(m);
      return true;
    } catch {
      this.usable = false;
      return false;
    }
  }
}
