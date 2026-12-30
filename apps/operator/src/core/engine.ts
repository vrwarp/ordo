import { fromFollower, wireEndpoint } from '@ordo/client/peerBus.ts';
import { CacheApiStore, fillCache, type JsonStore } from '@ordo/cache';
import {
  ErrorBudget,
  FallbackHost,
  demoHubMode,
  demoWithoutHub,
  fileUrl,
  HubConnection,
  portEndpoint,
  api,
  setApiApp,
  setApiPerson,
  setApiRoom,
  type ClientMessageBody,
} from '@ordo/client';
import { joinSaved, loadCopy, saveCopy, slimState } from '@ordo/client/savedLive.ts';
import {
  type ItemBand,
  type Cue,
  formatBytes,
  GOLIVE_ENDED_REASON,
  liveFixesOf,
  type LiveCommand,
  type LiveEvent,
  type LiveState,
  localDigest,
  type ManifestFile,
  newId,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
  resolvePlaylist,
  type Take,
  withMusic,
  type TimerSpec,
  LOOP_DEFAULT_MS,
} from '@ordo/domain';
import {
  actionToEvent,
  checkInvariants,
  initialState,
  isLiveEventShape,
  isLiveStateShape,
  reduce,
  settleTextEdits,
} from '@ordo/live-state';
import {
  BYE_ACCESS,
  LIVE_PREPARE_PATH,
  type LibrarySnapshot,
  type LivePrepareRes,
  type OutputHealthEntry,
  ROUTES,
  type Settings,
  type RoomLive,
} from '@ordo/protocol';
import { type Action, renderKeyPixels, renderStripPixels } from '@ordo/surfaces';
import { CORE_BUDGETS } from '../lib/budgets.ts';
import { DoublePressGuard } from '../lib/confirm.ts';
import { SharedDownloads } from '../lib/downloads.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { itemTitle } from '../lib/playlistItems.ts';
import {
  GO_LIVE_LOST_MS,
  type Authority,
  type Began,
  type EndedHere,
  LiveCore,
  type LiveNotice,
  type PendingCommand,
  type Taken,
} from '../lib/liveCore.ts';
import { personHeader } from '../lib/personHeader.ts';
import { SHOW_PLAYLIST_PREFIX } from '../lib/show.ts';
import { SearchIndex } from '../lib/search.ts';
import { commandLabel } from './commandLabel.ts';
import { DualEndpoint } from './dualEndpoint.ts';
import { applyLibOp, diffLibrary, LibraryStore } from './libraryStore.ts';
import { Readiness, type Ready, sessionsToCome } from './ready.ts';
import { sendWaiting } from './sendHome.ts';
import { getFile, KeptDeckFiles, type KeptDecks } from './keptDecks.ts';
import { fileNames, localPlaylist, localResolveCaps, ownCacheFiles, showFiles } from './localResolve.ts';
import {
  COPY_SCOPE,
  CORE_KEY,
  inRoom,
  LEGACY_LIVE_KEY,
  LIB_KEY,
  KEPT_DECKS_KEY,
  OFFLINE_KEY,
  READY_KEY,
  scoped,
  SHOW_DECK_KEY,
  SHOW_STATE_KEY,
  WAITING_KEY,
} from './storeKeys.ts';
import {
  addedFixes,
  addedSave,
  forPage,
  isSave,
  listOf,
  oldFixes,
  openSave,
  type SavedHere,
  type RecordChange,
  type Waiting,
  WaitingList,
  withWaiting,
} from './waiting.ts';
import type {
  CallName,
  CoreStats,
  CoreToMain,
  GoLivePrepare,
  LiveSlice,
  MainToCore,
  SearchHit,
  Source,
  ViewModelMsg,
  OfflineCheck,
  OfflineEntry,
  LibOp,
  WeekendAnswer,
  StageTimerCall,
} from './protocol.ts';

/** GO lead: two frames at 60 Hz. */
export const GO_LEAD_MS = 33;
/** While a service is live, a Go live still being prepared after this offers the saved copy (W41). */
export const SAVED_COPY_OFFER_MS = 5000;
/** A prepare the hub still reports after this is not waited for: the goLive is sent (the hub prepares it). */
/** An iPad's name on the bus: never an output's id. */
const PEER = '~';
const PREPARE_GIVE_UP_MS = 45_000;
/** At most one prepare question this often. */
const PREPARE_POLL_MIN_MS = 150;

/** How long ago a copy was saved, as W41's button says it ("3 days ago"; librarylink.ts `ago` on the hub). */
export function savedCopyAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export { CORE_KEY };
/** A window whose bus has been silent this long is offered a fresh port. */
export const REOFFER_MS = 10_000;
/**
 * While the hub refuses the session and this core is the authority, a proven window that has said nothing
 * on the bus for this long has left it for the hub (a restarted hub whose state equalled the window's, so
 * the window followed it; design/17) and shows the hub's older state: it is re-introduced to the bus. A
 * window on the bus reports health every second. A safety net: a window that heard `hubRefused` does not
 * leave for such a hub (only one that followed it before the refusal, re-introduced at once, or a build
 * that does not know the flag).
 */
export const RECALL_MS = 3000;
const STALL_WINDOW_MS = 60_000;
/** What was asked to go on the screens at once (`Take.aside`) is not shown when it comes later than this. */
const TAKE_SHOW_MS = 15_000;
const WAITS_WHILE_HELD: ReadonlySet<string> = new Set([
  'item.skip',
  'item.arrange',
  'item.band',
  'item.hideSlides',
  'slide.editText',
]);
const PROCESSED_MAX = 300;
/** How often the hub hears again of a service it has no part in; after ten minutes without a word it is forgotten. */
const TELL_ALONE_MS = 60_000;
/** What waits for the hub and did not get there is sent again. */
const SEND_AGAIN_MS = 15_000;
/** A restarted core resumes the fallback authority at once only if it held it this recently. */
const RESUME_AUTHORITY_MS = 2 * 60_000;
/**
 * A service this PC started without the hub is resumed after a restart for at most a service day (the
 * output windows keep their hold as long); older, the hub is followed and nothing starts unasked.
 */
const RESUME_HELD_MS = 8 * 60 * 60 * 1000;

export type CoreSnapshot = {
  /** Hub mode: the confirmed hub state; fallback: the operator's own authoritative state. */
  state: LiveState;
  authority: Authority;
  pending: PendingCommand[];
  /** Ids of actions already applied and persisted (re-sent actions are acknowledged, not re-applied). */
  aids: string[];
  at: number;
  /** A service this PC started without the hub (resumed as the authority whatever its age). */
  held?: boolean;
  /** A held service the hub has an older copy of: its playlist (`LiveCore.staleOnHub`, design/27 §3.4). */
  staleOnHub?: string;
  /** Held by choice (`LiveCore.alone`). */
  alone?: boolean;
  /** The hub's id of the service of `state`, the one this computer went on with, and what it changed (`LiveCore`). */
  service?: string;
  taken?: Taken;
  began?: Began;
  /**
   * The id of the resolved copy of the service the hub gave this core (live-by-ref): `state` is then written
   * without its copy and cue list (`slimState`), which are saved once, in pieces, under scope `operate`
   * (`saveCopy`); the load joins them. Absent: `state` is whole (a service held without the hub, a fallback
   * authority, a snapshot written before this).
   */
  copy?: string;
};

/** The copy is saved this long after a change names it, in a task of its own (never on the persist path). */
const COPY_SAVE_AFTER_MS = 1000;

type Post = (m: CoreToMain, transfer?: Transferable[]) => void;

/**
 * The operator's core (design/25): everything that is not DOM. Runs in the core worker; the main thread
 * renders the view model it posts and forwards actions. Nothing here touches window or document.
 */
export class CoreEngine {
  role: 'operate' | 'edit' = 'operate';
  private scope?: string;
  private decks = false;
  private guest = false;
  /** Without "Keep me signed in" the library stays in memory only (design/34 §3.3). */
  private keep = true;
  private opensToRun = false;
  generation = 0;
  hub!: HubConnection;
  readonly fallback = new FallbackHost();
  files = new CacheApiStore('ordo-files');
  core!: LiveCore;
  readonly lib: LibraryStore;
  readonly waiting: WaitingList;
  private readiness?: Readiness;
  private keptDecks?: KeptDeckFiles;
  readonly search = new SearchIndex();
  readonly budgets = new ErrorBudget(CORE_BUDGETS);
  private commands = new Map<string, LiveCommand>();
  private clearGuard = new DoublePressGuard(2000);
  private clearTimer?: ReturnType<typeof setTimeout>;
  private endpoints = new Map<string, DualEndpoint>();
  private health: Record<string, OutputHealthEntry> = {};
  private hubUnsaved: number | null = null;
  private roomsLive?: RoomLive[];
  private room?: string;
  private launched = false;
  /** The hub has sent a live state since this core started. */
  private stateKnown = false;
  private lastConnected = new Map<string, boolean>();
  private everConnected = false;
  private ownCache: LiveSlice['ownCache'] = { ready: 0, total: 0, failed: 0 };
  /** Playlists downloaded for offline use (persisted) and the download in progress. */
  private offline: Record<string, OfflineEntry> = {};
  private offlineAbort?: { playlistId: string; ac: AbortController };
  private offlinePosted = '';
  /** The Go live being prepared on the hub (design/29 M8); a newer Go live or End service replaces it. */
  private goLivePrep?: { playlistId: string; token: number; since: number; title: string; saved: boolean };
  private goLiveToken = 0;
  private fillingManifest?: string;
  private fillAbort?: AbortController;
  /** The own-cache downloads in flight, shared across fills (a manifest change does not restart them). */
  private readonly downloads = new SharedDownloads<Blob>();
  /** When each window was last re-introduced to the bus by the stale-hub recall (throttle). */
  private readonly recalled = new Map<string, number>();
  private processed: string[] = [];
  private processedSet = new Set<string>();
  private started = false;
  private persistQueued?: Promise<void>;
  private persistFailures = 0;
  private lastTick = Date.now();
  private stallMax = 0;
  private stallMaxAt = 0;
  private stallLogged = false;
  private mainHidden = false;
  private libReady = false;
  private lastChecked?: LiveState;
  private lastCheckedOk = true;
  private invariantFailures: number[] = [];
  /** Windows whose `fallback ready` was logged in hub mode (logged once each). */
  private readyLogged = new Set<string>();
  /** The last core snapshot that passed the invariants (the only kind ever persisted; review item 17). */
  private lastGood?: CoreSnapshot;
  private brokenLogged = false;
  /** The hub refused the credentials (expired session): not a hub loss (review item 5). */
  private hubRefused?: 'unauthorized' | 'forbidden';
  /** Ask the supervisor for a clean restart (set by the worker entry). */
  onFatal?: (reason: string) => void;
  private timers: ReturnType<typeof setInterval>[] = [];
  // view-model bookkeeping
  private vmQueued = false;
  private posted: {
    live?: string;
    resolved?: unknown;
    resolvedRev: number;
    cues?: unknown;
    cuesRev: number;
    health?: Record<string, OutputHealthEntry>;
    hubUnsaved?: number | null;
    rooms?: RoomLive[];
    waiting?: readonly Waiting[];
    ready?: Ready;
    kept?: KeptDecks;
    budgets?: string;
    stats?: string;
    lib?: LibraryData;
    libRev: number;
  } = { resolvedRev: 0, cuesRev: 0, libRev: -1 };

  /** The copy of the service saved on this PC (or loaded from it) and the save wanted next (see `slim`). */
  private copySavedId?: string;
  private copyWanted?: { id: string; resolved: ResolvedPlaylist; cues: Cue[] };
  private copyCtl?: AbortController;
  /** The id whose save is under way: a GO that names it again must not restart (abort) it. */
  private copySavingId?: string;

