import type { AssetJob, HeldKeys, JobRole } from '@ordo/renderer';
import type { FallbackFields } from '../picture-contract.ts';
import type { PlanLayer } from './plans.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * Which content is where (LinkCore's part): what the render worker holds, what was delivered to it and not reported
 * yet, and what the asset worker or a media slot is still preparing.
 */

const DELIVERED_GRACE_MS = 1500;
/**
 * A delivered key a held report does not show is taken as let go (evicted) once it was delivered this long ago: the
 * render worker reports held keys within 40 ms of a change, so a report this late would show it if it were held.
 */
const DELIVERED_REPORT_MS = 250;

export type ArmingDeps = {
  ports: WorkerPorts;
  requestSync: () => void;
};

export class Arming {
  held: HeldKeys[] = [];
  heldSet = new Set<string>();
  /** What is being prepared: the asset jobs not answered, and the videos and sounds a media slot is loading. */
  readonly inflight = new Set<string>();
  /** The role each in-flight asset job was sent with: a GO hurries an armed one (`hurry`). */
  readonly inflightRole = new Map<string, JobRole | undefined>();
  /**
   * Asset jobs sent and not answered, in the order sent. The asset worker's lanes run each layer's jobs in
   * order and the most urgent first (design/27 §7.5), so the first is the likeliest to be the one it was
   * drawing when it stopped answering.
   */
  readonly assetInflight = new Set<string>();
  /** When each key was last delivered to the render worker (Date ms). */
  readonly delivered = new Map<string, number>();
  /** GateFix17: the look again at delivered keys a held report did not show while they were young (`pruneDelivered`). */
  private deliveredTimer?: ReturnType<typeof setTimeout>;
  private readonly d: ArmingDeps;

  constructor(deps: ArmingDeps) {
    this.d = deps;
  }

  /**
   * Forget the delivered keys the last held report does not show, once they were delivered DELIVERED_REPORT_MS ago,
   * so the next sync arms them again. GateFix17: a key the report did not show while younger is looked at again when
   * it is that old (and a sync follows), not only at the render worker's next report, which comes only when what it
   * holds changes: content let go just after its delivery (a GO's slide whose armed stack the next cue's content
   * took) was otherwise armed again only by the 2 s sync, or the next GO.
   */
  pruneDelivered(): void {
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
        if (this.delivered.size !== before) this.d.requestSync();
      },
      Math.max(0, due - now),
    );
  }

  has(key: string): boolean {
    if (!key) return true;
    if (this.heldSet.has(key) || this.inflight.has(key)) return true;
    const d = this.delivered.get(key);
    return d !== undefined && Date.now() - d < DELIVERED_GRACE_MS;
  }

  /** Send a job to the asset worker; `role`: whether it draws for the live or the armed cue (its lane). */
  job(job: AssetJob, role?: JobRole, fallback?: FallbackFields): void {
    if (!this.d.ports.asset) return;
    this.inflight.add(job.key);
    this.inflightRole.set(job.key, role);
    this.assetInflight.delete(job.key);
    this.assetInflight.add(job.key);
    if (fallback) this.d.ports.postAsset({ t: 'job', job, role, fallback });
    else this.d.ports.postAsset(role ? { t: 'job', job, role } : { t: 'job', job });
  }

  /**
   * A GO to a cue whose armed job of `key` is still running (`ensureContent` skips an in-flight key): the asset
   * worker stops its wait for units at once (`hurry`), so the GO never waits for that job's units.
   */
  hurry(name: PlanLayer, key: string): void {
    if (name !== 'slide' || (this.inflightRole.get(key) ?? 'armed') !== 'armed') return;
    this.inflightRole.set(key, 'live');
    this.d.ports.postAsset({ t: 'hurry', keys: [key] });
  }

  /** Whether a live slide job is drawing in the asset worker. */
  liveBusy(): boolean {
    for (const k of this.assetInflight) if (this.inflightRole.get(k) === 'live') return true;
    return false;
  }

  /** The render worker's report of what it holds. */
  report(layers: HeldKeys[]): void {
    this.held = layers;
    this.heldSet = new Set();
    for (const h of layers) {
      if (h.live) this.heldSet.add(h.live);
      if (h.armed) this.heldSet.add(h.armed);
      if (h.queued) this.heldSet.add(h.queued);
    }
    // Content delivered a while ago that the renderer no longer holds was evicted: arm it again.
    this.pruneDelivered();
  }

  /** The asset worker answered the job of `key`, or it was cancelled. */
  forget(key: string): void {
    this.inflight.delete(key);
    this.inflightRole.delete(key);
    this.assetInflight.delete(key);
  }

  /** A new render worker holds nothing. */
  renderReplaced(): void {
    this.held = [];
    this.heldSet.clear();
    this.delivered.clear();
  }
}
