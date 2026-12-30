import type { LiveEvent, LiveState } from '@ordo/domain';
import { isLiveEventShape, isLiveStateShape } from './guards.ts';
import { reduce } from './reduce.ts';
import { initialState } from './state.ts';

export type ReduceErrorHandler = (error: unknown, event: unknown) => void;

/**
 * `reduce` that never throws: a malformed event, or one the reducer cannot apply, is reported through
 * `onError` and the previous state is returned unchanged. Hub, outputs and the operator use this on every
 * message that arrives over the wire; the pure `reduce` stays for code that owns its inputs.
 */
export function safeReduce(prev: LiveState, event: unknown, onError?: ReduceErrorHandler): LiveState {
  try {
    if (!isLiveEventShape(event)) throw new TypeError(`malformed live event: ${describe(event)}`);
    const next = reduce(prev, event);
    if (!isLiveStateShape(next)) throw new TypeError('reducer produced a malformed state');
    return next;
  } catch (e) {
    onError?.(e, event);
    return prev;
  }
}

function describe(x: unknown): string {
  try {
    const s = JSON.stringify(x);
    return s === undefined ? String(x) : s.length > 120 ? `${s.slice(0, 119)}…` : s;
  } catch {
    return String(x);
  }
}

/** Pending-event rebasing for optimistic clients. */
export class OptimisticState {
  confirmed: LiveState;
  /** Called when a message could not be applied (malformed event or state); the state is left unchanged. */
  onError?: ReduceErrorHandler;
  private pending: { id: string; event: LiveEvent }[] = [];
  constructor(initial: LiveState = initialState()) {
    this.confirmed = initial;
  }
  get view(): LiveState {
    return this.pending.reduce((st, p) => safeReduce(st, p.event, this.onError), this.confirmed);
  }
  get pendingCount(): number {
    return this.pending.length;
  }
  propose(id: string, event: LiveEvent): void {
    this.pending.push({ id, event });
  }
  /**
   * A hub delta arrived. Returns false on a sequence gap or an event this client could not apply (the hub
   * did, so the states diverged): the caller must resync either way.
   */
  applyDelta(fromSeq: number, event: LiveEvent, ackId?: string): boolean {
    if (fromSeq !== this.confirmed.seq) return false;
    let failed = false;
    const next = safeReduce(this.confirmed, event, (e, ev) => {
      failed = true;
      this.onError?.(e, ev);
    });
    if (failed) return false;
    this.confirmed = next;
    if (ackId) this.pending = this.pending.filter((p) => p.id !== ackId);
    return true;
  }
  ack(id: string): void {
    this.pending = this.pending.filter((p) => p.id !== id);
  }
  reject(id: string): void {
    this.pending = this.pending.filter((p) => p.id !== id);
  }
  /** Replace the confirmed state (full state from the hub). A malformed state is reported and ignored. */
  replace(state: LiveState): boolean {
    if (!isLiveStateShape(state)) {
      this.onError?.(new TypeError('malformed live state'), state);
      return false;
    }
    this.confirmed = state;
    this.pending = [];
    return true;
  }
}