  private post: Post;
  private store!: JsonStore;
  private makeStore?: (name: string) => JsonStore;
  private now: () => number;
  constructor(
    post: Post,
    store: JsonStore | ((name: string) => JsonStore),
    now: () => number = () => Date.now(),
  ) {
    this.post = post;
    if (typeof store === 'function') this.makeStore = store;
    else this.store = store;
    this.now = now;
    this.lib = new LibraryStore({
      fetchSnapshot: () => api<LibrarySnapshot>(ROUTES.snapshot),
      fetchSettings: () => api<Settings>(ROUTES.settings),
      cacheGet: () => this.store.get<LibraryData>(this.key(LIB_KEY)),
      keepsTokens: () => this.opensToRun,
      cacheSet: async (d) => {
        if (this.keep || this.runsLive()) await this.store.set(this.key(LIB_KEY), d);
      },
      onChange: () => this.scheduleVm(),
    });
    // `init` chooses the store: a guest has one of their own.
    const kept = {
      get: <T>(k: string) => this.store.get<T>(k),
      set: (k: string, v: unknown) => this.store.set(k, v),
      delete: (k: string) => this.store.delete(k),
    };
    this.waiting = new WaitingList(kept, WAITING_KEY, () => this.onWaiting(), now);
    this.fallback.getFile = async (hash) => (await this.files.get(hash).catch(() => undefined)) ?? undefined;
    this.fallback.on('health', ({ outputId, health }) => {
      if (this.core?.authority !== 'fallback' || outputId.startsWith(PEER)) return;
      const prev = this.health[outputId];
      this.health = {
        ...this.health,
        [outputId]: {
          ...health,
          outputId,
          connected: true,
          lastSeen: this.now(),
          name: prev?.name ?? this.lib.settings.outputs.find((o) => o.id === outputId)?.name,
        },
      };
      this.scheduleVm();
    });
    this.fallback.on('event', ({ outputId, event }) => this.core?.externalEvent(event, outputId));
    this.fallback.on('ready', ({ outputId, appliedSeq }) => {
      // In hub mode a window answers every port offer with `fallback.ready`: log the first per window and
      // every one while the operator is the authority, not each re-introduction (review item 16).
      if (!this.fallback.active && this.readyLogged.has(outputId)) return;
      this.readyLogged.add(outputId);
      this.log(
        'info',
        `fallback ready ${outputId} @${appliedSeq} via ${this.endpoints.get(outputId)?.active()}`,
      );
    });
  }

  // ------------------------------------------------------------------ lifecycle

  async init(m: Extract<MainToCore, { t: 'init' }>): Promise<void> {
    // The demo's hub mode (packages/client demo.ts) decides below whether this core waits for a hub at all.
    await demoHubMode();
    if (this.started) return;
    this.started = true;
    this.role = m.role;
    this.generation = m.generation;
    this.guest = !!m.guest;
    this.scope = m.scope;
    this.decks = m.app === 'decks';
    this.keep = m.keep ?? true;
    this.opensToRun = !!m.opensToRun;
    if (this.makeStore) this.store = this.makeStore(this.guest ? 'ordo-guest-core' : 'ordo-operator');
    if (this.guest) this.files = new CacheApiStore('ordo-guest-files');
    setApiApp(m.app);
    this.room = m.room;
    this.launched = m.launched;
    setApiRoom(m.room);
    // In Decks each person has a copy of their own: the hub answers this core only while they are the one signed in,
    // whatever other tabs of this browser do with its cookie (design/34 §6).
    const person = this.guest ? undefined : personHeader(m.app, m.scope);
    setApiPerson(person);
    this.hub = new HubConnection({ role: m.role, appVersion: m.appVersion, app: m.app, person });
    // The library copy loads alongside; the UI gets its first library post once it settled.
    void withTimeout(this.lib.loadCached(), 1500).finally(() => {
      // Kept at an earlier sign-in, and not asked for at this one. Booth waits until it knows that no service runs.
      if (!this.keep && this.role === 'edit') this.dropLibrary();
      this.libReady = true;
      this.scheduleVm();
    });
    let snap: CoreSnapshot | undefined;
    if (this.role === 'operate') {
      [snap] = await Promise.all([this.loadSnapshot(), withTimeout(this.waiting.load(), 1500)]);
    }
    for (const id of snap?.aids ?? []) this.remember(id);
    const seed = snap?.state.mode === 'live' ? snap.state : undefined;
    const show = this.role === 'edit' ? await this.loadShow() : undefined;
    this.core = new LiveCore(
      {
        sendHub: (msg) => this.hub.send(msg as ClientMessageBody),
        fallback: this.fallback,
        setClockFallback: (on) => {
          this.hub.clock.fallback = on;
        },
        newId,
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
        onChange: () => this.onCoreChange(),
        onNotice: (n) => this.notice(n),
        resolveLocal: (playlistId, given) => this.resolveLocal(playlistId, given),
        mayTakeOver: () => this.screensHere(),
        // A show in Decks plays in a window of its own, which is none of the church's screens.
        audioMaster: () =>
          this.role === 'edit'
            ? undefined
            : this.lib.settings.outputs.find((o) => o.audioMaster && o.kind !== 'stage')?.id,
        now: this.now,
        onEnded: (e) => this.onEndedHere(e),
        onEndedThere: (service) =>
          void this.waiting.update((l) =>
            l.map((w) =>
              w.kind === 'ended' && w.service === service ? { ...w, state: 'confirmed', at: this.now() } : w,
            ),
          ),
      },
      seed ?? show,
    );
    if (seed && snap) {
      this.core.service = snap.service;
      this.core.taken = snap.taken;
      if (snap.began) this.core.began = snap.began;
    }
    if (this.role === 'operate') this.startReadiness();
    if (this.decks && !this.guest) this.startKeptDecks();
    void withTimeout(this.store.get<Record<string, OfflineEntry>>(inRoom(OFFLINE_KEY, this.room)), 1500)
      .then((o) => {
        if (o && typeof o === 'object') {
          for (const [k, v] of Object.entries(o))
            if (v && typeof v === 'object' && v.state !== 'downloading') this.offline[k] = v;
          this.scheduleVm();
        }
      })
      .catch(() => undefined);
    if (show) {
      this.log('warn', 'core restarted during a show: resuming it');
      this.core.resumeShow();
    } else if (demoWithoutHub() && this.role === 'operate') {
      // Booth runs its services itself; Decks leaves the core free for a show (startShow).
      this.core.activateFallback({ hold: true, quiet: true });
    } else if (seed && snap?.held && this.now() - snap.at < RESUME_HELD_MS) {
      // A service this PC started without the hub: the hub never had it, so take it back.
      this.log('warn', 'core restarted during a service started from this computer: resuming it');
      this.core.resumeHeld(snap.staleOnHub, snap.alone);
    } else if (seed && snap?.held) {
      this.log(
        'warn',
        'a service started from this computer was left running too long ago: following the hub',
      );
      this.leftRunning = snap;
    } else if (seed && snap?.authority === 'fallback' && this.now() - snap.at < RESUME_AUTHORITY_MS) {
      // We were the authority when the previous core died: take it back at once (no second grace).
      this.log(
        'warn',
        'core restarted while running the service from this computer: resuming as the authority',
      );
      this.core.activateFallback();
    } else if (snap?.pending.length) {
      this.core.restorePending(snap.pending);
      this.log('info', `core restored ${snap.pending.length} unconfirmed command(s)`);
    }
    if (this.role === 'operate') this.core.endedBefore(this.endedWaiting());
    if (!this.guest) {
      this.wireHub();
      this.hub.start();
      void this.lib.load();
    }
    this.timers.push(
      setInterval(() => this.watch(), 250),
      setInterval(() => this.watchBus(), 2000),
      setInterval(() => this.tellAlone(true), TELL_ALONE_MS),
    );
    this.scheduleVm();
    this.post({ t: 'ready', generation: this.generation });
  }

  dispose(): void {
    this.goLiveToken++;
    clearTimeout(this.sendAgain);
    for (const t of this.timers) clearInterval(t);
    this.fillAbort?.abort();
    this.downloads.abortAll();
    this.hub?.stop();
    this.core?.dispose();
    this.fallback.dispose();
    this.waiting.dispose();
    this.readiness?.dispose();
    this.keptDecks?.dispose();
  }

  /**
   * Whether this computer goes on with the service when the hub is gone (design/39 §8): not when the room's screens are
   * open and none of them from here. Without a screen anywhere there is nobody else to do it.
   */
  private screensHere(): boolean {
    if (this.launched || [...this.endpoints.values()].some((d) => d.lastRx() > 0)) return true;
    return !Object.values(this.health).some((e) => e.connected);
  }

  private key(k: string): string {
    return inRoom(scoped(k, this.scope), this.room);
  }

  private async loadSnapshot(): Promise<CoreSnapshot | undefined> {
    try {
      // Validated at entry (design/25): a corrupt record is ignored and the hub state is used instead.
      const s = await withTimeout(this.store.get<CoreSnapshot>(inRoom(CORE_KEY, this.room)), 1500);
      let noCopy = false;
      if (s && typeof s.copy === 'string') {
        // A snapshot that names a copy joins it first; an incomplete copy fails validation like a corrupt record.
        const copy = await withTimeout(loadCopy(this.store, inRoom(COPY_SCOPE, this.room)), 5000);
        if (copy && copy.id === s.copy) {
          s.state = joinSaved(s.state as never, copy);
          this.hub.copies.seed(copy.id, copy.resolved);
          this.copySavedId = copy.id;
        } else {
          // The GO that named the copy was seconds old: its pieces were not saved yet (they follow a second after
          // it). The state cannot be joined and is dropped, the hub gives it again; the commands the hub had not
          // confirmed and the ids of the actions already processed are this core's own and are kept.
          s.state = undefined as never;
          noCopy = true;
        }
      }
      if (s && isLiveStateShape(s.state) && checkInvariants(s.state).length === 0)
        return {
          state: s.state,
          authority: s.authority === 'fallback' ? 'fallback' : 'hub',
          pending: Array.isArray(s.pending) ? s.pending.filter((p) => p && isLiveEventShape(p.event)) : [],
          aids: Array.isArray(s.aids) ? s.aids.filter((a) => typeof a === 'string') : [],
          at: Number(s.at) || 0,
          held: s.held === true && s.authority === 'fallback',
          ...(typeof s.staleOnHub === 'string' ? { staleOnHub: s.staleOnHub.slice(0, 200) } : {}),
          ...(s.alone === true ? { alone: true } : {}),
          ...(typeof s.service === 'string' ? { service: s.service } : {}),
          ...(isTaken(s.taken) ? { taken: s.taken } : {}),
          ...(s.began && typeof s.began.was === 'object' ? { began: s.began } : {}),
        };
      if (s && noCopy) {
        this.log(
          'warn',
          'the saved service copy is not complete; following the hub, keeping the unconfirmed commands',
        );
        return {
          state: initialState(),
          authority: 'hub',
          pending: Array.isArray(s.pending) ? s.pending.filter((p) => p && isLiveEventShape(p.event)) : [],
          aids: Array.isArray(s.aids) ? s.aids.filter((a) => typeof a === 'string') : [],
          at: Number(s.at) || 0,
        };
      }
      if (s) this.log('warn', 'stored core state failed validation; starting from the hub');
      if (this.room) return undefined;
      const legacy = await withTimeout(this.store.get<LiveState>(LEGACY_LIVE_KEY), 1000);
      if (isLiveStateShape(legacy)) return { state: legacy, authority: 'hub', pending: [], aids: [], at: 0 };
    } catch {
      /* IndexedDB unavailable: start from the hub */
    }
    return undefined;
  }

