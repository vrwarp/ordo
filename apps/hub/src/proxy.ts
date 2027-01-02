/**
 * The live process's pass-through to the library process, and the front door's to both (door.ts) (design/12 "Processes"). Deliberately small:
 * one request in, one request out, bodies streamed both ways (multi-GB uploads never buffer), no retries,
 * no caching. What anyone may ask (`OPEN_GROUP`) is the exception: its small bodies are read here first. Failure modes:
 * - library down or restarting: 503 `library_unavailable` with Retry-After: 1 (no body was consumed by
 *   the library, so the client may simply retry);
 * - library dies mid-response: the client connection is destroyed (the browser sees a network error);
 * - library silent for PROXY_IDLE_MS on an open request: 504.
 * Forwarded headers are rebuilt here, so the library sees the real client exactly as the live process did:
 * X-Forwarded-For (the chain from a trusted proxy plus the peer), X-Forwarded-Host (the effective host),
 * X-Forwarded-Proto (only when a trusted proxy said so). The internal secret proves the request came from
 * this process.
 */
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { Logger } from 'pino';
import { HEADER_INTERNAL, HEADER_LIBRARY_SEQ } from './http.ts';
import { networkOf, normaliseIp } from './net.ts';

export const PROXY_IDLE_MS = 120_000;

/** What anyone may ask without a PIN: signing in, a link to a deck, a drop-off link, room pairing, a TV's pass, or an assistant. */
const OPEN_GROUP =
  /^(?:\/api\/v1\/(?:(?:shared|auth|dropoff|pair|cast)\/|band\/open$|mcp(?:\/|$))|\/\.well-known\/)/;
/** Guest deck submissions, a piece of a picture sent with one, and scoped edit-pass slide saves may carry up to 512 KiB. */
const OPEN_SUBMIT_GROUP =
  /^\/api\/v1\/(?:dropoff\/[^/]+\/(?:submit|pictures\/[^/]+)|shared\/[^/]+\/slides\/[^/]+|mcp)$/;
/** The largest body a route of that group takes (`OPEN_BODY_LIMIT`), how long it may take, and how many one address may send at once. */
const OPEN_BODY_BYTES = 32 * 1024;
const OPEN_SUBMIT_BODY_BYTES = 512 * 1024;
const OPEN_BODY_MS = 10_000;
const OPEN_BODIES_EACH = 32;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
]);

export type ProxyOpts = {
  /** Where the library listens, e.g. http://127.0.0.1:41234; undefined while it is down. */
  target(): string | undefined;
  secret: string;
  log: Logger;
  trusted(addr: string): boolean;
  effectiveHost(req: IncomingMessage): string;
  /** Who asks, as the trusted proxies tell it; absent: the peer. */
  clientIp?(req: IncomingMessage): string;
  /** `OPEN_BODY_MS`, for tests. */
  openBodyMs?: number;
  /**
   * Read-your-writes: resolves once the live process has applied the library's changes up to `seq` (or
   * after its own bound). The answer to a write is held until then, so what the client reads next from the
   * live process (output config, the settings delta) already includes the write.
   */
  barrier?(seq: number, req: IncomingMessage): Promise<void>;
  /**
   * `drop`: where nobody listens the connection is closed without an answer. For a live process behind the front door: its
   * clients know a hub that is away by that (they hold what they show and try again), not by an error.
   */
  away?: 'drop';
  /** How many requests at once (default 128, and 48 of what anyone may ask). */
  maxSockets?: number;
};

export type Proxy = ((req: IncomingMessage, res: ServerResponse) => void) & {
  stats: { forwarded: number; unavailable: number; failed: number };
  close(): void;
};

function unavailable(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  req?: IncomingMessage,
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  // A browser on its way to Google or back is a person looking at a page: the app says it, not JSON (design/34 §3.1).
  if (req?.method === 'GET' && /^\/api\/v1\/auth\/google\//.test(req.url ?? '')) {
    res.writeHead(302, { location: '/#/signin-error/restarting', 'cache-control': 'no-store' });
    res.end();
    return;
  }
  answer(res, status, code, message, { 'retry-after': '1' });
}

