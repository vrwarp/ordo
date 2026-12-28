import type { LiveEvent, LiveState } from '@ordo/domain';
import { autoAdvance, songDue } from '@ordo/live-state';

/** A loop's next slide is asked for this long before it is due, so every screen has it in time. */
export const ADVANCE_AHEAD_MS = 100;
/** It is never asked for a time that is past: at least this long from now. */
export const ADVANCE_LEAD_MS = 33;
/** After an advance that could not be made, the same one is tried again after this. */
export const ADVANCE_RETRY_MS = 2000;
/** No more steps than this at once. */
const CATCH_UP_MAX = 1000;
/** The command id of an advance: nobody pressed it. */
export const ADVANCE_ID = 'auto-advance';

type Ports = {
  now(): number;
  /** Returns its cancel. */
  timer(fn: () => void, ms: number): () => void;
  state(): LiveState;
};
type Advance = Extract<LiveEvent, { k: 'go' | 'audio.ended' }>;
export type LoopClockPorts = Ports & {
  advance(event: Advance): void;
  /** An advance threw; `failures` in a row. */
  failed?(error: unknown, cue: number, failures: number): void;
};

/** What comes by itself: `key` tells one from the next, and `event` is made for when it is asked for. */
type Due = { key: string; dueAt: number; ahead: number; cue: number; event(at: number): Advance };

const nextSlide = (s: LiveState): Due | undefined => {
  const d = autoAdvance(s);
  return d
    ? {
        key: `${d.dueAt}:${d.target}`,
        dueAt: d.dueAt,
        ahead: ADVANCE_AHEAD_MS,
        cue: d.target,
        event: (at) => ({ k: 'go', cueIndex: d.target, at }),
      }
    : undefined;
};
/** Music playlists (design/41): the next song, when no screen has said by then that this one is over. */
const nextSong = (s: LiveState): Due | undefined => {
  const d = songDue(s);
  return d
    ? {
        key: `${d.dueAt}:${d.startedAt}`,
        dueAt: d.dueAt,
        ahead: 0,
        cue: d.cueIndex,
        event: (at) => ({ k: 'audio.ended', cueIndex: d.cueIndex, startedAt: d.startedAt, at }),
      }
    : undefined;
};

/** One of the two: one advance at a time, armed from the state. */
class Turn {
  private cancel?: () => void;
  private key = '';
  private failures = 0;
  private ports: LoopClockPorts;
  private next: (s: LiveState) => Due | undefined;
  constructor(ports: LoopClockPorts, next: (s: LiveState) => Due | undefined) {
    this.ports = ports;
    this.next = next;
  }

  arm(): void {
    const due = this.next(this.ports.state());
    if ((due?.key ?? '') === this.key) return;
    this.stop();
    if (due) this.wait(due, Math.max(0, due.dueAt - due.ahead - this.ports.now()));
  }

  stop(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.key = '';
  }

  private wait(due: Due, ms: number): void {
    this.key = due.key;
    this.cancel = this.ports.timer(() => this.isDue(due), ms);
  }

  /**
   * The cue is overdue when an advance fails, so the same one is tried again after a while and never at once: a timer
   * armed again from the state would fire in a loop.
   */
  private isDue(due: Due): void {
    this.cancel = undefined;
    this.key = '';
    if (this.next(this.ports.state())?.key !== due.key) {
      this.arm();
      return;
    }
    try {
      this.ports.advance(due.event(Math.max(due.dueAt, this.ports.now() + ADVANCE_LEAD_MS)));
      this.failures = 0;
    } catch (e) {
      this.ports.failed?.(e, due.cue, this.failures++);
      this.wait(due, ADVANCE_RETRY_MS);
    }
  }
}

/** Moves on what moves on by itself: a loop, a slide with a time of its own, and the songs of a music playlist. */
export class LoopClock {
  private turns: Turn[];
  private ports: LoopClockPorts;
  constructor(ports: LoopClockPorts) {
    this.ports = ports;
    this.turns = [new Turn(ports, nextSlide), new Turn(ports, nextSong)];
  }

  /** The state changed: wait for what is due next. Nothing happens while that is the same. */
  arm(): void {
    for (const t of this.turns) t.arm();
  }

  stop(): void {
    for (const t of this.turns) t.stop();
  }

  /**
   * Nobody moved the loop on for a while (the hub's screens were waiting for this computer): it goes to where it would be
   * by now, each step at the time it was due. So it stays in step with a loop that went on elsewhere.
   */
  catchUp(): void {
    for (let i = 0; i < CATCH_UP_MAX; i++) {
      const s = this.ports.state();
      const due = [nextSlide(s), nextSong(s)]
        .filter((d) => d !== undefined)
        .sort((a, b) => a.dueAt - b.dueAt)[0];
      if (!due || due.dueAt > this.ports.now()) return;
      this.ports.advance(due.event(due.dueAt));
    }
  }
}
