import type { ErrorBudget } from '@ordo/client';

/**
 * What could not be armed (LinkCore's part): the arm errors by key with their retry times, the backoff of content
 * whose file is not available, and the quarantine (design/25): keys that failed too often are skipped for the rest
 * of the service.
 */

export const ERROR_RETRY_MS = 3000;
/** Arm failures of one key within a minute before it is quarantined for the rest of the service. */
export const ARM_FAILURES_BEFORE_QUARANTINE = 3;
/** An unavailable file (outage, not cached yet) is retried after 1, 2, 4, 8 s, then every 15 s. */
const UNAVAILABLE_BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000];
export const FILE_RETRY_MAX_MS = 5 * 60_000;
/** A file the hub does not have (404/410) is tried again after 60 s, doubling to FILE_RETRY_MAX_MS. */
export const MISSING_RETRY_BASE_MS = 60_000;

export type ArmFailuresDeps = {
  /** The window's error budget (shared with the service cache). */
  budget: ErrorBudget;
  diagLog: (line: string) => void;
  requestSync: () => void;
  queueView: () => void;
};

export class ArmFailures {
  /** Arm errors by key; the key is not tried again before `until`. */
  readonly errors = new Map<string, { error: string; at: number; until: number }>();
  /** Consecutive "file unavailable" failures per key (backoff; never quarantined). */
  readonly unavailable = new Map<string, number>();
  /** The quarantined keys, each with its last error. */
  readonly quarantine = new Map<string, string>();
  private readonly d: ArmFailuresDeps;

  constructor(deps: ArmFailuresDeps) {
    this.d = deps;
  }

  /** A quarantined key is never flipped to; the layer shows nothing instead of retrying. */
  shown(key: string): string {
    return key && this.quarantine.has(key) ? '' : key;
  }

  errorBlocks(key: string): boolean {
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
  armFailed(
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
        this.d.diagLog(`arm ${key.slice(0, 60)}: ${error}`);
      this.errors.set(key, { error, at: now, until: now + wait });
      setTimeout(() => this.d.requestSync(), wait + 20);
      return;
    }
    this.errors.set(key, { error, at: now, until: now + ERROR_RETRY_MS });
    if (this.quarantine.has(key)) return;
    if (this.d.budget.record(`arm:${key}`, error).exceeded) {
      this.quarantine.set(key, error);
      this.d.diagLog(`quarantined ${key.slice(0, 80)}: ${error}`);
      this.d.queueView();
    }
  }

  /** `key` was armed after all: its error and its backoff are forgotten. */
  armed(key: string): void {
    this.errors.delete(key);
    this.unavailable.delete(key);
  }

  /** The cache is complete: every key that failed for want of a file gets a fresh chance at once. */
  retryAll(): void {
    this.errors.clear();
    this.unavailable.clear();
  }

  /** These files are in the cache now: the keys that name them get a fresh chance at once. */
  retryFiles(cached: string[]): void {
    for (const k of [...this.errors.keys()])
      if (cached.some((h) => k.includes(h))) {
        this.errors.delete(k);
        this.unavailable.delete(k);
      }
  }

  /** The cached copies of these files were corrupt: what failed because of them is prepared again. */
  forgetFiles(bad: string[]): void {
    for (const [k] of this.errors) if (bad.some((h) => k.includes(h))) this.errors.delete(k);
  }

  /** A new service (or End service) lifts the quarantine: the operator may have fixed the slide. */
  newService(): void {
    if (this.quarantine.size)
      this.d.diagLog(`quarantine lifted for a new service (${this.quarantine.size} keys)`);
    this.quarantine.clear();
    this.unavailable.clear();
  }
}
