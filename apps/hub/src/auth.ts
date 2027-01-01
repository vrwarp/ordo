import { setTimeout as sleep } from 'node:timers/promises';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import type { Output } from '@ordo/domain';
import { type BoothLevel, COOKIE_SESSION, type MeTeam, type OrdoApp, type SessionCap } from '@ordo/protocol';
import type { Logger } from 'pino';
import { HOST_ONLY } from './cookies.ts';
import type { DB } from './db.ts';
import { badRequest, HttpError } from './errors.ts';
import { isPrivateAddress, networkOf } from './net.ts';
import { digest, isSecret, newSecret, sha256 } from './secrets.ts';

/** What Auth reads besides the sessions table: the PIN hashes and the output tokens. The Library fits. */
export type AuthStore = {
  getInternal<T>(key: string): T | undefined;
  putInternal(key: string, value: unknown): void;
  getSetting(key: 'outputs'): Output[];
  /** Every room's screens, where whoever has them all answers. */
  allOutputs?(): Output[];
};

export type SessionRole = 'operate' | 'edit';
/**
 * `cap`: what the session may do beyond its role (design/28 §3.2). A `sessions` row is 'full'; a capped one
 * (`capped_sessions`, a phone's sign-in) is 'light' or 'view' with role 'edit'.
 */
export type Principal =
  | {
      kind: 'session';
      /** What they may do in Booth; 'decks': a person who may not open Booth (design/34 §4.1). */
      role: SessionRole | 'decks';
      sessionId: string;
      cap: SessionCap;
      /** Whose session it is; absent: a PIN's. */
      person?: Person;
      /** Its end (ms). A PIN's moves on with use, but not a capped one's; a person's stays. */
      until?: number;
      /** A person's session: "Keep me signed in". */
      keep?: boolean;
      /** A PIN session on an enrolled booth computer. */
      booth?: { id: string; name: string };
    }
  | { kind: 'token'; role: 'output' | 'stage'; outputId: string; output: Output };

/** A signed-in person, read with their session at each request, so a change to their access counts at once. */
export type Person = {
  id: string;
  name: string;
  email: string;
  /** An admin may always open Decks (there is no other page for them to land on); it shows them no private deck. */
  decks: boolean;
  booth: BoothLevel;
  admin: boolean;
  teams: MeTeam[];
};

/** A cap below full: the ones a device may ask for at sign-in. */
export type LowerCap = Exclude<SessionCap, 'full'>;

const CAP_RANK: Record<SessionCap, number> = { view: 0, light: 1, full: 2 };

/** Does a session's cap reach what a route or message needs? view < light < full. */
export function capAtLeast(have: SessionCap, need: SessionCap): boolean {
  return CAP_RANK[have] >= CAP_RANK[need];
}

/** A stored cap value as the hub reads it: an unknown one is 'view' (the lowest: fail closed). */
export function readCap(v: unknown): LowerCap {
  return v === 'light' ? 'light' : 'view';
}

export const SESSION_MS = 3600_000;
export const REMEMBERED_SESSION_MS = 12 * 3600_000;
export const DEVICE_MS = 365 * 86400_000;
/** A person's session: fixed, from the sign-in, not renewed by use (design/34 §3.3). */
export const KEPT_PERSON_MS = 90 * 86400_000;
export const PERSON_MS = 12 * 3600_000;
/**
 * A person's session goes past its end during a service only when it was in use up to now: one that ended before does not
 * come back because somebody else went live. An open socket notes its use every five minutes (`standing`).
 */
export const IN_USE_MS = 15 * 60_000;
/**
 * The hub's row decides when a session ends, so its cookie lasts longer: a browser that dropped it first would shut out a
 * session that a service, or use (a PIN's slides, also by the socket alone), keeps going.
 */
export const PERSON_COOKIE_MS = 86400_000;
const PIN_COOKIE_S = 400 * 86400;
/** A phone is never remembered (design/28 §3.2): its browser forgets the session after an hour too. */
const CAPPED_COOKIE_S = 3600;
/** The browser "Remember this device" was ticked on; a capped sign-in clears it. */
export const DEVICE_COOKIE = 'ordo_device';
/** How long a sign-in waits for its turn to write, at most, each time it has to; then it is refused (503). */
export const WRITE_WAIT_MS = 3000;
/** Between two tries. */
const WRITE_RETRY_MS = 25;
/** How long a write nobody waits for (`Auth.later`) goes on trying. */
const LATER_MS = 60_000;
/** PINs verified at once: each takes a thread that the files the screens load are read with too (Node has four). */
const VERIFY_AT_ONCE = 2;
export const RATE_WINDOW_MS = 15 * 60_000;
export const RATE_PER_IP = 5;
export const RATE_GLOBAL = 50;

