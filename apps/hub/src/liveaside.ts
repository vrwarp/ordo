/**
 * What the live service remembers beside its state (design/39 step 0): who started the service, and what was changed in
 * a service that ended and is not in the library yet. In a table of its own, so a restart of either process, or a library
 * that is away at End service, loses neither.
 */
import type { LiveFixes } from '@ordo/domain';
import { newId } from '@ordo/domain';
import type { Logger } from 'pino';
import { type Viewer, viewerOf } from './access.ts';
import type { Principal } from './auth.ts';
import type { DB } from './db.ts';
import { savedByOf } from './revisions.ts';
import type { ServiceEnd, ServiceMore, ServiceStart } from './services.ts';

/** Who sent a command, as far as the hub knows. */
export type Who = {
  viewer: Viewer;
  session?: string;
  booth?: { id: string; name: string };
  person?: string;
  /** As a version keeps it (`savedByOf`). */
  savedBy: string;
};
export type Started = {
  /** The service's own id: its record's in the library (services.ts). */
  id: string;
  playlistId: string;
  at?: number;
  who?: Omit<Who, 'viewer' | 'savedBy'>;
};
export type FixJob = { fixes: LiveFixes; viewer: Viewer; savedBy: string; service?: string };
/** The versions the library made of what was changed: the next changes are made to these. */
import type { LeftOutTexts } from '@ordo/protocol';
export type SavedFixes = {
  playlist?: number;
  decks?: Record<string, number>;
  /** What was not taken, for Booth to show (`ServiceFixesRes`). */
  left?: LeftOutTexts[];
};
/** What the library is told of a service, in this order: it began, what was changed in it, it ended. */
export type AsideJob = FixJob | ServiceStart | ServiceMore | ServiceEnd;
export const isRecord = (j: AsideJob): j is Exclude<AsideJob, FixJob> => 't' in j;

/** Who that is, for people to read. */
export const nameOf = (w: Who): string => (w.booth?.name ?? w.person ?? w.savedBy).slice(0, 500);

export function whoOf(p: Principal | null | undefined, ip: string): Who {
  const s = p?.kind === 'session' ? p : undefined;
  const name = s?.person?.name ?? (s?.booth ? 'Booth computer' : '');
  return {
    viewer: viewerOf(p ?? null),
    ...(s ? { session: s.sessionId } : {}),
    ...(s?.booth ? { booth: s.booth } : {}),
    ...(s?.person ? { person: s.person.name } : {}),
    savedBy: savedByOf(
      name.replace(/[^\p{L}\p{N} .,'’-]/gu, '').slice(0, 40),
      `${s?.role ?? 'system'}@${ip}`,
      false,
    ),
  };
}

const SQL = `CREATE TABLE IF NOT EXISTS live_aside (key TEXT PRIMARY KEY, json TEXT NOT NULL, at INTEGER NOT NULL)`;
const STARTED = 'started';
/** Every job's key, a record's too: they are read back in the order they came. */
const FIXES = 'fixes:';
const RETRY_MS = 15_000;
/** Answers that asking again does not change. */
const NEVER = new Set([400, 413, 422]);

export class LiveAside {
  private db: DB;
  private log: Logger;
  private save?: (job: AsideJob) => Promise<unknown>;
  private jobs = new Map<string, AsideJob>();
  private running?: Promise<void>;
  private again = false;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  started?: Started;

  constructor(db: DB, log: Logger) {
    this.db = db;
    this.log = log;
    db.exec(SQL);
  }

  /** Read what an earlier run left. Never throws: without it the service still runs. */
  load(): void {
    try {
      const rows = this.db.prepare(`SELECT key, json FROM live_aside ORDER BY at, rowid`).all() as {
        key: string;
        json: string;
      }[];
      for (const r of rows) {
        const v = JSON.parse(r.json);
        if (r.key === STARTED) this.started = v as Started;
        else if (r.key.startsWith(FIXES)) this.jobs.set(r.key, v as AsideJob);
      }
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'could not read what the last service left');
    }
  }

  setStarted(s: Started | undefined): void {
    this.started = s;
    if (s) this.write(STARTED, s);
    else this.drop(STARTED);
  }

  /** How many services' changes wait for the library. */
  get waiting(): number {
    return [...this.jobs.values()].filter((j) => !isRecord(j)).length;
  }

  tell(job: AsideJob): void {
    const key = `${FIXES}${newId()}`;
    this.jobs.set(key, job);
    this.write(key, job);
    void this.flush();
  }

  /** Who tells the library; it rejects while it cannot, and is asked again. */
  onJobs(save: (job: AsideJob) => Promise<unknown>): void {
    this.save = save;
  }

  /** Hand over what waits, oldest first. Called when something is added and when the library is there again. */
  flush(): Promise<void> {
    if (!this.save || this.stopped) return Promise.resolve();
    this.again = true;
    this.running ??= this.run(this.save).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(save: (job: AsideJob) => Promise<unknown>): Promise<void> {
    clearTimeout(this.timer);
    let failed = false;
    // Asked again while it ran (the library is there now): once more, not after the wait.
    while (this.again && !this.stopped) {
      this.again = false;
      failed = false;
      for (const [key, job] of this.jobs) {
        try {
          await save(job);
        } catch (e) {
          const err = (e as Error).message;
          if (this.stopped) return;
          if (!NEVER.has((e as { status?: number }).status ?? 0)) {
            this.log.warn({ err }, 'changes made live are not in the library yet; trying again');
            failed = true;
            // In order: a service's end lets go of the versions its changes are compared against.
            break;
          }
          this.log.error({ err }, 'the library refuses the changes made live; they are left out');
        }
        this.jobs.delete(key);
        if (this.stopped) return;
        this.drop(key);
      }
    }
    if (!failed) return;
    this.timer = setTimeout(() => void this.flush(), RETRY_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private write(key: string, v: unknown): void {
    try {
      this.db
        .prepare(`INSERT OR REPLACE INTO live_aside (key, json, at) VALUES (?, ?, ?)`)
        .run(key, JSON.stringify(v), Date.now());
    } catch (e) {
      // The disk is full: it stays in memory, as the service itself does (ADR 0019).
      this.log.warn({ err: (e as Error).message, key }, 'could not keep what goes with the service');
    }
  }
  private drop(key: string): void {
    try {
      this.db.prepare(`DELETE FROM live_aside WHERE key = ?`).run(key);
    } catch (e) {
      this.log.warn({ err: (e as Error).message, key }, 'could not forget what went with the service');
    }
  }
}
