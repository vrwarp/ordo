/**
 * The Fastify app every hub process serves HTTP with: Host allow-list, HTTPS upgrade behind the proxy,
 * security headers, principal resolution, per-route access check, request log and the JSON error shape.
 * One process (tests, ORDO_SINGLE_PROCESS) builds one app; the live and library processes build one each.
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import {
  ACCOUNT_CODES,
  API_PREFIX,
  HEADER_CLIENT,
  HEADER_PERSON,
  HEADER_TOKEN,
  NOBODY,
  type SessionCap,
} from '@ordo/protocol';
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerFactory,
  LogController,
} from 'fastify';
import type { Logger } from 'pino';
import { type AccessStore, type Need, type OwnedKind, type Viewer, viewerOf } from './access.ts';
import { type Access, type Auth, allowed, type Principal } from './auth.ts';
import { capRefusal } from './caps.ts';
import type { HubConfig } from './config.ts';
import { sessionToken } from './cookies.ts';
import { errorMessage, forbidden, HttpError, unauthorized } from './errors.ts';
import { redactUrl } from './log.ts';
import { hostAllowed, hostnameOf, ipInAny, normaliseIp, originAllowed } from './net.ts';
import { appFor, errorPage, securityHeaders } from './static.ts';
import { MAX_UPLOAD_BYTES } from './store.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: Access;
    /** The lowest session cap the route accepts (design/28 §3.2); every route declares one. */
    cap?: SessionCap;
    /** How it is kept from telling of an item the caller may not see (design/34 §6); every route declares one. */
    guard?: Guard;
  }
  interface FastifyRequest {
    principal: Principal | null;
    /** Who asks, for the access rule; `all` on a hub without accounts. */
    viewer: Viewer;
    /**
     * Asks again who this is and whether they may still do this, for a request that took its time: a body sent slowly, a
     * wait for the CPU pool. Throws as at the start. Costs nothing while nothing can have changed since it was last asked:
     * false then, and what the handler checked itself since still holds.
     */
    askAgain(): boolean;
    /** What `askAgain` compares: when it was last asked, and what the database had seen by then. */
    asked: { at: number; stamp: string | undefined } | null;
  }
}

/**
 * How a route is kept from telling of an item its caller may not see.
 *
 * - An object: the item the URL names is checked before the handler runs, here, by the one rule: 404 when the caller may
 *   not see it, 403 when they may but not enough.
 * - `filtered`: the handler asks the rule itself (a list, a body that names items, a file).
 * - `booth`: only things that are Booth's alone (playlists, the service), which the access level keeps to Booth.
 * - `link`: a deck link's own secret decides.
 * - `none`: the answer holds nothing about any deck, folder, media item or job.
 */
export type Guard = 'none' | 'filtered' | 'booth' | 'link' | { of: OwnedKind; need: Need; param?: string };

export type RouteInfo = { method: string; url: string; access: Access; cap: SessionCap; guard: Guard };

/** Header carrying the per-boot secret between the hub processes (set by the supervisor). */
export const HEADER_INTERNAL = 'x-ordo-internal';
/** On the library's answers to writes: the library sequence after the write (the proxy's barrier). */
export const HEADER_LIBRARY_SEQ = 'x-ordo-library-seq';

/**
 * Throws when a route does not declare its access role, its lowest cap or its guard (design/21 "Authorisation",
 * design/28 §3.2, design/34 §6): the process does not start with such a route (fail closed).
 */
export function checkRouteAccess(opts: {
  method: string | string[];
  url: string;
  config?: unknown;
}): RouteInfo {
  const config = opts.config as { access?: Access; cap?: SessionCap; guard?: Guard } | undefined;
  const method = String(opts.method);
  if (!config?.access) throw new Error(`Route ${method} ${opts.url} does not declare an access role`);
  if (!config.cap) throw new Error(`Route ${method} ${opts.url} does not declare a cap`);
  const { access, cap, guard } = config;
  if (!guard) throw new Error(`Route ${method} ${opts.url} does not declare a guard`);
  if (typeof guard === 'object' && !opts.url.includes(`:${guard.param ?? 'id'}`))
    throw new Error(`Route ${method} ${opts.url} guards a parameter it does not have`);
  if (guard === 'booth' && !['edit', 'operate', 'token', 'live'].includes(access))
    throw new Error(`Route ${method} ${opts.url} is Booth's, but its access lets others in`);
  return { method, url: opts.url, access, cap, guard };
}

