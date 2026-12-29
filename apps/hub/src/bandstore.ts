/**
 * What the band keeps beside songs and plans (design/44 §3): personal settings, notes and marks, the songs that were
 * played, what was tried in a rehearsal, the codes a guest or a borrowed iPad comes in with, and the devices that were here.
 * Nobody but its owner is ever given a document with an owner, admins included.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BandDoc, BandPut, BandRecord, LastPlayed } from '@ordo/domain';
import { putDoc, Room } from '@ordo/domain';
import type {
  BandCode,
  BandCodeBody,
  BandDevice,
  BandHas,
  BandLeft,
  BandPlayedRow,
  PushSub,
} from '@ordo/protocol';
import { z } from 'zod';
import { type DB, writeTx } from './db.ts';
import { gone, HttpError } from './errors.ts';
import { newPushKeys, type PushKeys } from './push.ts';

const DAY = 86_400_000;
/** A document that was taken back is told to every device for so long. */
const GONE_KEPT_MS = 90 * DAY;
/** What was tried and nobody kept is offered for so long (REH-3); of a service, until its song is planned again. */
export const TRIED_KEPT_MS = 7 * DAY;
const RECORD_KEPT_MS = 365 * DAY;
/** Without O and 0, I and 1: it may be read out. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SEQ = 'band_seq';
const KEY = 'band_key';
const PUSH = 'band_push';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const letters = (n: number) => [...randomBytes(n)].map((b) => LETTERS[b & 31]).join('');
/** Whoever holds a code in a request: `XXXX-XXXXX-XXXXX` or a cookie, in any case, with or without the lines. */
const codeParts = (code: string): [string, string] => {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return [c.slice(0, 4), c.slice(4)];
};
const codeEnded = () =>
  new HttpError(404, 'band_code', 'This code has ended. Ask whoever leads the band for a new one.');

type DocRow = {
  owner: string;
  kind: string;
  id: string;
  rev: number;
  at: number;
  by: string | null;
  json: string;
  gone: number;
};
type CodeRow = {
  id: string;
  secret_hash: string;
  kind: BandCode['kind'];
  plan: string | null;
  person: string | null;
  role: string | null;
  name: string;
  pdfs: number;
  created_at: number;
  expires_at: number;
};
type DeviceRow = {
  id: string;
  person: string | null;
  name: string;
  instrument: string | null;
  code: string | null;
  last: number;
  state: string;
  gone: number;
};
export type Code = Omit<BandCode, 'devices'> & { person?: string; role?: string };

const docOf = (r: DocRow): BandDoc => ({
  kind: r.kind as BandDoc['kind'],
  id: r.id,
  who: r.owner ? 'me' : 'all',
  rev: r.rev,
  at: r.at,
  ...(r.by ? { by: r.by } : {}),
  data: JSON.parse(r.json),
  ...(r.gone ? { gone: true } : {}),
});
const codeOf = (r: CodeRow): Code => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  pdfs: !!r.pdfs,
  expiresAt: r.expires_at,
  ...(r.plan ? { plan: r.plan } : {}),
  ...(r.person ? { person: r.person } : {}),
  ...(r.role ? { role: r.role } : {}),
});

export class BandStore {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  /** Counts up with every change that an iPad should hear of (banddesk.ts reads it). */
  private bump(): void {
    this.db
      .prepare(
        `INSERT INTO meta (key, value) VALUES ('${SEQ}', '1') ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`,
      )
      .run();
  }

  // ---- documents ----
  /** Everybody's, and `owner`'s own. */
  docs(owner: string | undefined): BandDoc[] {
    const rows = this.db
      .prepare(`SELECT * FROM band_docs WHERE owner IN ('', ?) ORDER BY at`)
      .all(owner ?? '') as DocRow[];
    return rows.map(docOf);
  }

  /** The documents of a kind that are everybody's: what Booth lists. */
  shared(kind: BandDoc['kind']): BandDoc[] {
    const rows = this.db
      .prepare(`SELECT * FROM band_docs WHERE owner = '' AND kind = ? AND gone = 0 ORDER BY at`)
      .all(kind) as DocRow[];
    return rows.map(docOf);
  }

