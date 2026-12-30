/**
 * People (design/34 §3, §4.1, §4.3): who there is and what they may open, the Google accounts they sign in with,
 * invitations, one-time sign-in links, teams, their sessions, and the access log as admins read it.
 *
 * Every change here is one transaction, and answers with what the caller has to tell the open sockets
 * (`Library.accessChanged`). A person is found by Google's permanent id, never by an address: an address counts once, when
 * an invitation or ORDO_ADMIN_EMAILS names it. Secrets are kept as their SHA-256 only.
 */
import { randomBytes } from 'node:crypto';
import { newId } from '@ordo/domain';
import {
  ACCOUNT_CODES,
  type AccessLogRow,
  type BoothPeople,
  type InvitationInfo,
  type InvitationMade,
  type InvitationReq,
  type InvitationRow,
  type JoinInfo,
  type OrdoApp,
  type PersonAccess,
  type PersonPatch,
  type PersonRow,
  type SessionCap,
  type SessionRow,
  type TeamPatch,
  type TeamReq,
  type TeamRow,
} from '@ordo/protocol';
import type { z } from 'zod';
import type { AccessStore } from './access.ts';
import { IN_USE_MS, readBooth, readCap } from './auth.ts';
import type { AccountsConfig } from './config.ts';
import type { DB } from './db.ts';
import { badRequest, HttpError, notFound } from './errors.ts';
import { type GoogleAccount, plainName, SigninFailure } from './google.ts';
import { ACTS, teamMembers, teamRows } from './teams.ts';
import { sha256 } from './secrets.ts';

const DAY = 86400_000;
/** How long an invitation can be used: whoever opens a link gets in, an address only its owner can use. */
export const INVITATION_MS = { address: 90 * DAY, link: 14 * DAY, qr: 10 * 60_000 } as const;
export const SIGNIN_LINK_MS = 10 * 60_000;
/** "Join as …?" waits this long. */
export const JOIN_MS = 10 * 60_000;
/** In the access log, for someone who is an admin because the hub's settings say so. */
export const BY_SETTING = 'admin, named in ORDO_ADMIN_EMAILS';
/** The access log keeps this much; its oldest rows go. */
const LOG_KEPT = 50_000;
const LOG_PAGE = 100;

/** Who changes a team: an admin may in all of them, anyone else as its manager. */
export type TeamActor = { id: string; admin: boolean };
export const teamWords = (t: TeamRow): string =>
  `${t.name}: ${t.count === 1 ? '1 person' : `${t.count} people`}`;

type UserRow = {
  id: string;
  name: string;
  email: string;
  decks: number;
  booth: string;
  admin: number;
  state: string;
  named: number;
  created_at: number;
  last_seen: number | null;
};
type InvitationDb = {
  id: string;
  kind: 'address' | 'link' | 'qr';
  email: string | null;
  decks: number;
  booth: string;
  admin: number;
  teams: string;
  created_by: string | null;
  created_at: number;
  expires_at: number;
  person: string | null;
};
type IdentityDb = { sub: string; user_id: string; email: string; last_used: number | null };
type SessionDb = {
  id: string;
  app: string;
  device: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
};
type PendingDb = {
  invitation_id: string;
  sub: string;
  email: string;
  name: string;
  app: string;
  cap: string;
  keep: number;
  expires_at: number;
};

export type Who = { id: string; name: string };
/** What a sign-in is for. */
export type SigninFor = { app: OrdoApp; cap: SessionCap; keep: boolean };
/** Someone the hub knows came in: with what, and what changed about them on the way. */
export type Entered = {
  person: Who;
  how: 'sign_in' | 'first_sign_in' | 'join' | 'signin_link';
  /** They may not open the app they came to, only the other: known, but no session there. */
  closed?: 'no_decks' | 'no_booth';
  /** Made an admin, or let in again, by ORDO_ADMIN_EMAILS: their other sessions read it again. */
  changed?: boolean;
  renamed?: boolean;
  /** An invitation for their address that ended unused, because they came in another way. */
  unused?: InvitationRow[];
  /** The address of a Google account that became one more of theirs just now. */
  added?: string;
};
/** What a change to a person asks of their open sockets and links. */
export type PersonChanged = {
  person: Who;
  /** For the access log. */
  about: string;
  /** What they may open, or their name, changed. */
  reload: boolean;
  /** All their sessions ended. */
  ended: boolean;
  /** They can open nothing any more: the links they made end. */
  out: boolean;
  renamed: boolean;
};

const iso = (ms: number) => new Date(ms).toISOString();
const list = (json: string): string[] => {
  const v: unknown = JSON.parse(json);
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
};
const newSecret = () => randomBytes(32).toString('base64url');

/**
 * An address as it is compared (§3.2): lower case, and for Gmail, whose owner gets mail for every spelling, without dots
 * and `+tag`. No other domain is changed: elsewhere those are other people.
 */
export function emailKey(email: string): string {
  const e = email.trim().normalize('NFC').toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 0) return e;
  const host = e.slice(at + 1) === 'googlemail.com' ? 'gmail.com' : e.slice(at + 1);
  const name = e.slice(0, at);
  return host === 'gmail.com' ? `${name.split('+')[0]!.replaceAll('.', '')}@${host}` : `${name}@${host}`;
}
const ADDRESS = /^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u;

