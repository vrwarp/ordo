import { newId } from '@ordo/domain';
import { FONT_MATCH_JOB, type Job } from '@ordo/protocol';
import type { Logger } from 'pino';
import { type DB, nowIso } from './db.ts';
import { errorMessage, notFound } from './errors.ts';
import type { JobPacing } from './pacing.ts';
import type { AccessStore } from './access.ts';
import { inPacedScope, type Maker, makerScope, pacedScope } from './reqctx.ts';

export type JobClass = 'heavy' | 'light';
export type JobCtx<P = unknown> = {
  id: string;
  payload: P;
  signal: AbortSignal;
  log(msg: string): void;
  progress(f: number): void;
  /** Persist a payload change (resume points). */
  setPayload(p: P): void;
};
export type JobHandler<P = unknown> = (ctx: JobCtx<P>) => Promise<unknown>;

type JobRow = {
  id: string;
  kind: string;
  class: JobClass;
  state: Job['state'];
  progress: number;
  payload: string;
  log: string;
  result: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

const MAX_LOG = 500;
/** Node fires a longer delay (Infinity included) after 1 ms: never ask for more. */
const MAX_DELAY_MS = 2 ** 31 - 1;
/**
 * How long after a write of the queue's own failed (the data folder's disk is full) it is tried again: the tidying
 * at start, and the start of a queued job.
 */
export const JOBS_RETRY_MS = 30_000;

/**
 * Thrown by a handler that cannot run yet (a pptx follow-up while its presentation is live-locked, ADR 0007):
 * the job goes back to the queue and is not started again for `delayMs`. It is not a failure and does not
 * count as a crashed attempt. The delay lives in this process only: after a restart the job runs at once and
 * defers itself again if it still has to. `forService`: it waits for the service only, so End service starts it at once
 * (`JobQueue.onLiveMode`).
 */
export class JobDeferred extends Error {
  readonly delayMs: number;
  readonly forService: boolean;
  constructor(delayMs: number, message: string, opts: { forService?: boolean } = {}) {
    super(message);
    this.delayMs = delayMs;
    this.forService = opts.forService === true;
  }
}
/**
 * A job that was running when its process died is re-queued; after this many starts it fails for good
 * (design/25: a file that crashes the decoder is marked and never retried in a loop).
 */
export const MAX_JOB_ATTEMPTS = 3;

function toJob(r: JobRow, waiting = false): Job {
  return {
    id: r.id,
    kind: r.kind,
    state: r.state,
    progress: r.progress,
    log: JSON.parse(r.log) as string[],
    result: r.result ? JSON.parse(r.result) : undefined,
    error: r.error ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...(waiting ? { waiting: 'service' as const } : {}),
    ...(r.kind === FONT_MATCH_JOB ? { family: (JSON.parse(r.payload) as { family: string }).family } : {}),
  };
}

/**
 * Persisted in-process job queue: `heavy` jobs (video, documents) run one at a time, `light` jobs two at
 * a time. Jobs left `running` by a crash or shutdown are re-queued on start.
 */
export class JobQueue {
  private handlers = new Map<string, JobHandler<never>>();
  private giveUps = new Map<string, (payload: never, error: string) => void>();
  private running = new Map<string, { cls: JobClass; ctrl: AbortController; done: Promise<void> }>();
  private stopped = true;
  private lastNotify = new Map<string, number>();
  private idleWaiters: (() => void)[] = [];
  /** Deferred jobs (JobDeferred): not started before this time (ms since the epoch). */
  private notBefore = new Map<string, number>();
  /** Those of them that wait for the service to end (`JobDeferred.forService`). */
  private forService = new Set<string>();
  /** Running jobs that were withdrawn: their row is final, whatever their handler still says. */
  private withdrawn = new Set<string>();
  private wake: NodeJS.Timeout | undefined;
  private recoverTimer: NodeJS.Timeout | undefined;
  private recoverFailures = 0;
  private pumpFailures = 0;
  /** Running jobs stopped by `pause()` (going back to the queue when their handler ends). */
  private pausing = new Set<string>();
  private onPauses = new Map<string, (payload: never) => void>();

  private db: DB;
  private log: Logger;
  private limits: { heavy: number; light: number };
  private sendOne: (job: Job) => void;
  private sendMany: (jobs: Job[]) => void;
  /** The jobs clients were last told wait for the service (`Job.waiting`): `repump` sends only what changes. */
  private announcedWaiting = new Set<string>();
  /** Jobs paced while live (design/28 §5.3); absent: nothing is ever held. */
  readonly pacing?: JobPacing;
  /** Whose each job is (design/32). */
  private access?: AccessStore;
  /** `notifyMany`: several job changes as one library change (default: `notify` for each). */
  constructor(
    db: DB,
    log: Logger,
    limits: { heavy: number; light: number },
    notify: (job: Job) => void,
    opts: { pacing?: JobPacing; notifyMany?: (jobs: Job[]) => void; access?: AccessStore } = {},
  ) {
    this.db = db;
    this.log = log;
    this.limits = limits;
    this.sendOne = notify;
    this.sendMany =
      opts.notifyMany ??
      ((jobs) => {
        for (const j of jobs) notify(j);
      });
    this.pacing = opts.pacing;
    this.access = opts.access;
  }

  /** Tell clients about a job (and remember whether it was said to wait for the service). */
  private notify(job: Job): void {
    this.noteWaiting(job);
    this.sendOne(job);
  }

  private noteWaiting(job: Job): void {
    if (job.waiting) this.announcedWaiting.add(job.id);
    else this.announcedWaiting.delete(job.id);
  }

  /**
   * `giveUp` runs when a job of this kind is abandoned without its handler (too many crashed attempts);
   * `onPause` when a running job of this kind was stopped for a service (`pause()`) and is queued again.
   */
  register<P>(
    kind: string,
    handler: JobHandler<P>,
    giveUp?: (payload: P, error: string) => void,
    hooks: { onPause?: (payload: P) => void } = {},
  ): void {
    this.handlers.set(kind, handler as JobHandler<never>);
    if (giveUp) this.giveUps.set(kind, giveUp as (payload: never, error: string) => void);
    if (hooks.onPause) this.onPauses.set(kind, hooks.onPause as (payload: never) => void);
  }

  /** Was this job queued during a capped request, or by a job that was (`job_paced`)? */
  paced(id: string): boolean {
    return this.db.prepare(`SELECT 1 FROM job_paced WHERE job_id = ?`).get(id) !== undefined;
  }

  /** Whether the pacing rule holds this queued job now. */
  private heldNow(r: Pick<JobRow, 'id' | 'kind' | 'class' | 'state'>): boolean {
    if (!this.pacing || r.state !== 'queued' || r.class !== 'heavy' || !this.pacing.holding()) return false;
    return this.pacing.held({
      kind: r.kind,
      class: r.class,
      paced: this.pacing.enabled() || this.paced(r.id),
    });
  }

  attempts(id: string): number {
    const r = this.db.prepare(`SELECT attempts FROM job_attempts WHERE job_id = ?`).get(id) as
      | { attempts: number }
      | undefined;
    return r?.attempts ?? 0;
  }

  /**
   * Queue a job. With `after`, it is created at least a millisecond after that job: jobs of a class start
   * in creation order, and ids (random within a millisecond) would otherwise order two jobs queued in the
   * same millisecond either way (the PowerPoint import queues its clips after its LibreOffice follow-up).
   */
  enqueue(kind: string, payload: unknown, cls: JobClass = 'light', opts: { after?: Job } = {}): Job {
    let now = nowIso();
    const after = opts.after ? Date.parse(opts.after.createdAt) + 1 : Number.NaN;
    if (Number.isFinite(after) && after > Date.parse(now)) now = new Date(after).toISOString();
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO jobs (id, kind, class, state, progress, payload, log, created_at, updated_at) VALUES (?, ?, ?, 'queued', 0, ?, '[]', ?, ?)`,
      )
      .run(id, kind, cls, JSON.stringify(payload), now, now);
    // Queued during a capped (phone) request, or by a job that was: held while live whatever Phones says
    // (design/28 §10 items 8 and 11). Every class is marked, so a light job's heavy children inherit it.
    if (inPacedScope()) this.db.prepare(`INSERT OR IGNORE INTO job_paced (job_id) VALUES (?)`).run(id);
    // Whose it is: the owner's of the deck it works on, else of whoever's request or job queued it. The hub's own jobs have no maker, are shown to nobody on a
    // hub with accounts, and make nothing new unless they work on a deck (then it is the deck owner's).
    // A match for a missing font is the library's: every screen follows it (`adoptMatchJobs`), whoever asked first.
    if (kind === FONT_MATCH_JOB)
      this.access?.made('job', id, false, { owner: null, booth: true, everyone: true });
    else if (makerScope.getStore()) this.access?.madeJob(id, payload);
    const job = this.get(id);
    this.notify(job);
    queueMicrotask(() => this.pump());
    return job;
  }

  /**
   * Whether a job of `kind` whose payload holds `value` at its top-level `field` is queued or running. Every
   * such job is looked at (the `jobs_kind_state` index), in SQLite: no row cap, nothing parsed here.
   */
  active(kind: string, field: string, value: string): boolean {
    return this.activeId(kind, field, value) !== undefined;
  }

  /** The queued or running job of that `kind`, `field` and `value` (`active`): a second request joins it. */
  activeJob(kind: string, field: string, value: string): Job | undefined {
    const id = this.activeId(kind, field, value);
    return id === undefined ? undefined : this.get(id);
  }

  private activeId(kind: string, field: string, value: string): string | undefined {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(field)) throw new Error(`not a payload field: ${field}`);
    const row = this.db
      .prepare(
        `SELECT id FROM jobs WHERE kind = ? AND state IN ('queued','running')
           AND (CASE WHEN json_valid(payload) THEN json_extract(payload, ?) END) = ? LIMIT 1`,
      )
      .get(kind, `$.${field}`, value) as { id: string } | undefined;
    return row?.id;
  }

  get(id: string): Job {
    const r = this.db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRow | undefined;
    if (!r) throw notFound(`job ${id}`);
    return toJob(r, this.heldNow(r));
  }

  /**
   * The newest jobs, and every font match still to be added: a page that opens learns from it what is under way. `ids`: of
   * these only (one person's: other people's newer jobs do not push theirs off the list).
   */
  list(limit = 100, ids?: Iterable<string>): Job[] {
    const rows = ids
      ? this.db
          .prepare(
            `WITH mine AS (SELECT value AS id FROM json_each(?))
             SELECT * FROM jobs WHERE id IN (SELECT id FROM jobs WHERE id IN mine ORDER BY created_at DESC LIMIT ?)
               OR (kind = ? AND state IN ('queued','running') AND id IN mine) ORDER BY created_at DESC`,
          )
          .all(JSON.stringify([...ids]), limit, FONT_MATCH_JOB)
      : this.db
          .prepare(
            `SELECT * FROM jobs WHERE id IN (SELECT id FROM jobs ORDER BY created_at DESC LIMIT ?)
             OR (kind = ? AND state IN ('queued','running')) ORDER BY created_at DESC`,
          )
          .all(limit, FONT_MATCH_JOB);
    return (rows as JobRow[]).map((r) => toJob(r, this.heldNow(r)));
  }

  /**
   * End a queued or running job at once, 'done' with `result`: what it was for is not wanted any more. A running
   * handler is aborted (it must look at its `signal` before it commits), and what it still says is not recorded.
   */
  withdraw(id: string, result: unknown): void {
    const running = this.running.get(id);
    if (running) this.withdrawn.add(id);
    else {
      this.db.prepare(`DELETE FROM job_attempts WHERE job_id = ?`).run(id);
      this.notBefore.delete(id);
      this.forService.delete(id);
    }
    this.db.prepare(`DELETE FROM job_paced WHERE job_id = ?`).run(id);
    this.update(id, { state: 'done', progress: 1, result: JSON.stringify(result) });
    running?.ctrl.abort();
    queueMicrotask(() => this.pump());
  }

  start(): void {
    this.stopped = false;
    this.recover();
    this.pump();
  }

  /**
   * The tidying a start does. Every step writes, and a write fails while the data folder's disk is full: that must
   * not stop the hub from starting (the library process threw out of its start and the supervisor restarted it for
   * ever, so a hub restarted while full never came up). What failed is logged and tried again every JOBS_RETRY_MS;
   * each step is safe to repeat. Until it succeeds an interrupted job stays 'running' in its row and is not run.
   */
  private recover(): void {
    clearTimeout(this.recoverTimer);
    this.recoverTimer = undefined;
    if (this.stopped) return;
    try {
      this.tidy();
      if (this.recoverFailures) this.log.info({ tries: this.recoverFailures }, 'job queue tidied after all');
      this.recoverFailures = 0;
    } catch (e) {
      if (this.recoverFailures++ % 20 === 0)
        this.log.error(
          { err: errorMessage(e), tries: this.recoverFailures },
          'the job queue could not be tidied at start (is the disk full?); jobs that were running wait, and it is tried again',
        );
      this.recoverTimer = setTimeout(() => {
        this.recover();
        if (!this.recoverTimer) this.pump();
      }, JOBS_RETRY_MS);
      this.recoverTimer.unref();
    }
  }

  private tidy(): void {
    // Jobs left running were interrupted: by a shutdown (normally re-queued already) or by the process
    // dying under them. One that has already been started MAX_JOB_ATTEMPTS times is not tried again.
    for (const r of this.db.prepare(`SELECT * FROM jobs WHERE state = 'running'`).all() as JobRow[]) {
      const n = this.attempts(r.id);
      if (n < MAX_JOB_ATTEMPTS) {
        this.db.prepare(`UPDATE jobs SET state = 'queued' WHERE id = ?`).run(r.id);
        continue;
      }
      const error = `Stopped ${n} times while this job was running (the process crashed or was killed); not retried`;
      this.log.error({ job: r.id, kind: r.kind, attempts: n }, 'job abandoned after repeated crashes');
      const lines = [...(JSON.parse(r.log) as string[]), `error: ${error}`];
      this.update(r.id, { state: 'failed', error, log: JSON.stringify(lines) });
      try {
        const payload = JSON.parse(r.payload) as unknown;
        this.asMaker(r.id, payload, () => this.giveUps.get(r.kind)?.(payload as never, error));
      } catch (e) {
        this.log.warn({ job: r.id, err: errorMessage(e) }, 'job give-up handler failed');
      }
    }
    this.db
      .prepare(
        `DELETE FROM job_attempts WHERE job_id NOT IN (SELECT id FROM jobs WHERE state IN ('queued','running'))`,
      )
      .run();
    this.db
      .prepare(
        `DELETE FROM job_paced WHERE job_id NOT IN (SELECT id FROM jobs WHERE state IN ('queued','running'))`,
      )
      .run();
    // Old finished jobs are pruned after 30 days.
    this.db
      .prepare(`DELETE FROM jobs WHERE state IN ('done','failed') AND updated_at < ?`)
      .run(new Date(Date.now() - 30 * 86400_000).toISOString());
    for (const t of ['owners', 'shares'])
      this.db.prepare(`DELETE FROM ${t} WHERE kind = 'job' AND id NOT IN (SELECT id FROM jobs)`).run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.wake);
    clearTimeout(this.recoverTimer);
    for (const r of this.running.values()) r.ctrl.abort();
    await Promise.allSettled([...this.running.values()].map((r) => r.done));
  }

  /** Jobs deferred by their handler (`JobDeferred`), with the time each may start again. */
  deferred(): { id: string; notBefore: number }[] {
    return [...this.notBefore].map(([id, notBefore]) => ({ id, notBefore }));
  }

  /** Let a deferred job start at the next chance (End service, for those that wait for it; tests). */
  undefer(id?: string): void {
    if (id === undefined) this.notBefore.clear();
    else this.notBefore.delete(id);
    queueMicrotask(() => this.pump());
  }

  /** Resolves when nothing is queued or running (tests). Deferred jobs do not count as queued. */
  idle(): Promise<void> {
    if (!this.running.size && !this.nextQueued('heavy') && !this.nextQueued('light'))
      return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private nextQueued(cls: JobClass): JobRow | undefined {
    const busy = [...this.running.keys()];
    const now = Date.now();
    const waiting = (id: string) => (this.notBefore.get(id) ?? 0) > now;
    // Held heavy jobs are filtered in SQL, so they never fill the LIMIT and starve a job that may run.
    const held = this.heldFilter(cls);
    if (held === null) return undefined;
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE state = 'queued' AND class = ?${held.sql} ORDER BY created_at, id LIMIT ${20 + this.notBefore.size}`,
      )
      .all(cls, ...held.args) as JobRow[];
    return rows.find((r) => !busy.includes(r.id) && !waiting(r.id));
  }

  /**
   * The SQL that leaves out the jobs the pacing rule holds (design/28 §5.3): every heavy job but the exempt
   * kinds while Phones is on (null: none can start), the paced ones otherwise; nothing outside a hold.
   */
  private heldFilter(cls: JobClass): { sql: string; args: string[] } | null {
    const p = this.pacing;
    if (!p || cls !== 'heavy' || !p.holding()) return { sql: '', args: [] };
    const exempt = p.exemptKinds();
    const inExempt = exempt.length ? `kind IN (${exempt.map(() => '?').join(', ')})` : '0';
    if (p.enabled()) return exempt.length ? { sql: ` AND ${inExempt}`, args: [...exempt] } : null;
    return {
      sql: ` AND (id NOT IN (SELECT job_id FROM job_paced) OR ${inExempt})`,
      args: [...exempt],
    };
  }

  /** Whether any heavy job is queued (the pacing timer is set only then). */
  private heavyQueued(): boolean {
    return (
      this.db.prepare(`SELECT 1 FROM jobs WHERE state = 'queued' AND class = 'heavy' LIMIT 1`).get() !==
      undefined
    );
  }

  /**
   * Pump again when the earliest deferred job may start, or when the pacing grace ends with held jobs
   * queued. While live there is no pacing timer at all: End service wakes the queue (`repump`).
   */
  private schedule(): void {
    clearTimeout(this.wake);
    this.wake = undefined;
    if (this.stopped) return;
    const now = Date.now();
    for (const [id, t] of this.notBefore) if (t <= now) this.notBefore.delete(id);
    let next = this.notBefore.size ? Math.min(...this.notBefore.values()) : undefined;
    const paceAt = this.pacing?.wakeAt(now);
    if (paceAt !== undefined && this.heavyQueued())
      next = next === undefined ? paceAt : Math.min(next, paceAt);
    if (next === undefined) return;
    this.wake = setTimeout(() => this.pump(), Math.min(MAX_DELAY_MS, Math.max(0, next - now) + 5));
    this.wake.unref();
  }

  /**
   * At goLive (design/28 §5.3, owner question 3): a running heavy job the pacing rule now holds is stopped and
   * queued again without counting an attempt; its kind's `onPause` puts what it was working on back as it
   * was (media: 'processing' back to 'uploaded'). It starts again from the beginning after the service.
   */
  pause(): void {
    if (!this.pacing) return;
    for (const [id, r] of this.running) {
      if (r.cls !== 'heavy' || this.pausing.has(id)) continue;
      const row = this.db.prepare(`SELECT kind FROM jobs WHERE id = ?`).get(id) as
        | { kind: string }
        | undefined;
      if (!row) continue;
      const paced = this.pacing.enabled() || this.paced(id);
      if (!this.pacing.held({ kind: row.kind, class: 'heavy', paced })) continue;
      this.log.info({ job: id, kind: row.kind }, 'heavy job stopped for the service; queued again');
      this.pausing.add(id);
      r.ctrl.abort();
    }
  }

  /**
   * The live service's mode, as this process learns it (design/28 §5.3): goLive stops the heavy jobs the rule
   * now holds (`pause`), End service starts the grace; either way the queue looks again. Call it before
   * `start()` with the mode at start, so a library restarted during a service never relaunches a held job.
   */
  onLiveMode(mode: 'idle' | 'live'): void {
    if (mode === 'idle' && this.forService.size) {
      for (const id of this.forService) this.undefer(id);
      this.forService.clear();
    }
    const p = this.pacing;
    if (!p || (mode === 'live') === p.live()) return;
    p.onMode(mode);
    if (mode === 'live') this.pause();
    this.repump();
  }

  /** `settings.phones.enabled` changed: during a service, heavy jobs it now holds are stopped too. */
  setPhones(on: boolean): void {
    const p = this.pacing;
    if (!p || p.enabled() === on) return;
    p.setEnabled(on);
    if (on && p.live()) this.pause();
    this.repump();
  }

  /**
   * The live mode or the Phones setting changed: tell clients which queued heavy jobs now wait for the
   * service, or no longer do (`Job.waiting`), in one change; then start what may start and set the timer for
   * the rest. Only jobs whose `waiting` changes are sent: with Phones off and no phone, goLive and End service
   * send nothing, as before P0 (the review measured 29 notifications each, one library delta apiece, for 29
   * queued heavy jobs).
   */
  repump(): void {
    if (this.stopped) return;
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE state = 'queued' AND class = 'heavy' ORDER BY created_at, id LIMIT 200`,
      )
      .all() as JobRow[];
    const changed: Job[] = [];
    for (const r of rows) {
      const held = this.heldNow(r);
      if (held !== this.announcedWaiting.has(r.id)) changed.push(toJob(r, held));
    }
    if (changed.length) {
      for (const j of changed) this.noteWaiting(j);
      this.sendMany(changed);
    }
    this.pump();
  }

  private pump(): void {
    if (this.stopped) return;
    try {
      for (const cls of ['heavy', 'light'] as const) {
        let active = [...this.running.values()].filter((r) => r.cls === cls).length;
        while (active < this.limits[cls]) {
          const row = this.nextQueued(cls);
          if (!row) break;
          this.launch(row);
          active++;
        }
      }
      this.pumpFailures = 0;
    } catch (e) {
      // Starting a job writes its row (its attempt, its state): with the disk full that fails, and out of a timer
      // or a microtask it would end the library process. The job stays queued and is tried again.
      if (this.pumpFailures++ % 20 === 0)
        this.log.error(
          { err: errorMessage(e), tries: this.pumpFailures },
          'a queued job could not be started (is the disk full?); it stays queued and is tried again',
        );
      clearTimeout(this.wake);
      this.wake = setTimeout(() => this.pump(), JOBS_RETRY_MS);
      this.wake.unref();
      return;
    }
    this.schedule();
    if (!this.running.size && this.idleWaiters.length) {
      const w = this.idleWaiters.splice(0);
      for (const f of w) f();
    }
  }

  private update(id: string, fields: Partial<Omit<JobRow, 'id'>>, force = true): void {
    const keys = Object.keys(fields);
    this.db
      .prepare(`UPDATE jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(fields), nowIso(), id);
    const now = Date.now();
    if (force || now - (this.lastNotify.get(id) ?? 0) > 500) {
      this.lastNotify.set(id, now);
      this.notify(this.get(id));
    }
  }

  /**
   * Runs `fn` as the maker of what this job makes (`AccessStore.jobMaker`); on a hub without accounts, as it is. Asked each
   * time something is made: while a long import runs, its owner's files may be handed over, or the owner removed.
   */
  private asMaker<T>(id: string, payload: unknown, fn: () => T): T {
    const { access } = this;
    if (!access?.on) return fn();
    // The hub's own job: it has no maker, and makes nothing.
    if (!access.jobMaker(id, payload)) return makerScope.run(undefined as unknown as Maker, fn);
    const now = (): Maker => {
      const m = access.jobMaker(id, payload);
      if (!m) throw new Error('Whoever started this has no account any more');
      return m;
    };
    const maker: Maker = {
      get owner() {
        return now().owner;
      },
      get booth() {
        return now().booth;
      },
      get everyone() {
        return now().everyone;
      },
    };
    return makerScope.run(maker, fn);
  }

  /**
   * What the hub's log says of a failed job. The log goes to whoever helps with a problem, and an error may quote the
   * file: a person's own job says what went wrong in the job itself only.
   */
  private logged(id: string, e: unknown): string {
    return this.access?.on && this.access.ownerOf('job', id)
      ? 'left out: a person’s own import'
      : errorMessage(e);
  }

  /** Is this running job's end written already: withdrawn, or failed because its person was removed (`dropPerson`)? */
  private ended(id: string): boolean {
    if (this.withdrawn.has(id)) return true;
    const r = this.db.prepare(`SELECT state FROM jobs WHERE id = ?`).get(id) as { state: string } | undefined;
    return r?.state === 'failed';
  }

  private launch(row: JobRow): void {
    const ctrl = new AbortController();
    const handler = this.handlers.get(row.kind);
    const logLines = JSON.parse(row.log) as string[];
    let payload = JSON.parse(row.payload) as unknown;
    // Counted before the handler runs, so a crash inside it still counts.
    this.db
      .prepare(
        `INSERT INTO job_attempts (job_id, attempts) VALUES (?, 1) ON CONFLICT(job_id) DO UPDATE SET attempts = attempts + 1`,
      )
      .run(row.id);
    this.update(row.id, { state: 'running' });
    const ctx: JobCtx<unknown> = {
      id: row.id,
      payload,
      signal: ctrl.signal,
      log: (m) => {
        if (this.withdrawn.has(row.id)) return;
        logLines.push(`${new Date().toISOString().slice(11, 19)} ${m}`);
        // Over the cap, routine lines go first so the warnings of a large import are what remains.
        while (logLines.length > MAX_LOG) {
          const i = logLines.findIndex((l) => !/\[(warn|error)\]/.test(l));
          logLines.splice(i >= 0 ? i : 0, 1);
        }
        this.update(row.id, { log: JSON.stringify(logLines) }, false);
      },
      progress: (f) => {
        if (this.withdrawn.has(row.id)) return;
        this.update(row.id, { progress: Math.max(0, Math.min(1, f)) }, false);
      },
      setPayload: (p) => {
        payload = p;
        ctx.payload = p;
        this.update(row.id, { payload: JSON.stringify(p) }, false);
      },
    };
    // The handler runs in its own job's scope: a job it queues inherits this job's flag, and a pump started
    // inside a capped request never marks another session's jobs (reqctx.ts). A hub that never saw a phone
    // never enters the scope at all (`getStore()` is undefined until a first `run`), so it never turns on the
    // process's promise tracking (Node 22; review of P0).
    const paced = this.paced(row.id);
    const inPace = (fn: () => Promise<void>) =>
      paced || pacedScope.getStore() !== undefined ? pacedScope.run(paced, fn) : fn();
    // The same for whose the things are that it makes (`makerScope`); never the maker of the request that pumped.
    const inScope = (fn: () => Promise<void>) => this.asMaker(row.id, payload, () => inPace(fn));
    const done = inScope(async () => {
      await Promise.resolve();
      try {
        if (!handler) throw new Error(`No handler for job kind ${row.kind}`);
        const result = await handler(ctx as JobCtx<never>);
        if (this.ended(row.id)) return;
        this.update(row.id, {
          state: 'done',
          progress: 1,
          result: result === undefined ? null : JSON.stringify(result),
          log: JSON.stringify(logLines),
        });
        this.db.prepare(`DELETE FROM job_paced WHERE job_id = ?`).run(row.id);
      } catch (e) {
        if (this.ended(row.id)) {
          // Its row says so already.
        } else if (e instanceof JobDeferred && !this.stopped) {
          // Not a crashed attempt: back to the queue, not started again before its time.
          this.db
            .prepare(`UPDATE job_attempts SET attempts = MAX(0, attempts - 1) WHERE job_id = ?`)
            .run(row.id);
          const delay = Math.max(0, Math.min(24 * 3600_000, e.delayMs));
          this.notBefore.set(row.id, Date.now() + delay);
          if (e.forService) this.forService.add(row.id);
          logLines.push(`${new Date().toISOString().slice(11, 19)} ${e.message}`);
          this.update(row.id, { state: 'queued', log: JSON.stringify(logLines) });
        } else if (ctrl.signal.aborted && this.pausing.has(row.id) && !this.stopped) {
          // Stopped for the service (`pause()`): not a crashed attempt; back to the queue, held until it ends.
          this.db
            .prepare(`UPDATE job_attempts SET attempts = MAX(0, attempts - 1) WHERE job_id = ?`)
            .run(row.id);
          logLines.push(
            `${new Date().toISOString().slice(11, 19)} stopped for the service; starts again after it`,
          );
          this.update(row.id, { state: 'queued', progress: 0, log: JSON.stringify(logLines) });
          try {
            this.onPauses.get(row.kind)?.(payload as never);
          } catch (err) {
            this.log.warn({ job: row.id, err: errorMessage(err) }, 'job pause hook failed');
          }
        } else if (ctrl.signal.aborted && this.stopped) {
          // Shutdown: leave it queued so the next start resumes it. A clean stop is not a crashed attempt.
          this.db
            .prepare(`UPDATE job_attempts SET attempts = MAX(0, attempts - 1) WHERE job_id = ?`)
            .run(row.id);
          this.update(row.id, { state: 'queued', log: JSON.stringify(logLines) });
        } else {
          logLines.push(`error: ${errorMessage(e)}`);
          this.log.warn({ job: row.id, kind: row.kind, err: this.logged(row.id, e) }, 'job failed');
          this.update(row.id, { state: 'failed', error: errorMessage(e), log: JSON.stringify(logLines) });
          this.db.prepare(`DELETE FROM job_paced WHERE job_id = ?`).run(row.id);
        }
      } finally {
        this.pausing.delete(row.id);
        this.withdrawn.delete(row.id);
        this.running.delete(row.id);
        this.lastNotify.delete(row.id);
        this.pump();
      }
    });
    this.running.set(row.id, { cls: row.class, ctrl, done });
  }
}
