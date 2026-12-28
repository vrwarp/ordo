import { pageSaved } from './saved.ts';
import { ErrorBudget, type OutputLink, api, clock, fileUrl } from '@ordo/client';
import { joinSaved, loadCopy, saveCopy, slimState } from '@ordo/client/savedLive.ts';
import {
  type Cue,
  DEFAULT_LOOKS,
  type Font,
  LOOK_MAIN,
  type LiveState,
  MUSIC_FADE_MS,
  type Look,
  type ManifestFile,
  type Media,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
  canonicalJson,
  drawnMediaIds,
  fontRowKey,
  PICTURE_MEDIA_PREFIX,
  picturedForm,
  sha256Text,
  isHiddenCue,
  manifestFiles,
  playableFile,
  screenFiles,
  nextCountdownTurn,
  shownPresentations,
  stillFile,
  visibleFonts,
} from '@ordo/domain';
import { GoCounterWriter } from '@ordo/renderer/go-counter.ts';
import { FRAMES_OVER_NOTICE_ON } from '@ordo/domain/framesOverNotice.ts';
import { autoAdvance, checkInvariants, isStale, reduce, songDue, startSlideSound } from '@ordo/live-state';
import { APP_VERSION, type OutputConfigRes, type OutputHealth, ROUTES } from '@ordo/protocol';
import {
  type AssetJob,
  type AudioDesc,
  DroppedFrames,
  EMPTY_TELEMETRY,
  FIT_CONTAIN,
  FIT_COVER,
  type FramePlan,
  type FromAsset,
  type FromRender,
  type HeldKeys,
  type JobRole,
  LAYER_INDEX,
  type LayerPlan,
  type MediaDesc,
  type RecentManifest,
  type RenderTelemetry,
  SRC_VIDEO,
  type SlideDesc,
  type ToAsset,
  type ToRender,
  type WarmJob,
  type WarmUnitsJob,
  armStatus,
  buildHealth,
  clampLook,
  clampSlide,
  fontLoads,
  keepSet,
  lookSignature,
  mayPrune,
  planFrame,
  planPreview,
  propsEvalTime,
  propsModel,
  propsTickDelay,
  findSlide,
  GO_ARM_STANDIN,
  rememberManifest,
  resolveLook,
} from '@ordo/renderer';
import {
  type AudioRoute,
  type HostStatus,
  type LinkToMain,
  type LinkView,
  type MediaCommand,
  type MediaEvent,
  RENDER_DEAD_AFTER_MS,
  type Transport,
  type WorkerName,
} from './host-protocol.ts';
import { type FillRanks, fillOrder, pictureRanks, quietWait } from './fill-order.ts';
import { LaneStats } from './lane-stats.ts';
import { LATE_HOLD_MS, LATE_REDRAW_MAX_MS, LATE_RESTARTS, REFRESH_FADE_MS } from './late.ts';
import { SlotPair } from './media.ts';
import { swellLevel } from '@ordo/renderer/motion/swell.ts';
import { MotionSlots, type MotionWant } from './motion-slots.ts';
import { PerfHealth, perfDiagnostics } from './perf-health.ts';
import {
  Downloads,
  type FileBody,
  type FillFailure,
  type StreamStore,
  findCorrupt,
  fillStreaming,
} from './opfs.ts';
import { LinkTrace } from './link-trace.ts';
import {
  type FallbackFields,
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

const DELIVERED_GRACE_MS = 1500;
/**
 * A delivered key a held report does not show is taken as let go (evicted) once it was delivered this long ago: the
 * render worker reports held keys within 40 ms of a change, so a report this late would show it if it were held.
 */
const DELIVERED_REPORT_MS = 250;
const ERROR_RETRY_MS = 3000;
/** A drawn countdown not seen for this long is shown in words. */
const COUNTDOWN_UNSEEN_MS = 3000;
/** What the host is told of generated backgrounds while there are none to move (`syncMotion`): not sent again. */
const MOTION_OFF = JSON.stringify({ t: 'motion', on: false, slots: [] });
const STATE_CACHE_MAX_AGE_MS = 12 * 3600_000;
/**
 * The service's copy is saved on this computer (once, in pieces: packages/client savedLive.ts) after the window
 * presented a frame following its arrival, and at the latest this long after it arrived.
 */
const COPY_SAVE_LATEST_MS = 5000;
/**
 * Track G (`GO_ARM_STANDIN`): the GOed slide is not drawn again (its late parts) before its flip time plus this long,
 * so no re-draw competes with the flip for the CPU or replaces the content the flip waits on (`unitRefreshDue`).
 */
export const FLIP_QUIET_MS = 50;
/** The props tick wakes this long before each whole second to rasterize that second's text. */
const PROPS_LEAD_MS = 150;
/** Arm failures of one key within a minute before it is quarantined for the rest of the service. */
const ARM_FAILURES_BEFORE_QUARANTINE = 3;
/** While live, no frame presented for this long (with the page painting) means the renderer is stuck. */
const NO_FRAME_MS = 3000;
/** A rebuilt renderer gets this long to present before the stall check applies to it. */
const RENDER_GRACE_MS = 10_000;
/** A second renderer stall within this window reloads the window instead of restarting the renderer. */
const STALL_RELOAD_WINDOW_MS = 120_000;
/** A render worker that posted no telemetry (every 250 ms) for this long has stopped talking: died or blocked. */
const RENDER_SILENT_MS = 1000;
/**
 * A silent render worker is its supervisor's to restart (RENDER_DEAD_AFTER_MS after its last heartbeat); the
 * no-frame check acts on it only once that restart is this late, as for a worker the supervisor gave up on.
 */
const RENDER_RESTART_DUE_MS = 2 * RENDER_DEAD_AFTER_MS;
/**
 * The no-frame check runs with the health tick (every 1 s). A longer gap between its runs means this thread, or
 * the whole page or machine, was paused (a suspend, a long stall): nothing could be presented or posted meanwhile,
 * so the check judges again from the resume (the supervisor's own rule, isolation.ts `check`; Answers13, arm M).
 */
const RENDER_CHECK_GAP_MS = 4000;
/** A persisted operator hold is honoured after a reload for at most this long (one long service day). */
const HELD_MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** Cached files are checked against the manifest this often while live. */
const INTEGRITY_EVERY_MS = 30_000;
/** How long a hidden render rebuild may wait for its live content before the hold is removed anyway. */
const COVER_TIMEOUT_MS = 8000;
const IDB_READ_TIMEOUT_MS = 1500;
/** An unavailable file (outage, not cached yet) is retried after 1, 2, 4, 8 s, then every 15 s. */
const UNAVAILABLE_BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000];
/** A GPU device rebuild longer than this is treated as a stuck renderer after all. */
const REBUILD_MAX_MS = 15_000;
/** Cache-fill retries of one file that could not be stored: backoff after each failed fill, doubling. */
const FILE_RETRY_BASE_MS = 10_000;
const FILE_RETRY_MAX_MS = 5 * 60_000;
const NETWORK_RETRY_BASE_MS = 4000;
const NETWORK_RETRY_MAX_MS = 30_000;
/** A file the hub does not have (404/410) is tried again after 60 s, doubling to FILE_RETRY_MAX_MS. */
const MISSING_RETRY_BASE_MS = 60_000;
/** A slide drawn without an image is drawn again for a file that arrived at most this often. */
const REFRESH_MIN_MS = 2000;
/** A file that cannot be stored (full disk, storage error) is given up on after this many fills. */
const FILE_ATTEMPTS = 4;
/** A media event replayed by the host is acted on only while this fresh. */
const PENDING_ENDED_MS = 60_000;
/** Slides of the live playlist a warm-up job carries at most (design/14 "Late units"). */
const WARM_UNITS_MAX_SLIDES = 200;

/** What "Send to preview" asked an idle output to show (prd/03). */
export type PreviewRequest = {
  presentation: Presentation;
  slideId?: string;
  /** Media the slide references (background, images), when the sender included them. */
  media?: Media[];
};

type PlanLayer = 'background' | 'slide' | 'lowerThird' | 'media';
const PLAN_LAYERS: PlanLayer[] = ['background', 'slide', 'lowerThird', 'media'];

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

/**
 * Mirror of one of the host's media slots, so slot choice (pick, busy, protect) runs in the link worker
 * with exactly the rules the main thread used before (design/25: the host only executes commands).
 */
const serviceLooks = (s: LiveState): Look[] => (s.mode === 'live' ? (s.resolved?.looks ?? []) : []);

export class SlotMirror {
  key = '';
  hash = '';
  ready = false;
  busyUntil = 0;
  error?: string;
  /** The current load streams from the hub (no complete copy in the service cache). */
  streamed = false;
  gen = 0;
  /** The current load was told to play since it loaded: it is off its first frame. */
  played = false;
  waiter?: { key: string; promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}

/**
 * The output window's link worker: link, live mirror, service cache, persistence, cue planning, arming,
 * props, health. Every state, config or cache change runs `sync()`, which plans the live and armed frames
 * for this output's look, prepares any content the render worker does not hold, schedules the flips and
 * drives the host's media elements.
 */
export class LinkCore {
  readonly link: OutputLink;
  private store: StreamStore;
  private json: JsonKv;
  private post: LinkCoreDeps['post'];
  private width: number;
  private height: number;
  private renderPort?: MessagePort;
  private assetPort?: MessagePort;
  private gens: Record<WorkerName, number> = { link: -1, render: -1, asset: -1 };

  config?: OutputConfigRes;
  look: Look = LOOK_MAIN;
  private lookSig = '';
  /** The running service's looks that `look` was taken from. */
  private lookFrom: Look[] | undefined;
  private cachedState?: LiveState;
  private compositor: 'webgpu' | '2d' | 'none' = 'none';
  /** The GO count traced while pictures are off (PictureLink counts them while on). */
  private offGoSeq = 0;
  private renderNote?: string;
  private fatal?: string;
  /** The window has had the time it needs to show its first picture. */
  private pictureDue = false;

  // Arm bookkeeping
  private held: HeldKeys[] = [];
  private heldSet = new Set<string>();
  private inflight = new Set<string>();
  /** The role each in-flight asset job was sent with: a GO hurries an armed one (`hurry`). */
  private inflightRole = new Map<string, JobRole | undefined>();
  /**
   * Asset jobs sent and not answered, in the order sent. The asset worker's lanes run each layer's jobs in
   * order and the most urgent first (design/27 §7.5), so the first is the likeliest to be the one it was
   * drawing when it stopped answering.
   */
  private assetInflight = new Set<string>();
  /**
   * Bulk work (design/27 §7.5): the warm job last sent (the pictures of the cue after the armed one), the
   * one still running ('' none), and the one the last sync wanted.
   */
  private warmSent = '';
  private warmRunning = '';
  private warmWanted = '';
  /** The slide key of the warm job running (a GO to it hurries it). */
  private warmRunningSlide = '';
  /** The live playlist's warm-up last sent (`warmUnits`: its key), and the cues it made or found units for. */
  private warmUnitsSent = '';
  private warmUnitsResolved?: LiveState['resolved'];
  private warmUnitsLook = '';
  private warmedCues: number[] = [];
  private warmUnitsStopped = '';
  /**
   * Late units (design/14 "Late units"): slide keys the asset worker made units for that the renderer's copy was
   * drawn without (`unitsReady`), to draw again with a fade on screen (silently when only armed), at most once
   * per `REFRESH_FADE_MS` a key and never while a GO's live job is in flight; and when each was last sent.
   */
  private unitRefresh = new Set<string>();
  private unitRefreshedAt = new Map<string, number>();
  /**
   * The draw time of each slide key's last re-draw for late parts (`done.rasterMs` of a 'late' job, at most 64
   * keys): what drawing it again costs. Not its first draw, which made the slide cold (its pictures, geometry
   * and units); a re-draw copies the made units.
   */
  private redrawMs = new Map<string, number>();
  /**
   * The parts each slide's late job has still to make (its last `unitsReady.left`) and when it said so (Date ms),
   * while any are and the job has not ended (`unitsReady.ended`).
   */
  private lateLeft = new Map<string, { left: number; at: number }>();
  /** Slides drawn again this showing because their late job stopped with parts left (`LATE_RESTARTS`). */
  private lateRestarts = new Map<string, number>();
  private unitRefreshTimer?: ReturnType<typeof setTimeout>;
  /** When `unitRefreshTimer` syncs (Date ms). */
  private unitRefreshAt = 0;
  /**
   * Slides the renderer holds that a restarted asset worker makes the parts of again before they are drawn again
   * (`{t: 'units'}`): drawn by the worker that went away, with parts left late or made and not drawn in yet.
   */
  private remake = new Set<string>();
  /** Slide keys drawn with units left for a late job (`done.unitsLeft`), until all are reported made. */
  private lateParts = new Set<string>();
  /** When the last re-draws with late parts reached the renderer (Date ms, by slide key; e2e and diagnostics). */
  private lateDrawn = new Map<string, number>();
  private prevLiveSlide = '';
  /** Health: units made by the asset worker, slides shown with parts that came late, its unit-cache bytes. */
  private unitsMade = 0;
  private unitsLate = 0;
  private unitCacheBytes = 0;
  /** The asset worker's underlay frames (renderer `frame.ts`): dropped past their time budget, bytes in progress. */
  private framesOver = 0;
  /**
   * d/svc 7 (W46): the slide key of the job whose done reported the last frame dropped past its budget ('': none).
   * The health names the live cue only while that slide is live (review live-5: an armed, warm-up or late job's drop
   * is never blamed on the cue live at the time).
   */
  private framesOverKey = '';
  /** W46 (review live-6): the playlist copy (`manifestId`) live when that frame was dropped. */
  private framesOverManifest = '';
  private readonly framesOverNotice: boolean;
  private framesMade = 0;
  private frameWorkBytes = 0;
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
  private delivered = new Map<string, number>();
  /** GateFix17: the look again at delivered keys a held report did not show while they were young (`pruneDelivered`). */
  private deliveredTimer?: ReturnType<typeof setTimeout>;
  /** Arm errors by key; the key is not tried again before `until`. */
  private errors = new Map<string, { error: string; at: number; until: number }>();
  /** Consecutive "file unavailable" failures per key (backoff; never quarantined). */
  private unavailable = new Map<string, number>();
  /**
   * Slide keys drawn without some of their images (the hashes whose file was not cached and the hub did
   * not serve): planned again once such a file arrives (design/14 "Slide images that arrive late").
   */
  private missingImages = new Map<string, string[]>();
  /** Keys to draw again although the renderer holds them (a missing image's file arrived). */
  private refreshKeys = new Set<string>();
  private refreshedAt = new Map<string, number>();
  private rearmTimer?: ReturnType<typeof setTimeout>;
  private stepSent = '';
  private flips: { key: string; at: number; fadeMs: number; cue: number }[] = [];
  /** B1 rule g: the other layers that rode a pictured cue's first flipCue (its seq), undone by a 'missing' ack. */
  private companionFlip?: { seq: number; layers: { layer: number; key: string }[] };
  /** B1 fill gate: the last GO (monotonic), the waits woken when a job answers, the count. */
  private lastGoAt = Number.NEGATIVE_INFINITY;
  private quietWake = new Set<() => void>();
  private fillYields = 0;
  private livePlan?: FramePlan;
  private armedPlan?: FramePlan;
  /**
   * The entry a running loop goes to next (design/37). The armed cue is what comes after the loop, so without this every
   * video of a loop would begin to load only when it is on.
   */
  private loopNext?: FramePlan;
  /** The live slide's click-start sound that waits for F8, preloaded by the audio master. */
  private waitingSound?: AudioDesc;
  private songAfter?: AudioDesc;
  /** Sounds of the service that another window of this computer may keep: not fetched here and not thrown away. */
  private notMine: ManifestFile[] = [];
  private clearSent = '';
  /** The cover last told to the page; a restarted worker tells it again. */
  private coverSent = '';

  // Quarantine (design/25): keys that failed too often are skipped for the rest of the service.
  private budget = new ErrorBudget(
    { opfs: { max: 5, windowMs: 60_000 }, cache: { max: 8, windowMs: 10 * 60_000 } },
    () => Date.now(),
    {
      max: ARM_FAILURES_BEFORE_QUARANTINE - 1,
      windowMs: 60_000,
    },
  );
  private quarantine = new Map<string, string>();
  private quarantineService = '';
  private fontFallbacks = new Set<string>();
  /**
   * Slide keys drawn in a fallback font, with the families (lower-case) that were not loaded: drawn again
   * once the asset worker reports those families ready (a font added during the service, a retried load).
   */
  private fontFallbackKeys = new Map<string, string[]>();
  /** The asset worker's last font report had failures: the next complete cache fill asks it to retry. */
  private fontsFailed = false;
  /** The asset worker's drawing switches (`?late=next`, `?warm=off`, `?effects=base`), for diagnostics. */
  private drawingSwitches = '';
  /** Slide raster times, characters without a face and budget alarms (design/27 §13, M7). */
  private perf = new PerfHealth();
  private cacheRepairs = 0;