  put(p: BandPut, o: { owner: string; by?: string; byId?: string; at?: number }): void {
    const owner = p.who === 'me' ? o.owner : '';
    writeTx(this.db, () => {
      const was = this.db
        .prepare(`SELECT * FROM band_docs WHERE owner = ? AND kind = ? AND id = ?`)
        .get(owner, p.kind, p.id) as DocRow | undefined;
      const d = putDoc(was && docOf(was), p, {
        at: o.at ?? Date.now(),
        ...(o.by ? { by: o.by } : {}),
        freeId: () => `${p.id.slice(0, 180)}.${letters(6)}`,
      });
      if (!d) return;
      this.db
        .prepare(
          `INSERT INTO band_docs (owner, kind, id, rev, at, by, by_id, json, gone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (owner, kind, id) DO UPDATE SET rev = excluded.rev, at = excluded.at, by = excluded.by, json = excluded.json, gone = excluded.gone`,
        )
        .run(
          owner,
          d.kind,
          d.id,
          d.rev,
          d.at,
          d.by ?? null,
          o.byId ?? null,
          JSON.stringify(d.data ?? null),
          d.gone ? 1 : 0,
        );
      this.bump();
    });
  }

  /** What a person kept for themselves goes with them; what they wrote for everybody stays (ACC-2, ACC-6). */
  personGone(id: string): void {
    this.db.prepare(`DELETE FROM band_docs WHERE owner = ?`).run(id);
    this.db.prepare(`UPDATE band_devices SET gone = 1 WHERE person = ?`).run(id);
    this.db.prepare(`DELETE FROM band_push WHERE person = ?`).run(id);
    this.newKey();
  }

  // ---- what was played ----
  /** `of`: the plan, for one that no service was made of (LEAD-3). */
  record(service: string, at: number, r: BandRecord, of?: { id: string; name: string }): void {
    writeTx(this.db, () => {
      const s = of
        ? { playlist_id: of.id, name: of.name }
        : (this.db.prepare(`SELECT playlist_id, name FROM services WHERE id = ?`).get(service) as
            | { playlist_id: string; name: string }
            | undefined);
      this.db
        .prepare(
          `INSERT OR REPLACE INTO band_records (service_id, playlist_id, name, at, rehearsal, json) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(service, s?.playlist_id ?? '', s?.name ?? '', at, r.rehearsal ? 1 : 0, JSON.stringify(r));
      const add = this.db.prepare(
        `INSERT OR IGNORE INTO band_played (service_id, item, song, title, key, at, gone) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of r.played)
        add.run(service, p.item, p.song, p.title, p.key ?? null, Math.round(p.at), r.rehearsal ? 1 : 0);
      this.bump();
    });
  }

  /** Whether a service was a rehearsal after all (REH-4): then nothing in it was played. */
  setRehearsal(service: string, on: boolean): void {
    writeTx(this.db, () => {
      const n = this.db
        .prepare(`UPDATE band_records SET rehearsal = ? WHERE service_id = ?`)
        .run(on ? 1 : 0, service).changes;
      if (!n) throw gone('service');
      this.db.prepare(`UPDATE band_played SET gone = ? WHERE service_id = ?`).run(on ? 1 : 0, service);
      this.bump();
    });
  }

  settle(service: string, items: readonly string[]): void {
    this.db
      .prepare(`UPDATE band_records SET settled = ? WHERE service_id = ?`)
      .run(JSON.stringify(items), service);
    this.bump();
  }

  records(now = Date.now()): BandLeft[] {
    const rows = this.db
      .prepare(`SELECT * FROM band_records WHERE at > ? ORDER BY at DESC LIMIT 200`)
      .all(now - RECORD_KEPT_MS) as {
      service_id: string;
      playlist_id: string;
      name: string;
      at: number;
      rehearsal: number;
      json: string;
      settled: string;
    }[];
    return rows
      .filter((r) => !r.rehearsal || r.at > now - TRIED_KEPT_MS)
      .map((r) => {
        const { played, tried } = JSON.parse(r.json) as BandRecord;
        return {
          id: r.service_id,
          plan: r.playlist_id,
          name: r.name,
          at: r.at,
          rehearsal: !!r.rehearsal,
          played,
          tried,
          settled: JSON.parse(r.settled) as string[],
        };
      });
  }

