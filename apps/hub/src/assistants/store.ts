/**
 * Assistants somebody let in, and their keys (design/52 §6.2). Only digests are kept. An assistant is nobody's session: its key opens
 * the tools (routes-assistants.ts) and no route of the API.
 *
 * It ends with whoever let it in: signed out everywhere, suspended, removed or without what it works on (`GuestDoors.endOf`, `use`); when an
 * admin turns assistants off; and ninety days after the yes.
 */
import { newId } from '@ordo/domain';
import { AssistantSettings, type AssistantRow } from '@ordo/protocol';
import { type DB, writeTx } from '../db.ts';
import { newSecret, sha256 } from '../secrets.ts';

const KEY = 'assistants';
/** A key for the tools, and the one yes it comes from. */
export const ACCESS_MS = 60 * 60_000;
export const GRANT_MS = 90 * 24 * 60 * 60_000;
/** A used renewal key is taken once more for so long: the answer to the first may have been lost. Later it was stolen. */
export const AGAIN_MS = 60_000;
const SEEN_EVERY_MS = 60_000;

type GrantRow = {
  id: string;
  user_id: string;
  client: string;
  name: string;
  audience: string;
  renew_hash: string;
  was_hash: string | null;
  renewed_at: number;
  created_at: number;
  last_used: number | null;
  ends_at: number;
};
/** `songs`: the person opens Booth, whose songs and plans are read. `decks`: they said yes to work on their decks. One at least. */
export type Grant = {
  id: string;
  person: { id: string; name: string };
  name: string;
  songs: boolean;
  decks: boolean;
};
export type Keys = { access: string; renew: string; seconds: number };

export class Assistants {
  private db: DB;
  private now: () => number;
  /** Whether this hub lets assistants work on decks at all (on trial). */
  private trial: boolean;
  constructor(db: DB, now: () => number = Date.now, trial = false) {
    this.db = db;
    this.trial = trial;
    this.now = now;
  }

