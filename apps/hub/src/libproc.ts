/**
 * The library process (design/25 "Hub"): HTTP API, SQLite library, media jobs, imports, backups. It
 * listens on loopback only, behind the live process's proxy, and answers only requests carrying the
 * per-boot internal secret. It never serves WebSockets, the live state or the apps: a crash here costs
 * the editor a second, never the service.
 *
 * Internal endpoints for the live process (`/internal/*`, secret required):
 * - GET /internal/context: every setting (with output tokens), the output-config fonts, the logo media.
 * - GET /internal/golive/:playlistId: the stored playlist, its stored presentations (unvalidated: the live
 *   process validates and quarantines), the media they reference, the geometry files their shapes name
 *   (`ShapeGeom.ref`), fonts, looks and general settings.
 * - POST /internal/seen: which of the running service's decks a person without Booth may see.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isGeomFileRef, LiveFixes, MAIN_ROOM, type Playlist } from '@ordo/domain';
import { BoothLevel } from '@ordo/protocol';
import type { FastifyInstance, RouteHandlerMethod } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { Auth } from './auth.ts';
import { Backups } from './backup.ts';
import { LoopsMove } from './loopsmove.ts';
import { type AccessNotice, logAccounts } from './access.ts';
import { type HubConfig, loadConfig, logPrerender, logSwitch, movingOn } from './config.ts';
import { type DB, openDb } from './db.ts';
import { DISK_MEASURE_MS, DiskFloor } from './diskfloor.ts';
import { errorMessage, gone } from './errors.ts';
import { saveAside } from './livefixes.ts';
import { ServiceEnd, ServiceMore, ServiceStart } from './services.ts';
import { outputFonts } from './fonts/bundled.ts';
import { FontService, MATCH_RELEASE_MS } from './fonts/service.ts';
import { venueTimeZone } from './hub.ts';
import { createHttpApp, HEADER_INTERNAL, HEADER_LIBRARY_SEQ, type RouteInfo, withTimeout } from './http.ts';
import { ImportService } from './imports.ts';
import { DEFAULT_LIVE_ID, type LocksMsg, type ProcessStatus } from './ipc.ts';
import { JobQueue } from './jobs.ts';
import { JobPacing } from './pacing.ts';
import { type Change, Library } from './library.ts';
import { phonesSwitch } from './librarysettings.ts';
import { type LibraryStats, LibraryStatsCache, roughSizes } from './libstats.ts';
import { createLogger, LogRing } from './log.ts';
import { MediaService } from './media/service.ts';
import { cpuPool } from './pool.ts';
import { RevisionTitleBackfill } from './revisions.ts';
import { PrerenderKeys } from './prerenderkeys.ts';
import { Collector, RefBackfill } from './collect.ts';
import {
  boothRows,
  carried,
  type LiveView,
  mediaIdsIn,
  playlistPresentationIds,
  servicePlaylist,
} from './liveview.ts';
import { goLiveExtras, PrerenderStore } from './prerenders.ts';
import { ThumbStore } from './thumbs.ts';
import { SlideFiles } from './slidefiles.ts';
import { cleanupStaleUploads } from './uploadCleanup.ts';
import { type LibraryApiCtx, roomIds } from './routeKit.ts';
import type { LiveDiag } from './routes-live.ts';
import { registerApiNotFound, registerLibraryApi } from './routes.ts';
import { registerAccountRoutes } from './routes-accounts.ts';
import { registerBandRoutes } from './routes-band.ts';
import { registerBoothRoutes } from './routes-booth.ts';
import { registerShareRoutes } from './routes-shares.ts';
import { startTrash } from './trash.ts';
import { roomNamed } from './roomof.ts';
import { Store } from './store.ts';
import { validate } from './validate.ts';

/**
 * The geometry files a stored value names (`ShapeGeom.ref` of shapes and masks, design/27 §3.1): every
 * string `ref` that is a SHA-256 name, at most `max`.
 */
export function geomRefsIn(value: unknown, out = new Set<string>(), max = 20_000, depth = 0): Set<string> {
  if (depth > 64 || value === null || typeof value !== 'object' || out.size >= max) return out;
  if (Array.isArray(value)) {
    for (const v of value) geomRefsIn(v, out, max, depth + 1);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === 'ref' && isGeomFileRef(v)) {
      if (out.size < max) out.add(v);
    } else if (typeof v === 'object') geomRefsIn(v, out, max, depth + 1);
  }
  return out;
}

