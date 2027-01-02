import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { nextTimeOfDay } from '@ordo/domain';
import Database from 'better-sqlite3';
import type { Logger } from 'pino';
import type { DB } from './db.ts';
import { notFound } from './errors.ts';
import type { FileRow } from './filerows.ts';
import type { Library } from './library.ts';
import { hashFile } from './store.ts';

export const RETENTION_DAYS = 30;
/** Pre-restore copies are kept at most this many (and never beyond RETENTION_DAYS). */
export const PRE_RESTORE_KEEP = 3;
/** The scheduler never arms a timer shorter than this, whatever the clock says. */
export const MIN_SCHEDULE_DELAY_MS = 60_000;
/** A 03:00 less than this far ahead counts as passed (the run that just fired must arm tomorrow's). */
const SCHEDULE_LEAD_MS = 5_000;
const BACKUP_RE = /^ordo-(\d{4}-\d{2}-\d{2}(?:-\d{6})?)\.db$/;
const PRE_RESTORE_RE = /^ordo-pre-restore-.*\.db$/;
/** A backup or manifest being written; renamed to its real name when complete. */
const PARTIAL_SUFFIX = '.partial';

export type MediaManifest = { createdAt: string; db: string; files: FileRow[] };

function zonedDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}
function zonedTime(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .format(ms)
    .replace(/:/g, '');
}

/**
 * Nightly `VACUUM INTO` snapshot plus a media manifest; 30-day retention. `timeZone` is a function so the
 * venue time zone from settings (the same one countdowns use) is read each time the timer is armed.
 */
export class Backups {
  readonly dir: string;
  private timer?: NodeJS.Timeout;
  private running?: Promise<{ file: string }>;

  private db: DB;
  private lib: Library;
  private opts: { dataDir: string; timeZone: () => string };
  private log: Logger;
  constructor(db: DB, lib: Library, opts: { dataDir: string; timeZone: () => string }, log: Logger) {
    this.db = db;
    this.lib = lib;
    this.opts = opts;
    this.log = log;
    this.dir = join(opts.dataDir, 'backups');
  }

  timeZone(): string {
    return this.opts.timeZone();
  }

  /**
   * Arm the timer for the next 03:00 in the venue time zone, strictly after `now` (so the run that just
   * fired arms tomorrow's, never a 1 s retry); the timer itself is never shorter than a minute. Returns the
   * instant the timer targets.
   */
  schedule(now = Date.now()): number {
    clearTimeout(this.timer);
    const at = nextTimeOfDay('03:00', this.timeZone(), now, {
      strictlyAfter: true,
      minLeadMs: SCHEDULE_LEAD_MS,
    });
    this.timer = setTimeout(
      () => {
        this.nightly()
          .catch((e) => this.log.error({ err: (e as Error).message }, 'nightly backup failed'))
          .finally(() => this.schedule());
      },
      Math.max(MIN_SCHEDULE_DELAY_MS, at - now),
    );
    this.timer.unref();
    return at;
  }

  /** Today's nightly file name (venue date). */
  nightlyFile(now = Date.now()): string {
    return join(this.dir, `ordo-${zonedDate(now, this.timeZone())}.db`);
  }

