import { pageSaved } from './saved.ts';
import { ErrorBudget, type OutputLink, api, clock } from '@ordo/client';
import { joinSaved, loadCopy } from '@ordo/client/savedLive.ts';
import {
  DEFAULT_LOOKS,
  LOOK_MAIN,
  type LiveState,
  type Look,
  type Media,
  type Presentation,
  shownLookId,
  type Slide,
  drawnMediaIds,
  PICTURE_MEDIA_PREFIX,
  picturedForm,
  shownPresentations,
  stillFile,
} from '@ordo/domain';
import { GoCounterWriter } from '@ordo/renderer/go-counter.ts';
import { FRAMES_OVER_NOTICE_ON } from '@ordo/domain/framesOverNotice.ts';
import { autoAdvance, checkInvariants, isStale, reduce, songDue, startSlideSound } from '@ordo/live-state';
import { APP_VERSION, type OutputConfigRes, type OutputHealth, ROUTES } from '@ordo/protocol';
import {
  type AssetJob,
  type AudioDesc,
  DroppedFrames,
  FIT_CONTAIN,
  FIT_COVER,
  type FramePlan,
  type FromAsset,
  type FromRender,
  type JobRole,
  LAYER_INDEX,
  type LayerPlan,
  type RecentManifest,
  type SlideDesc,
  type ToAsset,
  armStatus,
  buildHealth,
  clampLook,
  clampSlide,
  lookSignature,
  planFrame,
  planPreview,
  findSlide,
  GO_ARM_STANDIN,
  resolveLook,
} from '@ordo/renderer';
import type { HostStatus, LinkToMain, LinkView, MediaEvent, WorkerName } from './host-protocol.ts';
import { LaneStats } from './lane-stats.ts';
import { REFRESH_FADE_MS } from './late.ts';
import { PerfHealth, perfDiagnostics } from './perf-health.ts';
import type { FileBody, StreamStore } from './opfs.ts';
import { LinkTrace } from './link-trace.ts';
import {
  type LinkTraceSnapshot,
  PICTURE_MAX_WIDTH,
  type PictureSwitch,
  freshSilentLimitMs,
  monoNow,
  silentLimitMs,
  unhandled,
} from './picture-contract.ts';
import { picturesOn } from './picture-gate.ts';
import { PictureLink, type PicturedSlide } from './picture-link.ts';
import type { ArmHSwitches } from './switches.ts';
import { ARM_FAILURES_BEFORE_QUARANTINE, ArmFailures, ERROR_RETRY_MS } from './link/arm-failures.ts';
import { Arming } from './link/arming.ts';
import { count } from './link/count.ts';
import { FileCache } from './link/file-cache.ts';
import { Flips } from './link/flips.ts';
import { GeneratedBackgrounds } from './link/generated-backgrounds.ts';
import { LateImages } from './link/late-images.ts';
import { LateUnits } from './link/late-units.ts';
import { LinkFonts } from './link/link-fonts.ts';
import { MediaTransport } from './link/media-transport.ts';
import { SharedPictures, liveDigest } from './link/picture-rows.ts';
import { PLAN_LAYERS, type PlanLayer, type Plans } from './link/plans.ts';
import { PropsLayer } from './link/props-layer.ts';
import { RenderWatch } from './link/render-watch.ts';
import { SavedState } from './link/saved-state.ts';
import { UnderlayFrames } from './link/underlay-frames.ts';
import { wantedFiles } from './link/wanted-files.ts';
import { WarmAhead } from './link/warm-ahead.ts';
import { WorkerPorts } from './link/worker-ports.ts';

const STATE_CACHE_MAX_AGE_MS = 12 * 3600_000;
/** Waits between tries to open a store that does not open; the last one repeats. */
const STORE_RETRY_MS = [250, 750, 2000, 5000, 30_000];
const isQuota = (err: unknown) => (err as { name?: string } | null)?.name === 'QuotaExceededError';
const errText = (err: unknown) => (err as Error)?.message ?? String(err);

/** A persisted operator hold is honoured after a reload for at most this long (one long service day). */
const HELD_MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** Cached files are checked against the manifest this often while live. */
const INTEGRITY_EVERY_MS = 30_000;
/** How long a hidden render rebuild may wait for its live content before the hold is removed anyway. */
const COVER_TIMEOUT_MS = 8000;
const IDB_READ_TIMEOUT_MS = 1500;

/** What "Send to preview" asked an idle output to show (prd/03). */
export type PreviewRequest = {
  presentation: Presentation;
  slideId?: string;
  /** Media the slide references (background, images), when the sender included them. */
  media?: Media[];
};

export type JsonKv = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
};

export type LinkCoreDeps = {
  link: OutputLink;
  store: StreamStore;
  json: JsonKv;
  post: (m: LinkToMain, transfer?: Transferable[]) => void;
  width: number;
  height: number;
  testMode: boolean;
  /** Output config (default: GET /output/config through the hub). */
  fetchConfig?: () => Promise<OutputConfigRes>;
  /**
   * A restarted link worker (generation > 0): until it has a live state (persisted or from a bus) it
   * changes nothing on screen; the renderer still shows the right picture.
   */
  restarted?: boolean;
  /** A service-cache file body from the hub (default: fetch fileUrl). */
  fetchNetwork?: (hash: string, signal?: AbortSignal) => Promise<FileBody>;
  /** B1 `?picture=off` (test mode): the base path whatever the hub says. Absent: 'on'. */
  picture?: PictureSwitch;
  /** O46 (Q167): the GO counter shared with the render worker (`go-counter.ts`); absent when the window shares none. */
  goCounter?: SharedArrayBuffer;
  /** Arm H's test-mode toggles (switches.ts `?h=`); absent: the shipping behaviour. */
  armH?: ArmHSwitches;
  /**
   * Track G: no re-draw of the live slide before its flip time plus FLIP_QUIET_MS (`unitRefreshDue`). Absent:
   * `GO_ARM_STANDIN`; false with `?arm=wait` (0.14.0's path).
   */
  armStandin?: boolean;
  /** d/svc 7 (W46): the health carries `framesOver` and `framesOverCue` (`FRAMES_OVER_NOTICE_ON`). */
  framesOverNotice?: boolean;
  /** The hub's public health (default: GET /health); its `prerender` field feeds the B1 picture gate. */
  fetchHealth?: () => Promise<{ prerender?: unknown }>;
};

const serviceLooks = (s: LiveState): Look[] => (s.mode === 'live' ? (s.resolved?.looks ?? []) : []);

/**
 * The output window's link worker: link, live mirror, service cache, persistence, cue planning, arming,
 * props, health. It conducts the parts in ./link/, each of which keeps its own state. Every state, config or
 * cache change runs `sync()`, which plans the live and armed frames for this output's look, prepares any
 * content the render worker does not hold, schedules the flips and drives the host's media elements.
 */
export class LinkCore {
  readonly link: OutputLink;
  private store: StreamStore;
  private json: JsonKv;
  private post: LinkCoreDeps['post'];
  private width: number;
  private height: number;

  config?: OutputConfigRes;
  look: Look = LOOK_MAIN;
  private lookSig = '';
  /** The running service's looks that `look` was taken from. */
  private lookFrom: Look[] | undefined;
  private stageLook: string | undefined;
  private cachedState?: LiveState;
  private compositor: 'webgpu' | '2d' | 'none' = 'none';
  /** The GO count traced while pictures are off (PictureLink counts them while on). */
  private offGoSeq = 0;
  private renderNote?: string;
  private fatal?: string;
  /** The window has had the time it needs to show its first picture. */
  private pictureDue = false;

  /** Per-lane timing of the asset worker's jobs, and the jobs cancelled as superseded. */
  private laneStats = new LaneStats();
  /**
   * B1 (picture-contract.ts `PictureClient`, Track C1): the link's picture half, fed only from `onRender` and
   * `onAsset`. Undefined = pictures off = main's behaviour (the base path).
   */
  private pictures?: PictureLink;
  /** The hub's public health `prerender` answer (undefined: not known yet; the gate is then off). */
  private hubPrerender: unknown;
  /** Whether the picture path ran on the last sync (a change turns the race off once). */
  private picturesWereOn = false;
  /** B1 link trace (O9: records only in test mode). */
  private readonly trace: LinkTrace;
  private clearSent = '';
  /** The cover last told to the page; a restarted worker tells it again. */
  private coverSent = '';

  /** Failures counted over time: of the store, of the cache fill, and of each arm (link/arm-failures.ts). */
  private budget = new ErrorBudget(
    { opfs: { max: 5, windowMs: 60_000 }, cache: { max: 8, windowMs: 10 * 60_000 } },
    () => Date.now(),
    {
      max: ARM_FAILURES_BEFORE_QUARANTINE - 1,
      windowMs: 60_000,
    },
  );
  private quarantineService = '';
  /** The asset worker's drawing switches (`?late=next`, `?warm=off`, `?effects=base`), for diagnostics. */
  private drawingSwitches = '';
  /** Slide raster times, characters without a face and budget alarms (design/27 §13, M7). */
  private perf = new PerfHealth();

  /**
   * Slide keys whose clip plays in their box: the media slot and load generation (`slot|gen`, '' none) the
   * last job of the key was drawn for. A key whose clip sits in another slot or generation now is drawn
   * again in place (`refresh`), so its scene never waits on, or shows, another load.
   */
  private sceneVideo = new Map<string, string>();
  /** B2: held slide keys of a pictured cue drawn for another clip slot or generation (the race draws them again). */
  private staleScenes = new Set<string>();
  private dropped = new DroppedFrames();
  private host?: HostStatus;

  // Preview (shown only while no plan is live)
  private preview?: PreviewRequest;

  private configReq = 0;
  private configApplied = 0;

  private frames: number[] = [];
  private lastTick = performance.now();
  private maxStall = 0;
  private lastHealth?: OutputHealth;
  private clockOffsetSent = Number.NaN;
  private syncQueued = false;
  private log: string[] = [];

  private resyncPending = false;
  private invariantResyncs = 0;
  private gaps = 0;
  private awaitingCover = false;
  private coverSince = 0;
  private viewQueued = false;
  private started = false;
  /** The store has opened in this run (`probeStore`). */
  private storeOpened = false;
  /** The persisted state has been read (or timed out): planning may start. */
  private persistedRead = false;