/** What a write without the `x-ordo` header is told (design/28 §4): the page runs a bundle older than the hub. */
export const X_ORDO_REQUIRED = 'Reload ordo: this page is older than the hub.';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** An answer older than this is asked again even when nothing was written: a session ends by the clock alone. */
const ASKED_MS = 1000;

/**
 * Differs once anything was written to the database, by this connection or by the hub's other process. No counter that
 * a write to people, teams or shares could forget to raise. Undefined: it cannot be read just now (the live process,
 * while the library's file is not there).
 */
function stampOf(auth: Auth | undefined): string | undefined {
  try {
    if (!auth) return undefined;
    const own = auth.db.prepare('SELECT total_changes() AS n').get() as { n: number };
    return `${String(auth.db.pragma('data_version', { simple: true }))}:${own.n}`;
  } catch {
    return undefined;
  }
}

export function isLoopback(addr: string): boolean {
  const a = normaliseIp(addr);
  return a === '::1' || a.startsWith('127.');
}

export type HttpApp = {
  app: FastifyInstance;
  routes: RouteInfo[];
  /** The host the browser addressed (X-Forwarded-Host from a trusted proxy, else Host). */
  effectiveHost(req: IncomingMessage): string;
  hostOk(host: string): boolean;
  /** Client IP for raw requests (WebSocket upgrade): the right-most untrusted X-Forwarded-For hop. */
  clientIp(req: IncomingMessage): string;
  /** Is this peer a proxy whose X-Forwarded-* headers count? */
  trusted(addr: string): boolean;
};

