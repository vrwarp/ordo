/**
 * The live process (design/25 "Hub"): everything the service depends on at 10:00 on Sunday.
 *
 * - The front door on ORDO_PORT: WebSocket (/ws), the live API (live state, events, actions, manifest,
 *   output config, auth/me, health), files that outputs cache (the live plan's media and fonts, the
 *   logo) straight from the content store, and the built apps (an output or the operator can reload while
 *   the library is down).
 * - Every other request is passed through to the library process (proxy.ts); while it is down they get a
 *   503 `library_unavailable` with Retry-After: 1.
 * - With the front door on (`door`, door.ts) it listens on loopback for the front door alone, which hands it each WebSocket's
 *   connection; everything else here is the same.
 * - Its own SQLite file (live.db) for journal, snapshots and the cached library copies (librarylink.ts).
 * - Sessions are read from the library's ordo.db (WAL; writes are best effort) so one cookie works for
 *   both processes. Signing in with a PIN and out again is served here too (booth.ts) and writes there, waiting for
 *   its turn off the event loop.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { createServer, IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { join, resolve, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import { HEADER_TOKEN, type RoomLive } from '@ordo/protocol';
import { z } from 'zod';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { Auth, type AuthStore } from './auth.ts';
import { type HubConfig, loadConfig, logPrerender, movingOn } from './config.ts';
import { type AccessNotice, AccessStore, mayBooth, viewerOf } from './access.ts';
import { sessionToken } from './cookies.ts';
import { type DB, openLiveDb, openSharedDb } from './db.ts';
import { forbidden, notFound } from './errors.ts';
import { liveDiagOf } from './hub.ts';
import { applyHubEvent as applyHubEventTo } from './hubevents.ts';
import { createHttpApp, HEADER_INTERNAL, type RouteInfo, withTimeout } from './http.ts';
import {
  type ChildState,
  DEFAULT_LIVE_ID,
  type LocksMsg,
  type ProcessStatus,
  type SocketMsg,
} from './ipc.ts';
import { type Change, changesIn } from './library.ts';
import { noRoom, roomOf } from './roomof.ts';
import { validate } from './validate.ts';
import { LibraryLink, libraryTiming } from './librarylink.ts';
import type { LibraryStats } from './libstats.ts';
import { LiveService } from './live.ts';
import { keepServiceCopy } from './services.ts';
import { LIBRARY_APPLIED_WAIT_MS, localUrl, proxied, waitForPort } from './livepaths.ts';
import { type FileEntry, liveFiles, type WhyLeftOut, whyLeftOut } from './liveview.ts';
import { createLogger, LogRing } from './log.ts';
import { createProxy, type Proxy as HubProxy } from './proxy.ts';
import type { LiveApiCtx } from './routeKit.ts';
import { registerLiveApi } from './routes-live.ts';
import { sendStored } from './send.ts';
import { registerBandLive } from './bandlive.ts';
import { BENCH_PAGE_ON, registerBenchPage } from './benchPage.ts';
import { StaticApps } from './static.ts';
import { renameLive } from './plansmove.ts';
import { parseCookies, SocketHub } from './ws.ts';

/** Library changes waiting to be told are told for so long before the loop turns: a GO comes in between. */
const CHANGES_TURN_MS = 4;

export { liveFiles, proxied };

/**
 * First start after the split: carry the live journal and snapshot over from ordo.db, where the one-process
 * hub kept them, so an upgrade in the middle of a series of services keeps the live state.
 */
function importLegacyLiveState(liveDb: DB, ordoDb: string, log: Logger): void {
  try {
    const has = liveDb
      .prepare(`SELECT 1 FROM live_snapshot UNION ALL SELECT 1 FROM live_journal LIMIT 1`)
      .get();
    if (has || !existsSync(ordoDb)) return;
    const old = new Database(ordoDb, { readonly: true, fileMustExist: true });
    try {
      const snap = old.prepare(`SELECT seq, json, saved_at FROM live_snapshot WHERE id = 1`).get() as
        | { seq: number; json: string; saved_at: number }
        | undefined;
      const rows = old
        .prepare(`SELECT seq, at, cmd_id, kind, event_json FROM live_journal ORDER BY seq DESC LIMIT 5000`)
        .all() as { seq: number; at: number; cmd_id: string | null; kind: string; event_json: string }[];
      liveDb.transaction(() => {
        if (snap)
          liveDb
            .prepare(`INSERT INTO live_snapshot (id, seq, json, saved_at) VALUES (1, ?, ?, ?)`)
            .run(snap.seq, snap.json, snap.saved_at);
        const ins = liveDb.prepare(
          `INSERT OR IGNORE INTO live_journal (seq, at, cmd_id, kind, event_json) VALUES (?, ?, ?, ?, ?)`,
        );
        for (const r of rows) ins.run(r.seq, r.at, r.cmd_id, r.kind, r.event_json);
        // The library process may not have given them the names of today yet.
        renameLive(liveDb);
      })();
      if (snap || rows.length)
        log.info({ seq: snap?.seq, journal: rows.length }, 'live state imported from ordo.db');
    } finally {
      old.close();
    }
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'could not import the live state from ordo.db');
  }
}