  private wireHub(): void {
    const h = this.hub;
    h.on('status', ({ connected }) => {
      this.log(connected ? 'info' : 'warn', connected ? 'hub connected' : 'hub disconnected');
      if (!connected && this.everConnected) this.recordBudget('socket', 'hub socket dropped');
      this.everConnected ||= connected;
      // What a hub that is gone last said about its disk is no longer news; it says it again when it is back.
      if (!connected) this.hubUnsaved = null;
      this.core.onStatus(connected);
      this.scheduleVm();
    });
    h.on('lost', ({ sincePongMs }) => {
      this.log(
        'warn',
        `hub liveness failed: no pong for ${Math.round(sincePongMs / 100) / 10} s; socket dropped`,
      );
      this.core.onSilent();
    });
    h.on('welcome', (w) => {
      if (this.hubRefused) {
        this.hubRefused = undefined;
        this.log('info', 'hub accepted the operator again');
      }
      this.core.setHubRefused(false);
      // The hub can be handed the service again: windows on the bus may take its state once it has caught up.
      this.fallback.setHubRefused(false);
      this.core.onWelcome();
      this.post({ t: 'hub', e: 'welcome', appVersion: w.appVersion });
      // Deltas may have been missed while away.
      void Promise.resolve(this.lib.load()).finally(() => {
        this.readiness?.again();
        this.keptDecks?.lookSoon();
      });
      this.told = undefined;
      this.tellAlone();
      // A service that went live while the hub was away still needs its files on this PC.
      this.afterChange();
    });
    h.on('state', (m) => {
      this.stateKnown = true;
      this.core.onState(m.state, m.service);
      this.endLeftRunning();
      void this.sendHome();
    });
    h.on('delta', (m) => this.core.onDelta(m));
    h.on('ack', (m) => {
      if (m.id === 'adopt') {
        this.log(
          m.rejected ? 'warn' : 'info',
          m.rejected ? `hub refused adoption: ${m.rejected}` : `hub adopted state @${m.seq}`,
        );
        this.core.onAck(m);
        return;
      }
      const cmd = this.commands.get(m.id);
      this.core.onAck(m, cmd);
      this.commands.delete(m.id);
    });
    h.on('ended', (m) => this.core.onEnded(m.service, m.result));
    h.on('library', (m) => this.lib.applyDelta(m));
    h.on('health', (m) => {
      // The hub says with its health whether it could save the live state (ADR 0019).
      this.hubUnsaved = m.hub?.unsaved?.since ?? null;
      if (this.core.authority === 'fallback') return;
      this.health = m.outputs;
      for (const [id, e] of Object.entries(m.outputs)) {
        const was = this.lastConnected.get(id) ?? false;
        this.lastConnected.set(id, e.connected);
        // A window that (re)connected may have reloaded and lost its port: offer a fresh one.
        if (e.connected && !was && this.endpoints.has(id)) this.needPort(id);
      }
      this.scheduleVm();
    });
    h.on('rooms', (m) => {
      this.roomsLive = m.live;
      this.scheduleVm();
    });
    h.on('rtc', (m) => this.post({ t: 'rtc', m }));
    h.on('bye', (m) => {
      const auth = m.reason === 'unauthorized' || m.reason === 'forbidden';
      // A refused session is reported once, by the auth event below, not on every reconnect attempt.
      if (auth && this.hubRefused) return;
      this.log('warn', `hub said bye: ${m.reason}`);
      this.post({ t: 'hub', e: 'bye', reason: m.reason });
      // 'access': what this person may see changed; the page asks who it is now and the reconnect brings it.
      // Decks says it in one line of its own, for as long as it lasts (decks/HubAway.tsx).
      if (m.reason !== 'version' && m.reason !== BYE_ACCESS && !auth && !this.decks)
        this.toast('The hub closed the connection. Connecting again…', 'warn');
    });
    // The hub is up but refuses this operator's session: never the fallback authority for that; the host
    // routes to the sign-in view and posts `hub.resume` once signed in.
    h.on('auth', ({ reason }) => {
      this.hubRefused = reason;
      const authority = this.core.authority === 'fallback';
      this.log(
        'warn',
        `hub refused the operator's session (${reason}): sign in again; ${
          authority
            ? 'this computer keeps running the outputs until the hand-back after sign-in'
            : 'the outputs stay on the hub'
        }`,
      );
      this.core.setHubRefused(true);
      // Refused while the authority: no hand-back can happen until the sign-in, so a restarted hub whose
      // state equals a window's has not caught up. The bus says so in every hello and heartbeat from now on
      // (`hubRefused`), and a window on it takes nothing from the hub until the operator is accepted again:
      // neither that equal state nor the answer to a resync it asked for when it followed the hub a moment
      // ago (chaos-operator.spec.ts:818). A window that already followed the hub is re-introduced now, and
      // quiet ones keep being recalled (watchBus).
      this.fallback.setHubRefused(true);
      if (authority) for (const id of this.endpoints.keys()) this.recall(id, this.now());
      this.post({ t: 'hub', e: 'auth', reason });
      this.scheduleVm();
    });
  }

  // ------------------------------------------------------------------ messages from the main thread

  handle(m: MainToCore): void {
    switch (m.t) {
      case 'init':
        void this.init(m);
        return;
      case 'action':
        this.onAction(m.aid, m.action, m.source);
        return;
      case 'call':
        this.onCall(m.aid, m.name, m.args);
        return;
      case 'hub.send':
        this.hub.send(m.m);
        return;
      case 'hub.kick':
        this.hub.kick();
        return;
      case 'keep':
        this.opensToRun = !!m.opensToRun;
        if (m.keep === this.keep) return;
        this.keep = m.keep;
        this.keptForLive = this.runsLive();
        if (m.keep) this.lib.save();
        else this.dropLibrary();
        return;
      case 'hub.resume':
        // Signed in again: reconnect now. The grace applies again only if the hub is really gone.
        this.hubRefused = undefined;
        this.core?.setHubRefused(false);
        this.hub.resume();
        this.scheduleVm();
        return;
      case 'bus.port':
        this.onPort(m.outputId, m.port, 'port');
        return;
      case 'bus.relay':
        this.onPort(m.outputId, m.port, 'relay');
        return;
      case 'launched':
        this.launched = m.on;
        if (m.on) this.core?.screensHere();
        return;
      case 'bus.peer':
        // Not in `endpoints`: an iPad is no screen of this computer's (`screensHere`), and asks for no port.
        this.fallback.registerEndpoint(PEER + m.device, wireEndpoint(m.port, fromFollower));
        return;
      case 'bus.peerGone':
        this.fallback.unregister(PEER + m.device);
        return;
      case 'bus.drop':
        this.fallback.unregister(m.outputId);
        this.endpoints.delete(m.outputId);
        this.scheduleVm();
        return;
      case 'tick':
        this.lastTick = this.now();
        // A hidden page's timers are throttled by the browser: that is not a stall.
        this.mainHidden = !!m.hidden;
        return;
      case 'lib.op': {
        if (this.keptHere(m.op)) return;
        this.flushVm(); // post anything older first, so moving the baseline below loses nothing
        // The baseline moves only once the library was posted in full: before that, the first full post
        // carries the op (the main thread applied it already, so it is not lost there either), and moving
        // it early would make the cached copy, arriving later, look like a removal (review item 26).
        const posted = this.libReady && this.posted.libRev >= 0 && this.posted.lib !== undefined;
        this.lib.applyOp(m.op);
        if (posted) {
          // The main thread applied it already: move the baseline so it is not echoed back.
          this.posted.lib = applyLibOp(this.posted.lib!, m.op);
          this.scheduleVm();
        }
        return;
      }
      case 'save':
        void this.keepHere(m.saves).then(() => this.post({ t: 'saved', reqId: m.reqId }));
        return;
      case 'weekend.pack':
      case 'weekend.open':
        void (m.t === 'weekend.pack' ? this.packWeekend() : this.openWeekend(m.file))
          .catch((e): WeekendAnswer => {
            this.log('warn', `weekend file: ${(e as Error).message}`);
            const full = (e as Error).name === 'QuotaExceededError';
            return {
              error: full
                ? 'There is not enough space on this computer for it. Nothing was changed.'
                : (e as Error).message,
            };
          })
          .then((answer) => this.post({ t: 'weekend', reqId: m.reqId, answer }));
        return;
      case 'lib.seed':
        this.lib.seedLocal(m.snapshot);
        this.libReady = true;
        this.scheduleVm();
        return;
      case 'lib.reload':
        if (!this.guest) void this.lib.load();
        return;
      case 'search':
        this.post({ t: 'search.res', reqId: m.reqId, hits: this.runSearch(m.q, m.f) });
        return;
      case 'deck.key': {
        const px = safe(() => renderKeyPixels(m.face, m.w, m.h));
        this.post({ t: 'deck.res', reqId: m.reqId, px }, px ? [px.buffer] : []);
        return;
      }
      case 'deck.strip': {
        const px = safe(() => renderStripPixels(m.title, m.sub, m.w, m.h));
        this.post({ t: 'deck.res', reqId: m.reqId, px }, px ? [px.buffer] : []);
        return;
      }
      case 'budget.reset':
        this.budgets.reset(m.kind);
        this.scheduleVm();
        return;
      case 'cache.retry':
        this.retryCache();
        return;
      case 'chaos':
        this.chaos(m.c);
        return;
    }
  }

  private chaos(c: Extract<MainToCore, { t: 'chaos' }>['c']): void {
    if (c.k === 'dispatchLater') {
      setTimeout(() => {
        this.log('info', `chaos: worker-side dispatch ${c.action.id}`);
        this.dispatch(c.action, 'streamdeck', newId());
      }, c.delayMs);
    } else if (c.k === 'throw') {
      setTimeout(() => {
        throw new Error(`chaos: ${c.reason}`);
      }, 0);
    } else if (c.k === 'hang') {
      const end = Date.now() + c.ms;
      while (Date.now() < end) {
        /* spin: simulates a stuck core */
      }
    }
  }

  // ------------------------------------------------------------------ actions

  private onAction(aid: string, a: Action, source: Source): void {
    if (this.processedSet.has(aid)) {
      this.post({ t: 'ack', aid });
      return;
    }
    this.dispatch(a, source, aid);
    this.ackAfterPersist(aid);
  }

  private onCall(aid: string, name: CallName, args: unknown[]): void {
    if (this.processedSet.has(aid)) {
      this.post({ t: 'ack', aid });
      return;
    }
    try {
      this.call(name, args, aid);
    } catch (e) {
      this.log('error', `call ${name}: ${String(e)}`);
    }
    this.ackAfterPersist(aid);
  }

  private ackAfterPersist(aid: string): void {
    this.remember(aid);
    if (this.role !== 'operate') {
      this.post({ t: 'ack', aid });
      return;
    }
    void this.persist().finally(() => this.post({ t: 'ack', aid }));
  }

  /** The single dispatch every key, Stream Deck and MIDI press and UI button goes through. */
  dispatch(a: Action, source: Source, aid: string): void {
    if (!this.core || !this.drives()) return;
    if (source !== 'ui') this.log('info', `${source}: ${a.id}${a.arg !== undefined ? ` ${a.arg}` : ''}`);
    if (a.id === 'clearAll') {
      const now = this.now();
      if (!this.clearGuard.press(now)) {
        const until = this.clearGuard.pendingUntil(now);
        this.post({ t: 'ui', e: { k: 'clearAllUntil', until } });
        clearTimeout(this.clearTimer);
        this.clearTimer = setTimeout(() => this.post({ t: 'ui', e: { k: 'clearAllUntil' } }), 2050);
        return;
      }
      clearTimeout(this.clearTimer);
      this.post({ t: 'ui', e: { k: 'clearAllUntil' } });
    }
    const ev = actionToEvent(this.core.view, a, this.at(), {
      messagePresets: this.lib.settings.surfaces.messagePresets,
      newId,
    });
    if (ev && ev.k !== 'goLive') this.submit(ev, aid);
  }

  submit(cmd: LiveCommand, id?: string): string {
    // The slide on air is of the version before (`LiveState.held`): the reducer lets these pass until it is gone.
    if (WAITS_WHILE_HELD.has(cmd.k) && this.core.view.held && !this.core.show)
      this.toast(
        'The slide on the screen is from before the change. Go to the next slide, then do this again.',
        'warn',
      );
    const sid = this.core.submit(cmd, id);
    this.commands.set(sid, cmd);
    if (this.commands.size > 300) {
      const first = this.commands.keys().next().value;
      if (first !== undefined) this.commands.delete(first);
    }
    return sid;
  }

  /** Hub time for the next GO: now plus the GO lead time from Settings → General (default GO_LEAD_MS). */
  at(): number {
    const lead = this.lib.settings.general.defaultPreRollMs;
    return this.hub.clock.now() + (Number.isFinite(lead) && lead >= 0 ? lead : GO_LEAD_MS);
  }