  // The parts, each with its own state (./link/). Each gets what it may call and read, never this class.
  private readonly ports = new WorkerPorts();
  private readonly plans: Plans = {
    live: undefined,
    armed: undefined,
    loopNext: undefined,
    waitingSound: undefined,
    songAfter: undefined,
  };
  private readonly sharedPictures = new SharedPictures();
  private readonly failures: ArmFailures;
  private readonly arming: Arming;
  private readonly images: LateImages;
  private readonly units: LateUnits;
  private readonly underlay: UnderlayFrames;
  private readonly fonts: LinkFonts;
  private readonly cache: FileCache;
  private readonly media: MediaTransport;
  private readonly flips: Flips;
  private readonly props: PropsLayer;
  private readonly backgrounds: GeneratedBackgrounds;
  private readonly warm: WarmAhead;
  private readonly renderer: RenderWatch;
  private readonly saved: SavedState;

  /** W46: whether the health names the frames dropped past their budget (`deps.framesOverNotice`). */
  private readonly framesOverNotice: boolean;
  private deps: LinkCoreDeps;
  constructor(deps: LinkCoreDeps) {
    this.framesOverNotice = deps.framesOverNotice ?? FRAMES_OVER_NOTICE_ON;
    this.trace = new LinkTrace(
      { now: Date.now, mono: monoNow },
      { enabled: deps.testMode, strict: deps.testMode },
    );
    this.deps = deps;
    this.link = deps.link;
    this.store = deps.store;
    this.json = deps.json;
    this.post = deps.post;
    this.width = deps.width;
    this.height = deps.height;

    const { link, store, json, post } = deps;
    const { budget, ports, plans, trace, perf, configMedia } = this;
    const diagLog = (line: string) => this.diagLog(line);
    const requestSync = () => this.requestSync();
    const queueView = () => this.queueView();
    const cancelSuperseded = () => this.cancelSuperseded();
    const state = () => this.state();
    const config = () => this.config;
    const look = () => this.look;
    const lookSig = () => this.lookSig;
    const timeZone = () => this.timeZone();
    const failures = new ArmFailures({ budget, diagLog, requestSync, queueView });
    const arming = new Arming({ ports, requestSync });
    const images = new LateImages({ store, arming, diagLog, requestSync });
    const units = new LateUnits({
      plans,
      arming,
      armStandin: deps.armStandin ?? GO_ARM_STANDIN,
      clockOffset: () => this.clockOffset(),
      diagLog,
      requestSync,
    });
    const fonts = new LinkFonts({ ports, arming, images, perf, diagLog, requestSync });
    const cache = new FileCache({
      link,
      store,
      json,
      fetchNetwork: deps.fetchNetwork,
      budget,
      ports,
      arming,
      failures,
      ensureFiles: () => this.ensureFiles(),
      filled: (complete) => void this.cacheFilled(complete),
      storeError: (err) => this.storeError(err),
      diagLog,
      queueView,
    });
    const flips = new Flips({ ports, plans, arming, failures, trace, covering: () => this.awaitingCover });
    this.failures = failures;
    this.arming = arming;
    this.images = images;
    this.units = units;
    this.underlay = new UnderlayFrames({ plans, state, diagLog });
    this.fonts = fonts;
    this.cache = cache;
    this.media = new MediaTransport({
      link,
      store,
      post,
      ports,
      plans,
      arming,
      failures,
      config,
      missingOnHub: (hash) => cache.missingOnHub(hash),
      dropCached: (hash, why) => cache.dropCached(hash, why),
      diagLog,
      requestSync,
    });
    this.flips = flips;
    this.props = new PropsLayer({
      ports,
      plans,
      arming,
      failures,
      flips,
      state,
      config,
      look,
      lookSig,
      timeZone,
      configMedia,
      cancelSuperseded,
      post,
      diagLog,
    });
    this.backgrounds = new GeneratedBackgrounds({ ports, config, timeZone, post, requestSync });
    this.warm = new WarmAhead({
      ports,
      plans,
      fonts,
      units,
      look,
      lookSig,
      slideImages: (...slides) => this.slideImages(...slides),
      slideFontScope: (id) => this.slideFontScope(id),
      cancelSuperseded,
      diagLog,
    });
    const renderer = new RenderWatch({ post, diagLog });
    this.renderer = renderer;
    this.saved = new SavedState({ link, json, presented: () => renderer.presented(), diagLog });
  }

  // ---------------------------------------------------------------- logging and view

  diagLog(line: string): void {
    const t = new Date().toISOString().slice(11, 23);
    this.log.push(`${t} ${line}`);
    if (this.log.length > 50) this.log.shift();
  }

  /** Publish the view the host shows (diagnostics) and serves synchronously (`__ordo`). */
  publishView(): void {
    const view: LinkView = {
      telemetry: this.telemetry(),
      state: this.introspect(),
      diag: this.diagnostics(),
      log: [...this.log],
      covered: !this.awaitingCover,
    };
    this.post({ t: 'view', view });
  }

  private queueView(): void {
    if (this.viewQueued) return;
    this.viewQueued = true;
    setTimeout(() => {
      this.viewQueued = false;
      this.publishView();
    }, 30);
  }

  // ---------------------------------------------------------------- startup

