/**
 * The output window's side of the prepare worker (track H, H2; prepare-away.ts): started only while the switch is
 * on (`PREPARE_AWAY_ON`, `?prepare=` in test mode), and each start of the asset worker gets a fresh channel to it
 * (`portForAsset`, sent in the asset worker's `init`). A worker that errors, or cannot be constructed, is dropped:
 * the asset worker then gets no port and prepares every target on its own thread, as 0.14.0. A worker that errors is
 * reported (`onDead`: host.ts tells the asset worker, `ToAsset` 'prepareGone'), so requests already sent fall back at
 * once instead of after PREPARE_AWAY_TIMEOUT_MS (review live-1). (Respawning it is Deepen D2.)
 */

/** What host.ts gives: a `Worker` (tests: a fake). */
export interface PrepareWorkerLike {
  postMessage(m: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onerror: ((e: unknown) => void) | null;
}

/** main → prepare worker: a channel end from a (re)started asset worker; the previous one is closed. */
export type MainToPrepare = { t: 'port'; port: MessagePort };

export class PrepareHost {
  dead = false;
  private readonly worker: PrepareWorkerLike;
  private readonly channel: () => { port1: MessagePort; port2: MessagePort };

  private constructor(
    worker: PrepareWorkerLike,
    channel: () => { port1: MessagePort; port2: MessagePort },
    onDead: (() => void) | undefined,
  ) {
    this.worker = worker;
    this.channel = channel;
    worker.onerror = () => {
      if (this.dead) return;
      this.dead = true;
      try {
        onDead?.();
      } catch {
        /* the asset worker is gone too */
      }
      try {
        worker.terminate();
      } catch {
        /* gone */
      }
    };
  }

  /** The prepare worker when `on` (`make` constructs it), else undefined: nothing is constructed. */
  static start(
    on: boolean,
    make: () => PrepareWorkerLike,
    channel: () => { port1: MessagePort; port2: MessagePort } = () => new MessageChannel(),
    onDead?: () => void,
  ): PrepareHost | undefined {
    if (!on) return undefined;
    try {
      return new PrepareHost(make(), channel, onDead);
    } catch {
      return undefined;
    }
  }

  /** A fresh channel for an asset worker start: one end to the prepare worker, the other returned; none when dead. */
  portForAsset(): MessagePort | undefined {
    if (this.dead) return undefined;
    const { port1, port2 } = this.channel();
    try {
      this.worker.postMessage({ t: 'port', port: port1 } satisfies MainToPrepare, [port1]);
    } catch {
      this.dead = true;
      return undefined;
    }
    return port2;
  }

  stop(): void {
    this.dead = true;
    this.worker.terminate();
  }
}