  private call(name: CallName, args: unknown[], aid: string): void {
    if (name === 'startShow') {
      this.startShow(
        String(args[0]),
        args[1] as string | undefined,
        args[2] === true,
        args[3] as Presentation | undefined,
      );
      return;
    }
    if (name === 'keepDeck') {
      void this.keptDecks?.keep(String(args[0]));
      return;
    }
    if (name === 'letDeckGo') {
      void this.keptDecks?.letGo(String(args[0]));
      return;
    }
    if (name === 'showLacks') {
      void this.showLacks(String(args[0]), args[1] as Presentation | undefined);
      return;
    }
    if (name === 'updateShow') {
      this.updateShow(String(args[0]));
      return;
    }
    if (name === 'reportEnded') {
      // Of a show on a TV, which has no port to report over.
      const e = args[0] as { k: 'media.ended' | 'audio.ended'; cueIndex: number; startedAt: number };
      if (this.core.show) this.core.externalEvent({ ...e, at: this.hub.clock.now() });
      return;
    }
    if (name === 'afterNext') {
      if (this.core.show) this.afterNext(Number(args[0]));
      return;
    }
    if (!this.drives()) return;
    const n = (i: number) => Number(args[i]);
    const hubNow = this.hub.clock.now();
    switch (name) {
      case 'go':
        this.submit({ k: 'go', cueIndex: n(0), at: this.at() }, aid);
        return;
      case 'select':
        this.submit({ k: 'select', cueIndex: n(0) }, aid);
        return;
      case 'goToSection':
        this.submit({ k: 'goToSection', sectionIndex: n(0), at: this.at() }, aid);
        return;
      case 'clear': {
        const layer = args[0] as Extract<LiveEvent, { k: 'clear' }>['layer'];
        if (layer === 'all') this.dispatch({ id: 'clearAll' }, 'ui', aid);
        else this.submit({ k: 'clear', layer, at: this.at() }, aid);
        return;
      }
      case 'goLive':
        void this.goLive(String(args[0]), aid, args[1] ? String(args[1]) : undefined);
        return;
      case 'take':
        void this.take(args[0] as Take, aid);
        return;
      case 'goLiveSaved':
        if (this.goLivePrep?.playlistId === String(args[0])) this.goLivePrep.saved = true;
        return;
      case 'endService':
        this.endGoLivePrep();
        this.submit({ k: 'endService', at: this.at() }, aid);
        return;
      case 'endShow':
        if (this.core.show) this.submit({ k: 'endService', at: this.at() }, aid);
        return;
      case 'sendMessage': {
        const t = String(args[0] ?? '').trim();
        if (!t) return;
        const ttl = Number(args[1]) || undefined;
        this.submit({ k: 'message.send', id: newId(), text: t.slice(0, 500), ttlMs: ttl, at: hubNow }, aid);
        return;
      }
      case 'dismissMessage':
        this.submit({ k: 'message.dismiss', id: String(args[0]) }, aid);
        return;
      case 'lowerThird':
        this.submit({ k: 'lowerThird', text: String(args[0] ?? ''), at: this.at() }, aid);
        return;
      case 'timerStart':
        this.submit(
          { k: 'timer.start', timerId: String(args[0]), spec: args[1] as TimerSpec | undefined, at: hubNow },
          aid,
        );
        return;
      case 'timerStop':
        this.submit({ k: 'timer.stop', timerId: String(args[0]), at: hubNow }, aid);
        return;
      case 'timerReset':
        this.submit({ k: 'timer.reset', timerId: String(args[0]), at: hubNow }, aid);
        return;
      case 'stageTimer': {
        const what = args[0] as StageTimerCall;
        if (what.k === 'stageTimer.start' || what.k === 'stageTimer.warn')
          this.submit({ ...what, at: hubNow }, aid);
        else this.submit({ k: what.k, at: hubNow }, aid);
        return;
      }
      case 'media': {
        const k = args[0] as 'media.play' | 'media.pause' | 'media.restart';
        if (k === 'media.play' || k === 'media.pause' || k === 'media.restart')
          this.submit({ k, at: this.at() }, aid);
        return;
      }
      case 'music':
        this.submit({ k: args[0] === 'next' ? 'music.next' : 'music.play', at: this.at() }, aid);
        return;
      case 'resolveConflict':
        this.core.resolveConflict(args[0] === 'local' ? 'local' : 'hub');
        return;
      case 'resolveEnded':
        this.core.resolveEnded(args[0] === 'end' ? 'end' : 'follow');
        return;
      case 'decideWaiting':
        void this.decideWaiting(
          String(args[0]),
          args[1] === 'ours' ? 'ours' : 'theirs',
          args[2] === undefined ? undefined : String(args[2]),
        );
        return;
      case 'oldFixes':
        for (const f of oldFixes(args[0]))
          void this.waiting.update((l, id) => addedFixes(l, f, this.titleOf, this.now(), id));
        void this.sendHome();
        return;
      case 'readyLook':
        void this.readiness?.look();
        return;
      case 'readyGet':
        void this.readiness?.get();
        return;
      case 'sendHome':
        void this.sendHome();
        return;
      case 'activateFallback':
        this.core.activateFallback();
        return;
      case 'goLiveLocal':
        this.core.submit({ k: 'goLive', playlistId: String(args[0]) }, aid, {
          local: true,
          alone: args[1] === true,
        });
        return;
      case 'showLooks':
        this.submit(args[0] as Extract<LiveEvent, { k: 'looks.show' }>, aid);
        return;
      case 'skipItem':
        this.submit({ k: 'item.skip', itemId: String(args[0]), skipped: Boolean(args[1]) }, aid);
        return;
      case 'arrangeItem':
        this.submit(
          {
            k: 'item.arrange',
            itemId: String(args[0]),
            sections: args[1] === null ? null : (args[1] as string[]),
          },
          aid,
        );
        return;
      case 'bandItem':
        this.submit({ k: 'item.band', itemId: String(args[0]), band: (args[1] as ItemBand) ?? null }, aid);
        return;
      case 'rehearse':
        this.submit({ k: 'rehearse', on: args[0] === true, at: this.at() }, aid);
        return;
      case 'rehearseAudience':
        this.submit({ k: 'rehearse.audience', on: args[0] === true, at: this.at() }, aid);
        return;
      case 'hideItemSlides':
        this.submit(
          { k: 'item.hideSlides', itemId: String(args[0]), hiddenSlides: args[1] as string[] },
          aid,
        );
        return;
      case 'editSlideText':
        this.submit(
          {
            k: 'slide.editText',
            presentationId: String(args[0]),
            slideId: String(args[1]),
            objectId: String(args[2]),
            text: String(args[3] ?? ''),
          },
          aid,
        );
        return;
      case 'offlineCheck':
        void this.offlineCheck(String(args[0])).then((result) =>
          this.post({ t: 'ui', e: { k: 'offlineCheck', result } }),
        );
        return;
      case 'offlineDownload':
        void this.offlineDownload(String(args[0]));
        return;
      case 'offlineCancel':
        if (this.offlineAbort?.playlistId === String(args[0])) this.offlineAbort.ac.abort();
        return;
    }
  }

  // ------------------------------------------------------------------ going live (design/29 M8)

  /**
   * Go live: the hub first prepares the playlist beside the running service (POST /live/prepare, fetched and
   * checked off the GO path), while GO, Next and Clear keep applying to the running service; W41's toast shows
   * the progress, and the goLive is sent once the hub reports it ready (or failed: its refusal reaches the
   * Go live dialog as before). No hub connection, or a hub without the route: the goLive is sent at once.
   */
  private async goLive(playlistId: string, aid: string, replaces?: string): Promise<void> {
    const token = ++this.goLiveToken;
    const send = () => {
      if (token !== this.goLiveToken) return;
      this.endGoLivePrep();
      this.submit({ k: 'goLive', playlistId, ...(replaces ? { replaces } : {}) }, aid);
    };
    // The connection may go while the hub prepares: sent then it would be refused, and most losses last half a second.
    const sendOnceBack = async () => {
      const until = Date.now() + GO_LIVE_LOST_MS;
      while (!this.hub.connected && token === this.goLiveToken && Date.now() < until)
        await new Promise((r) => setTimeout(r, 100));
      send();
    };
    if (!this.hub.connected) return send();
    // The hub runs what it has: what was changed here goes there first.
    if (this.waiting.list.some((w) => isSave(w) && w.state === 'waiting')) await this.sendHome();
    if (token !== this.goLiveToken) return;
    const prep = {
      playlistId,
      token,
      since: Date.now(),
      title: this.data.playlists.find((p) => p.id === playlistId)?.name ?? 'the playlist',
      saved: false,
    };
    this.goLivePrep = prep;
    let seen: number | undefined;
    for (;;) {
      const asked = Date.now();
      let r: LivePrepareRes;
      try {
        r = await api<LivePrepareRes>(LIVE_PREPARE_PATH, {
          method: 'POST',
          json: {
            playlistId,
            ...(seen !== undefined ? { seen } : {}),
            ...(prep.saved ? { saved: true } : {}),
          },
        });
      } catch (e) {
        if (token === this.goLiveToken)
          this.log('warn', `Go live: the hub did not prepare it (${String(e)})`);
        return sendOnceBack();
      }
      if (token !== this.goLiveToken) return;
      if (r.state !== 'preparing' || Date.now() - prep.since > PREPARE_GIVE_UP_MS) return sendOnceBack();
      seen = r.pct;
      const live = this.core.view.mode === 'live';
      const offer =
        live && !prep.saved && r.savedAt !== undefined && Date.now() - prep.since >= SAVED_COPY_OFFER_MS;
      const p: GoLivePrepare = {
        playlistId,
        title: prep.title,
        pct: Math.max(0, Math.min(100, Math.round(r.pct))),
        live,
        ...(offer && r.savedAt !== undefined
          ? { savedAgo: savedCopyAgo(this.hub.clock.now() - r.savedAt) }
          : {}),
      };
      this.post({ t: 'ui', e: { k: 'goLivePrepare', p } });
      // The hub holds each answer until the progress moves (LIVE_PREPARE_WAIT_MS); one that answers at once
      // (an older or busy hub) is not asked again in a tight loop.
      const gap = PREPARE_POLL_MIN_MS - (Date.now() - asked);
      if (gap > 0) await new Promise((r) => setTimeout(r, gap));
    }
  }

  /**
   * Something new in the running service (`withTaken`). The hub takes it from its library, so what was made here goes there
   * first; what was to go on the screens at once does not when that took long.
   */
  private async take(take: Take, aid: string): Promise<void> {
    const playlistId = this.core.view.resolved?.playlist.id;
    if (!playlistId) return;
    const asked = Date.now();
    if (this.core.authority === 'hub' && this.waiting.list.some((w) => isSave(w) && w.state === 'waiting'))
      await this.sendHome();
    if (take.aside && Date.now() - asked > TAKE_SHOW_MS)
      return this.notTaken('the hub took too long to get it. Try again.');
    this.submit({ k: 'goLive', playlistId, take }, aid);
  }

  /** Forget the Go live being prepared (sent, given up, or End service pressed): W41's toast closes. */
  private endGoLivePrep(): void {
    if (!this.goLivePrep) return;
    this.goLivePrep = undefined;
    this.goLiveToken++;
    this.post({ t: 'ui', e: { k: 'goLivePrepare' } });
  }

  // ------------------------------------------------------------------ going live without the hub

  /** Whether presses act here: the operator's core always, an editor's only while it runs a show (design/31). */
  private drives(): boolean {
    return this.role === 'operate' || !!this.core?.show;
  }

  /**
   * Present one deck from this computer (design/31): a service of one item, resolved from this computer's copy of
   * the library. Nothing about it is sent to the hub. Only an editor core does it: an operator's core follows the
   * venue's service. `draft`: the deck with changes the hub has not got, while it is away.
   */
  private startShow(presentationId: string, slideId?: string, repeat = false, draft?: Presentation): void {
    if (this.role !== 'edit') return;
    const deck = draft ?? this.data.presentations.find((p) => p.id === presentationId);
    if (!deck) {
      this.toast('This presentation is not on this computer yet. Try again in a moment.', 'warn');
      return;
    }
    try {
      if (!this.core.startShow(this.resolveShow(deck, repeat), this.at(), slideId))
        this.toast('A show is already running on this computer.', 'warn');
    } catch (e) {
      this.toast(`Could not present “${deck.title}”: ${(e as Error).message}`, 'error');
    }
  }

