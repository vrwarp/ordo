import { describe, expect, it, vi } from 'vitest';
import { PrepareHost, type PrepareWorkerLike } from './prepare-host.ts';

/*
 * Track H (H2-7): the output window starts the prepare worker only while the switch is on (host.ts, through
 * PrepareHost.start); each asset worker start gets a fresh channel to it. Off: no Worker is constructed, and the asset
 * worker gets no port (its decoder offers no `prepareAway`: every target is prepared on its thread, as 0.14.0).
 */

class FakeWorker implements PrepareWorkerLike {
  posted: { m: unknown; transfer?: Transferable[] }[] = [];
  terminated = false;
  onerror: ((e: unknown) => void) | null = null;
  postMessage(m: unknown, transfer?: Transferable[]): void {
    this.posted.push({ m, ...(transfer ? { transfer } : {}) });
  }
  terminate(): void {
    this.terminated = true;
  }
}

class FakePort {
  closed = false;
  close(): void {
    this.closed = true;
  }
}
const channel = () => ({
  port1: new FakePort() as unknown as MessagePort,
  port2: new FakePort() as unknown as MessagePort,
});

describe('the prepare worker’s start (host)', () => {
  it('off: no worker is constructed and the asset worker gets no port', () => {
    const make = vi.fn(() => new FakeWorker());
    const host = PrepareHost.start(false, make, channel);
    expect(host).toBeUndefined();
    expect(make).not.toHaveBeenCalled();
  });

  it('on: one worker; each asset start gets a fresh port, the other end goes to the worker', () => {
    const w = new FakeWorker();
    const make = vi.fn(() => w);
    const host = PrepareHost.start(true, make, channel)!;
    expect(make).toHaveBeenCalledOnce();
    const a = host.portForAsset();
    const b = host.portForAsset();
    expect(a).toBeDefined();
    expect(b).not.toBe(a);
    expect(w.posted.map((p) => (p.m as { t: string }).t)).toEqual(['port', 'port']);
    for (const p of w.posted) expect(p.transfer).toEqual([(p.m as { port: unknown }).port]);
    expect(make).toHaveBeenCalledOnce();
  });

  it('a worker that errors is terminated and gives no more ports (the asset thread prepares, as before)', () => {
    const w = new FakeWorker();
    const host = PrepareHost.start(true, () => w, channel)!;
    w.onerror?.(new Event('error'));
    expect(w.terminated).toBe(true);
    expect(host.portForAsset()).toBeUndefined();
    expect(host.dead).toBe(true);
  });

  it('a worker that cannot be constructed leaves the asset thread to prepare (no throw)', () => {
    const host = PrepareHost.start(
      true,
      () => {
        throw new Error('no workers here');
      },
      channel,
    );
    expect(host).toBeUndefined();
  });

  it('live-1: a worker that errors is reported (the host tells the asset worker, whose waiting requests fall back)', () => {
    const w = new FakeWorker();
    const onDead = vi.fn();
    const host = PrepareHost.start(true, () => w, channel, onDead)!;
    expect(onDead).not.toHaveBeenCalled();
    w.onerror?.(new Event('error'));
    expect(onDead).toHaveBeenCalledOnce();
    w.onerror?.(new Event('error'));
    expect(onDead).toHaveBeenCalledOnce();
    expect(host.dead).toBe(true);
  });
});