  /**
   * Start from persisted state: the cached config and live state paint the last cue before any
   * connection exists (design/17, design/25 crash-only restart), then the link starts.
   */
  async start(reloadReason?: string): Promise<void> {
    if (this.started) return;
    this.started = true;
    if (reloadReason) this.diagLog(`window reloaded itself: ${reloadReason}`);
    const timeout = <T>(p: Promise<T>) =>
      Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), IDB_READ_TIMEOUT_MS))]);
    const outputId = this.link.outputId;
    const [cfg, saved, recent, accepted, held] = await Promise.all([
      timeout(this.json.get<OutputConfigRes>(`config:${outputId}`)).catch(() => undefined),
      timeout(this.json.get<{ state: LiveState; copy?: string; savedAt: number }>(`state:${outputId}`)).catch(
        () => undefined,
      ),
      timeout(this.json.get<RecentManifest[]>(`manifests:${outputId}`)).catch(() => undefined),
      timeout(this.json.get<[string, number][]>(`accepted:${outputId}`)).catch(() => undefined),
      timeout(this.json.get<{ at: number }>(`held:${outputId}`)).catch(() => undefined),
    ]);
    // A service the operator PC started without the hub: keep ignoring the hub after a reload until the
    // operator lets go (bounded, so a window is never stuck if that operator never comes back).
    if (held && typeof held.at === 'number' && Date.now() - held.at < HELD_MAX_AGE_MS)
      this.link.restoreHeld(true);
    this.link.on('held', ({ held: on, refresh }) => {
      if (!refresh)
        this.diagLog(
          on ? 'the operator holds this service (started without the hub)' : 'operator hold released',
        );
      void (
        on ? this.json.set(`held:${outputId}`, { at: Date.now() }) : this.json.set(`held:${outputId}`, null)
      ).catch(() => undefined);
    });
    this.cache.restore(accepted, recent);
    this.persistedRead = true;
    if (cfg && !this.config) this.applyConfig(cfg);
    if (saved && Date.now() - saved.savedAt < STATE_CACHE_MAX_AGE_MS && !this.link.mirror.ready) {
      let state: LiveState | undefined = saved.state;
      if (typeof saved.copy === 'string') {
        // The record names a copy (live-by-ref): only a complete saved copy with that id paints; anything else
        // waits for the hub, as a window with no cache does.
        const copy = await timeout(loadCopy(this.json, outputId)).catch(() => undefined);
        if (copy && copy.id === saved.copy) {
          state = joinSaved(saved.state as never, copy);
          this.link.hub.copies.seed(copy.id, copy.resolved);
          this.saved.copySavedId = copy.id;
        } else {
          state = undefined;
          this.diagLog('the saved service copy is not complete; waiting for the hub');
        }
      }
      if (state) {
        const bad = checkInvariants(state);
        if (bad.length) this.diagLog(`cached state has invariant violations (${bad[0]}); painting it anyway`);
        this.cachedState = state;
        this.onState();
      }
    }
    this.requestSync();

    this.link.mirror.on('change', ({ event }) => {
      // B1: the GO is stamped here, in the handler, before the state is applied (the 150 ms anchor, Q127.a).
      const ev = event as { k?: string; cueIndex?: number; at?: number } | undefined;
      if (ev?.k === 'go') this.cache.lastGoAt = monoNow();
      if (ev?.k === 'go' && typeof ev.cueIndex === 'number') {
        // How far the GO is scheduled ahead of this window's hub clock (its flip waits for it), for the trace.
        const clk = {
          schedMs: typeof ev.at === 'number' ? Math.max(0, Math.round((ev.at - clock.now()) * 10) / 10) : 0,
          rttMs: clock.rtt,
        };
        if (this.pictures && this.picturesActive())
          this.pictures.goReceived(ev.cueIndex, clk, this.link.mirror.state.live === ev.cueIndex);
        // Pictures off (`?picture=off`, or the hub's): the trace (test mode only) still marks the GO's receipt,
        // so arm H's off windows are measured as its on windows.
        else this.trace.emit({ kind: 'go', key: '', cue: ev.cueIndex, go: ++this.offGoSeq, ...clk });
      }
      this.cachedState = undefined;
      this.onMirrorChange(event === undefined);
    });
    this.link.mirror.on('gap', ({ have, got }) => {
      this.gaps++;
      this.diagLog(`live state gap or rejected delta (have ${have}, got ${got}): resync`);
      this.queueView();
    });
    this.link.on('library', (m) => {
      if (m.changes.some((c) => c.kind === 'settings' || c.kind === 'font' || c.kind === 'media'))
        void this.loadConfig();
    });
    this.link.on('bus', ({ bus, reason }) => {
      this.diagLog(`bus: ${bus}${reason ? ` (${reason})` : ''}`);
      this.sendClock();
      if (bus === 'hub' && !this.config) void this.loadConfig();
      if (bus === 'hub') void this.loadHealth();
      this.queueView();
    });
    this.link.on('rtc', (m) => this.post({ t: 'rtc', m }));
    this.link.hub.on('welcome', () => void this.loadConfig());
    this.link.hub.on('bye', (m) => {
      this.diagLog(`hub bye: ${m.reason}`);
      // A newer window for this output connected (Relaunch from another operator tab): leave the screen to it.
      if (m.reason === 'superseded') this.post({ t: 'close', reason: 'superseded' });
      // A new app version is deployed: the host reloads (inside a worker HubConnection cannot).
      if (m.reason === 'version') this.post({ t: 'reload', reason: 'new app version' });
    });
    this.link.hub.on('preview', (m) => this.onPreview(m));
    this.link.start();
    void this.loadConfig();
    void this.loadHealth();
    void this.probeStore();

    setInterval(() => this.sendClock(), 500);
    setInterval(() => this.sendHealth(), 1000);
    setInterval(() => this.sampleStall(), 50);
    setInterval(() => this.ports.postRender({ t: 'frames' }), 1000);
    setInterval(() => this.sync(), 2000); // retries (errors, busy slots) and media transport upkeep
    setInterval(() => {
      this.publishView();
      this.saved.maybeSaveCopy();
    }, 250);
    setInterval(() => void this.verifyCache(false), INTEGRITY_EVERY_MS);
    this.props.scheduleProps();
    setTimeout(() => {
      this.pictureDue = true;
      if (this.renderer.renderTel().presented === 0)
        this.diagLog(
          `no frame presented yet: ${this.fatal ?? this.renderNote ?? 'waiting for the renderer'}`,
        );
    }, 10_000);
  }

  /**
   * Opens the store. One that cannot be opened is tried again here, not by a reload (design/14 "Crash-only restart"):
   * a reload asks the browser the same thing, and is seen. Until it opens, the window reads its files from the hub.
   */
  private async probeStore(): Promise<void> {
    for (let n = 0; ; n++) {
      try {
        await this.store.probe();
        if (n) this.diagLog('OPFS opened: filling the service cache');
        break;
      } catch (err) {
        if (isQuota(err)) {
          this.storeError(err);
          break;
        }
        if (!n) {
          this.diagLog(`OPFS unavailable: ${errText(err)}; files are read from the hub`);
          this.cache.setStore(false);
        } else this.readAgain();
      }
      const wait = STORE_RETRY_MS[Math.min(n, STORE_RETRY_MS.length - 1)];
      await new Promise((r) => setTimeout(r, wait));
    }
    this.storeOpened = true;
    this.cache.setStore(true);
  }

  /** Without a store no fill ends, which is what fonts and images that could not be read wait for: they are read again. */
  private readAgain(): void {
    void this.images.rearmMissing(true);
    if (this.fonts.fontsFailed) {
      this.fonts.resend();
      this.ensureFiles();
    }
  }

  /**
   * A storage failure that is not a full disk. Too many in a minute of a store that did open: the window reloads
   * (crash-only).
   */
  private storeError(err: unknown): void {
    if (isQuota(err)) {
      this.diagLog('OPFS error: storage full');
      return;
    }
    this.diagLog(`OPFS error: ${errText(err)}`);
    if (this.budget.record('opfs', (err as Error)?.message).exceeded && this.storeOpened)
      this.post({ t: 'reload', reason: 'OPFS error: the service cache is unusable' });
  }

  // ---------------------------------------------------------------- B1 pictures

  /**
   * The hub's effective picture answer (public `GET /health` `prerender`), at start and whenever the hub bus
   * comes back. A failed fetch keeps the last answer; none yet = off (picture-gate.ts).
   */
  private async loadHealth(): Promise<void> {
    try {
      const h = await (this.deps.fetchHealth ?? (() => api<{ prerender?: unknown }>('/health')))();
      if (h && this.hubPrerender !== h.prerender) {
        this.hubPrerender = h.prerender;
        // O14: the picture files are fetched only while the capability is on.
        this.ensureFiles();
        this.requestSync();
      }
    } catch {
      /* unknown stays as it was */
    }
  }

  /** The one gate: the switch, the hub's answer and the watchdog's budget (O4). */
  private picturesActive(): boolean {
    if (!picturesOn(this.deps.picture ?? 'on', this.hubPrerender)) return false;
    if (!this.pictures) {
      this.pictures = new PictureLink({
        now: monoNow,
        hubNow: () => clock.now(),
        after: (ms, fn) => {
          const t = setTimeout(fn, ms);
          return () => clearTimeout(t);
        },
        postRender: (m) => this.ports.postRender(m),
        postAsset: (m) => this.ports.postAsset(m),
        sendFallback: (job, fields) => {
          // B2: the scene a slide's live draw is made for (its clip's slot), as the base path records it.
          if (job.kind === 'slide') {
            this.sceneVideo.set(job.key, job.video ? sceneSig(job.video) : '');
            this.staleScenes.delete(job.key);
          }
          this.arming.job(job, 'live', fields);
        },
        held: (k) => this.arming.heldSet.has(k) && !this.staleScenes.has(k),
        release: (k) => this.releaseJob(k),
        flipped: (layer, key, cue) => {
          this.flips.flips[layer] = { key, at: Number.NaN, fadeMs: Number.NaN, cue };
        },
        companions: (cue, seq) => this.flips.companions(cue, seq),
        requestSync: () => this.requestSync(),
        restartAsset: (gen, reason) => this.post({ t: 'restartWorker', name: 'asset', reason, gen }),
        diag: (l) => this.diagLog(l),
        trace: this.trace,
        ...(this.deps.armH ? { armH: this.deps.armH } : {}),
        ...(this.deps.goCounter ? { goCounter: new GoCounterWriter(this.deps.goCounter) } : {}),
        // Q143: the warm SILENT limit scales with this window's pixels (400 ms at 3840x2160).
        silentMs: silentLimitMs(this.width, this.height),
        // Q145: so does the fresh grace (1600 ms at 3840x2160).
        freshMs: freshSilentLimitMs(this.width, this.height),
      });
      if (this.ports.asset) this.pictures.onAssetGen(this.ports.gens.asset);
    }
    return this.pictures.allowed();
  }

  /** The link trace (test mode; `__ordo.trace()`), oldest first. */
  traceSnapshot(): LinkTraceSnapshot {
    return this.trace.snapshot();
  }

  /** Probe ids waiting for the render ring, oldest first (bounded). */
  private ringAsks: number[] = [];

  /**
   * B1 test-mode probes: the link trace at once; the render ring through the render port (its
   * answer comes to the link). Refused outside test mode (the host refuses too); a render restart fails the asks.
   */
  probe(action: 'trace' | 'ring', id: number): void {
    if (!this.deps.testMode) return;
    if (action === 'trace') {
      this.post({ t: 'probe', id, trace: this.trace.snapshot() });
      return;
    }
    const error = !this.ports.render
      ? 'no render port'
      : this.ringAsks.length >= 8
        ? 'too many ring probes'
        : '';
    if (error) {
      this.post({ t: 'probe', id, error });
      return;
    }
    this.ringAsks.push(id);
    this.ports.postRender({ t: 'ring' });
  }

  /**
   * The slide of `plan` drawn from its picture (design/29 b1:chain item 1), or undefined (the base path): the
   * authored look, a slide whose pre-render has no live set and no clip in place, and a row of the slide
   * (`state.prerendered` first, the newest last; then `resolved.prerenders`) no wider than PICTURE_MAX_WIDTH, not
   * a stand-by, not stale (Q152), whose picture has not failed in this window.
   */
  private pictureFor(plan: FramePlan | undefined, state: LiveState): PicturedSlide | undefined {
    const d = plan?.slide.desc;
    if (!plan || !d || !plan.slide.key) return undefined;
    if (clampLook(this.look).layers.slide.mode !== 'authored') return undefined;
    // The stored slide (the plan's copy is clamped for drawing): its pre-render record says whether it has a live set.
    const stored = findSlide(shownPresentations(state, d.cueIndex), d.presentationId, d.slideId)?.slide;
    const pre = (stored as { prerender?: { live?: unknown } } | undefined)?.prerender;
    if (!pre || !Array.isArray(pre.live)) return undefined;
    // B2 (ADR 0018): a live set is drawn over the picture (a composite); an in-slide clip only when it is in the live
    // set (else the picture would hold its poster under a playing copy).
    const live = pre.live.filter((x): x is string => typeof x === 'string');
    if (live.length !== pre.live.length) return undefined;
    if (d.video && !live.includes(d.video.objectId)) return undefined;
    // Q152: a row whose key a live text fix made stale never fits (the slide is drawn live with its fixed words).
    const fits = (r: {
      presentationId: string;
      slideId: string;
      key: string;
      size: number;
      standby?: boolean;
    }) =>
      r.presentationId === d.presentationId &&
      r.slideId === d.slideId &&
      r.size <= PICTURE_MAX_WIDTH &&
      !r.standby &&
      !isStale(state, r);
    const row =
      [...(state.prerendered ?? [])].reverse().find(fits) ?? (state.resolved?.prerenders ?? []).find(fits);
    if (!row) return undefined;
    let pictureKey = `pic|${row.file}|${row.size}`;
    let draw: PicturedSlide['draw'];
    // B2: the clip's media slot must be held now (owner default): else today's live draw, until a slot comes (the
    // cue is then composited again in place: `live(s, onScreen)`).
    const video = d.video ? this.media.slideVideo(d, plan) : undefined;
    if (d.video && !video) return undefined;
    // The live draw racing the composite (fallback, stand-in) draws the clip's slot as the base path would; a held
    // draw of the slide made for another slot or generation (its poster while no slot was free) is stale: it is
    // not counted as held by the race and is drawn again in place (`refresh`).
    const fallbackStale =
      !!video && this.arming.has(plan.slide.key) && this.sceneVideo.get(plan.slide.key) !== sceneSig(video);
    if (fallbackStale) this.staleScenes.add(plan.slide.key);
    else this.staleScenes.delete(plan.slide.key);
    if (live.length) {
      const picId = PICTURE_MEDIA_PREFIX + row.file;
      // The UNCLAMPED slide the plan drew (`d.full` when the live clamp cut it): a live object past the first 200
      // would otherwise vanish; the form is then clamped as any live slide (200 objects, 16 pictures, per object).
      const form = clampSlide(picturedForm(d.full ?? d.slide, live, picId));
      // Every live object is drawn over the picture, or the slide is drawn live: a live id the slide does not hold
      // (a slide file's stand-in keeps its live objects only while they fit its cap; a record out of step with its
      // slide) or one the live clamp cut would be in neither the picture nor the live draw.
      if (form.objects.length !== live.length) return undefined;
      // The composite's key: the picture's, the plan's slide key and what the live objects are, and the clip's slot,
      // so a held composite is never shown for other live content (no stale picture).
      // B3 (plan §4.2 fix 5): a deck with an embedded face draws its live set in its scope, as its picture was baked
      // and as its fallback job draws (`slideFontScope`); the key names the scope, so a composite drawn with the
      // library faces never stands for one drawn with the deck's.
      const scope = this.slideFontScope(d.presentationId);
      pictureKey = `pic|${row.file}|${row.size}|${plan.slide.key}|${liveDigest(stored as Slide, live)}${
        video ? `|${sceneSig(video)}` : ''
      }${scope.fontScope ? `|scope=${scope.fontScope}` : ''}`;
      draw = {
        kind: 'slide',
        layer: LAYER_INDEX.slide,
        key: pictureKey,
        cueIndex: d.cueIndex,
        slide: form,
        ...(d.moves ? { moves: true as const } : {}),
        nextSlide: d.nextSlide,
        isSong: d.isSong,
        presentationKind: d.presentationKind,
        look: this.look,
        images: { ...this.slideImages(form), [picId]: row.file },
        ...(video ? { video } : {}),
        ...scope,
        ...(this.sharedPictures.pictureFileShared(state, row.file, d.presentationId, d.slideId)
          ? { pictureShared: true }
          : {}),
      };
    }
    // A failed picture's slide takes the live draw from its next showing; the live cue whose picture just failed
    // stays in its race (O12: its stand-in or fallback, never the base path's undrawn slide key over them).
    if (this.pictures?.hasFailed(pictureKey) && !this.pictures.keeps(d.cueIndex, pictureKey))
      return undefined;
    const w = Math.min(row.size, PICTURE_MAX_WIDTH);
    return {
      cue: d.cueIndex,
      layer: LAYER_INDEX.slide,
      fallbackKey: plan.slide.key,
      pictureKey,
      hash: row.file,
      w,
      h: Math.round((w * 9) / 16),
      job: {
        kind: 'slide',
        layer: LAYER_INDEX.slide,
        key: plan.slide.key,
        cueIndex: d.cueIndex,
        slide: d.slide,
        ...(d.full ? { full: d.full } : {}),
        ...(d.moves ? { moves: true as const } : {}),
        nextSlide: d.nextSlide,
        isSong: d.isSong,
        presentationKind: d.presentationKind,
        look: this.look,
        images: this.slideImages(d.full ?? d.slide, d.nextSlide),
        ...(video ? { video } : {}),
        ...(fallbackStale ? { refresh: true } : {}),
        ...this.slideFontScope(d.presentationId),
      },
      fadeMs: this.awaitingCover ? 0 : plan.slide.fadeMs,
      ...(plan.slide.fx ? { fx: plan.slide.fx } : {}),
      at: plan.slide.at,
      ...(draw ? { draw } : {}),
    };
  }

  /**
   * Fetch the output config (at start, on every hub `welcome`, on a settings/font/media change). Fetches
   * may overlap; a response older than one already applied is dropped, so a slow stale answer never
   * overwrites a newer config (review 2026-11-04 items 4 and 21).
   */
  private async loadConfig(): Promise<void> {
    const n = ++this.configReq;
    try {
      const cfg = await (this.deps.fetchConfig ?? (() => api<OutputConfigRes>(ROUTES.outputConfig)))();
      if (n < this.configApplied) return;
      this.configApplied = n;
      this.applyConfig(cfg);
      void this.json.set(`config:${this.link.outputId}`, cfg).catch(() => undefined);
    } catch (err) {
      this.diagLog(`config fetch failed: ${(err as Error).message}`);
    }
  }

  applyConfig(cfg: OutputConfigRes): void {
    this.config = cfg;
    this.takeLook(cfg);
    this.post({ t: 'title', text: `ordo · ${cfg.output.name}` });
    this.post({ t: 'audio', cmd: { k: 'config', master: !!cfg.output.audioMaster, settings: cfg.audio } });
    this.ensureFiles();
    this.requestSync();
  }

  // ---------------------------------------------------------------- ports and workers

  /**
   * New channel ends to the render and asset workers (first start, or after any worker restart). Only the
   * channels whose other end restarted come (wire-plan.ts): after an asset restart the render port is kept, so
   * a flipCue or its ack in flight on it completes.
   */
  onPorts(
    render: MessagePort | undefined,
    asset: MessagePort | undefined,
    gens: Record<WorkerName, number>,
  ): void {
    const renderChanged = gens.render !== this.ports.gens.render;
    const assetChanged = gens.asset !== this.ports.gens.asset;
    const firstStart = this.ports.gens.render < 0;
    this.ports.gens = { ...gens };
    try {
      if (render) this.ports.render?.close();
      if (asset) this.ports.asset?.close();
    } catch {
      /* already closed */
    }
    // B1: apply the message, then check the give-up (the best thing held is known at the check).
    if (render) {
      this.ports.render = render;
      render.onmessage = (ev: MessageEvent<FromRender>) => {
        this.onRender(ev.data);
        this.pictures?.check();
      };
    }
    if (asset) {
      this.ports.asset = asset;
      asset.onmessage = (ev: MessageEvent<FromAsset>) => {
        this.onAsset(ev.data);
        this.pictures?.check();
      };
    }
    // An asset worker restarted while drawing a job (it missed its heartbeat): that job counts as an arm
    // failure, so a slide whose content blocks the worker is quarantined after a few restarts instead of
    // being sent again until the supervisor gives the worker up for the rest of the service.
    if (assetChanged && !firstStart) {
      const stuck = this.arming.assetInflight.values().next().value;
      if (stuck !== undefined) {
        this.diagLog(`asset worker restarted while drawing ${stuck.slice(0, 60)}`);
        this.failures.armFailed(stuck, 'the asset worker stopped answering while drawing it');
      }
    }
    this.arming.assetInflight.clear();
    // d/svc deepen 2 (stand-in 3b): a job the old asset worker had not finished whose key the renderer holds showed
    // only part of its slide: a cold jump's stand-in (`JUMP_STANDIN_ON`: its words, the full copy still to come) or a
    // track G stand-in. Its full copy went with the worker; below, the new worker makes its parts again and it is
    // drawn again (`remake`, as a slide held with parts left late), instead of the stand-in staying until the next GO.
    const cutShort = assetChanged && !firstStart ? [...this.arming.inflight] : [];
    // Content travelling through the old channels is lost: forget what was in flight and arm again.
    this.arming.inflight.clear();
    this.arming.inflightRole.clear();
    // The late jobs went with the old asset worker, and the units it made: no slide waits for them any more.
    if (assetChanged) this.units.lateLeft.clear();
    for (const s of this.media.slots) if (s.waiter) this.arming.inflight.add(s.waiter.key);
    if (renderChanged) {
      // The new render worker's ring is empty: it never answers an ask the old one had.
      for (const id of this.ringAsks.splice(0))
        this.post({ t: 'probe', id, error: 'render worker restarted' });
      this.arming.renderReplaced();
      this.flips.renderReplaced();
      this.clearSent = '';
      this.sceneVideo.clear();
      this.staleScenes.clear();
      this.backgrounds.stillGen.clear();
      this.props.propsKey = '';
      this.clockOffsetSent = Number.NaN;
      this.renderer.replaced();
      if (!firstStart) {
        this.awaitingCover = true;
        this.coverSince = Date.now();
        this.diagLog(`render worker generation ${gens.render}: re-arming the live and armed cues`);
      }
    }
    if (assetChanged) {
      this.fonts.resend();
      this.warm.assetReplaced();
      if (!firstStart) {
        this.diagLog(`asset worker generation ${gens.asset}: reloading fonts, checking the cache`);
        void this.verifyCache(true);
        // What the old worker left late is made again by the new one.
        this.units.remakeHeld(cutShort);
      }
    }
    // B1: a new render worker holds nothing; a new asset worker is watched first, then the live cue's jobs again.
    if (this.pictures) {
      if (renderChanged) this.pictures.onRenderGen();
      if (assetChanged || firstStart) this.pictures.onAssetGen(gens.asset);
    }
    this.ensureFiles();
    this.sendClock();
    this.requestSync();
  }

  // ---------------------------------------------------------------- host input

  onTick(): void {
    this.sampleStall();
    this.lastTick = performance.now();
    this.pictures?.check();
  }

  private sampleStall(): void {
    this.maxStall = Math.max(this.maxStall, performance.now() - this.lastTick);
  }

  onHost(status: HostStatus): void {
    this.host = status;
    if (status.compositor) this.compositor = status.compositor;
    if (status.renderNote !== undefined) this.renderNote = status.renderNote;
    if (status.fatal) this.fatal = status.fatal;
    for (const l of status.log) this.diagLog(l);
    this.renderer.painted(status.rafTicks);
    this.media.endedFromHost(status);
    this.props.checkCountdown(status);
    this.pictures?.check();
  }

  onMediaEvent(ev: MediaEvent, replay = false): void {
    this.media.onMediaEvent(ev, replay);
  }

  setOpenerClosed(closed: boolean): void {
    const fb = this.link.fallback;
    if (!fb || fb.openerClosed === closed) return;
    fb.openerClosed = closed;
    if (closed) {
      this.diagLog('opener window closed');
      this.link.watchFallback();
    }
  }

  /** Test hook: feed a delta as if the hub sent it (malformed ones must resync, never crash). */
  injectDelta(delta: unknown): void {
    this.diagLog('chaos: injected delta');
    (this.link.hub as unknown as { emit(k: 'delta', v: unknown): void }).emit('delta', delta);
  }

  // ---------------------------------------------------------------- state

  /** The state to render: the mirror once it has one, else the cached state from the last session. */
  state(): LiveState {
    return this.link.mirror.ready || !this.cachedState ? this.link.mirror.state : this.cachedState;
  }

  /**
   * Every applied state is checked (design/25 invariants as code). A violation asks for a full state; if
   * the full state that answers it still violates, the window reloads (crash-only restart).
   */
  private onMirrorChange(fullState: boolean): void {
    const bad = checkInvariants(this.link.mirror.state);
    if (bad.length) {
      if (this.resyncPending && fullState) {
        this.diagLog(`invariants still violated after a resync (${bad[0]}): reloading`);
        this.resyncPending = false;
        this.post({ t: 'reload', reason: `live state invariants: ${bad[0]}` });
      } else if (!this.resyncPending) {
        this.resyncPending = true;
        this.invariantResyncs++;
        this.diagLog(`live state invariant violated (${bad.join('; ').slice(0, 200)}): resync`);
        this.resync();
      }
    } else if (fullState) this.resyncPending = false;
    this.onState();
  }

  private resync(): void {
    if (this.link.bus === 'fallback') this.link.fallback?.ready(-1);
    else this.link.hub.send({ t: 'live.resync' });
  }

  private takeLook(cfg: OutputConfigRes): void {
    const s = this.state();
    const id = shownLookId(cfg.output, s, cfg.looks);
    this.look = clampLook(resolveLook(id, [serviceLooks(s), cfg.looks, DEFAULT_LOOKS], LOOK_MAIN));
    this.lookFrom = s.resolved?.looks;
    this.stageLook = s.stageLook;
    this.lookSig = lookSignature(this.look, this.width, this.height);
  }

  private onState(): void {
    const s = this.state();
    // A service keeps the looks it began with, or was given since (design/39 §6); End service brings back the settings'.
    // A stage screen follows the section (design/47 §7).
    if (this.config && (s.resolved?.looks !== this.lookFrom || s.stageLook !== this.stageLook))
      this.takeLook(this.config);
    // A new service (or End service) lifts the quarantine: the operator may have fixed the slide.
    const service = `${s.mode}|${s.resolved?.manifestId ?? ''}`;
    if (service !== this.quarantineService) {
      this.quarantineService = service;
      this.failures.newService();
      this.fonts.newService();
      this.perf.newService();
      this.images.newService();
      this.cache.newService();
    }
    this.ensureFiles();
    this.sync();
    if (this.link.mirror.ready) this.saved.saveState();
    this.queueView();
  }

  private requestSync(): void {
    if (this.syncQueued) return;
    this.syncQueued = true;
    queueMicrotask(() => {
      this.syncQueued = false;
      this.sync();
    });
  }

  private configMedia = (id: string): Media | undefined =>
    this.config?.logo?.id === id ? this.config.logo : undefined;

  /** Media by id from the live state, the output config and the preview request, in that order. */
  private mediaById = (id: string): Media | undefined =>
    this.state().resolved?.media[id] ?? this.configMedia(id) ?? this.preview?.media?.find((m) => m.id === id);

  private timeZone(): string {
    return this.config?.general.timeZone ?? 'UTC';
  }

  // ---------------------------------------------------------------- preview

  /**
   * "Send to preview" (prd/03): while no plan is live, show the given presentation's slide with this
   * output's look; `clear` returns to idle. Ignored while live (the live plan owns the screen).
   */
  onPreview(m: { presentation?: unknown; slideId?: string; clear?: boolean }): void {
    if (this.state().mode === 'live') {
      this.diagLog('preview ignored: a plan is live');
      return;
    }
    if (m.clear || !m.presentation) {
      if (this.preview) this.diagLog('preview cleared');
      this.preview = undefined;
      this.requestSync();
      return;
    }
    const p = m.presentation as Presentation & { media?: Media[] };
    if (!p || typeof p !== 'object' || !Array.isArray(p.sections)) {
      this.diagLog('preview ignored: no presentation');
      return;
    }
    this.preview = {
      presentation: p,
      slideId: typeof m.slideId === 'string' ? m.slideId : undefined,
      media: Array.isArray(p.media) ? p.media.slice(0, 50) : undefined,
    };
    this.diagLog(`preview: ${String(p.title ?? p.id).slice(0, 80)} ${m.slideId ?? '(first slide)'}`);
    this.ensureFiles();
    this.requestSync();
  }

  /** Plan live and armed frames, prepare content, schedule flips, drive media. */
  sync(): void {
    // Nothing is planned before the persisted state is read: an empty state would flip every layer to
    // nothing (black) under a picture the renderer still holds, e.g. right after a link-worker restart.
    if (!this.persistedRead) return;
    if (this.deps.restarted && !this.link.mirror.ready && !this.cachedState && !this.preview) return;
    const state = this.state();
    this.underlay.forgetService(state);
    const look = this.look;
    const planOpts = { lookSig: this.lookSig, media: this.mediaById };
    if (state.mode === 'live' && this.preview) this.preview = undefined;
    let live: FramePlan;
    try {
      live = this.preview
        ? planPreview(this.preview.presentation, this.preview.slideId, look, planOpts)
        : planFrame(state, look, planOpts);
    } catch (err) {
      // The planner clamps and never throws by contract; if it does, keep what is on screen.
      this.diagLog(`plan failed: ${(err as Error).message}`);
      return;
    }
    let armed: FramePlan | undefined;
    /** The state after a GO to the armed cue: its `armed` is the cue after it (warmed, design/27 §7.5). */
    let afterGo: LiveState | undefined;
    if (state.mode === 'live' && state.armed !== undefined && state.armed !== state.live) {
      try {
        afterGo = reduce(state, { k: 'go', cueIndex: state.armed, at: 0 });
        armed = planFrame(afterGo, look, planOpts);
      } catch {
        armed = undefined;
        afterGo = undefined;
      }
    }
    // The live slide's click-start sound waits for F8 (design/27 §8): the audio master preloads it, paused.
    let waitingSound: AudioDesc | undefined;
    const started = state.mode === 'live' && !this.preview ? startSlideSound(state, 0) : undefined;
    if (started) {
      try {
        waitingSound = planFrame(started, look, planOpts).audio.desc ?? undefined;
      } catch {
        waitingSound = undefined;
      }
    }
    // The next song of a music playlist is ready as this one ends (design/41).
    this.plans.songAfter = undefined;
    const song = this.preview ? null : songDue(state);
    if (song) {
      try {
        const after = reduce(state, { k: 'music.next', at: song.dueAt });
        this.plans.songAfter = planFrame(after, look, planOpts).audio.desc ?? undefined;
      } catch {
        this.plans.songAfter = undefined;
      }
    }
    const turn = state.mode === 'live' && !this.preview ? autoAdvance(state) : null;
    this.plans.loopNext = undefined;
    if (turn && turn.target !== state.live) {
      try {
        this.plans.loopNext = planFrame(
          reduce(state, { k: 'go', cueIndex: turn.target, at: 0 }),
          look,
          planOpts,
        );
      } catch {
        this.plans.loopNext = undefined;
      }
    }
    this.plans.live = live;
    this.plans.armed = armed;
    this.plans.waitingSound = waitingSound;
    this.units.shown(live.slide.key);
    // Before anything is armed: a video that just left keeps its slot until its fade ends, and the clips
    // playing inside the live and armed slides get their slots (the slide jobs below carry them).
    this.media.markOutgoing(live);
    this.media.armSlideClips(live, armed);
    this.backgrounds.syncMotion(live, armed, state);

    // A stage look is the platform's own screen, not the audience's.
    const cover = state.blackout && !this.preview && look.kind !== 'stage' ? look.clearColor : null;
    const coverSig = JSON.stringify(cover);
    if (coverSig !== this.coverSent) {
      this.coverSent = coverSig;
      this.post({ t: 'cover', color: cover });
    }

    const clearSig = JSON.stringify(look.clearColor);
    if (clearSig !== this.clearSent && this.ports.render) {
      this.clearSent = clearSig;
      this.ports.postRender({ t: 'clear', color: look.clearColor });
    }

    // B1: the slide layer of a cue that has a picture runs the picture race (picture-link.ts); every other layer,
    // and every cue without a picture row, takes the base path untouched (C11).
    const on = !this.preview && state.mode === 'live' && this.picturesActive();
    if (this.picturesWereOn && !on) this.pictures?.off();
    this.picturesWereOn = on;
    const livePic = on ? this.pictureFor(live, state) : undefined;
    const armedPic = on && armed ? this.pictureFor(armed, state) : undefined;
    const armedPicHeld = !!armedPic && !!this.pictures?.holds(armedPic.pictureKey);
    // A GO to a pictured cue cancels the older cue's jobs (its fallback is a slide key: the need-set's cancel)
    // before the new live cue's first job, so the worker never starts one of them first (ADR 0017
    // Decision 6). Only on the race path: a plain cue's stream stays the base path's (C11).
    if (livePic) this.cancelSuperseded(false);
    if (on) {
      if (livePic) {
        // A cue already on screen by the base path (its slot came late, or its row did) is composited again in
        // place: a re-draw, never a new GO over the slide shown.
        const f = this.flips.flips[livePic.layer];
        this.pictures!.live(livePic, !!f && f.cue === livePic.cue && f.key === livePic.fallbackKey);
      } else this.pictures!.livePlain();
      this.pictures!.arm(armedPic && armedPic.fallbackKey !== live.slide.key ? armedPic : undefined);
    }
    this.flips.sendStep(live, state);
    for (const name of PLAN_LAYERS) {
      const lp = live[name] as LayerPlan<{ key: string }>;
      const raced = name === 'slide' && !!livePic;
      if (!raced) this.ensureContent(name, lp, live, state, 'live');
      // GateFix17: the layer's flip is sent before the armed cue's job of the layer. The asset worker posts a drawn
      // job straight to the render worker, so the armed cue's content sent before the flip could reach the render
      // worker first: with no flip pending yet, it took the armed stack from the GO's content, which the flip then
      // waited for (gate epoch 17, arm J's ?picture=off window: a GO never drawn). Sent first, the flip is pending
      // when that content comes, and the stack queues it behind the flip's target (`LayerStack.offer`).
      if (!raced && !this.companionHeld(livePic, lp.key)) {
        // Re-arming a restarted render worker: the hold covers it, and it comes down 200 ms after the live
        // keys are held, so a crossfade into the re-armed content (a late flip fades from its arrival)
        // would be seen half-done. Cuts, until the screen is covered by the renderer again.
        const fade = this.awaitingCover ? 0 : lp.fadeMs;
        this.flips.sendFlip(
          name,
          this.failures.shown(lp.key),
          lp.at,
          fade,
          name === 'slide' ? live.slideCue : -1,
          lp.fx,
        );
      }
      const ap = armed?.[name] as LayerPlan<{ key: string }> | undefined;
      // Q148: the next cue's live-drawn slide stays armed until the render worker holds its picture (a GO then shows
      // the picture if held, else this slide at once); once the picture is held it is released.
      if (ap && ap.key !== lp.key && !(name === 'slide' && armedPicHeld))
        this.ensureContent(name, ap, armed!, state, 'armed');
      else if (
        ap &&
        ap.key !== lp.key &&
        name === 'slide' &&
        this.arming.inflightRole.get(ap.key) === 'armed'
      )
        this.releaseJob(ap.key);
    }
    this.media.syncVideos(live, armed);
    this.media.syncAudio(live, armed, state);
    this.media.reportPending();
    this.props.syncProps(false);
    this.warm.syncWarm(afterGo, planOpts);
    if (!this.preview) this.warm.syncWarmUnits(state);
    this.cancelSuperseded();
    this.checkCover();
  }

  /**
   * Cancel the asset jobs that no plan needs any more (design/27 §7.5): the armed cue changed before its
   * job ran (Next pressed quickly), a props second passed, the warm cue moved on. The asset worker drops
   * them, or stops them at their next step, and answers nothing; they are forgotten here at once, so a
   * key needed again later is simply sent again. A slide that waited for a late image keeps waiting for it.
   * `warm` false (the early call at a pictured GO): the warm job is judged at the end of the sync only.
   */
  private cancelSuperseded(warm = true): void {
    const need = new Set<string>();
    for (const p of [this.plans.live, this.plans.armed])
      if (p) for (const n of PLAN_LAYERS) need.add((p[n] as LayerPlan<{ key: string }>).key);
    if (this.props.propsKey) need.add(this.props.propsKey);
    const gone = [...this.arming.assetInflight].filter((k) => !need.has(k));
    for (const k of gone) {
      this.arming.forget(k);
      this.images.cancelled(k);
    }
    if (warm) this.warm.dropSuperseded(gone);
    if (!gone.length) return;
    this.laneStats.cancelled(gone.length);
    this.ports.postAsset({ t: 'cancel', keys: gone });
  }

  /** A superseded live fallback a plan still names (picture-link `release`): cancelled and forgotten here. */
  private releaseJob(key: string): void {
    if (!this.arming.assetInflight.has(key)) return;
    this.arming.forget(key);
    this.images.cancelled(key);
    this.laneStats.cancelled(1);
    this.ports.postAsset({ t: 'cancel', keys: [key] });
  }

  /** Rule g: a held layer of a pictured cue not flipped yet rides that cue's first flipCue (`companions`). */
  private companionHeld(livePic: { cue: number } | undefined, key: string): boolean {
    return (
      !!livePic &&
      this.pictures!.holdsCompanions(livePic.cue) &&
      (this.failures.shown(key) === '' || this.arming.heldSet.has(this.failures.shown(key)))
    );
  }

  // ---------------------------------------------------------------- content

  private ensureContent(
    name: PlanLayer,
    lp: LayerPlan<{ key: string }>,
    plan: FramePlan,
    _state: LiveState,
    role: JobRole,
  ): void {
    const key = lp.key;
    if (!key || this.failures.errorBlocks(key) || !this.ports.render) return;
    const layer = LAYER_INDEX[name];
    const video =
      (name === 'background' && plan.background.desc?.kind === 'video') ||
      (name === 'media' && plan.media.desc?.kind === 'video');
    // A slide whose clip plays in its box: a scene drawn for another slot or load generation (none was
    // free then, or the slot was loaded again since) is drawn again in place.
    const scene =
      name === 'slide' && plan.slide.desc ? this.media.slideVideo(plan.slide.desc, plan) : undefined;
    // A generated background's still carries the slot its motion comes in: sent again when that is another one.
    const bg = name === 'background' ? plan.background.desc : undefined;
    const motion =
      (bg?.generated && this.config?.motion?.enabled) || bg?.countdown
        ? this.backgrounds.motionSlots.find(key)
        : undefined;
    const stale = scene
      ? this.sceneVideo.get(key) !== sceneSig(scene)
      : !!motion && this.backgrounds.stillGen.get(key) !== motion.gen;
    if (role === 'live' && name === 'slide') {
      // A GO to the cue whose armed job is still running (it is in flight, so nothing is sent for it below), or
      // whose warm job is: that job stops waiting for units, so the GO never waits for them.
      if (this.arming.inflight.has(key)) this.arming.hurry(name, key);
      else this.warm.hurry(key);
    }
    if (video) {
      // A video key is only valid while a media slot still holds that video (slots are reused).
      const pair = name === 'background' ? this.media.bgPair : this.media.mdPair;
      const slot = pair.find(key);
      if (this.arming.inflight.has(key)) return;
      if (slot?.ready && this.arming.has(key)) return;
    } else {
      // After an asset worker restart: the new worker makes the held slide's parts again; it is drawn again once
      // they are reported (`unitsReady`).
      if (
        name === 'slide' &&
        this.units.remake.delete(key) &&
        plan.slide.desc &&
        this.arming.has(key) &&
        !this.arming.inflight.has(key)
      )
        this.remakeUnits(plan.slide.desc, key, layer, role);
      if (
        this.arming.has(key) &&
        !this.images.refreshKeys.has(key) &&
        !stale &&
        !this.units.unitRefreshDue(key)
      )
        return;
    }
    if (this.arming.inflight.has(key) && !stale) return;
    if (name === 'background' && plan.background.desc) {
      const d = plan.background.desc;
      if (d.kind === 'image') {
        const job: AssetJob = { kind: 'image', layer, key, hash: d.hash, fit: 'cover' };
        if (motion) {
          job.motion = { slot: motion.slot, gen: motion.gen };
          if (this.arming.has(key)) job.refresh = true;
          this.backgrounds.stillGen.set(key, motion.gen);
        }
        this.arming.job(job, role);
      } else this.media.armVideo(this.media.bgPair, layer, key, d.hash, true, FIT_COVER);
    } else if (name === 'slide' && plan.slide.desc) {
      const d = plan.slide.desc;
      // A re-draw for an image that arrived late replaces the renderer's copy in place; one for late units
      // (`unitsReady`) fades in over REFRESH_FADE_MS while the slide is on screen, swaps silently while armed,
      // and runs below the live and armed cues (role 'late').
      const images = this.images.take(key);
      const units = this.units.take(key);
      const refresh = images || units || (stale && this.arming.has(key));
      const onScreen = this.plans.live?.slide.key === key;
      this.sceneVideo.set(key, scene ? sceneSig(scene) : '');
      this.arming.job(
        {
          kind: 'slide',
          layer,
          key,
          cueIndex: d.cueIndex,
          slide: d.slide,
          ...(d.full ? { full: d.full } : {}),
          ...(d.moves ? { moves: true as const } : {}),
          nextSlide: d.nextSlide,
          isSong: d.isSong,
          presentationKind: d.presentationKind,
          look: this.look,
          images: this.slideImages(d.full ?? d.slide, d.nextSlide),
          refresh: refresh || undefined,
          ...(units && onScreen ? { refreshFadeMs: REFRESH_FADE_MS } : {}),
          video: scene,
          ...this.slideFontScope(d.presentationId),
        },
        units && !images && !stale ? 'late' : role,
      );
    } else if (name === 'lowerThird' && plan.lowerThird.desc) {
      const { text, words } = plan.lowerThird.desc;
      this.arming.job(
        { kind: 'lowerThird', layer, key, text, look: this.look, ...(words ? { words } : {}) },
        role,
      );
    } else if (name === 'media' && plan.media.desc) {
      const d = plan.media.desc;
      if (d.kind === 'image')
        this.arming.job(
          { kind: 'image', layer, key, hash: d.hash, fit: 'contain', cueIndex: d.cueIndex },
          role,
        );
      else this.media.armVideo(this.media.mdPair, layer, key, d.hash, d.loop, FIT_CONTAIN, d.cueIndex);
    }
  }

  /**
   * mediaId -> file hash of every picture the slides draw (`drawnMediaIds`: the slide's picture, its
   * PowerPoint reference picture or imported page, then its image objects, only the operator's own on a
   * reference picture; design/27 §5): an image itself, a video's poster (an ImageObject whose media is a
   * video shows its poster, as thumbnails and the editor do; design/27 §8).
   */
  private slideImages(...slides: (Slide | undefined)[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const s of slides) {
      if (!s) continue;
      for (const id of drawnMediaIds(s)) {
        const m = this.mediaById(id);
        const f = m ? stillFile(m) : undefined;
        if (f) out[id] = f.hash;
      }
    }
    return out;
  }

  /**
   * The font scope of a slide job (B3 embedded fonts): the presentation's id when one of its deck-embedded faces is
   * listed for this output, so the asset worker draws it with them (`withFontScope`); else nothing (the library's
   * faces, as before). Every slide job is built with it, and a B2 composite draw job must be too (plan §4.2 fix 5).
   */
  private slideFontScope(presentationId: string): { fontScope?: string } {
    return this.fonts.scoped(presentationId) ? { fontScope: presentationId } : {};
  }

  /**
   * Ask the restarted asset worker to make the units of the slide the renderer holds under `key` (`remake`): a
   * late job of it, reported with `unitsReady` as any; nothing is drawn until then.
   */
  private remakeUnits(d: SlideDesc, key: string, layer: number, role: JobRole): void {
    this.ports.postAsset({
      t: 'units',
      job: {
        kind: 'slide',
        layer,
        key,
        cueIndex: d.cueIndex,
        slide: d.slide,
        ...(d.full ? { full: d.full } : {}),
        ...(d.moves ? { moves: true as const } : {}),
        nextSlide: d.nextSlide,
        isSong: d.isSong,
        presentationKind: d.presentationKind,
        look: this.look,
        images: this.slideImages(d.full ?? d.slide, d.nextSlide),
        ...this.slideFontScope(d.presentationId),
        // The remake draws nothing: the playing image is only the anchor of the frame's split (renderer `frame.ts`),
        // which a slide with its video in place splits below the video.
        ...(d.video ? { video: { objectId: d.video.objectId, slot: 0, gen: 0 } } : {}),
      },
      role: role === 'live' ? 'live' : 'armed',
    });
  }

  // ---------------------------------------------------------------- cache

  private ensureFiles(): void {
    const state = this.state();
    const { files, fonts } = wantedFiles(state, {
      config: this.config,
      look: this.look,
      preview: this.preview,
      picture: this.deps.picture ?? 'on',
      hubPrerender: this.hubPrerender,
      nofill: !!this.deps.armH?.nofill,
    });
    // Fonts go to the asset worker before any text job (its queue is ordered).
    this.fonts.list(fonts);
    // Before the first state (hub or cached) the manifest is fonts and logo only: filling it would race
    // the real one and, worse, prune the service files. Wait for a state (review item 8).
    if (!this.link.mirror.ready && !this.cachedState) return;
    this.cache.want(files, fonts, state, !!this.config && !this.config.output.audioMaster);
  }

  /** A cache fill ended: what waited for its files is drawn again. */
  private async cacheFilled(complete: boolean): Promise<void> {
    await this.images.rearmMissing();
    // A font the asset worker could not read may be in the cache now: it retries the failed ones at once.
    if (complete && this.fonts.fontsFailed) {
      this.fonts.resend();
      this.ensureFiles();
    }
    this.requestSync();
  }

  /** `FileCache.verifyCache`, while live or by `force` (the chaos hook). */
  verifyCache(force: boolean): Promise<number> {
    return this.cache.verifyCache(force, this.state().mode === 'live');
  }

  // ---------------------------------------------------------------- workers

  private onRender(m: FromRender): void {
    switch (m.t) {
      case 'ready':
        this.compositor = m.compositor;
        this.renderNote = m.note;
        this.renderer.ready();
        this.diagLog(`renderer ready: ${m.compositor}${m.note ? ` (${m.note})` : ''}`);
        this.requestSync();
        return;
      case 'telemetry':
        this.renderer.telemetry(m.tel);
        this.pictures?.presented(m.tel.slideCue);
        this.compositor = m.tel.compositor;
        return;
      case 'frames':
        this.frames = m.frames;
        return;
      case 'held': {
        this.arming.report(m.layers);
        // What the renderer no longer holds needs no re-draw.
        this.images.prune();
        this.fonts.prune();
        this.units.prune();
        for (const k of this.sceneVideo.keys()) if (!this.arming.has(k)) this.sceneVideo.delete(k);
        for (const k of this.staleScenes) if (!this.arming.has(k)) this.staleScenes.delete(k);
        for (const k of this.backgrounds.stillGen.keys())
          if (!this.arming.has(k)) this.backgrounds.stillGen.delete(k);
        this.requestSync();
        this.queueView();
        return;
      }
      case 'lost':
        // A rebuild may take seconds: it is not a stuck renderer (review 2026-11-04 item 8).
        this.diagLog(`GPU device lost: ${m.reason}; rebuilding`);
        this.renderer.rebuilding();
        return;
      case 'restored':
        this.compositor = m.compositor;
        if (m.compositor === 'webgpu') this.renderNote = undefined;
        this.diagLog(`renderer restored (${m.compositor})`);
        this.renderer.restored();
        return;
      case 'fatal':
        this.fatal = m.error;
        this.diagLog(`fatal: ${m.error}`);
        return;
      // B1 pictures (picture-contract.ts): the link's picture client reads them (absent: pictures off).
      case 'flipAck': {
        if (this.flips.companionsLost(m)) this.requestSync();
        this.pictures?.onFlipAck(m);
        return;
      }
      case 'pictureHeld':
        this.pictures?.onHeld(m);
        return;
      case 'pictureGone':
        this.pictures?.onGone(m);
        return;
      case 'ring': {
        this.pictures?.onRing(m.ring);
        const id = this.ringAsks.shift();
        if (id !== undefined) this.post({ t: 'probe', id, ring: m.ring });
        return;
      }
      // Main-thread messages: never on the link's port.
      case 'snapshot':
        m.bitmap.close();
        return;
      case 'bitmapCounts':
      case 'needCanvas':
      case 'canvasUnused':
        return;
      default:
        unhandled(m);
        return;
    }
  }

  private onAsset(m: FromAsset): void {
    if (m.t === 'done' || m.t === 'error') this.cache.jobAnswered();
    switch (m.t) {
      case 'done': {
        this.pictures?.onFallbackDone(m.key, m.gen, m.job);
        const role = this.arming.inflightRole.get(m.key);
        this.arming.forget(m.key);
        this.arming.delivered.set(m.key, Date.now());
        this.underlay.drawn(m);
        this.units.drawn(m, role);
        if (m.lane) this.laneStats.add(m.lane, m.waitMs ?? 0, m.busyMs ?? 0, m.longestMs ?? 0);
        this.failures.armed(m.key);
        this.fonts.drawn(m.key, m.fontFallbacks);
        {
          const line = this.perf.done(m);
          if (line) this.diagLog(line);
        }
        if (m.skippedImages)
          this.diagLog(`${m.key.slice(0, 60)}: ${m.skippedImages} image(s) over the cue budget`);
        this.images.drawn(m.key, m.missingImages);
        return;
      }
      case 'error': {
        // B1 (O12): a picture's fallback draw failed (its generation and job echoed): the race counts and logs it.
        if (m.gen !== undefined && m.job !== undefined)
          this.pictures?.onFallbackFailed(m.key, m.gen, m.job, m.error);
        this.arming.forget(m.key);
        if (m.cause !== 'missing') this.diagLog(`arm ${m.key.slice(0, 60)}: ${m.error}`);
        const unavailable = m.cause === 'unavailable' || m.cause === 'missing';
        this.failures.armFailed(m.key, m.error, m.cause === 'missing' ? 'missing' : unavailable);
        if (m.hash && m.source === 'opfs')
          void this.cache.dropCached(m.hash, `cached ${m.hash.slice(0, 8)} failed to decode`);
        if (!unavailable) setTimeout(() => this.requestSync(), ERROR_RETRY_MS + 50);
        return;
      }
      case 'warmed':
        this.warm.warmed(m.key);
        this.laneStats.add('bulk', m.waitMs, m.busyMs, m.longestMs);
        return;
      case 'unitsReady':
        this.units.ready(m);
        return;
      case 'unitsWarmed':
        this.warm.unitsWarmed(m);
        return;
      case 'drawing': {
        const on = Object.entries(m.switches)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ');
        if (on) this.diagLog(`drawing switches: ${on}`);
        this.drawingSwitches = on;
        return;
      }
      case 'fonts':
        this.fonts.loaded(m, this.state().mode !== 'live');
        return;
      // B1 pictures (picture-contract.ts): the link's picture client reads them (absent: pictures off).
      case 'picture':
        this.pictures?.onReport(m);
        return;
      case 'standIn':
        this.pictures?.onStandIn(m);
        return;
      case 'beat':
        this.pictures?.onBeat(m);
        return;
      case 'span':
        this.pictures?.onSpan(m);
        return;
      case 'slice':
        this.pictures?.onSlice(m);
        return;
      case 'pong':
        this.pictures?.onPong(m);
        return;
      case 'want': {
        // A worker's read missed OPFS: if the fill downloads that file, answer once it is
        // stored so the read takes it from OPFS (one GET); otherwise at once, and the worker fetches it. The answer
        // goes to the port that asked: a worker restarted meanwhile never gets an older worker's answer.
        const port = this.ports.asset;
        const answer = (stored: boolean) => {
          try {
            port?.postMessage({ t: 'wanted', n: m.n, hash: m.hash, stored } satisfies ToAsset);
          } catch {
            /* that channel is gone */
          }
        };
        const p = this.cache.downloads.wait(m.hash);
        if (!p) answer(false);
        else
          p.then(
            (o) => answer(o.ok),
            () => answer(false),
          );
        return;
      }
      default:
        unhandled(m);
        return;
    }
  }

  private clockOffset(): number {
    return clock.now() - (performance.timeOrigin + performance.now());
  }

  private sendClock(): void {
    const off = this.clockOffset();
    if (Math.abs(off - this.clockOffsetSent) < 0.5) return;
    this.clockOffsetSent = off;
    this.ports.postRender({ t: 'clock', offset: off });
    this.post({ t: 'clock', offset: clock.now() - Date.now() });
  }

  /** After a render rebuild, tell the host when the live content is held again (it removes the hold). */
  private checkCover(): void {
    if (!this.awaitingCover) return;
    const live = this.plans.live;
    let ok = !!live;
    if (live)
      for (const name of PLAN_LAYERS) {
        const key = this.failures.shown(live[name].key);
        const h = this.arming.held[LAYER_INDEX[name]];
        if (key && h?.live !== key) ok = false;
      }
    if (ok || Date.now() - this.coverSince > COVER_TIMEOUT_MS) {
      this.awaitingCover = false;
      this.diagLog(
        ok ? 'live content re-armed after the render rebuild' : 'render rebuild: uncovering after timeout',
      );
      this.queueView();
    }
  }

  // ---------------------------------------------------------------- health and crash-only checks

  /**
   * Keys the live and armed frames need. A quarantined key is still required: the layer shows nothing
   * instead of it, so the cue is not armed (`armedOk` false, the key in `health.quarantined`).
   */
  private armRequired(): string[] {
    const keys: string[] = [];
    for (const p of [this.plans.live, this.plans.armed]) {
      if (!p) continue;
      for (const name of PLAN_LAYERS) keys.push((p[name] as LayerPlan<unknown>).key);
    }
    return keys;
  }

  buildHealth(): OutputHealth {
    const state = this.state();
    const errMap = new Map<string, string>();
    for (const [k, v] of this.failures.errors) errMap.set(k, v.error);
    for (const [k, v] of this.failures.quarantine) errMap.set(k, `quarantined: ${v}`);
    const arm = armStatus(this.armRequired(), this.arming.heldSet, errMap);
    const host = this.host;
    const hs = new Map((host?.slots ?? []).map((s) => [s.id, s]));
    for (const s of host?.slots ?? []) this.dropped.sample(`slot${s.id}`, s.srcId, s.dropped);
    const md = this.plans.live?.media.desc;
    const mdSlot = md?.kind === 'video' ? this.media.mdPair.find(md.key) : undefined;
    const au = this.plans.live?.audio.desc;
    const auSlot = au ? this.media.auPair.find(au.key) : undefined;
    const pos = hs.get((mdSlot ?? (this.config?.output.audioMaster ? auSlot : undefined))?.id ?? -1);
    const errors: string[] = [];
    if (this.fatal) errors.push(this.fatal);
    else if (this.pictureDue && this.renderer.renderTel().presented === 0)
      errors.push('This screen shows nothing yet.');
    for (const s of host?.slots ?? []) if (s.key && s.error) errors.push(s.error);
    if (this.failures.quarantine.size)
      errors.push(
        `${count(this.failures.quarantine.size, 'part')} couldn’t be drawn and ${this.failures.quarantine.size === 1 ? 'is' : 'are'} left out`,
      );
    if (this.images.missingImages.size)
      errors.push(
        `${count(this.images.missingImages.size, 'slide')} ${this.images.missingImages.size === 1 ? 'is' : 'are'} shown without an image that isn’t ready yet`,
      );
    errors.push(...this.cache.cacheErrors());
    if (host?.reloadRefused) errors.push(host.reloadRefused);
    const master = !!this.config?.output.audioMaster;
    const h = buildHealth({
      render: this.renderer.renderTel(),
      mainLongTasks: host?.longTasks ?? 0,
      live: state.live,
      armed: state.armed,
      arm,
      cache: this.cache.cacheProgress,
      videoDropped: this.dropped.total,
      audio: master ? (host?.audio ?? 'none') : undefined,
      meters: master ? host?.meters : undefined,
      mediaPositionMs: pos ? pos.positionMs : undefined,
      mediaDurationMs: pos?.durationMs ?? md?.durationMs,
      errors,
      appVersion: APP_VERSION,
      raster: this.perf.raster.summary(),
      rasterAlarm: this.perf.rasterAlarm.summary(),
      rasterHeavy: this.perf.rasterHeavy,
      size: { width: this.width, height: this.height },
      fontCoverage: this.perf.fontCoverage(),
    });
    if (pageSaved()) h.saved = true;
    const out: OutputHealth = {
      ...(h as OutputHealth),
      compositor: this.compositor === 'none' ? undefined : this.compositor,
      mainThreadStallMs: Math.round(this.maxStall),
      recentLog: this.log.slice(-20).map((l) => l.slice(0, 300)),
      workers: host?.workers.map((w) => ({
        name: w.name,
        generation: w.generation,
        restarts: w.restarts,
        lastReason: w.lastReason?.slice(0, 300),
        gaveUp: w.gaveUp,
      })),
      quarantined: this.failures.quarantine.size
        ? {
            count: this.failures.quarantine.size,
            items: [...this.failures.quarantine.keys()].slice(0, 20).map((k) => k.slice(0, 300)),
          }
        : undefined,
      fontFallbacks: this.fonts.fontFallbacks.size ? [...this.fonts.fontFallbacks].slice(0, 20) : undefined,
      cacheRepairs: this.cache.cacheRepairs || undefined,
      busTransport: this.link.fallback?.transport,
      unitsMade: this.units.unitsMade || undefined,
      unitsLate: this.units.unitsLate || undefined,
      unitCacheBytes: this.units.unitCacheBytes || undefined,
      ...(this.framesOverNotice && this.underlay.framesOver
        ? {
            framesOver: this.underlay.framesOver,
            ...(this.underlay.framesOverCueNow() >= 0
              ? { framesOverCue: this.underlay.framesOverCueNow() }
              : {}),
          }
        : {}),
    };
    return out;
  }

  private sendHealth(): void {
    this.sampleStall();
    let h: OutputHealth;
    try {
      h = this.buildHealth();
    } catch (err) {
      this.diagLog(`health failed: ${(err as Error).message}`);
      return;
    }
    this.maxStall = 0;
    this.lastHealth = h;
    for (const line of this.perf.alarmChanges(h, `${this.width}x${this.height}`)) this.diagLog(line);
    this.link.sendHealth(h);
    this.checkRenderer();
    this.checkCover();
  }

  private checkRenderer(): void {
    this.renderer.checkRenderer(this.host, this.state().mode === 'live', this.compositor);
  }

  // ---------------------------------------------------------------- introspection

  telemetry(): Record<string, unknown> {
    const h = this.lastHealth ?? this.buildHealth();
    return {
      ...h,
      compositor: this.compositor,
      // Arm H's toggles in force (test mode `?h=`): a run's dump proves which variant ran.
      ...(this.deps.armH ? { armH: Object.keys(this.deps.armH).sort().join(',') } : {}),
      bus: this.link.bus,
      frameMs: this.renderer.tel.frameMs,
      frames: this.frames,
      // The slide cue on screen and the hub time of the frame that first drew it (e2e flip skew).
      slideFlip: { cue: this.renderer.tel.slideCue ?? -1, at: this.renderer.tel.slideFlipAt ?? 0 },
      resyncs: this.gaps,
      invariantResyncs: this.invariantResyncs,
      // The asset worker's raster lanes (design/27 §7.5): per-lane wait and busy percentiles.
      lanes: this.laneStats.summary(),
    };
  }

  introspect(): Record<string, unknown> {
    const s = this.state();
    return {
      outputId: this.link.outputId,
      look: this.look.id,
      mode: s.mode,
      seq: s.seq,
      live: s.live,
      armed: s.armed,
      slideCue: this.plans.live?.slideCue ?? -1,
      keys: {
        live: this.plans.live ? Object.fromEntries(PLAN_LAYERS.map((n) => [n, this.plans.live![n].key])) : {},
        armed: this.plans.armed
          ? Object.fromEntries(PLAN_LAYERS.map((n) => [n, this.plans.armed![n].key]))
          : {},
        props: this.props.propsKey,
      },
      held: this.arming.held,
      inflight: [...this.arming.inflight],
      warm: { sent: this.warm.warmSent, running: this.warm.warmRunning },
      units: {
        made: this.units.unitsMade,
        late: this.units.unitsLate,
        cacheBytes: this.units.unitCacheBytes,
        framesMade: this.underlay.framesMade,
        framesOver: this.underlay.framesOver,
        frameWorkBytes: this.underlay.frameWorkBytes,
        warmed: [...this.warm.warmedCues],
        warmStopped: this.warm.warmUnitsStopped,
        lateParts: [...this.units.lateParts],
        refresh: [...this.units.unitRefresh],
        remake: [...this.units.remake],
        lateDrawn: Object.fromEntries(this.units.lateDrawn),
        redrawMs: Object.fromEntries(this.units.redrawMs),
      },
      drawing: this.drawingSwitches,
      errors: Object.fromEntries([...this.failures.errors].map(([k, v]) => [k, v.error])),
      quarantined: [...this.failures.quarantine.keys()],
      missingImages: Object.fromEntries(this.images.missingImages),
      scenes: Object.fromEntries(this.sceneVideo),
      motion: this.host?.motion,
      cache: this.cache.cacheProgress,
      cacheRepairs: this.cache.cacheRepairs,
      recentManifests: this.cache.recentManifests.map((r) => ({ at: r.at, files: r.files.length })),
      preview: this.preview
        ? { presentation: this.preview.presentation.id, slideId: this.preview.slideId }
        : null,
      compositor: this.compositor,
      bus: this.link.bus,
      transport: this.link.fallback?.transport,
      gens: this.ports.gens,
      size: `${this.width}x${this.height}`,
      resyncs: this.gaps,
      invariantResyncs: this.invariantResyncs,
      pictures: this.pictures
        ? {
            giveUps: this.pictures.giveUps,
            noStandIn: this.pictures.noStandIn,
            stalls: this.pictures.stalls,
            fallbackFailed: this.pictures.fallbackFailed,
          }
        : null,
      log: [...this.log],
    };
  }

  private diagnostics(): Record<string, unknown> {
    const h = this.lastHealth ?? this.buildHealth();
    const s = this.state();
    const workers = (this.host?.workers ?? [])
      .map(
        (w) =>
          `${w.name} g${w.generation}${w.restarts ? ` (${count(w.restarts, 'restart')})` : ''}${w.gaveUp ? ' GAVE UP' : ''}`,
      )
      .join(', ');
    return {
      output: `${this.config?.output.name ?? '?'} (${this.link.outputId})`,
      look: `${this.look.name} [${this.look.id}]`,
      bus: this.link.bus,
      compositor: this.compositor + (this.renderNote ? ` — ${this.renderNote}` : ''),
      ...(this.config?.motion?.enabled
        ? {
            generated: this.config.motion.moving
              ? (this.host?.motion ?? 'none yet')
              : 'still images (Settings)',
          }
        : {}),
      gpuMB: h.gpuMB,
      resolution: `${this.width}x${this.height}`,
      fps: h.fps,
      presented: h.presented,
      missed: h.missed,
      longTasks: h.longTasks,
      lateFlips: h.lateFlips,
      gpuLost: h.gpuLost,
      videoDropped: h.videoDropped,
      mainStallMs: h.mainThreadStallMs,
      cache: `${h.cache.ready}/${h.cache.total}${this.cache.cacheRepairs ? ` (${this.cache.cacheRepairs} repaired)` : ''}`,
      live: s.live,
      armed: `${s.armed ?? '-'} ${h.armedOk ? 'ok' : h.armError ? `error: ${h.armError}` : 'pending'}`,
      quarantined: this.failures.quarantine.size
        ? [...this.failures.quarantine.keys()].map((k) => k.slice(0, 40)).join(', ')
        : '-',
      fonts: this.fonts.fontFallbacks.size
        ? `fallback for ${[...this.fonts.fontFallbacks].join(', ')}`
        : 'ok',
      ...perfDiagnostics(h),
      rasterLanes: this.laneStats.line(),
      units: `${this.units.unitsMade} made, ${this.units.unitsLate} slide(s) with late parts, cache ${Math.round(this.units.unitCacheBytes / 1e6)} MB${this.underlay.framesOver ? `, ${this.underlay.framesOver} frame(s) over their time` : ''}${this.warm.warmedCues.length ? `, ${this.warm.warmedCues.length} cue(s) warmed` : ''}${this.drawingSwitches ? `; ${this.drawingSwitches}` : ''}`,
      workers: workers || '-',
      audio: h.audio ?? (this.config?.output.audioMaster ? 'none' : 'not master'),
      media:
        h.mediaPositionMs !== undefined
          ? `${Math.round(h.mediaPositionMs / 1000)}s / ${Math.round((h.mediaDurationMs ?? 0) / 1000)}s`
          : '-',
      clockOffset: `${Math.round(clock.offset)} ms (rtt ${Math.round(clock.rtt)} ms)`,
      error: h.error ?? '-',
    };
  }
}

/** The slot and load generation a slide's scene was drawn for. */
function sceneSig(v: { slot: number; gen: number }): string {
  return `${v.slot}|${v.gen}`;
}
