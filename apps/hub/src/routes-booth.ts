/**
 * Booth computers and where the booth PIN is accepted (design/32 §5). Library process; signing in on one is booth.ts.
 */
import { randomBytes } from 'node:crypto';
import { newId } from '@ordo/domain';
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES,
  BoothComputerPatch,
  BoothComputerReq,
  type BoothComputerRow,
  type BoothPinRes,
  BoothPinRules,
} from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { logAccess } from './accesslog.ts';
import { sha256 } from './auth.ts';
import {
  boothByKey,
  boothCookie,
  boothKey,
  type BoothRow,
  meBooth,
  needAccounts,
  PIN_RULES,
  pinRules,
  setCookies,
  whereFrom,
} from './booth.ts';
import { writeTx } from './db.ts';
import { forbidden, HttpError, locked, notFound } from './errors.ts';
import { googleReturnAddress, ROLE_HOST } from './net.ts';
import { type LibraryApiCtx, routeFn } from './routes.ts';
import { appFor } from './static.ts';
import { validate } from './validate.ts';

const LIST = `SELECT b.*, u.name AS by_name FROM booth_computers b LEFT JOIN users u ON u.id = b.created_by`;
type Listed = BoothRow & { by_name: string | null };
const rowOf = (b: Listed): BoothComputerRow => ({
  ...meBooth(b),
  createdAt: new Date(b.created_at).toISOString(),
  ...(b.last_seen ? { lastSeen: new Date(b.last_seen).toISOString() } : {}),
  ...(b.by_name ? { by: b.by_name } : {}),
  ...(b.created_by === null ? { byPin: true as const } : {}),
});