export type PinHashes = { operate: string; edit: string };
/** A cookie a sign-in sets; `maxAgeS` 0 clears it. */
export type SetCookie = { name: string; value: string; maxAgeS: number };
type SessionRow = {
  id: string;
  role: SessionRole;
  ua_hash: string;
  remembered: number;
  last_seen: number;
  expires_at: number;
};
type CappedRow = {
  id: string;
  role: SessionRole;
  cap: string;
  pin: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
};
/** A PIN attempt counted as a failure until it is settled (`Auth.beginAttempt`). */
export type PinAttempt = {
  ip: string;
  bucket: string;
  id: number | bigint;
  global: number | bigint | undefined;
  at: number;
};
/** A resolved session cookie. */
export type SessionInfo = {
  id: string;
  role: SessionRole | 'decks';
  cap: SessionCap;
  person?: Person;
  until?: number;
  keep?: boolean;
  booth?: { id: string; name: string };
};
type PersonSessionRow = {
  id: string;
  app: string;
  cap: string;
  keep: number;
  last_seen: number;
  expires_at: number;
  user_id: string;
  name: string;
  email: string;
  decks: number;
  booth: string;
  admin: number;
  state: string;
};
/** A stored Booth level; an unknown one is none. */
export const readBooth = (v: unknown): BoothLevel =>
  v === 'run' || v === 'prepare' || v === 'view' ? v : 'none';

export function validPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{6,12}$/.test(pin);
}

export type AuthOpts = {
  shared?: boolean;
  /** People's sessions count (design/34); a hub without accounts ignores any that are stored. */
  accounts?: boolean;
  /** A service is running: the session of a person who may run it does not end meanwhile. */
  live?: () => boolean;
};

export class Auth {
  readonly db: DB;
  private lib: AuthStore;
  private log: Logger;
  /**
   * `shared`: the live process's connection to the library's ordo.db. Session reads work as usual;
   * the sliding writes are best effort (skipped when the library process holds the write lock), so a
   * busy library can never stall or fail a request in the live process.
   */
  private opts: AuthOpts;
  constructor(db: DB, lib: AuthStore, log: Logger, opts: AuthOpts = {}) {
    this.db = db;
    this.lib = lib;
    this.log = log;
    this.opts = opts;
  }

  /** Run a session-table write; in shared mode a failure (SQLITE_BUSY) is logged and skipped. */
  private write(fn: () => void): void {
    if (!this.opts.shared) {
      fn();
      return;
    }
    try {
      this.unwaiting(fn);
    } catch (e) {
      this.log.debug({ err: (e as Error).message }, 'session write skipped');
    }
  }
  /** Runs `fn` without SQLite waiting for the other process's lock, which would stop everything else in this one. */
  private unwaiting<T>(fn: () => T): T {
    const before = this.db.pragma('busy_timeout', { simple: true });
    this.db.pragma('busy_timeout = 0');
    try {
      return fn();
    } finally {
      this.db.pragma(`busy_timeout = ${Number(before)}`);
    }
  }

  /**
   * A write that has to happen, without holding up the process it runs in: in the live process a GO comes before any
   * sign-in. `fn` is tried in one transaction, at once or not at all (no waiting in SQLite, which would stop everything
   * else here), and again after a short sleep while the library process holds the lock, for `ms`; then 503 with a hint
   * when to try again. A refusal (`HttpError`) from `fn` is the answer and writes nothing. `read`: no transaction, for a
   * check that needs none.
   */
  async soon<T>(fn: () => T, o: { ms?: number; read?: boolean } = {}): Promise<T> {
    const end = performance.now() + (o.ms ?? WRITE_WAIT_MS);
    for (;;) {
      try {
        return this.unwaiting(() => (o.read ? fn() : this.db.transaction(fn).immediate()));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        const busy = String((e as { code?: unknown }).code).startsWith('SQLITE_BUSY');
        if (!busy || performance.now() >= end) {
          this.log.warn({ err: (e as Error).message }, 'sign-in data could not be read or written');
          throw new HttpError(503, 'hub_busy', 'The hub is busy. Try again in a moment.', { retryAfterS: 2 });
        }
      }
      await sleep(WRITE_RETRY_MS);
    }
  }

  /** `soon` for a write nobody waits for: goes on for a minute, then gives up (the log says so). Never throws. */
  later(fn: () => void): void {
    this.soon(fn, { ms: LATER_MS }).catch(() => undefined);
  }

