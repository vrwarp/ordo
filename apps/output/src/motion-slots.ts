import type { GeneratedSpec } from '@ordo/domain';
import { MOTION_SLOT_FIRST, MOTION_SLOTS } from '@ordo/renderer/compositor.ts';
import type { CountdownWant, MotionSlot } from './motion-player.ts';

/**
 * Which generated background moves in which renderer slot (design/32 "Screens"): the live one, the next cue's, held
 * on its first picture, and the one fading out. The link asks before it plans the stills of a sync, so that a still
 * is sent with the slot its motion will come from.
 */

/** What of a background is drawn anew all the time: a generated one's recipe, or a countdown (design/38). */
type Drawn = { spec?: GeneratedSpec; countdown?: CountdownWant };

/** A layer plan's background, as far as it matters here; without either of `Drawn`: an ordinary background, or none. */
export type MotionWant = Drawn & { key: string; at: number; fadeMs: number; level?: number };

const moves = (w: Drawn | undefined): boolean => !!(w?.spec || w?.countdown);

type Entry = Drawn & {
  slot: number;
  /** '' when free. */
  key: string;
  gen: number;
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
    const liveKey = live && moves(live) ? live.key : '';
    if (liveKey !== this.live) {
      const old = this.find(this.live);
      if (old) old.until = Math.max(now, live?.at ?? now) + (live?.fadeMs ?? 0) + 100;
      this.live = liveKey;
    }
    const armedKey = armed && moves(armed) && armed.key !== liveKey ? armed.key : '';
    this.armed = armedKey;
    for (const e of this.entries)
      if (e.key && e.key !== liveKey && e.key !== armedKey && e.until <= now) e.key = '';
    if (live && liveKey) {
      const had = this.find(liveKey);
      const e = had ?? this.take(liveKey, live, linkGen, true)!;
      // A picture with no start of its own (a preview, a holding slide) starts when it is first shown.
      // A countdown with none stands at the time it starts with.
      if (live.at > 0) e.at = live.at;
      else if (live.countdown) e.at = undefined;
      else if (e.at === undefined || e.until) e.at = now;
      e.countdown = live.countdown;
      e.level = live.spec?.swell ? live.level : undefined;
      e.until = 0;
    }
    if (armed && armedKey) {
      const e = this.find(armedKey) ?? this.take(armedKey, armed, linkGen, false);
      if (e && e.until <= now) {
        e.at = undefined;
        e.countdown = armed.countdown;
        e.level = armed.spec?.swell ? armed.level : undefined;
        e.until = 0;
      }
    }
    const ends = this.entries.filter((e) => e.key && e.until > now).map((e) => e.until);
    return ends.length ? Math.min(...ends) : undefined;
  }

  /** The slot of `key`, if it has one. */
  find(
    key: string,
  ):
    | { slot: number; gen: number; until: number; at?: number; level?: number; countdown?: CountdownWant }
    | undefined {
    return key ? this.entries.find((e) => e.key === key) : undefined;
  }

  /** What the motion worker draws, the live one first. */
  list(): MotionSlot[] {
    const rank = (e: Entry) => (e.key === this.live ? 0 : e.key === this.armed ? 2 : 1);
    return this.entries
      .filter((e) => e.key && moves(e))
      .sort((a, b) => rank(a) - rank(b))
      .map((e) => ({
        slot: e.slot,
        gen: e.gen,
        ...(e.countdown ? { countdown: e.countdown } : { spec: e.spec! }),
        ...(e.at !== undefined ? { at: e.at } : {}),
        ...(e.level !== undefined ? { level: e.level } : {}),
      }));
  }

  /** A slot for `key`: a free one, or for the live cue (`must`) the one that is needed least. */
  private take(key: string, what: Drawn, linkGen: number, must: boolean): Entry | undefined {
    let e = this.entries.find((x) => !x.key);
    if (!e && must)
      e = this.entries.reduce((a, b) =>
        b.key !== this.armed && (a.key === this.armed || b.until < a.until) ? b : a,
      );
    if (!e) return undefined;
    e.key = key;
    e.gen = Math.max(0, linkGen) * GENS_PER_LINK + ++this.gens;
    e.spec = what.spec;
    e.countdown = what.countdown;
    e.at = undefined;
    e.level = undefined;
    e.until = 0;
    return e;
  }
}
