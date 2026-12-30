/**
 * The booth computer and its PIN (design/34 §5): which browser is a booth computer, where the operate PIN counts, and
 * signing in with a PIN. The live process serves the sign-in (registered by `registerLiveApi`), so a locked booth opens
 * while the library process is away; everything here reads and writes ordo.db through `Auth.db`, whichever process it is
 * in. Without accounts there are no booth computers and both PINs count everywhere, as before.
 */
import { finished } from 'node:stream';
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES,
  API_PREFIX,
  type BoothPinRules,
  COOKIE_BOOTH,
  COOKIE_SESSION,
  type MeBoothComputer,
  SessionCap,
} from '@ordo/protocol';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AccessLogEntry, logAccess } from './accesslog.ts';
import { type Auth, DEVICE_COOKIE, type LowerCap, type SetCookie } from './auth.ts';
import type { HubConfig } from './config.ts';
import { cookieName, sessionNames } from './cookies.ts';
import type { DB } from './db.ts';
import { HttpError } from './errors.ts';
import { fromChurchNetwork } from './net.ts';
import type { routeFn } from './routeKit.ts';
import { validate } from './validate.ts';
import { sha256 } from './secrets.ts';

/** The body of a request anyone may send without a PIN: read before the hub knows who asks. */
export const OPEN_BODY_LIMIT = 32 * 1024;
/** `cap`: the cap a device asks for (design/28 §3.2); 'full' or absent is a sign-in as before. */
const PinBody = z
  .object({ pin: z.string().max(64), remember: z.boolean().optional(), cap: SessionCap.optional() })
  .strict();
const BoothBody = z.object({ cap: SessionCap.optional() }).strict();

// ---- which computer, and where the PIN counts ----
/** `_auth.pinRules`: where the operate PIN counts. */
export const PIN_RULES = '_auth.pinRules';
/** Until an admin says otherwise: everywhere, as before accounts. */
const FIRST_RULES: BoothPinRules = { anywhere: true, churchNetwork: true };
export const pinRules = (auth: Auth): BoothPinRules => ({
  ...FIRST_RULES,
  ...auth.stored<Partial<BoothPinRules>>(PIN_RULES),
});

export type BoothRow = {
  id: string;
  name: string;
  pin: number;
  lock_after_min: number;
  created_by: string | null;
  created_at: number;
  last_seen: number | null;
};
/** The booth computer a browser is, by its key. */
export function boothByKey(db: DB, key: string | undefined): BoothRow | undefined {
  if (!key || key.length > 200) return undefined;
  return db.prepare(`SELECT * FROM booth_computers WHERE key_hash = ?`).get(sha256(key)) as
    | BoothRow
    | undefined;
}
export const meBooth = (b: BoothRow): MeBoothComputer => ({
  id: b.id,
  name: b.name,
  pin: b.pin !== 0,
  lockAfterMin: b.lock_after_min,
});

/**
 * Where a request comes from, and whether the operate PIN counts there: **the one place that decides it**, for the
 * sign-in, for `/auth/me` and for what Settings shows. Throws when the database cannot be read.
 */
export function whereFrom(
  auth: Auth,
  cfg: HubConfig,
  req: FastifyRequest,
): { booth?: BoothRow; churchNetwork: boolean; pinCounts: boolean } {
  // `req.ip` is the client as the trusted proxies tell it, never what a header claims.
  const churchNetwork = fromChurchNetwork(req.ip, cfg.trustedProxies);
  if (!cfg.accounts.on) return { churchNetwork, pinCounts: true };
  const booth = boothByKey(auth.db, boothKey(req));
  const rules = pinRules(auth);
  return {
    booth,
    churchNetwork,
    pinCounts: rules.anywhere || !!booth || (rules.churchNetwork && churchNetwork),
  };
}

// ---- cookies ----
/** The longest a browser keeps a cookie; renewed as the computer is used. */
export const BOOTH_COOKIE_DAYS = 400;
/** The hub's cookies: this host only, never read by a script, and never sent with another site's request but a link. */
export const cookieOpts = (req: FastifyRequest, maxAgeS: number) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: req.protocol === 'https',
  maxAge: maxAgeS,
});
/**
 * The cookie of someone without a sign-in: the secret of one link, drop-off, room computer or TV, and sent only to that
 * one's own `path` of the API. Stricter than the hub's others: no link on another site takes it along. It ends with what
 * it opens (`leftMs`); the hub checks the secret with each request, so an end that comes sooner counts at once.
 */
