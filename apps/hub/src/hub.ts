import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAIN_ROOM, type ResolvedPlaylist } from '@ordo/domain';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { Auth } from './auth.ts';
import { Backups } from './backup.ts';
import { logAccounts } from './access.ts';
import { type HubConfig, loadConfig, logPrerender, logSwitch, movingOn } from './config.ts';
import { type DB, openDb } from './db.ts';
import { DISK_MEASURE_MS, DiskFloor } from './diskfloor.ts';
import { Collector, RefBackfill } from './collect.ts';
import { applyHubEvent } from './hubevents.ts';
import { saveAside } from './livefixes.ts';
import { keepServiceCopy } from './services.ts';
import { errorMessage } from './errors.ts';
import { outputFonts } from './fonts/bundled.ts';
import { FontService } from './fonts/service.ts';
import { createHttpApp, type RouteInfo, withTimeout } from './http.ts';
import { ImportService } from './imports.ts';
import { JobQueue } from './jobs.ts';
import { JobPacing } from './pacing.ts';
import { cpuPool } from './pool.ts';
import { PrerenderKeys } from './prerenderkeys.ts';
import { PrerenderStore } from './prerenders.ts';
import { ThumbStore } from './thumbs.ts';
import { SlideFiles } from './slidefiles.ts';
import { changesIn, Library } from './library.ts';
import { phonesSwitch } from './librarysettings.ts';
import { LiveService } from './live.ts';
import { librarySource } from './livesource.ts';
import { liveFiles, type LiveView } from './liveview.ts';
import { contextMediaIds, forOutputs } from './librarylink.ts';
import { LibraryStatsCache, roughSizes } from './libstats.ts';
import { createLogger, LogRing } from './log.ts';
import { MediaService } from './media/service.ts';
import { LoopsMove } from './loopsmove.ts';
import { RevisionTitleBackfill } from './revisions.ts';
import { cleanupStaleUploads } from './uploadCleanup.ts';
import type { LibraryApiCtx, LiveApiCtx } from './routeKit.ts';
import { type LiveDiag, registerLiveApi } from './routes-live.ts';
import { registerApiNotFound, registerLibraryApi } from './routes.ts';
import { registerBandLive } from './bandlive.ts';
import { BENCH_PAGE_ON, registerBenchPage } from './benchPage.ts';
import { registerAccountRoutes } from './routes-accounts.ts';
import { registerBandRoutes } from './routes-band.ts';
import { registerBoothRoutes } from './routes-booth.ts';
import { registerShareRoutes } from './routes-shares.ts';
import { startTrash } from './trash.ts';
import { StaticApps } from './static.ts';
import { Store } from './store.ts';
import { SocketHub } from './ws.ts';

export { checkRouteAccess, type RouteInfo } from './http.ts';

const NO_MEDIA: ReadonlySet<string> = new Set();

export type Hub = {
  app: FastifyInstance;
  routes: RouteInfo[];
  cfg: HubConfig;
  db: DB;
  lib: Library;
  store: Store;
  auth: Auth;
  jobs: JobQueue;
  media: MediaService;
  fonts: FontService;
  imports: ImportService;
  live: LiveService;
  sockets: SocketHub;
  backups: Backups;
  /** The one-off summary of the revisions that have none (the History list reads summaries): paced, waits for End service. */
  revisionTitles: RevisionTitleBackfill;
  log: Logger;
  ring: LogRing;
  /** The keys of pre-rendered slides (computed at save; the recompute and safety-net jobs). */
  prerenderKeys: PrerenderKeys;
  /** The pictures of pre-rendered slides. */
  prerenders: PrerenderStore;
  thumbs: ThumbStore;
  /** The collection of content files nothing names (design/29: mark and sweep, 31 days, report mode by default). */
  collector: Collector;
  /** The one-off scan of revisions saved before the references index (two minutes after the start). */
  backfill: RefBackfill;
  /** The venue time zone: settings.general.timeZone, falling back to ORDO_TZ. Backups and countdowns share it. */
  timeZone(): string;
  /** Listen on cfg.host:cfg.port (or the given port); returns the base URL. */
  listen(port?: number): Promise<string>;
  close(): Promise<void>;
};

/** settings.general.timeZone when Intl knows it, else the configured fallback. */
export function venueTimeZone(fromSettings: string | undefined, fallback: string): string {
  for (const tz of [fromSettings, fallback]) {
    if (!tz) continue;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    } catch {
      /* unknown zone */
    }
  }
  return 'UTC';
}

