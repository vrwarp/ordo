import { PICTURE_FIRST_DRAW_MS } from './picture-contract.ts';

/**
 * B1's first-draw clock (design/29 b1:chain item 3; Q107, Q116.a, Q127.a; guidance 58). Pure: no Date.now(), no
 * ports; the link injects the monotonic clock (`monoNow`) and a timer.
 *
 * - `go(cue)` is called in the message handler that RECEIVES the GO, before the state is applied: the receipt is
 *   the anchor. A second copy of the same cue's GO (hub socket and fallback bus, a resync) keeps the first stamp.
 * - `sent(cue)` when the cue's first job is sent and it is not ready: due = max(receipt, sendAt) + 150 (a scheduled
 *   GO adds its start: the wait until the hub's `at` is not hold), so a cue
 *   already live when its job is first sent (render restart, late rows, take-over, hub restart) gives up 150 ms
 *   after that send, never at once (the liveSince rule). Idempotent: a `missing` after the probe, a resend, never
 *   moves `due`. A fast-path flip answered 'missing' passes the flip's post time as the send (`anchorAt`), so the
 *   answer's round trip is not hold. `resend(cue)` (a render restart) clears due and keeps the receipt, so the next `sent` anchors anew.
 * - `check()` after EVERY applied message and on every render/host tick, as well as from the timer: the first
 *   check that sees now >= due fires, once per cue, with its own lateness (fired minus due), so a late timer alone
 *   never makes a long hold (Q116.a).
 * - `presented(cue)` disarms: the cue was presented (not merely acked).
 */
export type GiveUpEntry = {
  cue: number;
  receipt: number;
  sendAt?: number;
  due?: number;
  fired?: number;
};

export type GiveUpDeps = {
  now(): number;
  /** Run `fn` after `ms`; returns a cancel. */
  after(ms: number, fn: () => void): () => void;
};

export class GiveUpClock {
  private e?: GiveUpEntry;
  private cancel?: () => void;

  private readonly deps: GiveUpDeps;
  private readonly fire: (e: GiveUpEntry, now: number, lateness: number) => void;

  constructor(deps: GiveUpDeps, fire: (e: GiveUpEntry, now: number, lateness: number) => void) {
    this.deps = deps;
    this.fire = fire;
  }

  get entry(): GiveUpEntry | undefined {
    return this.e;
  }

  /** The GO for `cue` was received. Returns false for a second copy of the GO already stamped. */
  go(cue: number): boolean {
    if (this.e?.cue === cue) return false;
    this.disarm();
    this.e = { cue, receipt: this.deps.now() };
    return true;
  }

  /**
   * The cue's first job was sent and it is not ready: arm at max(receipt, now) + 150. Never re-anchors. A
   * scheduled GO (the hub's `at` in the future, guidance 58 1b point 5) passes `startsAt`, that time on this
   * monotonic clock: the wait until then is not hold, so due = max(receipt, now, startsAt) + 150.
   */
  sent(cue: number, startsAt?: number, anchorAt?: number): void {
    if (this.e?.cue !== cue) {
      this.disarm();
      this.e = { cue, receipt: this.deps.now() };
    }
    const e = this.e;
    if (e.due !== undefined) return;
    // `anchorAt`: the cue's work went out earlier than now (a fast-path flip answered 'missing'): that is the send.
    e.sendAt = anchorAt !== undefined ? Math.min(anchorAt, this.deps.now()) : this.deps.now();
    e.due = Math.max(e.receipt, e.sendAt, startsAt ?? e.sendAt) + PICTURE_FIRST_DRAW_MS;
    this.arm();
  }

  /** A render restart: the cue's jobs are sent again; the next `sent` anchors at that send. */
  resend(cue: number): void {
    if (this.e?.cue !== cue) return;
    this.cancel?.();
    this.cancel = undefined;
    this.e = { cue, receipt: this.e.receipt };
  }

  /** The cue was presented: nothing more to wait for. */
  presented(cue: number): void {
    if (this.e?.cue === cue) this.disarm();
  }

  /** Whether the clock fired for `cue` (its give-up happened). */
  firedFor(cue: number): boolean {
    return this.e?.cue === cue && this.e.fired !== undefined;
  }

  check(): void {
    const e = this.e;
    if (!e || e.due === undefined || e.fired !== undefined) return;
    const now = this.deps.now();
    if (now < e.due) {
      // A timer that ran early (clamped clocks) arms again.
      if (!this.cancel) this.arm();
      return;
    }
    e.fired = now;
    this.cancel?.();
    this.cancel = undefined;
    this.fire(e, now, now - e.due);
  }

  private arm(): void {
    this.cancel?.();
    const e = this.e;
    if (!e || e.due === undefined) return;
    this.cancel = this.deps.after(Math.max(0, e.due - this.deps.now()), () => {
      this.cancel = undefined;
      this.check();
    });
  }

  private disarm(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.e = undefined;
  }
}
