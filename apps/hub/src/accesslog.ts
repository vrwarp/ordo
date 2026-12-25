/**
 * The access log (design/34 §7): sign-ins, refusals, PIN unlocks, and every change to people, teams, shares and owners.
 * Admins read it, and an admin may not see private decks: a row never holds a deck's or folder's title or id, only what
 * happened and with whom ("a deck: Ben can edit").
 */
import type { Principal } from './auth.ts';
import type { DB } from './db.ts';

export type AccessLogEntry = {
  /** Who did it; a PIN session is its booth computer's name or "PIN". */
  by?: Principal | null;
  /** Who it was, when it is no request of theirs yet: someone signing in. */
  who?: { id: string; name: string };
  /** What happened, a short fixed word (`share`, `owner`, `hand_over`, …). */
  what: string;
  /** With or about whom, in plain words. */
  about?: string;
  ip?: string;
};

/** Writes one row, in the caller's transaction if there is one: a change and its row are one step. */
export function logAccess(db: DB, e: AccessLogEntry): void {
  const p = e.by?.kind === 'session' ? e.by : undefined;
  db.prepare(`INSERT INTO access_log (at, who, who_name, what, about, ip) VALUES (?, ?, ?, ?, ?, ?)`).run(
    Date.now(),
    e.who?.id ?? p?.person?.id ?? null,
    e.who?.name ?? p?.person?.name ?? (p?.booth ? p.booth.name : p ? 'PIN' : null),
    e.what,
    e.about?.slice(0, 500) ?? null,
    e.ip ?? null,
  );
}
