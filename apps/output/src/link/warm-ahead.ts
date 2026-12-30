import { type LiveState, type Look, type Slide, isHiddenCue } from '@ordo/domain';
import { reduce } from '@ordo/live-state';
import {
  type FramePlan,
  type FromAsset,
  type WarmJob,
  type WarmUnitsJob,
  clampLook,
  findSlide,
  planFrame,
} from '@ordo/renderer';
import type { LateUnits } from './late-units.ts';
import type { LinkFonts } from './link-fonts.ts';
import type { Plans } from './plans.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * Work done ahead (LinkCore's part): what the asset worker prepares into its caches while nothing more urgent runs, for
 * the cue after the armed one (design/27 §7.5) and for the live playlist's slides (design/14 "Late units").
 */

/** Slides of the live playlist a warm-up job carries at most (design/14 "Late units"). */
const WARM_UNITS_MAX_SLIDES = 200;

export type WarmAheadDeps = {
  ports: WorkerPorts;
  plans: Readonly<Plans>;
  fonts: LinkFonts;
  units: LateUnits;
  look: () => Look;
  lookSig: () => string;
  slideImages: (...slides: (Slide | undefined)[]) => Record<string, string>;
  slideFontScope: (presentationId: string) => { fontScope?: string };
  /** Cancel what no plan needs any more; it asks this part back (`dropSuperseded`). */
  cancelSuperseded: () => void;
  diagLog: (line: string) => void;
};

export class WarmAhead {
  /**
   * Bulk work (design/27 §7.5): the warm job last sent (the pictures of the cue after the armed one), the
   * one still running ('' none), and the one the last sync wanted.
   */
  warmSent = '';
  warmRunning = '';
  private warmWanted = '';
  /** The slide key of the warm job running (a GO to it hurries it). */
  private warmRunningSlide = '';
  /** The live playlist's warm-up last sent (`warmUnits`: its key), and the cues it made or found units for. */
  private warmUnitsSent = '';
  private warmUnitsResolved?: LiveState['resolved'];
  private warmUnitsLook = '';
  warmedCues: number[] = [];
  warmUnitsStopped = '';
  private readonly d: WarmAheadDeps;

  constructor(deps: WarmAheadDeps) {
    this.d = deps;
  }

