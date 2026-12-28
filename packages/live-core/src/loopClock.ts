import type { LiveEvent, LiveState } from '@ordo/domain';
import { autoAdvance } from '@ordo/live-state';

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

type Due = { dueAt: number; target: number };

export type LoopClockPorts = {
  now(): number;
  /** Returns its cancel. */
  timer(fn: () => void, ms: number): () => void;
  state(): LiveState;
  advance(event: Extract<LiveEvent, { k: 'go' }>): void;
  /** An advance threw; `failures` in a row. */
  failed?(error: unknown, target: number, failures: number): void;
};

/** Moves a loop on by itself, and a slide with a time of its own: one advance at a time, armed from the state. */
export class LoopClock {
  private cancel?: () => void;
  private key = '';
  private failures = 0;
  private ports: LoopClockPorts;
  constructor(ports: LoopClockPorts) {
    this.ports = ports;
  }

  /** The state changed: wait for what is due next. Nothing happens while that is the same. */
  arm(): void {
    const next = autoAdvance(this.ports.state());
    const key = next ? `${next.dueAt}:${next.target}` : '';
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (next) this.wait(next, key, Math.max(0, next.dueAt - ADVANCE_AHEAD_MS - this.ports.now()));
  }

  stop(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.key = '';
  }

  /**
   * Nobody moved the loop on for a while (the hub's screens were waiting for this computer): it goes to where it would be
   * by now, each step at the time it was due. So it stays in step with a loop that went on elsewhere.
   */
  catchUp(): void {
    for (let i = 0; i < CATCH_UP_MAX; i++) {
      const next = autoAdvance(this.ports.state());
      if (!next || next.dueAt > this.ports.now()) return;
      this.ports.advance({ k: 'go', cueIndex: next.target, at: next.dueAt });
    }
  }

  private wait(next: Due, key: string, ms: number): void {
    this.cancel = this.ports.timer(() => this.due(next, key), ms);
  }

  /**
   * The cue is overdue when an advance fails, so the same one is tried again after a while and never at once: a timer
   * armed again from the state would fire in a loop.
   */
  private due(next: Due, key: string): void {
    this.cancel = undefined;
    this.key = '';
    const again = autoAdvance(this.ports.state());
    if (!again || again.dueAt !== next.dueAt || again.target !== next.target) {
      this.arm();
      return;
    }
    try {
      this.ports.advance({
        k: 'go',
        cueIndex: next.target,
        at: Math.max(next.dueAt, this.ports.now() + ADVANCE_LEAD_MS),
      });
      this.failures = 0;
    } catch (e) {
      this.ports.failed?.(e, next.target, this.failures++);
      this.key = key;
      this.wait(next, key, ADVANCE_RETRY_MS);
    }
  }
}
