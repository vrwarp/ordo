import type { Font } from '@ordo/domain';
import { fontLoads } from '@ordo/renderer';
import type { PerfHealth } from '../perf-health.ts';
import type { Arming } from './arming.ts';
import type { LateImages } from './late-images.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * The fonts of this screen as the asset worker has them (LinkCore's part): the list sent to it, the decks drawn with
 * fonts of their own, and the slides drawn in a fallback font, which are drawn again once theirs has loaded.
 */

export type LinkFontsDeps = {
  ports: WorkerPorts;
  arming: Arming;
  images: LateImages;
  perf: PerfHealth;
  diagLog: (line: string) => void;
  requestSync: () => void;
};

export class LinkFonts {
  private fontsSig = '';
  /** Families drawn with a font match (lower case), as last posted to the asset worker. */
  private matchedFamilies = new Set<string>();
  /** Those whose match left the list since, until the asset worker reports what it draws them with now. */
  private matchesLeft = new Set<string>();
  /** Presentations with a deck-embedded face listed for this output (B3; `slideFontScope`). */
  private scopedPresentations = new Set<string>();
  /** The asset worker's last font report had failures: the next complete cache fill asks it to retry. */
  fontsFailed = false;
  readonly fontFallbacks = new Set<string>();
  /**
   * Slide keys drawn in a fallback font, with the families (lower-case) that were not loaded: drawn again
   * once the asset worker reports those families ready (a font added during the service, a retried load).
   */
  private fontFallbackKeys = new Map<string, string[]>();
  private readonly d: LinkFontsDeps;

  constructor(deps: LinkFontsDeps) {
    this.d = deps;
  }

  /** The fonts this screen draws with now (`wantedFiles`): sent when the list changed. */
  list(fonts: Map<string, Font>): void {
    // B3: the presentations with a deck-embedded face listed: their slides are drawn in their scope (`slideFontScope`).
    this.scopedPresentations = new Set([...fonts.values()].flatMap((f) => (f.scope ? [f.scope] : [])));
    // The weight and style too: a face can be listed under another weight on the same file (`storedWeight`, the hub).
    const fsig = [...fonts]
      .map(([k, f]) => `${k}|${f.weight}|${f.style}`)
      .sort()
      .join(',');
    if (fsig !== this.fontsSig && this.d.ports.asset) {
      this.fontsSig = fsig;
      const matched = new Set<string>();
      for (const f of fonts.values()) if (f.standIn) matched.add(f.family.trim().toLowerCase());
      for (const f of this.matchedFamilies) if (!matched.has(f)) this.matchesLeft.add(f);
      this.matchedFamilies = matched;
      this.d.ports.postAsset({ t: 'fonts', fonts: fontLoads([...fonts.values()]) });
    }
  }

  /** The list is sent again with the next `list`: to a new asset worker, or to one that could not load them all. */
  resend(): void {
    this.fontsSig = '';
  }

  /** Whether slides of this presentation are drawn with a font of its own deck (`slideFontScope`). */
  scoped(presentationId: string): boolean {
    return this.scopedPresentations.has(presentationId);
  }

  /** The presentations drawn with fonts of their own, for a signature. */
  scopes(): string {
    return [...this.scopedPresentations].sort().join(',');
  }

  /** The asset worker drew `key`, with these families missing. */
  drawn(key: string, fallbacks: string[] | undefined): void {
    for (const f of fallbacks ?? []) {
      if (!this.fontFallbacks.has(f) && this.fontFallbacks.size < 20) {
        this.fontFallbacks.add(f);
        this.d.diagLog(`font "${f}" is not loaded: drawn in the fallback font`);
      }
    }
    // Only slide keys can be drawn again in place (`refresh`).
    if (fallbacks?.length && /^(sl|pv)\|/.test(key)) this.fontFallbackKeys.set(key, fallbacks.slice(0, 20));
    else this.fontFallbackKeys.delete(key);
  }

  /** The asset worker's report on the list. `idle`: no playlist is live. */
  loaded(m: { loaded: number; failed: string[]; ready?: string[] }, idle: boolean): void {
    this.d.diagLog(
      `fonts loaded: ${m.loaded}${m.failed.length ? `, failed: ${m.failed.join(', ')}` : ''}${m.ready?.length ? `; ready: ${m.ready.join(', ')}` : ''}`,
    );
    this.fontsFailed = m.failed.length > 0;
    if (m.ready?.length) this.fontsReady(m.ready, idle);
  }

  /**
   * Families became available in the asset worker (design/27 §10): they no longer count as fallbacks, and
   * slides the renderer holds that were drawn without them are drawn again in place.
   */
  private fontsReady(families: string[], idle: boolean): void {
    const ready = new Set(families);
    for (const f of ready) this.fontFallbacks.delete(f);
    let changed = false;
    for (const [key, missing] of this.fontFallbackKeys) {
      // A preview is drawn again for a font match only, and never during a service.
      const counts = (f: string) =>
        ready.has(f) && (!key.startsWith('pv|') || (idle && this.matchedFamilies.has(f)));
      if (!missing.some(counts)) continue;
      this.fontFallbackKeys.delete(key);
      if (!this.d.arming.has(key)) continue;
      this.d.images.refreshKeys.add(key);
      changed = true;
    }
    // A face that loaded may have the characters no face had: those slides are drawn again too.
    for (const key of this.d.perf.fontsReady()) {
      if (!key.startsWith('sl|') || !this.d.arming.has(key)) continue;
      this.d.images.refreshKeys.add(key);
      changed = true;
    }
    // A match that was removed, or replaced by the real font, drew without a fallback report: what an idle screen
    // holds (a preview) is drawn again. A service keeps what it has drawn: its next slides use the new face.
    let left = false;
    for (const f of ready) if (this.matchesLeft.delete(f)) left = true;
    if (left && idle)
      for (const key of new Set([...this.d.arming.heldSet, ...this.d.arming.delivered.keys()])) {
        if (!/^(sl|pv)\|/.test(key) || !this.d.arming.has(key)) continue;
        this.d.images.refreshKeys.add(key);
        changed = true;
      }
    if (changed) this.d.requestSync();
  }

  prune(): void {
    for (const k of this.fontFallbackKeys.keys()) if (!this.d.arming.has(k)) this.fontFallbackKeys.delete(k);
  }

  newService(): void {
    this.fontFallbacks.clear();
    this.fontFallbackKeys.clear();
  }
}
