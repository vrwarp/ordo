import type { WorkerName } from './host-protocol.ts';

/** The three worker channels: asset-render, link-render, link-asset. */
export type Channel = 'ar' | 'lr' | 'la';

/**
 * Which channels a restart of these workers invalidates (guidance 61 change 1): a channel is remade iff one of
 * its two ends restarted. An asset restart therefore keeps link<->render, so a flipCue, its ack or a held report
 * travelling on it is not lost; `'all'` is the startup wire.
 */
export function planWire(restarted: ReadonlySet<WorkerName> | 'all'): Channel[] {
  if (restarted === 'all') return ['ar', 'lr', 'la'];
  const has = (n: WorkerName) => restarted.has(n);
  return [
    ...(has('asset') || has('render') ? (['ar'] as const) : []),
    ...(has('link') || has('render') ? (['lr'] as const) : []),
    ...(has('link') || has('asset') ? (['la'] as const) : []),
  ];
}

/** How long the host waits before it starts an asset worker the Supervisor gave up on again (guidance 61 step 5). */
export const ASSET_REVIVE_MS = 60_000;

/**
 * The host's answer to the Supervisor giving a worker up. The asset worker is not fatal: pictures and prepared
 * slides are off (the link's give-up keeps the live cue on its stand-in or the previous frame at the hold limit,
 * it needs no message), and one automatic revive a minute starts it again (its start wires it back). The render
 * and link workers are fatal (`fatal` is called).
 */
export function onGaveUp(
  name: WorkerName,
  reason: string,
  d: {
    log: (line: string) => void;
    fatal: (name: WorkerName, reason: string) => void;
    revive: (name: WorkerName) => void;
    after: (ms: number, fn: () => void) => void;
  },
): void {
  d.log(`worker ${name} keeps failing; supervisor gave up: ${reason}`);
  if (name !== 'asset') {
    d.fatal(name, reason);
    return;
  }
  d.log(
    `pictures and prepared slides are off: the asset worker kept failing; it starts again in ${ASSET_REVIVE_MS / 1000} s`,
  );
  d.after(ASSET_REVIVE_MS, () => {
    d.log('asset worker: started again after its give-up');
    d.revive('asset');
  });
}
