import { api, type ClientMessageBody, Emitter, type RtcSignalIn } from '@ordo/client';
import {
  type LiveEvent,
  type LiveState,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
  type TimerSpec,
  decksOf,
  mapDecks,
} from '@ordo/domain';
import { settleTextEdits } from '@ordo/live-state';
import { APP_VERSION, BYE_ACCESS, type OutputHealthEntry } from '@ordo/protocol';
import type { Action } from '@ordo/surfaces';
import { CoreClient } from '../core/client.ts';
import type { CallName, Source, ViewModelMsg } from '../core/protocol.ts';
import { applyCoreLibrary, connectLibrary, settings, upsertLocal, useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import {
  askQuietly,
  hasAccounts,
  keepsCopy,
  opensToRun,
  refreshSession,
  roleOf,
  scopeNow,
  setRunning,
  thisApp,
  useSession,
} from '../state/session.ts';
import { saveSettingsFields } from '../state/settingsDrafts.ts';
import { errorText, toast } from '../state/toasts.ts';
import { rememberMessage, useUi } from '../state/ui.ts';
import { deviceProfile } from '../lib/capabilities.ts';
import { hotfixedSections } from '../lib/liveHotfix.ts';
import { RecoveringGate } from '../lib/recovering.ts';
import { holdBakesForGoLive } from './bakeHold.ts';
import { log, logLines } from './log.ts';
import { thumbs } from './thumbs.ts';

export { APP_VERSION };
export const MUTE_DB = -96;
/** The level Unmute goes to where none was seen before the mute: quiet on purpose. */
const UNKNOWN_LEVEL_DB = -20;
export const isMuted = (masterDb: number): boolean => masterDb <= MUTE_DB + 1;
/** What a show (design/31) takes from keys and buttons; the rest belongs to the booth's service. */
const SHOW_ACTIONS: ReadonlySet<Action['id']> = new Set([
  'go',
  'next',
  'prev',
  'firstSlide',
  'lastSlide',
  'goToSlideItem',
  'mediaPlayPause',
  'mediaRestart',
  'toggleBlankText',
  'toggleBlack',
]);
const SUPERVISION_MS = 500;
/** After a restart of the hub its pages ask who they are over this long, not all at once. */
const ASK_WITHIN_MS = 3000;
const ASK_AGAIN_MS = 10_000;

type Hooks = {
  launch?: () => void;
  relaunch?: () => void;
  onHealth?: (h: Record<string, OutputHealthEntry>) => void;
  onRtc?: (m: RtcSignalIn) => void;
  onLiveChange?: (s: LiveState) => void;
};

/** The hub as the main thread sees it: the socket lives in the core worker. */
export class HubProxy extends Emitter<{ welcome: { appVersion: string }; bye: { reason: string } }> {
  private core: CoreClient;
  constructor(core: CoreClient) {
    super();
    this.core = core;
  }
  get connected(): boolean {
    return useLive.getState().hubConnected && this.core.alive;
  }
  send(m: ClientMessageBody): boolean {
    if (!this.connected) return false;
    return this.core.hubSend(m);
  }
}

/** Test mode: `?test=1` in the URL or localStorage `ordo.test` = 1 (chaos hooks on window.__ordo). */
export function testMode(): boolean {
  try {
    if (new URLSearchParams(location.search).get('test') === '1') return true;
    return localStorage.getItem('ordo.test') === '1';
  } catch {
    return false;
  }
}

/**
 * Main-thread facade of the operator core (design/25). The hub socket, live state, fallback bus, library
 * and cache fill run in the core worker; this class turns UI calls into posted actions and the worker's
 * view model into the zustand read models (useLive, useLibrary). Its public API is what it was when the
 * controller ran on the main thread, so views did not change.
 */
export class Controller {
  readonly core: CoreClient;
  readonly hub: HubProxy;
  readonly hooks: Hooks = {};
  private resolved?: ResolvedPlaylist;
  private resolvedRev = -1;
  private cues: LiveState['cues'] = [];
  private cuesRev = -1;
  private lastResolvedId?: string;
  private watch?: ReturnType<typeof setInterval>;
  private recoveringGate = new RecoveringGate(SUPERVISION_MS);
  private offs: (() => void)[] = [];
  private asking?: ReturnType<typeof setTimeout>;
  private stopped = false;

  readonly role: 'operate' | 'edit';
  constructor(
    role: 'operate' | 'edit',
    factory: () => Worker = () =>
      new Worker(new URL('../core/core.worker.ts', import.meta.url), { type: 'module', name: 'ordo-core' }),
  ) {
    this.role = role;
    const test = testMode();
    this.core = new CoreClient(role, APP_VERSION, factory, {
      test,
      home: {
        app: thisApp(),
        scope: scopeNow(),
        keep: keepsCopy(useSession.getState().me),
        opensToRun: opensToRun(),
      },
    });
    this.hub = new HubProxy(this.core);
    const c = this.core;
    connectLibrary({ op: (op) => c.libOp(op), reload: () => c.reloadLibrary() });
    thumbs.supervise(c.sup);
    const opened = Date.now();
    let connected = false;
    this.offs.push(
      c.on('vm', (m) => this.applyVm(m)),
      c.on('lib', (m) => applyCoreLibrary(m)),
      c.on('log', ({ level, text }) => log(level, text)),
      c.on('toast', ({ text, kind, ms }) => toast(text, kind, ms)),
      c.on('ui', (e) => {
        if (e.k === 'clearAllUntil') useLive.setState({ clearAllUntil: e.until });
        else if (e.k === 'conflict')
          useLive.setState({
            conflict: e.open ? { hubPlaylist: e.hubPlaylist, localPlaylist: e.localPlaylist } : undefined,
          });
        else if (e.k === 'goLiveError') useLive.setState({ goLiveError: e.reason });
        else if (e.k === 'goLivePrepare') useLive.setState({ goLivePrepare: e.p });
        else if (e.k === 'offlineCheck')
          useLive.setState((s) => ({
            offlineChecks: { ...s.offlineChecks, [e.result.playlistId]: e.result },
          }));
      }),
      c.on('welcome', (w) => {
        // The first one comes with the page, which has just asked.
        const back = connected || Date.now() - opened > ASK_AGAIN_MS;
        connected = true;
        if (useSession.getState().status !== 'ready') void refreshSession();
        else if (back && hasAccounts()) this.askSoon(Math.random() * ASK_WITHIN_MS);
        this.hub.emit('welcome', w);
      }),
      c.on('bye', (b) => {
        this.hub.emit('bye', b);
        // What this person may open changed (design/34): the page asks who it is now; the core reconnects by itself.
        if (b.reason === BYE_ACCESS) void refreshSession();
      }),
      // The hub refused the session (expired, logged out elsewhere): not a hub loss. Ask the hub who we
      // are, which routes to the sign-in view; once signed in, the core reconnects at once (review item 5).
      c.on('auth', ({ reason }) => {
        log('warn', `hub refused this operator's session (${reason}); sign in again`);
        void refreshSession();
      }),
      c.on('rtc', (m) => this.hooks.onRtc?.(m)),
      c.on('ready', ({ generation, restart }) => {
        if (restart) {
          log('warn', `operator core recovered (generation ${generation}); state restored, ports re-offered`);
          toast('ordo restarted a part of itself. Nothing was lost.', 'warn', 6000);
        }
        this.updateSupervision();
      }),
      c.on('supervisor', ({ name, reason, gaveUp }) => {
        log(
          gaveUp ? 'error' : 'warn',
          `${name} worker ${gaveUp ? 'stopped (restart budget spent)' : 'restarted'}: ${reason}`,
        );
        this.updateSupervision();
      }),
    );
    // The last level seen unmuted, whoever set or muted it: what Unmute on this computer goes back to.
    const rememberLevel = () => {
      const { loaded, data } = useLibrary.getState();
      const db = data.settings.audio.masterDb;
      if (loaded && !isMuted(db) && useUi.getState().unmuteDb !== db) useUi.setState({ unmuteDb: db });
    };
    rememberLevel();
    this.offs.push(useLibrary.subscribe(rememberLevel));
    // Signed in again after a refusal, or as one that may run the service: reconnect the core's hub socket now instead of
    // at its slow retry.
    let was = signedInRole();
    this.offs.push(
      useSession.subscribe((s) => {
        const now = signedInRole();
        if (now) this.core.setKeep(keepsCopy(s.me), opensToRun());
        // In Decks the library goes from this computer as soon as the hub says that the sign-in ended (state/copies.ts).
        else if (thisApp() === 'decks' && s.status === 'ready') this.core.setKeep(false);
        if (now && now !== was && useLive.getState().hubRefused) this.core.hubResume();
        was = now;
      }),
    );
    this.watch = setInterval(() => this.updateSupervision(), SUPERVISION_MS);
    if (test) installTestHooks(this);
  }

  /**
   * The hub was away, or this computer slept: what this sign-in may open can have changed, and nobody could tell the page.
   * (Without accounts a PIN opens what it always has.)
   * Not while a service runs from here: the hub has just taken this page back as one that may run it.
   */
  private askSoon(after: number): void {
    clearTimeout(this.asking);
    this.asking = setTimeout(async () => {
      const busy = this.role === 'operate' && this.state.mode === 'live';
      const said = !busy && (await askQuietly());
      // Away again: it asks when the hub is back.
      if (!said && !this.stopped && useLive.getState().hubConnected) this.askSoon(ASK_AGAIN_MS);
    }, after);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.asking);
    connectLibrary(undefined);
    clearInterval(this.watch);
    for (const off of this.offs) off();
    this.core.dispose();
  }

  get state(): LiveState {
    return useLive.getState().state;
  }

  // ---- view model → read models ----

  private applyVm(m: ViewModelMsg): void {
    if (m.resolved) {
      this.resolved = m.resolved.value;
      this.resolvedRev = m.resolved.rev;
    }
    if (m.cues) {
      this.cues = m.cues.value;
      this.cuesRev = m.cues.rev;
    }
    const patch: Partial<ReturnType<typeof useLive.getState>> = {};
    if (m.live) {
      const l = m.live;
      // Re-attach the big immutable parts posted by revision (identity is kept for React memos).
      const resolved = l.resolvedRev === this.resolvedRev ? this.resolved : undefined;
      const cues = l.cuesRev === this.cuesRev ? this.cues : [];
      patch.state = { ...l.state, resolved, cues };
      patch.authority = l.authority;
      patch.reconcile = l.reconcile;
      patch.pending = l.pending;
      patch.hubConnected = l.hubConnected;
      patch.everConnected = l.everConnected;
      patch.stateKnown = l.stateKnown;
      patch.hubRefused = l.hubRefused;
      patch.ownCache = l.ownCache;
      patch.held = l.held;
      patch.clock = { offset: l.clock.offset, rtt: l.clock.rtt };
    } else if (m.resolved || m.cues) {
      const s = useLive.getState().state;
      patch.state = { ...s, resolved: this.resolved, cues: this.cues };
    }
    if (m.health) patch.health = m.health;
    if (m.hubUnsaved !== undefined) patch.hubUnsaved = m.hubUnsaved ?? undefined;
    if (m.offline) patch.offline = m.offline;
    if (m.budgets) patch.coreBudgets = m.budgets;
    if (m.stats) patch.core = m.stats;
    useLive.setState(patch);
    if (patch.state) this.afterState(patch.state);
    if (m.health) this.hooks.onHealth?.(m.health);
  }

  private afterState(view: LiveState): void {
    this.hooks.onLiveChange?.(view);
    const rid = view.mode === 'live' ? view.resolved?.playlist.id : undefined;
    // Follow the live playlist in the operator view.
    if (rid && rid !== this.lastResolvedId) useUi.setState({ selectedPlaylistId: rid, followLive: true });
    this.lastResolvedId = rid;
  }

  private updateSupervision(): void {
    const stats = this.core.sup.stats();
    const core = stats.find((s) => s.name === 'core');
    // Gated on the real restart state, with the supervisor's stall correction for late heartbeats.
    const recovering =
      !!core &&
      !core.gaveUp &&
      this.recoveringGate.judge(performance.now(), this.core.recovering, core.sinceHeartbeatMs);
    const cur = useLive.getState();
    const budgets = this.core.budgets.snapshot();
    const key = JSON.stringify([
      stats.map((s) => [s.name, s.generation, s.restarts, s.gaveUp]),
      budgets.map((b) => [b.kind, b.count]),
    ]);
    if (
      cur.recovering !== recovering ||
      cur.supervisionKey !== key ||
      cur.unacknowledged !== this.core.unacknowledged
    )
      useLive.setState({
        recovering,
        workers: stats,
        mainBudgets: budgets,
        supervisionKey: key,
        coreGaveUp: !!core?.gaveUp,
        unacknowledged: this.core.unacknowledged,
      });
  }

  // ---- the single dispatch ----

  /** Every key, Stream Deck and MIDI press and UI button: window and audio actions here, the rest to the core. */
  dispatch = (a: Action, source: Source = 'ui'): void => {
    if (this.role !== 'operate') {
      if (SHOW_ACTIONS.has(a.id)) this.core.action(a, source); // the core drops it unless a show is up
      return;
    }
    switch (a.id) {
      case 'launchOutputs':
        this.hooks.launch?.();
        return;
      case 'relaunchOutputs':
        this.hooks.relaunch?.();
        return;
      case 'audioMute':
        void this.toggleMute();
        return;
      case 'audioMasterUp':
        void this.adjustMaster(3);
        return;
      case 'audioMasterDown':
        void this.adjustMaster(-3);
        return;
      case 'midiPreset':
        void import('./surfaces.ts').then((m) => m.surfaces()?.firePreset(String(a.arg ?? ''), source));
        return;
    }
    this.core.action(a, source);
  };

  private call(name: CallName, ...args: unknown[]): void {
    if (this.role !== 'operate') return;
    this.core.call(name, ...args);
  }

  // ---- a show (design/31): one deck presented from this computer ----

  /** `repeat`: it plays by itself and starts over (design/37 §5). */
  startShow(presentationId: string, slideId?: string, repeat = false): void {
    if (this.role === 'edit') this.core.call('startShow', presentationId, slideId, repeat);
  }
  updateShow(presentationId: string): void {
    if (this.role === 'edit') this.core.call('updateShow', presentationId);
  }
  endShow(): void {
    if (this.role === 'edit') this.core.call('endShow');
  }

  // ---- convenience commands for the UI ----

  go(cueIndex: number): void {
    this.call('go', cueIndex);
  }
  select(cueIndex: number): void {
    this.call('select', cueIndex);
  }
  goToSection(sectionIndex: number): void {
    this.call('goToSection', sectionIndex);
  }
  clear(layer: Extract<LiveEvent, { k: 'clear' }>['layer']): void {
    if (layer === 'all') this.dispatch({ id: 'clearAll' });
    else this.call('clear', layer);
  }
  goLive(playlistId: string): void {
    useLive.setState({ goLiveError: undefined });
    this.call('goLive', playlistId);
    this.holdBakes();
  }
  /** W41's button: go live from the hub's saved copy of the playlist being prepared (design/29 M8). */
  goLiveFromSaved(playlistId: string): void {
    this.call('goLiveSaved', playlistId);
    this.holdBakes();
  }
  /** Go live from this PC with the hub unreachable (after the operator confirmed; design/17). */
  goLiveLocal(playlistId: string): void {
    useLive.setState({ goLiveError: undefined });
    this.call('goLiveLocal', playlistId);
    this.holdBakes();
  }
  /**
   * The picture maker stops on the spot, in the same tick as the press: a bake never runs into a Go live. It runs
   * AFTER the GO has been posted to the core and can never stop, delay or hide it: a throw is logged and swallowed
   * (the bake service also reads the live state itself, so a hold that failed half way still ends in a held bake).
   */
  private holdBakes(): void {
    try {
      holdBakesForGoLive();
    } catch (e) {
      log('error', `the bake hold on Go live failed (the GO was sent): ${errorText(e)}`);
    }
  }
  /** Ask whether a playlist can run from this PC; the answer lands in `useLive().offlineChecks`. */
  offlineCheck(playlistId: string): void {
    this.call('offlineCheck', playlistId);
  }
  offlineDownload(playlistId: string): void {
    this.call('offlineDownload', playlistId);
  }
  offlineCancel(playlistId: string): void {
    this.call('offlineCancel', playlistId);
  }
  skipItem(itemId: string, skipped: boolean): void {
    this.call('skipItem', itemId, skipped);
  }
  arrangeItem(itemId: string, sections: string[] | null): void {
    this.call('arrangeItem', itemId, sections);
  }
  hideItemSlides(itemId: string, hiddenSlides: string[]): void {
    this.call('hideItemSlides', itemId, hiddenSlides);
  }
  editSlideText(presentationId: string, slideId: string, objectId: string, text: string): void {
    this.call('editSlideText', presentationId, slideId, objectId, text);
  }
  endService(): void {
    // Text fixes still waiting for their slide to leave the screens (it was on air to the end) are saved too.
    const snap = settleTextEdits(useLive.getState().state, true).resolved;
    this.call('endService');
    if (snap) void persistLiveAdjustmentsAfterEnd(snap);
  }
  sendMessage(text: string, ttlMs?: number): void {
    const t = text.trim();
    if (!t) return;
    rememberMessage(t);
    this.call('sendMessage', t, ttlMs || undefined);
  }
  dismissMessage(id: string): void {
    this.call('dismissMessage', id);
  }
  lowerThird(text: string): void {
    this.call('lowerThird', text);
  }
  timerStart(timerId: string, spec?: TimerSpec): void {
    this.call('timerStart', timerId, spec);
  }
  timerStop(timerId: string): void {
    this.call('timerStop', timerId);
  }
  timerReset(timerId: string): void {
    this.call('timerReset', timerId);
  }
  media(k: 'media.play' | 'media.pause' | 'media.restart'): void {
    this.call('media', k);
  }
  resolveConflict(choice: 'local' | 'hub'): void {
    useLive.setState({ conflict: undefined });
    this.call('resolveConflict', choice);
  }
  resync(): void {
    this.core.hubSend({ t: 'live.resync' });
  }

  toggleMute(): Promise<void> {
    return this.saveMaster((db) => {
      if (!isMuted(db)) return MUTE_DB;
      const before = useUi.getState().unmuteDb;
      if (before === undefined)
        toast(
          `Sound is on at ${UNKNOWN_LEVEL_DB} dB: this computer does not know the level before the mute.`,
          'warn',
          8000,
        );
      return before ?? UNKNOWN_LEVEL_DB;
    });
  }

  adjustMaster(delta: number): Promise<void> {
    return this.saveMaster((db) => {
      const base = isMuted(db) ? (useUi.getState().unmuteDb ?? UNKNOWN_LEVEL_DB) : db;
      return Math.max(-60, Math.min(12, base + delta));
    });
  }

  private masterSaves: Promise<void> = Promise.resolve();
  /** One save at a time: each step starts from the level the one before it set. */
  private saveMaster(next: (db: number) => number): Promise<void> {
    this.masterSaves = this.masterSaves.then(async () => {
      try {
        await saveSettingsFields('audio', { masterDb: next(settings().audio.masterDb) });
      } catch (e) {
        toast(`Could not change the volume: ${errorText(e)}`, 'error');
      }
    });
    return this.masterSaves;
  }
}