/** A live process's database. The default id's is where it always was, so the front door is put on and off over one folder. */
export function liveDbPath(dataDir: string, id: string = DEFAULT_LIVE_ID): string {
  if (id === DEFAULT_LIVE_ID) return join(dataDir, 'live.db');
  const dir = join(dataDir, 'live', id);
  mkdirSync(dir, { recursive: true });
  return join(dir, 'live.db');
}

export type LiveProcess = {
  app: FastifyInstance;
  /** Every route with its access role and lowest cap (phones-routes.test.ts). */
  routes: RouteInfo[];
  cfg: HubConfig;
  live: LiveService;
  link: LibraryLink;
  sockets: SocketHub;
  proxy: HubProxy;
  log: Logger;
  url: string;
  setLibrary(url: string | undefined, state: ChildState): void;
  setStatus(p: ProcessStatus[]): void;
  /** Library changes relayed by the supervisor; `seq` is the library sequence after them. */
  onLibraryChanges(changes: Change[], seq?: number, access?: AccessNotice): void;
  /** The library's size, relayed by the supervisor for `GET /health` (design/27 §3.4). */
  setLibraryStats(s: LibraryStats): void;
  /** What runs in every room, from the supervisor. */
  setLives(live: RoomLive[]): void;
  /** An event only the hub makes (`prerender.add`, relayed from the library process): applied if the service has it. */
  applyHubEvent(raw: unknown): void;
  /** Resolves once changes up to `seq` were applied (context refreshed, delta broadcast), or after a bound. */
  libraryApplied(seq: number): Promise<void>;
  locks(): LocksMsg;
  /** A WebSocket's connection from the front door, its opening request not answered yet. */
  takeSocket(m: SocketMsg, socket: Socket): void;
  /** Snapshot now and drop everything without goodbyes (the supervisor vanished). */
  crash(): void;
  close(): Promise<void>;
};