  /** One of the hub's own settings, read from the database now; throws when it cannot be read. */
  stored<T>(key: string): T | undefined {
    const r = this.db.prepare(`SELECT json FROM settings WHERE key = ?`).get(key) as
      | { json: string }
      | undefined;
    return r ? (JSON.parse(r.json) as T) : undefined;
  }
  /** The PIN hashes, for a sign-in: "no PINs yet" is never guessed from a database that cannot be read. */
  storedPins(): PinHashes | undefined {
    return this.stored<PinHashes>('_auth.pins');
  }

  pins(): PinHashes | undefined {
    return this.lib.getInternal<PinHashes>('_auth.pins');
  }
  setupRequired(): boolean {
    return !this.pins();
  }

  private async hashPins(operatePin: string, editPin: string): Promise<PinHashes> {
    if (!validPin(operatePin) || !validPin(editPin)) throw badRequest('PINs are 6 to 12 digits.', 'weak_pin');
    if (operatePin === editPin) throw badRequest('Use different PINs for operate and edit.', 'same_pin');
    return { operate: await argonHash(operatePin), edit: await argonHash(editPin) };
  }
  async setPins(operatePin: string, editPin: string): Promise<void> {
    this.lib.putInternal('_auth.pins', await this.hashPins(operatePin, editPin));
  }
  /**
   * The first PINs, and `then` in the same step. Hashing takes a moment, so whether there are any is asked again after
   * it: of two who send theirs at once, one gets in.
   */
  async setup<T>(operatePin: string, editPin: string, then: () => T): Promise<T> {
    const unset = () => {
      if (this.storedPins()) throw new HttpError(409, 'already_setup', 'PINs are already set.');
    };
    unset();
    const pins = await this.hashPins(operatePin, editPin);
    return this.db
      .transaction(() => {
        unset();
        this.lib.putInternal('_auth.pins', pins);
        return then();
      })
      .immediate();
  }

  async changePin(role: SessionRole, pin: string, keepSessionId?: string): Promise<void> {
    const cur = this.pins();
    if (!cur) throw badRequest('Set the PINs first.');
    if (!validPin(pin)) throw badRequest('PINs are 6 to 12 digits.', 'weak_pin');
    const other = role === 'operate' ? cur.edit : cur.operate;
    if (await argonVerify(other, pin))
      throw badRequest('Use different PINs for operate and edit.', 'same_pin');
    this.lib.putInternal('_auth.pins', { ...cur, [role]: await argonHash(pin) });
    // Changing a PIN ends every other session of that role. Changing the edit PIN ends every capped session (every
    // phone, whichever PIN it typed: design/28 §4 "Change the edit PIN to cut off every phone"); changing the
    // operate PIN ends the phones that signed in with it.
    this.db.prepare(`DELETE FROM sessions WHERE role = ? AND id != ?`).run(role, keepSessionId ?? '');
    if (role === 'edit')
      this.db.prepare(`DELETE FROM capped_sessions WHERE id != ?`).run(keepSessionId ?? '');
    else
      this.db.prepare(`DELETE FROM capped_sessions WHERE pin = ? AND id != ?`).run(role, keepSessionId ?? '');
  }

  /** `operate[:edit]`. Without an edit part the edit PIN is the operate PIN reversed (or +9 if a palindrome). */
  async devSetup(spec: string): Promise<void> {
    if (!this.setupRequired()) return;
    const [op, ed] = spec.split(':');
    let edit = ed ?? [...(op ?? '')].reverse().join('');
    if (edit === op) edit = `${op}9`;
    await this.setPins(op ?? '', edit);
    this.log.warn('PINs set from ORDO_DEV_PIN (development only)');
  }

  // ---- rate limit ----
  /**
   * Throws 429 when the IP or the hub as a whole is locked out. The hub-wide bucket counts failures from public
   * addresses only and never locks out a LAN address (design/28 §4): a scanner on the public name cannot lock
   * out the venue PC; each LAN address keeps its own bucket. The 429 says which (`scope`). `booth`: the booth computer
   * that asks, by its key. It has a bucket to itself, so nobody else's wrong PINs can lock it out.
   */
  checkRate(ip: string, now = Date.now(), booth?: string): void {
    const since = now - RATE_WINDOW_MS;
    const ipFails = this.db
      .prepare(`SELECT at FROM auth_attempts WHERE ip = ? AND ok = 0 AND at > ? ORDER BY at DESC`)
      .all(bucketOf(ip, booth), since) as { at: number }[];
    if (ipFails.length >= RATE_PER_IP) {
      const until = ipFails[0]!.at + RATE_WINDOW_MS;
      throw lockout(until, now, 'network');
    }
    if (booth || isPrivateAddress(ip)) return;
    const global = this.db
      .prepare(`SELECT COUNT(*) n, MAX(at) last FROM auth_global_failures WHERE at > ?`)
      .get(since) as { n: number; last: number | null };
    if (global.n >= RATE_GLOBAL) throw lockout((global.last ?? now) + RATE_WINDOW_MS, now, 'everyone');
  }