/** "Chrome on Windows": enough to know one's own devices apart in a list. */
export function deviceName(ua: string | undefined): string {
  const u = ua ?? '';
  const find = (names: [RegExp, string][]) => names.find(([re]) => re.test(u))?.[1];
  const os = find([
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'Chromebook'],
    [/Windows/, 'Windows'],
    [/Mac OS X|Macintosh/, 'Mac'],
    [/Linux/, 'Linux'],
  ]);
  const browser = find([
    [/Edg(?:e|A|iOS)?\//, 'Edge'],
    [/OPR\/|Opera/, 'Opera'],
    [/SamsungBrowser/, 'Samsung Internet'],
    [/Firefox\/|FxiOS/, 'Firefox'],
    [/Chrome\/|CriOS/, 'Chrome'],
    [/Safari\//, 'Safari'],
  ]);
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown device';
}

/** What someone may open, in the words of the People page. */
export function accessWords(a: PersonAccess): string {
  const words = [
    ...(a.decks || a.admin ? ['Decks'] : []),
    ...(a.booth === 'none' ? [] : [`Booth: ${a.booth}`]),
    ...(a.admin ? ['admin'] : []),
  ];
  return words.join(', ') || 'nothing';
}

const gone = () =>
  new HttpError(404, 'link_ended', 'This link was used already, or it ran out. Ask for a new one.');
const lastAdmin = () =>
  new HttpError(409, 'last_admin', 'This is the only admin. Make someone else an admin first.');

export class People {
  private db: DB;
  private accounts: AccountsConfig;
  /** Absent for `node main.js signin`, which touches nobody's decks. */
  private access?: AccessStore;
  constructor(db: DB, accounts: AccountsConfig, access?: AccessStore) {
    this.db = db;
    this.accounts = accounts;
    this.access = access;
  }

  private tx<T>(fn: () => T): T {
    // Immediate: two people deciding who the last admin is wait for each other, `signin` on the NAS included.
    return this.db.transaction(fn).immediate();
  }

  // ---- reading ----
  private user(id: string): UserRow | undefined {
    return this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  }
  private need(id: string): UserRow {
    const u = this.user(id);
    if (!u) throw notFound('Person not found');
    return u;
  }
  private accessOf(u: { decks: number; booth: string; admin: number }): PersonAccess {
    return { decks: !!u.decks || !!u.admin, booth: readBooth(u.booth), admin: !!u.admin };
  }
  private bySub(sub: string): UserRow | undefined {
    return this.db
      .prepare(`SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.sub = ?`)
      .get(sub) as UserRow | undefined;
  }
  /** Named in ORDO_ADMIN_EMAILS. */
  private pinned(email: string): boolean {
    const k = emailKey(email);
    return this.accounts.adminEmails.some((e) => emailKey(e) === k);
  }

  list(): PersonRow[] {
    const group = (rows: { id: string; v: string }[]) => {
      const out = new Map<string, string[]>();
      for (const r of rows) out.set(r.id, [...(out.get(r.id) ?? []), r.v]);
      return out;
    };
    const teams = group(
      this.db.prepare(`SELECT user_id AS id, team_id AS v FROM team_members`).all() as {
        id: string;
        v: string;
      }[],
    );
    const accounts = new Map<string, IdentityDb[]>();
    for (const i of this.identities()) accounts.set(i.user_id, [...(accounts.get(i.user_id) ?? []), i]);
    const owned = this.access?.owned();
    const users = this.db.prepare(`SELECT * FROM users ORDER BY name COLLATE NOCASE, id`).all() as UserRow[];
    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      accounts: (accounts.get(u.id) ?? []).map((i) => ({
        id: accountId(i.sub),
        email: i.email,
        ...(i.last_used ? { lastUsed: iso(i.last_used) } : {}),
        ...(this.pinned(i.email) ? { pinnedAdmin: true as const } : {}),
      })),
      ...this.accessOf(u),
      state: u.state === 'active' ? 'active' : 'suspended',
      teams: teams.get(u.id) ?? [],
      ...(u.last_seen ? { lastSeen: iso(u.last_seen) } : {}),
      files: owned?.get(u.id)?.files ?? 0,
      ...([u, ...(accounts.get(u.id) ?? [])].some((a) => this.pinned(a.email))
        ? { pinnedAdmin: true as const }
        : {}),
    }));
  }
  person(id: string): PersonRow {
    const p = this.list().find((r) => r.id === id);
    if (!p) throw notFound('Person not found');
    return p;
  }

  /** Google accounts, of one person or of everyone, the first of each person first. */
  private identities(user?: string): IdentityDb[] {
    return this.db
      .prepare(
        `SELECT sub, user_id, email, last_used FROM identities WHERE user_id = coalesce(?, user_id)
         ORDER BY created_at, rowid`,
      )
      .all(user ?? null) as IdentityDb[];
  }
  /**
   * Who signs in with exactly this address and can be shared with. Their other addresses are not in the answer: the one
   * shown is what everyone in Decks sees of them.
   */
  byAddress(address: string): { id: string; name: string; email: string } | undefined {
    const k = emailKey(address);
    const ids = this.identities().filter((i) => emailKey(i.email) === k);
    return (
      this.db
        .prepare(
          `SELECT id, name, email FROM users WHERE state = 'active' AND (decks = 1 OR admin = 1) ORDER BY id`,
        )
        .all() as { id: string; name: string; email: string }[]
    ).find((u) => emailKey(u.email) === k || ids.some((i) => i.user_id === u.id));
  }

  private admins(): number {
    return (
      this.db.prepare(`SELECT COUNT(*) AS n FROM users WHERE admin = 1 AND state = 'active'`).get() as {
        n: number;
      }
    ).n;
  }
  hasAdmin(): boolean {
    return this.admins() > 0;
  }

  // ---- coming in (§3.2) ----
  /**
   * A Google account came back. In this order: someone known; an address of ORDO_ADMIN_EMAILS; an address that was
   * invited; the invitation link this browser holds, which asks "Join as …?" first (`join`); else nobody
   * (`SigninFailure`).
   */
  enter(
    a: GoogleAccount,
    to: SigninFor & { secret?: string; at?: number },
    now = Date.now(),
  ): Entered | { join: string } {
    return this.tx(() => {
      const pinned = this.pinned(a.email);
      let user = this.bySub(a.sub);
      if (user) return this.letIn(user, a, pinned, to.app, 'sign_in', now);
      // By invitation, unless the hub's settings name them.
      let how: Entered['how'] = 'join';
      const inv = this.db
        .prepare(
          `SELECT * FROM invitations WHERE kind = 'address' AND email_key = ? AND used_at IS NULL AND expires_at > ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(emailKey(a.email), now) as InvitationDb | undefined;
      if (pinned && !inv?.person) {
        const waiting = this.unclaimed(a.email);
        how = waiting ? 'sign_in' : inv ? 'join' : 'first_sign_in';
        user =
          waiting ??
          this.create({ name: a.name, email: a.email, decks: true, booth: 'run', admin: true }, now);
        // They have everything it could give but its teams.
        if (inv) {
          this.intoTeams(this.knownTeams(list(inv.teams)), [user.id]);
          this.dropInvitations([inv.id]);
        }
      } else user = inv && this.useInvitation(inv, a, now);
      if (user) {
        const own = this.addIdentity(user.id, a, now);
        return { ...this.letIn(user, a, pinned, to.app, own.added ? 'sign_in' : how, now), ...own };
      }
      if (!to.secret) throw new SigninFailure('refused', { email: a.email });
      // One that was still good when they left for Google may be used now: a QR code lasts ten minutes in all.
      const link = this.invitationOf(to.secret, Math.min(now, to.at ?? now));
      if (!link) throw new SigninFailure('invitation_ended', { email: a.email });
      const token = newSecret();
      this.db.prepare(`DELETE FROM pending_joins WHERE expires_at < ?`).run(now);
      this.db
        .prepare(
          `INSERT INTO pending_joins (id, invitation_id, sub, email, name, app, cap, keep, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(sha256(token), link.id, a.sub, a.email, a.name, to.app, to.cap, to.keep ? 1 : 0, now + JOIN_MS);
      return { join: token };
    });
  }

  /** Someone who has an account here: brought up to date, and sent on if the app they came to is not theirs. */
  private letIn(
    u: UserRow,
    a: GoogleAccount,
    pinned: boolean,
    app: OrdoApp,
    how: Entered['how'],
    now: number,
  ): Entered {
    const changed = pinned && (!u.admin || u.state !== 'active');
    if (!pinned && u.state !== 'active') throw new SigninFailure('suspended', { email: a.email, person: u });
    const was = this.identities(u.id).find((i) => i.sub === a.sub)!.email;
    this.db.prepare(`UPDATE identities SET email = ?, last_used = ? WHERE sub = ?`).run(a.email, now, a.sub);
    // Google gave the account another address: an invitation for it ends, as when an account is added (`addIdentity`).
    const unused = emailKey(was) === emailKey(a.email) ? [] : this.dropInvitationsFor([a.email], now);
    const accounts = this.identities(u.id);
    // A name someone set here stays. With two Google accounts there would be two names taking turns, and two addresses:
    // the one others see is the first account's.
    const name = u.named || accounts.length > 1 ? u.name : a.name;
    this.db
      .prepare(
        `UPDATE users SET name = ?, email = ?, admin = ?, state = 'active', last_seen = ? WHERE id = ?`,
      )
      .run(name, accounts[0]!.email, pinned ? 1 : u.admin, now, u.id);
    return {
      person: { id: u.id, name },
      how,
      ...this.closed({ ...u, admin: pinned ? 1 : u.admin }, app),
      ...(changed ? { changed: true } : {}),
      ...(name !== u.name ? { renamed: true } : {}),
      ...(unused.length ? { unused } : {}),
    };
  }

  private closed(u: UserRow, app: OrdoApp): { closed?: 'no_decks' | 'no_booth' } {
    const a = this.accessOf(u);
    if (app === 'decks') return a.decks ? {} : { closed: 'no_decks' };
    return a.booth === 'none' ? { closed: 'no_booth' } : {};
  }

  private create(p: PersonAccess & { name: string; email: string }, now: number): UserRow {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO users (id, name, email, decks, booth, admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, p.name, p.email, p.decks ? 1 : 0, p.booth, p.admin ? 1 : 0, now);
    return this.need(id);
  }
  /** An invitation for this address ends with it: it would let them in again after they were removed. */
  private addIdentity(user: string, a: GoogleAccount, now: number): Pick<Entered, 'unused' | 'added'> {
    const more = this.user(user)!.last_seen !== null || this.identities(user).length > 0;
    this.db
      .prepare(`INSERT INTO identities (sub, user_id, email, created_at, last_used) VALUES (?, ?, ?, ?, ?)`)
      .run(a.sub, user, a.email, now, now);
    const unused = this.dropInvitationsFor([a.email], now);
    return { ...(unused.length ? { unused } : {}), ...(more ? { added: a.email } : {}) };
  }
  /** Someone `node main.js signin` made for an address of ORDO_ADMIN_EMAILS, who has no Google account yet. */
  private unclaimed(email: string): UserRow | undefined {
    const k = emailKey(email);
    return (
      this.db
        .prepare(`SELECT * FROM users u WHERE NOT EXISTS (SELECT 1 FROM identities WHERE user_id = u.id)`)
        .all() as UserRow[]
    ).find((u) => emailKey(u.email) === k);
  }

  /**
   * Uses an invitation up: the person it is for, or a new one with what it carries. Whoever gets no further in `letIn`
   * takes this back with them.
   */
  private useInvitation(inv: InvitationDb, a: GoogleAccount, now: number): UserRow | undefined {
    const known = inv.person ? this.user(inv.person) : undefined;
    if (inv.person && !known) return undefined;
    const u =
      known ??
      this.create(
        {
          name: a.name,
          email: a.email,
          decks: !!inv.decks,
          booth: readBooth(inv.booth),
          admin: !!inv.admin,
        },
        now,
      );
    this.db.prepare(`UPDATE invitations SET used_by = ?, used_at = ? WHERE id = ?`).run(u.id, now, inv.id);
    this.db.prepare(`DELETE FROM pending_joins WHERE invitation_id = ?`).run(inv.id);
    if (!known) this.intoTeams(this.knownTeams(list(inv.teams)), [u.id]);
    return u;
  }

  // ---- invitations ----
  private invitationOf(secret: string, at: number): InvitationDb | undefined {
    return this.db
      .prepare(
        `SELECT * FROM invitations WHERE secret_hash = ? AND kind <> 'address' AND used_at IS NULL AND expires_at > ?`,
      )
      .get(sha256(secret), at) as InvitationDb | undefined;
  }
  private infoOf(inv: InvitationDb): InvitationInfo {
    const by = inv.created_by ? this.user(inv.created_by)?.name : undefined;
    const p = inv.person ? this.user(inv.person) : undefined;
    const { decks, booth } = this.accessOf(p ?? inv);
    return {
      ...(by ? { by } : {}),
      ...(p ? { person: p.name } : {}),
      decks,
      booth,
      expiresAt: iso(inv.expires_at),
    };
  }
  /** What a link or QR code invites to; 404 for one that was used, withdrawn, ran out or never was. */
  invitation(secret: string, now = Date.now()): InvitationInfo {
    const inv = this.invitationOf(secret, now);
    if (!inv) throw gone();
    return this.infoOf(inv);
  }

  invite(req: z.output<typeof InvitationReq>, by: Who | undefined, now = Date.now()): InvitationMade {
    const email = req.email?.trim();
    if (req.kind === 'address' && !(email && ADDRESS.test(email)))
      throw badRequest('Enter the address of their Google account, such as name@example.org', 'bad_address');
    if (req.kind !== 'address' && email)
      throw badRequest('A link or QR code is for whoever opens it: leave the address out', 'invalid');
    if (!req.person && !req.decks && req.booth === 'none' && !req.admin)
      throw badRequest('Choose what this person may open', 'opens_nothing');
    return this.tx(() => {
      const person = req.person ? this.need(req.person) : undefined;
      const teams = person ? [] : this.teamsThatExist(req.teams);
      if (email) {
        const k = emailKey(email);
        const has = (
          this.db
            .prepare(`SELECT u.id, u.name, i.email FROM identities i JOIN users u ON u.id = i.user_id`)
            .all() as { id: string; name: string; email: string }[]
        ).find((i) => emailKey(i.email) === k);
        if (has)
          throw new HttpError(409, 'known_address', `${has.name} already signs in with this address`, {
            person: has.id,
          });
        // One invitation for each address: the newest says what it opens.
        this.db.prepare(`DELETE FROM invitations WHERE email_key = ? AND used_at IS NULL`).run(k);
      }
      // Used and old ones have nothing left to say; the access log has it.
      this.db
        .prepare(`DELETE FROM invitations WHERE expires_at < ? OR used_at < ?`)
        .run(now - 30 * DAY, now - 30 * DAY);
      const id = newId();
      const secret = req.kind === 'address' ? undefined : newSecret();
      this.db
        .prepare(
          `INSERT INTO invitations (id, kind, email, email_key, secret_hash, decks, booth, admin, teams, created_by,
             created_at, expires_at, person) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          req.kind,
          email ?? null,
          email ? emailKey(email) : null,
          secret ? sha256(secret) : null,
          req.decks ? 1 : 0,
          req.booth,
          req.admin ? 1 : 0,
          JSON.stringify(teams),
          by?.id ?? null,
          now,
          now + INVITATION_MS[req.kind],
          person?.id ?? null,
        );
      return { ...this.invitations(now).find((i) => i.id === id)!, ...(secret ? { secret } : {}) };
    });
  }

  /** Those that can still be used, newest first. */
  invitations(now = Date.now()): InvitationRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM invitations WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, rowid DESC`,
      )
      .all(now) as InvitationDb[];
    return rows.map((i) => {
      const p = i.person ? this.user(i.person) : undefined;
      const by = i.created_by ? this.user(i.created_by)?.name : undefined;
      return {
        id: i.id,
        kind: i.kind,
        ...(i.email ? { email: i.email } : {}),
        ...this.accessOf(p ?? i),
        teams: this.knownTeams(list(i.teams)),
        ...(p ? { person: { id: p.id, name: p.name } } : {}),
        ...(by ? { by } : {}),
        createdAt: iso(i.created_at),
        expiresAt: iso(i.expires_at),
      };
    });
  }
  /** Withdraws one, and any "Join as …?" that waits on it. Returns what it was, for the log. */
  withdraw(id: string, now = Date.now()): InvitationRow {
    return this.tx(() => {
      const inv = this.invitations(now).find((i) => i.id === id);
      if (!inv) throw notFound('Invitation not found');
      this.dropInvitations([id]);
      return inv;
    });
  }
  private dropInvitations(ids: string[]): void {
    for (const id of ids) {
      this.db.prepare(`DELETE FROM pending_joins WHERE invitation_id = ?`).run(id);
      this.db.prepare(`DELETE FROM invitations WHERE id = ?`).run(id);
    }
  }

  /** Ends the unused invitations for these addresses, and says which could still be used. */
  private dropInvitationsFor(emails: string[], now = Date.now()): InvitationRow[] {
    const keys = new Set(emails.map(emailKey));
    const rows = (
      this.db
        .prepare(`SELECT id, email_key AS k FROM invitations WHERE email_key IS NOT NULL AND used_at IS NULL`)
        .all() as { id: string; k: string }[]
    ).filter((r) => keys.has(r.k));
    if (!rows.length) return [];
    const open = this.invitations(now).filter((i) => rows.some((r) => r.id === i.id));
    this.dropInvitations(rows.map((r) => r.id));
    return open;
  }

  // ---- "Join as …?" ----
  private pending(token: string | undefined, now: number): { p: PendingDb; inv: InvitationDb } | undefined {
    if (!token) return undefined;
    const p = this.db
      .prepare(`SELECT * FROM pending_joins WHERE id = ? AND expires_at > ?`)
      .get(sha256(token), now) as PendingDb | undefined;
    // The invitation may run out while it is asked, but not be used or withdrawn.
    const inv =
      p &&
      (this.db.prepare(`SELECT * FROM invitations WHERE id = ? AND used_at IS NULL`).get(p.invitation_id) as
        | InvitationDb
        | undefined);
    return p && inv ? { p, inv } : undefined;
  }
  joinInfo(token: string | undefined, now = Date.now()): JoinInfo {
    const w = this.pending(token, now);
    if (!w) throw gone();
    return { ...this.infoOf(w.inv), email: w.p.email, name: w.p.name };
  }
  join(token: string | undefined, now = Date.now()): Entered & SigninFor {
    return this.tx(() => {
      const w = this.pending(token, now);
      if (!w) throw gone();
      const a: GoogleAccount = { sub: w.p.sub, email: w.p.email, name: w.p.name };
      const to: SigninFor = {
        app: w.p.app === 'booth' ? 'booth' : 'decks',
        cap: w.p.cap === 'full' ? 'full' : readCap(w.p.cap),
        keep: !!w.p.keep,
      };
      const pinned = this.pinned(a.email);
      // Two tabs, or invited by address meanwhile: they are here already, and the invitation is left for another.
      const known = this.bySub(a.sub);
      const user = known ?? this.useInvitation(w.inv, a, now);
      if (!user) throw gone();
      const own = known ? {} : this.addIdentity(user.id, a, now);
      this.db.prepare(`DELETE FROM pending_joins WHERE id = ?`).run(sha256(token!));
      return {
        ...this.letIn(user, a, pinned, to.app, known || own.added ? 'sign_in' : 'join', now),
        ...own,
        ...to,
      };
    });
  }

  // ---- one-time links (§8.1): made on the hub's own computer only ----
  /** The person an address belongs to, or the one ORDO_ADMIN_EMAILS names, who is made if new. */
  forLink(address: string, now = Date.now()): { person: Who; access: PersonAccess; changed: boolean } {
    return this.tx(() => {
      const k = emailKey(address);
      const pinned = this.pinned(address);
      const ids = (
        this.db.prepare(`SELECT user_id AS id, email FROM identities`).all() as {
          id: string;
          email: string;
        }[]
      )
        .filter((i) => emailKey(i.email) === k)
        .map((i) => i.id);
      const all = this.db.prepare(`SELECT * FROM users ORDER BY last_seen DESC`).all() as UserRow[];
      const mine = all.filter((u) => ids.includes(u.id) || emailKey(u.email) === k);
      let u = mine.find((m) => m.state === 'active') ?? mine[0];
      if (!u && !pinned)
        throw new Error(
          `Nobody here has the address ${address}. Invite them in People, or name them in ORDO_ADMIN_EMAILS.`,
        );
      let changed = !u;
      u ??= this.create(
        { name: address.split('@')[0]!, email: address, decks: true, booth: 'run', admin: true },
        now,
      );
      if (pinned && (!u.admin || u.state !== 'active')) {
        changed = true;
        this.db.prepare(`UPDATE users SET admin = 1, state = 'active' WHERE id = ?`).run(u.id);
        u = this.need(u.id);
      }
      if (u.state !== 'active')
        throw new Error(`${u.name} is suspended. An admin can let them in again in People.`);
      const access = this.accessOf(u);
      if (!access.decks && access.booth === 'none') throw new Error(`${u.name} may not open anything yet.`);
      return { person: { id: u.id, name: u.name }, access, changed };
    });
  }
  makeLink(user: string, now = Date.now()): { secret: string; expiresAt: number } {
    const secret = newSecret();
    this.db.prepare(`DELETE FROM signin_links WHERE expires_at < ?`).run(now);
    this.db
      .prepare(`INSERT INTO signin_links (id, user_id, expires_at) VALUES (?, ?, ?)`)
      .run(sha256(secret), user, now + SIGNIN_LINK_MS);
    return { secret, expiresAt: now + SIGNIN_LINK_MS };
  }
  /** Uses a link up. A person who may not open this app keeps it for the other one. */
  useLink(secret: string, app: OrdoApp, now = Date.now()): Entered {
    const id = sha256(secret);
    // Looked at before the write lock is asked for: a wrong one never takes it.
    if (!this.db.prepare(`SELECT 1 FROM signin_links WHERE id = ?`).get(id)) throw gone();
    return this.tx(() => {
      const l = this.db
        .prepare(`SELECT user_id FROM signin_links WHERE id = ? AND expires_at > ?`)
        .get(id, now) as { user_id: string } | undefined;
      const u = l && this.user(l.user_id);
      if (u?.state !== 'active') throw gone();
      const closed = this.closed(u, app);
      if (!closed.closed) {
        this.db.prepare(`DELETE FROM signin_links WHERE id = ?`).run(id);
        this.db.prepare(`UPDATE users SET last_seen = ? WHERE id = ?`).run(now, u.id);
      }
      return { person: { id: u.id, name: u.name }, how: 'signin_link', ...closed };
    });
  }

  // ---- changing people ----
  /** `by`: the admin who does it, named to somebody who comes into a team by it. */
  update(id: string, patch: PersonPatch, by?: string): PersonChanged {
    return this.tx(() => {
      const u = this.need(id);
      const was = this.accessOf(u);
      const next: PersonAccess = {
        // An admin always has Decks, and keeps it without being one if it was so before.
        decks: patch.decks ?? !!u.decks,
        booth: patch.booth ?? was.booth,
        admin: patch.admin ?? was.admin,
      };
      const state = patch.state ?? u.state;
      const name = patch.name === undefined ? u.name : plainName(patch.name);
      if (!name) throw badRequest('Enter a name', 'invalid');
      if (u.admin && u.state === 'active' && !(next.admin && state === 'active') && this.admins() < 2)
        throw lastAdmin();
      this.db
        .prepare(
          `UPDATE users SET name = ?, named = ?, decks = ?, booth = ?, admin = ?, state = ? WHERE id = ?`,
        )
        .run(
          name,
          name !== u.name || u.named ? 1 : 0,
          next.decks ? 1 : 0,
          next.booth,
          next.admin ? 1 : 0,
          state,
          id,
        );
      const old = this.teamsOf(id);
      this.outOfTeams(this.teamsThatExist(patch.leaves ?? []), [id]);
      this.intoTeams(this.teamsThatExist(patch.joins ?? []), [id], by);
      const now = this.teamsOf(id);
      const teams = now.length !== old.length || now.some((t) => !old.includes(t));
      const ended = state !== 'active' && u.state === 'active';
      if (ended) this.shut(id);
      // Links an admin made to let people in do not outlive their being one.
      if (u.admin && !(next.admin && state === 'active')) this.dropInvitationsBy(id);
      const is: PersonAccess = { ...next, decks: next.decks || next.admin };
      const opens = JSON.stringify(is) !== JSON.stringify(was);
      const renamed = name !== u.name;
      const about = [
        opens && accessWords(is),
        state !== u.state && (state === 'active' ? 'active again' : 'suspended'),
        teams && 'teams changed',
        renamed && `renamed from ${u.name}`,
      ].filter(Boolean);
      return {
        person: { id, name },
        about: about.length ? `${name}: ${about.join('; ')}` : '',
        reload: opens || teams || renamed || state !== u.state,
        ended,
        out: state !== 'active' || (!is.decks && is.booth === 'none'),
        renamed,
      };
    });
  }

  /**
   * Takes one Google account away from someone who has another. A session does not say which account opened it, so all of
   * theirs end, but for `keep`: the one of whoever does this to themselves. `sessions`: those that ended.
   */
  removeAccount(
    user: string,
    account: string,
    keep?: string,
  ): { person: Who; email: string; sessions: string[] } {
    return this.tx(() => {
      const u = this.need(user);
      const all = this.identities(user);
      const one = all.find((i) => accountId(i.sub) === account);
      if (!one) throw notFound('This account is no longer theirs.');
      const [first] = all.filter((i) => i !== one);
      if (!first)
        throw new HttpError(
          409,
          'last_account',
          `${u.name} has no other Google account. Add another one first, or suspend or remove them.`,
        );
      this.db.prepare(`DELETE FROM identities WHERE sub = ?`).run(one.sub);
      this.db.prepare(`DELETE FROM pending_joins WHERE sub = ?`).run(one.sub);
      this.dropInvitationsFor([one.email]);
      this.db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(first.email, user);
      return {
        person: { id: user, name: u.name },
        email: one.email,
        sessions: this.endSessions(user, { keep }),
      };
    });
  }

  /** Every way in someone has now: sessions, one-time links, a join on its way, an invitation for them or their address. */
  private shut(id: string): void {
    this.dropInvitationsFor(
      (
        this.db
          .prepare(
            `SELECT email FROM identities WHERE user_id = ? UNION SELECT email FROM users WHERE id = ?`,
          )
          .all(id, id) as { email: string }[]
      ).map((r) => r.email),
    );
    this.db.prepare(`DELETE FROM user_sessions WHERE user_id = ?`).run(id);
    this.db.prepare(`DELETE FROM signin_links WHERE user_id = ?`).run(id);
    this.db
      .prepare(`DELETE FROM pending_joins WHERE sub IN (SELECT sub FROM identities WHERE user_id = ?)`)
      .run(id);
    this.dropInvitations(
      (
        this.db.prepare(`SELECT id FROM invitations WHERE person = ? AND used_at IS NULL`).all(id) as {
          id: string;
        }[]
      ).map((r) => r.id),
    );
  }
  private dropInvitationsBy(id: string): void {
    this.dropInvitations(
      (
        this.db.prepare(`SELECT id FROM invitations WHERE created_by = ? AND used_at IS NULL`).all(id) as {
          id: string;
        }[]
      ).map((r) => r.id),
    );
  }

  /** Removes someone who owns nothing any more. */
  remove(id: string): Who {
    return this.tx(() => {
      const u = this.need(id);
      if (u.admin && u.state === 'active' && this.admins() < 2) throw lastAdmin();
      const own = this.access?.owned().get(id);
      if (own)
        throw new HttpError(
          409,
          'has_files',
          `${u.name} still has decks, folders, or images. Hand them over to someone else first.`,
          own,
        );
      this.access?.dropPerson(id);
      this.shut(id);
      this.dropInvitationsBy(id);
      this.db.prepare(`DELETE FROM identities WHERE user_id = ?`).run(id);
      this.db.prepare(`DELETE FROM team_members WHERE user_id = ?`).run(id);
      this.db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
      return { id, name: u.name };
    });
  }

  // ---- teams (§4.3) ----
  private teamsOf(user: string): string[] {
    return (
      this.db.prepare(`SELECT team_id AS id FROM team_members WHERE user_id = ?`).all(user) as {
        id: string;
      }[]
    ).map((r) => r.id);
  }
  private knownTeams(ids: string[]): string[] {
    const has = this.db.prepare(`SELECT 1 FROM teams WHERE id = ?`);
    return [...new Set(ids)].filter((t) => has.get(t));
  }
  private teamsThatExist(ids: string[]): string[] {
    const known = this.knownTeams(ids);
    if (known.length !== new Set(ids).size)
      throw badRequest('One of these teams no longer exists.', 'unknown_team');
    return known;
  }
  private peopleThatExist(ids: string[]): string[] {
    if (ids.some((u) => !this.user(u)))
      throw badRequest('One of these people no longer exists.', 'unknown_person');
    return ids;
  }
  /**
   * These people come into these teams; who is in one already stays in it as they are. `by`: who put them there, for them to
   * be told; not for whoever does it to themselves, nor for an invitation, which said it before they came.
   */
  private intoTeams(teams: string[], users: string[], by?: string): void {
    const ins = this.db.prepare(`INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)`);
    const tell = this.db.prepare(
      `INSERT INTO team_roles (team_id, user_id, news, news_by) VALUES (?, ?, 'added', ?)`,
    );
    for (const t of teams)
      for (const u of users) if (ins.run(t, u).changes && by && by !== u) tell.run(t, u, by);
  }
  /** They go out of them; who is not in one is no error. */
  private outOfTeams(teams: string[], users: string[]): void {
    const del = this.db.prepare(`DELETE FROM team_members WHERE team_id = ? AND user_id = ?`);
    for (const t of teams) for (const u of users) del.run(t, u);
  }
  /** Those who can act as its manager now: a suspended one cannot, nor one without Decks. */
  private acting(team: string): string[] {
    return (
      this.db
        .prepare(
          `SELECT u.id AS id FROM team_roles m JOIN users u ON u.id = m.user_id
            WHERE m.team_id = ? AND m.manager = 1 AND ${ACTS}`,
        )
        .all(team) as { id: string }[]
    ).map((r) => r.id);
  }

  /** Every team by name. Who is in it only for an admin and for its own people. */
  teams(who: { id?: string; admin: boolean }): TeamRow[] {
    const mine = new Set(who.id ? this.teamsOf(who.id) : []);
    return teamRows(this.db).map((t) =>
      who.admin || mine.has(t.id) ? { ...t, members: teamMembers(this.db, t.id) } : t,
    );
  }
  /** Who has Booth, by name. */
  booth(): BoothPeople['members'] {
    return (
      this.db
        .prepare(
          `SELECT id, name, booth, admin FROM users WHERE state = 'active' AND booth <> 'none' ORDER BY name COLLATE NOCASE, id`,
        )
        .all() as { id: string; name: string; booth: 'view' | 'prepare' | 'run'; admin: number }[]
    ).map((u) => ({ id: u.id, name: u.name, can: u.booth, ...(u.admin ? { admin: true as const } : {}) }));
  }
  private team(id: string): TeamRow {
    const t = teamRows(this.db, id)[0];
    if (!t) throw notFound('Team not found');
    return { ...t, members: teamMembers(this.db, id) };
  }
  private teamName(raw: string, but?: string): string {
    const name = plainName(raw);
    if (!name) throw badRequest('Enter a name', 'invalid');
    const same = teamRows(this.db).find((t) => t.id !== but && t.name.toLowerCase() === name.toLowerCase());
    if (same)
      throw new HttpError(
        409,
        'team_exists',
        `There is already a team called ${same.name}. ${
          same.managers.length
            ? `${same.managers.join(' and ')} can add people to it.`
            : 'An admin can add people to it.'
        }`,
      );
    return name;
  }
  /** Whether they manage it, or are an admin: nobody else changes a team. */
  private mustManage(by: TeamActor, team: string): void {
    if (!by.admin && !this.acting(team).includes(by.id))
      throw new HttpError(
        403,
        ACCOUNT_CODES.notManager,
        'Only the managers of this team and admins can change it.',
      );
  }
  /** Whom somebody may put into a team: an admin anyone, others whom the Share window offers them too. */
  private mayAdd(by: TeamActor, ids: string[], there: readonly string[]): string[] {
    this.peopleThatExist(ids);
    const can = (u: UserRow) => u.state === 'active' && (!!u.decks || !!u.admin);
    if (!by.admin && ids.some((id) => !there.includes(id) && !can(this.need(id))))
      throw badRequest('One of these people is not here any more', 'unknown_person');
    return ids;
  }
  /** `reload`: the people whose teams changed. */
  makeTeam(req: TeamReq, by: TeamActor, now = Date.now()): { team: TeamRow; reload: string[] } {
    return this.tx(() => {
      const id = newId();
      const name = this.teamName(req.name);
      this.db.prepare(`INSERT INTO teams (id, name, created_at) VALUES (?, ?, ?)`).run(id, name, now);
      this.intoTeams([id], [by.id, ...this.mayAdd(by, req.members ?? [], [])], by.id);
      this.setManager(id, [by.id], true);
      const team = this.team(id);
      return { team, reload: team.members!.map((m) => m.id) };
    });
  }
  private setManager(team: string, users: readonly string[], on: boolean, by?: string): void {
    const set = this.db.prepare(
      `INSERT INTO team_roles (team_id, user_id, manager, news, news_by)
         SELECT team_id, user_id, @on, @news, @by FROM team_members WHERE team_id = @team AND user_id = @user
       ON CONFLICT (team_id, user_id) DO UPDATE SET manager = @on, news = @news, news_by = @by WHERE manager <> @on`,
    );
    for (const u of users) {
      const tell = on && by && by !== u;
      set.run({ team, user: u, on: on ? 1 : 0, news: tell ? 'manager' : null, by: tell ? by : null });
    }
  }
  /** `about`: what the access log says of it; empty when all of it was so already. */
  changeTeam(
    id: string,
    patch: TeamPatch,
    by: TeamActor,
  ): { team: TeamRow; reload: string[]; about: string } {
    return this.tx(() => {
      const t = this.team(id);
      this.mustManage(by, id);
      const was = new Map(t.members!.map((m) => [m.id, m]));
      const name = patch.name === undefined ? t.name : this.teamName(patch.name, id);
      const promote = this.mayAdd(by, patch.promote ?? [], [...was.keys()]);
      const add = [...this.mayAdd(by, patch.add ?? [], [...was.keys()]), ...promote];
      const remove = this.peopleThatExist(patch.remove ?? []).filter((u) => !add.includes(u));
      const demote = this.peopleThatExist(patch.demote ?? []).filter((u) => !promote.includes(u));
      if (!by.admin && [...remove, ...demote].some((u) => u !== by.id && was.get(u)?.manager))
        throw new HttpError(
          403,
          'forbidden',
          'Only an admin can take a team from another manager. They can step down themselves.',
        );
      this.db.prepare(`UPDATE teams SET name = ? WHERE id = ?`).run(name, id);
      this.outOfTeams([id], remove);
      this.intoTeams([id], add, by.id);
      this.setManager(id, demote, false);
      this.setManager(id, promote, true, by.id);
      if (!by.admin) this.keepsManager(id);
      const team = this.team(id);
      const is = new Map(team.members!.map((m) => [m.id, m]));
      const all = new Map([...was, ...is]);
      const role = [...all.values()].filter((m) => !was.get(m.id)?.manager !== !is.get(m.id)?.manager);
      const moved = [...all.keys()].filter((u) => was.has(u) !== is.has(u));
      const roles = role
        .filter((m) => is.has(m.id))
        .map((m) => `${m.name} ${is.get(m.id)!.manager ? 'manages it now' : 'manages it no longer'}`);
      const changed = name !== t.name || moved.length > 0 || roles.length > 0;
      return {
        team,
        // Who joined or left, or got or lost the role; a new name is news to everyone in it.
        reload: name !== t.name ? [...all.keys()] : [...new Set([...moved, ...role.map((m) => m.id)])],
        about: changed ? [teamWords(team), ...roles].join('; ') : '',
      };
    });
  }
  /** A team that its people run is never left without one who can: thrown in the transaction that would. */
  private keepsManager(team: string): void {
    if (this.acting(team).length) return;
    throw new HttpError(
      409,
      ACCOUNT_CODES.lastManager,
      'You are the only manager of this team. Make someone else a manager first, or delete the team.',
    );
  }
  /** Somebody goes out of a team themselves. Its last manager does not, unless they are an admin. */
  leaveTeam(id: string, by: TeamActor): { team: TeamRow; reload: string[] } {
    return this.tx(() => {
      const t = this.team(id);
      const me = t.members!.find((m) => m.id === by.id);
      if (!me) return { team: t, reload: [] };
      this.outOfTeams([id], [by.id]);
      if (me.manager && !by.admin) this.keepsManager(id);
      return { team: this.team(id), reload: [by.id] };
    });
  }
  /** What they were told about a team (`MeTeam.news`) is read. */
  teamSeen(id: string, user: string): void {
    this.db
      .prepare(`UPDATE team_roles SET news = NULL, news_by = NULL WHERE team_id = ? AND user_id = ?`)
      .run(id, user);
  }
  mayRemoveTeam(id: string, by: TeamActor): void {
    this.team(id);
    this.mustManage(by, id);
  }
  removeTeam(id: string, by: TeamActor): { team: Who; reload: string[] } {
    return this.tx(() => {
      const team = this.team(id);
      this.mustManage(by, id);
      const reload = this.access?.dropTeam(id) ?? [];
      this.db.prepare(`DELETE FROM team_members WHERE team_id = ?`).run(id);
      this.db.prepare(`DELETE FROM teams WHERE id = ?`).run(id);
      return { team, reload };
    });
  }

  // ---- sessions (§3.3) ----
  /**
   * Told and asked by the start of its id: the whole one is written in no address and no log. One that is over stays in
   * the table for a while.
   */
  private sessionRows(user: string): SessionDb[] {
    return this.db
      .prepare(`SELECT * FROM user_sessions WHERE user_id = ? ORDER BY last_seen DESC`)
      .all(user) as SessionDb[];
  }
  sessions(user: string, here?: string, now = Date.now()): SessionRow[] {
    this.need(user);
    // One that a service keeps going past its end was used after it (`Auth.personSession`).
    const open = (s: SessionDb) =>
      s.expires_at > now || (s.last_seen > s.expires_at && now - s.last_seen < IN_USE_MS);
    return this.sessionRows(user)
      .filter(open)
      .map((s) => ({
        id: shortId(s.id),
        device: s.device,
        app: s.app === 'booth' ? 'booth' : 'decks',
        signedIn: iso(s.created_at),
        lastSeen: iso(s.last_seen),
        until: iso(s.expires_at),
        ...(s.id === here ? { here: true as const } : {}),
      }));
  }
  /** Ends one session of this person, or all but `keep`, those past their end too; returns their full ids, for the sockets. */
  endSessions(user: string, o: { id?: string; keep?: string } = {}): string[] {
    return this.tx(() => {
      this.need(user);
      const ids = this.sessionRows(user)
        .map((s) => s.id)
        .filter((id) => (o.id === undefined || shortId(id) === o.id) && id !== o.keep);
      if (o.id !== undefined && !ids.length) throw notFound('This session has ended already');
      for (const id of ids) this.db.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(id);
      return ids;
    });
  }

  // ---- the access log ----
  log(before: number | undefined, limit = LOG_PAGE): AccessLogRow[] {
    const rows = this.db
      .prepare(`SELECT * FROM access_log WHERE id < ? ORDER BY id DESC LIMIT ?`)
      .all(before ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(1, limit), 500)) as {
      id: number;
      at: number;
      who_name: string | null;
      what: string;
      about: string | null;
      ip: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      at: iso(r.at),
      ...(r.who_name ? { who: r.who_name } : {}),
      what: r.what,
      ...(r.about ? { about: r.about } : {}),
      ...(r.ip ? { ip: r.ip } : {}),
    }));
  }
  /** Anyone with a Google account can be refused as often as they like: the log is not endless. */
  pruneLog(): void {
    this.db.prepare(`DELETE FROM access_log WHERE id <= (SELECT MAX(id) FROM access_log) - ?`).run(LOG_KEPT);
  }
}

const shortId = (id: string) => id.slice(0, 16);
/** Google's id for an account stays in the hub. */
const accountId = (sub: string) => sha256(sub).slice(0, 16);
