import {
  type LiveEvent,
  type LiveState,
  DEGRADED_MAX,
  quarantinePresentation,
  validatePlaylist,
  type Degraded as DomainDegraded,
  type ResolvedPlaylist,
  resolvePlaylist,
  GoLiveRejection,
  type Take,
  type Playlist,
  partOf,
  withTaken,
  resolvedSizeRefusal,
  type LiveCommand,
  newId,
  type Presentation,
  type LiveFixes,
  liveFixesOf,
  sameDeck,
  bandRecordOf,
  GOLIVE_ENDED_REASON,
} from '@ordo/domain';
import { LoopClock, ADVANCE_ID, refuseReport, clampAt } from '@ordo/live-core';
import { initialState, settleTextEdits, startedWith, reduce } from '@ordo/live-state';
import type { Logger } from 'pino';
import { readCopy, copyJson } from './copybytes.ts';
import type { DB } from './db.ts';
import { CUES_IN_WORKER_ON, manifestDigest } from './golive-worker.ts';
import { GoLivePrep, DECKS_UNREAD_ON, type Prepared, type PreparedCues } from './goliveprep.ts';
import { type Who, LiveAside, nameOf } from './liveaside.ts';
import { LiveRows, unsound } from './liverows.ts';
import { type LiveSource, type GoLiveInputs, LiveRejection } from './livesource.ts';
import { type Named, namedIn, filesIn } from './services.ts';

export type Origin =
  | { role: 'operate'; id?: string; who?: Who }
  | { role: 'output' | 'stage'; outputId: string; id?: string }
  | { role: 'system'; id?: string };

/**
 * Whether a restart would bring back the state in memory (ADR 0019): not while a write of it failed (the data
 * folder's disk is full) and has not succeeded since.
 */
export type LiveStorage = { ok: true } | { ok: false; since: number; error: string };
/**
 * A goLive's delta also names its copy: the bytes of `event.resolved` as the live service holds them (UTF-8
 * JSON) and their SHA-256, so a listener that sends the delta never serialises the copy (design/29 §2.3 M2).
 */
export type DeltaListener = (d: {
  seq: number;
  fromSeq: number;
  event: LiveEvent;
  id?: string;
  copy?: { id: string; json: Uint8Array };
}) => void;
export type StateListener = (state: LiveState) => void;

export { AT_FUTURE_MS, AT_PAST_MS, AT_REPLACE_MS } from '@ordo/live-core';
export { DEGRADED_MAX, quarantinePresentation, validatePlaylist };
export type Degraded = DomainDegraded;