  /**
   * Count a PIN attempt as a failure before its PIN is verified (design/28 §4): the 429 check and the reservation
   * run in the same tick, so requests that arrive while earlier ones are still being verified see those as
   * failures. Without it, every request of a burst passed the check before the first failure was recorded (a
   * burst of 300 from one address had all 300 verified). `settleAttempt` then records the outcome;
   * `cancelAttempt` drops a request that was not a guess (a malformed body).
   */
  beginAttempt(ip: string, now = Date.now(), booth?: string): PinAttempt {
    this.checkRate(ip, now, booth);
    const bucket = bucketOf(ip, booth);
    const id = this.db
      .prepare(`INSERT INTO auth_attempts (ip, at, ok) VALUES (?, ?, 0)`)
      .run(bucket, now).lastInsertRowid;
    const global =
      booth || isPrivateAddress(ip)
        ? undefined
        : this.db.prepare(`INSERT INTO auth_global_failures (at) VALUES (?)`).run(now).lastInsertRowid;
    return { ip, bucket, id, global, at: now };
  }

  /** The outcome of a reserved attempt: a success clears its failure rows, a failure keeps them. */
  settleAttempt(a: PinAttempt, ok: boolean): void {
    if (ok) {
      this.db.prepare(`UPDATE auth_attempts SET ok = 1 WHERE id = ?`).run(a.id);
      if (a.global !== undefined)
        this.db.prepare(`DELETE FROM auth_global_failures WHERE id = ?`).run(a.global);
    }
    this.afterAttempt(a, ok);
  }

  /** A reserved attempt that was not a guess: both rows go. */
  cancelAttempt(a: PinAttempt): void {
    this.db.prepare(`DELETE FROM auth_attempts WHERE id = ?`).run(a.id);
    if (a.global !== undefined)
      this.db.prepare(`DELETE FROM auth_global_failures WHERE id = ?`).run(a.global);
  }

  /** Prune week-old rows; log a failure (and a lockout). */
  private afterAttempt({ ip, bucket, at: now }: PinAttempt, ok: boolean): void {
    this.db.prepare(`DELETE FROM auth_attempts WHERE at < ?`).run(now - 7 * 86400_000);
    if (!ok) this.db.prepare(`DELETE FROM auth_global_failures WHERE at < ?`).run(now - 7 * 86400_000);
    if (!ok) {
      const n = (
        this.db
          .prepare(`SELECT COUNT(*) n FROM auth_attempts WHERE ip = ? AND ok = 0 AND at > ?`)
          .get(bucket, now - RATE_WINDOW_MS) as { n: number }
      ).n;
      if (n >= RATE_PER_IP) this.log.warn({ ip, bucket }, 'PIN lockout for IP');
      else this.log.info({ ip, failures: n }, 'wrong PIN');
    }
  }

  /**
   * Verify a PIN against both hashes. `operate: false`: the operate PIN does not count where this one was typed, and is
   * not looked at, so neither the answer nor its time tells whether it was right (design/34 §5).
   */
  async matchPin(pin: string, o: { pins?: PinHashes; operate?: boolean } = {}): Promise<SessionRole | null> {
    const p = o.pins ?? this.pins();
    if (!p || typeof pin !== 'string' || pin.length > 64) return null;
    // The hash runs on Node's threads (argon2 `verify` is asynchronous), a few at a time: whoever comes next waits.
    while (this.verifying >= VERIFY_AT_ONCE) await new Promise<void>((r) => this.waiting.push(r));
    this.verifying++;
    try {
      if (o.operate !== false && (await argonVerify(p.operate, pin))) return 'operate';
      if (await argonVerify(p.edit, pin)) return 'edit';
      return null;
    } finally {
      this.verifying--;
      this.waiting.shift()?.();
    }
  }
  private verifying = 0;
  private waiting: (() => void)[] = [];