/** The live side's diagnostics, read in-process. */
export function liveDiagOf(live: LiveService, sockets: SocketHub): LiveDiag {
  return {
    journal: live.rows.journalTail(500),
    health: sockets.healthTable(),
    sockets: sockets.size,
    seq: live.state.seq,
    mode: live.state.mode,
    playlist: live.state.resolved?.playlist.name,
    extra: {
      restoreWarnings: live.restoreWarnings,
      degraded: live.state.resolved?.degraded,
      socketLimitClosures: sockets.limitClosures,
    },
  };
}

/**
 * The whole hub in one process: tests, `--single`, and ORDO_SINGLE_PROCESS=1. Production runs the same
 * parts split over two supervised processes (supervisor.ts, liveproc.ts, libproc.ts). Nothing listens
 * until `listen()`.
 */
export async function createHub(overrides: Partial<HubConfig> = {}): Promise<Hub> {
  const cfg: HubConfig = { ...loadConfig(process.env), ...overrides };
  mkdirSync(cfg.dataDir, { recursive: true });
  const ring = new LogRing(2000);
  const log = createLogger({ level: cfg.logLevel, stdout: cfg.logToStdout, ring });

  const db = openDb(join(cfg.dataDir, 'ordo.db'));
  const lib = new Library(db, {
    timeZone: cfg.timeZone,
    embeddedFonts: cfg.embeddedFonts.on,
    accounts: cfg.accounts.on,
  });
  logAccounts(cfg.accounts, lib, log);
  if (cfg.driveWarning) log.warn({}, cfg.driveWarning);
  const store = new Store(cfg.dataDir, lib);
  await store.init();
  // The free-space floor (design/29 A25, W44): the routes that store a file ask it; measured now and every 30 s.
  if (cfg.minFreeWarning) log.warn(cfg.minFreeWarning);
  const disk = new DiskFloor(cfg.dataDir, {
    statfs: cfg.statfs,
    minFreeBytes: cfg.minFreeBytes,
    warn: (m) => log.warn(m),
  });
  void disk.state();
  let stopTrash: (() => void) | undefined;
  let stopThumbs: (() => void) | undefined;
  const diskTimer = setInterval(() => void disk.state(), DISK_MEASURE_MS);
  diskTimer.unref();
  const auth = new Auth(db, lib, log, {
    accounts: cfg.accounts.on,
    live: () => live.state.mode === 'live',
  });
  if (cfg.devPin) await auth.devSetup(cfg.devPin);
  // Phones (design/24 "Feature flags are settings"): cached here, followed on the settings change.
  const phones = phonesSwitch(lib);
  const pacing = new JobPacing({
    graceMs: cfg.paceGraceMs,
    holdImports: cfg.holdImports,
    enabled: phones.enabled(),
  });
  const jobs = new JobQueue(
    db,
    log,
    cfg.jobs,
    (job) => lib.emit([{ kind: 'job', id: job.id, entity: job }]),
    {
      pacing,
      access: lib.access,
      notifyMany: (all) => lib.emit(all.map((job) => ({ kind: 'job' as const, id: job.id, entity: job }))),
    },
  );
  phones.onChange((on) => jobs.setPhones(on));
  const media = new MediaService(lib, store, jobs, cfg, log);
  const fonts = new FontService(lib, store, jobs, cfg, log, () => live.state.mode === 'live');
  const imports = new ImportService(
    lib,
    store,
    jobs,
    media,
    cfg,
    log,
    // A service has a copy of its own (design/39 §6): an import may write a deck that is live, unless this hub holds them.
    (id) => pacing.importsWait() && live.locks().presentations.has(id),
    disk,
    () => pacing.importsWait(),
  );
  // the picture keys job is made below; the source asks it at goLive
  let keysJob: PrerenderKeys | undefined;
  const live = new LiveService(
    db,
    librarySource(lib, () => keysJob),
    log,
    {
      snapshotIntervalMs: cfg.snapshotIntervalMs,
      byRef: cfg.liveByRef,
      prerender: { ...cfg.prerender, moving: movingOn(cfg) },
      keepCopy: (id, json) => keepServiceCopy(cfg.dataDir, id, json, log),
    },
  );
  if (cfg.liveByRefWarning) log.warn({}, cfg.liveByRefWarning);
  logPrerender(cfg.prerender, log, true);
  logSwitch(cfg.prerenderMoving, 'ORDO_PRERENDER_MOVING', log);
  logSwitch(cfg.embeddedFonts, 'ORDO_EMBEDDED_FONTS', log);
  logSwitch(cfg.browserFonts, 'ORDO_BROWSER_FONTS', log);
  const timeZone = () => venueTimeZone(lib.getSetting('general').timeZone, cfg.timeZone);
  const backups = new Backups(db, lib, { dataDir: cfg.dataDir, timeZone }, log);
  const revisionTitles = new RevisionTitleBackfill(lib.summaries, { live: () => live.state.mode, log });
  const loops = new LoopsMove(lib, backups, { known: () => true, live: () => live.state.mode, log });
  const statics = new StaticApps(cfg.appsDir, cfg.domain);

  const http = await createHttpApp({
    cfg,
    log,
    auth: () => auth,
    phonesEnabled: phones.enabled,
    access: lib.access,
  });
  const app = http.app;
  const sockets = new SocketHub(auth, live, () => lib.getSetting('outputs'), log, {
    domain: cfg.domain,
    healthIntervalMs: cfg.healthIntervalMs,
    clientIp: http.clientIp,
    byRef: cfg.liveByRef,
    checksAccess: () => lib.access.on,
  });
  // Outputs hear of what their config holds: settings, fonts and the logo media.
  lib.onChange((changes, _seq, access) => {
    // The media the settings name, read only for a batch that has a media change.
    const ids = changes.some((c) => c.kind === 'media')
      ? contextMediaIds({ general: lib.getSetting('general'), looks: lib.getSetting('looks') })
      : NO_MEDIA;
    // Whoever lost their access goes first: none of the changes that came with it reaches them.
    if (access) sockets.accessChanged(access);
    sockets.broadcastLibrary(changesIn(MAIN_ROOM, changes), (ch) => forOutputs(ch, ids));
  });

  const prerenderKeys = new PrerenderKeys(lib, store, cpuPool, {
    live: () => live.state.mode,
    log,
    open: () => cfg.prerender.store,
    moving: () => movingOn(cfg),
  });
  keysJob = prerenderKeys;
  // One process: the service's state is always known.
  let served: { of?: ResolvedPlaylist; files: ReadonlyMap<string, unknown> } = { files: new Map() };
  const liveView: LiveView = {
    locks: () => live.locks(),
    mode: () => live.state.mode,
    known: () => true,
    serves(hash) {
      const of = live.state.mode === 'live' ? live.state.resolved : undefined;
      if (served.of !== of) served = { of, files: liveFiles(of, undefined) };
      return served.files.has(hash);
    },
  };
  const prerenders = new PrerenderStore(lib, store, liveView, { log, open: () => cfg.prerender.store });
  const thumbs = new ThumbStore(cfg.dataDir, liveView, log);
  // A picture accepted for a key of the running service goes straight to the live loop (one process).
  prerenders.onAccepted((e) =>
    applyHubEvent(
      live,
      {
        k: 'prerender.add',
        presentationId: e.presentationId,
        slideId: e.slideId,
        key: e.key,
        size: e.size,
        file: e.file.hash,
      },
      log,
    ),
  );
  const backfill = new RefBackfill(lib, { live: () => live.state.mode, log });
  const collector = new Collector(lib, store, {
    mode: cfg.collect,
    live: () => (live.state.mode === 'live' && lib.services.recent() ? 'live' : 'idle'),
    known: () => true,
    timeZone,
    log,
    schedule: cfg.scheduleBackups,
  });
  const hub: Hub = {
    app,
    prerenderKeys,
    prerenders,
    thumbs,
    collector,
    backfill,
    routes: http.routes,
    cfg,
    db,
    lib,
    store,
    auth,
    jobs,
    media,
    fonts,
    imports,
    live,
    sockets,
    backups,
    revisionTitles,
    log,
    ring,
    timeZone,
    async listen(port?: number) {
      // Every reader of the font list (the route, the live process's context, goLive) answers from the finished
      // list: the bundled fonts are registered before the first request, at most `fontsWaitMs`.
      await fonts.settled(cfg.fontsWaitMs);
      await app.listen({ port: port ?? cfg.port, host: cfg.host });
      lib.tellUntold();
      const addr = app.server.address();
      const p = typeof addr === 'object' && addr ? addr.port : (port ?? cfg.port);
      log.info({ port: p, domain: cfg.domain, data: cfg.dataDir }, 'ordo hub listening');
      return `http://127.0.0.1:${p}`;
    },
    async close() {
      // Order matters for a restart during a service: stop the timers, abort jobs (their child processes
      // die with the abort signal), snapshot the live state, and only then drop the sockets: the clients
      // get a `bye` and are terminated without waiting for a close handshake a stuck client never sends.
      backups.stop();
      revisionTitles.stop();
      loops.stop();
      prerenderKeys.stop();
      backfill.stop();
      collector.stop();
      stopTrash?.();
      stopThumbs?.();
      fonts.stop();
      clearInterval(diskTimer);
      await withTimeout(jobs.stop(), 1500, () => log.warn('jobs did not stop in time'));
      live.stop();
      const closing = sockets.close().catch((e) => log.warn({ err: errorMessage(e) }, 'socket close failed'));
      await withTimeout(closing, 250);
      for (const ws of sockets.wss.clients) ws.terminate();
      await withTimeout(closing, 250, () => log.warn('websocket server did not close in time'));
      await withTimeout(app.close(), 1000, () => log.warn('http server did not close in time'));
      db.close();
    },
  };

  const libCtx: LibraryApiCtx = {
    cfg,
    lib,
    auth,
    store,
    jobs,
    media,
    fonts,
    imports,
    backups,
    log,
    ring,
    disk,
    slideFiles: new SlideFiles(lib, store, cpuPool),
    prerenderKeys,
    prerenders,
    thumbs,
    live: liveView,
    disconnectOutput: (id, reason) => sockets.disconnectOutput(id, reason),
    liveDiag: async () => liveDiagOf(live, sockets),
  };
  // Hub health reports the library snapshot's size (design/27 §3.4), measured at most every 5 s.
  const libStats = new LibraryStatsCache(lib, log);
  const liveCtx: LiveApiCtx = {
    cfg,
    auth,
    live,
    log,
    guestsEnabled: () => lib.getSettings().guests?.enabled === true,
    seenOf: async (v, decks) => lib.access.toldInService(v, decks),
    healthExtra: () => {
      const sizes = {
        librarySnapshotBytes: libStats.get().snapshotBytes,
        ...disk.healthFields(),
        ...collector.healthFields(),
        ...prerenders.healthFields(),
        ...thumbs.healthFields(),
      };
      return lib.access.on ? roughSizes(sizes) : sizes;
    },
    outputConfig: (outputId) => {
      const s = lib.getSettings();
      const output = s.outputs.find((o) => o.id === outputId);
      if (!output) return undefined;
      const { token: _t, ...out } = output;
      const logo = s.general.logoMediaId ? lib.media.get(s.general.logoMediaId) : undefined;
      return {
        output: out,
        looks: s.looks,
        audio: s.audio,
        general: s.general,
        logo,
        motion: s.motion,
        fonts: outputFonts(lib.fonts.drawnFonts(), s.looks, (f) => lib.fonts.namesFontFamily(f)),
      };
    },
  };
  registerLiveApi(app, liveCtx);
  registerBandLive(app, liveCtx);
  live.aside.onJobs((job) => saveAside(libCtx, job));
  registerLibraryApi(app, libCtx);
  registerAccountRoutes(app, libCtx);
  registerBoothRoutes(app, libCtx);
  registerShareRoutes(app, libCtx);
  registerBandRoutes(app, libCtx);
  registerApiNotFound(app);
  // d/svc 11 (`BENCH_PAGE_ON`): the venue bench page, operate sessions only; off, no route.
  if (cfg.benchPage ?? BENCH_PAGE_ON) registerBenchPage(app);
  app.route({
    method: ['GET', 'HEAD'],
    url: '/*',
    config: { access: 'public', cap: 'view', guard: 'none' },
    handler: (req, reply) => statics.serve(req, reply),
  });
  app.server.on('upgrade', (req, socket, head) => {
    const host = http.effectiveHost(req);
    if (!http.hostOk(host)) {
      log.warn({ host }, 'websocket for an unknown host refused');
      socket.write('HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head);
  });
  // A time-zone change in settings re-arms the nightly backup for the new zone.
  lib.onChange((changes) => {
    if (cfg.scheduleBackups && changes.some((c) => c.kind === 'settings' && c.id === 'general'))
      backups.schedule();
  });

  await app.ready();
  await cleanupStaleUploads(hub).catch((e) => log.warn({ err: errorMessage(e) }, 'upload cleanup failed'));
  live.start();
  // Jobs paced while live (design/28 §5.3): the mode at start first, so a restart during a service never
  // relaunches a held job; then every goLive and End service.
  jobs.onLiveMode(live.state.mode);
  live.onDelta(() => {
    jobs.onLiveMode(live.state.mode);
    prerenderKeys.onLiveMode(live.state.mode);
    backfill.onLiveMode(live.state.mode);
    collector.onLiveMode(live.state.mode);
    revisionTitles.onLiveMode(live.state.mode);
  });
  live.onState((s) => {
    jobs.onLiveMode(s.mode);
    prerenderKeys.onLiveMode(s.mode);
    backfill.onLiveMode(s.mode);
    collector.onLiveMode(s.mode);
    revisionTitles.onLiveMode(s.mode);
    loops.onLiveMode();
  });
  jobs.start();
  prerenderKeys.start();
  backfill.start();
  collector.start();
  sockets.start();
  if (cfg.scheduleBackups) backups.schedule();
  revisionTitles.start();
  loops.start();
  stopTrash = startTrash(libCtx);
  stopThumbs = thumbs.start();
  return hub;
}
