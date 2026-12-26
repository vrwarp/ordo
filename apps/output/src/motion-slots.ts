import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_SLOT_FIRST, MOTION_SLOTS } from '@ordo/renderer/compositor.ts';
import type { MotionSlot } from './motion-player.ts';

/**
 * Which generated background moves in which renderer slot (design/32 "Screens"): the live one, the next cue's, held
 * on its first picture, and the one fading out. The link asks before it plans the stills of a sync, so that a still
 * is sent with the slot its motion will come from.
 */

/** A layer plan's background, as far as it matters here; `spec` absent: an ordinary background, or none. */
export type MotionWant = { key: string; spec?: GeneratedSpec; at: number; fadeMs: number; level?: number };

type Entry = {
  slot: number;
  /** '' when free. */
  key: string;
  gen: number;
  spec?: GeneratedSpec;
  at?: number;
  /** Target swell level (0..1) when `spec.swell` is enabled; absent otherwise. */
  level?: number;
  /** Still fading out until this hub time. */
  until: number;
};

/** Generations a link worker may use before its successor's begin. */
const GENS_PER_LINK = 1 << 16;

export class MotionSlots {
  private readonly entries: Entry[] = Array.from({ length: MOTION_SLOTS }, (_, i) => ({
    slot: MOTION_SLOT_FIRST + i,
    key: '',
    gen: -1,
    until: 0,
  }));
  private live = '';
  private armed = '';
  private gens = 0;

  /**
   * Take the slots for `live` and `armed` at hub time `now`; `linkGen`: this link worker's generation, so its
   * slot generations differ from those of the worker it replaces, whose stills the renderer may still hold.
   * Returns the hub time a slot becomes free, when one is fading out: the caller comes back then.
   */
  assign(live: MotionWant | undefined, armed: MotionWant | undefined, now: number, linkGen: number) {
    const liveKey = live?.spec ? live.key : '';
    if (liveKey !== this.live) {
      const old = this.find(this.live);
      if (old) old.until = Math.max(now, live?.at ?? now) + (live?.fadeMs ?? 0) + 100;
      this.live = liveKey;
    }
    const armedKey = armed?.spec && armed.key !== liveKey ? armed.key : '';
    this.armed = armedKey;
    for (const e of this.entries)
      if (e.key && e.key !== liveKey && e.key !== armedKey && e.until <= now) e.key = '';
    if (live?.spec) {
      const had = this.find(liveKey);
      const e = had ?? this.take(liveKey, live.spec, linkGen, true)!;
      // A picture with no start of its own (a preview, a holding slide) starts when it is first shown.
      if (live.at > 0) e.at = live.at;
      else if (e.at === undefined || e.until) e.at = now;
      e.level = live.spec.swell ? live.level : undefined;
      e.until = 0;
    }
    if (armed?.spec && armedKey) {
      const e = this.find(armedKey) ?? this.take(armedKey, armed.spec, linkGen, false);
      if (e && e.until <= now) {
        e.at = undefined;
        e.level = armed.spec.swell ? armed.level : undefined;
        e.until = 0;
      }
    }
    const ends = this.entries.filter((e) => e.key && e.until > now).map((e) => e.until);
    return ends.length ? Math.min(...ends) : undefined;
  }

  /** The slot of `key`, if it has one. */
  find(key: string): { slot: number; gen: number; until: number; at?: number; level?: number } | undefined {
    return key ? this.entries.find((e) => e.key === key) : undefined;
  }

  /** What the motion worker draws, the live one first. */
  list(): MotionSlot[] {
    const rank = (e: Entry) => (e.key === this.live ? 0 : e.key === this.armed ? 2 : 1);
    return this.entries
      .filter((e) => e.key && e.spec)
      .sort((a, b) => rank(a) - rank(b))
      .map((e) => ({
        slot: e.slot,
        gen: e.gen,
        spec: e.spec!,
        ...(e.at !== undefined ? { at: e.at } : {}),
        ...(e.level !== undefined ? { level: e.level } : {}),
      }));
  }

  /** A slot for `key`: a free one, or for the live cue (`must`) the one that is needed least. */
  private take(key: string, spec: GeneratedSpec, linkGen: number, must: boolean): Entry | undefined {
    let e = this.entries.find((x) => !x.key);
    if (!e && must)
      e = this.entries.reduce((a, b) =>
        b.key !== this.armed && (a.key === this.armed || b.until < a.until) ? b : a,
      );
    if (!e) return undefined;
    e.key = key;
    e.gen = Math.max(0, linkGen) * GENS_PER_LINK + ++this.gens;
    e.spec = spec;
    e.at = undefined;
    e.level = undefined;
    e.until = 0;
    return e;
  }
}