  /**
   * The timer's work: skipped when today's nightly backup already exists (a restart after 03:00) and passes
   * an integrity check. A file that does not (written by an older hub that vacuumed in place and was
   * interrupted) is removed and the backup taken again.
   */
  async nightly(now = Date.now()): Promise<{ file: string; skipped: boolean }> {
    const file = this.nightlyFile(now);
    if (await exists(file)) {
      const bad = integrityProblem(file);
      if (!bad) {
        this.log.info({ file: basename(file) }, 'nightly backup already exists; skipped');
        return { file: basename(file), skipped: true };
      }
      this.log.warn({ file: basename(file), problem: bad }, 'nightly backup is damaged; taking it again');
      await rm(file, { force: true });
    }
    const r = await this.run({ nightly: true, now });
    return { ...r, skipped: false };
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  run(opts: { nightly?: boolean; now?: number } = {}): Promise<{ file: string }> {
    if (this.running) return this.running;
    this.running = this.doRun(opts).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async doRun(opts: { nightly?: boolean; now?: number }): Promise<{ file: string }> {
    const now = opts.now ?? Date.now();
    const tz = this.timeZone();
    const date = zonedDate(now, tz);
    let stamp = opts.nightly ? date : `${date}-${zonedTime(now, tz)}`;
    let file = join(this.dir, `ordo-${stamp}.db`);
    if (await exists(file)) {
      stamp = `${date}-${zonedTime(now, tz)}`;
      file = join(this.dir, `ordo-${stamp}.db`);
      await rm(file, { force: true });
    }
    // Vacuum into a temporary name and rename: a run interrupted part way (power, a killed process) never
    // leaves a file under the real name that a later night or a restore would take for a backup.
    const partial = `${file}${PARTIAL_SUFFIX}`;
    await rm(partial, { force: true });
    try {
      this.db.prepare('VACUUM INTO ?').run(partial);
      await rename(partial, file);
    } catch (e) {
      await rm(partial, { force: true });
      throw e;
    }
    // The database and its manifest are two files, each written atomically but not as a pair: a crash
    // between the rename above and the manifest's leaves a database with no manifest. That backup is still
    // restorable (findBackup and restoreBackup take a missing manifest as "media not verified", with a
    // warning), so the pair is not retried or rolled back here.
    const manifest: MediaManifest = {
      createdAt: new Date(now).toISOString(),
      db: basename(file),
      files: this.lib.files.allFiles(),
    };
    const manifestFile = join(this.dir, `media-manifest-${stamp}.json`);
    await writeFile(`${manifestFile}${PARTIAL_SUFFIX}`, JSON.stringify(manifest, null, 1));
    await rename(`${manifestFile}${PARTIAL_SUFFIX}`, manifestFile);
    this.log.info({ file: basename(file), files: manifest.files.length }, 'backup written');
    await this.prune(now);
    return { file: basename(file) };
  }

  /**
   * Retention: backups and manifests older than 30 days go; pre-restore copies (`restore` keeps the
   * replaced database) are capped at the newest PRE_RESTORE_KEEP and the same 30 days.
   */
  async prune(now = Date.now()): Promise<string[]> {
    const removed: string[] = [];
    const cutoff = now - RETENTION_DAYS * 86400_000;
    const preRestore: { f: string; mtime: number }[] = [];
    for (const f of await readdir(this.dir)) {
      // Leftovers of an interrupted run (prune runs after this run renamed its own files).
      if (f.endsWith(PARTIAL_SUFFIX)) {
        await rm(join(this.dir, f), { force: true });
        removed.push(f);
        continue;
      }
      const pre = PRE_RESTORE_RE.test(f);
      if (!pre && !BACKUP_RE.test(f) && !/^media-manifest-.*\.json$/.test(f)) continue;
      const st = await stat(join(this.dir, f));
      if (pre) preRestore.push({ f, mtime: st.mtimeMs });
      if (st.mtimeMs < cutoff) {
        await rm(join(this.dir, f), { force: true });
        removed.push(f);
      }
    }
    preRestore.sort((a, b) => b.mtime - a.mtime);
    for (const { f } of preRestore.slice(PRE_RESTORE_KEEP)) {
      if (removed.includes(f)) continue;
      await rm(join(this.dir, f), { force: true });
      removed.push(f);
    }
    return removed;
  }

  async list(): Promise<{ files: string[] }> {
    const files = (await readdir(this.dir).catch(() => [] as string[])).filter((f) => BACKUP_RE.test(f));
    files.sort().reverse();
    return { files };
  }
}

/** Undefined when `file` is a readable SQLite database that passes `integrity_check`; else what is wrong. */
export function integrityProblem(file: string): string | undefined {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const ic = db.pragma('integrity_check', { simple: true });
      return ic === 'ok' ? undefined : String(ic);
    } finally {
      db.close();
    }
  } catch (e) {
    return (e as Error).message;
  }
}

