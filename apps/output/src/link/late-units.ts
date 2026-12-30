import type { FromAsset, JobRole } from '@ordo/renderer';
import { LATE_HOLD_MS, LATE_REDRAW_MAX_MS, LATE_RESTARTS, REFRESH_FADE_MS } from '../late.ts';
import type { Arming } from './arming.ts';
import type { Plans } from './plans.ts';

/**
 * Late units (design/14 "Late units"; LinkCore's part): slides shown before all their parts were drawn, when each is
 * drawn again with the parts made since, and what is made again after an asset worker restart.
 */

/**
 * Track G (`GO_ARM_STANDIN`): the GOed slide is not drawn again (its late parts) before its flip time plus this long,
 * so no re-draw competes with the flip for the CPU or replaces the content the flip waits on (`unitRefreshDue`).
 */
export const FLIP_QUIET_MS = 50;

export type LateUnitsDeps = {
  plans: Readonly<Plans>;
  arming: Arming;
  /** Track G on (`GO_ARM_STANDIN`, `deps.armStandin`): the FLIP_QUIET_MS hold of `unitRefreshDue`. */
  armStandin: boolean;
  /** Hub time less this thread's time. */
  clockOffset: () => number;
  diagLog: (line: string) => void;
  requestSync: () => void;
};

export class LateUnits {
  /**
   * Late units (design/14 "Late units"): slide keys the asset worker made units for that the renderer's copy was
   * drawn without (`unitsReady`), to draw again with a fade on screen (silently when only armed), at most once
   * per `REFRESH_FADE_MS` a key and never while a GO's live job is in flight; and when each was last sent.
   */
  readonly unitRefresh = new Set<string>();
  private unitRefreshedAt = new Map<string, number>();
  /**
   * The draw time of each slide key's last re-draw for late parts (`done.rasterMs` of a 'late' job, at most 64
   * keys): what drawing it again costs. Not its first draw, which made the slide cold (its pictures, geometry
   * and units); a re-draw copies the made units.
   */
  readonly redrawMs = new Map<string, number>();
  /**
   * The parts each slide's late job has still to make (its last `unitsReady.left`) and when it said so (Date ms),
   * while any are and the job has not ended (`unitsReady.ended`).
   */
  readonly lateLeft = new Map<string, { left: number; at: number }>();
  /** Slides drawn again this showing because their late job stopped with parts left (`LATE_RESTARTS`). */
  readonly lateRestarts = new Map<string, number>();
  private unitRefreshTimer?: ReturnType<typeof setTimeout>;
  /** When `unitRefreshTimer` syncs (Date ms). */
  private unitRefreshAt = 0;
  /**
   * Slides the renderer holds that a restarted asset worker makes the parts of again before they are drawn again
   * (`{t: 'units'}`): drawn by the worker that went away, with parts left late or made and not drawn in yet.
   */
  readonly remake = new Set<string>();
  /** Slide keys drawn with units left for a late job (`done.unitsLeft`), until all are reported made. */
  readonly lateParts = new Set<string>();
  /** When the last re-draws with late parts reached the renderer (Date ms, by slide key; e2e and diagnostics). */
  readonly lateDrawn = new Map<string, number>();
  private prevLiveSlide = '';
  /** Health: units made by the asset worker, slides shown with parts that came late, its unit-cache bytes. */
  unitsMade = 0;
  unitsLate = 0;
  unitCacheBytes = 0;
  /** Track G: the GOed slide's quiet window (`unitRefreshDue`), by its key and flip time (local Date ms `until`). */
  private flipQuiet: { key: string; at: number; until: number } | undefined;
  private readonly d: LateUnitsDeps;

  constructor(deps: LateUnitsDeps) {
    this.d = deps;
  }

  /**
   * Whether `key`'s late units are to be drawn in now: reported ready, at most once per REFRESH_FADE_MS, and never
   * ahead of a GO's raster (no live job in flight). Not due yet: a sync is asked for when it may be.
   */
  unitRefreshDue(key: string): boolean {
    if (!this.unitRefresh.has(key)) return false;
    if (this.d.arming.inflight.has(key)) return false;
    const now = Date.now();
    let at = (this.unitRefreshedAt.get(key) ?? 0) + REFRESH_FADE_MS;
    // A slide whose re-draw took more than one task (LATE_REDRAW_MAX_MS): drawn again on screen once more, when
    // its late job has made its last part or ended (a jump would wait behind each such re-draw), every part left
    // fading in then; at most LATE_HOLD_MS after the job's last report (a job that stops reporting holds nothing).
    const waiting = this.lateLeft.get(key);
    if (waiting && this.d.plans.live?.slide.key === key && (this.redrawMs.get(key) ?? 0) > LATE_REDRAW_MAX_MS)
      at = Math.max(at, waiting.at + LATE_HOLD_MS);
    for (const r of this.d.arming.inflightRole.values()) if (r === 'live') return false;
    // Track G: nothing of the GOed slide is drawn again before its flip time plus FLIP_QUIET_MS (local time): the
    // re-draw would take the CPU from the flip, and its copy could replace the content the flip is waiting on.
    // Worked out once per GO, bounded by LATE_HOLD_MS from then: a flip time far ahead (or a wrong one) never holds
    // the parts longer.
    if (this.d.armStandin && this.d.plans.live?.slide.key === key) {
      const slideAt = this.d.plans.live.slide.at;
      let q = this.flipQuiet;
      if (q?.key !== key || q.at !== slideAt) {
        const quiet = slideAt - this.d.clockOffset() + FLIP_QUIET_MS;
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
        this.d.requestSync();
      },
      Math.max(0, at - Date.now()) + 5,
    );
  }

