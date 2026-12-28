import type { BusEndpoint } from '@ordo/client';
import type { FallbackMessage } from '@ordo/protocol';

/**
 * The stage link worker's fallback-bus endpoint (same design as the output's, apps/output/src/bus.ts).
 * Two carriers feed it:
 * - the newest MessagePort the operator handed over (offerPort/acceptPorts): the operator's worker and
 *   this link worker talk directly, no main thread on the path (design/25);
 * - the host's relay of window.postMessage from the opener (a port to the main thread), for an operator
 *   that does not hand over ports, and while a restarted link worker waits for a fresh port.
 * Replies go back the way the operator last spoke, falling back to the other carrier.
 */
export class MuxEndpoint implements BusEndpoint {
  private port?: BusEndpoint;
  private unsubPort?: () => void;
  private unsubBridge: () => void;
  private subs = new Set<(m: FallbackMessage) => void>();
  private lastFrom: 'port' | 'bridge' = 'bridge';

  private bridge: BusEndpoint;
  constructor(bridge: BusEndpoint) {
    this.bridge = bridge;
    this.unsubBridge = bridge.onMessage((m) => {
      this.lastFrom = 'bridge';
      this.deliver(m);
    });
  }

  get far(): boolean {
    return this.lastFrom === 'port' && !!this.port?.far;
  }

  get kind(): 'port' | 'window' {
    return this.port?.alive() ? 'port' : 'window';
  }

  /** Use a newly handed-over port (the newest wins; the previous one is closed). */
  setPort(ep: BusEndpoint): void {
    this.unsubPort?.();
    this.port?.close();
    this.port = ep;
    this.lastFrom = 'port';
    this.unsubPort = ep.onMessage((m) => {
      this.lastFrom = 'port';
      this.deliver(m);
    });
  }

  get hasPort(): boolean {
    return !!this.port?.alive();
  }

  post(m: FallbackMessage): void {
    const port = this.port?.alive() ? this.port : undefined;
    if (port && (this.lastFrom === 'port' || !this.bridge.alive())) port.post(m);
    else if (this.bridge.alive()) this.bridge.post(m);
    else port?.post(m);
  }

  onMessage(fn: (m: FallbackMessage) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  alive(): boolean {
    return !!this.port?.alive() || this.bridge.alive();
  }

  close(): void {
    this.unsubPort?.();
    this.unsubBridge();
    this.port?.close();
    this.bridge.close();
    this.subs.clear();
  }

  private deliver(m: FallbackMessage): void {
    for (const fn of this.subs) fn(m);
  }
}

/** A stage page that Booth did not open here has no opener to talk to. */
export const NO_BRIDGE: BusEndpoint = {
  kind: 'window',
  post: () => undefined,
  onMessage: () => () => undefined,
  alive: () => false,
  close: () => undefined,
};

/** A booth that leads says so every 2 s; after this long without a word another one may. */
const SILENT_MS = 5000;

/**
 * The booths this page can follow without the hub (design/42 step 12): the weekend's laptop and its spare. One at a time:
 * the page stays with the one it follows until that one lets go or falls silent, whatever the others say.
 */
export class PeerSet implements BusEndpoint {
  readonly kind = 'port';
  readonly far = true;
  private all = new Map<string, { ep: BusEndpoint; leads: boolean; heard: number }>();
  private current?: string;
  private subs = new Set<(m: FallbackMessage) => void>();
  private now: () => number;
  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /** A new connection to a booth takes the place of its old one. */
  add(booth: string, ep: BusEndpoint): void {
    this.all.get(booth)?.ep.close();
    const b = { ep, leads: false, heard: 0 };
    this.all.set(booth, b);
    ep.onMessage((m) => {
      if (this.all.get(booth) !== b) return;
      b.heard = this.now();
      if (m.t === 'fallback.hello') b.leads = true;
      if (m.t === 'fallback.hub') b.leads = !m.hubUp;
      if (this.current !== booth) {
        const c = this.current === undefined ? undefined : this.all.get(this.current);
        if (c?.leads && c.ep.alive() && this.now() - c.heard < SILENT_MS) return;
        if (c && !b.leads) return;
        this.current = booth;
      }
      for (const fn of this.subs) fn(m);
    });
  }

  post(m: FallbackMessage): void {
    if (this.current !== undefined) this.all.get(this.current)?.ep.post(m);
  }

  onMessage(fn: (m: FallbackMessage) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  alive(): boolean {
    return [...this.all.values()].some((b) => b.ep.alive());
  }

  close(): void {
    for (const b of this.all.values()) b.ep.close();
    this.all.clear();
    this.subs.clear();
  }
}
