/**
 * What hub health reports about the library (design/27 §3.4): the size of a full library snapshot, which
 * every operator downloads and keeps, and which grows with every imported deck. The library process
 * measures it; in the two-process hub the supervisor relays it to the live process, which serves
 * `GET /health` (`librarySnapshotBytes`).
 */
import { formatBytes, SIZE_BUDGETS } from '@ordo/domain';
import type { Logger } from 'pino';
import type { Library } from './library.ts';

export type LibraryStats = {
  /** Bytes of `GET /library/snapshot` in full. */
  snapshotBytes: number;
  presentations: number;
  /** The library sequence it was measured at, and when. */
  seq: number;
  at: number;
  /**
   * The data volume's free space and the floor under which uploads are refused (diskfloor.ts, design/29 A25, W44):
   * measured by the library process on its own clock (30 s and after a refusal), absent while it cannot read the
   * volume. Not part of the library sequence's measurement.
   */
  diskFreeBytes?: number;
  diskFloorBytes?: number;
  /**
   * The last collection run (collect.ts): the files and bytes it deleted (0 in report mode, which deletes none) and
   * when it ran. Absent until a run has run. Not part of the library sequence's measurement either.
   */
  collectedFiles?: number;
  collectedBytes?: number;
  lastCollectAt?: number;
  /**
   * The picture budget (prerenders.ts, design/29 A24, W29): the limit of unique bytes per presentation and the
   * largest presentation's, so a venue sees one nearing it before a picture is refused.
   */
  budgetLimitBytes?: number;
  budgetUsedBytes?: number;
  /** The thumbnails of slides (thumbs.ts), in all. Absent until they were counted, some minutes after a start. */
  thumbBytes?: number;
};

/** The sizes in hub health that move with every save. */
const MOVING_SIZES = [
  'snapshotBytes',
  'librarySnapshotBytes',
  'diskFreeBytes',
  'budgetUsedBytes',
  'thumbBytes',
] as const;
const MIB = 1024 * 1024;

/**
 * Health as a hub that checks access says it: anyone may ask, signed in or not, and to the byte these would tell when
 * somebody saves a deck nobody else may know of, and how much they wrote. Rounded up to a whole MiB, so never down to 0.
 */
export function roughSizes<T extends Partial<Record<(typeof MOVING_SIZES)[number], number>>>(sizes: T): T {
  const out: T = { ...sizes };
  for (const k of MOVING_SIZES) {
    const n = out[k];
    if (n !== undefined) Object.assign(out, { [k]: Math.ceil(n / MIB) * MIB });
  }
  return out;
}

/**
 * Library stats measured from the stored JSON (`Library.snapshotStats`, no entity parsed), again only when
 * the library changed and at most once per `minIntervalMs`. Logs once when the snapshot passes
 * `SIZE_BUDGETS.librarySnapshotWarn`, where summary-only snapshots become worth building.
 */
export class LibraryStatsCache {
  private last?: LibraryStats;
  private warned = false;

  private lib: Library;
  private log: Logger;
  private opts: { minIntervalMs?: number; now?: () => number };
  constructor(lib: Library, log: Logger, opts: { minIntervalMs?: number; now?: () => number } = {}) {
    this.lib = lib;
    this.log = log;
    this.opts = opts;
  }

  get(): LibraryStats {
    const now = this.opts.now?.() ?? Date.now();
    const last = this.last;
    if (last && now - last.at < (this.opts.minIntervalMs ?? 5000)) return last;
    const seq = this.lib.seq();
    if (last && last.seq === seq) return last;
    const s = this.lib.snapshotStats();
    this.last = { ...s, seq, at: now };
    if (!this.warned && s.snapshotBytes > SIZE_BUDGETS.librarySnapshotWarn) {
      this.warned = true;
      this.log.warn(
        { snapshotBytes: s.snapshotBytes, presentations: s.presentations },
        `the library snapshot is ${formatBytes(s.snapshotBytes)}: every operator loads all of it; archive or delete old presentations`,
      );
    }
    return this.last;
  }
}