  // ---- sessions ----
  /**
   * A session cookie's token. With `capped` (design/28 §3.2) the session goes to `capped_sessions`: role
   * `edit` whatever PIN matched (`capped.pin`, so a change of that PIN ends it), its cap, never remembered (one
   * hour, sliding); expired capped rows are pruned then.
   */
  createSession(
    role: SessionRole,
    ua: string,
    remembered: boolean,
    now = Date.now(),
    capped?: { cap: LowerCap; pin: SessionRole },
  ): string {
    const token = newSecret();
    if (capped) {
      this.db
        .prepare(
          `INSERT INTO capped_sessions (id, role, cap, pin, ua_hash, created_at, last_seen, expires_at) VALUES (?, 'edit', ?, ?, ?, ?, ?, ?)`,
        )
        .run(sha256(token), capped.cap, capped.pin, sha256(ua), now, now, now + SESSION_MS);
      this.db.prepare(`DELETE FROM capped_sessions WHERE expires_at < ?`).run(now);
      return token;
    }
    const ttl = remembered ? REMEMBERED_SESSION_MS : SESSION_MS;
    this.db
      .prepare(
        `INSERT INTO sessions (id, role, ua_hash, remembered, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sha256(token), role, sha256(ua), remembered ? 1 : 0, now, now, now + ttl);
    this.db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(now);
    return token;
  }

  /**
   * What a right PIN (or a booth computer without one) opens, and the cookies for it; in the caller's transaction.
   * With `cap` below full (design/28 §3.2, a phone): role `edit` whatever PIN matched (`role` is that PIN), never
   * remembered (any device cookie is cleared and its row forgotten), one hour sliding. `booth`: the booth computer it
   * was typed on; the session ends when that is retired. `long`: twelve hours, without remembering the device.
   */
  openSession(
    role: SessionRole,
    o: { ua: string; remember: boolean; device?: string; cap?: LowerCap; booth?: string; long?: boolean },
    now = Date.now(),
  ): { sessionId: string; cookies: SetCookie[] } {
    const cookies: SetCookie[] = [];
    let token: string;
    if (o.cap) {
      this.forgetDevice(o.device);
      cookies.push({ name: DEVICE_COOKIE, value: '', maxAgeS: 0 });
      token = this.createSession('edit', o.ua, false, now, { cap: o.cap, pin: role });
      cookies.push({ name: COOKIE_SESSION, value: token, maxAgeS: CAPPED_COOKIE_S });
    } else {
      const deviceOk = this.deviceValid(o.device, o.ua, now);
      if (o.remember && !deviceOk)
        cookies.push({ name: DEVICE_COOKIE, value: this.createDevice(o.ua, now), maxAgeS: 365 * 86400 });
      const remembered = o.remember || deviceOk || o.long === true;
      token = this.createSession(role, o.ua, remembered, now);
      cookies.push({ name: COOKIE_SESSION, value: token, maxAgeS: PIN_COOKIE_S });
    }
    const sessionId = sha256(token);
    if (o.booth) this.tieToBooth(sessionId, o.booth);
    return { sessionId, cookies };
  }

  /** A PIN session belongs to a booth computer from now on; rows of sessions that are gone go. */
  tieToBooth(sessionId: string, boothId: string): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO booth_sessions (session_id, booth_id) VALUES (?, ?)`)
      .run(sessionId, boothId);
    this.db
      .prepare(
        `DELETE FROM booth_sessions WHERE session_id NOT IN
           (SELECT id FROM sessions UNION ALL SELECT id FROM capped_sessions)`,
      )
      .run();
  }

  /**
   * A capped session's row. A database without the table (the live process opened ordo.db before the library
   * process migrated it) throws, which `principal()` reads in shared mode as no session (401).
   */
  private cappedRow(id: string): CappedRow | undefined {
    return this.db.prepare(`SELECT * FROM capped_sessions WHERE id = ?`).get(id) as CappedRow | undefined;
  }

