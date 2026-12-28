import { estimateOffset } from '@ordo/protocol';

/**
 * Hub clock estimate. Samples NTP-style exchanges and keeps the offset of the minimum round trip among
 * the last 8 samples. In fallback mode the windows are on the operator's PC, so the offset is zero; an iPad's is `far`.
 */
export class HubClock {
  private samples: { c: number; s: number; r: number }[] = [];
  offset = 0;
  rtt = 0;
  fallback = false;
  /** How far the booth's clock is ahead of this one while it leads from another computer (design/42 step 12). */
  far = 0;
  private farSamples: number[] = [];

  now(): number {
    return Date.now() + (this.fallback ? this.far : this.offset);
  }

  addSample(c: number, s: number, r: number = Date.now()): void {
    this.samples.push({ c, s, r });
    if (this.samples.length > 8) this.samples.shift();
    const est = estimateOffset(this.samples);
    if (est) {
      this.offset = est.offset;
      this.rtt = est.rtt;
    }
  }

  /** The booth's time as it arrived. It is late by its way here and never early, so the largest difference is the best. */
  addFar(ms: number, now: number = Date.now()): void {
    this.farSamples.push(ms - now);
    if (this.farSamples.length > 8) this.farSamples.shift();
    this.far = Math.max(...this.farSamples);
  }

  reset(): void {
    this.samples = [];
  }
}

/** Shared default clock for a window. */
export const clock = new HubClock();
export const hubNow = (): number => clock.now();