  /** The songs played between two times, with what the library says of them now (AFTER-3). */
  played(from: number, to: number): BandPlayedRow[] {
    const rows = this.db
      .prepare(
        `SELECT b.service_id AS service, b.item, b.song, COALESCE(p.title, b.title) AS title, b.key, b.at, b.streamed,
           json_extract(p.json, '$.meta.author') AS author, json_extract(p.json, '$.meta.ccli') AS ccli
         FROM band_played b LEFT JOIN presentations p ON p.id = b.song
         WHERE b.gone = 0 AND b.at >= ? AND b.at < ? ORDER BY b.at`,
      )
      .all(from, to) as (Record<string, string | number | null> & { at: number })[];
    return rows.map(
      (r) =>
        Object.fromEntries(
          Object.entries(r).flatMap(([k, v]) => (v === null ? [] : [[k, k === 'streamed' ? !!v : v]])),
        ) as unknown as BandPlayedRow,
    );
  }
  addPlayed(song: string, title: string, at: number, key?: string): void {
    this.db
      .prepare(`INSERT INTO band_played (service_id, item, song, title, key, at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(`hand:${letters(10)}`, letters(6), song, title, key ?? null, at);
    this.bump();
  }
  takePlayed(service: string, item: string): void {
    this.db.prepare(`UPDATE band_played SET gone = 1 WHERE service_id = ? AND item = ?`).run(service, item);
    this.bump();
  }
  /** When each song was last on, its key then, and how often in the last year (PLAN-4, IN-6). */
  lastPlayed(now = Date.now()): Record<string, LastPlayed> {
    const rows = this.db
      .prepare(
        `SELECT song, MAX(at) AS last, key, SUM(at > ?) AS year FROM band_played WHERE gone = 0 GROUP BY song`,
      )
      .all(now - 365 * DAY) as { song: string; last: number; key: string | null; year: number }[];
    return Object.fromEntries(
      rows.map((r) => [r.song, { last: r.last, ...(r.key ? { key: r.key } : {}), year: r.year }]),
    );
  }

  // ---- codes ----
  makeCode(
    b: BandCodeBody,
    o: { name: string; until: number; person?: string; role?: string },
  ): BandCode & { code: string } {
    this.db.prepare(`DELETE FROM band_codes WHERE expires_at < ?`).run(Date.now() - DAY);
    const id = letters(4);
    const secret = letters(10);
    this.db
      .prepare(
        `INSERT INTO band_codes (id, secret_hash, kind, plan, person, role, name, pdfs, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        sha256(secret),
        b.kind,
        b.plan ?? null,
        o.person ?? null,
        o.role ?? null,
        o.name,
        b.pdfs ? 1 : 0,
        Date.now(),
        o.until,
      );
    return {
      ...codeOf(this.db.prepare(`SELECT * FROM band_codes WHERE id = ?`).get(id) as CodeRow),
      devices: 0,
      code: `${id}-${secret.slice(0, 5)}-${secret.slice(5)}`,
    };
  }

  /** A guest's code outlasts its hour while the service of its set runs (GUEST-1). */
  code(code: string | undefined, now = Date.now()): Code | undefined {
    if (!code) return undefined;
    const [id, secret] = codeParts(code);
    const r = this.db.prepare(`SELECT * FROM band_codes WHERE id = ?`).get(id) as CodeRow | undefined;
    if (!r || !timingSafeEqual(Buffer.from(sha256(secret)), Buffer.from(r.secret_hash))) return undefined;
    if (r.expires_at < now && !(r.plan && this.runs(r.plan, now))) return undefined;
    return codeOf(r);
  }
  /** A service of this plan has not ended; one that began a day ago was forgotten. */
  private runs(plan: string, now: number): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM services WHERE playlist_id = ? AND ended_at IS NULL AND started_at > ?`)
      .get(plan, now - DAY);
  }
  mustCode(code: string | undefined): Code {
    const c = this.code(code);
    if (!c) throw codeEnded();
    return c;
  }
  codes(now = Date.now()): BandCode[] {
    const rows = this.db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM band_devices d WHERE d.code = c.id) AS devices FROM band_codes c WHERE kind <> 'spare' AND expires_at > ? ORDER BY created_at DESC`,
      )
      .all(now) as (CodeRow & { devices: number })[];
    return rows.map((r) => {
      const { person: _p, role: _r, ...c } = codeOf(r);
      return { ...c, devices: r.devices };
    });
  }
  endCode(id: string): void {
    this.db.prepare(`DELETE FROM band_codes WHERE id = ?`).run(id);
    if (this.db.prepare(`UPDATE band_devices SET gone = 1 WHERE code = ?`).run(id).changes) this.newKey();
    this.bump();
  }

  /** The church's rooms, when there is more than one. */
  rooms(): Room[] {
    const r = this.db.prepare(`SELECT json FROM settings WHERE key = 'rooms'`).get() as
      | { json: string }
      | undefined;
    const rooms = z.array(Room).safeParse(r ? JSON.parse(r.json) : []);
    return rooms.success && rooms.data.length > 1 ? rooms.data : [];
  }

  /** The key the band's devices know each other by without the hub; another one once somebody may no longer be among them. */
  key(): string {
    const r = this.db.prepare(`SELECT value FROM meta WHERE key = '${KEY}'`).get() as
      | { value: string }
      | undefined;
    if (r) return r.value;
    this.db
      .prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('${KEY}', ?)`)
      .run(randomBytes(32).toString('base64url'));
    return this.key();
  }
  private newKey(): void {
    this.db.prepare(`DELETE FROM meta WHERE key = '${KEY}'`).run();
  }

  // ---- devices ----
  /** A device was here. False: an admin has ended it, and it has to forget what it has (ACC-2). */
  seen(d: {
    id: string;
    person?: string;
    name: string;
    instrument?: string;
    code?: string;
    has?: BandHas[];
  }): boolean {
    const was = this.db.prepare(`SELECT * FROM band_devices WHERE id = ?`).get(d.id) as DeviceRow | undefined;
    if (was?.gone && was.person === (d.person ?? null) && was.code === (d.code ?? null)) return false;
    this.db
      .prepare(
        `INSERT INTO band_devices (id, person, name, instrument, code, last, state) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET person = excluded.person, name = excluded.name, instrument = excluded.instrument,
           code = excluded.code, last = excluded.last, state = excluded.state, gone = 0`,
      )
      .run(
        d.id,
        d.person ?? null,
        d.name,
        d.instrument ?? null,
        d.code ?? null,
        Date.now(),
        JSON.stringify(d.has ?? []),
      );
    return true;
  }
  devices(): BandDevice[] {
    const rows = this.db
      .prepare(`SELECT * FROM band_devices WHERE gone = 0 ORDER BY last DESC LIMIT 300`)
      .all() as DeviceRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.instrument ? { instrument: r.instrument } : {}),
      ...(r.code ? { guest: true } : {}),
      last: r.last,
      has: JSON.parse(r.state) as BandHas[],
    }));
  }
  // ---- notifications (NEWS-5) ----
  pushKeys(): PushKeys {
    const r = this.db.prepare(`SELECT value FROM meta WHERE key = '${PUSH}'`).get() as
      | { value: string }
      | undefined;
    if (r) return JSON.parse(r.value) as PushKeys;
    this.db
      .prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES ('${PUSH}', ?)`)
      .run(JSON.stringify(newPushKeys()));
    return this.pushKeys();
  }
  setPush(device: string, person: string | undefined, sub: PushSub | null): void {
    if (sub)
      this.db
        .prepare(`INSERT OR REPLACE INTO band_push (device, person, json) VALUES (?, ?, ?)`)
        .run(device, person ?? null, JSON.stringify(sub));
    else this.db.prepare(`DELETE FROM band_push WHERE device = ?`).run(device);
  }
  pushes(): { device: string; sub: PushSub }[] {
    const rows = this.db.prepare(`SELECT device, json FROM band_push`).all() as {
      device: string;
      json: string;
    }[];
    return rows.map((r) => ({ device: r.device, sub: JSON.parse(r.json) as PushSub }));
  }

  endDevice(id: string): void {
    this.setPush(id, undefined, null);
    if (!this.db.prepare(`UPDATE band_devices SET gone = 1 WHERE id = ?`).run(id).changes)
      throw gone('device');
    this.newKey();
  }

  tidy(now = Date.now()): void {
    this.db.prepare(`DELETE FROM band_docs WHERE gone = 1 AND at < ?`).run(now - GONE_KEPT_MS);
    this.db.prepare(`DELETE FROM band_records WHERE at < ?`).run(now - RECORD_KEPT_MS);
    this.db.prepare(`DELETE FROM band_devices WHERE last < ?`).run(now - RECORD_KEPT_MS);
    this.db.prepare(`DELETE FROM band_push WHERE device NOT IN (SELECT id FROM band_devices)`).run();
  }
}

/** Where the band's things stand, for a process that only wants to know whether anything is new. */
export function bandSeq(db: DB): string {
  const r = db
    .prepare(
      `SELECT (SELECT value FROM meta WHERE key = '${SEQ}') AS a, (SELECT MAX(seq) FROM library_changes) AS b`,
    )
    .get() as { a: string | null; b: number | null };
  return `${r.a}:${r.b}`;
}
