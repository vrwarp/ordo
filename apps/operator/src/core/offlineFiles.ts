import { fillCache, type FileStore, type JsonStore } from '@ordo/cache';
import { fileUrl } from '@ordo/client';
import type { ManifestFile, ResolvedPlaylist } from '@ordo/domain';
import type { SharedDownloads } from '../lib/downloads.ts';
import { withTimeout } from '../lib/withTimeout.ts';
import { fileNames, ownCacheFiles } from './localResolve.ts';
import type { Log } from './parts.ts';
import type { OfflineCheck, OfflineEntry } from './protocol.ts';
import { inRoom, OFFLINE_KEY } from './storeKeys.ts';

/*
 * What going live without the hub needs: whether a playlist can, and its files downloaded to this computer beforehand.
 * How each download went is kept (`OFFLINE_KEY`); one runs at a time.
 */

export type OfflineFilesDeps = {
  store(): Pick<JsonStore, 'get' | 'set'>;
  room(): string | undefined;
  files(): FileStore;
  /** Shared with the service cache (`ownCache.ts`): a file both want is fetched once. */
  downloads: SharedDownloads<Blob>;
  /** Throws when the playlist cannot go live from here. */
  resolveLocal(playlistId: string): ResolvedPlaylist;
  connected(): boolean;
  now(): number;
  log: Log;
  onChange(): void;
};

export class OfflineFiles {
  /** Playlists downloaded for offline use (persisted) and the download in progress. */
  value: Record<string, OfflineEntry> = {};
  private running?: { playlistId: string; ac: AbortController };
  private d: OfflineFilesDeps;

  constructor(d: OfflineFilesDeps) {
    this.d = d;
  }

  load(): void {
    void withTimeout(
      this.d.store().get<Record<string, OfflineEntry>>(inRoom(OFFLINE_KEY, this.d.room())),
      1500,
    )
      .then((o) => {
        if (o && typeof o === 'object') {
          for (const [k, v] of Object.entries(o))
            if (v && typeof v === 'object' && v.state !== 'downloading') this.value[k] = v;
          this.d.onChange();
        }
      })
      .catch(() => undefined);
  }

  cancel(playlistId: string): void {
    if (this.running?.playlistId === playlistId) this.running.ac.abort();
  }

  /** Whether a playlist can go live from this PC, and which of its files are not here yet. */
  async offlineCheck(playlistId: string): Promise<OfflineCheck> {
    const base = { playlistId, missing: [] as string[], files: 0, hubConnected: this.d.connected() };
    let resolved: ResolvedPlaylist;
    try {
      resolved = this.d.resolveLocal(playlistId);
    } catch (e) {
      return { ...base, ok: false, error: (e as Error).message };
    }
    // what this PC keeps for the service (no picture wider than a screen decodes): a 3840-only file is never missing
    const kept = ownCacheFiles(resolved);
    const present = new Set<string>();
    for (const f of kept)
      if (
        await this.d
          .files()
          .has(f.hash)
          .catch(() => false)
      )
        present.add(f.hash);
    const names = fileNames(resolved);
    const missing = [
      ...new Set(
        kept.filter((f) => !present.has(f.hash)).map((f) => names.get(f.hash) ?? f.hash.slice(0, 12)),
      ),
    ];
    return { ...base, ok: true, missing, files: kept.length };
  }

  /**
   * Download a playlist's media and fonts to this PC (the operator's file cache, which the output windows
   * read over the direct link when the hub is away). The operator chooses when; nothing is evicted.
   */
  async offlineDownload(playlistId: string): Promise<void> {
    let files: ManifestFile[];
    try {
      files = ownCacheFiles(this.d.resolveLocal(playlistId));
    } catch (e) {
      this.setOffline(playlistId, {
        state: 'failed',
        ready: 0,
        total: 0,
        failed: 0,
        bytesReady: 0,
        bytesTotal: 0,
        error: (e as Error).message,
      });
      return;
    }
    this.running?.ac.abort();
    const ac = new AbortController();
    this.running = { playlistId, ac };
    const total = files.length;
    const bytesTotal = files.reduce((a, f) => a + (Number.isFinite(f.bytes) && f.bytes > 0 ? f.bytes : 0), 0);
    this.setOffline(playlistId, {
      state: 'downloading',
      ready: 0,
      total,
      failed: 0,
      bytesReady: 0,
      bytesTotal,
    });
    try {
      const p = await fillCache(
        this.d.files(),
        files,
        (hash) =>
          this.d.downloads.run(hash, 'offline', async (signal) => {
            const r = await fetch(fileUrl(hash), { credentials: 'same-origin', signal });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.blob();
          }),
        (pr) => {
          if (ac.signal.aborted) return;
          this.setOffline(
            playlistId,
            {
              state: 'downloading',
              ready: pr.ready,
              total,
              failed: pr.failed.length,
              bytesReady: pr.bytesReady,
              bytesTotal,
            },
            false,
          );
        },
        { concurrency: 3, signal: ac.signal },
      );
      if (ac.signal.aborted) {
        this.setOffline(playlistId, {
          state: p.ready === total ? 'ready' : 'partial',
          ready: p.ready,
          total,
          failed: p.failed.length,
          bytesReady: p.bytesReady,
          bytesTotal,
          at: this.d.now(),
          error: p.ready === total ? undefined : 'Canceled',
        });
        return;
      }
      this.setOffline(playlistId, {
        state: p.failed.length ? 'partial' : 'ready',
        ready: p.ready,
        total,
        failed: p.failed.length,
        bytesReady: p.bytesReady,
        bytesTotal,
        at: this.d.now(),
        error: p.failed.length
          ? `${p.failed.length} file${p.failed.length === 1 ? '' : 's'} could not be downloaded${this.d.connected() ? '' : ': the hub is not reachable'}`
          : undefined,
      });
      this.d.log(
        p.failed.length ? 'warn' : 'info',
        `offline download: ${p.ready}/${total} file(s) for playlist ${playlistId}`,
      );
    } catch (e) {
      this.setOffline(playlistId, {
        state: 'failed',
        ready: 0,
        total,
        failed: total,
        bytesReady: 0,
        bytesTotal,
        error: (e as Error).message,
      });
    } finally {
      if (this.running?.ac === ac) this.running = undefined;
    }
  }

  private setOffline(playlistId: string, e: OfflineEntry, persist = true): void {
    this.value = { ...this.value, [playlistId]: e };
    if (persist) {
      const done = Object.fromEntries(
        Object.entries(this.value).filter(([, v]) => v.state !== 'downloading'),
      );
      void this.d
        .store()
        .set(inRoom(OFFLINE_KEY, this.d.room()), done)
        .catch(() => undefined);
    }
    this.d.onChange();
  }
}