export function setGuestCookie(
  req: FastifyRequest,
  reply: FastifyReply,
  name: string,
  secret: string,
  o: { path: string; leftMs: number },
): void {
  reply.setCookie(name, secret, {
    ...cookieOpts(req, Math.max(1, Math.floor(o.leftMs / 1000))),
    sameSite: 'strict',
    path: API_PREFIX + o.path,
  });
}
export function setCookies(req: FastifyRequest, reply: FastifyReply, cookies: SetCookie[]): void {
  const https = req.protocol === 'https';
  for (const c of cookies) {
    const name = c.name === COOKIE_BOOTH ? cookieName(c.name, https) : c.name;
    reply.setCookie(name, c.value, cookieOpts(req, c.maxAgeS));
    // The PIN's session takes the place of the person who was signed in here.
    const person = cookieName(COOKIE_SESSION, true);
    if (c.name === COOKIE_SESSION && req.cookies[person]) reply.setCookie(person, '', cookieOpts(req, 0));
  }
}
/** The browser forgets its session, a person's or a PIN's. */
export function forgetSession(req: FastifyRequest, reply: FastifyReply): void {
  // Always the old name, as before; the other with everything a browser asks of it, or it would stay.
  reply.clearCookie(COOKIE_SESSION, { path: '/' });
  const person = cookieName(COOKIE_SESSION, true);
  if (req.cookies[person]) reply.setCookie(person, '', cookieOpts(req, 0));
}
/** The key of the booth computer a browser is. */
export const boothKey = (req: FastifyRequest): string | undefined =>
  req.cookies[cookieName(COOKIE_BOOTH, req.protocol === 'https')];
export const boothCookie = (key: string): SetCookie => ({
  name: COOKIE_BOOTH,
  value: key,
  maxAgeS: key ? BOOTH_COOKIE_DAYS * 86400 : 0,
});

const SEEN_MS = 3600_000;
const RENEW_MS = 86400_000;
/** A booth computer is in use: noted at most once an hour, and its cookie renewed at most once a day. */
export function seenBooth(
  auth: Auth,
  req: FastifyRequest,
  reply: FastifyReply,
  b: BoothRow,
  now = Date.now(),
): void {
  const last = b.last_seen ?? 0;
  if (now - last < SEEN_MS) return;
  auth.later(() => {
    auth.db.prepare(`UPDATE booth_computers SET last_seen = ? WHERE id = ?`).run(now, b.id);
  });
  const day = (t: number) => Math.floor(t / RENEW_MS);
  if (day(now) !== day(last)) setCookies(req, reply, [boothCookie(boothKey(req)!)]);
}

/** A row in the access log that nobody waits for: written after the answer, and lost rather than in anyone's way. */
export function logLater(auth: Auth, cfg: HubConfig, e: AccessLogEntry): void {
  if (cfg.accounts.on) setImmediate(() => auth.later(() => logAccess(auth.db, e)));
}

/** Refuses what only a hub with accounts has. */
export function needAccounts(cfg: HubConfig): void {
  if (!cfg.accounts.on)
    throw new HttpError(404, ACCOUNT_CODES.accountsOff, 'This hub has no accounts, only PINs.');
}

// ---- signing in with a PIN ----
const wrongPin = () => new HttpError(401, 'wrong_pin', 'Wrong PIN');
const lower = (cap: SessionCap | undefined): LowerCap | undefined =>
  cap && cap !== 'full' ? cap : undefined;

/**
 * POST /auth/pin, /auth/booth and /auth/logout. In the live process their writes meet the library process's lock: each
 * waits for its turn without holding up the service (`Auth.soon`).
 */
