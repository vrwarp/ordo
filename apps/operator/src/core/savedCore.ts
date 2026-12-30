import type { JsonStore } from '@ordo/cache';
import type { HubConnection } from '@ordo/client';
import { joinSaved, loadCopy, saveCopy, slimState } from '@ordo/client/savedLive.ts';
import type { Cue, LiveState, ResolvedPlaylist } from '@ordo/domain';
import { checkInvariants, initialState, isLiveEventShape, isLiveStateShape } from '@ordo/live-state';
import type { Authority, Began, PendingCommand, Taken } from '../lib/liveCore.ts';
import { withTimeout } from '../lib/withTimeout.ts';
import type { Log } from './parts.ts';
import { COPY_SCOPE, CORE_KEY, inRoom, LEGACY_LIVE_KEY } from './storeKeys.ts';

/*
 * The core's record on this computer: written at every change, read when a core starts. The service's copy is saved once,
 * apart from it. What is in the record is the engine's to say (`snapshot`), and what it does with one that it finds.
 */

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
/** A restarted core resumes the fallback authority at once only if it held it this recently. */
export const RESUME_AUTHORITY_MS = 2 * 60_000;
/**
 * A service this PC started without the hub is resumed after a restart for at most a service day (the
 * output windows keep their hold as long); older, the hub is followed and nothing starts unasked.
 */
export const RESUME_HELD_MS = 8 * 60 * 60 * 1000;

export type SavedCoreDeps = {
  store(): JsonStore;
  room(): string | undefined;
  /** The service's copy that the hub gave this core. */
  copies(): HubConnection['copies'];
  snapshot(): CoreSnapshot;
  /** The state passes the invariants. */
  holds(s: LiveState): boolean;
  log: Log;
};

export class SavedCore {
  /** Writes that failed since this core started. */
  failures = 0;
  private queued?: Promise<void>;
  /** The last core snapshot that passed the invariants (the only kind ever persisted; review item 17). */
  private lastGood?: CoreSnapshot;
  private brokenLogged = false;
  /** The copy of the service saved on this PC (or loaded from it) and the save wanted next (see `slim`). */
  private copySavedId?: string;
  private copyWanted?: { id: string; resolved: ResolvedPlaylist; cues: Cue[] };
  private copyCtl?: AbortController;
  /** The id whose save is under way: a GO that names it again must not restart (abort) it. */
  private copySavingId?: string;
  private d: SavedCoreDeps;

  constructor(d: SavedCoreDeps) {
    this.d = d;
  }

  async load(): Promise<CoreSnapshot | undefined> {
    try {
      // Validated at entry (design/25): a corrupt record is ignored and the hub state is used instead.
      const s = await withTimeout(this.d.store().get<CoreSnapshot>(inRoom(CORE_KEY, this.d.room())), 1500);
      let noCopy = false;
      if (s && typeof s.copy === 'string') {
        // A snapshot that names a copy joins it first; an incomplete copy fails validation like a corrupt record.
        const copy = await withTimeout(loadCopy(this.d.store(), inRoom(COPY_SCOPE, this.d.room())), 5000);
        if (copy && copy.id === s.copy) {
          s.state = joinSaved(s.state as never, copy);
          this.d.copies().seed(copy.id, copy.resolved);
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
        this.d.log(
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
      if (s) this.d.log('warn', 'stored core state failed validation; starting from the hub');
      if (this.d.room()) return undefined;
      const legacy = await withTimeout(this.d.store().get<LiveState>(LEGACY_LIVE_KEY), 1000);
      if (isLiveStateShape(legacy)) return { state: legacy, authority: 'hub', pending: [], aids: [], at: 0 };
    } catch {
      /* IndexedDB unavailable: start from the hub */
    }
    return undefined;
  }

  /**
   * The snapshot to persist: the current one when its state passes the invariants, otherwise the last
   * good one with a fresh time (so a restart within RESUME_AUTHORITY_MS still resumes the authority from
   * it), or nothing when there never was a good one. A broken state is never written over a good one.
   */
  private goodSnapshot(): CoreSnapshot | undefined {
    const snap = this.d.snapshot();
    const ok = this.d.holds(snap.state);
    if (ok) {
      this.lastGood = snap;
      this.brokenLogged = false;
      return snap;
    }
    if (!this.brokenLogged) {
      this.brokenLogged = true;
      this.d.log('error', 'live state failed the invariants: keeping the last good snapshot on disk');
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
    const held = this.d.copies();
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
    void saveCopy(this.d.store(), inRoom(COPY_SCOPE, this.d.room()), w.id, w.resolved, w.cues, {
      signal: ctl.signal,
    }).then((r) => {
      if (this.copyCtl === ctl) {
        this.copyCtl = undefined;
        this.copySavingId = undefined;
      }
      if (r === 'saved' || r === 'present') this.copySavedId = w.id;
      else if (r === 'failed') this.failures++;
    });
  }

  /** Persist the core snapshot (coalesced per task). Resolves once written. */
  persist(): Promise<void> {
    if (this.queued) return this.queued;
    this.queued = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        this.queued = undefined;
        const snap = this.goodSnapshot();
        if (!snap) {
          resolve();
          return;
        }
        this.d
          .store()
          .set(inRoom(CORE_KEY, this.d.room()), this.slim(snap))
          .catch(() => {
            this.failures++;
          })
          .finally(resolve);
      });
    });
    return this.queued;
  }
}

const isTaken = (t: unknown): t is Taken =>
  typeof (t as Taken | undefined)?.service === 'string' && Number.isFinite((t as Taken).seq);
