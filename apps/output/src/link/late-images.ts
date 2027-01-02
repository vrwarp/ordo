import type { StreamStore } from '../opfs.ts';
import type { Arming } from './arming.ts';

/**
 * Slides drawn without some of their images (LinkCore's part), and every slide to draw again in place although the
 * renderer holds it: for an image that arrived, or a font (link-fonts.ts).
 */

/** A slide drawn without an image is drawn again for a file that arrived at most this often. */
const REFRESH_MIN_MS = 2000;

export type LateImagesDeps = {
  store: StreamStore;
  arming: Arming;
  diagLog: (line: string) => void;
  requestSync: () => void;
};

export class LateImages {
  /**
   * Slide keys drawn without some of their images (the hashes whose file was not cached and the hub did
   * not serve): planned again once such a file arrives (design/14 "Slide images that arrive late").
   */
  readonly missingImages = new Map<string, string[]>();
  /** Keys to draw again although the renderer holds them (a missing image's file arrived). */
  readonly refreshKeys = new Set<string>();
  private refreshedAt = new Map<string, number>();
  private rearmTimer?: ReturnType<typeof setTimeout>;
  private readonly d: LateImagesDeps;

  constructor(deps: LateImagesDeps) {
    this.d = deps;
  }

  /**
   * Slides drawn without an image: once a missing image's file is in the cache, the key is planned again
   * (`refresh`) and the renderer swaps its held copy in place, without a flip (design/14). Checked after
   * every fill (a hub fill or a fallback-bus file lands in the same store) and when the asset worker
   * reports the gap, since the file may have arrived while the job ran. A key is re-drawn at most once per
   * REFRESH_MIN_MS, so a cached file the asset worker still cannot read never becomes a tight loop.
   * `noStore`: nothing is ever cached, so the key is drawn again to read them from the hub.
   */
  async rearmMissing(noStore = false): Promise<void> {
    let changed = false;
    let later = false;
    const now = Date.now();
    for (const [key, hashes] of [...this.missingImages]) {
      if (this.refreshKeys.has(key)) continue;
      if (now - (this.refreshedAt.get(key) ?? 0) < REFRESH_MIN_MS) {
        later = true;
        continue;
      }
      let arrived = noStore;
      for (const h of hashes) {
        const size = await this.d.store.size(h).catch(() => undefined);
        if (size !== undefined && size > 0) arrived = true;
      }
      if (arrived && this.missingImages.has(key)) {
        this.refreshKeys.add(key);
        changed = true;
      }
    }
    if (later && !this.rearmTimer)
      this.rearmTimer = setTimeout(() => {
        this.rearmTimer = undefined;
        void this.rearmMissing();
      }, REFRESH_MIN_MS);
    if (changed) this.d.requestSync();
  }

  /** The asset worker drew `key`: note the images it had to leave out, or that it has them now. */
  drawn(key: string, missing: string[] | undefined): void {
    if (missing?.length) {
      if (!this.missingImages.has(key))
        this.d.diagLog(`${key.slice(0, 60)}: drawn without ${missing.length} image(s) not cached yet`);
      this.missingImages.set(key, missing.slice(0, 20));
      // The file may have arrived while the job ran: check now, not only after the next fill.
      void this.rearmMissing();
    } else if (this.missingImages.delete(key))
      this.d.diagLog(`${key.slice(0, 60)}: drawn again with its images`);
  }

  /** The re-draw asked for `key` is about to be sent. False: none was asked for. */
  take(key: string): boolean {
    const images = this.refreshKeys.delete(key);
    if (images) this.refreshedAt.set(key, Date.now());
    return images;
  }

  /** The job of `key` was cancelled: a slide that waited for a late image keeps waiting for it. */
  cancelled(key: string): void {
    if (this.missingImages.has(key)) this.refreshKeys.add(key);
  }

  /** A slide the renderer no longer holds needs no re-draw for its late images. */
  prune(): void {
    const { arming } = this.d;
    for (const k of this.missingImages.keys()) if (!arming.has(k)) this.missingImages.delete(k);
    for (const k of this.refreshKeys) if (!arming.has(k)) this.refreshKeys.delete(k);
  }

  newService(): void {
    this.missingImages.clear();
    this.refreshKeys.clear();
    this.refreshedAt.clear();
  }
}
