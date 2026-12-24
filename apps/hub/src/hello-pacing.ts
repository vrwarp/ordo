/**
 * d/svc item 10b (0.16.0 track RB): a storm of 20 screens saying hello at once held the live loop at p99 9-13 ms
 * (design/29 r2b.9; the gate is 5 ms; OQ-LBR6): each hello's whole state was sent in its own turn. On: the state a
 * hello or a resync asks for is queued here (its frame taken at once, from the encoded state the hub shares between
 * sockets) and sent at most `HELLO_PACE_PER_TURN` sockets a loop turn (setImmediate). Every message for a socket
 * whose state is queued (a delta, a later state) queues behind it, so each socket receives the very frames 0.15.0 sent
 * it, in the same order, only up to a few turns later. A closed socket's queue is dropped. Off: every state is sent in
 * its hello's turn (0.15.0). A compile-time constant read as an injected default (ws.ts `helloPacing`) and tested both
 * ways.
 */
export const HELLO_PACING_ON = true;
/** Sockets whose queued messages are sent per loop turn. */
export const HELLO_PACE_PER_TURN = 4;

export class StatePacer<C extends object, M> {
  private order: C[] = [];
  private queued = new Map<C, M[]>();
  private scheduled = false;
  private readonly send: (c: C, m: M) => unknown;
  private readonly alive: (c: C) => boolean;
  private readonly later: (fn: () => void) => void;
  private readonly perTurn: number;

  /**
   * `send` sends one message to `c` now; `alive` says whether `c` is still open; `later` runs a function in a later
   * loop turn (setImmediate).
   */
  constructor(
    send: (c: C, m: M) => unknown,
    alive: (c: C) => boolean,
    later: (fn: () => void) => void = (fn) => void setImmediate(fn),
    perTurn = HELLO_PACE_PER_TURN,
  ) {
    this.send = send;
    this.alive = alive;
    this.later = later;
    this.perTurn = perTurn;
  }

  /** Queue a state for `c` (after anything already queued for it). */
  enqueue(c: C, state: M): void {
    const q = this.queued.get(c);
    if (q) q.push(state);
    else {
      this.queued.set(c, [state]);
      this.order.push(c);
    }
    this.schedule();
  }

  /** `c` has a queued state: anything else for it must queue behind (`defer`). */
  waiting(c: C): boolean {
    return this.queued.has(c);
  }

  /** A message for a waiting socket, sent after its queued state. */
  defer(c: C, m: M): void {
    this.queued.get(c)?.push(m);
  }

  /** Forget `c` (its socket closed). */
  drop(c: C): void {
    this.queued.delete(c);
  }

  private schedule(): void {
    if (this.scheduled || !this.order.length) return;
    this.scheduled = true;
    this.later(() => this.drain());
  }

  private drain(): void {
    this.scheduled = false;
    let n = 0;
    while (n < this.perTurn && this.order.length) {
      const c = this.order.shift()!;
      const q = this.queued.get(c);
      if (!q) continue;
      this.queued.delete(c);
      if (!this.alive(c)) continue;
      for (const m of q) this.send(c, m);
      n++;
    }
    this.schedule();
  }
}