  /** Resolve a session cookie; slides the expiry forward on activity. */
  session(token: string | undefined, now = Date.now()): SessionInfo | null {
    if (!token) return null;
    const id = sha256(token);
    const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as SessionRow | undefined;
    if (!row) return this.cappedSession(id, now);
    if (row.expires_at < now) {
      this.write(() => this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id));
      return null;
    }
    let until = row.expires_at;
    if (now - row.last_seen > 30_000) {
      until = now + (row.remembered ? REMEMBERED_SESSION_MS : SESSION_MS);
      this.write(() =>
        this.db.prepare(`UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?`).run(now, until, id),
      );
    }
    return { id, role: row.role, cap: 'full', until, ...this.boothOf(id) };
  }

  // ---- people's sessions (design/34 §3.3) ----
  /** A person's session cookie's token. `keep`: 90 days, else 12 hours, either way from now and never longer. */
  createPersonSession(
    userId: string,
    o: { app: OrdoApp; cap: SessionCap; keep: boolean; device: string; https?: boolean },
    now = Date.now(),
  ): { token: string; until: number } {
    const token = (o.https ? HOST_ONLY : '') + newSecret();
    const until = now + (o.keep ? KEPT_PERSON_MS : PERSON_MS);
    this.db
      .prepare(
        `INSERT INTO user_sessions (id, user_id, app, cap, keep, device, created_at, last_seen, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sha256(token), userId, o.app, o.cap, o.keep ? 1 : 0, o.device.slice(0, 100), now, now, until);
    this.db
      .prepare(`DELETE FROM user_sessions WHERE expires_at < ? AND last_seen < ?`)
      .run(now - PERSON_MS, now - IN_USE_MS);
    return { token, until };
  }

  /** A person's running session: not ended, not suspended. `seenEvery`: when it was last used is noted at most so often. */
  private personSession(id: string, now: number, seenEvery = 30_000): SessionInfo | null {
    if (!this.opts.accounts) return null;
    const r = this.db
      .prepare(
        `SELECT s.id, s.app, s.cap, s.keep, s.last_seen, s.expires_at, s.user_id, u.name, u.email, u.decks, u.booth, u.admin, u.state
         FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      )
      .get(id) as PersonSessionRow | undefined;
    if (!r || r.state !== 'active') return null;
    const booth = readBooth(r.booth);
    if (r.expires_at < now && !(booth === 'run' && now - r.last_seen < IN_USE_MS && this.opts.live?.()))
      return null;
    if (now - r.last_seen > seenEvery)
      this.write(() => {
        this.db.prepare(`UPDATE user_sessions SET last_seen = ? WHERE id = ?`).run(now, id);
        this.db.prepare(`UPDATE users SET last_seen = ? WHERE id = ?`).run(now, r.user_id);
      });
    const teams = this.db
      .prepare(
        `SELECT t.id AS id, t.name AS name, r.manager AS manager, r.news AS news, b.name AS by
         FROM team_members m JOIN teams t ON t.id = m.team_id
           LEFT JOIN team_roles r ON r.team_id = m.team_id AND r.user_id = m.user_id
           LEFT JOIN users b ON b.id = r.news_by
         WHERE m.user_id = ? ORDER BY t.name`,
      )
      .all(r.user_id) as {
      id: string;
      name: string;
      manager: number | null;
      news: 'added' | 'manager' | null;
      by: string | null;
    }[];
    // Whoever may only look at Booth (musicians) looks, on a computer as on a phone. Their session in Decks is as anybody's.
    const looks = booth === 'view' && r.app === 'booth';
    const cap: SessionCap = looks ? 'view' : r.cap === 'full' ? 'full' : readCap(r.cap);
    return {
      id,
      // A phone never runs a service, whoever holds it (design/28 §3.2).
      role:
        booth === 'none' || (booth === 'view' && !looks)
          ? 'decks'
          : booth === 'run' && cap === 'full'
            ? 'operate'
            : 'edit',
      cap,
      person: {
        id: r.user_id,
        name: r.name,
        email: r.email,
        decks: !!r.decks || !!r.admin,
        booth,
        admin: !!r.admin,
        teams: teams.map(({ id, name, manager, news, by }) => ({
          id,
          name,
          ...(manager ? { manager: true as const } : {}),
          ...(news ? { news: { what: news, ...(by ? { by } : {}) } } : {}),
        })),
      },
      until: r.expires_at,
      keep: !!r.keep,
    };
  }

  /** The booth computer a PIN session was opened on. */
  private boothOf(id: string): { booth?: { id: string; name: string } } {
    if (!this.opts.accounts) return {};
    const booth = this.db
      .prepare(
        `SELECT b.id AS id, b.name AS name FROM booth_sessions s JOIN booth_computers b ON b.id = s.booth_id
         WHERE s.session_id = ?`,
      )
      .get(id) as { id: string; name: string } | undefined;
    return booth ? { booth } : {};
  }

  /** A capped session (one hour, sliding as a `sessions` row does after 30 s); its role is always 'edit'. */
  private cappedSession(id: string, now: number): SessionInfo | null {
    const row = this.cappedRow(id);
    if (!row) return this.personSession(id, now);
    if (row.expires_at < now) {
      this.write(() => this.db.prepare(`DELETE FROM capped_sessions WHERE id = ?`).run(id));
      return null;
    }
    let until = row.expires_at;
    if (now - row.last_seen > 30_000) {
      until = now + SESSION_MS;
      this.write(() =>
        this.db
          .prepare(`UPDATE capped_sessions SET last_seen = ?, expires_at = ? WHERE id = ?`)
          .run(now, until, id),
      );
    }
    // The browser forgets it an hour after the sign-in, whatever is kept here.
    until = Math.min(until, row.created_at + CAPPED_COOKIE_S * 1000);
    return { id, role: 'edit', cap: readCap(row.cap), until, ...this.boothOf(id) };
  }

  /**
   * Slide a session on WebSocket activity (item 24: an operator who only uses the keyboard never makes
   * an HTTP call). Takes the session id (the cookie's hash, as in the principal). Returns false when
   * the session no longer exists or has expired, so the socket can be closed.
   */
  touchSession(id: string, now = Date.now()): boolean {
    let row: SessionRow | undefined;
    try {
      row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as SessionRow | undefined;
    } catch (e) {
      // Shared mode with ordo.db unreadable for a moment: keep the socket rather than guess.
      if (this.opts.shared) return true;
      throw e;
    }
    if (!row) return this.touchCapped(id, now);
    if (row.expires_at < now) {
      this.write(() => this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id));
      return false;
    }
    const ttl = row.remembered ? REMEMBERED_SESSION_MS : SESSION_MS;
    this.write(() =>
      this.db
        .prepare(`UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?`)
        .run(now, now + ttl, id),
    );
    return true;
  }

  private touchCapped(id: string, now: number): boolean {
    let row: CappedRow | undefined;
    try {
      row = this.cappedRow(id);
    } catch (e) {
      if (this.opts.shared) return true;
      throw e;
    }
    if (!row) {
      try {
        return !!this.personSession(id, now);
      } catch (e) {
        if (this.opts.shared) return true;
        throw e;
      }
    }
    if (row.expires_at < now) {
      this.write(() => this.db.prepare(`DELETE FROM capped_sessions WHERE id = ?`).run(id));
      return false;
    }
    this.write(() =>
      this.db
        .prepare(`UPDATE capped_sessions SET last_seen = ?, expires_at = ? WHERE id = ?`)
        .run(now, now + SESSION_MS, id),
    );
    return true;
  }

  /**
   * The session behind an open socket as it is now, by its id: null when it is over, undefined when it cannot be read just
   * now. Asked about every socket every half minute (ws.ts `checkSessions`), so it slides no PIN's session: only use does.
   */
  standing(id: string, now = Date.now()): SessionInfo | null | undefined {
    try {
      const row = this.db.prepare(`SELECT role, expires_at FROM sessions WHERE id = ?`).get(id) as
        | Pick<SessionRow, 'role' | 'expires_at'>
        | undefined;
      if (row) return row.expires_at < now ? null : { id, role: row.role, cap: 'full' };
      const capped = this.cappedRow(id);
      if (capped) return capped.expires_at < now ? null : { id, role: 'edit', cap: readCap(capped.cap) };
      return this.personSession(id, now, 5 * 60_000);
    } catch (e) {
      this.log.debug({ err: (e as Error).message }, 'session not readable now');
      return undefined;
    }
  }

  /** Is there any session behind this cookie, running or not? `true` when it cannot be read now. */
  knows(token: string | undefined): boolean {
    if (!token) return false;
    const id = sha256(token);
    try {
      return ['sessions', 'capped_sessions', 'user_sessions'].some((t) =>
        this.db.prepare(`SELECT 1 FROM ${t} WHERE id = ?`).get(id),
      );
    } catch {
      return true;
    }
  }

  endSession(token: string | undefined): void {
    if (!token) return;
    const id = sha256(token);
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
    this.db.prepare(`DELETE FROM capped_sessions WHERE id = ?`).run(id);
    this.db.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(id);
    this.db.prepare(`DELETE FROM booth_sessions WHERE session_id = ?`).run(id);
  }

  /** Closes open sockets (ws.ts). People sign out in the process that has them, the live one when there are two. */
  private onSignedOut?: (sessionIds: string[]) => void;
  whenSignedOut(fn: (sessionIds: string[]) => void): void {
    this.onSignedOut = fn;
  }
  /** Someone signed out with these cookies' tokens: what else is open with them, in another tab, closes now. */
  signedOut(tokens: (string | undefined)[]): void {
    this.onSignedOut?.(tokens.flatMap((t) => (t ? [sha256(t)] : [])));
  }

  // ---- remembered devices ----
  createDevice(ua: string, now = Date.now()): string {
    const token = newSecret();
    this.db
      .prepare(`INSERT INTO devices (id, ua_hash, created_at, last_seen) VALUES (?, ?, ?, ?)`)
      .run(sha256(token), sha256(ua), now, now);
    return token;
  }
  /** Forget a remembered device (a capped sign-in clears its cookie: design/28 §3.2 "Never remembered"). */
  forgetDevice(token: string | undefined): void {
    if (token) this.db.prepare(`DELETE FROM devices WHERE id = ?`).run(sha256(token));
  }

  /** A device cookie is valid only with the same user agent and within a year of last use. */
  deviceValid(token: string | undefined, ua: string, now = Date.now()): boolean {
    if (!token) return false;
    const row = this.db.prepare(`SELECT * FROM devices WHERE id = ?`).get(sha256(token)) as
      | { ua_hash: string; last_seen: number }
      | undefined;
    if (!row || row.ua_hash !== sha256(ua) || now - row.last_seen > DEVICE_MS) return false;
    this.db.prepare(`UPDATE devices SET last_seen = ? WHERE id = ?`).run(now, sha256(token));
    return true;
  }

  // ---- output tokens ----
  outputForToken(token: string | undefined): Output | undefined {
    if (!token || token.length > 200) return undefined;
    for (const o of this.lib.allOutputs?.() ?? this.lib.getSetting('outputs')) {
      if (!o.token) continue;
      if (isSecret(token, digest(o.token))) return o;
    }
    return undefined;
  }

  principal(opts: { cookie?: string; token?: string }): Principal | null {
    if (opts.token) {
      const o = this.outputForToken(opts.token);
      if (o)
        return { kind: 'token', role: o.kind === 'stage' ? 'stage' : 'output', outputId: o.id, output: o };
    }
    let s: SessionInfo | null = null;
    try {
      s = this.session(opts.cookie);
    } catch (e) {
      if (!this.opts.shared) throw e;
      this.log.warn({ err: (e as Error).message }, 'sessions unreadable');
    }
    if (!s) return null;
    const { id: sessionId, ...rest } = s;
    return { kind: 'session', sessionId, ...rest };
  }
}