function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  );
}

/**
 * Find a backup by file name, path or date (YYYY-MM-DD → the latest that day). The manifest is optional: a
 * run interrupted between the database's rename and the manifest's (or a backup copied in by hand) has
 * none, and the restore then warns that media was not verified instead of refusing.
 */
export async function findBackup(dataDir: string, ref: string): Promise<{ db: string; manifest?: string }> {
  const dir = join(dataDir, 'backups');
  let db: string | undefined;
  if (isAbsolute(ref) || ref.includes('/')) db = resolve(ref);
  else if (BACKUP_RE.test(ref)) db = join(dir, ref);
  else {
    const all = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => BACKUP_RE.test(f) && f.includes(ref))
      .sort();
    if (all.length) db = join(dir, all[all.length - 1]!);
  }
  if (
    !db ||
    !(await stat(db).then(
      (s) => s.isFile(),
      () => false,
    ))
  )
    throw notFound(`No backup matches "${ref}"`);
  const stamp = BACKUP_RE.exec(basename(db))?.[1];
  const manifest = stamp ? join(dir, `media-manifest-${stamp}.json`) : undefined;
  const hasManifest = manifest
    ? await stat(manifest).then(
        () => true,
        () => false,
      )
    : false;
  return { db, manifest: hasManifest ? manifest : undefined };
}

/**
 * Restore a backup into `<dataDir>/ordo.db`. The hub must be stopped. Verifies the database and every
 * media manifest hash first; the current database is kept as `backups/ordo-pre-restore-<ts>.db`, or, when it is damaged
 * and cannot be copied, moved to `backups/ordo-damaged-<ts>.db` as it is.
 */
export async function restoreBackup(
  dataDir: string,
  ref: string,
  opts: { force?: boolean; print?: (s: string) => void } = {},
): Promise<{ restored: string; verified: number; missing: string[]; mismatched: string[] }> {
  const print = opts.print ?? ((s: string) => console.log(s));
  const { db, manifest } = await findBackup(dataDir, ref);
  print(`backup: ${db}`);
  const bad = integrityProblem(db);
  if (bad) throw new Error(`integrity check failed: ${bad}`);
  const missing: string[] = [];
  const mismatched: string[] = [];
  let verified = 0;
  if (manifest) {
    const m = JSON.parse(await readFile(manifest, 'utf8')) as MediaManifest;
    print(`verifying ${m.files.length} media file(s)`);
    for (const f of m.files) {
      const abs = resolve(dataDir, f.path);
      const exists = await stat(abs).then(
        (s) => s.isFile(),
        () => false,
      );
      if (!exists) {
        missing.push(f.path);
        continue;
      }
      const h = await hashFile(abs);
      if (h.hash !== f.hash) mismatched.push(f.path);
      else verified++;
    }
    print(`verified ${verified}, missing ${missing.length}, mismatched ${mismatched.length}`);
  } else print('warning: no media manifest next to this backup; media not verified');
  if ((missing.length || mismatched.length) && !opts.force)
    throw new Error(
      `media verification failed (${missing.length} missing, ${mismatched.length} mismatched); rerun with --force to restore anyway`,
    );
  const target = join(dataDir, 'ordo.db');
  let now: Here | undefined;
  if (
    await stat(target).then(
      () => true,
      () => false,
    )
  ) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const keep = join(dataDir, 'backups', `ordo-pre-restore-${stamp}.db`);
    await mkdir(join(dataDir, 'backups'), { recursive: true });
    const cur = new Database(target);
    let damage: string | undefined;
    try {
      try {
        cur.pragma('wal_checkpoint(TRUNCATE)');
        cur.prepare('VACUUM INTO ?').run(keep);
      } catch (e) {
        if (!isDamage(e)) throw e;
        damage = (e as Error).message;
      }
      now = hereNow(cur);
    } finally {
      cur.close();
    }
    if (damage === undefined) print(`previous database saved as ${keep}`);
    else {
      // The main reason to restore: it is no reason to stop. Never deleted: something may still be got out of it.
      const aside = join(dataDir, 'backups', `ordo-damaged-${stamp}.db`);
      await rm(keep, { force: true });
      for (const part of ['', '-wal', '-shm'])
        if (await exists(`${target}${part}`)) await rename(`${target}${part}`, `${aside}${part}`);
      print(`the current database is damaged (${damage}); moved as it is to ${aside}`);
    }
  }
  await rm(`${target}-wal`, { force: true });
  await rm(`${target}-shm`, { force: true });
  await copyFile(db, target);
  endRestoredLinks(target, now, print);
  print(`restored ${basename(db)} to ${target}`);
  resetLiveCopies(dataDir, print);
  return { restored: db, verified, missing, mismatched };
}

