import type { ToAsset, ToRender } from '@ordo/renderer';
import type { WorkerName } from '../host-protocol.ts';

/** The channel ends to the render and asset workers (LinkCore's part; `onPorts` sets them) and the workers' generations. */
export class WorkerPorts {
  render?: MessagePort;
  asset?: MessagePort;
  gens: Record<WorkerName, number> = { link: -1, render: -1, asset: -1 };

  postRender(m: ToRender, transfer: Transferable[] = []): void {
    try {
      this.render?.postMessage(m, transfer);
    } catch {
      /* channel gone: the next ports message re-arms */
    }
  }

  postAsset(m: ToAsset, transfer: Transferable[] = []): void {
    try {
      this.asset?.postMessage(m, transfer);
    } catch {
      /* channel gone: the next ports message re-arms */
    }
  }
}