/** The most items, and about the most JSON, of a change of access sent to the live process at once. */
const CHANGES_PER_PART = 25;
const CHANGES_PART_SIZE = 1_000_000;

/** POST /internal/seen: a person as the live process knows them, and the decks it asks about. */
const Id = z.string().min(1).max(200);
const PersonViewer = z
  .object({
    kind: z.literal('person'),
    id: Id,
    decks: z.boolean(),
    booth: BoothLevel,
    admin: z.boolean(),
    teams: z.array(Id).max(1000),
    manages: z.array(Id).max(1000).optional(),
  })
  .strict();
const SeenReq = z.object({ viewer: PersonViewer, decks: z.array(Id).max(10_000) }).strict();

/** POST /internal/service: that a service began or ended, or what was changed in it and by whose rights it is saved. */
const FixesReq = z
  .object({
    fixes: LiveFixes,
    viewer: z.union([PersonViewer, z.object({ kind: z.enum(['none', 'pin']) }).strict()]),
    savedBy: z.string().max(400),
    service: z.string().max(64).optional(),
  })
  .strict();
const AsideReq = z.union([ServiceStart, ServiceMore, ServiceEnd, FixesReq]);
/** After a restart during the service nothing says what was changed, so all its words are sent. */
const FIXES_BODY_LIMIT = 64 * 1024 * 1024;

/** Well under what a live process gives the library to answer a Go live (`FETCH_TIMEOUT_MS`). */
const SAVE_ELSEWHERE_MS = 800;

/** How long after a library change its size is measured for hub health (changes in between share it). */
const STATS_DELAY_MS = 3000;

export type LibraryProcess = {
  app: FastifyInstance;
  /** Every route with its access role and lowest cap (phones-routes.test.ts). */
  routes: RouteInfo[];
  cfg: HubConfig;
  db: DB;
  lib: Library;
  jobs: JobQueue;
  /** The one-off summary of the revisions that have none (the History list reads summaries; library process only). */
  revisionTitles: RevisionTitleBackfill;
  log: Logger;
  url: string;
  /** The collection of content files nothing names. */
  collector: Collector;
  /** Apply the live process's locks (relayed by the supervisor). */
  setLocks(m: LocksMsg): void;
  /** Where a live process is; `id` where there may be several. */
  setLiveUrl(url: string | undefined, id?: string): void;
  setStatus(p: ProcessStatus[]): void;
  close(): Promise<void>;
};