/** Chaos and inspection hooks for end-to-end tests (design/25 "Chaos in end-to-end tests"). */
function installTestHooks(ctl: Controller): void {
  const w = window as unknown as { __ordo?: Record<string, unknown> };
  w.__ordo = {
    ...(w.__ordo ?? {}),
    ctl,
    controller: () => ctl,
    /** A show's page side (design/31), before Decks has a Present button. */
    show: () => import('./show.ts'),
    state: () => useLive.getState().state,
    logs: () => logLines(),
    /**
     * Call `fn` on every change of the live read model, as the page receives it from the core (O69: a test
     * observes a short-lived state, such as the hand-back, on each view-model message instead of polling for
     * it). Returns the unsubscribe.
     */
    onLive: (fn: () => void) => useLive.subscribe(() => fn()),
    live: () => {
      const s = useLive.getState();
      return {
        seq: s.state.seq,
        live: s.state.live,
        authority: s.authority,
        hubConnected: s.hubConnected,
        hubRefused: s.hubRefused,
        reconcile: s.reconcile,
        offers: ctl.core.offerCounts(),
        recovering: s.recovering,
        generation: s.core?.generation,
        endpoints: s.core?.endpoints ?? {},
        mainThreadStallMaxMs: s.core?.mainThreadStallMaxMs,
        unacknowledged: s.unacknowledged,
        workers: s.workers,
        conflict: !!s.conflict,
      };
    },
    chaos: {
      killWorker: (name: string) => ctl.core.killWorker(name),
      blockMain: (ms: number) => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          /* a long main-thread task */
        }
      },
      /** A GO (or any action) dispatched inside the core worker after `delayMs`, as a Stream Deck would. */
      workerDispatch: (action: Action, delayMs = 0) =>
        ctl.core.chaos({ k: 'dispatchLater', action, delayMs }),
      throwInWorker: (reason = 'test') => ctl.core.chaos({ k: 'throw', reason }),
      /** Drop the core's hub socket now; it reconnects after the backoff. */
      kickHub: () => ctl.core.hubKick(),
    },
  };
}

