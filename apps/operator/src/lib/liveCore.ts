import {
  type ItemState,
  itemStateOf,
  jsonBytes,
  LiveCommand,
  type LiveEvent,
  type LiveState,
  localDigest,
  partOf,
  type Playlist,
  type ResolvedPlaylist,
  type Take,
  withTaken,
  SIZE_BUDGETS,
} from '@ordo/domain';
import { ADVANCE_ID, clampAt, LoopClock, refuseReport, TakenIds } from '@ordo/live-core';
import { initialState, OptimisticState, reduce, settleTextEdits } from '@ordo/live-state';
import type { LiveAck, LiveDeltaMsg } from '@ordo/protocol';

/**
 * The operator's live-state authority logic, free of DOM and sockets so it can be tested with fakes.
 *
 * Normal mode: the hub is the authority. Local commands are proposed on an OptimisticState (applied at
 * once) and sent as `live.event`; hub deltas rebase them; a sequence gap triggers a resync.
 *
 * Fallback mode (design/17): when the hub socket has been down for `graceMs` while a service is live, the
 * operator becomes the authority. It applies events with the shared reducer (seq continues from the last
 * hub seq) and broadcasts deltas to the output windows over the fallback bus. When the hub returns it
 * sends `live.adopt` with its state, waits for the hub's full state, then hands authority back.
 *
 * Held service (design/17 "Going live without the hub"): with the hub unreachable the operator may go live
 * itself (`submit(goLive, id, { local: true })`), resolving the playlist from its cached library. It then
 * holds that service to its end: a hub that comes back is neither handed the service nor followed, and
 * the output windows are told to ignore it (`hold`). After End service the authority returns to the hub
 * as soon as it answers.
 *
 * What ended here (design/42 step 1): a service of the hub that this computer went on with and that ended here ends on the
 * hub too (`live.endTaken`), whatever has run here since. Until the hub has answered, the screens hold to this computer, so
 * it is never on them again.
 *
 * Size (design/27 §3.4): a `live.adopt` larger than `adoptMax` is never sent (the hub would close the
 * socket, and the operator reconnect and try again). The service is then held like one started here, until
 * End service; the hub's older copy of it is ended then with this PC's idle state.
 */

export type LiveNotice =
  /** `local`: refused on this PC before it was sent (`invalidCommand`); else the hub's refusal. */
  | { kind: 'rejected'; id: string; reason: string; command: LiveCommand; local?: true }
  | { kind: 'fallback-on' }
  | { kind: 'fallback-off' }
  | { kind: 'hub-newer' }
  | { kind: 'conflict'; hubPlaylist?: string; localPlaylist?: string }
  /** A service that ended here goes on at the hub, where somebody has used it since. */
  | { kind: 'ended-used'; service: string; playlist?: string }
  | { kind: 'unavailable'; reason: string; command: LiveCommand }
  | { kind: 'local-live'; playlist: string; alone: boolean }
  | { kind: 'hub-back-held' }
  | { kind: 'held-ended'; hubConnected: boolean; alone: boolean }
  /** Handing the service back was refused locally: its state is `bytes`, more than `max` (design/27 §3.4). */
  | { kind: 'adopt-too-large'; bytes: number; max: number };

export type HubOut =
  | { t: 'live.event'; id: string; event: LiveCommand }
  | { t: 'live.resync' }
  | { t: 'live.adopt'; state: LiveState; force?: boolean; taken?: { service: string; seq: number } }
  | { t: 'live.endTaken'; service: string; seq: number; force?: boolean };

export interface FallbackPort {
  activate(state: LiveState, opts?: { hold?: boolean; used?: boolean }): void;
  setHold?(on: boolean): void;
  setUsed?(on: boolean): void;
  deactivate(): void;
  broadcastDelta(d: LiveDeltaMsg, state: LiveState): void;
}

export type Timer = unknown;
/**
 * A live event the operator may apply locally (everything except the hub-resolved goLive and the hub-only
 * `prerender.add`, design/29 §1.11).
 */
export type LocalEvent = Exclude<LiveEvent, { k: 'goLive' | 'prerender.add' }>;

/** The hub's service this computer went on with, and the last the hub said of it. */
/** The grace after a hub that went silent (`onSilent`), which took longer than the usual one to notice. */
const SILENT_GRACE_MS = 1000;

export type Taken = {
  service: string;
  seq: number;
  /** Somebody did something in it here since: what runs here is the newer one, unless somebody did there too. */
  used?: boolean;
};
/** What this computer knows of a service that it runs, for its fixes: what was there before each of its own changes. */
export type Began = {
  /** By `presentation slide object`: the words that were there before each fix made here. */
  was: Record<string, string[]>;
  items?: ItemState[];
  /** The service's own id, and when it began: its record's (design/42 step 11). None: the hub began it. */
  id?: string;
  at?: number;
};
/** A service that ended here: what it showed at the end, with every fix made. */
export type EndedHere = { snap: ResolvedPlaylist; rehearsal?: boolean; began: Began; taken?: Taken };

