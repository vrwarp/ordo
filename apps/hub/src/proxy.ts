/**
 * The live process's pass-through to the library process (design/12 "Processes"). Deliberately small:
 * one request in, one request out, bodies streamed both ways (multi-GB uploads never buffer), no retries,
 * no caching. Failure modes:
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
import { normaliseIp } from './net.ts';

export const PROXY_IDLE_MS = 120_000;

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
  /**
   * Read-your-writes: resolves once the live process has applied the library's changes up to `seq` (or
   * after its own bound). The answer to a write is held until then, so what the client reads next from the
   * live process (output config, the settings delta) already includes the write.
   */
  barrier?(seq: number): Promise<void>;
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
  // A browser on its way to Google or back is a person looking at a page: the app says it, not JSON (design/32 §3.1).
  if (req?.method === 'GET' && /^\/api\/v1\/auth\/google\//.test(req.url ?? '')) {
    res.writeHead(302, { location: '/#/signin-error/restarting', 'cache-control': 'no-store' });
    res.end();
    return;
  }
  const body = JSON.stringify({ error: { code, message } });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'retry-after': '1',
    'cache-control': 'no-store',
  });
  res.end(body);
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
  const agent = new http.Agent({ keepAlive: true, maxSockets: 128, keepAliveMsecs: 10_000 });
  // What anyone may ask without a PIN (sign-in, a link to a deck): slots of its own, so requests a stranger leaves
  // unfinished cannot take the ones the team works with.
  const open = new http.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 10_000 });
  const stats = { forwarded: 0, unavailable: 0, failed: 0 };
  const proxy = ((req: IncomingMessage, res: ServerResponse) => {
    const target = opts.target();
    if (!target) {
      stats.unavailable++;
      req.resume();
      return unavailable(
        res,
        503,
        'library_unavailable',
        'The library is restarting; try again in a moment',
        req,
      );
    }
    const url = new URL(target);
    const preq = http.request({
      agent: /^\/api\/v1\/(?:shared|auth)\//.test(req.url ?? '') ? open : agent,
      host: url.hostname,
      port: url.port,
      method: req.method,
      path: req.url,
      headers: forwardHeaders(req, opts),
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
      if (opts.barrier && Number.isInteger(seq) && seq > 0) opts.barrier(seq).then(forward, forward);
      else forward();
    });
    preq.on('error', (e) => {
      if (!responded) {
        stats.unavailable++;
        opts.log.warn({ err: e.message, url: req.url?.split('?')[0] }, 'library unreachable');
        unavailable(res, 503, 'library_unavailable', 'The library is restarting; try again in a moment', req);
        req.resume();
      } else {
        stats.failed++;
        res.destroy();
      }
    });
    // A client that goes away mid-upload aborts the library request too.
    res.on('close', () => {
      if (!res.writableFinished) preq.destroy();
    });
    stats.forwarded++;
    req.pipe(preq);
  }) as Proxy;
  proxy.stats = stats;
  proxy.close = () => {
    agent.destroy();
    open.destroy();
  };
  return proxy;
}