/** Does this error say that the database file itself cannot be read? Not that it is in use, or that the disk is full. */
export const isDamage = (e: unknown): boolean =>
  /^SQLITE_(CORRUPT|NOTADB|CONSTRAINT|IOERR_(SHORT_)?READ)/.test(String((e as { code?: unknown }).code));

/** The booth computers of a library, and whether they ask for the PIN; and its people. */
type Here = { booths: Map<string, number>; people: Set<string> };

/** Those of this database; `undefined`: from before accounts, or it cannot be read. */
function hereNow(db: InstanceType<typeof Database>): Here | undefined {
  try {
    const booths = db.prepare(`SELECT id, pin FROM booth_computers`).all() as { id: string; pin: number }[];
    const people = db.prepare(`SELECT id FROM users`).all() as { id: string }[];
    return { booths: new Map(booths.map((r) => [r.id, r.pin])), people: new Set(people.map((r) => r.id)) };
  } catch {
    return undefined;
  }
}

/**
 * The booth computers there were until this restore, when they can tell which of the backup's (`was`) were retired since:
 * only when both are the same library, by a person or a booth computer that is in both. A new one, on a new disk where
 * somebody signed in to have a look, never had any of them, and says nothing of them.
 */
function boothsNow(was: Here | undefined, now: Here | undefined): Map<string, number> | undefined {
  const same =
    was &&
    now &&
    ([...was.people].some((id) => now.people.has(id)) ||
      [...was.booths.keys()].some((id) => now.booths.has(id)));
  return same ? now.booths : undefined;
}

/**
 * Whatever lets someone in and was ended since the backup would work again: links to decks and drop-off links (ADR 0022), and people's
 * sessions, one-time sign-in links, invitations and joins on their way (design/34 §7). All of the backup's are ended
 * instead: people sign in again with Google. The booth computers and the PINs stay, or nobody could open the booth; but a
 * computer that was retired since stays so, and one that asks for the PIN now goes on asking (`now`: the library that is
 * replaced). When nothing tells which those are (`boothsNow`), all of them ask for the PIN.
 */