/** Hub-authoritative live state: resolve, reduce, journal, snapshot, broadcast. */
export class LiveService {
  state: LiveState = initialState();
  private deltaListeners: DeltaListener[] = [];
  private stateListeners: StateListener[] = [];
  private dirty = false;
  private snapshotTimer?: NodeJS.Timeout;
  /**
   * Moves loops on. An advance whose write fails (the data folder's disk is full) is made in memory (`apply`, ADR 0019).
   * Anything else `apply` raises would be an uncaught exception out of a timer's callback, which the live process answers
   * with a restart (main.ts) in the middle of a service: the clock catches it. The first and then one in 30 are logged.
   */
  private loop = new LoopClock({
    now: () => this.now(),
    timer: (fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref();
      return () => clearTimeout(t);
    },
    state: () => this.state,
    advance: (event) => void this.apply(event, ADVANCE_ID),
    failed: (e, cue, failures) => {
      if (failures % 30 === 0)
        this.log.error(
          { err: (e as Error).message, cue, failures: failures + 1 },
          'the loop could not advance; the cue stays and the advance is tried again',
        );
    },
  });
  /**
   * Set while what is saved is behind the state in memory (ADR 0019): a write failed (the data folder's disk is
   * full) and the event was applied all the same. `since` is the first failure's time, `error` the last one's.
   */
  private unsaved?: { since: number; error: string; failures: number };
  private storageListeners: ((s: LiveStorage) => void)[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  /** goLives in arrival order among themselves, each entering `queue` once prepared (design/29 M8). */
  private goLiveChain: Promise<unknown> = Promise.resolve();
  /** Bumped by End service: a goLive sent before it and still being prepared is not applied after it. */
  private goLiveGen = 0;
  /** Playlists of goLives sent and not yet applied or refused, by count. */
  private pendingGoLives = new Map<string, number>();
  /** goLives of the in-process source waiting for their picture keys (`LiveSource.ready`). */
  private readyWaits = 0;
  /** Warnings from the last restore (tests and diagnostics). */
  restoreWarnings: string[] = [];
  /**
   * The SHA-256 of the copy the last prepared goLive applied (design/29 M2: live-by-ref names the running
   * service by it). Undefined after a goLive resolved on the loop (the in-process source).
   */
  resolvedId?: string;

  /** Who started the service, and changes of ended ones on their way into the library. */
  readonly aside: LiveAside;
  /** The copy as it went live; unknown after a restart. `state.resolved` has what was changed since. */
  private wentLive?: ResolvedPlaylist;
  private db: DB;
  private source: LiveSource;
  private log: Logger;
  /** What is kept in the database: snapshots, journal, the rows of the copy and the cue list. */
  readonly rows: LiveRows;
  /** The goLives being prepared beside the running service. */
  readonly prep: GoLivePrep;
  private opts: {
    snapshotIntervalMs: number;
    now?: () => number;
    byRef?: boolean;
    prerender?: { on: boolean; store: boolean; moving?: boolean };
    cuesInWorker?: boolean;
    decksUnread?: boolean;
    room?: string;
    keepCopy?: (service: string, json: Uint8Array) => void;
  };
  /** ORDO_LIVE_BYREF: the snapshot and the journal name the copy instead of holding it (default on). */
  readonly byRef: boolean;
  constructor(
    db: DB,
    source: LiveSource,
    log: Logger,
    opts: {
      snapshotIntervalMs: number;
      now?: () => number;
      byRef?: boolean;
      /**
       * The hub's switch for pictures (store-2, `HubConfig.prerender`): `on` is what the Go-live picture line (W33)
       * follows, `store` false lists no picture rows and no key set. Absent: as before the switch existed.
       */
      prerender?: { on: boolean; store: boolean; moving?: boolean };
      /** d/svc 10a: the goLive worker serialises and hashes the cue list. Absent: `CUES_IN_WORKER_ON`. */
      cuesInWorker?: boolean;
      /** Absent: `DECKS_UNREAD_ON`. */
      decksUnread?: boolean;
      /** The room it serves (design/39 §4). */
      room?: string;
      /** Keeps the copy of a service that ends (services.ts). */
      keepCopy?: (service: string, json: Uint8Array) => void;
    },
  ) {
    this.db = db;
    this.source = source;
    this.log = log;
    this.opts = opts;
    this.byRef = opts.byRef ?? true;
    this.rows = new LiveRows(db, log, this.byRef, () => this.state);
    const p = opts.prerender;
    this.prep = new GoLivePrep({
      source,
      log,
      now: () => this.now(),
      decksUnread: this.byRef && (opts.decksUnread ?? DECKS_UNREAD_ON),
      cuesInWorker: opts.cuesInWorker ?? CUES_IN_WORKER_ON,
      // B2: `moving` (`movingOn`) is always given with the switch, so the domain constant never decides for a hub.
      pictures: p ? { prerenderOn: p.on, pictures: p.store, moving: p.moving === true } : {},
    });
    this.aside = new LiveAside(db, log);
  }

  now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  onDelta(fn: DeltaListener): void {
    this.deltaListeners.push(fn);
  }
  onState(fn: StateListener): void {
    this.stateListeners.push(fn);
  }
  /** Called when the live state stops being saved, and when it is saved again (`storage`). */
  onStorage(fn: (s: LiveStorage) => void): void {
    this.storageListeners.push(fn);
  }

  /**
   * Whether a restart now would bring back the state in memory (ADR 0019). Not ok: a write failed and the service
   * went on in memory; every event and every snapshot tick tries again.
   */
  storage(): LiveStorage {
    return this.unsaved ? { ok: false, since: this.unsaved.since, error: this.unsaved.error } : { ok: true };
  }

  /** A write failed and the state went on in memory: say so (the first failure and then one in 30 are logged). */
  private markUnsaved(e: unknown, what: string): void {
    const error = (e as Error)?.message ?? String(e);
    const first = !this.unsaved;
    this.unsaved = {
      since: this.unsaved?.since ?? Date.now(),
      error,
      failures: (this.unsaved?.failures ?? 0) + 1,
    };
    // the snapshot tick tries again whether or not anything else changes
    this.dirty = true;
    if (first || this.unsaved.failures % 30 === 0)
      this.log.error(
        { err: error, what, seq: this.state.seq, failures: this.unsaved.failures },
        'the live state could not be saved (is the disk full?); the service goes on in memory and the write is tried again',
      );
    if (first) for (const l of this.storageListeners) l(this.storage());
  }

  /** What is saved is the state in memory again. */
  private markSaved(): void {
    if (!this.unsaved) return;
    this.log.info(
      { seq: this.state.seq, failures: this.unsaved.failures, forMs: Date.now() - this.unsaved.since },
      'the live state is saved again',
    );
    this.unsaved = undefined;
    for (const l of this.storageListeners) l(this.storage());
  }

  /** Reads the saved state back (`LiveRows.restore`). Never throws: with nothing usable the service starts idle. */
  restore(): void {
    const { state, warnings } = this.rows.restore();
    this.state = state;
    this.restoreWarnings = warnings;
    // A restore that skipped a bad snapshot writes a good one now, so the next restart starts from it.
    if (warnings.length) this.dirty = true;
  }

  start(): void {
    this.restore();
    this.aside.load();
    void this.aside.flush();
    // Copies nothing names any more (an older run's, a torn write's) go once at start. With the disk full they stay
    // (`collect` warns and raises nothing): a hub restarted then still starts, and still runs the service (ADR 0019).
    if (this.byRef) this.rows.collect();
    this.snapshotTimer = setInterval(() => this.snapshot(), this.opts.snapshotIntervalMs);
    this.snapshotTimer.unref();
    this.loop.arm();
  }

  stop(): void {
    clearInterval(this.snapshotTimer);
    this.loop.stop();
    this.prep.close();
    this.aside.stop();
    this.snapshot(true);
  }

  /**
   * Write the current state as the snapshot; the one it replaces moves to live_snapshot_prev (the newest
   * SNAPSHOTS_PREV_KEEP are kept). Only a state that passes its own validation is written.
   */
  snapshot(force = false): void {
    if (!this.dirty && !force) return;
    const why = unsound(this.state);
    if (why) {
      this.log.error({ why, seq: this.state.seq }, 'live state failed validation; snapshot skipped');
      return;
    }
    try {
      this.rows.write();
      this.dirty = false;
      // The snapshot is the whole state: whatever the journal missed while writes failed no longer matters.
      this.markSaved();
    } catch (e) {
      if (this.unsaved) this.markUnsaved(e, 'snapshot');
      else this.log.error({ err: (e as Error).message }, 'live snapshot failed');
    }
  }

  /** Playlist, presentations, media and fonts currently frozen in the live session (edit locks). */
  locks(): { playlistId?: string; presentations: Set<string>; media: Set<string>; fonts: Set<string> } {
    const r = this.state.mode === 'live' ? this.state.resolved : undefined;
    return {
      playlistId: r?.playlist.id,
      presentations: new Set(Object.keys(r?.presentations ?? {})),
      media: new Set(Object.keys(r?.media ?? {})),
      // The faces the frozen copy draws with (goLive keeps the families its slides and looks name): a font
      // removed under a running service would leave an output that reloads without it (design/28 §5.1).
      fonts: new Set((r?.fonts ?? []).map((f) => f.id)),
    };
  }

  /**
   * Resolve a playlist into the frozen copy a goLive carries, on this loop: the in-process source only (a
   * remote source's goLive is prepared in golive-worker.ts, `prepare`). Every presentation is validated
   * against the schema; what fails is quarantined (design/25) and listed in `degraded`, and the service still
   * goes live. Missing presentations, media that is not ready and a service past GOLIVE_MAX_BYTES (W58) still
   * refuse the goLive. Throws LiveRejection.
   */
  resolve(playlistId: string, given?: GoLiveInputs): ResolvedPlaylist {
    try {
      return resolvePlaylist(given ?? this.source.goLiveInputs(playlistId), playlistId, {
        ...this.prep.pictures,
        digest: manifestDigest,
        warn: (message, detail) => this.log.warn(detail ?? {}, message),
      });
    } catch (e) {
      if (e instanceof GoLiveRejection) throw new LiveRejection(e.message);
      throw e;
    }
  }

  /**
   * The output whose reports of media.ended/audio.ended count: the audio master (design/18). Undefined when
   * no master is configured, in which case any output window is believed.
   */
  audioMasterId(): string | undefined {
    return this.source.settings().outputs.find((o) => o.audioMaster && o.kind !== 'stage')?.id;
  }

  /** Message presets for the /actions bridge. */
  messagePresets(): string[] {
    return this.source.settings().surfaces.messagePresets ?? [];
  }

  /** What `take` needs of the library, as a playlist: only while this playlist is the one that runs. */
  private partFor(playlistId: string, take: Take): Playlist {
    const running = this.state.mode === 'live' ? this.state.resolved : undefined;
    if (running?.playlist.id !== playlistId) throw new LiveRejection('This service is not running any more.');
    return partOf(running.playlist, take);
  }

  /** The running copy, as it is by now, with what `take` brings (`withTaken`): the event every screen gets. */
  private takeEvent(playlistId: string, take: Take, part: ResolvedPlaylist): LiveEvent {
    this.partFor(playlistId, take);
    const now = settleTextEdits(this.state, true);
    try {
      const resolved = withTaken(now.resolved!, part, take, {
        digest: manifestDigest,
        ...(now.fixedTexts ? { fixed: now.fixedTexts } : {}),
      });
      // What it is changed from, for End service: what was taken is as it came, and nobody's fix.
      if (this.wentLive) this.taking = withTaken(this.wentLive, part, take, { digest: manifestDigest });
      const { aside } = take;
      return { k: 'goLive', resolved, keep: true, at: this.now(), ...(aside ? { aside } : {}) };
    } catch (e) {
      if (e instanceof GoLiveRejection) throw new LiveRejection(e.message);
      throw e;
    }
  }
  private taking?: ResolvedPlaylist;

  /** `take` prepared beside the running service, as a goLive is (a remote source). */
  private async takePrepared(playlistId: string, take: Take, origin: Origin): Promise<number> {
    const part = this.partFor(playlistId, take);
    const bundle = await this.source.part!(part);
    const r = await this.prep.asOfNow(playlistId, await this.prep.check(playlistId, bundle, false));
    if (!r.ok) throw new LiveRejection(r.reason);
    return this.enqueue(() => {
      const size = resolvedSizeRefusal(
        (this.rows.resolvedCopy()?.json.byteLength ?? 0) + r.buffer.byteLength,
      );
      if (size) throw new LiveRejection(size);
      const event = this.takeEvent(playlistId, take, readCopy(r.buffer, r.deckSpans));
      return this.apply(event, origin.id, undefined, 'who' in origin ? origin.who : undefined);
    });
  }

  /** Validate a command against its origin and turn it into a reducer event. */
  toEvent(cmd: LiveCommand | LiveEvent, origin: Origin): LiveEvent {
    if (origin.role === 'output' || origin.role === 'stage') {
      if (cmd.k !== 'media.ended' && cmd.k !== 'audio.ended')
        throw new LiveRejection('Output windows may only report media.ended and audio.ended');
      if (origin.role === 'stage') throw new LiveRejection('The stage screen does not play media');
      const why = refuseReport(this.state, cmd, { outputId: origin.outputId, master: this.audioMasterId() });
      if (why) throw new LiveRejection(why);
      return cmd;
    }
    if (cmd.k === 'goLive') {
      if (!('playlistId' in cmd) || 'resolved' in cmd)
        throw new LiveRejection('goLive must carry only playlistId; the hub resolves it');
      if (cmd.take) {
        const part = this.source.partInputs?.(this.partFor(cmd.playlistId, cmd.take));
        return this.takeEvent(cmd.playlistId, cmd.take, this.resolve(cmd.playlistId, part));
      }
      this.refuseOther(cmd.playlistId, cmd.replaces);
      return { k: 'goLive', resolved: this.resolve(cmd.playlistId) };
    }
    if (origin.role === 'operate') return this.clampAt(cmd as LiveEvent);
    return cmd as LiveEvent;
  }

  /**
   * An operator clock that is off (a bad offset estimate, a laptop that slept) must not seek videos or skew
   * timers: `at` outside a short window around the hub clock is replaced by now + 33 ms.
   */
  clampAt(ev: LiveEvent): LiveEvent {
    const now = this.now();
    const out = clampAt(ev, now);
    if (out !== ev && 'at' in ev && typeof ev.at === 'number')
      this.log.warn(
        { k: ev.k, at: ev.at, offsetMs: Math.round(ev.at - now) },
        'operator at out of range; replaced',
      );
    return out;
  }

  /** Submit a command: validate, reduce, journal, broadcast. Returns the new seq. */
  submit(cmd: LiveCommand | LiveEvent, origin: Origin): number {
    return this.apply(
      this.toEvent(cmd, origin),
      origin.id,
      undefined,
      'who' in origin ? origin.who : undefined,
    );
  }

  /** One playlist never takes another's place by accident, however close together two people press Go live. */
  private refuseOther(playlistId: string, replaces: string | undefined): void {
    const running = this.state.mode === 'live' ? this.state.resolved?.playlist : undefined;
    if (!running || running.id === playlistId || running.id === replaces) return;
    throw new LiveRejection(`“${running.name}” is live. End that service first.`);
  }

  /** The service that is about to end or be replaced: what was changed in it goes to the library. */
  private keepFixes(who: Who | undefined): void {
    if (this.toldElsewhere) return;
    try {
      const now = this.state.mode === 'live' ? settleTextEdits(this.state, true).resolved : undefined;
      if (!now) return;
      const fixes = this.fixesOf(now);
      if (fixes)
        this.aside.tell({
          fixes,
          viewer: who?.viewer ?? { kind: 'none' },
          savedBy: who?.savedBy ?? 'system@live',
          ...(this.aside.started ? { service: this.aside.started.id } : {}),
        });
    } catch (e) {
      // Never in the way of End service.
      this.log.error({ err: (e as Error).message }, 'could not tell what was changed in the service');
    }
  }

  /** The id of the service that runs. */
  get service(): string | undefined {
    return this.state.mode === 'live' ? this.aside.started?.id : undefined;
  }

  /**
   * A service that Booth went on with, and ended, while this hub was away (design/42 §5 step 1). It ends here too, unless
   * another one runs by now, or somebody has used it since `seq`, the last Booth had of it: then Booth asks (`force`). What
   * was changed in it Booth tells itself, all of it, because its copy went on from this one (`POST /service-fixes`).
   */
  endTaken(m: { service: string; seq: number; force?: boolean }, who?: Who): 'ended' | 'other' | 'used' {
    if (this.service !== m.service) return 'other';
    const used = this.rows.usedSince(m.seq);
    if (used && !m.force) return 'used';
    this.toldElsewhere = !used;
    try {
      this.apply({ k: 'endService', at: this.now() }, undefined, undefined, who);
    } finally {
      this.toldElsewhere = false;
    }
    this.log.info(
      { service: m.service, seq: m.seq, used },
      'ended a service that had ended on the operator PC',
    );
    return 'ended';
  }
  private toldElsewhere = false;

  /** It is the service that runs, and nobody did anything in it here since the operator's PC went on with it. */
  private unused(taken: { service: string; seq: number } | undefined): boolean {
    return !!taken && this.service === taken.service && !this.rows.usedSince(taken.seq);
  }

  private noteStart(who: Who | undefined, at?: number, named?: Named): void {
    const r = this.state.resolved!;
    const { viewer: _v, savedBy: _s, ...by } = who ?? ({} as Partial<Who>);
    const id = newId();
    this.aside.setStarted({
      id,
      playlistId: r.playlist.id,
      ...(at === undefined ? {} : { at }),
      ...(who ? { who: by } : {}),
    });
    try {
      this.aside.tell({
        t: 'start',
        id,
        room: this.opts.room ?? 'main',
        at: at ?? this.now(),
        ...(who ? { by: nameOf(who) } : {}),
        playlist: { id: r.playlist.id, rev: r.playlist.rev, name: r.playlist.name.slice(0, 500) },
        ...(named ?? namedIn(r, copyJson(r).toString('utf8'))),
      });
    } catch (e) {
      this.log.error({ err: (e as Error).message }, 'could not tell the library that a service began');
    }
  }

  /**
   * What was changed in the running service goes into the library now, because another room goes live with some of the same
   * (design/39 S2), in the name of whoever changed it last. From then on it is the version the library made that is changed.
   */
  async saveNow(of: { playlistId: string; decks: readonly string[] }): Promise<void> {
    const now = this.state.mode === 'live' ? settleTextEdits(this.state, true).resolved : undefined;
    const who = this.changedBy;
    if (!now || !who || !this.source.saveFixes) return;
    const all = this.fixesOf(now);
    const wanted = new Set(of.decks);
    const decks = all?.decks.filter((d) => wanted.has(d.id)) ?? [];
    const playlist = now.playlist.id === of.playlistId ? all?.playlist : undefined;
    if (!playlist && !decks.length) return;
    const service = this.aside.started?.id;
    const saved = await this.source.saveFixes({
      ...(service ? { service } : {}),
      fixes: { ...(playlist ? { playlist } : {}), decks },
      viewer: who.viewer,
      savedBy: who.savedBy,
    });
    if (this.aside.started?.id !== service) return;
    if (saved.playlist !== undefined) this.saved.playlist = { was: now.playlist, rev: saved.playlist };
    for (const [id, rev] of Object.entries(saved.decks ?? {})) {
      const was = now.presentations[id];
      if (was) this.saved.decks.set(id, { was, rev });
    }
  }
  private changedBy?: Who;
  private saved: {
    playlist?: { was: Playlist; rev: number };
    decks: Map<string, { was: Presentation; rev: number }>;
  } = { decks: new Map() };

  /** What was changed in the service since it went live, or since it was last saved. */
  private fixesOf(now: ResolvedPlaylist): LiveFixes | undefined {
    const was = this.wentLive;
    const { playlist, decks } = this.saved;
    const fixes = liveFixesOf(now, {
      playlist: playlist?.was ?? was?.playlist,
      rehearsal: !!this.state.rehearsal,
      deck: (id) => decks.get(id)?.was ?? was?.presentations[id],
      untouched: (id) => !decks.has(id) && !!was && sameDeck(now.presentations, was.presentations, id),
    });
    return (
      fixes && {
        ...(fixes.playlist
          ? { playlist: playlist ? { ...fixes.playlist, rev: playlist.rev } : fixes.playlist }
          : {}),
        decks: fixes.decks.map((d) => ({ ...d, rev: decks.get(d.id)?.rev ?? d.rev })),
      }
    );
  }

  /** The running service ends, or another takes its place: what it showed is kept, and its record is closed. */
  private noteEnd(who: Who | undefined): void {
    const id = this.aside.started?.id;
    if (!id) return;
    try {
      const now = settleTextEdits(this.state, true).resolved;
      if (now) this.opts.keepCopy?.(id, this.rows.copy?.object === now ? this.rows.copy.json : copyJson(now));
    } catch (e) {
      this.log.error({ err: (e as Error).message }, 'could not keep what the service showed');
    }
    this.aside.tell({
      t: 'end',
      id,
      at: this.now(),
      ...(who ? { by: nameOf(who) } : {}),
      band: bandRecordOf(this.state, this.saved.playlist?.was ?? this.wentLive?.playlist),
    });
  }

  /**
   * Submit in arrival order. With a remote source a goLive enters the queue only once it is prepared
   * (design/29 §2.3 M8): fetched and checked beside the running service, so GO, Next and Clear sent meanwhile
   * apply to the running service at once; the goLive then applies with one parse of the prepared copy.
   * goLives keep their order among themselves. The operator sends goLive once POST /live/prepare reports it
   * ready, so a `next` it sends after Go live still applies to the new playlist. End service keeps its place
   * after a goLive still being prepared: that goLive is cancelled (its fetch abandoned) and refused with
   * GOLIVE_ENDED_REASON, so the screens never go live again after the operator ended the service.
   */
  submitQueued(cmd: LiveCommand | LiveEvent, origin: Origin): Promise<number> {
    const trusted = origin.role === 'operate' || origin.role === 'system';
    if (cmd.k === 'goLive' && 'playlistId' in cmd && cmd.take && this.source.part && trusted)
      return this.takePrepared(cmd.playlistId, cmd.take, origin);
    if (cmd.k === 'goLive' && 'playlistId' in cmd && !('resolved' in cmd) && this.source.bundle && trusted) {
      const playlistId = cmd.playlistId;
      const gen = this.goLiveGen;
      this.pendingGoLives.set(playlistId, (this.pendingGoLives.get(playlistId) ?? 0) + 1);
      const prepared = this.prep.preparedFor(playlistId);
      const p = this.goLiveChain
        .then(() => prepared)
        .then((r) => this.prep.withMatchFiles(playlistId, r))
        .then((r) => this.prep.asOfNow(playlistId, r))
        .then((r) =>
          this.enqueue(() => {
            if (gen !== this.goLiveGen) throw new LiveRejection(GOLIVE_ENDED_REASON);
            this.refuseOther(playlistId, cmd.replaces);
            return this.applyPrepared(playlistId, r, origin);
          }),
        )
        .finally(() => {
          const n = (this.pendingGoLives.get(playlistId) ?? 1) - 1;
          if (n > 0) this.pendingGoLives.set(playlistId, n);
          else this.pendingGoLives.delete(playlistId);
        });
      this.goLiveChain = p.catch(() => undefined);
      return p;
    }
    const wait =
      cmd.k === 'goLive' &&
      'playlistId' in cmd &&
      !('resolved' in cmd) &&
      trusted &&
      this.state.mode === 'idle'
        ? this.source.ready?.(cmd.playlistId)
        : undefined;
    if (wait && cmd.k === 'goLive' && 'playlistId' in cmd) {
      // The in-process source: the picture key rows are brought up to date first (at most a few seconds); an End
      // service sent meanwhile cancels this goLive as it does a prepared one, and the commands sent behind it wait
      // for it, so they apply to the new playlist in the order they were sent.
      const playlistId = cmd.playlistId;
      const gen = this.goLiveGen;
      this.pendingGoLives.set(playlistId, (this.pendingGoLives.get(playlistId) ?? 0) + 1);
      this.readyWaits++;
      const p = this.goLiveChain
        .then(() => wait)
        .then(() =>
          this.enqueue(() => {
            if (gen !== this.goLiveGen) throw new LiveRejection(GOLIVE_ENDED_REASON);
            return this.submit(cmd, origin);
          }),
        )
        .finally(() => {
          this.readyWaits--;
          const n = (this.pendingGoLives.get(playlistId) ?? 1) - 1;
          if (n > 0) this.pendingGoLives.set(playlistId, n);
          else this.pendingGoLives.delete(playlistId);
        });
      this.goLiveChain = p.catch(() => undefined);
      return p;
    }
    if (cmd.k === 'endService' && trusted && this.pendingGoLives.size) {
      // The goLives sent before it and still being prepared are cancelled.
      this.goLiveGen++;
      this.prep.cancel(this.pendingGoLives.keys());
    }
    if (this.readyWaits > 0) {
      // behind a goLive that waits for its picture keys: keep the order the commands were sent in
      const p = this.goLiveChain.then(() => this.enqueue(() => this.submit(cmd, origin)));
      this.goLiveChain = p.catch(() => undefined);
      return p;
    }
    return this.enqueue(() => this.submit(cmd, origin));
  }

  private enqueue<T>(run: () => T): Promise<T> {
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** Apply a prepared goLive: the copy the worker serialised, its decks unread (design/29 M8, D13; `DECKS_UNREAD_ON`). */
  private applyPrepared(playlistId: string, r: Prepared, origin: Origin): number {
    if (!r.ok) throw new LiveRejection(r.reason);
    // Without the worker's cue list the reducer makes it, which reads every deck.
    const resolved = readCopy(r.buffer, r.cues?.list ? r.deckSpans : []);
    // The prepared bytes stay as the copy's bytes (named by the id the worker hashed them with): nothing that
    // follows serialises the copy again (live-by-ref).
    const seq = this.apply(
      { k: 'goLive', resolved },
      origin.id,
      { id: r.resolvedId, json: r.buffer, named: r.named, ...(r.cues ? { cues: r.cues } : {}) },
      'who' in origin ? origin.who : undefined,
    );
    this.resolvedId = r.resolvedId;
    this.source.applied?.(playlistId);
    return seq;
  }

  /**
   * Apply an event: reduce, journal, broadcast. A full disk never stops the service (prd/08, ADR 0019): when the
   * write fails the event is applied in memory all the same and sent to every screen, `storage()` says that what is
   * saved is behind, and the write is tried again. While it is behind the journal has a gap, so the next event's
   * transaction first writes a snapshot of the state as it is then (whole again, or unchanged); the snapshot tick
   * does the same without waiting for an event. A restart meanwhile comes back at the last state that was saved,
   * and the operator's PC, which has the newer one, hands it back (design/17).
   */
  apply(
    event: LiveEvent,
    id?: string,
    prepared?: { id: string; json: Uint8Array; cues?: PreparedCues; named?: Named },
    who?: Who,
  ): number {
    const fromSeq = this.state.seq;
    const { resolved: before, pendingTextEdits: waiting } = this.state;
    if ((event.k === 'goLive' && !event.keep) || event.k === 'endService') {
      this.keepFixes(who);
      this.noteEnd(who);
    }
    const made = event.k === 'goLive' ? prepared?.cues?.list : undefined;
    this.state =
      event.k === 'goLive' && made
        ? startedWith(this.state, event.resolved, made)
        : reduce(this.state, event);
    const newer = event.k === 'goLive' && !!event.keep;
    if (newer) this.tookNewer(before);
    else if (event.k === 'goLive' || event.k === 'endService') {
      this.changedBy = undefined;
      this.saved = { decks: new Map() };
    }
    // A fix of the slide on air waits in the state until it has left, and is a change all the same (`saveNow`).
    else if (who && (this.state.resolved !== before || this.state.pendingTextEdits !== waiting))
      this.changedBy = who;
    const seq = this.state.seq;
    const service = this.aside.started?.id;
    if (service && (event.k === 'looks.show' || event.k === 'prerender.add')) {
      const files = filesIn(JSON.stringify(event));
      if (files.length) this.aside.tell({ t: 'more', id: service, files });
    }
    if (event.k === 'goLive' && !newer) {
      this.wentLive = this.state.resolved;
      this.noteStart(who, this.now(), prepared?.named);
    } else if (event.k === 'endService') {
      this.wentLive = undefined;
      this.aside.setStarted(undefined);
    }
    if (event.k === 'goLive' || event.k === 'endService')
      this.rows.took(event.k === 'goLive' ? prepared : undefined);
    // A goLive is journalled by name (its copy is in the rows, written in the same transaction as the journal row
    // and the snapshot: a snapshot never names a copy that is not there); every other event is its small self.
    const copy = event.k === 'goLive' && this.byRef ? this.rows.resolvedCopy() : undefined;
    const behind = !!this.unsaved;
    const write = () => {
      if (behind) this.rows.write();
      if (copy) this.rows.writeRows(copy, true);
      this.rows.journal(seq, this.now(), id, event, copy);
      this.dirty = true;
      if (!behind && (event.k === 'goLive' || event.k === 'endService')) this.snapshot(true);
    };
    try {
      this.db.transaction(write)();
      this.markSaved();
    } catch (e) {
      this.markUnsaved(e, event.k);
    }
    for (const l of this.deltaListeners) l({ seq, fromSeq, event, id, ...(copy ? { copy } : {}) });
    this.loop.arm();
    return seq;
  }

  /** Something new was taken into the running service (`withTaken`): what it is compared with, and its record. */
  private tookNewer(before: ResolvedPlaylist | undefined): void {
    const { taking } = this;
    this.taking = undefined;
    const now = this.state.resolved;
    if (!now || now === before) return;
    if (taking) this.wentLive = taking;
    for (const id of this.saved.decks.keys())
      if (now.presentations[id]?.rev !== before?.presentations[id]?.rev) this.saved.decks.delete(id);
    const id = this.aside.started?.id;
    const had = new Set(before?.files.map((f) => f.hash));
    const files = now.files.flatMap((f) => (had.has(f.hash) ? [] : [f.hash]));
    if (id && files.length) this.aside.tell({ t: 'more', id, files });
  }

  /**
   * Operator reconciliation after degraded mode (design/17): accepted when the hub is idle, or live with
   * the same playlist and a lower seq, or when forced. The incoming state must pass the structural check
   * and the invariants: a broken state is never adopted.
   */
  adopt(
    incoming: unknown,
    force = false,
    who?: Who,
    taken?: { service: string; seq: number },
  ): { ok: true; seq: number } | { ok: false; reason: string } {
    const why = unsound(incoming);
    if (why) return { ok: false, reason: `invalid state: ${why}` };
    const st = incoming as LiveState;
    const hub = this.state;
    const samePlaylist =
      hub.mode === 'live' && st.mode === 'live' && hub.resolved?.playlist.id === st.resolved?.playlist.id;
    if (!force && hub.mode !== 'idle' && !(samePlaylist && (hub.seq < st.seq || this.unused(taken)))) {
      return {
        ok: false,
        reason: samePlaylist ? 'hub state is newer' : 'hub is live with a different playlist',
      };
    }
    // Another playlist takes its place: what was changed in it is not in the state that comes. A service that ended on
    // the operator's PC is told by that PC (`POST /service-fixes`).
    if (!samePlaylist && hub.mode === 'live') {
      if (st.mode === 'live') this.keepFixes(who);
      this.noteEnd(who);
    }
    if (st.resolved?.manifestId !== this.wentLive?.manifestId) this.wentLive = undefined;
    if (st.mode !== 'live') this.aside.setStarted(undefined);
    const seq = Math.max(st.seq, hub.seq + 1);
    this.state = { ...st, seq };
    if (st.mode === 'live' && !samePlaylist) this.noteStart(who);
    this.rows.copy = undefined;
    // The adopted copy is named (one serialisation), its rows, the journal row and the snapshot in one transaction.
    // When it cannot be written (the disk is full) the state is adopted in memory all the same, as an event is
    // (ADR 0019): the operator's state is the service, and a hub that refused it would leave the PC carrying the
    // service for as long as the disk stays full.
    try {
      this.db.transaction(() => {
        if (this.byRef && this.state.mode === 'live') this.rows.resolvedCopy();
        this.rows.journalAdopt(seq, this.now(), hub.seq, force);
        this.rows.write();
      })();
      this.dirty = false;
      this.markSaved();
    } catch (e) {
      this.markUnsaved(e, 'adopt');
    }
    this.log.info({ fromSeq: hub.seq, seq, force }, 'adopted operator state');
    for (const l of this.stateListeners) l(this.state);
    this.loop.arm();
    return { ok: true, seq };
  }
}