  /**
   * The live slide of this sync. One shown again whose late parts never came (its late job was dropped when it left
   * the screen) is drawn again in place, which makes them late again (a new late job: the dropped one's count no
   * longer holds it).
   */
  shown(key: string): void {
    if (key === this.prevLiveSlide) return;
    this.prevLiveSlide = key;
    this.lateRestarts.delete(key);
    if (this.lateParts.has(key) && this.d.arming.has(key)) {
      this.lateLeft.delete(key);
      this.unitRefresh.add(key);
    }
  }

  /** The re-draw of `key` with its late parts is about to be sent. False: none is wanted, or the renderer let it go. */
  take(key: string): boolean {
    const units = this.d.arming.has(key) && this.unitRefresh.delete(key);
    if (units) this.unitRefreshedAt.set(key, Date.now());
    return units;
  }

  /** The asset worker drew a job sent as `role`. */
  drawn(m: Extract<FromAsset, { t: 'done' }>, role: JobRole | undefined): void {
    if (m.unitsMade !== undefined) this.unitsMade = m.unitsMade;
    if (role === 'late' && m.rasterMs !== undefined && m.key.startsWith('sl|')) {
      this.redrawMs.delete(m.key);
      this.redrawMs.set(m.key, m.rasterMs);
      if (this.redrawMs.size > 64) this.redrawMs.delete(this.redrawMs.keys().next().value!);
    }
    if (m.unitCacheBytes !== undefined) this.unitCacheBytes = m.unitCacheBytes;
    if (m.unitsLeft) {
      // Shown (live, or a GO hurried its arm) with parts left to a late job: they come in late.
      if (role === 'live' && !this.lateParts.has(m.key)) {
        this.unitsLate++;
        this.d.diagLog(
          `${m.key.slice(0, 60)}: shown with ${m.unitsLeft} part(s) drawn late (its job ${Math.round(m.ms)} ms: wait ${Math.round(m.waitMs ?? 0)}, busy ${Math.round(m.busyMs ?? 0)}, draw ${Math.round(m.rasterMs ?? 0)})`,
        );
      }
      this.lateParts.add(m.key);
    } else this.lateParts.delete(m.key);
    // A refresh waiting for the GO's live job to be drawn, or for this re-draw (parts made while it ran), may
    // go now.
    if ((role === 'live' || role === 'late') && this.unitRefresh.size) this.d.requestSync();
    if (role === 'late') {
      this.lateDrawn.delete(m.key);
      this.lateDrawn.set(m.key, Date.now());
      if (this.lateDrawn.size > 8) this.lateDrawn.delete(this.lateDrawn.keys().next().value!);
    }
  }

  /**
   * The slide's late parts are made (or, `keys`, drawn differently now): drawn again in place (with a fade
   * while on screen), coalesced. Its late job's last report (`ended`): nothing waits for it any more, the
   * parts it did not make (`left`) stay as drawn this showing; one that names nothing draws nothing again.
   */
  ready(m: Extract<FromAsset, { t: 'unitsReady' }>): void {
    if (!m.left) this.lateParts.delete(m.slideKey);
    if (m.left && !m.ended) this.lateLeft.set(m.slideKey, { left: m.left, at: Date.now() });
    else this.lateLeft.delete(m.slideKey);
    if (!this.d.arming.has(m.slideKey)) return;
    if (m.keys.length) this.unitRefresh.add(m.slideKey);
    // Stopped with parts left because another slide's draw took the layer's live units, this slide on screen
    // all the same: drawn again, which makes them in a new late job (repair 4; at most LATE_RESTARTS a showing).
    else if (m.ended && m.stopped && m.left && this.d.plans.live?.slide.key === m.slideKey) {
      const n = this.lateRestarts.get(m.slideKey) ?? 0;
      if (n < LATE_RESTARTS) {
        this.lateRestarts.set(m.slideKey, n + 1);
        this.unitRefresh.add(m.slideKey);
      }
    }
    this.d.requestSync();
  }

  /**
   * A new asset worker. A slide held with parts left late, or made and not drawn in yet, or whose job was `cutShort`:
   * the new worker makes them again first (`remake`), with or without a refresh pending; drawn again now, its parts
   * would be its stand-ins.
   */
  remakeHeld(cutShort: string[]): void {
    for (const k of new Set([...this.lateParts, ...this.unitRefresh, ...cutShort])) {
      this.unitRefresh.delete(k);
      if (!this.d.arming.has(k)) continue;
      this.remake.add(k);
      this.lateParts.add(k);
    }
  }

  /** Forget what the renderer no longer holds. */
  prune(): void {
    const { arming } = this.d;
    for (const k of this.unitRefresh) if (!arming.has(k)) this.unitRefresh.delete(k);
    for (const k of this.lateParts) if (!arming.has(k)) this.lateParts.delete(k);
    for (const k of this.lateLeft.keys()) if (!arming.has(k)) this.lateLeft.delete(k);
    for (const k of this.lateRestarts.keys()) if (!arming.has(k)) this.lateRestarts.delete(k);
    for (const k of this.remake) if (!arming.has(k)) this.remake.delete(k);
  }
}