export async function createLiveProcess(
  overrides: Partial<HubConfig>,
  opts: {
    secret: string;
    onLocks?: (m: LocksMsg) => void;
    libraryUrl?: string;
    /** Behind the front door, as this id; `onApplied` tells it which of the library's changes are applied here. */
    door?: { id: string; onApplied?: (seq: number) => void };
  },
): Promise<LiveProcess> {
  const cfg: HubConfig = { ...loadConfig(process.env), ...overrides };
  mkdirSync(cfg.dataDir, { recursive: true });
  const ring = new LogRing(2000);
  const log = createLogger({ level: cfg.logLevel, stdout: cfg.logToStdout, ring, proc: 'live' });
  const room = opts.door?.id ?? DEFAULT_LIVE_ID;
  const ordoDbPath = join(cfg.dataDir, 'ordo.db');
  const liveDb = openLiveDb(liveDbPath(cfg.dataDir, opts.door?.id));
  if (!opts.door || opts.door.id === DEFAULT_LIVE_ID) importLegacyLiveState(liveDb, ordoDbPath, log);

  // ordo.db for sessions, signing in and what Booth has at Go live, opened on first use (the library process creates it).
  let shared: DB | undefined;
  let sharedFailedAt = 0;
  const sharedDb = (): DB => {
    if (shared) return shared;
    if (Date.now() - sharedFailedAt < 2000) throw new Error('ordo.db is not available yet');
    try {
      shared = openSharedDb(ordoDbPath);
      return shared;
    } catch (e) {
      sharedFailedAt = Date.now();
      throw e;
    }
  };
  /**
   * Which of these decks Booth may not have, by the one rule over ordo.db as it is this moment (one read transaction,
   * which waits for no writer): the library process need not answer, or run. Made anew for each Go live, so that nothing
   * of an earlier database is kept. A deck without a record in a library that never had a private one is what the start
   * of the library gives Booth (`AccessStore.adopt`): it may not have come to that yet. Throws when ordo.db has never heard
   * of the plan nor of any of the decks: it is a new one, made because the old was lost, and cannot tell.
   */
  const askBooth = (decks: readonly string[], planId?: string) => {
    const db = sharedDb();
    return db.transaction(() => {
      const access = new AccessStore(db, cfg.accounts.on);
      const out = new Map<string, WhyLeftOut>();
      if (!access.on) return out;
      const row = db.prepare(`SELECT 1 FROM presentations WHERE id = ?`);
      if (
        !db.prepare(`SELECT 1 FROM plans WHERE id = ?`).get(planId ?? '') &&
        !decks.some((id) => row.get(id) || access.goneGrants('presentation', id))
      )
        throw new Error('ordo.db is a new one: it knows neither this plan nor any of its decks');
      const strict = access.marked();
      for (const id of decks) {
        const why = whyLeftOut(access, (deck) => !!row.get(deck), id);
        if (why && (why === 'gone' || strict || access.grants('presentation', id))) out.set(id, why);
      }
      return out;
    })();
  };
  const link = new LibraryLink(
    liveDb,
    log,
    opts.secret,
    undefined,
    libraryTiming(process.env),
    cfg.dataDir,
    askBooth,
    room,
  );

  const lazyDb = {
    prepare: (sql: string) => sharedDb().prepare(sql),
    pragma: (sql: string, o?: { simple?: boolean }) => sharedDb().pragma(sql, o),
    transaction: (fn: () => unknown) => sharedDb().transaction(fn),
  } as unknown as DB;
  const authStore: AuthStore = {
    getInternal<T>(key: string) {
      try {
        const r = sharedDb().prepare(`SELECT json FROM settings WHERE key = ?`).get(key) as
          | { json: string }
          | undefined;
        return r ? (JSON.parse(r.json) as T) : undefined;
      } catch {
        return undefined;
      }
    },
    putInternal() {
      throw forbidden('PINs are changed through the library process');
    },
    getSetting: () => link.outputs(),
  };
  const auth = new Auth(lazyDb, authStore, log, {
    shared: true,
    accounts: cfg.accounts.on,
    live: () => live.state.mode === 'live',
  });

  const live = new LiveService(liveDb, link, log, {
    room,
    snapshotIntervalMs: cfg.snapshotIntervalMs,
    byRef: cfg.liveByRef,
    prerender: { ...cfg.prerender, moving: movingOn(cfg) },
    keepCopy: (id, json) => keepServiceCopy(cfg.dataDir, id, json, log),
  });
  if (cfg.liveByRefWarning) log.warn({}, cfg.liveByRefWarning);
  logPrerender(cfg.prerender, log, false);
  const statics = new StaticApps(cfg.appsDir, cfg.domain);
  let status: ProcessStatus[] = [];
  let libraryStats: LibraryStats | undefined;

  // Files the live process serves itself, recomputed when the live plan or the context changes.
  let filesKey: [unknown, unknown] = [undefined, undefined];
  let files = new Map<string, FileEntry>();
  const fileIndex = () => {
    const r = live.state.mode === 'live' ? live.state.resolved : undefined;
    if (filesKey[0] !== r || filesKey[1] !== link.context) {
      files = liveFiles(r, link.context);
      filesKey = [r, link.context];
    }
    return files;
  };

  /**
   * On a hub with accounts, may this caller have the running service's files as they are (design/34 §6)? The outputs by
   * their link, asked first and without the database, and whoever may open Booth: also a deck's that was unshared since, for
   * the service runs on. Anyone else is sent on to the library, which knows what they may see.
   */
  const servedHere = (req: IncomingMessage): boolean => {
    const header = req.headers[HEADER_TOKEN];
    const q = (req.url ?? '').indexOf('?');
    const query = q < 0 ? null : new URLSearchParams(req.url!.slice(q)).get('token');
    if (!cfg.accounts.on && !header && !query) return true;
    const p = auth.principal({
      cookie: sessionToken(parseCookies(req.headers.cookie)),
      token: typeof header === 'string' ? header : (query ?? undefined),
    });
    // A screen of another room, that asked here.
    if (!p && (header || query)) return false;
    return p?.kind === 'token' || !cfg.accounts.on || mayBooth(viewerOf(p));
  };

  let proxy!: HubProxy;
  const http = await createHttpApp({
    cfg,
    log,
    auth: () => auth,
    ...(opts.door ? { behindLiveProxy: { secret: opts.secret } } : {}),
    // Its copy of the settings (refreshed on a settings delta before the delta is broadcast).
    phonesEnabled: () => link.context?.settings.phones?.enabled === true,
    serverFactory: (handler) =>
      createServer((req, res) => {
        // A computer whose room is gone is told so, and gets no other's service. The front door asks this for its own.
        if (!opts.door && roomOf(req, [room]) === undefined && req.url?.startsWith('/api/v1/')) {
          const { status, code, message } = noRoom();
          res.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          });
          return void res.end(JSON.stringify({ error: { code, message } }));
        }
        if (proxied(req.method, req.url, (h) => fileIndex().has(h) && servedHere(req))) proxy(req, res);
        else handler(req, res);
      }),
  });
  const app = http.app;
  // Library changes are applied in order: a batch that touches the context (settings, fonts, the logo)
  // first refreshes the copy (bounded by the fetch timeout), THEN is broadcast, so an output that refetches
  // its config on the delta gets the new look (review 2026-11-04 item 4). Batches that arrive meanwhile
  // share that refresh.
  let appliedSeq = 0;
  let pendingChanges: { changes: Change[]; seq?: number; access?: AccessNotice }[] = [];
  let draining = false;
  let changeRefresh = false;
  const seqWaiters = new Set<{ seq: number; done: () => void }>();
  const releaseWaiters = () => {
    opts.door?.onApplied?.(appliedSeq);
    for (const w of seqWaiters) if (appliedSeq >= w.seq) w.done();
  };
  const drainChanges = async () => {
    if (draining) return;
    draining = true;
    try {
      while (pendingChanges.length) {
        const batch = pendingChanges;
        pendingChanges = [];
        if (batch.some((b) => link.affects(b.changes))) {
          changeRefresh = true;
          try {
            await link.refreshContext();
          } finally {
            changeRefresh = false;
          }
        }
        let turn = performance.now();
        for (const b of batch) {
          if (performance.now() - turn > CHANGES_TURN_MS) {
            await new Promise((r) => setImmediate(r));
            turn = performance.now();
          }
          // Whoever lost their access goes first: none of the changes that came with it reaches them. A batch that cannot
          // be sent is logged and costs no later one its place.
          try {
            if (b.access) sockets.accessChanged(b.access);
            if (b.changes.length) sockets.broadcastLibrary(b.changes, (ch) => link.forOutputs(ch));
          } catch (e) {
            log.error({ err: (e as Error).message, seq: b.seq }, 'telling the open apps of a change failed');
          }
          if (b.seq !== undefined && b.seq > appliedSeq) appliedSeq = b.seq;
        }
        releaseWaiters();
      }
    } catch (e) {
      log.error({ err: (e as Error).message }, 'applying library changes failed');
    } finally {
      draining = false;
    }
  };
  const libraryApplied = (seq: number): Promise<void> => {
    if (appliedSeq >= seq) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const w = {
        seq,
        done: () => {
          clearTimeout(t);
          seqWaiters.delete(w);
          resolve();
        },
      };
      // The change may never come (the library died after answering): never hold an answer for long.
      const t = setTimeout(w.done, LIBRARY_APPLIED_WAIT_MS);
      t.unref();
      seqWaiters.add(w);
    });
  };

  proxy = createProxy({
    target: () => link.target(),
    secret: opts.secret,
    log,
    trusted: http.trusted,
    effectiveHost: (req: IncomingMessage) => http.effectiveHost(req),
    clientIp: http.clientIp,
    barrier: libraryApplied,
  });

  const sockets = new SocketHub(auth, live, () => link.outputs(), log, {
    domain: cfg.domain,
    healthIntervalMs: cfg.healthIntervalMs,
    clientIp: http.clientIp,
    contextReady: () => link.context !== undefined,
    byRef: cfg.liveByRef,
    // The library says who may have what with each change; a library that still checks with accounts switched off
    // (it holds private decks) does so too, and its changes are recognised by that.
    checksAccess: () => cfg.accounts.on,
  });
  // A context refresh that is not part of applying a library delta (the library came back, or this process
  // restarted and fetched it for the first time) may hold settings the outputs have not seen: tell them to
  // refetch their config. The first successful refresh after start always does.
  let firstContext = true;
  link.onContext((prev, next) => {
    // Everything up to the copy's sequence is in it: answers to writes up to there need not wait (after a
    // restart of this process nothing would ever be relayed for them).
    if (next.seq !== undefined && next.seq > appliedSeq) {
      appliedSeq = next.seq;
      releaseWaiters();
    }
    if (changeRefresh) {
      firstContext = false;
      return;
    }
    const changed =
      !prev ||
      JSON.stringify([prev.settings, prev.fonts, prev.logo]) !==
        JSON.stringify([next.settings, next.fonts, next.logo]);
    if (firstContext || changed) sockets.broadcastConfigRefresh();
    firstContext = false;
  });
  // A rotated or removed output token closes that output's sockets (the library cannot reach them).
  link.onContext((prev, next) => {
    if (!prev) return;
    const now = new Map(next.settings.outputs.map((o) => [o.id, o.token]));
    for (const o of prev.settings.outputs)
      if (now.get(o.id) !== o.token)
        sockets.disconnectOutput(o.id, now.has(o.id) ? 'token-rotated' : 'removed');
  });

  let alone: LocksMsg['alone'];
  let forget: NodeJS.Timeout | undefined;
  const locks = (): LocksMsg => {
    const l = live.locks();
    return {
      t: 'locks',
      mode: live.state.mode,
      planId: l.planId,
      name: live.state.resolved?.plan.name.slice(0, 500),
      at: live.aside.started?.at,
      presentations: [...l.presentations],
      media: [...l.media],
      fonts: [...l.fonts],
      ...(alone ? { alone } : {}),
    };
  };
  const reportLocks = () => opts.onLocks?.(locks());
  live.onDelta((d) => {
    if (d.event.k === 'goLive' || d.event.k === 'endService') reportLocks();
  });
  live.onState(() => reportLocks());

  live.aside.onJobs((job) => link.tellLibrary(job));
  link.onUp(() => void live.aside.flush());

  let runs: readonly RoomLive[] = [];
  const liveCtx: LiveApiCtx = {
    cfg,
    auth,
    live,
    log,
    outputConfig: (id) => link.outputConfig(id),
    guestsEnabled: () => link.context?.settings.guests?.enabled === true,
    seenOf: (v, decks) => link.seenOf(v, decks),
    setAlone: (what) => {
      alone = what;
      clearTimeout(forget);
      // It says so every minute: one that has gone, or has no internet for long, is no longer known to run.
      if (what) {
        forget = setTimeout(() => {
          alone = undefined;
          reportLocks();
        }, 10 * 60_000);
        forget.unref();
      }
      reportLocks();
    },
    roomsNow: () => ({ here: room, live: runs }),
    healthExtra: () => ({
      library: link.state,
      processes: status.map((p) => ({ name: p.name, state: p.state, restarts: p.restarts })),
      librarySnapshotBytes: libraryStats?.snapshotBytes,
      diskFreeBytes: libraryStats?.diskFreeBytes,
      diskFloorBytes: libraryStats?.diskFloorBytes,
      collectedFiles: libraryStats?.collectedFiles,
      collectedBytes: libraryStats?.collectedBytes,
      lastCollectAt: libraryStats?.lastCollectAt,
      budgetLimitBytes: libraryStats?.budgetLimitBytes,
      budgetUsedBytes: libraryStats?.budgetUsedBytes,
      thumbBytes: libraryStats?.thumbBytes,
    }),
  };
  registerLiveApi(app, liveCtx);
  registerBandLive(app, liveCtx);
  app.route({
    method: 'GET',
    url: '/api/v1/files/:hash',
    config: { access: 'any', cap: 'view', guard: 'filtered' },
    handler: async (req, reply) => {
      const hash = (req.params as { hash: string }).hash;
      const f = /^[0-9a-f]{64}$/.test(hash) ? fileIndex().get(hash) : undefined;
      // `servedHere` sent everyone else to the library; the same answer as for a file that is not there.
      if (!f || (req.principal?.kind !== 'token' && !mayBooth(req.viewer))) throw notFound();
      const root = resolve(cfg.dataDir);
      const abs = resolve(root, f.path);
      if (!abs.startsWith(root + sep)) throw notFound();
      return sendStored(req, reply, abs, { hash, mime: f.mime }, 'private, max-age=31536000, immutable');
    },
  });
  app.route({
    method: 'GET',
    url: '/internal/diag',
    config: { access: 'public', cap: 'full', guard: 'none' },
    handler: async (req) => {
      if (req.headers[HEADER_INTERNAL] !== opts.secret) throw forbidden();
      const d = liveDiagOf(live, sockets);
      return {
        ...d,
        log: ring.snapshot(),
        extra: {
          ...d.extra,
          library: link.state,
          libraryError: link.lastError,
          contextTakenAt: link.context?.takenAt,
          proxy: proxy.stats,
        },
      };
    },
  });
  app.route({
    method: 'POST',
    url: '/internal/save-fixes',
    config: { access: 'public', cap: 'full', guard: 'none' },
    handler: async (req) => {
      if (req.headers[HEADER_INTERNAL] !== opts.secret) throw forbidden();
      const id = z.string().max(200);
      await live.saveNow(
        validate(z.object({ planId: id, decks: z.array(id).max(10_000) }).strict(), req.body),
      );
      return { ok: true };
    },
  });
  // d/svc 11 (`BENCH_PAGE_ON`): the venue bench page, operate sessions only; off, no route.
  if (cfg.benchPage ?? BENCH_PAGE_ON) registerBenchPage(app);
  app.route({
    method: ['GET', 'HEAD'],
    url: '/*',
    config: { access: 'public', cap: 'view', guard: 'none' },
    handler: (req, reply) => statics.serve(req, reply),
  });
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (roomOf(req, [room]) === undefined) return void socket.destroy();
    const host = http.effectiveHost(req);
    if (!http.hostOk(host)) {
      log.warn({ host }, 'websocket for an unknown host refused');
      socket.write('HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head);
  };
  // Behind the front door a WebSocket's connection comes from it (`takeSocket`), never over loopback.
  if (opts.door) app.server.on('upgrade', (_req, socket) => socket.destroy());
  else app.server.on('upgrade', upgrade);

  await app.ready();
  live.start();
  sockets.start();
  // Know the output tokens and settings before taking connections: a fresh live.db has no copy yet.
  if (opts.libraryUrl) {
    link.setLibrary(opts.libraryUrl, 'up');
    await withTimeout(link.refreshContext(), 2000);
  }
  // A previous live process may still be letting go of the port (it was just killed): wait briefly
  // rather than crash and burn a restart from the budget.
  const listen = opts.door ? { port: 0, host: '127.0.0.1' } : { port: cfg.port, host: cfg.host };
  await waitForPort(listen.port, listen.host, 5000);
  await app.listen(listen);
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : cfg.port;
  const url = localUrl(listen.host, port);
  log.info(
    { port, domain: cfg.domain, data: cfg.dataDir, seq: live.state.seq, mode: live.state.mode },
    'ordo hub (live process) listening',
  );
  reportLocks();

  let closed = false;
  return {
    app,
    routes: http.routes,
    cfg,
    live,
    link,
    sockets,
    proxy,
    log,
    url,
    setLibrary: (u, state) => link.setLibrary(u, state),
    setLibraryStats(s) {
      libraryStats = s;
    },
    setLives: (l) => {
      runs = l;
      sockets.setLives(l);
    },
    applyHubEvent: (raw) => void applyHubEventTo(live, raw, log),
    setStatus(p) {
      status = p;
    },
    onLibraryChanges(all, seq, access) {
      const changes = changesIn(room, all);
      pendingChanges.push({ changes, seq, access });
      void drainChanges();
    },
    libraryApplied,
    locks,
    takeSocket(m, socket) {
      const req = new IncomingMessage(socket);
      Object.assign(req, { method: m.req.method, url: m.req.url, headers: m.req.headers });
      req.httpVersion = '1.1';
      upgrade(req, socket, Buffer.from(m.head));
    },
    crash() {
      if (closed) return;
      closed = true;
      live.stop();
    },
    async close() {
      if (closed) return;
      closed = true;
      link.stop();
      for (const w of [...seqWaiters]) w.done();
      live.stop();
      const closing = sockets.close().catch(() => undefined);
      await withTimeout(closing, 250);
      for (const ws of sockets.wss.clients) ws.terminate();
      await withTimeout(app.close(), 1000, () => log.warn('http server did not close in time'));
      proxy.close();
      liveDb.close();
      shared?.close();
    },
  };
}