function signedInRole(): 'operate' | 'edit' | null {
  return roleOf(useSession.getState().me);
}

let current: Controller | undefined;

export function controller(): Controller | undefined {
  return current;
}

export function startController(requested: 'operate' | 'edit'): Controller {
  // An edit-profile device (an iPad) never runs the service: its core joins the hub as an editor whatever
  // the session role (no cache fill, fallback authority or keys; design/15 "iPad editing").
  const role = deviceProfile(requested) === 'edit' ? 'edit' : requested;
  if (current && current.role === role) return current;
  current?.stop();
  const ctl = new Controller(role);
  current = ctl;
  setRunning({
    scope: ctl.core.home.scope ?? '',
    serviceRuns: () => ctl.state.mode === 'live',
    stop: () => {
      const serviceRuns = ctl.state.mode === 'live';
      ctl.stop();
      return { serviceRuns };
    },
  });
  return current;
}

/** Dispatch helper usable from components; no-op before login. */
export function dispatch(a: Action, source: Source = 'ui'): void {
  current?.dispatch(a, source);
}

/**
 * Silently persist ADR 0015 live adjustments (`sections`, `hiddenSlides`, `skipped`, and off-air text
 * hotfixes) back to the library once End service unlocks the playlist. Never prompts or blocks End service.
 */