export type LiveCoreDeps = {
  sendHub(m: HubOut): boolean;
  fallback: FallbackPort;
  setClockFallback(on: boolean): void;
  newId(): string;
  setTimer(fn: () => void, ms: number): Timer;
  clearTimer(t: Timer): void;
  onChange(): void;
  onNotice(n: LiveNotice): void;
  /** Resolve a playlist from the cached library for a goLive made without the hub (throws a reason). */
  resolveLocal?(playlistId: string, given?: Playlist): ResolvedPlaylist;
  /** A service this computer ran has ended here. Called before anything is sent. */
  onEnded?(e: EndedHere): void;
  /** The hub has ended its copy, or had already (or somebody decided to follow it): nothing waits for it any more. */
  onEndedThere?(service: string): void;
  /**
   * Whether this computer is the one to go on without the hub (design/39 §8): only the one that has the room's screens
   * takes over, so that two never run one service. Asked when the grace is over; `screensHere` says when it changed.
   */
  mayTakeOver?(): boolean;
  graceMs?: number;
  adoptTimeoutMs?: number;
  /** A `live.adopt` above this is refused locally (default `SIZE_BUDGETS.adoptMax`, design/27 §3.4). */
  adoptMaxBytes?: number;
  /** The screen that plays the sound, when one is set: only its reports count (design/18). */
  audioMaster?(): string | undefined;
  /** This computer's clock (default Date.now); while it runs the service, the service's too. */
  now?: () => number;
};

/** Unconfirmed commands older than this are not re-submitted after a reconnect. */
export const PENDING_TTL_MS = 60_000;
const PENDING_MAX = 100;
/**
 * A Go live whose connection was lost before the hub answered is sent again when the connection is back within this
 * time. Later than that it is refused: a service must not start by itself long after somebody pressed for it.
 */
export const GO_LIVE_LOST_MS = 4000;