  /** The show that is up takes its deck as this computer's copy of the library has it now (design/31 W7). */
  private updateShow(presentationId: string): void {
    if (this.role !== 'edit') return;
    const deck = this.data.presentations.find((p) => p.id === presentationId);
    if (!deck || !this.core.view.resolved?.presentations[presentationId]) {
      this.toast('The show could not be updated: this deck is not here any more. The show goes on.', 'warn');
      return;
    }
    try {
      const repeat = this.core.view.resolved.playlist.items[0]?.kind === 'loop';
      this.core.updateShow(this.resolveShow(deck, repeat), this.at());
    } catch (e) {
      this.toast(`The show could not be updated, and goes on as it was: ${(e as Error).message}`, 'error');
    }
  }

  private startKeptDecks(): void {
    this.keptDecks = new KeptDeckFiles({
      store: this.store,
      key: () => this.key(KEPT_DECKS_KEY),
      needs: (id) => {
        const deck = this.data.presentations.find((p) => p.id === id);
        if (!deck) return undefined;
        const resolved = this.resolveShow(deck, false);
        const names = fileNames(resolved);
        return { files: showFiles(resolved), name: (h) => names.get(h) ?? h.slice(0, 12) };
      },
      has: (hash) => this.files.has(hash),
      get: async (f, tell) => {
        const blob = await getFile(fileUrl(f.hash), tell);
        await this.files.put(f.hash, blob);
      },
      // Under one address with Booth the files may be a service's: they are kept by their hash alone, without a name.
      drop: async (hash) => {
        if (!self.location?.hostname.startsWith('decks.')) return;
        await this.files.remove(hash);
      },
      inUse: () => {
        const r = this.core.show ? this.core.view.resolved : undefined;
        return new Set(r ? showFiles(r).map((f) => f.hash) : []);
      },
      writeLibrary: async () => this.keep && (await this.lib.write()),
      connected: () => this.hub.connected,
      sure: () => this.lib.source === 'hub',
      free: async () => {
        const e = await navigator.storage?.estimate?.();
        return e?.quota === undefined ? undefined : Math.max(0, e.quota - (e.usage ?? 0));
      },
      onChange: () => this.scheduleVm(),
    });
    void this.keptDecks.load();
  }

  /** What a show of this deck would lack on this computer, by name: asked before it starts without the hub. */
  private async showLacks(deckId: string, draft?: Presentation): Promise<void> {
    const lacks = new Set<string>();
    try {
      const deck = draft ?? this.data.presentations.find((p) => p.id === deckId);
      const resolved = deck && this.resolveShow(deck, false);
      const names = resolved && fileNames(resolved);
      for (const f of resolved ? ownCacheFiles(resolved) : [])
        if (!(await this.files.has(f.hash).catch(() => false)))
          lacks.add(names!.get(f.hash) ?? f.hash.slice(0, 12));
    } catch {
      /* the show itself says why it cannot start */
    }
    this.post({ t: 'ui', e: { k: 'showLacks', deckId, lacks: [...lacks] } });
  }

