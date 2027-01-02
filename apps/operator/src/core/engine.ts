import { fromFollower, wireEndpoint } from '@ordo/client/peerBus.ts';
import { CacheApiStore, type JsonStore } from '@ordo/cache';
import {
  ErrorBudget,
  FallbackHost,
  demoHubMode,
  demoWithoutHub,
  fileUrl,
  HubConnection,
  api,
  setApiApp,
  setApiPerson,
  setApiRoom,
  type ClientMessageBody,
} from '@ordo/client';
import {
  type LiveCommand,
  type LiveEvent,
  type LiveState,
  localDigest,
  newId,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
  resolvePlaylist,
  type Take,
  withCarried,
} from '@ordo/domain';
import { actionToEvent, checkInvariants } from '@ordo/live-state';
import {
  BYE_ACCESS,
  type LibrarySnapshot,
  type LibrarySnapshotDelta,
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
import { LiveCore } from '../lib/liveCore.ts';
import { personHeader } from '../lib/personHeader.ts';
import { SearchIndex } from '../lib/search.ts';
import { withTimeout } from '../lib/withTimeout.ts';
import { callCommand } from './callCommand.ts';
import { ChangesHere } from './changesHere.ts';
import { DeckShows } from './deckShows.ts';
import { GoingLive, savedCopyAgo } from './goingLive.ts';
import { getFile, KeptDeckFiles } from './keptDecks.ts';
import { LibraryStore } from './libraryStore.ts';
import { fileNames, localPlaylist, localResolveCaps, ownCacheFiles, showFiles } from './localResolve.ts';
import { Notices } from './notices.ts';
import { OfflineFiles } from './offlineFiles.ts';
import { OwnCache } from './ownCache.ts';
import type { Log, Post, Toast } from './parts.ts';
import type { CallName, CoreStats, MainToCore, SearchHit, Source, WeekendAnswer } from './protocol.ts';
import { Readiness } from './ready.ts';
import { ChangesPoll } from './changesPoll.ts';
import { type CoreSnapshot, RESUME_AUTHORITY_MS, RESUME_HELD_MS, SavedCore } from './savedCore.ts';
import { StallWatch } from './stallWatch.ts';
import { CORE_KEY, inRoom, KEPT_DECKS_KEY, LIB_KEY, READY_KEY, scoped } from './storeKeys.ts';
import { type Slices, ViewModel } from './viewModel.ts';
import type { WaitingList } from './waiting.ts';
import { WindowPorts } from './windowPorts.ts';

/** GO lead: two frames at 60 Hz. */
export const GO_LEAD_MS = 33;
/** An iPad's name on the bus: never an output's id. */
const PEER = '~';

export { CORE_KEY, savedCopyAgo };
export type { CoreSnapshot };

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

/**
 * The operator's core (design/25): everything that is not DOM. Runs in the core worker; the main thread
 * renders the view model it posts and forwards actions. Nothing here touches window or document.
 *
 * This class starts the core, takes the messages and the actions, and says what happens at a change of the live state.
 * What has a state of its own is a part in a file of its own, given what it needs (`parts.ts`).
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
  /** Runs in Decks only. */
  private readonly poll: ChangesPoll;
  private readiness?: Readiness;
  private keptDecks?: KeptDeckFiles;
  readonly search = new SearchIndex();
  readonly budgets = new ErrorBudget(CORE_BUDGETS);
  private commands = new Map<string, LiveCommand>();
  private clearGuard = new DoublePressGuard(2000);
  private clearTimer?: ReturnType<typeof setTimeout>;

  // the parts, each with a state of its own
  private readonly changes: ChangesHere;
  private readonly goingLive: GoingLive;
  private readonly offlineFiles: OfflineFiles;
  private readonly ownCache: OwnCache;
  private readonly ports: WindowPorts;
  private readonly saved: SavedCore;
  private readonly shows: DeckShows;
  private readonly notices: Notices;
  private readonly vm: ViewModel;

  private health: Record<string, OutputHealthEntry> = {};
  private hubUnsaved: number | null = null;
  private roomsLive?: RoomLive[];
  private room?: string;
  private launched = false;
  /** The hub has sent a live state since this core started. */
  private stateKnown = false;
  /** How often the hub's state came after a connection: what ran before it is no news (`look`). */
  private looks = 0;
  private newLook = false;
  private lastConnected = new Map<string, boolean>();
  private everConnected = false;
  /** The downloads in flight of the service cache and of the offline files. */
  private readonly downloads = new SharedDownloads<Blob>();
  private processed: string[] = [];
  private processedSet = new Set<string>();
  private started = false;
  private readonly stall = new StallWatch({
    now: () => this.now(),
    log: (level, text) => this.log(level, text),
  });
  private lastChecked?: LiveState;
  private lastCheckedOk = true;
  private invariantFailures: number[] = [];
  /** The hub refused the credentials (expired session): not a hub loss (review item 5). */
  private hubRefused?: 'unauthorized' | 'forbidden';
  /** Ask the supervisor for a clean restart (set by the worker entry). */
  onFatal?: (reason: string) => void;
  private timers: ReturnType<typeof setInterval>[] = [];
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
    const onChange = () => this.scheduleVm();
    const log: Log = (level, text) => this.log(level, text);
    const toast: Toast = (text, kind, ms) => this.toast(text, kind, ms);
    this.lib = new LibraryStore({
      fetchSnapshot: () => api<LibrarySnapshot>(ROUTES.snapshot),
      fetchChanges: (since, signal) =>
        api<LibrarySnapshotDelta | LibrarySnapshot>(`${ROUTES.snapshot}?since=${since}`, { signal }),
      fetchSettings: () => api<Settings>(ROUTES.settings),
      cacheGet: () => this.store.get<LibraryData>(this.key(LIB_KEY)),
      keepsTokens: () => this.opensToRun,
      cacheSet: async (d) => {
        if (this.keep || this.runsLive()) await this.store.set(this.key(LIB_KEY), d);
      },
      onChange,
    });
    this.poll = new ChangesPoll({
      read: (signal) => this.lib.catchUp(signal),
      // The page asks who is signed in; the socket, if it ever gets through, is refused on its own account.
      onRefused: () => this.post({ t: 'hub', e: 'auth', reason: 'unauthorized' }),
      onChange,
      now,
    });
    // `init` chooses the store: a guest has one of their own.
    const kept = {
      get: <T>(k: string) => this.store.get<T>(k),
      set: (k: string, v: unknown) => this.store.set(k, v),
      delete: (k: string) => this.store.delete(k),
    };
    this.changes = new ChangesHere({
      store: kept,
      lib: this.lib,
      role: () => this.role,
      room: () => this.room,
      hub: () => this.hub,
      hubRefused: () => !!this.hubRefused,
      core: () => this.core,
      runsLive: () => this.runsLive(),
      files: () => this.files,
      resolveLocal: (id) => this.resolveLocal(id),
      now,
      log,
      toast,
      onChange,
      onFiles: () => this.readiness?.lookSoon(),
    });
    this.goingLive = new GoingLive({
      hub: () => this.hub,
      core: () => this.core,
      data: () => this.data,
      waiting: () => this.waiting.list,
      sendHome: () => this.changes.sendHome(),
      submit: (cmd, aid) => this.submit(cmd, aid),
      notTaken: (reason) => this.notices.notTaken(reason),
      takenLater: (name) => this.notices.takenLater(name),
      post,
      log,
    });
    this.offlineFiles = new OfflineFiles({
      store: () => this.store,
      room: () => this.room,
      files: () => this.files,
      downloads: this.downloads,
      resolveLocal: (id) => this.resolveLocal(id),
      connected: () => this.hub.connected,
      now,
      log,
      onChange,
    });
    this.ownCache = new OwnCache({
      files: () => this.files,
      downloads: this.downloads,
      connected: () => this.hub.connected,
      budgets: this.budgets,
      recordBudget: (kind, detail) => this.recordBudget(kind, detail),
      log,
      onChange,
    });
    this.ports = new WindowPorts({
      fallback: this.fallback,
      hubRefused: () => !!this.hubRefused,
      now,
      post,
      log,
      onChange,
    });
    this.saved = new SavedCore({
      store: () => this.store,
      room: () => this.room,
      copies: () => this.hub.copies,
      snapshot: () => this.snapshot(),
      holds: (s) => (s === this.lastChecked ? this.lastCheckedOk : checkInvariants(s).length === 0),
      log,
    });
    this.shows = new DeckShows({
      role: () => this.role,
      core: () => this.core,
      data: () => this.data,
      resolveLocal: (id, given, shown) => this.resolveLocal(id, given, shown),
      files: () => this.files,
      store: () => this.store,
      key: (k) => this.key(k),
      now,
      hubNow: () => this.hub.clock.now(),
      at: () => this.at(),
      post,
      toast,
    });
    this.notices = new Notices({
      post,
      log,
      toast,
      recordBudget: (kind, detail) => this.recordBudget(kind, detail),
      screens: () => this.lib.settings.outputs.length,
      waiting: () => this.waiting.list,
      persist: () => this.persist(),
    });
    this.vm = new ViewModel({
      post,
      library: () => ({
        data: this.data,
        rev: this.lib.rev,
        source: this.lib.source,
        error: this.lib.error,
      }),
      onLibrary: () => {
        this.readiness?.lookSoon();
        this.keptDecks?.lookSoon();
      },
      slices: () => this.slices(),
    });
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
    this.fallback.on('event', ({ outputId, event, id }) => this.core?.externalEvent(event, outputId, id));
    this.fallback.on('ready', ({ outputId, appliedSeq }) => this.ports.onReady(outputId, appliedSeq));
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
      this.vm.libraryReady();
    });
    let snap: CoreSnapshot | undefined;
    if (this.role === 'operate') {
      [snap] = await Promise.all([this.saved.load(), withTimeout(this.waiting.load(), 1500)]);
    }
    for (const id of snap?.aids ?? []) this.remember(id);
    const seed = snap?.state.mode === 'live' ? snap.state : undefined;
    const show = this.role === 'edit' ? await this.shows.load() : undefined;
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
        onNotice: (n) => this.notices.notice(n),
        resolveLocal: (playlistId, given) => this.resolveLocal(playlistId, given),
        mayTakeOver: () => this.screensHere(),
        // A show in Decks plays in a window of its own, which is none of the church's screens.
        audioMaster: () =>
          this.role === 'edit'
            ? undefined
            : this.lib.settings.outputs.find((o) => o.audioMaster && o.kind !== 'stage')?.id,
        now: this.now,
        onEnded: (e) => this.changes.onEndedHere(e),
        onEndedThere: (service) => this.changes.onEndedThere(service),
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
    this.offlineFiles.load();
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
      this.changes.leftRunning = snap;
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
    if (this.role === 'operate') this.core.endedBefore(this.changes.endedWaiting());
    if (!this.guest) {
      this.wireHub();
      this.hub.start();
      void this.lib.load();
      this.pollWhileDown();
    }
    this.timers.push(
      setInterval(() => this.watch(), 250),
      setInterval(() => this.ports.watchBus(), 2000),
      setInterval(() => this.tellAlone(true), TELL_ALONE_MS),
    );
    this.scheduleVm();
    this.post({ t: 'ready', generation: this.generation });
  }

  dispose(): void {
    this.goingLive.dispose();
    for (const t of this.timers) clearInterval(t);
    this.poll.stop();
    this.ownCache.dispose();
    this.hub?.stop();
    this.core?.dispose();
    this.fallback.dispose();
    this.changes.dispose();
    this.readiness?.dispose();
    this.keptDecks?.dispose();
  }

  /**
   * Whether this computer goes on with the service when the hub is gone (design/39 §8): not when the room's screens are
   * open and none of them from here. Without a screen anywhere there is nobody else to do it.
   */
  private screensHere(): boolean {
    if (this.launched || this.ports.heard()) return true;
    return !Object.values(this.health).some((e) => e.connected);
  }

  private key(k: string): string {
    return inRoom(scoped(k, this.scope), this.room);
  }

  /** Decks asks for changes while no socket brings them, and somebody is signed in. */
  private pollWhileDown(): void {
    if (!this.decks || this.guest || demoWithoutHub()) return;
    if (this.hub.connected || this.hubRefused) this.poll.stop();
    else this.poll.start();
  }

  private wireHub(): void {
    const h = this.hub;
    h.on('status', ({ connected }) => {
      this.log(connected ? 'info' : 'warn', connected ? 'hub connected' : 'hub disconnected');
      if (!connected && this.everConnected) this.recordBudget('socket', 'hub socket dropped');
      this.everConnected ||= connected;
      this.newLook = connected;
      // What a hub that is gone last said about its disk is no longer news; it says it again when it is back.
      if (!connected) this.hubUnsaved = null;
      this.core.onStatus(connected);
      this.pollWhileDown();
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
      if (this.newLook) this.looks++;
      this.newLook = false;
      this.core.onState(m.state, m.service);
      this.changes.endLeftRunning();
      void this.changes.sendHome();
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
        if (e.connected && !was) this.ports.needPort(id);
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
      if (authority) this.ports.recallAll();
      this.post({ t: 'hub', e: 'auth', reason });
      this.pollWhileDown();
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
      case 'hub.retry':
        this.hub.retry();
        this.poll.soon();
        return;
      case 'hub.ask':
        this.poll.soon();
        return;
      case 'hub.resume':
        // Signed in again: reconnect now. The grace applies again only if the hub is really gone.
        this.hubRefused = undefined;
        this.core?.setHubRefused(false);
        this.hub.resume();
        this.pollWhileDown();
        this.scheduleVm();
        return;
      case 'bus.port':
        this.ports.onPort(m.outputId, m.port, 'port');
        return;
      case 'bus.relay':
        this.ports.onPort(m.outputId, m.port, 'relay');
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
        this.ports.drop(m.outputId);
        return;
      case 'tick':
        this.stall.tick(!!m.hidden);
        this.poll.setHidden(!!m.hidden);
        return;
      case 'lib.op': {
        if (this.changes.keptHere(m.op)) return;
        this.vm.flush(); // post anything older first, so moving the baseline below loses nothing
        // The baseline moves only once the library was posted in full: before that, the first full post
        // carries the op (the main thread applied it already, so it is not lost there either), and moving
        // it early would make the cached copy, arriving later, look like a removal (review item 26).
        const posted = this.vm.hasLibrary;
        this.lib.applyOp(m.op);
        if (posted) this.vm.pageWrote(m.op);
        return;
      }
      case 'save':
        void this.changes.keepHere(m.saves).then(() => this.post({ t: 'saved', reqId: m.reqId }));
        return;
      case 'weekend.pack':
      case 'weekend.open':
        void (m.t === 'weekend.pack' ? this.changes.packWeekend() : this.changes.openWeekend(m.file))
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
        this.vm.libraryReady();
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
        this.ownCache.retry(this.running());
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
      this.shows.start(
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
      void this.shows.lacks(String(args[0]), args[1] as Presentation | undefined);
      return;
    }
    if (name === 'updateShow') {
      this.shows.update(String(args[0]));
      return;
    }
    if (name === 'reportEnded') {
      // Of a show on a TV, which has no port to report over.
      const e = args[0] as { k: 'media.ended' | 'audio.ended'; cueIndex: number; startedAt: number };
      if (this.core.show) this.core.externalEvent({ ...e, at: this.hub.clock.now() });
      return;
    }
    if (name === 'afterNext') {
      if (this.core.show) this.shows.afterNext(Number(args[0]));
      return;
    }
    if (!this.drives()) return;
    const hubNow = this.hub.clock.now();
    switch (name) {
      case 'clear': {
        const layer = args[0] as Extract<LiveEvent, { k: 'clear' }>['layer'];
        if (layer === 'all') this.dispatch({ id: 'clearAll' }, 'ui', aid);
        else this.submit({ k: 'clear', layer, at: this.at() }, aid);
        return;
      }
      case 'goLive':
        void this.goingLive.goLive(String(args[0]), aid, args[1] ? String(args[1]) : undefined);
        return;
      case 'take':
        void this.goingLive.take(args[0] as Take, aid);
        return;
      case 'goLiveSaved':
        this.goingLive.takeSaved(String(args[0]));
        return;
      case 'endService':
        this.goingLive.endPrep();
        this.submit({ k: 'endService', at: this.at() }, aid);
        return;
      case 'endShow':
        if (this.core.show) this.submit({ k: 'endService', at: this.at() }, aid);
        return;
      case 'resolveConflict':
        this.core.resolveConflict(args[0] === 'local' ? 'local' : 'hub');
        return;
      case 'resolveEnded':
        this.core.resolveEnded(args[0] === 'end' ? 'end' : 'follow');
        return;
      case 'decideWaiting':
        void this.changes.decideWaiting(
          String(args[0]),
          args[1] === 'ours' ? 'ours' : 'theirs',
          args[2] === undefined ? undefined : String(args[2]),
        );
        return;
      case 'oldFixes':
        this.changes.addOldFixes(args[0]);
        return;
      case 'readyLook':
        void this.readiness?.look();
        return;
      case 'readyGet':
        void this.readiness?.get();
        return;
      case 'sendHome':
        void this.changes.sendHome();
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
      case 'offlineCheck':
        void this.offlineFiles
          .offlineCheck(String(args[0]))
          .then((result) => this.post({ t: 'ui', e: { k: 'offlineCheck', result } }));
        return;
      case 'offlineDownload':
        void this.offlineFiles.offlineDownload(String(args[0]));
        return;
      case 'offlineCancel':
        this.offlineFiles.cancel(String(args[0]));
        return;
      default: {
        const cmd = callCommand(name, args, () => this.at(), hubNow);
        if (cmd) this.submit(cmd, aid);
      }
    }
  }

  // ------------------------------------------------------------------ shows, and what is resolved here

  /** Whether presses act here: the operator's core always, an editor's only while it runs a show (design/31). */
  private drives(): boolean {
    return this.role === 'operate' || !!this.core?.show;
  }

  private startKeptDecks(): void {
    this.keptDecks = new KeptDeckFiles({
      store: this.store,
      key: () => this.key(KEPT_DECKS_KEY),
      needs: (id) => {
        const deck = this.data.presentations.find((p) => p.id === id);
        if (!deck) return undefined;
        const resolved = this.shows.resolveShow(deck, false);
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
            ...localPlaylist(withCarried(playlist, d.settings), d),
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

  // ------------------------------------------------------------------ watchdog, budgets

  private watch(): void {
    this.stall.watch();
    this.scheduleVm();
  }

  private recordBudget(kind: string, detail: string): void {
    const r = this.budgets.record(kind, detail);
    if (r.exceeded) this.log('error', `error budget exceeded: ${kind} (${r.count} in the window): ${detail}`);
    this.scheduleVm();
  }

  // ------------------------------------------------------------------ what waits for the hub (design/42)

  get waiting(): WaitingList {
    return this.changes.waiting;
  }

  /** The library as it is here: the hub's copy with what waits for the hub on top. */
  get data(): LibraryData {
    return this.changes.data;
  }

  private startReadiness(): void {
    this.readiness = new Readiness({
      store: this.store,
      key: inRoom(READY_KEY, this.room),
      playlists: () => this.data.playlists,
      files: (id) => ownCacheFiles(this.resolveLocal(id)),
      has: (hash) => this.files.has(hash),
      download: (id) => this.offlineFiles.offlineDownload(id),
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

  // ------------------------------------------------------------------ state change, persistence

  private wasLive = false;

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
    } else this.shows.save();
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
    this.ownCache.follow(this.running());
  }

  /** The copy of the service that is live. */
  private running(): ResolvedPlaylist | undefined {
    const view = this.core?.view;
    return view?.mode === 'live' ? view.resolved : undefined;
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

  /** Persist the core snapshot (coalesced per task). Resolves once written. */
  persist(): Promise<void> {
    if (this.role !== 'operate' || !this.core) return Promise.resolve();
    return this.saved.persist();
  }

  private remember(aid: string): void {
    if (this.processedSet.has(aid)) return;
    this.processedSet.add(aid);
    this.processed.push(aid);
    if (this.processed.length > PROCESSED_MAX) this.processedSet.delete(this.processed.shift()!);
  }

  // ------------------------------------------------------------------ log and toasts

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
    this.vm.schedule();
  }

  private slices(): Slices | undefined {
    if (!this.core) return undefined;
    return {
      view: this.core.view,
      live: {
        authority: this.core.authority,
        reconcile: this.core.reconcile,
        pending: this.core.pendingCount,
        hubConnected: this.hub.connected,
        everConnected: this.everConnected,
        stateKnown: this.stateKnown,
        look: `${this.generation}:${this.looks}`,
        hubRefused: this.hubRefused,
        hubAnswers: this.poll.answers,
        ownCache: this.ownCache.value,
        clock: {
          offset: this.hub.clock.offset,
          rtt: this.hub.clock.rtt,
          fallback: this.hub.clock.fallback,
        },
        held: this.core.held,
        waiting: this.core.waiting,
        alone: this.core.alone,
      },
      health: this.health,
      hubUnsaved: this.hubUnsaved,
      rooms: this.roomsLive,
      ready: this.readiness?.value,
      kept: this.keptDecks?.value,
      waiting: this.waiting.list,
      offline: this.offlineFiles.value,
      budgets: this.budgets.snapshot(),
      stats: this.stats(),
    };
  }

  stats(): CoreStats {
    return {
      generation: this.generation,
      mainThreadStallMs: this.stall.current(),
      mainThreadStallMaxMs: this.stall.max,
      endpoints: this.ports.info(),
      persistFailures: this.saved.failures,
    };
  }
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