/** Why the hub's parse would refuse `command` (`LiveCommand`, the schema both sides share), or undefined. */
export function invalidCommand(command: unknown): string | undefined {
  const r = LiveCommand.safeParse(command);
  if (r.success) return undefined;
  const what = r.error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || 'command'}: ${i.message}`)
    .join('; ');
  return `not a valid command (${what})`.slice(0, 300);
}

export type Authority = 'hub' | 'fallback';
export type PendingCommand = { id: string; event: LocalEvent; at: number };
/** `ending`: the hub still has a service that ended here, and is asked to end it. */
export type Reconcile = null | 'awaitState' | 'adopting' | 'conflict' | 'ending';

export class LiveCore {
  readonly opt: OptimisticState;
  authority: Authority = 'hub';
  hubConnected = false;
  /**
   * The hub refused this operator's credentials (an expired session): the hub is up and the outputs
   * follow it, so its socket being down is not a hub loss and must not arm the fallback grace (review
   * item 5).
   */
  hubRefused = false;
  reconcile: Reconcile = null;
  /** This PC started the live service without the hub and holds it until End service. */
  held = false;
  /** Held by choice: "This computer only" (design/39 §4). */
  alone = false;
  /** The hub is gone during a service and the screens are another computer's: that one runs it. */
  waiting = false;
  /**
   * The playlist of a service held because handing it back was too large (design/27 §3.4): the hub has it
   * too, at an older position. After End service the hub's copy is ended by adopting this PC's idle state,
   * unless the hub has gone on to another playlist meanwhile.
   */
  staleOnHub?: string;
  /**
   * The held service is a show (design/31): one deck this computer presents. The hub is never told of it, and
   * nothing is handed over when it ends.
   */
  show = false;
  private heldNoticeGiven = false;
  /**
   * A held service ended and the authority has not yet returned to the hub: whatever the hub holds when it
   * answers (idle, or a service another operator started through it meanwhile) is the truth. Nothing of
   * this PC's is adopted and no conflict is raised: the hub never had the ended service.
   */
  private afterHeld = false;
  /** The service the hub's state is of. Kept over a restart. */
  service?: string;
  /** The hub's service this computer runs now. Kept over a restart, with `began`. */
  taken?: Taken;
  began: Began = { was: {} };
  /** What ended here and the hub may still have. Kept over a restart by the engine (`endedBefore`). */
  private ended = new Map<string, Taken>();
  /** The one the hub was used in since, until somebody decides (`resolveEnded`). */
  private usedThere?: string;
  private endTimer?: Timer;
  /** The hub's state while a conflict dialog is open. */
  conflictHubState?: LiveState;
  /** A goLive asked for during the hand-back after a held service: sent to the hub once it has the authority. */
  private deferredGoLive?: LiveCommand;
  private local: LiveState;
  private graceTimer?: Timer;
  private adoptTimer?: Timer;
  /** The hub would not take this computer's state (`onAck`). */
  private refusedAdopt = false;
  private readonly loop: LoopClock;
  /** What this computer has applied while it runs the service: a command that comes again does nothing more. */
  private readonly takenIds = new TakenIds();
  private awaitingResync = false;
  /**
   * Commands proposed and not yet confirmed by the hub (no delta carrying the id, no ack), whether or
   * not they could be written to the socket. After a reconnect (every full state) they are proposed
   * again and re-sent with their original ids; the hub acknowledges ids it already journalled without
   * applying them twice, so a command caught in a short blip is neither lost nor duplicated (item 13).
   */
  private pending: { id: string; event: LocalEvent; sent: boolean; at: number }[] = [];
  /**
   * The Go live the hub was sent and has not answered. It cannot be proposed as the others are (the hub resolves the
   * playlist), so it is kept apart from them. `lost`: the connection went meanwhile, so nobody knows whether it arrived;
   * sent again under its id, the hub applies it once.
   */
  private asked?: { id: string; command: LiveCommand; lost?: Timer };
  /** Commands applied locally while reconciling; replayed to the hub after adoption. */
  private replay: LocalEvent[] = [];

  private deps: LiveCoreDeps;
  constructor(deps: LiveCoreDeps, seed?: LiveState) {
    this.deps = deps;
    this.opt = new OptimisticState(seed ?? initialState());
    this.local = this.opt.view;
    this.loop = new LoopClock({
      now: () => this.now(),
      timer: (fn, ms) => {
        const t = deps.setTimer(fn, ms);
        return () => deps.clearTimer(t);
      },
      state: () => this.local,
      advance: (event) => this.applyLocal(event, ADVANCE_ID),
    });
    if (seed?.mode === 'live') this.armGrace();
  }

  get view(): LiveState {
    return this.authority === 'fallback' ? this.local : this.opt.view;
  }

  get pendingCount(): number {
    return this.authority === 'fallback' ? 0 : this.opt.pendingCount;
  }

  /**
   * Submit a command. Returns its id. `id` may be given by the caller (an action re-sent after a core
   * restart keeps its id, so the hub de-duplicates it).
   */
  submit(command: LiveCommand, givenId?: string, opts: { local?: boolean; alone?: boolean } = {}): string {
    if (givenId && this.pending.some((p) => p.id === givenId)) return givenId;
    const id = givenId ?? this.deps.newId();
    // A command the hub's parse would refuse (a countdown without a time, a banner past its length) is refused
    // here, before it is applied on this PC or sent: applied here it drew a state no screen ever had, and a hub
    // that did not answer left it pending for good (stress test of 0.15.0, bug 6). The same check guards the
    // service this PC runs itself.
    const why = invalidCommand(command);
    if (why) {
      this.deps.onNotice({ kind: 'rejected', id, reason: why, command, local: true });
      return id;
    }
    if (command.k === 'goLive' && opts.local) {
      this.goLiveLocal(command.playlistId, id, command, !!opts.alone);
      return id;
    }
    if (this.authority === 'fallback') {
      if (command.k === 'goLive' && command.take && !this.reconcile) {
        this.takeLocal(command, command.take, id);
        return id;
      }
      if (command.k === 'goLive') {
        if (this.hubConnected && (this.reconcile === 'awaitState' || this.reconcile === 'ending')) {
          // The hub is back and about to take the authority (End service of a held service): the hub
          // resolves this one as soon as the hand-back is done.
          this.deferredGoLive = command;
          return id;
        }
        this.deps.onNotice({ kind: 'unavailable', reason: 'The hub isn’t reachable.', command });
        return id;
      }
      if (!this.takenIds.take(id)) return id;
      this.applyLocal(clampAt(command, this.now()), id);
      if (this.reconcile) this.replay.push(command);
      return id;
    }
    if (command.k === 'goLive') {
      // Cannot be applied optimistically: the hub resolves the playlist.
      this.forgetAsked();
      // Not sent while the connection counts as there: its loss is told next, and it is sent again after that.
      if (this.deps.sendHub({ t: 'live.event', id, event: command }) || this.hubConnected)
        this.asked = { id, command };
      else this.deps.onNotice({ kind: 'unavailable', reason: 'Not connected to the hub', command });
      return id;
    }
    // Ended after Go live was pressed: that one must not be sent again after this.
    if (command.k === 'endService') this.forgetAsked();
    this.opt.propose(id, command);
    const sent = this.hubConnected && this.deps.sendHub({ t: 'live.event', id, event: command });
    this.pending.push({ id, event: command, sent, at: this.now() });
    if (this.pending.length > PENDING_MAX) this.pending.shift();
    this.deps.onChange();
    return id;
  }

  /** Unconfirmed commands, persisted so a core restart does not lose them (design/25). */
  pendingCommands(): PendingCommand[] {
    return this.pending.map((p) => ({ id: p.id, event: p.event, at: p.at }));
  }

  /**
   * Restore unconfirmed commands after a core restart: proposed at once (the operator sees them) and
   * re-sent with their original ids on the next full state, so the hub applies each exactly once.
   */
  restorePending(list: PendingCommand[]): void {
    if (this.authority === 'fallback') return;
    const now = this.now();
    for (const p of list) {
      if (!p || typeof p.id !== 'string' || !p.event || typeof p.event !== 'object') continue;
      if (now - p.at >= PENDING_TTL_MS || this.pending.some((x) => x.id === p.id)) continue;
      if ((p.event as LiveCommand).k === 'goLive') continue;
      if (invalidCommand(p.event)) continue;
      this.opt.propose(p.id, p.event);
      this.pending.push({ id: p.id, event: p.event, sent: false, at: p.at });
    }
    if (this.pending.length > PENDING_MAX) this.pending.splice(0, this.pending.length - PENDING_MAX);
    this.deps.onChange();
  }

  /**
   * An event reported by an output over the fallback bus (media.ended / audio.ended). `id`: the output's own, by which
   * one that comes again is known, as a command is.
   */
  externalEvent(event: LiveEvent, outputId?: string, id: string = this.deps.newId()): void {
    if (this.authority !== 'fallback') return;
    if (refuseReport(this.local, event, { outputId, master: this.deps.audioMaster?.() })) return;
    if (!this.takenIds.take(id)) return;
    this.applyLocal(event, id);
  }

  onStatus(connected: boolean): void {
    this.hubConnected = connected;
    this.waiting = false;
    if (connected) {
      this.clearGrace();
    } else {
      this.reconcile = this.authority === 'fallback' ? null : this.reconcile;
      if (this.deferredGoLive) {
        const command = this.deferredGoLive;
        this.deferredGoLive = undefined;
        this.deps.onNotice({ kind: 'unavailable', reason: 'The hub isn’t reachable.', command });
      }
      if (this.authority === 'hub' && this.view.mode === 'live' && !this.hubRefused) this.armGrace();
      if (this.asked) this.asked.lost ??= this.deps.setTimer(() => this.refuseAsked(), GO_LIVE_LOST_MS);
    }
    this.deps.onChange();
  }

  private forgetAsked(): void {
    if (this.asked?.lost !== undefined) this.deps.clearTimer(this.asked.lost);
    this.asked = undefined;
  }

  /** The hub did not come back in time to say whether it has the Go live. */
  private refuseAsked(): void {
    const command = this.asked?.command;
    this.forgetAsked();
    if (command)
      this.deps.onNotice({
        kind: 'unavailable',
        reason: 'The connection to the hub was lost before it answered.',
        command,
      });
  }

  /**
   * The connection was given up because the hub had said nothing for a long time: whoever pressed GO has waited already,
   * so only a new connection made at once keeps this computer from taking over (design/42 J9: within ten seconds).
   */
  onSilent(): void {
    if (this.graceTimer !== undefined) this.armGrace(Math.min(SILENT_GRACE_MS, this.deps.graceMs ?? 5000));
  }

  /**
   * The hub refused (on) or may accept again (off: a new sign-in) this operator's credentials. While
   * refused the fallback grace is neither armed nor running; when cleared and still disconnected, the
   * normal grace applies again.
   */
  setHubRefused(on: boolean): void {
    if (this.hubRefused === on) return;
    this.hubRefused = on;
    if (on) this.clearGrace();
    else if (!this.hubConnected && this.authority === 'hub' && this.view.mode === 'live') this.armGrace();
    this.deps.onChange();
  }

  onWelcome(): void {
    if (this.authority === 'fallback') this.reconcile = this.held ? null : 'awaitState';
    this.usedThere = undefined;
    this.tellEnded();
  }

  /** What ended here before this core started, and the hub was not told yet. Before the hub is asked anything. */
  endedBefore(list: readonly Taken[]): void {
    for (const t of list) this.ended.set(t.service, t);
    if (!list.length) return;
    // The screens stay with this computer until the hub has answered: it may show that service still.
    if (this.authority === 'hub') this.activateFallback({ hold: true, quiet: true });
    else this.deps.fallback.setHold?.(true);
  }

  private tellEnded(): void {
    if (!this.hubConnected) return;
    for (const { service, seq } of this.ended.values())
      this.deps.sendHub({ t: 'live.endTaken', service, seq });
  }

  /** The hub's answer to `live.endTaken`. */
  onEnded(service: string, result: 'ended' | 'other' | 'used'): void {
    if (!this.ended.has(service)) return;
    if (result !== 'used') {
      this.settleEnded(service);
      return;
    }
    // Not in the middle of a service that runs here: it is asked for again when that ends.
    if (this.held || this.usedThere === service) return;
    this.usedThere = service;
    this.deps.onNotice({ kind: 'ended-used', service });
  }

  /** The answer to `ended-used`: end it there too, or follow it. */
  resolveEnded(choice: 'end' | 'follow'): void {
    const service = this.usedThere;
    const t = service && this.ended.get(service);
    this.usedThere = undefined;
    if (!t) return;
    if (choice === 'end') this.deps.sendHub({ t: 'live.endTaken', service, seq: t.seq, force: true });
    else this.settleEnded(t.service);
  }

  private settleEnded(service: string): void {
    this.ended.delete(service);
    if (this.usedThere === service) this.usedThere = undefined;
    this.deps.onEndedThere?.(service);
    if (this.held || this.authority !== 'fallback') return;
    if (!this.ended.size) this.deps.fallback.setHold?.(false);
    // What the hub has now, to hand the authority back.
    if (this.hubConnected) {
      this.reconcile = 'awaitState';
      this.deps.sendHub({ t: 'live.resync' });
    }
    this.deps.onChange();
  }

  onState(state: LiveState, service?: string): void {
    this.service = state.mode === 'live' ? service : undefined;
    if (this.authority === 'fallback') {
      this.reconcileWith(state);
      return;
    }
    this.awaitingResync = false;
    if (!this.opt.replace(state)) {
      // Malformed hub state: keep what we have and ask again.
      this.awaitingResync = true;
      this.deps.sendHub({ t: 'live.resync' });
      return;
    }
    if (this.asked?.lost !== undefined) {
      const { id, command } = this.asked;
      this.forgetAsked();
      // Before the others: they were pressed after it.
      if (this.deps.sendHub({ t: 'live.event', id, event: command })) this.asked = { id, command };
    }
    const now = this.now();
    this.pending = this.pending.filter((p) => now - p.at < PENDING_TTL_MS);
    for (const p of this.pending) {
      this.opt.propose(p.id, p.event);
      p.sent = this.deps.sendHub({ t: 'live.event', id: p.id, event: p.event });
    }
    this.deps.onChange();
  }

  onDelta(m: Pick<LiveDeltaMsg, 'seq' | 'fromSeq' | 'event' | 'id' | 'service'>): void {
    if (m.event.k === 'goLive') this.service = m.service;
    else if (m.event.k === 'endService') this.service = undefined;
    if (m.id && m.id === this.asked?.id) this.forgetAsked();
    if (this.authority === 'fallback' || this.awaitingResync) return;
    if (m.seq <= this.opt.confirmed.seq) return; // duplicate
    if (!this.opt.applyDelta(m.fromSeq, m.event, m.id)) {
      this.awaitingResync = true;
      this.deps.sendHub({ t: 'live.resync' });
      return;
    }
    if (m.id) this.pending = this.pending.filter((p) => p.id !== m.id);
    this.deps.onChange();
  }

  onAck(m: Pick<LiveAck, 'id' | 'seq' | 'rejected'>, command?: LiveCommand): void {
    if (m.id === 'adopt') {
      // Somebody used it on the hub too: its state follows, and it is the one that counts.
      this.refusedAdopt = !!m.rejected;
      return;
    }
    if (m.id === this.asked?.id) this.forgetAsked();
    this.pending = this.pending.filter((p) => p.id !== m.id);
    if (m.rejected) {
      this.opt.reject(m.id);
      this.deps.onNotice({
        kind: 'rejected',
        id: m.id,
        reason: m.rejected,
        command: command ?? { k: 'next', at: 0 },
      });
      this.deps.onChange();
      return;
    }
    if (m.seq !== undefined && this.opt.confirmed.seq >= m.seq) {
      this.opt.ack(m.id);
      this.deps.onChange();
    }
  }

  /** The operator answered the conflict dialog. */
  resolveConflict(choice: 'local' | 'hub'): void {
    if (this.reconcile !== 'conflict') return;
    if (choice === 'local') {
      this.adopt(true);
    } else {
      const hub = this.conflictHubState;
      this.conflictHubState = undefined;
      if (hub) this.leaveFallback(hub);
    }
  }

  /** A screen of this computer was opened: when it waited for another one's, it is the one to go on now. */
  screensHere(): void {
    if (this.waiting) this.activateFallback();
  }

  /** Force fallback now (used by tests and the diagnostics panel). */
  activateFallback(opts: { hold?: boolean; quiet?: boolean } = {}): void {
    if (this.authority === 'fallback') return;
    this.clearGrace();
    this.refuseAsked();
    this.local = this.opt.view;
    if (!opts.hold && this.local.mode === 'live' && !this.taken) {
      // What was pressed while the hub was not missed yet never got there: it is of this computer.
      this.taken = this.service
        ? {
            service: this.service,
            seq: this.opt.confirmed.seq,
            ...(this.pending.length ? { used: true } : {}),
          }
        : undefined;
      this.beginHere();
    }
    this.pending = [];
    this.authority = 'fallback';
    this.waiting = false;
    this.reconcile = null;
    this.deps.setClockFallback(true);
    this.deps.fallback.activate(this.local, { hold: !!opts.hold, used: !!this.taken?.used });
    if (!opts.hold) this.loop.catchUp();
    this.scheduleAuto();
    if (!opts.quiet) this.deps.onNotice({ kind: 'fallback-on' });
    this.deps.onChange();
  }

  /**
   * Resume a held service after a core restart: authority at once, windows told to keep holding. The
   * state is the persisted one (the hub never had it).
   */
  resumeHeld(staleOnHub?: string, alone = false): void {
    this.held = true;
    this.alone = alone;
    this.staleOnHub = staleOnHub;
    this.afterHeld = false;
    this.heldNoticeGiven = alone;
    this.activateFallback({ hold: true, quiet: true });
  }

  /**
   * Go live from this PC (the hub is unreachable). Refused while the hub is connected: then the hub
   * resolves the playlist, as always. The resolved copy is built from the cached library. `alone`: this computer runs the
   * service whether the hub is there or not ("This computer only", design/39 §4).
   */
  private goLiveLocal(playlistId: string, id: string, command: LiveCommand, alone: boolean): void {
    if (this.hubConnected && !alone) {
      // The socket came back between the dialog and its confirm: the hub resolves it, as always.
      this.submit(command, id);
      return;
    }
    if (this.takenIds.has(id)) return;
    // As on the hub: one playlist never takes another's place by accident.
    const running = this.view.mode === 'live' ? this.view.resolved?.playlist : undefined;
    if (running && running.id !== playlistId) {
      this.deps.onNotice({
        kind: 'unavailable',
        reason: `“${running.name}” is live. End that service first.`,
        command,
      });
      return;
    }
    if (!this.deps.resolveLocal) {
      this.deps.onNotice({ kind: 'unavailable', reason: 'The hub isn’t reachable.', command });
      return;
    }
    let resolved: ResolvedPlaylist;
    try {
      resolved = this.deps.resolveLocal(playlistId);
    } catch (e) {
      this.deps.onNotice({ kind: 'rejected', id, reason: (e as Error).message, command });
      return;
    }
    if (this.authority === 'fallback') this.deps.fallback.setHold?.(true);
    else this.activateFallback({ hold: true, quiet: true });
    this.held = true;
    this.afterHeld = false;
    // On purpose, so a hub that is there, or comes back, is no news.
    this.heldNoticeGiven = alone;
    this.alone = alone;
    this.takenIds.take(id);
    this.taken = undefined;
    this.deps.fallback.setUsed?.(false);
    this.applyLocal({ k: 'goLive', resolved }, id);
    this.beginHere();
    this.deps.onNotice({ kind: 'local-live', playlist: resolved.playlist.name, alone });
  }

  /** Something new in the service this computer runs (design/42 step 7), as the hub does it in its own. */
  private takeLocal(command: LiveCommand & { k: 'goLive' }, take: Take, id: string): void {
    const now = settleTextEdits(this.local, true);
    const running = now.mode === 'live' ? now.resolved : undefined;
    try {
      if (running?.playlist.id !== command.playlistId || !this.deps.resolveLocal)
        throw new Error('This service is not running any more.');
      if (!this.takenIds.take(id)) return;
      const part = this.deps.resolveLocal(running.playlist.id, partOf(running.playlist, take));
      const resolved = withTaken(running, part, take, {
        digest: localDigest,
        ...(now.fixedTexts ? { fixed: now.fixedTexts } : {}),
      });
      const aside = take.aside ? { aside: take.aside } : {};
      this.applyLocal({ k: 'goLive', resolved, keep: true, at: this.now(), ...aside }, id);
      // What was said of a deck that is another one now is no longer asked for.
      for (const key of Object.keys(this.began.was))
        if (take.decks?.includes(key.split(' ')[0]!)) delete this.began.was[key];
    } catch (e) {
      this.deps.onNotice({ kind: 'rejected', id, reason: (e as Error).message, command });
    }
  }

  /**
   * Present a resolved deck from this computer (design/31), on `slideId` or its first shown slide. The hub may be
   * connected and may run a service: this core is an editor, which is sent no live state. False: a show is up.
   */
  startShow(resolved: ResolvedPlaylist, at: number, slideId?: string): boolean {
    if (this.view.mode === 'live' || this.authority === 'fallback') return false;
    this.activateFallback({ hold: true, quiet: true });
    this.held = true;
    this.show = true;
    this.applyLocal({ k: 'goLive', resolved }, this.deps.newId());
    const from =
      slideId === undefined ? undefined : this.local.cues.find((c) => c.slideId === slideId)?.index;
    const cueIndex = from ?? this.local.armed;
    if (cueIndex !== undefined) this.applyLocal({ k: 'go', cueIndex, at }, this.deps.newId());
    return true;
  }

  /**
   * The show takes a newer version of its deck (**Update show**, design/31 W7): what is on the screens and what plays
   * goes on, and the slides after it are the newer ones. False: no show is up.
   */
  updateShow(resolved: ResolvedPlaylist, at: number): boolean {
    if (!this.show || this.local.mode !== 'live') return false;
    this.applyLocal({ k: 'goLive', resolved, keep: true, at }, this.deps.newId());
    return true;
  }

  /** Take a show back after a restart of its core, from the state it saved. */
  resumeShow(): void {
    this.show = true;
    this.resumeHeld();
  }

  dispose(): void {
    this.clearGrace();
    if (this.adoptTimer) this.deps.clearTimer(this.adoptTimer);
    if (this.endTimer) this.deps.clearTimer(this.endTimer);
    this.loop.stop();
  }

  // ---- internals ----

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private armGrace(ms = this.deps.graceMs ?? 5000): void {
    this.clearGrace();
    this.graceTimer = this.deps.setTimer(() => {
      this.graceTimer = undefined;
      if (this.hubConnected || this.hubRefused || this.authority !== 'hub' || this.view.mode !== 'live')
        return;
      if (this.deps.mayTakeOver?.() ?? true) return this.activateFallback();
      this.waiting = true;
      this.deps.onChange();
    }, ms);
  }

  private clearGrace(): void {
    if (this.graceTimer !== undefined) this.deps.clearTimer(this.graceTimer);
    this.graceTimer = undefined;
  }

  private beginHere(): void {
    const items = this.local.resolved?.playlist.items.map(itemStateOf);
    this.began = { was: {}, ...(items ? { items } : {}), id: this.deps.newId(), at: this.now() };
  }

  /** What a box says before it is fixed: the words may be in the library by then, from the hub or from here. */
  private noteWords(e: Extract<LiveEvent, { k: 'slide.editText' }>): void {
    const { presentationId, slideId, objectId } = e;
    const o = settleTextEdits(this.local, true)
      .resolved?.presentations[presentationId]?.sections.flatMap((s) => s.slides)
      .find((s) => s.id === slideId)
      ?.objects.find((x) => x.id === objectId);
    if (o?.type !== 'text' || o.text === e.text) return;
    const key = `${presentationId} ${slideId} ${objectId}`;
    this.began.was[key] = [...(this.began.was[key] ?? []), o.text].slice(-50);
  }

  private applyLocal(event: LiveEvent, id: string): void {
    const prev = this.local;
    if (event.k === 'slide.editText') this.noteWords(event);
    if (this.taken && id !== ADVANCE_ID && event.k !== 'media.ended' && event.k !== 'audio.ended') {
      this.taken.used = true;
      // Before the change: a window that hears it must not take a hub that is back for one that has it.
      this.deps.fallback.setUsed?.(true);
    }
    this.local = reduce(prev, event);
    if (prev.mode === 'live' && this.local.mode !== 'live' && !this.show) this.endedHere(prev);
    this.deps.fallback.broadcastDelta(
      { t: 'live.delta', v: 1, seq: this.local.seq, fromSeq: prev.seq, event, id },
      this.local,
    );
    this.scheduleAuto();
    if (this.held && this.local.mode !== 'live') this.releaseHold();
    this.deps.onChange();
  }

  /** The service this computer ran is over: its fixes are kept, and the hub is told if it was one of its own. */
  private endedHere(last: LiveState): void {
    const snap = settleTextEdits(last, true).resolved;
    // While the hub is taking it over the End service goes there with the rest (`replay`), and ends it there.
    const taken = this.reconcile === 'adopting' ? undefined : this.taken;
    if (snap)
      this.deps.onEnded?.({
        snap,
        rehearsal: !!last.rehearsal,
        began: this.began,
        ...(taken ? { taken } : {}),
      });
    this.taken = undefined;
    this.began = { was: {} };
    if (!taken) return;
    this.ended.set(taken.service, taken);
    this.deps.fallback.setHold?.(true);
    this.tellEnded();
  }

  /**
   * The held service ended. The windows may follow the hub again; when the hub is connected the operator
   * asks for its state and hands the authority back (both idle: nothing to transfer), otherwise it stays
   * the authority until the hub returns.
   */
  private releaseHold(): void {
    const { alone } = this;
    this.held = false;
    this.alone = false;
    if (this.show) {
      this.show = false;
      this.leaveFallback(initialState(), true);
      return;
    }
    this.afterHeld = true;
    if (!this.ended.size) this.deps.fallback.setHold?.(false);
    this.deps.onNotice({ kind: 'held-ended', hubConnected: this.hubConnected, alone });
    if (this.hubConnected) {
      this.reconcile = 'awaitState';
      this.deps.sendHub({ t: 'live.resync' });
      this.tellEnded();
    }
  }

  /** While this computer is the authority it moves loops on itself, by the hub's rule. */
  private scheduleAuto(): void {
    if (this.authority === 'fallback') this.loop.arm();
    else this.loop.stop();
  }

  private reconcileWith(hub: LiveState): void {
    const local = this.local;
    if (this.held) {
      // The hub never had this service and is not given it mid-service: ignore it until End service.
      this.reconcile = null;
      if (!this.heldNoticeGiven) {
        this.heldNoticeGiven = true;
        this.deps.onNotice({ kind: 'hub-back-held' });
      }
      return;
    }
    if (this.service && this.ended.has(this.service) && local.mode !== 'live') {
      // It ended here. Nobody sees it again: the hub is asked to end it, and its answer says how it goes on.
      this.reconcile = 'ending';
      if (this.endTimer) this.deps.clearTimer(this.endTimer);
      this.endTimer = this.deps.setTimer(() => {
        this.endTimer = undefined;
        if (this.reconcile === 'ending' && !this.usedThere) this.tellEnded();
      }, this.deps.adoptTimeoutMs ?? 5000);
      this.deps.onChange();
      return;
    }
    if (this.service && local.mode !== 'live' && this.reconcile !== 'adopting' && !this.staleOnHub) {
      // Another service runs at the hub, and none here: it is the one to follow.
      this.afterHeld = false;
      this.replay = [];
      this.leaveFallback(hub);
      return;
    }
    if (this.afterHeld) {
      this.afterHeld = false;
      this.replay = [];
      const stale = this.staleOnHub;
      this.staleOnHub = undefined;
      if (stale && hub.mode === 'live' && hub.resolved?.playlist.id === stale && local.mode !== 'live') {
        // The hub still shows the service this PC ran to its end: end it there too (a small, idle state).
        this.adopt(true);
        return;
      }
      this.leaveFallback(hub);
      return;
    }
    if (hub.mode !== 'live' && local.mode !== 'live') {
      // Nothing is live on either side: nothing to transfer.
      this.replay = [];
      this.leaveFallback(hub);
      return;
    }
    if (this.reconcile === 'adopting') {
      // A local End service while the adopt was in flight is in the replay: the hub's adopted service
      // ends there, so nothing is left to choose between.
      if (
        local.mode !== 'live' ||
        (this.samePlaylist(hub, local) && hub.seq >= local.seq - this.replay.length)
      ) {
        if (this.refusedAdopt) this.deps.onNotice({ kind: 'hub-newer' });
        this.leaveFallback(hub);
        return;
      }
      this.enterConflict(hub);
      return;
    }
    if (this.reconcile === 'conflict') {
      this.conflictHubState = hub;
      return;
    }
    // awaitState (or a resync while not yet reconciling)
    this.replay = [];
    if (hub.mode !== 'live') {
      this.adopt(false);
    } else if (this.samePlaylist(hub, local)) {
      const { taken } = this;
      if (hub.seq < local.seq || (taken?.used && taken.service === this.service)) this.adopt(false);
      else {
        // Equal seq: nothing changed on either side, so nothing to tell the operator (review item 43).
        // A loop that both moved on is no news either.
        if (hub.seq > local.seq && (!taken || taken.used)) this.deps.onNotice({ kind: 'hub-newer' });
        this.leaveFallback(hub);
      }
    } else {
      this.enterConflict(hub);
    }
  }

  private samePlaylist(a: LiveState, b: LiveState): boolean {
    if (a.mode !== b.mode) return false;
    if (a.mode !== 'live') return true;
    return a.resolved?.playlist.id === b.resolved?.playlist.id;
  }

  private enterConflict(hub: LiveState): void {
    this.reconcile = 'conflict';
    this.conflictHubState = hub;
    this.deps.onNotice({
      kind: 'conflict',
      hubPlaylist: hub.resolved?.playlist.name,
      localPlaylist: this.local.resolved?.playlist.name,
    });
    this.deps.onChange();
  }

  private adopt(force: boolean): void {
    const { taken } = this;
    const msg: HubOut = {
      t: 'live.adopt',
      state: this.local,
      force: force || undefined,
      ...(taken ? { taken: { service: taken.service, seq: taken.seq } } : {}),
    };
    const max = this.deps.adoptMaxBytes ?? SIZE_BUDGETS.adoptMax;
    // Only a live state can be large (an idle one is a few hundred bytes).
    const bytes = this.local.mode === 'live' ? jsonBytes(msg) : 0;
    if (bytes > max) {
      this.holdTooLarge(bytes, max);
      return;
    }
    this.reconcile = 'adopting';
    this.refusedAdopt = false;
    this.replay = [];
    this.deps.sendHub(msg);
    if (this.adoptTimer) this.deps.clearTimer(this.adoptTimer);
    this.adoptTimer = this.deps.setTimer(() => {
      this.adoptTimer = undefined;
      if (this.authority === 'fallback' && this.reconcile === 'adopting') {
        // No answer: ask for the hub's state again and re-decide.
        this.reconcile = 'awaitState';
        this.deps.sendHub({ t: 'live.resync' });
      }
    }, this.deps.adoptTimeoutMs ?? 5000);
    this.deps.onChange();
  }

  /**
   * The hand-back is too large for the socket: keep the service on this PC until End service, as if it had
   * started here (the windows ignore the hub meanwhile), and remember that the hub has an older copy.
   */
  private holdTooLarge(bytes: number, max: number): void {
    if (this.adoptTimer) this.deps.clearTimer(this.adoptTimer);
    this.adoptTimer = undefined;
    this.reconcile = null;
    this.replay = [];
    this.conflictHubState = undefined;
    this.held = true;
    this.afterHeld = false;
    this.heldNoticeGiven = true;
    // Known by its id, it ends there as any other that ended here (`taken`).
    this.staleOnHub = this.taken ? undefined : this.local.resolved?.playlist.id;
    this.deps.fallback.setHold?.(true);
    this.deps.onNotice({ kind: 'adopt-too-large', bytes, max });
    this.deps.onChange();
  }

  private leaveFallback(hub: LiveState, quiet = false): void {
    if (this.adoptTimer) this.deps.clearTimer(this.adoptTimer);
    this.adoptTimer = undefined;
    this.loop.stop();
    const replay = this.replay;
    this.replay = [];
    this.authority = 'hub';
    this.reconcile = null;
    this.conflictHubState = undefined;
    this.taken = undefined;
    this.began = { was: {} };
    this.opt.replace(hub);
    this.deps.setClockFallback(false);
    this.deps.fallback.deactivate();
    if (!quiet) this.deps.onNotice({ kind: 'fallback-off' });
    for (const e of replay) this.submit(e);
    const deferred = this.deferredGoLive;
    this.deferredGoLive = undefined;
    if (deferred) this.submit(deferred);
    this.deps.onChange();
  }
}
