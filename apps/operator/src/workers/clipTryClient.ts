import type { ClipTry } from '@ordo/importers/pptx-clips.ts';
import type { TryOptions } from './clipTry.ts';

export type Tried = { try: ClipTry; file?: Blob };

/** Tries clips one after the other in a worker (`clipTry.worker.ts`), and with a new one after a clip that broke it. */
export function clipTryClient(): { tryClip(blob: Blob, o: TryOptions): Promise<Tried>; close(): void } {
  let worker: Worker | undefined;
  const close = () => {
    worker?.terminate();
    worker = undefined;
  };
  return {
    close,
    tryClip: (blob, o) =>
      new Promise((resolve) => {
        worker ??= new Worker(new URL('./clipTry.worker.ts', import.meta.url), { type: 'module' });
        const broke = (e: Event) => {
          e.preventDefault();
          close();
          resolve({ try: { ok: false, why: 'it could not be read on this computer' } });
        };
        worker.onmessage = (ev: MessageEvent<Tried>) => resolve(ev.data);
        worker.onerror = broke;
        worker.onmessageerror = broke;
        worker.postMessage({ blob, o });
      }),
  };
}