function endRestoredLinks(file: string, now: Here | undefined, print: (s: string) => void): void {
  const db = new Database(file);
  try {
    const booths = boothsNow(hereNow(db), now);
    // An older backup has none of these tables yet.
    const has = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`);
    const end = (table: string) => (has.get(table) ? db.prepare(`DELETE FROM ${table}`).run().changes : 0);
    const links = end('deck_links');
    end('link_makers');
    if (links) print(`ended ${links} ${links === 1 ? 'link' : 'links'} to decks: create new ones in Decks`);
    // Ended, not deleted: what guests sent by them and nobody has looked at stays.
    const dropoffs = has.get('dropoff_links')
      ? db.prepare(`UPDATE dropoff_links SET expires_at = @at WHERE expires_at > @at`).run({ at: Date.now() })
          .changes
      : 0;
    if (dropoffs)
      print(`ended ${dropoffs} drop-off ${dropoffs === 1 ? 'link' : 'links'}: create new ones in Decks`);
    const sessions = end('user_sessions');
    if (sessions)
      print(
        `ended ${sessions} ${sessions === 1 ? 'session' : 'sessions'}: people will need to sign in again`,
      );
    end('assistant_keys');
    end('assistant_decks');
    const assistants = end('assistants');
    if (assistants)
      print(
        `ended ${assistants} ${assistants === 1 ? 'assistant' : 'assistants'}: people let theirs in again`,
      );
    const invitations = end('invitations') + end('signin_links') + end('pending_joins');
    if (invitations)
      print(
        `ended ${invitations} ${invitations === 1 ? 'invitation or sign-in link' : 'invitations and sign-in links'}: create new ones on the People page`,
      );
    if (has.get('booth_computers')) {
      const all = db.prepare(`SELECT id FROM booth_computers`).all() as { id: string }[];
      const retired = booths ? all.filter((b) => !booths.has(b.id)) : [];
      for (const { id } of retired) {
        // With what was open on it when the backup was made.
        for (const t of ['sessions', 'capped_sessions'])
          db.prepare(
            `DELETE FROM ${t} WHERE id IN (SELECT session_id FROM booth_sessions WHERE booth_id = ?)`,
          ).run(id);
        db.prepare(`DELETE FROM booth_sessions WHERE booth_id = ?`).run(id);
        db.prepare(`DELETE FROM booth_computers WHERE id = ?`).run(id);
      }
      for (const [id, pin] of booths ?? [])
        if (pin) db.prepare(`UPDATE booth_computers SET pin = 1 WHERE id = ?`).run(id);
      if (retired.length)
        print(
          `left out ${retired.length} booth ${retired.length === 1 ? 'computer that was' : 'computers that were'} retired since the backup`,
        );
      if (!booths && all.length) {
        db.prepare(`UPDATE booth_computers SET pin = 1`).run();
        print(
          `${all.length} booth ${all.length === 1 ? 'computer is as it was at the backup and asks' : 'computers are as they were at the backup, and all ask'} for the PIN: retire any you no longer have in Settings`,
        );
      }
    }
    if (has.get('settings') && db.prepare(`SELECT 1 FROM settings WHERE key = '_auth.pins'`).get())
      print(
        `the PINs${has.get('booth_computers') ? ', and where the booth PIN works,' : ''} are those of the backup: if one was changed since because others knew it, change it again`,
      );
    if (has.get('users') && db.prepare(`SELECT 1 FROM users LIMIT 1`).get())
      print('people, teams and shares are as they were at the backup: look at the People page');
  } finally {
    db.close();
  }
}

/**
 * The live process keeps copies of the library in live.db (its context: settings, output tokens, fonts,
 * logo; and recent goLive bundles). After a restore they describe a library that no longer exists: drop
 * them, so the live process fetches the restored library's context when it starts (the supervisor starts
 * the library first) instead of serving old output tokens and settings. The live journal and snapshots
 * stay: the live state is not part of a backup.
 */
export function resetLiveCopies(dataDir: string, print: (s: string) => void = () => undefined): void {
  const file = join(dataDir, 'live.db');
  try {
    const live = new Database(file, { fileMustExist: true });
    try {
      // 'bundles' is the single row of copies older versions kept; each copy is its own 'bundle:<id>' row now.
      const n = live
        .prepare(`DELETE FROM live_kv WHERE key IN ('context', 'bundles') OR key LIKE 'bundle:%'`)
        .run().changes;
      if (n) print('cleared the live process copies of the old library in live.db');
    } finally {
      live.close();
    }
  } catch {
    /* no live.db (single-process hub, or never started): nothing cached */
  }
}
