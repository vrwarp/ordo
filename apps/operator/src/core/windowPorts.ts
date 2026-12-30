import { type FallbackHost, portEndpoint } from '@ordo/client';
import { DualEndpoint } from './dualEndpoint.ts';
import type { Log, Post } from './parts.ts';
import type { CoreStats } from './protocol.ts';

/*
 * The ports of the output windows on the fallback bus (design/25, port handoff): one endpoint for each window of this
 * computer, a fresh port offered where one is needed, and a window that left the bus introduced to it again.
 */

/** A window whose bus has been silent this long is offered a fresh port. */
export const REOFFER_MS = 10_000;
/**
 * While the hub refuses the session and this core is the authority, a proven window that has said nothing
 * on the bus for this long has left it for the hub (a restarted hub whose state equalled the window's, so
 * the window followed it; design/17) and shows the hub's older state: it is re-introduced to the bus. A
 * window on the bus reports health every second. A safety net: a window that heard `hubRefused` does not
 * leave for such a hub (only one that followed it before the refusal, re-introduced at once, or a build
 * that does not know the flag).
 */
export const RECALL_MS = 3000;

export type WindowPortsDeps = {
  fallback: FallbackHost;
  /** The hub refuses the operator's session. */
  hubRefused(): boolean;
  now: () => number;
  post: Post;
  log: Log;
  onChange(): void;
};

export class WindowPorts {
  private endpoints = new Map<string, DualEndpoint>();
  /** When each window was last re-introduced to the bus by the stale-hub recall (throttle). */
  private readonly recalled = new Map<string, number>();
  /** Windows whose `fallback ready` was logged in hub mode (logged once each). */
  private readyLogged = new Set<string>();
  private d: WindowPortsDeps;

  constructor(d: WindowPortsDeps) {
    this.d = d;
  }

  /** A window of this computer has spoken. */
  heard(): boolean {
    return [...this.endpoints.values()].some((e) => e.lastRx() > 0);
  }

  onReady(outputId: string, appliedSeq: number): void {
    // In hub mode a window answers every port offer with `fallback.ready`: log the first per window and
    // every one while the operator is the authority, not each re-introduction (review item 16).
    if (!this.d.fallback.active && this.readyLogged.has(outputId)) return;
    this.readyLogged.add(outputId);
    this.d.log(
      'info',
      `fallback ready ${outputId} @${appliedSeq} via ${this.endpoints.get(outputId)?.active()}`,
    );
  }

  drop(outputId: string): void {
    this.d.fallback.unregister(outputId);
    this.endpoints.delete(outputId);
    this.d.onChange();
  }

  recallAll(): void {
    for (const id of this.endpoints.keys()) this.recall(id, this.d.now());
  }

  info(): CoreStats['endpoints'] {
    const endpoints: CoreStats['endpoints'] = {};
    for (const [id, d] of this.endpoints) endpoints[id] = d.info(this.d.fallback.isReady(id));
    return endpoints;
  }

  onPort(outputId: string, port: MessagePort, kind: 'port' | 'relay'): void {
    const ep = portEndpoint(port);
    let d = this.endpoints.get(outputId);
    if (!d) {
      d = new DualEndpoint(this.d.now);
      if (kind === 'port') d.setPort(ep);
      else d.setRelay(ep);
      this.endpoints.set(outputId, d);
      this.d.fallback.registerEndpoint(outputId, d);
    } else {
      if (kind === 'port') d.setPort(ep);
      else d.setRelay(ep);
      // The channel may reach a new page: introduce the bus again (hello in fallback, hub-up otherwise).
      this.d.fallback.reintroduce(outputId);
    }
    this.d.onChange();
  }

  /** Introduce the fallback bus to a window again (a hello; it answers ready and gets the full state). */
  private recall(outputId: string, now: number): void {
    this.recalled.set(outputId, now);
    this.d.fallback.reintroduce(outputId);
  }

  needPort(outputId: string): void {
    const d = this.endpoints.get(outputId);
    if (!d) return;
    d.lastOffer = this.d.now();
    this.d.post({ t: 'bus.need', outputId });
  }

  /**
   * Re-offer a port to a window that needs one (review item 16): the window never spoke on its current
   * port (the offer may have reached about:blank), the port is closed, or the bus runs over the relay
   * (its port died with a reload). A proven port that is merely quiet needs nothing in hub mode, where a
   * window has nothing to say on the bus; while the operator is the authority windows report health
   * over it, so a proven port silent for REOFFER_MS is re-offered too. At most one offer per REOFFER_MS.
   */
  watchBus(): void {
    const now = this.d.now();
    for (const [id, d] of this.endpoints) {
      if (
        this.d.fallback.active &&
        this.d.hubRefused() &&
        d.portSpoke() &&
        now - d.lastRx() >= RECALL_MS &&
        now - (this.recalled.get(id) ?? 0) >= RECALL_MS
      ) {
        this.d.log('warn', `output ${id} went quiet on the bus while the session is refused: re-introduced`);
        this.recall(id, now);
      }
      if (now - d.lastOffer < REOFFER_MS) continue;
      const unproven = !d.portSpoke();
      const closed = !d.portAlive();
      const relay = d.active() === 'window';
      const silentInFallback = this.d.fallback.active && now - d.lastRx() >= REOFFER_MS;
      if (unproven || closed || relay || silentInFallback) this.needPort(id);
    }
  }
}