export async function createLibraryProcess(
  overrides: Partial<HubConfig>,
  opts: {
    secret: string;
    onChanges?: (changes: Change[], seq: number, access?: AccessNotice) => void;
    /** The library's size for hub health (design/27 §3.4): at start, then after changes, every few seconds. */
    onStats?: (s: LibraryStats) => void;
    /** A picture accepted for a key of the running service, as the `prerender.add` event the live loop applies (step 7). */
    onPrerenderAdd?: (event: unknown) => void;
    /**
     * The live service's locks as last reported (ORDO_LIVE_LOCKS, set by the supervisor for a restarted
     * library): applied before the job queue starts, so a library restarted during a service holds the
     * heavy jobs it holds (design/28 §5.3) instead of relaunching one that was interrupted.
     */
    initialLocks?: LocksMsg;
    /** The rooms there are: at the start, and when one is added or removed. */
    onRooms?: (ids: string[]) => void;
    /** How long the files of a removed font match stay (default `MATCH_RELEASE_MS`; tests set less). */
    fontReleaseMs?: number;
  },
): Promise<LibraryProcess> {
  const cfg: HubConfig = { ...loadConfig(process.env), ...overrides };
  mkdirSync(cfg.dataDir, { recursive: true });
  const ring = new LogRing(2000);
  const log = createLogger({ level: cfg.logLevel, stdout: cfg.logToStdout, ring, proc: 'library' });
  // The sentence for an explicit off is the library process's; the live process logs the warning only.
  logPrerender(cfg.prerender, log, true);
  logSwitch(cfg.prerenderMoving, 'ORDO_PRERENDER_MOVING', log);
  logSwitch(cfg.embeddedFonts, 'ORDO_EMBEDDED_FONTS', log);

  // f-bar-1's lane (a service's pool tasks ahead of an import's) only with the embedded faces it is for: off, 0.13.0's order.
  cpuPool().serviceFirst = cfg.embeddedFonts.on;
  const db = openDb(join(cfg.dataDir, 'ordo.db'));
  const lib = new Library(db, {
    timeZone: cfg.timeZone,
    embeddedFonts: cfg.embeddedFonts.on,
    accounts: cfg.accounts.on,
  });
  opts.onRooms?.(roomIds(lib));
  logAccounts(cfg.accounts, lib, log);
  if (cfg.driveWarning) log.warn({}, cfg.driveWarning);
  const store = new Store(cfg.dataDir, lib);
  await store.init();
  // The free-space floor (design/29 A25, W44): only this process stores files, so only this process asks it.
  if (cfg.minFreeWarning) log.warn(cfg.minFreeWarning);
  const disk = new DiskFloor(cfg.dataDir, {
    statfs: cfg.statfs,
    minFreeBytes: cfg.minFreeBytes,
    warn: (m) => log.warn(m),
  });
  const auth = new Auth(db, lib, log, {
    accounts: cfg.accounts.on,
    live: () => liveView.mode() === 'live',
  });
  if (cfg.devPin) await auth.devSetup(cfg.devPin);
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
  const fonts = new FontService(
    lib,
    store,
    jobs,
    cfg,
    log,
    () => !liveView.known() || liveView.mode() === 'live',
    opts.fontReleaseMs ?? MATCH_RELEASE_MS,
  );
  const imports = new ImportService(
    lib,
    store,
    jobs,
    media,
    cfg,
    log,
    // A service has a copy of its own (design/39 §6): an import may write a deck that is live, unless this hub holds them.
    (id) => pacing.importsWait() && liveView.locks().presentations.has(id),
    disk,
    // 0.16.0 HD-5: the finish-later job waits while a service is live or in its grace (as hub.ts; review live-3).
    () => pacing.importsWait(),
  );
  const timeZone = () => venueTimeZone(lib.getSetting('general').timeZone, cfg.timeZone);
  const backups = new Backups(db, lib, { dataDir: cfg.dataDir, timeZone }, log);

  // The live service's locks, as last reported (idle until the live process says otherwise).
  let locks: LocksMsg = opts.initialLocks ?? {
    t: 'locks',
    mode: 'idle',
    presentations: [],
    media: [],
    fonts: [],
  };
  const setsOf = (m: LocksMsg) => ({
    presentations: new Set(m.presentations),
    media: new Set(m.media),
    fonts: new Set(Array.isArray(m.fonts) ? m.fonts : []),
    ...(m.playlists ? { playlists: new Set(m.playlists) } : {}),
  });
  let lockSets = setsOf(locks);
  // Known once the supervisor has said so (a restarted library is told with ORDO_LIVE_LOCKS), not before.
  let known = !!opts.initialLocks;
  const liveView: LiveView = {
    locks: () => ({ playlistId: locks.playlistId, ...lockSets }),
    mode: () => locks.mode,
    known: () => known,
  };
  const liveUrls = new Map<string, string>();
  const prerenderKeys = new PrerenderKeys(lib, store, cpuPool, {
    live: () => locks.mode,
    log,
    open: () => cfg.prerender.store,
    moving: () => movingOn(cfg),
  });
  const prerenders = new PrerenderStore(lib, store, liveView, { log, open: () => cfg.prerender.store });
  const thumbs = new ThumbStore(cfg.dataDir, liveView, log);
  const backfill = new RefBackfill(lib, { live: () => locks.mode, log });
  const collector = new Collector(lib, store, {
    mode: cfg.collect,
    live: () => (locks.mode === 'live' && lib.services.recent() ? 'live' : 'idle'),
    known: () => known,
    timeZone,
    log,
    schedule: cfg.scheduleBackups,
    onRun: () => reportStats(),
  });
  const revisionTitles = new RevisionTitleBackfill(lib.summaries, { live: () => locks.mode, log });
  const loops = new LoopsMove(lib, backups, { known: () => known, live: () => locks.mode, log });
  const libStats = new LibraryStatsCache(lib, log, { minIntervalMs: 0 });
  let status: ProcessStatus[] = [];

  const http = await createHttpApp({
    cfg,
    log,
    auth: () => auth,
    behindLiveProxy: { secret: opts.secret },
    phonesEnabled: phones.enabled,
    access: lib.access,
  });
  const app = http.app;
  const ctx: LibraryApiCtx = {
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
    // The live process notices token changes in its settings copy and closes those sockets itself.
    disconnectOutput: () => undefined,
    liveDiag: async () => {
      const ask = async (url: string | undefined): Promise<LiveDiag | undefined> => {
        if (!url) return undefined;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2000);
        try {
          const res = await fetch(`${url}/internal/diag`, {
            headers: { [HEADER_INTERNAL]: opts.secret },
            signal: ctrl.signal,
          });
          return res.ok ? ((await res.json()) as LiveDiag) : undefined;
        } catch {
          return undefined;
        } finally {
          clearTimeout(t);
        }
      };
      const main = ask(liveUrls.get(DEFAULT_LIVE_ID));
      const ids = [...liveUrls.keys()].filter((id) => id !== DEFAULT_LIVE_ID);
      if (!ids.length) return main;
      const others = Promise.all(ids.map(async (id) => [id, (await ask(liveUrls.get(id))) ?? null] as const));
      const d = await main;
      return d && { ...d, extra: { ...d.extra, others: Object.fromEntries(await others) } };
    },
    ...(opts.onRooms ? { roomsChanged: () => opts.onRooms?.(roomIds(lib)) } : {}),
    diagExtra: () => ({ processes: status, cpuPool: cpuPool().stats(), library: libStats.get() }),
  };
  prerenders.onAccepted((e) =>
    opts.onPrerenderAdd?.({
      k: 'prerender.add',
      presentationId: e.presentationId,
      slideId: e.slideId,
      key: e.key,
      size: e.size,
      file: e.file.hash,
    }),
  );
  registerLibraryApi(app, ctx);
  registerAccountRoutes(app, ctx);
  registerBoothRoutes(app, ctx);
  registerShareRoutes(app, ctx);
  registerBandRoutes(app, ctx);
  // Read-your-writes through the live process: every answer to a write carries the library sequence after
  // it, and the live proxy holds that answer until the live process has applied the changes up to it
  // (its context copy refreshed, the delta broadcast). A PUT /settings/looks followed at once by an
  // output's GET /output/config then sees the new look.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS')
      reply.header(HEADER_LIBRARY_SEQ, String(lib.seq()));
    return payload;
  });

  const route = (url: string, handler: RouteHandlerMethod, method: 'GET' | 'POST' = 'GET') =>
    app.route({ method, url, config: { access: 'public', cap: 'full', guard: 'none' }, handler });
  route('/internal/context', async (req) => {
    const settings = lib.getSettings(roomNamed(req.raw) ?? MAIN_ROOM);
    const logoId = settings.general.logoMediaId;
    return {
      settings,
      // What outputs receive through their config: every face but the CJK fallbacks (design/27 §10).
      fonts: outputFonts(lib.fonts.drawnFonts(), settings.looks, (f) => lib.fonts.namesFontFamily(f)),
      logo: logoId ? lib.media.get(logoId) : undefined,
      // Everything up to this library sequence is in this copy (the live proxy's read-your-writes barrier).
      seq: lib.seq(),
    };
  });
  app.route({
    method: 'POST',
    url: '/internal/seen',
    config: { access: 'public', cap: 'full', guard: 'none' },
    handler: async (req) => {
      const b = validate(SeenReq, req.body);
      return { decks: lib.access.toldInService(b.viewer, b.decks) };
    },
  });
  app.route({
    method: 'POST',
    url: '/internal/service',
    config: { access: 'public', cap: 'full', guard: 'none' },
    bodyLimit: FIXES_BODY_LIMIT,
    handler: async (req) => {
      return { ok: true, saved: await saveAside(ctx, validate(AsideReq, req.body)) };
    },
  });
  /**
   * A song fixed live in one room is fixed for the other (design/39 S2): what was changed in the services that run elsewhere
   * is saved before a Go live reads these decks. For as long as `SAVE_ELSEWHERE_MS`: Go live waits for no other room.
   */
  const saveElsewhere = async (room: string, playlistId: string, decks: readonly string[]) => {
    const urls = [...liveUrls].filter(([id]) => id !== room);
    if (locks.mode !== 'live') return;
    await Promise.all(
      urls.map(async ([id, url]) => {
        try {
          const res = await fetch(`${url}/internal/save-fixes`, {
            method: 'POST',
            headers: { [HEADER_INTERNAL]: opts.secret, 'content-type': 'application/json' },
            body: JSON.stringify({ playlistId, decks }),
            signal: AbortSignal.timeout(SAVE_ELSEWHERE_MS),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch (e) {
          log.warn({ room: id, err: errorMessage(e) }, 'going live without what was changed in another room');
        }
      }),
    );
  };
  /** A few rows for a service that runs already (design/42 step 7): nothing is filled and nobody is asked to save. */
  route(
    '/internal/golive',
    async (req) =>
      goLiveBundle(
        boothRows(lib, carried(req.body as Playlist, lib)),
        roomNamed(req.raw) ?? MAIN_ROOM,
        new Set(),
      ),
    'POST',
  );
  route('/internal/golive/:playlistId', async (req) => {
    const id = (req.params as { playlistId: string }).playlistId;
    // Go live fills the playlist's presentations' key rows first, at most FILL_NOW_DEADLINE_MS: a font
    // upload just before Go live must not leave the old picture serving as the slide's own. During a service (a
    // second playlist prepared, W67) nothing is filled: the rows of a dirty presentation are just not listed.
    const presIds = playlistPresentationIds(servicePlaylist(lib, id)?.playlist);
    const stillDirty = new Set(
      locks.mode === 'live'
        ? presIds.filter((i) => prerenderKeys.dirty(i))
        : await prerenderKeys.fillNow(presIds),
    );
    if (stillDirty.size)
      log.warn(
        { presentations: [...stillDirty] },
        'going live without the pictures of presentations whose keys are not ready',
      );
    // Decks that are not shared with Booth are left out here, before anything of theirs is read (design/34 §4.4).
    const room = roomNamed(req.raw) ?? MAIN_ROOM;
    await saveElsewhere(room, id, presIds);
    const service = servicePlaylist(lib, id);
    if (!service) throw gone('playlist');
    return goLiveBundle(service, room, stillDirty);
  });
  function goLiveBundle(
    { playlist, leftOut }: NonNullable<ReturnType<typeof servicePlaylist>>,
    room: string,
    stillDirty: ReadonlySet<string>,
  ) {
    const presentations: Record<string, unknown> = {};
    for (const deck of playlistPresentationIds(playlist)) {
      const p = lib.presentations.get(deck);
      if (p) presentations[deck] = p;
    }
    const settings = lib.getSettings(room);
    const ids = mediaIdsIn([playlist, presentations, settings.looks, settings.general]);
    const media: Record<string, unknown> = {};
    for (const mid of ids) {
      const m = lib.media.get(mid);
      if (m) media[mid] = m;
    }
    // The geometry files the presentations' shapes name: the live process lists and serves them.
    const files: Record<string, unknown> = {};
    for (const hash of geomRefsIn(presentations)) {
      const f = lib.files.getFile(hash);
      if (f) files[hash] = f;
    }
    // Pre-rendered slides (design/29 §1.7): their heads, pages, shape files and pictures, the heads' pages, and the
    // keys and picture rows of each presentation: DB-only reads, present only when there is something.
    const extras = goLiveExtras(lib, presentations, {
      skipRows: (pid) => stillDirty.has(pid) || prerenderKeys.dirty(pid),
    });
    Object.assign(files, extras.files);
    return {
      playlist,
      ...(leftOut.length ? { leftOut } : {}),
      presentations,
      media,
      files,
      ...(extras.slideHeads ? { slideHeads: extras.slideHeads } : {}),
      ...(extras.prerenders ? { prerenders: extras.prerenders } : {}),
      ...(extras.prerenderKeys ? { prerenderKeys: extras.prerenderKeys } : {}),
      fonts: lib.fonts.listFonts(),
      looks: settings.looks,
      general: settings.general,
      themes: lib.themes.list(),
      midiPresets: settings.surfaces.midiPresets,
    };
  }
  registerApiNotFound(app);

  // A deck's size as it is stored: writing it out once more only to measure it would cost as much as sending it.
  const deckSize = db.prepare(`SELECT LENGTH(json) AS n FROM presentations WHERE id = ?`);
  const jsonSize = (c: Change): number =>
    !c.entity
      ? 0
      : c.kind === 'presentation'
        ? ((deckSize.get(c.id) as { n: number } | undefined)?.n ?? 0)
        : JSON.stringify(c.entity).length;
  lib.onChange((changes, seq, access) => {
    // A folder of a thousand decks that is shared is a thousand decks to tell: in parts, so that a GO is never behind
    // more than one of them in the live process, and never behind much more than one large deck. Who lost their access
    // goes with the first, and only the last says that everything up to `seq` was told.
    if (changes.length < 2 || !changes.some((c) => c.was)) return opts.onChanges?.(changes, seq, access);
    const parts: Change[][] = [];
    let room = 0;
    for (const c of changes) {
      const size = jsonSize(c);
      const part = parts.at(-1);
      if (part && part.length < CHANGES_PER_PART && size <= room) part.push(c);
      else {
        parts.push([c]);
        room = CHANGES_PART_SIZE;
      }
      room -= size;
    }
    for (const [i, part] of parts.entries())
      opts.onChanges?.(part, i < parts.length - 1 ? seq - 1 : seq, i === 0 ? access : undefined);
  });
  // Measured STATS_DELAY_MS after a change that is not only job progress, so an import or an editing session
  // costs one measurement every few seconds (a summed SQL scan of the stored JSON, no parsing).
  let statsTimer: NodeJS.Timeout | undefined;
  const reportStats = () => {
    statsTimer = undefined;
    try {
      const stats: LibraryStats = {
        ...libStats.get(),
        ...disk.healthFields(),
        ...collector.healthFields(),
        ...prerenders.healthFields(),
        ...thumbs.healthFields(),
      };
      opts.onStats?.(lib.access.on ? roughSizes(stats) : stats);
    } catch (e) {
      log.warn({ err: errorMessage(e) }, 'library size measurement failed');
    }
  };
  lib.onChange((changes) => {
    if (!opts.onStats || statsTimer || changes.every((c) => c.kind === 'job')) return;
    statsTimer = setTimeout(reportStats, STATS_DELAY_MS);
    statsTimer.unref();
  });
  lib.onChange((changes) => {
    if (cfg.scheduleBackups && changes.some((c) => c.kind === 'settings' && c.id === 'general'))
      backups.schedule();
  });

  // The volume's numbers ride the stats message on their own clock: every DISK_MEASURE_MS and after a refusal
  // (at most one report every 2 s), never on the library sequence's.
  let diskReportedAt = 0;
  const reportDisk = async () => {
    await disk.state();
    diskReportedAt = Date.now();
    reportStats();
  };
  disk.onRefused(() => {
    if (Date.now() - diskReportedAt > 2000) void reportDisk();
  });
  const diskTimer = setInterval(() => void reportDisk(), DISK_MEASURE_MS);
  diskTimer.unref();
  await app.ready();
  await cleanupStaleUploads({ lib, store, cfg }).catch((e) =>
    log.warn({ err: errorMessage(e) }, 'upload cleanup failed'),
  );
  jobs.onLiveMode(locks.mode);
  jobs.start();
  prerenderKeys.start();
  backfill.start();
  collector.start();
  revisionTitles.start();
  loops.start();
  const stopTrash = startTrash(ctx);
  const stopThumbs = thumbs.start();
  if (cfg.scheduleBackups) backups.schedule();
  // The library lists its fonts to the live process and the editor: it says ready once the bundled fonts are
  // registered, at most `fontsWaitMs` (a restart finds every row unchanged and waits for nothing).
  await fonts.settled(cfg.fontsWaitMs);
  // Loopback only, on a port of the OS's choosing: the live process is the only way in.
  await app.listen({ port: 0, host: '127.0.0.1' });
  lib.tellUntold();
  const addr = app.server.address();
  const url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  log.info({ url, data: cfg.dataDir }, 'library process listening');
  reportStats();
  void reportDisk();

  return {
    app,
    routes: http.routes,
    cfg,
    db,
    lib,
    jobs,
    revisionTitles,
    log,
    url,
    collector,
    setLocks(m) {
      locks = m;
      known = true;
      lockSets = setsOf(m);
      jobs.onLiveMode(m.mode);
      prerenderKeys.onLiveMode(m.mode);
      backfill.onLiveMode(m.mode);
      collector.onLiveMode(m.mode);
      revisionTitles.onLiveMode(m.mode);
      loops.onLiveMode();
    },
    setLiveUrl(u, id = DEFAULT_LIVE_ID) {
      if (u) liveUrls.set(id, u);
      else liveUrls.delete(id);
    },
    setStatus(p) {
      status = p;
    },
    async close() {
      if (statsTimer) clearTimeout(statsTimer);
      clearInterval(diskTimer);
      prerenderKeys.stop();
      backfill.stop();
      collector.stop();
      stopTrash();
      stopThumbs();
      backups.stop();
      revisionTitles.stop();
      loops.stop();
      fonts.stop();
      await withTimeout(jobs.stop(), 1500, () => log.warn('jobs did not stop in time'));
      await withTimeout(app.close(), 1000, () => log.warn('http server did not close in time'));
      db.close();
    },
  };
}
