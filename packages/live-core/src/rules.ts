import type { LiveEvent, LiveState } from '@ordo/domain';

/** `at` values outside [now - AT_PAST_MS, now + AT_FUTURE_MS] are replaced by now + AT_REPLACE_MS. */
export const AT_PAST_MS = 500;
export const AT_FUTURE_MS = 2000;
export const AT_REPLACE_MS = 33;

/**
 * A clock that is off (a bad offset estimate, a laptop that slept) must not seek videos or skew timers: `at` outside a
 * short window around now is replaced. The same event when nothing is wrong with it.
 */
export function clampAt<E extends LiveEvent>(ev: E, now: number): E {
  if (!('at' in ev) || typeof ev.at !== 'number') return ev;
  if (ev.at >= now - AT_PAST_MS && ev.at <= now + AT_FUTURE_MS) return ev;
  return { ...ev, at: now + AT_REPLACE_MS };
}

/**
 * Why a screen's report that a clip or a sound has ended is not taken: it is of one that is over, or that loops, or it
 * comes from a screen that does not play the sound. Undefined: it is taken. `master`: the screen that plays the sound,
 * when one is set (design/18).
 */
export function refuseReport(
  s: LiveState,
  ev: LiveEvent,
  from: { outputId?: string; master?: string },
): string | undefined {
  if (ev.k !== 'media.ended' && ev.k !== 'audio.ended')
    return 'Output windows may only report media.ended and audio.ended';
  if (from.master && from.outputId !== undefined && from.outputId !== from.master)
    return `Only the screen that plays the sound reports ${ev.k}`;
  if (ev.k === 'media.ended') {
    const m = s.layers.media.content;
    if (
      !m ||
      m.cueIndex !== ev.cueIndex ||
      m.state === 'ended' ||
      m.loop ||
      (ev.startedAt !== undefined && ev.startedAt !== m.startedAt)
    )
      return 'stale media.ended';
    return undefined;
  }
  const a = s.audio.content;
  return !a ||
    a.cueIndex !== ev.cueIndex ||
    a.loop ||
    (ev.startedAt !== undefined && ev.startedAt !== a.startedAt)
    ? 'stale audio.ended'
    : undefined;
}

/** The newest ids of commands that were taken: one that comes again is known by its id. */
export class TakenIds {
  private ids = new Set<string>();
  private max: number;
  constructor(max = 500) {
    this.max = max;
  }
  has(id: string): boolean {
    return this.ids.has(id);
  }
  /** False: it was taken before. */
  take(id: string): boolean {
    if (this.ids.has(id)) return false;
    this.ids.add(id);
    if (this.ids.size > this.max) this.ids.delete(this.ids.values().next().value!);
    return true;
  }
}