function answer(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): void {
  const body = JSON.stringify({ error: { code, message } });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(body);
}

/**
 * Is it for the open group? The library decodes the path before it looks the route up, so that is what counts here too.
 * One that cannot be decoded, or is no plain path, is a stranger's as well.
 */
function isOpen(url: string): boolean {
  if (!url.startsWith('/')) return true;
  try {
    return OPEN_GROUP.test(decodeURIComponent(url.split('?')[0]!));
  } catch {
    return true;
  }
}

/**
 * Reads the small body of a request anyone may send, whole, before the library has to know of it: `undefined` when it was
 * refused here, and answered, or the client went away.
 */
function openBodies(clientIp: (req: IncomingMessage) => string, ms: number) {
  const sending = new Map<string, number>();
  return (req: IncomingMessage, res: ServerResponse): Promise<Buffer | undefined> =>
    new Promise((resolve) => {
      // The connection ends with a refusal, so whatever is still to come holds nothing.
      const refuse = (status: number, code: string, message: string) => {
        answer(res, status, code, message, {
          connection: 'close',
          ...(status === 429 ? { 'retry-after': '10' } : {}),
        });
        req.resume();
        resolve(undefined);
      };
      const who = networkOf(clientIp(req));
      const n = sending.get(who) ?? 0;
      if (n >= OPEN_BODIES_EACH)
        return refuse(429, 'too_many_requests', 'Too many requests at once. Try again in a moment.');
      sending.set(who, n + 1);
      const parts: Buffer[] = [];
      let bytes = 0;
      let over = false;
      /** Once: read, refused or gone. */
      const end = (then: () => void) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        const left = sending.get(who)! - 1;
        if (left) sending.set(who, left);
        else sending.delete(who);
        then();
      };
      const timer = setTimeout(
        () => end(() => refuse(408, 'request_timeout', 'The rest of this request did not arrive')),
        ms,
      );
      const path = (req.url ?? '').split('?')[0]!;
      const maxBytes = OPEN_SUBMIT_GROUP.test(path) ? OPEN_SUBMIT_BODY_BYTES : OPEN_BODY_BYTES;
      req.on('data', (b: Buffer) => {
        if (over) return;
        parts.push(b);
        bytes += b.length;
        // In Fastify's words, as the hub in one process says it.
        if (bytes > maxBytes)
          end(() => refuse(413, 'FST_ERR_CTP_BODY_TOO_LARGE', 'Request body is too large'));
      });
      req.once('end', () => end(() => resolve(Buffer.concat(parts))));
      req.once('close', () => end(() => resolve(undefined)));
    });
}

/** Request headers for the library: hop-by-hop removed, forwarding headers rebuilt. */
export function forwardHeaders(
  req: IncomingMessage,
  opts: Pick<ProxyOpts, 'trusted' | 'effectiveHost' | 'secret'>,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || HOP_BY_HOP.has(k)) continue;
    if (
      k === 'x-forwarded-for' ||
      k === 'x-forwarded-host' ||
      k === 'x-forwarded-proto' ||
      k === HEADER_INTERNAL
    )
      continue;
    out[k] = v;
  }
  const peer = normaliseIp(req.socket.remoteAddress ?? '');
  const viaProxy = opts.trusted(peer);
  const xff = String(req.headers['x-forwarded-for'] ?? '').trim();
  out['x-forwarded-for'] = viaProxy && xff ? `${xff}, ${peer}` : peer;
  out['x-forwarded-host'] = opts.effectiveHost(req);
  const xfp = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (viaProxy && (xfp === 'http' || xfp === 'https')) out['x-forwarded-proto'] = xfp;
  out[HEADER_INTERNAL] = opts.secret;
  return out;
}

