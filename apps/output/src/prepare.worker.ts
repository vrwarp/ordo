/// <reference lib="webworker" />
import { PrepareServer, type ToPrepare } from './prepare-away.ts';
import type { MainToPrepare } from './prepare-host.ts';
import { prepareWorkerDeps } from './prepare-worker-deps.ts';

/**
 * The prepare worker (track H, H2; prepare-away.ts): large picture targets prepared off the asset thread, with the
 * asset worker's own code: `createDecoder` of decode.ts (the same want: the one target) and its `prepareSteps`
 * (`preparePictureSteps` of @ordo/renderer, one band a turn of this worker, so a cancel lands between two bands).
 * It reads nothing itself: the asset worker sends the file it read (size-capped there and checked here). Started by
 * the output window only while `PREPARE_AWAY_ON`; each asset worker (re)start sends a fresh port, and the requests of
 * the previous one are dropped.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope;

/** A task without timer clamping: a message on a channel of its own. */
const ch = new MessageChannel();
const waiting: (() => void)[] = [];
ch.port1.onmessage = () => waiting.shift()?.();
const turn = () =>
  new Promise<void>((r) => {
    waiting.push(r);
    ch.port2.postMessage(0);
  });

let port: MessagePort | undefined;
let server: PrepareServer<ImageBitmap> | undefined;

function serve(p: MessagePort): void {
  server?.close();
  try {
    port?.close();
  } catch {
    /* closed */
  }
  port = p;
  const s = new PrepareServer<ImageBitmap>({
    ...prepareWorkerDeps({
      createImageBitmap: (...a: unknown[]) =>
        (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
      ImageDecoder: typeof ImageDecoder === 'undefined' ? undefined : ImageDecoder,
    }),
    turn,
    post: (m, transfer) => p.postMessage(m, transfer ?? []),
  });
  server = s;
  p.onmessage = (e: MessageEvent<ToPrepare>) => s.onMessage(e.data);
}

scope.onmessage = (e: MessageEvent<MainToPrepare>) => {
  const m = e.data;
  if (m && m.t === 'port' && m.port) serve(m.port);
};
