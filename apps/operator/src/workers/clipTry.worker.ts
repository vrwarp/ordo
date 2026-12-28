/// <reference lib="webworker" />
import { tryClip, type TryOptions } from './clipTry.ts';

/** Tries clips for the import worker (`clipTryClient.ts`), apart from it: one that breaks the decoder takes no deck with it. */

const own = self as unknown as DedicatedWorkerGlobalScope;
own.onmessage = async (ev: MessageEvent<{ blob: Blob; o: TryOptions }>) => {
  own.postMessage(await tryClip(ev.data.blob, ev.data.o));
};