  // Media (mirrors of the host's slots)
  readonly slots = [0, 1, 2, 3, 4, 5].map((i) => new SlotMirror(i));
  private bgPair = new SlotPair<SlotMirror>([this.slots[0]!, this.slots[1]!]);
  private mdPair = new SlotPair<SlotMirror>([this.slots[2]!, this.slots[3]!]);
  private auPair = new SlotPair<SlotMirror>([this.slots[4]!, this.slots[5]!]);
  private prevBgLive = '';
  private prevMdLive = '';
  /** The live media video plays inside its slide (design/27 §7.2). */
  private prevMdInSlide = false;
  private prevAuLive = '';
  /**
   * Slide keys whose clip plays in their box: the media slot and load generation (`slot|gen`, '' none) the
   * last job of the key was drawn for. A key whose clip sits in another slot or generation now is drawn
   * again in place (`refresh`), so its scene never waits on, or shows, another load.
   */
  private sceneVideo = new Map<string, string>();
  /** B2: held slide keys of a pictured cue drawn for another clip slot or generation (the race draws them again). */
  private staleScenes = new Set<string>();
  /**
   * Generated backgrounds (design/32): the renderer slots their pictures come in, the slot generation each still was
   * last sent with, and what the host was last told.
   */
  private readonly motionSlots = new MotionSlots();
  private stillGen = new Map<string, number>();
  private motionSent = MOTION_OFF;
  /** The live drawn countdown, when it was last seen drawn, and whether words stand in for it (`checkCountdown`). */
  private countdownKey = '';
  private countdownSeenAt = 0;
  private countdownPlain = false;
  private motionTimer?: ReturnType<typeof setTimeout>;
  private endedSent = new Set<string>();
  /** Ended reports (replayed by the host) that arrived before the live plan was known. */
  private pendingEnded: { key: string; at: number }[] = [];
  private dropped = new DroppedFrames();
  private wasBlack = false;
  /** The music (a loop's or the playlist's, no slide's own sound) that played at the last sync, by its key. */
  private musicOn = '';
  /** The music that a video made wait and that fades or has faded: no transport until it goes on. */
  private musicFaded = '';
  private host?: HostStatus;

  // Props
  private propsKey = '';
  private propsSeq = -1;
  private propsTimer?: ReturnType<typeof setTimeout>;

  // Preview (shown only while no playlist is live)
  private preview?: PreviewRequest;

  // Cache
  private manifestSig = '';
  private manifestFiles: ManifestFile[] = [];
  private fillAbort?: AbortController;
  private downloads = new Downloads();
  /** Per-file fill failures: backoff, and give-up for a file that cannot be stored (review item 10). */
  private fileFail = new Map<string, { n: number; next: number; reason: FillFailure; gaveUp: boolean }>();
  /** Files kept at a size other than the manifest's after every download disagreed: hash -> size. */
  private acceptedSizes = new Map<string, number>();
  private retryFillTimer?: ReturnType<typeof setTimeout>;
  private configReq = 0;
  private configApplied = 0;
  private cacheProgress: { ready: number; total: number } = { ready: 0, total: 0 };
  private fontsSig = '';
  /** Families drawn with a font match (lower case), as last posted to the asset worker. */
  private matchedFamilies = new Set<string>();
  /** Those whose match left the list since, until the asset worker reports what it draws them with now. */
  private matchesLeft = new Set<string>();
  /** Presentations with a deck-embedded face listed for this output (B3; `slideFontScope`). */
  private scopedPresentations = new Set<string>();
  /** Manifests filled while live, newest first; their files survive prunes (review item 8). */
  private recentManifests: RecentManifest[] = [];
  private recentLoaded = false;

  // Telemetry; render counters accumulate across render-worker generations.
  private tel: RenderTelemetry = { ...EMPTY_TELEMETRY };
  private telBase = { presented: 0, missed: 0, lateFlips: 0, longTasks: 0, gpuLost: 0 };
  private frames: number[] = [];
  private lastTick = performance.now();
  private maxStall = 0;
  private lastHealth?: OutputHealth;
  private clockOffsetSent = Number.NaN;
  private syncQueued = false;
  private log: string[] = [];

  // Crash-only checks
  private renderStartedAt = Date.now();
  private presentedSeen = { count: -1, at: Date.now(), raf: -1, rafAt: Date.now() };
  /** When the render worker last posted its telemetry (0 never). */
  private renderTelAt = 0;
  /** The no-frame check's previous run (-1 none) and the end of the last gap between its runs (0 none). */
  private renderCheckAt = -1;
  private renderResumedAt = 0;
  private stallRestarts: number[] = [];
  /** A GPU device rebuild in progress since (0 none): the no-frame check waits for it. */
  private rebuildingSince = 0;
  private resyncPending = false;
  private invariantResyncs = 0;
  private gaps = 0;
  private awaitingCover = false;
  private coverSince = 0;
  private saving?: Promise<void>;
  private saveAgain = false;
  /** The copy of the service saved on this window (or loaded from it) and the save wanted next. */
  private copySavedId?: string;
  private copyWanted?: {
    id: string;
    resolved: ResolvedPlaylist;
    cues: Cue[];
    since: number;
    presented: number;
  };
  private copyCtl?: AbortController;
  /** The id whose save is under way: a GO that names it again must not restart (abort) it. */
  private copySavingId?: string;
  private viewQueued = false;
  private started = false;
  /** The persisted state has been read (or timed out): planning may start. */
  private persistedRead = false;

  private deps: LinkCoreDeps;
  /** Track G on (`GO_ARM_STANDIN`, `deps.armStandin`): the FLIP_QUIET_MS hold of `unitRefreshDue`. */
  private readonly armStandin: boolean;
  /** Track G: the GOed slide's quiet window (`unitRefreshDue`), by its key and flip time (local Date ms `until`). */
  private flipQuiet: { key: string; at: number; until: number } | undefined;
  constructor(deps: LinkCoreDeps) {
    this.armStandin = deps.armStandin ?? GO_ARM_STANDIN;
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
    if (Array.isArray(accepted))
      for (const [h, n] of accepted.slice(0, 200))
        if (typeof h === 'string' && typeof n === 'number') this.acceptedSizes.set(h, n);
    if (Array.isArray(recent) && !this.recentLoaded) {
      this.recentManifests = recent;
      this.recentLoaded = true;
    }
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
          this.copySavedId = copy.id;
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
      if (ev?.k === 'go') this.lastGoAt = monoNow();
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
    setInterval(() => this.postRender({ t: 'frames' }), 1000);
    setInterval(() => this.sync(), 2000); // retries (errors, busy slots) and media transport upkeep
    setInterval(() => {
      this.publishView();
      this.maybeSaveCopy();
    }, 250);
    setInterval(() => void this.verifyCache(false), INTEGRITY_EVERY_MS);
    this.scheduleProps();
    setTimeout(() => {
      this.pictureDue = true;
      if (this.renderTel().presented === 0)
        this.diagLog(
          `no frame presented yet: ${this.fatal ?? this.renderNote ?? 'waiting for the renderer'}`,
        );
    }, 10_000);
  }

  private async probeStore(): Promise<void> {
    try {
      await this.store.probe();
    } catch (err) {
      this.storeError(err, 'OPFS unavailable');
    }
  }

  /** A storage failure that is not a full disk. Too many in a minute: the window reloads (crash-only). */
  private storeError(err: unknown, what = 'OPFS error'): void {
    const name = (err as { name?: string } | null)?.name;
    if (name === 'QuotaExceededError') {
      this.diagLog(`${what}: storage full`);
      return;
    }
    this.diagLog(`${what}: ${(err as Error)?.message ?? String(err)}`);
    if (this.budget.record('opfs', (err as Error)?.message).exceeded || what === 'OPFS unavailable')
      this.post({ t: 'reload', reason: `${what}: the service cache is unusable` });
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
        postRender: (m) => this.postRender(m),
        postAsset: (m) => this.postAsset(m),
        sendFallback: (job, fields) => {
          // B2: the scene a slide's live draw is made for (its clip's slot), as the base path records it.
          if (job.kind === 'slide') {
            this.sceneVideo.set(job.key, job.video ? sceneSig(job.video) : '');
            this.staleScenes.delete(job.key);
          }
          this.job(job, 'live', fields);
        },
        held: (k) => this.heldSet.has(k) && !this.staleScenes.has(k),
        release: (k) => this.releaseJob(k),
        flipped: (layer, key, cue) => {
          this.flips[layer] = { key, at: Number.NaN, fadeMs: Number.NaN, cue };
        },
        companions: (cue, seq) => this.companions(cue, seq),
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
      if (this.assetPort) this.pictures.onAssetGen(this.gens.asset);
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
    const error = !this.renderPort
      ? 'no render port'
      : this.ringAsks.length >= 8
        ? 'too many ring probes'
        : '';
    if (error) {
      this.post({ t: 'probe', id, error });
      return;
    }
    this.ringAsks.push(id);
    this.postRender({ t: 'ring' });
  }

  /** The rows' files named by more than one slide (`pictureFileShared`), for the row lists last read. */
  private sharedFiles: { a?: readonly unknown[]; b?: readonly unknown[]; files: Map<string, string | null> } =
    {
      files: new Map(),
    };