export function createProxy(opts: ProxyOpts): Proxy {
  const agent = new http.Agent({
    keepAlive: true,
    maxSockets: opts.maxSockets ?? 128,
    keepAliveMsecs: 10_000,
  });
  // What anyone may ask without a PIN has slots of its own, so a stranger cannot take the ones the team works with. A
  // request gets one only once its body is there. Coming back from Google holds up to 32 of them (`Places`, google.ts).
  const open = new http.Agent({ keepAlive: true, maxSockets: 48, keepAliveMsecs: 10_000 });
  const openBody = openBodies(
    opts.clientIp ?? ((req) => normaliseIp(req.socket.remoteAddress ?? '')),
    opts.openBodyMs ?? OPEN_BODY_MS,
  );
  const stats = { forwarded: 0, unavailable: 0, failed: 0 };
  const proxy = ((req: IncomingMessage, res: ServerResponse) => {
    const stranger = isOpen(req.url ?? '');
    const hasBody =
      req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;
    if (!stranger || !hasBody || !opts.target()) return send(req, res, stranger ? open : agent);
    openBody(req, res).then((body) => {
      if (body && !res.destroyed) send(req, res, open, body);
    });
  }) as Proxy;
  /** `body`: what was read of the request already, all of it; else it is streamed. */
  const send = (req: IncomingMessage, res: ServerResponse, agent: http.Agent, body?: Buffer): void => {
    const target = opts.target();
    if (!target) {
      stats.unavailable++;
      if (opts.away === 'drop') return void req.socket.destroy();
      req.resume();
      unavailable(res, 503, 'library_unavailable', 'The library is restarting; try again in a moment', req);
      return;
    }
    const url = new URL(target);
    const preq = http.request({
      agent,
      host: url.hostname,
      port: url.port,
      method: req.method,
      path: req.url,
      headers: {
        ...forwardHeaders(req, opts),
        ...(body ? { 'content-length': String(body.length) } : {}),
      },
    });
    let responded = false;
    preq.setTimeout(PROXY_IDLE_MS, () => {
      stats.failed++;
      preq.destroy();
      if (!responded) unavailable(res, 504, 'library_timeout', 'The library did not answer in time', req);
      else res.destroy();
    });
    preq.on('response', (pres) => {
      responded = true;
      const headers: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(pres.headers))
        if (v !== undefined && !HOP_BY_HOP.has(k) && k !== HEADER_LIBRARY_SEQ) headers[k] = v;
      pres.on('error', () => res.destroy());
      pres.on('aborted', () => res.destroy());
      const forward = () => {
        if (res.destroyed) {
          pres.resume();
          return;
        }
        if (pres.statusMessage) res.writeHead(pres.statusCode ?? 502, pres.statusMessage, headers);
        else res.writeHead(pres.statusCode ?? 502, headers);
        pres.pipe(res);
      };
      const seq = Number(pres.headers[HEADER_LIBRARY_SEQ]);
      if (opts.barrier && Number.isInteger(seq) && seq > 0) opts.barrier(seq, req).then(forward, forward);
      else forward();
    });
    preq.on('error', (e) => {
      if (!responded) {
        stats.unavailable++;
        const url = req.url?.split('?')[0];
        if (opts.away === 'drop') {
          opts.log.warn({ err: e.message, url }, 'live process unreachable');
          req.socket.destroy();
          return;
        }
        opts.log.warn({ err: e.message, url }, 'library unreachable');
        unavailable(res, 503, 'library_unavailable', 'The library is restarting; try again in a moment', req);
        req.resume();
      } else {
        stats.failed++;
        res.destroy();
      }
    });
    // The slot ends with the answer. A client that went away mid-upload aborts the library request too; and one that was
    // answered before its body was through (a refusal) would keep it, also after hanging up. The rest of the body is
    // read and dropped, or the client would wait for ever to send it.
    res.on('close', () => {
      if (res.writableFinished && preq.writableFinished) return;
      req.unpipe(preq);
      req.resume();
      preq.destroy();
    });
    stats.forwarded++;
    if (body) preq.end(body);
    else req.pipe(preq);
  };
  proxy.stats = stats;
  proxy.close = () => {
    agent.destroy();
    open.destroy();
  };
  return proxy;
}
