/**
 * The services this hub ran, and what each of them pins (design/39 §6, §7). A running service uses the versions it went
 * live with: the files its copy names and the versions its live fixes are compared against are kept, whatever is saved,
 * trimmed or deleted meanwhile. When it ends the versions are let go; its files stay as long as its record does, so that
 * it can be opened again as it was. The copy itself is a file of its own (`services/<id>.json.gz`), written by whoever ran
 * the service.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { BandRecord, type ResolvedPlaylist } from '@ordo/domain';
import type Database from 'better-sqlite3';
import type { Logger } from 'pino';
import { z } from 'zod';
import { type DB, writeTx } from './db.ts';

/** A service that runs longer than this was forgotten: the hub's housekeeping no longer waits for it. */
export const FORGOTTEN_MS = 12 * 3_600_000;
/** A record, and with it the files of that service, is kept this long after the service ended. */
export const RECORD_KEPT_MS = 365 * 86_400_000;
export const SERVICES_DIR = 'services';

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const Text = z.string().max(500);
const Hash = z.string().regex(/^[0-9a-f]{64}$/);

const LeftOutFix = z.object({
  deckId: z.string().max(200),
  title: Text,
  texts: z.array(z.string().max(2000)).max(200),
});
/** A fix made live that is not in the library, because somebody else changed the same words since. */
export type LeftOutFix = z.infer<typeof LeftOutFix>;

export const ServiceStart = z
  .object({
    t: z.literal('start'),
    id: Id,
    room: Id,
    at: z.number(),
    by: Text.optional(),
    playlist: z.object({ id: z.string().max(200), rev: z.number().int(), name: z.string().max(500) }),
    decks: z.array(z.object({ id: z.string().max(200), rev: z.number().int(), title: Text })).max(10_000),
    files: z.array(Hash).max(200_000),
  })
  .strict();
export type ServiceStart = z.infer<typeof ServiceStart>;
/** The running service shows files it did not begin with. */
export const ServiceMore = z
  .object({ t: z.literal('more'), id: Id, files: z.array(Hash).max(200_000) })
  .strict();
export type ServiceMore = z.infer<typeof ServiceMore>;
export const ServiceEnd = z
  .object({
    t: z.literal('end'),
    id: Id,
    at: z.number(),
    by: Text.optional(),
    /** For the band: the songs it had on the screens, and what was tried (bandstore.ts). */
    band: BandRecord.optional(),
  })
  .strict();
export type ServiceEnd = z.infer<typeof ServiceEnd>;

export type ServiceRecord = {
  id: string;
  room: string;
  playlistId: string;
  name: string;
  startedAt: number;
  startedBy?: string;
  endedAt?: number;
  endedBy?: string;
  decks: { id: string; rev: number; title: string }[];
  leftOut: LeftOutFix[];
};

type Row = {
  id: string;
  room: string;
  playlist_id: string;
  name: string;
  started_at: number;
  started_by: string | null;
  ended_at: number | null;
  ended_by: string | null;
  decks: string;
  left_out: string;
};

/** A condition for pruning: this version of `kind` is one a running service needs. */
export const pinnedRevs = (kind: 'presentation' | 'playlist', id: string): string =>
  `(SELECT rev FROM pinned_revisions WHERE kind = '${kind}' AND id = ${id})`;

/** Where the copy of a service is, under the data folder. */
export const serviceCopyPath = (dataDir: string, id: string): string =>
  join(dataDir, SERVICES_DIR, `${Id.parse(id)}.json.gz`);

const toRecord = (r: Row): ServiceRecord => ({
  id: r.id,
  room: r.room,
  playlistId: r.playlist_id,
  name: r.name,
  startedAt: r.started_at,
  ...(r.started_by ? { startedBy: r.started_by } : {}),
  ...(r.ended_at === null ? {} : { endedAt: r.ended_at }),
  ...(r.ended_by ? { endedBy: r.ended_by } : {}),
  decks: JSON.parse(r.decks) as ServiceRecord['decks'],
  leftOut: JSON.parse(r.left_out) as LeftOutFix[],
});

export class Services {
  private db: DB;
  private statements = new Map<string, Database.Statement>();
  private waiting = new Map<string, Set<() => void>>();

  constructor(db: DB) {
    this.db = db;
  }