async function persistLiveAdjustmentsAfterEnd(snap: ResolvedPlaylist): Promise<void> {
  const deadline = Date.now() + 4000;
  while (useLive.getState().state.mode === 'live' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 120));
  }
  if (useLive.getState().state.mode === 'live') return;
  const lib = useLibrary.getState().data;
  const stored = lib.playlists.find((p) => p.id === snap.playlist.id);
  if (stored) {
    const liveById = new Map(snap.playlist.items.map((it) => [it.id, it]));
    let playlistChanged = false;
    const nextItems = stored.items.map((it) => {
      const liveIt = liveById.get(it.id);
      if (!liveIt || liveIt.kind !== it.kind) return it;
      let changed = false;
      let merged = { ...it };
      if (Boolean(liveIt.skipped) !== Boolean(it.skipped)) {
        if (liveIt.skipped) merged.skipped = true;
        else delete merged.skipped;
        changed = true;
      }
      const sameArr = (a?: readonly string[], b?: readonly string[]) =>
        (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((x, i) => x === b?.[i]);
      // Its deck's, or those of the decks in a loop.
      const liveDecks = new Map(decksOf(liveIt).map((d) => [d.id, d]));
      merged = mapDecks(merged, (d) => {
        const l = liveDecks.get(d.id);
        if (!l || (sameArr(l.sections, d.sections) && sameArr(l.hiddenSlides, d.hiddenSlides))) return d;
        changed = true;
        const next = { ...d };
        if (l.sections) next.sections = [...l.sections];
        else delete next.sections;
        if (l.hiddenSlides?.length) next.hiddenSlides = [...l.hiddenSlides];
        else delete next.hiddenSlides;
        return next;
      })!;
      if (changed) playlistChanged = true;
      return changed ? merged : it;
    });
    if (playlistChanged) {
      try {
        const saved = await api<Playlist>(`/playlists/${stored.id}`, {
          method: 'PUT',
          json: { ...stored, items: nextItems },
        });
        upsertLocal('playlists', saved);
      } catch (e) {
        log('warn', `could not save live playlist adjustments: ${errorText(e)}`);
      }
    }
  }
  // Persist any slide.editText hotfixes to presentations whose text changed while live.
  for (const [presId, livePres] of Object.entries(snap.presentations)) {
    const storedPres = lib.presentations.find((p) => p.id === presId);
    if (!storedPres) continue;
    const nextSections = hotfixedSections(storedPres, livePres);
    if (nextSections) {
      try {
        const saved = await api<Presentation>(`/presentations/${storedPres.id}`, {
          method: 'PUT',
          json: { ...storedPres, sections: nextSections },
        });
        upsertLocal('presentations', saved);
      } catch (e) {
        log('warn', `could not save live text hotfix for ${storedPres.title}: ${errorText(e)}`);
      }
    }
  }
}
