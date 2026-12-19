/**
 * d/svc item 10b (0.16.0 track RB): a storm of 20 screens saying hello at once held the live loop at p99 9-13 ms
 * (design/29 r2b.9; the gate is 5 ms; OQ-LBR6): each hello's whole state was built and sent in its own turn. On: the
 * states hellos and resyncs ask for queue here and are sent at most `HELLO_PACE_PER_TURN` a loop turn (setImmediate).
 * Order per socket is kept: a socket whose state is queued is sent no delta (`waiting`; ws.ts skips it), because its
 * state is built when it is sent, with the current seq, so it already holds every delta up to then; later deltas
 * follow it. A socket queued twice gets one state; a closed one none. Off: every state is sent in its hello's turn
 * (0.15.0). A compile-time constant read as an injected default (ws.ts `helloPacing`) and tested both ways.
 */
export const HELLO_PACING_ON = true;
/** States sent per loop turn while some are queued. */
export const HELLO_PACE_PER_TURN = 4;

export class StatePacer<C extends object> {
  private queue: C[] = [];
  private queued = new WeakSet<C>();
  private scheduled = false;
  private readonly send: (c: C) => unknown;
  private readonly alive: (c: C) => boolean;
  private readonly later: (fn: () => void) => void;
  private readonly perTurn: number;

  /**
   * `send` builds and sends `c`'s state now; `alive` says whether `c` still wants one (open, receiving live); `later`
   * runs a function in a later loop turn (setImmediate).
   */
  constructor(
    send: (c: C) => unknown,
    alive: (c: C) => boolean,
    later: (fn: () => void) => void = (fn) => void setImmediate(fn),
    perTurn = HELLO_PACE_PER_TURN,
  ) {
    this.send = send;
    this.alive = alive;
    this.later = later;
    this.perTurn = perTurn;
  }

  /** Queue `c`'s state (once). */
  enqueue(c: C): void {
    if (!this.queued.has(c)) {
      this.queued.add(c);
      this.queue.push(c);
    }
    this.schedule();
  }

  /** `c`'s state is queued: no delta goes to it before the state. */
  waiting(c: C): boolean {
    return this.queued.has(c);
  }

  /** Forget `c` (its socket closed). */
  drop(c: C): void {
    this.queued.delete(c);
  }

  private schedule(): void {
    if (this.scheduled || !this.queue.length) return;
    this.scheduled = true;
    this.later(() => this.drain());
  }

  private drain(): void {
    this.scheduled = false;
    let n = 0;
    while (n < this.perTurn && this.queue.length) {
      const c = this.queue.shift()!;
      if (!this.queued.has(c)) continue;
      this.queued.delete(c);
      if (!this.alive(c)) continue;
      this.send(c);
      n++;
    }
    this.schedule();
  }
}