export async function createHttpApp(opts: {
  cfg: HubConfig;
  log: Logger;
  auth: () => Auth | undefined;
  /**
   * The library process, and a live process behind the front door: requests come from a proxy of the hub on loopback,
   * carrying the internal secret. Loopback is then a trusted proxy (its X-Forwarded-* headers carry the real client), and a
   * request without the secret is refused, so nothing else on the host can talk to it.
   */
  behindLiveProxy?: { secret: string };
  serverFactory?: FastifyServerFactory;
  /**
   * `settings.phones.enabled` as this process caches it (design/24 "Feature flags are settings"). On, writes
   * from signed-in full sessions need the `x-ordo` header too (capped sessions always do). Default: off.
   */
  phonesEnabled?: () => boolean;
  /**
   * The records behind the access rule: the process that has the library checks the routes' object guards. The live
   * process has none, and does not start with a route that needs one.
   */
  access?: AccessStore;
}): Promise<HttpApp> {
  const { cfg, log } = opts;
  const behind = opts.behindLiveProxy;
  const trusted = (addr: string) =>
    (!!behind && isLoopback(addr)) || (cfg.trustedProxies.length > 0 && ipInAny(addr, cfg.trustedProxies));
  const effectiveHost = (req: IncomingMessage): string => {
    const peer = normaliseIp(req.socket.remoteAddress ?? '');
    const xfh = req.headers['x-forwarded-host'];
    const entries = (Array.isArray(xfh) ? xfh.join(',') : (xfh ?? '')).split(',').map((s) => s.trim());
    const forwarded = entries[entries.length - 1];
    return (forwarded && trusted(peer) ? forwarded : (req.headers.host ?? '')).toLowerCase();
  };
  const hostOk = (host: string) => hostAllowed(hostnameOf(host), cfg.domain, cfg.allowedHosts);
  const clientIp = (req: IncomingMessage): string => {
    const peer = normaliseIp(req.socket.remoteAddress ?? '');
    if (!trusted(peer)) return peer;
    const xff = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((s) => normaliseIp(s.trim()))
      .filter(Boolean);
    for (let i = xff.length - 1; i >= 0; i--) if (!trusted(xff[i]!)) return xff[i]!;
    return xff[0] ?? peer;
  };

  const app = Fastify({
    loggerInstance: log,
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: (addr: string) => trusted(normaliseIp(addr)),
    bodyLimit: 32 * 1024 * 1024,
    routerOptions: { maxParamLength: 300 },
    return503OnClosing: true,
    forceCloseConnections: true,
    ...(opts.serverFactory ? { serverFactory: opts.serverFactory } : {}),
  }) as unknown as FastifyInstance<Server, IncomingMessage, ServerResponse>;
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 50, fields: 30, fieldSize: 1024 * 1024, parts: 100 },
  });
  // Raw chunk bodies for resumable uploads stream straight to disk.
  app.addContentTypeParser('application/offset+octet-stream', (_req, payload, done) => done(null, payload));
  // A pre-rendered slide's picture (design/29 §1.3): the stream goes straight to the content store, never buffered.
  // And a generated background as a video, for a TV (design/46 §8).
  app.addContentTypeParser(['image/png', 'image/webp', 'image/jpeg', 'video/mp4'], (_req, payload, done) =>
    done(null, payload),
  );

  // Every route must declare who may call it (design/21): fail at startup otherwise.
  const routes: RouteInfo[] = [];
  app.addHook('onRoute', (o) => {
    const r = checkRouteAccess(o);
    if (typeof r.guard === 'object' && !opts.access)
      throw new Error(
        `Route ${r.method} ${r.url} needs the access records, which this process does not have`,
      );
    routes.push(r);
  });
  app.decorateRequest('principal', null);
  // Set for every request before its handler; one that got none would fail, never pass.
  app.decorateRequest('viewer', null as never);

  app.decorateRequest('asked', null);

  type RouteConfig = { access?: Access; cap?: SessionCap; guard?: Guard } | undefined;
  /** Who asks, by the session or token as it is now, and whether they may use the route at all. */
  const checkCaller = (req: FastifyRequest): void => {
    const tokenHeader = req.headers[HEADER_TOKEN];
    const q = req.query as Record<string, unknown> | undefined;
    const token =
      typeof tokenHeader === 'string' ? tokenHeader : typeof q?.token === 'string' ? q.token : undefined;
    // Read before the rest is, so that whatever changes from here on is seen by `askAgain`.
    if (!SAFE_METHODS.has(req.method)) req.asked = { at: performance.now(), stamp: stampOf(opts.auth()) };
    req.principal = opts.auth()?.principal({ cookie: sessionToken(req.cookies), token }) ?? null;
    req.viewer = opts.access?.viewer(req.principal) ?? viewerOf(req.principal);
    const config = req.routeOptions.config as RouteConfig;
    // A capped session's cap comes before its role (design/28 §3.2), so a phone on an operate route is told it
    // is a phone ('cap'), never 'forbidden'; a route without a cap needs full. Full sessions, tokens and
    // anonymous callers are not checked here.
    const refused = capRefusal(req.principal, config?.cap);
    if (refused) throw refused;
    const access = config?.access ?? 'public';
    if (!allowed(access, req.principal, cfg.accounts.on)) {
      if (token && !req.principal) log.warn({ url: redactUrl(req.url), ip: req.ip }, 'invalid output token');
      if (!req.principal) throw unauthorized();
      const operate = !cfg.accounts.on && (access === 'operate' || access === 'admin');
      throw forbidden(operate ? 'Sign in with the operate PIN to do this' : undefined);
    }
    // A tab that was left open asks with the session of whoever signed in after its person. Who is signed in now, and
    // signing in and out, anyone may ask.
    const page = req.headers[HEADER_PERSON];
    const p = req.principal;
    if (
      access !== 'public' &&
      page !== undefined &&
      p?.kind === 'session' &&
      page !== (p.person?.id ?? NOBODY)
    )
      throw new HttpError(401, ACCOUNT_CODES.otherPerson, 'Someone else is signed in on this computer now.');
  };
  /** The item the URL names, by the one rule. */
  const checkItem = (req: FastifyRequest): void => {
    const guard = (req.routeOptions.config as RouteConfig)?.guard;
    if (typeof guard !== 'object') return;
    const id = (req.params as Record<string, string>)[guard.param ?? 'id'] ?? '';
    opts.access!.need(req.viewer, guard.of, id, guard.need);
  };
  app.decorateRequest('askAgain', function (this: FastifyRequest): boolean {
    const now = stampOf(opts.auth());
    // Only the live process may find the file away for a moment: what it said a moment ago stands, or a GO would fail.
    if (this.asked && now === undefined) return false;
    if (this.asked?.stamp === now && performance.now() - this.asked!.at < ASKED_MS) return false;
    checkCaller(this);
    checkItem(this);
    return true;
  });

  app.addHook('onRequest', async (req, reply) => {
    if (behind && req.headers[HEADER_INTERNAL] !== behind.secret)
      throw forbidden('This process only answers the hub front door');
    const isApi = req.url.startsWith(`${API_PREFIX}/`) || req.url === API_PREFIX;
    const peer = normaliseIp(req.socket.remoteAddress ?? '');
    const host = effectiveHost(req.raw);
    // Host allow-list (design/21): the venue domain and its role hosts, localhost and loopback only, so a
    // stray DNS name or an IP scan never gets an app page or a session cookie scoped to it.
    if (!hostOk(host)) {
      log.warn({ host, ip: req.ip }, 'request for an unknown host refused');
      throw new HttpError(
        421,
        'misdirected',
        `This hub does not answer at ${host || 'an empty address'}. Check the address.`,
      );
    }
    const xfp = String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      ?.trim()
      .toLowerCase();
    // Forwarded plain-HTTP requests from the public proxy are upgraded (design/21).
    if (xfp === 'http' && trusted(peer) && cfg.domain !== 'localhost') {
      if (req.method === 'GET' || req.method === 'HEAD')
        return reply.redirect(`https://${host || cfg.domain}${req.url}`, 308);
      throw forbidden('Open ordo with https:// in the address');
    }
    const sec = securityHeaders(isApi ? 'api' : appFor(host, req.url.split('?')[0]!, cfg.domain).app, {
      https: req.protocol === 'https',
      host,
      cast: !!cfg.castAppId,
      drive: !!cfg.drive,
    });
    for (const [k, v] of Object.entries(sec)) reply.header(k, v);
    checkCaller(req);
    // Writes (design/28 §4): a present Origin must be this host or a role host of the domain (the socket
    // upgrade's rule; `null` refused); a session's write needs `x-ordo` when it is capped, and when Phones is on
    // for a full one too. Tokens and anonymous callers (sign-in, setup, sign-out) never need the header.
    if (isApi && !SAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (origin !== undefined && !originAllowed(origin, host, cfg.domain)) {
        log.warn({ origin, host, url: redactUrl(req.url), ip: req.ip }, 'write from another site refused');
        throw new HttpError(403, 'origin', 'This request came from another site.');
      }
      const p = req.principal;
      if (
        p?.kind === 'session' &&
        req.headers[HEADER_CLIENT] === undefined &&
        (p.cap !== 'full' || opts.phonesEnabled?.() === true)
      )
        throw new HttpError(403, 'x_ordo_required', X_ORDO_REQUIRED);
    }
    // A method `registerApiNotFound` does not name (OPTIONS, QUERY): nothing is there, said before the body is read, or a
    // stranger could hold the front door's places for the library with requests they never finish (proxy.ts). In
    // Fastify's words, as it says it after the body.
    if (behind && req.is404)
      return reply.code(404).send({
        message: `Route ${req.method}:${req.url} not found`,
        error: 'Not Found',
        statusCode: 404,
      });
    checkItem(req);
  });

  // The checks above ran when the headers came. The body may have come minutes later, and access ended meanwhile, so
  // they run again once it is there. In two processes the library's does this for what the front door passes on: it has
  // the caller's own cookie, and reads their session and the records itself. A route that streams its body (uploads,
  // pictures) starts before the last byte and asks again after it (routes-files.ts).
  app.addHook('preHandler', async (req) => {
    if (!SAFE_METHODS.has(req.method)) req.askAgain();
  });

  app.addHook('onResponse', async (req, reply) => {
    if (!req.url.startsWith(API_PREFIX)) return;
    const level = req.method === 'GET' || req.method === 'HEAD' ? 'debug' : 'info';
    log[level](
      {
        method: req.method,
        url: redactUrl(req.url),
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
        ip: req.ip,
      },
      'request',
    );
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      if (err.status === 429) reply.header('Retry-After', String(err.extra?.retryAfterS ?? 900));
      else if (err.status === 503 && typeof err.extra?.retryAfterS === 'number')
        reply.header('Retry-After', String(err.extra.retryAfterS));
      if (!req.url.startsWith(API_PREFIX) && req.headers.accept?.includes('text/html'))
        return reply.code(err.status).type('text/html; charset=utf-8').send(errorPage(err));
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    const status = e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
    if (status >= 500) log.error({ err: errorMessage(err), url: redactUrl(req.url) }, 'request failed');
    return reply.code(status).send({
      error: {
        code: e.code ?? (status >= 500 ? 'internal' : 'bad_request'),
        message: status >= 500 ? 'Internal error' : e.message,
      },
    });
  });

  return { app, routes, effectiveHost, hostOk, clientIp, trusted };
}

/** Bounded wait: resolves undefined on timeout or rejection. */
export function withTimeout<T>(p: Promise<T>, ms: number, onTimeout?: () => void): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      onTimeout?.();
      resolve(undefined);
    }, ms);
    t.unref();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(undefined);
      },
    );
  });
}