  /** Looks one Next ahead, here because the page does not hold the reducer; nothing of the show changes. */
  private afterNext(ask: number): void {
    const was = this.core.view;
    const then = reduce(was, { k: 'next', at: this.hub.clock.now() });
    const changed: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(was), ...Object.keys(then)]) as Set<keyof LiveState>)
      if (then[k] !== was[k]) changed[k] = then[k];
    this.post({ t: 'ui', e: { k: 'afterNext', ask, changed: changed as Partial<LiveState> } });
  }

  /** One deck as a service of one item: the deck, or with `repeat` a loop around it. */
  private resolveShow(deck: Presentation, repeat: boolean): ResolvedPlaylist {
    const id = `${SHOW_PLAYLIST_PREFIX}${deck.id}`;
    return this.resolveLocal(
      id,
      {
        id,
        rev: 1,
        name: deck.title,
        // A show plays the clicks within its slides (design/36).
        items: [
          repeat
            ? {
                id: 'deck',
                kind: 'loop',
                defaultSlideMs: LOOP_DEFAULT_MS,
                entries: [{ id: 'deck-1', kind: 'presentation', presentationId: deck.id }],
              }
            : { id: 'deck', kind: 'presentation', presentationId: deck.id, clicks: true },
        ],
      },
      deck,
    );
  }

  /** The cached library as goLive inputs (the same validation the hub applies). */
  private resolveLocal(playlistId: string, given?: Playlist, shown?: Presentation): ResolvedPlaylist {
    const d = this.data;
    const playlist = given ?? d.playlists.find((p) => p.id === playlistId);
    const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
    const pres = byId(d.presentations);
    const media = byId(d.media);
    return resolvePlaylist(
      playlist
        ? {
            ...localPlaylist(withMusic(playlist, d.settings.music), d),
            // A show's own deck may have changes that the library has not (design/43).
            presentation: (id) => (id === shown?.id ? shown : pres.get(id)),
            media: (id) => media.get(id),
            fonts: () => d.fonts,
            looks: d.settings.looks,
            general: d.settings.general,
            themes: d.themes,
            midiPresets: d.settings.surfaces.midiPresets,
          }
        : undefined,
      playlistId,
      { digest: localDigest, ...localResolveCaps(), warn: (m) => this.log('warn', m) },
    );
  }

  /** Whether a playlist can go live from this PC, and which of its files are not here yet. */
  private async offlineCheck(playlistId: string): Promise<OfflineCheck> {
    const base = { playlistId, missing: [] as string[], files: 0, hubConnected: this.hub.connected };
    let resolved: ResolvedPlaylist;
    try {
      resolved = this.resolveLocal(playlistId);
    } catch (e) {
      return { ...base, ok: false, error: (e as Error).message };
    }
    // what this PC keeps for the service (no picture wider than a screen decodes): a 3840-only file is never missing
    const kept = ownCacheFiles(resolved);
    const present = new Set<string>();
    for (const f of kept) if (await this.files.has(f.hash).catch(() => false)) present.add(f.hash);
    const names = fileNames(resolved);
    const missing = [
      ...new Set(
        kept.filter((f) => !present.has(f.hash)).map((f) => names.get(f.hash) ?? f.hash.slice(0, 12)),
      ),
    ];
    return { ...base, ok: true, missing, files: kept.length };
  }

  /**
   * Download a playlist's media and fonts to this PC (the operator's file cache, which the output windows
   * read over the direct link when the hub is away). The operator chooses when; nothing is evicted.
   */
  private async offlineDownload(playlistId: string): Promise<void> {
    let files: ManifestFile[];
    try {
      files = ownCacheFiles(this.resolveLocal(playlistId));
    } catch (e) {
      this.setOffline(playlistId, {
        state: 'failed',
        ready: 0,
        total: 0,
        failed: 0,
        bytesReady: 0,
        bytesTotal: 0,
        error: (e as Error).message,
      });
      return;
    }
    this.offlineAbort?.ac.abort();
    const ac = new AbortController();
    this.offlineAbort = { playlistId, ac };
    const total = files.length;
    const bytesTotal = files.reduce((a, f) => a + (Number.isFinite(f.bytes) && f.bytes > 0 ? f.bytes : 0), 0);
    this.setOffline(playlistId, {
      state: 'downloading',
      ready: 0,
      total,
      failed: 0,
      bytesReady: 0,
      bytesTotal,
    });
    try {
      const p = await fillCache(
        this.files,
        files,
        (hash) =>
          this.downloads.run(hash, async (signal) => {
            const r = await fetch(fileUrl(hash), { credentials: 'same-origin', signal });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.blob();
          }),
        (pr) => {
          if (ac.signal.aborted) return;
          this.setOffline(
            playlistId,
            {
              state: 'downloading',
              ready: pr.ready,
              total,
              failed: pr.failed.length,
              bytesReady: pr.bytesReady,
              bytesTotal,
            },
            false,
          );
        },
        { concurrency: 3, signal: ac.signal },
      );
      if (ac.signal.aborted) {
        this.setOffline(playlistId, {
          state: p.ready === total ? 'ready' : 'partial',
          ready: p.ready,
          total,
          failed: p.failed.length,
          bytesReady: p.bytesReady,
          bytesTotal,
          at: this.now(),
          error: p.ready === total ? undefined : 'Canceled',
        });
        return;
      }
      this.setOffline(playlistId, {
        state: p.failed.length ? 'partial' : 'ready',
        ready: p.ready,
        total,
        failed: p.failed.length,
        bytesReady: p.bytesReady,
        bytesTotal,
        at: this.now(),
        error: p.failed.length
          ? `${p.failed.length} file${p.failed.length === 1 ? '' : 's'} could not be downloaded${this.hub.connected ? '' : ': the hub is not reachable'}`
          : undefined,
      });
      this.log(
        p.failed.length ? 'warn' : 'info',
        `offline download: ${p.ready}/${total} file(s) for playlist ${playlistId}`,
      );
    } catch (e) {
      this.setOffline(playlistId, {
        state: 'failed',
        ready: 0,
        total,
        failed: total,
        bytesReady: 0,
        bytesTotal,
        error: (e as Error).message,
      });
    } finally {
      if (this.offlineAbort?.ac === ac) this.offlineAbort = undefined;
    }
  }

  private setOffline(playlistId: string, e: OfflineEntry, persist = true): void {
    this.offline = { ...this.offline, [playlistId]: e };
    if (persist) {
      const done = Object.fromEntries(
        Object.entries(this.offline).filter(([, v]) => v.state !== 'downloading'),
      );
      void this.store.set(inRoom(OFFLINE_KEY, this.room), done).catch(() => undefined);
    }
    this.scheduleVm();
  }

  // ------------------------------------------------------------------ fallback bus endpoints

  private onPort(outputId: string, port: MessagePort, kind: 'port' | 'relay'): void {
    const ep = portEndpoint(port);
    let d = this.endpoints.get(outputId);
    if (!d) {
      d = new DualEndpoint(this.now);
      if (kind === 'port') d.setPort(ep);
      else d.setRelay(ep);
      this.endpoints.set(outputId, d);
      this.fallback.registerEndpoint(outputId, d);
    } else {
      if (kind === 'port') d.setPort(ep);
      else d.setRelay(ep);
      // The channel may reach a new page: introduce the bus again (hello in fallback, hub-up otherwise).
      this.fallback.reintroduce(outputId);
    }
    this.scheduleVm();
  }

  /** Introduce the fallback bus to a window again (a hello; it answers ready and gets the full state). */
  private recall(outputId: string, now: number): void {
    this.recalled.set(outputId, now);
    this.fallback.reintroduce(outputId);
  }

  private needPort(outputId: string): void {
    const d = this.endpoints.get(outputId);
    if (!d) return;
    d.lastOffer = this.now();
    this.post({ t: 'bus.need', outputId });
  }

  /**
   * Re-offer a port to a window that needs one (review item 16): the window never spoke on its current
   * port (the offer may have reached about:blank), the port is closed, or the bus runs over the relay
   * (its port died with a reload). A proven port that is merely quiet needs nothing in hub mode, where a
   * window has nothing to say on the bus; while the operator is the authority windows report health
   * over it, so a proven port silent for REOFFER_MS is re-offered too. At most one offer per REOFFER_MS.
   */
  private watchBus(): void {
    const now = this.now();
    for (const [id, d] of this.endpoints) {
      if (
        this.fallback.active &&
        this.hubRefused &&
        d.portSpoke() &&
        now - d.lastRx() >= RECALL_MS &&
        now - (this.recalled.get(id) ?? 0) >= RECALL_MS
      ) {
        this.log('warn', `output ${id} went quiet on the bus while the session is refused: re-introduced`);
        this.recall(id, now);
      }
      if (now - d.lastOffer < REOFFER_MS) continue;
      const unproven = !d.portSpoke();
      const closed = !d.portAlive();
      const relay = d.active() === 'window';
      const silentInFallback = this.fallback.active && now - d.lastRx() >= REOFFER_MS;
      if (unproven || closed || relay || silentInFallback) this.needPort(id);
    }
  }

  // ------------------------------------------------------------------ watchdog, budgets

  private watch(): void {
    const now = this.now();
    if (this.mainHidden) this.lastTick = now;
    const stall = now - this.lastTick;
    // Peak over the last minute (the current value is only interesting while the stall lasts).
    if (stall >= this.stallMax || now - this.stallMaxAt > STALL_WINDOW_MS) {
      this.stallMax = stall;
      this.stallMaxAt = now;
    }
    if (stall >= 1000 && !this.stallLogged) {
      this.stallLogged = true;
      this.log(
        'warn',
        'operator main thread stalled for more than 1 s (keys and windows wait; buses do not)',
      );
    } else if (stall < 500 && this.stallLogged) {
      this.stallLogged = false;
      this.log('info', `operator main thread responsive again (stall peak ${Math.round(this.stallMax)} ms)`);
    }
    this.scheduleVm();
  }

  private recordBudget(kind: string, detail: string): void {
    const r = this.budgets.record(kind, detail);
    if (r.exceeded) this.log('error', `error budget exceeded: ${kind} (${r.count} in the window): ${detail}`);
    this.scheduleVm();
  }

  // ------------------------------------------------------------------ what waits for the hub (design/42)

  /** The library as it is here: the hub's copy with what waits for the hub on top. */
  get data(): LibraryData {
    const { list } = this.waiting;
    const m = this.merged;
    if (m?.of === this.lib.data && m.list === list) return m.out;
    const out = withWaiting(this.lib.data, list);
    this.merged = { of: this.lib.data, list, out };
    return out;
  }
  private merged?: { of: LibraryData; list: readonly Waiting[]; out: LibraryData };

  private readonly titleOf = (kind: 'deck' | 'playlist', id: string): string =>
    (kind === 'deck'
      ? this.lib.data.presentations.find((p) => p.id === id)?.title
      : this.lib.data.playlists.find((p) => p.id === id)?.name) ?? '';

  private onWaiting(): void {
    if (this.waiting.failed && !this.saidFailed) {
      this.saidFailed = true;
      this.log('error', 'what waits for the hub could not be written to this computer');
      this.toast(
        'Changes made here can’t be kept on this computer: its storage is full or blocked. Keep Booth open until the hub is back.',
        'error',
      );
    }
    if (!this.waiting.failed) this.saidFailed = false;
    this.scheduleVm();
  }
  /** A service of this computer that nobody ended, from another day (`RESUME_HELD_MS`). */
  private leftRunning?: CoreSnapshot;
  /** The hub is there and its state is followed, so that service is over: what was changed in it is kept all the same. */
  private endLeftRunning(): void {
    const s = this.leftRunning;
    this.leftRunning = undefined;
    if (!s?.state.resolved || this.core.authority !== 'hub') return;
    this.onEndedHere({
      snap: settleTextEdits(s.state, true).resolved ?? s.state.resolved,
      rehearsal: !!s.state.rehearsal,
      began: s.began ?? { was: {} },
      ...(s.taken ? { taken: s.taken } : {}),
    });
    this.toast(
      `“${s.state.resolved.playlist.name}” was never ended on this computer. It is over now, and what was changed in it is kept.`,
      'info',
    );
  }
  private saidFailed = false;
  private wasLive = false;

  private startReadiness(): void {
    this.readiness = new Readiness({
      store: this.store,
      key: inRoom(READY_KEY, this.room),
      playlists: () => this.data.playlists,
      files: (id) => ownCacheFiles(this.resolveLocal(id)),
      has: (hash) => this.files.has(hash),
      download: (id) => this.offlineDownload(id),
      may: () => this.hub.connected && !this.runsLive(),
      keeps: () => this.keep,
      free: async () => {
        const e = await navigator.storage?.estimate?.();
        return e?.quota === undefined ? undefined : Math.max(0, e.quota - (e.usage ?? 0));
      },
      onChange: () => this.scheduleVm(),
      now: this.now,
    });
    void this.readiness.load();
  }

  /** Saved here while the hub is away: it counts at once, and waits for the hub. */
  private keepHere(saves: readonly SavedHere[]): Promise<void> {
    const at = this.now();
    const hubs = (s: SavedHere) =>
      (this.lib.data[listOf(s.what)] as SavedHere['entity'][]).find((x) => x.id === s.entity.id);
    const done = this.waiting.update((l, id) =>
      saves.reduce<readonly Waiting[]>((list, s) => addedSave(list, s, hubs(s), at, id), l),
    );
    void done.then(() => this.sendHome());
    return done;
  }

  /** Every session to come with its files, and all that waits for the hub, in one file (step 6). */
  private async packWeekend(): Promise<WeekendAnswer> {
    const { packWeekend, hashesIn } = await import('./weekendFile.ts');
    const want = new Set<string>();
    const sessions: string[] = [];
    for (const p of sessionsToCome(this.data.playlists, this.now())) {
      try {
        for (const f of ownCacheFiles(this.resolveLocal(p.id))) want.add(f.hash);
        sessions.push(p.name);
      } catch {
        /* it cannot go live from here, and not from the other */
      }
    }
    const waiting = this.waiting.list.filter((w) => w.state !== 'confirmed');
    for (const w of waiting) if (isSave(w)) for (const h of hashesIn(w.entity)) want.add(h);
    const files = new Map<string, Blob>();
    let missing = 0;
    for (const h of want) {
      const b = await this.files.get(h);
      if (b) files.set(h, b);
      else missing++;
    }
    const file = await packWeekend({ at: this.now(), sessions, library: this.lib.data, waiting, files });
    const ids = new Set(waiting.map((w) => w.id));
    await this.waiting.update((l) => l.map((w) => (isSave(w) && ids.has(w.id) ? { ...w, out: true } : w)));
    return { file, sessions, missing };
  }

  /** What another laptop saved: all of it is checked, then its files are kept, and only then does the library change. */
  private async openWeekend(file: Blob): Promise<WeekendAnswer> {
    if (this.runsLive()) return { error: 'A service is running. End it first.' };
    const { openWeekend, newerIn, joinedWaiting } = await import('./weekendFile.ts');
    const w = await openWeekend(file);
    for (const [hash, b] of w.files) if (!(await this.files.has(hash))) await this.files.put(hash, b);
    if (this.runsLive()) return { error: 'A service is running. End it first.' };
    for (const { key, entity } of newerIn(this.lib.data, w.library))
      this.lib.applyOp({ k: 'upsert', key, entity } as LibOp);
    const waiting = w.waiting.map((x) => (isSave(x) ? { ...x, out: true } : x));
    await this.waiting.update((l) =>
      joinedWaiting(l, waiting, (a, b) => JSON.stringify(a.entity) === JSON.stringify(b.entity)),
    );
    if (this.waiting.failed)
      return { error: 'This computer could not keep the changes: its storage is full or switched off.' };
    this.readiness?.lookSoon();
    void this.sendHome();
    return { sessions: w.sessions };
  }

  /**
   * The page writes what it has saved into the library. What was saved here is not the hub's: it is in the waiting changes,
   * which go on top. What was deleted has nothing left to wait for.
   */
  private keptHere(op: LibOp): boolean {
    if (op.k === 'settings') return false;
    const what = (['presentation', 'playlist', 'media', 'font'] as const).find((w) => listOf(w) === op.key);
    if (!what) return false;
    if (op.k === 'upsert') return !!openSave(this.waiting.list, what, op.entity.id);
    const { id } = op;
    if (openSave(this.waiting.list, what, id))
      void this.waiting.update((l) =>
        l.filter(
          (w) =>
            !isSave(w) ||
            !((w.what === what && w.entity.id === id) || (w.what === 'font' && w.entity.scope === id)),
        ),
      );
    return false;
  }

  private endedWaiting(): Taken[] {
    return this.waiting.list.flatMap((w) =>
      w.kind === 'ended' && w.state === 'waiting' && w.room === this.room
        ? [{ service: w.service, seq: w.seq }]
        : [],
    );
  }

  /** A service ended here: what was fixed in it counts at once, and waits for the hub with the end of it. */
  private onEndedHere({ snap, rehearsal, began, taken }: EndedHere): void {
    if (this.role !== 'operate') return;
    const { data } = this;
    const at = <T extends { id: string; rev: number }>(list: readonly T[], id: string, rev: number) =>
      list.find((x) => x.id === id && x.rev === rev);
    const service = taken?.service ?? began.id;
    const fixes = liveFixesOf(snap, {
      playlist: at(data.playlists, snap.playlist.id, snap.playlist.rev),
      deck: (id) => at(data.presentations, id, snap.presentations[id]?.rev ?? -1),
      rehearsal: !!rehearsal,
    });
    const full = fixes && {
      ...fixes,
      ...(service ? { service } : {}),
      ...(fixes.playlist
        ? { playlist: { ...fixes.playlist, ...(began.items ? { was: [began.items] } : {}) } }
        : {}),
      decks: fixes.decks.map((d) => ({
        ...d,
        texts: d.texts.map((t) => {
          const was = began.was[`${d.id} ${t.slideId} ${t.objectId}`];
          return was ? { ...t, was } : t;
        }),
      })),
    };
    const now = this.now();
    const room = this.room ? { room: this.room } : {};
    const record: RecordChange[] = service
      ? [
          {
            id: newId(),
            at: now,
            state: 'waiting',
            kind: 'record',
            title: snap.playlist.name,
            ...room,
            record: { id: service, startedAt: began.at ?? now, endedAt: now, copy: snap },
          },
        ]
      : [];
    if (!full && !taken && !service) return;
    void this.waiting.update((l, id) => {
      const next = [...(full ? addedFixes(l, full, this.titleOf, now, id) : l), ...record];
      return taken
        ? [
            ...next,
            {
              id: id(),
              at: now,
              state: 'waiting',
              kind: 'ended',
              title: snap.playlist.name,
              ...room,
              ...taken,
            },
          ]
        : next;
    });
    void this.sendHome();
  }

  private sending?: Promise<void>;
  private sendAgain?: ReturnType<typeof setTimeout>;
  /** Hand over what waits, while no service runs here (`sendHome.ts`). */
  private sendHome(): Promise<void> {
    if (this.role !== 'operate' || !this.core) return Promise.resolve();
    this.sending ??= sendWaiting({
      list: this.waiting,
      may: () =>
        (this.hub.connected &&
          !this.hubRefused &&
          !(this.core.authority === 'fallback' && this.runsLive())) ||
        demoWithoutHub(),
      now: this.now,
      log: (level, text) => this.log(level, text),
      toast: (text, kind) => this.toast(text, kind),
      file: (hash) => this.files.get(hash),
      row: (it) =>
        itemTitle(it, {
          presentation: (id) => this.data.presentations.find((p) => p.id === id),
          media: (id) => this.data.media.find((m) => m.id === id),
        }),
      took: ({ what, entity }) => this.lib.applyOp({ k: 'upsert', key: listOf(what), entity }),
    }).finally(() => {
      this.sending = undefined;
      // Cut off, or added meanwhile: once more in a while. (When the hub comes back it is asked anyway.)
      clearTimeout(this.sendAgain);
      if (this.hub.connected && this.waiting.list.some((w) => w.kind !== 'ended' && w.state === 'waiting'))
        this.sendAgain = setTimeout(() => void this.sendHome(), SEND_AGAIN_MS);
    });
    return this.sending;
  }

  /** The hub left it out, and somebody has looked at both: `ours` goes over what is there, `theirs` stays. */
  private async decideWaiting(which: string, choice: 'ours' | 'theirs', key?: string): Promise<void> {
    const save = this.waiting.list.find((w) => w.id === which);
    if (save && isSave(save)) {
      const { decided } = await import('./decide.ts');
      const hubs = (this.lib.data[listOf(save.what)] as { id: string }[]).find(
        (x) => x.id === save.entity.id,
      );
      await this.waiting.update((l, id) => decided(l, which, choice, key, hubs, this.now(), id));
      void this.sendHome();
      return;
    }
    void this.waiting.update((l, id) =>
      l.flatMap((w): Waiting[] => {
        if (w.id !== which || w.state !== 'left-out') return [w];
        const done: Waiting = { ...w, state: 'confirmed', at: this.now() };
        if (choice === 'theirs' || w.kind !== 'fixes') return [{ ...done, let: true }];
        const decks = (w.left ?? []).flatMap((d) =>
          d.why === 'changed' && d.rev !== undefined && d.texts.length
            ? [
                {
                  id: d.deckId,
                  rev: d.rev,
                  texts: d.texts.map(({ ours, theirs, ...t }) => ({ ...t, text: ours, was: [theirs] })),
                },
              ]
            : [],
        );
        return decks.length
          ? [
              done,
              { id: id(), at: this.now(), state: 'waiting', kind: 'fixes', title: w.title, fixes: { decks } },
            ]
          : [done];
      }),
    );
    void this.sendHome();
  }

  // ------------------------------------------------------------------ state change, persistence

  private onCoreChange(): void {
    this.hub?.setLive?.(this.core?.view.mode === 'live');
    this.assertInvariants();
    this.afterChange();
    this.scheduleVm();
    if (this.role === 'operate') {
      void this.persist();
      const live = this.runsLive();
      if (this.wasLive && !live) this.readiness?.again();
      this.wasLive = live;
      this.keepWhileLive();
      this.tellAlone();
    } else this.saveShow();
  }

  /** What the hub was told runs here ('' : nothing); undefined: nothing was said since it came back. */
  private told?: string;
  /**
   * A service that this computer runs by itself is among those the other rooms see (design/39 §8): the hub is told of it, now
   * and then again, and has no part in it.
   */
  private tellAlone(again = false): void {
    if (!this.lib.settings.rooms || !this.hub.connected) return;
    const { held, show, view } = this.core;
    const pl = held && !show && view.mode === 'live' ? view.resolved?.playlist : undefined;
    const said = pl ? `${pl.id} ${pl.name}` : '';
    if (said === (this.told ?? '') && !(again && pl)) return;
    if (pl && !this.told) this.aloneSince = this.now();
    this.told = said;
    void api('/live/alone', {
      method: 'POST',
      json: pl ? { playlistId: pl.id, name: pl.name, at: this.aloneSince } : {},
    }).catch(() => {
      this.told = undefined;
    });
  }
  private aloneSince = 0;

  private runsLive(): boolean {
    return this.role === 'operate' && this.core?.view.mode === 'live';
  }

  /** Whether the library is on this computer only because a service runs (`keepWhileLive`). */
  private keptForLive?: boolean;
  /**
   * Without "Keep me signed in" the library is not kept on this computer, except while a service runs from it: after a
   * reload without the hub, the screens and the playlist are known from this copy alone. It goes when the service ends,
   * and at a start that finds none, once the hub has said so: not knowing never takes it away.
   */
  private keepWhileLive(): void {
    if (this.keep) return;
    const live = this.runsLive();
    if (live === this.keptForLive || !(live || this.keptForLive || this.stateKnown)) return;
    this.keptForLive = live;
    if (live) this.lib.save();
    else this.dropLibrary();
  }

  private dropLibrary(): void {
    if (this.runsLive()) return;
    void this.store.set(this.key(LIB_KEY), null).catch(() => undefined);
  }

  private showDeck?: ResolvedPlaylist;

  /** Keep a show on this computer, so a core that restarts, or a page that reloads, goes on with it. */
  private saveShow(): void {
    if (!this.core?.show) {
      if (!this.showDeck) return;
      this.showDeck = undefined;
      void this.store.set(this.key(SHOW_STATE_KEY), null).catch(() => undefined);
      void this.store.set(this.key(SHOW_DECK_KEY), null).catch(() => undefined);
      return;
    }
    const { resolved, cues, ...state } = this.core.view;
    if (!resolved) return;
    if (resolved !== this.showDeck) {
      this.showDeck = resolved;
      void this.store.set(this.key(SHOW_DECK_KEY), { resolved, cues }).catch(() => undefined);
    }
    void this.store.set(this.key(SHOW_STATE_KEY), { state, at: this.now() }).catch(() => undefined);
  }

  private async loadShow(): Promise<LiveState | undefined> {
    try {
      const got = await withTimeout(
        Promise.all([
          this.store.get<{ state: LiveState; at: number }>(this.key(SHOW_STATE_KEY)),
          this.store.get<{ resolved: ResolvedPlaylist; cues: Cue[] }>(this.key(SHOW_DECK_KEY)),
        ]),
        3000,
      );
      const [s, d] = got ?? [];
      if (!s || !d || this.now() - s.at > RESUME_HELD_MS) return undefined;
      const state = { ...s.state, resolved: d.resolved, cues: d.cues };
      if (!isLiveStateShape(state) || checkInvariants(state).length || state.mode !== 'live')
        return undefined;
      this.showDeck = d.resolved;
      return state;
    } catch {
      return undefined;
    }
  }

  /**
   * Invariants as code (design/25): a confirmed hub state that breaks them is resynced; a broken
   * authoritative state (fallback), or one that keeps breaking, asks for a clean restart.
   */
  private assertInvariants(): void {
    const c = this.core;
    if (!c) return;
    const s = c.authority === 'fallback' ? c.view : c.opt.confirmed;
    if (s === this.lastChecked) return;
    this.lastChecked = s;
    const v = checkInvariants(s);
    this.lastCheckedOk = v.length === 0;
    if (!v.length) return;
    this.log('error', `live state invariants failed: ${v.slice(0, 3).join('; ')}`);
    const now = this.now();
    this.invariantFailures = this.invariantFailures.filter((t) => now - t < 60_000);
    this.invariantFailures.push(now);
    if (c.authority === 'fallback' || this.invariantFailures.length > 3) {
      // Nothing broken is persisted (persist() keeps the last good snapshot), so the restarted core
      // resumes from the last state that passed (review item 17).
      this.onFatal?.(`invariants: ${v[0]}`);
      return;
    }
    this.hub.send({ t: 'live.resync' });
  }

  private afterChange(): void {
    if (!this.core || !this.drives()) return;
    const view = this.core.view;
    const resolved = view.mode === 'live' ? view.resolved : undefined;
    // A locally resolved service has no hub to fetch from: the fill waits for the next welcome (and
    // does not spend the fill budget on a dead origin).
    if (resolved && resolved.manifestId !== this.fillingManifest && this.hub.connected) {
      this.fillingManifest = resolved.manifestId;
      void this.fillOwnCache(ownCacheFiles(resolved), resolved.manifestId);
    }
  }

  private snapshot(): CoreSnapshot {
    const c = this.core;
    return {
      state: c.authority === 'fallback' ? c.view : c.opt.confirmed,
      authority: c.authority,
      pending: c.pendingCommands(),
      aids: this.processed.slice(-PROCESSED_MAX),
      at: this.now(),
      held: c.held || undefined,
      staleOnHub: c.held ? c.staleOnHub : undefined,
      alone: c.alone || undefined,
      service: c.service,
      taken: c.taken,
      began: c.authority === 'fallback' ? c.began : undefined,
    };
  }

  /**
   * The snapshot to persist: the current one when its state passes the invariants, otherwise the last
   * good one with a fresh time (so a restart within RESUME_AUTHORITY_MS still resumes the authority from
   * it), or nothing when there never was a good one. A broken state is never written over a good one.
   */
  private goodSnapshot(): CoreSnapshot | undefined {
    const snap = this.snapshot();
    const ok =
      snap.state === this.lastChecked ? this.lastCheckedOk : checkInvariants(snap.state).length === 0;
    if (ok) {
      this.lastGood = snap;
      this.brokenLogged = false;
      return snap;
    }
    if (!this.brokenLogged) {
      this.brokenLogged = true;
      this.log('error', 'live state failed the invariants: keeping the last good snapshot on disk');
    }
    return this.lastGood ? { ...this.lastGood, at: snap.at } : undefined;
  }

  /**
   * What is written on every change: the snapshot with its state slim (no copy, no cue list: as big as its other
   * fields whatever the service) and the copy's id when the state's copy is the one the hub gave this core; the
   * copy is saved once, in pieces, off this path. A copy that is not the hub's (a service held without the hub, the
   * operator's own offline resolve) is written whole as before.
   */
  private slim(snap: CoreSnapshot): CoreSnapshot {
    const st = snap.state;
    const held = this.hub.copies;
    if (st.mode !== 'live' || !st.resolved || held.id === undefined || st.resolved !== held.value)
      return snap;
    if (this.copySavedId !== held.id && this.copyWanted?.id !== held.id && this.copySavingId !== held.id) {
      this.copyCtl?.abort();
      this.copyWanted = { id: held.id, resolved: st.resolved, cues: st.cues };
      setTimeout(() => this.runCopySave(), COPY_SAVE_AFTER_MS);
    }
    // The authority's record is the only place its state is kept: whole until the copy is on this PC, then by name.
    if (snap.authority === 'fallback' && this.copySavedId !== held.id) return snap;
    return { ...snap, state: slimState(st) as unknown as LiveState, copy: held.id };
  }

  /** Save the wanted copy (see `slim`): a task of its own; a failure counts like a failed persist. */
  private runCopySave(): void {
    const w = this.copyWanted;
    if (!w) return;
    this.copyWanted = undefined;
    const ctl = new AbortController();
    this.copyCtl = ctl;
    this.copySavingId = w.id;
    void saveCopy(this.store, inRoom(COPY_SCOPE, this.room), w.id, w.resolved, w.cues, {
      signal: ctl.signal,
    }).then((r) => {
      if (this.copyCtl === ctl) {
        this.copyCtl = undefined;
        this.copySavingId = undefined;
      }
      if (r === 'saved' || r === 'present') this.copySavedId = w.id;
      else if (r === 'failed') this.persistFailures++;
    });
  }

  /** Persist the core snapshot (coalesced per task). Resolves once written. */
  persist(): Promise<void> {
    if (this.role !== 'operate' || !this.core) return Promise.resolve();
    if (this.persistQueued) return this.persistQueued;
    this.persistQueued = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        this.persistQueued = undefined;
        const snap = this.goodSnapshot();
        if (!snap) {
          resolve();
          return;
        }
        this.store
          .set(inRoom(CORE_KEY, this.room), this.slim(snap))
          .catch(() => {
            this.persistFailures++;
          })
          .finally(resolve);
      });
    });
    return this.persistQueued;
  }

  private remember(aid: string): void {
    if (this.processedSet.has(aid)) return;
    this.processedSet.add(aid);
    this.processed.push(aid);
    if (this.processed.length > PROCESSED_MAX) this.processedSet.delete(this.processed.shift()!);
  }

  // ------------------------------------------------------------------ operator service cache

  private retryCache(): void {
    const view = this.core?.view;
    const resolved = view?.mode === 'live' ? view.resolved : undefined;
    this.budgets.reset('cacheFill');
    if (!resolved) return;
    this.fillingManifest = resolved.manifestId;
    void this.fillOwnCache(ownCacheFiles(resolved), resolved.manifestId);
  }

  /**
   * Fill the operator's Cache API store from the manifest so it can serve files in fallback. The previous
   * fill's queue stops; of its downloads only those whose file left the manifest are cancelled, the rest
   * keep going and this fill joins them (the output's rule, review 2026-11-04 item 11).
   */
  private async fillOwnCache(files: { hash: string; bytes: number; mime: string }[], manifestId: string) {
    this.fillAbort?.abort();
    const cancelled = this.downloads.retain(new Set(files.map((f) => f.hash)));
    if (cancelled)
      this.log('info', `operator cache: ${cancelled} download(s) canceled (no longer in the manifest)`);
    if (this.budgets.exceeded('cacheFill')) {
      this.downloads.abortAll();
      this.log('warn', 'operator cache: fill budget exceeded; not retrying until the operator asks');
      // The numbers describe this manifest, not the previous service's finished fill (review item 27).
      this.ownCache = { ready: 0, total: files.length, failed: files.length, manifestId };
      this.scheduleVm();
      return;
    }
    const ac = new AbortController();
    this.fillAbort = ac;
    this.ownCache = { ready: 0, total: files.length, failed: 0, manifestId };
    this.scheduleVm();
    try {
      const p = await fillCache(
        this.files,
        files,
        (hash) =>
          this.downloads.run(hash, async (signal) => {
            const r = await fetch(fileUrl(hash), { credentials: 'same-origin', signal });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.blob();
          }),
        (pr) => {
          if (ac.signal.aborted) return;
          this.ownCache = { ready: pr.ready, total: pr.total, failed: pr.failed.length, manifestId };
          this.scheduleVm();
        },
        { concurrency: 3, signal: ac.signal },
      );
      if (p.failed.length) {
        this.log('warn', `operator cache: ${p.failed.length} files failed`);
        this.recordBudget('cacheFill', `${p.failed.length} files failed`);
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      this.log('warn', `operator cache fill: ${String(e)}`);
      this.recordBudget('cacheFill', String(e));
    }
  }

  // ------------------------------------------------------------------ notices

  private notTaken(reason: string): void {
    this.toast(`The service goes on without it: ${reason.replace(/^Cannot go live: /, '')}`, 'warn', 10_000);
  }

  private notice(n: LiveNotice): void {
    switch (n.kind) {
      case 'rejected': {
        this.log('warn', `${n.local ? 'not sent' : 'hub rejected'} ${n.command.k}: ${n.reason}`);
        this.recordBudget('rejected', `${n.command.k}: ${n.reason}`);
        // A goLive cancelled by End service (pressed after it, design/29 M8) is what the operator asked for.
        if (n.command.k === 'goLive' && n.reason === GOLIVE_ENDED_REASON) return;
        if (n.command.k === 'goLive' && n.command.take) {
          this.notTaken(n.reason);
          return;
        }
        if (n.command.k === 'goLive') this.post({ t: 'ui', e: { k: 'goLiveError', reason: n.reason } });
        else
          this.toast(
            n.local
              ? `Couldn’t run “${commandLabel(n.command)}”. Part of the command is missing or too long.`
              : `Couldn’t run “${commandLabel(n.command)}”. The hub didn’t accept it.`,
            'warn',
          );
        return;
      }
      case 'unavailable':
        if (n.command.k === 'goLive' && n.command.take) {
          this.notTaken(n.reason);
          return;
        }
        if (n.command.k === 'goLive') this.post({ t: 'ui', e: { k: 'goLiveError', reason: n.reason } });
        else this.toast(`Couldn’t run “${commandLabel(n.command)}”. ${n.reason}`, 'warn');
        return;
      case 'fallback-on':
        this.log('warn', 'hub lost: operator is now the authority (fallback bus)');
        this.recordBudget('fallback', 'hub lost while live');
        // Without a copy of the library the screens are not known, so none follows.
        this.toast(
          this.lib.settings.outputs.length
            ? 'The hub isn’t reachable: the service keeps running from this computer.'
            : 'The hub isn’t reachable: the service keeps running from this computer. The screens stay as they are because this computer has no saved list of screens.',
          'warn',
          8000,
        );
        return;
      case 'fallback-off':
        this.log('info', 'hub back: authority returned to the hub');
        this.toast('The hub is back and running the service again.', 'ok');
        // A conflict dialog still open (End service pressed while it asked) has nothing left to decide.
        this.post({ t: 'ui', e: { k: 'conflict' } });
        return;
      case 'hub-newer':
        this.log('warn', 'hub state newer than local: took the hub state');
        this.toast('The hub was further along in the service. This page follows it now.', 'warn', 8000);
        return;
      case 'conflict':
        this.post({
          t: 'ui',
          e: { k: 'conflict', open: true, hubPlaylist: n.hubPlaylist, localPlaylist: n.localPlaylist },
        });
        return;
      case 'ended-used':
        this.log('warn', 'a service that ended here goes on at the hub, and was used since');
        this.post({
          t: 'ui',
          e: {
            k: 'endedUsed',
            open: true,
            playlist: this.waiting.list.find((w) => w.kind === 'ended' && w.service === n.service)?.title,
          },
        });
        return;
      case 'local-live':
        if (n.alone) {
          this.log('info', `went live on this computer only: ${n.playlist}`);
          void this.persist();
          return;
        }
        this.log('warn', `went live from this computer without the hub: ${n.playlist}`);
        if (!demoWithoutHub())
          this.toast(
            `Running from this computer: ${n.playlist}. The screens follow this computer until End service.`,
            'warn',
            10_000,
          );
        void this.persist();
        return;
      case 'hub-back-held':
        this.log(
          'info',
          'hub back during a service started from this computer: the service stays on this computer',
        );
        this.toast(
          'The hub is back. This service keeps running from this computer until End service.',
          'info',
          10_000,
        );
        return;
      case 'held-ended':
        this.log('info', 'service started from this computer ended');
        if (n.alone && n.hubConnected) this.toast('Service ended.', 'ok', 4000);
        else
          this.toast(
            n.hubConnected
              ? 'Service ended. The hub takes over again.'
              : 'Service ended. The hub is still not reachable; this computer will run the screens until it’s back.',
            'ok',
            8000,
          );
        void this.persist();
        return;
      case 'adopt-too-large':
        this.log(
          'warn',
          `hand-back refused locally: the live state is ${formatBytes(n.bytes)}, over ${formatBytes(n.max)}; the service stays on this computer until End service`,
        );
        this.toast(
          `The hub is back, but this service is too large to hand back to it (${formatBytes(n.bytes)}). It keeps running from this computer until End service; the hub takes over after that.`,
          'warn',
          12_000,
        );
        // A conflict dialog that led here has nothing left to decide.
        this.post({ t: 'ui', e: { k: 'conflict' } });
        void this.persist();
        return;
    }
  }

  log(level: 'info' | 'warn' | 'error', text: string): void {
    this.post({ t: 'log', level, text: text.slice(0, 500) });
  }

  private toast(text: string, kind: 'info' | 'warn' | 'error' | 'ok', ms?: number): void {
    this.post({ t: 'toast', text, kind, ms });
  }

  // ------------------------------------------------------------------ search

  private runSearch(q: string, f: Parameters<SearchIndex['search']>[1]): SearchHit[] {
    this.search.update(this.data.presentations, this.data.media);
    return this.search.search(q, f).map(({ h: _h, t: _t, ...hit }) => hit);
  }

  // ------------------------------------------------------------------ view model

  private scheduleVm(): void {
    if (this.vmQueued) return;
    this.vmQueued = true;
    queueMicrotask(() => {
      this.vmQueued = false;
      this.flushVm();
    });
  }

  /** Post only the slices that changed since the last post. */
  flushVm(): void {
    const data = this.data;
    if (this.libReady && (this.posted.libRev !== this.lib.rev || this.posted.lib !== data)) {
      const prev = this.posted.lib;
      const patch = prev ? diffLibrary(prev, data) : null;
      if (!prev || this.posted.libRev < 0) {
        this.post({
          t: 'lib',
          rev: this.lib.rev,
          full: { data, source: this.lib.source },
          error: this.lib.error,
        });
      } else if (patch) this.post({ t: 'lib', rev: this.lib.rev, patch, error: this.lib.error });
      this.posted.lib = data;
      this.readiness?.lookSoon();
      this.keptDecks?.lookSoon();
      this.posted.libRev = this.lib.rev;
    }
    if (!this.core) return;
    const vm: ViewModelMsg = { t: 'vm' };
    let any = false;
    const view = this.core.view;
    if (view.resolved !== this.posted.resolved) {
      this.posted.resolved = view.resolved;
      this.posted.resolvedRev++;
      vm.resolved = { rev: this.posted.resolvedRev, value: view.resolved };
      any = true;
    }
    if (view.cues !== this.posted.cues) {
      this.posted.cues = view.cues;
      this.posted.cuesRev++;
      vm.cues = { rev: this.posted.cuesRev, value: view.cues };
      any = true;
    }
    const live: LiveSlice = {
      state: { ...view, resolved: undefined, cues: [] },
      resolvedRev: this.posted.resolvedRev,
      cuesRev: this.posted.cuesRev,
      authority: this.core.authority,
      reconcile: this.core.reconcile,
      pending: this.core.pendingCount,
      hubConnected: this.hub.connected,
      everConnected: this.everConnected,
      stateKnown: this.stateKnown,
      hubRefused: this.hubRefused,
      ownCache: this.ownCache,
      clock: { offset: this.hub.clock.offset, rtt: this.hub.clock.rtt, fallback: this.hub.clock.fallback },
      held: this.core.held,
      waiting: this.core.waiting,
      alone: this.core.alone,
    };
    const liveKey = liveSignature(live, view);
    if (liveKey !== this.posted.live) {
      this.posted.live = liveKey;
      vm.live = live;
      any = true;
    }
    if (this.health !== this.posted.health) {
      this.posted.health = this.health;
      vm.health = this.health;
      any = true;
    }
    if (this.hubUnsaved !== (this.posted.hubUnsaved ?? null)) {
      this.posted.hubUnsaved = this.hubUnsaved;
      vm.hubUnsaved = this.hubUnsaved;
      any = true;
    }
    if (this.roomsLive !== this.posted.rooms) {
      this.posted.rooms = this.roomsLive;
      vm.rooms = this.roomsLive;
      any = true;
    }
    if (this.readiness?.value !== this.posted.ready) {
      this.posted.ready = this.readiness?.value;
      vm.ready = this.readiness?.value;
      any = true;
    }
    if (this.keptDecks && this.keptDecks.value !== this.posted.kept) {
      this.posted.kept = this.keptDecks.value;
      vm.kept = this.keptDecks.value;
      any = true;
    }
    if (this.waiting.list !== this.posted.waiting) {
      this.posted.waiting = this.waiting.list;
      vm.waiting = forPage(this.waiting.list);
      any = true;
    }
    const ok = JSON.stringify(this.offline);
    if (ok !== this.offlinePosted) {
      this.offlinePosted = ok;
      vm.offline = this.offline;
      any = true;
    }
    const budgets = this.budgets.snapshot();
    const bk = JSON.stringify(budgets.map((b) => [b.kind, b.count, b.exceeded]));
    if (bk !== this.posted.budgets) {
      this.posted.budgets = bk;
      vm.budgets = budgets;
      any = true;
    }
    const stats = this.stats();
    const sk = JSON.stringify({
      ...stats,
      mainThreadStallMs: Math.round(stats.mainThreadStallMs / 250),
      endpoints: Object.fromEntries(
        Object.entries(stats.endpoints).map(([k, v]) => [
          k,
          { ...v, sinceRxMs: Math.round(v.sinceRxMs / 1000) },
        ]),
      ),
    });
    if (sk !== this.posted.stats) {
      this.posted.stats = sk;
      vm.stats = stats;
      any = true;
    }
    if (any) this.post(vm);
  }

  stats(): CoreStats {
    const endpoints: CoreStats['endpoints'] = {};
    for (const [id, d] of this.endpoints) endpoints[id] = d.info(this.fallback.isReady(id));
    return {
      generation: this.generation,
      mainThreadStallMs: Math.max(0, this.now() - this.lastTick),
      mainThreadStallMaxMs: this.stallMax,
      endpoints,
      persistFailures: this.persistFailures,
    };
  }
}

const isTaken = (t: unknown): t is Taken =>
  typeof (t as Taken | undefined)?.service === 'string' && Number.isFinite((t as Taken).seq);

/** Changes in the live slice that matter to the UI (the state object identity covers the reducer). */
function liveSignature(l: LiveSlice, view: LiveState): string {
  return [
    view.seq,
    stateId(view),
    l.resolvedRev,
    l.cuesRev,
    l.authority,
    l.reconcile,
    l.pending,
    l.hubConnected,
    l.everConnected,
    l.stateKnown,
    l.hubRefused,
    l.ownCache.ready,
    l.ownCache.total,
    l.ownCache.failed,
    l.ownCache.manifestId,
    Math.round(l.clock.offset),
    Math.round(l.clock.rtt),
    l.clock.fallback,
    l.held,
    l.waiting,
    l.alone,
  ].join('|');
}

const ids = new WeakMap<object, number>();
let nextStateId = 1;
/** Identity of a state object (optimistic views change identity without changing seq). */
function stateId(s: LiveState): number {
  let n = ids.get(s);
  if (!n) {
    n = nextStateId++;
    ids.set(s, n);
  }
  return n;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