  /**
   * The live playlist's units made ahead (design/14 "Late units", warm-up): when the playlist changes, its slides
   * this look draws as authored, in cue order from the live cue (the rest after it, then those before), each once,
   * go to the asset worker in one bulk job, which makes their units until two thirds of its unit cache. Sent again
   * after an asset worker restart; a live job pauses it there, never here.
   */
  syncWarmUnits(state: LiveState): void {
    if (state.mode !== 'live' || !this.d.ports.asset) return;
    if (clampLook(this.d.look()).layers.slide.mode !== 'authored') return;
    const pl = state.resolved?.playlist;
    if (!pl) return;
    if (
      state.resolved === this.warmUnitsResolved &&
      this.d.lookSig() === this.warmUnitsLook &&
      this.warmUnitsSent
    )
      return;
    this.warmUnitsResolved = state.resolved;
    this.warmUnitsLook = this.d.lookSig();
    const cues = state.cues;
    let sig = `${pl.id}|${this.d.lookSig()}|${cues.length}`;
    for (const c of cues) sig = `${sig}|${c.slideId ?? ''}`;
    // B3: the scopes the slides are drawn in name their frames' keys: a scope listed or gone warms them again.
    sig = `${sig}|${this.d.fonts.scopes()}`;
    const key = `wu|${pl.id}|${hashString(sig)}`;
    if (key === this.warmUnitsSent) return;
    const from = state.live ?? -1;
    const order: number[] = [];
    for (let i = from + 1; i < cues.length; i++) order.push(i);
    for (let i = 0; i <= from && i < cues.length; i++) order.push(i);
    const seen = new Set<string>();
    const slides: WarmUnitsJob['slides'] = [];
    for (const i of order) {
      const c = cues[i]!;
      if (isHiddenCue(c) || !c.presentationId || !c.slideId) continue;
      const id = `${c.presentationId}|${c.slideId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const found = findSlide(state.resolved?.presentations, c.presentationId, c.slideId);
      if (!found) continue;
      // A slide with pictures names their files: the frame the worker makes of a crowded slide draws them.
      const pictures = this.d.slideImages(found.slide);
      slides.push({
        cueIndex: i,
        slide: found.slide,
        ...(Object.keys(pictures).length ? { images: pictures } : {}),
        ...this.d.slideFontScope(c.presentationId),
      });
      if (slides.length >= WARM_UNITS_MAX_SLIDES) break;
    }
    this.warmUnitsSent = key;
    this.warmedCues = [];
    this.warmUnitsStopped = '';
    if (slides.length) this.d.ports.postAsset({ t: 'warmUnits', warm: { key, slides, look: this.d.look() } });
  }

  /**
   * Bulk work for the asset worker's raster lanes (design/27 §7.5): the pictures of the cue after the armed
   * one, prepared into its cache while nothing more urgent runs, so arming that cue after the next GO only
   * draws. Sent once per content (its plan keys); a newer one supersedes it (`cancelSuperseded`).
   */
  syncWarm(afterGo: LiveState | undefined, planOpts: Parameters<typeof planFrame>[2]): void {
    let warm: WarmJob | undefined;
    // The warmed cue’s slide key: a GO to it hurries the warm job (`ensureContent`).
    let slideKey = '';
    const next = afterGo?.armed;
    if (this.d.plans.loopNext) {
      // In a loop that is what comes soonest.
      warm = this.warmJob(this.d.plans.loopNext);
      slideKey = this.d.plans.loopNext.slide.key;
    } else if (afterGo && next !== undefined && next !== afterGo.live) {
      try {
        const plan = planFrame(reduce(afterGo, { k: 'go', cueIndex: next, at: 0 }), this.d.look(), planOpts);
        warm = this.warmJob(plan);
        slideKey = plan.slide.key;
      } catch {
        warm = undefined;
      }
    }
    this.warmWanted = warm?.key ?? '';
    if (!warm || warm.key === this.warmSent || !this.d.ports.asset) return;
    // The one still running is superseded: cancelled before this one is sent.
    this.d.cancelSuperseded();
    this.warmSent = warm.key;
    this.warmRunning = warm.key;
    this.warmRunningSlide = slideKey;
    this.d.ports.postAsset({ t: 'warm', warm });
  }

  /** What warming a planned cue prepares: its slide's pictures as its slide job asks, and image cues. */
  private warmJob(plan: FramePlan): WarmJob | undefined {
    const d = plan.slide.desc;
    const images = d ? this.d.slideImages(d.full ?? d.slide, d.nextSlide) : {};
    const sources: string[] = [];
    for (const desc of [plan.background.desc, plan.media.desc])
      if (desc?.kind === 'image' && !sources.includes(desc.hash)) sources.push(desc.hash);
    if (!Object.keys(images).length && !sources.length) return undefined;
    return {
      key: `wm|${plan.slide.key}|${plan.background.key}|${plan.media.key}`,
      ...(d ? { slide: d.slide, ...(d.full ? { full: d.full } : {}), nextSlide: d.nextSlide } : {}),
      look: this.d.look(),
      images,
      ...(sources.length ? { sources } : {}),
      ...(d ? this.d.slideFontScope(d.presentationId) : {}),
    };
  }

  /** Add the warm job still running to `gone`, and forget it, when the last sync wanted another one. */
  dropSuperseded(gone: string[]): void {
    if (this.warmRunning && this.warmRunning !== this.warmWanted) {
      gone.push(this.warmRunning);
      this.warmRunning = '';
    }
  }

  /** A GO to the slide `key`: the warm job preparing it stops waiting for units. */
  hurry(key: string): void {
    if (this.warmRunning && this.warmRunningSlide === key) {
      this.d.ports.postAsset({ t: 'hurry', keys: [this.warmRunning] });
      this.warmRunningSlide = '';
    }
  }

  /** The asset worker finished a warm job. */
  warmed(key: string): void {
    if (key === this.warmRunning) {
      this.warmRunning = '';
      this.warmRunningSlide = '';
    }
  }

  /** The asset worker's progress on the playlist's units. */
  unitsWarmed(m: Extract<FromAsset, { t: 'unitsWarmed' }>): void {
    if (m.key !== this.warmUnitsSent) return;
    const { units } = this.d;
    units.unitCacheBytes = m.unitCacheBytes;
    // The units the warm-up made are the worker's too: a count only a slide job's `done` carried stood still
    // after the last one (the warmed list grew, `unitsMade` did not).
    if (m.unitsMade !== undefined) units.unitsMade = m.unitsMade;
    if (m.units && m.ready >= m.units && !this.warmedCues.includes(m.cueIndex))
      this.warmedCues = [...this.warmedCues, m.cueIndex].slice(-64);
    if (m.stopped) {
      this.warmUnitsStopped = m.stopped;
      this.d.diagLog(
        m.stopped === 'full'
          ? `units warmed ahead for ${this.warmedCues.length} cue(s), stopped at two thirds of the unit cache`
          : `units warmed ahead for ${this.warmedCues.length} cue(s)`,
      );
    }
  }

  /** A new asset worker has nothing warmed. */
  assetReplaced(): void {
    this.warmSent = '';
    this.warmRunning = '';
    this.warmUnitsSent = '';
  }
}

/** A short hash of a string (FNV-1a, 32 bits), for a key. */
function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
