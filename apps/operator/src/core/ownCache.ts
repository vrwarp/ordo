import { fillCache, type FileStore } from '@ordo/cache';
import { type ErrorBudget, fileUrl } from '@ordo/client';
import type { ResolvedPlaylist } from '@ordo/domain';
import type { SharedDownloads } from '../lib/downloads.ts';
import { ownCacheFiles } from './localResolve.ts';
import type { Log } from './parts.ts';
import type { LiveSlice } from './protocol.ts';

/*
 * The operator's own copy of the running service's files, so that this computer can give them to the screens when the hub
 * is gone. It follows the service's manifest: one fill for each.
 */

export type OwnCacheDeps = {
  files(): FileStore;
  /** The downloads in flight, shared across fills (a manifest change does not restart them). */
  downloads: SharedDownloads<Blob>;
  connected(): boolean;
  budgets: ErrorBudget;
  recordBudget(kind: string, detail: string): void;
  log: Log;
  onChange(): void;
};

/** Of the shared downloads, those of the running service. */
const USER = 'service';

export class OwnCache {
  value: LiveSlice['ownCache'] = { ready: 0, total: 0, failed: 0 };
  private fillingManifest?: string;
  private abort?: AbortController;
  private d: OwnCacheDeps;

  constructor(d: OwnCacheDeps) {
    this.d = d;
  }

  dispose(): void {
    this.abort?.abort();
    this.d.downloads.abortAll();
  }

  /** The service that is live now, if one is. */
  follow(resolved: ResolvedPlaylist | undefined): void {
    // A locally resolved service has no hub to fetch from: the fill waits for the next welcome (and
    // does not spend the fill budget on a dead origin).
    if (resolved && resolved.manifestId !== this.fillingManifest && this.d.connected()) {
      this.fillingManifest = resolved.manifestId;
      void this.fillOwnCache(ownCacheFiles(resolved), resolved.manifestId);
    }
  }

  /** The operator asks for it once more: the budget starts anew. */
  retry(resolved: ResolvedPlaylist | undefined): void {
    this.d.budgets.reset('cacheFill');
    if (!resolved) return;
    this.fillingManifest = resolved.manifestId;
    void this.fillOwnCache(ownCacheFiles(resolved), resolved.manifestId);
  }

  /**
   * Fill the operator's Cache API store from the manifest so it can serve files in fallback. The previous
   * fill's queue stops; of its own downloads only those whose file left the manifest are cancelled, the rest
   * keep going and this fill joins them (the output's rule, review 2026-11-04 item 11).
   */
  async fillOwnCache(files: { hash: string; bytes: number; mime: string }[], manifestId: string) {
    this.abort?.abort();
    const cancelled = this.d.downloads.retain(USER, new Set(files.map((f) => f.hash)));
    if (cancelled)
      this.d.log('info', `operator cache: ${cancelled} download(s) canceled (no longer in the manifest)`);
    if (this.d.budgets.exceeded('cacheFill')) {
      this.d.downloads.retain(USER, new Set());
      this.d.log('warn', 'operator cache: fill budget exceeded; not retrying until the operator asks');
      // The numbers describe this manifest, not the previous service's finished fill (review item 27).
      this.value = { ready: 0, total: files.length, failed: files.length, manifestId };
      this.d.onChange();
      return;
    }
    const ac = new AbortController();
    this.abort = ac;
    this.value = { ready: 0, total: files.length, failed: 0, manifestId };
    this.d.onChange();
    try {
      const p = await fillCache(
        this.d.files(),
        files,
        (hash) =>
          this.d.downloads.run(hash, USER, async (signal) => {
            const r = await fetch(fileUrl(hash), { credentials: 'same-origin', signal });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.blob();
          }),
        (pr) => {
          if (ac.signal.aborted) return;
          this.value = { ready: pr.ready, total: pr.total, failed: pr.failed.length, manifestId };
          this.d.onChange();
        },
        { concurrency: 3, signal: ac.signal },
      );
      if (p.failed.length) {
        this.d.log('warn', `operator cache: ${p.failed.length} files failed`);
        this.d.recordBudget('cacheFill', `${p.failed.length} files failed`);
      }
    } catch (e) {
      if (ac.signal.aborted) return;
      this.d.log('warn', `operator cache fill: ${String(e)}`);
      this.d.recordBudget('cacheFill', String(e));
    }
  }
}