/**
 * Which bucket locked a sign-in out (design/28 §4): 'network' the caller's own address (5 per 15 min), 'everyone'
 * the hub-wide one (public addresses only). The phone's locked-out line follows it.
 */
export type LockoutScope = 'network' | 'everyone';

/** The count a PIN attempt goes into. */
const bucketOf = (ip: string, booth?: string) => (booth ? `booth:${booth}` : networkOf(ip));

function lockout(until: number, now: number, scope?: LockoutScope): HttpError {
  const min = Math.max(1, Math.ceil((until - now) / 60_000));
  return new HttpError(
    429,
    'locked_out',
    `Too many wrong PINs. Try again in ${min} minute${min === 1 ? '' : 's'}.`,
    { retryAfterS: Math.ceil((until - now) / 1000), ...(scope ? { scope } : {}) },
  );
}

/**
 * Access levels a route can declare: who may call it at all. What it may then do with one deck, folder or media item is
 * the route's guard (http.ts), another question.
 *
 * - `decks`: whoever may open Decks or Booth, by account or PIN.
 * - `edit`: Booth, prepare or more (either PIN). `operate`: Booth, run.
 * - `person`: a person's own session, whatever they may open. `admin`: an admin; on a hub without accounts, who has the
 *   operate PIN.
 * - `token`: an output's link. `live`: an output's link or `operate`. `any`: anyone signed in, or an output's link.
 */
export type Access = 'public' | 'decks' | 'edit' | 'operate' | 'person' | 'admin' | 'token' | 'live' | 'any';

/** Does a principal satisfy an access level? `operate` includes `edit`, which includes `decks`. */
export function allowed(access: Access, p: Principal | null, accounts = false): boolean {
  if (access === 'public') return true;
  if (!p) return false;
  if (p.kind === 'token') return access === 'token' || access === 'live' || access === 'any';
  switch (access) {
    case 'decks':
      return p.role !== 'decks' || p.person?.decks === true;
    case 'edit':
      return p.role !== 'decks';
    case 'operate':
    case 'live':
      return p.role === 'operate';
    case 'person':
      return !!p.person;
    case 'admin':
      return accounts ? p.person?.admin === true : p.role === 'operate';
    case 'token':
      return false;
    case 'any':
      return true;
  }
}
