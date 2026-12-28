/**
 * The front door (`HubConfig.frontDoor`, off by default; design/12 "The front door"): a process that has ORDO_PORT and holds
 * nothing of a service, so that live processes behind it can stop, stall or start again on their own.
 *
 * - A WebSocket's connection is handed to its live process (`SocketMsg`) and is that process's from then on. Nothing sent over it
 *   passes here: a GO takes the way it takes without a front door, and screens stay connected while this process restarts.
 * - A request for the live API or a content file goes to its live process, the rest of the API to the library process, both
 *   over loopback (proxy.ts). The answer to a library write waits until that live process has applied it, as before.
 * - The apps are served from here, so a page loads whichever live process is away.
 *
 * Which live process: the only one, while there is one (`liveIdOf`). Its id is opaque here.
 */
import { createServer, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import type { Logger } from 'pino';
import { type HubConfig, loadConfig } from './config.ts';
import { createHttpApp, type RouteInfo, withTimeout } from './http.ts';
import type { SocketMsg } from './ipc.ts';
import { LIBRARY_APPLIED_WAIT_MS, localUrl, proxied, waitForPort } from './livepaths.ts';
import { createLogger, LogRing } from './log.ts';
import { createProxy, forwardHeaders, type Proxy as HubProxy } from './proxy.ts';
import { StaticApps } from './static.ts';

/** How a request names its live process where there are several: a header, or a parameter where a browser sets no header. */
export const HEADER_LIVE = 'x-ordo-live';
export const PARAM_LIVE = 'live';

/**
 * The live process a request is for: the only one whatever it says, else the one it names, or the first when it names none.
 * Undefined: it names one that is not there, and gets no other's service instead.
 */
export function liveIdOf(req: IncomingMessage, ids: readonly string[]): string | undefined {
  if (ids.length === 1) return ids[0];
  const q = (req.url ?? '').indexOf('?');
  const named =
    req.headers[HEADER_LIVE] ??
    (q < 0 ? undefined : (new URLSearchParams(req.url!.slice(q)).get(PARAM_LIVE) ?? undefined));
  if (named === undefined) return ids[0];
  return ids.find((id) => id === named);
}

type Live = { url?: string; applied: number; proxy: HubProxy; waiting: Set<() => void> };

export type FrontDoor = {
  url: string;
  log: Logger;
  routes: RouteInfo[];
  setLibrary(url: string | undefined): void;
  setLive(id: string, url: string | undefined): void;
  /** The library's changes up to `seq` are applied in this live process. */
  applied(id: string, seq: number): void;
  close(): Promise<void>;
};

export async function createFrontDoor(
  overrides: Partial<HubConfig>,
  opts: {
    secret: string;
    ids: readonly string[];
    libraryUrl?: string;
    /** Hand a connection to the live process the message names. */
    hand(m: SocketMsg, socket: Socket): void;
  },
): Promise<FrontDoor> {
  const cfg: HubConfig = { ...loadConfig(process.env), ...overrides };
  const log = createLogger({
    level: cfg.logLevel,
    stdout: cfg.logToStdout,
    ring: new LogRing(200),
    proc: 'door',
  });
  const statics = new StaticApps(cfg.appsDir, cfg.domain);
  let library = opts.libraryUrl;
  const lives = new Map<string, Live>();

  const http = await createHttpApp({
    cfg,
    log,
    // Nobody is anybody to the front door: what it answers itself is the apps, which are everybody's.
    auth: () => undefined,
    serverFactory: (handler) =>
      createServer((req, res) => {
        if (!(req.url ?? '').startsWith('/api/v1/')) return handler(req, res);
        // Known to be the live process's or perhaps so (a file): it passes on what it does not have.
        if (proxied(req.method, req.url, () => true)) return toLibrary(req, res);
        const live = lives.get(liveIdOf(req, opts.ids) ?? '');
        if (live) live.proxy(req, res);
        else req.socket.destroy();
      }),
  });
  const common = {
    secret: opts.secret,
    log,
    trusted: http.trusted,
    effectiveHost: (req: IncomingMessage) => http.effectiveHost(req),
    clientIp: http.clientIp,
  };
  for (const id of opts.ids) {
    const live: Live = {
      applied: 0,
      waiting: new Set(),
      proxy: createProxy({
        ...common,
        target: () => live.url,
        away: 'drop',
        maxSockets: Number.POSITIVE_INFINITY,
      }),
    };
    lives.set(id, live);
  }
  const release = (live: Live) => {
    for (const f of [...live.waiting]) f();
  };
  const toLibrary = createProxy({
    ...common,
    target: () => library,
    barrier: (seq, req) => {
      const live = lives.get(liveIdOf(req, opts.ids) ?? '');
      return new Promise<void>((resolve) => {
        const look = () => {
          // One that is away reads everything afresh when it is back.
          if (live?.url && live.applied < seq) return;
          clearTimeout(t);
          live?.waiting.delete(look);
          resolve();
        };
        const t = setTimeout(() => {
          live?.waiting.delete(look);
          resolve();
        }, LIBRARY_APPLIED_WAIT_MS);
        t.unref();
        live?.waiting.add(look);
        look();
      });
    },
  });

  const { app } = http;
  app.route({
    method: ['GET', 'HEAD'],
    url: '/*',
    config: { access: 'public', cap: 'view', guard: 'none' },
    handler: (req, reply) => statics.serve(req, reply),
  });
  app.server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => undefined);
    const id = liveIdOf(req, opts.ids);
    // The live process is away: closed, as by a hub that is not there. The page tries again.
    if (id === undefined || !lives.get(id)?.url) return void socket.destroy();
    // The headers that say who asks are made here, where the caller is known; the live process trusts none of its own.
    const headers = { ...forwardHeaders(req, common), connection: 'Upgrade', upgrade: req.headers.upgrade };
    opts.hand(
      { t: 'socket', id, req: { method: req.method ?? 'GET', url: req.url ?? '/', headers }, head },
      socket as Socket,
    );
  });

  await app.ready();
  await waitForPort(cfg.port, cfg.host, 5000);
  await app.listen({ port: cfg.port, host: cfg.host });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : cfg.port;
  log.info({ port, domain: cfg.domain, lives: opts.ids }, 'ordo hub (front door) listening');
  let closed = false;
  return {
    url: localUrl(cfg.host, port),
    log,
    routes: http.routes,
    setLibrary(url) {
      library = url;
    },
    setLive(id, url) {
      const live = lives.get(id);
      if (!live) return;
      live.url = url;
      // A new process starts from the library as it is.
      if (!url) live.applied = 0;
      release(live);
    },
    applied(id, seq) {
      const live = lives.get(id);
      if (!live) return;
      live.applied = Math.max(live.applied, seq);
      release(live);
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const live of lives.values()) release(live);
      await withTimeout(app.close(), 1000, () => log.warn('http server did not close in time'));
      for (const live of lives.values()) live.proxy.close();
      toLibrary.close();
    },
  };
}