export function registerSignIn(
  route: ReturnType<typeof routeFn>,
  { cfg, auth }: { cfg: HubConfig; auth: Auth },
): void {
  const by = (sessionId: string, booth?: BoothRow): AccessLogEntry['by'] => ({
    kind: 'session',
    role: 'edit',
    cap: 'full',
    sessionId,
    ...(booth ? { booth } : {}),
  });

  route(
    'POST',
    '/auth/pin',
    'public',
    'view',
    'none',
    async (req, reply) => {
      const setup = () => {
        const pins = auth.storedPins();
        if (!pins) throw new HttpError(409, 'setup_required', 'Set the PINs first.');
        return pins;
      };
      // What needs no writing first: whoever is locked out, or did not send a PIN, waits for nothing and counts nothing.
      const b = await auth.soon(
        () => {
          setup();
          auth.checkRate(req.ip, undefined, whereFrom(auth, cfg, req).booth?.id);
          return validate(PinBody, req.body);
        },
        { read: true },
      );
      // Counted as a failure before the PIN is verified, in the step that checks the buckets (Auth.beginAttempt): a
      // burst of concurrent guesses gets at most the bucket's 5 verified. No row, no verifying.
      const { attempt, pins, counts } = await auth.soon(() => {
        const { booth, pinCounts } = whereFrom(auth, cfg, req);
        return {
          pins: setup(),
          attempt: auth.beginAttempt(req.ip, undefined, booth?.id),
          counts: pinCounts,
        };
      });
      const role = await auth.matchPin(b.pin, { pins, operate: counts });
      const cap = lower(b.cap);
      const opened =
        role &&
        (await auth
          .soon(() => {
            // Read again beside the session it opens: the PIN, the rules or the booth computer may have changed since.
            const { booth, pinCounts } = whereFrom(auth, cfg, req);
            if (setup()[role] !== pins[role] || (role === 'operate' && !pinCounts)) return null;
            auth.settleAttempt(attempt, true);
            const s = auth.openSession(role, {
              ua: req.headers['user-agent'] ?? '',
              remember: b.remember === true,
              device: req.cookies[DEVICE_COOKIE],
              cap,
              booth: booth?.id,
            });
            return { ...s, booth };
          })
          .catch((e: unknown) => {
            // The PIN was right but nothing could be written: it must not count towards a lockout.
            auth.later(() => auth.cancelAttempt(attempt));
            throw e;
          }));
      if (!role || !opened) {
        // The row that counts is there; the rest (old rows, the log) is nobody's to wait for.
        auth.later(() => auth.settleAttempt(attempt, false));
        logLater(auth, cfg, { what: 'pin_refused', ip: req.ip });
        throw wrongPin();
      }
      setCookies(req, reply, opened.cookies);
      if (opened.booth) seenBooth(auth, req, reply, opened.booth);
      logLater(auth, cfg, {
        by: by(opened.sessionId, opened.booth),
        what: 'pin',
        about: `${role === 'operate' ? 'booth PIN' : 'edit PIN'}${cap ? ', on a phone' : ''}`,
        ip: req.ip,
      });
      return cap ? { role: 'edit', cap } : { role };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  // A booth computer in a locked room, whose PIN an admin switched off: its key is enough.
  route(
    'POST',
    ACCOUNT_ROUTES.booth,
    'public',
    'view',
    'none',
    async (req, reply) => {
      needAccounts(cfg);
      const cap = lower(validate(BoothBody, req.body ?? {}).cap);
      const openBooth = () => {
        const booth = boothByKey(auth.db, boothKey(req));
        if (booth?.pin === 0) return booth;
        throw new HttpError(401, 'pin_needed', 'This computer opens with the booth PIN.');
      };
      // Read first: a stranger's request never takes the write lock.
      await auth.soon(openBooth, { read: true });
      const opened = await auth.soon(() => {
        const booth = openBooth();
        // Twelve hours, as a remembered PIN: nobody is there to type anything when it ends.
        const s = auth.openSession('operate', {
          ua: req.headers['user-agent'] ?? '',
          remember: false,
          cap,
          booth: booth.id,
          long: true,
        });
        return { ...s, booth };
      });
      setCookies(req, reply, opened.cookies);
      seenBooth(auth, req, reply, opened.booth);
      logLater(auth, cfg, {
        by: by(opened.sessionId, opened.booth),
        what: 'booth_opened',
        about: 'without a PIN',
        ip: req.ip,
      });
      return cap ? { role: 'edit', cap } : { role: 'operate' };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  // Signing out, and "Lock now" on a booth computer: the session's cookie goes, the computer's key stays. Every tab of the
  // browser shares the session, so the sockets of all of them close now: a tab left open could still move the service. In
  // the process that answers here, which has the sockets, also while the library process is away.
  route(
    'POST',
    '/auth/logout',
    'public',
    'view',
    'none',
    async (req, reply) => {
      const tokens = sessionNames(req.cookies).map((n) => req.cookies[n]);
      const end = () => {
        for (const t of tokens) auth.endSession(t);
      };
      // Without accounts an ended session's sockets close when they are looked at next, as before.
      const closeSockets = () => {
        if (cfg.accounts.on) auth.signedOut(tokens);
      };
      // After the answer: the page that asked is leaving, and learns it from there and not from its own socket. Also when it
      // has left without waiting.
      const answered = new Promise<void>((done) => finished(reply.raw, () => done()));
      // A booth is locked whatever the library is doing: the browser forgets its session now, the hub as soon as it can.
      if (req.principal?.kind === 'session' || tokens.some((t) => auth.knows(t)))
        await auth.soon(end).catch(() =>
          auth.later(() => {
            end();
            // Until now the session could still open one.
            closeSockets();
          }),
        );
      void answered.then(closeSockets);
      forgetSession(req, reply);
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
}
