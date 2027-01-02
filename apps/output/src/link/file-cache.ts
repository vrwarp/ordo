import { type ErrorBudget, type OutputLink, fileUrl } from '@ordo/client';
import { type Font, type LiveState, type ManifestFile, manifestFiles } from '@ordo/domain';
import { type RecentManifest, keepSet, mayPrune, rememberManifest } from '@ordo/renderer';
import { type FillRanks, fillOrder, pictureRanks, quietWait } from '../fill-order.ts';
import {
  Downloads,
  type FileBody,
  type FillFailure,
  type StreamStore,
  fillStreaming,
  findCorrupt,
} from '../opfs.ts';
import { PICTURE_MAX_WIDTH, monoNow } from '../picture-contract.ts';
import { type ArmFailures, FILE_RETRY_MAX_MS, MISSING_RETRY_BASE_MS } from './arm-failures.ts';
import type { Arming } from './arming.ts';
import { count } from './count.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * The window's service cache (LinkCore's part): the files this screen needs are fetched into the store, tried again
 * when they fail, checked against the manifest, and thrown away once no recent service used them.
 */

/** Cache-fill retries of one file that could not be stored: backoff after each failed fill, doubling. */
const FILE_RETRY_BASE_MS = 10_000;
const NETWORK_RETRY_BASE_MS = 4000;
const NETWORK_RETRY_MAX_MS = 30_000;
/** A file that cannot be stored (full disk, storage error) is given up on after this many fills. */
const FILE_ATTEMPTS = 4;

export type FileCacheDeps = {
  link: OutputLink;
  store: StreamStore;
  json: { set(key: string, value: unknown): Promise<void> };
  fetchNetwork?: (hash: string, signal?: AbortSignal) => Promise<FileBody>;
  /** The window's error budget (shared with the arm failures). */
  budget: ErrorBudget;
  ports: WorkerPorts;
  arming: Arming;
  failures: ArmFailures;
  /** Work the wanted files out again (it comes back with `want`). */
  ensureFiles: () => void;
  /** A fill ended. `complete`: every file is in the store. */
  filled: (complete: boolean) => void;
  storeError: (err: unknown) => void;
  diagLog: (line: string) => void;
  queueView: () => void;
};

export class FileCache {
  private manifestSig = '';
  private manifestFiles: ManifestFile[] = [];
  /** Sounds of the service that another window of this computer may keep: not fetched here and not thrown away. */
  private notMine: ManifestFile[] = [];
  private fillAbort?: AbortController;
  readonly downloads = new Downloads();
  /** Per-file fill failures: backoff, and give-up for a file that cannot be stored (review item 10). */
  readonly fileFail = new Map<string, { n: number; next: number; reason: FillFailure; gaveUp: boolean }>();
  /** Files kept at a size other than the manifest's after every download disagreed: hash -> size. */
  readonly acceptedSizes = new Map<string, number>();
  private retryFillTimer?: ReturnType<typeof setTimeout>;
  cacheProgress: { ready: number; total: number } = { ready: 0, total: 0 };
  cacheRepairs = 0;
  /** Manifests filled while live, newest first; their files survive prunes (review item 8). */
  recentManifests: RecentManifest[] = [];
  private recentLoaded = false;
  /** The store cannot be opened: nothing is downloaded for it. */
  private off = false;
  /** B1 fill gate: the last GO (monotonic), the waits woken when a job answers, the count. */
  lastGoAt = Number.NEGATIVE_INFINITY;
  private quietWake = new Set<() => void>();
  private fillYields = 0;
  private readonly d: FileCacheDeps;

  constructor(deps: FileCacheDeps) {
    this.d = deps;
  }

  /** What an earlier run of this window saved: the sizes it accepted and the services it filled for. */
  restore(accepted: unknown, recent: RecentManifest[] | undefined): void {
    if (Array.isArray(accepted))
      for (const [h, n] of accepted.slice(0, 200))
        if (typeof h === 'string' && typeof n === 'number') this.acceptedSizes.set(h, n);
    if (Array.isArray(recent) && !this.recentLoaded) {
      this.recentManifests = recent;
      this.recentLoaded = true;
    }
  }

  /** Whether the store opened. While it has not, nothing is filled and health says so; once it has, it is filled. */
  setStore(opened: boolean): void {
    if (this.off === !opened) return;
    this.off = !opened;
    this.fileFail.clear();
    this.manifestSig = '';
    this.d.ensureFiles();
    this.d.queueView();
  }

  /** A file given up on (full disk) gets a fresh budget with the new service. */
  newService(): void {
    for (const [h, f] of this.fileFail) if (f.gaveUp) this.fileFail.delete(h);
  }

  /** The last fill found this file missing on the hub (404/410). */
  missingOnHub(hash: string): boolean {
    return this.fileFail.get(hash)?.reason === 'missing';
  }

  /** The asset worker answered a job: far picture downloads waiting for live work look again (after this message is applied). */
  jobAnswered(): void {
    if (this.quietWake.size)
      queueMicrotask(() => {
        for (const w of [...this.quietWake]) w();
      });
  }

  /**
   * The files this screen needs now (`wantedFiles`): a fill starts when they changed. `soundsElsewhere`: another
   * window plays the service's sounds.
   */
  want(
    files: Map<string, ManifestFile>,
    fonts: Map<string, Font>,
    state: LiveState,
    soundsElsewhere: boolean,
  ): void {
    // Sounds only for the screen that plays them: a music playlist may be a gigabyte (design/41).
    this.notMine = [];
    if (soundsElsewhere)
      for (const m of Object.values(state.resolved?.media ?? {}))
        if (m.kind === 'audio')
          for (const f of manifestFiles([m], [])) {
            const own = files.get(f.hash);
            if (own) this.notMine.push(own);
            files.delete(f.hash);
          }
    const sig = [...files.keys()].sort().join(',');
    if (sig === this.manifestSig) return;
    this.manifestSig = sig;
    this.manifestFiles = [...files.values()];
    // B1: pictures after the media they have no fallback for, nearest cue first; ranked from
    // the live position when the fill starts (a GO never restarts the fill: it is not in the sig).
    const media = new Set(
      manifestFiles(Object.values(state.resolved?.media ?? {}), state.resolved?.fonts ?? []).map(
        (f) => f.hash,
      ),
    );
    for (const f of fonts.values()) media.add(f.file.hash);
    const ranks = pictureRanks(
      state.cues,
      state.mode === 'live' ? state.live : undefined,
      [...(state.prerendered ?? []), ...(state.resolved?.prerenders ?? [])],
      media,
      PICTURE_MAX_WIDTH,
    );
    void this.fill(
      this.manifestFiles,
      new Set([...fonts.values()].map((f) => f.file.hash)),
      sig,
      state.mode === 'live',
      ranks,
    );
  }

  /**
   * The fill's gate for a far picture: undefined when live work is quiet, else a wait until
   * no live job is drawing and FILL_YIELD_MS have passed since the last GO, at most FILL_YIELD_MAX_MS, or the
   * fill is aborted. Only a download not started yet waits; one running is never paused.
   */
  private liveQuiet(signal: AbortSignal): Promise<void> | undefined {
    const waitingSince = monoNow();
    const q = () =>
      quietWait({
        now: monoNow(),
        waitingSince,
        lastGoAt: this.lastGoAt,
        liveBusy: this.d.arming.liveBusy(),
      });
    if (q() <= 0) return undefined;
    this.fillYields++;
    return (async () => {
      for (let ms = q(); ms > 0 && !signal.aborted; ms = q())
        await new Promise<void>((r) => {
          const done = () => {
            clearTimeout(t);
            this.quietWake.delete(done);
            signal.removeEventListener('abort', done);
            r();
          };
          const t = setTimeout(done, ms);
          this.quietWake.add(done);
          signal.addEventListener('abort', done);
        });
    })();
  }

  /** The body of a service-cache file: from the operator while it is the authority, else the hub. */
  private async fetchBody(hash: string, signal?: AbortSignal): Promise<FileBody> {
    const fb = this.d.link.fallback;
    if (this.d.link.bus === 'fallback' && fb) {
      const b = await fb.requestFile(hash);
      if (b) return b;
    }
    try {
      if (this.d.fetchNetwork) return await this.d.fetchNetwork(hash, signal);
      const res = await fetch(fileUrl(hash), { signal });
      if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
      return res.body;
    } catch (err) {
      if (fb?.available) {
        const b = await fb.requestFile(hash);
        if (b) return b;
      }
      throw err;
    }
  }

  private async fill(
    files: ManifestFile[],
    fontHashes: Set<string>,
    sig: string,
    live: boolean,
    ranks: Pick<FillRanks, 'near' | 'pictures'> = { near: new Set(), pictures: new Map() },
  ): Promise<void> {
    // The previous fill's queue stops; of its downloads only those whose file left the manifest are
    // cancelled, the rest keep going and this fill joins them (review 2026-11-04 item 11).
    this.fillAbort?.abort();
    clearTimeout(this.retryFillTimer);
    const ac = new AbortController();
    this.fillAbort = ac;
    const cancelled = this.downloads.retain(new Set(this.off ? [] : files.map((f) => f.hash)));
    if (this.off) {
      this.cacheProgress = { ready: 0, total: new Set(files.map((f) => f.hash)).size };
      if (!live) this.d.ports.postAsset({ t: 'prune', keep: files.map((f) => f.hash) });
      return;
    }
    if (cancelled) this.d.diagLog(`cache: ${cancelled} download(s) canceled (no longer in the manifest)`);
    // Files in backoff after a failed fill (or given up on: a full disk) are not fetched this time.
    const now = Date.now();
    const due = files.filter((f) => {
      const ff = this.fileFail.get(f.hash);
      return !ff || (!ff.gaveUp && ff.next <= now);
    });
    const deferred = files.length - due.length;
    // Fonts first, then images (and the near cues' pictures), then everything else (videos), then the far pictures.
    const sorted = fillOrder(due, { fonts: fontHashes, ...ranks });
    const total = new Set(files.map((f) => f.hash)).size;
    this.cacheProgress = { ready: 0, total };
    const t0 = performance.now();
    let p: Awaited<ReturnType<typeof fillStreaming>>;
    try {
      p = await fillStreaming(
        this.d.store,
        sorted,
        (h, signal) => this.fetchBody(h, signal),
        (pr) => {
          if (ac.signal.aborted) return;
          this.cacheProgress = { ready: pr.ready, total };
        },
        {
          concurrency: 3,
          retries: 2,
          signal: ac.signal,
          onStoreError: (e) => this.d.storeError(e),
          accepted: this.acceptedSizes,
          downloads: this.downloads,
          gate: (f) =>
            ranks.pictures.has(f.hash) && !ranks.near.has(f.hash) ? this.liveQuiet(ac.signal) : undefined,
        },
      );
    } catch (err) {
      this.d.diagLog(`cache fill failed: ${(err as Error).message}`);
      return;
    }
    if (ac.signal.aborted) return;
    this.cacheProgress = { ready: p.ready, total };
    if (p.repaired.length) {
      this.cacheRepairs += p.repaired.length;
      this.d.diagLog(`cache: ${p.repaired.length} corrupt file(s) fetched again`);
    }
    this.noteFillOutcome(sorted, p.failures, p.mismatched);
    const failed = p.failed.length + deferred;
    this.d.diagLog(
      `cache: ${p.ready}/${total} files in ${Math.round(performance.now() - t0)} ms${failed ? `, ${failed} not cached` : ''}${this.fillYields ? `, ${this.fillYields} yield(s) to live work` : ''}`,
    );
    if (failed) this.scheduleFillRetry(ac);
    else if (mayPrune(live, failed)) {
      // Only a complete live fill prunes, and only what no recent service used: End service (an idle
      // manifest of fonts and logo) leaves the cache intact, so the next Go live downloads nothing.
      files = [...files, ...this.notMine];
      this.recentManifests = rememberManifest(this.recentManifests, sig, files, Date.now());
      this.recentLoaded = true;
      void this.d.json.set(`manifests:${this.d.link.outputId}`, this.recentManifests).catch(() => undefined);
      const keep = keepSet(files, this.recentManifests);
      this.d.ports.postAsset({ t: 'prune', keep: [...keep] });
      const n = await this.d.store.prune?.(keep).catch(() => 0);
      if (n)
        this.d.diagLog(`cache: pruned ${n} files unused by the last ${this.recentManifests.length} services`);
      // Another fill began meanwhile: whether the cache is complete is for that one to say.
      if (ac.signal.aborted) return;
    } else if (!live) {
      // The service is over: its files stay on disk, but the asset worker lets go of its decoded pictures (up to
      // 256 MB a screen), all but those of what an idle screen shows.
      this.d.ports.postAsset({ t: 'prune', keep: files.map((f) => f.hash) });
    }
    // Keys that failed for want of a file get a fresh chance at once (quarantined ones stay quarantined):
    // all of them when the fill completed, else those whose file is now cached (review item 3).
    if (!failed) this.d.failures.retryAll();
    else this.d.failures.retryFiles(sorted.filter((f) => !p.failures[f.hash]).map((f) => f.hash));
    this.d.filled(!failed);
  }

  /**
   * Per-file bookkeeping after a fill (review 2026-11-04 item 10): a file that failed backs off
   * (10 s doubling to 5 min); one that cannot be stored (full disk, storage error) is given up on after
   * FILE_ATTEMPTS fills, or at once when the cache budget is spent; both are counted in the error budget
   * and shown red in health. A size the manifest disagrees with is accepted once and remembered.
   */
  private noteFillOutcome(
    tried: ManifestFile[],
    failures: Record<string, FillFailure>,
    mismatched: Record<string, number>,
  ): void {
    const now = Date.now();
    for (const f of tried) {
      const reason = failures[f.hash];
      if (!reason) {
        this.fileFail.delete(f.hash);
        continue;
      }
      const prev = this.fileFail.get(f.hash);
      const n = (prev?.n ?? 0) + 1;
      // A download that arrives empty every time is treated like a storage failure: counted, and given
      // up on after FILE_ATTEMPTS fills instead of being retried every 30 s for ever (review F10).
      const storage = reason === 'quota' || reason === 'store' || reason === 'size';
      let gaveUp = false;
      if (storage) {
        const b = this.d.budget.record('cache', `${reason}: ${f.hash.slice(0, 8)}`);
        gaveUp = n >= FILE_ATTEMPTS || b.exceeded;
        if (gaveUp) this.d.diagLog(`cache: giving up on ${f.hash.slice(0, 8)} (${reason}, ${n} attempts)`);
      } else if (reason === 'missing') {
        // Not on the hub (404/410): logged once, counted, tried again slowly; a fill after a manifest
        // change or the backoff fetches it again (review F1).
        this.d.budget.record('cache', `missing: ${f.hash.slice(0, 8)}`);
        if (prev?.reason !== 'missing')
          this.d.diagLog(`cache: ${f.hash.slice(0, 8)} missing on the hub (HTTP 404)`);
      }
      // A network failure (outage, slow NAS) is retried sooner than a storage one.
      const wait = storage
        ? Math.min(FILE_RETRY_MAX_MS, FILE_RETRY_BASE_MS * 2 ** (n - 1))
        : reason === 'missing'
          ? Math.min(FILE_RETRY_MAX_MS, MISSING_RETRY_BASE_MS * 2 ** (n - 1))
          : Math.min(NETWORK_RETRY_MAX_MS, NETWORK_RETRY_BASE_MS * 2 ** (n - 1));
      this.fileFail.set(f.hash, { n, next: now + wait, reason, gaveUp });
    }
    let accepted = false;
    for (const [h, size] of Object.entries(mismatched)) {
      if (this.acceptedSizes.get(h) === size) continue;
      this.acceptedSizes.set(h, size);
      accepted = true;
      this.d.budget.record('cache', `size: ${h.slice(0, 8)}`);
      this.d.diagLog(`cache: ${h.slice(0, 8)} is ${size} bytes, not the manifest's size; kept as it is`);
    }
    if (accepted)
      void this.d.json
        .set(`accepted:${this.d.link.outputId}`, [...this.acceptedSizes].slice(-200))
        .catch(() => undefined);
  }

  /** Fill again when the earliest file in backoff is due (never for files given up on). */
  private scheduleFillRetry(ac: AbortController): void {
    let next = Number.POSITIVE_INFINITY;
    for (const h of this.manifestFiles.map((f) => f.hash)) {
      const ff = this.fileFail.get(h);
      if (ff && !ff.gaveUp) next = Math.min(next, ff.next);
    }
    if (!Number.isFinite(next)) return;
    clearTimeout(this.retryFillTimer);
    this.retryFillTimer = setTimeout(
      () => {
        if (this.fillAbort === ac) {
          this.manifestSig = '';
          this.d.ensureFiles();
        }
      },
      Math.max(1000, next - Date.now() + 50),
    );
  }

  /** Health errors of the service cache: files not stored, sizes kept against the manifest. */
  cacheErrors(): string[] {
    if (this.off)
      return [
        'no files can be saved on this computer, so this screen needs the hub for every picture and video',
      ];
    const out: string[] = [];
    const want = new Set(this.manifestFiles.map((f) => f.hash));
    let quota = 0;
    let store = 0;
    let gaveUp = 0;
    let missing = 0;
    let empty = 0;
    for (const [h, f] of this.fileFail) {
      if (!want.has(h)) continue;
      if (f.reason === 'quota') quota++;
      else if (f.reason === 'store') store++;
      else if (f.reason === 'missing') missing++;
      else if (f.reason === 'size') empty++;
      if (f.gaveUp) gaveUp++;
    }
    if (quota)
      out.push(
        `storage full: ${count(quota, 'file')} not saved on this computer${gaveUp ? ' (gave up)' : ''}`,
      );
    else if (store)
      out.push(`${count(store, 'file')} could not be saved on this computer${gaveUp ? ' (gave up)' : ''}`);
    if (missing) out.push(`${count(missing, 'file')} missing on the hub`);
    if (empty) out.push(`${count(empty, 'file')} empty on the hub`);
    let sized = 0;
    for (const f of this.manifestFiles) {
      const a = this.acceptedSizes.get(f.hash);
      if (a !== undefined && f.bytes && a !== f.bytes) sized++;
    }
    if (sized) out.push(`${count(sized, 'file')} of another size than the library says`);
    if (this.d.budget.exceeded('cache')) out.push('too many files could not be saved on this computer');
    return out;
  }

  /** Remove one cached file and refill (a decode failure on an OPFS copy, or a size mismatch). */
  async dropCached(hash: string, why: string): Promise<void> {
    const size = await this.d.store.size(hash).catch(() => undefined);
    if (size === undefined) return;
    await this.d.store.remove(hash).catch(() => undefined);
    this.cacheRepairs++;
    this.d.diagLog(`cache: ${why}; fetching it again`);
    this.manifestSig = '';
    this.d.ensureFiles();
  }

  /**
   * Compare cached files with the manifest (sizes): a truncated or overwritten file is removed and fetched
   * again. Runs every 30 s while live, after an asset-worker restart, and from the chaos hook.
   */
  async verifyCache(force: boolean, live: boolean): Promise<number> {
    if (!force && !live) return 0;
    if (!this.manifestFiles.length) return 0;
    const bad = await findCorrupt(this.d.store, this.manifestFiles, this.acceptedSizes).catch(
      () => [] as string[],
    );
    if (!bad.length) return 0;
    for (const h of bad) await this.d.store.remove(h).catch(() => undefined);
    this.cacheRepairs += bad.length;
    this.d.diagLog(`cache: ${bad.length} file(s) did not match the manifest; fetching again`);
    // Content decoded from a corrupt copy may be wrong: let it be prepared again once the file is back.
    this.d.failures.forgetFiles(bad);
    this.manifestSig = '';
    this.d.ensureFiles();
    this.d.queueView();
    return bad.length;
  }
}