  /**
   * Whether a picture row of another slide than (`presentationId`, `slideId`) names `file` (perf-2: a split reveal's
   * steps, a song's slides over one still part): its composites then keep the file decoded for one another. Read
   * from `state.prerendered` and `resolved.prerenders`, indexed once per pair of lists (each file to the one slide
   * naming it, or null when several do).
   */
  private pictureFileShared(
    state: LiveState,
    file: string,
    presentationId: string,
    slideId: string,
  ): boolean {
    const a = state.prerendered;
    const b = state.resolved?.prerenders;
    const memo = this.sharedFiles;
    if (memo.a !== a || memo.b !== b) {
      const files = new Map<string, string | null>();
      for (const r of [...(a ?? []), ...(b ?? [])]) {
        const who = `${r.presentationId}\u0000${r.slideId}`;
        const had = files.get(r.file);
        if (had === undefined) files.set(r.file, who);
        else if (had !== null && had !== who) files.set(r.file, null);
      }
      this.sharedFiles = { a, b, files };
    }
    const who = this.sharedFiles.files.get(file);
    return who === null || (who !== undefined && who !== `${presentationId}\u0000${slideId}`);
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
    const video = d.video ? this.slideVideo(d, plan) : undefined;
    if (d.video && !video) return undefined;
    // The live draw racing the composite (fallback, stand-in) draws the clip's slot as the base path would; a held
    // draw of the slide made for another slot or generation (its poster while no slot was free) is stale: it is
    // not counted as held by the race and is drawn again in place (`refresh`).
    const fallbackStale =
      !!video && this.has(plan.slide.key) && this.sceneVideo.get(plan.slide.key) !== sceneSig(video);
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
        ...(this.pictureFileShared(state, row.file, d.presentationId, d.slideId)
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
    const state = this.state();
    this.look = clampLook(
      resolveLook(cfg.output.lookId, [serviceLooks(state), cfg.looks, DEFAULT_LOOKS], LOOK_MAIN),
    );
    this.lookFrom = state.resolved?.looks;
    this.lookSig = lookSignature(this.look, this.width, this.height);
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
    const renderChanged = gens.render !== this.gens.render;
    const assetChanged = gens.asset !== this.gens.asset;
    const firstStart = this.gens.render < 0;
    this.gens = { ...gens };
    try {
      if (render) this.renderPort?.close();
      if (asset) this.assetPort?.close();
    } catch {
      /* already closed */
    }
    // B1: apply the message, then check the give-up (the best thing held is known at the check).
    if (render) {
      this.renderPort = render;
      render.onmessage = (ev: MessageEvent<FromRender>) => {
        this.onRender(ev.data);
        this.pictures?.check();
      };
    }
    if (asset) {
      this.assetPort = asset;
      asset.onmessage = (ev: MessageEvent<FromAsset>) => {
        this.onAsset(ev.data);
        this.pictures?.check();
      };
    }
    // An asset worker restarted while drawing a job (it missed its heartbeat): that job counts as an arm
    // failure, so a slide whose content blocks the worker is quarantined after a few restarts instead of
    // being sent again until the supervisor gives the worker up for the rest of the service.
    if (assetChanged && !firstStart) {
      const stuck = this.assetInflight.values().next().value;
      if (stuck !== undefined) {
        this.diagLog(`asset worker restarted while drawing ${stuck.slice(0, 60)}`);
        this.armFailed(stuck, 'the asset worker stopped answering while drawing it');
      }
    }
    this.assetInflight.clear();
    // d/svc deepen 2 (stand-in 3b): a job the old asset worker had not finished whose key the renderer holds showed
    // only part of its slide: a cold jump's stand-in (`JUMP_STANDIN_ON`: its words, the full copy still to come) or a
    // track G stand-in. Its full copy went with the worker; below, the new worker makes its parts again and it is
    // drawn again (`remake`, as a slide held with parts left late), instead of the stand-in staying until the next GO.
    const cutShort = assetChanged && !firstStart ? [...this.inflight] : [];
    // Content travelling through the old channels is lost: forget what was in flight and arm again.
    this.inflight.clear();
    this.inflightRole.clear();
    // The late jobs went with the old asset worker, and the units it made: no slide waits for them any more.
    if (assetChanged) this.lateLeft.clear();
    for (const s of this.slots) if (s.waiter) this.inflight.add(s.waiter.key);
    if (renderChanged) {
      // The new render worker's ring is empty: it never answers an ask the old one had.
      for (const id of this.ringAsks.splice(0))
        this.post({ t: 'probe', id, error: 'render worker restarted' });
      this.held = [];
      this.heldSet.clear();
      this.delivered.clear();
      this.flips = [];
      this.stepSent = '';
      this.clearSent = '';
      this.sceneVideo.clear();
      this.staleScenes.clear();
      this.stillGen.clear();
      this.propsKey = '';
      this.clockOffsetSent = Number.NaN;
      this.telBase = {
        presented: this.telBase.presented + this.tel.presented,
        missed: this.telBase.missed + this.tel.missed,
        lateFlips: this.telBase.lateFlips + this.tel.lateFlips,
        longTasks: this.telBase.longTasks + this.tel.longTasks,
        gpuLost: this.telBase.gpuLost + this.tel.gpuLost,
      };
      this.tel = { ...EMPTY_TELEMETRY };
      this.renderStartedAt = Date.now();
      this.rebuildingSince = 0;
      if (!firstStart) {
        this.awaitingCover = true;
        this.coverSince = Date.now();
        this.diagLog(`render worker generation ${gens.render}: re-arming the live and armed cues`);
      }
    }
    if (assetChanged) {
      this.fontsSig = '';
      this.warmSent = '';
      this.warmRunning = '';
      this.warmUnitsSent = '';
      if (!firstStart) {
        this.diagLog(`asset worker generation ${gens.asset}: reloading fonts, checking the cache`);
        void this.verifyCache(true);
        // A slide held with parts left late, or made and not drawn in yet: the new worker makes them again first
        // (`remake`), with or without a refresh pending; drawn again now, its parts would be its stand-ins.
        for (const k of new Set([...this.lateParts, ...this.unitRefresh, ...cutShort])) {
          this.unitRefresh.delete(k);
          if (!this.has(k)) continue;
          this.remake.add(k);
          this.lateParts.add(k);
        }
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

  private postRender(m: ToRender, transfer: Transferable[] = []): void {
    try {
      this.renderPort?.postMessage(m, transfer);
    } catch {
      /* channel gone: the next ports message re-arms */
    }
  }

  private postAsset(m: ToAsset, transfer: Transferable[] = []): void {
    try {
      this.assetPort?.postMessage(m, transfer);
    } catch {
      /* channel gone: the next ports message re-arms */
    }
  }

  private media(cmd: MediaCommand): void {
    this.post({ t: 'media', cmd });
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
    if (status.rafTicks !== this.presentedSeen.raf) {
      this.presentedSeen.raf = status.rafTicks;
      this.presentedSeen.rafAt = Date.now();
    }
    this.endedFromHost();
    this.checkCountdown();
    this.pictures?.check();
  }

  /**
   * A media element that ended while no link worker was alive (its `ended` event went to a dead worker)
   * is still reported: the host's status says which slots have ended (review 2026-11-04 item 2). Only for
   * the live, playing, non-looping item whose expected position has reached its end, and once per play
   * (`endedSent`); the master-only rule is in onMediaEnded.
   */
  private endedFromHost(): void {
    if (!this.host || !this.livePlan || !this.link.mirror.ready) return;
    const now = clock.now();
    for (const s of this.host.slots) {
      // `ended` outlives a src change until the new file loads: only a loaded element's end counts, and
      // only when the element holds the file the key names (review F4).
      if (!s.ended || !s.key || !s.ready) continue;
      const mirror = this.slotById(s.id);
      if (mirror?.hash && s.hash && s.hash !== mirror.hash) continue;
      const md = this.livePlan.media.desc;
      const au = this.livePlan.audio.desc;
      const d =
        md?.kind === 'video' && md.key === s.key && md.state === 'playing' && !md.loop
          ? md
          : au && au.key === s.key && au.state === 'playing' && !au.loop
            ? au
            : undefined;
      if (!d) continue;
      // An element still ended from an earlier play of the same file is not this play's end.
      const dur =
        (s.hash && mirror?.hash === s.hash ? s.durationMs : undefined) ??
        (d as { durationMs?: number }).durationMs ??
        s.durationMs ??
        0;
      if (now - d.startedAt < dur - 750) continue;
      this.onMediaEnded(s.key);
    }
  }

  private slotById(id: number): SlotMirror | undefined {
    for (const p of [this.bgPair, this.mdPair, this.auPair])
      for (const s of p.slots) if (s.id === id) return s;
    return undefined;
  }

  onMediaEvent(ev: MediaEvent, replay = false): void {
    if (replay) {
      // A previous link generation died with this event queued: only an end still matters (the new
      // generation re-arms everything else itself).
      if (ev.k === 'ended') {
        if (this.livePlan && this.link.mirror.ready) this.onMediaEnded(ev.key);
        else this.pendingEnded.push({ key: ev.key, at: Date.now() });
      }
      return;
    }
    const slot = this.slots[ev.slot];
    if (!slot) return;
    switch (ev.k) {
      case 'loaded': {
        if (slot.key !== ev.key) return;
        slot.ready = true;
        slot.error = undefined;
        const w = slot.waiter;
        if (w && w.key === ev.key) {
          slot.waiter = undefined;
          w.resolve();
        }
        return;
      }
      case 'loadError': {
        if (slot.key !== ev.key) return;
        slot.ready = false;
        slot.error = ev.error;
        const w = slot.waiter;
        if (w && w.key === ev.key) {
          slot.waiter = undefined;
          w.reject(new Error(ev.error));
        }
        return;
      }
      case 'error':
        if (!slot.key || slot.key !== ev.key) return;
        slot.error = ev.error;
        this.diagLog(`media slot ${slot.id} (${slot.key}): ${ev.error}`);
        this.errors.set(slot.key, { error: ev.error, at: Date.now(), until: Date.now() + ERROR_RETRY_MS });
        return;
      case 'ended':
        if (slot.key === ev.key) this.onMediaEnded(slot.key);
        return;
    }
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

  private onState(): void {
    const s = this.state();
    // A service keeps the looks it began with, or was given since (design/39 §6); End service brings back the settings'.
    if (this.config && s.resolved?.looks !== this.lookFrom) {
      this.lookFrom = s.resolved?.looks;
      this.look = clampLook(
        resolveLook(
          this.config.output.lookId,
          [serviceLooks(s), this.config.looks, DEFAULT_LOOKS],
          LOOK_MAIN,
        ),
      );
      this.lookSig = lookSignature(this.look, this.width, this.height);
    }
    // A new service (or End service) lifts the quarantine: the operator may have fixed the slide.
    const service = `${s.mode}|${s.resolved?.manifestId ?? ''}`;
    if (service !== this.quarantineService) {
      this.quarantineService = service;
      if (this.quarantine.size)
        this.diagLog(`quarantine lifted for a new service (${this.quarantine.size} keys)`);
      this.quarantine.clear();
      this.fontFallbacks.clear();
      this.fontFallbackKeys.clear();
      this.perf.newService();
      this.unavailable.clear();
      this.missingImages.clear();
      this.refreshKeys.clear();
      this.refreshedAt.clear();
      // A file given up on (full disk) gets a fresh budget with the new service.
      for (const [h, f] of this.fileFail) if (f.gaveUp) this.fileFail.delete(h);
    }
    this.ensureFiles();
    this.sync();
    if (this.link.mirror.ready) this.saveState();
    this.queueView();
  }

  /** Persist the live state, coalesced: one write in flight, the newest state wins. */
  private saveState(): void {
    if (this.saving) {
      this.saveAgain = true;
      return;
    }
    const outputId = this.link.outputId;
    // What a GO writes is small whatever the service: the state without its copy and cue list, and the copy's
    // id. The copy and the cues are saved once, in pieces, off the GO (`maybeSaveCopy`). A copy that is not the
    // one the hub gave this window (the fallback bus's, the operator's offline resolve) is saved whole, as before.
    const st = this.link.mirror.state;
    const held = this.link.hub.copies;
    const named = st.mode === 'live' && !!st.resolved && held.id !== undefined && st.resolved === held.value;
    if (named) this.wantCopy(held.id as string, st.resolved as ResolvedPlaylist, st.cues);
    const record = named
      ? { state: slimState(st), copy: held.id, savedAt: Date.now() }
      : { state: st, savedAt: Date.now() };
    this.saving = this.json
      .set(`state:${outputId}`, record)
      .catch(() => undefined)
      .finally(() => {
        this.saving = undefined;
        if (this.saveAgain) {
          this.saveAgain = false;
          this.saveState();
        }
      });
  }

  /** The copy of this service is to be saved (once per id): at the next tick after a frame was presented. */
  private wantCopy(id: string, resolved: ResolvedPlaylist, cues: Cue[]): void {
    if (this.copySavedId === id || this.copyWanted?.id === id || this.copySavingId === id) return;
    this.copyCtl?.abort();
    this.copyWanted = {
      id,
      resolved,
      cues,
      since: Date.now(),
      presented: this.tel.presented + this.telBase.presented,
    };
  }

  /**
   * Save the wanted copy, in pieces, once the window presented a frame after it arrived (or 5 s after it did): a
   * timer tick of its own, never inside the task that applies a message. A failure (a full disk, a closed
   * database) is one diagnostic line: the next GO's record still names the id, and a restart that finds no
   * complete copy waits for the hub.
   */
  private maybeSaveCopy(): void {
    const w = this.copyWanted;
    if (!w) return;
    const presented = this.tel.presented + this.telBase.presented;
    if (presented <= w.presented && Date.now() - w.since < COPY_SAVE_LATEST_MS) return;
    this.copyWanted = undefined;
    const ctl = new AbortController();
    this.copyCtl = ctl;
    this.copySavingId = w.id;
    const t0 = Date.now();
    void saveCopy(this.json, this.link.outputId, w.id, w.resolved, w.cues, { signal: ctl.signal }).then(
      (r) => {
        if (this.copyCtl === ctl) {
          this.copyCtl = undefined;
          this.copySavingId = undefined;
        }
        if (r === 'saved' || r === 'present') {
          this.copySavedId = w.id;
          this.diagLog(`service copy saved (${r}, ${Date.now() - t0} ms)`);
        } else if (r === 'failed') this.diagLog('the service copy could not be saved on this computer');
      },
    );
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

  // ---------------------------------------------------------------- preview

  /**
   * "Send to preview" (prd/03): while no playlist is live, show the given presentation's slide with this
   * output's look; `clear` returns to idle. Ignored while live (the live playlist owns the screen).
   */
  onPreview(m: { presentation?: unknown; slideId?: string; clear?: boolean }): void {
    if (this.state().mode === 'live') {
      this.diagLog('preview ignored: a playlist is live');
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
    // W46 (review live-6): End service, or another playlist copy live, forgets the last dropped frame's slide.
    if (
      this.framesOverKey &&
      (state.mode !== 'live' || (state.resolved?.manifestId ?? '') !== this.framesOverManifest)
    )
      this.framesOverKey = '';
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
    this.songAfter = undefined;
    const song = this.preview ? null : songDue(state);
    if (song) {
      try {
        const after = reduce(state, { k: 'music.next', at: song.dueAt });
        this.songAfter = planFrame(after, look, planOpts).audio.desc ?? undefined;
      } catch {
        this.songAfter = undefined;
      }
    }
    const turn = state.mode === 'live' && !this.preview ? autoAdvance(state) : null;
    this.loopNext = undefined;
    if (turn && turn.target !== state.live) {
      try {
        this.loopNext = planFrame(reduce(state, { k: 'go', cueIndex: turn.target, at: 0 }), look, planOpts);
      } catch {
        this.loopNext = undefined;
      }
    }
    this.livePlan = live;
    this.armedPlan = armed;
    this.waitingSound = waitingSound;
    // A slide shown again whose late parts never came (its late job was dropped when it left the screen): drawn
    // again in place, which makes them late again (a new late job: the dropped one's count no longer holds it).
    if (live.slide.key !== this.prevLiveSlide) {
      this.prevLiveSlide = live.slide.key;
      this.lateRestarts.delete(live.slide.key);
      if (this.lateParts.has(live.slide.key) && this.has(live.slide.key)) {
        this.lateLeft.delete(live.slide.key);
        this.unitRefresh.add(live.slide.key);
      }
    }
    // Before anything is armed: a video that just left keeps its slot until its fade ends, and the clips
    // playing inside the live and armed slides get their slots (the slide jobs below carry them).
    this.markOutgoing(live);
    this.armSlideClips(live, armed);
    this.syncMotion(live, armed, state);

    // A stage look is the platform's own screen, not the audience's.
    const cover = state.blackout && !this.preview && look.kind !== 'stage' ? look.clearColor : null;
    const coverSig = JSON.stringify(cover);
    if (coverSig !== this.coverSent) {
      this.coverSent = coverSig;
      this.post({ t: 'cover', color: cover });
    }

    const clearSig = JSON.stringify(look.clearColor);
    if (clearSig !== this.clearSent && this.renderPort) {
      this.clearSent = clearSig;
      this.postRender({ t: 'clear', color: look.clearColor });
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
        const f = this.flips[livePic.layer];
        this.pictures!.live(livePic, !!f && f.cue === livePic.cue && f.key === livePic.fallbackKey);
      } else this.pictures!.livePlain();
      this.pictures!.arm(armedPic && armedPic.fallbackKey !== live.slide.key ? armedPic : undefined);
    }
    this.sendStep(live, state);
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
        this.sendFlip(name, this.shown(lp.key), lp.at, fade, name === 'slide' ? live.slideCue : -1, lp.fx);
      }
      const ap = armed?.[name] as LayerPlan<{ key: string }> | undefined;
      // Q148: the next cue's live-drawn slide stays armed until the render worker holds its picture (a GO then shows
      // the picture if held, else this slide at once); once the picture is held it is released.
      if (ap && ap.key !== lp.key && !(name === 'slide' && armedPicHeld))
        this.ensureContent(name, ap, armed!, state, 'armed');
      else if (ap && ap.key !== lp.key && name === 'slide' && this.inflightRole.get(ap.key) === 'armed')
        this.releaseJob(ap.key);
    }
    this.syncVideos(live, armed);
    this.syncAudio(live, armed, state);
    if (this.pendingEnded.length && this.link.mirror.ready) {
      const now = Date.now();
      for (const p of this.pendingEnded.splice(0))
        if (now - p.at < PENDING_ENDED_MS) this.onMediaEnded(p.key);
    }
    this.syncProps(false);
    this.syncWarm(afterGo, planOpts);
    this.syncWarmUnits(state);
    this.cancelSuperseded();
    this.checkCover();
  }

  /**
   * Give the generated backgrounds of the live, armed and leaving cues their slots, and tell the host which of them
   * move (design/32 "Screens"). The slots are given out while the feature is on, moving or not: a still sent with a
   * slot that stays empty is just that still, so the operator's switch never sends a picture again.
   */
  private syncMotion(live: FramePlan, armed: FramePlan | undefined, state: LiveState): void {
    const cfg = this.config?.motion;
    // A countdown moves unless the operator wants no movement: then its time goes on, once a second.
    const calm = !!cfg?.enabled && !cfg.moving;
    if (this.renderPort) {
      const want = (f: FramePlan, fallbackCue: number | undefined, turn?: number): MotionWant => {
        const p = f.background;
        const spec = cfg?.enabled ? p.desc?.generated : undefined;
        const countdown = p.desc?.countdown;
        const cueIndex = f.slideCue >= 0 ? f.slideCue : fallbackCue;
        const cue = cueIndex !== undefined && cueIndex >= 0 ? state.cues[cueIndex] : undefined;
        return {
          key: p.key,
          spec,
          ...(countdown
            ? {
                countdown: {
                  spec: turn === undefined ? countdown : { ...countdown, seed: turn },
                  timeZone: this.timeZone(),
                  ...(calm ? { calm } : {}),
                },
              }
            : {}),
          at: p.at,
          fadeMs: p.fadeMs,
          ...(spec?.swell ? { level: swellLevel(cue?.sectionLabel) } : {}),
        };
      };
      const now = clock.now();
      // Each showing of a countdown is drawn differently; the next one's first picture is that of its own drawing.
      const turn = state.countdownTurn;
      const next = this.motionSlots.assign(
        want(live, state.live, turn),
        armed && want(armed, state.armed, turn === undefined ? undefined : nextCountdownTurn(turn, 0)),
        now,
        this.gens.link,
      );
      clearTimeout(this.motionTimer);
      if (next !== undefined)
        this.motionTimer = setTimeout(() => this.requestSync(), Math.max(20, next - now + 10));
    }
    const backgrounds = !!cfg?.enabled && cfg.moving;
    const slots = this.motionSlots.list().filter((s) => backgrounds || s.countdown);
    const msg = { t: 'motion' as const, on: backgrounds || slots.length > 0, slots };
    const sig = JSON.stringify(msg);
    if (sig === this.motionSent) return;
    this.motionSent = sig;
    this.post(msg);
  }

  /**
   * The live playlist's units made ahead (design/14 "Late units", warm-up): when the playlist changes, its slides
   * this look draws as authored, in cue order from the live cue (the rest after it, then those before), each once,
   * go to the asset worker in one bulk job, which makes their units until two thirds of its unit cache. Sent again
   * after an asset worker restart; a live job pauses it there, never here.
   */
  private syncWarmUnits(state: LiveState): void {
    if (state.mode !== 'live' || this.preview || !this.assetPort) return;
    if (clampLook(this.look).layers.slide.mode !== 'authored') return;
    const pl = state.resolved?.playlist;
    if (!pl) return;
    if (
      state.resolved === this.warmUnitsResolved &&
      this.lookSig === this.warmUnitsLook &&
      this.warmUnitsSent
    )
      return;
    this.warmUnitsResolved = state.resolved;
    this.warmUnitsLook = this.lookSig;
    const cues = state.cues;
    let sig = `${pl.id}|${this.lookSig}|${cues.length}`;
    for (const c of cues) sig = `${sig}|${c.slideId ?? ''}`;
    // B3: the scopes the slides are drawn in name their frames' keys: a scope listed or gone warms them again.
    sig = `${sig}|${[...this.scopedPresentations].sort().join(',')}`;
    const key = `wu|${pl.id}|${hashString(sig)}`;
    if (key === this.warmUnitsSent) return;
    const from = state.live ?? -1;
    const order: number[] = [];
    for (let i = from + 1; i < cues.length; i++) order.push(i);
    for (let i = 0; i <= from && i < cues.length; i++) order.push(i);
    const seen = new Set<string>();
    const slides: WarmUnitsJob['slides'] = [];
    for (const i of order) {
      const c = cues[i]!;
      if (isHiddenCue(c) || !c.presentationId || !c.slideId) continue;
      const id = `${c.presentationId}|${c.slideId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const found = findSlide(state.resolved?.presentations, c.presentationId, c.slideId);
      if (!found) continue;
      // A slide with pictures names their files: the frame the worker makes of a crowded slide draws them.
      const pictures = this.slideImages(found.slide);
      slides.push({
        cueIndex: i,
        slide: found.slide,
        ...(Object.keys(pictures).length ? { images: pictures } : {}),
        ...this.slideFontScope(c.presentationId),
      });
      if (slides.length >= WARM_UNITS_MAX_SLIDES) break;
    }
    this.warmUnitsSent = key;
    this.warmedCues = [];
    this.warmUnitsStopped = '';
    if (slides.length) this.postAsset({ t: 'warmUnits', warm: { key, slides, look: this.look } });
  }

  /**
   * Bulk work for the asset worker's raster lanes (design/27 §7.5): the pictures of the cue after the armed
   * one, prepared into its cache while nothing more urgent runs, so arming that cue after the next GO only
   * draws. Sent once per content (its plan keys); a newer one supersedes it (`cancelSuperseded`).
   */
  private syncWarm(afterGo: LiveState | undefined, planOpts: Parameters<typeof planFrame>[2]): void {
    let warm: WarmJob | undefined;
    // The warmed cue’s slide key: a GO to it hurries the warm job (`ensureContent`).
    let slideKey = '';
    const next = afterGo?.armed;
    if (this.loopNext) {
      // In a loop that is what comes soonest.
      warm = this.warmJob(this.loopNext);
      slideKey = this.loopNext.slide.key;
    } else if (afterGo && next !== undefined && next !== afterGo.live) {
      try {
        const plan = planFrame(reduce(afterGo, { k: 'go', cueIndex: next, at: 0 }), this.look, planOpts);
        warm = this.warmJob(plan);
        slideKey = plan.slide.key;
      } catch {
        warm = undefined;
      }
    }
    this.warmWanted = warm?.key ?? '';
    if (!warm || warm.key === this.warmSent || !this.assetPort) return;
    // The one still running is superseded: cancelled before this one is sent.
    this.cancelSuperseded();
    this.warmSent = warm.key;
    this.warmRunning = warm.key;
    this.warmRunningSlide = slideKey;
    this.postAsset({ t: 'warm', warm });
  }

  /** What warming a planned cue prepares: its slide's pictures as its slide job asks, and image cues. */
  private warmJob(plan: FramePlan): WarmJob | undefined {
    const d = plan.slide.desc;
    const images = d ? this.slideImages(d.full ?? d.slide, d.nextSlide) : {};
    const sources: string[] = [];
    for (const desc of [plan.background.desc, plan.media.desc])
      if (desc?.kind === 'image' && !sources.includes(desc.hash)) sources.push(desc.hash);
    if (!Object.keys(images).length && !sources.length) return undefined;
    return {
      key: `wm|${plan.slide.key}|${plan.background.key}|${plan.media.key}`,
      ...(d ? { slide: d.slide, ...(d.full ? { full: d.full } : {}), nextSlide: d.nextSlide } : {}),
      look: this.look,
      images,
      ...(sources.length ? { sources } : {}),
      ...(d ? this.slideFontScope(d.presentationId) : {}),
    };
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
    for (const p of [this.livePlan, this.armedPlan])
      if (p) for (const n of PLAN_LAYERS) need.add((p[n] as LayerPlan<{ key: string }>).key);
    if (this.propsKey) need.add(this.propsKey);
    const gone = [...this.assetInflight].filter((k) => !need.has(k));
    for (const k of gone) {
      this.assetInflight.delete(k);
      this.inflight.delete(k);
      this.inflightRole.delete(k);
      if (this.missingImages.has(k)) this.refreshKeys.add(k);
    }
    if (warm && this.warmRunning && this.warmRunning !== this.warmWanted) {
      gone.push(this.warmRunning);
      this.warmRunning = '';
    }
    if (!gone.length) return;
    this.laneStats.cancelled(gone.length);
    this.postAsset({ t: 'cancel', keys: gone });
  }

  /** A superseded live fallback a plan still names (picture-link `release`): cancelled and forgotten here. */
  private releaseJob(key: string): void {
    if (!this.assetInflight.has(key)) return;
    this.assetInflight.delete(key);
    this.inflight.delete(key);
    this.inflightRole.delete(key);
    if (this.missingImages.has(key)) this.refreshKeys.add(key);
    this.laneStats.cancelled(1);
    this.postAsset({ t: 'cancel', keys: [key] });
  }

  /**
   * B1 rule g: the live pictured cue's other layers whose flip would change, so its first flipCue
   * moves every layer on one frame. `seq` undefined: all of them (the expectFlip protects their keys). `seq` given:
   * those held (or '') ride flipCue `seq`; they are recorded flipped exactly as `sendFlip` would record them, so
   * the base loop sends nothing more for them. One not held keeps the base flip.
   */
  private companions(cue: number, seq: number | undefined): { layer: number; key: string }[] {
    const live = this.livePlan;
    if (!live || live.slideCue !== cue) return [];
    const out: { layer: number; key: string }[] = [];
    for (const name of PLAN_LAYERS) {
      if (name === 'slide') continue;
      const lp = live[name] as LayerPlan<{ key: string }>;
      const key = this.shown(lp.key);
      const at = lp.at;
      const fadeMs = this.awaitingCover ? 0 : lp.fadeMs;
      const layer = LAYER_INDEX[name];
      const prev = this.flips[layer];
      if (prev && prev.key === key && prev.at === at && prev.fadeMs === fadeMs && prev.cue === -1) continue;
      if (seq !== undefined && key !== '' && !this.heldSet.has(key)) continue;
      out.push({ layer, key });
      if (seq !== undefined) this.flips[layer] = { key, at, fadeMs, cue: -1 };
    }
    if (seq !== undefined && out.length) this.companionFlip = { seq, layers: out };
    return out;
  }

  /** Rule g: a held layer of a pictured cue not flipped yet rides that cue's first flipCue (`companions`). */
  private companionHeld(livePic: { cue: number } | undefined, key: string): boolean {
    return (
      !!livePic &&
      this.pictures!.holdsCompanions(livePic.cue) &&
      (this.shown(key) === '' || this.heldSet.has(this.shown(key)))
    );
  }

  /** A quarantined key is never flipped to; the layer shows nothing instead of retrying. */
  private shown(key: string): string {
    return key && this.quarantine.has(key) ? '' : key;
  }

  // ---------------------------------------------------------------- content

  /**
   * Forget the delivered keys the last held report does not show, once they were delivered DELIVERED_REPORT_MS ago,
   * so the next sync arms them again. GateFix17: a key the report did not show while younger is looked at again when
   * it is that old (and a sync follows), not only at the render worker's next report, which comes only when what it
   * holds changes: content let go just after its delivery (a GO's slide whose armed stack the next cue's content
   * took) was otherwise armed again only by the 2 s sync, or the next GO.
   */
  private pruneDelivered(): void {
    const now = Date.now();
    let due = Number.POSITIVE_INFINITY;
    for (const [k, t] of this.delivered) {
      if (this.heldSet.has(k)) continue;
      if (now - t > DELIVERED_REPORT_MS) this.delivered.delete(k);
      else due = Math.min(due, t + DELIVERED_REPORT_MS + 1);
    }
    if (due === Number.POSITIVE_INFINITY || this.deliveredTimer) return;
    this.deliveredTimer = setTimeout(
      () => {
        this.deliveredTimer = undefined;
        const before = this.delivered.size;
        this.pruneDelivered();
        if (this.delivered.size !== before) this.requestSync();
      },
      Math.max(0, due - now),
    );
  }

  private has(key: string): boolean {
    if (!key) return true;
    if (this.heldSet.has(key) || this.inflight.has(key)) return true;
    const d = this.delivered.get(key);
    return d !== undefined && Date.now() - d < DELIVERED_GRACE_MS;
  }

  private errorBlocks(key: string): boolean {
    if (this.quarantine.has(key)) return true;
    const e = this.errors.get(key);
    return !!e && Date.now() < e.until;
  }

  /**
   * An arm of `key` failed. `unavailable`: its file could not be read (an outage, a file not cached yet):
   * retried with backoff (1, 2, 4, 8, then every 15 s) and never quarantined; the backoff is lifted when
   * a cache fill completes (review 2026-11-04 item 3). Otherwise the content itself failed (decode,
   * raster, invalid data): within the budget it is retried after ERROR_RETRY_MS; past it the key is
   * quarantined for the rest of the service and reported in health (never retried in a loop).
   */
  private armFailed(
    key: string,
    error: string,
    cause: boolean | 'unavailable' | 'missing' | 'invalid' = false,
  ): void {
    const now = Date.now();
    const unavailable = cause === true || cause === 'unavailable' || cause === 'missing';
    if (unavailable) {
      const n = (this.unavailable.get(key) ?? 0) + 1;
      this.unavailable.set(key, n);
      // A file the hub does not have (404/410) is tried again slowly, and said once (review F1).
      const wait =
        cause === 'missing'
          ? Math.min(FILE_RETRY_MAX_MS, MISSING_RETRY_BASE_MS * 2 ** (n - 1))
          : UNAVAILABLE_BACKOFF_MS[Math.min(n, UNAVAILABLE_BACKOFF_MS.length) - 1]!;
      if (cause === 'missing' && this.errors.get(key)?.error !== error)
        this.diagLog(`arm ${key.slice(0, 60)}: ${error}`);
      this.errors.set(key, { error, at: now, until: now + wait });
      setTimeout(() => this.requestSync(), wait + 20);
      return;
    }
    this.errors.set(key, { error, at: now, until: now + ERROR_RETRY_MS });
    if (this.quarantine.has(key)) return;
    if (this.budget.record(`arm:${key}`, error).exceeded) {
      this.quarantine.set(key, error);
      this.diagLog(`quarantined ${key.slice(0, 80)}: ${error}`);
      this.queueView();
    }
  }

  private ensureContent(
    name: PlanLayer,
    lp: LayerPlan<{ key: string }>,
    plan: FramePlan,
    _state: LiveState,
    role: JobRole,
  ): void {
    const key = lp.key;
    if (!key || this.errorBlocks(key) || !this.renderPort) return;
    const layer = LAYER_INDEX[name];
    const video =
      (name === 'background' && plan.background.desc?.kind === 'video') ||
      (name === 'media' && plan.media.desc?.kind === 'video');
    // A slide whose clip plays in its box: a scene drawn for another slot or load generation (none was
    // free then, or the slot was loaded again since) is drawn again in place.
    const scene = name === 'slide' && plan.slide.desc ? this.slideVideo(plan.slide.desc, plan) : undefined;
    // A generated background's still carries the slot its motion comes in: sent again when that is another one.
    const bg = name === 'background' ? plan.background.desc : undefined;
    const motion =
      (bg?.generated && this.config?.motion?.enabled) || bg?.countdown
        ? this.motionSlots.find(key)
        : undefined;
    const stale = scene
      ? this.sceneVideo.get(key) !== sceneSig(scene)
      : !!motion && this.stillGen.get(key) !== motion.gen;
    if (role === 'live' && name === 'slide') {
      // A GO to the cue whose armed job is still running (it is in flight, so nothing is sent for it below), or
      // whose warm job is: that job stops waiting for units, so the GO never waits for them.
      if (this.inflight.has(key)) this.hurry(name, key);
      else if (this.warmRunning && this.warmRunningSlide === key) {
        this.postAsset({ t: 'hurry', keys: [this.warmRunning] });
        this.warmRunningSlide = '';
      }
    }
    if (video) {
      // A video key is only valid while a media slot still holds that video (slots are reused).
      const pair = name === 'background' ? this.bgPair : this.mdPair;
      const slot = pair.find(key);
      if (this.inflight.has(key)) return;
      if (slot?.ready && this.has(key)) return;
    } else {
      // After an asset worker restart: the new worker makes the held slide's parts again; it is drawn again once
      // they are reported (`unitsReady`).
      if (
        name === 'slide' &&
        this.remake.delete(key) &&
        plan.slide.desc &&
        this.has(key) &&
        !this.inflight.has(key)
      )
        this.remakeUnits(plan.slide.desc, key, layer, role);
      if (this.has(key) && !this.refreshKeys.has(key) && !stale && !this.unitRefreshDue(key)) return;
    }
    if (this.inflight.has(key) && !stale) return;
    if (name === 'background' && plan.background.desc) {
      const d = plan.background.desc;
      if (d.kind === 'image') {
        const job: AssetJob = { kind: 'image', layer, key, hash: d.hash, fit: 'cover' };
        if (motion) {
          job.motion = { slot: motion.slot, gen: motion.gen };
          if (this.has(key)) job.refresh = true;
          this.stillGen.set(key, motion.gen);
        }
        this.job(job, role);
      } else this.armVideo(this.bgPair, layer, key, d.hash, true, FIT_COVER);
    } else if (name === 'slide' && plan.slide.desc) {
      const d = plan.slide.desc;
      // A re-draw for an image that arrived late replaces the renderer's copy in place; one for late units
      // (`unitsReady`) fades in over REFRESH_FADE_MS while the slide is on screen, swaps silently while armed,
      // and runs below the live and armed cues (role 'late').
      const images = this.refreshKeys.delete(key);
      if (images) this.refreshedAt.set(key, Date.now());
      const units = this.has(key) && this.unitRefresh.delete(key);
      if (units) this.unitRefreshedAt.set(key, Date.now());
      const refresh = images || units || (stale && this.has(key));
      const onScreen = this.livePlan?.slide.key === key;
      this.sceneVideo.set(key, scene ? sceneSig(scene) : '');
      this.job(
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
      this.job({ kind: 'lowerThird', layer, key, text: plan.lowerThird.desc.text, look: this.look }, role);
    } else if (name === 'media' && plan.media.desc) {
      const d = plan.media.desc;
      if (d.kind === 'image')
        this.job({ kind: 'image', layer, key, hash: d.hash, fit: 'contain', cueIndex: d.cueIndex }, role);
      else this.armVideo(this.mdPair, layer, key, d.hash, d.loop, FIT_CONTAIN, d.cueIndex);
    }
  }

  /**
   * The media slot of the slide's in-slide clip (`d.video`) and the slot's load generation (design/27
   * §7.2), picked synchronously with the same pair.pick armVideo uses: the slide job never waits for the
   * clip to load, so a slow clip never delays the flip. Undefined when no slot is free (both busy fading):
   * the slide is drawn with its poster and drawn again once a slot is armed (`sceneVideo`).
   */
  private slideVideo(
    d: SlideDesc,
    plan: FramePlan,
  ): { objectId: string; slot: number; gen: number; w?: number; h?: number } | undefined {
    const md = plan.media.desc;
    const v = d.video;
    if (!v || md?.kind !== 'video' || !md.inSlide || md.cueIndex !== d.cueIndex) return undefined;
    this.armInSlide(md);
    const slot = this.inSlideSlot(md);
    if (!slot) return undefined;
    const size = v.w && v.h ? { w: v.w, h: v.h } : {};
    return { objectId: v.objectId, slot: slot.id, gen: slot.gen, ...size };
  }

  /**
   * The clips playing inside the live and armed slides are armed on every output, not only on the audio
   * master (design/27 §7.2): in the media pair under the media desc key, so transport, routing, holdPaused,
   * protection and `media.ended` find them as for a media video.
   */
  private armSlideClips(...plans: (FramePlan | undefined)[]): void {
    for (const p of plans) {
      const md = p?.media.desc;
      if (md?.kind === 'video' && md.inSlide) this.armInSlide(md);
    }
  }

  /** The video a running loop goes to next, unless the armed cue needs the free slot. */
  private nextVideo(): MediaDesc | undefined {
    const md = this.loopNext?.media.desc;
    return md?.kind === 'video' && !this.armedPlan?.media.desc ? md : undefined;
  }

  /** Has the loop's next video loaded and waiting on its first frame. */
  private armLoopVideo(): void {
    const md = this.nextVideo();
    if (!md || md.key === this.livePlan?.media.desc?.key) return;
    if (md.inSlide) this.armInSlide(md);
    else if (!this.inSlideSlot(md) && !this.inflight.has(md.key) && !this.errorBlocks(md.key))
      this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex);
  }

  /** Arm an in-slide clip unless a slot holds it: muted unless the audio master, never offered as SRC_VIDEO. */
  private armInSlide(md: MediaDesc): void {
    if (this.inSlideSlot(md) || this.inflight.has(md.key) || this.errorBlocks(md.key)) return;
    this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex, false);
  }

  /** The media slot holding an in-slide clip, loaded or loading. */
  private inSlideSlot(md: MediaDesc): SlotMirror | undefined {
    const slot = this.mdPair.find(md.key);
    return slot && (slot.ready || slot.waiter) ? slot : undefined;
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
   * A GO to a cue whose armed job of `key` is still running (`ensureContent` skips an in-flight key): the asset
   * worker stops its wait for units at once (`hurry`), so the GO never waits for that job's units.
   */
  /**
   * The font scope of a slide job (B3 embedded fonts): the presentation's id when one of its deck-embedded faces is
   * listed for this output, so the asset worker draws it with them (`withFontScope`); else nothing (the library's
   * faces, as before). Every slide job is built with it, and a B2 composite draw job must be too (plan §4.2 fix 5).
   */
  private slideFontScope(presentationId: string): { fontScope?: string } {
    return this.scopedPresentations.has(presentationId) ? { fontScope: presentationId } : {};
  }

  private hurry(name: PlanLayer, key: string): void {
    if (name !== 'slide' || (this.inflightRole.get(key) ?? 'armed') !== 'armed') return;
    this.inflightRole.set(key, 'live');
    this.postAsset({ t: 'hurry', keys: [key] });
  }

  /**
   * Ask the restarted asset worker to make the units of the slide the renderer holds under `key` (`remake`): a
   * late job of it, reported with `unitsReady` as any; nothing is drawn until then.
   */
  private remakeUnits(d: SlideDesc, key: string, layer: number, role: JobRole): void {
    this.postAsset({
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

  /**
   * Whether `key`'s late units are to be drawn in now: reported ready, at most once per REFRESH_FADE_MS, and never
   * ahead of a GO's raster (no live job in flight). Not due yet: a sync is asked for when it may be.
   */
  private unitRefreshDue(key: string): boolean {
    if (!this.unitRefresh.has(key)) return false;
    if (this.inflight.has(key)) return false;
    const now = Date.now();
    let at = (this.unitRefreshedAt.get(key) ?? 0) + REFRESH_FADE_MS;
    // A slide whose re-draw took more than one task (LATE_REDRAW_MAX_MS): drawn again on screen once more, when
    // its late job has made its last part or ended (a jump would wait behind each such re-draw), every part left
    // fading in then; at most LATE_HOLD_MS after the job's last report (a job that stops reporting holds nothing).
    const waiting = this.lateLeft.get(key);
    if (waiting && this.livePlan?.slide.key === key && (this.redrawMs.get(key) ?? 0) > LATE_REDRAW_MAX_MS)
      at = Math.max(at, waiting.at + LATE_HOLD_MS);
    for (const r of this.inflightRole.values()) if (r === 'live') return false;
    // Track G: nothing of the GOed slide is drawn again before its flip time plus FLIP_QUIET_MS (local time): the
    // re-draw would take the CPU from the flip, and its copy could replace the content the flip is waiting on.
    // Worked out once per GO, bounded by LATE_HOLD_MS from then: a flip time far ahead (or a wrong one) never holds
    // the parts longer.
    if (this.armStandin && this.livePlan?.slide.key === key) {
      const slideAt = this.livePlan.slide.at;
      let q = this.flipQuiet;
      if (q?.key !== key || q.at !== slideAt) {
        const quiet = slideAt - this.clockOffset() + FLIP_QUIET_MS;
        q = { key, at: slideAt, until: Number.isFinite(quiet) ? Math.min(quiet, now + LATE_HOLD_MS) : now };
        this.flipQuiet = q;
      }
      at = Math.max(at, q.until);
    }
    if (at <= now) return true;
    this.syncAt(at);
    return false;
  }

  /** A sync at `at` (Date ms) for a refresh not due before, unless one is set for earlier. */
  private syncAt(at: number): void {
    if (this.unitRefreshTimer && this.unitRefreshAt <= at) return;
    clearTimeout(this.unitRefreshTimer);
    this.unitRefreshAt = at;
    this.unitRefreshTimer = setTimeout(
      () => {
        this.unitRefreshTimer = undefined;
        this.requestSync();
      },
      Math.max(0, at - Date.now()) + 5,
    );
  }

  /** Send a job to the asset worker; `role`: whether it draws for the live or the armed cue (its lane). */
  private job(job: AssetJob, role?: JobRole, fallback?: FallbackFields): void {
    if (!this.assetPort) return;
    this.inflight.add(job.key);
    this.inflightRole.set(job.key, role);
    this.assetInflight.delete(job.key);
    this.assetInflight.add(job.key);
    if (fallback) this.postAsset({ t: 'job', job, role, fallback });
    else this.postAsset(role ? { t: 'job', job, role } : { t: 'job', job });
  }

  /** Load a file into a host media slot; resolves when its first frame is available. */
  private loadSlot(
    slot: SlotMirror,
    key: string,
    hash: string,
    loop: boolean,
    muted: boolean,
  ): Promise<void> {
    if (slot.key === key && slot.waiter) return slot.waiter.promise;
    const gen = ++slot.gen;
    if (slot.key !== key) {
      slot.ready = false;
      slot.error = undefined;
    }
    slot.played = false;
    slot.key = key;
    slot.hash = hash;
    // Any earlier waiter on this slot was superseded (like MediaSlot.load: resolves, the caller re-checks).
    slot.waiter?.resolve();
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    slot.waiter = { key, promise, resolve, reject };
    void (async () => {
      const blob = await this.store.get(hash).catch(() => undefined);
      if (gen !== slot.gen) return;
      slot.streamed = !blob;
      this.media({ k: 'load', slot: slot.id, key, hash, blob, url: fileUrl(hash), loop, muted, gen });
    })();
    return promise;
  }

  /**
   * Load a video into a slot of `pair` and, once its first frame is there, offer it to the renderer as
   * SRC_VIDEO content of `layer`. `render: false` (a clip playing inside its slide) never offers it: the
   * slide's scene draws the slot.
   */
  private armVideo(
    pair: SlotPair<SlotMirror>,
    layer: number,
    key: string,
    hash: string,
    loop: boolean,
    fit: number,
    cueIndex?: number,
    render = true,
  ): void {
    const protect = this.protectedKeys(pair);
    const now = clock.now();
    const slot = pair.pick(key, protect, now);
    if (!slot) {
      // Both slots busy (one fading out): retry when the fade ends.
      const wait = Math.min(...pair.slots.map((s) => s.busyUntil)) - now;
      setTimeout(() => this.requestSync(), Math.max(20, wait + 10));
      return;
    }
    const muted = !(pair === this.mdPair && this.config?.output.audioMaster);
    // A file the fill found missing on the hub (404/410) is not streamed into an element: the element
    // would report a format error every few seconds (review F1). Tried again on the slow backoff.
    if (this.fileFail.get(hash)?.reason === 'missing' && !(slot.key === key && slot.ready)) {
      this.armFailed(key, `file ${hash.slice(0, 8)} missing on the hub (HTTP 404)`, 'missing');
      return;
    }
    this.inflight.add(key);
    // Whatever the render worker held for this slot's previous video is no longer valid.
    if (slot.key && slot.key !== key) {
      this.heldSet.delete(slot.key);
      this.delivered.delete(slot.key);
    }
    this.loadSlot(slot, key, hash, loop, muted)
      .then(() => {
        this.inflight.delete(key);
        if (slot.key !== key) return;
        this.errors.delete(key);
        this.unavailable.delete(key);
        if (render) {
          this.delivered.set(key, Date.now());
          // A media video hidden by this look still plays (for audio) but is not offered to the renderer.
          const visible =
            layer !== LAYER_INDEX.media ||
            this.livePlan?.media.key === key ||
            this.armedPlan?.media.key === key ||
            this.loopNext?.media.key === key;
          // O84: the content carries its role (live when the live cue shows it), as the asset worker's does.
          const role =
            this.livePlan?.background.key === key || this.livePlan?.media.key === key ? 'live' : 'armed';
          if (visible)
            this.postRender({
              t: 'content',
              layer,
              key,
              kind: SRC_VIDEO,
              videoSlot: slot.id,
              fit,
              cueIndex,
              role,
            });
        }
        this.syncVideos(this.livePlan, this.armedPlan);
      })
      .catch((err: Error) => {
        this.inflight.delete(key);
        this.diagLog(`arm ${key}: ${err.message}`);
        // Streaming a file the cache does not hold yet fails during an outage (a network error, or an
        // HTTP error the element reports as "not supported"): unavailable, not invalid.
        const unavailable = slot.streamed || /timed out/.test(err.message);
        const missing = unavailable && this.fileFail.get(hash)?.reason === 'missing';
        this.armFailed(key, err.message, missing ? 'missing' : unavailable);
        // A cached copy that does not play may be corrupt: drop it so the next arm streams a fresh one.
        if (!unavailable) void this.dropCached(hash, `video ${hash.slice(0, 8)} failed to load`);
      });
  }

  private protectedKeys(pair: SlotPair<SlotMirror>): string[] {
    const keys: string[] = [];
    const add = (p?: FramePlan) => {
      if (!p) return;
      if (pair === this.bgPair && p.background.desc?.kind === 'video') keys.push(p.background.key);
      if (pair === this.mdPair && p.media.desc?.kind === 'video') keys.push(p.media.desc.key);
      if (pair === this.auPair && p.audio.desc) keys.push(p.audio.key);
    };
    add(this.livePlan);
    add(this.armedPlan);
    // The pair has two slots: an armed video goes before the loop's next.
    if (pair === this.mdPair && this.nextVideo()) add(this.loopNext);
    if (pair === this.auPair && this.waitingSound) keys.push(this.waitingSound.key);
    return keys;
  }

  /**
   * Where the live slide is among its clicks (design/36). What starts by itself begins once the slide has come in.
   * Sent before the slide's flip, so its first frame has nothing on it that is still to come.
   */
  private sendStep(live: FramePlan, state: LiveState): void {
    if (!this.renderPort || !live.slide.desc?.moves || !state.step) return;
    const { n, at } = state.step;
    const cue = live.slideCue;
    const from = n === 0 && at > 0 ? Math.max(at, live.slide.at) + live.slide.fadeMs : at;
    const sig = `${cue}|${n}|${from}`;
    if (sig === this.stepSent) return;
    this.stepSent = sig;
    this.postRender({ t: 'step', cue, n, at: from });
  }

  private sendFlip(name: PlanLayer, key: string, at: number, fadeMs: number, cue: number, fx?: number): void {
    if (!this.renderPort) return;
    const layer = LAYER_INDEX[name];
    const prev = this.flips[layer];
    if (prev && prev.key === key && prev.at === at && prev.fadeMs === fadeMs && prev.cue === cue) return;
    this.flips[layer] = { key, at, fadeMs, cue };
    this.postRender({
      t: 'flip',
      layer,
      key,
      at,
      fadeMs,
      cueIndex: name === 'slide' ? cue : undefined,
      ...(fx ? { fx } : {}),
    });
    // Test mode: the base path's slide flip is traced at its send (go 0, what 'other'), so arm H splits a plain
    // GO's hold into the link's part (receipt to send) and the renderer's (send to the ring's presented flip).
    if (name === 'slide' && cue >= 0)
      this.trace.emit({ kind: 'flip', key, cue, go: 0, what: 'other', flipSeq: 0 });
  }

  // ---------------------------------------------------------------- media transport

  private apply(slot: SlotMirror, transport: Transport): void {
    if (!slot.ready) return;
    this.media({ k: 'apply', slot: slot.id, transport });
  }

  private pauseAt(slot: SlotMirror, at: number): void {
    this.media({ k: 'pauseAt', slot: slot.id, at });
  }

  /**
   * The live background and media videos that just left: paused when their fade ends and not reused before
   * (`busyUntil`). Runs before anything is armed in a sync, so the next clip never takes the slot of one
   * still fading out. An in-slide clip leaves with its slide: it plays on while the slide layer fades it
   * out, then its picture leaves the renderer (`vclear`), so a slide still on screen (Clear media, onEnd
   * 'black') shows its poster.
   */
  private markOutgoing(live: FramePlan): void {
    const now = clock.now();
    const bgKey = live.background.desc?.kind === 'video' ? live.background.key : '';
    if (bgKey !== this.prevBgLive) {
      const old = this.bgPair.find(this.prevBgLive);
      if (old) {
        this.pauseAt(old, live.background.at + live.background.fadeMs);
        old.busyUntil = Math.max(now, live.background.at) + live.background.fadeMs + 100;
      }
      this.prevBgLive = bgKey;
    }
    const md = live.media.desc?.kind === 'video' ? live.media.desc : undefined;
    const mdKey = md?.key ?? '';
    if (mdKey !== this.prevMdLive) {
      const old = this.mdPair.find(this.prevMdLive);
      if (old) {
        const slideFade = this.prevMdInSlide && live.slide.at >= live.media.at ? live.slide.fadeMs : 0;
        const fadeMs = Math.max(live.media.fadeMs, slideFade);
        // On clear-all the sound fades over 500 ms; keep the element running until then.
        const pauseAt = live.media.at + Math.max(fadeMs, live.black ? 520 : 0);
        this.pauseAt(old, pauseAt);
        old.busyUntil = Math.max(now, live.media.at) + fadeMs + 100;
        // GO then a quick Prev: the clip that left is the armed one again. Its picture stays (it is the
        // outgoing side of the fade, and armed), and it goes back to its first frame when the fade ends.
        const armedMd = this.armedPlan?.media.desc ?? this.nextVideo();
        if (armedMd && old.key === armedMd.key) this.rewindAt(old, old.key, armedMd.loop, pauseAt);
        else if (this.prevMdInSlide) this.media({ k: 'vclear', slot: old.id, key: old.key, at: pauseAt });
      }
      this.prevMdLive = mdKey;
    }
    this.prevMdInSlide = !!md?.inSlide;
  }

  private syncVideos(live?: FramePlan, armed?: FramePlan): void {
    this.armLoopVideo();
    if (!live) return;
    this.markOutgoing(live);
    // Backgrounds: loop, muted, keep playing across slides; synced to the layer's start time.
    const bg = live.background.desc?.kind === 'video' ? live.background : undefined;
    const bgSlot = this.bgPair.find(bg?.key ?? '');
    if (bg && bgSlot) this.apply(bgSlot, { state: 'playing', startedAt: bg.at, positionMs: 0, loop: true });

    // Media video: transport from the reducer state; audio through the engine on the master. A clip
    // playing inside its slide is found by its desc key exactly the same way (armSlideClips arms it).
    const md = live.media.desc?.kind === 'video' ? live.media.desc : undefined;
    const mdKey = md?.key ?? '';
    const mdSlot = this.mdPair.find(mdKey);
    if (
      md &&
      !md.inSlide &&
      !mdSlot &&
      !live.media.key &&
      this.config?.output.audioMaster &&
      !this.inflight.has(md.key) &&
      !this.errorBlocks(md.key)
    )
      // Hidden by this look but the audio master still plays it for the sound.
      this.armVideo(this.mdPair, LAYER_INDEX.media, md.key, md.hash, md.loop, FIT_CONTAIN, md.cueIndex);
    if (md && mdSlot) {
      this.routeAudio(mdSlot, md.audio);
      this.apply(mdSlot, {
        state: md.state,
        startedAt: md.startedAt,
        positionMs: md.positionMs,
        loop: md.loop,
      });
      if (mdSlot.ready && md.state === 'playing') mdSlot.played = true;
      if (hiddenWhileStopped(md)) this.media({ k: 'vclear', slot: mdSlot.id, key: md.key });
    }
    // Armed media video stays paused on its first frame. One that played (it was live: GO then Prev) is
    // sought back to it; while it still fades out as the outgoing side, markOutgoing does that at the fade
    // end, so the fade never shows it frozen or jumping.
    const amd = armed?.media.desc?.kind === 'video' ? armed.media.desc : this.nextVideo();
    const amSlot = amd && amd.key !== mdKey ? this.mdPair.find(amd.key) : undefined;
    if (amd && amSlot?.ready && amSlot.busyUntil <= clock.now()) {
      if (amSlot.played) this.rewindAt(amSlot, amSlot.key, amd.loop);
      else this.media({ k: 'holdPaused', slot: amSlot.id });
    }
    if (amd && amSlot && hiddenWhileStopped(amd)) this.media({ k: 'vclear', slot: amSlot.id, key: amd.key });
  }

  /**
   * Pause the media slot holding `key` on its first frame (`apply` paused at 0 seeks there, and the
   * renderer gets that frame), at hub time `at` or now, unless by then it is live again or holds another
   * clip.
   */
  private rewindAt(slot: SlotMirror, key: string, loop: boolean, at?: number): void {
    const run = () => {
      if (slot.key !== key || !slot.ready || this.livePlan?.media.desc?.key === key) return;
      slot.played = false;
      this.media({
        k: 'apply',
        slot: slot.id,
        transport: { state: 'paused', startedAt: 0, positionMs: 0, loop },
      });
    };
    const delay = at === undefined ? 0 : at - clock.now();
    if (delay > 2) setTimeout(run, delay);
    else run();
  }

  private routeAudio(slot: SlotMirror, a: AudioRoute): void {
    this.media({ k: 'route', slot: slot.id, master: !!this.config?.output.audioMaster, audio: a });
  }

  private syncAudio(live: FramePlan, armed: FramePlan | undefined, state: LiveState): void {
    if (!this.config?.output.audioMaster) return;
    // Clear-all fades audio out.
    if (state.black && !this.wasBlack) this.post({ t: 'audio', cmd: { k: 'fadeOut', ms: 500 } });
    this.wasBlack = state.black;

    const a = live.audio.desc;
    const key = a?.key ?? '';
    if (key !== this.prevAuLive) {
      const old = this.auPair.find(this.prevAuLive);
      if (old && state.black) this.pauseAt(old, live.audio.at + 520);
      else if (old && this.musicOn === this.prevAuLive) this.fadeMusic(old, live.audio.at);
      // One a video made wait is fading already.
      else if (old && this.musicFaded !== this.prevAuLive) this.pauseAt(old, live.audio.at);
      this.musicFaded = '';
      this.prevAuLive = key;
    }
    const protect = this.protectedKeys(this.auPair);
    const waiting = this.waitingSound && this.waitingSound.key !== key ? this.waitingSound : undefined;
    const want = [
      a,
      waiting,
      armed?.audio.desc && armed.audio.desc.key !== key ? armed.audio.desc : undefined,
      this.songAfter,
    ];
    for (const d of want) {
      if (!d || this.auPair.find(d.key) || this.inflight.has(d.key) || this.errorBlocks(d.key)) continue;
      let slot = this.auPair.pick(d.key, protect, clock.now());
      if (!slot) {
        const free = this.auPair.slots.filter((x) => !protect.includes(x.key));
        // What is live does not wait for the end of a fade; what is only armed does.
        if (d === a) slot = free.sort((x, y) => x.busyUntil - y.busyUntil)[0];
        else if (free.length) {
          const wait = Math.min(...free.map((x) => x.busyUntil)) - clock.now();
          setTimeout(() => this.requestSync(), Math.max(20, wait + 10));
        }
      }
      if (!slot) continue;
      this.inflight.add(d.key);
      this.loadSlot(slot, d.key, d.hash, d.loop, false)
        .then(() => {
          this.inflight.delete(d.key);
          this.unavailable.delete(d.key);
          this.requestSync();
        })
        .catch((err: Error) => {
          this.inflight.delete(d.key);
          this.armFailed(d.key, err.message, slot.streamed || /timed out/.test(err.message));
        });
    }
    const slot = this.auPair.find(key);
    if (a && slot) {
      this.routeAudio(slot, a.audio);
      const waits = !!state.audio.content?.waits && a.state === 'paused';
      if (waits && this.musicOn === key) {
        this.fadeMusic(slot, live.audio.at);
        this.musicFaded = key;
      } else if (!waits) this.musicFaded = '';
      if (this.musicFaded !== key)
        this.apply(slot, { state: a.state, startedAt: a.startedAt, positionMs: a.positionMs, loop: a.loop });
    }
    const c = state.audio.content;
    this.musicOn = a?.state === 'playing' && c && (!c.slideOwned || c.fromCue !== undefined) ? key : '';
  }

  /** Music stops: it fades out from `at` on, and its slot is not another's before that is over. */
  private fadeMusic(slot: SlotMirror, at: number): void {
    const ms = this.config?.audio?.musicFadeMs ?? MUSIC_FADE_MS;
    const from = Math.max(at, clock.now());
    slot.busyUntil = from + ms + 100;
    this.media({ k: 'pauseAt', slot: slot.id, at: from + ms, fadeFrom: from });
  }

  /** The element playing `key` ended: report it for the live item (the audio master only, once per play). */
  private onMediaEnded(key: string): void {
    if (!this.config?.output.audioMaster) return;
    const live = this.livePlan;
    if (!live) return;
    const md = live.media.desc;
    if (md && md.kind === 'video' && key === md.key && md.state === 'playing' && !md.loop) {
      const id = `m|${md.key}|${md.startedAt}`;
      if (this.endedSent.has(id)) return;
      this.endedSent.add(id);
      // Queued by the link until a bus is up (review item 25).
      this.link.sendEvent({
        k: 'media.ended',
        cueIndex: md.cueIndex,
        at: clock.now(),
        startedAt: md.startedAt,
      });
      this.diagLog(`media.ended cue ${md.cueIndex}`);
      return;
    }
    const au = live.audio.desc;
    if (au && key === au.key && au.state === 'playing' && !au.loop) {
      const id = `a|${au.key}|${au.startedAt}`;
      if (this.endedSent.has(id)) return;
      this.endedSent.add(id);
      this.link.sendEvent({
        k: 'audio.ended',
        cueIndex: au.cueIndex,
        at: clock.now(),
        startedAt: au.startedAt,
      });
      this.diagLog(`audio.ended cue ${au.cueIndex}`);
    }
  }

  // ---------------------------------------------------------------- props

  private timeZone(): string {
    return this.config?.general.timeZone ?? 'UTC';
  }

  /**
   * Whether the drawn countdown on this screen is seen to be drawn (`HostStatus.countdown`). Where it is not, for as long
   * as COUNTDOWN_UNSEEN_MS after it came up or was last seen, its time is shown in words over the still, which has none.
   */
  private checkCountdown(): void {
    const bg = this.livePlan?.background;
    const key = bg?.desc?.countdown && bg.at > 0 && this.state().mode === 'live' ? `${bg.key}|${bg.at}` : '';
    const now = monoNow();
    if (key !== this.countdownKey) {
      this.countdownKey = key;
      this.countdownSeenAt = now;
    }
    // Nothing is drawn in a window nobody sees; that is no fault of the countdown.
    if (this.host?.countdown || this.host?.visible === false) this.countdownSeenAt = now;
    const plain = !!key && now - this.countdownSeenAt > COUNTDOWN_UNSEEN_MS;
    if (plain === this.countdownPlain) return;
    this.countdownPlain = plain;
    if (plain) {
      this.diagLog('the countdown is not drawn on this screen: its time is shown in words');
      this.post({ t: 'motion', on: true, slots: [], lost: true });
    }
    this.syncProps(true);
  }

  /**
   * Re-rasterize the props layer when its text changes; runs on state changes and each second. Every
   * caller evaluates the model at `propsEvalTime` (the coming second boundary inside the lead), so a
   * state-driven sync agrees with the scheduled tick instead of cancelling its flip (review item 23).
   */
  private syncProps(fromTick: boolean): void {
    if (!this.renderPort) return;
    const state = this.state();
    const now = propsEvalTime(clock.now(), PROPS_LEAD_MS);
    const general = this.config?.general;
    const logoMediaId = general?.logoMediaId ?? state.resolved?.logoMediaId;
    let model: ReturnType<typeof propsModel>;
    try {
      model = propsModel(state, this.look, {
        now,
        timeZone: this.timeZone(),
        clock24h: general?.clock24h ?? false,
        logoMediaId,
        lookSig: this.lookSig,
        ...(this.countdownPlain ? { countdownPlain: true } : {}),
      });
    } catch (err) {
      this.diagLog(`props failed: ${(err as Error).message}`);
      return;
    }
    const layer = LAYER_INDEX.props;
    const stateChange = state.props.seq !== this.propsSeq;
    if (model.key === this.propsKey && !stateChange) return;
    if (model.key === this.propsKey) {
      this.propsSeq = state.props.seq;
      return;
    }
    const fade =
      stateChange && !fromTick
        ? this.look.transition.kind === 'crossfade'
          ? this.look.transition.ms
          : 0
        : 0;
    // A text change driven by time (clock, countdown) flips on the second boundary it was evaluated
    // for, whichever caller noticed it first; a state change flips when the state says.
    const at = stateChange && !fromTick ? Math.max(state.props.at, 0) : now;
    this.propsSeq = state.props.seq;
    this.propsKey = model.key;
    if (model.key && !this.has(model.key) && !this.errorBlocks(model.key)) {
      const images: Record<string, string> = {};
      if (model.logo) {
        const m = state.resolved?.media[model.logo.mediaId] ?? this.configMedia(model.logo.mediaId);
        const f = m ? playableFile(m) : undefined;
        if (f) images[model.logo.mediaId] = f.hash;
      }
      this.job({ kind: 'props', layer, key: model.key, model, look: this.look, images });
      // A props job of an earlier second still waiting is superseded by this one.
      if (fromTick) this.cancelSuperseded();
    }
    const key = this.shown(model.key);
    this.flips[layer] = { key, at, fadeMs: fade, cue: -1 };
    this.postRender({ t: 'flip', layer, key, at, fadeMs: fade });
  }

  private scheduleProps(): void {
    clearTimeout(this.propsTimer);
    // Wake PROPS_LEAD_MS before each second, rasterize the text for that second, flip exactly on it.
    // The delay is never 0 (inside the lead the next boundary is targeted), so there is no busy loop.
    this.propsTimer = setTimeout(
      () => {
        this.syncProps(true);
        this.scheduleProps();
      },
      propsTickDelay(clock.now(), PROPS_LEAD_MS),
    );
  }

  // ---------------------------------------------------------------- cache

  /** Whether a live slide job is drawing in the asset worker. */
  private liveBusy(): boolean {
    for (const k of this.assetInflight) if (this.inflightRole.get(k) === 'live') return true;
    return false;
  }

  /**
   * The fill's gate for a far picture: undefined when live work is quiet, else a wait until
   * no live job is drawing and FILL_YIELD_MS have passed since the last GO, at most FILL_YIELD_MAX_MS, or the
   * fill is aborted. Only a download not started yet waits; one running is never paused.
   */
  private liveQuiet(signal: AbortSignal): Promise<void> | undefined {
    const waitingSince = monoNow();
    const q = () =>
      quietWait({ now: monoNow(), waitingSince, lastGoAt: this.lastGoAt, liveBusy: this.liveBusy() });
    if (q() <= 0) return undefined;
    this.fillYields++;
    return (async () => {
      for (let ms = q(); ms > 0 && !signal.aborted; ms = q())
        await new Promise<void>((r) => {
          const done = () => {
            clearTimeout(t);
            this.quietWake.delete(done);
            signal.removeEventListener('abort', done);
            r();
          };
          const t = setTimeout(done, ms);
          this.quietWake.add(done);
          signal.addEventListener('abort', done);
        });
    })();
  }

  private ensureFiles(): void {
    const state = this.state();
    const files = new Map<string, ManifestFile>();
    // A screen never decodes a picture wider than PICTURE_MAX_WIDTH: the files only 3840 rows name are not fetched
    // (design/29 b1:chain item 1). The manifest and its id stay the hub's.
    // Arm H's `nofill` (test mode): the picture files are left out (each is read when its job runs).
    // O14 (plan 1.7): with the picture capability off or not known (the switch or the hub's answer) no picture file
    // is requested at all; a file a media item or font also names stays.
    const picturesWanted = picturesOn(this.deps.picture ?? 'on', this.hubPrerender);
    let pictureFiles: Set<string> | undefined;
    if (this.deps.armH?.nofill) pictureFiles = new Set((state.resolved?.prerenders ?? []).map((r) => r.file));
    else if (!picturesWanted) {
      const kept = new Set(
        manifestFiles(Object.values(state.resolved?.media ?? {}), state.resolved?.fonts ?? []).map(
          (f) => f.hash,
        ),
      );
      pictureFiles = new Set(
        [...(state.resolved?.prerenders ?? []), ...(state.prerendered ?? [])]
          .map((r) => r.file)
          .filter((h) => !kept.has(h)),
      );
    }
    for (const f of state.resolved ? screenFiles(state.resolved, PICTURE_MAX_WIDTH) : [])
      if (!pictureFiles?.has(f.hash)) files.set(f.hash, f);
    // Pictures baked during the service (`prerender.add`) are in no manifest (frozen at goLive): fetched like it,
    // else each first show is a network read of the asset worker. Their size is not known
    // (`bytes` 0: any non-empty body is taken, and the cache check skips it); the hub bakes WebP by default, the
    // decoder reads the bytes either way. Only those a screen decodes.
    for (const r of state.prerendered ?? [])
      if (r.size <= PICTURE_MAX_WIDTH && !files.has(r.file) && !this.deps.armH?.nofill && picturesWanted)
        files.set(r.file, { hash: r.file, bytes: 0, mime: 'image/webp' });
    for (const m of this.preview?.media ?? [])
      for (const f of [playableFile(m), m.poster])
        if (f) files.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
    // By file and scope (B3): two decks' embedded rows on one file (a duplicated deck shares its source's files, and one
    // face decodes to one file) each keep their scope; the library's rows are one per file and family (one file can be
    // uploaded under two names). A font match's rows are by weight too (`fontRowKey`), and only those of a family
    // without a real face: an upload during a service beats the matches its frozen list still names.
    const fonts = new Map<string, Font>();
    for (const f of visibleFonts([...(this.config?.fonts ?? []), ...(state.resolved?.fonts ?? [])]))
      fonts.set(fontRowKey(f, f.scope ? `${f.file.hash}|${f.scope}` : undefined), f);
    for (const f of fonts.values())
      files.set(f.file.hash, { hash: f.file.hash, bytes: f.file.bytes, mime: f.file.mime });
    const extra = [
      this.config?.logo,
      this.look.holdingMediaId ? state.resolved?.media[this.look.holdingMediaId] : undefined,
    ];
    for (const m of extra) {
      const f = m ? playableFile(m) : undefined;
      if (f) files.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
    }
    // Fonts go to the asset worker before any text job (its queue is ordered).
    // B3: the presentations with a deck-embedded face listed: their slides are drawn in their scope (`slideFontScope`).
    this.scopedPresentations = new Set([...fonts.values()].flatMap((f) => (f.scope ? [f.scope] : [])));
    // The weight and style too: a face can be listed under another weight on the same file (`storedWeight`, the hub).
    const fsig = [...fonts]
      .map(([k, f]) => `${k}|${f.weight}|${f.style}`)
      .sort()
      .join(',');
    if (fsig !== this.fontsSig && this.assetPort) {
      this.fontsSig = fsig;
      const matched = new Set<string>();
      for (const f of fonts.values()) if (f.standIn) matched.add(f.family.trim().toLowerCase());
      for (const f of this.matchedFamilies) if (!matched.has(f)) this.matchesLeft.add(f);
      this.matchedFamilies = matched;
      this.postAsset({ t: 'fonts', fonts: fontLoads([...fonts.values()]) });
    }
    // Before the first state (hub or cached) the manifest is fonts and logo only: filling it would race
    // the real one and, worse, prune the service files. Wait for a state (review item 8).
    if (!this.link.mirror.ready && !this.cachedState) return;
    // Sounds only for the screen that plays them: a music playlist may be a gigabyte (design/41).
    this.notMine = [];
    if (this.config && !this.config.output.audioMaster)
      for (const m of Object.values(state.resolved?.media ?? {}))
        if (m.kind === 'audio')
          for (const f of manifestFiles([m], [])) {
            const own = files.get(f.hash);
            if (own) this.notMine.push(own);
            files.delete(f.hash);
          }
    const sig = [...files.keys()].sort().join(',');
    if (sig === this.manifestSig) return;
    this.manifestSig = sig;
    this.manifestFiles = [...files.values()];
    // B1: pictures after the media they have no fallback for, nearest cue first; ranked from
    // the live position when the fill starts (a GO never restarts the fill: it is not in the sig).
    const media = new Set(
      manifestFiles(Object.values(state.resolved?.media ?? {}), state.resolved?.fonts ?? []).map(
        (f) => f.hash,
      ),
    );
    for (const f of fonts.values()) media.add(f.file.hash);
    const ranks = pictureRanks(
      state.cues,
      state.mode === 'live' ? state.live : undefined,
      [...(state.prerendered ?? []), ...(state.resolved?.prerenders ?? [])],
      media,
      PICTURE_MAX_WIDTH,
    );
    void this.fill(
      this.manifestFiles,
      new Set([...fonts.values()].map((f) => f.file.hash)),
      sig,
      state.mode === 'live',
      ranks,
    );
  }

  /** The body of a service-cache file: from the operator while it is the authority, else the hub. */
  private async fetchBody(hash: string, signal?: AbortSignal): Promise<FileBody> {
    const fb = this.link.fallback;
    if (this.link.bus === 'fallback' && fb) {
      const b = await fb.requestFile(hash);
      if (b) return b;
    }
    try {
      if (this.deps.fetchNetwork) return await this.deps.fetchNetwork(hash, signal);
      const res = await fetch(fileUrl(hash), { signal });
      if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
      return res.body;
    } catch (err) {
      if (fb?.available) {
        const b = await fb.requestFile(hash);
        if (b) return b;
      }
      throw err;
    }
  }

  private async fill(
    files: ManifestFile[],
    fontHashes: Set<string>,
    sig: string,
    live: boolean,
    ranks: Pick<FillRanks, 'near' | 'pictures'> = { near: new Set(), pictures: new Map() },
  ): Promise<void> {
    // The previous fill's queue stops; of its downloads only those whose file left the manifest are
    // cancelled, the rest keep going and this fill joins them (review 2026-11-04 item 11).
    this.fillAbort?.abort();
    clearTimeout(this.retryFillTimer);
    const ac = new AbortController();
    this.fillAbort = ac;
    const cancelled = this.downloads.retain(new Set(files.map((f) => f.hash)));
    if (cancelled) this.diagLog(`cache: ${cancelled} download(s) canceled (no longer in the manifest)`);
    // Files in backoff after a failed fill (or given up on: a full disk) are not fetched this time.
    const now = Date.now();
    const due = files.filter((f) => {
      const ff = this.fileFail.get(f.hash);
      return !ff || (!ff.gaveUp && ff.next <= now);
    });
    const deferred = files.length - due.length;
    // Fonts first, then images (and the near cues' pictures), then everything else (videos), then the far pictures.
    const sorted = fillOrder(due, { fonts: fontHashes, ...ranks });
    const total = new Set(files.map((f) => f.hash)).size;
    this.cacheProgress = { ready: 0, total };
    const t0 = performance.now();
    let p: Awaited<ReturnType<typeof fillStreaming>>;
    try {
      p = await fillStreaming(
        this.store,
        sorted,
        (h, signal) => this.fetchBody(h, signal),
        (pr) => {
          if (ac.signal.aborted) return;
          this.cacheProgress = { ready: pr.ready, total };
        },
        {
          concurrency: 3,
          retries: 2,
          signal: ac.signal,
          onStoreError: (e) => this.storeError(e),
          accepted: this.acceptedSizes,
          downloads: this.downloads,
          gate: (f) =>
            ranks.pictures.has(f.hash) && !ranks.near.has(f.hash) ? this.liveQuiet(ac.signal) : undefined,
        },
      );
    } catch (err) {
      this.diagLog(`cache fill failed: ${(err as Error).message}`);
      return;
    }
    if (ac.signal.aborted) return;
    this.cacheProgress = { ready: p.ready, total };
    if (p.repaired.length) {
      this.cacheRepairs += p.repaired.length;
      this.diagLog(`cache: ${p.repaired.length} corrupt file(s) fetched again`);
    }
    this.noteFillOutcome(sorted, p.failures, p.mismatched);
    const failed = p.failed.length + deferred;
    this.diagLog(
      `cache: ${p.ready}/${total} files in ${Math.round(performance.now() - t0)} ms${failed ? `, ${failed} not cached` : ''}${this.fillYields ? `, ${this.fillYields} yield(s) to live work` : ''}`,
    );
    if (failed) this.scheduleFillRetry(ac);
    else if (mayPrune(live, failed)) {
      // Only a complete live fill prunes, and only what no recent service used: End service (an idle
      // manifest of fonts and logo) leaves the cache intact, so the next Go live downloads nothing.
      files = [...files, ...this.notMine];
      this.recentManifests = rememberManifest(this.recentManifests, sig, files, Date.now());
      this.recentLoaded = true;
      void this.json.set(`manifests:${this.link.outputId}`, this.recentManifests).catch(() => undefined);
      const keep = keepSet(files, this.recentManifests);
      this.postAsset({ t: 'prune', keep: [...keep] });
      const n = await this.store.prune?.(keep).catch(() => 0);
      if (n)
        this.diagLog(`cache: pruned ${n} files unused by the last ${this.recentManifests.length} services`);
    }
    // Keys that failed for want of a file get a fresh chance at once (quarantined ones stay quarantined):
    // all of them when the fill completed, else those whose file is now cached (review item 3).
    if (!failed) {
      this.errors.clear();
      this.unavailable.clear();
    } else {
      const cached = sorted.filter((f) => !p.failures[f.hash]).map((f) => f.hash);
      for (const k of [...this.errors.keys()])
        if (cached.some((h) => k.includes(h))) {
          this.errors.delete(k);
          this.unavailable.delete(k);
        }
    }
    await this.rearmMissing();
    // A font the asset worker could not read may be in the cache now: it retries the failed ones at once.
    if (!failed && this.fontsFailed) {
      this.fontsSig = '';
      this.ensureFiles();
    }
    this.requestSync();
  }

  /**
   * Slides drawn without an image: once a missing image's file is in the cache, the key is planned again
   * (`refresh`) and the renderer swaps its held copy in place, without a flip (design/14). Checked after
   * every fill (a hub fill or a fallback-bus file lands in the same store) and when the asset worker
   * reports the gap, since the file may have arrived while the job ran. A key is re-drawn at most once per
   * REFRESH_MIN_MS, so a cached file the asset worker still cannot read never becomes a tight loop.
   */
  private async rearmMissing(): Promise<void> {
    let changed = false;
    let later = false;
    const now = Date.now();
    for (const [key, hashes] of [...this.missingImages]) {
      if (this.refreshKeys.has(key)) continue;
      if (now - (this.refreshedAt.get(key) ?? 0) < REFRESH_MIN_MS) {
        later = true;
        continue;
      }
      let arrived = false;
      for (const h of hashes) {
        const size = await this.store.size(h).catch(() => undefined);
        if (size !== undefined && size > 0) arrived = true;
      }
      if (arrived && this.missingImages.has(key)) {
        this.refreshKeys.add(key);
        changed = true;
      }
    }
    if (later && !this.rearmTimer)
      this.rearmTimer = setTimeout(() => {
        this.rearmTimer = undefined;
        void this.rearmMissing();
      }, REFRESH_MIN_MS);
    if (changed) this.requestSync();
  }

  /**
   * Per-file bookkeeping after a fill (review 2026-11-04 item 10): a file that failed backs off
   * (10 s doubling to 5 min); one that cannot be stored (full disk, storage error) is given up on after
   * FILE_ATTEMPTS fills, or at once when the cache budget is spent; both are counted in the error budget
   * and shown red in health. A size the manifest disagrees with is accepted once and remembered.
   */
  private noteFillOutcome(
    tried: ManifestFile[],
    failures: Record<string, FillFailure>,
    mismatched: Record<string, number>,
  ): void {
    const now = Date.now();
    for (const f of tried) {
      const reason = failures[f.hash];
      if (!reason) {
        this.fileFail.delete(f.hash);
        continue;
      }
      const prev = this.fileFail.get(f.hash);
      const n = (prev?.n ?? 0) + 1;
      // A download that arrives empty every time is treated like a storage failure: counted, and given
      // up on after FILE_ATTEMPTS fills instead of being retried every 30 s for ever (review F10).
      const storage = reason === 'quota' || reason === 'store' || reason === 'size';
      let gaveUp = false;
      if (storage) {
        const b = this.budget.record('cache', `${reason}: ${f.hash.slice(0, 8)}`);
        gaveUp = n >= FILE_ATTEMPTS || b.exceeded;
        if (gaveUp) this.diagLog(`cache: giving up on ${f.hash.slice(0, 8)} (${reason}, ${n} attempts)`);
      } else if (reason === 'missing') {
        // Not on the hub (404/410): logged once, counted, tried again slowly; a fill after a manifest
        // change or the backoff fetches it again (review F1).
        this.budget.record('cache', `missing: ${f.hash.slice(0, 8)}`);
        if (prev?.reason !== 'missing')
          this.diagLog(`cache: ${f.hash.slice(0, 8)} missing on the hub (HTTP 404)`);
      }
      // A network failure (outage, slow NAS) is retried sooner than a storage one.
      const wait = storage
        ? Math.min(FILE_RETRY_MAX_MS, FILE_RETRY_BASE_MS * 2 ** (n - 1))
        : reason === 'missing'
          ? Math.min(FILE_RETRY_MAX_MS, MISSING_RETRY_BASE_MS * 2 ** (n - 1))
          : Math.min(NETWORK_RETRY_MAX_MS, NETWORK_RETRY_BASE_MS * 2 ** (n - 1));
      this.fileFail.set(f.hash, { n, next: now + wait, reason, gaveUp });
    }
    let accepted = false;
    for (const [h, size] of Object.entries(mismatched)) {
      if (this.acceptedSizes.get(h) === size) continue;
      this.acceptedSizes.set(h, size);
      accepted = true;
      this.budget.record('cache', `size: ${h.slice(0, 8)}`);
      this.diagLog(`cache: ${h.slice(0, 8)} is ${size} bytes, not the manifest's size; kept as it is`);
    }
    if (accepted)
      void this.json
        .set(`accepted:${this.link.outputId}`, [...this.acceptedSizes].slice(-200))
        .catch(() => undefined);
  }

  /** Fill again when the earliest file in backoff is due (never for files given up on). */
  private scheduleFillRetry(ac: AbortController): void {
    let next = Number.POSITIVE_INFINITY;
    for (const h of this.manifestFiles.map((f) => f.hash)) {
      const ff = this.fileFail.get(h);
      if (ff && !ff.gaveUp) next = Math.min(next, ff.next);
    }
    if (!Number.isFinite(next)) return;
    clearTimeout(this.retryFillTimer);
    this.retryFillTimer = setTimeout(
      () => {
        if (this.fillAbort === ac) {
          this.manifestSig = '';
          this.ensureFiles();
        }
      },
      Math.max(1000, next - Date.now() + 50),
    );
  }

  /** Health errors of the service cache: files not stored, sizes kept against the manifest. */
  private cacheErrors(): string[] {
    const out: string[] = [];
    const want = new Set(this.manifestFiles.map((f) => f.hash));
    let quota = 0;
    let store = 0;
    let gaveUp = 0;
    let missing = 0;
    let empty = 0;
    for (const [h, f] of this.fileFail) {
      if (!want.has(h)) continue;
      if (f.reason === 'quota') quota++;
      else if (f.reason === 'store') store++;
      else if (f.reason === 'missing') missing++;
      else if (f.reason === 'size') empty++;
      if (f.gaveUp) gaveUp++;
    }
    if (quota)
      out.push(
        `storage full: ${count(quota, 'file')} not saved on this computer${gaveUp ? ' (gave up)' : ''}`,
      );
    else if (store)
      out.push(`${count(store, 'file')} could not be saved on this computer${gaveUp ? ' (gave up)' : ''}`);
    if (missing) out.push(`${count(missing, 'file')} missing on the hub`);
    if (empty) out.push(`${count(empty, 'file')} empty on the hub`);
    let sized = 0;
    for (const f of this.manifestFiles) {
      const a = this.acceptedSizes.get(f.hash);
      if (a !== undefined && f.bytes && a !== f.bytes) sized++;
    }
    if (sized) out.push(`${count(sized, 'file')} of another size than the library says`);
    if (this.budget.exceeded('cache')) out.push('too many files could not be saved on this computer');
    return out;
  }

  /** Remove one cached file and refill (a decode failure on an OPFS copy, or a size mismatch). */
  private async dropCached(hash: string, why: string): Promise<void> {
    const size = await this.store.size(hash).catch(() => undefined);
    if (size === undefined) return;
    await this.store.remove(hash).catch(() => undefined);
    this.cacheRepairs++;
    this.diagLog(`cache: ${why}; fetching it again`);
    this.manifestSig = '';
    this.ensureFiles();
  }

  /**
   * Compare cached files with the manifest (sizes): a truncated or overwritten file is removed and fetched
   * again. Runs every 30 s while live, after an asset-worker restart, and from the chaos hook.
   */
  async verifyCache(force: boolean): Promise<number> {
    if (!force && this.state().mode !== 'live') return 0;
    if (!this.manifestFiles.length) return 0;
    const bad = await findCorrupt(this.store, this.manifestFiles, this.acceptedSizes).catch(
      () => [] as string[],
    );
    if (!bad.length) return 0;
    for (const h of bad) await this.store.remove(h).catch(() => undefined);
    this.cacheRepairs += bad.length;
    this.diagLog(`cache: ${bad.length} file(s) did not match the manifest; fetching again`);
    // Content decoded from a corrupt copy may be wrong: let it be prepared again once the file is back.
    for (const [k] of this.errors) if (bad.some((h) => k.includes(h))) this.errors.delete(k);
    this.manifestSig = '';
    this.ensureFiles();
    this.queueView();
    return bad.length;
  }

  // ---------------------------------------------------------------- workers

  private onRender(m: FromRender): void {
    switch (m.t) {
      case 'ready':
        this.compositor = m.compositor;
        this.renderNote = m.note;
        this.renderStartedAt = Date.now();
        this.diagLog(`renderer ready: ${m.compositor}${m.note ? ` (${m.note})` : ''}`);
        this.requestSync();
        return;
      case 'telemetry':
        this.tel = m.tel;
        this.pictures?.presented(m.tel.slideCue);
        this.compositor = m.tel.compositor;
        this.renderTelAt = Date.now();
        return;
      case 'frames':
        this.frames = m.frames;
        return;
      case 'held': {
        this.held = m.layers;
        this.heldSet = new Set();
        for (const h of m.layers) {
          if (h.live) this.heldSet.add(h.live);
          if (h.armed) this.heldSet.add(h.armed);
          if (h.queued) this.heldSet.add(h.queued);
        }
        // Content delivered a while ago that the renderer no longer holds was evicted: arm it again.
        this.pruneDelivered();
        // A slide the renderer no longer holds needs no re-draw for its late images.
        for (const k of this.missingImages.keys()) if (!this.has(k)) this.missingImages.delete(k);
        for (const k of this.fontFallbackKeys.keys()) if (!this.has(k)) this.fontFallbackKeys.delete(k);
        for (const k of this.refreshKeys) if (!this.has(k)) this.refreshKeys.delete(k);
        for (const k of this.unitRefresh) if (!this.has(k)) this.unitRefresh.delete(k);
        for (const k of this.lateParts) if (!this.has(k)) this.lateParts.delete(k);
        for (const k of this.lateLeft.keys()) if (!this.has(k)) this.lateLeft.delete(k);
        for (const k of this.lateRestarts.keys()) if (!this.has(k)) this.lateRestarts.delete(k);
        for (const k of this.remake) if (!this.has(k)) this.remake.delete(k);
        for (const k of this.sceneVideo.keys()) if (!this.has(k)) this.sceneVideo.delete(k);
        for (const k of this.staleScenes) if (!this.has(k)) this.staleScenes.delete(k);
        for (const k of this.stillGen.keys()) if (!this.has(k)) this.stillGen.delete(k);
        this.requestSync();
        this.queueView();
        return;
      }
      case 'lost':
        // A rebuild may take seconds: it is not a stuck renderer (review 2026-11-04 item 8).
        this.diagLog(`GPU device lost: ${m.reason}; rebuilding`);
        this.rebuildingSince = Date.now();
        this.renderStartedAt = Date.now();
        return;
      case 'restored':
        this.compositor = m.compositor;
        if (m.compositor === 'webgpu') this.renderNote = undefined;
        this.diagLog(`renderer restored (${m.compositor})`);
        this.rebuildingSince = 0;
        this.renderStartedAt = Date.now();
        return;
      case 'fatal':
        this.fatal = m.error;
        this.diagLog(`fatal: ${m.error}`);
        return;
      // B1 pictures (picture-contract.ts): the link's picture client reads them (absent: pictures off).
      case 'flipAck': {
        // Rule g: a flipCue not done ('missing': no layer flipped; 'unsupported') leaves its other layers to be
        // flipped again: forget them as flipped, so the next flip (or the base flip) carries them.
        const c = this.companionFlip;
        if (c && c.seq === m.seq) {
          this.companionFlip = undefined;
          if (m.outcome !== 'ok') {
            for (const l of c.layers) if (this.flips[l.layer]?.key === l.key) delete this.flips[l.layer];
            this.requestSync();
          }
        }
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
    // A job answered: far picture downloads waiting for live work look again (after this message is applied).
    if ((m.t === 'done' || m.t === 'error') && this.quietWake.size)
      queueMicrotask(() => {
        for (const w of [...this.quietWake]) w();
      });
    switch (m.t) {
      case 'done': {
        this.pictures?.onFallbackDone(m.key, m.gen, m.job);
        const role = this.inflightRole.get(m.key);
        this.inflight.delete(m.key);
        this.inflightRole.delete(m.key);
        this.assetInflight.delete(m.key);
        this.delivered.set(m.key, Date.now());
        if (m.unitsMade !== undefined) this.unitsMade = m.unitsMade;
        if (role === 'late' && m.rasterMs !== undefined && m.key.startsWith('sl|')) {
          this.redrawMs.delete(m.key);
          this.redrawMs.set(m.key, m.rasterMs);
          if (this.redrawMs.size > 64) this.redrawMs.delete(this.redrawMs.keys().next().value!);
        }
        if (m.unitCacheBytes !== undefined) this.unitCacheBytes = m.unitCacheBytes;
        if (m.frames) {
          if (m.frames.over > this.framesOver) {
            this.framesOverKey = m.key;
            this.framesOverManifest = this.state().resolved?.manifestId ?? '';
          }
          if (m.frames.over > this.framesOver)
            this.diagLog(
              `${m.key.slice(0, 60)}: a frame past its time budget was dropped (${m.frames.over} so far): the slide keeps the part it draws at once`,
            );
          this.framesOver = m.frames.over;
          this.framesMade = m.frames.made;
          this.frameWorkBytes = m.frames.workBytes;
        }
        if (m.unitsLeft) {
          // Shown (live, or a GO hurried its arm) with parts left to a late job: they come in late.
          if (role === 'live' && !this.lateParts.has(m.key)) {
            this.unitsLate++;
            this.diagLog(
              `${m.key.slice(0, 60)}: shown with ${m.unitsLeft} part(s) drawn late (its job ${Math.round(m.ms)} ms: wait ${Math.round(m.waitMs ?? 0)}, busy ${Math.round(m.busyMs ?? 0)}, draw ${Math.round(m.rasterMs ?? 0)})`,
            );
          }
          this.lateParts.add(m.key);
        } else this.lateParts.delete(m.key);
        // A refresh waiting for the GO's live job to be drawn, or for this re-draw (parts made while it ran), may
        // go now.
        if ((role === 'live' || role === 'late') && this.unitRefresh.size) this.requestSync();
        if (role === 'late') {
          this.lateDrawn.delete(m.key);
          this.lateDrawn.set(m.key, Date.now());
          if (this.lateDrawn.size > 8) this.lateDrawn.delete(this.lateDrawn.keys().next().value!);
        }
        if (m.lane) this.laneStats.add(m.lane, m.waitMs ?? 0, m.busyMs ?? 0, m.longestMs ?? 0);
        this.errors.delete(m.key);
        this.unavailable.delete(m.key);
        for (const f of m.fontFallbacks ?? []) {
          if (!this.fontFallbacks.has(f) && this.fontFallbacks.size < 20) {
            this.fontFallbacks.add(f);
            this.diagLog(`font "${f}" is not loaded: drawn in the fallback font`);
          }
        }
        // Only slide keys can be drawn again in place (`refresh`).
        if (m.fontFallbacks?.length && /^(sl|pv)\|/.test(m.key))
          this.fontFallbackKeys.set(m.key, m.fontFallbacks.slice(0, 20));
        else this.fontFallbackKeys.delete(m.key);
        {
          const line = this.perf.done(m);
          if (line) this.diagLog(line);
        }
        if (m.skippedImages)
          this.diagLog(`${m.key.slice(0, 60)}: ${m.skippedImages} image(s) over the cue budget`);
        if (m.missingImages?.length) {
          if (!this.missingImages.has(m.key))
            this.diagLog(
              `${m.key.slice(0, 60)}: drawn without ${m.missingImages.length} image(s) not cached yet`,
            );
          this.missingImages.set(m.key, m.missingImages.slice(0, 20));
          // The file may have arrived while the job ran: check now, not only after the next fill.
          void this.rearmMissing();
        } else if (this.missingImages.delete(m.key))
          this.diagLog(`${m.key.slice(0, 60)}: drawn again with its images`);
        return;
      }
      case 'error': {
        // B1 (O12): a picture's fallback draw failed (its generation and job echoed): the race counts and logs it.
        if (m.gen !== undefined && m.job !== undefined)
          this.pictures?.onFallbackFailed(m.key, m.gen, m.job, m.error);
        this.inflight.delete(m.key);
        this.inflightRole.delete(m.key);
        this.assetInflight.delete(m.key);
        if (m.cause !== 'missing') this.diagLog(`arm ${m.key.slice(0, 60)}: ${m.error}`);
        const unavailable = m.cause === 'unavailable' || m.cause === 'missing';
        this.armFailed(m.key, m.error, m.cause === 'missing' ? 'missing' : unavailable);
        if (m.hash && m.source === 'opfs')
          void this.dropCached(m.hash, `cached ${m.hash.slice(0, 8)} failed to decode`);
        if (!unavailable) setTimeout(() => this.requestSync(), ERROR_RETRY_MS + 50);
        return;
      }
      case 'warmed':
        if (m.key === this.warmRunning) {
          this.warmRunning = '';
          this.warmRunningSlide = '';
        }
        this.laneStats.add('bulk', m.waitMs, m.busyMs, m.longestMs);
        return;
      case 'unitsReady':
        // The slide's late parts are made (or, `keys`, drawn differently now): drawn again in place (with a fade
        // while on screen), coalesced. Its late job's last report (`ended`): nothing waits for it any more, the
        // parts it did not make (`left`) stay as drawn this showing; one that names nothing draws nothing again.
        if (!m.left) this.lateParts.delete(m.slideKey);
        if (m.left && !m.ended) this.lateLeft.set(m.slideKey, { left: m.left, at: Date.now() });
        else this.lateLeft.delete(m.slideKey);
        if (!this.has(m.slideKey)) return;
        if (m.keys.length) this.unitRefresh.add(m.slideKey);
        // Stopped with parts left because another slide's draw took the layer's live units, this slide on screen
        // all the same: drawn again, which makes them in a new late job (repair 4; at most LATE_RESTARTS a showing).
        else if (m.ended && m.stopped && m.left && this.livePlan?.slide.key === m.slideKey) {
          const n = this.lateRestarts.get(m.slideKey) ?? 0;
          if (n < LATE_RESTARTS) {
            this.lateRestarts.set(m.slideKey, n + 1);
            this.unitRefresh.add(m.slideKey);
          }
        }
        this.requestSync();
        return;
      case 'unitsWarmed':
        if (m.key !== this.warmUnitsSent) return;
        this.unitCacheBytes = m.unitCacheBytes;
        // The units the warm-up made are the worker's too: a count only a slide job's `done` carried stood still
        // after the last one (the warmed list grew, `unitsMade` did not).
        if (m.unitsMade !== undefined) this.unitsMade = m.unitsMade;
        if (m.units && m.ready >= m.units && !this.warmedCues.includes(m.cueIndex))
          this.warmedCues = [...this.warmedCues, m.cueIndex].slice(-64);
        if (m.stopped) {
          this.warmUnitsStopped = m.stopped;
          this.diagLog(
            m.stopped === 'full'
              ? `units warmed ahead for ${this.warmedCues.length} cue(s), stopped at two thirds of the unit cache`
              : `units warmed ahead for ${this.warmedCues.length} cue(s)`,
          );
        }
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
        this.diagLog(
          `fonts loaded: ${m.loaded}${m.failed.length ? `, failed: ${m.failed.join(', ')}` : ''}${m.ready?.length ? `; ready: ${m.ready.join(', ')}` : ''}`,
        );
        this.fontsFailed = m.failed.length > 0;
        if (m.ready?.length) this.fontsReady(m.ready);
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
        const port = this.assetPort;
        const answer = (stored: boolean) => {
          try {
            port?.postMessage({ t: 'wanted', n: m.n, hash: m.hash, stored } satisfies ToAsset);
          } catch {
            /* that channel is gone */
          }
        };
        const p = this.downloads.wait(m.hash);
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

  /**
   * Families became available in the asset worker (design/27 §10): they no longer count as fallbacks, and
   * slides the renderer holds that were drawn without them are drawn again in place.
   */
  private fontsReady(families: string[]): void {
    const ready = new Set(families);
    for (const f of ready) this.fontFallbacks.delete(f);
    const idle = this.state().mode !== 'live';
    let changed = false;
    for (const [key, missing] of this.fontFallbackKeys) {
      // A preview is drawn again for a font match only, and never during a service.
      const counts = (f: string) =>
        ready.has(f) && (!key.startsWith('pv|') || (idle && this.matchedFamilies.has(f)));
      if (!missing.some(counts)) continue;
      this.fontFallbackKeys.delete(key);
      if (!this.has(key)) continue;
      this.refreshKeys.add(key);
      changed = true;
    }
    // A face that loaded may have the characters no face had: those slides are drawn again too.
    for (const key of this.perf.fontsReady()) {
      if (!key.startsWith('sl|') || !this.has(key)) continue;
      this.refreshKeys.add(key);
      changed = true;
    }
    // A match that was removed, or replaced by the real font, drew without a fallback report: what an idle screen
    // holds (a preview) is drawn again. A service keeps what it has drawn: its next slides use the new face.
    let left = false;
    for (const f of ready) if (this.matchesLeft.delete(f)) left = true;
    if (left && idle)
      for (const key of new Set([...this.heldSet, ...this.delivered.keys()])) {
        if (!/^(sl|pv)\|/.test(key) || !this.has(key)) continue;
        this.refreshKeys.add(key);
        changed = true;
      }
    if (changed) this.requestSync();
  }

  private clockOffset(): number {
    return clock.now() - (performance.timeOrigin + performance.now());
  }

  private sendClock(): void {
    const off = this.clockOffset();
    if (Math.abs(off - this.clockOffsetSent) < 0.5) return;
    this.clockOffsetSent = off;
    this.postRender({ t: 'clock', offset: off });
    this.post({ t: 'clock', offset: clock.now() - Date.now() });
  }

  /** After a render rebuild, tell the host when the live content is held again (it removes the hold). */
  private checkCover(): void {
    if (!this.awaitingCover) return;
    const live = this.livePlan;
    let ok = !!live;
    if (live)
      for (const name of PLAN_LAYERS) {
        const key = this.shown(live[name].key);
        const h = this.held[LAYER_INDEX[name]];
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
    for (const p of [this.livePlan, this.armedPlan]) {
      if (!p) continue;
      for (const name of PLAN_LAYERS) keys.push((p[name] as LayerPlan<unknown>).key);
    }
    return keys;
  }

  /** Accumulated render counters (across render-worker generations). */
  private renderTel(): RenderTelemetry {
    return {
      ...this.tel,
      presented: this.telBase.presented + this.tel.presented,
      missed: this.telBase.missed + this.tel.missed,
      lateFlips: this.telBase.lateFlips + this.tel.lateFlips,
      longTasks: this.telBase.longTasks + this.tel.longTasks,
      gpuLost: this.telBase.gpuLost + this.tel.gpuLost,
    };
  }

  buildHealth(): OutputHealth {
    const state = this.state();
    const errMap = new Map<string, string>();
    for (const [k, v] of this.errors) errMap.set(k, v.error);
    for (const [k, v] of this.quarantine) errMap.set(k, `quarantined: ${v}`);
    const arm = armStatus(this.armRequired(), this.heldSet, errMap);
    const host = this.host;
    const hs = new Map((host?.slots ?? []).map((s) => [s.id, s]));
    for (const s of host?.slots ?? []) this.dropped.sample(`slot${s.id}`, s.srcId, s.dropped);
    const md = this.livePlan?.media.desc;
    const mdSlot = md?.kind === 'video' ? this.mdPair.find(md.key) : undefined;
    const au = this.livePlan?.audio.desc;
    const auSlot = au ? this.auPair.find(au.key) : undefined;
    const pos = hs.get((mdSlot ?? (this.config?.output.audioMaster ? auSlot : undefined))?.id ?? -1);
    const errors: string[] = [];
    if (this.fatal) errors.push(this.fatal);
    else if (this.pictureDue && this.renderTel().presented === 0)
      errors.push('This screen shows nothing yet.');
    for (const s of host?.slots ?? []) if (s.key && s.error) errors.push(s.error);
    if (this.quarantine.size)
      errors.push(
        `${count(this.quarantine.size, 'part')} couldn’t be drawn and ${this.quarantine.size === 1 ? 'is' : 'are'} left out`,
      );
    if (this.missingImages.size)
      errors.push(
        `${count(this.missingImages.size, 'slide')} ${this.missingImages.size === 1 ? 'is' : 'are'} shown without an image that isn’t ready yet`,
      );
    errors.push(...this.cacheErrors());
    if (host?.reloadRefused) errors.push(host.reloadRefused);
    const master = !!this.config?.output.audioMaster;
    const h = buildHealth({
      render: this.renderTel(),
      mainLongTasks: host?.longTasks ?? 0,
      live: state.live,
      armed: state.armed,
      arm,
      cache: this.cacheProgress,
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
      quarantined: this.quarantine.size
        ? {
            count: this.quarantine.size,
            items: [...this.quarantine.keys()].slice(0, 20).map((k) => k.slice(0, 300)),
          }
        : undefined,
      fontFallbacks: this.fontFallbacks.size ? [...this.fontFallbacks].slice(0, 20) : undefined,
      cacheRepairs: this.cacheRepairs || undefined,
      busTransport: this.link.fallback?.transport,
      unitsMade: this.unitsMade || undefined,
      unitsLate: this.unitsLate || undefined,
      unitCacheBytes: this.unitCacheBytes || undefined,
      ...(this.framesOverNotice && this.framesOver
        ? {
            framesOver: this.framesOver,
            ...(this.framesOverCueNow() >= 0 ? { framesOverCue: this.framesOverCueNow() } : {}),
          }
        : {}),
    };
    return out;
  }

  /** W46: the live cue while its slide is the one whose job dropped the last frame past its budget, else -1. */
  private framesOverCueNow(): number {
    const live = this.state().live;
    return this.framesOverKey && this.livePlan?.slide.key === this.framesOverKey && live != null ? live : -1;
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

  /**
   * While live, a renderer that presented nothing for 3 s while the page is being painted is stuck: the
   * first time its worker is restarted (the hold covers the rebuild); a second time within two minutes
   * the window reloads (crash-only restart). A render worker that stopped posting its telemetry is dead or
   * blocked, its supervisor's to restart: the check waits for that restart and acts only once it is overdue.
   */
  private checkRenderer(): void {
    const now = Date.now();
    const gap = this.renderCheckAt < 0 ? 0 : now - this.renderCheckAt;
    this.renderCheckAt = now;
    if (gap > RENDER_CHECK_GAP_MS) {
      this.presentedSeen.at = now;
      this.renderResumedAt = now;
      return;
    }
    const presented = this.tel.presented;
    if (presented !== this.presentedSeen.count) {
      this.presentedSeen.count = presented;
      this.presentedSeen.at = now;
      return;
    }
    const host = this.host;
    if (!host || !host.visible || this.state().mode !== 'live') {
      this.presentedSeen.at = now;
      return;
    }
    const painting = now - this.presentedSeen.rafAt < 1500;
    if (this.rebuildingSince && now - this.rebuildingSince < REBUILD_MAX_MS) {
      this.presentedSeen.at = now;
      return;
    }
    // A page that does not paint gives the renderer no frame to present: nothing is judged, and the count starts
    // again when it paints (Answers13: a renderer restarted at the first painted tick after a pause).
    if (!painting) {
      this.presentedSeen.at = now;
      return;
    }
    if (now - this.renderStartedAt < RENDER_GRACE_MS || this.compositor === 'none') return;
    if (now - this.presentedSeen.at < NO_FRAME_MS) return;
    // A worker that stopped talking died or is blocked: its supervisor restarts it RENDER_DEAD_AFTER_MS after
    // its last heartbeat, about when this check would. A restart from here raced that one and counted a crash
    // as a stall, so a second crash within STALL_RELOAD_WINDOW_MS reloaded the window (chaos-output e2e under
    // load). Wait for the supervisor; act only once its restart is overdue.
    const silent = now - Math.max(this.renderTelAt, this.renderResumedAt);
    if (silent >= RENDER_SILENT_MS && silent < RENDER_RESTART_DUE_MS) return;
    this.presentedSeen.at = now;
    this.stallRestarts = this.stallRestarts.filter((t) => now - t < STALL_RELOAD_WINDOW_MS);
    if (this.stallRestarts.length) {
      this.diagLog('renderer stalled again: reloading the window');
      // A refused reload (budget spent) restarts the render worker instead (review 2026-11-04 item 9).
      this.post({ t: 'reload', reason: 'no frame presented for 3 s while live (twice)', fallback: 'render' });
      return;
    }
    this.stallRestarts.push(now);
    this.diagLog('no frame presented for 3 s while live: restarting the render worker');
    this.post({ t: 'restartWorker', name: 'render', reason: 'no frame presented for 3 s while live' });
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
      frameMs: this.tel.frameMs,
      frames: this.frames,
      // The slide cue on screen and the hub time of the frame that first drew it (e2e flip skew).
      slideFlip: { cue: this.tel.slideCue ?? -1, at: this.tel.slideFlipAt ?? 0 },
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
      slideCue: this.livePlan?.slideCue ?? -1,
      keys: {
        live: this.livePlan ? Object.fromEntries(PLAN_LAYERS.map((n) => [n, this.livePlan![n].key])) : {},
        armed: this.armedPlan ? Object.fromEntries(PLAN_LAYERS.map((n) => [n, this.armedPlan![n].key])) : {},
        props: this.propsKey,
      },
      held: this.held,
      inflight: [...this.inflight],
      warm: { sent: this.warmSent, running: this.warmRunning },
      units: {
        made: this.unitsMade,
        late: this.unitsLate,
        cacheBytes: this.unitCacheBytes,
        framesMade: this.framesMade,
        framesOver: this.framesOver,
        frameWorkBytes: this.frameWorkBytes,
        warmed: [...this.warmedCues],
        warmStopped: this.warmUnitsStopped,
        lateParts: [...this.lateParts],
        refresh: [...this.unitRefresh],
        remake: [...this.remake],
        lateDrawn: Object.fromEntries(this.lateDrawn),
        redrawMs: Object.fromEntries(this.redrawMs),
      },
      drawing: this.drawingSwitches,
      errors: Object.fromEntries([...this.errors].map(([k, v]) => [k, v.error])),
      quarantined: [...this.quarantine.keys()],
      missingImages: Object.fromEntries(this.missingImages),
      scenes: Object.fromEntries(this.sceneVideo),
      motion: this.host?.motion,
      cache: this.cacheProgress,
      cacheRepairs: this.cacheRepairs,
      recentManifests: this.recentManifests.map((r) => ({ at: r.at, files: r.files.length })),
      preview: this.preview
        ? { presentation: this.preview.presentation.id, slideId: this.preview.slideId }
        : null,
      compositor: this.compositor,
      bus: this.link.bus,
      transport: this.link.fallback?.transport,
      gens: this.gens,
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
      cache: `${h.cache.ready}/${h.cache.total}${this.cacheRepairs ? ` (${this.cacheRepairs} repaired)` : ''}`,
      live: s.live,
      armed: `${s.armed ?? '-'} ${h.armedOk ? 'ok' : h.armError ? `error: ${h.armError}` : 'pending'}`,
      quarantined: this.quarantine.size
        ? [...this.quarantine.keys()].map((k) => k.slice(0, 40)).join(', ')
        : '-',
      fonts: this.fontFallbacks.size ? `fallback for ${[...this.fontFallbacks].join(', ')}` : 'ok',
      ...perfDiagnostics(h),
      rasterLanes: this.laneStats.line(),
      units: `${this.unitsMade} made, ${this.unitsLate} slide(s) with late parts, cache ${Math.round(this.unitCacheBytes / 1e6)} MB${this.framesOver ? `, ${this.framesOver} frame(s) over their time` : ''}${this.warmedCues.length ? `, ${this.warmedCues.length} cue(s) warmed` : ''}${this.drawingSwitches ? `; ${this.drawingSwitches}` : ''}`,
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

/** "1 file", "3 files". */
function count(n: number, thing: string): string {
  return `${n} ${thing}${n === 1 ? '' : 's'}`;
}

/** A short hash of a string (FNV-1a, 32 bits), for a key. */
function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** B2: a digest of a stored slide's live objects, once per stored slide object and live set (live-state replaces a changed slide). */
const liveDigests = new WeakMap<Slide, { live: string; digest: string }>();
function liveDigest(stored: Slide, live: readonly string[]): string {
  const ids = live.join('\u0000');
  const hit = liveDigests.get(stored);
  if (hit && hit.live === ids) return hit.digest;
  const set = new Set(live);
  const objects = (Array.isArray(stored?.objects) ? stored.objects : []).filter((o) => set.has(o?.id));
  const digest = sha256Text(canonicalJson({ live, objects })).slice(0, 32);
  liveDigests.set(stored, { live: ids, digest });
  return digest;
}

/** The slot and load generation a slide's scene was drawn for. */
function sceneSig(v: { slot: number; gen: number }): string {
  return `${v.slot}|${v.gen}`;
}

/**
 * An in-slide clip with "Hide while not playing" (`showWhenStopped: false`) shows no frame while the
 * reducer's state is not 'playing' (design/27 §8 "Output"); its slide's base has no poster either.
 */
function hiddenWhileStopped(md: MediaDesc): boolean {
  return md.inSlide?.showWhenStopped === false && md.state !== 'playing';
}
