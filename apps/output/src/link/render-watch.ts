import { EMPTY_TELEMETRY, type RenderTelemetry } from '@ordo/renderer';
import { type HostStatus, type LinkToMain, RENDER_DEAD_AFTER_MS } from '../host-protocol.ts';

/**
 * The render worker as the link sees it (LinkCore's part): its telemetry, added up over its generations, and the check
 * that it still presents frames (crash-only restarts, design/25).
 */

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
/** A GPU device rebuild longer than this is treated as a stuck renderer after all. */
const REBUILD_MAX_MS = 15_000;

export type RenderWatchDeps = {
  post: (m: LinkToMain) => void;
  diagLog: (line: string) => void;
};

export class RenderWatch {
  /** The render worker’s last telemetry, and the counters of the generations before it. */
  tel: RenderTelemetry = { ...EMPTY_TELEMETRY };
  private telBase = { presented: 0, missed: 0, lateFlips: 0, longTasks: 0, gpuLost: 0 };
  private renderStartedAt = Date.now();
  readonly presentedSeen = { count: -1, at: Date.now(), raf: -1, rafAt: Date.now() };
  /** When the render worker last posted its telemetry (0 never). */
  private renderTelAt = 0;
  /** The no-frame check's previous run (-1 none) and the end of the last gap between its runs (0 none). */
  private renderCheckAt = -1;
  private renderResumedAt = 0;
  private stallRestarts: number[] = [];
  /** A GPU device rebuild in progress since (0 none): the no-frame check waits for it. */
  private rebuildingSince = 0;
  private readonly d: RenderWatchDeps;

  constructor(deps: RenderWatchDeps) {
    this.d = deps;
  }

  /** Accumulated render counters (across render-worker generations). */
  renderTel(): RenderTelemetry {
    return {
      ...this.tel,
      presented: this.telBase.presented + this.tel.presented,
      missed: this.telBase.missed + this.tel.missed,
      lateFlips: this.telBase.lateFlips + this.tel.lateFlips,
      longTasks: this.telBase.longTasks + this.tel.longTasks,
      gpuLost: this.telBase.gpuLost + this.tel.gpuLost,
    };
  }

  /**
   * While live, a renderer that presented nothing for 3 s while the page is being painted is stuck: the
   * first time its worker is restarted (the hold covers the rebuild); a second time within two minutes
   * the window reloads (crash-only restart). A render worker that stopped posting its telemetry is dead or
   * blocked, its supervisor's to restart: the check waits for that restart and acts only once it is overdue.
   */
  checkRenderer(host: HostStatus | undefined, live: boolean, compositor: string): void {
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
    if (!host?.visible || !live) {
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
    if (now - this.renderStartedAt < RENDER_GRACE_MS || compositor === 'none') return;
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
      this.d.diagLog('renderer stalled again: reloading the window');
      // A refused reload (budget spent) restarts the render worker instead (review 2026-11-04 item 9).
      this.d.post({
        t: 'reload',
        reason: 'no frame presented for 3 s while live (twice)',
        fallback: 'render',
      });
      return;
    }
    this.stallRestarts.push(now);
    this.d.diagLog('no frame presented for 3 s while live: restarting the render worker');
    this.d.post({ t: 'restartWorker', name: 'render', reason: 'no frame presented for 3 s while live' });
  }

  /** Frames presented, by every generation. */
  presented(): number {
    return this.tel.presented + this.telBase.presented;
  }

  telemetry(tel: RenderTelemetry): void {
    this.tel = tel;
    this.renderTelAt = Date.now();
  }

  /** The renderer is ready (first start, or after a restart). */
  ready(): void {
    this.renderStartedAt = Date.now();
  }

  /** The GPU device is lost: a rebuild may take seconds, it is not a stuck renderer (review 2026-11-04 item 8). */
  rebuilding(): void {
    this.rebuildingSince = Date.now();
    this.renderStartedAt = Date.now();
  }

  restored(): void {
    this.rebuildingSince = 0;
    this.renderStartedAt = Date.now();
  }

  /** The page's animation frames so far (the host's status): whether it is being painted. */
  painted(rafTicks: number): void {
    if (rafTicks !== this.presentedSeen.raf) {
      this.presentedSeen.raf = rafTicks;
      this.presentedSeen.rafAt = Date.now();
    }
  }

  /** A new render worker: its counters start at 0, those of the one before are kept. */
  replaced(): void {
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
  }
}