export function registerBoothRoutes(app: FastifyInstance, ctx: LibraryApiCtx): void {
  const { cfg, auth, lib } = ctx;
  const { db } = lib;
  const route = routeFn(app, { paced: true });
  const list = (id?: string) =>
    (id === undefined
      ? db.prepare(`${LIST} ORDER BY b.created_at, b.id`).all()
      : db.prepare(`${LIST} WHERE b.id = ?`).all(id)) as Listed[];
  const must = (req: FastifyRequest): Listed => {
    const b = list((req.params as { id: string }).id)[0];
    if (!b) throw notFound('This booth computer is not in the list any more');
    return b;
  };
  /** Whoever runs services, by account or PIN, and admins (who may have no Booth of their own). */
  const operates = (req: FastifyRequest) => {
    needAccounts(cfg);
    const p = req.principal;
    if (p?.kind !== 'session' || (p.role !== 'operate' && !p.person?.admin))
      throw forbidden('This needs the operate role');
    return p;
  };

  route('GET', ACCOUNT_ROUTES.boothComputers, 'decks', 'full', 'none', async (req) => {
    operates(req);
    return list().map(rowOf);
  });

  // "This is the booth computer": the browser that asks gets a key of its own.
  route('POST', ACCOUNT_ROUTES.boothComputers, 'decks', 'full', 'none', async (req, reply) => {
    const p = operates(req);
    const { name } = validate(BoothComputerReq, req.body);
    // Each host name has cookies of its own: a key given to Decks would never reach Booth.
    if (appFor(req.host, '/', cfg.domain).app === 'decks')
      throw new HttpError(409, ACCOUNT_CODES.otherHost, 'Open Booth on this computer and do it there.', {
        host: `${ROLE_HOST.booth}.${cfg.domain}`,
      });
    const now = Date.now();
    const had = boothKey(req);
    const { id, key } = writeTx(db, () => {
      // Asked again on the same computer: a new name for it, not a second entry.
      const known = boothByKey(db, had);
      const made = known
        ? { id: known.id, key: had! }
        : { id: newId(), key: randomBytes(32).toString('base64url') };
      if (known) db.prepare(`UPDATE booth_computers SET name = ? WHERE id = ?`).run(name, known.id);
      else
        db.prepare(
          `INSERT INTO booth_computers (id, name, key_hash, created_by, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(made.id, name, sha256(made.key), p.person?.id ?? null, now, now);
      // The PIN that asked is on a booth computer from now on, and ends with it.
      if (!p.person) auth.tieToBooth(p.sessionId, made.id);
      logAccess(db, { by: p, what: known ? 'booth_changed' : 'booth_added', about: name, ip: req.ip });
      return made;
    });
    setCookies(req, reply, [boothCookie(key)]);
    return reply.code(201).send(rowOf(list(id)[0]!));
  });

  route('PUT', `${ACCOUNT_ROUTES.boothComputers}/:id`, 'admin', 'full', 'none', async (req) => {
    needAccounts(cfg);
    const b = must(req);
    const patch = validate(BoothComputerPatch, req.body);
    const next = { ...meBooth(b), ...patch };
    const said = [
      next.name !== b.name && `now called ${next.name}`,
      next.pin !== (b.pin !== 0) && (next.pin ? 'opens with the PIN' : 'opens without a PIN'),
      next.lockAfterMin !== b.lock_after_min &&
        (next.lockAfterMin ? `locks after ${next.lockAfterMin} min` : 'locks only by hand'),
    ].filter(Boolean);
    if (said.length)
      db.transaction(() => {
        db.prepare(`UPDATE booth_computers SET name = ?, pin = ?, lock_after_min = ? WHERE id = ?`).run(
          next.name,
          next.pin ? 1 : 0,
          next.lockAfterMin,
          b.id,
        );
        const about = `${b.name}: ${said.join(', ')}`;
        logAccess(db, { by: req.principal, what: 'booth_changed', about, ip: req.ip });
      })();
    return rowOf(must(req));
  });

  /** Ends PIN sessions (in the caller's transaction) and says which, for their open sockets. */
  const endSessions = (ids: string[]): string[] => {
    for (const id of ids)
      for (const [t, col] of [
        ['sessions', 'id'],
        ['capped_sessions', 'id'],
        ['booth_sessions', 'session_id'],
      ])
        db.prepare(`DELETE FROM ${t} WHERE ${col} = ?`).run(id);
    return ids;
  };
  const tellEnded = (sessions: string[]) => {
    if (sessions.length) lib.accessChanged({ end: { sessions } });
  };

  // Retired: its key opens nothing any more, and what was opened on it ends now.
  route('DELETE', `${ACCOUNT_ROUTES.boothComputers}/:id`, 'admin', 'full', 'none', async (req, reply) => {
    needAccounts(cfg);
    const b = must(req);
    const here = boothByKey(db, boothKey(req))?.id === b.id;
    tellEnded(
      db.transaction(() => {
        db.prepare(`DELETE FROM booth_computers WHERE id = ?`).run(b.id);
        logAccess(db, { by: req.principal, what: 'booth_removed', about: b.name, ip: req.ip });
        const tied = db.prepare(`SELECT session_id AS id FROM booth_sessions WHERE booth_id = ?`).all(b.id);
        return endSessions((tied as { id: string }[]).map((r) => r.id));
      })(),
    );
    if (here) setCookies(req, reply, [boothCookie('')]);
    return reply.code(204).send();
  });

  // ---- where the booth PIN counts ----
  const pinAnswer = (req: FastifyRequest): BoothPinRes => ({
    ...pinRules(auth),
    seen: { address: req.ip, churchNetwork: whereFrom(auth, cfg, req).churchNetwork },
    booths: list().length,
    ...(cfg.accounts.google
      ? {
          google: {
            returnAddresses: [googleReturnAddress(cfg, 'booth'), googleReturnAddress(cfg, 'decks')],
          },
        }
      : {}),
  });
  route('GET', ACCOUNT_ROUTES.boothPin, 'admin', 'full', 'none', async (req) => {
    needAccounts(cfg);
    return pinAnswer(req);
  });
  route('PUT', ACCOUNT_ROUTES.boothPin, 'admin', 'full', 'none', async (req) => {
    needAccounts(cfg);
    const next = validate(BoothPinRules, req.body);
    const was = pinRules(auth);
    if (next.anywhere === was.anywhere && next.churchNetwork === was.churchNetwork) return pinAnswer(req);
    // What the PIN opened where it does not count any more ends too, or whoever knew it would stay in. That could be
    // the computer running the service, so not during one.
    const tighter = !next.anywhere && (was.anywhere || (was.churchNetwork && !next.churchNetwork));
    if (tighter && (!ctx.live.known() || ctx.live.mode() === 'live'))
      throw locked('A service is running. Change where the PIN works after it ends.');
    tellEnded(
      db.transaction(() => {
        lib.putInternal(PIN_RULES, next);
        const about = next.anywhere
          ? 'the booth PIN works everywhere'
          : `the booth PIN works on booth computers${next.churchNetwork ? ' and from the church network' : ' only'}`;
        logAccess(db, { by: req.principal, what: 'pin_rules', about, ip: req.ip });
        if (!tighter) return [];
        const loose = db
          .prepare(
            `SELECT id FROM (SELECT id FROM sessions WHERE role = 'operate'
               UNION ALL SELECT id FROM capped_sessions WHERE pin = 'operate')
             WHERE id NOT IN (SELECT session_id FROM booth_sessions)`,
          )
          .all() as { id: string }[];
        return endSessions(loose.map((r) => r.id));
      })(),
    );
    return pinAnswer(req);
  });
}
