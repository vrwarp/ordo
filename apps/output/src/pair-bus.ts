import type { BusEndpoint } from '@ordo/client';
import { API_PREFIX, type FallbackMessage } from '@ordo/protocol';

/**
 * The speaker's core speaks every 2 s. After this long without a word the poll may wait on a connection that is gone,
 * which a browser can do for minutes after the network is back: it is asked again. So is a reply that gets no answer.
 */
const QUIET_MS = 8000;

/**
 * Fallback-bus endpoint for a paired room computer (`?pair=<id>`).
 * Long-polls `/api/v1/pair/<id>/events` for messages from the speaker's Decks core and POSTs
 * replies (`fallback.ready`, `health`, or clicker keys) to `/api/v1/pair/<id>/reply`.
 * All requests authenticate with the path-scoped HttpOnly `ordo_pair` cookie.
 */
export class PairEndpoint implements BusEndpoint {
  readonly kind = 'window' as const;
  private subs = new Set<(m: FallbackMessage) => void>();
  private closed = false;
  private abort?: AbortController;
  private seq = 0;
  private sendChain: Promise<void> = Promise.resolve();
  private pairId: string;
  private onEnded: () => void;

  constructor(pairId: string, onEnded: () => void) {
    this.pairId = pairId;
    this.onEnded = onEnded;
    void this.loop();
  }

  private async loop(): Promise<void> {
    let backoff = 250;
    while (!this.closed) {
      const ac = new AbortController();
      this.abort = ac;
      const late = setTimeout(() => ac.abort(), QUIET_MS);
      try {
        const res = await fetch(
          `${API_PREFIX}/pair/${encodeURIComponent(this.pairId)}/events?after=${this.seq}`,
          { credentials: 'same-origin', cache: 'no-store', signal: ac.signal },
        );
        if (this.closed) return;
        if (res.status === 404) {
          this.close();
          this.onEnded();
          return;
        }
        if (!res.ok) throw new Error(`http ${res.status}`);
        backoff = 250;
        const data = (await res.json()) as { seq?: number; messages?: unknown[] };
        if (typeof data.seq === 'number' && data.seq > this.seq) this.seq = data.seq;
        for (const m of data.messages ?? []) {
          if (this.closed) return;
          for (const fn of this.subs) fn(m as FallbackMessage);
        }
      } catch {
        if (this.closed) return;
        // A speaker who says nothing is no failure: what they say next is not to wait.
        if (ac.signal.aborted) continue;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(3000, backoff * 2);
      } finally {
        clearTimeout(late);
      }
    }
  }

  post(m: FallbackMessage): void {
    this.sendRaw(m);
  }

  /** Send a raw control payload (e.g. clicker key) to the speaker's Decks tab. */
  sendRaw(m: unknown): void {
    if (this.closed) return;
    const body = JSON.stringify(m);
    this.sendChain = this.sendChain
      .then(async () => {
        if (this.closed) return;
        const res = await fetch(`${API_PREFIX}/pair/${encodeURIComponent(this.pairId)}/reply`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-ordo': '1' },
          body,
          signal: AbortSignal.timeout(QUIET_MS),
        });
        if (res.status === 404 && !this.closed) {
          this.close();
          this.onEnded();
        }
      })
      .catch(() => undefined);
  }

  onMessage(fn: (m: FallbackMessage) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  alive(): boolean {
    return !this.closed;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.abort?.abort();
    this.subs.clear();
  }
}