  settings(): AssistantSettings {
    const r = this.db.prepare(`SELECT value FROM meta WHERE key = ?`).get(KEY) as
      | { value: string }
      | undefined;
    try {
      const s = AssistantSettings.safeParse(JSON.parse(r?.value ?? 'null'));
      if (s.success) return s.data;
    } catch {
      // as out of the box: off
    }
    return { enabled: false, lyrics: true };
  }
  /** Turning them off ends every one: on again, each person says yes again. */
  save(s: AssistantSettings): void {
    writeTx(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        )
        .run(KEY, JSON.stringify(s));
      if (!s.enabled) this.end(`1 = 1`);
    });
  }

  /** Somebody who can sign in, and what of theirs an assistant could work on. */
  private reader(id: string): { id: string; name: string; songs: boolean; decks: boolean } | undefined {
    const r = this.db
      .prepare(
        `SELECT id, name, booth <> 'none' AS songs, decks = 1 OR admin = 1 AS decks FROM users WHERE id = ? AND state = 'active'`,
      )
      .get(id) as { id: string; name: string; songs: number; decks: number } | undefined;
    return r && { id: r.id, name: r.name, songs: !!r.songs, decks: this.trial && !!r.decks };
  }
  /** What an assistant of this person's may be let in for; undefined: nothing. */
  offers(person: string): { songs: boolean; decks: boolean } | undefined {
    const r = this.reader(person);
    return r && (r.songs || r.decks) ? { songs: r.songs, decks: r.decks } : undefined;
  }
  mayLetIn(person: string): boolean {
    return !!this.offers(person);
  }
  /** One assistant as it may work now; undefined: it ended, or nothing is left of what it was let in for. */
  private grant(r: GrantRow): Grant | undefined {
    const p = this.settings().enabled && r.ends_at >= this.now() ? this.reader(r.user_id) : undefined;
    if (!p) return undefined;
    const decks = p.decks && !!this.db.prepare(`SELECT 1 FROM assistant_decks WHERE assistant = ?`).get(r.id);
    if (!p.songs && !decks) return undefined;
    return { id: r.id, person: { id: p.id, name: p.name }, name: r.name, songs: p.songs, decks };
  }
  /** Whether this assistant may work on decks now. */
  onDecks(id: string): boolean {
    const r = this.db.prepare(`SELECT * FROM assistants WHERE id = ?`).get(id) as GrantRow | undefined;
    return !!r && !!this.grant(r)?.decks;
  }

  letIn(o: { person: string; client: string; name: string; audience: string; decks?: boolean }): Keys {
    const now = this.now();
    const renew = newSecret();
    return writeTx(this.db, () => {
      this.prune(now);
      const id = newId();
      this.db
        .prepare(
          `INSERT INTO assistants (id, user_id, client, name, audience, renew_hash, renewed_at, created_at, ends_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, o.person, o.client, o.name, o.audience, sha256(renew), now, now, now + GRANT_MS);
      if (o.decks) this.db.prepare(`INSERT INTO assistant_decks (assistant) VALUES (?)`).run(id);
      return { access: this.key(id, now), renew, seconds: ACCESS_MS / 1000 };
    });
  }

  private key(assistant: string, now: number): string {
    const access = newSecret();
    this.db
      .prepare(`INSERT INTO assistant_keys (hash, assistant, until) VALUES (?, ?, ?)`)
      .run(sha256(access), assistant, now + ACCESS_MS);
    return access;
  }

  /** New keys for a renewal key. One that was used before and is used again is in two hands: the assistant ends. */
  renew(given: string, client: string, audience?: string): Keys | undefined {
    const now = this.now();
    const hash = sha256(given);
    return writeTx(this.db, () => {
      const r = this.db
        .prepare(`SELECT * FROM assistants WHERE renew_hash = @hash OR was_hash = @hash`)
        .get({ hash }) as GrantRow | undefined;
      if (!r || r.client !== client || r.ends_at < now || (audience && audience !== r.audience))
        return undefined;
      if (r.renew_hash !== hash && now - r.renewed_at > AGAIN_MS) {
        this.end(`id = ?`, r.id);
        return undefined;
      }
      if (!this.grant(r)) return undefined;
      const renew = newSecret();
      this.db
        .prepare(`UPDATE assistants SET renew_hash = ?, was_hash = ?, renewed_at = ? WHERE id = ?`)
        .run(sha256(renew), hash, now, r.id);
      this.db.prepare(`DELETE FROM assistant_keys WHERE until < ?`).run(now);
      return { access: this.key(r.id, now), renew, seconds: ACCESS_MS / 1000 };
    });
  }

  /** Whose key this is, asked at every call; undefined: nobody's any more. `audience`: the address it was used at. */
  use(access: string, audience: string): Grant | undefined {
    const now = this.now();
    const r = this.db
      .prepare(
        `SELECT a.* FROM assistant_keys k JOIN assistants a ON a.id = k.assistant WHERE k.hash = ? AND k.until >= ? AND a.ends_at >= ?`,
      )
      .get(sha256(access), now, now) as GrantRow | undefined;
    const g = r && r.audience === audience ? this.grant(r) : undefined;
    if (r && g && now - (r.last_used ?? 0) > SEEN_EVERY_MS)
      this.db.prepare(`UPDATE assistants SET last_used = ? WHERE id = ?`).run(now, r.id);
    return g;
  }

  /** The assistant says itself that it is done. */
  revoke(given: string, client: string): void {
    const hash = sha256(given);
    writeTx(this.db, () =>
      this.end(
        `client = ? AND (renew_hash = ? OR id IN (SELECT assistant FROM assistant_keys WHERE hash = ?))`,
        client,
        hash,
        hash,
      ),
    );
  }

  /** `person`: only theirs. */
  list(person?: string): AssistantRow[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, u.name AS who FROM assistants a JOIN users u ON u.id = a.user_id
         WHERE a.ends_at >= ? ${person === undefined ? '' : 'AND a.user_id = ?'} ORDER BY COALESCE(a.last_used, a.created_at) DESC`,
      )
      .all(this.now(), ...(person === undefined ? [] : [person])) as (GrantRow & { who: string })[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(person === undefined ? { person: r.who } : {}),
      since: new Date(r.created_at).toISOString(),
      ...(r.last_used ? { lastUsed: new Date(r.last_used).toISOString() } : {}),
    }));
  }

  /** Ends one; `person`: only if it is theirs. Its name and whose it was. */
  endOne(id: string, person?: string): { name: string; who: string } | undefined {
    return writeTx(this.db, () => {
      const r = this.db
        .prepare(
          `SELECT a.name, a.user_id, u.name AS who FROM assistants a JOIN users u ON u.id = a.user_id WHERE a.id = ?`,
        )
        .get(id) as { name: string; user_id: string; who: string } | undefined;
      if (!r || (person !== undefined && r.user_id !== person)) return undefined;
      this.end(`id = ?`, id);
      return { name: r.name, who: r.who };
    });
  }
  endOf(person: string): void {
    writeTx(this.db, () => this.end(`user_id = ?`, person));
  }

  private end(where: string, ...args: string[]): void {
    this.db
      .prepare(`DELETE FROM assistant_decks WHERE assistant IN (SELECT id FROM assistants WHERE ${where})`)
      .run(...args);
    this.db
      .prepare(`DELETE FROM assistant_keys WHERE assistant IN (SELECT id FROM assistants WHERE ${where})`)
      .run(...args);
    this.db.prepare(`DELETE FROM assistants WHERE ${where}`).run(...args);
  }
  private prune(now: number): void {
    this.db
      .prepare(`DELETE FROM assistant_decks WHERE assistant IN (SELECT id FROM assistants WHERE ends_at < ?)`)
      .run(now);
    this.db.prepare(`DELETE FROM assistant_keys WHERE until < ?`).run(now);
    this.db
      .prepare(`DELETE FROM assistant_keys WHERE assistant IN (SELECT id FROM assistants WHERE ends_at < ?)`)
      .run(now);
    this.db.prepare(`DELETE FROM assistants WHERE ends_at < ?`).run(now);
  }
}