  private q(sql: string): Database.Statement {
    let s = this.statements.get(sql);
    if (!s) this.statements.set(sql, (s = this.db.prepare(sql)));
    return s;
  }

  /** Whether a service's record needs this file. */
  pinsFile(hash: string): boolean {
    return !!this.q(`SELECT 1 FROM pinned_files WHERE hash = ? LIMIT 1`).get(hash);
  }

  /** The newest services that keep this file (what is in the trash keeps its files the same way, trash.ts). */
  keeping(hash: string, limit: number): string[] {
    const rows = this.q(
      `SELECT s.id FROM pinned_files p JOIN services s ON s.id = p.service_id WHERE p.hash = ? ORDER BY s.started_at DESC LIMIT ?`,
    ).all(hash, limit) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Told again (a restart in between), it changes nothing. */
  start(s: ServiceStart): void {
    writeTx(this.db, () => {
      const r = this.q(
        `INSERT OR IGNORE INTO services (id, room, playlist_id, name, started_at, started_by, decks) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(s.id, s.room, s.playlist.id, s.playlist.name, s.at, s.by ?? null, JSON.stringify(s.decks));
      if (!r.changes) return;
      // One whose end nobody told (its room's database was lost) is over: a room runs one service at a time.
      const lost = this.q(`SELECT id FROM services WHERE room = ? AND ended_at IS NULL AND id <> ?`).all(
        s.room,
        s.id,
      );
      for (const { id } of lost as { id: string }[]) this.end({ t: 'end', id, at: s.at });
      const file = this.q(`INSERT OR IGNORE INTO pinned_files (hash, service_id) VALUES (?, ?)`);
      for (const h of s.files) file.run(h, s.id);
      const rev = this.q(
        `INSERT OR IGNORE INTO pinned_revisions (kind, id, rev, service_id) VALUES (?, ?, ?, ?)`,
      );
      rev.run('playlist', s.playlist.id, s.playlist.rev, s.id);
      for (const d of s.decks) rev.run('presentation', d.id, d.rev, s.id);
    });
  }

  /**
   * One that a computer ran by itself while it was away (design/42 step 11), or that it went on with: told when it is over.
   * It never touches what runs here.
   */
  held(s: ServiceStart, endedAt: number): void {
    const was = this.get(s.id);
    if (was && was.endedAt === undefined) return;
    writeTx(this.db, () => {
      this.q(
        `INSERT INTO services (id, room, playlist_id, name, started_at, started_by, decks, ended_at, ended_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET ended_at = excluded.ended_at, decks = excluded.decks`,
      ).run(
        s.id,
        s.room,
        s.playlist.id,
        s.playlist.name,
        s.at,
        s.by ?? null,
        JSON.stringify(s.decks),
        endedAt,
        s.by ?? null,
      );
      this.more({ t: 'more', id: s.id, files: s.files });
    });
  }

  more(m: ServiceMore): void {
    if (!this.get(m.id)) return;
    const file = this.q(`INSERT OR IGNORE INTO pinned_files (hash, service_id) VALUES (?, ?)`);
    writeTx(this.db, () => {
      for (const h of m.files) file.run(h, m.id);
    });
  }

  leftOut(id: string, fixes: readonly LeftOutFix[]): void {
    if (!fixes.length) return;
    // A service that another room's Go live saved in between has left some out before (design/39 S2).
    const all = new Map(this.get(id)?.leftOut.map((f) => [f.deckId, f]));
    for (const f of fixes) {
      const texts = new Set([...(all.get(f.deckId)?.texts ?? []), ...f.texts]);
      all.set(f.deckId, { ...f, texts: [...texts].slice(0, 200) });
    }
    this.q(`UPDATE services SET left_out = ? WHERE id = ?`).run(
      JSON.stringify([...all.values()].slice(0, 200)),
      id,
    );
  }

  /** The last thing told of a service: its fixes were saved before. */
  end(e: ServiceEnd): void {
    writeTx(this.db, () => {
      this.q(`UPDATE services SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL`).run(
        e.at,
        e.by ?? null,
        e.id,
      );
      this.q(`DELETE FROM pinned_revisions WHERE service_id = ?`).run(e.id);
    });
    const w = this.waiting.get(e.id);
    this.waiting.delete(e.id);
    for (const f of w ?? []) f();
  }

  get(id: string): ServiceRecord | undefined {
    const r = this.q(`SELECT * FROM services WHERE id = ?`).get(id) as Row | undefined;
    return r && toRecord(r);
  }

  /** The record once its service has ended and its fixes are dealt with; as it is after `ms`. */
  async ended(id: string, ms: number): Promise<ServiceRecord | undefined> {
    const now = this.get(id);
    if (!now || now.endedAt !== undefined) return now;
    await new Promise<void>((done) => {
      const all = this.waiting.get(id) ?? new Set();
      this.waiting.set(id, all);
      const over = () => {
        clearTimeout(t);
        all.delete(over);
        if (!all.size && this.waiting.get(id) === all) this.waiting.delete(id);
        done();
      };
      const t = setTimeout(over, ms);
      t.unref();
      all.add(over);
    });
    return this.get(id);
  }

  /** Whether one of the services that run began in the last hours: work that can wait, waits for it. */
  recent(now = Date.now()): boolean {
    const r = this.q(
      `SELECT MAX(started_at) AS at, COUNT(*) AS n FROM services WHERE ended_at IS NULL`,
    ).get() as {
      at: number | null;
      n: number;
    };
    // None is known although one runs: the library has not heard of it yet.
    return !r.n || now - r.at! < FORGOTTEN_MS;
  }

  /** Newest first. */
  list(limit = 200): ServiceRecord[] {
    return (this.q(`SELECT * FROM services ORDER BY started_at DESC LIMIT ?`).all(limit) as Row[]).map(
      toRecord,
    );
  }

  /** The records past their time go, with their copies; answers the files nothing of a service pins any more. */
  async expire(dataDir: string, now = Date.now()): Promise<string[]> {
    const old = this.q(`SELECT id FROM services WHERE ended_at <= ?`).all(now - RECORD_KEPT_MS) as {
      id: string;
    }[];
    const out: string[] = [];
    for (const { id } of old) {
      await rm(serviceCopyPath(dataDir, id), { force: true });
      writeTx(this.db, () => {
        const files = this.q(`SELECT hash FROM pinned_files WHERE service_id = ?`).all(id) as {
          hash: string;
        }[];
        this.q(`DELETE FROM pinned_files WHERE service_id = ?`).run(id);
        this.q(`DELETE FROM services WHERE id = ?`).run(id);
        for (const { hash } of files) if (!this.pinsFile(hash)) out.push(hash);
      });
    }
    return out;
  }
}

const HEX64 = /"([0-9a-f]{64})"/g;
export function filesIn(json: string): string[] {
  const files = new Set<string>();
  for (const m of json.matchAll(HEX64)) files.add(m[1]!);
  return [...files];
}
export type Named = Pick<ServiceStart, 'files' | 'decks'>;
/** What the record of a service keeps of its copy: every content file its JSON names, and the versions of its decks. */
export function namedIn(r: ResolvedPlaylist, json: string): Named {
  return {
    files: filesIn(json),
    decks: Object.values(r.presentations).map((p) => ({
      id: p.id,
      rev: p.rev,
      title: p.title.slice(0, 500),
    })),
  };
}

const zip = promisify(gzip);
const unzip = promisify(gunzip);
/** Keep what a service showed, beside the hub: it is written while nothing waits for it. */
export async function writeServiceCopy(dataDir: string, id: string, json: Uint8Array): Promise<void> {
  const path = serviceCopyPath(dataDir, id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, await zip(json));
  await rename(`${path}.tmp`, path);
}

/** `writeServiceCopy` of a running hub: nobody waits for it, and a service ends whether it can be kept or not. */
export function keepServiceCopy(dataDir: string, id: string, json: Uint8Array, log: Logger): void {
  writeServiceCopy(dataDir, id, json).catch((e: Error) =>
    log.warn({ err: e.message }, 'could not keep what the service showed'),
  );
}

export async function readServiceCopy(dataDir: string, id: string): Promise<ResolvedPlaylist | undefined> {
  try {
    return JSON.parse(
      (await unzip(await readFile(serviceCopyPath(dataDir, id)))).toString('utf8'),
    ) as ResolvedPlaylist;
  } catch {
    return undefined;
  }
}
